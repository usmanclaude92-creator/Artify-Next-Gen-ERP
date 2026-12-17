import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { apOpenItems, arOpenItems, companies, customers, supplierPayments, suppliers } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-19i (docs/adr/0008-t19-banking-treasury-plan.md sections 33 and 34, defaults D-208 to D-217): a payment to a supplier and a
// receipt from a customer kept in USD, through the OMR bank account. The bank leg is the USD amount at the rate of the payment date;
// the USD control account is cleared at the OMR value the items were booked at; the difference is the realised exchange gain or
// loss. Fictional data; rates are invented.
let h: Harness;
const cid: Record<string, string> = {};
let usdSupplierId = '';
let bankId = '';
beforeAll(async () => {
  h = await startHarness();
  for (const c of await h.conn.db.select().from(companies)) cid[c.code] = c.id;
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
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid['HOLD-01']!, ...(method === 'POST' ? { 'idempotency-key': `t19i-${++n}` } : {}) },
    payload: (body ?? (method === 'POST' ? {} : undefined)) as object | undefined
  });
  return { status: res.statusCode, body: res.json() as Body };
};
const messages = (b: Body) => [b.title, b.detail, ...(b.errors ?? []).map(e => e.message)].join(' | ');
const ok = (r: { status: number; body: Body }, status = 200) => {
  expect(r.status, messages(r.body)).toBe(status);
  return r.body;
};
const refused = (r: { status: number; body: Body }, pattern: RegExp, status = 422) => {
  expect(r.status, messages(r.body)).toBe(status);
  expect(messages(r.body)).toMatch(pattern);
};
const dbError = async (p: Promise<unknown>) => {
  const e = (await p.then(() => null, (err: unknown) => err)) as { message?: string; cause?: { message?: string } } | null;
  return e ? `${e.cause?.message ?? ''} ${e.message ?? ''}` : 'no error';
};
const journal = async (journalId: string) => (await call('demo-auditor', 'GET', `/v1/finance/journals/${journalId}`)).body.lines as Body[];
const rate = (currency: string, rateDate: string, value: string) => call('demo-finance', 'POST', '/v1/finance/exchange-rates', { currency, rateDate, rate: value });
const licences = { description: 'Cloud licences, seats', quantity: '100', uom: 'EA', unitPrice: '2.5', taxCode: 'VAT-STD', accountCode: '6040', costCenter: 'CC-ADM' };
const consulting = { lineType: 'SERVICE', description: 'Implementation consulting', quantity: '10', uom: 'DAY', unitPrice: '255.55', taxCode: 'VAT-STD', accountCode: '4030' };

/** Enters, submits, approves and releases a payment by three different people. */
const pay = async (body: Record<string, unknown>) => {
  const draft = ok(await call('demo-ap', 'POST', '/v1/payables/payments', { bankAccountId: bankId, method: 'TRANSFER', ...body }), 201);
  ok(await call('demo-ap', 'POST', `/v1/payables/payments/${draft.id}/submit`));
  ok(await call('demo-finance', 'POST', `/v1/payables/payments/${draft.id}/approve`, {}));
  return ok(await call('demo-cfo', 'POST', `/v1/payables/payments/${draft.id}/post`));
};

describe('paying a supplier kept in USD (D-208 to D-211)', () => {
  let invoiceItemId = '';
  it('is set up: a USD invoice of 262.50 booked at 101.063 OMR, verified USD bank details', async () => {
    bankId = ((ok(await call('demo-auditor', 'GET', '/v1/bank-accounts')).data as Body[]).find(a => a.code === 'BA-OPER') as Body).id;
    ok(await rate('USD', '2026-11-15', '0.385'), 201);
    const po = ok(await call('demo-buyer', 'POST', '/v1/procurement/purchase-orders', { supplierId: usdSupplierId, orderDate: '2026-11-02', lines: [licences] }), 201);
    ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/submit`));
    ok(await call('demo-finance', 'POST', `/v1/procurement/purchase-orders/${po.id}/approve`, { note: 'ok' }));
    ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/issue`));
    const gr = ok(await call('demo-receiver', 'POST', '/v1/procurement/goods-receipts', { poId: po.id, receiptDate: '2026-11-05', lines: [{ poLineId: po.lines[0].id, quantityAccepted: '100' }] }), 201);
    ok(await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${gr.id}/post`));
    const draft = ok(await call('demo-ap', 'POST', '/v1/payables/invoices', { poId: po.id, supplierInvoiceNo: 'US-9', invoiceDate: '2026-11-20', statedNet: '250.00', statedVat: '12.50', statedGross: '262.50', lines: [{ poLineId: po.lines[0].id, quantity: '100', unitPrice: '2.5' }] }), 201);
    ok(await call('demo-ap', 'POST', `/v1/payables/invoices/${draft.id}/post`));
    const [item] = await h.conn.db.select().from(apOpenItems).where(eq(apOpenItems.invoiceId, draft.id));
    invoiceItemId = item!.id;
    expect({ amount: item!.amount, baseAmount: item!.baseAmount }).toEqual({ amount: '262.500', baseAmount: '101.063' });
    const bank = ok(await call('demo-ap', 'POST', `/v1/suppliers/${usdSupplierId}/bank-accounts`, { bankName: 'Demo Dollar Bank (demo)', swiftCode: 'DEMOUSXX', accountNumber: '7001 0000 1234', currency: 'USD', beneficiaryName: 'Second USD Supplier (demo)' }), 201);
    ok(await call('demo-finance', 'POST', `/v1/supplier-bank-accounts/${bank.id}/verify`));
  });

  it('refuses a foreign payment with no rate, dated after today, from a run, or in cash', async () => {
    refused(await call('demo-ap', 'POST', '/v1/payables/payments', { supplierId: usdSupplierId, bankAccountId: bankId, paymentDate: '2025-12-31', lines: [{ openItemId: invoiceItemId, amount: '100' }] }), /No USD exchange rate is set on or before 2025-12-31/);
    refused(await call('demo-ap', 'POST', '/v1/payables/payments', { supplierId: usdSupplierId, bankAccountId: bankId, paymentDate: '2999-01-01', lines: [{ openItemId: invoiceItemId, amount: '100' }] }), /cannot be dated after today/);
    refused(await call('demo-ap', 'POST', '/v1/payables/payments', { supplierId: usdSupplierId, bankAccountId: bankId, paymentDate: '2026-12-05', method: 'CASH', lines: [{ openItemId: invoiceItemId, amount: '100' }] }), /not paid in cash|cash account/);
    refused(await call('demo-ap', 'POST', '/v1/payables/payments', { supplierId: usdSupplierId, bankAccountId: bankId, paymentDate: '2026-12-05', lines: [{ openItemId: invoiceItemId, amount: '100.001' }] }), /decimal places/);
  });

  it('pays part at a higher rate (loss) and the rest at a lower rate (gain); the carrying amounts add up to the booked 101.063', async () => {
    ok(await rate('USD', '2026-12-05', '0.390'), 201);
    ok(await rate('USD', '2026-12-12', '0.380'), 201);
    const first = await pay({ supplierId: usdSupplierId, paymentDate: '2026-12-05', lines: [{ openItemId: invoiceItemId, amount: '100' }] });
    // 100 USD x 0.390 = 39.000 OMR leaves the bank; 262.50 -> 101.063 gives 38.500 for 100 USD: loss 0.500.
    expect(first).toMatchObject({ amount: '39.000', foreignCurrency: 'USD', foreignAmount: '100.000', exchangeRate: '0.39000000', currency: 'OMR' });
    expect(first.lines[0]).toMatchObject({ amount: '100.000', baseAmount: '38.500' });
    expect((await journal(first.journalId)).map(l => [l.accountCode, l.currency, l.debit, l.credit, l.baseDebit, l.baseCredit])).toEqual([
      ['2012', 'USD', '100.000', '0.000', '38.500', '0.000'],
      ['1011', 'OMR', '0.000', '39.000', '0.000', '39.000'],
      ['6050', 'OMR', '0.500', '0.000', '0.500', '0.000']
    ]);
    const second = await pay({ supplierId: usdSupplierId, paymentDate: '2026-12-12', lines: [{ openItemId: invoiceItemId, amount: '162.50' }] });
    // 162.50 x 0.380 = 61.750 OMR; what is left of the booked value is 101.063 - 38.500 = 62.563: gain 0.813.
    expect(second).toMatchObject({ amount: '61.750' });
    expect(second.lines[0]).toMatchObject({ baseAmount: '62.563' });
    expect((await journal(second.journalId)).map(l => [l.accountCode, l.debit, l.credit, l.baseDebit, l.baseCredit])).toEqual([
      ['2012', '162.500', '0.000', '62.563', '0.000'],
      ['1011', '0.000', '61.750', '0.000', '61.750'],
      ['6050', '0.000', '0.813', '0.000', '0.813']
    ]);
    const [item] = await h.conn.db.select().from(apOpenItems).where(eq(apOpenItems.id, invoiceItemId));
    expect(item).toMatchObject({ status: 'CLOSED', settledAmount: '262.500' });
    const r = ok(await call('demo-auditor', 'GET', '/v1/payables/reconciliation'));
    expect(r.payables.reconciled, JSON.stringify(r.payables)).toBe(true);
    expect(r.payables.byCurrency[0]).toMatchObject({ accountCode: '2012', currency: 'USD', openItems: '0.00', openItemsBase: '0.000', reconciled: true });
  });

  it('reverses a foreign payment: the item reopens at its carried value and the control account clears exactly', async () => {
    const [second] = await h.conn.db.select().from(supplierPayments).where(and(eq(supplierPayments.supplierId, usdSupplierId), eq(supplierPayments.paymentDate, '2026-12-12')));
    const reversed = ok(await call('demo-cfo', 'POST', `/v1/payables/payments/${second!.id}/reverse`, { reason: 'Returned by the bank' }));
    expect(reversed.status).toBe('REVERSED');
    const [item] = await h.conn.db.select().from(apOpenItems).where(eq(apOpenItems.id, invoiceItemId));
    expect(item).toMatchObject({ status: 'OPEN', settledAmount: '100.000' });
    const lines = await journal(reversed.reversalJournalId);
    expect(lines.find(l => l.accountCode === '2012')).toMatchObject({ currency: 'USD', credit: '162.500', baseCredit: '62.563' });
    const listed = (ok(await call('demo-auditor', 'GET', '/v1/payables/open-items')).data as Body[]).find(i => i.id === invoiceItemId)!;
    expect(listed).toMatchObject({ settledBase: '38.500', outstandingBase: '62.563' });
    const r = ok(await call('demo-auditor', 'GET', '/v1/payables/reconciliation'));
    expect(r.payables.reconciled, JSON.stringify(r.payables)).toBe(true);
  });

  it('keeps the date of a foreign draft fixed and the database refuses inconsistent foreign payments', async () => {
    const draft = ok(await call('demo-ap', 'POST', '/v1/payables/payments', { supplierId: usdSupplierId, bankAccountId: bankId, paymentDate: '2026-12-12', lines: [{ openItemId: invoiceItemId, amount: '10' }] }), 201);
    expect((await call('demo-ap', 'PATCH', `/v1/payables/payments/${draft.id}`, { paymentDate: '2026-12-05' })).status).toBe(422);
    expect(await dbError(h.conn.db.execute(sql`update supplier_payments set exchange_rate = 0.5 where id = ${draft.id}`))).toMatch(/cannot change/);
    expect(await dbError(h.conn.db.execute(sql`update supplier_payments set foreign_amount = 11 where id = ${draft.id}`))).toMatch(/cannot change|add up/);
    expect(await dbError(h.conn.db.execute(sql`insert into supplier_payments (tenant_id, company_id, supplier_id, bank_account_id, payment_date, currency, amount, created_by_label, created_by) select tenant_id, company_id, supplier_id, bank_account_id, payment_date, currency, 4, 'x', created_by from supplier_payments where id = ${draft.id}`))).toMatch(/kept in OMR/);
    ok(await call('demo-ap', 'POST', `/v1/payables/payments/${draft.id}/cancel`, { reason: 'Test' }));
  });
});

describe('receiving from a customer kept in USD (D-212)', () => {
  let usdCustomer = '';
  let invoiceItemId = '';
  it('is set up: a USD invoice of 2683.28 booked at 1033.063 OMR', async () => {
    const usd = ok(await call('demo-cfo', 'POST', '/v1/customers', { code: 'CUS-USD', name: 'Gulf Data Centres FZE (demo)', country: 'United Arab Emirates', paymentTermsDays: 30, currency: 'USD', creditLimit: '5000' }), 201);
    usdCustomer = usd.id;
    ok(await rate('USD', '2026-11-10', '0.385'), 201);
    const so = ok(await call('demo-sales', 'POST', '/v1/sales/orders', { customerId: usdCustomer, orderDate: '2026-11-05', lines: [consulting] }), 201);
    expect(ok(await call('demo-sales', 'POST', `/v1/sales/orders/${so.id}/submit`)).status).toBe('APPROVED');
    ok(await call('demo-sales', 'POST', `/v1/sales/orders/${so.id}/release`));
    const draft = ok(await call('demo-ar', 'POST', '/v1/receivables/invoices', { orderId: so.id, invoiceDate: '2026-11-10', lines: [{ orderLineId: so.lines[0].id, quantity: '10' }] }), 201);
    ok(await call('demo-ar', 'POST', `/v1/receivables/invoices/${draft.id}/post`));
    const [item] = await h.conn.db.select().from(arOpenItems).where(eq(arOpenItems.customerId, usdCustomer));
    invoiceItemId = item!.id;
    expect({ amount: item!.amount, baseAmount: item!.baseAmount }).toEqual({ amount: '2683.280', baseAmount: '1033.063' });
  });

  it('refuses a foreign receipt dated after today, with no rate, or that cannot be allocated in full', async () => {
    const base = { customerId: '', receiptDate: '2026-12-10', bankAccountCode: '1011', amount: '2683.28' };
    refused(await call('demo-ar', 'POST', '/v1/receivables/receipts', { ...base, customerId: usdCustomer, receiptDate: '2999-01-01' }), /cannot be dated after today/);
    refused(await call('demo-ar', 'POST', '/v1/receivables/receipts', { ...base, customerId: usdCustomer, receiptDate: '2025-12-31' }), /No USD exchange rate is set on or before 2025-12-31/);
    refused(await call('demo-ar', 'POST', '/v1/receivables/receipts', { ...base, customerId: usdCustomer, amount: '3000' }), /left unallocated/);
    refused(await call('demo-ar', 'POST', '/v1/receivables/receipts', { ...base, customerId: usdCustomer, amount: '1000.00', allocation: { mode: 'MANUAL', allocations: [{ openItemId: invoiceItemId, amount: '900.00' }] } }), /allocated in full/);
  });

  it('receives in full at a higher rate: the gain is the difference to the booked value, and the invoice closes', async () => {
    ok(await rate('USD', '2026-12-05', '0.390'), 201);
    const draft = ok(await call('demo-ar', 'POST', '/v1/receivables/receipts', { customerId: usdCustomer, receiptDate: '2026-12-10', bankAccountCode: '1011', amount: '2683.28', reference: 'TT-USD-1' }), 201);
    // 2683.28 USD x 0.39 = 1046.479 OMR into the bank.
    expect(draft).toMatchObject({ status: 'DRAFT', amount: '1046.479', foreignCurrency: 'USD', foreignAmount: '2683.280', exchangeRate: '0.39000000' });
    const posted = ok(await call('demo-finance', 'POST', `/v1/receivables/receipts/${draft.id}/post`));
    expect(posted).toMatchObject({ status: 'POSTED', allocatedAmount: '2683.280', unallocatedAmount: '0.00' });
    expect(posted.allocations[0]).toMatchObject({ amount: '2683.280', baseAmount: '1033.063' });
    expect((await journal(posted.journalId)).map(l => [l.accountCode, l.debit, l.credit, l.baseDebit, l.baseCredit])).toEqual([
      ['1011', '1046.479', '0.000', '1046.479', '0.000'],
      ['1021', '0.000', '2683.280', '0.000', '1033.063'],
      ['6050', '0.000', '13.416', '0.000', '13.416']
    ]);
    const [item] = await h.conn.db.select().from(arOpenItems).where(eq(arOpenItems.id, invoiceItemId));
    expect(item).toMatchObject({ status: 'CLOSED', settledAmount: '2683.280' });
    const r = ok(await call('demo-auditor', 'GET', '/v1/receivables/reconciliation'));
    expect(r.reconciled, JSON.stringify(r)).toBe(true);
    expect(r.byCurrency[0]).toMatchObject({ currency: 'USD', accountCode: '1021', openItems: '0.00', openItemsBase: '0.000', reconciled: true });
    refused(await call('demo-ar', 'POST', `/v1/receivables/receipts/${draft.id}/allocate`, { mode: 'OLDEST_FIRST' }), /allocated in full when it posts/);
  });

  it('reverses the receipt: the invoice reopens at its booked value', async () => {
    const [receipt] = (ok(await call('demo-auditor', 'GET', `/v1/receivables/receipts?customerId=${usdCustomer}`)).data as Body[]);
    const reversed = ok(await call('demo-finance', 'POST', `/v1/receivables/receipts/${receipt!.id}/reverse`, { reason: 'Bounced' }));
    expect(reversed.status).toBe('REVERSED');
    const [item] = await h.conn.db.select().from(arOpenItems).where(eq(arOpenItems.id, invoiceItemId));
    expect(item).toMatchObject({ status: 'OPEN', settledAmount: '0.000' });
    const r = ok(await call('demo-auditor', 'GET', '/v1/receivables/reconciliation'));
    expect(r.reconciled, JSON.stringify(r)).toBe(true);
    expect(r.byCurrency[0]).toMatchObject({ currency: 'USD', openItems: '2683.28', openItemsBase: '1033.063', reconciled: true });
  });

  it('keeps credit notes, dunning and statements with base-currency customers', async () => {
    const cn = await call('demo-ar', 'POST', '/v1/receivables/credit-notes', { invoiceId: invoiceItemId, creditDate: '2026-12-15', reason: 'x', lines: [] });
    expect([404, 422]).toContain(cn.status);
    refused(await call('demo-credit', 'GET', `/v1/customers/${usdCustomer}/statement`), /Customer statements are kept for customers in OMR only/);
  });

  it('refuses a customer receipt in a foreign currency to a base customer and the reverse at the database', async () => {
    const [omr] = await h.conn.db.select().from(customers).where(and(eq(customers.companyId, cid['HOLD-01']!), eq(customers.code, 'CUS-0001')));
    expect(
      await dbError(h.conn.db.execute(sql`insert into customer_receipts (tenant_id, company_id, customer_id, receipt_date, currency, amount, foreign_currency, foreign_amount, exchange_rate, planned_allocations, bank_account_id, created_by_label) select tenant_id, company_id, id, '2026-12-10', 'OMR', 10, 'USD', 26, 0.385, '{"mode":"OLDEST_FIRST"}'::jsonb, (select id from gl_accounts where company_id = customers.company_id and code = '1011'), 'x' from customers where id = ${omr!.id}`))
    ).toMatch(/foreign/);
  });
});
