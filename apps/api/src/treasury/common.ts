import { canTreasury, checkPostingPeriod, currentPostingPeriod, postingDateFor, type TreasuryAction } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { AppError, forbidden } from '../errors.ts';
import { loadPeriods } from '../finance/ledger.ts';
import type { Session } from '../session.ts';
import { today } from '../p2p/common.ts';

// Shared helpers of banking and treasury (plan T-19a, docs/adr/0008-t19-banking-treasury-plan.md, defaults D-129 to D-138). The
// audit, posting-event, currency and numbering helpers of the procure-to-pay slice are reused as they are.
export { baseCurrencyOf, findPostingEvent, p2pAudit as treasuryAudit, recordPostingEvent, settingsOf, sodRefused, today, yearOf } from '../p2p/common.ts';

/** The active company, once the session's roles there allow the treasury action (default D-130). */
export function treasuryCompany(session: Session, action: TreasuryAction): string {
  if (!session.principal || !session.companyId) throw forbidden('company_required', 'Choose a company you belong to (X-Company-Id) for this action');
  if (!canTreasury(session.principal.roles, action)) throw forbidden('permission_denied', `Your roles in this company do not allow ${action} in banking and treasury`);
  return session.companyId;
}

export const canDoTreasury = (session: Session, action: TreasuryAction) => !!session.principal && canTreasury(session.principal.roles, action);

/** A business rule refused the request; nothing was changed. */
export const treasuryRefused = (errors: string[]) =>
  new AppError(422, 'treasury_refused', 'The request was refused', errors.join('; '), { errors: errors.map(message => ({ in: 'body', path: '', message })) });

/** The open period containing `date`. */
export async function openPeriodFor(db: Database, companyId: string, date: string) {
  const period = (await loadPeriods(db, companyId)).find(p => date >= p.startsOn && date <= p.endsOn);
  const errors = checkPostingPeriod(date, period);
  if (errors.length || !period) throw treasuryRefused(errors);
  return period;
}

/** Reversals post in the earliest open period, on today's date when it falls inside it (as journal reversals do). */
export async function reversalPeriod(db: Database, companyId: string) {
  const period = currentPostingPeriod(await loadPeriods(db, companyId));
  if (!period) throw treasuryRefused(['There is no open fiscal period to post the reversal to']);
  return { period, date: postingDateFor(period, today()) };
}
