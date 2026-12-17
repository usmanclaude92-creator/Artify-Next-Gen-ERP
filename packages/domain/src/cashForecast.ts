// The 13-week cash-flow forecast (plan T-19h, ADR 0008 section 31, defaults D-198 to D-207). Pure functions over exact decimal
// strings: computed on request from server data, never stored. Nothing here invents an assumption: receivables arrive on their due
// dates (no collection delay), overdue receivables are not assumed to arrive, overdue payables fall in the first week, and whatever is
// left out is returned with its total so the screen can say so.

import { addDecimal, compareDecimal, normalizeDecimal, subtractDecimal, sumDecimal, toScaled, fromScaled } from './decimal.ts';

export const FORECAST_DEFAULT_WEEKS = 13;
export const FORECAST_MAX_WEEKS = 13;

export interface ForecastWeek {
  week: number;
  startDate: string;
  endDate: string;
}

const DAY = 86_400_000;
const parse = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** D-199: week 1 runs from the as-at date to the following Sunday (the as-at date itself when it is a Sunday); later weeks Monday to Sunday. */
export function forecastWeeks(asOf: string, weeks: number): ForecastWeek[] {
  const start = parse(asOf);
  const weekday = new Date(start).getUTCDay(); // 0 = Sunday
  let end = start + ((7 - weekday) % 7) * DAY;
  const out: ForecastWeek[] = [{ week: 1, startDate: asOf, endDate: iso(end) }];
  for (let w = 2; w <= weeks; w++) {
    const s = end + DAY;
    end = s + 6 * DAY;
    out.push({ week: w, startDate: iso(s), endDate: iso(end) });
  }
  return out;
}

/** The index of the week a date falls in: a date on or before the end of week 1 (past dates included) is week 1; null past the horizon. */
export function weekIndex(weeks: readonly ForecastWeek[], date: string): number | null {
  for (let i = 0; i < weeks.length; i++) if (date <= weeks[i]!.endDate) return i;
  return null;
}

export interface ForecastAccount {
  id: string;
  code: string;
  name: string;
  kind: 'BANK' | 'CASH';
  bookBalance: string;
  lastReconciledDate: string | null;
  lastReconciledBalance: string | null;
}

export interface ForecastPayable {
  id: string;
  number: string;
  supplierName: string;
  dueDate: string;
  currency: string;
  /** Amount less settled; negative for a credit or debit note. */
  outstanding: string;
  onHold: boolean;
  /** In a supplier payment that is approved but not released: counted by that payment instead (D-201). */
  inApprovedPayment: boolean;
}

export interface ForecastPayment {
  id: string;
  number: string;
  supplierName: string;
  paymentDate: string;
  currency: string;
  amount: string;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED';
  postDatedCheque: boolean;
}

export interface ForecastReceivable {
  id: string;
  number: string;
  customerId: string;
  customerName: string;
  dueDate: string;
  currency: string;
  outstanding: string;
}

export interface ForecastCheque {
  id: string;
  number: string;
  customerId: string;
  customerName: string;
  chequeDate: string;
  currency: string;
  amount: string;
  /** HELD: counted by its date and replaces the customer's items (D-204); DEPOSITED with a draft receipt: counted in week 1. */
  status: 'HELD' | 'DEPOSITED';
}

export interface ForecastInput {
  asOf: string;
  weeks: number;
  currency: string;
  scale: number;
  accounts: readonly ForecastAccount[];
  payables: readonly ForecastPayable[];
  payments: readonly ForecastPayment[];
  receivables: readonly ForecastReceivable[];
  cheques: readonly ForecastCheque[];
}

export type ForecastDocumentKind = 'PAYABLE' | 'PAYMENT' | 'RECEIVABLE' | 'CHEQUE';
export interface ForecastDocument {
  kind: ForecastDocumentKind;
  id: string;
  number: string;
  party: string;
  date: string;
  amount: string;
  note?: string;
}

export interface ForecastWeekRow extends ForecastWeek {
  opening: string;
  receivables: string;
  cheques: string;
  inflows: string;
  payables: string;
  payments: string;
  outflows: string;
  net: string;
  closing: string;
  negative: boolean;
  documents: ForecastDocument[];
}

/**
 * D-204: held cheques take the place of the same customer's open items for the same amount, earliest due first, so cash is never
 * counted twice. Returns the items with what is left of them (items brought to zero are dropped).
 */
export function applyHeldCheques(items: readonly ForecastReceivable[], cheques: readonly ForecastCheque[], scale: number): ForecastReceivable[] {
  const cover = new Map<string, bigint>();
  for (const c of cheques) if (c.status === 'HELD') cover.set(c.customerId, (cover.get(c.customerId) ?? 0n) + toScaled(c.amount, scale));
  const sorted = [...items].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.number.localeCompare(b.number));
  const out: ForecastReceivable[] = [];
  for (const item of sorted) {
    const left = cover.get(item.customerId) ?? 0n;
    const amount = toScaled(item.outstanding, scale);
    const taken = left > amount ? amount : left;
    if (taken > 0n) cover.set(item.customerId, left - taken);
    if (amount - taken > 0n) out.push({ ...item, outstanding: fromScaled(amount - taken, scale) });
  }
  return out;
}

export function buildForecast(input: ForecastInput) {
  const { asOf, currency, scale: s } = input;
  const weeks = forecastWeeks(asOf, Math.min(Math.max(1, Math.trunc(input.weeks)), FORECAST_MAX_WEEKS));
  const base = (c: string) => c.trim() === currency;
  const foreign = new Map<string, { currency: string; payables: string; payments: string; receivables: string; cheques: string }>();
  const addForeign = (c: string, key: 'payables' | 'payments' | 'receivables' | 'cheques', amount: string) => {
    const code = c.trim();
    const row = foreign.get(code) ?? { currency: code, payables: '0', payments: '0', receivables: '0', cheques: '0' };
    row[key] = addDecimal(row[key], amount, 3);
    foreign.set(code, row);
  };
  const buckets = weeks.map(() => ({ receivables: [] as string[], cheques: [] as string[], payables: [] as string[], payments: [] as string[], documents: [] as ForecastDocument[] }));
  const later = { receivables: [] as string[], cheques: [] as string[], payables: [] as string[], payments: [] as string[] };
  const place = (date: string, key: 'receivables' | 'cheques' | 'payables' | 'payments', doc: ForecastDocument) => {
    const i = weekIndex(weeks, date);
    if (i === null) later[key].push(doc.amount);
    else {
      buckets[i]![key].push(doc.amount);
      buckets[i]!.documents.push(doc);
    }
  };

  // Payables (D-201): held invoices and foreign items left out; items in an approved payment are counted by that payment.
  const held: string[] = [];
  for (const p of input.payables) {
    if (compareDecimal(p.outstanding, '0', s) === 0) continue;
    if (!base(p.currency)) addForeign(p.currency, 'payables', p.outstanding);
    else if (p.onHold) held.push(p.outstanding);
    else if (!p.inApprovedPayment) place(p.dueDate, 'payables', { kind: 'PAYABLE', id: p.id, number: p.number, party: p.supplierName, date: p.dueDate, amount: normalizeDecimal(p.outstanding, s), ...(p.dueDate < asOf ? { note: 'overdue' } : {}) });
  }
  // Approved payments (D-202); drafts and submitted ones are only totalled.
  const unapproved: string[] = [];
  for (const p of input.payments) {
    if (!base(p.currency)) {
      if (p.status === 'APPROVED') addForeign(p.currency, 'payments', p.amount);
      continue;
    }
    if (p.status !== 'APPROVED') unapproved.push(p.amount);
    else place(p.paymentDate, 'payments', { kind: 'PAYMENT', id: p.id, number: p.number, party: p.supplierName, date: p.paymentDate, amount: normalizeDecimal(p.amount, s), ...(p.postDatedCheque ? { note: 'post-dated cheque' } : {}) });
  }
  // Receivables (D-203, D-204): held cheques replace the customer's items first; overdue ones are not assumed to arrive.
  const baseCheques = input.cheques.filter(c => base(c.currency));
  for (const c of input.cheques) if (!base(c.currency)) addForeign(c.currency, 'cheques', c.amount);
  const overdue: string[] = [];
  const remaining = applyHeldCheques(input.receivables.filter(r => base(r.currency)), baseCheques, s);
  for (const r of input.receivables) if (!base(r.currency)) addForeign(r.currency, 'receivables', r.outstanding);
  for (const r of remaining) {
    if (r.dueDate < asOf) overdue.push(r.outstanding);
    else place(r.dueDate, 'receivables', { kind: 'RECEIVABLE', id: r.id, number: r.number, party: r.customerName, date: r.dueDate, amount: normalizeDecimal(r.outstanding, s) });
  }
  for (const c of baseCheques) {
    const date = c.status === 'DEPOSITED' ? asOf : c.chequeDate;
    place(date, 'cheques', { kind: 'CHEQUE', id: c.id, number: c.number, party: c.customerName, date: c.chequeDate, amount: normalizeDecimal(c.amount, s), note: c.status === 'DEPOSITED' ? 'deposited, receipt not posted' : 'held cheque' });
  }

  const opening = sumDecimal(input.accounts.map(a => a.bookBalance), s);
  let balance = opening;
  const rows: ForecastWeekRow[] = weeks.map((w, i) => {
    const b = buckets[i]!;
    const receivables = sumDecimal(b.receivables, s);
    const cheques = sumDecimal(b.cheques, s);
    const payables = sumDecimal(b.payables, s);
    const payments = sumDecimal(b.payments, s);
    const inflows = addDecimal(receivables, cheques, s);
    const outflows = addDecimal(payables, payments, s);
    const net = subtractDecimal(inflows, outflows, s);
    const start = balance;
    balance = addDecimal(balance, net, s);
    return { ...w, opening: start, receivables, cheques, inflows, payables, payments, outflows, net, closing: balance, negative: compareDecimal(balance, '0', s) < 0, documents: b.documents.sort((x, y) => x.date.localeCompare(y.date) || x.number.localeCompare(y.number)) };
  });
  const total = (key: 'receivables' | 'cheques' | 'payables' | 'payments' | 'inflows' | 'outflows' | 'net') => sumDecimal(rows.map(r => r[key]), s);
  return {
    asOf,
    currency,
    weeks: rows.length,
    opening,
    accounts: input.accounts.map(a => ({ ...a, bookBalance: normalizeDecimal(a.bookBalance, s), neverReconciled: a.kind === 'BANK' && !a.lastReconciledDate })),
    rows,
    totals: { receivables: total('receivables'), cheques: total('cheques'), payables: total('payables'), payments: total('payments'), inflows: total('inflows'), outflows: total('outflows'), net: total('net'), closing: balance },
    negativeWeeks: rows.filter(r => r.negative).map(r => r.week),
    afterHorizon: {
      inflows: sumDecimal([...later.receivables, ...later.cheques], s),
      outflows: sumDecimal([...later.payables, ...later.payments], s)
    },
    excluded: {
      heldPayables: sumDecimal(held, s),
      overdueReceivables: sumDecimal(overdue, s),
      unapprovedPayments: sumDecimal(unapproved, s),
      foreignCurrency: [...foreign.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
      notIncluded: ['Uninvoiced sales and purchase orders', 'Recurring journals', 'Payroll', 'VAT returns', 'Loan and interest repayments', 'Facility drawdowns and guarantee claims', 'Bank entries not yet posted']
    }
  };
}

export type CashForecast = ReturnType<typeof buildForecast>;
