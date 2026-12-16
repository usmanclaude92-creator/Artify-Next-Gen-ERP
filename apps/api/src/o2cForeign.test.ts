import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { approvalRequests, companies, customers, fiscalPeriods } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-18h (docs/adr/0007-t18-order-to-cash-plan.md, defaults D-124 to D-128): sales to a customer kept in a foreign currency. A USD
// quotation and order are priced at 2 decimals and approved and credit-checked in OMR; the invoice posts at the invoice-date rate into
// the USD receivables account; the account is revalued by the system FX revaluation only; receipts, credit notes, dunning and
// statements stay with base-currency customers; both reconciliations hold, in OMR and in USD. Fictional data; rates are invented.
let h: Harness;
const cid: Record<string, string> = {};
const pid: Record<string, string> = {};
beforeAll(async () => {
  h = await startHarness();
  for (const c of await h.conn.db.select().from(companies)) cid[c.code] = c.id;
  for (const p of await h.conn.db.select().from(fiscalPeriods).where(eq(fiscalPeriods.companyId, cid['HOLD-01']!))) pid[`${p.fiscalYear}-${String(p.periodNo).padStart(2, '0')}`] = p.id;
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
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid['HOLD-01']!, ...(method === 'POST' ? { 'idempotency-key': `t18h-${++n}` } : {}) },
    payload: (body ?? (method !== 'GET' ? {} : undefined)) as object | undefined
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
const journal = async (journalId: string) => (await call('demo-auditor', 'GET', `/v1/finance/journals/${journalId}`)).body.lines as Body[];
const rate = (currency: string, rateDate: string, value: string) => call('demo-finance', 'POST', '/v1/finance/exchange-rates', { currency, rateDate, rate: value });
const consulting = { lineType: 'SERVICE', description: 'Implementation consulting', quantity: '10', uom: 'DAY', unitPrice: '255.55', taxCode: 'VAT-STD', accountCode: '4030' };

let usdCustomer = '';

describe('customers and documents in a foreign currency (D-124, D-125)', () => {
  it('refuses a customer in a currency without its own receivables control account', async () => {
    refused(await call('demo-cfo', 'POST', '/v1/customers', { code: 'CUS-EUR', name: 'Euro Customer (demo)', country: 'Germany', paymentTermsDays: 30, currency: 'EUR' }), /no active receivables control account kept in EUR/);
    const usd = ok(await call('demo-cfo', 'POST', '/v1/customers', { code: 'CUS-USD', name: 'Gulf Data Centres FZE (demo)', country: 'United Arab Emirates', paymentTermsDays: 30, currency: 'usd', creditLimit: '5000' }), 201);
    expect(usd.currency).toBe('USD');
    usdCustomer = usd.id;
  });

  it('prices a USD quotation at 2 decimals and asks for approval of its OMR equivalent', async () => {
    const q = ok(await call('demo-sales', 'POST', '/v1/sales/quotations', { customerId: usdCustomer, quoteDate: '2026-12-10', lines: [consulting] }), 201);
    // 10 x 255.55 = 2555.50 USD, VAT 5% = 127.78 (2 decimals), gross 2683.28 USD x 0.3845 = 1031.721 OMR.
    expect(q).toMatchObject({ currency: 'USD', exchangeRate: '0.38450000', netTotal: '2555.500', vatTotal: '127.780', grossTotal: '2683.280', baseGrossTotal: '1031.721' });
    const sub = ok(await call('demo-sales', 'POST', `/v1/sales/quotations/${q.id}/submit`));
    const [request] = await h.conn.db.select().from(approvalRequests).where(eq(approvalRequests.id, sub.approvalRequestId));
    expect({ amount: request!.amount, currency: request!.currency.trim() }).toEqual({ amount: '1031.721', currency: 'OMR' });
    const approved = ok(await call('demo-finance', 'POST', `/v1/sales/quotations/${q.id}/approve`));
    expect(approved.status).toBe('APPROVED');
  });

  it('credit-checks a USD order in OMR: over the OMR limit it goes on hold with an OMR release request', async () => {
    // 5000 OMR limit; 6 x 2683.28 USD = 16099.68 USD = 6190.327 OMR is over it.
    const big = ok(await call('demo-sales', 'POST', '/v1/sales/orders', { customerId: usdCustomer, orderDate: '2026-12-11', lines: [{ ...consulting, quantity: '60' }] }), 201);
    expect(big).toMatchObject({ currency: 'USD', grossTotal: '16099.650', baseGrossTotal: '6190.315' });
    const held = ok(await call('demo-sales', 'POST', `/v1/sales/orders/${big.id}/submit`));
    expect(held.status).toBe('ON_CREDIT_HOLD');
    expect(held.creditCheck.exposure).toBe('6190.315');
    const [request] = await h.conn.db.select().from(approvalRequests).where(eq(approvalRequests.id, held.creditRequestId));
    expect({ amount: request!.amount, currency: request!.currency.trim() }).toEqual({ amount: '6190.315', currency: 'OMR' });
    ok(await call('demo-sales', 'POST', `/v1/sales/orders/${big.id}/cancel`, { reason: 'Too large for the demo' }));
  });

  it('keeps the rate fixed after the draft and base-currency documents at rate 1, even if the API is bypassed', async () => {
    const [omr] = await h.conn.db.select().from(customers).where(and(eq(customers.companyId, cid['HOLD-01']!), eq(customers.code, 'CUS-0001')));
    const so = ok(await call('demo-sales', 'POST', '/v1/sales/orders', { customerId: omr!.id, orderDate: '2026-12-11', lines: [consulting] }), 201);
    expect(so).toMatchObject({ currency: 'OMR', exchangeRate: '1.00000000', grossTotal: '2683.275', baseGrossTotal: '2683.275' });
    await expect(h.conn.db.execute(sql`update sales_orders set exchange_rate = 2 where id = ${so.id}`)).rejects.toThrow();
    await expect(h.conn.db.execute(sql`update sales_orders set currency = 'USD' where id = ${so.id}`)).rejects.toThrow();
  });
});

describe('invoice, revaluation and reconciliation in USD (D-126, D-128)', () => {
  let so: Body;
  let invoice: Body;
  it('invoices at the invoice-date rate into the USD receivables account', async () => {
    so = ok(await call('demo-sales', 'POST', '/v1/sales/orders', { customerId: usdCustomer, orderDate: '2026-11-05', lines: [consulting] }), 201);
    expect(ok(await call('demo-sales', 'POST', `/v1/sales/orders/${so.id}/submit`)).status).toBe('APPROVED');
    ok(await call('demo-sales', 'POST', `/v1/sales/orders/${so.id}/release`));
    ok(await rate('USD', '2026-11-10', '0.385'), 201);
    const draft = ok(await call('demo-ar', 'POST', '/v1/receivables/invoices', { orderId: so.id, invoiceDate: '2026-11-10', lines: [{ orderLineId: so.lines[0].id, quantity: '10' }] }), 201);
    // 2683.28 USD x 0.385 = 1033.063 OMR.
    expect(draft).toMatchObject({ number: null, currency: 'USD', exchangeRate: '0.38500000', grossTotal: '2683.280', baseGross: '1033.063' });
    invoice = ok(await call('demo-ar', 'POST', `/v1/receivables/invoices/${draft.id}/post`));
    const lines = await journal(invoice.journalId);
    const ar = lines.find(l => l.accountCode === '1021')!;
    expect(ar).toMatchObject({ currency: 'USD', debit: '2683.280' });
    expect(ar.baseDebit).toBe('1033.063');
    // Revenue 2555.50 x 0.385 = 983.868, VAT 127.78 x 0.385 = 49.195, total 1033.063: no rounding line.
    expect(lines.filter(l => l.accountCode !== '1021').map(l => [l.accountCode, l.baseCredit])).toEqual([
      ['4030', '983.868'],
      ['2020', '49.195']
    ]);
    const items = ok(await call('demo-auditor', 'GET', `/v1/receivables/open-items?customerId=${usdCustomer}`));
    expect(items.data[0]).toMatchObject({ currency: 'USD', amount: '2683.280', baseAmount: '1033.063' });
    const credit = ok(await call('demo-credit', 'GET', `/v1/customers/${usdCustomer}/credit`));
    expect(credit).toMatchObject({ currency: 'OMR', openItems: '1033.063', openOrders: '0.000' });
  });

  it('lets only the system revaluation adjust the USD receivables account, and both reconciliations hold', async () => {
    const manual = await call('demo-cfo', 'POST', '/v1/finance/journals', {
      voucherType: 'FX_REVALUATION',
      voucherDate: '2026-11-30',
      postingDate: '2026-11-30',
      reference: 'MANUAL',
      narration: 'Manual revaluation',
      lines: [
        { accountCode: '1021', debit: '1.000', credit: '0' },
        { accountCode: '6050', debit: '0', credit: '1.000' }
      ],
      post: true
    });
    refused(manual, /sub-ledger control account/);
    ok(await rate('USD', '2026-11-30', '0.386'), 201);
    const res = ok(await call('demo-finance', 'POST', '/v1/finance/fx-revaluation', { periodId: pid['2026-11'] }));
    // 2683.28 USD at 0.386 = 1035.746 OMR against 1033.063 carried: the receivable grows by 2.683 (reversed on the first day of
    // the next period, so the account's base balance over all time is back to the booked 1033.063).
    expect((res.revaluation.lines as Body[]).filter(l => l.accountCode === '1021').map(l => [l.currency, l.debit, l.credit])).toEqual([['OMR', '2.683', '0.000']]);
    const r = ok(await call('demo-auditor', 'GET', '/v1/receivables/reconciliation'));
    expect(r.reconciled, JSON.stringify(r)).toBe(true);
    expect(r.accountCodes).toEqual(expect.arrayContaining(['1020', '1021']));
    expect(r.byCurrency[0]).toMatchObject({ currency: 'USD', accountCode: '1021', postedBySubLedger: '2683.28', openItems: '2683.28', ledgerBalanceBase: '1033.063', openItemsBase: '1033.063', reconciled: true });
  });

  it('keeps receipts, credit notes, dunning and statements with base-currency customers (D-127)', async () => {
    refused(await call('demo-ar', 'POST', '/v1/receivables/receipts', { customerId: usdCustomer, receiptDate: '2026-12-15', bankAccountCode: '1010', amount: '100' }), /customers in OMR only.*D-127/);
    refused(await call('demo-ar', 'POST', '/v1/receivables/credit-notes', { invoiceId: invoice.id, creditDate: '2026-12-15', reason: 'Price correction', lines: [{ invoiceLineId: invoice.lines[0].id, quantity: '1' }] }), /customers in OMR only/);
    refused(await call('demo-credit', 'GET', `/v1/customers/${usdCustomer}/statement`), /Customer statements are kept for customers in OMR only/);
    // The invoice was due on 2026-12-10 and is overdue, but the dunning run leaves the USD customer out.
    refused(await call('demo-cfo', 'POST', '/v1/receivables/dunning-runs', { asOf: '2026-12-15' }), /No customer has an invoice past due on 2026-12-15/);
    // The database refuses a foreign-currency receipt even if the API is bypassed.
    await expect(h.conn.db.execute(sql`insert into customer_receipts (tenant_id, company_id, customer_id, receipt_date, currency, amount, bank_account_id, created_by_label) select tenant_id, company_id, id, '2026-12-15', 'USD', 1, (select id from gl_accounts where company_id = customers.company_id and code = '1010'), 'test' from customers where id = ${usdCustomer}`)).rejects.toThrow();
  });

  it('reverses the invoice at its own rate, and the reconciliation still holds', async () => {
    const reversed = ok(await call('demo-finance', 'POST', `/v1/receivables/invoices/${invoice.id}/reverse`, { reason: 'Issued in error' }));
    expect(reversed.status).toBe('REVERSED');
    const lines = await journal(reversed.reversalJournalId);
    expect(lines.find(l => l.accountCode === '1021')).toMatchObject({ currency: 'USD', credit: '2683.280', baseCredit: '1033.063' });
    const r = ok(await call('demo-auditor', 'GET', '/v1/receivables/reconciliation'));
    expect(r.reconciled, JSON.stringify(r)).toBe(true);
    expect(r.byCurrency[0]).toMatchObject({ postedBySubLedger: '0.00', openItems: '0.00' });
  });
});
