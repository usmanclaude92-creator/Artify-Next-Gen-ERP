import { describe, expect, it } from 'vitest';
import { applyHeldCheques, buildForecast, forecastWeeks, weekIndex, type ForecastInput } from './cashForecast.ts';

const empty = (over: Partial<ForecastInput> = {}): ForecastInput => ({
  asOf: '2026-12-17', // a Thursday
  weeks: 13,
  currency: 'OMR',
  scale: 3,
  accounts: [{ id: 'a', code: 'BA-OPER', name: 'Operating', kind: 'BANK', bookBalance: '1000', lastReconciledDate: null, lastReconciledBalance: null }],
  payables: [],
  payments: [],
  receivables: [],
  cheques: [],
  ...over
});

describe('13-week cash-flow forecast (T-19h)', () => {
  it('builds week 1 to the next Sunday, then Monday to Sunday', () => {
    const w = forecastWeeks('2026-12-17', 3);
    expect(w).toEqual([
      { week: 1, startDate: '2026-12-17', endDate: '2026-12-20' },
      { week: 2, startDate: '2026-12-21', endDate: '2026-12-27' },
      { week: 3, startDate: '2026-12-28', endDate: '2027-01-03' }
    ]);
    expect(forecastWeeks('2026-12-20', 1)[0]).toEqual({ week: 1, startDate: '2026-12-20', endDate: '2026-12-20' });
    expect(weekIndex(w, '2026-01-01')).toBe(0);
    expect(weekIndex(w, '2026-12-21')).toBe(1);
    expect(weekIndex(w, '2027-01-04')).toBeNull();
  });

  it('carries the opening balance through flat weeks when nothing is due', () => {
    const f = buildForecast(empty());
    expect(f.rows).toHaveLength(13);
    expect(f.rows.every(r => r.closing === '1000.000' && r.net === '0.000')).toBe(true);
    expect(f.accounts[0]!.neverReconciled).toBe(true);
    expect(buildForecast(empty({ weeks: 40 })).rows).toHaveLength(13);
  });

  it('places payables by due date, overdue in week 1, leaves out held and paid-through items, and counts approved payments by date', () => {
    const f = buildForecast(
      empty({
        payables: [
          { id: 'p1', number: 'SI-1', supplierName: 'A', dueDate: '2026-11-30', currency: 'OMR', outstanding: '100', onHold: false, inApprovedPayment: false },
          { id: 'p2', number: 'SI-2', supplierName: 'A', dueDate: '2026-12-23', currency: 'OMR', outstanding: '200', onHold: false, inApprovedPayment: false },
          { id: 'p3', number: 'SN-1', supplierName: 'A', dueDate: '2026-12-23', currency: 'OMR', outstanding: '-50', onHold: false, inApprovedPayment: false },
          { id: 'p4', number: 'SI-3', supplierName: 'B', dueDate: '2026-12-23', currency: 'OMR', outstanding: '70', onHold: true, inApprovedPayment: false },
          { id: 'p5', number: 'SI-4', supplierName: 'B', dueDate: '2026-12-18', currency: 'OMR', outstanding: '300', onHold: false, inApprovedPayment: true },
          { id: 'p6', number: 'SI-5', supplierName: 'C', dueDate: '2026-12-18', currency: 'USD', outstanding: '40', onHold: false, inApprovedPayment: false }
        ],
        payments: [
          { id: 'y1', number: 'draft', supplierName: 'B', paymentDate: '2026-12-29', currency: 'OMR', amount: '300', status: 'APPROVED', postDatedCheque: true },
          { id: 'y2', number: 'draft', supplierName: 'B', paymentDate: '2026-12-18', currency: 'OMR', amount: '25', status: 'DRAFT', postDatedCheque: false }
        ]
      })
    );
    expect(f.rows[0]!.payables).toBe('100.000');
    expect(f.rows[1]!.payables).toBe('150.000');
    expect(f.rows[2]!.payments).toBe('300.000');
    expect(f.rows[2]!.closing).toBe('450.000');
    expect(f.excluded).toMatchObject({ heldPayables: '70.000', unapprovedPayments: '25.000', foreignCurrency: [{ currency: 'USD', payables: '40.000' }] });
    for (const r of f.rows) expect(r.outflows).toBe((Number(r.documents.filter(d => d.kind === 'PAYABLE' || d.kind === 'PAYMENT').reduce((t, d) => t + Number(d.amount), 0))).toFixed(3));
  });

  it('places receivables by due date, leaves overdue ones out, and lets held cheques replace the same customer items', () => {
    const items = [
      { id: 'r1', number: 'INV-1', customerId: 'c1', customerName: 'X', dueDate: '2026-12-01', currency: 'OMR', outstanding: '100' },
      { id: 'r2', number: 'INV-2', customerId: 'c1', customerName: 'X', dueDate: '2026-12-24', currency: 'OMR', outstanding: '400' },
      { id: 'r3', number: 'INV-3', customerId: 'c2', customerName: 'Y', dueDate: '2026-11-01', currency: 'OMR', outstanding: '90' }
    ];
    const cheques = [{ id: 'k1', number: 'CHQR-1', customerId: 'c1', customerName: 'X', chequeDate: '2027-01-05', currency: 'OMR', amount: '250', status: 'HELD' as const }];
    expect(applyHeldCheques(items, cheques, 3).map(i => [i.id, i.outstanding])).toEqual([
      ['r3', '90.000'],
      ['r2', '250.000']
    ]);
    const f = buildForecast(empty({ receivables: items, cheques: [...cheques, { id: 'k2', number: 'CHQR-2', customerId: 'c2', customerName: 'Y', chequeDate: '2026-12-10', currency: 'OMR', amount: '60', status: 'DEPOSITED' }] }));
    expect(f.rows[0]!.cheques).toBe('60.000');
    expect(f.rows[1]!.receivables).toBe('250.000');
    expect(f.rows[3]!.cheques).toBe('250.000');
    expect(f.excluded.overdueReceivables).toBe('90.000');
    expect(f.totals.inflows).toBe('560.000');
    expect(f.totals.closing).toBe('1560.000');
  });

  it('flags weeks that close below zero and totals what falls after the horizon', () => {
    const f = buildForecast(
      empty({
        weeks: 2,
        payables: [
          { id: 'p1', number: 'SI-1', supplierName: 'A', dueDate: '2026-12-22', currency: 'OMR', outstanding: '1500', onHold: false, inApprovedPayment: false },
          { id: 'p2', number: 'SI-2', supplierName: 'A', dueDate: '2027-03-01', currency: 'OMR', outstanding: '10', onHold: false, inApprovedPayment: false }
        ]
      })
    );
    expect(f.negativeWeeks).toEqual([2]);
    expect(f.rows[1]!.closing).toBe('-500.000');
    expect(f.afterHorizon.outflows).toBe('10.000');
  });
});
