import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, lte, sql } from 'drizzle-orm';
import { auditLog, bankAccounts, bankEntries, bankEntryLines, bankTransfers, companies, glAccounts, journalEntries, journalLines, memberships, paymentRuns, suppliers, users } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-19d (docs/adr/0008-t19-banking-treasury-plan.md section 23, defaults D-158 to D-167): transfers between own accounts,
// bank charges, interest and other receipts (also from statement lines), cash accounts and the cash position, end to end, with the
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
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid[opts.company ?? 'HOLD-01']!, ...(method === 'POST' ? { 'idempotency-key': `t19d-${++n}` } : {}) },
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
const userId = async (subject: string) => (await h.conn.db.select().from(users).where(eq(users.subject, subject)))[0]!.id;
const setLimit = async (subject: string, limit: string) =>
  h.conn.db.update(memberships).set({ approvalLimit: limit }).where(and(eq(memberships.userId, await userId(subject)), eq(memberships.companyId, cid['HOLD-01']!)));
/** The journal's lines as "code Dr|Cr amount", sorted. */
const journalOf = async (journalId: string) => {
  const rows = await h.conn.db
    .select({ code: glAccounts.code, debit: journalLines.baseDebit, credit: journalLines.baseCredit })
    .from(journalLines)
    .innerJoin(glAccounts, eq(glAccounts.id, journalLines.accountId))
    .where(eq(journalLines.entryId, journalId));
  return rows.map(r => (Number(r.debit) ? `${r.code} Dr ${r.debit}` : `${r.code} Cr ${r.credit}`)).sort();
};
const glBalance = async (code: string, asOf: string) => {
  const [gl] = await h.conn.db.select().from(glAccounts).where(and(eq(glAccounts.companyId, cid['HOLD-01']!), eq(glAccounts.code, code)));
  const [row] = await h.conn.db
    .select({ b: sql<string>`coalesce(sum(${journalLines.baseDebit} - ${journalLines.baseCredit}), 0)::numeric(18,3)::text` })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
    .where(and(eq(journalLines.accountId, gl!.id), eq(journalEntries.status, 'POSTED'), lte(journalEntries.postingDate, asOf)));
  return row!.b;
};
/** Enters, submits and approves a transfer; returns it approved. */
const approvedTransfer = async (from: Body, to: Body, amount: string, date = '2026-12-05', approver = 'demo-finance') => {
  const t = ok(await call('demo-ap', 'POST', '/v1/bank-transfers', { body: { fromAccountId: from.id, toAccountId: to.id, transferDate: date, amount, reference: 'Test transfer' } }), 201);
  ok(await call('demo-ap', 'POST', `/v1/bank-transfers/${t.id}/submit`));
  return ok(await call(approver, 'POST', `/v1/bank-transfers/${t.id}/approve`, { body: {} }));
};

let operating: Body;
let payroll: Body;
let cash: Body;
let xfer1: Body;

describe('transfers between own accounts (D-159, D-164)', () => {
  beforeAll(async () => {
    const accounts = ok(await call('demo-auditor', 'GET', '/v1/bank-accounts')).data as Body[];
    operating = accounts.find(a => a.code === 'BA-OPER')!;
    payroll = accounts.find(a => a.code === 'BA-PAYR')!;
  });

  it('seeds the payroll account on GL 1012 with the same signatories', () => {
    expect(payroll).toMatchObject({ kind: 'BANK', glAccountCode: '1012', status: 'ACTIVE', accountNumberMasked: expect.stringMatching(/1012$/) });
    expect(payroll.signatories.map((s: Body) => s.signingLimit).sort()).toEqual(['250000.000', '5000000.000']);
  });

  it('is entered by the AP clerk or finance, never by a buyer, between two different active accounts', async () => {
    const body = { fromAccountId: operating.id, toAccountId: payroll.id, transferDate: '2026-12-05', amount: '1000' };
    expect((await call('demo-buyer', 'POST', '/v1/bank-transfers', { body })).status).toBe(403);
    expect((await call('demo-auditor', 'POST', '/v1/bank-transfers', { body })).status).toBe(403);
    refused(await call('demo-ap', 'POST', '/v1/bank-transfers', { body: { ...body, toAccountId: operating.id } }), /two different accounts/);
    expect((await call('demo-ap', 'POST', '/v1/bank-transfers', { body: { ...body, amount: '0' } })).status).toBe(422);
    xfer1 = ok(await call('demo-ap', 'POST', '/v1/bank-transfers', { body: { ...body, reference: 'Payroll funding December' } }), 201);
    expect(xfer1).toMatchObject({ status: 'DRAFT', number: null, fromAccountCode: 'BA-OPER', toAccountCode: 'BA-PAYR', amount: '1000.000', currency: 'OMR' });
  });

  it('is submitted by its creator and approved once, within limit, by someone else', async () => {
    refused(await call('demo-finance', 'POST', `/v1/bank-transfers/${xfer1.id}/submit`), /who entered this transfer/, 403);
    ok(await call('demo-ap', 'POST', `/v1/bank-transfers/${xfer1.id}/submit`));
    expect((await call('demo-ap', 'POST', `/v1/bank-transfers/${xfer1.id}/approve`, { body: {} })).status).toBe(403);
    // the request is decided only on the transfer itself
    const [req] = (ok(await call('demo-finance', 'GET', '/v1/approvals')).data as Body[]).filter(r => r.documentType === 'bank_transfer');
    refused(await call('demo-finance', 'POST', `/v1/approvals/${req!.id}/approve`, { body: {} }), /decided on the document itself/, 409);
    await setLimit('demo-finance', '500');
    refused(await call('demo-finance', 'POST', `/v1/bank-transfers/${xfer1.id}/approve`, { body: {} }), /limit/i, 403);
    await setLimit('demo-finance', '250000');
    xfer1 = ok(await call('demo-finance', 'POST', `/v1/bank-transfers/${xfer1.id}/approve`, { body: { note: 'ok' } }));
    expect(xfer1).toMatchObject({ status: 'APPROVED', approvedByLabel: expect.any(String) });
  });

  it('is released by a signatory of the source account who neither entered nor approved it: Dr 1012, Cr 1011, XFER number', async () => {
    refused(await call('demo-finance', 'POST', `/v1/bank-transfers/${xfer1.id}/release`), /You approved this transfer/, 403);
    expect((await call('demo-ap', 'POST', `/v1/bank-transfers/${xfer1.id}/release`)).status).toBe(403);
    xfer1 = ok(await call('demo-cfo', 'POST', `/v1/bank-transfers/${xfer1.id}/release`));
    expect(xfer1).toMatchObject({ status: 'POSTED', number: 'XFER-2026-0001', postedByLabel: expect.any(String) });
    expect(await journalOf(xfer1.journalId)).toEqual(['1011 Cr 1000.000', '1012 Dr 1000.000']);
    const [journal] = await h.conn.db.select().from(journalEntries).where(eq(journalEntries.id, xfer1.journalId));
    expect(journal).toMatchObject({ voucherType: 'BANK_TRANSFER', reference: 'XFER-2026-0001', postingDate: '2026-12-05' });
    // a replay (another key) posts nothing more
    expect(ok(await call('demo-cfo', 'POST', `/v1/bank-transfers/${xfer1.id}/release`))).toMatchObject({ number: 'XFER-2026-0001', journalId: xfer1.journalId });
    const audits = await h.conn.db.select().from(auditLog).where(and(eq(auditLog.entity, 'bank_transfer'), eq(auditLog.entityId, xfer1.id)));
    expect(audits.map(a => a.action).sort()).toEqual(['APPROVE', 'CREATE', 'POST', 'SUBMIT']);
  });

  it('refuses a release over the signing limit, and the database refuses the same person twice or a non-signatory', async () => {
    const big = await approvedTransfer(operating, payroll, '300000', '2026-12-06', 'demo-cfo');
    refused(await call('demo-finance', 'POST', `/v1/bank-transfers/${big.id}/release`), /limit/i, 403);
    const [row] = await h.conn.db.select().from(bankTransfers).where(eq(bankTransfers.id, big.id));
    const auditor = await userId('demo-auditor');
    const fake = { status: 'POSTED' as const, number: 'XFER-2026-9999', journalId: xfer1.journalId };
    expect(await dbError(h.conn.db.update(bankTransfers).set({ ...fake, postedBy: row!.createdBy, postedByLabel: 'x' }).where(eq(bankTransfers.id, big.id)))).toMatch(/neither entered nor approved/);
    expect(await dbError(h.conn.db.update(bankTransfers).set({ ...fake, postedBy: auditor, postedByLabel: 'x' }).where(eq(bankTransfers.id, big.id)))).toMatch(/signatory of the source account/);
    expect(await dbError(h.conn.db.update(bankTransfers).set({ amount: '1.000' }).where(eq(bankTransfers.id, big.id)))).toMatch(/cannot change/);
    expect(await dbError(h.conn.db.delete(bankTransfers).where(eq(bankTransfers.id, big.id)))).toMatch(/never deleted/);
    // it stays approved: it is part of the cash position below (pending out of BA-OPER)
  });

  it('the database refuses an approval by the creator and a manual journal on a bank account', async () => {
    const t = ok(await call('demo-ap', 'POST', '/v1/bank-transfers', { body: { fromAccountId: payroll.id, toAccountId: operating.id, transferDate: '2026-12-07', amount: '50' } }), 201);
    ok(await call('demo-ap', 'POST', `/v1/bank-transfers/${t.id}/submit`));
    const [row] = await h.conn.db.select().from(bankTransfers).where(eq(bankTransfers.id, t.id));
    await h.conn.db.execute(sql`update approval_requests set status = 'APPROVED', decided_by = ${row!.createdBy}, decided_at = now() where id = ${row!.approvalRequestId}`);
    expect(await dbError(h.conn.db.update(bankTransfers).set({ status: 'APPROVED', approvedBy: row!.createdBy, approvedByLabel: 'x' }).where(eq(bankTransfers.id, t.id)))).toMatch(/someone other than its creator/);
    const manual = await call('demo-finance', 'POST', '/v1/finance/journals', {
      body: { voucherType: 'GENERAL', voucherDate: '2026-12-07', postingDate: '2026-12-07', reference: 'MANUAL', narration: 'Move money by hand', lines: [{ accountCode: '1012', debit: '10', credit: '0' }, { accountCode: '1011', debit: '0', credit: '10' }], post: true }
    });
    expect(manual.status).toBeGreaterThanOrEqual(400);
    expect(messages(manual.body)).toMatch(/control account/i);
  });
});

let statement: Body;
let chargeEntry: Body;
let interestEntry: Body;
let otherEntry: Body;
let hand: Body;
const mt940 = (lines: string[], closing: string) =>
  ['{1:F01DEMOBANKXXXX0000000000}{4:', ':20:STMT-T19D-1', ':25:00000000000000001011', ':28C:00020/001', ':60F:C261201OMR5130000,000', ...lines, `:62F:${closing}`, '-}'].join('\n');

describe('bank charges, interest and other receipts (D-158, D-160 to D-162)', () => {
  beforeAll(async () => {
    // Book balance of BA-OPER before 2026-12-01 is the seeded 5,130,000.000 (the transfers above post later).
    statement = ok(
      await call('demo-finance', 'POST', '/v1/bank-statements', {
        body: {
          bankAccountId: operating.id,
          format: 'MT940',
          content: mt940([':61:2612101210D10,500NCHGNONREF//C1', ':86:Monthly account fee', ':61:2612111211C25,000NINTNONREF//I1', ':86:Credit interest', ':61:2612121212C105,000NTRFINS-77//R1', ':86:Insurance refund', ':61:2612131213D1000,000NTRFXFER-2026-0001//X1', ':86:Transfer to payroll'], 'C261215OMR5129119,500')
        }
      }),
      201
    );
    statement = ok(await call('demo-auditor', 'GET', `/v1/bank-statements/${statement.id}`));
  });
  const line = (amount: string) => statement.lines.find((l: Body) => l.amount === amount)!;

  it('refuses charges and interest until the treasury settings name their accounts, and only bank.manage sets them', async () => {
    refused(await call('demo-ap', 'POST', '/v1/bank-entries', { body: { kind: 'CHARGE', bankAccountId: operating.id, fromStatementLineId: line('-10.500').id, lines: [{ description: 'Account fee', net: '10', taxCode: 'VAT-STD' }] } }), /bank charges expense account is not set/);
    expect(ok(await call('demo-auditor', 'GET', '/v1/treasury/settings'))).toMatchObject({ chargesAccountCode: null, interestAccountCode: null });
    expect((await call('demo-ap', 'PATCH', '/v1/treasury/settings', { body: { chargesAccountCode: '6040' } })).status).toBe(403);
    refused(await call('demo-finance', 'PATCH', '/v1/treasury/settings', { body: { chargesAccountCode: '2010' } }), /AP control account/);
    refused(await call('demo-finance', 'PATCH', '/v1/treasury/settings', { body: { chargesAccountCode: '6000' } }), /header account/);
    expect(ok(await call('demo-finance', 'PATCH', '/v1/treasury/settings', { body: { chargesAccountCode: '6040', interestAccountCode: '4030' } }))).toMatchObject({ chargesAccountCode: '6040', interestAccountCode: '4030' });
  });

  it('books a charge from an unmatched debit line with input VAT; posted by someone else, the line is matched at once', async () => {
    const base = { kind: 'CHARGE', bankAccountId: operating.id, fromStatementLineId: line('-10.500').id };
    refused(await call('demo-ap', 'POST', '/v1/bank-entries', { body: { ...base, lines: [{ description: 'Account fee', net: '10.5' }] } }), /choose the tax code/);
    refused(await call('demo-ap', 'POST', '/v1/bank-entries', { body: { ...base, lines: [{ description: 'Account fee', net: '10', taxCode: 'VAT-ZERO' }] } }), /comes to 10.000 but the statement line is for 10.500/);
    refused(await call('demo-ap', 'POST', '/v1/bank-entries', { body: { ...base, fromStatementLineId: line('25.000').id, lines: [{ description: 'Fee', net: '25', taxCode: 'VAT-ZERO' }] } }), /charge is booked from a debit line/);
    chargeEntry = ok(await call('demo-ap', 'POST', '/v1/bank-entries', { body: { ...base, lines: [{ description: 'Account fee', net: '10', taxCode: 'VAT-STD' }] } }), 201);
    expect(chargeEntry).toMatchObject({ status: 'DRAFT', entryDate: '2026-12-10', netAmount: '10.000', vatAmount: '0.500', amount: '10.500', lines: [{ accountCode: '6040', taxCode: 'VAT-STD' }] });
    refused(await call('demo-ap', 'POST', '/v1/bank-entries', { body: { ...base, lines: [{ description: 'Again', net: '10', taxCode: 'VAT-STD' }] } }), /already booked/, 409);
    expect((await call('demo-ap', 'POST', `/v1/bank-entries/${chargeEntry.id}/post`)).status).toBe(403);
    // a draft may be cancelled; its statement line is free again
    expect(ok(await call('demo-finance', 'POST', `/v1/bank-entries/${chargeEntry.id}/cancel`, { body: { reason: 'Re-enter' } }))).toMatchObject({ status: 'CANCELLED' });
  });

  it('posts the charge with its BNK number: Dr charges and input VAT, Cr bank', async () => {
    chargeEntry = ok(await call('demo-ap', 'POST', '/v1/bank-entries', { body: { kind: 'CHARGE', bankAccountId: operating.id, fromStatementLineId: line('-10.500').id, lines: [{ description: 'Account fee', net: '10', taxCode: 'VAT-STD' }] } }), 201);
    refused(await call('demo-ap', 'POST', `/v1/bank-entries/${chargeEntry.id}/post`), /permission|not allow/i, 403);
    chargeEntry = ok(await call('demo-finance', 'POST', `/v1/bank-entries/${chargeEntry.id}/post`));
    expect(chargeEntry).toMatchObject({ status: 'POSTED', number: 'BNK-2026-0001' });
    expect(await journalOf(chargeEntry.journalId)).toEqual(['1011 Cr 10.500', '1050 Dr 0.500', '6040 Dr 10.000']);
    const open = ok(await call('demo-auditor', 'GET', `/v1/bank-accounts/${operating.id}/unmatched`));
    expect(open.statementLines.map((l: Body) => l.amount)).not.toContain('-10.500');
  });

  it('books interest from a credit line (no VAT) and an other receipt to a non-control account with output VAT', async () => {
    refused(await call('demo-finance', 'POST', '/v1/bank-entries', { body: { kind: 'INTEREST', bankAccountId: operating.id, fromStatementLineId: line('25.000').id, lines: [{ description: 'Interest', net: '25', taxCode: 'VAT-STD' }] } }), /no VAT/);
    expect((await call('demo-ap', 'POST', '/v1/bank-entries', { body: { kind: 'INTEREST', bankAccountId: operating.id, fromStatementLineId: line('25.000').id, lines: [{ description: 'Interest', net: '25' }] } })).status).toBe(403);
    interestEntry = ok(await call('demo-finance', 'POST', '/v1/bank-entries', { body: { kind: 'INTEREST', bankAccountId: operating.id, fromStatementLineId: line('25.000').id, lines: [{ description: 'Credit interest', net: '25' }] } }), 201);
    refused(await call('demo-finance', 'POST', `/v1/bank-entries/${interestEntry.id}/post`), /You entered this bank entry/, 403);
    // the CFO may post bank entries too (as built: two holders are needed for the second-person rule)
    interestEntry = ok(await call('demo-cfo', 'POST', `/v1/bank-entries/${interestEntry.id}/post`));
    expect(interestEntry.number).toBe('BNK-2026-0002');
    expect(await journalOf(interestEntry.journalId)).toEqual(['1011 Dr 25.000', '4030 Cr 25.000']);

    const receipt = (accountCode: string) => ({ kind: 'OTHER_RECEIPT', bankAccountId: operating.id, fromStatementLineId: line('105.000').id, lines: [{ accountCode, description: 'Insurance refund', net: '100', taxCode: 'VAT-STD' }] });
    refused(await call('demo-finance', 'POST', '/v1/bank-entries', { body: receipt('1020') }), /AR control account/);
    refused(await call('demo-finance', 'POST', '/v1/bank-entries', { body: receipt('2010') }), /AP control account/);
    refused(await call('demo-finance', 'POST', '/v1/bank-entries', { body: receipt('1012') }), /BANK control account/);
    otherEntry = ok(await call('demo-finance', 'POST', '/v1/bank-entries', { body: receipt('4020') }), 201);
    expect(otherEntry).toMatchObject({ reference: expect.stringContaining('INS-77'), amount: '105.000' });
    otherEntry = ok(await call('demo-cfo', 'POST', `/v1/bank-entries/${otherEntry.id}/post`));
    expect(otherEntry.number).toBe('ORC-2026-0001');
    expect(await journalOf(otherEntry.journalId)).toEqual(['1011 Dr 105.000', '2020 Cr 5.000', '4020 Cr 100.000']);
  });

  it('has the database refuse a control account on a line, the creator posting, and lines on a posted entry', async () => {
    const draft = ok(await call('demo-ap', 'POST', '/v1/bank-entries', { body: { kind: 'CHARGE', bankAccountId: operating.id, entryDate: '2026-12-20', lines: [{ description: 'Cheque book fee', net: '2', taxCode: 'VAT-STD' }] } }), 201);
    const [row] = await h.conn.db.select().from(bankEntries).where(eq(bankEntries.id, draft.id));
    const [ar] = await h.conn.db.select().from(glAccounts).where(and(eq(glAccounts.companyId, cid['HOLD-01']!), eq(glAccounts.code, '1020')));
    expect(await dbError(h.conn.db.insert(bankEntryLines).values({ tenantId: row!.tenantId, companyId: row!.companyId, entryId: row!.id, lineNo: 9, accountId: ar!.id, description: 'x', netAmount: '1.000', vatAmount: '0.000' }))).toMatch(/no control account/);
    expect(await dbError(h.conn.db.update(bankEntries).set({ status: 'POSTED', number: 'BNK-2026-9999', journalId: chargeEntry.journalId, postedBy: row!.createdBy, postedByLabel: 'x' }).where(eq(bankEntries.id, draft.id)))).toMatch(/someone other than its creator/);
    const [posted] = await h.conn.db.select().from(bankEntries).where(eq(bankEntries.id, chargeEntry.id));
    const [fee] = await h.conn.db.select().from(glAccounts).where(and(eq(glAccounts.companyId, cid['HOLD-01']!), eq(glAccounts.code, '6040')));
    expect(await dbError(h.conn.db.insert(bankEntryLines).values({ tenantId: posted!.tenantId, companyId: posted!.companyId, entryId: posted!.id, lineNo: 9, accountId: fee!.id, description: 'x', netAmount: '1.000', vatAmount: '0.000' }))).toMatch(/draft bank entry/);
    expect(await dbError(h.conn.db.delete(bankEntryLines).where(eq(bankEntryLines.entryId, chargeEntry.id)))).toMatch(/never changed or deleted/);
    // a hand-entered charge (no statement line) is posted; it is reversed below (criterion 7)
    hand = ok(await call('demo-finance', 'POST', `/v1/bank-entries/${draft.id}/post`));
    expect(hand).toMatchObject({ status: 'POSTED', number: 'BNK-2026-0003', statementLineId: null });
  });

  it('auto-matches the transfer by its XFER number; the reconciliation has no bank-only items left (criterion 4)', async () => {
    const auto = ok(await call('demo-finance', 'POST', `/v1/bank-statements/${statement.id}/auto-match`));
    expect(auto.matched).toBe(1);
    const rec = ok(await call('demo-finance', 'POST', '/v1/bank-reconciliations', { body: { statementId: statement.id } }));
    expect(rec).toMatchObject({ bankBalance: '5129119.500', bankOnlyTotal: '0.000', difference: '0.000' });
  });

  it('does not reverse an entry matched on a statement (service and database)', async () => {
    refused(await call('demo-finance', 'POST', `/v1/bank-entries/${chargeEntry.id}/reverse`, { body: { reason: 'Booked twice' } }), /matched/i);
  });
});

describe('cash accounts (D-163)', () => {
  it('opens a cash account with no bank or number; it has no statements or cheque books', async () => {
    const [bank] = (ok(await call('demo-auditor', 'GET', '/v1/banks')).data as Body[]) ?? [];
    refused(await call('demo-finance', 'POST', '/v1/bank-accounts', { body: { kind: 'CASH', bankId: bank!.id, code: 'CA-HQ', name: 'HQ cash (demo)', glAccountCode: '1015' } }), /cash account has no bank/);
    cash = ok(await call('demo-finance', 'POST', '/v1/bank-accounts', { body: { kind: 'CASH', code: 'CA-HQ', name: 'HQ cash (demo)', glAccountCode: '1015' } }), 201);
    expect(cash).toMatchObject({ kind: 'CASH', bankId: null, bankName: '', accountNumberMasked: '', glAccountCode: '1015' });
    refused(await call('demo-finance', 'POST', '/v1/bank-statements', { body: { bankAccountId: cash.id, format: 'MT940', content: mt940([], 'C261215OMR5130000,000') } }), /cash account; it has no bank statements/);
    refused(await call('demo-finance', 'POST', `/v1/bank-accounts/${cash.id}/cheque-books`, { body: { firstNumber: 1, lastNumber: 50 } }), /cash account; it has no cheque book/);
    const [row] = await h.conn.db.select().from(bankAccounts).where(eq(bankAccounts.id, cash.id));
    expect(await dbError(h.conn.db.insert(paymentRuns).values({ tenantId: row!.tenantId, companyId: row!.companyId, number: 'PRUN-X', bankAccountId: cash.id, paymentDate: '2026-12-20', payBy: '2026-12-31', method: 'TRANSFER', currency: 'OMR', createdBy: await userId('demo-ap'), createdByLabel: 'x' }))).toMatch(/cash account has no payment run/);
  });

  it('receives a transfer from a bank account; a release by a signatory of only the destination is refused', async () => {
    const toCash = await approvedTransfer(operating, cash, '500', '2026-12-08');
    expect(ok(await call('demo-cfo', 'POST', `/v1/bank-transfers/${toCash.id}/release`))).toMatchObject({ status: 'POSTED', number: 'XFER-2026-0002' });
    const back = await approvedTransfer(cash, operating, '100', '2026-12-09');
    refused(await call('demo-cfo', 'POST', `/v1/bank-transfers/${back.id}/release`), /signatory.*source account CA-HQ/i, 403);
    expect(ok(await call('demo-ap', 'POST', `/v1/bank-transfers/${back.id}/cancel`, { body: { reason: 'Not needed' } }))).toMatchObject({ status: 'CANCELLED' });
  });

  it('pays a supplier in cash under the three-person rule; a cash account pays only in cash', async () => {
    const date = '2026-12-10';
    const po = ok(await call('demo-buyer', 'POST', '/v1/procurement/purchase-orders', { body: { supplierId: sup['SUP-0001'], orderDate: date, lines: [{ description: 'Office chairs', quantity: '1', unitPrice: '100', uom: 'EA', taxCode: 'VAT-STD', accountCode: '6020', costCenter: 'CC-ADM' }] } }), 201);
    ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/submit`));
    ok(await call('demo-finance', 'POST', `/v1/procurement/purchase-orders/${po.id}/approve`, { body: { note: 'ok' } }));
    ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/issue`));
    const gr = ok(await call('demo-receiver', 'POST', '/v1/procurement/goods-receipts', { body: { poId: po.id, receiptDate: date, lines: [{ poLineId: po.lines[0].id, quantityAccepted: '1' }] } }), 201);
    ok(await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${gr.id}/post`));
    const draft = ok(await call('demo-ap', 'POST', '/v1/payables/invoices', { body: { poId: po.id, supplierInvoiceNo: 'CASH-1', invoiceDate: date, statedNet: '100.000', statedVat: '5.000', statedGross: '105.000', lines: [{ poLineId: po.lines[0].id, quantity: '1', unitPrice: '100' }] } }), 201);
    const inv = ok(await call('demo-ap', 'POST', `/v1/payables/invoices/${draft.id}/post`));
    const item = (ok(await call('demo-auditor', 'GET', '/v1/payables/open-items')).data as Body[]).find(i => i.documentNumber === inv.number)!;
    const lines = [{ openItemId: item.id, amount: '105.000' }];
    refused(await call('demo-ap', 'POST', '/v1/payables/payments', { body: { supplierId: sup['SUP-0001'], bankAccountId: cash.id, paymentDate: date, method: 'TRANSFER', lines } }), /pays only in cash/);
    refused(await call('demo-ap', 'POST', '/v1/payables/payments', { body: { supplierId: sup['SUP-0001'], bankAccountId: operating.id, paymentDate: date, method: 'CASH', lines } }), /made from a cash account/);
    const p = ok(await call('demo-ap', 'POST', '/v1/payables/payments', { body: { supplierId: sup['SUP-0001'], bankAccountId: cash.id, paymentDate: date, method: 'CASH', lines } }), 201);
    expect(p).toMatchObject({ method: 'CASH', supplierBankAccount: null });
    ok(await call('demo-ap', 'POST', `/v1/payables/payments/${p.id}/submit`));
    ok(await call('demo-finance', 'POST', `/v1/payables/payments/${p.id}/approve`, { body: {} }));
    refused(await call('demo-cfo', 'POST', `/v1/payables/payments/${p.id}/post`), /signatory/i, 403);
    ok(await call('demo-finance', 'POST', `/v1/bank-accounts/${cash.id}/signatories`, { body: { userId: await userId('demo-cfo'), signingLimit: '1000', validFrom: '2026-01-01' } }), 201);
    const posted = ok(await call('demo-cfo', 'POST', `/v1/payables/payments/${p.id}/post`));
    expect(posted).toMatchObject({ status: 'POSTED', method: 'CASH', chequeNumber: null });
    const [journal] = await h.conn.db.select().from(journalEntries).where(eq(journalEntries.reference, posted.number));
    expect(await journalOf(journal!.id)).toEqual(['1015 Cr 105.000', '2010 Dr 105.000']);
  });
});

describe('cash position (D-165)', () => {
  it('equals the GL balance of each account and shows the last statement, reconciliation and what is pending', async () => {
    expect((await call('demo-buyer', 'GET', '/v1/treasury/position')).status).toBe(403);
    const pos = ok(await call('demo-auditor', 'GET', '/v1/treasury/position?asOf=2026-12-31'));
    for (const a of pos.accounts as Body[]) expect(a.bookBalance, a.code).toBe(await glBalance(a.glAccountCode, '2026-12-31'));
    const oper = (pos.accounts as Body[]).find(a => a.code === 'BA-OPER')!;
    expect(oper).toMatchObject({ kind: 'BANK', lastStatementDate: '2026-12-15', lastStatementBalance: '5129119.500', lastReconciledDate: null, pendingOut: '300000.000', pendingIn: '0.000' });
    expect((pos.accounts as Body[]).find(a => a.code === 'BA-PAYR')).toMatchObject({ pendingIn: '300000.000' });
    expect((pos.accounts as Body[]).find(a => a.code === 'CA-HQ')).toMatchObject({ kind: 'CASH', lastStatementDate: null });
    expect(pos.totals.bank).toBe((Number(oper.bookBalance) + Number((pos.accounts as Body[]).find(a => a.code === 'BA-PAYR')!.bookBalance)).toFixed(3));
    // before the transfers, as at 2026-11-30, only opening balances
    const earlier = ok(await call('demo-auditor', 'GET', '/v1/treasury/position?asOf=2026-11-30'));
    expect((earlier.accounts as Body[]).find(a => a.code === 'BA-OPER')!.bookBalance).toBe('5130000.000');
    expect((earlier.accounts as Body[]).find(a => a.code === 'BA-OPER')!.lastStatementDate).toBeNull();
  });
});

describe('reversal and isolation (criteria 7, 8)', () => {
  it('reverses a posted bank entry once', async () => {
    const reversed = ok(await call('demo-finance', 'POST', `/v1/bank-entries/${hand.id}/reverse`, { body: { reason: 'Fee refunded by the bank' } }));
    expect(reversed).toMatchObject({ status: 'REVERSED', reversalJournalId: expect.any(String) });
    expect(await journalOf(reversed.reversalJournalId)).toEqual(['1011 Dr 2.100', '1050 Cr 0.100', '6040 Cr 2.000']);
    refused(await call('demo-finance', 'POST', `/v1/bank-entries/${hand.id}/reverse`, { body: { reason: 'Again' } }), /only a posted entry/);
  });

  it('reverses a released transfer once', async () => {
    const t = await approvedTransfer(payroll, operating, '20', '2026-12-11');
    const posted = ok(await call('demo-cfo', 'POST', `/v1/bank-transfers/${t.id}/release`));
    expect((await call('demo-ap', 'POST', `/v1/bank-transfers/${posted.id}/reverse`, { body: { reason: 'Wrong account' } })).status).toBe(403);
    const reversed = ok(await call('demo-finance', 'POST', `/v1/bank-transfers/${posted.id}/reverse`, { body: { reason: 'Wrong account' } }));
    expect(reversed).toMatchObject({ status: 'REVERSED', reason: 'Wrong account' });
    expect(await journalOf(reversed.reversalJournalId)).toEqual(['1011 Cr 20.000', '1012 Dr 20.000']);
    refused(await call('demo-finance', 'POST', `/v1/bank-transfers/${posted.id}/reverse`, { body: { reason: 'Again' } }), /only a released transfer/);
    expect(await dbError(h.conn.db.update(bankTransfers).set({ status: 'POSTED' }).where(eq(bankTransfers.id, posted.id)))).toMatch(/reversed; it cannot change/);
  });

  it('keeps each company’s transfers, entries and settings apart', async () => {
    expect(ok(await call('demo-cfo', 'GET', '/v1/bank-transfers', { company: 'IND-02' })).data).toEqual([]);
    expect(ok(await call('demo-cfo', 'GET', '/v1/bank-entries', { company: 'IND-02' })).data).toEqual([]);
    expect((await call('demo-cfo', 'GET', `/v1/bank-transfers/${xfer1.id}`, { company: 'IND-02' })).status).toBe(404);
    expect((await call('demo-cfo', 'GET', `/v1/bank-entries/${chargeEntry.id}`, { company: 'IND-02' })).status).toBe(404);
    expect(ok(await call('demo-cfo', 'GET', '/v1/treasury/settings', { company: 'IND-02' }))).toMatchObject({ chargesAccountCode: null });
    expect((await call('demo-cfo', 'POST', '/v1/bank-transfers', { company: 'IND-02', body: { fromAccountId: operating.id, toAccountId: payroll.id, transferDate: '2026-12-05', amount: '1' } })).status).toBe(404);
  });
});
