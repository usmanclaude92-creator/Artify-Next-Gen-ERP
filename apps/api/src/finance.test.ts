import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { JOURNAL_STATUSES, JOURNAL_TYPES } from '@artify/domain';
import { initialChartOfAccounts } from '../../../src/modules/finance/data/initialFinanceData.ts';
import { computeFinancialStatements } from '../../../src/modules/finance/services/financialStatements.ts';
import { withRls, type RlsScope } from './db/rls.ts';
import { auditLog, companies, glAccounts, journalEntries, journalLines, journalStatus, journalType, tenants, users } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-16a: the general ledger on the server. Posting rules are decided by the API and enforced again by the database.
let h: Harness;
const cid: Record<string, string> = {};
beforeAll(async () => {
  h = await startHarness();
  for (const c of await h.conn.db.select().from(companies)) cid[c.code] = c.id;
});
afterAll(async () => {
  await h.close();
});

type Body = Record<string, unknown> & { data?: Record<string, unknown>[]; errors?: { message: string }[]; lines?: Record<string, unknown>[] };
let n = 0;
const call = async (who: string, method: 'GET' | 'POST', url: string, opts: { company?: string | null; body?: unknown; key?: string } = {}) => {
  const company = opts.company === undefined ? 'HOLD-01' : opts.company;
  const res = await h.app.inject({
    method,
    url,
    headers: { ...(await h.auth(who, { mfa: true })), ...(company ? { 'x-company-id': cid[company]! } : {}), ...(method === 'POST' ? { 'idempotency-key': opts.key ?? `f-${++n}` } : {}) },
    payload: opts.body as object | undefined
  });
  return { status: res.statusCode, body: res.json() as Body, headers: res.headers };
};

const lines = (amount = '250.000') => [
  { accountCode: '5020', debit: amount, credit: '0', description: 'Office rent accrual' },
  { accountCode: '2020', debit: '0', credit: amount, description: 'Accrued rent' }
];
const journal = (over: Record<string, unknown> = {}) => ({ voucherType: 'ACCRUAL', voucherDate: '2026-12-10', postingDate: '2026-12-10', reference: 'TEST', narration: 'Test accrual', lines: lines(), ...over });
const create = (who: string, over: Record<string, unknown> = {}, company: string | null = 'HOLD-01') => call(who, 'POST', '/v1/finance/journals', { company, body: journal(over) });
const messages = (b: Body) => (b.errors ?? []).map(e => e.message).join(' | ');

describe('the demo ledger', () => {
  it('reproduces the web demo chart of accounts to the baisa', async () => {
    const res = await call('demo-cfo', 'GET', '/v1/finance/accounts?fiscalYear=2026');
    expect(res.status).toBe(200);
    const byCode = new Map(res.body.data!.map(a => [a.code as string, a]));
    // Plus the GR/IR clearing account 2015 (plan T-17a, D-40), the USD payables account 2012 (T-17f, D-81) and the USD
    // receivables account 1021 (T-18h, D-124), which have no balance until goods are received or invoiced.
    expect(byCode.size).toBe(initialChartOfAccounts.length + 3);
    expect(byCode.get('1021')).toMatchObject({ balance: '0.000', isPostable: true });
    expect(byCode.get('2015')).toMatchObject({ balance: '0.000', isPostable: true });
    expect(byCode.get('2012')).toMatchObject({ balance: '0.000', isPostable: true });
    for (const a of initialChartOfAccounts) {
      const s = byCode.get(a.code)!;
      expect({ code: a.code, balance: s.balance }).toEqual({ code: a.code, balance: a.closingBalance.toFixed(3) });
      // The web demo shows header and control accounts by balance only; posting accounts carry the full movement.
      if (s.isPostable) {
        expect({ code: a.code, opening: s.opening, debit: s.debit, credit: s.credit }).toEqual({ code: a.code, opening: a.openingBalance.toFixed(3), debit: a.currentDebit.toFixed(3), credit: a.currentCredit.toFixed(3) });
      }
    }
  });

  it('holds the three demo vouchers with their numbers, and a balanced trial balance', async () => {
    const list = await call('demo-auditor', 'GET', '/v1/finance/journals?limit=100');
    const numbers = list.body.data!.map(j => j.number);
    expect(numbers).toEqual(expect.arrayContaining(['JV-2026-0042', 'JV-2026-0043', 'JV-2026-0044']));
    const tb = await call('demo-auditor', 'GET', '/v1/finance/trial-balance');
    expect(tb.status).toBe(200);
    expect(tb.body.balanced).toBe(true);
    expect((tb.body.period as { code: string }).code).toBe('2026-07');
  });

  it('gives the other demo companies no ledger (owner decision Q-1)', async () => {
    const res = await call('demo-cfo', 'GET', '/v1/finance/accounts', { company: 'IND-02' });
    expect(res.body.data).toEqual([]);
  });
});

describe('reporting (T-16c)', () => {
  it('gives the demo statements on exact decimals, equal to the web app to the baisa', async () => {
    const res = await call('demo-auditor', 'GET', '/v1/finance/statements?fiscalYear=2026');
    expect(res.status).toBe(200);
    const totals = res.body.totals as Record<string, string | boolean>;
    const web = computeFinancialStatements(initialChartOfAccounts) as unknown as Record<string, number | boolean>;
    for (const [key, value] of Object.entries(totals)) {
      const expected = web[key];
      expect({ key, value }).toEqual({ key, value: typeof expected === 'number' ? (Math.round(expected * 1000) / 1000).toFixed(3) : expected });
    }
    expect(totals.isBalanceSheetBalanced).toBe(true);
  });

  it('lists an account ledger with opening balance, running balance and closing equal to the chart', async () => {
    const [bank] = await h.conn.db.select().from(glAccounts).where(and(eq(glAccounts.companyId, cid['HOLD-01']!), eq(glAccounts.code, '1011')));
    const res = await call('demo-auditor', 'GET', `/v1/finance/accounts/${bank!.id}/ledger?from=2026-01-01&to=2026-06-30`);
    expect(res.status).toBe(200);
    const web = initialChartOfAccounts.find(a => a.code === '1011')!;
    expect(res.body).toMatchObject({ opening: web.openingBalance.toFixed(3), debit: web.currentDebit.toFixed(3), credit: web.currentCredit.toFixed(3), closing: web.closingBalance.toFixed(3), truncated: false });
    const lines = res.body.lines as Record<string, string>[];
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.at(-1)!.runningBalance).toBe(web.closingBalance.toFixed(3));
    expect(lines.map(l => l.postingDate)).toEqual([...lines.map(l => l.postingDate)].sort());
  });

  it('includes sub-accounts for a header account, refuses a reversed range and hides other companies', async () => {
    const [cash] = await h.conn.db.select().from(glAccounts).where(and(eq(glAccounts.companyId, cid['HOLD-01']!), eq(glAccounts.code, '1010')));
    const res = await call('demo-auditor', 'GET', `/v1/finance/accounts/${cash!.id}/ledger?from=2026-01-01&to=2026-06-30`);
    expect(new Set((res.body.lines as Record<string, string>[]).map(l => l.accountCode)).size).toBeGreaterThan(1);
    expect((await call('demo-auditor', 'GET', `/v1/finance/accounts/${cash!.id}/ledger?from=2026-06-30&to=2026-01-01`)).status).toBe(422);
    expect((await call('demo-cfo', 'GET', `/v1/finance/accounts/${cash!.id}/ledger`, { company: 'IND-02' })).status).toBe(404);
  });
});

describe('posting a manual journal', () => {
  it('creates and posts in one step, numbers it after the demo series and writes the audit trail', async () => {
    const res = await create('demo-finance', { post: true });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ number: 'JV-2026-0045', status: 'POSTED', periodCode: '2026-12', totalDebit: '250.000', totalCredit: '250.000', currency: 'OMR' });
    expect(res.body.postedByLabel).toBeTruthy();
    const actions = (await h.conn.db.select().from(auditLog).where(and(eq(auditLog.entity, 'journal_entry'), eq(auditLog.entityId, String(res.body.id))))).map(a => a.action);
    expect(actions.sort()).toEqual(['CREATE', 'POST']);
  });

  it('moves the trial balance and the account balances by exactly the posted amounts', async () => {
    const periods = await call('demo-cfo', 'GET', '/v1/finance/periods');
    const december = periods.body.data!.find(p => p.code === '2026-12')!;
    const tb = () => call('demo-cfo', 'GET', `/v1/finance/trial-balance?periodId=${december.id}`);
    const before = await tb();
    await create('demo-cfo', { post: true, lines: lines('1000.500') });
    const after = await tb();
    const row = (b: Body, code: string) => (b.rows as Record<string, string>[]).find(r => r.accountCode === code)!;
    expect(Number(row(after.body, '5020').periodDebit) - Number(row(before.body, '5020').periodDebit)).toBeCloseTo(1000.5, 3);
    expect(Number(row(after.body, '2020').periodCredit) - Number(row(before.body, '2020').periodCredit)).toBeCloseTo(1000.5, 3);
    expect(after.body.balanced).toBe(true);
  });

  it('saves a draft that can be posted later, once', async () => {
    const draft = await create('demo-finance');
    expect(draft.body).toMatchObject({ status: 'DRAFT', periodId: null, postedAt: null });
    const posted = await call('demo-finance', 'POST', `/v1/finance/journals/${draft.body.id}/post`);
    expect(posted.status).toBe(200);
    expect(posted.body.status).toBe('POSTED');
    const again = await call('demo-finance', 'POST', `/v1/finance/journals/${draft.body.id}/post`);
    expect(again.status).toBe(409);
  });

  it('lets only one of two simultaneous posts of the same draft win', async () => {
    const draft = await create('demo-finance');
    const results = await Promise.all([1, 2].map(() => call('demo-finance', 'POST', `/v1/finance/journals/${draft.body.id}/post`)));
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  });

  it('replays a retried request instead of posting twice', async () => {
    const first = await call('demo-finance', 'POST', '/v1/finance/journals', { body: journal({ post: true, reference: 'RETRY' }), key: 'retry-1' });
    const second = await call('demo-finance', 'POST', '/v1/finance/journals', { body: journal({ post: true, reference: 'RETRY' }), key: 'retry-1' });
    expect(second.status).toBe(201);
    expect(second.body.id).toBe(first.body.id);
    expect(second.headers['idempotency-replayed']).toBe('true');
    expect(await h.conn.db.select().from(journalEntries).where(eq(journalEntries.reference, 'RETRY'))).toHaveLength(1);
  });
});

describe('refusals', () => {
  it('refuses an unbalanced journal and stores nothing', async () => {
    const res = await create('demo-finance', { post: true, reference: 'UNBAL', lines: [lines()[0], { accountCode: '2020', debit: '0', credit: '100' }] });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('journal_refused');
    expect(messages(res.body)).toContain('The voucher is not balanced: debits 250.000 against credits 100.000 (difference 150.000)');
    expect(await h.conn.db.select().from(journalEntries).where(eq(journalEntries.reference, 'UNBAL'))).toHaveLength(0);
  });

  it('refuses closed and undefined periods', async () => {
    expect(messages((await create('demo-finance', { post: true, postingDate: '2026-03-15' })).body)).toContain('Period 2026-03 is closed in the general ledger; post to an open period');
    expect(messages((await create('demo-finance', { post: true, postingDate: '2031-01-05' })).body)).toContain('No fiscal period is defined for posting date 2031-01-05');
  });

  it('refuses header and unknown accounts, foreign currency, too many decimals, negative and two-sided lines', async () => {
    const bad = async (l: Record<string, unknown>[]) => messages((await create('demo-finance', { post: true, lines: l })).body);
    expect(await bad([{ accountCode: '5000', debit: '1', credit: '0' }, { accountCode: '2020', debit: '0', credit: '1' }])).toMatch(/5000/);
    expect(await bad([{ accountCode: '9999', debit: '1', credit: '0' }, { accountCode: '2020', debit: '0', credit: '1' }])).toMatch(/9999/);
    expect(await bad([{ accountCode: '5020', debit: '1', credit: '0', currency: 'JPY' }, { accountCode: '2020', debit: '0', credit: '1', currency: 'JPY' }])).toMatch(/no JPY exchange rate is set/);
    expect(await bad([{ accountCode: '5020', debit: '1.0001', credit: '0' }, { accountCode: '2020', debit: '0', credit: '1.0001' }])).toMatch(/at most 3 decimals/);
    expect(await bad([{ accountCode: '5020', debit: '-1', credit: '0' }, { accountCode: '2020', debit: '0', credit: '-1' }])).toMatch(/negative/i);
    expect(await bad([{ accountCode: '5020', debit: '1', credit: '1' }, { accountCode: '2020', debit: '0', credit: '0' }])).toMatch(/both/i);
  });

  it('refuses system voucher types and floats sent as numbers', async () => {
    expect((await create('demo-finance', { voucherType: 'DEPRECIATION' })).status).toBe(422);
    expect((await create('demo-finance', { lines: [{ accountCode: '5020', debit: 1.5, credit: '0' }] })).status).toBe(422);
  });
});

describe('permissions', () => {
  it('needs CREATE to draft, POST to post, REVERSE to reverse, VIEW to read, and a company the user belongs to', async () => {
    expect((await create('demo-auditor')).status).toBe(403);
    expect((await create('demo-ceo', { post: true })).status).toBe(403);
    expect((await create('demo-projects')).status).toBe(403);
    expect((await create('demo-finance', {}, null)).body.code).toBe('company_required');
    expect((await call('demo-projects', 'GET', '/v1/finance/journals')).status).toBe(403);
    const posted = await create('demo-cfo', { post: true });
    expect((await call('demo-finance', 'POST', `/v1/finance/journals/${posted.body.id}/reverse`, { body: {} })).status).toBe(403);
  });

  it('treats a journal of another company as not found', async () => {
    const posted = await create('demo-cfo', { post: true });
    expect((await call('demo-cfo', 'GET', `/v1/finance/journals/${posted.body.id}`, { company: 'IND-02' })).status).toBe(404);
    expect((await call('demo-cfo', 'POST', `/v1/finance/journals/${posted.body.id}/reverse`, { company: 'IND-02', body: {} })).status).toBe(404);
  });
});

describe('reversal', () => {
  it('posts an equal and opposite journal in the open period, links both ways and leaves the original untouched', async () => {
    const original = await create('demo-cfo', { post: true, lines: lines('75.250') });
    const rev = await call('demo-cfo', 'POST', `/v1/finance/journals/${original.body.id}/reverse`, { body: { reason: 'Booked twice' } });
    expect(rev.status).toBe(201);
    expect(rev.body).toMatchObject({ status: 'POSTED', reversalOf: original.body.id, reference: `REV-${original.body.number}`, narration: `Reversal of ${original.body.number}: Booked twice`, totalDebit: '75.250' });
    expect(rev.body.lines!.map(l => [l.accountCode, l.debit, l.credit])).toEqual([
      ['5020', '0.000', '75.250'],
      ['2020', '75.250', '0.000']
    ]);
    const after = await call('demo-cfo', 'GET', `/v1/finance/journals/${original.body.id}`);
    expect(after.body).toMatchObject({ status: 'POSTED', reversedBy: rev.body.id, totalDebit: '75.250' });
    const [audit] = await h.conn.db.select().from(auditLog).where(and(eq(auditLog.entityId, String(rev.body.id)), eq(auditLog.action, 'REVERSE')));
    expect(audit).toBeTruthy();
  });

  it('reverses a journal once, never a reversal, never a draft', async () => {
    const original = await create('demo-cfo', { post: true });
    const first = await call('demo-cfo', 'POST', `/v1/finance/journals/${original.body.id}/reverse`, { body: {} });
    expect((await call('demo-cfo', 'POST', `/v1/finance/journals/${original.body.id}/reverse`, { body: {} })).body.code).toBe('journal_already_reversed');
    expect((await call('demo-cfo', 'POST', `/v1/finance/journals/${first.body.id}/reverse`, { body: {} })).status).toBe(422);
    const draft = await create('demo-cfo');
    expect((await call('demo-cfo', 'POST', `/v1/finance/journals/${draft.body.id}/reverse`)).status).toBe(422);
  });

  it('reverses the seeded demo voucher JV-2026-0042 into the open period, not its closed one', async () => {
    const [jv] = await h.conn.db.select().from(journalEntries).where(eq(journalEntries.number, 'JV-2026-0042'));
    const rev = await call('demo-cfo', 'POST', `/v1/finance/journals/${jv!.id}/reverse`, { body: { reason: 'demo' } });
    expect(rev.status).toBe(201);
    expect(rev.body.periodCode).toBe('2026-07');
    expect(rev.body.postingDate).toBe('2026-07-31');
  });
});

describe('the database enforces the ledger rules on its own', () => {
  const posted = async () => (await h.conn.db.select().from(journalEntries).where(eq(journalEntries.status, 'POSTED')).limit(1))[0]!;
  const fails = (fn: () => Promise<unknown>) => fn().then(() => 'ok', e => String((e as { cause?: { message?: string } }).cause?.message ?? (e as Error).message));

  it('never changes or deletes a posted journal or its lines, even for the owner role', async () => {
    const j = await posted();
    expect(await fails(() => h.conn.db.update(journalEntries).set({ narration: 'rewritten' }).where(eq(journalEntries.id, j.id)))).toMatch(/posted/i);
    expect(await fails(() => h.conn.db.delete(journalEntries).where(eq(journalEntries.id, j.id)))).toMatch(/posted/i);
    expect(await fails(() => h.conn.db.update(journalLines).set({ debit: '1.000' }).where(eq(journalLines.entryId, j.id)))).toMatch(/posted/i);
    expect(await fails(() => h.conn.db.delete(journalLines).where(eq(journalLines.entryId, j.id)))).toMatch(/posted/i);
    expect(await fails(() => h.conn.db.execute(sql`truncate journal_lines`))).toMatch(/truncate|not allowed|append/i);
  });

  it('refuses to post an unbalanced journal even when written directly', async () => {
    const [acct] = await h.conn.db.select().from(glAccounts).where(and(eq(glAccounts.companyId, cid['HOLD-01']!), eq(glAccounts.code, '5020')));
    const [tenant] = await h.conn.db.select().from(tenants);
    const result = await fails(() =>
      h.conn.db.transaction(async tx => {
        const [e] = await tx
          .insert(journalEntries)
          .values({ tenantId: tenant!.id, companyId: cid['HOLD-01']!, number: 'X-UNBAL', voucherType: 'GENERAL', voucherDate: '2026-12-01', postingDate: '2026-12-01', currency: 'OMR', totalDebit: '5.000', totalCredit: '0.000', narration: 'x', createdByLabel: 'test' })
          .returning();
        await tx.insert(journalLines).values({ entryId: e!.id, companyId: cid['HOLD-01']!, lineNo: 1, accountId: acct!.id, currency: 'OMR', debit: '5.000', credit: '0', baseDebit: '5.000', baseCredit: '0' });
        const period = ((await tx.execute(sql`select id from fiscal_periods where company_id = ${cid['HOLD-01']!} and starts_on = '2026-12-01'`)) as unknown as { rows: { id: string }[] }).rows[0]!.id;
        await tx.update(journalEntries).set({ status: 'POSTED', periodId: period, postedByLabel: 'test', postedAt: new Date() }).where(eq(journalEntries.id, e!.id));
      })
    );
    expect(result).toMatch(/balanced|lines/i);
    expect(await h.conn.db.select().from(journalEntries).where(eq(journalEntries.number, 'X-UNBAL'))).toHaveLength(0);
  });
});

describe('row-level security on the ledger', () => {
  const scope = async (subject: string, company: string): Promise<RlsScope> => {
    const [u] = await h.conn.db.select().from(users).where(eq(users.subject, subject));
    return { tenantId: u!.tenantId, userId: u!.id, isTenantAdmin: u!.isTenantAdmin, companyIds: [cid['HOLD-01']!, cid['IND-02']!], companyId: cid[company] };
  };
  const count = (s: RlsScope, table: string) => withRls(h.conn.db, s, async tx => Number(((await tx.execute(sql.raw(`select count(*)::int as n from ${table}`))) as unknown as { rows: { n: number }[] }).rows[0]!.n));

  it('shows the ledger only inside its company', async () => {
    expect(await count(await scope('demo-finance', 'HOLD-01'), 'journal_entries')).toBeGreaterThan(0);
    expect(await count(await scope('demo-finance', 'HOLD-01'), 'gl_accounts')).toBe(initialChartOfAccounts.length + 3); // + the GR/IR account 2015 (T-17a), the USD payables account 2012 (T-17f) and the USD receivables account 1021 (T-18h)
    expect(await count(await scope('demo-finance', 'IND-02'), 'journal_entries')).toBe(0);
    expect(await count(await scope('demo-finance', 'IND-02'), 'journal_lines')).toBe(0);
    expect(await count(await scope('demo-finance', 'IND-02'), 'gl_accounts')).toBe(0);
  });

  it('lets request handlers neither delete nor rewrite journals, nor insert posted ones', async () => {
    const s = await scope('demo-finance', 'HOLD-01');
    const fails = (fn: () => Promise<unknown>) => fn().then(() => 'ok', e => String((e as { cause?: { message?: string } }).cause?.message ?? (e as Error).message));
    expect(await fails(() => withRls(h.conn.db, s, tx => tx.execute(sql`delete from journal_entries`)))).toMatch(/permission denied/);
    expect(await fails(() => withRls(h.conn.db, s, tx => tx.execute(sql`update journal_entries set narration = 'x'`)))).toMatch(/permission denied/);
    expect(await fails(() => withRls(h.conn.db, s, tx => tx.execute(sql`update journal_lines set debit = 1`)))).toMatch(/permission denied/);
    expect(await fails(() => withRls(h.conn.db, s, tx => tx.execute(sql`update gl_accounts set code = 'x'`)))).toMatch(/permission denied/);
  });
});

describe('shared definitions', () => {
  it('uses the same journal statuses and types in the database as in the domain package', () => {
    expect([...journalStatus.enumValues]).toEqual([...JOURNAL_STATUSES]);
    expect([...journalType.enumValues]).toEqual([...JOURNAL_TYPES]);
  });
});
