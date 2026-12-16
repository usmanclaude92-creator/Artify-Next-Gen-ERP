import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { auditLog, bankMatchItems, bankMatches, bankStatementLines, bankStatements, companies, customers, suppliers } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-19b (docs/adr/0008-t19-banking-treasury-plan.md section 19, defaults D-139 to D-147): statement import, matching and
// reconciliation with sign-off, end to end, with the database backstops. All data is the fictional demo tenant.
let h: Harness;
const cid: Record<string, string> = {};
const sup: Record<string, string> = {};
const cus: Record<string, string> = {};
beforeAll(async () => {
  h = await startHarness();
  for (const c of await h.conn.db.select().from(companies)) cid[c.code] = c.id;
  for (const s of await h.conn.db.select().from(suppliers).where(eq(suppliers.companyId, cid['HOLD-01']!))) sup[s.code] = s.id;
  for (const c of await h.conn.db.select().from(customers).where(eq(customers.companyId, cid['HOLD-01']!))) cus[c.code] = c.id;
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
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid[opts.company ?? 'HOLD-01']!, ...(method === 'POST' ? { 'idempotency-key': `t19b-${++n}` } : {}) },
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
const dbError = async (statement: Promise<unknown>) => {
  try {
    await statement;
  } catch (error) {
    const e = error as { message?: string; cause?: { message?: string } };
    return `${e.message ?? ''} ${e.cause?.message ?? ''}`;
  }
  throw new Error('the database accepted the change');
};

const invoiceItem = async (no: string, date: string, quantity: string, net: string, vat: string, gross: string) => {
  const po = ok(await call('demo-buyer', 'POST', '/v1/procurement/purchase-orders', { body: { supplierId: sup['SUP-0001'], orderDate: date, lines: [{ description: 'Office chairs', quantity, unitPrice: '100', uom: 'EA', taxCode: 'VAT-STD', accountCode: '6020', costCenter: 'CC-ADM' }] } }), 201);
  ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/submit`));
  ok(await call('demo-finance', 'POST', `/v1/procurement/purchase-orders/${po.id}/approve`, { body: { note: 'ok' } }));
  ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/issue`));
  const gr = ok(await call('demo-receiver', 'POST', '/v1/procurement/goods-receipts', { body: { poId: po.id, receiptDate: date, lines: [{ poLineId: po.lines[0].id, quantityAccepted: quantity }] } }), 201);
  ok(await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${gr.id}/post`));
  const draft = ok(await call('demo-ap', 'POST', '/v1/payables/invoices', { body: { poId: po.id, supplierInvoiceNo: no, invoiceDate: date, statedNet: net, statedVat: vat, statedGross: gross, lines: [{ poLineId: po.lines[0].id, quantity, unitPrice: '100' }] } }), 201);
  const inv = ok(await call('demo-ap', 'POST', `/v1/payables/invoices/${draft.id}/post`));
  return (ok(await call('demo-auditor', 'GET', '/v1/payables/open-items')).data as Body[]).find(i => i.documentNumber === inv.number)!;
};
const pay = async (item: Body, date: string) => {
  const p = ok(await call('demo-ap', 'POST', '/v1/payables/payments', { body: { supplierId: sup['SUP-0001'], bankAccountId: operating.id, paymentDate: date, lines: [{ openItemId: item.id, amount: item.outstanding }] } }), 201);
  ok(await call('demo-ap', 'POST', `/v1/payables/payments/${p.id}/submit`));
  ok(await call('demo-finance', 'POST', `/v1/payables/payments/${p.id}/approve`, { body: {} }));
  return ok(await call('demo-cfo', 'POST', `/v1/payables/payments/${p.id}/post`));
};
const receive = async (date: string, amount: string) => {
  const r = ok(await call('demo-ar', 'POST', '/v1/receivables/receipts', { body: { customerId: cus['CUS-0002'], receiptDate: date, bankAccountCode: '1011', amount } }), 201);
  return ok(await call('demo-finance', 'POST', `/v1/receivables/receipts/${r.id}/post`));
};
const mt940 = (opts: { account?: string; opening?: string; closing?: string; currency?: string; lines: string[] }) =>
  [
    '{1:F01DEMOBANKXXXX0000000000}{4:',
    ':20:STMT-DEMO-1',
    `:25:${opts.account ?? '00000000000000001011'}`,
    ':28C:00012/001',
    `:60F:C261201${opts.currency ?? 'OMR'}${opts.opening ?? '5130000,000'}`,
    ...opts.lines,
    `:62F:${opts.closing ?? 'C261215OMR5129972,500'}`,
    '-}'
  ].join('\n');

let operating: Body;
let payA: Body;
let payB: Body;
let rcpt1: Body;
const LINES = [':61:2612101210D1050,000NTRFPAY-2026-0001//BK1', ':86:Transfer to Sahil Office Supplies LLC (demo)', ':61:2612121212C525,000NTRFNONREF//BK2', ':86:Incoming transfer', ':61:2612131213C500,000NTRFNONREF//BK3', ':86:Two receipts in one transfer', ':61:2612151215D2,500NCHGNONREF//BK4', ':86:Account maintenance charge'];
let first: Body;

describe('statement import (D-139, D-140, D-147)', () => {
  beforeAll(async () => {
    operating = (ok(await call('demo-auditor', 'GET', '/v1/bank-accounts')).data as Body[]).find(a => a.code === 'BA-OPER')!;
    const a = await invoiceItem('ST-A', '2026-12-02', '10', '1000.000', '50.000', '1050.000');
    payA = await pay(a, '2026-12-10');
    rcpt1 = await receive('2026-12-12', '525');
    await receive('2026-12-13', '300');
    await receive('2026-12-13', '200');
    const b = await invoiceItem('ST-B', '2026-12-03', '6', '600.000', '30.000', '630.000');
    payB = await pay(b, '2026-12-14');
    expect([payA.number, payB.number]).toEqual(['PAY-2026-0001', 'PAY-2026-0002']);
  });

  it('only finance managers, the CFO and admins import', async () => {
    expect((await call('demo-ap', 'POST', '/v1/bank-statements', { body: { bankAccountId: operating.id, format: 'MT940', content: mt940({ lines: LINES }) } })).status).toBe(403);
    expect((await call('demo-buyer', 'GET', '/v1/bank-statements')).status).toBe(403);
  });

  it('refuses another account, another currency, unbalanced lines and a first opening other than the book balance', async () => {
    const imp = (content: string) => call('demo-finance', 'POST', '/v1/bank-statements', { body: { bankAccountId: operating.id, format: 'MT940', content } });
    refused(await imp(mt940({ account: '0000000000009999', lines: LINES })), /account ending 9999/);
    refused(await imp(mt940({ currency: 'USD', lines: LINES, closing: 'C261215USD5129972,500' })), /in USD/);
    refused(await imp(mt940({ lines: LINES, closing: 'C261215OMR5129973,000' })), /sum to -27.500 but closing − opening is -27.000/);
    refused(await imp(mt940({ lines: LINES, opening: '10,000', closing: 'D261215OMR17,500' })), /first statement must open at the book balance before 2026-12-01 \(5130000.000\)/);
    refused(await imp(':20:X\n:61:garbage\n'), /not readable/);
  });

  it('imports an MT940 statement with signed lines; the same file is refused again', async () => {
    first = ok(await call('demo-finance', 'POST', '/v1/bank-statements', { body: { bankAccountId: operating.id, format: 'MT940', content: mt940({ lines: LINES }) } }), 201);
    expect(first).toMatchObject({ statementNo: '00012/001', fromDate: '2026-12-01', statementDate: '2026-12-15', openingBalance: '5130000.000', closingBalance: '5129972.500', lineCount: 4, format: 'MT940' });
    const detail = ok(await call('demo-auditor', 'GET', `/v1/bank-statements/${first.id}`));
    expect(detail.lines.map((l: Body) => l.amount)).toEqual(['-1050.000', '525.000', '500.000', '-2.500']);
    refused(await call('demo-finance', 'POST', '/v1/bank-statements', { body: { bankAccountId: operating.id, format: 'MT940', content: mt940({ lines: LINES }) } }), /already been imported/, 409);
    const [audit] = await h.conn.db.select().from(auditLog).where(and(eq(auditLog.entity, 'bank_statement'), eq(auditLog.entityId, first.id)));
    expect(audit!.action).toBe('IMPORT');
  });
});

let charge: Body;
describe('matching (D-142, D-143, D-144)', () => {
  it('auto-matches the payment by its PAY number (R1) and a receipt by amount and date with one candidate (R2)', async () => {
    expect((await call('demo-ap', 'POST', `/v1/bank-statements/${first.id}/auto-match`)).status).toBe(403);
    const result = ok(await call('demo-finance', 'POST', `/v1/bank-statements/${first.id}/auto-match`));
    expect(result.matched).toBe(2);
    expect(result.leftUnmatched).toBe(2);
    const detail = ok(await call('demo-auditor', 'GET', `/v1/bank-statements/${first.id}`));
    expect(detail.lines.map((l: Body) => l.matchRule)).toEqual(['R1', 'R2', null, null]);
    charge = detail.lines[3];
  });

  it('matches one statement line to two receipts by hand only when the sums agree', async () => {
    const open = ok(await call('demo-finance', 'GET', `/v1/bank-accounts/${operating.id}/unmatched`));
    expect(open.cutoff).toBe('2026-12-01');
    expect(open.statementLines.map((l: Body) => l.amount)).toEqual(['500.000', '-2.500']);
    expect(open.bookLines.map((l: Body) => l.amount)).toEqual(['300.000', '200.000', '-630.000']);
    const line500 = open.statementLines[0].id;
    refused(await call('demo-finance', 'POST', '/v1/bank-matches', { body: { bankAccountId: operating.id, statementLineIds: [line500], journalLineIds: [open.bookLines[0].id] } }), /must sum to the same amount/);
    const m = ok(await call('demo-finance', 'POST', '/v1/bank-matches', { body: { bankAccountId: operating.id, statementLineIds: [line500], journalLineIds: [open.bookLines[0].id, open.bookLines[1].id] } }), 201);
    expect(m).toMatchObject({ rule: 'MANUAL', amount: '500.000', isActive: true });
    refused(await call('demo-finance', 'POST', '/v1/bank-matches', { body: { bankAccountId: operating.id, statementLineIds: [line500], journalLineIds: [open.bookLines[2].id] } }), /unmatched line/);
  });

  it('a journal with a matched bank line is not reversed until it is unmatched (service and database)', async () => {
    refused(await call('demo-cfo', 'POST', `/v1/payables/payments/${payA.id}/reverse`, { body: { reason: 'Test the guard' } }), /matched to a bank statement.*D-144/);
    refused(await call('demo-cfo', 'POST', `/v1/receivables/receipts/${rcpt1.id}/reverse`, { body: { reason: 'Test the guard' } }), /matched to a bank statement.*D-144/);
    const msg = await dbError(h.conn.db.execute(sql`insert into journal_entries (tenant_id, company_id, number, voucher_type, voucher_date, posting_date, currency, total_debit, total_credit, reversal_of, created_by_label)
      select tenant_id, company_id, 'X-REV', voucher_type, voucher_date, posting_date, currency, 0, 0, id, 'test' from journal_entries where id = ${payA.journalId}`));
    expect(msg).toMatch(/undo the match before reversing it/);
  });

  it('the database refuses unbalanced match items and changed statements', async () => {
    const [stLine] = await h.conn.db.select().from(bankStatementLines).where(eq(bankStatementLines.id, charge.id));
    expect(await dbError(h.conn.db.update(bankStatements).set({ closingBalance: '0' }).where(eq(bankStatements.id, first.id)))).toMatch(/never changed or deleted/);
    expect(await dbError(h.conn.db.update(bankStatementLines).set({ amount: '-3' }).where(eq(bankStatementLines.id, charge.id)))).toMatch(/never changed or deleted/);
    expect(
      await dbError(
        h.conn.db.transaction(async tx => {
          const [m] = await tx.insert(bankMatches).values({ tenantId: stLine!.tenantId, companyId: stLine!.companyId, bankAccountId: operating.id, rule: 'MANUAL', createdByLabel: 'test' }).returning();
          await tx.insert(bankMatchItems).values({ tenantId: stLine!.tenantId, companyId: stLine!.companyId, matchId: m!.id, statementLineId: charge.id, amount: '-2.500' });
        })
      )
    ).toMatch(/must sum exactly|book line/);
    expect(
      await dbError(
        h.conn.db.transaction(async tx => {
          const [m] = await tx.insert(bankMatches).values({ tenantId: stLine!.tenantId, companyId: stLine!.companyId, bankAccountId: operating.id, rule: 'MANUAL', createdByLabel: 'test' }).returning();
          await tx.insert(bankMatchItems).values({ tenantId: stLine!.tenantId, companyId: stLine!.companyId, matchId: m!.id, statementLineId: charge.id, amount: '-2.000' });
        })
      )
    ).toMatch(/at its own amount/);
  });
});

let rec1: Body;
let second: Body;
describe('reconciliation (D-145, D-146)', () => {
  it('book + bank-only − book-only = bank; the charge and the outstanding payment are the reconciling items', async () => {
    rec1 = ok(await call('demo-finance', 'POST', '/v1/bank-reconciliations', { body: { statementId: first.id } }));
    expect(rec1).toMatchObject({ status: 'DRAFT', bookBalance: '5129345.000', bankBalance: '5129972.500', bankOnlyTotal: '-2.500', bookOnlyTotal: '-630.000', difference: '0.000' });
    const detail = ok(await call('demo-auditor', 'GET', `/v1/bank-reconciliations/${rec1.id}`));
    expect(detail.bankOnlyLines.map((l: Body) => l.description)).toEqual(['Account maintenance charge']);
    expect(detail.bookOnlyLines.map((l: Body) => l.reference)).toEqual(['PAY-2026-0002']);
    expect((await call('demo-cfo', 'POST', `/v1/bank-reconciliations/${rec1.id}/submit`)).status).toBe(403);
    rec1 = ok(await call('demo-finance', 'POST', `/v1/bank-reconciliations/${rec1.id}/submit`));
    expect(rec1.status).toBe('SUBMITTED');
    refused(await call('demo-finance', 'POST', `/v1/bank-reconciliations/${rec1.id}/sign-off`), /someone else must sign it off/, 403);
  });

  it('imports the next statement as CSV with the account\'s mapping; it must open at the previous closing balance', async () => {
    const csv = 'Date,Value,Reference,Debit,Credit,Details\n16/12/2026,16/12/2026,PAY-2026-0002,630.000,,Transfer to supplier\n';
    const body = { bankAccountId: operating.id, format: 'CSV', content: csv, statementNo: '00013/001', fromDate: '2026-12-16', statementDate: '2026-12-20', openingBalance: '5129972.5', closingBalance: '5129342.5' };
    refused(await call('demo-finance', 'POST', '/v1/bank-statements', { body }), /Set up the CSV columns/);
    expect((await call('demo-ap', 'POST', `/v1/bank-accounts/${operating.id}/statement-format`, { body: { delimiter: ',', hasHeader: true, dateFormat: 'DD/MM/YYYY', dateColumn: 1, valueDateColumn: 2, referenceColumn: 3, debitColumn: 4, creditColumn: 5, descriptionColumn: 6 } })).status).toBe(403);
    ok(await call('demo-finance', 'POST', `/v1/bank-accounts/${operating.id}/statement-format`, { body: { delimiter: ',', hasHeader: true, dateFormat: 'DD/MM/YYYY', dateColumn: 1, valueDateColumn: 2, referenceColumn: 3, debitColumn: 4, creditColumn: 5, descriptionColumn: 6 } }));
    refused(await call('demo-finance', 'POST', '/v1/bank-statements', { body: { ...body, openingBalance: '0', closingBalance: '-630' } }), /differs from the previous closing balance 5129972.500/);
    second = ok(await call('demo-finance', 'POST', '/v1/bank-statements', { body }), 201);
    expect(second).toMatchObject({ format: 'CSV', lineCount: 1, closingBalance: '5129342.500' });
    expect(ok(await call('demo-finance', 'POST', `/v1/bank-statements/${second.id}/auto-match`)).matched).toBe(1);
  });

  it('signs off in statement order, never by the preparer; signed is final and freezes its matches', async () => {
    let rec2 = ok(await call('demo-finance', 'POST', '/v1/bank-reconciliations', { body: { statementId: second.id } }));
    expect(rec2).toMatchObject({ bookBalance: '5129345.000', bankBalance: '5129342.500', bankOnlyTotal: '-2.500', bookOnlyTotal: '0.000', difference: '0.000' });
    rec2 = ok(await call('demo-finance', 'POST', `/v1/bank-reconciliations/${rec2.id}/submit`));
    refused(await call('demo-cfo', 'POST', `/v1/bank-reconciliations/${rec2.id}/sign-off`), /earlier statements first/);
    expect((await call('demo-ap', 'POST', `/v1/bank-reconciliations/${rec1.id}/sign-off`)).status).toBe(403);
    const signed = ok(await call('demo-cfo', 'POST', `/v1/bank-reconciliations/${rec1.id}/sign-off`));
    expect(signed).toMatchObject({ status: 'SIGNED', signedByLabel: expect.stringContaining('Nasser') });
    expect(ok(await call('demo-cfo', 'POST', `/v1/bank-reconciliations/${rec2.id}/sign-off`)).status).toBe('SIGNED');
    refused(await call('demo-cfo', 'POST', `/v1/bank-reconciliations/${rec1.id}/reject`, { body: { reason: 'Too late now' } }), /only a submitted one/);
    const detail = ok(await call('demo-auditor', 'GET', `/v1/bank-statements/${first.id}`));
    refused(await call('demo-finance', 'POST', `/v1/bank-matches/${detail.lines[0].matchId}/undo`, { body: { reason: 'Try to undo' } }), /signed reconciliation covers this match/);
    expect(await dbError(h.conn.db.update(bankMatches).set({ isActive: false, undoneByLabel: 'x', undoneAt: new Date() }).where(eq(bankMatches.id, detail.lines[0].matchId)))).toMatch(/signed reconciliation covers this match/);
    expect(await dbError(h.conn.db.execute(sql`update bank_reconciliations set status = 'DRAFT' where id = ${rec1.id}`))).toMatch(/final/);
    const audits = await h.conn.db.select().from(auditLog).where(and(eq(auditLog.entity, 'bank_reconciliation'), eq(auditLog.entityId, rec1.id)));
    expect(audits.map(a => a.action)).toEqual(expect.arrayContaining(['PREPARE', 'SUBMIT', 'SIGN_OFF']));
  });

  it('lists a line not yet in the books as a reconciling item; a rejected reconciliation goes back to its preparer only', async () => {
    const csv = 'Date,Value,Reference,Debit,Credit,Details\n21/12/2026,21/12/2026,,,40.000,Unknown deposit\n';
    const third = ok(await call('demo-finance', 'POST', '/v1/bank-statements', { body: { bankAccountId: operating.id, format: 'CSV', content: csv, fromDate: '2026-12-21', statementDate: '2026-12-22', openingBalance: '5129342.5', closingBalance: '5129382.5' } }), 201);
    const rec3 = ok(await call('demo-cfo', 'POST', '/v1/bank-reconciliations', { body: { statementId: third.id } }));
    expect(rec3).toMatchObject({ bankOnlyTotal: '37.500', difference: '0.000' });
    const submitted = ok(await call('demo-cfo', 'POST', `/v1/bank-reconciliations/${rec3.id}/submit`));
    const back = ok(await call('demo-finance', 'POST', `/v1/bank-reconciliations/${submitted.id}/reject`, { body: { reason: 'Find the deposit first' } }));
    expect(back.status).toBe('DRAFT');
    refused(await call('demo-finance', 'POST', '/v1/bank-reconciliations', { body: { statementId: third.id } }), /Only .* may refresh/, 403);
  });

  it('keeps each company\'s statements apart', async () => {
    expect(ok(await call('demo-cfo', 'GET', '/v1/bank-statements', { company: 'IND-02' })).data).toEqual([]);
    expect((await call('demo-cfo', 'GET', `/v1/bank-statements/${first.id}`, { company: 'IND-02' })).status).toBe(404);
  });
});
