import { describe, expect, it } from 'vitest';
import { canMoveReceivedCheque, chequesDue, depositErrors, dueWindowEnd, postDatedIssueErrors, receivedChequeErrors } from './postDatedCheques.ts';

describe('post-dated cheques (T-19f)', () => {
  it('checks a received cheque (D-178)', () => {
    expect(receivedChequeErrors({ amount: '100.000', chequeDate: '2027-01-10', receivedDate: '2026-12-17', drawerBank: 'Bank Muscat', chequeNumber: '000123' }, '2026-12-17', 3)).toEqual([]);
    expect(receivedChequeErrors({ amount: '0', chequeDate: '2027-01-10', receivedDate: '2026-12-18', drawerBank: ' ', chequeNumber: '' }, '2026-12-17', 3)).toHaveLength(4);
  });

  it('deposits only a held cheque on or after its date and not in the future (D-179)', () => {
    expect(depositErrors({ status: 'HELD', chequeDate: '2026-12-10' }, '2026-12-17', '2026-12-17')).toEqual([]);
    expect(depositErrors({ status: 'HELD', chequeDate: '2026-12-20' }, '2026-12-17', '2026-12-17')[0]).toContain('on or after');
    expect(depositErrors({ status: 'DEPOSITED', chequeDate: '2026-12-10' }, '2026-12-18', '2026-12-17')).toHaveLength(2);
  });

  it('allows only the listed moves (D-179 to D-183)', () => {
    expect(canMoveReceivedCheque('HELD', 'DEPOSITED')).toBe(true);
    expect(canMoveReceivedCheque('DEPOSITED', 'HELD')).toBe(true);
    expect(canMoveReceivedCheque('CLEARED', 'BOUNCED')).toBe(false);
    expect(canMoveReceivedCheque('HELD', 'BOUNCED')).toBe(false);
  });

  it('lists cheques due within the window, overdue first (D-186)', () => {
    expect(dueWindowEnd('2026-12-28', 7)).toBe('2027-01-04');
    const due = chequesDue([{ id: 'a', chequeDate: '2026-12-30' }, { id: 'b', chequeDate: '2026-12-01' }, { id: 'c', chequeDate: '2027-02-01' }], '2026-12-28');
    expect(due.map(d => [d.id, d.overdue])).toEqual([['b', true], ['a', false]]);
  });

  it('issues only an approved cheque payment dated after today, outside a run (D-184)', () => {
    expect(postDatedIssueErrors({ status: 'APPROVED', method: 'CHEQUE', paymentDate: '2026-12-20', inRun: false }, '2026-12-17')).toEqual([]);
    expect(postDatedIssueErrors({ status: 'SUBMITTED', method: 'TRANSFER', paymentDate: '2026-12-17', inRun: true }, '2026-12-17')).toHaveLength(4);
  });
});
