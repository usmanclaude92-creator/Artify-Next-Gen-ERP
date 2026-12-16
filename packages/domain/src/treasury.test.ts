import { describe, expect, it } from 'vitest';
import { CONTROL_VOUCHER_TYPES } from './journal.ts';
import { canTreasury, maskAccountNumber, payInFull, paymentAllocationErrors, settle, signatoryErrors, supplierPaymentPostingLines, type PaymentItem } from './treasury.ts';

// Plan T-19a (docs/adr/0008-t19-banking-treasury-plan.md, defaults D-129 to D-138).
const item = (over: Partial<PaymentItem>): PaymentItem => ({ id: 'i1', supplierId: 's1', currency: 'OMR', amount: '1050.000', settled: '0', onHold: false, inOtherPayment: false, ...over });
const payment = { supplierId: 's1', currency: 'OMR' };

describe('treasury rules', () => {
  it('gives entry, approval and release to separate roles', () => {
    expect(canTreasury(['ap_clerk'], 'payment.enter')).toBe(true);
    expect(canTreasury(['ap_clerk'], 'payment.approve')).toBe(false);
    expect(canTreasury(['ap_clerk'], 'payment.release')).toBe(false);
    expect(canTreasury(['finance_manager'], 'bank.manage')).toBe(true);
    expect(canTreasury(['auditor'], 'view')).toBe(true);
    expect(canTreasury(['auditor'], 'payment.enter')).toBe(false);
    expect(canTreasury(['buyer'], 'view')).toBe(false);
  });

  it('masks account numbers to the last four characters', () => {
    expect(maskAccountNumber('0123 4567 8901 2345')).toBe('••••••••2345');
    expect(maskAccountNumber('OM81 0270 0000 0000 1234 5678')).toBe('••••••••5678');
    expect(maskAccountNumber('123')).toBe('•••');
    expect(maskAccountNumber(null)).toBe('');
  });

  it('accepts invoices paid in part or in full and credit notes netted against them', () => {
    const items = [item({}), item({ id: 'c1', amount: '-105.000' })];
    expect(paymentAllocationErrors([{ itemId: 'i1', amount: '1050' }, { itemId: 'c1', amount: '-105' }], items, payment, 3)).toEqual([]);
    expect(paymentAllocationErrors([{ itemId: 'i1', amount: '500' }], items, payment, 3)).toEqual([]);
    expect(payInFull(items, 3)).toEqual([
      { itemId: 'i1', amount: '1050.000' },
      { itemId: 'c1', amount: '-105.000' }
    ]);
  });

  it('refuses overpayment, wrong signs, held items, other suppliers, duplicates and a non-positive total', () => {
    const items = [item({ settled: '50' }), item({ id: 'c1', amount: '-2000.000' }), item({ id: 'h1', onHold: true }), item({ id: 'o1', supplierId: 's2' }), item({ id: 'd1', inOtherPayment: true }), item({ id: 'u1', currency: 'USD' })];
    expect(paymentAllocationErrors([{ itemId: 'i1', amount: '1000.001' }], items, payment, 3)[0]).toMatch(/exceeds the 1000.000 still open/);
    expect(paymentAllocationErrors([{ itemId: 'i1', amount: '-1' }], items, payment, 3).join()).toMatch(/positive amount/);
    expect(paymentAllocationErrors([{ itemId: 'h1', amount: '1' }], items, payment, 3).join()).toMatch(/on hold/);
    expect(paymentAllocationErrors([{ itemId: 'o1', amount: '1' }], items, payment, 3).join()).toMatch(/payment supplier/);
    expect(paymentAllocationErrors([{ itemId: 'd1', amount: '1' }], items, payment, 3).join()).toMatch(/another payment/);
    expect(paymentAllocationErrors([{ itemId: 'u1', amount: '1' }], items, payment, 3).join()).toMatch(/in OMR/);
    expect(paymentAllocationErrors([{ itemId: 'i1', amount: '100' }, { itemId: 'c1', amount: '-200' }], items, payment, 3).join()).toMatch(/total must be positive/);
    expect(paymentAllocationErrors([{ itemId: 'i1', amount: '1' }, { itemId: 'i1', amount: '1' }], items, payment, 3).join()).toMatch(/once/);
    expect(paymentAllocationErrors([], items, payment, 3)).toEqual(['Choose at least one open item to pay']);
  });

  it('lets only an active signatory within limit release on the payment date', () => {
    const sigs = [{ userId: 'u1', isActive: true, validFrom: '2026-01-01', validTo: null, limit: '100000' }, { userId: 'u2', isActive: true, validFrom: '2026-01-01', validTo: '2026-06-30', limit: '100000' }];
    expect(signatoryErrors(sigs, 'u1', '100000', '2026-12-10', 3)).toEqual([]);
    expect(signatoryErrors(sigs, 'u1', '100000.001', '2026-12-10', 3)[0]).toMatch(/signing limit/);
    expect(signatoryErrors(sigs, 'u2', '1', '2026-12-10', 3)[0]).toMatch(/not an active signatory/);
    expect(signatoryErrors(sigs, 'u3', '1', '2026-12-10', 3)[0]).toMatch(/not an active signatory/);
  });

  it('posts Dr AP control, Cr bank for the net amount (rule TR-PAY-1)', () => {
    expect(supplierPaymentPostingLines({ bankAccountCode: '1011', apAccountCode: '2010', amount: '945.000', reference: 'PAY-2026-0001', supplier: 'S' }, 3)).toEqual([
      { accountCode: '2010', debit: '945.000', credit: '0', description: 'Payment PAY-2026-0001 to S' },
      { accountCode: '1011', debit: '0', credit: '945.000', description: 'Payment PAY-2026-0001 to S' }
    ]);
    expect(() => supplierPaymentPostingLines({ bankAccountCode: '1011', apAccountCode: '2010', amount: '0', reference: 'x', supplier: 'S' }, 3)).toThrow();
    expect(settle({ amount: '-105.000', settled: '0' }, '-105', 3)).toEqual({ settled: '-105.000', closed: true });
    expect(settle({ amount: '1050.000', settled: '0' }, '500', 3)).toEqual({ settled: '500.000', closed: false });
  });

  it('opens AP control to payments and bank accounts to payments, receipts, transfers, bank entries and petty cash only', () => {
    expect(CONTROL_VOUCHER_TYPES.AP).toEqual(['AP_INVOICE', 'PAYMENT']);
    expect(CONTROL_VOUCHER_TYPES.BANK).toEqual(['PAYMENT', 'RECEIPT', 'BANK_TRANSFER', 'BANK_ENTRY', 'PETTY_CASH']);
  });
});
