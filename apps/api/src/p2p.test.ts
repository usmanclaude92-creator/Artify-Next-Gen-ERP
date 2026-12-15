import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { withRls } from './db/rls.ts';
import { approvalRequests, auditLog, companies, glAccounts, goodsReceipts, journalEntries, postingEvents, suppliers, tenants, users } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-17a (docs/adr/0006-t17-procure-to-pay-plan.md, defaults D-40 to D-55): procure-to-pay on the server, checked end to end
// against the ADR's acceptance criteria. All data is the fictional demo tenant.
let h: Harness;
const cid: Record<string, string> = {};
let supplierId = '';
let otherSupplierId = '';
beforeAll(async () => {
  h = await startHarness();
  for (const c of await h.conn.db.select().from(companies)) cid[c.code] = c.id;
  const sups = await h.conn.db.select().from(suppliers).where(eq(suppliers.companyId, cid['HOLD-01']!));
  supplierId = sups.find(s => s.code === 'SUP-0001')!.id;
  otherSupplierId = sups.find(s => s.code === 'SUP-0002')!.id;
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
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid[opts.company ?? 'HOLD-01']!, ...(method === 'POST' ? { 'idempotency-key': opts.key ?? `p2p-${++n}` } : {}) },
    payload: (opts.body ?? (method === 'POST' ? {} : undefined)) as object | undefined
  });
  return { status: res.statusCode, body: res.json() as Body };
};
const messages = (b: Body) => [b.detail, ...(b.errors ?? []).map(e => e.message)].join(' | ');

const poBody = (over: Record<string, unknown> = {}, lines?: unknown[]) => ({
  supplierId,
  orderDate: '2026-12-01',
  notes: 'Office supplies (demo)',
  lines: lines ?? [{ description: 'Printer paper, boxes', quantity: '100', uom: 'BOX', unitPrice: '10', taxCode: 'VAT-STD', accountCode: '6020', costCenter: 'CC-ADM' }],
  ...over
});

/** A purchase order created by the buyer, approved by the finance manager and issued: ready to receive. */
async function issuedPo(lines?: unknown[], over: Record<string, unknown> = {}) {
  const created = await call('demo-buyer', 'POST', '/v1/procurement/purchase-orders', { body: poBody(over, lines) });
  expect(created.status, messages(created.body)).toBe(201);
  const id = created.body.id as string;
  expect((await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${id}/submit`)).status).toBe(200);
  const approved = await call('demo-finance', 'POST', `/v1/procurement/purchase-orders/${id}/approve`, { body: { note: 'ok' } });
  expect(approved.status, messages(approved.body)).toBe(200);
  const issued = await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${id}/issue`);
  expect(issued.status, messages(issued.body)).toBe(200);
  return issued.body;
}

async function postedReceipt(po: Body, qty = '100', date = '2026-12-05') {
  const r = await call('demo-receiver', 'POST', '/v1/procurement/goods-receipts', { body: { poId: po.id, receiptDate: date, deliveryNote: 'DN-1', lines: [{ poLineId: po.lines[0].id, quantityAccepted: qty }] } });
  expect(r.status, messages(r.body)).toBe(201);
  const posted = await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${r.body.id}/post`);
  expect(posted.status, messages(posted.body)).toBe(200);
  return posted.body;
}

let invoiceNo = 0;
const invoiceBody = (po: Body, over: Record<string, unknown> = {}, line: Record<string, unknown> = {}) => ({
  poId: po.id,
  supplierInvoiceNo: `SI-${++invoiceNo}`,
  invoiceDate: '2026-12-08',
  statedNet: '1000.000',
  statedVat: '50.000',
  statedGross: '1050.000',
  lines: [{ poLineId: po.lines[0].id, quantity: '100', unitPrice: '10', ...line }],
  ...over
});

const journalLines = async (journalId: string) => {
  const j = await call('demo-auditor', 'GET', `/v1/finance/journals/${journalId}`);
  return (j.body.lines as Body[]).map(l => ({ account: l.accountCode, debit: l.debit, credit: l.credit }));
};

describe('the happy path (criterion 1): order, approval, receipt, matched invoice, AP item', () => {
  let po: Body;
  let receipt: Body;
  let invoice: Body;

  it('prices the order in OMR with VAT and needs one approval by someone else', async () => {
    po = await issuedPo();
    expect(po).toMatchObject({ status: 'ISSUED', currency: 'OMR', netTotal: '1000.000', vatTotal: '50.000', grossTotal: '1050.000', approvedByLabel: expect.any(String) });
    const [request] = await h.conn.db.select().from(approvalRequests).where(eq(approvalRequests.id, po.approvalRequestId));
    expect(request).toMatchObject({ documentType: 'purchase_order', status: 'APPROVED', amount: '1050.000' });
  });

  it('posts the receipt once: Dr 6020, Cr GR/IR 2015 at the order price', async () => {
    receipt = await postedReceipt(po);
    expect(receipt).toMatchObject({ status: 'POSTED', lines: [{ value: '1000.000' }] });
    expect(await journalLines(receipt.journalId)).toEqual([
      { account: '6020', debit: '1000.000', credit: '0.000' },
      { account: '2015', debit: '0.000', credit: '1000.000' }
    ]);
    const [j] = await h.conn.db.select().from(journalEntries).where(eq(journalEntries.id, receipt.journalId));
    expect(j).toMatchObject({ voucherType: 'GOODS_RECEIPT', status: 'POSTED' });
  });

  it('matches and posts the invoice: Dr GR/IR, Dr input VAT, Cr AP control, and opens the AP item with its due date', async () => {
    const created = await call('demo-ap', 'POST', '/v1/payables/invoices', { body: invoiceBody(po) });
    expect(created.status, messages(created.body)).toBe(201);
    const match = await call('demo-ap', 'GET', `/v1/payables/invoices/${created.body.id}/match`);
    expect(match.body).toMatchObject({ outcome: 'MATCHED', errors: [], exceptions: [], computed: { net: '1000.000', vat: '50.000', gross: '1050.000' } });
    const posted = await call('demo-ap', 'POST', `/v1/payables/invoices/${created.body.id}/post`);
    expect(posted.status, messages(posted.body)).toBe(200);
    invoice = posted.body;
    expect(invoice).toMatchObject({ status: 'POSTED', matchOutcome: 'MATCHED', dueDate: '2027-01-07', lines: [{ clearing: '1000.000' }] });
    expect(await journalLines(invoice.journalId)).toEqual([
      { account: '2015', debit: '1000.000', credit: '0.000' },
      { account: '1050', debit: '50.000', credit: '0.000' },
      { account: '2010', debit: '0.000', credit: '1050.000' }
    ]);
    const items = await call('demo-ap', 'GET', '/v1/payables/open-items');
    expect(items.body.data).toEqual([expect.objectContaining({ invoiceId: invoice.id, amount: '1050.000', status: 'OPEN', dueDate: '2027-01-07' })]);
  });

  it('reconciles the sub-ledger with the ledger (criterion 7)', async () => {
    const rec = await call('demo-auditor', 'GET', '/v1/payables/reconciliation');
    expect(rec.body.payables).toMatchObject({ postedBySubLedger: '1050.000', openItems: '1050.000', difference: '0.000', reconciled: true });
    expect(rec.body.goodsReceivedNotInvoiced).toMatchObject({ ledgerBalance: '0.000', receivedNotCleared: '0.000', reconciled: true });
  });

  it('records one posting event per document event, under its rule (T-26)', async () => {
    const events = await call('demo-auditor', 'GET', '/v1/posting-events');
    expect(events.body.data.map((e: Body) => [e.sourceType, e.eventType, e.ruleId])).toEqual(
      expect.arrayContaining([
        ['goods_receipt', 'GOODS_RECEIPT_POSTED', 'P2P-GRN-1'],
        ['supplier_invoice', 'SUPPLIER_INVOICE_POSTED', 'P2P-INV-1']
      ])
    );
  });

  it('lists the invoice as ready for payment only when due and not on hold', async () => {
    expect((await call('demo-ap', 'GET', '/v1/payables/due?dueBy=2027-01-06')).body.data).toEqual([]);
    expect((await call('demo-ap', 'GET', '/v1/payables/due?dueBy=2027-01-07')).body.data).toHaveLength(1);
    expect((await call('demo-ap', 'POST', `/v1/payables/invoices/${invoice.id}/hold`, { body: { reason: 'Quality query' } })).status).toBe(200);
    expect((await call('demo-ap', 'GET', '/v1/payables/due?dueBy=2027-01-07')).body.data).toEqual([]);
    expect((await call('demo-ap', 'POST', `/v1/payables/invoices/${invoice.id}/release`)).status).toBe(200);
    expect((await call('demo-ap', 'GET', '/v1/payables/due?dueBy=2027-01-07')).body.data).toHaveLength(1);
  });

  it('audits every step in the same transaction (criterion 9)', async () => {
    const rows = await h.conn.db.select({ entity: auditLog.entity, action: auditLog.action }).from(auditLog).where(eq(auditLog.entityId, po.id));
    expect(rows.map(r => r.action)).toEqual(expect.arrayContaining(['CREATE', 'SUBMIT', 'APPROVE', 'ISSUE']));
    const inv = await h.conn.db.select({ action: auditLog.action }).from(auditLog).where(eq(auditLog.entityId, invoice.id));
    expect(inv.map(r => r.action)).toEqual(expect.arrayContaining(['CREATE', 'POST', 'HOLD', 'RELEASE']));
  });

  it('refuses reversing the receipt once invoiced, and reverses invoice then receipt cleanly', async () => {
    const early = await call('demo-finance', 'POST', `/v1/procurement/goods-receipts/${receipt.id}/reverse`, { body: { reason: 'Wrong delivery' } });
    expect(early.status).toBe(422);
    expect(messages(early.body)).toMatch(/invoiced/);
    const inv = await call('demo-finance', 'POST', `/v1/payables/invoices/${invoice.id}/reverse`, { body: { reason: 'Supplier credit' } });
    expect(inv.status, messages(inv.body)).toBe(200);
    expect(inv.body.status).toBe('REVERSED');
    const rec1 = await call('demo-auditor', 'GET', '/v1/payables/reconciliation');
    expect(rec1.body.goodsReceivedNotInvoiced).toMatchObject({ ledgerBalance: '1000.000', receivedNotCleared: '1000.000', reconciled: true });
    expect(rec1.body.payables).toMatchObject({ openItems: '0.000', reconciled: true });
    const grn = await call('demo-finance', 'POST', `/v1/procurement/goods-receipts/${receipt.id}/reverse`, { body: { reason: 'Wrong delivery' } });
    expect(grn.status, messages(grn.body)).toBe(200);
    const rec2 = await call('demo-auditor', 'GET', '/v1/payables/reconciliation');
    expect(rec2.body.goodsReceivedNotInvoiced).toMatchObject({ ledgerBalance: '0.000', reconciled: true });
  });
});

describe('exactly once (criterion 5)', () => {
  it('posts a receipt once even when two posts race, and a repeat returns it unchanged', async () => {
    const po = await issuedPo();
    const r = await call('demo-receiver', 'POST', '/v1/procurement/goods-receipts', { body: { poId: po.id, receiptDate: '2026-12-05', lines: [{ poLineId: po.lines[0].id, quantityAccepted: '40' }] } });
    const [a, b] = await Promise.all([call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${r.body.id}/post`), call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${r.body.id}/post`)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body.journalId).toBe(b.body.journalId);
    const again = await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${r.body.id}/post`);
    expect(again.body.journalId).toBe(a.body.journalId);
    const events = await h.conn.db.select().from(postingEvents).where(eq(postingEvents.sourceId, r.body.id));
    expect(events).toHaveLength(1);
    const journals = await h.conn.db.select().from(journalEntries).where(eq(journalEntries.reference, r.body.number));
    expect(journals).toHaveLength(1);
    const after = await call('demo-auditor', 'GET', `/v1/procurement/purchase-orders/${po.id}`);
    expect(after.body.lines[0]).toMatchObject({ receivedQty: '40.000', receivedValue: '400.000' });
  });
});

describe('refusals (criteria 2 to 4)', () => {
  it('refuses receiving more than ordered, and a receipt dated in a closed period (D-53)', async () => {
    const po = await issuedPo();
    const over = await call('demo-receiver', 'POST', '/v1/procurement/goods-receipts', { body: { poId: po.id, receiptDate: '2026-12-05', lines: [{ poLineId: po.lines[0].id, quantityAccepted: '101' }] } });
    expect((await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${over.body.id}/post`)).status).toBe(422);
    const closed = await call('demo-receiver', 'POST', '/v1/procurement/goods-receipts', { body: { poId: po.id, receiptDate: '2026-03-05', lines: [{ poLineId: po.lines[0].id, quantityAccepted: '10' }] } });
    const posted = await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${closed.body.id}/post`);
    expect(posted.status).toBe(422);
    expect(messages(posted.body)).toMatch(/closed/);
  });

  it('refuses reverse-charge lines, control accounts on order lines and a blocked supplier (D-47, D-50)', async () => {
    const rc = await call('demo-buyer', 'POST', '/v1/procurement/purchase-orders', { body: poBody({}, [{ description: 'Imported service', quantity: '1', uom: 'EA', unitPrice: '100', taxCode: 'VAT-RC', accountCode: '6020' }]) });
    expect(rc.status).toBe(422);
    expect(messages(rc.body)).toMatch(/reverse-charge/);
    const ctl = await call('demo-buyer', 'POST', '/v1/procurement/purchase-orders', { body: poBody({}, [{ description: 'x', quantity: '1', uom: 'EA', unitPrice: '100', taxCode: 'VAT-STD', accountCode: '2015' }]) });
    expect(ctl.status).toBe(422);
    expect((await call('demo-cfo', 'PATCH', `/v1/suppliers/${otherSupplierId}`, { body: { status: 'BLOCKED' } })).status).toBe(200);
    const blocked = await call('demo-buyer', 'POST', '/v1/procurement/purchase-orders', { body: poBody({ supplierId: otherSupplierId }) });
    expect(blocked.status).toBe(422);
    expect((await call('demo-cfo', 'PATCH', `/v1/suppliers/${otherSupplierId}`, { body: { status: 'ACTIVE' } })).status).toBe(200);
  });

  it('refuses a duplicate supplier invoice number, and allows it again once the draft is cancelled (D-49)', async () => {
    const po = await issuedPo();
    await postedReceipt(po);
    const first = await call('demo-ap', 'POST', '/v1/payables/invoices', { body: invoiceBody(po, { supplierInvoiceNo: 'DUP-1' }) });
    expect(first.status).toBe(201);
    const dup = await call('demo-ap', 'POST', '/v1/payables/invoices', { body: invoiceBody(po, { supplierInvoiceNo: 'DUP-1' }) });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('duplicate_supplier_invoice');
    expect((await call('demo-ap', 'POST', `/v1/payables/invoices/${first.body.id}/cancel`, { body: { reason: 'Entered twice' } })).status).toBe(200);
    expect((await call('demo-ap', 'POST', '/v1/payables/invoices', { body: invoiceBody(po, { supplierInvoiceNo: 'DUP-1' }) })).status).toBe(201);
  });

  it('refuses an invoice that does not add up, or whose lines differ from its stated net', async () => {
    const po = await issuedPo();
    const bad = await call('demo-ap', 'POST', '/v1/payables/invoices', { body: invoiceBody(po, { statedGross: '1051.000' }) });
    expect(bad.status).toBe(422);
    await postedReceipt(po);
    const off = await call('demo-ap', 'POST', '/v1/payables/invoices', { body: invoiceBody(po, { statedNet: '990.000', statedGross: '1040.000' }) });
    const posted = await call('demo-ap', 'POST', `/v1/payables/invoices/${off.body.id}/post`);
    expect(posted.status).toBe(422);
    expect(messages(posted.body)).toMatch(/lines total 1000.000 net/);
  });
});

describe('match exceptions and the override (criterion 3, D-42)', () => {
  it('blocks a price difference until someone other than the invoice creator approves an override; the difference goes to the line account', async () => {
    const po = await issuedPo();
    await postedReceipt(po);
    const inv = await call('demo-ap', 'POST', '/v1/payables/invoices', { body: invoiceBody(po, { statedNet: '1010.000', statedVat: '50.500', statedGross: '1060.500' }, { unitPrice: '10.1' }) });
    expect(inv.status, messages(inv.body)).toBe(201);
    const blocked = await call('demo-ap', 'POST', `/v1/payables/invoices/${inv.body.id}/post`);
    expect(blocked.status).toBe(422);
    expect(blocked.body.code).toBe('match_exception');
    expect(messages(blocked.body)).toMatch(/unit price 10.100000 differs/);
    expect((await call('demo-ap', 'POST', `/v1/payables/invoices/${inv.body.id}/submit-override`, { body: { reason: 'Agreed price increase' } })).status).toBe(200);
    // The AP clerk cannot approve (no override.approve); the CFO can, the finance manager could too.
    expect((await call('demo-ap', 'POST', `/v1/payables/invoices/${inv.body.id}/override/approve`)).status).toBe(403);
    const ok = await call('demo-cfo', 'POST', `/v1/payables/invoices/${inv.body.id}/override/approve`, { body: { note: 'Confirmed with buyer' } });
    expect(ok.status, messages(ok.body)).toBe(200);
    const posted = await call('demo-ap', 'POST', `/v1/payables/invoices/${inv.body.id}/post`);
    expect(posted.status, messages(posted.body)).toBe(200);
    expect(posted.body.matchOutcome).toBe('EXCEPTION');
    expect(await journalLines(posted.body.journalId)).toEqual([
      { account: '2015', debit: '1000.000', credit: '0.000' },
      { account: '6020', debit: '10.000', credit: '0.000' },
      { account: '1050', debit: '50.500', credit: '0.000' },
      { account: '2010', debit: '0.000', credit: '1060.500' }
    ]);
    const rec = await call('demo-auditor', 'GET', '/v1/payables/reconciliation');
    expect(rec.body.payables.reconciled).toBe(true);
    expect(rec.body.goodsReceivedNotInvoiced.reconciled).toBe(true);
  });

  it('refuses invoicing more than was received, and a partial invoice clears only its share of GR/IR', async () => {
    const po = await issuedPo();
    await postedReceipt(po, '30');
    const over = await call('demo-ap', 'POST', '/v1/payables/invoices', { body: invoiceBody(po, {}, {}) });
    expect((await call('demo-ap', 'POST', `/v1/payables/invoices/${over.body.id}/post`)).body.code).toBe('match_exception');
    const part = await call('demo-ap', 'POST', '/v1/payables/invoices', { body: invoiceBody(po, { statedNet: '300.000', statedVat: '15.000', statedGross: '315.000' }, { quantity: '30' }) });
    const posted = await call('demo-ap', 'POST', `/v1/payables/invoices/${part.body.id}/post`);
    expect(posted.status, messages(posted.body)).toBe(200);
    expect(posted.body.lines[0].clearing).toBe('300.000');
  });
});

describe('segregation of duties (criterion 10, D-44, D-45)', () => {
  it('stops self-approval, receiving against your own order, and posting an invoice on an order you approved', async () => {
    const created = await call('demo-cfo', 'POST', '/v1/procurement/purchase-orders', { body: poBody() });
    await call('demo-cfo', 'POST', `/v1/procurement/purchase-orders/${created.body.id}/submit`);
    const self = await call('demo-cfo', 'POST', `/v1/procurement/purchase-orders/${created.body.id}/approve`);
    expect(self.status).toBe(403);
    expect(self.body.code).toBe('self_approval');
    expect((await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${created.body.id}/approve`)).body.code).toBe('no_permission');
    expect((await call('demo-finance', 'POST', `/v1/procurement/purchase-orders/${created.body.id}/approve`)).status).toBe(200);
    expect((await call('demo-cfo', 'POST', `/v1/procurement/purchase-orders/${created.body.id}/issue`)).status).toBe(200);
    const r = await call('demo-cfo', 'POST', '/v1/procurement/goods-receipts', { body: { poId: created.body.id, receiptDate: '2026-12-05', lines: [{ poLineId: created.body.lines[0].id, quantityAccepted: '100' }] } });
    const own = await call('demo-cfo', 'POST', `/v1/procurement/goods-receipts/${r.body.id}/post`);
    expect(own.status).toBe(403);
    expect(own.body.code).toBe('segregation_of_duties');
    expect((await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${r.body.id}/post`)).status).toBe(200);
    const inv = await call('demo-ap', 'POST', '/v1/payables/invoices', { body: invoiceBody({ id: created.body.id, lines: created.body.lines }) });
    const approver = await call('demo-finance', 'POST', `/v1/payables/invoices/${inv.body.id}/post`);
    expect(approver.status).toBe(403);
    expect(approver.body.code).toBe('segregation_of_duties');
  });

  it('refuses an order above the approver\'s limit, and roles outside their P2P actions', async () => {
    const big = await call('demo-buyer', 'POST', '/v1/procurement/purchase-orders', { body: poBody({}, [{ description: 'Fit-out', quantity: '1', uom: 'LOT', unitPrice: '300000', taxCode: 'VAT-STD', accountCode: '6020' }]) });
    await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${big.body.id}/submit`);
    expect((await call('demo-finance', 'POST', `/v1/procurement/purchase-orders/${big.body.id}/approve`)).body.code).toBe('over_limit');
    expect((await call('demo-receiver', 'POST', '/v1/procurement/purchase-orders', { body: poBody() })).status).toBe(403);
    expect((await call('demo-buyer', 'POST', '/v1/payables/invoices', { body: invoiceBody({ id: big.body.id, lines: big.body.lines }) })).status).toBe(403);
    expect((await call('demo-auditor', 'POST', '/v1/suppliers', { body: { code: 'X', name: 'X', country: 'Oman', paymentTermsDays: 30 } })).status).toBe(403);
  });

  it('keeps P2P approvals out of the generic approval routes', async () => {
    const made = await call('demo-finance', 'POST', '/v1/approvals', { body: { documentType: 'purchase_order', documentId: 'x', description: 'x', amount: '1.000', currency: 'OMR' } });
    expect(made.status).toBe(409);
    const [pending] = await h.conn.db.select().from(approvalRequests).where(and(eq(approvalRequests.documentType, 'purchase_order'), eq(approvalRequests.status, 'PENDING')));
    expect((await call('demo-ceo', 'POST', `/v1/approvals/${pending!.id}/approve`)).status).toBe(409);
  });
});

describe('the ledger stays in step (criteria 6, 8, D-50)', () => {
  it('refuses manual journals on the AP and GR/IR control accounts, and AP_INVOICE as a manual voucher type', async () => {
    const manual = (accountCode: string, voucherType = 'GENERAL') =>
      call('demo-finance', 'POST', '/v1/finance/journals', {
        body: { voucherType, voucherDate: '2026-12-10', postingDate: '2026-12-10', reference: 'CTL', narration: 'Control test', lines: [{ accountCode: '6020', debit: '5.000', credit: '0' }, { accountCode, debit: '0', credit: '5.000' }] }
      });
    for (const code of ['2010', '2015']) {
      const res = await manual(code);
      expect(res.status).toBe(422);
      expect(messages(res.body)).toMatch(/control account/);
    }
    expect((await manual('2030', 'AP_INVOICE')).status).toBe(422);
    // Even bypassing the API, the database refuses a line on a control account in a general journal.
    const [entry] = await h.conn.db.select().from(journalEntries).where(eq(journalEntries.voucherType, 'GENERAL')).limit(1);
    const [ap] = await h.conn.db.select().from(glAccounts).where(and(eq(glAccounts.companyId, cid['HOLD-01']!), eq(glAccounts.code, '2010')));
    await expect(h.conn.db.execute(sql`insert into journal_lines (entry_id, company_id, line_no, account_id, debit, credit, base_debit, base_credit, currency, rate) values (${entry!.id}, ${cid['HOLD-01']!}, 99, ${ap!.id}, 0, 1, 0, 1, 'OMR', 1)`)).rejects.toThrow();
  });

  it('refuses reversing a document\'s journal through the journal route', async () => {
    // A receipt that is still posted (the happy path reversed its own), so the journal has no reversal yet.
    const [live] = await h.conn.db.select().from(goodsReceipts).where(eq(goodsReceipts.status, 'POSTED')).limit(1);
    const res = await call('demo-cfo', 'POST', `/v1/finance/journals/${live!.journalId}/reverse`, { body: { reason: 'Bypass attempt' } });
    expect(res.status).toBe(422);
    expect(messages(res.body)).toMatch(/reverse that document instead/);
  });

  it('makes posted documents and posting events immutable in the database (criterion 6)', async () => {
    const [posted] = await h.conn.db.select().from(goodsReceipts).where(eq(goodsReceipts.status, 'POSTED')).limit(1);
    await expect(h.conn.db.update(goodsReceipts).set({ receiptDate: '2026-12-31' }).where(eq(goodsReceipts.id, posted!.id))).rejects.toThrow();
    await expect(h.conn.db.update(goodsReceipts).set({ status: 'DRAFT' }).where(eq(goodsReceipts.id, posted!.id))).rejects.toThrow();
    await expect(h.conn.db.execute(sql`update posting_events set rule_id = 'X'`)).rejects.toThrow();
    await expect(h.conn.db.execute(sql`delete from posting_events`)).rejects.toThrow();
    await expect(h.conn.db.execute(sql`update purchase_order_lines set unit_price = 1 where po_id in (select id from purchase_orders where status = 'ISSUED')`)).rejects.toThrow();
  });
});

describe('company and tenant isolation (criterion 11)', () => {
  it('shows P2P data only in its company, and nothing to a user without that company', async () => {
    expect((await call('demo-procurement', 'GET', '/v1/procurement/purchase-orders', { company: 'IND-02' })).body.data).toEqual([]);
    expect((await call('demo-procurement', 'GET', '/v1/suppliers', { company: 'IND-02' })).body.data).toEqual([]);
    expect((await call('demo-procurement', 'GET', '/v1/suppliers', { company: 'HOLD-01' })).status).toBe(403);
    const demo = (await h.conn.db.select().from(tenants).where(eq(tenants.code, 'demo')))[0]!;
    const zaid = (await h.conn.db.select().from(users).where(eq(users.subject, 'demo-finance')))[0]!;
    const seen = await withRls(h.conn.db, { tenantId: demo.id, userId: zaid.id, isTenantAdmin: false, companyIds: [cid['IND-02']!] }, async tx => (await tx.select().from(suppliers)).length);
    expect(seen).toBe(0);
  });

  it('never lets request handlers set the control-account marker', async () => {
    const demo = (await h.conn.db.select().from(tenants).where(eq(tenants.code, 'demo')))[0]!;
    const cfo = (await h.conn.db.select().from(users).where(eq(users.subject, 'demo-cfo')))[0]!;
    const attempt = withRls(h.conn.db, { tenantId: demo.id, userId: cfo.id, isTenantAdmin: true, companyIds: [cid['HOLD-01']!] }, tx => tx.execute(sql`update gl_accounts set control_kind = null where code = '2010'`));
    await expect(attempt).rejects.toThrow();
  });
});
