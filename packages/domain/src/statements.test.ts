import { describe, expect, it } from 'vitest';
import { computeStatementTotals, type StatementAccount } from './statements.ts';

const acct = (code: string, accountClass: StatementAccount['accountClass'], subClass: string, debit: string, credit: string, balance: string, parentCode: string | null = null): StatementAccount => ({
  code,
  parentCode,
  accountClass,
  subClass,
  debit,
  credit,
  balance
});

describe('financial statement totals on exact decimals', () => {
  const chart = [
    acct('1000', 'ASSET', 'CURRENT_ASSET', '0', '0', '0'),
    acct('1010', 'ASSET', 'CURRENT_ASSET', '0', '0', '0', '1000'),
    acct('1011', 'ASSET', 'CURRENT_ASSET', '1000.100', '0.000', '1000.100', '1010'),
    acct('1510', 'ASSET', 'NON_CURRENT_ASSET', '200.000', '0', '200.000'),
    acct('3010', 'EQUITY', 'SHARE_CAPITAL', '0', '1000.000', '1000.000'),
    acct('4010', 'REVENUE', 'OPERATING_REVENUE', '0', '300.200', '300.200'),
    acct('5010', 'EXPENSE', 'COST_OF_SALES', '0.100', '0', '0.100'),
    acct('6010', 'EXPENSE', 'OPERATING_EXPENSE', '100.000', '0', '100.000')
  ];
  const t = computeStatementTotals(chart);

  it('sums only posting accounts and keeps every baisa', () => {
    expect(t.totalDebit).toBe('1300.200');
    expect(t.totalCredit).toBe('1300.200');
    expect(t.isTrialBalanceInSync).toBe(true);
    expect(t).toMatchObject({ totalRevenue: '300.200', costOfSales: '0.100', grossProfit: '300.100', operatingExpenses: '100.000', netIncome: '200.100' });
  });

  it('balances the balance sheet with the unclosed result in equity', () => {
    expect(t).toMatchObject({ currentAssets: '1000.100', nonCurrentAssets: '200.000', totalAssets: '1200.100', equity: '1000.000', totalEquityAndLiabilities: '1200.100', isBalanceSheetBalanced: true });
  });

  it('splits the cash movement into investing, financing and operating', () => {
    expect(t).toMatchObject({ netCashChange: '1000.100', investingCashFlow: '-200.000', financingCashFlow: '1000.000', operatingCashFlow: '200.100' });
  });

  it('reports an out-of-balance trial balance', () => {
    expect(computeStatementTotals([acct('1011', 'ASSET', 'CURRENT_ASSET', '0.001', '0', '0.001')]).isTrialBalanceInSync).toBe(false);
  });
});
