// ==========================================
// ARTIFY FINANCIAL ECOSYSTEM (AFE) — MODULE 16: FINANCIAL ACCOUNTING & REPORTING
// Master Store, Context Provider & Business Logic
// ==========================================

import React, { createContext, useContext, useState, useMemo, useEffect, useRef } from 'react';
import { getFinanceRepository, FINANCE_SEED, EMPTY_FINANCE_SNAPSHOT, type FinanceRepository } from './financeRepository';
import { HttpError, type DataSourceKind } from '@/src/services/dataSource';
import { notify } from '@/src/components/common/Feedback';
import {
  POSTABLE_STATUSES,
  currentPostingPeriod,
  postingDateFor,
  prepareJournalEntry,
  type PostingContext,
  type PostingResult
} from './financeValidation';
import { applyLinesToChart, buildReversalEntry } from './financeLedger';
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
  /** True when the general ledger (chart, periods, journals) lives on the server (plan T-16a); other screens then show demo data and cannot post. */
  ledgerOnServer: boolean;
  /** The company the module acts for (T-08); other server-backed panels (the AP sub-ledger, T-17b) load for it. */
  companyId?: string;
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
  /** Validates the voucher (balanced, open period, valid accounts, derived base amounts) and stores it; returns why it was refused otherwise. */
  addJournalEntry: (entry: Omit<JournalEntry, 'id' | 'voucherNumber'>) => PostingResult;
  postJournalEntry: (id: string) => PostingResult;
  /** Posts an equal and opposite voucher in the current open period and links the two; the original is never edited. */
  reverseJournalEntry: (id: string, reason?: string) => PostingResult;
  /** The same three actions for any data source: on the server the API decides and posts; with demo data they run the actions above. */
  createJournal: (entry: Omit<JournalEntry, 'id' | 'voucherNumber'>) => Promise<PostingResult>;
  postJournal: (id: string) => Promise<PostingResult>;
  reverseJournal: (id: string, reason?: string) => Promise<PostingResult>;
  addSupplierInvoice: (invoice: Omit<SupplierInvoice, 'id' | 'systemRef'>) => void;
  approveSupplierInvoice: (id: string) => void;
  postSupplierInvoiceToGL: (id: string) => PostingResult;
  addCustomerInvoice: (invoice: Omit<CustomerInvoice, 'id'>) => void;
  addCustomerReceipt: (receipt: Omit<CustomerReceipt, 'id' | 'receiptNumber'>) => void;
  runDepreciationPosting: () => PostingResult;
  /** In server mode it returns a promise and the period changes on the server (plan T-16b). */
  lockFiscalPeriod: (periodId: string, subledger: 'gl' | 'ap' | 'ar' | 'all', lockType: 'SOFT_CLOSED' | 'HARD_CLOSED' | 'OPEN') => void | Promise<void>;
  executeCostAllocation: (cycleId: string) => void;
  reconcileBankTransaction: (transactionId: string) => void;
  reconcileIntercompanyTransaction: (id: string) => void;
  eliminateIntercompanyTransaction: (id: string) => void;
  updateCurrencyRate: (currencyCode: string, exchangeRateToBase: number) => void | Promise<void>;
  triggerYearEndClosing: (fiscalYear: string) => PostingResult | Promise<PostingResult>;
}

const FinanceContext = createContext<FinanceContextType | undefined>(undefined);

export const FinanceProvider: React.FC<{ children: React.ReactNode; companyId?: string; repository?: FinanceRepository }> = ({ children, companyId, repository: repositoryProp }) => {
  const [currency] = useState<string>('OMR');

  // Data comes through the repository: the demo data is available immediately; with the API
  // (VITE_DATA_SOURCE=http) the store starts empty and fills in when the snapshot arrives.
  const repository = useMemo(() => repositoryProp ?? getFinanceRepository(), [repositoryProp]);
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
    // Company switch: drop the previous company's records at once, so they are never shown (or posted against) under the new one.
    setChartOfAccounts(EMPTY_FINANCE_SNAPSHOT.chartOfAccounts);
    setJournalEntries(EMPTY_FINANCE_SNAPSHOT.journalEntries);
    setRecurringJournals(EMPTY_FINANCE_SNAPSHOT.recurringJournals);
    setSupplierInvoices(EMPTY_FINANCE_SNAPSHOT.supplierInvoices);
    setCustomerInvoices(EMPTY_FINANCE_SNAPSHOT.customerInvoices);
    setCustomerReceipts(EMPTY_FINANCE_SNAPSHOT.customerReceipts);
    setBankAccounts(EMPTY_FINANCE_SNAPSHOT.bankAccounts);
    setBankTransactions(EMPTY_FINANCE_SNAPSHOT.bankTransactions);
    setFixedAssets(EMPTY_FINANCE_SNAPSHOT.fixedAssets);
    setFiscalPeriods(EMPTY_FINANCE_SNAPSHOT.fiscalPeriods);
    setAccrualsPrepayments(EMPTY_FINANCE_SNAPSHOT.accrualsPrepayments);
    setCostCenters(EMPTY_FINANCE_SNAPSHOT.costCenters);
    setProfitCenters(EMPTY_FINANCE_SNAPSHOT.profitCenters);
    setCostAllocationCycles(EMPTY_FINANCE_SNAPSHOT.costAllocationCycles);
    setVatSummary(EMPTY_FINANCE_SNAPSHOT.vatSummary);
    setIntercompanyTransactions(EMPTY_FINANCE_SNAPSHOT.intercompanyTransactions);
    setCurrencyRates(EMPTY_FINANCE_SNAPSHOT.currencyRates);
    setFinancialRatios(EMPTY_FINANCE_SNAPSHOT.financialRatios);
    setDataStatus('loading');
    repository
      .load({ companyId })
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
  }, [repository, companyId]);

  // The general ledger on the server (plan T-16a), when the repository has one.
  const ledger = repository.ledger;
  const activeCompany = useRef(companyId);
  activeCompany.current = companyId;
  const notOnServer = (what: string) =>
    `${what} is not available yet while Finance runs on the server: only manual journals are posted there so far; this screen shows demo data`;

  // Actions
  const idSequence = useRef(0);
  const nextId = (prefix: string) => `${prefix}-${Date.now()}-${++idSequence.current}`;
  const nextVoucherNumber = () => `JV-2026-${String(journalEntries.length + 45).padStart(4, '0')}`;
  const postingContext = (): PostingContext => ({
    accounts: chartOfAccounts,
    periods: fiscalPeriods,
    rates: currencyRates,
    baseCurrency: currency
  });
  const refuse = (...errors: string[]): PostingResult => ({ ok: false, errors });

  const addJournalEntry = (entry: Omit<JournalEntry, 'id' | 'voucherNumber'>): PostingResult => {
    if (ledger) return refuse(notOnServer('Posting from this screen'));
    const prepared = prepareJournalEntry(entry, postingContext(), { post: entry.status === 'POSTED' });
    if (prepared.ok === false) return prepared;
    const newEntry: JournalEntry = { ...prepared.entry, id: nextId('jv'), voucherNumber: nextVoucherNumber() };
    setJournalEntries(prev => [newEntry, ...prev]);
    // The ledger is updated once, here, never inside a state updater (StrictMode runs updaters twice).
    if (newEntry.status === 'POSTED') updateCoaBalancesFromLines(newEntry.lines);
    return { ok: true, entry: newEntry };
  };

  const postJournalEntry = (id: string): PostingResult => {
    if (ledger) return refuse(notOnServer('Posting from this screen'));
    const entry = journalEntries.find(jv => jv.id === id);
    if (!entry) return refuse('Voucher not found');
    if (entry.status === 'POSTED') return refuse(`${entry.voucherNumber} is already posted`);
    if (!POSTABLE_STATUSES.includes(entry.status)) {
      return refuse(`${entry.voucherNumber} is ${entry.status.toLowerCase()} and cannot be posted`);
    }
    const prepared = prepareJournalEntry({ ...entry, status: 'POSTED' as const }, postingContext(), { post: true });
    if (prepared.ok === false) return prepared;
    const posted: JournalEntry = {
      ...prepared.entry,
      postedBy: 'Salim Al-Harthy (CFO)',
      postedAt: new Date().toISOString().replace('T', ' ').slice(0, 16)
    };
    updateCoaBalancesFromLines(posted.lines);
    setJournalEntries(prev => prev.map(jv => (jv.id === id ? posted : jv)));
    return { ok: true, entry: posted };
  };

  const reverseJournalEntry = (id: string, reason?: string): PostingResult => {
    if (ledger) return refuse(notOnServer('Reversing from this screen'));
    const original = journalEntries.find(jv => jv.id === id);
    if (!original) return refuse('Voucher not found');
    if (original.status !== 'POSTED') return refuse(`${original.voucherNumber} is not posted; only posted vouchers can be reversed`);
    if (original.reversedBy) return refuse(`${original.voucherNumber} has already been reversed`);
    if (original.reversalOf) return refuse(`${original.voucherNumber} is itself a reversal and cannot be reversed again`);
    const period = currentPostingPeriod(fiscalPeriods);
    if (!period) return refuse('There is no open fiscal period to post the reversal to');
    const reversal = buildReversalEntry(original, { period: period.periodCode, date: postingDateFor(period), reason });
    const prepared = prepareJournalEntry(reversal, postingContext(), { post: true });
    if (prepared.ok === false) return prepared;
    const stored: JournalEntry = { ...prepared.entry, id: nextId('jv'), voucherNumber: nextVoucherNumber() };
    updateCoaBalancesFromLines(stored.lines);
    setJournalEntries(prev => [stored, ...prev.map(jv => (jv.id === id ? { ...jv, reversedBy: stored.id } : jv))]);
    return { ok: true, entry: stored };
  };

  /** Reloads the chart, periods and journals from the server after a posting, unless the user has switched company meanwhile. */
  const refreshLedger = async () => {
    if (!ledger) return;
    const company = companyId;
    try {
      const fresh = await ledger.loadLedger({ companyId: company });
      if (activeCompany.current !== company) return;
      setChartOfAccounts(fresh.chartOfAccounts);
      setFiscalPeriods(fresh.fiscalPeriods);
      setJournalEntries(fresh.journalEntries);
      if (fresh.currencyRates) setCurrencyRates(fresh.currencyRates);
    } catch {
      notify('Posted, but the ledger could not be reloaded; reopen Finance to see the new balances', 'error');
    }
  };

  const onServer = async (call: (api: NonNullable<typeof ledger>) => Promise<JournalEntry>): Promise<PostingResult> => {
    if (!ledger) return refuse('The general ledger is not on the server');
    try {
      const entry = await call(ledger);
      await refreshLedger();
      return { ok: true, entry };
    } catch (error) {
      return refuse(...(error instanceof HttpError ? error.reasons : ['The server could not be reached; nothing was saved']));
    }
  };

  const createJournal = (entry: Omit<JournalEntry, 'id' | 'voucherNumber'>): Promise<PostingResult> => {
    if (!ledger) return Promise.resolve(addJournalEntry(entry));
    return onServer(api =>
      api.createJournal(
        {
          voucherType: entry.voucherType,
          voucherDate: entry.voucherDate,
          postingDate: entry.postingDate,
          reference: entry.reference,
          narration: entry.narration,
          // Amounts typed in the form go to the server as written; it refuses more than the currency's decimals.
          lines: entry.lines.map(l => ({ accountCode: l.accountCode, debit: String(l.debit || 0), credit: String(l.credit || 0), currency: l.currency, description: l.description })),
          post: entry.status === 'POSTED'
        },
        { companyId }
      )
    );
  };
  const postJournal = (id: string): Promise<PostingResult> => (ledger ? onServer(api => api.postJournal(id, { companyId })) : Promise.resolve(postJournalEntry(id)));
  const reverseJournal = (id: string, reason?: string): Promise<PostingResult> =>
    ledger ? onServer(api => api.reverseJournal(id, reason, { companyId })) : Promise.resolve(reverseJournalEntry(id, reason));

  const updateCoaBalancesFromLines = (lines: JournalEntry['lines']) => {
    setChartOfAccounts(prev => applyLinesToChart(prev, lines));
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

  const postSupplierInvoiceToGL = (id: string): PostingResult => {
    if (ledger) return refuse(notOnServer('Posting supplier invoices'));
    const inv = supplierInvoices.find(i => i.id === id);
    if (!inv) return refuse('Supplier invoice not found');
    if (inv.status === 'POSTED') return refuse(`${inv.invoiceNumber} is already posted`);
    const period = currentPostingPeriod(fiscalPeriods);
    if (!period) return refuse('There is no open fiscal period to post to');
    const date = postingDateFor(period);

    // Base amounts are derived by the validation from each line's rate (the rate table for foreign currencies).
    const line = (n: number, code: string, name: string, debit: number, credit: number, description: string) => ({
      id: `jl-${Date.now()}-${n}`,
      accountId: `coa-${code}`,
      accountCode: code,
      accountName: name,
      debit,
      credit,
      currency: inv.currency,
      exchangeRate: 1.0,
      baseDebit: debit,
      baseCredit: credit,
      description
    });
    const posted = addJournalEntry({
      voucherDate: date,
      postingDate: date,
      period: period.periodCode,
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
      lines: [
        line(1, '5010', 'Direct Material Purchases', inv.subTotal, 0, `AP Bill: ${inv.invoiceNumber} — ${inv.vendorName}`),
        line(2, '1050', 'Input VAT Recoverable (5%)', inv.vatAmount, 0, `5% Input VAT on ${inv.invoiceNumber}`),
        line(3, '2010', 'Trade Accounts Payable', 0, inv.grandTotal, `Payable to ${inv.vendorName}`)
      ]
    });
    if (posted.ok === false) return posted;

    setSupplierInvoices(prev => prev.map(i => (i.id === id ? { ...i, status: 'POSTED', glVoucherId: posted.entry.id } : i)));
    return posted;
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

  const runDepreciationPosting = (): PostingResult => {
    if (ledger) return refuse(notOnServer('Depreciation posting'));
    let totalDeprExpense = 0;
    fixedAssets.forEach(fa => {
      if (fa.status === 'ACTIVE') {
        totalDeprExpense += fa.monthlyDepreciationRate;
      }
    });
    const period = currentPostingPeriod(fiscalPeriods);
    if (!period) return refuse('There is no open fiscal period to post to');
    const date = postingDateFor(period);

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

    const posted = addJournalEntry({
      voucherDate: date,
      postingDate: date,
      period: period.periodCode,
      voucherType: 'DEPRECIATION',
      reference: `DEPR-RUN-${period.periodCode}`,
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
    // The asset register is only updated when the ledger accepted the voucher.
    if (posted.ok === false) return posted;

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
    return posted;
  };

  const reasonsOf = (error: unknown) => (error instanceof HttpError ? error.reasons : ['The server could not be reached; nothing was changed']);

  /**
   * Server mode (plan T-16b, default D-31): one status per period for the whole ledger. Close is a soft close, a hard close
   * also locks the period (only once the earlier periods are locked), and reopening is recorded with a reason.
   */
  const changePeriodOnServer = async (api: NonNullable<typeof ledger>, periodId: string, lockType: 'SOFT_CLOSED' | 'HARD_CLOSED' | 'OPEN') => {
    const period = fiscalPeriods.find(p => p.id === periodId);
    const scope = { companyId };
    try {
      if (lockType === 'OPEN') {
        await api.changePeriodStatus(periodId, 'REOPEN', 'Reopened from the Period-End Closing screen', scope);
        notify(`Period ${period?.periodCode ?? ''} reopened`);
      } else {
        if (period?.glStatus === 'OPEN') await api.changePeriodStatus(periodId, 'CLOSE', undefined, scope);
        if (lockType === 'HARD_CLOSED') {
          try {
            await api.changePeriodStatus(periodId, 'LOCK', undefined, scope);
            notify(`Period ${period?.periodCode ?? ''} closed and locked`);
          } catch (error) {
            notify(`Period ${period?.periodCode ?? ''} closed (soft close) but not locked: ${reasonsOf(error).join('; ')}`, 'error');
          }
        } else notify(`Period ${period?.periodCode ?? ''} closed`);
      }
    } catch (error) {
      notify(reasonsOf(error).join('; '), 'error');
    }
    await refreshLedger();
  };

  const lockFiscalPeriod = (periodId: string, subledger: 'gl' | 'ap' | 'ar' | 'all', lockType: 'SOFT_CLOSED' | 'HARD_CLOSED' | 'OPEN') => {
    if (ledger) return changePeriodOnServer(ledger, periodId, lockType);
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
    if (ledger) {
      // The server keeps base units per one foreign unit (default D-33): the inverse of the rate shown here, to 8 decimals.
      const rate = (1 / exchangeRateToBase).toFixed(8);
      return ledger
        .setExchangeRate(currencyCode, rate, new Date().toISOString().slice(0, 10), { companyId })
        .then(() => refreshLedger())
        .then(() => notify(`${currencyCode} rate saved: 1 ${currencyCode} = ${rate} ${currency}`))
        .catch(error => notify(reasonsOf(error).join('; '), 'error'));
    }
    const today = new Date().toISOString().slice(0, 10);
    setCurrencyRates(prev => prev.map(r =>
      r.currencyCode === currencyCode && !r.isBaseCurrency
        ? { ...r, exchangeRateToBase, inverseRate: Number((1 / exchangeRateToBase).toFixed(4)), lastUpdated: today }
        : r
    ));
  };

  const triggerYearEndClosing = (fiscalYear: string): PostingResult | Promise<PostingResult> => {
    if (ledger) {
      const api = ledger;
      return (async (): Promise<PostingResult> => {
        try {
          const entry = await api.closeFiscalYear(Number(fiscalYear), { companyId });
          await refreshLedger();
          return entry ? { ok: true, entry } : refuse(`Fiscal year ${fiscalYear} was closed; it had no revenue or expense balances to move, so no journal was posted`);
        } catch (error) {
          return refuse(...reasonsOf(error));
        }
      })();
    }
    // Close every revenue and expense posting (leaf) account to zero and move the net result to Retained Earnings (3020).
    // Header and control accounts are skipped: they only hold roll-ups of their children.
    const isLeaf = (code: string) => !chartOfAccounts.some(a => a.parentCode === code);
    const revenue = chartOfAccounts.filter(a => a.accountClass === 'REVENUE' && isLeaf(a.code) && a.closingBalance !== 0);
    const expense = chartOfAccounts.filter(a => a.accountClass === 'EXPENSE' && isLeaf(a.code) && a.closingBalance !== 0);
    const totalRev = revenue.reduce((sum, a) => sum + a.closingBalance, 0);
    const totalExp = expense.reduce((sum, a) => sum + a.closingBalance, 0);
    const netIncome = totalRev - totalExp;

    const line = (n: number, a: { id: string; code: string; name: string }, debit: number, credit: number, description: string) => ({
      id: `jl-ye-${n}`,
      accountId: a.id,
      accountCode: a.code,
      accountName: a.name,
      debit,
      credit,
      currency: 'OMR',
      exchangeRate: 1.0,
      baseDebit: debit,
      baseCredit: credit,
      description
    });
    const lines = [
      ...revenue.map((a, i) => line(i + 1, a, a.closingBalance, 0, `Close ${a.name}`)),
      ...expense.map((a, i) => line(revenue.length + i + 1, a, 0, a.closingBalance, `Close ${a.name}`)),
      ...(netIncome > 0
        ? [line(900, { id: 'coa-3020', code: '3020', name: 'Retained Earnings (Brought Forward)' }, 0, netIncome, `Net Profit rollover for FY${fiscalYear}`)]
        : netIncome < 0
          ? [line(900, { id: 'coa-3020', code: '3020', name: 'Retained Earnings (Brought Forward)' }, -netIncome, 0, `Net Loss rollover for FY${fiscalYear}`)]
          : [])
    ];

    return addJournalEntry({
      voucherDate: `${fiscalYear}-12-31`,
      postingDate: `${fiscalYear}-12-31`,
      period: `${fiscalYear}-12`,
      voucherType: 'YEAR_END',
      reference: `YEAR-END-CLOSE-${fiscalYear}`,
      narration: `Fiscal Year ${fiscalYear} closing entry: Zeroing P&L accounts and transferring Net Income to Retained Earnings (Account 3020).`,
      currency: 'OMR',
      totalDebit: totalRev,
      totalCredit: totalRev,
      status: 'POSTED',
      createdBy: 'Salim Al-Harthy (CFO)',
      postedBy: 'SYSTEM_CLOSING_ENGINE',
      postedAt: new Date().toISOString().replace('T', ' ').slice(0, 16),
      lines
    });
  };

  const value = {
    currency,
    dataSourceKind: repository.kind,
    dataStatus,
    ledgerOnServer: !!ledger,
    companyId,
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
    reverseJournalEntry,
    createJournal,
    postJournal,
    reverseJournal,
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
