import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { withRls } from './db/rls.ts';
import { approvalRequests, arOpenItems, auditLog, companies, customers, glAccounts, journalEntries, salesOrders, tenants, users } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-18a (docs/adr/0007-t18-order-to-cash-plan.md, defaults D-89 to D-99): order-to-cash on the server, checked end to end
// against the ADR's acceptance criteria. All data is the fictional demo tenant.
let h: Harness;
const cid: Record<string, string> = {};
const cus: Record<string, string> = {};
beforeAll(async () => {
  h = await startHarness();
  for (const c of await h.conn.db.select().from(companies)) cid[c.code] = c.id;
  for (const c of await h.conn.db.select().from(customers).where(eq(customers.companyId, cid['HOLD-01']!))) cus[c.code] = c.id;
});
afterAll(async () => {
  await h.close();
});

type Body = Record<string, any> & { errors?: { message: string }[] };
let n = 0;
const call = async (who: string, method: 'GET' | 'POST' | 'PATCH', url: string, opts: { company?: string; body?: unknown; key?: string } = {}) => {
  const res = await h.app.inject({
    method,
    url,
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid[opts.company ?? 'HOLD-01']!, ...(method === 'POST' ? { 'idempotency-key': opts.key ?? `o2c-${++n}` } : {}) },
    payload: (opts.body ?? (method === 'POST' ? {} : undefined)) as object | undefined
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

const goods = { lineType: 'GOODS', description: 'Display shelving units', quantity: '100', uom: 'EA', unitPrice: '80', discountPercent: '10', taxCode: 'VAT-STD', accountCode: '4020' };
const service = { lineType: 'SERVICE', description: 'Installation service', quantity: '1', uom: 'JOB', unitPrice: '500', taxCode: 'VAT-STD', accountCode: '4030' };
const orderBody = (customer: string, lines: unknown[] = [goods, service]) => ({ customerId: cus[customer], orderDate: '2026-12-01', customerReference: 'PO-DEMO-1', lines });

/** A draft order by the sales rep, submitted; returns the submitted order. */
async function submitted(customer: string, lines?: unknown[], who = 'demo-sales') {
  const created = ok(await call(who, 'POST', '/v1/sales/orders', { body: orderBody(customer, lines) }), 201);
  return ok(await call(who, 'POST', `/v1/sales/orders/${created.id}/submit`));
}
async function released(customer = 'CUS-0001', lines?: unknown[]) {
  const so = await submitted(customer, lines);
  expect(so.status).toBe('APPROVED');
  return ok(await call('demo-sales', 'POST', `/v1/sales/orders/${so.id}/release`));
}
async function postedDelivery(so: Body, qty: string, lineNo = 1) {
  const d = ok(await call('demo-dispatch', 'POST', '/v1/sales/deliveries', { body: { orderId: so.id, deliveryDate: '2026-12-03', lines: [{ orderLineId: so.lines[lineNo - 1].id, quantity: qty }] } }), 201);
  return ok(await call('demo-dispatch', 'POST', `/v1/sales/deliveries/${d.id}/post`));
}
const journalLinesOf = async (journalId: string) => {
  const j = ok(await call('demo-auditor', 'GET', `/v1/finance/journals/${journalId}`));
  return (j.lines as Body[]).map(l => [l.accountCode, l.debit, l.credit]);
};
const reconciled = async () => {
  const r = ok(await call('demo-auditor', 'GET', '/v1/receivables/reconciliation'));
  expect(r.reconciled, JSON.stringify(r)).toBe(true);
  return r;
};

describe('customer master and credit (D-90, D-94)', () => {
  it('creates a customer with a credit limit; refuses duplicates by VAT number and sales roles without the permission', async () => {
    const created = ok(await call('demo-finance', 'POST', '/v1/customers', { body: { code: 'CUS-0100', name: 'Sur Marine Trading (demo)', vatNumber: 'OM1200000100', country: 'Oman', paymentTermsDays: 30, creditLimit: '20000' } }), 201);
    expect(created).toMatchObject({ currency: 'OMR', creditLimit: '20000.000', creditHold: false });
    refused(await call('demo-finance', 'POST', '/v1/customers', { body: { code: 'CUS-0101', name: 'Duplicate (demo)', vatNumber: 'OM1200000100', country: 'Oman', paymentTermsDays: 30 } }), /already exists/, 409);
    expect((await call('demo-sales', 'POST', '/v1/customers', { body: { code: 'CUS-0102', name: 'X', country: 'Oman', paymentTermsDays: 30 } })).status).toBe(403);
    expect((await call('demo-dispatch', 'POST', `/v1/customers/${created.id}/credit`, { body: { creditLimit: '99999', reason: 'Not mine to change' } })).status).toBe(403);
    const changed = ok(await call('demo-credit', 'POST', `/v1/customers/${created.id}/credit`, { body: { creditLimit: '25000', reason: 'Annual review' } }));
    expect(changed.creditLimit).toBe('25000.000');
    const [audit] = await h.conn.db.select().from(auditLog).where(and(eq(auditLog.entityId, created.id), eq(auditLog.action, 'CREDIT_CHANGE')));
    expect(audit!.before).toMatchObject({ creditLimit: '20000.000' });
    expect(audit!.after).toMatchObject({ creditLimit: '25000.000', reason: 'Annual review' });
  });

  it('keeps a buyer and a receiver out of sales, and a sales rep out of receivables posting', async () => {
    expect((await call('demo-buyer', 'GET', '/v1/customers')).status).toBe(403);
    expect((await call('demo-sales', 'GET', '/v1/customers')).status).toBe(200);
    expect((await call('demo-sales', 'POST', '/v1/receivables/invoices', { body: { orderId: '00000000-0000-4000-8000-000000000000', invoiceDate: '2026-12-05', lines: [{ orderLineId: '00000000-0000-4000-8000-000000000000', quantity: '1' }] } })).status).toBe(403);
  });
});

describe('sales order, delivery, invoice and AR (ADR 0007 section 10)', () => {
  let so: Body;
  let invoice: Body;

  it('approves and releases an order within the credit limit, with prices per line to the baisa', async () => {
    await reconciled();
    so = await released();
    expect(so.status).toBe('RELEASED');
    // 100 × 80 = 8000, less 10 % = 7200, VAT 360; service 500, VAT 25.
    expect(so).toMatchObject({ netTotal: '7700.000', vatTotal: '385.000', grossTotal: '8085.000', creditExposure: '8085.000', creditLimitChecked: '50000.000' });
    const credit = ok(await call('demo-sales', 'GET', `/v1/customers/${cus['CUS-0001']}/credit`));
    expect(credit).toMatchObject({ openItems: '0.000', openOrders: '8085.000', exposure: '8085.000', available: '41915.000' });
  });

  it('delivers part of the goods; refuses over-delivery, delivering a service and invoicing more than delivered', async () => {
    const d = await postedDelivery(so, '60');
    expect(d.status).toBe('POSTED');
    refused(await call('demo-dispatch', 'POST', '/v1/sales/deliveries', { body: { orderId: so.id, deliveryDate: '2026-12-04', lines: [{ orderLineId: so.lines[0].id, quantity: '41' }] } }), /exceeds the 40.000 still to deliver/);
    refused(await call('demo-dispatch', 'POST', '/v1/sales/deliveries', { body: { orderId: so.id, deliveryDate: '2026-12-04', lines: [{ orderLineId: so.lines[1].id, quantity: '1' }] } }), /services are invoiced directly/);
    refused(await call('demo-ar', 'POST', '/v1/receivables/invoices', { body: { orderId: so.id, invoiceDate: '2026-12-05', lines: [{ orderLineId: so.lines[0].id, quantity: '61' }] } }), /delivered and not yet invoiced/);
    // The database refuses over-delivery even if the API is bypassed.
    await expect(h.conn.db.execute(sql`update sales_order_lines set delivered_qty = quantity + 1 where id = ${so.lines[0].id}`)).rejects.toThrow();
    await reconciled();
  });

  it('posts an invoice from the delivery plus the service once: Dr 1020, Cr revenue per line, Cr 2020, numbered at posting', async () => {
    const draft = ok(await call('demo-ar', 'POST', '/v1/receivables/invoices', { body: { orderId: so.id, invoiceDate: '2026-12-05', lines: [{ orderLineId: so.lines[0].id, quantity: '60' }, { orderLineId: so.lines[1].id, quantity: '1' }] } }), 201);
    expect(draft).toMatchObject({ number: null, status: 'DRAFT', netTotal: '4820.000', vatTotal: '241.000', grossTotal: '5061.000', dueDate: '2027-01-04' });
    invoice = ok(await call('demo-ar', 'POST', `/v1/receivables/invoices/${draft.id}/post`));
    expect(invoice.status).toBe('POSTED');
    expect(invoice.number).toMatch(/^INV-2026-\d{4}$|^INV-\d{4}$/);
    expect(await journalLinesOf(invoice.journalId)).toEqual([
      ['1020', '5061.000', '0.000'],
      ['4020', '0.000', '4320.000'],
      ['4030', '0.000', '500.000'],
      ['2020', '0.000', '241.000']
    ]);
    // Posting again changes nothing (one posting event per document and event).
    const again = ok(await call('demo-ar', 'POST', `/v1/receivables/invoices/${draft.id}/post`));
    expect(again.journalId).toBe(invoice.journalId);
    const items = ok(await call('demo-ar', 'GET', `/v1/receivables/open-items?customerId=${cus['CUS-0001']}`));
    expect(items.data).toEqual([expect.objectContaining({ invoiceId: invoice.id, amount: '5061.000', dueDate: '2027-01-04', status: 'OPEN' })]);
    const order = ok(await call('demo-sales', 'GET', `/v1/sales/orders/${so.id}`));
    expect(order.lines.map((l: Body) => [l.deliveredQty, l.invoicedQty])).toEqual([
      ['60.000', '60.000'],
      ['0.000', '1.000']
    ]);
    // Exposure: the open item plus what is left uninvoiced (40 × 72 = 2880 + VAT 144).
    const credit = ok(await call('demo-sales', 'GET', `/v1/customers/${cus['CUS-0001']}/credit`));
    expect(credit).toMatchObject({ openItems: '5061.000', openOrders: '3024.000', exposure: '8085.000' });
    const r = await reconciled();
    expect(r).toMatchObject({ postedBySubLedger: '5061.000', openItems: '5061.000', difference: '0.000' });
  });

  it('allocates invoice numbers without gaps: a cancelled draft never takes one', async () => {
    const d2 = await postedDelivery(so, '10');
    expect(d2.status).toBe('POSTED');
    const draft = ok(await call('demo-ar', 'POST', '/v1/receivables/invoices', { body: { orderId: so.id, invoiceDate: '2026-12-06', lines: [{ orderLineId: so.lines[0].id, quantity: '10' }] } }), 201);
    ok(await call('demo-ar', 'POST', `/v1/receivables/invoices/${draft.id}/cancel`, { body: { reason: 'Wrong date' } }));
    const next = ok(await call('demo-ar', 'POST', '/v1/receivables/invoices', { body: { orderId: so.id, invoiceDate: '2026-12-06', lines: [{ orderLineId: so.lines[0].id, quantity: '10' }] } }), 201);
    const posted = ok(await call('demo-ar', 'POST', `/v1/receivables/invoices/${next.id}/post`));
    const seq = (s: string) => Number(s.slice(-4));
    expect(seq(posted.number)).toBe(seq(invoice.number) + 1);
    await reconciled();
    // Reverse it again so the next steps start from the first invoice only.
    ok(await call('demo-cfo', 'POST', `/v1/receivables/invoices/${posted.id}/reverse`, { body: { reason: 'Test clean-up' } }));
    await reconciled();
  });

  it('reverses the invoice: reversal journal, invoiced quantities restored, open item REVERSED; a delivery is reversed only once uninvoiced', async () => {
    refused(await call('demo-dispatch', 'POST', `/v1/sales/deliveries/${(await call('demo-dispatch', 'GET', `/v1/sales/deliveries?orderId=${so.id}`)).body.data.find((d: Body) => d.lines[0].quantity === '60.000').id}/reverse`, { body: { reason: 'Returned' } }), /already invoiced/);
    expect((await call('demo-ar', 'POST', `/v1/receivables/invoices/${invoice.id}/reverse`, { body: { reason: 'Not mine' } })).status).toBe(403);
    const reversed = ok(await call('demo-cfo', 'POST', `/v1/receivables/invoices/${invoice.id}/reverse`, { body: { reason: 'Wrong customer reference' } }));
    expect(reversed.status).toBe('REVERSED');
    expect(await journalLinesOf(reversed.reversalJournalId)).toEqual([
      ['1020', '0.000', '5061.000'],
      ['4020', '4320.000', '0.000'],
      ['4030', '500.000', '0.000'],
      ['2020', '241.000', '0.000']
    ]);
    const order = ok(await call('demo-sales', 'GET', `/v1/sales/orders/${so.id}`));
    expect(order.lines.map((l: Body) => l.invoicedQty)).toEqual(['0.000', '0.000']);
    const [item] = await h.conn.db.select().from(arOpenItems).where(eq(arOpenItems.invoiceId, invoice.id));
    expect(item!.status).toBe('REVERSED');
    const r = await reconciled();
    expect(r).toMatchObject({ postedBySubLedger: '0.000', openItems: '0.000' });
    refused(await call('demo-cfo', 'POST', `/v1/receivables/invoices/${invoice.id}/reverse`, { body: { reason: 'Twice' } }), /only a posted invoice/);
  });

  it('closes the order once nothing delivered is uninvoiced', async () => {
    refused(await call('demo-sales', 'POST', `/v1/sales/orders/${so.id}/close`, { body: { reason: 'Done' } }), /delivered but not invoiced/);
    for (const d of (await call('demo-dispatch', 'GET', `/v1/sales/deliveries?orderId=${so.id}`)).body.data.filter((x: Body) => x.status === 'POSTED')) {
      ok(await call('demo-dispatch', 'POST', `/v1/sales/deliveries/${d.id}/reverse`, { body: { reason: 'Customer refused' } }));
    }
    const closed = ok(await call('demo-sales', 'POST', `/v1/sales/orders/${so.id}/close`, { body: { reason: 'Customer cancelled the rest' } }));
    expect(closed.status).toBe('CLOSED');
    refused(await call('demo-dispatch', 'POST', '/v1/sales/deliveries', { body: { orderId: so.id, deliveryDate: '2026-12-08', lines: [{ orderLineId: so.lines[0].id, quantity: '1' }] } }), /only against a released order/);
    const credit = ok(await call('demo-sales', 'GET', `/v1/customers/${cus['CUS-0001']}/credit`));
    expect(credit.openOrders).toBe('0.000');
  });
});

describe('credit hold and its release (D-91, criterion: never RELEASED over the limit without an approved release)', () => {
  let held: Body;

  it('puts an order over the limit on hold with a release request; the creator, a rep and a dispatcher cannot release it', async () => {
    held = await submitted('CUS-0002', [{ ...goods, quantity: '150', discountPercent: '0' }]);
    expect(held.status).toBe('ON_CREDIT_HOLD');
    expect(held.creditCheck.reasons[0]).toMatch(/exceed the credit limit 10000.000/);
    const [request] = await h.conn.db.select().from(approvalRequests).where(eq(approvalRequests.id, held.creditRequestId));
    expect(request).toMatchObject({ documentType: 'sales_order_credit_release', amount: '12600.000', status: 'PENDING' });
    expect((await call('demo-sales', 'POST', `/v1/sales/orders/${held.id}/approve-credit`, { body: {} })).status).toBe(403);
    expect((await call('demo-dispatch', 'POST', `/v1/sales/orders/${held.id}/approve-credit`, { body: {} })).status).toBe(403);
    refused(await call('demo-sales', 'POST', `/v1/sales/orders/${held.id}/release`), /only an approved order/);
    refused(await call('demo-credit', 'POST', `/v1/approvals/${held.creditRequestId}/approve`, { body: {} }), /on the document itself/, 409);
    refused(await call('demo-dispatch', 'POST', '/v1/sales/deliveries', { body: { orderId: held.id, deliveryDate: '2026-12-03', lines: [{ orderLineId: held.lines[0].id, quantity: '1' }] } }), /on credit hold/);
  });

  it('refuses a release in the database without an approved request, or with one decided by the creator', async () => {
    const asApp = (fn: (tx: any) => Promise<unknown>) => withRls(h.conn.db, scope(), fn);
    await expect(asApp(tx => tx.update(salesOrders).set({ status: 'RELEASED' }).where(eq(salesOrders.id, held.id)))).rejects.toThrow();
    await expect(asApp(async tx => {
      await tx.update(approvalRequests).set({ status: 'APPROVED', decidedBy: sales, decidedAt: new Date() }).where(eq(approvalRequests.id, held.creditRequestId));
      await tx.update(salesOrders).set({ status: 'RELEASED' }).where(eq(salesOrders.id, held.id));
    })).rejects.toThrow();
    const [after] = await h.conn.db.select().from(salesOrders).where(eq(salesOrders.id, held.id));
    expect(after!.status).toBe('ON_CREDIT_HOLD');
  });

  it('is released by the credit controller (not the creator, within their limit) and then delivers', async () => {
    const releasedOrder = ok(await call('demo-credit', 'POST', `/v1/sales/orders/${held.id}/approve-credit`, { body: { note: 'Bank guarantee received' } }));
    expect(releasedOrder).toMatchObject({ status: 'RELEASED', releasedByLabel: expect.stringContaining('Layla') });
    const d = await postedDelivery(releasedOrder, '10');
    expect(d.status).toBe('POSTED');
  });

  it('refuses self-approval, approval over the approver\'s limit, and sends a rejected order back to draft', async () => {
    const own = await submitted('CUS-0003', [{ ...service, unitPrice: '100' }], 'demo-cfo');
    expect(own.status).toBe('ON_CREDIT_HOLD');
    refused(await call('demo-cfo', 'POST', `/v1/sales/orders/${own.id}/approve-credit`, { body: {} }), /cannot approve a document you created/, 403);
    const big = await submitted('CUS-0003', [{ ...service, unitPrice: '200000' }]);
    refused(await call('demo-credit', 'POST', `/v1/sales/orders/${big.id}/approve-credit`, { body: {} }), /approval limit/, 403);
    const rejected = ok(await call('demo-cfo', 'POST', `/v1/sales/orders/${big.id}/reject-credit`, { body: { note: 'No guarantee' } }));
    expect(rejected).toMatchObject({ status: 'DRAFT', creditRequestId: null });
  });

  it('a manual credit hold sends every new order to hold and blocks deliveries', async () => {
    const so = await released('CUS-0001', [{ ...goods, quantity: '5' }]);
    ok(await call('demo-credit', 'POST', `/v1/customers/${cus['CUS-0001']}/credit`, { body: { creditHold: true, reason: 'Disputed balance' } }));
    const d = ok(await call('demo-dispatch', 'POST', '/v1/sales/deliveries', { body: { orderId: so.id, deliveryDate: '2026-12-03', lines: [{ orderLineId: so.lines[0].id, quantity: '1' }] } }), 201);
    refused(await call('demo-dispatch', 'POST', `/v1/sales/deliveries/${d.id}/post`), /on credit hold/);
    const next = await submitted('CUS-0001', [{ ...goods, quantity: '1' }]);
    expect(next.status).toBe('ON_CREDIT_HOLD');
    expect(next.creditCheck.reasons).toContain('The customer is on credit hold');
    ok(await call('demo-credit', 'POST', `/v1/customers/${cus['CUS-0001']}/credit`, { body: { creditHold: false, reason: 'Dispute settled' } }));
  });
});

describe('controls in the ledger and the database (D-95, D-96, D-98)', () => {
  it('refuses manual journals on AR control 1020, and AR_INVOICE as a manual voucher type', async () => {
    const manual = (voucherType: string) =>
      call('demo-finance', 'POST', '/v1/finance/journals', {
        body: { voucherType, voucherDate: '2026-12-10', postingDate: '2026-12-10', reference: 'CTL', narration: 'AR control test', lines: [{ accountCode: '1020', debit: '5.000', credit: '0' }, { accountCode: '4030', debit: '0', credit: '5.000' }] }
      });
    refused(await manual('GENERAL'), /control account; it is posted only from customer invoices/);
    expect((await manual('AR_INVOICE')).status).toBe(422);
    const [entry] = await h.conn.db.select().from(journalEntries).where(eq(journalEntries.voucherType, 'GENERAL')).limit(1);
    const [ar] = await h.conn.db.select().from(glAccounts).where(and(eq(glAccounts.companyId, cid['HOLD-01']!), eq(glAccounts.code, '1020')));
    expect(ar!.controlKind).toBe('AR');
    await expect(h.conn.db.execute(sql`insert into journal_lines (entry_id, company_id, line_no, account_id, debit, credit, base_debit, base_credit, currency, rate) values (${entry!.id}, ${cid['HOLD-01']!}, 99, ${ar!.id}, 1, 0, 1, 0, 'OMR', 1)`)).rejects.toThrow();
  });

  it('takes VAT only from tax codes, refuses control and non-revenue accounts on sales lines', async () => {
    refused(await call('demo-sales', 'POST', '/v1/sales/orders', { body: orderBody('CUS-0001', [{ ...goods, taxCode: 'VAT-NONE' }]) }), /tax code VAT-NONE does not exist/);
    refused(await call('demo-sales', 'POST', '/v1/sales/orders', { body: orderBody('CUS-0001', [{ ...goods, taxCode: 'VAT-RC' }]) }), /reverse-charge/);
    refused(await call('demo-sales', 'POST', '/v1/sales/orders', { body: orderBody('CUS-0001', [{ ...goods, accountCode: '1020' }]) }), /control account|not a revenue account/);
    refused(await call('demo-sales', 'POST', '/v1/sales/orders', { body: orderBody('CUS-0001', [{ ...goods, accountCode: '6020' }]) }), /not a revenue account/);
    const zero = ok(await call('demo-sales', 'POST', '/v1/sales/orders', { body: orderBody('CUS-0001', [{ ...goods, quantity: '1', discountPercent: '0', taxCode: 'VAT-ZERO' }]) }), 201);
    expect(zero).toMatchObject({ vatTotal: '0.000', grossTotal: '80.000' });
  });

  it('makes posted invoices, their numbers and open items immutable in the database', async () => {
    const so = await released('CUS-0001', [{ ...service, unitPrice: '40' }]);
    const draft = ok(await call('demo-ar', 'POST', '/v1/receivables/invoices', { body: { orderId: so.id, invoiceDate: '2026-12-09', lines: [{ orderLineId: so.lines[0].id, quantity: '1' }] } }), 201);
    await expect(h.conn.db.execute(sql`update customer_invoices set number = 'INV-HACK' where id = ${draft.id}`)).rejects.toThrow();
    const posted = ok(await call('demo-ar', 'POST', `/v1/receivables/invoices/${draft.id}/post`));
    await expect(h.conn.db.execute(sql`update customer_invoices set gross_total = 1, net_total = 1, vat_total = 0 where id = ${posted.id}`)).rejects.toThrow();
    await expect(h.conn.db.execute(sql`update customer_invoices set number = 'INV-9999' where id = ${posted.id}`)).rejects.toThrow();
    await expect(h.conn.db.execute(sql`update ar_open_items set amount = 1 where invoice_id = ${posted.id}`)).rejects.toThrow();
    await expect(h.conn.db.execute(sql`delete from customer_invoice_lines where invoice_id = ${posted.id}`)).rejects.toThrow();
    const audit = await h.conn.db.select().from(auditLog).where(eq(auditLog.entityId, posted.id));
    expect(audit.map(a => a.action)).toEqual(expect.arrayContaining(['CREATE', 'POST']));
    await reconciled();
  });

  it('isolates companies: HOLD-01 customers and orders are invisible from IND-02, and personas outside HOLD-01 are refused', async () => {
    const list = ok(await call('demo-finance', 'GET', '/v1/customers', { company: 'IND-02' }));
    expect(list.data).toEqual([]);
    const [anyOrder] = await h.conn.db.select().from(salesOrders).limit(1);
    expect((await call('demo-finance', 'GET', `/v1/sales/orders/${anyOrder!.id}`, { company: 'IND-02' })).status).toBe(404);
    expect((await call('demo-sales', 'GET', '/v1/customers', { company: 'IND-02' })).status).toBe(403);
    const rows = await withRls(h.conn.db, { ...scope(), companyId: cid['IND-02']! }, tx => tx.select().from(salesOrders));
    expect(rows).toEqual([]);
  });
});

// RLS scope of the sales rep in HOLD-01 (from the database, as the API builds it).
let sales = '';
const tenantId = { value: '' };
const scope = () => ({ tenantId: tenantId.value, userId: sales, isTenantAdmin: false, companyIds: [cid['HOLD-01']!], companyId: cid['HOLD-01']! });
beforeAll(async () => {
  const [t] = await h.conn.db.select().from(tenants);
  tenantId.value = t!.id;
  const [u] = await h.conn.db.select().from(users).where(eq(users.subject, 'demo-sales'));
  sales = u!.id;
});
