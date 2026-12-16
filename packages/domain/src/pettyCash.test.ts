import { describe, expect, it } from 'vitest';
import { canTreasury, countDifferencePostingLines, countResult, fundCloseBlockers, voucherErrors, voucherPostingLines } from './index.ts';

const ctx = { voucherLimit: '50', cashAvailable: '200', voucherDate: '2026-12-10', today: '2026-12-16' };

describe('petty cash rules (T-19e)', () => {
  it('checks voucher lines, the limit, the cash on hand, the date and the tax code', () => {
    expect(voucherErrors([{ description: 'Taxi', net: '10', vatRate: '0', taxTreatment: 'OUT_OF_SCOPE' }], ctx, 3)).toEqual([]);
    expect(voucherErrors([], ctx, 3)).toEqual(['Give at least one line']);
    expect(voucherErrors([{ description: 'Pens', net: '48', vatRate: '5', taxTreatment: 'STANDARD' }], ctx, 3)).toEqual(['The voucher comes to 50.400, above the fund\'s limit of 50.000 per voucher (default D-169)']);
    expect(voucherErrors([{ description: 'Pens', net: '40', taxTreatment: 'STANDARD', vatRate: '5' }], { ...ctx, cashAvailable: '30' }, 3)[0]).toMatch(/holds only 30.000/);
    expect(voucherErrors([{ description: 'Pens', net: '4', taxTreatment: 'REVERSE_CHARGE' }], ctx, 3)[0]).toMatch(/reverse-charge/);
    expect(voucherErrors([{ description: 'Pens', net: '4' }], ctx, 3)).toEqual(['Line 1: choose the tax code (default D-171)']);
    expect(voucherErrors([{ description: 'Pens', net: '4', taxTreatment: 'EXEMPT' }], { ...ctx, voucherDate: '2026-12-17' }, 3)).toEqual(['A voucher is not dated in the future']);
  });

  it('posts a voucher Dr expenses and input VAT, Cr the fund', () => {
    const lines = voucherPostingLines({ fundAccountCode: '1015', reference: 'PCV-2026-0001', payee: 'Stationer', lines: [{ accountCode: '6020', description: 'Pens', net: '10.000', vat: '0.500', vatAccountCode: '1050', costCenter: 'CC-ADM' }, { accountCode: '6020', description: 'Taxi', net: '3.000', vat: '0.000' }] }, 3);
    expect(lines.map(l => [l.accountCode, l.debit, l.credit])).toEqual([['6020', '10.000', '0'], ['1050', '0.500', '0'], ['6020', '3.000', '0'], ['1015', '0', '13.500']]);
    expect(lines[0]!.costCenter).toBe('CC-ADM');
    expect(() => voucherPostingLines({ fundAccountCode: '1015', reference: 'x', payee: '', lines: [{ accountCode: '6020', description: 'a', net: '1', vat: '0.050' }] }, 3)).toThrow(/input VAT account/);
  });

  it('computes a count and posts a shortage or an excess', () => {
    expect(countResult('95', '120', '20', 3)).toEqual({ expected: '100.000', difference: '-5.000' });
    expect(countDifferencePostingLines({ fundAccountCode: '1015', differenceAccountCode: '6090', difference: '-5', reference: 'PCD-1' }, 3).map(l => [l.accountCode, l.debit, l.credit])).toEqual([['6090', '5.000', '0'], ['1015', '0', '5.000']]);
    expect(countDifferencePostingLines({ fundAccountCode: '1015', differenceAccountCode: '6090', difference: '2', reference: 'PCD-1' }, 3).map(l => [l.accountCode, l.debit, l.credit])).toEqual([['1015', '2.000', '0'], ['6090', '0', '2.000']]);
    expect(() => countDifferencePostingLines({ fundAccountCode: '1015', differenceAccountCode: '6090', difference: '0', reference: 'x' }, 3)).toThrow();
  });

  it('closes a fund only when it is empty and nothing is open', () => {
    expect(fundCloseBlockers({ openVouchers: 0, openReplenishment: false, glBalance: '0' }, 3)).toEqual([]);
    expect(fundCloseBlockers({ openVouchers: 2, openReplenishment: true, glBalance: '5' }, 3)).toHaveLength(3);
  });

  it('gives custody to AP clerks and finance managers and posting to finance managers and the CFO', () => {
    expect(canTreasury(['ap_clerk'], 'pettycash.custodian')).toBe(true);
    expect(canTreasury(['ap_clerk'], 'pettycash.post')).toBe(false);
    expect(canTreasury(['cfo'], 'pettycash.post')).toBe(true);
    expect(canTreasury(['cfo'], 'pettycash.custodian')).toBe(false);
    expect(canTreasury(['auditor'], 'pettycash.post')).toBe(false);
  });
});
