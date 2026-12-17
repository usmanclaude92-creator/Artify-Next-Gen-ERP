import { describe, expect, it } from 'vitest';
import { canMoveInstrument, drawingErrors, expiringWithin, facilityErrors, facilityExposure, headroomErrors, instrumentErrors, instrumentUtilisation, lcCeiling } from './facilities.ts';
import { canTreasury } from './treasury.ts';

describe('bank facilities, guarantees and letters of credit (T-19g)', () => {
  it('computes utilisation and headroom per facility type (D-190)', () => {
    const g = { kind: 'GUARANTEE' as const, status: 'ISSUED' as const, amount: '1000', tolerancePercent: '0', settledDrawings: '0' };
    const lc = { kind: 'LC' as const, status: 'ISSUED' as const, amount: '2000', tolerancePercent: '5', settledDrawings: '600' };
    expect(lcCeiling('2000', '5', 3)).toBe('2100.000');
    expect(instrumentUtilisation(lc, 3)).toBe('1500.000');
    expect(instrumentUtilisation({ ...g, status: 'RELEASED' }, 3)).toBe('0.000');
    expect(instrumentUtilisation({ ...g, status: 'DRAFT' }, 3)).toBe('0.000');
    expect(facilityExposure({ type: 'GUARANTEE_LINE', limit: '5000', instruments: [g, { ...g, status: 'APPROVED' }] }, 3)).toEqual({ utilised: '2000.000', headroom: '3000.000', live: 2 });
    expect(facilityExposure({ type: 'OVERDRAFT', limit: '5000', instruments: [], overdraftGlBalance: '-1200.5' }, 3).utilised).toBe('1200.500');
    expect(facilityExposure({ type: 'OVERDRAFT', limit: '5000', instruments: [], overdraftGlBalance: '300' }, 3).utilised).toBe('0.000');
    expect(facilityExposure({ type: 'SHORT_TERM_LOAN', limit: '5000', instruments: [], advisedUtilisation: '4000' }, 3).headroom).toBe('1000.000');
  });

  it('checks facilities and instruments (D-189, D-191, D-193)', () => {
    expect(facilityErrors({ type: 'LC_LINE', limit: '0', startDate: '2026-01-01', expiryDate: '2025-12-31', bankId: 'b', marginPercent: '120' }, 3)).toHaveLength(3);
    expect(facilityErrors({ type: 'LC_LINE', limit: '10', startDate: '2026-01-01', expiryDate: '2027-01-01', bankId: 'b', bankAccount: { bankId: 'b', kind: 'BANK', status: 'ACTIVE' } }, 3)[0]).toMatch(/Only an overdraft/);
    const facility = { type: 'GUARANTEE_LINE', status: 'ACTIVE', currency: 'OMR' };
    const base = { kind: 'GUARANTEE' as const, amount: '100', issueDate: '2026-12-01', expiryDate: '2027-06-30', beneficiary: 'Ministry (demo)', guaranteeType: 'PERFORMANCE', facility, currency: 'OMR' };
    expect(instrumentErrors(base, 3)).toEqual([]);
    expect(instrumentErrors({ ...base, kind: 'LC' }, 3).join(' ')).toMatch(/lc line facility.*supplier/i);
    expect(instrumentErrors({ ...base, claimExpiryDate: '2027-01-01' }, 3)[0]).toMatch(/claim expiry/);
    expect(instrumentErrors({ ...base, kind: 'LC', facility: { ...facility, type: 'LC_LINE' }, supplierId: 's', tolerancePercent: '12' }, 3)[0]).toMatch(/tolerance/);
  });

  it('refuses an approval beyond the headroom or on an expired facility (D-195)', () => {
    const ctx = { facilityLimit: '5000', facilityExpiry: '2027-12-31', facilityStatus: 'ACTIVE', otherUtilisation: '4500', today: '2026-12-17' };
    expect(headroomErrors({ ...ctx, newUtilisation: '500' }, 3)).toEqual([]);
    expect(headroomErrors({ ...ctx, newUtilisation: '500.001' }, 3)[0]).toMatch(/500.000 of headroom/);
    expect(headroomErrors({ ...ctx, facilityExpiry: '2026-12-16', newUtilisation: '1' }, 3)[0]).toMatch(/expired/);
  });

  it('keeps drawings within the LC ceiling and moves within the workflow (D-192, D-194)', () => {
    const d = { status: 'ISSUED' as const, amount: '600', ceiling: '2100', drawnSoFar: '1500', drawingDate: '2026-12-17', today: '2026-12-17' };
    expect(drawingErrors(d, 3)).toEqual([]);
    expect(drawingErrors({ ...d, amount: '600.001' }, 3)[0]).toMatch(/Only 600.000/);
    expect(drawingErrors({ ...d, status: 'CLOSED' }, 3)[0]).toMatch(/opened LC/);
    expect(canMoveInstrument('GUARANTEE', 'ISSUED', 'CLAIMED')).toBe(true);
    expect(canMoveInstrument('LC', 'ISSUED', 'CLAIMED')).toBe(false);
    expect(canMoveInstrument('GUARANTEE', 'RELEASED', 'ISSUED')).toBe(false);
  });

  it('lists what expires soon and gives the roles of D-196', () => {
    const list = expiringWithin([{ id: 'a', expiryDate: '2027-02-01' }, { id: 'b', expiryDate: '2026-12-20' }, { id: 'c', expiryDate: '2026-12-01' }], '2026-12-17', 30);
    expect(list.map(i => [i.id, i.overdue])).toEqual([['c', true], ['b', false]]);
    expect(canTreasury(['ap_clerk'], 'instrument.enter')).toBe(true);
    expect(canTreasury(['ap_clerk'], 'instrument.approve')).toBe(false);
    expect(canTreasury(['finance_manager'], 'facility.manage')).toBe(true);
    expect(canTreasury(['auditor'], 'instrument.enter')).toBe(false);
  });
});
