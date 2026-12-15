import { describe, expect, it } from 'vitest';
import { agePayables, agingBucket, daysPastDue, paymentProposal, type PayableItem } from './payables.ts';

const scaleOf = (c: string) => (c === 'USD' ? 2 : 3);
let n = 0;
const item = (p: Partial<PayableItem> & Pick<PayableItem, 'dueDate' | 'amount'>): PayableItem => ({
  id: `i-${++n}`,
  documentType: 'INVOICE',
  documentNumber: `PINV-${n}`,
  invoiceNumber: `PINV-${n}`,
  supplierId: 's-1',
  supplierName: 'Alpha (demo)',
  currency: 'OMR',
  baseAmount: p.amount,
  onHold: false,
  ...p
});

describe('AP aging (T-17g, D-85)', () => {
  it('counts whole days past due and buckets them', () => {
    expect(daysPastDue('2026-12-15', '2026-12-15')).toBe(0);
    expect(daysPastDue('2026-11-15', '2026-12-15')).toBe(30);
    expect(daysPastDue('2027-01-01', '2026-12-15')).toBe(-17);
    expect([0, 1, 30, 31, 60, 61, 90, 91, -5].map(agingBucket)).toEqual(['CURRENT', 'DAYS_1_30', 'DAYS_1_30', 'DAYS_31_60', 'DAYS_31_60', 'DAYS_61_90', 'DAYS_61_90', 'OVER_90', 'CURRENT']);
  });

  it('ages per supplier and currency, with base totals over all', () => {
    const items = [
      item({ dueDate: '2026-12-20', amount: '100.000' }),
      item({ dueDate: '2026-12-01', amount: '50.500' }),
      item({ dueDate: '2026-12-01', amount: '-10.000', documentType: 'CREDIT_NOTE' }),
      item({ dueDate: '2026-08-01', amount: '7.000', onHold: true }),
      item({ supplierId: 's-2', supplierName: 'Beta (demo)', currency: 'USD', dueDate: '2026-10-01', amount: '262.50', baseAmount: '101.063' })
    ];
    const r = agePayables(items, '2026-12-15', scaleOf, 3);
    expect(r.rows.map(x => [x.supplierName, x.currency, x.total])).toEqual([
      ['Alpha (demo)', 'OMR', '147.500'],
      ['Beta (demo)', 'USD', '262.50']
    ]);
    expect(r.rows[0]!.buckets).toEqual({ CURRENT: '100.000', DAYS_1_30: '40.500', DAYS_31_60: '0.000', DAYS_61_90: '0.000', OVER_90: '7.000' });
    expect(r.rows[1]!.buckets.DAYS_61_90).toBe('262.50');
    expect(r.baseBuckets.DAYS_61_90).toBe('101.063');
    expect(r.baseTotal).toBe('248.563');
  });
});

describe('payment proposal (T-17g, D-86)', () => {
  it('proposes due invoices net of every open note, leaves holds and not-yet-due invoices out', () => {
    const items = [
      item({ dueDate: '2026-12-10', amount: '100.000' }),
      item({ dueDate: '2027-01-10', amount: '80.000' }),
      item({ dueDate: '2027-01-10', amount: '-30.000', documentType: 'CREDIT_NOTE', documentNumber: 'SCN-1' }),
      item({ dueDate: '2026-12-01', amount: '40.000', onHold: true }),
      item({ supplierId: 's-2', supplierName: 'Beta (demo)', dueDate: '2026-12-12', amount: '20.000' }),
      item({ supplierId: 's-2', supplierName: 'Beta (demo)', dueDate: '2026-12-12', amount: '-25.000', documentType: 'DEBIT_NOTE', documentNumber: 'DN-1' }),
      item({ supplierId: 's-3', supplierName: 'Gamma (demo)', dueDate: '2026-12-31', amount: '-5.000', documentType: 'CREDIT_NOTE' }),
      item({ supplierId: 's-4', supplierName: 'Delta (demo)', currency: 'USD', dueDate: '2026-12-14', amount: '262.50', baseAmount: '101.063' })
    ];
    const p = paymentProposal(items, '2026-12-15', scaleOf, 3);
    expect(p.groups.map(g => [g.supplierName, g.currency, g.amount, g.proposed, g.exclusion])).toEqual([
      ['Alpha (demo)', 'OMR', '70.000', true, null],
      ['Beta (demo)', 'OMR', '-5.000', false, 'CREDIT_EXCEEDS_DUE'],
      ['Delta (demo)', 'USD', '262.50', true, null]
    ]);
    expect(p.groups[0]!.items.map(i => i.documentNumber)).toEqual(['PINV-' + (n - 7), 'SCN-1']);
    expect(p.held.map(i => i.amount)).toEqual(['40.000']);
    expect(p.totals).toEqual([
      { currency: 'OMR', amount: '70.000', baseAmount: '70.000' },
      { currency: 'USD', amount: '262.50', baseAmount: '101.063' }
    ]);
    expect(p.baseTotal).toBe('171.063');
  });

  it('proposes nothing when nothing is due', () => {
    const p = paymentProposal([item({ dueDate: '2027-02-01', amount: '10.000' })], '2026-12-15', scaleOf, 3);
    expect(p).toMatchObject({ groups: [], held: [], totals: [], baseTotal: '0.000' });
  });
});
