// T-17g (ADR 0006 section 18, defaults D-85 to D-88): AP aging and the payment proposal for Treasury, computed from the open
// items on every request. Read only. Since T-19a, partly paid items count with what is still open.

import { agePayables, paymentProposal, subtractDecimal, type PayableItem } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { baseCurrencyOf, currencyScaleOf } from './common.ts';
import { listOpenItems } from './documents.ts';

async function openPayables(db: Database, companyId: string) {
  const base = await baseCurrencyOf(db, companyId);
  const rows = await listOpenItems(db, companyId, { status: 'OPEN' });
  const scales = new Map<string, number>([[base.code, base.scale]]);
  for (const r of rows) if (!scales.has(r.currency)) scales.set(r.currency, await currencyScaleOf(db, r.currency));
  const items: PayableItem[] = rows.map(r => ({
    id: r.id,
    documentType: r.documentType,
    documentNumber: r.documentNumber,
    invoiceNumber: r.invoiceNumber,
    supplierId: r.supplierId,
    supplierName: r.supplierName,
    dueDate: r.dueDate,
    currency: r.currency,
    // T-19a (D-133): only what is still open is aged and proposed; settlements are in the base currency.
    amount: subtractDecimal(r.amount, r.settledAmount, scales.get(r.currency) ?? base.scale),
    baseAmount: subtractDecimal(r.baseAmount, r.settledAmount, base.scale),
    onHold: r.onHold
  }));
  return { base, items, scaleOf: (c: string) => scales.get(c) ?? base.scale };
}

export async function payablesAging(db: Database, companyId: string, asOf: string) {
  const { base, items, scaleOf } = await openPayables(db, companyId);
  return { currency: base.code, ...agePayables(items, asOf, scaleOf, base.scale) };
}

export async function payablesProposal(db: Database, companyId: string, payBy: string) {
  const { base, items, scaleOf } = await openPayables(db, companyId);
  return { currency: base.code, ...paymentProposal(items, payBy, scaleOf, base.scale) };
}
