import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { auditLog, companies, customers } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-18g (docs/adr/0007-t18-order-to-cash-plan.md, defaults D-120 to D-123): leads, opportunities, activities and the pipeline,
// end to end. All data is the fictional demo tenant.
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
const call = async (who: string, method: 'GET' | 'POST' | 'PATCH', url: string, opts: { company?: string; body?: unknown } = {}) => {
  const res = await h.app.inject({
    method,
    url,
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid[opts.company ?? 'HOLD-01']!, ...(method === 'POST' ? { 'idempotency-key': `crm-${++n}` } : {}) },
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
const lead = { organisation: 'Fictional Trading LLC', contactName: 'Sample Contact', contactEmail: 'contact@example.com', contactPhone: '+968 0000 0000', source: 'Trade fair', estimatedValue: '12000' };

describe('leads (D-120 to D-123)', () => {
  it('records a lead with a LEAD number and keeps contact details out of the audit log', async () => {
    const l = ok(await call('demo-sales', 'POST', '/v1/crm/leads', { body: lead }), 201);
    expect(l).toMatchObject({ status: 'NEW', estimatedValue: '12000.000', contactEmail: 'contact@example.com' });
    expect(l.number).toMatch(/^LEAD-2026-\d{4}$/);
    const [row] = await h.conn.db.select().from(auditLog).where(and(eq(auditLog.entity, 'crm_lead'), eq(auditLog.entityId, l.id)));
    const after = JSON.stringify(row!.after);
    expect(after).not.toContain('example.com');
    expect(after).not.toContain('Sample Contact');
    expect(after).not.toContain('0000');
    expect(row!.after).toMatchObject({ contactEmail: '(recorded)', organisation: 'Fictional Trading LLC' });
  });

  it('refuses roles without crm.manage, and changes by someone other than the creator unless a supervisor', async () => {
    refused(await call('demo-ar', 'POST', '/v1/crm/leads', { body: lead }), /crm\.manage/, 403);
    const l = ok(await call('demo-sales', 'POST', '/v1/crm/leads', { body: lead }), 201);
    ok(await call('demo-auditor', 'GET', `/v1/crm/leads/${l.id}`));
    refused(await call('demo-finance', 'PATCH', `/v1/crm/leads/${l.id}`, { body: { notes: 'x' } }), /crm\.manage/, 403);
    const edited = ok(await call('demo-cfo', 'PATCH', `/v1/crm/leads/${l.id}`, { body: { notes: 'Supervisor note' } }));
    expect(edited.notes).toBe('Supervisor note');
  });

  it('moves NEW -> QUALIFIED -> CONVERTED into one opportunity; converted and disqualified leads are final', async () => {
    const l = ok(await call('demo-sales', 'POST', '/v1/crm/leads', { body: lead }), 201);
    refused(await call('demo-sales', 'POST', `/v1/crm/leads/${l.id}/convert`, { body: {} }), /new lead cannot become converted/);
    ok(await call('demo-sales', 'POST', `/v1/crm/leads/${l.id}/qualify`));
    const conv = ok(await call('demo-sales', 'POST', `/v1/crm/leads/${l.id}/convert`, { body: { probability: 30 } }));
    expect(conv.lead).toMatchObject({ status: 'CONVERTED', opportunityId: conv.opportunity.id });
    expect(conv.opportunity).toMatchObject({ prospectName: 'Fictional Trading LLC', amount: '12000.000', probability: 30, stage: 'PROSPECTING', leadNumber: l.number, customerId: null });
    expect(conv.opportunity.number).toMatch(/^OPP-2026-\d{4}$/);
    refused(await call('demo-sales', 'PATCH', `/v1/crm/leads/${l.id}`, { body: { notes: 'late' } }), /no longer change/);
    const d = ok(await call('demo-sales', 'POST', '/v1/crm/leads', { body: lead }), 201);
    refused(await call('demo-sales', 'POST', `/v1/crm/leads/${d.id}/disqualify`, { body: { reason: 'x' } }), /3 characters/);
    ok(await call('demo-sales', 'POST', `/v1/crm/leads/${d.id}/disqualify`, { body: { reason: 'No budget this year' } }));
    refused(await call('demo-sales', 'POST', `/v1/crm/leads/${d.id}/qualify`), /no longer change/);
  });
});

describe('opportunities and pipeline (D-121)', () => {
  it('moves among open stages, wins only for a customer, and is final once won or lost', async () => {
    const o = ok(await call('demo-sales', 'POST', '/v1/crm/opportunities', { body: { title: 'Shelving roll-out', prospectName: 'Prospect Co', amount: '5000', probability: 20 } }), 201);
    const moved = ok(await call('demo-sales', 'PATCH', `/v1/crm/opportunities/${o.id}`, { body: { stage: 'NEGOTIATION', probability: 60 } }));
    expect(moved).toMatchObject({ stage: 'NEGOTIATION', probability: 60 });
    refused(await call('demo-sales', 'PATCH', `/v1/crm/opportunities/${o.id}`, { body: { stage: 'WON' } }), /win or lose/);
    refused(await call('demo-sales', 'POST', `/v1/crm/opportunities/${o.id}/win`, { body: {} }), /only for a customer/);
    refused(await call('demo-sales', 'POST', `/v1/crm/opportunities/${o.id}/win`, { body: { customerId: cus['CUS-0001'], quotationId: '00000000-0000-4000-8000-000000000000' } }), /quotation does not exist/);
    const won = ok(await call('demo-sales', 'POST', `/v1/crm/opportunities/${o.id}/win`, { body: { customerId: cus['CUS-0001'] } }));
    expect(won).toMatchObject({ stage: 'WON', probability: 100, customerName: expect.any(String), prospectName: '' });
    expect(won.closedOn).toBeTruthy();
    refused(await call('demo-sales', 'PATCH', `/v1/crm/opportunities/${o.id}`, { body: { amount: '1' } }), /no longer change/);
    const lost = ok(await call('demo-sales', 'POST', '/v1/crm/opportunities', { body: { title: 'Tender', customerId: cus['CUS-0002'], amount: '1000', probability: 50, stage: 'PROPOSAL' } }), 201);
    ok(await call('demo-sales', 'POST', `/v1/crm/opportunities/${lost.id}/lose`, { body: { reason: 'Price' } }));
    const p = ok(await call('demo-auditor', 'GET', '/v1/crm/pipeline'));
    expect(p.currency).toBe('OMR');
    expect(p.stages.find((s: Body) => s.stage === 'WON')).toMatchObject({ count: 1, amount: '5000.000', weighted: '5000.000' });
    expect(p.stages.find((s: Body) => s.stage === 'LOST')).toMatchObject({ count: 1, weighted: '0.000' });
  });
});

describe('activities', () => {
  it('needs a subject of the company, lists open ones by due date and keeps completed ones as they were', async () => {
    refused(await call('demo-sales', 'POST', '/v1/crm/activities', { body: { activityType: 'CALL', subject: 'Call', dueDate: '2026-12-20' } }), /about a lead/);
    const a = ok(await call('demo-sales', 'POST', '/v1/crm/activities', { body: { activityType: 'MEETING', subject: 'Site visit', dueDate: '2026-12-01', customerId: cus['CUS-0001'] } }), 201);
    expect(a).toMatchObject({ overdue: true, completedOn: null });
    const open = ok(await call('demo-sales', 'GET', '/v1/crm/activities?open=true'));
    expect(open.data.map((x: Body) => x.id)).toContain(a.id);
    refused(await call('demo-dispatch', 'POST', `/v1/crm/activities/${a.id}/complete`, { body: { outcome: 'x' } }), /crm\.manage/, 403);
    const done = ok(await call('demo-sales', 'POST', `/v1/crm/activities/${a.id}/complete`, { body: { outcome: 'Agreed next steps' } }));
    expect(done).toMatchObject({ overdue: false, outcome: 'Agreed next steps' });
    refused(await call('demo-sales', 'POST', `/v1/crm/activities/${a.id}/complete`, { body: { outcome: 'again' } }), /already completed/);
    const openAfter = ok(await call('demo-sales', 'GET', '/v1/crm/activities?open=true'));
    expect(openAfter.data.map((x: Body) => x.id)).not.toContain(a.id);
  });
});

describe('database guards (D-121, D-122)', () => {
  it('refuses moves outside the lifecycle, changes to closed records and other-company links, even past the API', async () => {
    const l = ok(await call('demo-sales', 'POST', '/v1/crm/leads', { body: lead }), 201);
    await expect(h.conn.db.execute(sql`UPDATE crm_leads SET status = 'CONVERTED' WHERE id = ${l.id}`)).rejects.toThrow();
    const o = ok(await call('demo-sales', 'POST', '/v1/crm/opportunities', { body: { title: 'Guarded', prospectName: 'P', amount: '1' } }), 201);
    await expect(h.conn.db.execute(sql`UPDATE crm_opportunities SET stage = 'WON', closed_on = '2026-12-15' WHERE id = ${o.id}`)).rejects.toThrow();
    // A lead of another company cannot be the subject of this company's activity.
    await h.conn.db.execute(sql`INSERT INTO crm_leads (tenant_id, company_id, number, organisation, contact_name, created_by, created_by_label) SELECT tenant_id, ${cid['IND-02']}, 'LEAD-X-0001', 'Other Co', 'Someone', created_by, created_by_label FROM crm_leads WHERE id = ${l.id}`);
    await expect(
      h.conn.db.execute(sql`INSERT INTO crm_activities (tenant_id, company_id, activity_type, subject, due_date, lead_id, created_by, created_by_label) SELECT tenant_id, ${cid['HOLD-01']}, 'CALL', 'Cross', '2026-12-20', (SELECT id FROM crm_leads WHERE number = 'LEAD-X-0001'), created_by, created_by_label FROM crm_leads WHERE id = ${l.id}`)
    ).rejects.toThrow();
    ok(await call('demo-sales', 'POST', `/v1/crm/opportunities/${o.id}/lose`, { body: { reason: 'Gone' } }));
    await expect(h.conn.db.execute(sql`UPDATE crm_opportunities SET amount = 2 WHERE id = ${o.id}`)).rejects.toThrow();
    const grants = await h.conn.db.execute(sql`SELECT count(*)::int AS n FROM information_schema.role_table_grants WHERE grantee = 'afe_app' AND table_name LIKE 'crm_%' AND privilege_type = 'DELETE'`);
    expect((grants as unknown as { rows: { n: number }[] }).rows[0]!.n).toBe(0);
  });
});
