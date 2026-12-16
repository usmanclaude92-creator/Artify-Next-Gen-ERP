import { describe, expect, it } from 'vitest';
import { CONTROL_VOUCHER_TYPES, MANUAL_JOURNAL_TYPES } from './journal.ts';
import { canO2C, creditCheck, customerInvoicePostingLines, salesLineAmounts, ageReceivables, allocateOldestFirst, allocationErrors, customerReceiptPostingLines, customerCreditNotePostingLines, quotationValidityErrors, quotationExpired, maxDiscountPercent, dunningLevel, dunningLetters, customerStatement } from './o2c.ts';
import { decideApproval } from './policy.ts';
import { leadMoveErrors, opportunityMoveErrors, pipelineByStage, probabilityErrors } from './crm.ts';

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
    expect(CONTROL_VOUCHER_TYPES.AR).toEqual(['AR_INVOICE', 'RECEIPT']);
    const decision = decideApproval({ userId: 'u2', companyId: 'c', roles: ['credit_controller'], approvalLimit: '100000' }, { id: 'r', companyId: 'c', type: 'sales_order_credit_release', amount: '5000', createdBy: 'u1' });
    expect(decision.allowed).toBe(true);
  });
});

describe('customer receipts and allocation (T-18c)', () => {
  it('posts Dr bank, Cr AR for the whole receipt and refuses a zero receipt', () => {
    expect(customerReceiptPostingLines({ bankAccountCode: '1011', arAccountCode: '1020', amount: '1000', reference: 'RCPT-2026-0001', customer: 'Al Noor' }, 3)).toEqual([
      { accountCode: '1011', debit: '1000', credit: '0', description: 'Receipt RCPT-2026-0001 from Al Noor' },
      { accountCode: '1020', debit: '0', credit: '1000', description: 'Receipt RCPT-2026-0001 from Al Noor' }
    ]);
    expect(() => customerReceiptPostingLines({ bankAccountCode: '1011', arAccountCode: '1020', amount: '0', reference: 'R', customer: 'C' }, 3)).toThrow();
  });

  it('suggests oldest due first, never above an item or the amount available', () => {
    const items = [
      { id: 'b', dueDate: '2027-01-30', documentDate: '2026-12-01', outstanding: '300.000' },
      { id: 'a', dueDate: '2027-01-04', documentDate: '2026-12-05', outstanding: '5061.000' },
      { id: 'c', dueDate: '2027-01-04', documentDate: '2026-12-01', outstanding: '0.000' }
    ];
    expect(allocateOldestFirst(items, '5200', 3)).toEqual([
      { itemId: 'a', amount: '5061.000' },
      { itemId: 'b', amount: '139.000' }
    ]);
    expect(allocateOldestFirst(items, '6000', 3).map(a => a.amount)).toEqual(['5061.000', '300.000']);
  });

  it('checks manual allocations against the item and the receipt', () => {
    const items = [{ id: 'a', dueDate: '2027-01-04', documentDate: '2026-12-05', outstanding: '100.000' }];
    expect(allocationErrors([{ itemId: 'a', amount: '100' }], items, '100', 3)).toEqual([]);
    expect(allocationErrors([{ itemId: 'a', amount: '101' }], items, '200', 3).join()).toMatch(/exceeds the 100.000 still open/);
    expect(allocationErrors([{ itemId: 'a', amount: '90' }], items, '50', 3).join()).toMatch(/exceed the 50.000 available/);
    expect(allocationErrors([{ itemId: 'x', amount: '1' }], items, '50', 3).join()).toMatch(/not an open invoice/);
  });

  it('ages receivables by customer with unapplied cash apart', () => {
    const report = ageReceivables(
      [
        { customerId: 'c1', customerName: 'Al Noor', dueDate: '2026-12-20', outstanding: '100' },
        { customerId: 'c1', customerName: 'Al Noor', dueDate: '2026-10-01', outstanding: '50' }
      ],
      [{ customerId: 'c2', customerName: 'Batinah', amount: '30' }],
      '2026-12-15',
      3
    );
    expect(report.rows.map(r => [r.customerName, r.buckets.CURRENT, r.buckets.DAYS_61_90, r.unapplied, r.net])).toEqual([
      ['Al Noor', '100.000', '50.000', '0.000', '150.000'],
      ['Batinah', '0.000', '0.000', '30.000', '-30.000']
    ]);
    expect(report.net).toBe('120.000');
  });
});

describe('customer credit note posting (O2C-CRN-1, T-18d)', () => {
  it('mirrors the invoice: Dr revenue and output VAT, Cr AR control', () => {
    const lines = customerCreditNotePostingLines({ lines: [{ accountCode: '4030', net: '200.000', description: 'Credit, visit' }], vat: [{ accountCode: '2020', amount: '10.000' }], arAccountCode: '1020', gross: '210.000', reference: 'SCN-2026-0001', customer: 'Demo' }, 3);
    expect(lines.map(l => [l.accountCode, l.debit, l.credit])).toEqual([
      ['1020', '0', '210.000'],
      ['4030', '200.000', '0'],
      ['2020', '10.000', '0']
    ]);
    expect(() => customerCreditNotePostingLines({ lines: [], vat: [], arAccountCode: '1020', gross: '0', reference: 'x', customer: 'x' }, 3)).toThrow();
  });
});

describe('quotations (T-18e, D-111, D-112, D-115)', () => {
  it('limits validity to the quotation date up to 90 days later and knows when it expired', () => {
    expect(quotationValidityErrors('2026-12-10', '2026-12-10')).toEqual([]);
    expect(quotationValidityErrors('2026-12-10', '2027-03-10')).toEqual([]);
    expect(quotationValidityErrors('2026-12-10', '2027-03-11')[0]).toMatch(/at most 90 days/);
    expect(quotationValidityErrors('2026-12-10', '2026-12-09')[0]).toMatch(/before its own date/);
    expect(quotationExpired('2026-12-31', '2026-12-31')).toBe(false);
    expect(quotationExpired('2026-12-31', '2027-01-01')).toBe(true);
  });
  it('reports the largest discount and gives quote rights only to sales and approval roles', () => {
    expect(maxDiscountPercent([{ discountPercent: '5' }, { discountPercent: '12.5' }, { discountPercent: '0' }])).toBe('12.5000');
    expect(maxDiscountPercent([])).toBe('0.0000');
    expect(canO2C(['sales_rep'], 'quote.create')).toBe(true);
    expect(canO2C(['sales_rep'], 'quote.approve')).toBe(false);
    expect(canO2C(['credit_controller'], 'quote.approve')).toBe(false);
    expect(canO2C(['finance_manager'], 'quote.approve')).toBe(true);
    expect(canO2C(['ar_clerk'], 'quote.create')).toBe(false);
  });
});

describe('dunning and statements (T-18f, D-116 to D-119)', () => {
  it('levels by the oldest overdue item and lists only overdue items', () => {
    expect([0, 1, 30, 31, 60, 61].map(dunningLevel)).toEqual([0, 1, 1, 2, 2, 3]);
    const items = [
      { openItemId: 'a', customerId: 'c1', customerName: 'One', invoiceNumber: 'INV-1', dueDate: '2026-10-01', outstanding: '100.000' },
      { openItemId: 'b', customerId: 'c1', customerName: 'One', invoiceNumber: 'INV-2', dueDate: '2026-12-01', outstanding: '50.000' },
      { openItemId: 'c', customerId: 'c1', customerName: 'One', invoiceNumber: 'INV-3', dueDate: '2027-01-01', outstanding: '70.000' },
      { openItemId: 'd', customerId: 'c2', customerName: 'Two', invoiceNumber: 'INV-4', dueDate: '2026-12-10', outstanding: '0.000' }
    ];
    const letters = dunningLetters(items, [{ customerId: 'c1', amount: '20.000' }], '2026-12-15', 3);
    expect(letters).toHaveLength(1);
    expect(letters[0]).toMatchObject({ level: 3, oldestDaysOverdue: 75, overdueAmount: '150.000', unappliedCredit: '20.000' });
    expect(letters[0]!.items.map(i => i.invoiceNumber)).toEqual(['INV-1', 'INV-2']);
  });
  it('fails the credit check past 60 days overdue', () => {
    const base = { creditLimit: '1000', openItems: '0', otherOrders: '0', orderAmount: '10', onHold: false };
    expect(creditCheck({ ...base, oldestOverdueDays: 60 }, 3).withinLimit).toBe(true);
    expect(creditCheck({ ...base, oldestOverdueDays: 61 }, 3).reasons[0]).toMatch(/61 days overdue/);
  });
  it('builds a statement with opening, running and closing balances', () => {
    const st = customerStatement(
      [
        { date: '2026-10-01', kind: 'INVOICE', reference: 'INV-1', debit: '100', credit: '0' },
        { date: '2026-11-05', kind: 'RECEIPT', reference: 'RCPT-1', debit: '0', credit: '40' },
        { date: '2026-11-02', kind: 'INVOICE', reference: 'INV-2', debit: '10', credit: '0' }
      ],
      '2026-11-01',
      '2026-11-30',
      3
    );
    expect(st).toMatchObject({ openingBalance: '100.000', totalDebit: '10.000', totalCredit: '40.000', closingBalance: '70.000' });
    expect(st.lines.map(l => l.balance)).toEqual(['110.000', '70.000']);
  });
});

describe('CRM (T-18g)', () => {
  it('moves leads only along NEW -> QUALIFIED -> CONVERTED or to DISQUALIFIED', () => {
    expect(leadMoveErrors('NEW', 'QUALIFIED')).toEqual([]);
    expect(leadMoveErrors('NEW', 'CONVERTED')[0]).toMatch(/cannot become converted/);
    expect(leadMoveErrors('QUALIFIED', 'DISQUALIFIED')).toEqual([]);
    expect(leadMoveErrors('CONVERTED', 'NEW')[0]).toMatch(/no longer change/);
  });

  it('closes opportunities for good and wins them only for a customer', () => {
    expect(opportunityMoveErrors('PROSPECTING', 'NEGOTIATION', false)).toEqual([]);
    expect(opportunityMoveErrors('PROPOSAL', 'WON', false)[0]).toMatch(/customer/);
    expect(opportunityMoveErrors('PROPOSAL', 'WON', true)).toEqual([]);
    expect(opportunityMoveErrors('LOST', 'PROSPECTING', true)[0]).toMatch(/no longer change/);
    expect(probabilityErrors(101)).toHaveLength(1);
    expect(probabilityErrors(40)).toEqual([]);
  });

  it('weights the pipeline by probability', () => {
    const p = pipelineByStage([
      { stage: 'PROPOSAL', amount: '1000.000', probability: 40 },
      { stage: 'PROPOSAL', amount: '333.333', probability: 50 },
      { stage: 'WON', amount: '50.000', probability: 100 }
    ], 3);
    expect(p.find(s => s.stage === 'PROPOSAL')).toEqual({ stage: 'PROPOSAL', count: 2, amount: '1333.333', weighted: '566.667' });
    expect(p.find(s => s.stage === 'LOST')!.count).toBe(0);
  });
});

describe('foreign-currency invoices (T-18h)', () => {
  it('debits AR in the currency at the rate and balances in base, with conversion rounding to FX', async () => {
    const { foreignCustomerInvoicePostingLines } = await import('./o2c.ts');
    const lines = foreignCustomerInvoicePostingLines(
      { lines: [{ accountCode: '4020', net: '333.33', description: 'A' }, { accountCode: '4030', net: '666.67', description: 'B' }], vat: [{ accountCode: '2020', amount: '50.00' }], arAccountCode: '1021', fxAccountCode: '6050', gross: '1050.00', currency: 'USD', rate: '0.385', reference: 'INV-1', customer: 'X' },
      2,
      3
    );
    expect(lines[0]).toMatchObject({ accountCode: '1021', debit: '1050.00', currency: 'USD', rate: '0.385' });
    // 1050 × 0.385 = 404.250; 333.33 → 128.332, 666.67 → 256.668, 50 → 19.250: sums exactly, so no rounding line.
    expect(lines.map(l => l.credit)).toEqual(['0', '128.332', '256.668', '19.250']);
    const odd = foreignCustomerInvoicePostingLines(
      { lines: [{ accountCode: '4020', net: '0.01', description: 'A' }, { accountCode: '4030', net: '0.01', description: 'B' }], vat: [], arAccountCode: '1021', fxAccountCode: '6050', gross: '0.02', currency: 'USD', rate: '0.25', reference: 'INV-2', customer: 'X' },
      2,
      3
    );
    expect(odd.at(-1)).toMatchObject({ accountCode: '6050', debit: '0.001' });
  });
});
