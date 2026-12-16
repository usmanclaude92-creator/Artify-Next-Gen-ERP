import { describe, expect, it } from 'vitest';
import { bankEntryErrors, bankEntryPostingLines, entryAmounts, entryDirection, positionTotals, transferErrors, transferPostingLines, type TransferAccount } from './bankEntries.ts';
import { CONTROL_VOUCHER_TYPES, MANUAL_JOURNAL_TYPES } from './journal.ts';
import { canTreasury } from './treasury.ts';

// Plan T-19d (ADR 0008 section 23, defaults D-158 to D-167). Fictional demo data.
const account = (over: Partial<TransferAccount>): TransferAccount => ({ id: 'a', code: 'BA-OPER', kind: 'BANK', currency: 'OMR', status: 'ACTIVE', companyId: 'c1', ...over });

describe('transfers (D-159)', () => {
  it('needs two different active accounts of one company in the base currency and a positive amount', () => {
    const from = account({});
    const to = account({ id: 'b', code: 'BA-PAYR' });
    expect(transferErrors(from, to, '1000', 'OMR', 3)).toEqual([]);
    expect(transferErrors(from, from, '1000', 'OMR', 3)).toContain('A transfer goes between two different accounts');
    expect(transferErrors(from, { ...to, companyId: 'c2' }, '1', 'OMR', 3)).toContain('Both accounts must belong to the same company');
    expect(transferErrors(from, { ...to, status: 'CLOSED' }, '1', 'OMR', 3)).toContain('Account BA-PAYR is closed');
    expect(transferErrors(from, { ...to, currency: 'USD' }, '1', 'OMR', 3).join()).toMatch(/in USD; transfers are in OMR only/);
    expect(transferErrors(from, to, '0', 'OMR', 3)).toContain('The amount of a transfer must be positive');
    expect(transferErrors(from, { ...to, kind: 'CASH' }, '1', 'OMR', 3)).toEqual([]);
  });

  it('posts Dr destination, Cr source (TR-XFER-1)', () => {
    expect(transferPostingLines({ fromAccountCode: '1011', toAccountCode: '1012', amount: '1000', reference: 'XFER-2026-0001', from: 'BA-OPER', to: 'BA-PAYR' }, 3)).toEqual([
      { accountCode: '1012', debit: '1000.000', credit: '0', description: 'Transfer XFER-2026-0001 from BA-OPER to BA-PAYR' },
      { accountCode: '1011', debit: '0', credit: '1000.000', description: 'Transfer XFER-2026-0001 from BA-OPER to BA-PAYR' }
    ]);
    expect(() => transferPostingLines({ fromAccountCode: '1011', toAccountCode: '1012', amount: '0', reference: 'X', from: 'a', to: 'b' }, 3)).toThrow();
  });
});

describe('bank entries (D-160 to D-162)', () => {
  it('computes VAT per line, rounded half-up', () => {
    expect(entryAmounts([{ description: 'Fee', net: '10', vatRate: '5' }, { description: 'Fee', net: '0.010', vatRate: '5' }], 3)).toEqual({
      lines: [
        { net: '10.000', vat: '0.500', gross: '10.500' },
        { net: '0.010', vat: '0.001', gross: '0.011' }
      ],
      net: '10.010',
      vat: '0.501',
      total: '10.511'
    });
    expect(entryDirection('CHARGE')).toBe(-1);
    expect(entryDirection('INTEREST')).toBe(1);
    expect(entryDirection('OTHER_RECEIPT')).toBe(1);
  });

  it('checks lines, interest VAT, the receipt account and the statement line direction and amount', () => {
    expect(bankEntryErrors('CHARGE', [], 3)).toContain('Give at least one line');
    expect(bankEntryErrors('CHARGE', [{ description: ' ', net: '0' }], 3)).toEqual(['Line 1: the amount must be positive', 'Line 1: give a description']);
    expect(bankEntryErrors('INTEREST', [{ description: 'Interest', net: '25', vatRate: '5' }], 3)).toEqual(['Line 1: interest carries no VAT (default D-160)']);
    expect(bankEntryErrors('OTHER_RECEIPT', [{ description: 'Refund', net: '100' }], 3)).toEqual(['Line 1: choose the account the receipt is credited to']);
    expect(bankEntryErrors('CHARGE', [{ description: 'Fee', net: '10', vatRate: '5' }], 3, '-10.500')).toEqual([]);
    expect(bankEntryErrors('CHARGE', [{ description: 'Fee', net: '10', vatRate: '5' }], 3, '10.500')).toEqual(['A charge is booked from a debit line of the statement']);
    expect(bankEntryErrors('INTEREST', [{ description: 'Interest', net: '25' }], 3, '-25')).toEqual(['Interest and other receipts are booked from a credit line of the statement']);
    expect(bankEntryErrors('OTHER_RECEIPT', [{ accountCode: '4020', description: 'Refund', net: '100', vatRate: '5' }], 3, '104')).toEqual([
      'The entry comes to 105.000 but the statement line is for 104.000; amounts and VAT must add up to the line'
    ]);
  });

  it('posts a charge Dr expense and input VAT, Cr bank; interest and receipts Dr bank, Cr income and output VAT', () => {
    expect(bankEntryPostingLines('CHARGE', { bankAccountCode: '1011', reference: 'BNK-1', lines: [{ accountCode: '6040', description: 'Fee', net: '10.000', vat: '0.500', vatAccountCode: '1050' }] }, 3)).toEqual([
      { accountCode: '6040', debit: '10.000', credit: '0', description: 'Fee, BNK-1' },
      { accountCode: '1050', debit: '0.500', credit: '0', description: 'Input VAT, BNK-1' },
      { accountCode: '1011', debit: '0', credit: '10.500', description: 'Bank charge BNK-1' }
    ]);
    expect(bankEntryPostingLines('INTEREST', { bankAccountCode: '1011', reference: 'BNK-2', lines: [{ accountCode: '4030', description: 'Interest', net: '25.000', vat: '0.000' }] }, 3)).toEqual([
      { accountCode: '4030', debit: '0', credit: '25.000', description: 'Interest, BNK-2' },
      { accountCode: '1011', debit: '25.000', credit: '0', description: 'Interest BNK-2' }
    ]);
    const receipt = bankEntryPostingLines('OTHER_RECEIPT', { bankAccountCode: '1015', reference: 'ORC-1', lines: [{ accountCode: '4020', description: 'Refund', net: '100.000', vat: '5.000', vatAccountCode: '2020' }] }, 3);
    expect(receipt.map(l => [l.accountCode, l.debit, l.credit])).toEqual([
      ['4020', '0', '100.000'],
      ['2020', '0', '5.000'],
      ['1015', '105.000', '0']
    ]);
    expect(() => bankEntryPostingLines('CHARGE', { bankAccountCode: '1011', reference: 'X', lines: [{ accountCode: '6040', description: 'Fee', net: '10', vat: '0.5' }] }, 3)).toThrow(/VAT account/);
  });
});

describe('cash position (D-165)', () => {
  it('adds bank and cash balances and what is approved but not released', () => {
    expect(
      positionTotals(
        [
          { code: 'BA-OPER', kind: 'BANK', bookBalance: '1000.000', pendingOut: '300.000', pendingIn: '0.000' },
          { code: 'BA-PAYR', kind: 'BANK', bookBalance: '500.000', pendingOut: '0.000', pendingIn: '100.000' },
          { code: 'CA-HQ', kind: 'CASH', bookBalance: '50.500', pendingOut: '0.000', pendingIn: '0.000' }
        ],
        3
      )
    ).toEqual({ bank: '1500.000', cash: '50.500', book: '1550.500', pendingOut: '300.000', afterPending: '1350.500' });
  });
});

describe('vouchers and roles (D-159, D-166 as built)', () => {
  it('lets only transfers, bank entries, petty cash, payments and receipts post to a bank account; none of them is manual', () => {
    expect(CONTROL_VOUCHER_TYPES.BANK).toEqual(['PAYMENT', 'RECEIPT', 'BANK_TRANSFER', 'BANK_ENTRY', 'PETTY_CASH']);
    expect(MANUAL_JOURNAL_TYPES).not.toContain('BANK_TRANSFER');
    expect(MANUAL_JOURNAL_TYPES).not.toContain('BANK_ENTRY');
    expect(MANUAL_JOURNAL_TYPES).not.toContain('PETTY_CASH');
  });

  it('gives transfers to the AP clerk and finance, entries to finance and the CFO, charges also to the AP clerk', () => {
    expect(canTreasury(['ap_clerk'], 'transfer.enter')).toBe(true);
    expect(canTreasury(['ap_clerk'], 'bank.charge')).toBe(true);
    expect(canTreasury(['ap_clerk'], 'bank.entry')).toBe(false);
    expect(canTreasury(['finance_manager'], 'bank.entry')).toBe(true);
    expect(canTreasury(['cfo'], 'bank.entry')).toBe(true);
    for (const role of ['ceo', 'coo', 'auditor']) for (const action of ['transfer.enter', 'bank.entry', 'bank.charge'] as const) expect(canTreasury([role], action)).toBe(false);
  });
});
