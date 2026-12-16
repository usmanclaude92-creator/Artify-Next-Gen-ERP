import { describe, expect, it } from 'vitest';
import { chequeBookErrors, formatChequeNumber, ibanIsValid, pain001Xml, paymentCsv, paymentFileErrors, planPaymentRun, supplierBankDetailErrors, type PaymentFileInput, type RunCandidate } from './paymentRuns.ts';

// Plan T-19c (ADR 0008 section 21, defaults D-148 to D-157). Fictional demo data.
const candidate = (over: Partial<RunCandidate>): RunCandidate => ({
  supplierId: 's1',
  supplierName: 'Sahil (demo)',
  currency: 'OMR',
  amount: '1050.000',
  proposed: true,
  items: [{ id: 'i1', amount: '1050.000' }],
  hasOpenPayment: false,
  verifiedBankAccountIds: ['b1'],
  ...over
});

describe('planPaymentRun (D-148, D-155)', () => {
  it('pays every proposed supplier and says why the others are left out', () => {
    const plan = planPaymentRun(
      [
        candidate({}),
        candidate({ supplierId: 's2', supplierName: 'Busy', hasOpenPayment: true }),
        candidate({ supplierId: 's3', supplierName: 'Foreign', currency: 'USD' }),
        candidate({ supplierId: 's4', supplierName: 'Credits', proposed: false, amount: '-5.000' }),
        candidate({ supplierId: 's5', supplierName: 'Unverified', verifiedBankAccountIds: [] }),
        candidate({ supplierId: 's6', supplierName: 'Two accounts', verifiedBankAccountIds: ['x', 'y'], items: [{ id: 'a', amount: '10' }, { id: 'b', amount: '-4' }], amount: '6' })
      ],
      { baseCurrency: 'OMR', method: 'TRANSFER' },
      3
    );
    expect(plan.included.map(i => [i.supplierId, i.amount, i.supplierBankAccountId])).toEqual([['s1', '1050.000', 'b1']]);
    expect(plan.excluded.map(e => [e.supplierId, e.reason])).toEqual([
      ['s2', 'OPEN_PAYMENT'],
      ['s3', 'FOREIGN_CURRENCY'],
      ['s4', 'NOTHING_DUE'],
      ['s5', 'NO_VERIFIED_BANK_ACCOUNT'],
      ['s6', 'NO_VERIFIED_BANK_ACCOUNT']
    ]);
    expect(plan.total).toBe('1050.000');
  });

  it('needs no bank details for cheques, keeps credit lines and pays only the picked suppliers', () => {
    const plan = planPaymentRun(
      [candidate({ verifiedBankAccountIds: [] }), candidate({ supplierId: 's6', items: [{ id: 'a', amount: '10' }, { id: 'b', amount: '-4' }], amount: '6' })],
      { baseCurrency: 'OMR', method: 'CHEQUE', picked: ['s6'] },
      3
    );
    expect(plan.included).toEqual([{ supplierId: 's6', supplierName: 'Sahil (demo)', amount: '6.000', lines: [{ openItemId: 'a', amount: '10.000' }, { openItemId: 'b', amount: '-4.000' }], supplierBankAccountId: null }]);
    expect(plan.excluded.map(e => e.reason)).toEqual(['NOT_PICKED']);
  });
});

describe('supplier bank details (D-153)', () => {
  it('checks IBAN digits, SWIFT and the account', () => {
    expect(ibanIsValid('om97 9990 0000 0000 0001 001')).toBe(true);
    expect(ibanIsValid('OM98999000000000000001001')).toBe(false);
    expect(ibanIsValid('GB82WEST12345698765432')).toBe(true);
    const good = { bankName: 'Bank', swiftCode: 'demoomrx', accountNumber: '', iban: 'OM979990000000000001001', currency: 'OMR', beneficiaryName: 'Sahil' };
    expect(supplierBankDetailErrors(good)).toEqual([]);
    expect(supplierBankDetailErrors({ ...good, iban: '', swiftCode: 'AB', beneficiaryName: ' ' })).toEqual([
      'Give the beneficiary name as the bank holds it',
      'The SWIFT/BIC code has 8 or 11 letters and digits',
      'Give an account number or an IBAN'
    ]);
  });
});

describe('cheques (D-152)', () => {
  it('checks the range and prints six digits', () => {
    expect(chequeBookErrors(1001, 1050)).toEqual([]);
    expect(chequeBookErrors(10, 9)).toEqual(['The last cheque number is not below the first']);
    expect(chequeBookErrors(1, 1001)).toEqual(['A cheque book has at most 1,000 leaves']);
    expect(chequeBookErrors(0, 5)).toEqual(['Cheque numbers are whole numbers from 1']);
    expect(formatChequeNumber(1002)).toBe('001002');
  });
});

describe('payment files (D-154)', () => {
  const input: PaymentFileInput = {
    runNumber: 'PRUN-2026-0001',
    sequence: 1,
    createdAt: '2026-12-16T10:00:00',
    executionDate: '2026-12-16',
    debtor: { companyName: 'Artify <Demo> & Co', accountNumber: '0000 1011', iban: '', bankSwift: 'DEMOOMRX', currency: 'OMR' },
    lines: [
      { number: 'PAY-2026-0001', amount: '1050', currency: 'OMR', beneficiaryName: 'Sahil "Office" LLC', accountNumber: '', iban: 'OM979990000000000001001', swiftCode: 'DEMOOMRX', reference: 'PAY-2026-0001' },
      { number: 'PAY-2026-0002', amount: '630.5', currency: 'OMR', beneficiaryName: '=HYPERLINK("x")', accountNumber: '0420-5678', iban: '', swiftCode: '', reference: '' }
    ],
    scale: 3
  };

  it('builds pain.001.001.03 with totals, escaped text and an account by IBAN or number', () => {
    const xml = pain001Xml(input);
    expect(xml).toContain('<MsgId>PRUN-2026-0001-1</MsgId>');
    expect(xml).toContain('<NbOfTxs>2</NbOfTxs>');
    expect(xml).toContain('<CtrlSum>1680.500</CtrlSum>');
    expect(xml).toContain('<Nm>Artify Demo Co</Nm>');
    expect(xml).toContain('<Othr><Id>00001011</Id></Othr>');
    expect(xml).toContain('<IBAN>OM979990000000000001001</IBAN>');
    expect(xml).toContain('<InstdAmt Ccy="OMR">630.500</InstdAmt>');
    expect(xml).not.toMatch(/[<]Nm>[^<]*["=]/);
  });

  it('builds a CSV that a spreadsheet cannot read as a formula', () => {
    const rows = paymentCsv(input).trim().split('\r\n');
    expect(rows[1]).toBe('PAY-2026-0001,2026-12-16,00001011,OMR,1050.000,"Sahil ""Office"" LLC",,OM979990000000000001001,DEMOOMRX,PAY-2026-0001');
    expect(rows[2]).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it('refuses an empty file, another currency and a beneficiary with no account', () => {
    expect(paymentFileErrors({ ...input, lines: [] })).toEqual(['The run has no released payments to put in a file']);
    expect(paymentFileErrors({ ...input, lines: [{ ...input.lines[0]!, currency: 'USD', iban: '' }] })).toEqual(['Payment PAY-2026-0001 is not in OMR', 'Payment PAY-2026-0001 has no beneficiary account']);
  });
});
