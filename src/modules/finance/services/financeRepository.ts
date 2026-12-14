// ==========================================
// ARTIFY FINANCIAL ECOSYSTEM (AFE) — MODULE 16: FINANCIAL ACCOUNTING & REPORTING
// Repository: where the Finance store gets its data. The store only talks to this interface,
// so switching from the demo data to the API is a configuration change, not a UI change.
// ==========================================

import type {
  AccrualPrepayment,
  BankAccount,
  BankTransaction,
  ChartOfAccount,
  CostAllocationCycle,
  CostCenter,
  CurrencyRate,
  CustomerInvoice,
  CustomerReceipt,
  FinancialRatio,
  FiscalPeriod,
  FixedAssetEntry,
  IntercompanyTransaction,
  JournalEntry,
  ProfitCenter,
  RecurringJournal,
  SupplierInvoice,
  VatSummary
} from '../types/financeTypes';
import {
  initialChartOfAccounts,
  initialJournalEntries,
  initialRecurringJournals,
  initialSupplierInvoices,
  initialCustomerInvoices,
  initialCustomerReceipts,
  initialBankAccounts,
  initialBankTransactions,
  initialFixedAssets,
  initialFiscalPeriods,
  initialAccrualsPrepayments,
  initialCostCenters,
  initialProfitCenters,
  initialCostAllocationCycles,
  initialVatSummary,
  initialIntercompanyTransactions,
  initialCurrencyRates,
  initialFinancialRatios
} from '../data/initialFinanceData';
import { getDataSourceConfig, fetchJson, scopeHeaders, type DataSourceKind, type RepositoryScope } from '@/src/services/dataSource';

/** Everything the Finance module loads at start-up. */
export interface FinanceSnapshot {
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
}

export interface FinanceRepository {
  readonly kind: DataSourceKind;
  /** Loads the full module state for one company (the API refuses a company the user does not belong to). */
  load(scope?: RepositoryScope): Promise<FinanceSnapshot>;
}

/** The fictional demo tenant. */
export const FINANCE_SEED: FinanceSnapshot = {
  chartOfAccounts: initialChartOfAccounts,
  journalEntries: initialJournalEntries,
  recurringJournals: initialRecurringJournals,
  supplierInvoices: initialSupplierInvoices,
  customerInvoices: initialCustomerInvoices,
  customerReceipts: initialCustomerReceipts,
  bankAccounts: initialBankAccounts,
  bankTransactions: initialBankTransactions,
  fixedAssets: initialFixedAssets,
  fiscalPeriods: initialFiscalPeriods,
  accrualsPrepayments: initialAccrualsPrepayments,
  costCenters: initialCostCenters,
  profitCenters: initialProfitCenters,
  costAllocationCycles: initialCostAllocationCycles,
  vatSummary: initialVatSummary,
  intercompanyTransactions: initialIntercompanyTransactions,
  currencyRates: initialCurrencyRates,
  financialRatios: initialFinancialRatios
};

/** Starting state while the API loads: no records, and an empty draft VAT summary. */
export const EMPTY_FINANCE_SNAPSHOT: FinanceSnapshot = {
  chartOfAccounts: [],
  journalEntries: [],
  recurringJournals: [],
  supplierInvoices: [],
  customerInvoices: [],
  customerReceipts: [],
  bankAccounts: [],
  bankTransactions: [],
  fixedAssets: [],
  fiscalPeriods: [],
  accrualsPrepayments: [],
  costCenters: [],
  profitCenters: [],
  costAllocationCycles: [],
  vatSummary: {
    period: '',
    standardRatedSales: 0,
    zeroRatedSales: 0,
    exemptSales: 0,
    totalOutputVat: 0,
    standardRatedPurchases: 0,
    importVatPaid: 0,
    totalInputVat: 0,
    badDebtReliefAdjustments: 0,
    netVatPayable: 0,
    filingDueDate: '',
    status: 'DRAFT'
  },
  intercompanyTransactions: [],
  currencyRates: [],
  financialRatios: []
};

export const mockFinanceRepository: FinanceRepository = {
  kind: 'mock',
  load: async () => structuredClone(FINANCE_SEED)
};

/** API-backed repository; the endpoint is defined in Phase B (docs/DEVELOPMENT_PLAN.md). */
export const createHttpFinanceRepository = (apiBaseUrl: string): FinanceRepository => ({
  kind: 'http',
  load: scope => fetchJson<FinanceSnapshot>(`${apiBaseUrl}/finance/snapshot`, { headers: scopeHeaders(scope) })
});

export const getFinanceRepository = (): FinanceRepository => {
  const config = getDataSourceConfig();
  return config.kind === 'http' && config.apiBaseUrl ? createHttpFinanceRepository(config.apiBaseUrl) : mockFinanceRepository;
};
