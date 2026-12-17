import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { approvalRequests, auditLog, bankFacilities, bankInstruments, companies, journalEntries, suppliers } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-19g (docs/adr/0008-t19-banking-treasury-plan.md section 29, defaults D-188 to D-197): bank facilities, guarantees and
// letters of credit end to end, records only, with the database backstops. All data is the fictional demo tenant.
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
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid[opts.company ?? 'HOLD-01']!, ...(method === 'POST' ? { 'idempotency-key': `t19g-${++n}` } : {}) },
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
const daysFromToday = (days: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const today = () => daysFromToday(0);
const journalCount = async () => (await h.conn.db.select({ n: sql<number>`count(*)::int` }).from(journalEntries))[0]!.n;

let bankId: string;
let operating: Body;
let gline: Body;
let lcline: Body;
let journalsBefore: number;

const guarantee = (over: Record<string, unknown> = {}) => ({ facilityId: gline.id, guaranteeType: 'PERFORMANCE', beneficiary: 'Ministry of Housing (demo)', amount: '40000', issueDate: today(), expiryDate: daysFromToday(180), purpose: 'Performance bond, tender T-77 (demo)', ...over });

/** Enters, submits, approves (by `approver`) and issues a guarantee. */
async function issuedGuarantee(over: Record<string, unknown> = {}, approver = 'demo-finance') {
  const g = ok(await call('demo-ap', 'POST', '/v1/treasury/guarantees', { body: guarantee(over) }), 201);
  ok(await call('demo-ap', 'POST', `/v1/treasury/guarantees/${g.id}/submit`));
  ok(await call(approver, 'POST', `/v1/treasury/guarantees/${g.id}/approve`, { body: {} }));
  return ok(await call('demo-ap', 'POST', `/v1/treasury/guarantees/${g.id}/issue`, { body: { bankReference: `BMCT/BG/${n}` } }));
}

describe('facilities (criterion 1, D-189, D-190)', () => {
  beforeAll(async () => {
    journalsBefore = await journalCount();
    operating = (ok(await call('demo-auditor', 'GET', '/v1/bank-accounts')).data as Body[]).find(a => a.code === 'BA-OPER')!;
    bankId = operating.bankId;
  });

  it('sets up facilities with a bank of the company; nothing posts', async () => {
    refused(await call('demo-ap', 'POST', '/v1/treasury/facilities', { body: { code: 'X', name: 'X', bankId, facilityType: 'GUARANTEE_LINE', limitAmount: '1', startDate: '2026-01-01', expiryDate: '2027-12-31' } }), /facility.manage/, 403);
    gline = ok(await call('demo-finance', 'POST', '/v1/treasury/facilities', { body: { code: 'BG-LINE', name: 'Guarantee line (demo)', bankId, facilityType: 'GUARANTEE_LINE', limitAmount: '100000', startDate: '2026-01-01', expiryDate: '2027-12-31', ratePercent: '1.25', collateral: 'Corporate guarantee (demo)' } }), 201);
    expect(gline).toMatchObject({ limitAmount: '100000.000', utilisedAmount: '0.000', headroom: '100000.000', currency: 'OMR', status: 'ACTIVE' });
    lcline = ok(await call('demo-cfo', 'POST', '/v1/treasury/facilities', { body: { code: 'LC-LINE', name: 'Import LC line (demo)', bankId, facilityType: 'LC_LINE', limitAmount: '500000', startDate: '2026-01-01', expiryDate: '2027-12-31', marginPercent: '10' } }), 201);
    refused(await call('demo-finance', 'POST', '/v1/treasury/facilities', { body: { code: 'BG-LINE', name: 'Again', bankId, facilityType: 'GUARANTEE_LINE', limitAmount: '1', startDate: '2026-01-01', expiryDate: '2027-12-31' } }), /already exists/, 409);
    refused(await call('demo-finance', 'POST', '/v1/treasury/facilities', { body: { code: 'BAD', name: 'Bad', bankId, facilityType: 'LC_LINE', limitAmount: '10', startDate: '2026-01-01', expiryDate: '2026-01-01', bankAccountId: operating.id } }), /expiry date.*Only an overdraft/);
    expect(await journalCount()).toBe(journalsBefore);
  });

  it('computes an overdraft from its account and a loan from the advised amount', async () => {
    const od = ok(await call('demo-finance', 'POST', '/v1/treasury/facilities', { body: { code: 'OD-OPER', name: 'Overdraft on BA-OPER (demo)', bankId, facilityType: 'OVERDRAFT', limitAmount: '50000', startDate: '2026-01-01', expiryDate: '2027-06-30', bankAccountId: operating.id } }), 201);
    expect(od).toMatchObject({ bankAccountCode: 'BA-OPER', utilisedAmount: '0.000', headroom: '50000.000' });
    const loan = ok(await call('demo-finance', 'POST', '/v1/treasury/facilities', { body: { code: 'STL-1', name: 'Short-term loan (demo)', bankId, facilityType: 'SHORT_TERM_LOAN', limitAmount: '200000', startDate: '2026-01-01', expiryDate: '2027-01-31' } }), 201);
    refused(await call('demo-finance', 'POST', `/v1/treasury/facilities/${od.id}/utilisation`, { body: { asOfDate: today(), amount: '10' } }), /only for loans/);
    const advised = ok(await call('demo-finance', 'POST', `/v1/treasury/facilities/${loan.id}/utilisation`, { body: { asOfDate: today(), amount: '150000', note: 'Bank advice (demo)' } }));
    expect(advised).toMatchObject({ utilisedAmount: '150000.000', headroom: '50000.000', advisedUtilisation: { amount: '150000.000' } });
  });

  it('needs a reason to change a limit or expiry', async () => {
    refused(await call('demo-finance', 'PATCH', `/v1/treasury/facilities/${gline.id}`, { body: { limitAmount: '120000' } }), /Say why/);
    const changed = ok(await call('demo-finance', 'PATCH', `/v1/treasury/facilities/${gline.id}`, { body: { limitAmount: '100000', name: 'Guarantee line, Bank Muscat (demo)' } }));
    expect(changed.name).toBe('Guarantee line, Bank Muscat (demo)');
  });
});

let bg1: Body;

describe('guarantees (criteria 2 and 3, D-191, D-192, D-195)', () => {
  it('is entered, approved by someone else within limit and headroom, and issued; nothing posts', async () => {
    refused(await call('demo-auditor', 'POST', '/v1/treasury/guarantees', { body: guarantee() }), /instrument.enter/, 403);
    refused(await call('demo-ap', 'POST', '/v1/treasury/guarantees', { body: guarantee({ facilityId: lcline.id }) }), /guarantee line/);
    const g = ok(await call('demo-ap', 'POST', '/v1/treasury/guarantees', { body: guarantee() }), 201);
    expect(g).toMatchObject({ status: 'DRAFT', number: null, utilisedAmount: '0.000' });
    refused(await call('demo-finance', 'POST', `/v1/treasury/guarantees/${g.id}/submit`), /Only .* can submit/, 403);
    const sub = ok(await call('demo-ap', 'POST', `/v1/treasury/guarantees/${g.id}/submit`));
    refused(await call('demo-ap', 'POST', `/v1/treasury/guarantees/${g.id}/approve`, { body: {} }), /instrument.approve/, 403);
    const [req] = await h.conn.db.select().from(approvalRequests).where(eq(approvalRequests.documentId, g.id));
    expect(req!.documentType).toBe('bank_guarantee');
    refused(await call('demo-finance', 'POST', `/v1/approvals/${req!.id}/approve`, { body: {} }), /decided on the document/, 409);
    const approved = ok(await call('demo-finance', 'POST', `/v1/treasury/guarantees/${sub.id}/approve`, { body: { note: 'Tender won' } }));
    expect(approved.number).toMatch(/^BG-2026-\d{4}$/);
    expect(approved).toMatchObject({ status: 'APPROVED', utilisedAmount: '40000.000' });
    bg1 = ok(await call('demo-ap', 'POST', `/v1/treasury/guarantees/${g.id}/issue`, { body: { bankReference: 'BMCT/BG/0001' } }));
    expect(bg1).toMatchObject({ status: 'ISSUED', bankReference: 'BMCT/BG/0001', issuedByLabel: expect.stringContaining('Maryam') });
    expect(ok(await call('demo-auditor', 'GET', `/v1/treasury/facilities/${gline.id}`))).toMatchObject({ utilisedAmount: '40000.000', headroom: '60000.000', liveInstruments: 1 });
    expect(await journalCount()).toBe(journalsBefore);
  });

  it('refuses approval of your own entry, beyond the headroom and beyond your limit', async () => {
    const own = ok(await call('demo-finance', 'POST', '/v1/treasury/guarantees', { body: guarantee({ amount: '1000' }) }), 201);
    ok(await call('demo-finance', 'POST', `/v1/treasury/guarantees/${own.id}/submit`));
    refused(await call('demo-finance', 'POST', `/v1/treasury/guarantees/${own.id}/approve`, { body: {} }), /someone else must approve/, 403);
    ok(await call('demo-finance', 'POST', `/v1/treasury/guarantees/${own.id}/cancel`, { body: { reason: 'Entered by mistake' } }));
    const big = ok(await call('demo-ap', 'POST', '/v1/treasury/guarantees', { body: guarantee({ amount: '60000.001' }) }), 201);
    ok(await call('demo-ap', 'POST', `/v1/treasury/guarantees/${big.id}/submit`));
    refused(await call('demo-cfo', 'POST', `/v1/treasury/guarantees/${big.id}/approve`, { body: {} }), /60000.000 of headroom/);
    const rejected = ok(await call('demo-cfo', 'POST', `/v1/treasury/guarantees/${big.id}/reject`, { body: { note: 'Over the line' } }));
    expect(rejected.status).toBe('DRAFT');
    const lc = ok(await call('demo-ap', 'POST', '/v1/treasury/letters-of-credit', { body: { facilityId: lcline.id, supplierId: sup['SUP-0001'], amount: '300000', issueDate: today(), expiryDate: daysFromToday(120) } }), 201);
    ok(await call('demo-ap', 'POST', `/v1/treasury/letters-of-credit/${lc.id}/submit`));
    refused(await call('demo-finance', 'POST', `/v1/treasury/letters-of-credit/${lc.id}/approve`, { body: {} }), /limit/i, 403);
    ok(await call('demo-cfo', 'POST', `/v1/treasury/letters-of-credit/${lc.id}/approve`, { body: {} }));
    ok(await call('demo-cfo', 'POST', `/v1/treasury/letters-of-credit/${lc.id}/cancel`, { body: { reason: 'Supplier asked for a transfer instead' } }));
  });

  it('amends through a new approval and keeps the old values in the audit log', async () => {
    refused(await call('demo-ap', 'POST', `/v1/treasury/guarantees/${bg1.id}/amend`, { body: { reason: 'Nothing' } }), /new amount or a new expiry/);
    ok(await call('demo-ap', 'POST', `/v1/treasury/guarantees/${bg1.id}/amend`, { body: { amount: '100000.001', reason: 'Contract value raised' } }));
    refused(await call('demo-ap', 'POST', `/v1/treasury/guarantees/${bg1.id}/release`, { body: { endDate: today() } }), /pending amendment/);
    refused(await call('demo-finance', 'POST', `/v1/treasury/guarantees/${bg1.id}/amendment/approve`, { body: {} }), /100000.000 of headroom/);
    ok(await call('demo-finance', 'POST', `/v1/treasury/guarantees/${bg1.id}/amendment/reject`, { body: { note: 'Too much' } }));
    ok(await call('demo-ap', 'POST', `/v1/treasury/guarantees/${bg1.id}/amend`, { body: { amount: '45000', expiryDate: daysFromToday(365), reason: 'Contract extended' } }));
    const amended = ok(await call('demo-finance', 'POST', `/v1/treasury/guarantees/${bg1.id}/amendment/approve`, { body: {} }));
    expect(amended).toMatchObject({ amount: '45000.000', expiryDate: daysFromToday(365), pendingAmendment: null, utilisedAmount: '45000.000' });
    const history = await h.conn.db.select().from(auditLog).where(eq(auditLog.entityId, bg1.id));
    expect(history.map(a => a.action)).toEqual(expect.arrayContaining(['CREATE', 'APPROVE', 'ISSUE', 'AMEND', 'AMENDMENT_REJECTED', 'AMENDMENT_APPROVED']));
  });

  it('releases, refuses an early expiry, and records a claim within the amount', async () => {
    refused(await call('demo-ap', 'POST', `/v1/treasury/guarantees/${bg1.id}/expire`, { body: { endDate: today() } }), /expires on or after/);
    const released = ok(await call('demo-ap', 'POST', `/v1/treasury/guarantees/${bg1.id}/release`, { body: { endDate: today(), reason: 'Returned by the ministry' } }));
    expect(released).toMatchObject({ status: 'RELEASED', utilisedAmount: '0.000' });
    refused(await call('demo-ap', 'POST', `/v1/treasury/guarantees/${bg1.id}/claim`, { body: { endDate: today(), claimAmount: '1', reason: 'x claim' } }), /instrument.approve/, 403);
    const g2 = await issuedGuarantee({ amount: '20000', guaranteeType: 'ADVANCE_PAYMENT' });
    refused(await call('demo-cfo', 'POST', `/v1/treasury/guarantees/${g2.id}/claim`, { body: { endDate: today(), claimAmount: '20000.001', reason: 'Advance not repaid' } }), /at most 20000.000/);
    const claimed = ok(await call('demo-cfo', 'POST', `/v1/treasury/guarantees/${g2.id}/claim`, { body: { endDate: today(), claimAmount: '12000', reason: 'Advance not repaid (demo)' } }));
    expect(claimed).toMatchObject({ status: 'CLAIMED', claimAmount: '12000.000' });
    refused(await call('demo-ap', 'POST', `/v1/treasury/guarantees/${g2.id}/release`, { body: { endDate: today() } }), /claimed/);
    expect(await journalCount()).toBe(journalsBefore);
  });
});

let lc: Body;

describe('letters of credit and drawings (criterion 4, D-193, D-194)', () => {
  it('opens an LC with tolerance and keeps drawings within the ceiling; nothing posts', async () => {
    refused(await call('demo-ap', 'POST', '/v1/treasury/letters-of-credit', { body: { facilityId: lcline.id, supplierId: sup['SUP-0001'], amount: '10000', issueDate: today(), expiryDate: daysFromToday(90), tolerancePercent: '11' } }), /tolerance/);
    lc = ok(await call('demo-ap', 'POST', '/v1/treasury/letters-of-credit', { body: { facilityId: lcline.id, supplierId: sup['SUP-0001'], amount: '10000', tolerancePercent: '5', issueDate: today(), expiryDate: daysFromToday(90), latestShipmentDate: daysFromToday(60), incoterm: 'CIF', port: 'Sohar (demo)' } }), 201);
    expect(lc).toMatchObject({ ceiling: '10500.000', beneficiary: expect.any(String) });
    refused(await call('demo-ap', 'POST', `/v1/treasury/letters-of-credit/${lc.id}/drawings`, { body: { drawingDate: today(), amount: '1' } }), /opened LC/);
    ok(await call('demo-ap', 'POST', `/v1/treasury/letters-of-credit/${lc.id}/submit`));
    ok(await call('demo-finance', 'POST', `/v1/treasury/letters-of-credit/${lc.id}/approve`, { body: {} }));
    lc = ok(await call('demo-ap', 'POST', `/v1/treasury/letters-of-credit/${lc.id}/issue`, { body: { bankReference: 'BMCT/LC/7781' } }));
    expect(lc).toMatchObject({ number: expect.stringMatching(/^LC-2026-\d{4}$/), utilisedAmount: '10500.000' });
    let d = ok(await call('demo-ap', 'POST', `/v1/treasury/letters-of-credit/${lc.id}/drawings`, { body: { drawingDate: today(), amount: '6000', reference: 'Docs set 1' } }), 201);
    refused(await call('demo-ap', 'POST', `/v1/treasury/letters-of-credit/${lc.id}/drawings`, { body: { drawingDate: today(), amount: '4500.001' } }), /Only 4500.000 is left/);
    d = ok(await call('demo-ap', 'POST', `/v1/treasury/letters-of-credit/${lc.id}/drawings/${d.drawings[0].id}/settle`, { body: {} }));
    expect(d).toMatchObject({ drawnAmount: '6000.000', settledAmount: '6000.000', utilisedAmount: '4500.000' });
    refused(await call('demo-cfo', 'POST', `/v1/treasury/letters-of-credit/${lc.id}/cancel`, { body: { reason: 'Not needed any more' } }), /closed, not cancelled/);
    refused(await call('demo-ap', 'POST', `/v1/treasury/letters-of-credit/${lc.id}/close`, { body: { endDate: today() } }), /not fully drawn/);
    const closed = ok(await call('demo-ap', 'POST', `/v1/treasury/letters-of-credit/${lc.id}/close`, { body: { endDate: today(), reason: 'Balance not shipped (demo)' } }));
    expect(closed).toMatchObject({ status: 'CLOSED', utilisedAmount: '0.000' });
    expect(await journalCount()).toBe(journalsBefore);
  });
});

describe('closing facilities, lists and database backstops (criteria 5 to 7)', () => {
  it('refuses to close a facility with something open, and closes an empty one', async () => {
    const g = await issuedGuarantee({ amount: '5000', expiryDate: daysFromToday(10) });
    refused(await call('demo-finance', 'POST', `/v1/treasury/facilities/${gline.id}/close`, { body: { reason: 'Line not renewed' } }), /still has a guarantee/);
    const expiring = ok(await call('demo-auditor', 'GET', '/v1/treasury/instruments/expiring?days=30'));
    expect(expiring.instruments).toEqual([expect.objectContaining({ id: g.id, daysLeft: 10, overdue: false })]);
    const exposure = ok(await call('demo-auditor', 'GET', '/v1/treasury/facilities/exposure'));
    expect(exposure.byBank).toHaveLength(1);
    expect(exposure.totals.limitAmount).toBe('850000.000');
    const empty = ok(await call('demo-finance', 'POST', '/v1/treasury/facilities', { body: { code: 'RCF-1', name: 'Revolving line (demo)', bankId, facilityType: 'REVOLVING', limitAmount: '1000', startDate: '2026-01-01', expiryDate: '2026-12-31' } }), 201);
    expect(ok(await call('demo-finance', 'POST', `/v1/treasury/facilities/${empty.id}/close`, { body: { reason: 'Not renewed (demo)' } })).status).toBe('CLOSED');
    refused(await call('demo-ap', 'POST', '/v1/treasury/guarantees', { body: guarantee({ facilityId: empty.id }) }), /closed/);
  });

  it('refuses in the database what the API refuses', async () => {
    const db = h.conn.db;
    expect(await dbError(db.update(bankFacilities).set({ limitAmount: '1000' }).where(eq(bankFacilities.id, gline.id)))).toMatch(/a reason|more than its limit/);
    expect(await dbError(db.update(bankFacilities).set({ limitAmount: '1000', reason: 'test' }).where(eq(bankFacilities.id, gline.id)))).toMatch(/more than its limit/);
    expect(await dbError(db.update(bankFacilities).set({ status: 'CLOSED', reason: 'test', closedAt: new Date() }).where(eq(bankFacilities.id, gline.id)))).toMatch(/no guarantee or letter of credit open/);
    expect(await dbError(db.insert(bankInstruments).values({ tenantId: gline.tenantId ?? (await db.select().from(companies).where(eq(companies.id, cid['HOLD-01']!)))[0]!.tenantId, companyId: cid['HOLD-01']!, kind: 'GUARANTEE', facilityId: gline.id, guaranteeType: 'BID', beneficiary: 'X', currency: 'OMR', amount: '1', issueDate: today(), expiryDate: daysFromToday(5), status: 'APPROVED', number: 'BG-X', createdBy: bg1.createdBy, createdByLabel: 'x' }))).toMatch(/entered as a draft/);
    expect(await dbError(db.update(bankInstruments).set({ status: 'ISSUED' }).where(eq(bankInstruments.id, bg1.id)))).toMatch(/never changes again/);
    expect(await dbError(db.update(bankInstruments).set({ amount: '1' }).where(eq(bankInstruments.id, bg1.id)))).toMatch(/never changes again/);
    expect(await dbError(db.delete(bankInstruments).where(eq(bankInstruments.id, bg1.id)))).toMatch(/never deleted/);
    expect(await dbError(db.delete(bankFacilities).where(eq(bankFacilities.id, gline.id)))).toMatch(/never deleted|foreign key/);
  });

  it('shows another company none of these records', async () => {
    expect(ok(await call('demo-cfo', 'GET', '/v1/treasury/facilities', { company: 'IND-02' })).data).toEqual([]);
    expect(ok(await call('demo-cfo', 'GET', '/v1/treasury/guarantees', { company: 'IND-02' })).data).toEqual([]);
    expect((await call('demo-cfo', 'GET', `/v1/treasury/guarantees/${bg1.id}`, { company: 'IND-02' })).status).toBe(404);
    expect((await call('demo-cfo', 'GET', `/v1/treasury/facilities/${gline.id}`, { company: 'IND-02' })).status).toBe(404);
    expect((await call('demo-buyer', 'GET', '/v1/treasury/facilities')).status).toBe(403);
  });
});
