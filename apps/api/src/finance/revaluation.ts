import { and, asc, eq, isNotNull, lte, sql } from 'drizzle-orm';
import { fromScaled, normalizeDecimal, rateOn, revaluationDifference, toScaled, type JournalLineInput } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { companies, currencies, exchangeRates, fiscalPeriods, glAccounts, journalEntries, journalLines } from '../db/schema.ts';
import { conflict, notFound } from '../errors.ts';
import type { Session } from '../session.ts';
import { getJournal, periodCode, postReversal, postSystemJournal, refused, type JournalDto } from './ledger.ts';
import { loadSettings } from './periods.ts';

// Plan T-16h (default D-38, owner decision Q-11): FX revaluation and intercompany tagging.
// - Every asset and liability posting account kept in a foreign currency is treated as monetary and revalued at the period-end
//   closing rate (the latest rate on or before the last day). The difference goes to the FX gain or loss account of the finance
//   settings. It is unrealised: the journal is reversed automatically on the first day of the next period.
// - Intercompany: lines carry the counterparty company; balances per counterparty are reported. Matching both companies'
//   books and eliminating on consolidation need a consolidation model the owner has not defined, so they are not built.

const SCALE = 3;
const trimZeros = (v: string) => (v.includes('.') ? v.replace(/0+$/, '').replace(/\.$/, '') : v);

/** Revalues the foreign-currency balances of the company at the end of `periodId` and posts the automatic reversal. */
export async function revalueForeignBalances(db: Database, session: Session, companyId: string, periodId: string): Promise<{ revaluation: JournalDto | null; reversal: JournalDto | null }> {
  return db.transaction(async tx => {
    const periods = (await tx.select().from(fiscalPeriods).where(eq(fiscalPeriods.companyId, companyId)).orderBy(asc(fiscalPeriods.startsOn)).for('update')).map(p => ({ ...p, code: periodCode(p) }));
    const index = periods.findIndex(p => p.id === periodId);
    if (index < 0) throw notFound('Fiscal period');
    const period = periods[index]!;
    const next = periods[index + 1];
    const errors: string[] = [];
    if (period.status !== 'OPEN') errors.push(`Period ${period.code} is ${period.status.toLowerCase()}; revalue an open period`);
    if (!next || next.status !== 'OPEN') errors.push(`The next period must exist and be open for the automatic reversal${next ? ` (${next.code} is ${next.status.toLowerCase()})` : ''}`);
    const reference = `FXR-${period.code}`;
    const [done] = await tx
      .select({ number: journalEntries.number })
      .from(journalEntries)
      .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.voucherType, 'FX_REVALUATION'), eq(journalEntries.reference, reference), eq(journalEntries.status, 'POSTED')));
    if (done) throw conflict('period_already_revalued', `Period ${period.code} was already revalued (${done.number})`);
    const settings = await loadSettings(tx, companyId);
    if (!settings) errors.push('Set the FX gain or loss account in the finance settings first');
    if (errors.length) throw refused(errors);

    const [company] = await tx.select({ base: companies.baseCurrency }).from(companies).where(eq(companies.id, companyId));
    const base = company!.base.trim();
    const scales = new Map((await tx.select().from(currencies)).map(c => [c.code.trim(), c.minorUnits]));
    const all = await tx.select().from(glAccounts).where(eq(glAccounts.companyId, companyId));
    const foreign = all.filter(a => a.currency && a.currency.trim() !== base && (a.accountClass === 'ASSET' || a.accountClass === 'LIABILITY') && !all.some(c => c.parentId === a.id));
    const fxAccount = all.find(a => a.id === settings!.fxGainLossAccountId)!;
    const rates = await tx.select().from(exchangeRates).where(and(eq(exchangeRates.companyId, companyId), lte(exchangeRates.rateDate, period.endsOn)));

    const lines: JournalLineInput[] = [];
    let net = 0n;
    for (const account of foreign) {
      const cur = account.currency!.trim();
      const [sums] = await tx
        .select({
          foreign: sql<string>`coalesce(sum(case when ${journalLines.currency} = ${cur} then ${journalLines.debit} - ${journalLines.credit} else 0 end), 0)::text`,
          base: sql<string>`coalesce(sum(${journalLines.baseDebit} - ${journalLines.baseCredit}), 0)::text`
        })
        .from(journalLines)
        .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
        .where(and(eq(journalLines.accountId, account.id), eq(journalEntries.status, 'POSTED'), lte(journalEntries.postingDate, period.endsOn)));
      const foreignScale = scales.get(cur) ?? 2;
      const foreignBalance = normalizeDecimal(trimZeros(sums!.foreign), foreignScale); // stored to 3 decimals; the currency has fewer
      const baseBalance = normalizeDecimal(sums!.base, SCALE);
      if (toScaled(foreignBalance, foreignScale) === 0n && toScaled(baseBalance, SCALE) === 0n) continue;
      const rate = rateOn(rates.filter(r => r.currency.trim() === cur), period.endsOn);
      if (!rate) {
        errors.push(`No ${cur} rate is set on or before ${period.endsOn} for account ${account.code}`);
        continue;
      }
      const diff = toScaled(revaluationDifference({ foreignBalance, foreignScale, baseBalance, baseScale: SCALE, rate: rate.rate }), SCALE);
      if (diff === 0n) continue;
      net += diff;
      const amount = fromScaled(diff < 0n ? -diff : diff, SCALE);
      lines.push({ accountCode: account.code, debit: diff > 0n ? amount : '0', credit: diff < 0n ? amount : '0', currency: base, description: `${cur} ${foreignBalance} at ${normalizeDecimal(rate.rate, 8)} (unrealised)` });
    }
    if (errors.length) throw refused(errors);
    if (lines.length === 0) return { revaluation: null, reversal: null };
    const amount = fromScaled(net < 0n ? -net : net, SCALE);
    if (net !== 0n) lines.push({ accountCode: fxAccount.code, debit: net < 0n ? amount : '0', credit: net > 0n ? amount : '0', description: `Unrealised exchange ${net > 0n ? 'gain' : 'loss'} ${period.code}` });

    const revaluation = await postSystemJournal(
      tx,
      session,
      companyId,
      { voucherType: 'FX_REVALUATION', date: period.endsOn, period, reference, narration: `Revaluation of foreign-currency balances at the ${period.code} closing rates (reversed on ${next!.startsOn})` },
      lines,
      'FX_REVALUE',
      { period: period.code }
    );
    const reversal = await postReversal(tx, session, companyId, revaluation, next!, next!.startsOn, 'automatic reversal of the unrealised revaluation');
    return { revaluation: await getJournal(tx, companyId, revaluation.id), reversal };
  });
}

/** Posted balances of the active company per intercompany counterparty, in the base currency (debit minus credit). */
export async function intercompanyBalances(db: Database, companyId: string, asOf: string | undefined) {
  const rows = await db
    .select({
      counterpartyId: journalLines.counterpartyCompanyId,
      debit: sql<string>`coalesce(sum(${journalLines.baseDebit}), 0)::text`,
      credit: sql<string>`coalesce(sum(${journalLines.baseCredit}), 0)::text`,
      lines: sql<number>`count(*)::int`
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
    .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.status, 'POSTED'), isNotNull(journalLines.counterpartyCompanyId), asOf ? lte(journalEntries.postingDate, asOf) : undefined))
    .groupBy(journalLines.counterpartyCompanyId);
  const names = await db.select({ id: companies.id, code: companies.code, name: companies.name }).from(companies);
  return rows
    .map(r => {
      const debit = normalizeDecimal(r.debit, SCALE);
      const credit = normalizeDecimal(r.credit, SCALE);
      const c = names.find(n => n.id === r.counterpartyId);
      return { counterpartyCode: c?.code ?? '(not visible)', counterpartyName: c?.name ?? '', lines: r.lines, debit, credit, balance: fromScaled(toScaled(debit, SCALE) - toScaled(credit, SCALE), SCALE) };
    })
    .sort((a, b) => a.counterpartyCode.localeCompare(b.counterpartyCode));
}
