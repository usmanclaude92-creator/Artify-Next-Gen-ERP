import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { approvalRequests, bankTransfers, companies, glAccounts, journalLines, memberships, pettyCashCounts, pettyCashFunds, pettyCashVoucherLines, pettyCashVouchers, suppliers, taxCodes, users } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-19e (docs/adr/0008-t19-banking-treasury-plan.md section 25, defaults D-168 to D-177): petty cash funds, vouchers,
// replenishment and counts end to end, with the database backstops. All data is the fictional demo tenant.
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
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid[opts.company ?? 'HOLD-01']!, ...(method === 'POST' ? { 'idempotency-key': `t19e-${++n}` } : {}) },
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
const journalOf = async (journalId: string) => {
  const rows = await h.conn.db
    .select({ code: glAccounts.code, debit: journalLines.baseDebit, credit: journalLines.baseCredit })
    .from(journalLines)
    .innerJoin(glAccounts, eq(glAccounts.id, journalLines.accountId))
    .where(eq(journalLines.entryId, journalId));
  return rows.map(r => (Number(r.debit) ? `${r.code} Dr ${r.debit}` : `${r.code} Cr ${r.credit}`)).sort();
};
const releasedTransfer = async (from: Body, to: Body, amount: string) => {
  const t = ok(await call('demo-ap', 'POST', '/v1/bank-transfers', { body: { fromAccountId: from.id, toAccountId: to.id, transferDate: '2026-12-02', amount } }), 201);
  ok(await call('demo-ap', 'POST', `/v1/bank-transfers/${t.id}/submit`));
  ok(await call('demo-finance', 'POST', `/v1/bank-transfers/${t.id}/approve`, { body: {} }));
  return ok(await call('demo-cfo', 'POST', `/v1/bank-transfers/${t.id}/release`));
};
const fundOf = async (id: string) => ok(await call('demo-auditor', 'GET', `/v1/petty-cash/funds/${id}`));
const voucherBody = (over: Record<string, unknown> = {}) => ({
  fundId: fund.id,
  voucherDate: '2026-12-10',
  payee: 'Corner stationery shop (demo)',
  receiptReference: 'R-1001',
  lines: [
    { accountCode: '6020', description: 'Printer paper', net: '10', taxCode: 'VAT-STD', costCenter: 'CC-ADM' },
    { accountCode: '6040', description: 'Courier', net: '4', taxCode: 'VAT-EXEMPT' }
  ],
  ...over
});

let operating: Body;
let cash: Body;
let fund: Body;
let v1: Body;
let opening: string;

describe('funds (criterion 1, D-168, D-169, D-176)', () => {
  beforeAll(async () => {
    operating = (ok(await call('demo-auditor', 'GET', '/v1/bank-accounts')).data as Body[]).find(a => a.code === 'BA-OPER')!;
    cash = ok(await call('demo-finance', 'POST', '/v1/bank-accounts', { body: { kind: 'CASH', code: 'CA-PC', name: 'HQ petty cash (demo)', glAccountCode: '1015' } }), 201);
    ok(await call('demo-finance', 'POST', `/v1/bank-accounts/${cash.id}/signatories`, { body: { userId: await userId('demo-cfo'), signingLimit: '5000000', validFrom: '2026-01-01' } }), 201);
  });

  it('is set up by a bank.manage holder on a cash account, with a custodian who is a member', async () => {
    const body = { code: 'PC-HQ', name: 'HQ petty cash', bankAccountId: cash.id, custodianId: await userId('demo-ap'), imprestAmount: '500', voucherLimit: '50' };
    expect((await call('demo-ap', 'POST', '/v1/petty-cash/funds', { body })).status).toBe(403);
    refused(await call('demo-finance', 'POST', '/v1/petty-cash/funds', { body: { ...body, bankAccountId: operating.id } }), /kept on a cash account/);
    refused(await call('demo-finance', 'POST', '/v1/petty-cash/funds', { body: { ...body, custodianId: await userId('demo-procurement') } }), /member of this company/);
    refused(await call('demo-finance', 'POST', '/v1/petty-cash/funds', { body: { ...body, voucherLimit: '600' } }), /above the imprest amount/);
    // A balance is put into the cash account before it carries a fund; the fund starts from it (D-176).
    const before = ok(await call('demo-auditor', 'GET', '/v1/treasury/position')).accounts.find((a: Body) => a.code === 'CA-PC').bookBalance;
    if (Number(before) < 500) await releasedTransfer(operating, cash, '500');
    fund = ok(await call('demo-finance', 'POST', '/v1/petty-cash/funds', { body }), 201);
    opening = fund.glBalance;
    expect(Number(opening)).toBeGreaterThanOrEqual(500);
    expect(fund).toMatchObject({ status: 'ACTIVE', bankAccountCode: 'CA-PC', glAccountCode: '1015', custodianLabel: 'Maryam Al-Kindi', imprestAmount: '500.000', voucherLimit: '50.000', submittedAmount: '0.000', unreplenishedCount: 0, openReplenishment: null });
    refused(await call('demo-finance', 'POST', '/v1/petty-cash/funds', { body: { ...body, code: 'PC-2' } }), /already carries a fund/, 409);
  });

  it('is refused by the database on a bank account, for a second fund or for a custodian outside the company', async () => {
    const base = { tenantId: fund.tenantId ?? (await h.conn.db.select().from(pettyCashFunds))[0]!.tenantId, companyId: cid['HOLD-01']!, name: 'x', custodianId: await userId('demo-ap'), custodianLabel: 'x', imprestAmount: '10', voucherLimit: '5', createdBy: await userId('demo-finance'), createdByLabel: 'x' };
    expect(await dbError(h.conn.db.insert(pettyCashFunds).values({ ...base, code: 'PC-DB1', bankAccountId: operating.id }))).toMatch(/active cash account/);
    expect(await dbError(h.conn.db.insert(pettyCashFunds).values({ ...base, code: 'PC-DB2', bankAccountId: cash.id }))).toMatch(/petty_cash_funds_account_uq|duplicate|unique/);
    expect(await dbError(h.conn.db.update(pettyCashFunds).set({ custodianId: await userId('demo-procurement') }).where(eq(pettyCashFunds.id, fund.id)))).toMatch(/member of its company/);
    expect(await dbError(h.conn.db.delete(pettyCashFunds).where(eq(pettyCashFunds.id, fund.id)))).toMatch(/never deleted/);
  });

  it('sends money into the fund only by a replenishment, and refuses supplier payments and bank entries on its account (D-175)', async () => {
    refused(await call('demo-ap', 'POST', '/v1/bank-transfers', { body: { fromAccountId: operating.id, toAccountId: cash.id, transferDate: '2026-12-05', amount: '10' } }), /only by a replenishment/);
    refused(await call('demo-ap', 'POST', '/v1/payables/payments', { body: { supplierId: sup['SUP-0001'], bankAccountId: cash.id, paymentDate: '2026-12-05', method: 'CASH', lines: [] } }), /used only for petty cash|line/);
    refused(await call('demo-finance', 'POST', '/v1/bank-entries', { body: { kind: 'OTHER_RECEIPT', bankAccountId: cash.id, entryDate: '2026-12-05', lines: [{ accountCode: '4030', description: 'x', net: '1', taxCode: 'VAT-OOS' }] } }), /used only for petty cash/);
    const [owner] = await h.conn.db.select().from(pettyCashFunds).limit(1);
    expect(
      await dbError(
        h.conn.db.insert(bankTransfers).values({ tenantId: owner!.tenantId, companyId: cid['HOLD-01']!, fromAccountId: operating.id, toAccountId: cash.id, transferDate: '2026-12-05', currency: 'OMR', amount: '1', createdBy: await userId('demo-ap'), createdByLabel: 'x' })
      )
    ).toMatch(/only by a replenishment/);
  });
});

describe('vouchers (criterion 2, D-169 to D-171)', () => {
  it('are entered by the custodian only, with a tax code on every line and no reverse charge or control account', async () => {
    expect((await call('demo-buyer', 'POST', '/v1/petty-cash/vouchers', { body: voucherBody() })).status).toBe(403);
    refused(await call('demo-finance', 'POST', '/v1/petty-cash/vouchers', { body: voucherBody() }), /Only Maryam Al-Kindi, the custodian/, 403);
    refused(await call('demo-ap', 'POST', '/v1/petty-cash/vouchers', { body: voucherBody({ lines: [{ accountCode: '6020', description: 'x', net: '5', taxCode: 'VAT-RC' }] }) }), /reverse-charge/);
    refused(await call('demo-ap', 'POST', '/v1/petty-cash/vouchers', { body: voucherBody({ lines: [{ accountCode: '2010', description: 'x', net: '5', taxCode: 'VAT-OOS' }] }) }), /control account/);
    refused(await call('demo-ap', 'POST', '/v1/petty-cash/vouchers', { body: voucherBody({ lines: [{ accountCode: '6020', description: 'x', net: '60', taxCode: 'VAT-OOS' }] }) }), /above the fund's limit/);
    refused(await call('demo-ap', 'POST', '/v1/petty-cash/vouchers', { body: voucherBody({ voucherDate: '2027-01-05' }) }), /future/);
    refused(await call('demo-ap', 'POST', '/v1/petty-cash/vouchers', { body: voucherBody({ lines: [{ accountCode: '6020', description: 'x', net: '5', taxCode: 'VAT-STD', costCenter: 'CC-NOPE' }] }) }), /cost centre CC-NOPE/);
    v1 = ok(await call('demo-ap', 'POST', '/v1/petty-cash/vouchers', { body: voucherBody() }), 201);
    expect(v1).toMatchObject({ status: 'DRAFT', number: null, netAmount: '14.000', vatAmount: '0.500', amount: '14.500', fundCode: 'PC-HQ' });
    expect(v1.lines).toHaveLength(2);
    expect(v1.lines[0]).toMatchObject({ accountCode: '6020', taxCode: 'VAT-STD', vatAmount: '0.500', costCenter: 'CC-ADM' });
  });

  it('are refused by the database when entered by someone else, on a control account or with a reverse charge', async () => {
    const [v] = await h.conn.db.select().from(pettyCashVouchers).where(eq(pettyCashVouchers.id, v1.id));
    const values = { tenantId: v!.tenantId, companyId: v!.companyId, fundId: fund.id, voucherDate: '2026-12-10', payee: 'x', currency: 'OMR', netAmount: '1', vatAmount: '0', amount: '1', createdByLabel: 'x' };
    expect(await dbError(h.conn.db.insert(pettyCashVouchers).values({ ...values, createdBy: await userId('demo-finance') }))).toMatch(/entered by the fund's custodian/);
    expect(await dbError(h.conn.db.insert(pettyCashVouchers).values({ ...values, createdBy: await userId('demo-ap'), amount: '60', netAmount: '60' }))).toMatch(/voucher limit/);
    const [ap] = await h.conn.db.select().from(glAccounts).where(and(eq(glAccounts.companyId, cid['HOLD-01']!), eq(glAccounts.code, '2010')));
    const [exp] = await h.conn.db.select().from(glAccounts).where(and(eq(glAccounts.companyId, cid['HOLD-01']!), eq(glAccounts.code, '6020')));
    const [rc] = await h.conn.db.select().from(taxCodes).where(and(eq(taxCodes.companyId, cid['HOLD-01']!), eq(taxCodes.code, 'VAT-RC')));
    const [oos] = await h.conn.db.select().from(taxCodes).where(and(eq(taxCodes.companyId, cid['HOLD-01']!), eq(taxCodes.code, 'VAT-OOS')));
    const line = { tenantId: v!.tenantId, companyId: v!.companyId, voucherId: v1.id, description: 'x', netAmount: '1', vatAmount: '0' };
    expect(await dbError(h.conn.db.insert(pettyCashVoucherLines).values({ ...line, lineNo: 9, accountId: ap!.id, taxCodeId: oos!.id }))).toMatch(/no control account/);
    expect(await dbError(h.conn.db.insert(pettyCashVoucherLines).values({ ...line, lineNo: 9, accountId: exp!.id, taxCodeId: rc!.id }))).toMatch(/not a reverse charge/);
    expect(await dbError(h.conn.db.update(pettyCashVouchers).set({ payee: 'changed' }).where(eq(pettyCashVouchers.id, v1.id)))).toMatch(/payee cannot change/);
  });

  it('are submitted by the custodian, returned with a reason, and posted by someone else: Dr expenses and input VAT, Cr 1015 with a PCV number', async () => {
    ok(await call('demo-ap', 'POST', `/v1/petty-cash/vouchers/${v1.id}/submit`));
    expect(await fundOf(fund.id)).toMatchObject({ submittedAmount: '14.500' });
    refused(await call('demo-ap', 'POST', `/v1/petty-cash/vouchers/${v1.id}/post`), /pettycash.post/, 403);
    const returned = ok(await call('demo-finance', 'POST', `/v1/petty-cash/vouchers/${v1.id}/return`, { body: { reason: 'Attach the receipt number' } }));
    expect(returned).toMatchObject({ status: 'DRAFT', reason: 'Attach the receipt number' });
    ok(await call('demo-ap', 'POST', `/v1/petty-cash/vouchers/${v1.id}/submit`));
    // The CFO holds pettycash.post but not the custodian action (deviation 4).
    expect((await call('demo-cfo', 'POST', '/v1/petty-cash/vouchers', { body: voucherBody() })).status).toBe(403);
    v1 = ok(await call('demo-finance', 'POST', `/v1/petty-cash/vouchers/${v1.id}/post`));
    expect(v1).toMatchObject({ status: 'POSTED', number: expect.stringMatching(/^PCV-2026-\d{4}$/), postedByLabel: expect.any(String) });
    expect(await journalOf(v1.journalId)).toEqual(['1015 Cr 14.500', '1050 Dr 0.500', '6020 Dr 10.000', '6040 Dr 4.000']);
    const again = ok(await call('demo-finance', 'POST', `/v1/petty-cash/vouchers/${v1.id}/post`));
    expect(again.journalId).toBe(v1.journalId);
    expect(await fundOf(fund.id)).toMatchObject({ submittedAmount: '0.000', unreplenishedAmount: '14.500', unreplenishedCount: 1 });
  });

  it('refuses a voucher beyond the cash not already spoken for, and a database post by the custodian', async () => {
    await h.conn.db.update(pettyCashFunds).set({ voucherLimit: '500', updatedBy: await userId('demo-finance'), updatedByLabel: 'x' }).where(eq(pettyCashFunds.id, fund.id));
    const balance = (await fundOf(fund.id)).availableAmount as string;
    if (Number(balance) <= 500) {
      refused(await call('demo-ap', 'POST', '/v1/petty-cash/vouchers', { body: voucherBody({ lines: [{ accountCode: '6020', description: 'Big', net: String(Number(balance) + 1), taxCode: 'VAT-OOS' }] }) }), /not already spoken for/);
    }
    await h.conn.db.update(pettyCashFunds).set({ voucherLimit: '50' }).where(eq(pettyCashFunds.id, fund.id));
    const draft = ok(await call('demo-ap', 'POST', '/v1/petty-cash/vouchers', { body: voucherBody({ lines: [{ accountCode: '6020', description: 'Tea', net: '3', taxCode: 'VAT-ZERO' }] }) }), 201);
    ok(await call('demo-ap', 'POST', `/v1/petty-cash/vouchers/${draft.id}/submit`));
    expect(
      await dbError(h.conn.db.update(pettyCashVouchers).set({ status: 'POSTED', number: 'PCV-X', journalId: v1.journalId, postedBy: await userId('demo-ap'), postedByLabel: 'x' }).where(eq(pettyCashVouchers.id, draft.id)))
    ).toMatch(/someone other than its creator and the custodian/);
    const cancelled = ok(await call('demo-ap', 'POST', `/v1/petty-cash/vouchers/${draft.id}/cancel`, { body: { reason: 'Paid personally' } }));
    expect(cancelled).toMatchObject({ status: 'CANCELLED' });
  });
});

describe('replenishment (criterion 3, D-172)', () => {
  let t: Body;
  it('creates one transfer for exactly the posted vouchers not yet replenished', async () => {
    expect((await call('demo-buyer', 'POST', `/v1/petty-cash/funds/${fund.id}/replenish`, { body: { fromAccountId: operating.id, transferDate: '2026-12-12' } })).status).toBe(403);
    const r = ok(await call('demo-ap', 'POST', `/v1/petty-cash/funds/${fund.id}/replenish`, { body: { fromAccountId: operating.id, transferDate: '2026-12-12' } }), 201);
    t = r.transfer;
    expect(t).toMatchObject({ status: 'DRAFT', amount: '14.500', toAccountCode: 'CA-PC', pettyCashFundId: fund.id });
    expect(r.fund.openReplenishment).toMatchObject({ id: t.id, status: 'DRAFT' });
    refused(await call('demo-ap', 'POST', `/v1/petty-cash/funds/${fund.id}/replenish`, { body: { fromAccountId: operating.id, transferDate: '2026-12-12' } }), /already has an open replenishment/);
    expect(ok(await call('demo-auditor', 'GET', `/v1/petty-cash/vouchers/${v1.id}`))).toMatchObject({ replenishmentTransferId: t.id, replenishmentStatus: 'DRAFT' });
  });

  it('refuses to reverse a voucher covered by a live replenishment', async () => {
    refused(await call('demo-finance', 'POST', `/v1/petty-cash/vouchers/${v1.id}/reverse`, { body: { reason: 'Duplicate receipt' } }), /covered by replenishment/);
  });

  it('after release puts the balance back; reversing the transfer makes the vouchers unreplenished again', async () => {
    ok(await call('demo-ap', 'POST', `/v1/bank-transfers/${t.id}/submit`));
    ok(await call('demo-finance', 'POST', `/v1/bank-transfers/${t.id}/approve`, { body: {} }));
    const released = ok(await call('demo-cfo', 'POST', `/v1/bank-transfers/${t.id}/release`));
    expect(await journalOf(released.journalId)).toEqual(['1011 Cr 14.500', '1015 Dr 14.500']);
    expect(await fundOf(fund.id)).toMatchObject({ glBalance: opening, unreplenishedCount: 0, openReplenishment: null });
    ok(await call('demo-finance', 'POST', `/v1/bank-transfers/${t.id}/reverse`, { body: { reason: 'Released from the wrong account' } }));
    expect(await fundOf(fund.id)).toMatchObject({ unreplenishedAmount: '14.500', unreplenishedCount: 1 });
    const again = ok(await call('demo-ap', 'POST', `/v1/petty-cash/funds/${fund.id}/replenish`, { body: { fromAccountId: operating.id, transferDate: '2026-12-12' } }), 201);
    expect(again.transfer.amount).toBe('14.500');
    ok(await call('demo-ap', 'POST', `/v1/bank-transfers/${again.transfer.id}/cancel`, { body: { reason: 'Replenish later' } }));
    expect(await fundOf(fund.id)).toMatchObject({ unreplenishedCount: 1, openReplenishment: null });
  });

  it('is refused by the database when its amount does not equal the vouchers it covers', async () => {
    const [f] = await h.conn.db.select().from(pettyCashFunds).where(eq(pettyCashFunds.id, fund.id));
    const [raw] = await h.conn.db
      .insert(bankTransfers)
      .values({ tenantId: f!.tenantId, companyId: f!.companyId, fromAccountId: operating.id, toAccountId: cash.id, transferDate: '2026-12-12', currency: 'OMR', amount: '20', pettyCashFundId: fund.id, createdBy: await userId('demo-ap'), createdByLabel: 'x' })
      .returning();
    await h.conn.db.update(pettyCashVouchers).set({ replenishmentTransferId: raw!.id }).where(eq(pettyCashVouchers.id, v1.id));
    const [req] = await h.conn.db
      .insert(approvalRequests)
      .values({ tenantId: f!.tenantId, companyId: f!.companyId, documentType: 'bank_transfer', documentId: raw!.id, description: 'test', amount: '20', currency: 'OMR', requestedBy: await userId('demo-ap') })
      .returning();
    expect(await dbError(h.conn.db.update(bankTransfers).set({ status: 'SUBMITTED', approvalRequestId: req!.id }).where(eq(bankTransfers.id, raw!.id)))).toMatch(/must equal the posted vouchers/);
    await h.conn.db.update(bankTransfers).set({ status: 'CANCELLED', reason: 'test' }).where(eq(bankTransfers.id, raw!.id));
  });
});

describe('reversal (criterion 6)', () => {
  it('reverses an unreplenished posted voucher once', async () => {
    const reversed = ok(await call('demo-finance', 'POST', `/v1/petty-cash/vouchers/${v1.id}/reverse`, { body: { reason: 'Duplicate receipt' } }));
    expect(reversed).toMatchObject({ status: 'REVERSED', reversalJournalId: expect.any(String) });
    expect(await journalOf(reversed.reversalJournalId)).toEqual(['1015 Dr 14.500', '1050 Cr 0.500', '6020 Cr 10.000', '6040 Cr 4.000']);
    refused(await call('demo-finance', 'POST', `/v1/petty-cash/vouchers/${v1.id}/reverse`, { body: { reason: 'Again' } }), /only a posted voucher/);
    expect(await fundOf(fund.id)).toMatchObject({ unreplenishedCount: 0 });
  });
});

describe('counts (criterion 4, D-173)', () => {
  it('signs off a count equal to the expected amount with nothing posted', async () => {
    const f = await fundOf(fund.id);
    expect((await call('demo-finance', 'POST', '/v1/petty-cash/counts', { body: { fundId: fund.id, countDate: '2026-12-15', countedAmount: f.glBalance } })).status).toBe(403);
    const c = ok(await call('demo-ap', 'POST', '/v1/petty-cash/counts', { body: { fundId: fund.id, countDate: '2026-12-15', countedAmount: f.glBalance, note: 'Month-end count' } }), 201);
    expect(c).toMatchObject({ status: 'RECORDED', expectedAmount: f.glBalance, difference: '0.000' });
    refused(await call('demo-ap', 'POST', `/v1/petty-cash/counts/${c.id}/sign`), /pettycash.post/, 403);
    const signed = ok(await call('demo-finance', 'POST', `/v1/petty-cash/counts/${c.id}/sign`));
    expect(signed).toMatchObject({ status: 'SIGNED', number: null, journalId: null });
  });

  it('refuses a difference until the difference account is set, then posts it once with a PCD number', async () => {
    const f = await fundOf(fund.id);
    const counted = (Number(f.glBalance) - 1.25).toFixed(3);
    const c = ok(await call('demo-ap', 'POST', '/v1/petty-cash/counts', { body: { fundId: fund.id, countDate: '2026-12-15', countedAmount: counted } }), 201);
    expect(c.difference).toBe('-1.250');
    refused(await call('demo-finance', 'POST', `/v1/petty-cash/counts/${c.id}/sign`), /difference account is not set/);
    expect(await dbError(h.conn.db.update(pettyCashCounts).set({ status: 'SIGNED', signedBy: await userId('demo-finance'), signedByLabel: 'x' }).where(eq(pettyCashCounts.id, c.id)))).toMatch(/difference account set/);
    expect(await dbError(h.conn.db.update(pettyCashCounts).set({ status: 'SIGNED', signedBy: await userId('demo-ap'), signedByLabel: 'x' }).where(eq(pettyCashCounts.id, c.id)))).toMatch(/other than the counter/);
    refused(await call('demo-finance', 'PATCH', '/v1/treasury/settings', { body: { pettyCashDifferenceAccountCode: '1015' } }), /control account/);
    const settings = ok(await call('demo-finance', 'PATCH', '/v1/treasury/settings', { body: { pettyCashDifferenceAccountCode: '6020' } }));
    expect(settings).toMatchObject({ pettyCashDifferenceAccountCode: '6020' });
    const signed = ok(await call('demo-finance', 'POST', `/v1/petty-cash/counts/${c.id}/sign`));
    expect(signed).toMatchObject({ status: 'SIGNED', number: expect.stringMatching(/^PCD-2026-\d{4}$/) });
    expect(await journalOf(signed.journalId)).toEqual(['1015 Cr 1.250', '6020 Dr 1.250']);
    expect(ok(await call('demo-finance', 'POST', `/v1/petty-cash/counts/${c.id}/sign`)).journalId).toBe(signed.journalId);
    refused(await call('demo-finance', 'POST', `/v1/petty-cash/counts/${c.id}/cancel`, { body: { reason: 'Too late' } }), /only a recorded count/);
  });

  it('refuses a sign-off when the expected amount changed since the count', async () => {
    const f = await fundOf(fund.id);
    const c = ok(await call('demo-ap', 'POST', '/v1/petty-cash/counts', { body: { fundId: fund.id, countDate: '2026-12-15', countedAmount: f.glBalance } }), 201);
    const v = ok(await call('demo-ap', 'POST', '/v1/petty-cash/vouchers', { body: voucherBody({ lines: [{ accountCode: '6020', description: 'Water', net: '2', taxCode: 'VAT-ZERO' }] }) }), 201);
    ok(await call('demo-ap', 'POST', `/v1/petty-cash/vouchers/${v.id}/submit`));
    refused(await call('demo-finance', 'POST', `/v1/petty-cash/counts/${c.id}/sign`), /count again/);
    ok(await call('demo-ap', 'POST', `/v1/petty-cash/counts/${c.id}/cancel`, { body: { reason: 'Recount' } }));
    ok(await call('demo-finance', 'POST', `/v1/petty-cash/vouchers/${v.id}/post`));
  });
});

describe('closing, permissions and isolation (criteria 5, 7)', () => {
  it('refuses to close a fund with a balance or open vouchers, and changes the custodian only with none open', async () => {
    const draft = ok(await call('demo-ap', 'POST', '/v1/petty-cash/vouchers', { body: voucherBody({ lines: [{ accountCode: '6020', description: 'Pens', net: '1', taxCode: 'VAT-ZERO' }] }) }), 201);
    refused(await call('demo-finance', 'PATCH', `/v1/petty-cash/funds/${fund.id}`, { body: { custodianId: await userId('demo-finance') } }), /no voucher is open/);
    refused(await call('demo-finance', 'POST', `/v1/petty-cash/funds/${fund.id}/close`, { body: { reason: 'No longer needed' } }), /not posted or cancelled|still holds/);
    expect(await dbError(h.conn.db.update(pettyCashFunds).set({ status: 'CLOSED', updatedBy: await userId('demo-finance') }).where(eq(pettyCashFunds.id, fund.id)))).toMatch(/nothing open and a zero balance/);
    ok(await call('demo-ap', 'POST', `/v1/petty-cash/vouchers/${draft.id}/cancel`, { body: { reason: 'Not needed' } }));
    const changed = ok(await call('demo-finance', 'PATCH', `/v1/petty-cash/funds/${fund.id}`, { body: { custodianId: await userId('demo-finance'), voucherLimit: '40' } }));
    expect(changed).toMatchObject({ custodianLabel: 'Zaid Al-Habsi', voucherLimit: '40.000' });
    ok(await call('demo-finance', 'PATCH', `/v1/petty-cash/funds/${fund.id}`, { body: { custodianId: await userId('demo-ap') } }));
  });

  it('closes a fund once its cash has gone back to the bank by a transfer', async () => {
    const f = await fundOf(fund.id);
    const out = ok(await call('demo-ap', 'POST', '/v1/bank-transfers', { body: { fromAccountId: cash.id, toAccountId: operating.id, transferDate: '2026-12-15', amount: f.glBalance } }), 201);
    ok(await call('demo-ap', 'POST', `/v1/bank-transfers/${out.id}/submit`));
    await h.conn.db.update(memberships).set({ approvalLimit: '5000000' }).where(and(eq(memberships.userId, await userId('demo-finance')), eq(memberships.companyId, cid['HOLD-01']!)));
    ok(await call('demo-finance', 'POST', `/v1/bank-transfers/${out.id}/approve`, { body: {} }));
    ok(await call('demo-cfo', 'POST', `/v1/bank-transfers/${out.id}/release`));
    const closed = ok(await call('demo-finance', 'POST', `/v1/petty-cash/funds/${fund.id}/close`, { body: { reason: 'Fund merged into HQ cash' } }));
    expect(closed).toMatchObject({ status: 'CLOSED', glBalance: '0.000' });
    refused(await call('demo-ap', 'POST', '/v1/petty-cash/vouchers', { body: voucherBody() }), /closed/);
    expect(await dbError(h.conn.db.update(pettyCashFunds).set({ name: 'reopened', updatedBy: await userId('demo-finance') }).where(eq(pettyCashFunds.id, fund.id)))).toMatch(/is closed/);
  });

  it('keeps each company’s funds, vouchers and counts apart', async () => {
    expect(ok(await call('demo-cfo', 'GET', '/v1/petty-cash/funds', { company: 'IND-02' })).data).toEqual([]);
    expect(ok(await call('demo-cfo', 'GET', '/v1/petty-cash/vouchers', { company: 'IND-02' })).data).toEqual([]);
    expect(ok(await call('demo-cfo', 'GET', '/v1/petty-cash/counts', { company: 'IND-02' })).data).toEqual([]);
    expect((await call('demo-cfo', 'GET', `/v1/petty-cash/funds/${fund.id}`, { company: 'IND-02' })).status).toBe(404);
    expect((await call('demo-cfo', 'GET', `/v1/petty-cash/vouchers/${v1.id}`, { company: 'IND-02' })).status).toBe(404);
    expect(ok(await call('demo-auditor', 'GET', '/v1/petty-cash/funds')).data).toHaveLength(1);
    expect((await call('demo-auditor', 'POST', '/v1/petty-cash/funds', { body: {} })).status).toBeGreaterThanOrEqual(400);
  });
});
