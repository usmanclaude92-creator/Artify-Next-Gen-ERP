import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { apOpenItems, approvalRequests, companies, fiscalPeriods, purchaseOrderLines, purchaseOrders, suppliers } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-17f (docs/adr/0006-t17-procure-to-pay-plan.md, defaults D-76 to D-84): purchases in a foreign currency. A USD order is
// approved for its base equivalent, received at the receipt-date rate (GR/IR in OMR), invoiced at the posting-date rate into the
// USD payables account, with the rate difference to the FX account; the USD account is revalued at period end and both
// reconciliations hold, in OMR and in USD. Fictional data; rates are invented.
let h: Harness;
const cid: Record<string, string> = {};
const pid: Record<string, string> = {};
let usdSupplierId = '';
beforeAll(async () => {
  h = await startHarness();
  for (const c of await h.conn.db.select().from(companies)) cid[c.code] = c.id;
  for (const p of await h.conn.db.select().from(fiscalPeriods).where(eq(fiscalPeriods.companyId, cid['HOLD-01']!))) pid[`${p.fiscalYear}-${String(p.periodNo).padStart(2, '0')}`] = p.id;
  usdSupplierId = (await h.conn.db.select().from(suppliers).where(and(eq(suppliers.companyId, cid['HOLD-01']!), eq(suppliers.code, 'SUP-0004'))))[0]!.id;
});
afterAll(async () => {
  await h.close();
});

type Body = Record<string, any> & { errors?: { message: string }[] };
let n = 0;
const call = async (who: string, method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown) => {
  const res = await h.app.inject({
    method,
    url,
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid['HOLD-01']!, ...(method === 'POST' ? { 'idempotency-key': `t17f-${++n}` } : {}) },
    payload: (body ?? (method === 'POST' ? {} : undefined)) as object | undefined
  });
  return { status: res.statusCode, body: res.json() as Body };
};
const messages = (b: Body) => [b.detail, ...(b.errors ?? []).map(e => e.message)].join(' | ');
const ok = (r: { status: number; body: Body }, status = 200) => {
  expect(r.status, messages(r.body)).toBe(status);
  return r.body;
};
const refused = (r: { status: number; body: Body }, pattern: RegExp, status = 422) => {
  expect(r.status, messages(r.body)).toBe(status);
  expect(messages(r.body)).toMatch(pattern);
};
const journal = async (journalId: string) => (await call('demo-auditor', 'GET', `/v1/finance/journals/${journalId}`)).body.lines as Body[];
const reconciliation = async () => {
  const r = ok(await call('demo-auditor', 'GET', '/v1/payables/reconciliation'));
  expect(r.payables.reconciled, JSON.stringify(r.payables)).toBe(true);
  expect(r.goodsReceivedNotInvoiced.reconciled, JSON.stringify(r.goodsReceivedNotInvoiced)).toBe(true);
  return r;
};
const dbError = async (p: Promise<unknown>) => {
  const e = (await p.then(() => null, (err: unknown) => err)) as { message?: string; cause?: { message?: string } } | null;
  return e ? `${e.cause?.message ?? ''} ${e.message ?? ''}` : 'no error';
};
const rate = (currency: string, rateDate: string, value: string) => call('demo-finance', 'POST', '/v1/finance/exchange-rates', { currency, rateDate, rate: value });
const licences = { description: 'Cloud licences, seats', quantity: '100', uom: 'EA', unitPrice: '2.5', taxCode: 'VAT-STD', accountCode: '6040', costCenter: 'CC-ADM' };

describe('suppliers and orders in a foreign currency (D-76, D-77, D-81)', () => {
  it('refuses a supplier in a currency without its own payables control account', async () => {
    refused(await call('demo-cfo', 'POST', '/v1/suppliers', { code: 'SUP-EUR', name: 'Euro Supplier (demo)', country: 'Germany', paymentTermsDays: 30, currency: 'EUR' }), /no active payables control account kept in EUR/);
    const usd = ok(await call('demo-cfo', 'POST', '/v1/suppliers', { code: 'SUP-USD2', name: 'Second USD Supplier (demo)', country: 'United States', paymentTermsDays: 30, currency: 'usd' }), 201);
    expect(usd.currency).toBe('USD');
  });

  it('prices a USD order at 2 decimals and asks for approval of its OMR equivalent on the order date', async () => {
    refused(await call('demo-buyer', 'POST', '/v1/procurement/purchase-orders', { supplierId: usdSupplierId, orderDate: '2025-12-31', lines: [licences] }), /No USD exchange rate is set on or before 2025-12-31/);
    const po = ok(await call('demo-buyer', 'POST', '/v1/procurement/purchase-orders', { supplierId: usdSupplierId, orderDate: '2026-11-02', lines: [licences] }), 201);
    expect(po).toMatchObject({ currency: 'USD', exchangeRate: '0.38450000', netTotal: '250.000', vatTotal: '12.500', grossTotal: '262.500', baseGrossTotal: '100.931' });
    ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/submit`));
    const [request] = await h.conn.db.select().from(approvalRequests).where(eq(approvalRequests.documentId, po.id));
    expect({ amount: request!.amount, currency: request!.currency.trim() }).toEqual({ amount: '100.931', currency: 'OMR' });
    expect(request!.description).toMatch(/USD 262.500 at 0.38450000/);
  });
});

describe('receipt, invoice, revaluation and reconciliation in USD (D-78 to D-83)', () => {
  let po: Body;
  let invoiceId = '';
  it('receives at the receipt-date rate and keeps GR/IR in OMR', async () => {
    po = ok(await call('demo-buyer', 'POST', '/v1/procurement/purchase-orders', { supplierId: usdSupplierId, orderDate: '2026-11-02', lines: [licences] }), 201);
    ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/submit`));
    ok(await call('demo-finance', 'POST', `/v1/procurement/purchase-orders/${po.id}/approve`, { note: 'ok' }));
    ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/issue`));
    const first = ok(await call('demo-receiver', 'POST', '/v1/procurement/goods-receipts', { poId: po.id, receiptDate: '2026-11-05', lines: [{ poLineId: po.lines[0].id, quantityAccepted: '60' }] }), 201);
    const posted = ok(await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${first.id}/post`));
    expect(posted).toMatchObject({ currency: 'USD', exchangeRate: '0.38450000' });
    expect(posted.lines[0]).toMatchObject({ value: '150.000', baseValue: '57.675' });
    expect((await journal(posted.journalId)).map(l => [l.accountCode, l.currency, l.debit, l.credit])).toEqual([
      ['6040', 'OMR', '57.675', '0.000'],
      ['2015', 'OMR', '0.000', '57.675']
    ]);
    ok(await rate('USD', '2026-11-15', '0.385'), 201);
    const second = ok(await call('demo-receiver', 'POST', '/v1/procurement/goods-receipts', { poId: po.id, receiptDate: '2026-11-16', lines: [{ poLineId: po.lines[0].id, quantityAccepted: '40' }] }), 201);
    expect(ok(await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${second.id}/post`)).lines[0]).toMatchObject({ value: '100.000', baseValue: '38.500' });
    const line = (await h.conn.db.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.id, po.lines[0].id)))[0]!;
    expect(line).toMatchObject({ receivedValue: '250.000', receivedBase: '96.175' });
    await reconciliation();
  });

  it('refuses invoice amounts with more decimals than USD has', async () => {
    refused(
      await call('demo-ap', 'POST', '/v1/payables/invoices', { poId: po.id, supplierInvoiceNo: 'US-1', invoiceDate: '2026-11-20', statedNet: '250.001', statedVat: '12.500', statedGross: '262.501', lines: [{ poLineId: po.lines[0].id, quantity: '100', unitPrice: '2.5' }] }),
      /USD amounts have at most 2/
    );
  });

  it('invoices into the USD payables account; the receipt-to-invoice rate difference goes to the FX account', async () => {
    const draft = ok(await call('demo-ap', 'POST', '/v1/payables/invoices', { poId: po.id, supplierInvoiceNo: 'US-1', invoiceDate: '2026-11-20', statedNet: '250.00', statedVat: '12.50', statedGross: '262.50', lines: [{ poLineId: po.lines[0].id, quantity: '100', unitPrice: '2.5' }] }), 201);
    expect(draft).toMatchObject({ currency: 'USD', exchangeRate: '0.38500000', baseGross: '101.063' });
    const posted = ok(await call('demo-ap', 'POST', `/v1/payables/invoices/${draft.id}/post`));
    invoiceId = posted.id;
    expect(posted.lines[0]).toMatchObject({ clearing: '250.000', clearingBase: '96.175' });
    // 60 seats received at 0.3845 and invoiced at 0.385: 150.00 x 0.0005 = 0.075 OMR exchange loss.
    expect((await journal(posted.journalId)).map(l => [l.accountCode, l.currency, l.debit, l.credit, l.baseDebit, l.baseCredit])).toEqual([
      ['2015', 'OMR', '96.175', '0.000', '96.175', '0.000'],
      ['1050', 'OMR', '4.813', '0.000', '4.813', '0.000'],
      ['2012', 'USD', '0.000', '262.500', '0.000', '101.063'],
      ['6050', 'OMR', '0.075', '0.000', '0.075', '0.000']
    ]);
    const [item] = await h.conn.db.select().from(apOpenItems).where(eq(apOpenItems.invoiceId, invoiceId));
    expect({ currency: item!.currency.trim(), amount: item!.amount, baseAmount: item!.baseAmount }).toEqual({ currency: 'USD', amount: '262.500', baseAmount: '101.063' });
    const r = await reconciliation();
    expect(r.payables.accountCodes).toEqual(['2010', '2012']);
    expect(r.payables.byCurrency).toEqual([expect.objectContaining({ accountCode: '2012', currency: 'USD', postedBySubLedger: '262.50', openItems: '262.50', postedBySubLedgerBase: '101.063', reconciled: true })]);
    expect(r.goodsReceivedNotInvoiced.receivedNotCleared).toBe('0.000');
  });

  it('lets only the system revaluation adjust the USD payables account, and the reconciliation still holds', async () => {
    const manual = await call('demo-cfo', 'POST', '/v1/finance/journals', {
      voucherType: 'FX_REVALUATION',
      voucherDate: '2026-11-30',
      postingDate: '2026-11-30',
      reference: 'MANUAL',
      narration: 'Manual revaluation',
      lines: [
        { accountCode: '6050', debit: '1.000', credit: '0' },
        { accountCode: '2012', debit: '0', credit: '1.000' }
      ],
      post: true
    });
    refused(manual, /sub-ledger control account/);
    ok(await rate('USD', '2026-11-30', '0.386'), 201);
    const res = ok(await call('demo-finance', 'POST', '/v1/finance/fx-revaluation', { periodId: pid['2026-11'] }));
    // 262.50 USD at 0.386 = 101.325 OMR against 101.063 carried: the liability grows by 0.262.
    expect((res.revaluation.lines as Body[]).filter(l => l.accountCode === '2012').map(l => [l.currency, l.debit, l.credit])).toEqual([['OMR', '0.000', '0.262']]);
    const r = await reconciliation();
    expect(r.payables.byCurrency[0]).toMatchObject({ postedBySubLedger: '262.50', postedBySubLedgerBase: '101.063', reconciled: true });
  });

  it('reverses the invoice at its own rates and restores the GR/IR base values', async () => {
    const reversed = ok(await call('demo-finance', 'POST', `/v1/payables/invoices/${invoiceId}/reverse`, { reason: 'Wrong supplier invoice number' }));
    expect(reversed.status).toBe('REVERSED');
    const line = (await h.conn.db.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.id, po.lines[0].id)))[0]!;
    expect(line).toMatchObject({ invoicedQty: '0.000', clearedValue: '0.000', clearedBase: '0.000' });
    const r = await reconciliation();
    expect(r.goodsReceivedNotInvoiced.receivedNotCleared).toBe('96.175');
    expect(r.payables.byCurrency[0]).toMatchObject({ openItems: '0.00', reconciled: true });
  });

  it('keeps returns and credit notes to base-currency orders for now (D-82)', async () => {
    const receipts = ok(await call('demo-auditor', 'GET', `/v1/procurement/goods-receipts?poId=${po.id}`)).data as Body[];
    const receipt = receipts.find(x => x.status === 'POSTED')!;
    refused(await call('demo-receiver', 'POST', '/v1/procurement/returns', { receiptId: receipt.id, returnDate: '2026-12-02', reason: 'Damaged seats', lines: [{ receiptLineId: receipt.lines[0].id, quantity: '1' }] }), /foreign currency are not supported yet/);
  });

  it('closes once re-invoiced, with GR/IR cleared in both currencies', async () => {
    const draft = ok(await call('demo-ap', 'POST', '/v1/payables/invoices', { poId: po.id, supplierInvoiceNo: 'US-2', invoiceDate: '2026-12-02', statedNet: '250.00', statedVat: '12.50', statedGross: '262.50', lines: [{ poLineId: po.lines[0].id, quantity: '100', unitPrice: '2.5' }] }), 201);
    expect(draft.exchangeRate).toBe('0.38600000');
    const posted = ok(await call('demo-ap', 'POST', `/v1/payables/invoices/${draft.id}/post`));
    refused(await call('demo-ap', 'POST', '/v1/payables/credit-notes', { kind: 'CREDIT_NOTE', invoiceId: posted.id, documentDate: '2026-12-03', reason: 'Price reduction', lines: [{ invoiceLineId: posted.lines[0].id, quantity: '1', netAmount: '2.500' }] }), /foreign currency are not supported yet/);
    expect(ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/close`, { reason: 'Complete' })).status).toBe('CLOSED');
    await reconciliation();
  });
});

describe('database rules (D-76, D-77)', () => {
  it('fixes the rate of an order once it leaves draft and keeps base-currency orders at rate 1', async () => {
    const [submitted] = await h.conn.db.select().from(purchaseOrders).where(and(eq(purchaseOrders.companyId, cid['HOLD-01']!), eq(purchaseOrders.status, 'SUBMITTED')));
    expect(await dbError(h.conn.db.update(purchaseOrders).set({ exchangeRate: '0.5' }).where(eq(purchaseOrders.id, submitted!.id)))).toMatch(/rate and base gross cannot change/);
    const sup1 = (await h.conn.db.select().from(suppliers).where(and(eq(suppliers.companyId, cid['HOLD-01']!), eq(suppliers.code, 'SUP-0001'))))[0]!;
    const base = ok(await call('demo-buyer', 'POST', '/v1/procurement/purchase-orders', { supplierId: sup1.id, orderDate: '2026-12-01', lines: [{ ...licences, unitPrice: '1' }] }), 201);
    expect(base).toMatchObject({ currency: 'OMR', exchangeRate: '1.00000000', baseGrossTotal: base.grossTotal });
    expect(await dbError(h.conn.db.update(purchaseOrders).set({ exchangeRate: '2' }).where(eq(purchaseOrders.id, base.id)))).toMatch(/base currency has rate 1/);
  });
});
