// ==========================================
// Financial statements from the chart of accounts
// Pure calculations shared by the reporting views and tests.
// ==========================================
import type { ChartOfAccount } from '../types/financeTypes';

export interface FinancialStatements {
  /** Leaf (posting) accounts; control accounts only carry roll-ups and are excluded from totals. */
  leafAccounts: ChartOfAccount[];
  // Trial balance (period movements)
  totalDebit: number;
  totalCredit: number;
  isTrialBalanceInSync: boolean;
  // Income statement (period to date)
  totalRevenue: number;
  costOfSales: number;
  grossProfit: number;
  operatingExpenses: number;
  operatingProfit: number;
  netIncome: number;
  // Balance sheet (closing position)
  currentAssets: number;
  nonCurrentAssets: number;
  totalAssets: number;
  currentLiabilities: number;
  nonCurrentLiabilities: number;
  totalLiabilities: number;
  equity: number;
  totalEquityAndLiabilities: number;
  isBalanceSheetBalanced: boolean;
  // Cash flow (period movements, indirect split)
  netCashChange: number;
  investingCashFlow: number;
  financingCashFlow: number;
  operatingCashFlow: number;
}

const sum = (accounts: ChartOfAccount[], value: (a: ChartOfAccount) => number) =>
  accounts.reduce((total, a) => total + value(a), 0);

/**
 * closingBalance is kept in the account's natural sign by the store
 * (assets and expenses: opening + debits - credits; liabilities, equity and revenue: opening + credits - debits),
 * so contra accounts such as accumulated depreciation carry negative balances.
 */
export const computeFinancialStatements = (chartOfAccounts: ChartOfAccount[]): FinancialStatements => {
  const leafAccounts = chartOfAccounts.filter(a => !chartOfAccounts.some(c => c.parentCode === a.code));
  const byClass = (accountClass: ChartOfAccount['accountClass']) => leafAccounts.filter(a => a.accountClass === accountClass);

  const totalDebit = sum(leafAccounts, a => a.currentDebit);
  const totalCredit = sum(leafAccounts, a => a.currentCredit);

  const totalRevenue = sum(byClass('REVENUE'), a => a.closingBalance);
  const costOfSales = sum(byClass('EXPENSE').filter(a => a.code.startsWith('5')), a => a.closingBalance);
  const operatingExpenses = sum(byClass('EXPENSE').filter(a => !a.code.startsWith('5')), a => a.closingBalance);
  const grossProfit = totalRevenue - costOfSales;
  const operatingProfit = grossProfit - operatingExpenses;
  const netIncome = operatingProfit; // pre-tax; no separate tax or finance-cost accounts in the chart yet

  const currentAssets = sum(byClass('ASSET').filter(a => a.subClass !== 'NON_CURRENT_ASSET'), a => a.closingBalance);
  const nonCurrentAssets = sum(byClass('ASSET').filter(a => a.subClass === 'NON_CURRENT_ASSET'), a => a.closingBalance);
  const totalAssets = currentAssets + nonCurrentAssets;
  const currentLiabilities = sum(byClass('LIABILITY').filter(a => a.subClass !== 'NON_CURRENT_LIABILITY'), a => a.closingBalance);
  const nonCurrentLiabilities = sum(byClass('LIABILITY').filter(a => a.subClass === 'NON_CURRENT_LIABILITY'), a => a.closingBalance);
  const totalLiabilities = currentLiabilities + nonCurrentLiabilities;
  const equity = sum(byClass('EQUITY'), a => a.closingBalance);
  // Until the year-end close posts net income to retained earnings, it sits in the P&L accounts.
  const totalEquityAndLiabilities = totalLiabilities + equity + netIncome;

  // Cash flow: the movement on cash & bank accounts, split into investing (additions to
  // non-current assets, excluding contra accounts such as accumulated depreciation, which are
  // non-cash), financing (equity and non-current liabilities) and operating (the remainder).
  const movement = (a: ChartOfAccount) =>
    a.accountClass === 'ASSET' || a.accountClass === 'EXPENSE' ? a.currentDebit - a.currentCredit : a.currentCredit - a.currentDebit;
  const isCash = (a: ChartOfAccount) => a.code === '1010' || a.parentCode === '1010';
  const netCashChange = sum(leafAccounts.filter(isCash), movement);
  const investingCashFlow = -sum(
    byClass('ASSET').filter(a => a.subClass === 'NON_CURRENT_ASSET' && a.closingBalance >= 0),
    movement
  );
  const financingCashFlow = sum(
    leafAccounts.filter(a => a.accountClass === 'EQUITY' || a.subClass === 'NON_CURRENT_LIABILITY'),
    movement
  );
  const operatingCashFlow = netCashChange - investingCashFlow - financingCashFlow;

  return {
    leafAccounts,
    totalDebit,
    totalCredit,
    isTrialBalanceInSync: Math.abs(totalDebit - totalCredit) < 0.0005,
    totalRevenue,
    costOfSales,
    grossProfit,
    operatingExpenses,
    operatingProfit,
    netIncome,
    currentAssets,
    nonCurrentAssets,
    totalAssets,
    currentLiabilities,
    nonCurrentLiabilities,
    totalLiabilities,
    equity,
    totalEquityAndLiabilities,
    isBalanceSheetBalanced: Math.abs(totalAssets - totalEquityAndLiabilities) < 0.0005,
    netCashChange,
    investingCashFlow,
    financingCashFlow,
    operatingCashFlow
  };
};
