import { and, asc, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import { checkDeactivation, checkNewAccount, isValidRate, isZeroDecimal, normalizeDecimal, rateOn, RATE_SCALE, type AccountClassValue } from '@artify/domain';
import { writeAudit } from '../db/audit.ts';
import type { Database } from '../db/connect.ts';
import { companies, currencies, exchangeRates, financeDimensions, financeSettings, glAccounts, journalEntries, journalLines, taxCodes } from '../db/schema.ts';
import { conflict, notFound } from '../errors.ts';
import type { Session } from '../session.ts';
import { chartWithBalances, loadAccounts, refused } from './ledger.ts';

// Plan T-16d and T-16e: exchange rates, VAT tax codes, chart maintenance, dimensions and finance settings, decided on the server
// (defaults D-33, D-34, D-35 and D-37).

const audit = (tx: Database, session: Session, companyId: string, entity: string, entityId: string, action: string, before: unknown, after: unknown) =>
  writeAudit(tx, { tenantId: session.tenantId, companyId, actorUserId: session.user.id, actorLabel: session.actorLabel, entity, entityId, action, before, after, requestId: session.requestId });

const pgCode = (error: unknown) => (error as { cause?: { code?: string }; code?: string })?.cause?.code ?? (error as { code?: string })?.code;

async function baseCurrency(db: Database, companyId: string) {
  const [company] = await db.select({ base: companies.baseCurrency }).from(companies).where(eq(companies.id, companyId));
  if (!company) throw notFound('Company');
  return company.base.trim();
}

// ---------- exchange rates (T-16d, D-33) ----------

type Rate = typeof exchangeRates.$inferSelect;
const rateDto = (r: Rate) => ({ id: r.id, currency: r.currency.trim(), rateDate: r.rateDate, rate: normalizeDecimal(r.rate, RATE_SCALE), createdByLabel: r.createdByLabel, createdAt: r.createdAt.toISOString() });

/** Every rate of the company (newest first), or with `on` the rate in force on that day for each currency. */
export async function listRates(db: Database, companyId: string, query: { currency?: string; on?: string }) {
  const rows = await db
    .select()
    .from(exchangeRates)
    .where(and(eq(exchangeRates.companyId, companyId), query.currency ? eq(exchangeRates.currency, query.currency) : undefined, query.on ? lte(exchangeRates.rateDate, query.on) : undefined))
    .orderBy(desc(exchangeRates.rateDate), asc(exchangeRates.currency))
    .limit(query.on ? 5000 : 500);
  if (!query.on) return rows.map(rateDto);
  const byCurrency = new Map<string, Rate[]>();
  for (const r of rows) byCurrency.set(r.currency.trim(), [...(byCurrency.get(r.currency.trim()) ?? []), r]);
  return [...byCurrency.values()].map(rs => rateDto(rateOn(rs, query.on!)!)).sort((a, b) => a.currency.localeCompare(b.currency));
}

/** Sets the rate of a currency for a day: one rate per currency per day, so a second entry for the same day replaces it (audited). */
export async function setRate(db: Database, session: Session, companyId: string, input: { currency: string; rateDate: string; rate: string }) {
  const base = await baseCurrency(db, companyId);
  const errors: string[] = [];
  const [known] = await db.select().from(currencies).where(eq(currencies.code, input.currency));
  if (!known) errors.push(`Currency ${input.currency} is not supported`);
  if (input.currency === base) errors.push(`${base} is the base currency; its rate is always 1`);
  if (!isValidRate(input.rate)) errors.push(`The rate must be a positive number with at most ${RATE_SCALE} decimals (${base} per one ${input.currency})`);
  if (errors.length) throw refused(errors);
  const rate = normalizeDecimal(input.rate, RATE_SCALE);
  return db.transaction(async tx => {
    const [existing] = await tx
      .select()
      .from(exchangeRates)
      .where(and(eq(exchangeRates.companyId, companyId), eq(exchangeRates.currency, input.currency), eq(exchangeRates.rateDate, input.rateDate)))
      .for('update');
    let row: Rate;
    if (existing) {
      [row] = (await tx
        .update(exchangeRates)
        .set({ rate, createdBy: session.user.id, createdByLabel: session.actorLabel, createdAt: new Date() })
        .where(eq(exchangeRates.id, existing.id))
        .returning()) as [Rate];
    } else {
      [row] = (await tx
        .insert(exchangeRates)
        .values({ companyId, currency: input.currency, rateDate: input.rateDate, rate, createdBy: session.user.id, createdByLabel: session.actorLabel })
        .returning()) as [Rate];
    }
    await audit(tx, session, companyId, 'exchange_rate', row.id, existing ? 'UPDATE' : 'CREATE', existing ? { rate: normalizeDecimal(existing.rate, RATE_SCALE) } : null, { currency: input.currency, rateDate: input.rateDate, rate });
    return rateDto(row);
  });
}

// ---------- VAT tax codes (T-16d, D-34) ----------

type TaxCode = typeof taxCodes.$inferSelect;

export async function listTaxCodes(db: Database, companyId: string, on: string | undefined) {
  const accounts = await loadAccounts(db, companyId);
  const code = (id: string | null) => (id ? (accounts.find(a => a.id === id)?.code ?? null) : null);
  const rows = await db.select().from(taxCodes).where(eq(taxCodes.companyId, companyId)).orderBy(asc(taxCodes.code), asc(taxCodes.effectiveFrom));
  return rows
    .filter(t => !on || (t.isActive && t.effectiveFrom <= on && (!t.effectiveTo || t.effectiveTo >= on)))
    .map((t: TaxCode) => ({
      id: t.id,
      code: t.code,
      name: t.name,
      treatment: t.treatment,
      rate: normalizeDecimal(t.rate, 4),
      outputAccountCode: code(t.outputAccountId),
      inputAccountCode: code(t.inputAccountId),
      effectiveFrom: t.effectiveFrom,
      effectiveTo: t.effectiveTo,
      isActive: t.isActive
    }));
}

/**
 * Adds a tax code, or a new version of one from a later date (a rate change): the open-ended earlier version then ends the day
 * before. Tax treatments are reference data; their legal meaning is to be confirmed with a tax advisor (D-34).
 */
export async function createTaxCode(
  db: Database,
  session: Session,
  companyId: string,
  input: { code: string; name: string; treatment: TaxCode['treatment']; rate: string; outputAccountCode?: string; inputAccountCode?: string; effectiveFrom: string }
) {
  const accounts = await loadAccounts(db, companyId);
  const errors: string[] = [];
  const posting = (code: string | undefined, label: string) => {
    if (!code) return null;
    const a = accounts.find(x => x.code === code);
    if (!a || !a.isActive || accounts.some(c => c.parentId === a.id)) {
      errors.push(`The ${label} account ${code} must be an active posting account`);
      return null;
    }
    return a.id;
  };
  const outputAccountId = posting(input.outputAccountCode, 'output VAT');
  const inputAccountId = posting(input.inputAccountCode, 'input VAT');
  if (!/^\d{1,3}(\.\d{1,4})?$/.test(input.rate) || Number(input.rate) > 100) errors.push('The rate is a percentage from 0 to 100 with at most 4 decimals');
  if (['STANDARD', 'REVERSE_CHARGE'].includes(input.treatment) && (!outputAccountId || !inputAccountId)) errors.push('A standard or reverse-charge code needs an output and an input VAT account');
  if (errors.length) throw refused(errors);
  try {
    return await db.transaction(async tx => {
      const earlier = await tx
        .select()
        .from(taxCodes)
        .where(and(eq(taxCodes.companyId, companyId), eq(taxCodes.code, input.code)))
        .for('update');
      if (earlier.some(t => t.effectiveFrom >= input.effectiveFrom)) throw refused([`${input.code} already has a version from ${input.effectiveFrom} or later`]);
      const open = earlier.find(t => !t.effectiveTo);
      if (open) {
        const dayBefore = new Date(Date.parse(`${input.effectiveFrom}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
        await tx.update(taxCodes).set({ effectiveTo: dayBefore }).where(eq(taxCodes.id, open.id));
      }
      const [row] = await tx
        .insert(taxCodes)
        .values({ companyId, code: input.code, name: input.name, treatment: input.treatment, rate: input.rate, outputAccountId, inputAccountId, effectiveFrom: input.effectiveFrom })
        .returning();
      await audit(tx, session, companyId, 'tax_code', row!.id, 'CREATE', open ? { supersedes: open.id } : null, { code: input.code, treatment: input.treatment, rate: input.rate, effectiveFrom: input.effectiveFrom });
      return (await listTaxCodes(tx, companyId, undefined)).find(t => t.id === row!.id)!;
    });
  } catch (error) {
    if (pgCode(error) === '23505') throw conflict('tax_code_exists', `${input.code} already has a version from ${input.effectiveFrom}`);
    throw error;
  }
}

// ---------- dimensions (T-16e, D-37) ----------

type Dimension = typeof financeDimensions.$inferSelect;
const dimensionDto = (d: Dimension) => ({ id: d.id, kind: d.kind, code: d.code, name: d.name, isActive: d.isActive });

export async function listDimensions(db: Database, companyId: string, kind: Dimension['kind'] | undefined) {
  const rows = await db
    .select()
    .from(financeDimensions)
    .where(and(eq(financeDimensions.companyId, companyId), kind ? eq(financeDimensions.kind, kind) : undefined))
    .orderBy(asc(financeDimensions.kind), asc(financeDimensions.code));
  return rows.map(dimensionDto);
}

export async function createDimension(db: Database, session: Session, companyId: string, input: { kind: Dimension['kind']; code: string; name: string }) {
  try {
    return await db.transaction(async tx => {
      const [row] = await tx.insert(financeDimensions).values({ companyId, ...input }).returning();
      await audit(tx, session, companyId, 'finance_dimension', row!.id, 'CREATE', null, input);
      return dimensionDto(row!);
    });
  } catch (error) {
    if (pgCode(error) === '23505') throw conflict('dimension_exists', `${input.code} already exists`);
    throw error;
  }
}

export async function updateDimension(db: Database, session: Session, companyId: string, id: string, input: { name?: string; isActive?: boolean }) {
  return db.transaction(async tx => {
    const [before] = await tx.select().from(financeDimensions).where(and(eq(financeDimensions.id, id), eq(financeDimensions.companyId, companyId)));
    if (!before) throw notFound('Dimension');
    const [row] = await tx.update(financeDimensions).set(input).where(eq(financeDimensions.id, id)).returning();
    await audit(tx, session, companyId, 'finance_dimension', id, 'UPDATE', { name: before.name, isActive: before.isActive }, input);
    return dimensionDto(row!);
  });
}

// ---------- chart of accounts (T-16e, D-35) ----------

export interface NewAccountInput {
  code: string;
  name: string;
  nameAr?: string;
  accountClass?: AccountClassValue;
  subClass?: string;
  parentCode?: string;
  currency?: string;
  isReconcilable?: boolean;
  description?: string;
}

const hasPostedLines = async (db: Database, accountId: string) =>
  (
    await db
      .select({ n: sql<number>`count(*)::int` })
      .from(journalLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
      .where(and(eq(journalLines.accountId, accountId), eq(journalEntries.status, 'POSTED')))
  )[0]!.n > 0;

/** Adds an account. A sub-account takes its parent's class (and sub-class unless given). */
export async function createAccount(db: Database, session: Session, companyId: string, input: NewAccountInput) {
  const accounts = await loadAccounts(db, companyId);
  const base = await baseCurrency(db, companyId);
  const parent = input.parentCode ? accounts.find(a => a.code === input.parentCode) : undefined;
  const errors: string[] = [];
  if (input.parentCode && !parent) errors.push(`Parent account ${input.parentCode} does not exist`);
  const accountClass = input.accountClass ?? parent?.accountClass;
  const subClass = input.subClass ?? parent?.subClass;
  if (!accountClass) errors.push('Give the account class of a top-level account');
  if (!subClass) errors.push('Give the reporting sub-class of a top-level account');
  const currency = input.currency && input.currency !== base ? input.currency : null;
  if (currency && !(await db.select().from(currencies).where(eq(currencies.code, currency))).length) errors.push(`Currency ${currency} is not supported`);
  if (currency && accountClass && !['ASSET', 'LIABILITY'].includes(accountClass)) errors.push('Only asset and liability accounts are kept in a foreign currency');
  if (accountClass) {
    errors.push(
      ...checkNewAccount({
        code: input.code,
        accountClass,
        existingCodes: new Set(accounts.map(a => a.code)),
        parent: parent
          ? { code: parent.code, accountClass: parent.accountClass, isActive: parent.isActive, hasPostedLines: await hasPostedLines(db, parent.id), hasChildren: accounts.some(c => c.parentId === parent.id) }
          : undefined
      })
    );
  }
  if (errors.length) throw refused(errors);
  try {
    return await db.transaction(async tx => {
      const [row] = await tx
        .insert(glAccounts)
        .values({
          companyId,
          code: input.code,
          name: input.name,
          nameAr: input.nameAr ?? null,
          accountClass: accountClass!,
          subClass: subClass!,
          parentId: parent?.id ?? null,
          currency,
          isReconcilable: input.isReconcilable ?? false,
          description: input.description ?? null
        })
        .returning();
      await audit(tx, session, companyId, 'gl_account', row!.id, 'CREATE', null, { code: input.code, name: input.name, accountClass, parent: input.parentCode ?? null, currency });
      return (await chartWithBalances(tx, companyId, undefined)).accounts.find(a => a.id === row!.id)!;
    });
  } catch (error) {
    if (pgCode(error) === '23505') throw conflict('account_exists', `Account code ${input.code} already exists`);
    throw error;
  }
}

/** Renames, describes, activates or deactivates an account. Code, class, parent and currency never change. */
export async function updateAccount(db: Database, session: Session, companyId: string, id: string, input: { name?: string; nameAr?: string | null; description?: string | null; isReconcilable?: boolean; isActive?: boolean }) {
  const chart = await chartWithBalances(db, companyId, undefined);
  const account = chart.accounts.find(a => a.id === id);
  if (!account) throw notFound('Account');
  if (input.isActive === false && account.isActive) {
    const accounts = await loadAccounts(db, companyId);
    const ids = new Set([id]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const a of accounts) if (a.parentId && ids.has(a.parentId) && !ids.has(a.id)) (ids.add(a.id), (grew = true));
    }
    const [drafts] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(journalLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
      .where(and(inArray(journalLines.accountId, [...ids]), inArray(journalEntries.status, ['DRAFT', 'SUBMITTED', 'APPROVED'])));
    const errors = checkDeactivation({
      code: account.code,
      balanceIsZero: isZeroDecimal(account.balance, 3),
      draftLines: drafts!.n,
      activeChildren: accounts.filter(a => a.parentId === id && a.isActive).length
    });
    if (errors.length) throw refused(errors);
  }
  return db.transaction(async tx => {
    await tx.update(glAccounts).set(input).where(and(eq(glAccounts.id, id), eq(glAccounts.companyId, companyId)));
    await audit(tx, session, companyId, 'gl_account', id, 'UPDATE', { name: account.name, isActive: account.isActive, isReconcilable: account.isReconcilable }, input);
    return (await chartWithBalances(tx, companyId, undefined)).accounts.find(a => a.id === id)!;
  });
}

// ---------- settings ----------

export async function getSettings(db: Database, companyId: string) {
  const [row] = await db.select().from(financeSettings).where(eq(financeSettings.companyId, companyId));
  if (!row) return { retainedEarningsAccountCode: null, fxGainLossAccountCode: null };
  const accounts = await loadAccounts(db, companyId);
  return {
    retainedEarningsAccountCode: accounts.find(a => a.id === row.retainedEarningsAccountId)?.code ?? null,
    fxGainLossAccountCode: accounts.find(a => a.id === row.fxGainLossAccountId)?.code ?? null
  };
}

/** Sets the accounts the system postings use: retained earnings (an equity posting account) and FX gain or loss (P&L). */
export async function updateSettings(db: Database, session: Session, companyId: string, input: { retainedEarningsAccountCode: string; fxGainLossAccountCode: string }) {
  const accounts = await loadAccounts(db, companyId);
  const errors: string[] = [];
  const pick = (code: string, classes: string[], label: string) => {
    const a = accounts.find(x => x.code === code);
    if (!a || !a.isActive || accounts.some(c => c.parentId === a.id) || !classes.includes(a.accountClass)) {
      errors.push(`The ${label} account must be an active ${classes.join(' or ').toLowerCase()} posting account (${code} is not)`);
    }
    return a?.id;
  };
  const retainedEarningsAccountId = pick(input.retainedEarningsAccountCode, ['EQUITY'], 'retained earnings');
  const fxGainLossAccountId = pick(input.fxGainLossAccountCode, ['REVENUE', 'EXPENSE'], 'FX gain or loss');
  if (errors.length) throw refused(errors);
  return db.transaction(async tx => {
    const before = await getSettings(tx, companyId);
    await tx
      .insert(financeSettings)
      .values({ companyId, retainedEarningsAccountId: retainedEarningsAccountId!, fxGainLossAccountId: fxGainLossAccountId!, updatedAt: new Date() })
      .onConflictDoUpdate({ target: financeSettings.companyId, set: { retainedEarningsAccountId: retainedEarningsAccountId!, fxGainLossAccountId: fxGainLossAccountId!, updatedAt: new Date() } });
    await audit(tx, session, companyId, 'finance_settings', companyId, 'UPDATE', before, input);
    return getSettings(tx, companyId);
  });
}
