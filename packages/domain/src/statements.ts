import { addDecimal, isZeroDecimal, negateDecimal, subtractDecimal, sumDecimal, toScaled } from './decimal.ts';

// Plan T-16c: financial statements from the chart of accounts, on exact decimal strings, so the server's figures are the
// ones the web app shows (src/modules/finance/services/financialStatements.ts) to the baisa. The classification rules are
// the demo chart's, carried over unchanged (cost of sales = expense codes starting with 5, cash = 1010 and its children,
// pre-tax net income); they are not a statutory presentation and change only when the owner defines one.

export interface StatementAccount {
  code: string;
  parentCode: string | null;
  accountClass: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
  subClass: string;
  /** Movements in the period, base currency. */
  debit: string;
  credit: string;
  /** Closing balance in the account's natural sign (assets and expenses debit-positive, the rest credit-positive). */
  balance: string;
}

export interface FinancialStatementTotals {
  totalDebit: string;
  totalCredit: string;
  isTrialBalanceInSync: boolean;
  totalRevenue: string;
  costOfSales: string;
  grossProfit: string;
  operatingExpenses: string;
  operatingProfit: string;
  netIncome: string;
  currentAssets: string;
  nonCurrentAssets: string;
  totalAssets: string;
  currentLiabilities: string;
  nonCurrentLiabilities: string;
  totalLiabilities: string;
  equity: string;
  totalEquityAndLiabilities: string;
  isBalanceSheetBalanced: boolean;
  netCashChange: string;
  investingCashFlow: string;
  financingCashFlow: string;
  operatingCashFlow: string;
}

const total = (accounts: readonly StatementAccount[], pick: (a: StatementAccount) => string) => sumDecimal(accounts.map(pick));

/** Totals over posting (leaf) accounts only: header and control accounts carry roll-ups and would count movements twice. */
export function computeStatementTotals(chart: readonly StatementAccount[]): FinancialStatementTotals {
  const leaves = chart.filter(a => !chart.some(c => c.parentCode === a.code));
  const ofClass = (c: StatementAccount['accountClass']) => leaves.filter(a => a.accountClass === c);

  const totalDebit = total(leaves, a => a.debit);
  const totalCredit = total(leaves, a => a.credit);

  const totalRevenue = total(ofClass('REVENUE'), a => a.balance);
  const costOfSales = total(ofClass('EXPENSE').filter(a => a.code.startsWith('5')), a => a.balance);
  const operatingExpenses = total(ofClass('EXPENSE').filter(a => !a.code.startsWith('5')), a => a.balance);
  const grossProfit = subtractDecimal(totalRevenue, costOfSales);
  const operatingProfit = subtractDecimal(grossProfit, operatingExpenses);
  const netIncome = operatingProfit;

  const currentAssets = total(ofClass('ASSET').filter(a => a.subClass !== 'NON_CURRENT_ASSET'), a => a.balance);
  const nonCurrentAssets = total(ofClass('ASSET').filter(a => a.subClass === 'NON_CURRENT_ASSET'), a => a.balance);
  const totalAssets = addDecimal(currentAssets, nonCurrentAssets);
  const currentLiabilities = total(ofClass('LIABILITY').filter(a => a.subClass !== 'NON_CURRENT_LIABILITY'), a => a.balance);
  const nonCurrentLiabilities = total(ofClass('LIABILITY').filter(a => a.subClass === 'NON_CURRENT_LIABILITY'), a => a.balance);
  const totalLiabilities = addDecimal(currentLiabilities, nonCurrentLiabilities);
  const equity = total(ofClass('EQUITY'), a => a.balance);
  const totalEquityAndLiabilities = sumDecimal([totalLiabilities, equity, netIncome]);

  const movement = (a: StatementAccount) =>
    a.accountClass === 'ASSET' || a.accountClass === 'EXPENSE' ? subtractDecimal(a.debit, a.credit) : subtractDecimal(a.credit, a.debit);
  const isCash = (a: StatementAccount) => a.code === '1010' || a.parentCode === '1010';
  const netCashChange = total(leaves.filter(isCash), movement);
  const investingCashFlow = negateDecimal(total(ofClass('ASSET').filter(a => a.subClass === 'NON_CURRENT_ASSET' && toScaled(a.balance) >= 0n), movement));
  const financingCashFlow = total(leaves.filter(a => a.accountClass === 'EQUITY' || a.subClass === 'NON_CURRENT_LIABILITY'), movement);
  const operatingCashFlow = subtractDecimal(subtractDecimal(netCashChange, investingCashFlow), financingCashFlow);

  return {
    totalDebit,
    totalCredit,
    isTrialBalanceInSync: isZeroDecimal(subtractDecimal(totalDebit, totalCredit)),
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
    isBalanceSheetBalanced: isZeroDecimal(subtractDecimal(totalAssets, totalEquityAndLiabilities)),
    netCashChange,
    investingCashFlow,
    financingCashFlow,
    operatingCashFlow
  };
}
