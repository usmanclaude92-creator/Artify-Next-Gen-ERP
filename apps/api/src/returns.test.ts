import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { withRls } from './db/rls.ts';
import { apOpenItems, companies, purchaseOrderLines, purchaseReturns, supplierCreditNotes, suppliers, tenants, users } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-17d (docs/adr/0006-t17-procure-to-pay-plan.md, defaults D-60 to D-67): purchase returns, supplier credit notes and our
// debit notes, posted through the posting layer, with the AP and GR/IR reconciliations holding throughout. Fictional demo data.
let h: Harness;
const cid: Record<string, string> = {};
let supplierId = '';
beforeAll(async () => {
  h = await startHarness();
  for (const c of await h.conn.db.select().from(companies)) cid[c.code] = c.id;
  supplierId = (await h.conn.db.select().from(suppliers).where(eq(suppliers.companyId, cid['HOLD-01']!))).find(s => s.code === 'SUP-0001')!.id;
});
afterAll(async () => {
  await h.close();
});

type Body = Record<string, any> & { errors?: { message: string }[] };
let n = 0;
const call = async (who: string, method: 'GET' | 'POST', url: string, opts: { company?: string; body?: unknown } = {}) => {
  const res = await h.app.inject({
    method,
    url,
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid[opts.company ?? 'HOLD-01']!, ...(method === 'POST' ? { 'idempotency-key': `ret-${++n}` } : {}) },
    payload: (opts.body ?? (method === 'POST' ? {} : undefined)) as object | undefined
  });
  return { status: res.statusCode, body: res.json() as Body };
};
const messages = (b: Body) => [b.detail, ...(b.errors ?? []).map(e => e.message)].join(' | ');
const ok = (r: { status: number; body: Body }, status = 200) => {
  expect(r.status, messages(r.body)).toBe(status);
  return r.body;
};
const journalLines = async (journalId: string) => {
  const j = await call('demo-auditor', 'GET', `/v1/finance/journals/${journalId}`);
  return (j.body.lines as Body[]).map(l => [l.accountCode, l.debit, l.credit]);
};
const reconciled = async () => {
  const r = ok(await call('demo-auditor', 'GET', '/v1/payables/reconciliation'));
  expect(r.payables.reconciled, JSON.stringify(r.payables)).toBe(true);
  expect(r.goodsReceivedNotInvoiced.reconciled, JSON.stringify(r.goodsReceivedNotInvoiced)).toBe(true);
  return r;
};
const poLine = async (id: string) => (await h.conn.db.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.id, id)))[0]!;

/** Order 100 boxes at 10.000 + 5% VAT, received in full and invoiced in full (the T-17a happy path). */
async function invoicedOrder(invoiceNo: string) {
  const po = ok(
    await call('demo-buyer', 'POST', '/v1/procurement/purchase-orders', {
      body: { supplierId, orderDate: '2026-12-01', lines: [{ description: 'Printer paper, boxes', quantity: '100', uom: 'BOX', unitPrice: '10', taxCode: 'VAT-STD', accountCode: '6020', costCenter: 'CC-ADM' }] }
    }),
    201
  );
  ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/submit`));
  ok(await call('demo-finance', 'POST', `/v1/procurement/purchase-orders/${po.id}/approve`, { body: { note: 'ok' } }));
  ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/issue`));
  const draft = ok(await call('demo-receiver', 'POST', '/v1/procurement/goods-receipts', { body: { poId: po.id, receiptDate: '2026-12-05', lines: [{ poLineId: po.lines[0].id, quantityAccepted: '100' }] } }), 201);
  const receipt = ok(await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${draft.id}/post`));
  const inv = ok(
    await call('demo-ap', 'POST', '/v1/payables/invoices', {
      body: { poId: po.id, supplierInvoiceNo: invoiceNo, invoiceDate: '2026-12-08', statedNet: '1000.000', statedVat: '50.000', statedGross: '1050.000', lines: [{ poLineId: po.lines[0].id, quantity: '100', unitPrice: '10' }] }
    }),
    201
  );
  const invoice = ok(await call('demo-ap', 'POST', `/v1/payables/invoices/${inv.id}/post`));
  return { po, receipt, invoice };
}

describe('a return and the supplier credit note that follows it (defaults D-60 to D-66)', () => {
  let doc: Awaited<ReturnType<typeof invoicedOrder>>;
  let ret: Body;
  let note: Body;

  it('records and posts a return of 20 boxes: Dr GR/IR, Cr 6020 at the order price', async () => {
    doc = await invoicedOrder('SI-RET-1');
    const draft = ok(await call('demo-receiver', 'POST', '/v1/procurement/returns', { body: { receiptId: doc.receipt.id, returnDate: '2026-12-10', reason: 'Damaged boxes', lines: [{ receiptLineId: doc.receipt.lines[0].id, quantity: '20' }] } }), 201);
    expect(draft).toMatchObject({ number: expect.stringMatching(/^PRET-2026-\d{4}$/), status: 'DRAFT', receiptNumber: doc.receipt.number, poNumber: doc.po.number });
    ret = ok(await call('demo-receiver', 'POST', `/v1/procurement/returns/${draft.id}/post`));
    expect(ret).toMatchObject({ status: 'POSTED', value: '200.000', lines: [{ quantity: '20.000', value: '200.000' }] });
    expect(await journalLines(ret.journalId)).toEqual([
      ['2015', '200.000', '0.000'],
      ['6020', '0.000', '200.000']
    ]);
    expect(await poLine(doc.po.lines[0].id)).toMatchObject({ receivedQty: '80.000', receivedValue: '800.000', invoicedQty: '100.000' });
    // Returned after invoicing: GR/IR shows the goods returned and not yet credited, and still reconciles (D-61).
    const r = await reconciled();
    expect(r.goodsReceivedNotInvoiced.receivedNotCleared).not.toBe('0.000');
    // Posting again returns it as it is.
    expect(ok(await call('demo-receiver', 'POST', `/v1/procurement/returns/${draft.id}/post`)).journalId).toBe(ret.journalId);
  });

  it('refuses to return more than was accepted and not yet returned', async () => {
    const res = await call('demo-receiver', 'POST', '/v1/procurement/returns', { body: { receiptId: doc.receipt.id, returnDate: '2026-12-10', reason: 'Too many', lines: [{ receiptLineId: doc.receipt.lines[0].id, quantity: '81' }] } });
    expect(res.status).toBe(422);
    expect(messages(res.body)).toMatch(/more than the 80.000 accepted/);
    expect((await call('demo-ap', 'POST', '/v1/procurement/returns', { body: { receiptId: doc.receipt.id, returnDate: '2026-12-10', reason: 'x y z', lines: [{ receiptLineId: doc.receipt.lines[0].id, quantity: '1' }] } })).status).toBe(403);
  });

  it('refuses to reverse the receipt while the return stands', async () => {
    const res = await call('demo-cfo', 'POST', `/v1/procurement/goods-receipts/${doc.receipt.id}/reverse`, { body: { reason: 'Wrong receipt' } });
    expect(res.status).toBe(422);
    expect(messages(res.body)).toMatch(/posted return/);
  });

  it('enters the credit note only when the supplier figures match the computed credit exactly', async () => {
    const body = (over: Record<string, unknown> = {}) => ({
      kind: 'CREDIT_NOTE',
      invoiceId: doc.invoice.id,
      supplierDocumentNo: 'CN-RET-1',
      documentDate: '2026-12-12',
      reason: 'Credit for the 20 damaged boxes',
      statedNet: '200.000',
      statedVat: '10.000',
      statedGross: '210.000',
      lines: [{ invoiceLineId: doc.invoice.lines[0].id, quantity: '20', netAmount: '200.000' }],
      ...over
    });
    const wrong = await call('demo-ap', 'POST', '/v1/payables/credit-notes', { body: body({ statedVat: '10.500', statedGross: '210.500' }) });
    expect(wrong.status).toBe(422);
    expect(messages(wrong.body)).toMatch(/must match exactly/);
    expect((await call('demo-ap', 'POST', '/v1/payables/credit-notes', { body: body({ supplierDocumentNo: '' }) })).status).toBe(422);
    expect((await call('demo-ap', 'POST', '/v1/payables/credit-notes', { body: body({ lines: [{ invoiceLineId: doc.invoice.lines[0].id, quantity: '101', netAmount: '200.000' }] }) })).status).toBe(422);
    expect((await call('demo-receiver', 'POST', '/v1/payables/credit-notes', { body: body() })).status).toBe(403);
    note = ok(await call('demo-ap', 'POST', '/v1/payables/credit-notes', { body: body() }), 201);
    expect(note).toMatchObject({ number: expect.stringMatching(/^PCN-2026-\d{4}$/), kind: 'CREDIT_NOTE', status: 'DRAFT', statedGross: '210.000', lines: [{ vatAmount: '10.000', taxCode: 'VAT-STD' }] });
    const dup = await call('demo-ap', 'POST', '/v1/payables/credit-notes', { body: body() });
    expect(dup.status).toBe(409);
  });

  it('is posted by someone other than its creator: Dr AP, Cr GR/IR, Cr input VAT, and a negative AP item', async () => {
    const own = await call('demo-ap', 'POST', `/v1/payables/credit-notes/${note.id}/post`);
    expect(own.status).toBe(403);
    expect(own.body.code).toBe('segregation_of_duties');
    note = ok(await call('demo-cfo', 'POST', `/v1/payables/credit-notes/${note.id}/post`));
    expect(note).toMatchObject({ status: 'POSTED', lines: [{ clearing: '200.000' }] });
    expect(await journalLines(note.journalId)).toEqual([
      ['2010', '210.000', '0.000'],
      ['2015', '0.000', '200.000'],
      ['1050', '0.000', '10.000']
    ]);
    expect(await poLine(doc.po.lines[0].id)).toMatchObject({ receivedQty: '80.000', invoicedQty: '80.000', clearedValue: '800.000' });
    const items = ok(await call('demo-ap', 'GET', '/v1/payables/open-items')).data as Body[];
    expect(items.find(i => i.creditNoteId === note.id)).toMatchObject({ documentType: 'CREDIT_NOTE', documentNumber: note.number, invoiceId: doc.invoice.id, amount: '-210.000', status: 'OPEN' });
    expect(items.find(i => i.documentType === 'INVOICE' && i.invoiceId === doc.invoice.id)).toMatchObject({ amount: '1050.000' });
    const due = ok(await call('demo-ap', 'GET', '/v1/payables/due?dueBy=2027-12-31')).data as Body[];
    expect(due.some(i => i.creditNoteId === note.id)).toBe(true);
    const r = await reconciled();
    expect(r.goodsReceivedNotInvoiced.receivedNotCleared).toBe('0.000');
  });

  it('keeps the invoice from being reversed while the note stands, and reverses the note through itself', async () => {
    const res = await call('demo-cfo', 'POST', `/v1/payables/invoices/${doc.invoice.id}/reverse`, { body: { reason: 'Wrong invoice' } });
    expect(res.status).toBe(422);
    expect(messages(res.body)).toMatch(/reverse the note first/);
    const reversed = ok(await call('demo-cfo', 'POST', `/v1/payables/credit-notes/${note.id}/reverse`, { body: { reason: 'Entered twice' } }));
    expect(reversed).toMatchObject({ status: 'REVERSED', reversalJournalId: expect.any(String) });
    const [item] = await h.conn.db.select().from(apOpenItems).where(eq(apOpenItems.creditNoteId, note.id));
    expect(item!.status).toBe('REVERSED');
    expect(await poLine(doc.po.lines[0].id)).toMatchObject({ invoicedQty: '100.000', clearedValue: '1000.000' });
    await reconciled();
  });

  it('reverses the return: the goods count as received again', async () => {
    const reversed = ok(await call('demo-cfo', 'POST', `/v1/procurement/returns/${ret.id}/reverse`, { body: { reason: 'Supplier repaired them' } }));
    expect(reversed.status).toBe('REVERSED');
    expect(await poLine(doc.po.lines[0].id)).toMatchObject({ receivedQty: '100.000', receivedValue: '1000.000' });
    const r = await reconciled();
    expect(r.goodsReceivedNotInvoiced.receivedNotCleared).toBe('0.000');
  });
});

describe('debit notes we raise (defaults D-62, D-63, D-65)', () => {
  it('credits a price difference with no quantity: the net goes back to the line account', async () => {
    const doc = await invoicedOrder('SI-DN-1');
    const base = { kind: 'DEBIT_NOTE', invoiceId: doc.invoice.id, documentDate: '2026-12-12', reason: 'Agreed price reduction of 0.500 a box' };
    expect((await call('demo-ap', 'POST', '/v1/payables/credit-notes', { body: { ...base, supplierDocumentNo: 'X-1', lines: [{ invoiceLineId: doc.invoice.lines[0].id, quantity: '0', netAmount: '50' }] } })).status).toBe(422);
    const draft = ok(await call('demo-ap', 'POST', '/v1/payables/credit-notes', { body: { ...base, lines: [{ invoiceLineId: doc.invoice.lines[0].id, quantity: '0', netAmount: '50' }] } }), 201);
    expect(draft).toMatchObject({ number: expect.stringMatching(/^PDN-2026-\d{4}$/), kind: 'DEBIT_NOTE', supplierDocumentNo: '', statedNet: '50.000', statedVat: '2.500', statedGross: '52.500' });
    const posted = ok(await call('demo-cfo', 'POST', `/v1/payables/credit-notes/${draft.id}/post`));
    expect(await journalLines(posted.journalId)).toEqual([
      ['2010', '52.500', '0.000'],
      ['6020', '0.000', '50.000'],
      ['1050', '0.000', '2.500']
    ]);
    expect(await poLine(doc.po.lines[0].id)).toMatchObject({ invoicedQty: '100.000', clearedValue: '1000.000' });
    await reconciled();
    // What is left to credit on the line is the rest of its net.
    const over = await call('demo-ap', 'POST', '/v1/payables/credit-notes', { body: { ...base, lines: [{ invoiceLineId: doc.invoice.lines[0].id, quantity: '0', netAmount: '950.001' }] } });
    expect(over.status).toBe(422);
    expect(messages(over.body)).toMatch(/950.000 net invoiced/);
  });

  it('credits the rest of a line exactly, with no rounding residue in GR/IR or VAT', async () => {
    const doc = await invoicedOrder('SI-DN-2');
    const first = ok(await call('demo-ap', 'POST', '/v1/payables/credit-notes', { body: { kind: 'DEBIT_NOTE', invoiceId: doc.invoice.id, documentDate: '2026-12-12', reason: 'Short delivery, part 1', lines: [{ invoiceLineId: doc.invoice.lines[0].id, quantity: '33.333', netAmount: '333.330' }] } }), 201);
    ok(await call('demo-cfo', 'POST', `/v1/payables/credit-notes/${first.id}/post`));
    const rest = ok(await call('demo-ap', 'POST', '/v1/payables/credit-notes', { body: { kind: 'DEBIT_NOTE', invoiceId: doc.invoice.id, documentDate: '2026-12-12', reason: 'Short delivery, the rest', lines: [{ invoiceLineId: doc.invoice.lines[0].id, quantity: '66.667', netAmount: '666.670' }] } }), 201);
    expect(Number(first.statedVat) + Number(rest.statedVat)).toBeCloseTo(50, 6);
    ok(await call('demo-cfo', 'POST', `/v1/payables/credit-notes/${rest.id}/post`));
    expect(await poLine(doc.po.lines[0].id)).toMatchObject({ invoicedQty: '0.000', clearedValue: '0.000' });
    await reconciled();
  });

  it('refuses a note against an invoice that is not posted', async () => {
    const doc = await invoicedOrder('SI-DN-3');
    const draft = ok(
      await call('demo-ap', 'POST', '/v1/payables/invoices', {
        body: { poId: doc.po.id, supplierInvoiceNo: 'SI-DN-3-DRAFT', invoiceDate: '2026-12-09', statedNet: '10.000', statedVat: '0.500', statedGross: '10.500', lines: [{ poLineId: doc.po.lines[0].id, quantity: '1', unitPrice: '10' }] }
      }),
      201
    );
    const res = await call('demo-ap', 'POST', '/v1/payables/credit-notes', { body: { kind: 'DEBIT_NOTE', invoiceId: draft.id, documentDate: '2026-12-12', reason: 'Not allowed', lines: [{ invoiceLineId: draft.lines[0].id, quantity: '1', netAmount: '1' }] } });
    expect(res.status).toBe(422);
    expect(messages(res.body)).toMatch(/only against a posted invoice/);
  });
});

describe('database rules and isolation', () => {
  it('keeps posted returns and notes, their lines and their AP items from being rewritten, even bypassing the API', async () => {
    const [ret] = await h.conn.db.select().from(purchaseReturns).where(eq(purchaseReturns.status, 'REVERSED')).limit(1);
    await expect(h.conn.db.update(purchaseReturns).set({ status: 'POSTED' }).where(eq(purchaseReturns.id, ret!.id))).rejects.toThrow();
    const [note] = await h.conn.db.select().from(supplierCreditNotes).where(eq(supplierCreditNotes.status, 'POSTED')).limit(1);
    await expect(h.conn.db.update(supplierCreditNotes).set({ reason: 'rewritten' }).where(eq(supplierCreditNotes.id, note!.id))).rejects.toThrow();
    await expect(h.conn.db.execute(sql`update supplier_credit_note_lines set net_amount = 1 where note_id = ${note!.id}`)).rejects.toThrow();
    const [item] = await h.conn.db.select().from(apOpenItems).where(eq(apOpenItems.creditNoteId, note!.id));
    await expect(h.conn.db.execute(sql`update ap_open_items set amount = 1 where id = ${item!.id}`)).rejects.toThrow();
    // An open item names exactly one document, and a note's item is negative.
    await expect(
      h.conn.db.execute(sql`insert into ap_open_items (tenant_id, company_id, supplier_id, credit_note_id, document_date, due_date, currency, amount, base_amount) select tenant_id, company_id, supplier_id, id, document_date, document_date, currency, 5, 5 from supplier_credit_notes where id = ${note!.id}`)
    ).rejects.toThrow();
    await expect(
      h.conn.db.execute(sql`insert into ap_open_items (tenant_id, company_id, supplier_id, document_date, due_date, currency, amount, base_amount) select tenant_id, company_id, supplier_id, document_date, document_date, currency, -5, -5 from supplier_credit_notes where id = ${note!.id}`)
    ).rejects.toThrow();
  });

  it('shows returns and notes only in their company', async () => {
    expect(ok(await call('demo-procurement', 'GET', '/v1/procurement/returns', { company: 'IND-02' })).data).toEqual([]);
    expect(ok(await call('demo-cfo', 'GET', '/v1/payables/credit-notes', { company: 'IND-02' })).data).toEqual([]);
    const demo = (await h.conn.db.select().from(tenants).where(eq(tenants.code, 'demo')))[0]!;
    const zaid = (await h.conn.db.select().from(users).where(eq(users.subject, 'demo-finance')))[0]!;
    const seen = await withRls(h.conn.db, { tenantId: demo.id, userId: zaid.id, isTenantAdmin: false, companyIds: [cid['IND-02']!] }, async tx => (await tx.select().from(purchaseReturns)).length + (await tx.select().from(supplierCreditNotes)).length);
    expect(seen).toBe(0);
  });

  it('refuses returns and notes in a company with no number series for them', async () => {
    const res = await call('demo-cfo', 'POST', '/v1/procurement/returns', { company: 'IND-02', body: { receiptId: '00000000-0000-4000-8000-000000000000', returnDate: '2026-12-10', reason: 'None here', lines: [{ receiptLineId: '00000000-0000-4000-8000-000000000000', quantity: '1' }] } });
    expect(res.status).toBe(422);
  });
});
