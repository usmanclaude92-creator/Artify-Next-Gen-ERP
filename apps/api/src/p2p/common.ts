import { and, eq } from 'drizzle-orm';
import { canP2P, rateOn, type P2PAction } from '@artify/domain';
import { writeAudit } from '../db/audit.ts';
import type { Database } from '../db/connect.ts';
import { companies, currencies, exchangeRates, glAccounts, postingEvents, procurementSettings } from '../db/schema.ts';
import { AppError, forbidden } from '../errors.ts';
import type { Session } from '../session.ts';

// Shared helpers of the procure-to-pay slice (plan T-17a, docs/adr/0006-t17-procure-to-pay-plan.md, defaults D-40 to D-55).

/** The active company, once the session's roles there allow the P2P action (default D-45). */
export function p2pCompany(session: Session, action: P2PAction): string {
  if (!session.principal || !session.companyId) throw forbidden('company_required', 'Choose a company you belong to (X-Company-Id) for this action');
  if (!canP2P(session.principal.roles, action)) throw forbidden('permission_denied', `Your roles in this company do not allow ${action} in purchasing and payables`);
  return session.companyId;
}

/** A business rule refused the request; nothing was changed. */
export const p2pRefused = (errors: string[]) =>
  new AppError(422, 'p2p_refused', 'The request was refused', errors.join('; '), { errors: errors.map(message => ({ in: 'body', path: '', message })) });

/** Segregation of duties (default D-45). */
export const sodRefused = (message: string) => forbidden('segregation_of_duties', message);

export const pgCode = (error: unknown) => (error as { cause?: { code?: string }; code?: string })?.cause?.code ?? (error as { code?: string })?.code;

export async function p2pAudit(tx: Database, session: Session, companyId: string, entity: string, entityId: string, action: string, before: unknown, after: unknown) {
  await writeAudit(tx, {
    tenantId: session.tenantId,
    companyId,
    actorUserId: session.user.id,
    actorLabel: session.actorLabel,
    entity,
    entityId,
    action,
    before: before ?? null,
    after: after ?? null,
    requestId: session.requestId
  });
}

/** The company's base currency and its decimals. */
export async function baseCurrencyOf(db: Database, companyId: string): Promise<{ code: string; scale: number }> {
  const [row] = await db.select({ code: companies.baseCurrency, scale: currencies.minorUnits }).from(companies).innerJoin(currencies, eq(currencies.code, companies.baseCurrency)).where(eq(companies.id, companyId));
  if (!row) throw p2pRefused(['The company has no base currency']);
  return { code: row.code.trim(), scale: row.scale };
}

export interface P2PSettings {
  grirAccountId: string;
  grirAccountCode: string;
  apAccountId: string;
  apAccountCode: string;
  tolerances: { pricePercent: string; quantityPercent: string; vatAmount: string };
}

/** GR/IR and AP control accounts and match tolerances. A company without them cannot use purchasing yet. */
export async function settingsOf(db: Database, companyId: string): Promise<P2PSettings> {
  const [row] = await db.select().from(procurementSettings).where(eq(procurementSettings.companyId, companyId));
  if (!row) throw p2pRefused(['Purchasing is not set up for this company (no GR/IR and payables control accounts)']);
  const accounts = await db.select({ id: glAccounts.id, code: glAccounts.code }).from(glAccounts).where(eq(glAccounts.companyId, companyId));
  const code = (id: string) => accounts.find(a => a.id === id)!.code;
  return {
    grirAccountId: row.grirAccountId,
    grirAccountCode: code(row.grirAccountId),
    apAccountId: row.apAccountId,
    apAccountCode: code(row.apAccountId),
    tolerances: { pricePercent: row.pricePercent, quantityPercent: row.quantityPercent, vatAmount: row.vatAmount }
  };
}

/** The decimals of a currency (T-17f: documents in a foreign currency are priced and matched at its own decimals, D-77). */
export async function currencyScaleOf(db: Database, code: string): Promise<number> {
  const [row] = await db.select({ scale: currencies.minorUnits }).from(currencies).where(eq(currencies.code, code));
  if (!row) throw p2pRefused([`Currency ${code} is not supported`]);
  return row.scale;
}

/** The rate in force on `date` (the latest on or before it, default D-33); refused when there is none (T-17f, D-77 to D-79). */
export async function rateInForce(db: Database, companyId: string, currency: string, date: string, what: string): Promise<string> {
  const rates = await db.select({ rateDate: exchangeRates.rateDate, rate: exchangeRates.rate }).from(exchangeRates).where(and(eq(exchangeRates.companyId, companyId), eq(exchangeRates.currency, currency)));
  const found = rateOn(rates, date);
  if (!found) throw p2pRefused([`No ${currency} exchange rate is set on or before ${date}; enter one in Finance before ${what}`]);
  return found.rate;
}

/**
 * The AP control account a supplier's invoices post to (T-17f, D-81): the configured one for the base currency, otherwise the one
 * active AP control account kept in the supplier's currency. Refused when there is none or more than one.
 */
export async function apAccountFor(db: Database, companyId: string, currency: string, base: string, settings: P2PSettings): Promise<{ id: string; code: string }> {
  if (currency === base) return { id: settings.apAccountId, code: settings.apAccountCode };
  const all = await db.select().from(glAccounts).where(eq(glAccounts.companyId, companyId));
  const found = all.filter(a => a.controlKind === 'AP' && a.isActive && a.currency?.trim() === currency && !all.some(c => c.parentId === a.id));
  if (found.length === 0) throw p2pRefused([`There is no active payables control account kept in ${currency}; Finance must set one up before purchases in ${currency} (default D-81)`]);
  if (found.length > 1) throw p2pRefused([`More than one payables control account is kept in ${currency} (${found.map(a => a.code).join(', ')}); Finance must keep exactly one (default D-81)`]);
  return { id: found[0]!.id, code: found[0]!.code };
}

/** The posting event of a document, if it already produced one (plan T-26: at most one per document and event). */
export async function findPostingEvent(db: Database, companyId: string, sourceType: string, sourceId: string, eventType: string) {
  const [row] = await db
    .select()
    .from(postingEvents)
    .where(and(eq(postingEvents.companyId, companyId), eq(postingEvents.sourceType, sourceType), eq(postingEvents.sourceId, sourceId), eq(postingEvents.eventType, eventType)));
  return row;
}

export async function recordPostingEvent(tx: Database, session: Session, companyId: string, event: { sourceType: string; sourceId: string; eventType: string; ruleId: string; journalId: string }) {
  await tx.insert(postingEvents).values({ tenantId: session.tenantId, companyId, ...event, createdBy: session.user.id, createdByLabel: session.actorLabel });
}

export const today = () => new Date().toISOString().slice(0, 10);
export const yearOf = (date: string) => Number(date.slice(0, 4));
