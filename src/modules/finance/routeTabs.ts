import { useEffect, useState } from 'react';

// Plan T-15 (pilot): a transaction URL selects the screen (tab) that is that transaction. Only transactions whose name is
// clearly one existing tab are mapped; every other transaction keeps showing the parent screen, exactly as before.
// The mapping needs the owner's review (docs/adr/0004-t15-url-screens-plan.md).
export const FINANCE_TX_TAB: Record<string, string> = {
  // 16.01 General Ledger
  'tx-coa': 'coa',
  'tx-journal-entries': 'journals',
  'tx-recurring-journals': 'recurring',
  'tx-general-ledger-tx': 'gl-inquiry',
  // 16.03 Accounts Receivable
  'tx-cust-invoices-ar': 'invoices',
  'tx-cust-receipts-ar': 'receipts',
  'tx-cust-aging-ar': 'aging',
  // 16.04 Cash & Bank
  'tx-cash-bank-balances': 'balances',
  'tx-bank-trans': 'transactions',
  'tx-bank-recon-acct': 'reconciliation',
  // 16.06 Period-End
  'tx-period-closing': 'closing-matrix',
  'tx-accruals': 'accruals-prepayments',
  'tx-prepayments': 'accruals-prepayments',
  'tx-year-end-closing': 'year-end',
  // 16.07 Cost Accounting
  'tx-cost-centers': 'cost-centers',
  'tx-profit-centers': 'profit-centers',
  'tx-cost-allocation': 'allocation-cycles',
  // 16.08 Tax and 16.10 Financial Statements (reports)
  'tx-tax-reporting': 'vat-return',
  'tx-trial-balance': 'trial-balance',
  'tx-profit-loss-stmt': 'income-statement',
  'tx-balance-sheet-stmt': 'balance-sheet',
  'tx-cashflow-stmt': 'cash-flow'
};

/** A tab that follows the route when the route names one of this view's tabs, and is the user's own choice otherwise. */
export function useRouteTab<T extends string>(routeTab: string | undefined, allowed: readonly T[], initial: T): [T, (tab: T) => void] {
  const valid = routeTab && (allowed as readonly string[]).includes(routeTab) ? (routeTab as T) : undefined;
  const [tab, setTab] = useState<T>(valid ?? initial);
  useEffect(() => {
    if (valid) setTab(valid);
  }, [valid]);
  return [tab, setTab];
}
