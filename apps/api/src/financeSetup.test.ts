import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { withRls, type RlsScope } from './db/rls.ts';
import { auditLog, companies, fiscalPeriods, users } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-16b, d, e, f, g, h: the owner-decision defaults D-31 to D-39 on the server. Tests run in file order on one database;
// the year-end closing of 2026 is last because it closes the year.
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

type Body = Record<string, unknown> & { data?: Record<string, unknown>[]; errors?: { message: string }[]; lines?: Record<string, unknown>[] };
let n = 0;
const call = async (who: string, method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown, company = 'HOLD-01') => {
  const res = await h.app.inject({
    method,
    url,
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid[company]!, ...(method === 'POST' ? { 'idempotency-key': `s-${++n}` } : {}) },
    payload: body as object | undefined
  });
  return { status: res.statusCode, body: res.json() as Body };
};
const messages = (b: Body) => (b.errors ?? []).map(e => e.message).join(' | ') || String(b.detail ?? b.title ?? '');
const journal = (date: string, lines: Record<string, unknown>[], over: Record<string, unknown> = {}) => ({ voucherType: 'GENERAL', voucherDate: date, postingDate: date, reference: 'T', narration: 'Test journal', lines, ...over });
const pair = (amount: string, extra: Record<string, unknown> = {}) => [
  { accountCode: '6020', debit: amount, credit: '0', description: 'Rent', ...extra },
  { accountCode: '2030', debit: '0', credit: amount, description: 'Accrued rent' }
];
const periodStatus = async (code: string) => (await h.conn.db.select().from(fiscalPeriods).where(eq(fiscalPeriods.id, pid[code]!)))[0]!.status;

describe('period control (T-16b, D-31)', () => {
  it('closes in order with POST and APPROVE, and refuses postings into a closed period', async () => {
    expect((await call('demo-finance', 'POST', `/v1/finance/periods/${pid['2026-08']}/close`)).body.errors?.[0]?.message).toMatch(/earlier open periods first \(2026-07\)/);
    const closed = await call('demo-finance', 'POST', `/v1/finance/periods/${pid['2026-07']}/close`);
    expect(closed.status).toBe(200);
    expect(closed.body).toMatchObject({ code: '2026-07', status: 'CLOSED' });
    const post = await call('demo-cfo', 'POST', '/v1/finance/journals', journal('2026-07-15', pair('10.000'), { post: true }));
    expect(post.status).toBe(422);
    expect(messages(post.body)).toMatch(/Period 2026-07 is closed/);
    expect((await call('demo-auditor', 'POST', `/v1/finance/periods/${pid['2026-07']}/reopen`, { reason: 'Late invoice' })).status).toBe(403);
  });

  it('reopens only with a reason and in reverse order, and audits every change', async () => {
    const noReason = await call('demo-finance', 'POST', `/v1/finance/periods/${pid['2026-07']}/reopen`, {});
    expect(noReason.status).toBe(422);
    expect((await call('demo-finance', 'POST', `/v1/finance/periods/${pid['2026-05']}/reopen`, { reason: 'Late invoice' })).body.errors?.[0]?.message).toMatch(/later periods first/);
    const reopened = await call('demo-finance', 'POST', `/v1/finance/periods/${pid['2026-07']}/reopen`, { reason: 'Late supplier invoice' });
    expect(reopened.body).toMatchObject({ status: 'OPEN', statusNote: 'Late supplier invoice' });
    const trail = await h.conn.db.select().from(auditLog).where(and(eq(auditLog.entity, 'fiscal_period'), eq(auditLog.entityId, pid['2026-07']!)));
    expect(trail.map(a => a.action)).toEqual(['CLOSE', 'REOPEN']);
  });

  it('locks closed periods in order (ADMIN), and a locked period never reopens, even directly in the database', async () => {
    expect((await call('demo-finance', 'POST', `/v1/finance/periods/${pid['2025-12']}/lock`)).status).toBe(403);
    expect((await call('demo-cfo', 'POST', `/v1/finance/periods/${pid['2026-01']}/lock`)).body.errors?.[0]?.message).toMatch(/Lock the earlier periods first \(2025-12\)/);
    expect((await call('demo-cfo', 'POST', `/v1/finance/periods/${pid['2025-12']}/lock`)).body).toMatchObject({ status: 'LOCKED' });
    expect((await call('demo-cfo', 'POST', `/v1/finance/periods/${pid['2025-12']}/reopen`, { reason: 'Try' })).body.errors?.[0]?.message).toMatch(/locked .* cannot be reopened/);
    const [u] = await h.conn.db.select().from(users).where(eq(users.subject, 'demo-cfo'));
    const scope: RlsScope = { tenantId: u!.tenantId, userId: u!.id, isTenantAdmin: true, companyIds: [cid['HOLD-01']!], companyId: cid['HOLD-01'] };
    const direct = await withRls(h.conn.db, scope, tx => tx.execute(sql`update fiscal_periods set status = 'OPEN' where id = ${pid['2025-12']!}`)).then(
      () => 'ok',
      e => String((e as { cause?: { message?: string } }).cause?.message ?? e)
    );
    expect(direct).toMatch(/locked and cannot be reopened/);
    expect(await periodStatus('2025-12')).toBe('LOCKED');
  });

  it('adds the next fiscal year as twelve open months, only in sequence', async () => {
    expect((await call('demo-cfo', 'POST', '/v1/finance/fiscal-years', { fiscalYear: 2029 })).body.errors?.[0]?.message).toMatch(/next one is 2027/);
    const fy = await call('demo-cfo', 'POST', '/v1/finance/fiscal-years', { fiscalYear: 2027 });
    expect(fy.status).toBe(201);
    expect(fy.body.data!.map(p => p.code)).toEqual(Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, '0')}`));
    expect(fy.body.data![1]).toMatchObject({ startsOn: '2027-02-01', endsOn: '2027-02-28', status: 'OPEN' });
    expect((await call('demo-cfo', 'POST', '/v1/finance/fiscal-years', { fiscalYear: 2027 })).status).toBe(409);
  });
});

describe('approval before posting (T-16f, D-36)', () => {
  it('lets a poster post alone within their limit only', async () => {
    const over = await call('demo-finance', 'POST', '/v1/finance/journals', journal('2026-12-02', pair('300000.000'), { post: true }));
    expect(over.status).toBe(422);
    expect(messages(over.body)).toMatch(/your posting limit is OMR 250,000.000; save it as a draft, submit it for approval/);
    expect((await call('demo-finance', 'POST', '/v1/finance/journals', journal('2026-12-02', pair('250000.000'), { post: true }))).status).toBe(201);
    expect((await call('demo-cfo', 'POST', '/v1/finance/journals', journal('2026-12-02', pair('300000.000'), { post: true }))).status).toBe(201);
  });

  it('posts an amount above the limit once someone else has approved it (maker-checker)', async () => {
    const draft = await call('demo-finance', 'POST', '/v1/finance/journals', journal('2026-12-03', pair('300000.000')));
    const id = draft.body.id as string;
    const submitted = await call('demo-finance', 'POST', `/v1/finance/journals/${id}/submit`);
    expect(submitted.status).toBe(200);
    expect(submitted.body.status).toBe('SUBMITTED');
    const requestId = submitted.body.approvalRequestId as string;
    expect((await call('demo-finance', 'POST', `/v1/finance/journals/${id}/submit`)).status).toBe(422);
    expect((await call('demo-finance', 'POST', `/v1/finance/journals/${id}/post`)).status).toBe(422);
    expect((await call('demo-finance', 'POST', `/v1/approvals/${requestId}/approve`, {})).status).toBe(403);
    expect((await call('demo-coo', 'POST', `/v1/approvals/${requestId}/approve`, {})).status).toBe(200);
    const posted = await call('demo-finance', 'POST', `/v1/finance/journals/${id}/post`);
    expect(posted.status).toBe(200);
    expect(posted.body.status).toBe('POSTED');
  });
  it('never lets the journal\'s creator approve it, even when a colleague submitted it', async () => {
    // The COO may create and approve but not post; the finance manager posts but is over their limit, so they submit.
    const draft = await call('demo-coo', 'POST', '/v1/finance/journals', journal('2026-12-04', pair('300000.000')));
    expect(draft.status).toBe(201);
    const id = draft.body.id as string;
    const submitted = await call('demo-finance', 'POST', `/v1/finance/journals/${id}/submit`);
    expect(submitted.status).toBe(200);
    const own = await call('demo-coo', 'POST', `/v1/approvals/${submitted.body.approvalRequestId}/approve`, {});
    expect(own.status).toBe(403);
    expect(own.body.code).toBe('self_approval');
    expect((await call('demo-finance', 'POST', `/v1/finance/journals/${id}/post`)).status).toBe(422);
    expect((await call('demo-cfo', 'POST', `/v1/approvals/${submitted.body.approvalRequestId}/approve`, {})).status).toBe(200);
    expect((await call('demo-finance', 'POST', `/v1/finance/journals/${id}/post`)).status).toBe(200);
  });
});

describe('exchange rates, foreign-currency accounts and revaluation (T-16d, T-16e, T-16h)', () => {
  let bankId = '';

  it('keeps one manual rate per currency per day, set by finance only', async () => {
    const inForce = await call('demo-auditor', 'GET', '/v1/finance/exchange-rates?on=2026-12-15');
    expect(inForce.body.data!.find(r => r.currency === 'USD')).toMatchObject({ rate: '0.38450000', rateDate: '2026-01-01' });
    expect((await call('demo-auditor', 'POST', '/v1/finance/exchange-rates', { currency: 'USD', rateDate: '2026-11-30', rate: '0.386' })).status).toBe(403);
    expect(messages((await call('demo-finance', 'POST', '/v1/finance/exchange-rates', { currency: 'OMR', rateDate: '2026-11-30', rate: '1' })).body)).toMatch(/base currency/);
    expect((await call('demo-finance', 'POST', '/v1/finance/exchange-rates', { currency: 'USD', rateDate: '2026-11-30', rate: '0.123456789' })).status).toBe(422);
    expect((await call('demo-finance', 'POST', '/v1/finance/exchange-rates', { currency: 'usd', rateDate: '2026-11-30', rate: '0.386' })).body).toMatchObject({ currency: 'USD', rate: '0.38600000' });
    const replaced = await call('demo-finance', 'POST', '/v1/finance/exchange-rates', { currency: 'USD', rateDate: '2026-11-30', rate: '0.3855' });
    expect(replaced.body.rate).toBe('0.38550000');
    expect((await call('demo-auditor', 'GET', '/v1/finance/exchange-rates?currency=USD')).body.data!.map(r => r.rateDate)).toEqual(['2026-11-30', '2026-01-01']);
  });

  it('adds a USD bank account under 1010 (it takes the parent class) and refuses bad accounts', async () => {
    const created = await call('demo-cfo', 'POST', '/v1/finance/accounts', { code: '1016', name: 'Bank Muscat USD Account', parentCode: '1010', currency: 'USD', isReconcilable: true });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ code: '1016', accountClass: 'ASSET', parentCode: '1010', currency: 'USD', isPostable: true, balance: '0.000' });
    bankId = created.body.id as string;
    expect((await call('demo-finance', 'POST', '/v1/finance/accounts', { code: '1017', name: 'x', parentCode: '1010' })).status).toBe(403);
    expect(messages((await call('demo-cfo', 'POST', '/v1/finance/accounts', { code: '10111', name: 'Sub of a used account', parentCode: '1011' })).body)).toMatch(/already has postings/);
    expect(messages((await call('demo-cfo', 'POST', '/v1/finance/accounts', { code: '1018', name: 'Wrong class', parentCode: '1010', accountClass: 'EXPENSE' })).body)).toMatch(/takes its parent's class/);
    expect(messages((await call('demo-cfo', 'POST', '/v1/finance/accounts', { code: '1016', name: 'Again', parentCode: '1010' })).body)).toMatch(/already exists/);
    expect(messages((await call('demo-cfo', 'POST', '/v1/finance/accounts', { code: 'AB1', name: 'Letters', parentCode: '1010' })).body)).toMatch(/3 to 10 digits/);
  });

  it('posts USD lines at the rate in force on the posting date and keeps the account in its currency', async () => {
    const usd = await call(
      'demo-cfo',
      'POST',
      '/v1/finance/journals',
      journal(
        '2026-11-10',
        [
          { accountCode: '1016', debit: '1000.00', credit: '0', currency: 'USD', description: 'USD receipt' },
          { accountCode: '4010', debit: '0', credit: '384.500', description: 'Revenue' }
        ],
        { post: true }
      )
    );
    expect(usd.status).toBe(201);
    expect(usd.body.lines![0]).toMatchObject({ currency: 'USD', rate: '0.38450000', debit: '1000.000', baseDebit: '384.500' });
    const wrong = await call('demo-cfo', 'POST', '/v1/finance/journals', journal('2026-11-10', [{ accountCode: '1016', debit: '5', credit: '0' }, { accountCode: '4010', debit: '0', credit: '5' }], { post: true }));
    expect(messages(wrong.body)).toMatch(/1016 Bank Muscat USD Account is kept in USD/);
  });

  it('revalues at the closing rate, reverses on the first day of the next period, and only once', async () => {
    const res = await call('demo-finance', 'POST', '/v1/finance/fx-revaluation', { periodId: pid['2026-11'] });
    expect(res.status).toBe(200);
    const reval = res.body.revaluation as Body & { number: string };
    expect(reval).toMatchObject({ voucherType: 'FX_REVALUATION', postingDate: '2026-11-30', reference: 'FXR-2026-11', totalDebit: '1.000' });
    // 1,000.00 USD at 0.3855 = 385.500 OMR against 384.500 carried: a gain of 1.000.
    expect(reval.lines!.map(l => [l.accountCode, l.currency, l.debit, l.credit])).toEqual([
      ['1016', 'OMR', '1.000', '0.000'],
      ['6050', 'OMR', '0.000', '1.000']
    ]);
    expect(res.body.reversal).toMatchObject({ postingDate: '2026-12-01', reversalOf: reval.id, totalDebit: '1.000' });
    expect((await call('demo-finance', 'POST', '/v1/finance/fx-revaluation', { periodId: pid['2026-11'] })).status).toBe(409);
    expect((await call('demo-auditor', 'POST', '/v1/finance/fx-revaluation', { periodId: pid['2026-12'] })).status).toBe(403);
  });

  it('does not deactivate an account with a balance', async () => {
    expect(messages((await call('demo-cfo', 'PATCH', `/v1/finance/accounts/${bankId}`, { isActive: false })).body)).toMatch(/has a balance/);
    expect((await call('demo-cfo', 'PATCH', `/v1/finance/accounts/${bankId}`, { name: 'Bank Muscat USD Current Account' })).body).toMatchObject({ name: 'Bank Muscat USD Current Account' });
  });
});

describe('VAT codes, dimensions, intercompany and settings (T-16d, T-16e, T-16h)', () => {
  it('holds the Oman VAT codes from 16 April 2021 and versions a rate change', async () => {
    const codes = await call('demo-auditor', 'GET', '/v1/finance/tax-codes?on=2026-12-15');
    expect(codes.body.data!.map(c => c.code)).toEqual(['VAT-EXEMPT', 'VAT-OOS', 'VAT-RC', 'VAT-STD', 'VAT-ZERO']);
    expect(codes.body.data!.find(c => c.code === 'VAT-STD')).toMatchObject({ rate: '5.0000', treatment: 'STANDARD', outputAccountCode: '2020', inputAccountCode: '1050', effectiveFrom: '2021-04-16' });
    expect((await call('demo-finance', 'POST', '/v1/finance/tax-codes', { code: 'VAT-STD', name: 'x', treatment: 'STANDARD', rate: '6', effectiveFrom: '2027-01-01' })).status).toBe(403);
    expect(messages((await call('demo-cfo', 'POST', '/v1/finance/tax-codes', { code: 'VAT-NEW', name: 'x', treatment: 'STANDARD', rate: '5', effectiveFrom: '2027-01-01' })).body)).toMatch(/needs an output and an input VAT account/);
    const v2 = await call('demo-cfo', 'POST', '/v1/finance/tax-codes', { code: 'VAT-STD', name: 'Standard rated (test rate)', treatment: 'STANDARD', rate: '6', outputAccountCode: '2020', inputAccountCode: '1050', effectiveFrom: '2027-01-01' });
    expect(v2.status).toBe(201);
    const all = await call('demo-auditor', 'GET', '/v1/finance/tax-codes');
    expect(all.body.data!.filter(c => c.code === 'VAT-STD').map(c => [c.effectiveFrom, c.effectiveTo, c.rate])).toEqual([
      ['2021-04-16', '2026-12-31', '5.0000'],
      ['2027-01-01', null, '6.0000']
    ]);
  });

  it('tags lines with active cost and profit centres of the company', async () => {
    expect((await call('demo-auditor', 'GET', '/v1/finance/dimensions?kind=COST_CENTER')).body.data!.map(d => d.code)).toEqual(['CC-ADM', 'CC-FIN', 'CC-OPS']);
    const it = await call('demo-cfo', 'POST', '/v1/finance/dimensions', { kind: 'COST_CENTER', code: 'CC-IT', name: 'Information technology' });
    expect(it.status).toBe(201);
    const posted = await call('demo-cfo', 'POST', '/v1/finance/journals', journal('2026-12-04', pair('40.000', { costCenter: 'CC-IT', profitCenter: 'PC-SOH' }), { post: true }));
    expect(posted.body.lines![0]).toMatchObject({ costCenter: 'CC-IT', profitCenter: 'PC-SOH', counterparty: null });
    expect(messages((await call('demo-cfo', 'POST', '/v1/finance/journals', journal('2026-12-04', pair('1.000', { costCenter: 'PC-SOH' })))).body)).toMatch(/cost centre PC-SOH does not exist/);
    await call('demo-cfo', 'PATCH', `/v1/finance/dimensions/${it.body.id}`, { isActive: false });
    expect(messages((await call('demo-cfo', 'POST', '/v1/finance/journals', journal('2026-12-04', pair('1.000', { costCenter: 'CC-IT' })))).body)).toMatch(/CC-IT does not exist or is inactive/);
  });

  it('reports balances per intercompany counterparty, and a company is never its own counterparty', async () => {
    const lines = [
      { accountCode: '1040', debit: '75.000', credit: '0', counterparty: 'IND-02', description: 'Recharge to IND-02' },
      { accountCode: '4030', debit: '0', credit: '75.000', description: 'Management fee' }
    ];
    expect((await call('demo-cfo', 'POST', '/v1/finance/journals', journal('2026-12-05', lines, { post: true }))).status).toBe(201);
    const ic = await call('demo-auditor', 'GET', '/v1/finance/intercompany');
    expect(ic.body.data).toEqual([{ counterpartyCode: 'IND-02', counterpartyName: expect.any(String), lines: 1, debit: '75.000', credit: '0.000', balance: '75.000' }]);
    const self = [{ ...lines[0]!, counterparty: 'HOLD-01' }, lines[1]!];
    expect(messages((await call('demo-cfo', 'POST', '/v1/finance/journals', journal('2026-12-05', self))).body)).toMatch(/cannot be its own intercompany counterparty/);
  });

  it('keeps the system accounts in the settings, with the right kinds', async () => {
    expect((await call('demo-auditor', 'GET', '/v1/finance/settings')).body).toEqual({ retainedEarningsAccountCode: '3020', fxGainLossAccountCode: '6050' });
    expect(messages((await call('demo-cfo', 'PATCH', '/v1/finance/settings', { retainedEarningsAccountCode: '4010', fxGainLossAccountCode: '6050' })).body)).toMatch(/retained earnings account must be an active equity posting account/);
  });
});

describe('recurring journals (T-16g, D-39)', () => {
  it('creates the due drafts once, keeping the day of month, and never posts them', async () => {
    const bad = await call('demo-finance', 'POST', '/v1/finance/recurring-journals', { name: 'Bad', narration: 'x', voucherType: 'ACCRUAL', frequency: 'MONTHLY', startDate: '2026-10-31', lines: [pair('10.000')[0], { ...pair('9.000')[1] }] });
    expect(messages(bad.body)).toMatch(/not balanced/);
    const t = await call('demo-finance', 'POST', '/v1/finance/recurring-journals', { name: 'Office rent', narration: 'Monthly office rent accrual', voucherType: 'ACCRUAL', frequency: 'MONTHLY', startDate: '2026-10-31', lines: pair('1500.000') });
    expect(t.status).toBe(201);
    expect(t.body).toMatchObject({ dayOfMonth: 31, nextRunDate: '2026-10-31', isActive: true });
    const run = await call('demo-finance', 'POST', '/v1/finance/recurring-journals/run', { asOf: '2026-12-15' });
    expect(run.status).toBe(200);
    expect((run.body.created as { postingDate: string }[]).map(c => c.postingDate)).toEqual(['2026-10-31', '2026-11-30']);
    const again = await call('demo-finance', 'POST', '/v1/finance/recurring-journals/run', { asOf: '2026-12-15' });
    expect(again.body.created).toEqual([]);
    const list = await call('demo-auditor', 'GET', '/v1/finance/recurring-journals');
    expect(list.body.data![0]).toMatchObject({ nextRunDate: '2026-12-31' });
    const first = await call('demo-auditor', 'GET', `/v1/finance/journals/${(run.body.created as { journalId: string }[])[0]!.journalId}`);
    expect(first.body).toMatchObject({ status: 'DRAFT', voucherType: 'ACCRUAL', narration: 'Monthly office rent accrual (2026-10-31)' });
  });
});

describe('row-level security on the finance configuration', () => {
  const scope = async (subject: string, company: string): Promise<RlsScope> => {
    const [u] = await h.conn.db.select().from(users).where(eq(users.subject, subject));
    return { tenantId: u!.tenantId, userId: u!.id, isTenantAdmin: u!.isTenantAdmin, companyIds: [cid['HOLD-01']!, cid['IND-02']!], companyId: cid[company] };
  };
  const run = (s: RlsScope, statement: string) =>
    withRls(h.conn.db, s, async tx => ((await tx.execute(sql.raw(statement))) as unknown as { rows: { n?: number }[] }).rows).then(
      rows => rows,
      e => String((e as { cause?: { message?: string } }).cause?.message ?? e)
    );

  it('shows each table only inside its company, and never lets request handlers delete or rewrite reference data', async () => {
    for (const table of ['finance_dimensions', 'finance_settings', 'exchange_rates', 'tax_codes', 'recurring_journals']) {
      expect(await run(await scope('demo-finance', 'HOLD-01'), `select count(*)::int as n from ${table}`)).toEqual([{ n: expect.any(Number) }]);
      expect(((await run(await scope('demo-finance', 'IND-02'), `select count(*)::int as n from ${table}`)) as { n: number }[])[0]!.n).toBe(0);
      expect(await run(await scope('demo-finance', 'HOLD-01'), `delete from ${table}`)).toMatch(/permission denied/);
    }
    const s = await scope('demo-finance', 'HOLD-01');
    expect(await run(s, `update tax_codes set rate = 99`)).toMatch(/permission denied/);
    expect(await run(s, `update exchange_rates set rate_date = '2020-01-01'`)).toMatch(/permission denied/);
    expect(await run(s, `update fiscal_periods set starts_on = '2020-01-01'`)).toMatch(/permission denied/);
    expect(await run(s, `update gl_accounts set account_class = 'EXPENSE'`)).toMatch(/permission denied/);
  });
});

describe('year-end closing (T-16b, D-32)', () => {
  it('needs periods 1 to 11 closed and period 12 open', async () => {
    expect(messages((await call('demo-cfo', 'POST', '/v1/finance/fiscal-years/2026/close')).body)).toMatch(/still open: 2026-07, 2026-08, 2026-09, 2026-10, 2026-11/);
    expect((await call('demo-finance', 'POST', '/v1/finance/fiscal-years/2026/close')).status).toBe(403);
  });

  it('moves the result of the year to retained earnings, leaves revenue and expenses at zero and closes December', async () => {
    for (const p of ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11']) expect((await call('demo-finance', 'POST', `/v1/finance/periods/${pid[p]}/close`)).status).toBe(200);
    const before = await call('demo-auditor', 'GET', '/v1/finance/statements?fiscalYear=2026');
    const netIncome = (before.body.totals as { netIncome: string }).netIncome;
    const res = await call('demo-cfo', 'POST', '/v1/finance/fiscal-years/2026/close');
    expect(res.status).toBe(200);
    expect(res.body.journal).toMatchObject({ voucherType: 'YEAR_END', postingDate: '2026-12-31', status: 'POSTED', reference: 'YEAR-END-2026' });
    expect(res.body.period).toMatchObject({ code: '2026-12', status: 'CLOSED' });
    const re = (res.body.journal as Body).lines!.find(l => l.accountCode === '3020')!;
    expect(netIncome.startsWith('-') ? re.debit : re.credit).toBe(netIncome.replace('-', ''));
    const chart = await call('demo-auditor', 'GET', '/v1/finance/accounts?fiscalYear=2026');
    for (const a of chart.body.data!.filter(x => x.accountClass === 'REVENUE' || x.accountClass === 'EXPENSE')) expect({ code: a.code, balance: a.balance }).toEqual({ code: a.code, balance: '0.000' });
    const after = await call('demo-auditor', 'GET', '/v1/finance/statements?fiscalYear=2026');
    expect((after.body.totals as { isBalanceSheetBalanced: boolean }).isBalanceSheetBalanced).toBe(true);
  });

  it('closes a year only once unless its closing journal is reversed', async () => {
    expect((await call('demo-finance', 'POST', `/v1/finance/periods/${pid['2026-12']}/reopen`, { reason: 'Audit adjustment' })).status).toBe(200);
    const again = await call('demo-cfo', 'POST', '/v1/finance/fiscal-years/2026/close');
    expect(again.status).toBe(409);
    expect(messages(again.body)).toMatch(/already has a year-end closing journal/);
  });
});
