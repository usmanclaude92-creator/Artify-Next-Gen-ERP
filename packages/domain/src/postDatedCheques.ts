import { compareDecimal } from './decimal.ts';

// Post-dated cheques received and issued (plan T-19f, ADR 0008 section 27, defaults D-178 to D-187). Pure functions: the API
// service and the database guards apply the same rules. A received cheque stays off the ledger until it is deposited as a customer
// receipt (rule O2C-RCPT-1); an issued post-dated cheque posts only when its payment is released on or after its date (TR-PAY-1).

export const RECEIVED_CHEQUE_STATUSES = ['HELD', 'DEPOSITED', 'CLEARED', 'BOUNCED', 'RETURNED', 'CANCELLED'] as const;
export type ReceivedChequeStatus = (typeof RECEIVED_CHEQUE_STATUSES)[number];

/** The moves a received cheque may make (D-179 to D-183); CLEARED, BOUNCED, RETURNED and CANCELLED are final. */
export const RECEIVED_CHEQUE_MOVES: Readonly<Record<ReceivedChequeStatus, readonly ReceivedChequeStatus[]>> = {
  HELD: ['DEPOSITED', 'RETURNED', 'CANCELLED'],
  DEPOSITED: ['HELD', 'CLEARED', 'BOUNCED'],
  CLEARED: [],
  BOUNCED: [],
  RETURNED: [],
  CANCELLED: []
};

export const canMoveReceivedCheque = (from: ReceivedChequeStatus, to: ReceivedChequeStatus) => RECEIVED_CHEQUE_MOVES[from].includes(to);

export interface ReceivedChequeInput {
  amount: string;
  chequeDate: string;
  receivedDate: string;
  drawerBank: string;
  chequeNumber: string;
}

/** Why a received cheque cannot be recorded (D-178), or an empty list. */
export function receivedChequeErrors(input: ReceivedChequeInput, today: string, scale: number): string[] {
  const errors: string[] = [];
  if (compareDecimal(input.amount, '0', scale) <= 0) errors.push('The amount must be positive');
  if (!input.drawerBank.trim()) errors.push('Give the bank the cheque is drawn on');
  if (!input.chequeNumber.trim()) errors.push('Give the cheque number');
  if (input.receivedDate > today) errors.push('A cheque is not received in the future');
  return errors;
}

/** Why a held cheque cannot be deposited on a date (D-179), or an empty list. */
export function depositErrors(cheque: { status: ReceivedChequeStatus; chequeDate: string }, depositDate: string, today: string): string[] {
  const errors: string[] = [];
  if (cheque.status !== 'HELD') errors.push(`The cheque is ${cheque.status.toLowerCase()}; only a held cheque is deposited`);
  if (depositDate < cheque.chequeDate) errors.push(`The cheque is dated ${cheque.chequeDate}; it is deposited on or after that date (default D-179)`);
  if (depositDate > today) errors.push('A deposit is not dated in the future');
  return errors;
}

/** The last day of the maturity window (D-186): today plus the given number of days (default 7). */
export function dueWindowEnd(today: string, days = 7): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Cheques due by the end of the window, overdue first (D-186): held received cheques and post-dated issued cheques alike. */
export function chequesDue<T extends { chequeDate: string }>(cheques: readonly T[], today: string, days = 7): (T & { overdue: boolean })[] {
  const end = dueWindowEnd(today, days);
  return cheques
    .filter(c => c.chequeDate <= end)
    .map(c => ({ ...c, overdue: c.chequeDate < today }))
    .sort((a, b) => (a.chequeDate < b.chequeDate ? -1 : a.chequeDate > b.chequeDate ? 1 : 0));
}

/** Why an approved cheque payment cannot be issued as a post-dated cheque (D-184), or an empty list. */
export function postDatedIssueErrors(payment: { status: string; method: string; paymentDate: string; inRun: boolean }, today: string): string[] {
  const errors: string[] = [];
  if (payment.status !== 'APPROVED') errors.push(`The payment is ${payment.status.toLowerCase()}; only an approved payment is issued as a post-dated cheque`);
  if (payment.method !== 'CHEQUE') errors.push('Only a cheque payment is issued as a post-dated cheque');
  if (payment.paymentDate <= today) errors.push('The payment is not dated after today; release it instead (default D-184)');
  if (payment.inRun) errors.push('Payments in a run are not issued as post-dated cheques (default D-184)');
  return errors;
}
