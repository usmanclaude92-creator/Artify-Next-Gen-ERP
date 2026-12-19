import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { assertRlsReady, withRls, type RlsScope } from './db/rls.ts';
import { approvalRequests, attachments, auditLog, companies, fiscalPeriods, memberships, numberSeries, tenants, users } from './db/schema.ts';
import { runIdempotent } from './idempotency.ts';
import { signDevToken } from './dev/tokens.ts';
import { DEV_SECRET, startHarness, type Harness } from './test/harness.ts';

// Plan T-09: tenant and company isolation enforced by PostgreSQL row-level security, independently of the API's own
// checks. These tests talk to the database as the restricted afe_app role through withRls.

let h: Harness;
const ids: Record<string, string> = {};
let otherTenantId = '';
let demoTenantId = '';
let nasser = '';
let zaid = '';
let otherAdmin = '';

const count = async (scope: RlsScope, table: string) =>
  withRls(h.conn.db, scope, async tx => Number(((await tx.execute(sql.raw(`select count(*)::int as n from ${table}`))) as unknown as { rows: { n: number }[] }).rows[0]!.n));

const scopeOf = (over: Partial<RlsScope>): RlsScope => ({ tenantId: demoTenantId, userId: zaid, isTenantAdmin: false, companyIds: [], ...over });
const attempt = (fn: () => Promise<unknown>) => fn().then(() => 'ok', e => String((e as { cause?: { message?: string }; message: string }).cause?.message ?? (e as Error).message));

beforeAll(async () => {
  h = await startHarness();
  const db = h.conn.db;
  const comps = await db.select().from(companies);
  for (const c of comps) ids[c.code] = c.id;
  demoTenantId = (await db.select().from(tenants).where(eq(tenants.code, 'demo')))[0]!.id;
  const demoUsers = await db.select().from(users);
  nasser = demoUsers.find(u => u.subject === 'demo-cfo')!.id;
  zaid = demoUsers.find(u => u.subject === 'demo-finance')!.id;

  // A second organisation with its own company, user, period, series, audit row and attachment.
  const [other] = await db.insert(tenants).values({ code: 'other-org', name: 'Other Organisation' }).returning();
  otherTenantId = other!.id;
  const [oc] = await db.insert(companies).values({ tenantId: otherTenantId, code: 'OTH-01', name: 'Other Co', country: 'Oman', baseCurrency: 'OMR' }).returning();
  ids['OTH-01'] = oc!.id;
  const [ou] = await db.insert(users).values({ tenantId: otherTenantId, subject: 'other-admin', email: 'admin@other.test', fullName: 'Other Admin', isTenantAdmin: true }).returning();
  otherAdmin = ou!.id;
  await db.insert(memberships).values({ userId: otherAdmin, companyId: oc!.id, roles: ['admin'], approvalLimit: null });
  await db.insert(fiscalPeriods).values({ companyId: oc!.id, fiscalYear: 2026, periodNo: 1, startsOn: '2026-01-01', endsOn: '2026-01-31' });
  await db.insert(numberSeries).values({ companyId: oc!.id, documentType: 'JV', prefix: 'OTH-JV', padding: 4, nextValue: 1 });
  await db.insert(auditLog).values({ tenantId: otherTenantId, companyId: oc!.id, actorLabel: 'seed', entity: 'company', entityId: oc!.id, action: 'CREATE' });
  await db.insert(approvalRequests).values({ tenantId: otherTenantId, companyId: oc!.id, documentType: 'journal_entry', documentId: 'OTH-JV-1', description: 'Other org entry', amount: '100.000', currency: 'OMR', requestedBy: otherAdmin });
  await db.insert(approvalRequests).values({ tenantId: demoTenantId, companyId: ids['HOLD-01']!, documentType: 'journal_entry', documentId: 'JV-1', description: 'Demo entry', amount: '100.000', currency: 'OMR', requestedBy: zaid });
  await db.insert(attachments).values({ tenantId: otherTenantId, companyId: oc!.id, entity: 'x', entityId: '1', fileName: 'a.pdf', contentType: 'application/pdf', sizeBytes: 1, storageKey: 'k', sha256: 'h' });
});
afterAll(async () => {
  await h.close();
});

describe('the database is ready', () => {
  it('has RLS enabled on every table and a role that cannot bypass it', async () => {
    await expect(assertRlsReady(h.conn.db)).resolves.toBeUndefined();
    const role = (await h.conn.db.execute(sql`select rolbypassrls, rolsuper, rolcanlogin from pg_roles where rolname = 'afe_app'`)) as unknown as { rows: Record<string, boolean>[] };
    expect(role.rows[0]).toMatchObject({ rolbypassrls: false, rolsuper: false, rolcanlogin: false });
  });

  it('refuses to start when a table has lost RLS', async () => {
    await h.conn.db.execute(sql`alter table attachments disable row level security`);
    await expect(assertRlsReady(h.conn.db)).rejects.toThrow(/attachments/);
    await h.conn.db.execute(sql`alter table attachments enable row level security`);
  });

  it('refuses to start when the connecting role cannot switch to afe_app', async () => {
    // Needs a real server where the connecting role can be revoked; the embedded database connects as a superuser.
    const me = (await h.conn.db.execute(sql`select current_user as u, (select rolsuper from pg_roles where rolname = current_user) as su`)) as unknown as { rows: { u: string; su: boolean }[] };
    if (me.rows[0]!.su) return;
    await h.conn.db.execute(sql.raw(`revoke afe_app from "${me.rows[0]!.u}"`));
    try {
      await expect(assertRlsReady(h.conn.db)).rejects.toThrow(/SET ROLE/);
    } finally {
      await h.conn.db.execute(sql.raw(`grant afe_app to "${me.rows[0]!.u}"`));
    }
  });

  it('has RLS on every table in the public schema, so a new table cannot be added without it', async () => {
    const res = (await h.conn.db.execute(sql`select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`)) as unknown as { rows: { relname: string }[] };
    expect(res.rows.map(r => r.relname)).toEqual([]);
  });

  it('proves the test data spans both organisations (the privileged connection sees everything)', async () => {
    expect((await h.conn.db.select().from(companies)).length).toBe(5);
  });
});

describe('tenant isolation', () => {
  it('shows an organisation only its own rows, in every table', async () => {
    const demoAdmin = scopeOf({ userId: nasser, isTenantAdmin: true });
    const otherScope: RlsScope = { tenantId: otherTenantId, userId: otherAdmin, isTenantAdmin: true, companyIds: [ids['OTH-01']!] };
    expect(await count(demoAdmin, 'companies')).toBe(4);
    expect(await count(otherScope, 'companies')).toBe(1);
    expect(await count(demoAdmin, 'users')).toBe(14);
    expect(await count(otherScope, 'users')).toBe(1);
    expect(await count(demoAdmin, 'tenants')).toBe(1);
    expect(await count(demoAdmin, 'attachments')).toBe(0);
    expect(await count(otherScope, 'attachments')).toBe(1);
    expect(await count(otherScope, 'fiscal_periods')).toBe(1);
    expect(await count({ ...demoAdmin }, 'fiscal_periods')).toBeGreaterThan(0);
    const demoPeriodsSeenByOther = await withRls(h.conn.db, otherScope, async tx => (await tx.select().from(fiscalPeriods)).filter(p => p.companyId !== ids['OTH-01']));
    expect(demoPeriodsSeenByOther).toEqual([]);
  });

  it('keeps an organisation administrator out of another organisation even when naming its company', async () => {
    const forged = scopeOf({ userId: nasser, isTenantAdmin: true, companyId: ids['OTH-01'], companyIds: [ids['OTH-01']!] });
    expect(await count(forged, 'fiscal_periods')).toBe(0);
    expect(await count(forged, 'audit_log')).toBe(0);
    expect(await count(forged, 'number_series')).toBe(0);
  });
});

describe('company isolation', () => {
  const member = (extra: Partial<RlsScope> = {}) => scopeOf({ companyIds: [ids['HOLD-01']!, ids['IND-02']!], ...extra });

  it('shows a member only the companies they belong to', async () => {
    expect(await count(member(), 'companies')).toBe(2);
    expect(await count(member({ companyIds: [ids['CON-03']!] }), 'companies')).toBe(1);
  });

  it('fails closed without an active company: company data needs a named, authorised company', async () => {
    expect(await count(member(), 'fiscal_periods')).toBe(0);
    expect(await count(member(), 'number_series')).toBe(0);
    expect(await count(member(), 'audit_log')).toBe(0);
  });

  it('shows only the active company, and nothing for a company the user does not belong to', async () => {
    const hold = await withRls(h.conn.db, member({ companyId: ids['HOLD-01'] }), tx => tx.select().from(fiscalPeriods));
    expect(hold.length).toBeGreaterThan(0);
    expect(new Set(hold.map(p => p.companyId))).toEqual(new Set([ids['HOLD-01']]));
    expect(await count(member({ companyId: ids['CON-03'] }), 'fiscal_periods')).toBe(0); // manipulated company id
    expect(await count(member({ companyId: ids['CON-03'] }), 'number_series')).toBe(0);
    expect(await count(member({ companyId: ids['OTH-01'] }), 'fiscal_periods')).toBe(0); // another organisation's company
  });

  it('lets an organisation administrator see all companies of their organisation, or just the active one', async () => {
    const admin = (extra: Partial<RlsScope> = {}) => scopeOf({ userId: nasser, isTenantAdmin: true, ...extra });
    const all = await withRls(h.conn.db, admin(), tx => tx.select().from(fiscalPeriods));
    expect(new Set(all.map(p => p.companyId)).size).toBeGreaterThan(1);
    const one = await withRls(h.conn.db, admin({ companyId: ids['IND-02'] }), tx => tx.select().from(fiscalPeriods));
    expect(new Set(one.map(p => p.companyId))).toEqual(new Set([ids['IND-02']]));
  });

  it('shows a non-administrator only their own user row and memberships', async () => {
    expect(await count(member(), 'users')).toBe(1);
    const mine = await withRls(h.conn.db, member(), tx => tx.select().from(memberships));
    expect(mine.every(m => m.userId === zaid)).toBe(true);
  });
});

describe('missing context', () => {
  it('returns no rows from any table when no request context was set', async () => {
    for (const table of ['tenants', 'users', 'companies', 'memberships', 'fiscal_periods', 'number_series', 'audit_log', 'attachments', 'approval_requests', 'suppliers', 'purchase_orders', 'supplier_invoices', 'ap_open_items', 'posting_events', 'purchase_requisitions', 'purchase_returns', 'supplier_credit_notes', 'customers', 'sales_orders', 'delivery_notes', 'customer_invoices', 'ar_open_items', 'customer_receipts', 'receipt_allocations', 'customer_credit_notes', 'sales_quotations', 'dunning_runs', 'crm_leads', 'crm_opportunities', 'crm_activities', 'banks', 'bank_accounts', 'bank_account_signatories', 'supplier_payments', 'payment_allocations', 'bank_statement_formats', 'bank_statements', 'bank_statement_lines', 'bank_matches', 'bank_match_items', 'bank_reconciliations', 'supplier_bank_accounts', 'payment_runs', 'cheque_books', 'issued_cheques', 'payment_files', 'treasury_settings', 'bank_transfers', 'bank_entries', 'petty_cash_funds', 'petty_cash_vouchers', 'petty_cash_counts', 'received_cheques', 'bank_facilities', 'facility_utilisation_notes', 'bank_instruments', 'lc_drawings', 'branches']) {
      const n = await h.conn.db.transaction(async tx => {
        await tx.execute(sql`set local role afe_app`);
        return Number(((await tx.execute(sql.raw(`select count(*)::int as n from ${table}`))) as unknown as { rows: { n: number }[] }).rows[0]!.n);
      });
      expect(n, table).toBe(0);
    }
  });

  it('rejects a request scope with a malformed identifier instead of running it', async () => {
    await expect(withRls(h.conn.db, scopeOf({ companyIds: ["x'); drop table companies; --"] }), async () => 1)).rejects.toThrow(/Invalid identifier/);
  });
});

describe('request context does not leak between requests or pooled connections', () => {
  const rows = (r: unknown) => (r as { rows: Record<string, string | null>[] }).rows;
  const ctx = (db: typeof h.conn.db) => db.execute(sql`select current_user as u, nullif(current_setting('app.tenant_id', true), '') as t, nullif(current_setting('app.company_id', true), '') as c`);

  it('restores the role and clears every setting once a request ends, even when it fails', async () => {
    const before = rows(await ctx(h.conn.db))[0]!;
    await withRls(h.conn.db, scopeOf({ tenantId: otherTenantId, userId: otherAdmin, isTenantAdmin: true, companyIds: [ids['OTH-01']!], companyId: ids['OTH-01'] }), async tx => {
      expect(rows(await ctx(tx))[0]!.u).toBe('afe_app');
    });
    await withRls(h.conn.db, scopeOf({ userId: nasser, isTenantAdmin: true }), async () => {
      throw new Error('handler failed');
    }).catch(() => undefined);
    for (let i = 0; i < 25; i++) {
      const after = rows(await ctx(h.conn.db))[0]!;
      expect(after).toEqual(before);
      expect(after.u).not.toBe('afe_app');
      expect(after.t).toBeNull();
      expect(after.c).toBeNull();
    }
  });

  it('keeps concurrent requests of different organisations apart', async () => {
    const run = (tenantId: string, userId: string, isTenantAdmin: boolean) =>
      withRls(h.conn.db, scopeOf({ tenantId, userId, isTenantAdmin }), async tx => {
        await tx.execute(sql`select pg_sleep(0.01)`);
        const seen = rows(await tx.execute(sql`select code from companies order by code`)).map(r => r.code);
        return { tenantId, seen, t: rows(await ctx(tx))[0]!.t };
      });
    const results = await Promise.all(Array.from({ length: 40 }, (_, i) => (i % 2 ? run(otherTenantId, otherAdmin, true) : run(demoTenantId, nasser, true))));
    for (const r of results) {
      expect(r.t).toBe(r.tenantId);
      if (r.tenantId === otherTenantId) expect(r.seen).toEqual(['OTH-01']);
      else expect(r.seen).not.toContain('OTH-01');
    }
  });
});

describe('approval requests (T-14)', () => {
  const demoAdmin = () => scopeOf({ userId: nasser, isTenantAdmin: true });
  const otherScope = (): RlsScope => ({ tenantId: otherTenantId, userId: otherAdmin, isTenantAdmin: true, companyIds: [ids['OTH-01']!], companyId: ids['OTH-01'] });
  const fin = (company: string): RlsScope => scopeOf({ userId: zaid, companyIds: [ids['HOLD-01']!, ids['IND-02']!], companyId: ids[company] });
  const draft = (over: Record<string, unknown>) => ({ tenantId: demoTenantId, companyId: ids['HOLD-01']!, documentType: 'journal_entry', documentId: 'X-1', description: 'x', amount: '1.000', currency: 'OMR', requestedBy: zaid, ...over });

  it('shows each organisation, and each company, only its own requests', async () => {
    expect(await count(demoAdmin(), 'approval_requests')).toBe(1);
    expect(await count(otherScope(), 'approval_requests')).toBe(1);
    expect(await count(fin('HOLD-01'), 'approval_requests')).toBe(1);
    expect(await count(fin('IND-02'), 'approval_requests')).toBe(0);
    expect(await count({ ...demoAdmin(), companyId: ids['OTH-01'] }, 'approval_requests')).toBe(0);
  });

  it('refuses a request made for someone else, in another company or in another organisation', async () => {
    expect(await attempt(() => withRls(h.conn.db, fin('HOLD-01'), tx => tx.insert(approvalRequests).values(draft({ documentId: 'OK-1' }))))).toBe('ok');
    expect(await attempt(() => withRls(h.conn.db, fin('HOLD-01'), tx => tx.insert(approvalRequests).values(draft({ documentId: 'F-1', requestedBy: nasser }))))).toMatch(/row-level security/);
    expect(await attempt(() => withRls(h.conn.db, fin('HOLD-01'), tx => tx.insert(approvalRequests).values(draft({ documentId: 'F-2', companyId: ids['IND-02']! }))))).toMatch(/row-level security/);
    expect(await attempt(() => withRls(h.conn.db, fin('HOLD-01'), tx => tx.insert(approvalRequests).values(draft({ documentId: 'F-3', tenantId: otherTenantId, companyId: ids['OTH-01']! }))))).toMatch(/row-level security/);
    expect(await attempt(() => withRls(h.conn.db, fin('HOLD-01'), tx => tx.insert(approvalRequests).values(draft({ documentId: 'F-4', status: 'APPROVED', decidedBy: nasser, decidedAt: new Date() }))))).toMatch(/row-level security/);
  });

  it('allows deciding only an open request in scope, never deleting, and only the decision columns', async () => {
    const [row] = await withRls(h.conn.db, fin('HOLD-01'), tx => tx.select().from(approvalRequests).where(eq(approvalRequests.documentId, 'OK-1')));
    expect(await withRls(h.conn.db, { ...demoAdmin(), companyId: ids['HOLD-01'] }, async tx => (await tx.update(approvalRequests).set({ status: 'APPROVED', decidedBy: nasser, decidedAt: new Date() }).where(eq(approvalRequests.id, row!.id)).returning()).length)).toBe(1);
    // already decided: not updatable again
    expect(await withRls(h.conn.db, { ...demoAdmin(), companyId: ids['HOLD-01'] }, async tx => (await tx.update(approvalRequests).set({ decisionNote: 'rewrite' }).where(eq(approvalRequests.id, row!.id)).returning()).length)).toBe(0);
    // out of scope: another company's request cannot be reached
    expect(await withRls(h.conn.db, otherScope(), async tx => (await tx.update(approvalRequests).set({ status: 'CANCELLED', decidedBy: otherAdmin, decidedAt: new Date() }).where(eq(approvalRequests.id, row!.id)).returning()).length)).toBe(0);
    expect(await attempt(() => withRls(h.conn.db, demoAdmin(), tx => tx.execute(sql`delete from approval_requests`)))).toMatch(/permission denied/);
    expect(await attempt(() => withRls(h.conn.db, demoAdmin(), tx => tx.execute(sql`update approval_requests set amount = 1`)))).toMatch(/permission denied/);
  });
});

describe('writes are isolated too', () => {
  const admin = () => scopeOf({ userId: nasser, isTenantAdmin: true });
  const member = () => scopeOf({ companyIds: [ids['HOLD-01']!], companyId: ids['HOLD-01'] });

  it('stops a non-administrator creating or changing companies', async () => {
    const create = await attempt(() => withRls(h.conn.db, member(), tx => tx.insert(companies).values({ tenantId: demoTenantId, code: 'NO-1', name: 'x', country: 'Oman', baseCurrency: 'OMR' })));
    expect(create).toMatch(/row-level security/);
    const renamed = await withRls(h.conn.db, member(), tx => tx.update(companies).set({ name: 'Hacked' }).where(eq(companies.id, ids['HOLD-01']!)).returning());
    expect(renamed).toEqual([]);
  });

  it('stops an administrator writing into another organisation', async () => {
    const create = await attempt(() => withRls(h.conn.db, admin(), tx => tx.insert(companies).values({ tenantId: otherTenantId, code: 'EVIL', name: 'x', country: 'Oman', baseCurrency: 'OMR' })));
    expect(create).toMatch(/row-level security/);
    const renamed = await withRls(h.conn.db, admin(), tx => tx.update(companies).set({ name: 'Hacked' }).where(eq(companies.id, ids['OTH-01']!)).returning());
    expect(renamed).toEqual([]);
    const audit = await attempt(() =>
      withRls(h.conn.db, admin(), tx => tx.insert(auditLog).values({ tenantId: otherTenantId, companyId: ids['OTH-01'], actorLabel: 'x', entity: 'company', entityId: '1', action: 'FORGED' }))
    );
    expect(audit).toMatch(/row-level security/);
  });

  it('allows what is authorised: a company update by an administrator in their own organisation', async () => {
    const [row] = await withRls(h.conn.db, admin(), tx => tx.update(companies).set({ name: 'Artify Global Holding Co.' }).where(eq(companies.id, ids['HOLD-01']!)).returning());
    expect(row!.id).toBe(ids['HOLD-01']);
  });

  it('never allows deleting, truncating or rewriting the audit trail from request handlers', async () => {
    expect(await attempt(() => withRls(h.conn.db, admin(), tx => tx.delete(companies).where(eq(companies.id, ids['HOLD-01']!))))).toMatch(/permission denied/);
    expect(await attempt(() => withRls(h.conn.db, admin(), tx => tx.execute(sql`delete from audit_log`)))).toMatch(/permission denied/);
    expect(await attempt(() => withRls(h.conn.db, admin(), tx => tx.execute(sql`update audit_log set action = 'X'`)))).toMatch(/permission denied/);
    expect(await attempt(() => withRls(h.conn.db, admin(), tx => tx.execute(sql`truncate audit_log`)))).toMatch(/permission denied/);
  });

  it('limits number-series updates to the next value of an in-scope company', async () => {
    const inScope = await withRls(h.conn.db, member(), tx => tx.update(numberSeries).set({ nextValue: sql`next_value + 1` }).where(eq(numberSeries.companyId, ids['HOLD-01']!)).returning());
    expect(inScope.length).toBeGreaterThan(0);
    const foreign = await withRls(h.conn.db, member(), tx => tx.update(numberSeries).set({ nextValue: 999 }).where(eq(numberSeries.companyId, ids['IND-02']!)).returning());
    expect(foreign).toEqual([]);
    expect(await attempt(() => withRls(h.conn.db, member(), tx => tx.update(numberSeries).set({ prefix: 'HACK' })))).toMatch(/permission denied/);
  });

  it('keeps the idempotency table out of reach of request handlers', async () => {
    expect(await attempt(() => withRls(h.conn.db, admin(), tx => tx.execute(sql`select * from idempotency_keys`)))).toMatch(/permission denied/);
  });
});

describe('API requests cannot cross the boundary', () => {
  const tokenFor = async (subject: string, tenant: string) => ({ authorization: `Bearer ${await signDevToken(DEV_SECRET, { sub: subject, tenant })}` });
  const json = (r: { body: string }) => JSON.parse(r.body);

  it('lists only the other organisation\'s companies for its administrator', async () => {
    const res = await h.app.inject({ url: '/v1/companies', headers: await tokenFor('other-admin', 'other-org') });
    expect(json(res).data.map((c: { code: string }) => c.code)).toEqual(['OTH-01']);
  });

  it('cannot read or change another organisation\'s company by id', async () => {
    const headers = await tokenFor('other-admin', 'other-org');
    const patch = await h.app.inject({ method: 'PATCH', url: `/v1/companies/${ids['HOLD-01']}`, headers, payload: { name: 'Hacked' } });
    expect(patch.statusCode).toBe(404);
    const me = await h.app.inject({ url: '/v1/me', headers: { ...headers, 'x-company-id': ids['HOLD-01']! } });
    expect(me.statusCode).toBe(403);
  });

  it('cannot read another organisation\'s audit trail with a forged companyId filter', async () => {
    const res = await h.app.inject({ url: `/v1/audit-log?companyId=${ids['HOLD-01']}`, headers: await tokenFor('other-admin', 'other-org') });
    expect(json(res).data.every((e: { companyId: string | null }) => e.companyId !== ids['HOLD-01'])).toBe(true);
  });

  it('still lets the demo administrator work in their own organisation', async () => {
    const res = await h.app.inject({ url: '/v1/companies', headers: await h.auth('demo-cfo') });
    expect(json(res).data).toHaveLength(4);
  });
});

describe('idempotency keys are private to a user', () => {
  it('never replays one user\'s stored response to another user', async () => {
    const base = { tenantId: demoTenantId, key: 'shared-key', method: 'POST', url: '/v1/x', body: { a: 1 }, successStatus: 201 };
    const first = await runIdempotent(h.conn.db, { ...base, scope: 'user-1' }, async () => ({ secret: 'user-1 data' }));
    expect(first.replayed).toBe(false);
    const other = await runIdempotent(h.conn.db, { ...base, scope: 'user-2' }, async () => ({ secret: 'user-2 data' }));
    expect(other.replayed).toBe(false);
    expect(other.body).toEqual({ secret: 'user-2 data' });
    const again = await runIdempotent(h.conn.db, { ...base, scope: 'user-1' }, async () => ({ secret: 'never' }));
    expect(again.replayed).toBe(true);
    expect(again.body).toEqual({ secret: 'user-1 data' });
  });
});

describe('default privileges for future tables (migration 0004)', () => {
  it('stops anon and authenticated from receiving access to tables created later', async () => {
    const db = h.conn.db;
    for (const role of ['anon', 'authenticated']) {
      await db.execute(sql.raw(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${role}') then create role ${role} nologin; end if; exception when duplicate_object or unique_violation then null; end $$`));
      // Emulate Supabase: its default privileges grant the Data API roles access to every new object.
      await db.execute(sql.raw(`alter default privileges in schema public grant all on tables to ${role}`));
    }
    const { readFileSync } = await import('node:fs');
    const migration = readFileSync(new URL('../drizzle/0004_default_privileges.sql', import.meta.url), 'utf8');
    await db.execute(sql.raw(migration));
    await db.execute(sql`create table t_probe_future (id int)`);
    try {
      for (const role of ['anon', 'authenticated']) {
        const res = (await db.execute(sql.raw(`select has_table_privilege('${role}', 'public.t_probe_future', 'select') as s, has_table_privilege('${role}', 'public.t_probe_future', 'insert') as i`))) as unknown as { rows: { s: boolean; i: boolean }[] };
        expect(res.rows[0]).toEqual({ s: false, i: false });
      }
    } finally {
      await db.execute(sql`drop table t_probe_future`);
    }
  });
});
