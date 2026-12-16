import { and, desc, eq, inArray } from 'drizzle-orm';
import { customerStatement, daysPastDue, dunningLetters as draftLetters, subtractDecimal, sumDecimal, type StatementMovement } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { allocateNumber } from '../db/numbering.ts';
import { arOpenItems, customerCreditNotes, customerInvoices, customerReceipts, customers, dunningLetters, dunningRuns, journalEntries } from '../db/schema.ts';
import { notFound } from '../errors.ts';
import type { Session } from '../session.ts';
import { baseCurrencyOf, o2cAudit, o2cRefused, today, yearOf, requireBaseCurrencyCustomer } from './common.ts';
import { unappliedCash } from './receipts.ts';

// Dunning and customer statements (plan T-18f, defaults D-116 to D-119). A dunning run computes, on a date, one letter per customer
// with an outstanding invoice past due, at the level of the oldest one (1 to 30 days, 31 to 60, over 60), and keeps the letters as
// issued; nothing is sent, charged or posted. A customer statement is computed from the posted documents on request.

type Run = typeof dunningRuns.$inferSelect;

/** The outstanding open items of the company (or of one customer), with their invoice numbers. */
async function outstandingItems(db: Database, companyId: string, customerId?: string) {
  const rows = await db
    .select({ item: arOpenItems, customerName: customers.name, invoiceNumber: customerInvoices.number })
    .from(arOpenItems)
    .innerJoin(customers, eq(customers.id, arOpenItems.customerId))
    .innerJoin(customerInvoices, eq(customerInvoices.id, arOpenItems.invoiceId))
    .where(and(eq(arOpenItems.companyId, companyId), eq(arOpenItems.status, 'OPEN'), customerId ? eq(arOpenItems.customerId, customerId) : undefined));
  return rows;
}

/** Days the customer's oldest outstanding item is past due today (0 when nothing is overdue): the credit check uses it (D-118). */
export async function oldestOverdueDays(db: Database, companyId: string, customerId: string, asOf = today()): Promise<number> {
  const rows = await outstandingItems(db, companyId, customerId);
  return rows.reduce((max, r) => (r.item.settledAmount !== r.item.amount ? Math.max(max, daysPastDue(r.item.dueDate, asOf)) : max), 0);
}

async function runDto(db: Database, run: Run) {
  const letters = await db
    .select({ letter: dunningLetters, customerName: customers.name, customerCode: customers.code })
    .from(dunningLetters)
    .innerJoin(customers, eq(customers.id, dunningLetters.customerId))
    .where(eq(dunningLetters.runId, run.id));
  return {
    id: run.id,
    number: run.number,
    asOf: run.asOf,
    currency: run.currency.trim(),
    letterCount: run.letterCount,
    overdueTotal: run.overdueTotal,
    createdByLabel: run.createdByLabel,
    createdAt: run.createdAt.toISOString(),
    letters: letters
      .map(l => ({
        id: l.letter.id,
        customerId: l.letter.customerId,
        customerCode: l.customerCode,
        customerName: l.customerName,
        level: l.letter.level,
        oldestDaysOverdue: l.letter.oldestDaysOverdue,
        overdueAmount: l.letter.overdueAmount,
        unappliedCredit: l.letter.unappliedCredit,
        items: l.letter.items as { invoiceNumber: string; dueDate: string; daysOverdue: number; outstanding: string }[]
      }))
      .sort((a, b) => b.level - a.level || a.customerName.localeCompare(b.customerName))
  };
}

/** Runs dunning on a date no later than today (D-117): one letter per customer with overdue items, kept as issued. */
export async function createDunningRun(db: Database, session: Session, companyId: string, input: { asOf?: string | undefined }) {
  const asOf = input.asOf ?? today();
  if (asOf > today()) throw o2cRefused(['A dunning run cannot be dated in the future']);
  const base = await baseCurrencyOf(db, companyId);
  // D-127: dunning covers customers kept in the base currency only.
  const rows = (await outstandingItems(db, companyId)).filter(r => r.item.currency.trim() === base.code);
  const items = rows.map(r => ({ openItemId: r.item.id, customerId: r.item.customerId, customerName: r.customerName, invoiceNumber: r.invoiceNumber ?? '', dueDate: r.item.dueDate, outstanding: subtractDecimal(r.item.amount, r.item.settledAmount, base.scale) }));
  const letters = draftLetters(items, await unappliedCash(db, companyId, base.scale), asOf, base.scale);
  if (letters.length === 0) throw o2cRefused([`No customer has an invoice past due on ${asOf}; nothing to dun`]);
  return db.transaction(async tx => {
    const number = await allocateNumber(tx, companyId, 'DUN', yearOf(asOf));
    const [run] = await tx
      .insert(dunningRuns)
      .values({ tenantId: session.tenantId, companyId, number, asOf, currency: base.code, letterCount: letters.length, overdueTotal: sumDecimal(letters.map(l => l.overdueAmount), base.scale), createdBy: session.user.id, createdByLabel: session.actorLabel })
      .returning();
    await tx.insert(dunningLetters).values(
      letters.map(l => ({
        runId: run!.id,
        companyId,
        customerId: l.customerId,
        level: l.level,
        oldestDaysOverdue: l.oldestDaysOverdue,
        overdueAmount: l.overdueAmount,
        unappliedCredit: l.unappliedCredit,
        items: l.items.map(i => ({ invoiceNumber: i.invoiceNumber, dueDate: i.dueDate, daysOverdue: i.daysOverdue, outstanding: i.outstanding }))
      }))
    );
    const dto = await runDto(tx, run!);
    await o2cAudit(tx, session, companyId, 'dunning_run', run!.id, 'CREATE', null, { number, asOf, letters: letters.map(l => ({ customer: l.customerName, level: l.level, overdue: l.overdueAmount })) });
    return dto;
  });
}

export async function getDunningRun(db: Database, companyId: string, id: string) {
  const [run] = await db.select().from(dunningRuns).where(and(eq(dunningRuns.id, id), eq(dunningRuns.companyId, companyId)));
  if (!run) throw notFound('Dunning run');
  return runDto(db, run);
}

export async function listDunningRuns(db: Database, companyId: string) {
  const runs = await db.select().from(dunningRuns).where(eq(dunningRuns.companyId, companyId)).orderBy(desc(dunningRuns.createdAt)).limit(50);
  return Promise.all(runs.map(r => runDto(db, r)));
}

/**
 * A customer statement (D-119) from `from` to `to`: every posted invoice (debit), receipt and credit note (credit), and the
 * reversal of any of them on its reversal journal's posting date, with the opening and closing balance and a running balance.
 */
export async function statementOf(db: Database, companyId: string, customerId: string, range: { from?: string | undefined; to?: string | undefined }) {
  const [customer] = await db.select().from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
  if (!customer) throw notFound('Customer');
  const to = range.to ?? today();
  const from = range.from ?? `${to.slice(0, 7)}-01`;
  if (from > to) throw o2cRefused(['The statement must start on or before its end']);
  await requireBaseCurrencyCustomer(db, companyId, customer, 'Customer statements');
  const base = await baseCurrencyOf(db, companyId);
  const zero = '0';
  const posted = ['POSTED', 'REVERSED'] as const;
  const [invoices, receipts, notes] = await Promise.all([
    db.select().from(customerInvoices).where(and(eq(customerInvoices.companyId, companyId), eq(customerInvoices.customerId, customerId), inArray(customerInvoices.status, [...posted]))),
    db.select().from(customerReceipts).where(and(eq(customerReceipts.companyId, companyId), eq(customerReceipts.customerId, customerId), inArray(customerReceipts.status, [...posted]))),
    db.select().from(customerCreditNotes).where(and(eq(customerCreditNotes.companyId, companyId), eq(customerCreditNotes.customerId, customerId), inArray(customerCreditNotes.status, [...posted])))
  ]);
  const reversalIds = [...invoices, ...receipts, ...notes].map(d => d.reversalJournalId).filter((x): x is string => !!x);
  const reversals = reversalIds.length ? await db.select({ id: journalEntries.id, postingDate: journalEntries.postingDate }).from(journalEntries).where(inArray(journalEntries.id, reversalIds)) : [];
  const reversedOn = (id: string | null) => reversals.find(r => r.id === id)?.postingDate ?? null;
  const movements: StatementMovement[] = [];
  for (const i of invoices) {
    movements.push({ date: i.invoiceDate, kind: 'INVOICE', reference: i.number ?? '', debit: i.grossTotal, credit: zero });
    const on = reversedOn(i.reversalJournalId);
    if (on) movements.push({ date: on, kind: 'INVOICE_REVERSAL', reference: i.number ?? '', debit: zero, credit: i.grossTotal });
  }
  for (const r of receipts) {
    movements.push({ date: r.receiptDate, kind: 'RECEIPT', reference: r.number ?? '', debit: zero, credit: r.amount });
    const on = reversedOn(r.reversalJournalId);
    if (on) movements.push({ date: on, kind: 'RECEIPT_REVERSAL', reference: r.number ?? '', debit: r.amount, credit: zero });
  }
  for (const n of notes) {
    movements.push({ date: n.creditDate, kind: 'CREDIT_NOTE', reference: n.number ?? '', debit: zero, credit: n.grossTotal });
    const on = reversedOn(n.reversalJournalId);
    if (on) movements.push({ date: on, kind: 'CREDIT_NOTE_REVERSAL', reference: n.number ?? '', debit: n.grossTotal, credit: zero });
  }
  const rows = await outstandingItems(db, companyId, customerId);
  const open = rows
    .map(r => ({ invoiceNumber: r.invoiceNumber ?? '', dueDate: r.item.dueDate, daysOverdue: Math.max(0, daysPastDue(r.item.dueDate, to)), outstanding: subtractDecimal(r.item.amount, r.item.settledAmount, base.scale) }))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return {
    customerId: customer.id,
    customerCode: customer.code,
    customerName: customer.name,
    currency: base.code,
    ...customerStatement(movements, from, to, base.scale),
    openItems: open
  };
}
