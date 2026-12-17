import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { buildForecast, compareDecimal, FORECAST_DEFAULT_WEEKS, subtractDecimal, toScaled, fromScaled, type ForecastCheque, type ForecastPayable, type ForecastPayment, type ForecastReceivable } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { apOpenItems, arOpenItems, bankReconciliations, customerInvoices, customerReceipts, customers, paymentAllocations, receivedCheques, supplierCreditNotes, supplierInvoices, supplierPayments, suppliers } from '../db/schema.ts';
import { baseCurrencyOf } from './common.ts';
import { cashPosition } from './position.ts';

// The 13-week cash-flow forecast (plan T-19h, ADR 0008 section 31, defaults D-198 to D-207): read only, computed on request from
// the cash position, AP and AR open items, supplier payments and received cheques; nothing is stored and nothing is written. Every
// query runs on the caller's RLS handle and is filtered to the active company.

export async function cashForecast(db: Database, companyId: string, asOf: string, weeks = FORECAST_DEFAULT_WEEKS) {
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  const position = await cashPosition(db, companyId, asOf);
  const accounts = await Promise.all(
    position.accounts
      .filter(a => a.status === 'ACTIVE')
      .map(async a => {
        const [rec] = await db
          .select({ statementDate: bankReconciliations.statementDate, bankBalance: bankReconciliations.bankBalance })
          .from(bankReconciliations)
          .where(and(eq(bankReconciliations.bankAccountId, a.id), eq(bankReconciliations.status, 'SIGNED')))
          .orderBy(desc(bankReconciliations.statementDate))
          .limit(1);
        return { id: a.id, code: a.code, name: a.name, kind: a.kind, bookBalance: a.bookBalance, lastReconciledDate: rec?.statementDate ?? null, lastReconciledBalance: rec ? rec.bankBalance : null };
      })
  );

  // Supplier payments not yet released (D-202) and what their lines take off the open items (D-201).
  const payRows = await db
    .select({ p: supplierPayments, supplierName: suppliers.name })
    .from(supplierPayments)
    .innerJoin(suppliers, eq(suppliers.id, supplierPayments.supplierId))
    .where(and(eq(supplierPayments.companyId, companyId), inArray(supplierPayments.status, ['DRAFT', 'SUBMITTED', 'APPROVED'])));
  const approvedIds = payRows.filter(r => r.p.status === 'APPROVED').map(r => r.p.id);
  const inPayment = new Map<string, bigint>();
  if (approvedIds.length)
    for (const l of await db.select().from(paymentAllocations).where(and(inArray(paymentAllocations.paymentId, approvedIds), isNull(paymentAllocations.releasedAt))))
      inPayment.set(l.openItemId, (inPayment.get(l.openItemId) ?? 0n) + toScaled(l.amount, s));
  const payments: ForecastPayment[] = payRows.map(({ p, supplierName }) => ({
    id: p.id,
    number: p.reference ? `Payment ${p.reference}` : 'Payment (no number yet)',
    supplierName,
    paymentDate: p.paymentDate,
    currency: p.currency,
    amount: p.amount,
    status: p.status as ForecastPayment['status'],
    postDatedCheque: p.method === 'CHEQUE' && p.paymentDate > asOf
  }));

  const apRows = await db
    .select({ i: apOpenItems, supplierName: suppliers.name, invoiceNumber: supplierInvoices.number, onHold: supplierInvoices.onHold, noteNumber: supplierCreditNotes.number })
    .from(apOpenItems)
    .innerJoin(suppliers, eq(suppliers.id, apOpenItems.supplierId))
    .leftJoin(supplierInvoices, eq(supplierInvoices.id, apOpenItems.invoiceId))
    .leftJoin(supplierCreditNotes, eq(supplierCreditNotes.id, apOpenItems.creditNoteId))
    .where(and(eq(apOpenItems.companyId, companyId), eq(apOpenItems.status, 'OPEN')));
  const payables: ForecastPayable[] = apRows.map(({ i, supplierName, invoiceNumber, onHold, noteNumber }) => {
    // What is in an approved payment is counted by that payment, so only the rest of the item is placed by its due date.
    const outstanding = subtractDecimal(subtractDecimal(i.amount, i.settledAmount, s), fromScaled(inPayment.get(i.id) ?? 0n, s), s);
    return { id: i.id, number: invoiceNumber ?? noteNumber ?? '—', supplierName, dueDate: i.dueDate, currency: i.currency, outstanding, onHold: !!onHold, inApprovedPayment: inPayment.has(i.id) && compareDecimal(outstanding, '0', s) === 0 };
  });

  const arRows = await db
    .select({ i: arOpenItems, customerName: customers.name, number: customerInvoices.number })
    .from(arOpenItems)
    .innerJoin(customers, eq(customers.id, arOpenItems.customerId))
    .innerJoin(customerInvoices, eq(customerInvoices.id, arOpenItems.invoiceId))
    .where(and(eq(arOpenItems.companyId, companyId), eq(arOpenItems.status, 'OPEN')));
  const receivables: ForecastReceivable[] = arRows.map(({ i, customerName, number }) => ({ id: i.id, number: number ?? '—', customerId: i.customerId, customerName, dueDate: i.dueDate, currency: i.currency, outstanding: subtractDecimal(i.amount, i.settledAmount, s) }));

  const chequeRows = await db
    .select({ c: receivedCheques, customerName: customers.name, receiptStatus: customerReceipts.status })
    .from(receivedCheques)
    .innerJoin(customers, eq(customers.id, receivedCheques.customerId))
    .leftJoin(customerReceipts, eq(customerReceipts.id, receivedCheques.receiptId))
    .where(and(eq(receivedCheques.companyId, companyId), inArray(receivedCheques.status, ['HELD', 'DEPOSITED'])));
  const cheques: ForecastCheque[] = chequeRows
    .filter(r => r.c.status === 'HELD' || r.receiptStatus === 'DRAFT')
    .map(({ c, customerName }) => ({ id: c.id, number: c.number, customerId: c.customerId, customerName, chequeDate: c.chequeDate, currency: c.currency, amount: c.amount, status: c.status as ForecastCheque['status'] }));

  return buildForecast({ asOf, weeks, currency: base.code, scale: s, accounts, payables, payments, receivables, cheques });
}
