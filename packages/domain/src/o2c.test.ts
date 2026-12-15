import { describe, expect, it } from 'vitest';
import { CONTROL_VOUCHER_TYPES, MANUAL_JOURNAL_TYPES } from './journal.ts';
import { canO2C, creditCheck, customerInvoicePostingLines, salesLineAmounts } from './o2c.ts';
import { decideApproval } from './policy.ts';

// Plan T-18a (docs/adr/0007-t18-order-to-cash-plan.md, defaults D-89 to D-99).
describe('order-to-cash rules', () => {
  it('prices a sales line per line: list, discount, net, VAT and gross to the baisa', () => {
    expect(salesLineAmounts({ quantity: '3', unitPrice: '12.345', discountPercent: '10', vatRate: '5' }, 3)).toEqual({ list: '37.035', discount: '3.704', net: '33.331', vat: '1.667', gross: '34.998' });
    expect(salesLineAmounts({ quantity: '1', unitPrice: '100', discountPercent: '0', vatRate: '0' }, 3)).toEqual({ list: '100.000', discount: '0.000', net: '100.000', vat: '0.000', gross: '100.000' });
  });

  it('checks exposure against the limit, including other orders and a manual hold', () => {
    const within = creditCheck({ creditLimit: '10000', openItems: '4000', otherOrders: '1000', orderAmount: '5000', onHold: false }, 3);
    expect(within).toEqual({ exposure: '10000.000', available: '0.000', withinLimit: true, reasons: [] });
    const over = creditCheck({ creditLimit: '10000', openItems: '4000', otherOrders: '1000', orderAmount: '5000.001', onHold: false }, 3);
    expect(over.withinLimit).toBe(false);
    expect(over.reasons[0]).toContain('by 0.001');
    expect(creditCheck({ creditLimit: '10000', openItems: '0', otherOrders: '0', orderAmount: '1', onHold: true }, 3).withinLimit).toBe(false);
    expect(creditCheck({ creditLimit: '0', openItems: '0', otherOrders: '0', orderAmount: '1', onHold: false }, 3).withinLimit).toBe(false);
  });

  it('posts a customer invoice: Dr AR gross, Cr revenue per line, Cr output VAT per account', () => {
    const lines = customerInvoicePostingLines(
      {
        lines: [
          { accountCode: '4020', net: '900.000', description: 'Line 1', profitCenter: 'PC-1' },
          { accountCode: '4030', net: '100.000', description: 'Line 2' }
        ],
        vat: [{ accountCode: '2020', amount: '45.000' }],
        arAccountCode: '1020',
        gross: '1045.000',
        reference: 'INV-0001',
        customer: 'Demo customer'
      },
      3
    );
    expect(lines.map(l => [l.accountCode, l.debit, l.credit])).toEqual([
      ['1020', '1045.000', '0'],
      ['4020', '0', '900.000'],
      ['4030', '0', '100.000'],
      ['2020', '0', '45.000']
    ]);
    expect(lines[1]!.profitCenter).toBe('PC-1');
    expect(() => customerInvoicePostingLines({ lines: [{ accountCode: '4020', net: '1', description: 'x' }], vat: [], arAccountCode: '1020', gross: '2', reference: 'r', customer: 'c' }, 3)).toThrow(/not net/);
    expect(() => customerInvoicePostingLines({ lines: [], vat: [], arAccountCode: '1020', gross: '0', reference: 'r', customer: 'c' }, 3)).toThrow(/positive/);
  });

  it('keeps sales roles out of the ledger and AR control locked to its sub-ledger (D-94, D-95)', () => {
    expect(canO2C(['sales_rep'], 'so.create')).toBe(true);
    expect(canO2C(['sales_rep'], 'credit.release')).toBe(false);
    expect(canO2C(['dispatcher'], 'invoice.post')).toBe(false);
    expect(canO2C(['buyer'], 'view')).toBe(false);
    expect(canO2C(['credit_controller'], 'credit.release')).toBe(true);
    expect(MANUAL_JOURNAL_TYPES).not.toContain('AR_INVOICE');
    expect(CONTROL_VOUCHER_TYPES.AR).toEqual(['AR_INVOICE']);
    const decision = decideApproval({ userId: 'u2', companyId: 'c', roles: ['credit_controller'], approvalLimit: '100000' }, { id: 'r', companyId: 'c', type: 'sales_order_credit_release', amount: '5000', createdBy: 'u1' });
    expect(decision.allowed).toBe(true);
  });
});
