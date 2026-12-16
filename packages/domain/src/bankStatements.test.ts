import { describe, expect, it } from 'vitest';
import { autoMatch, canTreasury, manualMatchErrors, parseCsvStatement, parseMt940, reconciliationFigures, statementErrors, statementFingerprint, type CsvStatementMapping } from './index.ts';

// Plan T-19b (ADR 0008 section 19, defaults D-139 to D-147). All values are fictional demo data.
const MT940 = `{1:F01DEMOBANKXXXX0000000000}{2:O9400000000000DEMOBANKXXXX00000000000000000000N}{4:
:20:STMT-2026-12
:25:00000000000000001011
:28C:00012/001
:60F:C261201OMR0,000
:61:2612101210D945,000NTRFPAY-2026-0001//BK778812
:86:Transfer to Sahil Office Supplies LLC
:61:2612121212C525,000NTRFNONREF//BK778901
:86:RCPT-2026-0004 Gulf Retail demo
 customer receipt
:61:261215D2,500NCHGNONREF
:86:Account maintenance charge
:62F:D261215OMR422,500
-}`;

describe('parseMt940 (D-139)', () => {
  it('reads balances, signed lines and multi-line information', () => {
    const r = parseMt940(MT940, 3);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const s = r.statement;
    expect(s).toMatchObject({ accountId: '00000000000000001011', statementNo: '00012/001', currency: 'OMR', openingBalance: '0.000', openingDate: '2026-12-01', closingBalance: '-422.500', closingDate: '2026-12-15' });
    expect(s.lines.map(l => [l.valueDate, l.bookingDate, l.amount])).toEqual([
      ['2026-12-10', '2026-12-10', '-945.000'],
      ['2026-12-12', '2026-12-12', '525.000'],
      ['2026-12-15', '2026-12-15', '-2.500']
    ]);
    expect(s.lines[0]!.reference).toBe('PAY-2026-0001 BK778812');
    expect(s.lines[1]!.description).toBe('RCPT-2026-0004 Gulf Retail demo customer receipt');
  });

  it('refuses unreadable lines and missing balances', () => {
    const r = parseMt940(':20:X\n:61:XYZ\n', 3);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.join(' ')).toMatch(/not readable/);
    expect(r.errors.join(' ')).toMatch(/no opening balance/);
  });
});

const mapping: CsvStatementMapping = { delimiter: ',', hasHeader: true, dateFormat: 'DD/MM/YYYY', dateColumn: 1, valueDateColumn: 2, debitColumn: 4, creditColumn: 5, referenceColumn: 3, descriptionColumn: 6 };

describe('parseCsvStatement (D-139)', () => {
  it('reads debit and credit columns and quoted fields', () => {
    const csv = 'Date,Value date,Reference,Debit,Credit,Details\n10/12/2026,10/12/2026,PAY-2026-0001,945.000,,"Transfer, supplier"\n12/12/2026,13/12/2026,,,"525.000",Receipt\n';
    const r = parseCsvStatement(csv, mapping, 3);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.statement.lines.map(l => [l.bookingDate, l.valueDate, l.amount, l.description])).toEqual([
      ['2026-12-10', '2026-12-10', '-945.000', 'Transfer, supplier'],
      ['2026-12-12', '2026-12-13', '525.000', 'Receipt']
    ]);
  });

  it('refuses bad dates, comma decimals, zero amounts and bad mappings', () => {
    const r = parseCsvStatement('h\n31/02/2026,,x,1,,\n01/12/2026,,x,"1,5",,\n02/12/2026,,x,,,', mapping, 3);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.join(' | ')).toMatch(/Row 2: the date/);
    expect(r.errors.join(' | ')).toMatch(/Row 3: the amount is not a decimal/);
    expect(r.errors.join(' | ')).toMatch(/Row 4: the amount is zero/);
    const bad = parseCsvStatement('', { ...mapping, amountColumn: 4 }, 3);
    expect(bad.ok === false && bad.errors.join(' ')).toMatch(/either one signed amount column/);
  });
});

describe('statementErrors (D-140)', () => {
  const header = { currency: 'OMR', fromDate: '2026-12-01', statementDate: '2026-12-15', openingBalance: '0', closingBalance: '-420' };
  const lines = [
    { bookingDate: '2026-12-10', valueDate: '2026-12-10', amount: '-945', reference: '', counterparty: '', description: '' },
    { bookingDate: '2026-12-12', valueDate: '2026-12-12', amount: '525', reference: '', counterparty: '', description: '' }
  ];
  it('accepts a balanced first statement opening at the book balance', () => {
    expect(statementErrors(header, lines, { accountCurrency: 'OMR', previous: null, bookBalanceBefore: '0' }, 3)).toEqual([]);
  });
  it('refuses a wrong currency, unbalanced lines, a wrong opening and dates out of order', () => {
    const errors = statementErrors({ ...header, currency: 'USD', closingBalance: '-400' }, lines, { accountCurrency: 'OMR', previous: { statementDate: '2026-12-11', closingBalance: '10' }, bookBalanceBefore: '0' }, 3).join(' | ');
    expect(errors).toMatch(/in USD/);
    expect(errors).toMatch(/sum to -420.000 but closing − opening is -400.000/);
    expect(errors).toMatch(/after the last statement \(2026-12-11\)/);
    expect(errors).toMatch(/differs from the previous closing balance 10.000/);
    expect(statementErrors(header, lines, { accountCurrency: 'OMR', previous: null, bookBalanceBefore: '100' }, 3).join(' ')).toMatch(/first statement must open at the book balance/);
  });
  it('fingerprints the statement content, not its id', () => {
    expect(statementFingerprint(header, lines, 3)).toBe(statementFingerprint({ ...header, openingBalance: '0.000' }, lines, 3));
    expect(statementFingerprint(header, lines, 3)).not.toBe(statementFingerprint(header, lines.slice(0, 1), 3));
  });
});

describe('autoMatch (D-142) and manual matches (D-143)', () => {
  const bank = [
    { id: 's1', valueDate: '2026-12-10', amount: '-945.000', reference: 'PAY-2026-0001 BK1', description: '' },
    { id: 's2', valueDate: '2026-12-12', amount: '525.000', reference: '', description: 'customer receipt' },
    { id: 's3', valueDate: '2026-12-15', amount: '-2.500', reference: '', description: 'charge' },
    { id: 's4', valueDate: '2026-12-14', amount: '100.000', reference: '', description: '' },
    { id: 's5', valueDate: '2026-12-14', amount: '100.000', reference: '', description: '' }
  ];
  const book = [
    { id: 'j1', date: '2026-12-08', amount: '-945.000', documentNumbers: ['PAY-2026-0001', 'JV-2026-0048'] },
    { id: 'j2', date: '2026-12-10', amount: '525.000', documentNumbers: ['RCPT-2026-0004'] },
    { id: 'j3', date: '2026-12-14', amount: '100.000', documentNumbers: ['RCPT-2026-0005'] },
    { id: 'j4', date: '2026-12-01', amount: '-945.000', documentNumbers: ['PAY-2026-0009'] }
  ];
  it('matches by document number, then by amount and date with a single candidate only', () => {
    expect(autoMatch(bank, book, 3)).toEqual([
      { rule: 'R1', statementLineId: 's1', journalLineId: 'j1' },
      { rule: 'R2', statementLineId: 's2', journalLineId: 'j2' }
    ]);
  });
  it('a manual match must sum exactly', () => {
    expect(manualMatchErrors(['100', '100'], ['200'], 3)).toEqual([]);
    expect(manualMatchErrors(['100'], ['100.001'], 3).join(' ')).toMatch(/must sum to the same amount/);
    expect(manualMatchErrors([], ['-945', '945'], 3)).toEqual([]);
    expect(manualMatchErrors([], ['5'], 3).join(' ')).toMatch(/cancel each other out/);
  });
});

describe('reconciliation (D-145) and roles (D-147)', () => {
  it('book + bank-only − book-only = bank', () => {
    expect(reconciliationFigures({ bookBalance: '-1045', bankBalance: '-422.5', bankOnly: ['-2.5'], bookOnly: ['-100', '-525'] }, 3)).toEqual({ bookBalance: '-1045.000', bankBalance: '-422.500', bankOnly: '-2.500', bookOnly: '-625.000', difference: '0.000' });
  });
  it('only finance managers, the CFO and admins import, reconcile and sign off', () => {
    for (const a of ['statement.import', 'bank.reconcile', 'bank.signoff'] as const) {
      expect(canTreasury(['finance_manager'], a)).toBe(true);
      expect(canTreasury(['cfo'], a)).toBe(true);
      expect(canTreasury(['ap_clerk'], a)).toBe(false);
      expect(canTreasury(['auditor'], a)).toBe(false);
    }
  });
});
