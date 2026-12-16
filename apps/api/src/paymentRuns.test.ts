import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { auditLog, chequeBooks, companies, issuedCheques, memberships, paymentFiles, paymentRuns, supplierBankAccounts, supplierPayments, suppliers, users } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-19c (docs/adr/0008-t19-banking-treasury-plan.md section 21, defaults D-148 to D-157): payment runs from the proposal,
// supplier bank details verified by a second person, cheque books and the register, and payment files, end to end, with the
// database backstops. All data is the fictional demo tenant.
let h: Harness;
const cid: Record<string, string> = {};
const sup: Record<string, string> = {};
beforeAll(async () => {
  h = await startHarness();
  for (const c of await h.conn.db.select().from(companies)) cid[c.code] = c.id;
  for (const s of await h.conn.db.select().from(suppliers).where(eq(suppliers.companyId, cid['HOLD-01']!))) sup[s.code] = s.id;
});
afterAll(async () => {
  await h.close();
});

type Body = Record<string, any> & { errors?: { message: string }[] };
let n = 0;
const call = async (who: string, method: 'GET' | 'POST' | 'PATCH', url: string, opts: { company?: string; body?: unknown } = {}) => {
  const res = await h.app.inject({
    method,
    url,
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid[opts.company ?? 'HOLD-01']!, ...(method === 'POST' ? { 'idempotency-key': `t19c-${++n}` } : {}) },
    payload: (opts.body ?? (method !== 'GET' ? {} : undefined)) as object | undefined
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
const dbError = async (statement: Promise<unknown>) => {
  try {
    await statement;
  } catch (error) {
    const e = error as { message?: string; cause?: { message?: string } };
    return `${e.message ?? ''} ${e.cause?.message ?? ''}`;
  }
  throw new Error('the database accepted the change');
};

/** A posted supplier invoice of `quantity` chairs at 100 plus 5% VAT, dated 2026-11-01. */
const invoice = async (supplier: string, no: string, quantity: string) => {
  const date = '2026-11-01';
  const net = `${Number(quantity) * 100}.000`;
  const vat = `${Number(quantity) * 5}.000`;
  const gross = `${Number(quantity) * 105}.000`;
  const po = ok(await call('demo-buyer', 'POST', '/v1/procurement/purchase-orders', { body: { supplierId: sup[supplier], orderDate: date, lines: [{ description: 'Office chairs', quantity, unitPrice: '100', uom: 'EA', taxCode: 'VAT-STD', accountCode: '6020', costCenter: 'CC-ADM' }] } }), 201);
  ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/submit`));
  ok(await call('demo-finance', 'POST', `/v1/procurement/purchase-orders/${po.id}/approve`, { body: { note: 'ok' } }));
  ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/issue`));
  const gr = ok(await call('demo-receiver', 'POST', '/v1/procurement/goods-receipts', { body: { poId: po.id, receiptDate: date, lines: [{ poLineId: po.lines[0].id, quantityAccepted: quantity }] } }), 201);
  ok(await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${gr.id}/post`));
  const draft = ok(await call('demo-ap', 'POST', '/v1/payables/invoices', { body: { poId: po.id, supplierInvoiceNo: no, invoiceDate: date, statedNet: net, statedVat: vat, statedGross: gross, lines: [{ poLineId: po.lines[0].id, quantity, unitPrice: '100' }] } }), 201);
  return ok(await call('demo-ap', 'POST', `/v1/payables/invoices/${draft.id}/post`));
};
const userId = async (subject: string) => (await h.conn.db.select().from(users).where(eq(users.subject, subject)))[0]!.id;
const setLimit = async (subject: string, limit: string) =>
  h.conn.db.update(memberships).set({ approvalLimit: limit }).where(and(eq(memberships.userId, await userId(subject)), eq(memberships.companyId, cid['HOLD-01']!)));

let operating: Body;
let run: Body;
let sup3Old: Body;
let sup3New: Body;
const IBAN1 = 'OM979990000000000001001';

describe('supplier bank details (D-153)', () => {
  beforeAll(async () => {
    operating = (ok(await call('demo-auditor', 'GET', '/v1/bank-accounts')).data as Body[]).find(a => a.code === 'BA-OPER')!;
    await invoice('SUP-0001', 'RUN-A', '10');
    await invoice('SUP-0002', 'RUN-B', '6');
    await invoice('SUP-0003', 'RUN-C', '4');
  });

  it('lists the seeded details masked, verified by a second person', async () => {
    const rows = ok(await call('demo-auditor', 'GET', '/v1/supplier-bank-accounts')).data as Body[];
    expect(rows).toHaveLength(3);
    const first = rows.find(r => r.supplierId === sup['SUP-0001'])!;
    expect(first).toMatchObject({ ibanMasked: '••••••••1001', accountNumberMasked: '', verified: true, swiftCode: 'DEMOOMRX', currency: 'OMR' });
    expect(JSON.stringify(rows)).not.toContain(IBAN1);
    sup3Old = rows.find(r => r.supplierId === sup['SUP-0003'])!;
  });

  it('enters new details unverified, refuses bad ones, and only lets a second person verify them', async () => {
    expect((await call('demo-ap', 'POST', `/v1/suppliers/${sup['SUP-0003']}/bank-accounts`, { body: {} })).status).toBe(422);
    const details = { bankName: 'Second Demo Bank (demo)', swiftCode: 'SDEMOMRX', iban: 'OM43999000000000000100X', currency: 'OMR', beneficiaryName: 'Qurum IT Hardware Trading (demo)' };
    expect((await call('demo-buyer', 'POST', `/v1/suppliers/${sup['SUP-0003']}/bank-accounts`, { body: details })).status).toBe(403);
    refused(await call('demo-ap', 'POST', `/v1/suppliers/${sup['SUP-0003']}/bank-accounts`, { body: details }), /IBAN is not valid/);
    refused(await call('demo-ap', 'POST', `/v1/suppliers/${sup['SUP-0003']}/bank-accounts`, { body: { ...details, iban: '', swiftCode: 'X' } }), /SWIFT\/BIC.*8 or 11.*account number or an IBAN/);
    sup3New = ok(await call('demo-ap', 'POST', `/v1/suppliers/${sup['SUP-0003']}/bank-accounts`, { body: { ...details, iban: '', accountNumber: '0420 1234 5678' } }), 201);
    expect(sup3New).toMatchObject({ verified: false, accountNumberMasked: '••••••••5678' });
    // the seeded details of SUP-0003 are deactivated: it now has no verified account
    expect(ok(await call('demo-ap', 'PATCH', `/v1/supplier-bank-accounts/${sup3Old.id}`, { body: { isActive: false } }))).toMatchObject({ isActive: false, verified: true });
    expect((await call('demo-ap', 'POST', `/v1/supplier-bank-accounts/${sup3New.id}/verify`)).status).toBe(403);
  });

  it('has the database refuse verified new details and self-verification', async () => {
    const [row] = await h.conn.db.select().from(supplierBankAccounts).where(eq(supplierBankAccounts.id, sup3New.id));
    const ap = await userId('demo-ap');
    expect(
      await dbError(
        h.conn.db.insert(supplierBankAccounts).values({ ...row!, id: undefined as unknown as string, verifiedBy: ap, verifiedByLabel: 'x', verifiedAt: new Date() })
      )
    ).toMatch(/unverified until someone else verifies them/);
    expect(await dbError(h.conn.db.update(supplierBankAccounts).set({ verifiedBy: ap, verifiedByLabel: 'x', verifiedAt: new Date() }).where(eq(supplierBankAccounts.id, sup3New.id)))).toMatch(
      /someone other than who entered or changed them/
    );
    expect(await dbError(h.conn.db.delete(supplierBankAccounts).where(eq(supplierBankAccounts.id, sup3New.id)))).toMatch(/never deleted/);
  });
});

describe('payment run by transfer (D-148, D-149, D-154, D-155)', () => {
  it('previews the run from the proposal and says why a supplier is left out', async () => {
    const preview = ok(await call('demo-ap', 'GET', '/v1/payables/payment-runs/preview?payBy=2026-12-31&method=TRANSFER'));
    expect(preview.included.map((i: Body) => [i.supplierName.slice(0, 5), i.amount])).toEqual([
      ['Sahil', '1050.000'],
      ['Wadi ', '630.000']
    ]);
    expect(preview.total).toBe('1680.000');
    expect(preview.excluded).toEqual([expect.objectContaining({ supplierId: sup['SUP-0003'], reason: 'NO_VERIFIED_BANK_ACCOUNT' })]);
    const cheque = ok(await call('demo-ap', 'GET', '/v1/payables/payment-runs/preview?payBy=2026-12-31&method=CHEQUE'));
    expect(cheque.included).toHaveLength(3);
  });

  it('builds a draft run with one payment per supplier, and refuses suppliers already in an open payment', async () => {
    expect((await call('demo-buyer', 'POST', '/v1/payables/payment-runs', { body: { bankAccountId: operating.id, paymentDate: '2026-12-15', payBy: '2026-12-31', method: 'TRANSFER' } })).status).toBe(403);
    refused(await call('demo-ap', 'POST', '/v1/payables/payment-runs', { body: { bankAccountId: operating.id, paymentDate: '2026-12-15', payBy: '2026-12-14', method: 'TRANSFER' } }), /pay-by date is not before/);
    const built = ok(await call('demo-ap', 'POST', '/v1/payables/payment-runs', { body: { bankAccountId: operating.id, paymentDate: '2026-12-15', payBy: '2026-12-31', method: 'TRANSFER' } }), 201);
    run = built.run;
    expect(run).toMatchObject({ status: 'DRAFT', method: 'TRANSFER', total: '1680.000', paymentCount: 2, bankAccountCode: 'BA-OPER' });
    expect(run.number).toMatch(/^PRUN-2026-\d{4}$/);
    expect(run.payments.every((p: Body) => p.status === 'DRAFT' && p.supplierBankAccount?.verified)).toBe(true);
    expect(built.excluded.map((e: Body) => e.reason)).toEqual(['NO_VERIFIED_BANK_ACCOUNT']);
    refused(await call('demo-ap', 'POST', '/v1/payables/payment-runs', { body: { bankAccountId: operating.id, paymentDate: '2026-12-15', payBy: '2026-12-31', method: 'TRANSFER' } }), /Nothing to pay.*not yet released or cancelled/);
    // a payment of a run is acted on only through its run
    refused(await call('demo-ap', 'POST', `/v1/payables/payments/${run.payments[0].id}/submit`), /belongs to a payment run/);
  });

  it('is submitted by its creator and approved by someone else within their limit on the total, not only on each payment', async () => {
    expect((await call('demo-finance', 'POST', `/v1/payables/payment-runs/${run.id}/submit`)).status).toBe(403);
    expect(ok(await call('demo-ap', 'POST', `/v1/payables/payment-runs/${run.id}/submit`)).status).toBe('SUBMITTED');
    expect((await call('demo-ap', 'POST', `/v1/payables/payment-runs/${run.id}/approve`, { body: {} })).status).toBe(403);
    await setLimit('demo-finance', '1500.000');
    const overLimit = await call('demo-finance', 'POST', `/v1/payables/payment-runs/${run.id}/approve`, { body: {} });
    expect(overLimit.status).toBe(403);
    expect(messages(overLimit.body)).toMatch(/run's total 1680\.000/);
    await setLimit('demo-finance', '250000.000');
    const approved = ok(await call('demo-finance', 'POST', `/v1/payables/payment-runs/${run.id}/approve`, { body: { note: 'Due and checked' } }));
    expect(approved).toMatchObject({ status: 'APPROVED', approvedTotal: '1680.000', approvedByLabel: expect.stringContaining('Zaid') });
    expect(approved.payments.every((p: Body) => p.status === 'APPROVED')).toBe(true);
  });

  it('is released by a signatory who neither built nor approved it, within the signing limit on the total', async () => {
    expect((await call('demo-ap', 'POST', `/v1/payables/payment-runs/${run.id}/release`)).status).toBe(403);
    refused(await call('demo-finance', 'POST', `/v1/payables/payment-runs/${run.id}/release`), /You approved this run/, 403);
    // the CFO signs up to 1,500 only for now: each payment fits, the total does not
    const cfoSignatory = (operating.signatories as Body[]).find(s => s.userName.startsWith('Nasser'))!;
    ok(await call('demo-finance', 'POST', `/v1/bank-accounts/${operating.id}/signatories/${cfoSignatory.id}/deactivate`, { body: { reason: 'Limit test' } }));
    const cfo = await userId('demo-cfo');
    ok(await call('demo-finance', 'POST', `/v1/bank-accounts/${operating.id}/signatories`, { body: { userId: cfo, signingLimit: '1500', validFrom: '2026-01-01' } }), 201);
    const low = await call('demo-cfo', 'POST', `/v1/payables/payment-runs/${run.id}/release`);
    expect(low.status).toBe(403);
    expect(messages(low.body)).toMatch(/signing limit.*run's total 1680\.000/);
    ok(await call('demo-finance', 'POST', `/v1/bank-accounts/${operating.id}/signatories`, { body: { userId: cfo, signingLimit: '5000000', validFrom: '2026-01-01' } }), 201);
    run = ok(await call('demo-cfo', 'POST', `/v1/payables/payment-runs/${run.id}/release`));
    expect(run).toMatchObject({ status: 'RELEASED', releasedByLabel: expect.stringContaining('Nasser') });
    expect(run.payments.map((p: Body) => [p.status, p.number])).toEqual([
      ['POSTED', expect.stringMatching(/^PAY-/)],
      ['POSTED', expect.stringMatching(/^PAY-/)]
    ]);
  });

  it('refuses to pay the same supplier the same amount on the same day again without a reason (D-155)', async () => {
    await invoice('SUP-0001', 'RUN-A2', '10');
    const items = ok(await call('demo-auditor', 'GET', '/v1/payables/open-items')).data as Body[];
    const item = items.find(i => i.supplierInvoiceNo === 'RUN-A2') ?? items.find(i => i.supplierId === sup['SUP-0001'] && i.status === 'OPEN');
    const body = { supplierId: sup['SUP-0001'], bankAccountId: operating.id, paymentDate: '2026-12-15', lines: [{ openItemId: item!.id, amount: '1050' }] };
    refused(await call('demo-ap', 'POST', '/v1/payables/payments', { body }), /already released; give a reason/);
    const p = ok(await call('demo-ap', 'POST', '/v1/payables/payments', { body: { ...body, duplicateReason: 'Second delivery of the same order' } }), 201);
    ok(await call('demo-ap', 'POST', `/v1/payables/payments/${p.id}/cancel`, { body: { reason: 'Paid in the next run' } }));
  });

  it('gives a pain.001 file and a CSV for download once, a repeat only with a reason, and keeps no account number in the record', async () => {
    expect((await call('demo-ap', 'POST', `/v1/payables/payment-runs/${run.id}/file`, { body: { format: 'PAIN001' } })).status).toBe(403);
    const xml = ok(await call('demo-finance', 'POST', `/v1/payables/payment-runs/${run.id}/file`, { body: { format: 'PAIN001' } }));
    expect(xml).toMatchObject({ mediaType: 'application/xml', duplicate: false, fileName: `${run.number}-1.xml` });
    expect(xml.content).toContain('urn:iso:std:iso:20022:tech:xsd:pain.001.001.03');
    expect(xml.content).toContain('<NbOfTxs>2</NbOfTxs>');
    expect(xml.content).toContain('<CtrlSum>1680.000</CtrlSum>');
    expect(xml.content).toContain(`<IBAN>${IBAN1}</IBAN>`);
    expect(xml.content).toContain('<Othr><Id>0000000000001011</Id></Othr>');
    for (const p of run.payments as Body[]) expect(xml.content).toContain(`<EndToEndId>${p.number}</EndToEndId>`);
    refused(await call('demo-finance', 'POST', `/v1/payables/payment-runs/${run.id}/file`, { body: { format: 'CSV' } }), /already downloaded 1 time\(s\); give a reason/);
    const csv = ok(await call('demo-finance', 'POST', `/v1/payables/payment-runs/${run.id}/file`, { body: { format: 'CSV', reason: 'Bank portal asked for CSV' } }));
    expect(csv).toMatchObject({ mediaType: 'text/csv', duplicate: true });
    const rows = (csv.content as string).trim().split('\r\n');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatch(/^payment_number,execution_date,debit_account/);
    expect((ok(await call('demo-auditor', 'GET', `/v1/payables/payment-runs/${run.id}`)).files as Body[]).map(f => [f.sequence, f.format, f.isDuplicate])).toEqual([
      [1, 'PAIN001', false],
      [2, 'CSV', true]
    ]);
    const leaks = await h.conn.db.execute(sql`select count(*)::int as n from audit_log where after::text like ${'%' + IBAN1.slice(6) + '%'} or before::text like ${'%' + IBAN1.slice(6) + '%'}`);
    expect((leaks.rows[0] as { n: number }).n).toBe(0);
    const stored = await h.conn.db.execute(sql`select count(*)::int as n from idempotency_keys where response_body::text like ${'%' + IBAN1.slice(6) + '%'}`);
    expect((stored.rows[0] as { n: number }).n).toBe(0);
  });

  it('has the database refuse a file for a run that is not released, and any change to the record', async () => {
    const [file] = await h.conn.db.select().from(paymentFiles).where(eq(paymentFiles.runId, run.id));
    expect(await dbError(h.conn.db.update(paymentFiles).set({ reason: 'x' }).where(eq(paymentFiles.id, file!.id)))).toMatch(/never change/);
    expect(await dbError(h.conn.db.update(paymentRuns).set({ status: 'CANCELLED', cancelReason: 'x' }).where(eq(paymentRuns.id, run.id)))).toMatch(/released; it cannot change/);
  });
});

describe('transfers need details unchanged since approval (D-153)', () => {
  it('refuses release once the supplier details changed after approval, also in the database', async () => {
    const cfoVerify = await call('demo-finance', 'PATCH', `/v1/supplier-bank-accounts/${sup3New.id}`, { body: { beneficiaryName: 'Qurum IT Hardware Trading LLC (demo)' } });
    expect(ok(cfoVerify)).toMatchObject({ verified: false, updatedByLabel: expect.stringContaining('Zaid') });
    refused(await call('demo-finance', 'POST', `/v1/supplier-bank-accounts/${sup3New.id}/verify`), /someone else must verify/, 403);
    expect(ok(await call('demo-cfo', 'POST', `/v1/supplier-bank-accounts/${sup3New.id}/verify`))).toMatchObject({ verified: true, verifiedByLabel: expect.stringContaining('Nasser') });
    const p = ok(await call('demo-ap', 'POST', '/v1/payables/payments', { body: { supplierId: sup['SUP-0003'], bankAccountId: operating.id, paymentDate: '2026-12-15' } }), 201);
    expect(p).toMatchObject({ method: 'TRANSFER', supplierBankAccountId: sup3New.id, amount: '420.000' });
    ok(await call('demo-ap', 'POST', `/v1/payables/payments/${p.id}/submit`));
    ok(await call('demo-finance', 'POST', `/v1/payables/payments/${p.id}/approve`, { body: {} }));
    ok(await call('demo-ap', 'PATCH', `/v1/supplier-bank-accounts/${sup3New.id}`, { body: { accountNumber: '0420 9999 0000' } }));
    refused(await call('demo-cfo', 'POST', `/v1/payables/payments/${p.id}/post`), /no longer active and verified/);
    ok(await call('demo-finance', 'POST', `/v1/supplier-bank-accounts/${sup3New.id}/verify`));
    refused(await call('demo-cfo', 'POST', `/v1/payables/payments/${p.id}/post`), /changed after approval/);
    expect(await dbError(h.conn.db.update(supplierPayments).set({ status: 'POSTED', number: 'PAY-X', journalId: run.payments[0].id }).where(eq(supplierPayments.id, p.id)))).toMatch(
      /changed or are no longer verified since approval|released with its number/
    );
    ok(await call('demo-ap', 'POST', `/v1/payables/payments/${p.id}/cancel`, { body: { reason: 'Bank details changed' } }));
  });
});

describe('payment run by cheque and the cheque register (D-150 to D-152)', () => {
  let chequeRun: Body;
  let book: Body;

  it('cannot release a cheque run without a cheque book; spoiled leaves are recorded void', async () => {
    await invoice('SUP-0001', 'CHQ-A', '2');
    chequeRun = ok(await call('demo-ap', 'POST', '/v1/payables/payment-runs', { body: { bankAccountId: operating.id, paymentDate: '2026-12-16', payBy: '2026-12-31', method: 'CHEQUE' } }), 201).run;
    expect(chequeRun.payments.map((p: Body) => [p.supplierCode, p.amount, p.method, p.supplierBankAccount])).toEqual([
      ['SUP-0001', '1260.000', 'CHEQUE', null],
      ['SUP-0003', '420.000', 'CHEQUE', null]
    ]);
    ok(await call('demo-ap', 'POST', `/v1/payables/payment-runs/${chequeRun.id}/submit`));
    ok(await call('demo-finance', 'POST', `/v1/payables/payment-runs/${chequeRun.id}/approve`, { body: {} }));
    refused(await call('demo-cfo', 'POST', `/v1/payables/payment-runs/${chequeRun.id}/release`), /no cheque book/);
    expect((await call('demo-ap', 'POST', `/v1/bank-accounts/${operating.id}/cheque-books`, { body: { firstNumber: 1001, lastNumber: 1003 } })).status).toBe(403);
    refused(await call('demo-finance', 'POST', `/v1/bank-accounts/${operating.id}/cheque-books`, { body: { firstNumber: 1003, lastNumber: 1001 } }), /not below the first/);
    book = ok(await call('demo-finance', 'POST', `/v1/bank-accounts/${operating.id}/cheque-books`, { body: { firstNumber: 1001, lastNumber: 1003 } }), 201);
    expect(book).toMatchObject({ firstNumber: '001001', nextNumber: '001001', leavesLeft: 3, status: 'ACTIVE' });
    refused(await call('demo-finance', 'POST', `/v1/bank-accounts/${operating.id}/cheque-books`, { body: { firstNumber: 2001, lastNumber: 2010 } }), /already has a cheque book/);
    book = ok(await call('demo-finance', 'POST', `/v1/cheque-books/${book.id}/void-leaf`, { body: { reason: 'Misprinted amount' } }));
    expect(book).toMatchObject({ nextNumber: '001002', leavesLeft: 2 });
  });

  it('takes a payment out of an approved run, which then needs approval again', async () => {
    const out = chequeRun.payments.find((p: Body) => p.supplierCode === 'SUP-0003');
    chequeRun = ok(await call('demo-ap', 'POST', `/v1/payables/payment-runs/${chequeRun.id}/payments/${out.id}/remove`, { body: { reason: 'Supplier asked for a transfer' } }));
    expect(chequeRun).toMatchObject({ status: 'SUBMITTED', approvedTotal: null, total: '1260.000', paymentCount: 1 });
    refused(await call('demo-cfo', 'POST', `/v1/payables/payment-runs/${chequeRun.id}/release`), /only an approved run/);
    refused(
      await call('demo-ap', 'POST', `/v1/payables/payment-runs/${chequeRun.id}/payments/${chequeRun.payments.find((p: Body) => p.status !== 'CANCELLED').id}/remove`, { body: { reason: 'Last one' } }),
      /last payment of the run/
    );
    ok(await call('demo-finance', 'POST', `/v1/payables/payment-runs/${chequeRun.id}/approve`, { body: {} }));
    chequeRun = ok(await call('demo-cfo', 'POST', `/v1/payables/payment-runs/${chequeRun.id}/release`));
    const paid = chequeRun.payments.find((p: Body) => p.status === 'POSTED');
    expect(paid).toMatchObject({ supplierCode: 'SUP-0001', chequeNumber: '001002' });
    refused(await call('demo-finance', 'POST', `/v1/payables/payment-runs/${chequeRun.id}/file`, { body: { format: 'CSV' } }), /cheque run has no payment file/);
  });

  it('keeps the register gap-free and voids a cheque only by reversing its payment', async () => {
    const register = ok(await call('demo-auditor', 'GET', `/v1/cheques?bankAccountId=${operating.id}`)).data as Body[];
    expect(register.map(c => [c.number, c.status, c.amount, c.payee.slice(0, 5), c.presented])).toEqual([
      ['001002', 'ISSUED', '1260.000', 'Sahil', false],
      ['001001', 'VOID', null, '', false]
    ]);
    const [issued] = await h.conn.db.select().from(issuedCheques).where(eq(issuedCheques.chequeNumber, 1002));
    expect(await dbError(h.conn.db.update(issuedCheques).set({ status: 'VOID', voidReason: 'x', voidedBy: issued!.createdBy, voidedAt: new Date() }).where(eq(issuedCheques.id, issued!.id)))).toMatch(
      /voided only by reversing its payment/
    );
    // a skipped number, and moving the book on without a cheque, are refused
    expect(await dbError(h.conn.db.insert(issuedCheques).values({ ...issued!, id: undefined as unknown as string, chequeNumber: 1004, paymentId: null, amount: null, status: 'VOID', voidReason: 'skip' }))).toMatch(
      /next number of the account's active cheque book/
    );
    expect(await dbError(h.conn.db.update(chequeBooks).set({ nextNumber: 1004 }).where(eq(chequeBooks.id, book.id)))).toMatch(/in order without gaps/);
    expect(await dbError(h.conn.db.delete(issuedCheques).where(eq(issuedCheques.id, issued!.id)))).toMatch(/never deleted/);
    const reversed = ok(await call('demo-finance', 'POST', `/v1/payables/payments/${issued!.paymentId}/reverse`, { body: { reason: 'Cheque lost in the post' } }));
    expect(reversed).toMatchObject({ status: 'REVERSED', chequeNumber: '001002', chequeStatus: 'VOID' });
    const after = ok(await call('demo-auditor', 'GET', `/v1/cheques?status=VOID`)).data as Body[];
    expect(after.map(c => [c.number, c.voidReason])).toEqual(expect.arrayContaining([['001002', expect.stringMatching(/reversed: Cheque lost/)]]));
  });

  it('shows a cheque as presented once its payment is matched on a statement (R1 by cheque number)', async () => {
    await invoice('SUP-0002', 'CHQ-B', '3');
    const r = ok(await call('demo-ap', 'POST', '/v1/payables/payment-runs', { body: { bankAccountId: operating.id, paymentDate: '2026-12-16', payBy: '2026-12-31', method: 'CHEQUE', supplierIds: [sup['SUP-0002']] } }), 201).run;
    ok(await call('demo-ap', 'POST', `/v1/payables/payment-runs/${r.id}/submit`));
    ok(await call('demo-finance', 'POST', `/v1/payables/payment-runs/${r.id}/approve`, { body: {} }));
    const released = ok(await call('demo-cfo', 'POST', `/v1/payables/payment-runs/${r.id}/release`));
    expect(released.payments[0]).toMatchObject({ chequeNumber: '001003', amount: '315.000' });
    expect((await h.conn.db.select().from(chequeBooks).where(eq(chequeBooks.id, book.id)))[0]!.status).toBe('EXHAUSTED');
    // The reversal of the lost cheque posted in the earliest open period, so 1011 stood at 5,131,260 before 2026-12-01 (D-140).
    const content = [
      '{1:F01DEMOBANKXXXX0000000000}{4:',
      ':20:STMT-T19C',
      ':25:00000000000000001011',
      ':28C:00031/001',
      ':60F:C261201OMR5131260,000',
      ':61:2612161216D315,000NCHK001003//BK9',
      ':86:Cheque presented',
      ':62F:C261216OMR5130945,000',
      '-}'
    ].join('\n');
    const st = ok(await call('demo-finance', 'POST', '/v1/bank-statements', { body: { bankAccountId: operating.id, format: 'MT940', content } }), 201);
    const matched = ok(await call('demo-finance', 'POST', `/v1/bank-statements/${st.id}/auto-match`));
    expect(matched.matched).toBe(1);
    const register = ok(await call('demo-auditor', 'GET', '/v1/cheques?status=ISSUED')).data as Body[];
    expect(register.map(c => [c.number, c.presented])).toEqual([['001003', true]]);
  });

  it('keeps every run, cheque and bank detail inside its company', async () => {
    expect(ok(await call('demo-cfo', 'GET', '/v1/payables/payment-runs', { company: 'IND-02' })).data).toEqual([]);
    expect(ok(await call('demo-cfo', 'GET', '/v1/cheques', { company: 'IND-02' })).data).toEqual([]);
    expect(ok(await call('demo-cfo', 'GET', '/v1/supplier-bank-accounts', { company: 'IND-02' })).data).toEqual([]);
    expect((await call('demo-cfo', 'GET', `/v1/payables/payment-runs/${run.id}`, { company: 'IND-02' })).status).toBe(404);
    const audit = await h.conn.db.select().from(auditLog).where(eq(auditLog.entity, 'payment_run'));
    expect(new Set(audit.map(a => a.action))).toEqual(new Set(['CREATE', 'SUBMIT', 'APPROVE', 'RELEASE', 'FILE', 'FILE_DUPLICATE', 'REMOVE_PAYMENT']));
  });
});
