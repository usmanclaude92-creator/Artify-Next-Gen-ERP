// ==========================================
// ARTIFY FINANCIAL ECOSYSTEM (AFE) — MODULE 16: FINANCIAL ACCOUNTING & REPORTING
// Master Store, Context Provider & Business Logic
// ==========================================

import React, { createContext, useContext, useState, useMemo, useEffect } from 'react';
import { getFinanceRepository, FINANCE_SEED, EMPTY_FINANCE_SNAPSHOT } from './financeRepository';
import type { DataSourceKind } from '@/src/services/dataSource';
import {
  ChartOfAccount,
  JournalEntry,
  RecurringJournal,
  SupplierInvoice,
  CustomerInvoice,
  CustomerReceipt,
  CustomerCreditNote,
  BankAccount,
  BankTransaction,
  BankReconciliationRecord,
  FixedAssetEntry,
  AccrualPrepayment,
  FiscalPeriod,
  CostCenter,
  ProfitCenter,
  CostAllocationCycle,
  VatSummary,
  IntercompanyTransaction,
  CurrencyRate,
  TrialBalanceItem,
  FinancialRatio
} from '../types/financeTypes';

interface FinanceContextType {
  currency: string;
  /** Where the data came from, and whether it has loaded. */
  dataSourceKind: DataSourceKind;
  dataStatus: 'ready' | 'loading' | 'error';
  chartOfAccounts: ChartOfAccount[];
  journalEntries: JournalEntry[];
  recurringJournals: RecurringJournal[];
  supplierInvoices: SupplierInvoice[];
  customerInvoices: CustomerInvoice[];
  customerReceipts: CustomerReceipt[];
  bankAccounts: BankAccount[];
  bankTransactions: BankTransaction[];
  fixedAssets: FixedAssetEntry[];
  fiscalPeriods: FiscalPeriod[];
  accrualsPrepayments: AccrualPrepayment[];
  costCenters: CostCenter[];
  profitCenters: ProfitCenter[];
  costAllocationCycles: CostAllocationCycle[];
  vatSummary: VatSummary;
  intercompanyTransactions: IntercompanyTransaction[];
  currencyRates: CurrencyRate[];
  financialRatios: FinancialRatio[];
  
  // Actions
  addJournalEntry: (entry: Omit<JournalEntry, 'id' | 'voucherNumber'>) => void;
  postJournalEntry: (id: string) => void;
  addSupplierInvoice: (invoice: Omit<SupplierInvoice, 'id' | 'systemRef'>) => void;
  approveSupplierInvoice: (id: string) => void;
  postSupplierInvoiceToGL: (id: string) => void;
  addCustomerInvoice: (invoice: Omit<CustomerInvoice, 'id'>) => void;
  addCustomerReceipt: (receipt: Omit<CustomerReceipt, 'id' | 'receiptNumber'>) => void;
  runDepreciationPosting: () => void;
  lockFiscalPeriod: (periodId: string, subledger: 'gl' | 'ap' | 'ar' | 'all', lockType: 'SOFT_CLOSED' | 'HARD_CLOSED' | 'OPEN') => void;
  executeCostAllocation: (cycleId: string) => void;
  reconcileBankTransaction: (transactionId: string) => void;
  reconcileIntercompanyTransaction: (id: string) => void;
  eliminateIntercompanyTransaction: (id: string) => void;
  updateCurrencyRate: (currencyCode: string, exchangeRateToBase: number) => void;
  triggerYearEndClosing: (fiscalYear: string) => void;
}

const FinanceContext = createContext<FinanceContextType | undefined>(undefined);

export const FinanceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currency] = useState<string>('OMR');

  // Data comes through the repository: the demo data is available immediately; with the API
  // (VITE_DATA_SOURCE=http) the store starts empty and fills in when the snapshot arrives.
  const repository = useMemo(() => getFinanceRepository(), []);
  const initial = repository.kind === 'mock' ? FINANCE_SEED : EMPTY_FINANCE_SNAPSHOT;
  const [dataStatus, setDataStatus] = useState<'ready' | 'loading' | 'error'>(repository.kind === 'mock' ? 'ready' : 'loading');
  const [chartOfAccounts, setChartOfAccounts] = useState<ChartOfAccount[]>(initial.chartOfAccounts);
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>(initial.journalEntries);
  const [recurringJournals, setRecurringJournals] = useState<RecurringJournal[]>(initial.recurringJournals);
  const [supplierInvoices, setSupplierInvoices] = useState<SupplierInvoice[]>(initial.supplierInvoices);
  const [customerInvoices, setCustomerInvoices] = useState<CustomerInvoice[]>(initial.customerInvoices);
  const [customerReceipts, setCustomerReceipts] = useState<CustomerReceipt[]>(initial.customerReceipts);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>(initial.bankAccounts);
  const [bankTransactions, setBankTransactions] = useState<BankTransaction[]>(initial.bankTransactions);
  const [fixedAssets, setFixedAssets] = useState<FixedAssetEntry[]>(initial.fixedAssets);
  const [fiscalPeriods, setFiscalPeriods] = useState<FiscalPeriod[]>(initial.fiscalPeriods);
  const [accrualsPrepayments, setAccrualsPrepayments] = useState<AccrualPrepayment[]>(initial.accrualsPrepayments);
  const [costCenters, setCostCenters] = useState<CostCenter[]>(initial.costCenters);
  const [profitCenters, setProfitCenters] = useState<ProfitCenter[]>(initial.profitCenters);
  const [costAllocationCycles, setCostAllocationCycles] = useState<CostAllocationCycle[]>(initial.costAllocationCycles);
  const [vatSummary, setVatSummary] = useState<VatSummary>(initial.vatSummary);
  const [intercompanyTransactions, setIntercompanyTransactions] = useState<IntercompanyTransaction[]>(initial.intercompanyTransactions);
  const [currencyRates, setCurrencyRates] = useState<CurrencyRate[]>(initial.currencyRates);
  const [financialRatios, setFinancialRatios] = useState<FinancialRatio[]>(initial.financialRatios);

  useEffect(() => {
    if (repository.kind === 'mock') return;
    let cancelled = false;
    repository
      .load()
      .then(snapshot => {
        if (cancelled) return;
        setChartOfAccounts(snapshot.chartOfAccounts);
        setJournalEntries(snapshot.journalEntries);
        setRecurringJournals(snapshot.recurringJournals);
        setSupplierInvoices(snapshot.supplierInvoices);
        setCustomerInvoices(snapshot.customerInvoices);
        setCustomerReceipts(snapshot.customerReceipts);
        setBankAccounts(snapshot.bankAccounts);
        setBankTransactions(snapshot.bankTransactions);
        setFixedAssets(snapshot.fixedAssets);
        setFiscalPeriods(snapshot.fiscalPeriods);
        setAccrualsPrepayments(snapshot.accrualsPrepayments);
        setCostCenters(snapshot.costCenters);
        setProfitCenters(snapshot.profitCenters);
        setCostAllocationCycles(snapshot.costAllocationCycles);
        setVatSummary(snapshot.vatSummary);
        setIntercompanyTransactions(snapshot.intercompanyTransactions);
        setCurrencyRates(snapshot.currencyRates);
        setFinancialRatios(snapshot.financialRatios);
        setDataStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setDataStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [repository]);

  // Actions
  const addJournalEntry = (entry: Omit<JournalEntry, 'id' | 'voucherNumber'>) => {
    const id = `jv-${Date.now()}`;
    const voucherNumber = `JV-2026-${String(journalEntries.length + 45).padStart(4, '0')}`;
    const newEntry: JournalEntry = {
      ...entry,
      id,
      voucherNumber
    };
    setJournalEntries(prev => [newEntry, ...prev]);

    // If posted, update COA balances
    if (newEntry.status === 'POSTED') {
      updateCoaBalancesFromLines(newEntry.lines);
    }
  };

  const postJournalEntry = (id: string) => {
    // Read the voucher from current state and update the ledger once, outside the state updater:
    // React runs updaters twice in StrictMode, which would post the lines twice.
    const entry = journalEntries.find(jv => jv.id === id);
    if (!entry || entry.status === 'POSTED') return;
    updateCoaBalancesFromLines(entry.lines);
    setJournalEntries(prev => prev.map(jv =>
      jv.id === id
        ? {
            ...jv,
            status: 'POSTED',
            postedBy: 'Salim Al-Harthy (CFO)',
            postedAt: new Date().toISOString().replace('T', ' ').slice(0, 16)
          }
        : jv
    ));
  };

  const updateCoaBalancesFromLines = (lines: JournalEntry['lines']) => {
    setChartOfAccounts(prev => prev.map(account => {
      let debitDelta = 0;
      let creditDelta = 0;
      lines.forEach(l => {
        if (l.accountCode === account.code || l.accountId === account.id) {
          debitDelta += l.baseDebit;
          creditDelta += l.baseCredit;
        }
      });
      if (debitDelta === 0 && creditDelta === 0) return account;

      const newDebit = account.currentDebit + debitDelta;
      const newCredit = account.currentCredit + creditDelta;
      let closing = account.openingBalance;
      if (account.accountClass === 'ASSET' || account.accountClass === 'EXPENSE') {
        closing = account.openingBalance + newDebit - newCredit;
      } else {
        closing = account.openingBalance + newCredit - newDebit;
      }
      return {
        ...account,
        currentDebit: newDebit,
        currentCredit: newCredit,
        closingBalance: closing
      };
    }));
  };

  const addSupplierInvoice = (invoice: Omit<SupplierInvoice, 'id' | 'systemRef'>) => {
    const id = `ap-${Date.now()}`;
    const systemRef = `AP-INV-2026-${String(supplierInvoices.length + 92).padStart(3, '0')}`;
    const newInvoice: SupplierInvoice = {
      ...invoice,
      id,
      systemRef
    };
    setSupplierInvoices(prev => [newInvoice, ...prev]);
  };

  const approveSupplierInvoice = (id: string) => {
    setSupplierInvoices(prev => prev.map(inv => {
      if (inv.id === id) {
        return {
          ...inv,
          approvalStatus: 'APPROVED_L2',
          status: 'APPROVED'
        };
      }
      return inv;
    }));
  };

  const postSupplierInvoiceToGL = (id: string) => {
    const inv = supplierInvoices.find(i => i.id === id);
    if (!inv || inv.status === 'POSTED') return;

    // Create corresponding GL Voucher
    const jvLines = [
      {
        id: `jl-${Date.now()}-1`,
        accountId: 'coa-5010',
        accountCode: '5010',
        accountName: 'Direct Material Purchases',
        debit: inv.subTotal,
        credit: 0,
        currency: inv.currency,
        exchangeRate: 1.0,
        baseDebit: inv.subTotal,
        baseCredit: 0,
        description: `AP Bill: ${inv.invoiceNumber} — ${inv.vendorName}`
      },
      {
        id: `jl-${Date.now()}-2`,
        accountId: 'coa-1050',
        accountCode: '1050',
        accountName: 'Input VAT Recoverable (5%)',
        debit: inv.vatAmount,
        credit: 0,
        currency: inv.currency,
        exchangeRate: 1.0,
        baseDebit: inv.vatAmount,
        baseCredit: 0,
        description: `5% Input VAT on ${inv.invoiceNumber}`
      },
      {
        id: `jl-${Date.now()}-3`,
        accountId: 'coa-2010',
        accountCode: '2010',
        accountName: 'Trade Accounts Payable',
        debit: 0,
        credit: inv.grandTotal,
        currency: inv.currency,
        exchangeRate: 1.0,
        baseDebit: 0,
        baseCredit: inv.grandTotal,
        description: `Payable to ${inv.vendorName}`
      }
    ];

    const jvId = `jv-${Date.now()}`;
    const voucherNumber = `JV-2026-${String(journalEntries.length + 45).padStart(4, '0')}`;
    const newJv: JournalEntry = {
      id: jvId,
      voucherNumber,
      voucherDate: new Date().toISOString().slice(0, 10),
      postingDate: new Date().toISOString().slice(0, 10),
      period: '2026-03',
      voucherType: 'AP_INVOICE',
      reference: inv.invoiceNumber,
      narration: `Automated AP posting for Vendor Invoice ${inv.invoiceNumber} (${inv.vendorName})`,
      currency: inv.currency,
      totalDebit: inv.grandTotal,
      totalCredit: inv.grandTotal,
      status: 'POSTED',
      createdBy: 'Nasser Al-Kindi (AP Accountant)',
      postedBy: 'SYSTEM_AP_ENGINE',
      postedAt: new Date().toISOString().replace('T', ' ').slice(0, 16),
      lines: jvLines
    };

    setJournalEntries(prev => [newJv, ...prev]);
    updateCoaBalancesFromLines(jvLines);

    setSupplierInvoices(prev => prev.map(i => {
      if (i.id === id) {
        return {
          ...i,
          status: 'POSTED',
          glVoucherId: jvId
        };
      }
      return i;
    }));
  };

  const addCustomerInvoice = (invoice: Omit<CustomerInvoice, 'id'>) => {
    const id = `ar-inv-${Date.now()}`;
    const newInv: CustomerInvoice = {
      ...invoice,
      id
    };
    setCustomerInvoices(prev => [newInv, ...prev]);
  };

  const addCustomerReceipt = (receipt: Omit<CustomerReceipt, 'id' | 'receiptNumber'>) => {
    const id = `rec-${Date.now()}`;
    const receiptNumber = `REC-2026-${String(customerReceipts.length + 55).padStart(4, '0')}`;
    const newReceipt: CustomerReceipt = {
      ...receipt,
      id,
      receiptNumber
    };
    setCustomerReceipts(prev => [newReceipt, ...prev]);

    // Update allocated invoice balances
    receipt.allocations.forEach(alloc => {
      setCustomerInvoices(prev => prev.map(inv => {
        if (inv.id === alloc.invoiceId) {
          const newAlloc = inv.allocatedAmount + alloc.allocatedAmount;
          const newBalance = inv.grandTotal - newAlloc;
          return {
            ...inv,
            allocatedAmount: newAlloc,
            balanceAmount: Math.max(0, newBalance),
            status: newBalance <= 0 ? 'PAID' : 'PARTIALLY_PAID'
          };
        }
        return inv;
      }));
    });
  };

  const runDepreciationPosting = () => {
    let totalDeprExpense = 0;
    fixedAssets.forEach(fa => {
      if (fa.status === 'ACTIVE') {
        totalDeprExpense += fa.monthlyDepreciationRate;
      }
    });

    const lines = [
      {
        id: `jl-depr-1`,
        accountId: 'coa-6030',
        accountCode: '6030',
        accountName: 'Depreciation Expense — Fixed Assets',
        debit: totalDeprExpense,
        credit: 0,
        currency: 'OMR',
        exchangeRate: 1.0,
        baseDebit: totalDeprExpense,
        baseCredit: 0,
        description: 'Monthly IAS 16 depreciation on PPE'
      },
      {
        id: `jl-depr-2`,
        accountId: 'coa-1520',
        accountCode: '1520',
        accountName: 'Accumulated Depreciation — PPE',
        debit: 0,
        credit: totalDeprExpense,
        currency: 'OMR',
        exchangeRate: 1.0,
        baseDebit: 0,
        baseCredit: totalDeprExpense,
        description: 'Credit to accumulated depreciation reserve'
      }
    ];

    addJournalEntry({
      voucherDate: new Date().toISOString().slice(0, 10),
      postingDate: new Date().toISOString().slice(0, 10),
      period: '2026-03',
      voucherType: 'DEPRECIATION',
      reference: 'DEPR-RUN-MAR2026',
      narration: 'Automated monthly fixed asset depreciation posting per IAS 16 standard.',
      currency: 'OMR',
      totalDebit: totalDeprExpense,
      totalCredit: totalDeprExpense,
      status: 'POSTED',
      createdBy: 'Fixed Asset Sub-ledger Engine',
      postedBy: 'SYSTEM_FA_ENGINE',
      postedAt: new Date().toISOString().replace('T', ' ').slice(0, 16),
      lines
    });

    // Update assets accumulated depreciation
    setFixedAssets(prev => prev.map(fa => {
      if (fa.status === 'ACTIVE') {
        const newAccum = fa.accumulatedDepreciation + fa.monthlyDepreciationRate;
        return {
          ...fa,
          accumulatedDepreciation: newAccum,
          netBookValue: Math.max(fa.salvageValue, fa.costBasis - newAccum)
        };
      }
      return fa;
    }));
  };

  const lockFiscalPeriod = (periodId: string, subledger: 'gl' | 'ap' | 'ar' | 'all', lockType: 'SOFT_CLOSED' | 'HARD_CLOSED' | 'OPEN') => {
    setFiscalPeriods(prev => prev.map(p => {
      if (p.id === periodId) {
        if (subledger === 'all') {
          return { ...p, glStatus: lockType, apStatus: lockType, arStatus: lockType, inventoryStatus: lockType, closedBy: 'Salim Al-Harthy', closedAt: new Date().toISOString().slice(0, 10) };
        } else if (subledger === 'gl') {
          return { ...p, glStatus: lockType };
        } else if (subledger === 'ap') {
          return { ...p, apStatus: lockType };
        } else if (subledger === 'ar') {
          return { ...p, arStatus: lockType };
        }
      }
      return p;
    }));
  };

  const executeCostAllocation = (cycleId: string) => {
    setCostAllocationCycles(prev => prev.map(c => {
      if (c.id === cycleId) {
        return {
          ...c,
          lastExecutedDate: new Date().toISOString().slice(0, 10)
        };
      }
      return c;
    }));
  };

  const reconcileBankTransaction = (transactionId: string) => {
    setBankTransactions(prev => prev.map(bt => {
      if (bt.id === transactionId) {
        return { ...bt, isReconciled: true };
      }
      return bt;
    }));
  };

  const reconcileIntercompanyTransaction = (id: string) => {
    setIntercompanyTransactions(prev => prev.map(t =>
      t.id === id && t.status === 'PENDING_MATCH' ? { ...t, isMatched: true, status: 'RECONCILED' } : t
    ));
  };

  const eliminateIntercompanyTransaction = (id: string) => {
    setIntercompanyTransactions(prev => prev.map(t =>
      t.id === id && t.status === 'RECONCILED'
        ? { ...t, status: 'ELIMINATED', eliminationVoucherId: t.eliminationVoucherId || `ELIM-JV-${String(prev.filter(x => x.eliminationVoucherId).length + 4).padStart(3, '0')}` }
        : t
    ));
  };

  const updateCurrencyRate = (currencyCode: string, exchangeRateToBase: number) => {
    if (!(exchangeRateToBase > 0)) return;
    const today = new Date().toISOString().slice(0, 10);
    setCurrencyRates(prev => prev.map(r =>
      r.currencyCode === currencyCode && !r.isBaseCurrency
        ? { ...r, exchangeRateToBase, inverseRate: Number((1 / exchangeRateToBase).toFixed(4)), lastUpdated: today }
        : r
    ));
  };

  const triggerYearEndClosing = (fiscalYear: string) => {
    // Calculate Net Profit to roll to Retained Earnings
    let totalRev = 0;
    let totalExp = 0;
    chartOfAccounts.forEach(acc => {
      if (acc.accountClass === 'REVENUE') totalRev += acc.closingBalance;
      if (acc.accountClass === 'EXPENSE') totalExp += acc.closingBalance;
    });
    const netIncome = totalRev - totalExp;

    addJournalEntry({
      voucherDate: `${fiscalYear}-12-31`,
      postingDate: `${fiscalYear}-12-31`,
      period: `${fiscalYear}-12`,
      voucherType: 'YEAR_END',
      reference: `YEAR-END-CLOSE-${fiscalYear}`,
      narration: `Fiscal Year ${fiscalYear} closing entry: Zeroing P&L accounts and transferring Net Income to Retained Earnings (Account 3020).`,
      currency: 'OMR',
      totalDebit: netIncome,
      totalCredit: netIncome,
      status: 'POSTED',
      createdBy: 'Salim Al-Harthy (CFO)',
      postedBy: 'SYSTEM_CLOSING_ENGINE',
      postedAt: new Date().toISOString().replace('T', ' ').slice(0, 16),
      lines: [
        { id: `jl-ye-1`, accountId: 'coa-4000', accountCode: '4000', accountName: 'OPERATING REVENUE (Summary)', debit: totalRev, credit: 0, currency: 'OMR', exchangeRate: 1.0, baseDebit: totalRev, baseCredit: 0, description: 'Close revenue accounts' },
        { id: `jl-ye-2`, accountId: 'coa-5000', accountCode: '5000', accountName: 'EXPENSES & COGS (Summary)', debit: 0, credit: totalExp, currency: 'OMR', exchangeRate: 1.0, baseDebit: 0, baseCredit: totalExp, description: 'Close expense accounts' },
        { id: `jl-ye-3`, accountId: 'coa-3020', accountCode: '3020', accountName: 'Retained Earnings (Brought Forward)', debit: 0, credit: netIncome, currency: 'OMR', exchangeRate: 1.0, baseDebit: 0, baseCredit: netIncome, description: `Net Profit rollover for FY${fiscalYear}` }
      ]
    });
  };

  const value = {
    currency,
    dataSourceKind: repository.kind,
    dataStatus,
    chartOfAccounts,
    journalEntries,
    recurringJournals,
    supplierInvoices,
    customerInvoices,
    customerReceipts,
    bankAccounts,
    bankTransactions,
    fixedAssets,
    fiscalPeriods,
    accrualsPrepayments,
    costCenters,
    profitCenters,
    costAllocationCycles,
    vatSummary,
    intercompanyTransactions,
    currencyRates,
    reconcileIntercompanyTransaction,
    eliminateIntercompanyTransaction,
    updateCurrencyRate,
    financialRatios,
    addJournalEntry,
    postJournalEntry,
    addSupplierInvoice,
    approveSupplierInvoice,
    postSupplierInvoiceToGL,
    addCustomerInvoice,
    addCustomerReceipt,
    runDepreciationPosting,
    lockFiscalPeriod,
    executeCostAllocation,
    reconcileBankTransaction,
    triggerYearEndClosing
  };

  return <FinanceContext.Provider value={value}>{children}</FinanceContext.Provider>;
};

export const useFinanceStore = () => {
  const context = useContext(FinanceContext);
  if (!context) {
    throw new Error('useFinanceStore must be used within a FinanceProvider');
  }
  return context;
};
