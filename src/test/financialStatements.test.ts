import { describe, expect, it } from 'vitest';
import { initialChartOfAccounts } from '@/src/modules/finance/data/initialFinanceData';
import { computeFinancialStatements } from '@/src/modules/finance/services/financialStatements';
import type { ChartOfAccount } from '@/src/modules/finance/types/financeTypes';

// Independent checks of the seed ledger behind 16.08 / 16.10 (Trial Balance, P&L, Balance Sheet).
const coa = initialChartOfAccounts;
const isLeaf = (a: ChartOfAccount) => !coa.some(c => c.parentCode === a.code);
const leaves = coa.filter(isLeaf);
const total = (xs: ChartOfAccount[], f: (a: ChartOfAccount) => number) => xs.reduce((s, a) => s + f(a), 0);
const debitNatured = (a: ChartOfAccount) => a.accountClass === 'ASSET' || a.accountClass === 'EXPENSE';
const leafDescendants = (code: string): ChartOfAccount[] =>
  coa.filter(c => c.parentCode === code).flatMap(c => (isLeaf(c) ? [c] : leafDescendants(c.code)));

describe('finance seed ledger', () => {
  it('period movements balance (sum of leaf debits = sum of leaf credits)', () => {
    expect(total(leaves, a => a.currentDebit)).toBeCloseTo(total(leaves, a => a.currentCredit), 3);
  });

  it('opening balances balance (debit-natured = credit-natured)', () => {
    const dr = total(leaves.filter(debitNatured), a => a.openingBalance);
    const cr = total(leaves.filter(a => !debitNatured(a)), a => a.openingBalance);
    expect(dr).toBeCloseTo(cr, 3);
  });

  it('every closing balance = opening + movement in the account\'s natural sign', () => {
    const wrong = leaves
      .filter(a => {
        const movement = debitNatured(a) ? a.currentDebit - a.currentCredit : a.currentCredit - a.currentDebit;
        return Math.abs(a.openingBalance + movement - a.closingBalance) > 0.0005;
      })
      .map(a => a.code);
    expect(wrong).toEqual([]);
  });

  it('control accounts roll up their sub-accounts', () => {
    const wrong = coa
      .filter(a => !isLeaf(a))
      .filter(a => {
        const kids = leafDescendants(a.code);
        const movesMatch = a.currentDebit === 0 && a.currentCredit === 0
          ? true
          : a.currentDebit === total(kids, k => k.currentDebit) && a.currentCredit === total(kids, k => k.currentCredit);
        return !movesMatch || Math.abs(a.closingBalance - total(kids, k => k.closingBalance)) > 0.0005;
      })
      .map(a => a.code);
    expect(wrong).toEqual([]);
  });

  it('every expense account is cost of sales (5xxx) or operating expense (6xxx)', () => {
    expect(leaves.filter(a => a.accountClass === 'EXPENSE' && !/^[56]/.test(a.code)).map(a => a.code)).toEqual([]);
  });
});

describe('computeFinancialStatements', () => {
  const fs = computeFinancialStatements(initialChartOfAccounts);

  it('trial balance is in sync', () => {
    expect(fs.isTrialBalanceInSync).toBe(true);
  });

  it('income statement adds up', () => {
    expect(fs.totalRevenue).toBe(14_250_000);
    expect(fs.costOfSales).toBe(9_200_000);
    expect(fs.operatingExpenses).toBe(2_425_000);
    expect(fs.netIncome).toBe(2_625_000);
  });

  it('balance sheet balances: assets = liabilities + equity + net income', () => {
    expect(fs.totalAssets).toBeCloseTo(fs.totalEquityAndLiabilities, 3);
    expect(fs.isBalanceSheetBalanced).toBe(true);
  });

  it('cash flow splits the cash movement into operating, investing and financing', () => {
    expect(fs.netCashChange).toBe(2_240_000);
    expect(fs.investingCashFlow).toBe(-450_000);
    expect(fs.financingCashFlow).toBe(0);
    expect(fs.operatingCashFlow).toBe(2_690_000);
    // indirect method cross-check: net income + depreciation - increase in working capital
    const wc = (code: string) => {
      const a = initialChartOfAccounts.find(x => x.code === code)!;
      return a.currentDebit - a.currentCredit;
    };
    const workingCapitalIncrease = ['1020', '1025', '1030', '1040', '1050', '2010', '2020', '2030', '2040'].reduce((s, c) => s + wc(c), 0);
    expect(fs.netIncome + 150_000 - workingCapitalIncrease).toBe(fs.operatingCashFlow);
  });

  it('stays balanced after posting a balanced journal', () => {
    const posted = initialChartOfAccounts.map(a => {
      // Dr Bank Muscat 10,000 / Cr Contract revenue 10,000
      if (a.code === '1011') return { ...a, currentDebit: a.currentDebit + 10_000, closingBalance: a.closingBalance + 10_000 };
      if (a.code === '4010') return { ...a, currentCredit: a.currentCredit + 10_000, closingBalance: a.closingBalance + 10_000 };
      return a;
    });
    const after = computeFinancialStatements(posted);
    expect(after.isTrialBalanceInSync).toBe(true);
    expect(after.isBalanceSheetBalanced).toBe(true);
    expect(after.netIncome).toBe(fs.netIncome + 10_000);
  });
});
