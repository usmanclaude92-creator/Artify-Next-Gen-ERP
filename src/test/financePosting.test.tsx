import React, { StrictMode } from 'react';
import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { FinanceProvider, useFinanceStore } from '@/src/modules/finance/services/financeStore';
import { computeFinancialStatements } from '@/src/modules/finance/services/financialStatements';
import type { JournalEntry, JournalLine } from '@/src/modules/finance/types/financeTypes';

// StrictMode (used in main.tsx) runs state updaters twice in development; posting must still apply once.
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <StrictMode>
    <FinanceProvider>{children}</FinanceProvider>
  </StrictMode>
);

const line = (id: string, code: string, name: string, debit: number, credit: number): JournalLine => ({
  id,
  accountId: `coa-${code}`,
  accountCode: code,
  accountName: name,
  debit,
  credit,
  currency: 'OMR',
  exchangeRate: 1,
  baseDebit: debit,
  baseCredit: credit,
  description: 'Test posting'
});

const draftEntry = (amount: number): Omit<JournalEntry, 'id' | 'voucherNumber'> => ({
  voucherDate: '2026-03-15',
  postingDate: '2026-03-15',
  period: '2026-03',
  voucherType: 'GENERAL',
  reference: 'TEST-001',
  narration: 'Test: pay HQ petty cash expense',
  currency: 'OMR',
  totalDebit: amount,
  totalCredit: amount,
  status: 'DRAFT',
  createdBy: 'test',
  lines: [line('l1', '5010', 'Direct Material Purchases', amount, 0), line('l2', '1011', 'Bank Muscat — Operating Current A/C', 0, amount)]
});

const acct = (coa: { code: string; currentDebit: number; currentCredit: number }[], code: string) => coa.find(a => a.code === code)!;

describe('Finance journal posting', () => {
  it('a draft voucher leaves the ledger untouched until it is posted', () => {
    const { result } = renderHook(() => useFinanceStore(), { wrapper });
    const before = computeFinancialStatements(result.current.chartOfAccounts);
    act(() => result.current.addJournalEntry(draftEntry(1000)));
    expect(result.current.journalEntries[0].status).toBe('DRAFT');
    expect(computeFinancialStatements(result.current.chartOfAccounts).totalDebit).toBeCloseTo(before.totalDebit, 3);
  });

  it('posting applies the debit and credit exactly once and keeps the books balanced', () => {
    const { result } = renderHook(() => useFinanceStore(), { wrapper });
    const expenseBefore = acct(result.current.chartOfAccounts, '5010').currentDebit;
    const bankBefore = acct(result.current.chartOfAccounts, '1011').currentCredit;

    act(() => result.current.addJournalEntry(draftEntry(1000)));
    const id = result.current.journalEntries[0].id;
    act(() => result.current.postJournalEntry(id));

    const posted = result.current.journalEntries.find(j => j.id === id)!;
    expect(posted.status).toBe('POSTED');
    expect(posted.postedBy).toBeTruthy();
    expect(acct(result.current.chartOfAccounts, '5010').currentDebit - expenseBefore).toBeCloseTo(1000, 3);
    expect(acct(result.current.chartOfAccounts, '1011').currentCredit - bankBefore).toBeCloseTo(1000, 3);

    const statements = computeFinancialStatements(result.current.chartOfAccounts);
    expect(statements.isTrialBalanceInSync).toBe(true);
    expect(statements.isBalanceSheetBalanced).toBe(true);
  });

  it('posting the same voucher again changes nothing', () => {
    const { result } = renderHook(() => useFinanceStore(), { wrapper });
    act(() => result.current.addJournalEntry(draftEntry(250)));
    const id = result.current.journalEntries[0].id;
    act(() => result.current.postJournalEntry(id));
    const snapshot = JSON.stringify(result.current.chartOfAccounts);
    act(() => result.current.postJournalEntry(id));
    expect(JSON.stringify(result.current.chartOfAccounts)).toBe(snapshot);
  });
});
