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
import type { AccountSubClass, VoucherStatus, VoucherType } from '../types/financeTypes';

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

/** What the server keeps today (plan T-16a): the chart with balances, the fiscal periods and the journals. */
export type FinanceLedger = Pick<FinanceSnapshot, 'chartOfAccounts' | 'fiscalPeriods' | 'journalEntries'> & Partial<Pick<FinanceSnapshot, 'currencyRates'>>;

/** Period actions on the server (plan T-16b, default D-31): close (soft), reopen with a reason, lock (hard). */
export type PeriodAction = 'CLOSE' | 'REOPEN' | 'LOCK';

/** A manual journal as the API takes it: amounts are decimal strings, never floating-point numbers. */
export interface JournalDraft {
  voucherType: VoucherType;
  voucherDate: string;
  postingDate: string;
  reference: string;
  narration: string;
  lines: { accountCode: string; debit: string; credit: string; currency?: string; description: string }[];
  post: boolean;
}

/** The general ledger on the server: every rule (balance, period, accounts, permissions) is decided there. */
export interface FinanceLedgerApi {
  loadLedger(scope?: RepositoryScope): Promise<FinanceLedger>;
  createJournal(draft: JournalDraft, scope?: RepositoryScope): Promise<JournalEntry>;
  postJournal(id: string, scope?: RepositoryScope): Promise<JournalEntry>;
  reverseJournal(id: string, reason: string | undefined, scope?: RepositoryScope): Promise<JournalEntry>;
  changePeriodStatus(periodId: string, action: PeriodAction, reason: string | undefined, scope?: RepositoryScope): Promise<void>;
  /** `rate` is in base units per one unit of `currency` (default D-33), as a decimal string. */
  setExchangeRate(currency: string, rate: string, rateDate: string, scope?: RepositoryScope): Promise<void>;
  /** Year-end closing (default D-32); null when there was nothing to move to retained earnings. */
  closeFiscalYear(fiscalYear: number, scope?: RepositoryScope): Promise<JournalEntry | null>;
}

export interface FinanceRepository {
  readonly kind: DataSourceKind;
  /** Loads the full module state for one company (the API refuses a company the user does not belong to). */
  load(scope?: RepositoryScope): Promise<FinanceSnapshot>;
  /** Present when the general ledger lives on the server; absent for the demo data, which the store posts to itself. */
  readonly ledger?: FinanceLedgerApi;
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

// ---------- the API (plan T-16a) ----------

interface ApiAccount {
  id: string;
  code: string;
  name: string;
  nameAr: string | null;
  accountClass: ChartOfAccount['accountClass'];
  subClass: string;
  parentCode: string | null;
  level: number;
  isPostable: boolean;
  isReconcilable: boolean;
  isActive: boolean;
  currency: string | null;
  description: string;
  opening: string;
  debit: string;
  credit: string;
  balance: string;
}

interface ApiPeriod {
  id: string;
  code: string;
  startsOn: string;
  endsOn: string;
  status: 'OPEN' | 'CLOSED' | 'LOCKED';
}

interface ApiJournal {
  id: string;
  number: string;
  voucherType: VoucherType;
  status: VoucherStatus;
  voucherDate: string;
  postingDate: string;
  periodCode: string | null;
  currency: string;
  totalDebit: string;
  totalCredit: string;
  reference: string;
  narration: string;
  reversalOf: string | null;
  reversedBy: string | null;
  createdByLabel: string;
  postedByLabel: string | null;
  postedAt: string | null;
  lines: { lineNo: number; accountId: string; accountCode: string; accountName: string; currency: string; rate: string; debit: string; credit: string; baseDebit: string; baseCredit: string; description: string }[];
}

// Amounts arrive as exact decimal strings; the screens display numbers, so they are converted only here, for display.
const num = (v: string) => Number(v);

const toAccount = (a: ApiAccount, baseCurrency: string): ChartOfAccount => ({
  id: a.id,
  code: a.code,
  name: a.name,
  nameAr: a.nameAr ?? undefined,
  accountClass: a.accountClass,
  subClass: a.subClass as AccountSubClass,
  parentCode: a.parentCode ?? undefined,
  level: a.level,
  currency: a.currency ?? baseCurrency,
  isReconcilable: a.isReconcilable,
  isActive: a.isActive,
  // Header and control accounts show their rolled-up balance only, as in the demo data, so totals never count a movement twice.
  openingBalance: a.isPostable ? num(a.opening) : 0,
  currentDebit: a.isPostable ? num(a.debit) : 0,
  currentCredit: a.isPostable ? num(a.credit) : 0,
  closingBalance: num(a.balance),
  description: a.description || undefined
});

const GL_STATUS: Record<ApiPeriod['status'], FiscalPeriod['glStatus']> = { OPEN: 'OPEN', CLOSED: 'SOFT_CLOSED', LOCKED: 'HARD_CLOSED' };
const toPeriod = (p: ApiPeriod): FiscalPeriod => {
  const status = GL_STATUS[p.status];
  return {
    id: p.id,
    periodCode: p.code,
    periodName: new Date(`${p.startsOn}T00:00:00Z`).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
    startDate: p.startsOn,
    endDate: p.endsOn,
    // Only the general-ledger status is kept on the server so far; the sub-ledgers follow it.
    glStatus: status,
    apStatus: status,
    arStatus: status,
    inventoryStatus: status
  };
};

export const toJournalEntry = (j: ApiJournal): JournalEntry => ({
  id: j.id,
  voucherNumber: j.number,
  voucherDate: j.voucherDate,
  postingDate: j.postingDate,
  period: j.periodCode ?? j.postingDate.slice(0, 7),
  voucherType: j.voucherType,
  reference: j.reference,
  narration: j.narration,
  currency: j.currency,
  totalDebit: num(j.totalDebit),
  totalCredit: num(j.totalCredit),
  status: j.status,
  lines: j.lines.map(l => ({
    id: `${j.id}-${l.lineNo}`,
    accountId: l.accountId,
    accountCode: l.accountCode,
    accountName: l.accountName,
    debit: num(l.debit),
    credit: num(l.credit),
    currency: l.currency,
    exchangeRate: num(l.rate),
    baseDebit: num(l.baseDebit),
    baseCredit: num(l.baseCredit),
    description: l.description
  })),
  createdBy: j.createdByLabel,
  postedBy: j.postedByLabel ?? undefined,
  postedAt: j.postedAt ? j.postedAt.replace('T', ' ').slice(0, 16) : undefined,
  reversalOf: j.reversalOf ?? undefined,
  reversedBy: j.reversedBy ?? undefined
});

const newIdempotencyKey = () => globalThis.crypto.randomUUID();

interface ApiRate {
  currency: string;
  rateDate: string;
  rate: string;
}

/** Server rates are base units per foreign unit; the screens show foreign units per base unit (and the inverse). */
const withServerRates = (rates: FinanceSnapshot['currencyRates'], server: ApiRate[]): FinanceSnapshot['currencyRates'] =>
  rates.map(r => {
    const found = server.find(s => s.currency === r.currencyCode);
    if (!found || r.isBaseCurrency) return r;
    const inverse = Number(found.rate);
    return { ...r, inverseRate: inverse, exchangeRateToBase: Number((1 / inverse).toFixed(4)), lastUpdated: found.rateDate };
  });

/**
 * API-backed repository. The general ledger (chart, periods, journals) comes from the server. The other Finance screens are
 * not on the server yet: they keep showing the demo data, read-only for posting (owner decision Q-12, proposed default).
 */
export const createHttpFinanceRepository = (apiBaseUrl: string, baseCurrency = 'OMR'): FinanceRepository => {
  const url = (path: string) => `${apiBaseUrl}/v1/finance${path}`;
  const send = (path: string, scope: RepositoryScope | undefined, body: unknown) =>
    fetchJson<ApiJournal>(url(path), {
      method: 'POST',
      headers: { ...scopeHeaders(scope), 'Content-Type': 'application/json', 'Idempotency-Key': newIdempotencyKey() },
      body: JSON.stringify(body ?? {})
    }).then(toJournalEntry);

  const loadLedger = async (scope?: RepositoryScope): Promise<FinanceLedger> => {
    const headers = scopeHeaders(scope);
    const [accounts, periods] = await Promise.all([
      fetchJson<{ data: ApiAccount[] }>(url('/accounts'), { headers }),
      fetchJson<{ data: ApiPeriod[] }>(url('/periods'), { headers })
    ]);
    const journals: ApiJournal[] = [];
    for (let cursor: string | null = null, pages = 0; pages < 50; pages++) {
      const page: { data: ApiJournal[]; page: { nextCursor: string | null } } = await fetchJson(url(`/journals?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`), { headers });
      journals.push(...page.data);
      cursor = page.page.nextCursor;
      if (!cursor) break;
    }
    // Exchange rates in force today (plan T-16d). The other screens still work on the demo rates if they cannot be read.
    const today = new Date().toISOString().slice(0, 10);
    const rates = await fetchJson<{ data: ApiRate[] }>(url(`/exchange-rates?on=${today}`), { headers }).then(
      r => (Array.isArray(r?.data) ? r.data : null),
      () => null
    );
    return {
      chartOfAccounts: accounts.data.map(a => toAccount(a, baseCurrency)),
      fiscalPeriods: periods.data.map(toPeriod),
      journalEntries: journals.map(toJournalEntry),
      ...(rates ? { currencyRates: withServerRates(FINANCE_SEED.currencyRates, rates) } : {})
    };
  };
  const call = <T,>(path: string, scope: RepositoryScope | undefined, body: unknown) =>
    fetchJson<T>(url(path), {
      method: 'POST',
      headers: { ...scopeHeaders(scope), 'Content-Type': 'application/json', 'Idempotency-Key': newIdempotencyKey() },
      body: JSON.stringify(body ?? {})
    });

  const ledger: FinanceLedgerApi = {
    loadLedger,
    createJournal: (draft, scope) => send('/journals', scope, draft),
    postJournal: (id, scope) => send(`/journals/${encodeURIComponent(id)}/post`, scope, {}),
    reverseJournal: (id, reason, scope) => send(`/journals/${encodeURIComponent(id)}/reverse`, scope, reason ? { reason } : {}),
    changePeriodStatus: async (periodId, action, reason, scope) => {
      await call(`/periods/${encodeURIComponent(periodId)}/${action.toLowerCase()}`, scope, reason ? { reason } : {});
    },
    setExchangeRate: async (currency, rate, rateDate, scope) => {
      await call('/exchange-rates', scope, { currency, rate, rateDate });
    },
    closeFiscalYear: async (fiscalYear, scope) => {
      const result = await call<{ journal: ApiJournal | null }>(`/fiscal-years/${fiscalYear}/close`, scope, {});
      return result.journal ? toJournalEntry(result.journal) : null;
    }
  };

  return {
    kind: 'http',
    ledger,
    load: async scope => ({ ...structuredClone(FINANCE_SEED), ...(await loadLedger(scope)) })
  };
};

export const getFinanceRepository = (): FinanceRepository => {
  const config = getDataSourceConfig();
  return config.kind === 'http' && config.apiBaseUrl ? createHttpFinanceRepository(config.apiBaseUrl) : mockFinanceRepository;
};
