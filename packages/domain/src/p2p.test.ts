import { describe, expect, it } from 'vitest';
import {
  canP2P,
  closeBlockers,
  inspectionErrors,
  shortClosedQty,
  creditNotePostingLines,
  foreignInvoicePostingLines,
  proportionalBase,
  dueDate,
  invoicePostingLines,
  lineAmounts,
  matchInvoice,
  multiplyAndRound,
  percentOf,
  prepareJournalLines,
  receiptPostingLines,
  returnPostingLines,
  sumDecimal,
  type JournalContext,
  type MatchLineInput
} from './index.ts';

// Plan T-17a: procure-to-pay arithmetic, three-way match and posting rules.

const zero = { pricePercent: '0', quantityPercent: '0', vatAmount: '0' };
const line = (over: Partial<MatchLineInput> = {}): MatchLineInput => ({
  lineNo: 1,
  quantity: '10',
  unitPrice: '25.5',
  vatRate: '5.0000',
  po: { unitPrice: '25.500000', acceptedQty: '10.000', invoicedQty: '0.000' },
  ...over
});

describe('decimal multiplication', () => {
  it('rounds half-up away from zero to the requested scale', () => {
    expect(multiplyAndRound('3', '0.3335', 3)).toBe('1.001'); // 1.0005
    expect(multiplyAndRound('-3', '0.3335', 3)).toBe('-1.001');
    expect(multiplyAndRound('2', '0.0002', 3)).toBe('0.000'); // 0.0004
    expect(multiplyAndRound('1.5', '2', 3)).toBe('3.000');
  });

  it('stays exact above 2^53 baisa', () => {
    expect(multiplyAndRound('9007199254740993.123', '1', 3)).toBe('9007199254740993.123');
    expect(percentOf('9007199254740993.000', '5', 3)).toBe('450359962737049.650');
  });

  it('computes line net and VAT on the net', () => {
    expect(lineAmounts({ quantity: '3', unitPrice: '1.111111', vatRate: '5' }, 3)).toEqual({ net: '3.333', vat: '0.167' });
    expect(lineAmounts({ quantity: '1', unitPrice: '0.010', vatRate: '5' }, 3)).toEqual({ net: '0.010', vat: '0.001' }); // 0.0005 rounds up
  });
});

describe('three-way match', () => {
  const stated = { net: '255.000', vat: '12.750', gross: '267.750' };

  it('matches an invoice equal to the PO price and the received quantity', () => {
    const r = matchInvoice({ lines: [line()], stated, tolerances: zero, scale: 3 });
    expect(r.outcome).toBe('MATCHED');
    expect(r.errors).toEqual([]);
    expect(r.computed).toEqual({ net: '255.000', vat: '12.750', gross: '267.750' });
  });

  it('gives an exception for a price difference with zero tolerance, and accepts it within a tolerance', () => {
    const l = line({ unitPrice: '25.6' });
    const s = { net: '256.000', vat: '12.800', gross: '268.800' };
    expect(matchInvoice({ lines: [l], stated: s, tolerances: zero, scale: 3 }).outcome).toBe('EXCEPTION');
    expect(matchInvoice({ lines: [l], stated: s, tolerances: { ...zero, pricePercent: '1' }, scale: 3 }).outcome).toBe('WITHIN_TOLERANCE');
  });

  it('counts quantities already invoiced against the received quantity', () => {
    const r = matchInvoice({ lines: [line({ quantity: '4', po: { unitPrice: '25.5', acceptedQty: '10', invoicedQty: '7' } })], stated: { net: '102.000', vat: '5.100', gross: '107.100' }, tolerances: zero, scale: 3 });
    expect(r.outcome).toBe('EXCEPTION');
    expect(r.exceptions[0]).toMatch(/more than the 3.000 received and not yet invoiced/);
  });

  it('refuses totals that do not add up, whatever the tolerance', () => {
    const r = matchInvoice({ lines: [line()], stated: { net: '255.000', vat: '12.750', gross: '267.000' }, tolerances: zero, scale: 3 });
    expect(r.errors[0]).toMatch(/does not add up/);
    const lines = matchInvoice({ lines: [line()], stated: { net: '250.000', vat: '12.750', gross: '262.750' }, tolerances: zero, scale: 3 });
    expect(lines.errors[0]).toMatch(/lines total 255.000 net/);
  });

  it('compares the supplier VAT with the tax codes', () => {
    const r = matchInvoice({ lines: [line()], stated: { net: '255.000', vat: '12.760', gross: '267.760' }, tolerances: zero, scale: 3 });
    expect(r.outcome).toBe('EXCEPTION');
    expect(matchInvoice({ lines: [line()], stated: { net: '255.000', vat: '12.760', gross: '267.760' }, tolerances: { ...zero, vatAmount: '0.010' }, scale: 3 }).outcome).toBe('WITHIN_TOLERANCE');
  });
});

describe('posting rules', () => {
  const ctx: JournalContext = {
    baseCurrency: 'OMR',
    currencyScale: () => 3,
    accounts: [
      { id: '1', code: '6040', name: 'IT', isActive: true, childCodes: [] },
      { id: '2', code: '2015', name: 'GR/IR', isActive: true, childCodes: [], controlKind: 'GRIR' },
      { id: '3', code: '2010', name: 'AP', isActive: true, childCodes: [], controlKind: 'AP' },
      { id: '4', code: '1050', name: 'VAT', isActive: true, childCodes: [] }
    ]
  };

  it('posts a receipt as Dr line account, Cr GR/IR, balanced', () => {
    const lines = receiptPostingLines([{ accountCode: '6040', value: '255.000', description: 'Laptops' }], '2015', 'GRN-2026-0001', 3);
    const r = prepareJournalLines(lines, ctx, { post: true, voucherType: 'GOODS_RECEIPT' });
    expect(r.ok).toBe(true);
  });

  it('posts an invoice with the price difference to the line account and VAT to the input account', () => {
    const lines = invoicePostingLines(
      { lines: [{ accountCode: '6040', clearing: '255.000', net: '256.000', description: 'Laptops' }], vat: [{ accountCode: '1050', amount: '12.800' }], grirAccountCode: '2015', apAccountCode: '2010', gross: '268.800', reference: 'PINV-2026-0001', supplier: 'S' },
      3
    );
    expect(lines.map(l => [l.accountCode, l.debit, l.credit])).toEqual([
      ['2015', '255.000', '0'],
      ['6040', '1.000', '0'],
      ['1050', '12.800', '0'],
      ['2010', '0', '268.800']
    ]);
    expect(sumDecimal(lines.map(l => l.debit), 3)).toBe('268.800');
    expect(prepareJournalLines(lines, ctx, { post: true, voucherType: 'AP_INVOICE' }).ok).toBe(true);
  });

  it('posts a return as Dr GR/IR, Cr the line account (T-17d)', () => {
    const lines = returnPostingLines([{ accountCode: '6040', value: '85.000', description: 'Laptops' }], '2015', 'PRET-2026-0001', 3);
    expect(lines.map(l => [l.accountCode, l.debit, l.credit])).toEqual([
      ['2015', '85.000', '0'],
      ['6040', '0', '85.000']
    ]);
    expect(prepareJournalLines(lines, ctx, { post: true, voucherType: 'GOODS_RECEIPT' }).ok).toBe(true);
  });

  it('posts a credit note as the invoice in reverse, balanced (T-17d)', () => {
    const lines = creditNotePostingLines(
      { lines: [{ accountCode: '6040', clearing: '85.000', net: '90.000', description: 'Laptops' }, { accountCode: '6040', clearing: '0', net: '10.000', description: 'Price' }], vat: [{ accountCode: '1050', amount: '5.000' }], grirAccountCode: '2015', apAccountCode: '2010', gross: '105.000', reference: 'PCN-2026-0001', supplier: 'S' },
      3
    );
    expect(lines.map(l => [l.accountCode, l.debit, l.credit])).toEqual([
      ['2010', '105.000', '0'],
      ['2015', '0', '85.000'],
      ['6040', '0', '5.000'],
      ['6040', '0', '10.000'],
      ['1050', '0', '5.000']
    ]);
    expect(sumDecimal(lines.map(l => l.credit), 3)).toBe('105.000');
    expect(prepareJournalLines(lines, ctx, { post: true, voucherType: 'AP_INVOICE' }).ok).toBe(true);
  });

  it('refuses control accounts on manual journals, but not on their sub-ledger postings or reversals', () => {
    const manual = prepareJournalLines([{ accountCode: '6040', debit: '1', credit: '0' }, { accountCode: '2010', debit: '0', credit: '1' }], ctx, { post: true, voucherType: 'GENERAL' });
    expect(manual.ok).toBe(false);
    if (!manual.ok) expect(manual.errors[0]).toMatch(/2010 AP is a sub-ledger control account; it is posted only from supplier invoices/);
    expect(prepareJournalLines([{ accountCode: '6040', debit: '1', credit: '0' }, { accountCode: '2015', debit: '0', credit: '1' }], ctx, { post: true, voucherType: 'AP_INVOICE' }).ok).toBe(true);
    expect(prepareJournalLines([{ accountCode: '6040', debit: '1', credit: '0' }, { accountCode: '2010', debit: '0', credit: '1' }], ctx, { post: true, voucherType: 'GENERAL', reversal: true }).ok).toBe(true);
  });
});

describe('roles and dates', () => {
  it('keeps procurement and payables duties apart', () => {
    expect(canP2P(['buyer'], 'po.create')).toBe(true);
    expect(canP2P(['buyer'], 'pr.create')).toBe(true);
    expect(canP2P(['receiver'], 'pr.create')).toBe(false);
    expect(canP2P(['ap_clerk'], 'pr.create')).toBe(false);
    expect(canP2P(['buyer'], 'receipt.post')).toBe(false);
    expect(canP2P(['receiver'], 'invoice.post')).toBe(false);
    expect(canP2P(['ap_clerk'], 'override.approve')).toBe(false);
    expect(canP2P(['procurement_manager'], 'invoice.enter')).toBe(false);
    expect(canP2P(['auditor'], 'view')).toBe(true);
  });

  it('adds payment terms to the invoice date', () => {
    expect(dueDate('2026-07-15', 30)).toBe('2026-08-14');
    expect(dueDate('2026-12-15', 30)).toBe('2027-01-14');
  });
});

describe('inspection and closing (T-17e)', () => {
  it('splits a delivery without changing its size', () => {
    expect(inspectionErrors({ accepted: '10', rejected: '0' }, { accepted: '8', rejected: '2' }, 'Line 1')).toEqual([]);
    expect(inspectionErrors({ accepted: '10', rejected: '0' }, { accepted: '8', rejected: '1' }, 'Line 1')[0]).toMatch(/must equal the 10.000 delivered/);
    expect(inspectionErrors({ accepted: '10', rejected: '0' }, { accepted: '-1', rejected: '11' }, 'Line 1')[0]).toMatch(/zero or more/);
  });

  it('closes only when GR/IR is cleared, short-closing what was never received', () => {
    const line = { lineNo: 1, quantity: '10', receivedQty: '6', invoicedQty: '6', receivedValue: '60.000', clearedValue: '60.000' };
    expect(closeBlockers([line], 3)).toEqual([]);
    expect(shortClosedQty(line)).toBe('4.000');
    expect(closeBlockers([{ ...line, invoicedQty: '5' }], 3)[0]).toMatch(/6 received but 5 invoiced/);
    expect(closeBlockers([{ ...line, clearedValue: '59.990' }], 3)[0]).toMatch(/0.010 is still on GR\/IR/);
  });
});

describe('foreign-currency purchases (T-17f)', () => {
  const ctx: JournalContext = {
    baseCurrency: 'OMR',
    currencyScale: c => (c === 'USD' ? 2 : 3),
    rateFor: () => '0.38500000',
    accounts: [
      { id: '1', code: '6040', name: 'IT', isActive: true, childCodes: [] },
      { id: '2', code: '2015', name: 'GR/IR', isActive: true, childCodes: [], controlKind: 'GRIR' },
      { id: '3', code: '2012', name: 'AP USD', isActive: true, childCodes: [], controlKind: 'AP', currency: 'USD' },
      { id: '4', code: '1050', name: 'VAT', isActive: true, childCodes: [] },
      { id: '5', code: '6050', name: 'FX', isActive: true, childCodes: [] },
      { id: '6', code: '2010', name: 'AP', isActive: true, childCodes: [], controlKind: 'AP' }
    ]
  };

  it('splits the base value of GR/IR in proportion, with the exact remainder last', () => {
    expect(proportionalBase('100.00', '250.00', '96.125', 2, 3)).toBe('38.450');
    expect(proportionalBase('150.00', '250.00', '96.125', 2, 3)).toBe('57.675');
    expect(proportionalBase('250.00', '250.00', '96.125', 2, 3)).toBe('96.125');
    expect(proportionalBase('1.00', '3.00', '1.000', 2, 3)).toBe('0.333');
    expect(proportionalBase('0.00', '0.00', '0', 2, 3)).toBe('0.000');
  });

  it('posts the receipt-to-invoice rate difference to the FX account, balanced in the base currency', () => {
    const lines = foreignInvoicePostingLines(
      {
        lines: [{ accountCode: '6040', clearing: '250.00', clearingBase: '96.125', net: '250.00', description: 'Licences' }],
        vat: [{ accountCode: '1050', amount: '12.50' }],
        grirAccountCode: '2015',
        apAccountCode: '2012',
        fxAccountCode: '6050',
        gross: '262.50',
        currency: 'USD',
        rate: '0.38500000',
        reference: 'PINV-2026-0001',
        supplier: 'S'
      },
      2,
      3
    );
    expect(lines.map(l => [l.accountCode, l.debit, l.credit, l.currency ?? 'OMR'])).toEqual([
      ['2015', '96.125', '0', 'OMR'],
      ['1050', '4.813', '0', 'OMR'],
      ['2012', '0', '262.50', 'USD'],
      ['6050', '0.125', '0', 'OMR']
    ]);
    const r = prepareJournalLines(lines, ctx, { post: true, voucherType: 'AP_INVOICE' });
    expect(r.ok).toBe(true);
  });

  it('books a gain when the rate falls and converts a price difference at the invoice rate', () => {
    const lines = foreignInvoicePostingLines(
      {
        lines: [{ accountCode: '6040', clearing: '100.00', clearingBase: '38.450', net: '110.00', description: 'Licences' }],
        vat: [],
        grirAccountCode: '2015',
        apAccountCode: '2012',
        fxAccountCode: '6050',
        gross: '110.00',
        currency: 'USD',
        rate: '0.38000000',
        reference: 'PINV-2026-0002',
        supplier: 'S'
      },
      2,
      3
    );
    expect(lines.map(l => [l.accountCode, l.debit, l.credit])).toEqual([
      ['2015', '38.450', '0'],
      ['6040', '3.800', '0'],
      ['2012', '0', '110.00'],
      ['6050', '0', '0.450']
    ]);
    expect(prepareJournalLines(lines, ctx, { post: true, voucherType: 'AP_INVOICE' }).ok).toBe(true);
  });

  it('lets only the system revaluation adjust a foreign AP control account, in the base currency', () => {
    const reval = [
      { accountCode: '2012', debit: '0', credit: '1.000' },
      { accountCode: '6050', debit: '1.000', credit: '0' }
    ];
    expect(prepareJournalLines(reval, ctx, { post: true, voucherType: 'FX_REVALUATION', system: true }).ok).toBe(true);
    const manual = prepareJournalLines(reval, ctx, { post: true, voucherType: 'FX_REVALUATION' });
    expect(manual.ok).toBe(false);
    const baseAp = prepareJournalLines([{ ...reval[0]!, accountCode: '2010' }, reval[1]!], ctx, { post: true, voucherType: 'FX_REVALUATION', system: true });
    expect(baseAp.ok).toBe(false);
  });
});
