import { and, eq } from 'drizzle-orm';
import { canO2C, checkPostingPeriod, compareDecimal, currentPostingPeriod, postingDateFor, type O2CAction } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { financeDimensions, glAccounts, salesSettings, taxCodes } from '../db/schema.ts';
import { AppError, forbidden } from '../errors.ts';
import { loadPeriods } from '../finance/ledger.ts';
import type { Session } from '../session.ts';
import { today } from '../p2p/common.ts';

// Shared helpers of the order-to-cash slice (plan T-18a, docs/adr/0007-t18-order-to-cash-plan.md, defaults D-89 to D-99). The
// audit, posting-event, currency and numbering helpers of the procure-to-pay slice are reused as they are.
export { baseCurrencyOf, findPostingEvent, p2pAudit as o2cAudit, pgCode, recordPostingEvent, sodRefused, today, yearOf } from '../p2p/common.ts';

/** The active company, once the session's roles there allow the O2C action (default D-94). */
export function o2cCompany(session: Session, action: O2CAction): string {
  if (!session.principal || !session.companyId) throw forbidden('company_required', 'Choose a company you belong to (X-Company-Id) for this action');
  if (!canO2C(session.principal.roles, action)) throw forbidden('permission_denied', `Your roles in this company do not allow ${action} in sales and receivables`);
  return session.companyId;
}

export const canDo = (session: Session, action: O2CAction) => !!session.principal && canO2C(session.principal.roles, action);

/** A business rule refused the request; nothing was changed. */
export const o2cRefused = (errors: string[]) =>
  new AppError(422, 'o2c_refused', 'The request was refused', errors.join('; '), { errors: errors.map(message => ({ in: 'body', path: '', message })) });

/** The AR control account. A company without it cannot use sales and receivables on the server yet. */
export async function salesSettingsOf(db: Database, companyId: string): Promise<{ arAccountId: string; arAccountCode: string }> {
  const [row] = await db.select({ arAccountId: salesSettings.arAccountId, code: glAccounts.code }).from(salesSettings).innerJoin(glAccounts, eq(glAccounts.id, salesSettings.arAccountId)).where(eq(salesSettings.companyId, companyId));
  if (!row) throw o2cRefused(['Sales and receivables are not set up for this company (no receivables control account)']);
  return { arAccountId: row.arAccountId, arAccountCode: row.code };
}

/** The period an O2C document posts to: the one containing its date, which must be open. */
export async function openPeriodFor(db: Database, companyId: string, date: string) {
  const period = (await loadPeriods(db, companyId)).find(p => date >= p.startsOn && date <= p.endsOn);
  const errors = checkPostingPeriod(date, period);
  if (errors.length || !period) throw o2cRefused(errors);
  return period;
}

/** Reversals post in the earliest open period, on today's date when it falls inside it (as journal reversals do). */
export async function reversalPeriod(db: Database, companyId: string) {
  const period = currentPostingPeriod(await loadPeriods(db, companyId));
  if (!period) throw o2cRefused(['There is no open fiscal period to post the reversal to']);
  return { period, date: postingDateFor(period, today()) };
}

type TaxCode = typeof taxCodes.$inferSelect;

/** The row of a tax code in force on `date` (codes are dated, D-96); refused when none is, or it cannot be used on a sale. */
export function taxCodeOn(taxes: TaxCode[], code: string, date: string, where: string, errors: string[]): TaxCode | undefined {
  const rows = taxes.filter(t => t.code === code);
  if (!rows.length) {
    errors.push(`${where}: tax code ${code} does not exist`);
    return undefined;
  }
  const tax = rows.find(t => t.isActive && t.effectiveFrom <= date && (t.effectiveTo === null || t.effectiveTo >= date));
  if (!tax) errors.push(`${where}: tax code ${code} is not in force on ${date}`);
  else if (tax.treatment === 'REVERSE_CHARGE') errors.push(`${where}: a reverse-charge tax code does not apply to a sale`);
  else if (compareDecimal(tax.rate, '0', 4) !== 0 && !tax.outputAccountId) errors.push(`${where}: tax code ${code} has no output VAT account`);
  return tax;
}

/** Revenue accounts and dimensions a sales line may use (D-89): an active posting revenue account, never a control account. */
export async function lineReferences(db: Database, companyId: string) {
  const accounts = await db.select().from(glAccounts).where(eq(glAccounts.companyId, companyId));
  const taxes = await db.select().from(taxCodes).where(eq(taxCodes.companyId, companyId));
  const dims = await db.select().from(financeDimensions).where(eq(financeDimensions.companyId, companyId));
  const revenueAccount = (code: string, where: string, errors: string[]) => {
    const account = accounts.find(a => a.code === code);
    if (!account) errors.push(`${where}: account ${code} does not exist`);
    else if (!account.isActive) errors.push(`${where}: account ${code} is inactive`);
    else if (accounts.some(c => c.parentId === account.id)) errors.push(`${where}: account ${code} is a header account; choose a posting account`);
    else if (account.controlKind) errors.push(`${where}: account ${code} is a control account`);
    else if (account.accountClass !== 'REVENUE') errors.push(`${where}: account ${code} is not a revenue account`);
    return account;
  };
  const dimension = (code: string | undefined, kind: 'COST_CENTER' | 'PROFIT_CENTER', where: string, errors: string[]) => {
    if (!code) return null;
    const d = dims.find(x => x.code === code && x.kind === kind && x.isActive);
    if (!d) errors.push(`${where}: ${kind === 'COST_CENTER' ? 'cost centre' : 'profit centre'} ${code} does not exist or is inactive`);
    return d?.id ?? null;
  };
  const codeOf = (id: string | null) => (id ? (accounts.find(a => a.id === id)?.code ?? dims.find(d => d.id === id)?.code ?? taxes.find(t => t.id === id)?.code ?? null) : null);
  return { accounts, taxes, dims, revenueAccount, dimension, codeOf };
}

export async function accountByCode(db: Database, companyId: string, code: string) {
  const [row] = await db.select().from(glAccounts).where(and(eq(glAccounts.companyId, companyId), eq(glAccounts.code, code)));
  return row;
}
