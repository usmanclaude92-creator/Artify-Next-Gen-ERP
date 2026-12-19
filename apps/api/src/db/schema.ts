import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  char,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid
} from 'drizzle-orm/pg-core';

/**
 * Baseline schema (plan B2): tenancy, identity, companies, currencies, fiscal calendar,
 * document numbering, audit trail, idempotency and attachments.
 * Money columns are numeric(18,3) and travel as decimal strings; never as JavaScript numbers.
 */

export const userStatus = pgEnum('user_status', ['ACTIVE', 'LOCKED', 'DISABLED']);
export const companyStatus = pgEnum('company_status', ['ACTIVE', 'SUSPENDED', 'CLOSED']);
export const periodStatus = pgEnum('period_status', ['OPEN', 'CLOSED', 'LOCKED']);
export const approvalStatus = pgEnum('approval_status', ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']);

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const tenants = pgTable('tenants', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  createdAt: createdAt()
});

export const currencies = pgTable('currencies', {
  code: char('code', { length: 3 }).primaryKey(),
  name: text('name').notNull(),
  /** Decimal places of the minor unit (OMR 3, USD 2, JPY 0). */
  minorUnits: smallint('minor_units').notNull()
});

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    /** The `sub` claim from the identity provider. */
    subject: text('subject').notNull(),
    email: text('email').notNull(),
    fullName: text('full_name').notNull(),
    status: userStatus('status').notNull().default('ACTIVE'),
    isTenantAdmin: boolean('is_tenant_admin').notNull().default(false),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('users_tenant_subject_uq').on(t.tenantId, t.subject),
    uniqueIndex('users_tenant_email_uq').on(t.tenantId, sql`lower(${t.email})`)
  ]
);

export const companies = pgTable(
  'companies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    country: text('country').notNull(),
    baseCurrency: char('base_currency', { length: 3 }).notNull().references(() => currencies.code),
    status: companyStatus('status').notNull().default('ACTIVE'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  t => [uniqueIndex('companies_tenant_code_uq').on(t.tenantId, t.code)]
);

/** Which companies a user may work in, with their roles and approval limit there. */
export const memberships = pgTable(
  'memberships',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    roles: text('roles').array().notNull().default(sql`'{}'::text[]`),
    /** Largest amount this user may approve in the company's base currency; NULL means no approval authority. */
    approvalLimit: numeric('approval_limit', { precision: 18, scale: 3 })
  },
  t => [primaryKey({ columns: [t.userId, t.companyId] }), index('memberships_company_idx').on(t.companyId)]
);

export const fiscalPeriods = pgTable(
  'fiscal_periods',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    fiscalYear: integer('fiscal_year').notNull(),
    periodNo: smallint('period_no').notNull(),
    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on').notNull(),
    status: periodStatus('status').notNull().default('OPEN'),
    /** Who last closed, reopened or locked the period, when, and why (plan T-16b). */
    statusChangedBy: uuid('status_changed_by').references(() => users.id),
    statusChangedAt: timestamp('status_changed_at', { withTimezone: true }),
    statusNote: text('status_note')
  },
  t => [
    uniqueIndex('fiscal_periods_company_year_period_uq').on(t.companyId, t.fiscalYear, t.periodNo),
    check('fiscal_periods_dates_ck', sql`${t.endsOn} >= ${t.startsOn}`)
  ]
);

/** Gapless document counters. Allocate with `allocateNumber` inside the posting transaction. */
export const numberSeries = pgTable(
  'number_series',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    documentType: text('document_type').notNull(),
    prefix: text('prefix').notNull(),
    padding: smallint('padding').notNull().default(4),
    nextValue: bigint('next_value', { mode: 'number' }).notNull().default(1)
  },
  t => [uniqueIndex('number_series_company_type_uq').on(t.companyId, t.documentType), check('number_series_next_ck', sql`${t.nextValue} >= 1`)]
);

/** Append-only. A database trigger rejects UPDATE, DELETE and TRUNCATE (see the audit_log_append_only migration). */
export const auditLog = pgTable(
  'audit_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').references(() => companies.id),
    actorUserId: uuid('actor_user_id').references(() => users.id),
    /** Name and email at the time of the action, so the record stays readable if the user is later removed. */
    actorLabel: text('actor_label').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id').notNull(),
    action: text('action').notNull(),
    before: jsonb('before'),
    after: jsonb('after'),
    requestId: text('request_id'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow()
  },
  t => [index('audit_log_entity_idx').on(t.tenantId, t.entity, t.entityId), index('audit_log_at_idx').on(t.tenantId, t.at)]
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    /** NULL while the first request is still running. */
    statusCode: smallint('status_code'),
    responseBody: jsonb('response_body'),
    createdAt: createdAt()
  },
  t => [primaryKey({ columns: [t.tenantId, t.key] })]
);

export const attachments = pgTable(
  'attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').references(() => companies.id),
    entity: text('entity').notNull(),
    entityId: text('entity_id').notNull(),
    fileName: text('file_name').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    /** Key in the S3-compatible object store. */
    storageKey: text('storage_key').notNull(),
    sha256: text('sha256').notNull(),
    uploadedBy: uuid('uploaded_by').references(() => users.id),
    createdAt: createdAt()
  },
  t => [index('attachments_entity_idx').on(t.tenantId, t.entity, t.entityId)]
);

/**
 * A request for approval of a document (plan T-14). One level only: who may approve is decided by `decideApproval`
 * (same company, APPROVE permission, never your own request, within the approver's limit). Approval chains, delegation
 * and escalation are not modelled until the owner defines them (D-01). Never deleted; the decision is audited.
 */
export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    /** What is being approved, for example `journal_entry` and its id in the owning module. */
    documentType: text('document_type').notNull(),
    documentId: text('document_id').notNull(),
    description: text('description').notNull(),
    amount: numeric('amount', { precision: 18, scale: 3 }).notNull(),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    status: approvalStatus('status').notNull().default('PENDING'),
    requestedBy: uuid('requested_by').notNull().references(() => users.id),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note')
  },
  t => [
    // At most one open request per document.
    uniqueIndex('approval_requests_open_uq').on(t.companyId, t.documentType, t.documentId).where(sql`${t.status} = 'PENDING'`),
    index('approval_requests_company_status_idx').on(t.companyId, t.status, t.requestedAt),
    check('approval_requests_amount_ck', sql`${t.amount} >= 0`),
    check('approval_requests_decision_ck', sql`(${t.status} = 'PENDING' AND ${t.decidedBy} IS NULL AND ${t.decidedAt} IS NULL) OR (${t.status} <> 'PENDING' AND ${t.decidedBy} IS NOT NULL AND ${t.decidedAt} IS NOT NULL)`)
  ]
);

// ---------- Finance ledger (plan T-16a) ----------
// The general ledger is the spine: every posting is a balanced journal of lines. Balances are never stored; they are the sum
// of posted lines. Posted journals and their lines are immutable (database triggers, migration 0008); a correction is a
// reversal. Lists below mirror @artify/domain (JOURNAL_TYPES, JOURNAL_STATUSES); a test keeps them in step.

export const accountClass = pgEnum('account_class', ['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE']);
export const journalStatus = pgEnum('journal_status', ['DRAFT', 'SUBMITTED', 'APPROVED', 'POSTED', 'REJECTED', 'CANCELLED']);
export const journalType = pgEnum('journal_type', ['GENERAL', 'AP_INVOICE', 'AR_INVOICE', 'PAYMENT', 'RECEIPT', 'DEPRECIATION', 'ACCRUAL', 'FX_REVALUATION', 'YEAR_END', 'GOODS_RECEIPT', 'BANK_TRANSFER', 'BANK_ENTRY', 'PETTY_CASH']);
/** Sub-ledger control accounts (plan T-17a, default D-50; AR since T-18a, D-95): posted only by their sub-ledger's postings or by a reversal. */
export const controlKind = pgEnum('control_kind', ['AP', 'GRIR', 'AR', 'BANK']);

/** A company's chart of accounts. An account with sub-accounts is a header or control account and is never posted to. */
export const glAccounts = pgTable(
  'gl_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    nameAr: text('name_ar'),
    accountClass: accountClass('account_class').notNull(),
    /** Reporting sub-class (for example CURRENT_ASSET); the list is the web app's AccountSubClass. */
    subClass: text('sub_class').notNull(),
    parentId: uuid('parent_id'),
    /** The currency the account is kept in; NULL means the company base currency. */
    currency: char('currency', { length: 3 }).references(() => currencies.code),
    isReconcilable: boolean('is_reconcilable').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    description: text('description'),
    controlKind: controlKind('control_kind'),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('gl_accounts_company_code_uq').on(t.companyId, t.code),
    index('gl_accounts_parent_idx').on(t.companyId, t.parentId),
    check('gl_accounts_parent_ck', sql`${t.parentId} IS NULL OR ${t.parentId} <> ${t.id}`)
  ]
);

/** A journal voucher. Totals are in the company base currency and always equal the sum of the lines. */
export const journalEntries = pgTable(
  'journal_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number').notNull(),
    voucherType: journalType('voucher_type').notNull(),
    status: journalStatus('status').notNull().default('DRAFT'),
    voucherDate: date('voucher_date').notNull(),
    postingDate: date('posting_date').notNull(),
    /** Set when the journal is posted: the fiscal period that contains the posting date. */
    periodId: uuid('period_id').references(() => fiscalPeriods.id),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    totalDebit: numeric('total_debit', { precision: 18, scale: 3 }).notNull(),
    totalCredit: numeric('total_credit', { precision: 18, scale: 3 }).notNull(),
    reference: text('reference').notNull().default(''),
    narration: text('narration').notNull().default(''),
    /** On a reversal: the journal it reverses. At most one reversal per journal; the original is never changed. */
    reversalOf: uuid('reversal_of'),
    createdBy: uuid('created_by').references(() => users.id),
    /** Name and email at the time, as on audit rows. */
    createdByLabel: text('created_by_label').notNull(),
    postedBy: uuid('posted_by').references(() => users.id),
    postedByLabel: text('posted_by_label'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('journal_entries_company_number_uq').on(t.companyId, t.number),
    uniqueIndex('journal_entries_reversal_uq').on(t.reversalOf),
    index('journal_entries_company_date_idx').on(t.companyId, t.postingDate),
    index('journal_entries_company_status_idx').on(t.companyId, t.status),
    check('journal_entries_totals_ck', sql`${t.totalDebit} >= 0 AND ${t.totalCredit} >= 0`),
    check('journal_entries_posted_ck', sql`${t.status} <> 'POSTED' OR (${t.periodId} IS NOT NULL AND ${t.postedAt} IS NOT NULL AND ${t.postedByLabel} IS NOT NULL)`),
    check('journal_entries_reversal_ck', sql`${t.reversalOf} IS NULL OR ${t.reversalOf} <> ${t.id}`)
  ]
);

// ---------- Finance configuration (plan T-16b, d, e, g, h; defaults D-31 to D-38) ----------

export const dimensionKind = pgEnum('dimension_kind', ['COST_CENTER', 'PROFIT_CENTER']);
export const recurringFrequency = pgEnum('recurring_frequency', ['MONTHLY', 'QUARTERLY', 'YEARLY']);
export const taxTreatment = pgEnum('tax_treatment', ['STANDARD', 'ZERO_RATED', 'EXEMPT', 'OUT_OF_SCOPE', 'REVERSE_CHARGE']);

/** Reporting dimensions of a company (default D-37): cost centres and profit centres. Not an access boundary. */
export const financeDimensions = pgTable(
  'finance_dimensions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    kind: dimensionKind('kind').notNull(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt()
  },
  t => [uniqueIndex('finance_dimensions_company_kind_code_uq').on(t.companyId, t.kind, t.code)]
);

/** Per-company finance settings: the accounts the system postings use (year-end and FX revaluation). */
export const financeSettings = pgTable('finance_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id),
  retainedEarningsAccountId: uuid('retained_earnings_account_id')
    .notNull()
    .references(() => glAccounts.id),
  fxGainLossAccountId: uuid('fx_gain_loss_account_id')
    .notNull()
    .references(() => glAccounts.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

/** Manual exchange rates (default D-33): base units per one foreign unit, one rate per currency per day per company. */
export const exchangeRates = pgTable(
  'exchange_rates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    rateDate: date('rate_date').notNull(),
    rate: numeric('rate', { precision: 18, scale: 8 }).notNull(),
    createdBy: uuid('created_by').references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [uniqueIndex('exchange_rates_company_currency_date_uq').on(t.companyId, t.currency, t.rateDate), check('exchange_rates_rate_ck', sql`${t.rate} > 0`)]
);

/** VAT tax codes (default D-34, to be confirmed with a tax advisor). A change of rate is a new row with a new effective date. */
export const taxCodes = pgTable(
  'tax_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    treatment: taxTreatment('treatment').notNull(),
    /** Percentage, for example 5.0000. */
    rate: numeric('rate', { precision: 7, scale: 4 }).notNull(),
    outputAccountId: uuid('output_account_id').references(() => glAccounts.id),
    inputAccountId: uuid('input_account_id').references(() => glAccounts.id),
    effectiveFrom: date('effective_from').notNull(),
    effectiveTo: date('effective_to'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('tax_codes_company_code_from_uq').on(t.companyId, t.code, t.effectiveFrom),
    check('tax_codes_rate_ck', sql`${t.rate} >= 0 AND ${t.rate} <= 100`),
    check('tax_codes_dates_ck', sql`${t.effectiveTo} IS NULL OR ${t.effectiveTo} >= ${t.effectiveFrom}`)
  ]
);

/** Recurring journal templates (default D-36): each due date creates a DRAFT journal from the stored lines. */
export const recurringJournals = pgTable(
  'recurring_journals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    name: text('name').notNull(),
    voucherType: journalType('voucher_type').notNull(),
    reference: text('reference').notNull().default(''),
    narration: text('narration').notNull(),
    /** The journal lines as entered (account codes, amounts, currency, description, dimensions). */
    lines: jsonb('lines').notNull(),
    frequency: recurringFrequency('frequency').notNull(),
    dayOfMonth: smallint('day_of_month').notNull(),
    nextRunDate: date('next_run_date').notNull(),
    endDate: date('end_date'),
    isActive: boolean('is_active').notNull().default(true),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [index('recurring_journals_company_next_idx').on(t.companyId, t.isActive, t.nextRunDate), check('recurring_journals_day_ck', sql`${t.dayOfMonth} BETWEEN 1 AND 31`)]
);

/** One side of a journal: a debit or a credit on a posting account, in the line currency and in the base currency. */
export const journalLines = pgTable(
  'journal_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    entryId: uuid('entry_id').notNull().references(() => journalEntries.id),
    /** The journal's company, repeated for row-level security; a trigger keeps it equal. */
    companyId: uuid('company_id').notNull().references(() => companies.id),
    lineNo: smallint('line_no').notNull(),
    accountId: uuid('account_id').notNull().references(() => glAccounts.id),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    rate: numeric('rate', { precision: 18, scale: 8 }).notNull().default('1'),
    debit: numeric('debit', { precision: 18, scale: 3 }).notNull().default('0'),
    credit: numeric('credit', { precision: 18, scale: 3 }).notNull().default('0'),
    baseDebit: numeric('base_debit', { precision: 18, scale: 3 }).notNull().default('0'),
    baseCredit: numeric('base_credit', { precision: 18, scale: 3 }).notNull().default('0'),
    description: text('description').notNull().default(''),
    /** Reporting dimensions (plan T-16e) and the intercompany counterparty (plan T-16h); all optional. */
    costCenterId: uuid('cost_center_id').references(() => financeDimensions.id),
    profitCenterId: uuid('profit_center_id').references(() => financeDimensions.id),
    counterpartyCompanyId: uuid('counterparty_company_id').references(() => companies.id)
  },
  t => [
    uniqueIndex('journal_lines_entry_line_uq').on(t.entryId, t.lineNo),
    index('journal_lines_company_account_idx').on(t.companyId, t.accountId),
    check('journal_lines_amounts_ck', sql`${t.debit} >= 0 AND ${t.credit} >= 0 AND ${t.baseDebit} >= 0 AND ${t.baseCredit} >= 0`),
    check('journal_lines_one_side_ck', sql`NOT (${t.debit} > 0 AND ${t.credit} > 0) AND NOT (${t.baseDebit} > 0 AND ${t.baseCredit} > 0)`),
    check('journal_lines_rate_ck', sql`${t.rate} > 0`)
  ]
);

// ---------- Procure-to-pay (plan T-17a, docs/adr/0006-t17-procure-to-pay-plan.md, defaults D-40 to D-55) ----------
// Purchase orders, goods receipts and supplier invoices of a company, the AP sub-ledger and the posting events that link each
// document to its journal (first slice of T-26). Nothing is deleted: drafts are cancelled, posted documents are reversed.

export const supplierStatus = pgEnum('supplier_status', ['ACTIVE', 'BLOCKED', 'INACTIVE']);
export const purchaseOrderStatus = pgEnum('purchase_order_status', ['DRAFT', 'SUBMITTED', 'APPROVED', 'ISSUED', 'CLOSED', 'CANCELLED']);
export const p2pDocumentStatus = pgEnum('p2p_document_status', ['DRAFT', 'POSTED', 'REVERSED', 'CANCELLED']);
export const openItemStatus = pgEnum('open_item_status', ['OPEN', 'CLOSED', 'REVERSED']);
/** T-17e (D-68): a service line is received by a service confirmation instead of a delivery. */
export const poLineType = pgEnum('po_line_type', ['GOODS', 'SERVICE']);
/** T-17e (D-71): a receipt line on a PO line that needs inspection stays PENDING until someone inspects it. */
export const inspectionStatus = pgEnum('inspection_status', ['NOT_REQUIRED', 'PENDING', 'INSPECTED']);

const qty = (name: string) => numeric(name, { precision: 18, scale: 3 });
const money = (name: string) => numeric(name, { precision: 18, scale: 3 });

/** Supplier master of a company (default D-46): VAT number unique per company when given; bank details wait for Wave 4. */
export const suppliers = pgTable(
  'suppliers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    nameAr: text('name_ar'),
    vatNumber: text('vat_number'),
    crNumber: text('cr_number'),
    country: text('country').notNull(),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    paymentTermsDays: smallint('payment_terms_days').notNull(),
    status: supplierStatus('status').notNull().default('ACTIVE'),
    createdBy: uuid('created_by').references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('suppliers_company_code_uq').on(t.companyId, t.code),
    uniqueIndex('suppliers_company_vat_uq').on(t.companyId, t.vatNumber).where(sql`${t.vatNumber} IS NOT NULL`),
    check('suppliers_terms_ck', sql`${t.paymentTermsDays} BETWEEN 0 AND 365`)
  ]
);

/** Per-company P2P settings: the GR/IR and AP control accounts and the match tolerances (default D-42: zero). */
export const procurementSettings = pgTable(
  'procurement_settings',
  {
    companyId: uuid('company_id')
      .primaryKey()
      .references(() => companies.id),
    grirAccountId: uuid('grir_account_id')
      .notNull()
      .references(() => glAccounts.id),
    apAccountId: uuid('ap_account_id')
      .notNull()
      .references(() => glAccounts.id),
    pricePercent: numeric('price_tolerance_percent', { precision: 7, scale: 4 }).notNull().default('0'),
    quantityPercent: numeric('quantity_tolerance_percent', { precision: 7, scale: 4 }).notNull().default('0'),
    vatAmount: money('vat_tolerance_amount').notNull().default('0'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  t => [check('procurement_settings_tolerances_ck', sql`${t.pricePercent} >= 0 AND ${t.quantityPercent} >= 0 AND ${t.vatAmount} >= 0`)]
);

export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number').notNull(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    orderDate: date('order_date').notNull(),
    status: purchaseOrderStatus('status').notNull().default('DRAFT'),
    netTotal: money('net_total').notNull(),
    vatTotal: money('vat_total').notNull(),
    grossTotal: money('gross_total').notNull(),
    notes: text('notes').notNull().default(''),
    approvalRequestId: uuid('approval_request_id').references(() => approvalRequests.id),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedByLabel: text('approved_by_label'),
    issuedAt: timestamp('issued_at', { withTimezone: true }),
    /** T-17e (D-73): set once when an issued order is closed; a closed order never changes again. */
    closedBy: uuid('closed_by').references(() => users.id),
    closedByLabel: text('closed_by_label'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closeReason: text('close_reason'),
    /** T-17f (D-76, D-77): base units per one order-currency unit on the order date (1 in the base currency) and the gross in base. */
    exchangeRate: numeric('exchange_rate', { precision: 18, scale: 8 }).notNull().default('1'),
    baseGrossTotal: money('base_gross_total'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [uniqueIndex('purchase_orders_company_number_uq').on(t.companyId, t.number), index('purchase_orders_company_status_idx').on(t.companyId, t.status)]
);

export const purchaseOrderLines = pgTable(
  'purchase_order_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    poId: uuid('po_id')
      .notNull()
      .references(() => purchaseOrders.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    lineNo: smallint('line_no').notNull(),
    description: text('description').notNull(),
    quantity: qty('quantity').notNull(),
    uom: text('uom').notNull(),
    unitPrice: numeric('unit_price', { precision: 18, scale: 6 }).notNull(),
    netAmount: money('net_amount').notNull(),
    taxCodeId: uuid('tax_code_id')
      .notNull()
      .references(() => taxCodes.id),
    /** The tax code's rate on the order date, in percent. */
    vatRate: numeric('vat_rate', { precision: 7, scale: 4 }).notNull(),
    vatAmount: money('vat_amount').notNull(),
    /** The expense or asset account the receipt is charged to (default D-41: no stock items until Wave 5). */
    accountId: uuid('account_id')
      .notNull()
      .references(() => glAccounts.id),
    costCenterId: uuid('cost_center_id').references(() => financeDimensions.id),
    profitCenterId: uuid('profit_center_id').references(() => financeDimensions.id),
    /** Maintained only by posting and reversing receipts and invoices, under a row lock. */
    receivedQty: qty('received_qty').notNull().default('0'),
    receivedValue: money('received_value').notNull().default('0'),
    invoicedQty: qty('invoiced_qty').notNull().default('0'),
    clearedValue: money('cleared_value').notNull().default('0'),
    /** T-17f (D-79): the same two values in the base currency, at the receipt rates; equal to them on a base-currency order. */
    receivedBase: money('received_base').notNull().default('0'),
    clearedBase: money('cleared_base').notNull().default('0'),
    /** The requisition line this order line came from (T-17c, D-58). */
    requisitionLineId: uuid('requisition_line_id').references((): AnyPgColumn => purchaseRequisitionLines.id),
    /** T-17e (D-68): GOODS or SERVICE. */
    lineType: poLineType('line_type').notNull().default('GOODS'),
    /** T-17e (D-71): receipts of this line must be inspected before they post (goods lines only). */
    inspectionRequired: boolean('inspection_required').notNull().default(false)
  },
  t => [
    uniqueIndex('purchase_order_lines_po_line_uq').on(t.poId, t.lineNo),
    check('purchase_order_lines_qty_ck', sql`${t.quantity} > 0 AND ${t.unitPrice} >= 0`),
    check('purchase_order_lines_received_ck', sql`${t.receivedQty} >= 0 AND ${t.receivedQty} <= ${t.quantity} AND ${t.invoicedQty} >= 0`),
    check('purchase_order_lines_inspection_ck', sql`NOT (${t.lineType} = 'SERVICE' AND ${t.inspectionRequired})`)
  ]
);

export const goodsReceipts = pgTable(
  'goods_receipts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number').notNull(),
    poId: uuid('po_id')
      .notNull()
      .references(() => purchaseOrders.id),
    receiptDate: date('receipt_date').notNull(),
    deliveryNote: text('delivery_note').notNull().default(''),
    /** T-17f (D-79): the rate in force on the receipt date, fixed when the receipt posts (1 in the base currency). */
    exchangeRate: numeric('exchange_rate', { precision: 18, scale: 8 }).notNull().default('1'),
    status: p2pDocumentStatus('status').notNull().default('DRAFT'),
    journalId: uuid('journal_id').references(() => journalEntries.id),
    reversalJournalId: uuid('reversal_journal_id').references(() => journalEntries.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    postedBy: uuid('posted_by').references(() => users.id),
    postedByLabel: text('posted_by_label'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    createdAt: createdAt()
  },
  t => [uniqueIndex('goods_receipts_company_number_uq').on(t.companyId, t.number), index('goods_receipts_po_idx').on(t.poId)]
);

export const goodsReceiptLines = pgTable(
  'goods_receipt_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => goodsReceipts.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    lineNo: smallint('line_no').notNull(),
    poLineId: uuid('po_line_id')
      .notNull()
      .references(() => purchaseOrderLines.id),
    quantityAccepted: qty('quantity_accepted').notNull(),
    quantityRejected: qty('quantity_rejected').notNull().default('0'),
    /** Accepted quantity × PO unit price, set when the receipt is posted. */
    value: money('value').notNull().default('0'),
    /** T-17f (D-79): `value` in the base currency at the receipt rate. */
    baseValue: money('base_value').notNull().default('0'),
    /** T-17e (D-71, D-72): inspection of the delivered quantity (accepted + rejected) before posting. */
    inspection: inspectionStatus('inspection').notNull().default('NOT_REQUIRED'),
    inspectionNote: text('inspection_note').notNull().default(''),
    inspectedBy: uuid('inspected_by').references(() => users.id),
    inspectedByLabel: text('inspected_by_label'),
    inspectedAt: timestamp('inspected_at', { withTimezone: true })
  },
  t => [uniqueIndex('goods_receipt_lines_receipt_line_uq').on(t.receiptId, t.lineNo), check('goods_receipt_lines_qty_ck', sql`${t.quantityAccepted} >= 0 AND ${t.quantityRejected} >= 0`)]
);

export const supplierInvoices = pgTable(
  'supplier_invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number').notNull(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    poId: uuid('po_id')
      .notNull()
      .references(() => purchaseOrders.id),
    supplierInvoiceNo: text('supplier_invoice_no').notNull(),
    invoiceDate: date('invoice_date').notNull(),
    postingDate: date('posting_date').notNull(),
    dueDate: date('due_date'),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    /** The supplier's figures as printed on the invoice. */
    statedNet: money('stated_net').notNull(),
    statedVat: money('stated_vat').notNull(),
    statedGross: money('stated_gross').notNull(),
    /** T-17f (D-78): the rate in force on the posting date, fixed when the invoice is entered, and the gross in base at that rate. */
    exchangeRate: numeric('exchange_rate', { precision: 18, scale: 8 }).notNull().default('1'),
    baseGross: money('base_gross'),
    status: p2pDocumentStatus('status').notNull().default('DRAFT'),
    /** Snapshot of the three-way match at posting. */
    matchOutcome: text('match_outcome'),
    matchResult: jsonb('match_result'),
    overrideRequestId: uuid('override_request_id').references(() => approvalRequests.id),
    onHold: boolean('on_hold').notNull().default(false),
    journalId: uuid('journal_id').references(() => journalEntries.id),
    reversalJournalId: uuid('reversal_journal_id').references(() => journalEntries.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    postedBy: uuid('posted_by').references(() => users.id),
    postedByLabel: text('posted_by_label'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('supplier_invoices_company_number_uq').on(t.companyId, t.number),
    // Default D-49: one live invoice per supplier invoice number (a cancelled draft frees the number).
    uniqueIndex('supplier_invoices_supplier_no_uq').on(t.companyId, t.supplierId, t.supplierInvoiceNo).where(sql`${t.status} <> 'CANCELLED'`),
    index('supplier_invoices_po_idx').on(t.poId),
    check('supplier_invoices_amounts_ck', sql`${t.statedNet} >= 0 AND ${t.statedVat} >= 0 AND ${t.statedGross} = ${t.statedNet} + ${t.statedVat}`)
  ]
);

export const supplierInvoiceLines = pgTable(
  'supplier_invoice_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => supplierInvoices.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    lineNo: smallint('line_no').notNull(),
    poLineId: uuid('po_line_id')
      .notNull()
      .references(() => purchaseOrderLines.id),
    description: text('description').notNull(),
    quantity: qty('quantity').notNull(),
    unitPrice: numeric('unit_price', { precision: 18, scale: 6 }).notNull(),
    taxCodeId: uuid('tax_code_id')
      .notNull()
      .references(() => taxCodes.id),
    vatRate: numeric('vat_rate', { precision: 7, scale: 4 }).notNull(),
    netAmount: money('net_amount').notNull(),
    vatAmount: money('vat_amount').notNull(),
    /** GR/IR amount the line cleared, set when the invoice is posted. */
    clearing: money('clearing').notNull().default('0'),
    /** T-17f (D-79): the base value of that clearing, at the receipt rates. */
    clearingBase: money('clearing_base').notNull().default('0')
  },
  t => [uniqueIndex('supplier_invoice_lines_invoice_line_uq').on(t.invoiceId, t.lineNo), check('supplier_invoice_lines_qty_ck', sql`${t.quantity} > 0 AND ${t.unitPrice} >= 0`)]
);

/** The AP sub-ledger: one open item per posted supplier invoice. Payments (Wave 4) close them. */
export const apOpenItems = pgTable(
  'ap_open_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    /** Exactly one of invoice_id and credit_note_id (T-17d, D-64): an invoice opens a positive item, a credit or debit note a negative one. */
    invoiceId: uuid('invoice_id').references(() => supplierInvoices.id),
    creditNoteId: uuid('credit_note_id').references((): AnyPgColumn => supplierCreditNotes.id),
    documentDate: date('document_date').notNull(),
    dueDate: date('due_date').notNull(),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    amount: money('amount').notNull(),
    baseAmount: money('base_amount').notNull(),
    /** T-19a (D-133): what posted supplier payments settled, same sign as the amount; always equals the payment lines in force. */
    settledAmount: money('settled_amount').notNull().default('0'),
    status: openItemStatus('status').notNull().default('OPEN'),
    createdAt: createdAt()
  },
  t => [
    check('ap_open_items_settled_ck', sql`(${t.amount} >= 0 AND ${t.settledAmount} BETWEEN 0 AND ${t.amount}) OR (${t.amount} < 0 AND ${t.settledAmount} BETWEEN ${t.amount} AND 0)`),
    uniqueIndex('ap_open_items_invoice_uq').on(t.invoiceId),
    uniqueIndex('ap_open_items_credit_note_uq').on(t.creditNoteId),
    index('ap_open_items_company_due_idx').on(t.companyId, t.status, t.dueDate),
    check('ap_open_items_source_ck', sql`(${t.invoiceId} IS NULL) <> (${t.creditNoteId} IS NULL)`)
  ]
);

/**
 * Posting events (plan T-26, first slice): which journal a document event produced, under which posting rule. Append-only;
 * at most one per document and event, so a document posts exactly once.
 */
export const postingEvents = pgTable(
  'posting_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    sourceType: text('source_type').notNull(),
    sourceId: uuid('source_id').notNull(),
    eventType: text('event_type').notNull(),
    ruleId: text('rule_id').notNull(),
    journalId: uuid('journal_id')
      .notNull()
      .references(() => journalEntries.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [uniqueIndex('posting_events_source_event_uq').on(t.companyId, t.sourceType, t.sourceId, t.eventType), uniqueIndex('posting_events_journal_uq').on(t.journalId)]
);

// ---------- purchase requisitions (plan T-17c, defaults D-56 to D-59) ----------

export const purchaseRequisitionStatus = pgEnum('purchase_requisition_status', ['DRAFT', 'SUBMITTED', 'APPROVED', 'CONVERTED', 'CANCELLED']);

/** An internal request to buy. One approval (D-56), then converted whole into one draft purchase order (D-58). */
export const purchaseRequisitions = pgTable(
  'purchase_requisitions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number').notNull(),
    title: text('title').notNull(),
    neededBy: date('needed_by'),
    notes: text('notes').notNull().default(''),
    status: purchaseRequisitionStatus('status').notNull().default('DRAFT'),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    /** Quantity times estimated unit price, before VAT: the amount approved (D-56). */
    estimatedTotal: money('estimated_total').notNull(),
    approvalRequestId: uuid('approval_request_id').references(() => approvalRequests.id),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedByLabel: text('approved_by_label'),
    /** The purchase order it was converted into (D-58). */
    poId: uuid('po_id').references(() => purchaseOrders.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('purchase_requisitions_company_number_uq').on(t.companyId, t.number),
    index('purchase_requisitions_company_status_idx').on(t.companyId, t.status),
    uniqueIndex('purchase_requisitions_po_uq').on(t.poId),
    check('purchase_requisitions_converted_ck', sql`(${t.status} = 'CONVERTED') = (${t.poId} IS NOT NULL)`)
  ]
);

export const purchaseRequisitionLines = pgTable(
  'purchase_requisition_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    requisitionId: uuid('requisition_id')
      .notNull()
      .references(() => purchaseRequisitions.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    lineNo: smallint('line_no').notNull(),
    description: text('description').notNull(),
    quantity: qty('quantity').notNull(),
    uom: text('uom').notNull(),
    estimatedUnitPrice: numeric('estimated_unit_price', { precision: 18, scale: 6 }).notNull(),
    estimatedAmount: money('estimated_amount').notNull(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => glAccounts.id),
    costCenterId: uuid('cost_center_id').references(() => financeDimensions.id)
  },
  t => [uniqueIndex('purchase_requisition_lines_line_uq').on(t.requisitionId, t.lineNo), check('purchase_requisition_lines_qty_ck', sql`${t.quantity} > 0 AND ${t.estimatedUnitPrice} >= 0`)]
);

// ---------- purchase returns, supplier credit notes and debit notes (plan T-17d, defaults D-60 to D-67) ----------

/** Goods sent back to the supplier against a posted goods receipt (D-60, D-61). Posts the receipt in reverse at the PO price. */
export const purchaseReturns = pgTable(
  'purchase_returns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number').notNull(),
    poId: uuid('po_id')
      .notNull()
      .references(() => purchaseOrders.id),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => goodsReceipts.id),
    returnDate: date('return_date').notNull(),
    reason: text('reason').notNull(),
    status: p2pDocumentStatus('status').notNull().default('DRAFT'),
    journalId: uuid('journal_id').references(() => journalEntries.id),
    reversalJournalId: uuid('reversal_journal_id').references(() => journalEntries.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    postedBy: uuid('posted_by').references(() => users.id),
    postedByLabel: text('posted_by_label'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    createdAt: createdAt()
  },
  t => [uniqueIndex('purchase_returns_company_number_uq').on(t.companyId, t.number), index('purchase_returns_receipt_idx').on(t.receiptId), check('purchase_returns_reason_ck', sql`length(trim(${t.reason})) > 0`)]
);

export const purchaseReturnLines = pgTable(
  'purchase_return_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    returnId: uuid('return_id')
      .notNull()
      .references(() => purchaseReturns.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    lineNo: smallint('line_no').notNull(),
    receiptLineId: uuid('receipt_line_id')
      .notNull()
      .references(() => goodsReceiptLines.id),
    poLineId: uuid('po_line_id')
      .notNull()
      .references(() => purchaseOrderLines.id),
    quantity: qty('quantity').notNull(),
    /** Returned quantity at the PO price, set when the return is posted. */
    value: money('value').notNull().default('0')
  },
  t => [uniqueIndex('purchase_return_lines_return_line_uq').on(t.returnId, t.lineNo), check('purchase_return_lines_qty_ck', sql`${t.quantity} > 0`)]
);

export const supplierNoteKind = pgEnum('supplier_note_kind', ['CREDIT_NOTE', 'DEBIT_NOTE']);

/**
 * A supplier's credit note, or a debit note we raise on the supplier (D-62, D-63): always against one posted invoice, it reduces
 * what we owe. Same accounting for both kinds; a credit note carries the supplier's own number and figures.
 */
export const supplierCreditNotes = pgTable(
  'supplier_credit_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number').notNull(),
    kind: supplierNoteKind('kind').notNull(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => supplierInvoices.id),
    poId: uuid('po_id')
      .notNull()
      .references(() => purchaseOrders.id),
    /** The supplier's credit note number; empty for a debit note we raise. */
    supplierDocumentNo: text('supplier_document_no').notNull().default(''),
    documentDate: date('document_date').notNull(),
    postingDate: date('posting_date').notNull(),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    reason: text('reason').notNull(),
    statedNet: money('stated_net').notNull(),
    statedVat: money('stated_vat').notNull(),
    statedGross: money('stated_gross').notNull(),
    status: p2pDocumentStatus('status').notNull().default('DRAFT'),
    journalId: uuid('journal_id').references(() => journalEntries.id),
    reversalJournalId: uuid('reversal_journal_id').references(() => journalEntries.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    postedBy: uuid('posted_by').references(() => users.id),
    postedByLabel: text('posted_by_label'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('supplier_credit_notes_company_number_uq').on(t.companyId, t.number),
    // One live credit note per supplier document number, as invoices (D-49).
    uniqueIndex('supplier_credit_notes_supplier_no_uq').on(t.companyId, t.supplierId, t.supplierDocumentNo).where(sql`${t.kind} = 'CREDIT_NOTE' AND ${t.status} <> 'CANCELLED'`),
    index('supplier_credit_notes_invoice_idx').on(t.invoiceId),
    check('supplier_credit_notes_amounts_ck', sql`${t.statedNet} >= 0 AND ${t.statedVat} >= 0 AND ${t.statedGross} > 0 AND ${t.statedGross} = ${t.statedNet} + ${t.statedVat}`),
    check('supplier_credit_notes_document_ck', sql`${t.kind} = 'DEBIT_NOTE' OR length(trim(${t.supplierDocumentNo})) > 0`),
    check('supplier_credit_notes_reason_ck', sql`length(trim(${t.reason})) > 0`)
  ]
);

export const supplierCreditNoteLines = pgTable(
  'supplier_credit_note_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    noteId: uuid('note_id')
      .notNull()
      .references(() => supplierCreditNotes.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    lineNo: smallint('line_no').notNull(),
    invoiceLineId: uuid('invoice_line_id')
      .notNull()
      .references(() => supplierInvoiceLines.id),
    poLineId: uuid('po_line_id')
      .notNull()
      .references(() => purchaseOrderLines.id),
    description: text('description').notNull(),
    /** Quantity credited; 0 for a price-only credit (D-62). */
    quantity: qty('quantity').notNull(),
    taxCodeId: uuid('tax_code_id')
      .notNull()
      .references(() => taxCodes.id),
    /** The original invoice line's rate (D-65). */
    vatRate: numeric('vat_rate', { precision: 7, scale: 4 }).notNull(),
    netAmount: money('net_amount').notNull(),
    vatAmount: money('vat_amount').notNull(),
    /** GR/IR amount the line puts back, set when the note is posted. */
    clearing: money('clearing').notNull().default('0')
  },
  t => [
    uniqueIndex('supplier_credit_note_lines_note_line_uq').on(t.noteId, t.lineNo),
    check('supplier_credit_note_lines_amounts_ck', sql`${t.quantity} >= 0 AND ${t.netAmount} >= 0 AND ${t.vatAmount} >= 0 AND (${t.quantity} > 0 OR ${t.netAmount} > 0)`)
  ]
);

// ---------- order-to-cash (plan T-18a, docs/adr/0007-t18-order-to-cash-plan.md, defaults D-89 to D-99) ----------

export const customerStatus = pgEnum('customer_status', ['ACTIVE', 'BLOCKED', 'INACTIVE']);
/** D-92: no order approval except a credit hold; an order is APPROVED by the credit check and RELEASED for delivery and invoicing. */
export const salesOrderStatus = pgEnum('sales_order_status', ['DRAFT', 'APPROVED', 'ON_CREDIT_HOLD', 'RELEASED', 'CLOSED', 'CANCELLED']);
/** D-89: goods lines are invoiced from posted deliveries, service lines directly. */
export const salesLineType = pgEnum('sales_line_type', ['GOODS', 'SERVICE']);
export const salesQuotationStatus = pgEnum('sales_quotation_status', ['DRAFT', 'SUBMITTED', 'APPROVED', 'CONVERTED', 'CANCELLED']);

/** Customer master of a company (D-90): VAT number unique per company when given; credit limit and manual hold in base currency. */
export const customers = pgTable(
  'customers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    nameAr: text('name_ar'),
    vatNumber: text('vat_number'),
    crNumber: text('cr_number'),
    country: text('country').notNull(),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    paymentTermsDays: smallint('payment_terms_days').notNull(),
    creditLimit: money('credit_limit').notNull().default('0'),
    creditHold: boolean('credit_hold').notNull().default(false),
    creditHoldReason: text('credit_hold_reason'),
    creditChangedBy: uuid('credit_changed_by').references(() => users.id),
    creditChangedAt: timestamp('credit_changed_at', { withTimezone: true }),
    status: customerStatus('status').notNull().default('ACTIVE'),
    createdBy: uuid('created_by').references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('customers_company_code_uq').on(t.companyId, t.code),
    uniqueIndex('customers_company_vat_uq').on(t.companyId, t.vatNumber).where(sql`${t.vatNumber} IS NOT NULL`),
    check('customers_terms_ck', sql`${t.paymentTermsDays} BETWEEN 0 AND 365`),
    check('customers_credit_ck', sql`${t.creditLimit} >= 0`)
  ]
);

/** Per-company O2C settings: the AR control account (D-95). Maintained by migrations and the seed only in T-18a. */
export const salesSettings = pgTable('sales_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id),
  arAccountId: uuid('ar_account_id')
    .notNull()
    .references(() => glAccounts.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const salesOrders = pgTable(
  'sales_orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number').notNull(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    /** T-18h (D-125, D-126): base units per one document-currency unit (1 in the base currency) and the gross in base at that rate. */
    exchangeRate: numeric('exchange_rate', { precision: 18, scale: 8 }).notNull().default('1'),
    baseGrossTotal: money('base_gross_total'),
    orderDate: date('order_date').notNull(),
    customerReference: text('customer_reference').notNull().default(''),
    status: salesOrderStatus('status').notNull().default('DRAFT'),
    netTotal: money('net_total').notNull(),
    vatTotal: money('vat_total').notNull(),
    grossTotal: money('gross_total').notNull(),
    notes: text('notes').notNull().default(''),
    /** The last credit check (D-91): exposure including this order, and the limit it was measured against. */
    creditExposure: money('credit_exposure'),
    creditLimitChecked: money('credit_limit_checked'),
    creditCheckedAt: timestamp('credit_checked_at', { withTimezone: true }),
    /** D-91: the approval request that released a credit hold. */
    creditRequestId: uuid('credit_request_id').references(() => approvalRequests.id),
    releasedBy: uuid('released_by').references(() => users.id),
    releasedByLabel: text('released_by_label'),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    closedBy: uuid('closed_by').references(() => users.id),
    closedByLabel: text('closed_by_label'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closeReason: text('close_reason'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('sales_orders_company_number_uq').on(t.companyId, t.number),
    index('sales_orders_company_status_idx').on(t.companyId, t.status),
    index('sales_orders_customer_idx').on(t.customerId),
    check('sales_orders_amounts_ck', sql`${t.netTotal} >= 0 AND ${t.vatTotal} >= 0 AND ${t.grossTotal} = ${t.netTotal} + ${t.vatTotal}`)
  ]
);

export const salesOrderLines = pgTable(
  'sales_order_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrders.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    lineNo: smallint('line_no').notNull(),
    lineType: salesLineType('line_type').notNull().default('GOODS'),
    description: text('description').notNull(),
    quantity: qty('quantity').notNull(),
    uom: text('uom').notNull(),
    unitPrice: numeric('unit_price', { precision: 18, scale: 6 }).notNull(),
    discountPercent: numeric('discount_percent', { precision: 7, scale: 4 }).notNull().default('0'),
    taxCodeId: uuid('tax_code_id')
      .notNull()
      .references(() => taxCodes.id),
    /** The tax code's rate on the order date, in percent (the invoice takes the rate on its own date, D-96). */
    vatRate: numeric('vat_rate', { precision: 7, scale: 4 }).notNull(),
    netAmount: money('net_amount').notNull(),
    vatAmount: money('vat_amount').notNull(),
    /** The revenue account the line is invoiced to (D-89). */
    accountId: uuid('account_id')
      .notNull()
      .references(() => glAccounts.id),
    costCenterId: uuid('cost_center_id').references(() => financeDimensions.id),
    profitCenterId: uuid('profit_center_id').references(() => financeDimensions.id),
    /** Maintained only by posting and reversing deliveries and invoices, under a row lock. */
    deliveredQty: qty('delivered_qty').notNull().default('0'),
    invoicedQty: qty('invoiced_qty').notNull().default('0')
  },
  t => [
    uniqueIndex('sales_order_lines_order_line_uq').on(t.orderId, t.lineNo),
    check('sales_order_lines_qty_ck', sql`${t.quantity} > 0 AND ${t.unitPrice} >= 0 AND ${t.discountPercent} >= 0 AND ${t.discountPercent} <= 100`),
    // No over-delivery, no over-invoicing, and a goods line is invoiced only up to what was delivered (D-89, D-93).
    check(
      'sales_order_lines_progress_ck',
      sql`${t.deliveredQty} >= 0 AND ${t.deliveredQty} <= ${t.quantity} AND ${t.invoicedQty} >= 0 AND ${t.invoicedQty} <= ${t.quantity} AND (${t.lineType} = 'SERVICE' OR ${t.invoicedQty} <= ${t.deliveredQty}) AND (${t.lineType} = 'GOODS' OR ${t.deliveredQty} = 0)`
    )
  ]
);

// ---------- quotations (plan T-18e, defaults D-111 to D-115) ----------

/** A priced offer to a customer, valid until a date; approved once, then converted whole into a draft sales order (D-111 to D-113). */
export const salesQuotations = pgTable(
  'sales_quotations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number').notNull(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    /** T-18h (D-125, D-126): base units per one document-currency unit (1 in the base currency) and the gross in base at that rate. */
    exchangeRate: numeric('exchange_rate', { precision: 18, scale: 8 }).notNull().default('1'),
    baseGrossTotal: money('base_gross_total'),
    quoteDate: date('quote_date').notNull(),
    validUntil: date('valid_until').notNull(),
    customerReference: text('customer_reference').notNull().default(''),
    status: salesQuotationStatus('status').notNull().default('DRAFT'),
    netTotal: money('net_total').notNull(),
    vatTotal: money('vat_total').notNull(),
    grossTotal: money('gross_total').notNull(),
    /** The largest line discount, in percent, shown on the approval (D-112). */
    maxDiscountPercent: numeric('max_discount_percent', { precision: 7, scale: 4 }).notNull().default('0'),
    notes: text('notes').notNull().default(''),
    approvalRequestId: uuid('approval_request_id').references(() => approvalRequests.id),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedByLabel: text('approved_by_label'),
    /** The sales order it was converted into (D-113). */
    orderId: uuid('order_id').references(() => salesOrders.id),
    cancelReason: text('cancel_reason'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('sales_quotations_company_number_uq').on(t.companyId, t.number),
    index('sales_quotations_company_status_idx').on(t.companyId, t.status),
    index('sales_quotations_customer_idx').on(t.customerId),
    uniqueIndex('sales_quotations_order_uq').on(t.orderId),
    check('sales_quotations_amounts_ck', sql`${t.netTotal} >= 0 AND ${t.vatTotal} >= 0 AND ${t.grossTotal} = ${t.netTotal} + ${t.vatTotal}`),
    check('sales_quotations_validity_ck', sql`${t.validUntil} >= ${t.quoteDate} AND ${t.validUntil} <= ${t.quoteDate} + 90`),
    check('sales_quotations_converted_ck', sql`(${t.status} = 'CONVERTED') = (${t.orderId} IS NOT NULL)`)
  ]
);

export const salesQuotationLines = pgTable(
  'sales_quotation_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    quotationId: uuid('quotation_id')
      .notNull()
      .references(() => salesQuotations.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    lineNo: smallint('line_no').notNull(),
    lineType: salesLineType('line_type').notNull().default('GOODS'),
    description: text('description').notNull(),
    quantity: qty('quantity').notNull(),
    uom: text('uom').notNull(),
    unitPrice: numeric('unit_price', { precision: 18, scale: 6 }).notNull(),
    discountPercent: numeric('discount_percent', { precision: 7, scale: 4 }).notNull().default('0'),
    taxCodeId: uuid('tax_code_id')
      .notNull()
      .references(() => taxCodes.id),
    vatRate: numeric('vat_rate', { precision: 7, scale: 4 }).notNull(),
    netAmount: money('net_amount').notNull(),
    vatAmount: money('vat_amount').notNull(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => glAccounts.id),
    costCenterId: uuid('cost_center_id').references(() => financeDimensions.id),
    profitCenterId: uuid('profit_center_id').references(() => financeDimensions.id)
  },
  t => [
    uniqueIndex('sales_quotation_lines_line_uq').on(t.quotationId, t.lineNo),
    check('sales_quotation_lines_qty_ck', sql`${t.quantity} > 0 AND ${t.unitPrice} >= 0 AND ${t.discountPercent} >= 0 AND ${t.discountPercent} <= 100`)
  ]
);

/** A delivery of goods against a released order: quantities only, nothing is posted to the ledger before Wave 5 (D-93). */
export const deliveryNotes = pgTable(
  'delivery_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number').notNull(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrders.id),
    deliveryDate: date('delivery_date').notNull(),
    shipTo: text('ship_to').notNull().default(''),
    status: p2pDocumentStatus('status').notNull().default('DRAFT'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    postedBy: uuid('posted_by').references(() => users.id),
    postedByLabel: text('posted_by_label'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    reversedBy: uuid('reversed_by').references(() => users.id),
    reversedAt: timestamp('reversed_at', { withTimezone: true }),
    createdAt: createdAt()
  },
  t => [uniqueIndex('delivery_notes_company_number_uq').on(t.companyId, t.number), index('delivery_notes_order_idx').on(t.orderId)]
);

export const deliveryNoteLines = pgTable(
  'delivery_note_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    deliveryId: uuid('delivery_id')
      .notNull()
      .references(() => deliveryNotes.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    lineNo: smallint('line_no').notNull(),
    orderLineId: uuid('order_line_id')
      .notNull()
      .references(() => salesOrderLines.id),
    quantity: qty('quantity').notNull()
  },
  t => [uniqueIndex('delivery_note_lines_delivery_line_uq').on(t.deliveryId, t.lineNo), check('delivery_note_lines_qty_ck', sql`${t.quantity} > 0`)]
);

/** A customer invoice against a released order. Its number is allocated only when it posts, so posted numbers have no gaps (D-98). */
export const customerInvoices = pgTable(
  'customer_invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number'),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrders.id),
    /** D-96: the invoice date is the tax and posting date. */
    invoiceDate: date('invoice_date').notNull(),
    dueDate: date('due_date').notNull(),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    /** T-18h (D-125, D-126): base units per one document-currency unit (1 in the base currency) and the gross in base at that rate. */
    exchangeRate: numeric('exchange_rate', { precision: 18, scale: 8 }).notNull().default('1'),
    baseGross: money('base_gross'),
    netTotal: money('net_total').notNull(),
    vatTotal: money('vat_total').notNull(),
    grossTotal: money('gross_total').notNull(),
    notes: text('notes').notNull().default(''),
    status: p2pDocumentStatus('status').notNull().default('DRAFT'),
    journalId: uuid('journal_id').references(() => journalEntries.id),
    reversalJournalId: uuid('reversal_journal_id').references(() => journalEntries.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    postedBy: uuid('posted_by').references(() => users.id),
    postedByLabel: text('posted_by_label'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('customer_invoices_company_number_uq').on(t.companyId, t.number),
    index('customer_invoices_order_idx').on(t.orderId),
    check('customer_invoices_number_ck', sql`(${t.number} IS NULL) = (${t.status} IN ('DRAFT', 'CANCELLED'))`),
    check('customer_invoices_amounts_ck', sql`${t.netTotal} >= 0 AND ${t.vatTotal} >= 0 AND ${t.grossTotal} = ${t.netTotal} + ${t.vatTotal}`)
  ]
);

export const customerInvoiceLines = pgTable(
  'customer_invoice_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => customerInvoices.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    lineNo: smallint('line_no').notNull(),
    orderLineId: uuid('order_line_id')
      .notNull()
      .references(() => salesOrderLines.id),
    description: text('description').notNull(),
    quantity: qty('quantity').notNull(),
    unitPrice: numeric('unit_price', { precision: 18, scale: 6 }).notNull(),
    discountPercent: numeric('discount_percent', { precision: 7, scale: 4 }).notNull(),
    taxCodeId: uuid('tax_code_id')
      .notNull()
      .references(() => taxCodes.id),
    vatRate: numeric('vat_rate', { precision: 7, scale: 4 }).notNull(),
    netAmount: money('net_amount').notNull(),
    vatAmount: money('vat_amount').notNull()
  },
  t => [uniqueIndex('customer_invoice_lines_invoice_line_uq').on(t.invoiceId, t.lineNo), check('customer_invoice_lines_qty_ck', sql`${t.quantity} > 0 AND ${t.netAmount} >= 0 AND ${t.vatAmount} >= 0`)]
);

/** The AR sub-ledger: one open item per posted customer invoice. Receipts (T-18c) close them. */
export const arOpenItems = pgTable(
  'ar_open_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => customerInvoices.id),
    documentDate: date('document_date').notNull(),
    dueDate: date('due_date').notNull(),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    amount: money('amount').notNull(),
    baseAmount: money('base_amount').notNull(),
    /** T-18c: what receipts allocated to the item settle; the item closes when it equals the amount. */
    settledAmount: money('settled_amount').notNull().default('0'),
    status: openItemStatus('status').notNull().default('OPEN'),
    createdAt: createdAt()
  },
  t => [
    check('ar_open_items_settled_ck', sql`${t.settledAmount} >= 0 AND ${t.settledAmount} <= ${t.amount}`),
    uniqueIndex('ar_open_items_invoice_uq').on(t.invoiceId), index('ar_open_items_company_due_idx').on(t.companyId, t.status, t.dueDate), index('ar_open_items_customer_idx').on(t.customerId, t.status)
  ]
);

/**
 * A customer receipt (plan T-18c, defaults D-101 to D-105): money received into a bank or cash account, credited to AR control in
 * full when it posts. Its number is allocated at posting (as D-98); what is not allocated to invoices stays a credit on the account.
 */
export const customerReceipts = pgTable(
  'customer_receipts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number'),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    receiptDate: date('receipt_date').notNull(),
    /** The bank or cash GL account that received the money (D-101). */
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => glAccounts.id),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    amount: money('amount').notNull(),
    allocatedAmount: money('allocated_amount').notNull().default('0'),
    reference: text('reference').notNull().default(''),
    notes: text('notes').notNull().default(''),
    status: p2pDocumentStatus('status').notNull().default('DRAFT'),
    journalId: uuid('journal_id').references(() => journalEntries.id),
    reversalJournalId: uuid('reversal_journal_id').references(() => journalEntries.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    postedBy: uuid('posted_by').references(() => users.id),
    postedByLabel: text('posted_by_label'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    /**
     * T-19i (D-208 to D-212): a receipt from a customer kept in a foreign currency. `amount` stays the bank leg in the base currency;
     * these hold the amount in the customer's currency, the rate fixed at entry and the allocation plan (oldest first, or the items
     * chosen) that is applied in full when the receipt posts. Null and 1 on a base-currency receipt.
     */
    foreignCurrency: char('foreign_currency', { length: 3 }).references(() => currencies.code),
    foreignAmount: money('foreign_amount'),
    exchangeRate: numeric('exchange_rate', { precision: 18, scale: 8 }).notNull().default('1'),
    plannedAllocations: jsonb('planned_allocations'),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('customer_receipts_company_number_uq').on(t.companyId, t.number),
    index('customer_receipts_customer_idx').on(t.customerId, t.status),
    check('customer_receipts_number_ck', sql`(${t.number} IS NULL) = (${t.status} IN ('DRAFT', 'CANCELLED'))`),
    check('customer_receipts_amounts_ck', sql`${t.amount} > 0 AND ${t.allocatedAmount} >= 0 AND ${t.allocatedAmount} <= coalesce(${t.foreignAmount}, ${t.amount})`),
    check('customer_receipts_foreign_ck', sql`(${t.foreignCurrency} IS NULL) = (${t.foreignAmount} IS NULL) AND ${t.exchangeRate} > 0 AND (${t.foreignAmount} IS NULL OR ${t.foreignAmount} > 0)`)
  ]
);

/**
 * Part of a posted receipt (T-18c) or customer credit note (T-18d) settling an open invoice: exactly one of the two is set.
 * Released, never deleted, when the receipt or credit note is reversed.
 */
export const receiptAllocations = pgTable(
  'receipt_allocations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    receiptId: uuid('receipt_id').references(() => customerReceipts.id),
    creditNoteId: uuid('credit_note_id').references((): AnyPgColumn => customerCreditNotes.id),
    openItemId: uuid('open_item_id')
      .notNull()
      .references(() => arOpenItems.id),
    amount: money('amount').notNull(),
    /** T-19i (D-211): the base carrying amount this allocation released from the item, fixed when it is made; null on older rows (equal to the amount). */
    baseAmount: money('base_amount'),
    allocatedBy: uuid('allocated_by')
      .notNull()
      .references(() => users.id),
    allocatedByLabel: text('allocated_by_label').notNull(),
    allocatedAt: timestamp('allocated_at', { withTimezone: true }).notNull().defaultNow(),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    createdAt: createdAt()
  },
  t => [
    index('receipt_allocations_receipt_idx').on(t.receiptId), index('receipt_allocations_item_idx').on(t.openItemId),
    index('receipt_allocations_credit_note_idx').on(t.creditNoteId),
    check('receipt_allocations_amount_ck', sql`${t.amount} > 0`),
    check('receipt_allocations_source_ck', sql`(${t.receiptId} IS NULL) <> (${t.creditNoteId} IS NULL)`)
  ]
);

/**
 * A customer credit note (T-18d, defaults D-106 to D-110): against one posted invoice, by quantity at the invoice line's price,
 * discount and VAT rate; numbered (SCN) when it posts, by someone other than its creator; applied first to its invoice.
 */
export const customerCreditNotes = pgTable(
  'customer_credit_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number'),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => customerInvoices.id),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    creditDate: date('credit_date').notNull(),
    currency: char('currency', { length: 3 })
      .notNull()
      .references(() => currencies.code),
    reason: text('reason').notNull(),
    netTotal: money('net_total').notNull(),
    vatTotal: money('vat_total').notNull(),
    grossTotal: money('gross_total').notNull(),
    allocatedAmount: money('allocated_amount').notNull().default('0'),
    status: p2pDocumentStatus('status').notNull().default('DRAFT'),
    journalId: uuid('journal_id').references(() => journalEntries.id),
    reversalJournalId: uuid('reversal_journal_id').references(() => journalEntries.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    postedBy: uuid('posted_by').references(() => users.id),
    postedByLabel: text('posted_by_label'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('customer_credit_notes_company_number_uq').on(t.companyId, t.number),
    index('customer_credit_notes_invoice_idx').on(t.invoiceId),
    check('customer_credit_notes_number_ck', sql`(${t.number} IS NULL) = (${t.status} IN ('DRAFT', 'CANCELLED'))`),
    check('customer_credit_notes_amounts_ck', sql`${t.netTotal} >= 0 AND ${t.vatTotal} >= 0 AND ${t.grossTotal} = ${t.netTotal} + ${t.vatTotal} AND ${t.grossTotal} > 0 AND ${t.allocatedAmount} >= 0 AND ${t.allocatedAmount} <= ${t.grossTotal}`)
  ]
);

export const customerCreditNoteLines = pgTable(
  'customer_credit_note_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    creditNoteId: uuid('credit_note_id')
      .notNull()
      .references(() => customerCreditNotes.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    lineNo: smallint('line_no').notNull(),
    invoiceLineId: uuid('invoice_line_id')
      .notNull()
      .references(() => customerInvoiceLines.id),
    description: text('description').notNull(),
    quantity: qty('quantity').notNull(),
    unitPrice: numeric('unit_price', { precision: 18, scale: 6 }).notNull(),
    discountPercent: numeric('discount_percent', { precision: 7, scale: 4 }).notNull(),
    taxCodeId: uuid('tax_code_id')
      .notNull()
      .references(() => taxCodes.id),
    vatRate: numeric('vat_rate', { precision: 7, scale: 4 }).notNull(),
    netAmount: money('net_amount').notNull(),
    vatAmount: money('vat_amount').notNull(),
    /** Goods the customer sent back: posting takes the quantity off the order line's delivered and invoiced counters (D-108). */
    goodsReturned: boolean('goods_returned').notNull().default(false)
  },
  t => [uniqueIndex('customer_credit_note_lines_note_line_uq').on(t.creditNoteId, t.lineNo), check('customer_credit_note_lines_qty_ck', sql`${t.quantity} > 0 AND ${t.netAmount} >= 0 AND ${t.vatAmount} >= 0`)]
);

// ---------- dunning (plan T-18f, defaults D-116 to D-118) ----------

/** One dunning run on a date: the letters it produced are kept as issued and never change (D-117). Nothing is sent. */
export const dunningRuns = pgTable(
  'dunning_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number').notNull(),
    asOf: date('as_of').notNull(),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    letterCount: integer('letter_count').notNull(),
    overdueTotal: money('overdue_total').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [uniqueIndex('dunning_runs_company_number_uq').on(t.companyId, t.number), index('dunning_runs_company_idx').on(t.companyId, t.asOf), check('dunning_runs_totals_ck', sql`${t.letterCount} >= 0 AND ${t.overdueTotal} >= 0`)]
);

/** A dunning letter to one customer: its level and the overdue items as they stood on the run's date (D-116, D-117). */
export const dunningLetters = pgTable(
  'dunning_letters',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => dunningRuns.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    level: smallint('level').notNull(),
    oldestDaysOverdue: integer('oldest_days_overdue').notNull(),
    overdueAmount: money('overdue_amount').notNull(),
    unappliedCredit: money('unapplied_credit').notNull(),
    /** The overdue items on the run's date: invoice number, due date, days overdue and outstanding amount. */
    items: jsonb('items').notNull()
  },
  t => [
    uniqueIndex('dunning_letters_run_customer_uq').on(t.runId, t.customerId),
    index('dunning_letters_customer_idx').on(t.customerId),
    check('dunning_letters_level_ck', sql`${t.level} BETWEEN 1 AND 3 AND ${t.oldestDaysOverdue} > 0 AND ${t.overdueAmount} > 0 AND ${t.unappliedCredit} >= 0`)
  ]
);

// ---------- CRM (plan T-18g, defaults D-120 to D-123): leads, opportunities, activities; no ledger effect ----------

export const crmLeadStatus = pgEnum('crm_lead_status', ['NEW', 'QUALIFIED', 'CONVERTED', 'DISQUALIFIED']);
export const crmOpportunityStage = pgEnum('crm_opportunity_stage', ['PROSPECTING', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST']);
export const crmActivityType = pgEnum('crm_activity_type', ['CALL', 'MEETING', 'EMAIL', 'TASK']);

/** A lead: the minimal fields of D-120 (no address, no date of birth, no scoring). Its contact details stay out of the audit log (D-122). */
export const crmLeads = pgTable(
  'crm_leads',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number').notNull(),
    organisation: text('organisation').notNull(),
    contactName: text('contact_name').notNull(),
    contactEmail: text('contact_email').notNull().default(''),
    contactPhone: text('contact_phone').notNull().default(''),
    source: text('source').notNull().default(''),
    estimatedValue: money('estimated_value').notNull().default('0'),
    status: crmLeadStatus('status').notNull().default('NEW'),
    notes: text('notes').notNull().default(''),
    /** The opportunity it was converted into. */
    opportunityId: uuid('opportunity_id').references((): AnyPgColumn => crmOpportunities.id),
    disqualifyReason: text('disqualify_reason'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('crm_leads_company_number_uq').on(t.companyId, t.number),
    index('crm_leads_company_status_idx').on(t.companyId, t.status),
    uniqueIndex('crm_leads_opportunity_uq').on(t.opportunityId),
    check('crm_leads_value_ck', sql`${t.estimatedValue} >= 0`),
    check('crm_leads_converted_ck', sql`(${t.status} = 'CONVERTED') = (${t.opportunityId} IS NOT NULL)`),
    check('crm_leads_disqualified_ck', sql`${t.status} <> 'DISQUALIFIED' OR length(trim(${t.disqualifyReason})) > 0`)
  ]
);

/** An opportunity: for a customer of the master or a named prospect; WON needs a customer, LOST a reason (D-121). */
export const crmOpportunities = pgTable(
  'crm_opportunities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number').notNull(),
    title: text('title').notNull(),
    customerId: uuid('customer_id').references(() => customers.id),
    prospectName: text('prospect_name').notNull().default(''),
    leadId: uuid('lead_id').references((): AnyPgColumn => crmLeads.id),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    amount: money('amount').notNull().default('0'),
    probability: smallint('probability').notNull().default(10),
    stage: crmOpportunityStage('stage').notNull().default('PROSPECTING'),
    expectedCloseDate: date('expected_close_date'),
    /** The quotation that carried the deal, when there is one. */
    quotationId: uuid('quotation_id').references(() => salesQuotations.id),
    lostReason: text('lost_reason'),
    closedOn: date('closed_on'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('crm_opportunities_company_number_uq').on(t.companyId, t.number),
    index('crm_opportunities_company_stage_idx').on(t.companyId, t.stage),
    index('crm_opportunities_customer_idx').on(t.customerId),
    check('crm_opportunities_amount_ck', sql`${t.amount} >= 0 AND ${t.probability} BETWEEN 0 AND 100`),
    check('crm_opportunities_party_ck', sql`${t.customerId} IS NOT NULL OR length(trim(${t.prospectName})) > 0`),
    check('crm_opportunities_won_ck', sql`${t.stage} <> 'WON' OR ${t.customerId} IS NOT NULL`),
    check('crm_opportunities_lost_ck', sql`${t.stage} <> 'LOST' OR length(trim(${t.lostReason})) > 0`),
    check('crm_opportunities_closed_ck', sql`(${t.stage} IN ('WON', 'LOST')) = (${t.closedOn} IS NOT NULL)`)
  ]
);

/** A call, meeting, e-mail or task about a lead, an opportunity or a customer; kept as done once completed (D-121). */
export const crmActivities = pgTable(
  'crm_activities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    activityType: crmActivityType('activity_type').notNull(),
    subject: text('subject').notNull(),
    dueDate: date('due_date').notNull(),
    leadId: uuid('lead_id').references(() => crmLeads.id),
    opportunityId: uuid('opportunity_id').references(() => crmOpportunities.id),
    customerId: uuid('customer_id').references(() => customers.id),
    completedOn: date('completed_on'),
    outcome: text('outcome').notNull().default(''),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [
    index('crm_activities_company_due_idx').on(t.companyId, t.dueDate),
    check('crm_activities_link_ck', sql`num_nonnulls(${t.leadId}, ${t.opportunityId}, ${t.customerId}) >= 1`),
    check('crm_activities_subject_ck', sql`length(trim(${t.subject})) > 0`)
  ]
);

// ---------- Banking and treasury (plan T-19a, docs/adr/0008-t19-banking-treasury-plan.md, defaults D-129 to D-138) ----------

export const bankAccountStatus = pgEnum('bank_account_status', ['ACTIVE', 'CLOSED']);
export const paymentMethod = pgEnum('payment_method', ['TRANSFER', 'CHEQUE', 'CASH']);
/** T-19d (D-163): a bank account at a bank, or a cash account (no bank, number, statements or cheque books). */
export const bankAccountKind = pgEnum('bank_account_kind', ['BANK', 'CASH']);
export const supplierPaymentStatus = pgEnum('supplier_payment_status', ['DRAFT', 'SUBMITTED', 'APPROVED', 'POSTED', 'REVERSED', 'CANCELLED']);

/** A bank the company holds accounts with. Kept per company; never deleted. */
export const banks = pgTable(
  'banks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    swiftCode: text('swift_code').notNull().default(''),
    country: text('country').notNull().default(''),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [uniqueIndex('banks_company_code_uq').on(t.companyId, t.code), check('banks_name_ck', sql`length(trim(${t.name})) > 0 AND length(trim(${t.code})) > 0`)]
);

/**
 * A bank account of the company (D-129): linked to exactly one GL posting account of the same company, which no other bank account
 * uses and which becomes a BANK control account. The number is shown masked to its last four characters (D-136).
 */
export const bankAccounts = pgTable(
  'bank_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    /** Null for a CASH account (T-19d, D-163). */
    bankId: uuid('bank_id').references(() => banks.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    accountNumber: text('account_number').notNull(),
    iban: text('iban').notNull().default(''),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    glAccountId: uuid('gl_account_id')
      .notNull()
      .references(() => glAccounts.id),
    status: bankAccountStatus('status').notNull().default('ACTIVE'),
    kind: bankAccountKind('kind').notNull().default('BANK'),
    createdBy: uuid('created_by').references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('bank_accounts_gl_account_uq').on(t.glAccountId),
    uniqueIndex('bank_accounts_company_code_uq').on(t.companyId, t.code),
    check(
      'bank_accounts_number_ck',
      sql`(${t.kind} = 'BANK' AND ${t.bankId} IS NOT NULL AND length(trim(${t.accountNumber})) >= 4) OR (${t.kind} = 'CASH' AND ${t.bankId} IS NULL AND ${t.accountNumber} = '' AND ${t.iban} = '')`
    )
  ]
);

/** Who may release payments from a bank account, up to what amount and when (D-131). Never deleted; deactivated instead. */
export const bankAccountSignatories = pgTable(
  'bank_account_signatories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    /** The signatory's name when added (users of other people are not readable under RLS). */
    userLabel: text('user_label').notNull(),
    signingLimit: money('signing_limit').notNull(),
    validFrom: date('valid_from').notNull(),
    validTo: date('valid_to'),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [
    index('bank_account_signatories_account_idx').on(t.bankAccountId, t.userId),
    check('bank_account_signatories_limit_ck', sql`${t.signingLimit} > 0`),
    check('bank_account_signatories_dates_ck', sql`${t.validTo} IS NULL OR ${t.validTo} >= ${t.validFrom}`),
    check('bank_account_signatories_not_self_ck', sql`${t.createdBy} IS NULL OR ${t.createdBy} <> ${t.userId}`)
  ]
);

/**
 * A payment to one supplier from one bank account (D-132): entered, approved by someone else within their limit, released by a
 * third person who signs on the account; it posts once (rule TR-PAY-1) and takes its PAY number then.
 */
export const supplierPayments = pgTable(
  'supplier_payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number'),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id),
    paymentDate: date('payment_date').notNull(),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    amount: money('amount').notNull(),
    reference: text('reference').notNull().default(''),
    notes: text('notes').notNull().default(''),
    status: supplierPaymentStatus('status').notNull().default('DRAFT'),
    approvalRequestId: uuid('approval_request_id').references(() => approvalRequests.id),
    journalId: uuid('journal_id').references(() => journalEntries.id),
    reversalJournalId: uuid('reversal_journal_id').references(() => journalEntries.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedByLabel: text('approved_by_label'),
    postedBy: uuid('posted_by').references(() => users.id),
    postedByLabel: text('posted_by_label'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    reversalReason: text('reversal_reason'),
    /** T-19c (D-148): the run that built the payment, if any. */
    runId: uuid('run_id').references((): AnyPgColumn => paymentRuns.id),
    /** T-19c (D-151): TRANSFER or CHEQUE, fixed after the draft. */
    method: paymentMethod('method').notNull().default('TRANSFER'),
    /** T-19c (D-153): the verified supplier bank account a transfer pays to. */
    supplierBankAccountId: uuid('supplier_bank_account_id').references((): AnyPgColumn => supplierBankAccounts.id),
    /** When the supplier bank account was verified, as seen at approval; release needs it unchanged (D-153). */
    bankDetailsVerifiedAt: timestamp('bank_details_verified_at', { withTimezone: true }),
    /**
     * T-19i (D-208 to D-210): a payment to a supplier kept in a foreign currency. `amount` stays the bank leg in the base currency
     * (what leaves the bank, so approval and signing limits and every base report keep working); these three hold the amount owed in
     * the supplier's currency and the rate fixed at entry. Null and 1 on a base-currency payment.
     */
    foreignCurrency: char('foreign_currency', { length: 3 }).references(() => currencies.code),
    foreignAmount: money('foreign_amount'),
    exchangeRate: numeric('exchange_rate', { precision: 18, scale: 8 }).notNull().default('1'),
    createdAt: createdAt()
  },
  t => [
    index('supplier_payments_run_idx').on(t.runId),
    check('supplier_payments_method_account_ck', sql`${t.method} = 'TRANSFER' OR ${t.supplierBankAccountId} IS NULL`),
    uniqueIndex('supplier_payments_company_number_uq').on(t.companyId, t.number),
    index('supplier_payments_company_status_idx').on(t.companyId, t.status),
    check('supplier_payments_number_ck', sql`(${t.number} IS NULL) = (${t.status} NOT IN ('POSTED', 'REVERSED'))`),
    check('supplier_payments_amount_ck', sql`${t.amount} > 0`),
    check('supplier_payments_foreign_ck', sql`(${t.foreignCurrency} IS NULL) = (${t.foreignAmount} IS NULL) AND ${t.exchangeRate} > 0 AND (${t.foreignAmount} IS NULL OR ${t.foreignAmount} > 0)`)
  ]
);

/**
 * The lines of a supplier payment (D-133): which AP open item it settles and by how much (positive for an invoice, negative for a
 * credit or debit note netted in the payment). They settle their items once the payment posts; a reversal or cancellation releases them.
 */
export const paymentAllocations = pgTable(
  'payment_allocations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => supplierPayments.id),
    openItemId: uuid('open_item_id')
      .notNull()
      .references(() => apOpenItems.id),
    amount: money('amount').notNull(),
    /** T-19i (D-211): the base carrying amount this line released from the item, fixed at release; null before (and, as the amount, on older rows). */
    baseAmount: money('base_amount'),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('payment_allocations_payment_item_uq').on(t.paymentId, t.openItemId),
    index('payment_allocations_item_idx').on(t.openItemId),
    check('payment_allocations_amount_ck', sql`${t.amount} <> 0`)
  ]
);

// ---------- Bank statements and reconciliation (plan T-19b, docs/adr/0008-t19-banking-treasury-plan.md section 19, defaults D-139 to D-147) ----------

export const statementFormat = pgEnum('statement_format', ['CSV', 'MT940']);
export const bankMatchRule = pgEnum('bank_match_rule', ['R1', 'R2', 'MANUAL']);
export const bankReconciliationStatus = pgEnum('bank_reconciliation_status', ['DRAFT', 'SUBMITTED', 'SIGNED']);

/** How a bank account's CSV export maps to statement fields (D-139); one per bank account, columns counted from 1. */
export const bankStatementFormats = pgTable(
  'bank_statement_formats',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id),
    /** COMMA or SEMICOLON (stored as words). */
    delimiter: text('delimiter').notNull().default('COMMA'),
    hasHeader: boolean('has_header').notNull().default(true),
    dateFormat: text('date_format').notNull().default('YYYY-MM-DD'),
    dateColumn: smallint('date_column').notNull(),
    valueDateColumn: smallint('value_date_column'),
    amountColumn: smallint('amount_column'),
    debitColumn: smallint('debit_column'),
    creditColumn: smallint('credit_column'),
    referenceColumn: smallint('reference_column'),
    counterpartyColumn: smallint('counterparty_column'),
    descriptionColumn: smallint('description_column'),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedByLabel: text('updated_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('bank_statement_formats_account_uq').on(t.bankAccountId),
    check('bank_statement_formats_ck', sql`${t.delimiter} IN ('COMMA', 'SEMICOLON') AND ${t.dateFormat} IN ('YYYY-MM-DD', 'DD/MM/YYYY') AND ((${t.amountColumn} IS NOT NULL) <> (${t.debitColumn} IS NOT NULL AND ${t.creditColumn} IS NOT NULL))`)
  ]
);

/**
 * An imported bank statement (D-139, D-140): insert-only. Its lines sum to closing − opening, it opens at the previous statement's
 * closing balance (the first one at the book balance before its first day), and the same content is never imported twice.
 */
export const bankStatements = pgTable(
  'bank_statements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id),
    statementNo: text('statement_no').notNull().default(''),
    fromDate: date('from_date').notNull(),
    statementDate: date('statement_date').notNull(),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    openingBalance: numeric('opening_balance', { precision: 18, scale: 3 }).notNull(),
    closingBalance: numeric('closing_balance', { precision: 18, scale: 3 }).notNull(),
    format: statementFormat('format').notNull(),
    fileHash: text('file_hash').notNull(),
    lineCount: integer('line_count').notNull(),
    importedBy: uuid('imported_by').references(() => users.id),
    importedByLabel: text('imported_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('bank_statements_account_date_uq').on(t.bankAccountId, t.statementDate),
    uniqueIndex('bank_statements_account_hash_uq').on(t.bankAccountId, t.fileHash),
    check('bank_statements_dates_ck', sql`${t.fromDate} <= ${t.statementDate}`),
    check('bank_statements_lines_ck', sql`${t.lineCount} >= 0 AND ${t.lineCount} <= 5000`)
  ]
);

/** A line of a statement, signed from the bank's view (D-141): money in positive, money out negative. Insert-only. */
export const bankStatementLines = pgTable(
  'bank_statement_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    statementId: uuid('statement_id')
      .notNull()
      .references(() => bankStatements.id),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id),
    lineNo: integer('line_no').notNull(),
    bookingDate: date('booking_date').notNull(),
    valueDate: date('value_date').notNull(),
    amount: numeric('amount', { precision: 18, scale: 3 }).notNull(),
    reference: text('reference').notNull().default(''),
    counterparty: text('counterparty').notNull().default(''),
    description: text('description').notNull().default(''),
    createdAt: createdAt()
  },
  t => [uniqueIndex('bank_statement_lines_statement_line_uq').on(t.statementId, t.lineNo), index('bank_statement_lines_account_idx').on(t.bankAccountId), check('bank_statement_lines_amount_ck', sql`${t.amount} <> 0`)]
);

/** A match of statement lines with posted journal lines of the bank's GL account (D-142, D-143); undone, never deleted. */
export const bankMatches = pgTable(
  'bank_matches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id),
    rule: bankMatchRule('rule').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    undoneBy: uuid('undone_by').references(() => users.id),
    undoneByLabel: text('undone_by_label'),
    undoneAt: timestamp('undone_at', { withTimezone: true }),
    createdAt: createdAt()
  },
  t => [index('bank_matches_account_idx').on(t.bankAccountId), check('bank_matches_undone_ck', sql`${t.isActive} OR (${t.undoneAt} IS NOT NULL AND ${t.undoneByLabel} IS NOT NULL)`)]
);

/** One side of a match: a statement line or a journal line, with its signed amount. A line is in at most one active match. */
export const bankMatchItems = pgTable(
  'bank_match_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    matchId: uuid('match_id')
      .notNull()
      .references(() => bankMatches.id),
    statementLineId: uuid('statement_line_id').references(() => bankStatementLines.id),
    journalLineId: uuid('journal_line_id').references(() => journalLines.id),
    amount: numeric('amount', { precision: 18, scale: 3 }).notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt()
  },
  t => [
    index('bank_match_items_match_idx').on(t.matchId),
    uniqueIndex('bank_match_items_statement_line_uq').on(t.statementLineId).where(sql`${t.isActive} AND ${t.statementLineId} IS NOT NULL`),
    uniqueIndex('bank_match_items_journal_line_uq').on(t.journalLineId).where(sql`${t.isActive} AND ${t.journalLineId} IS NOT NULL`),
    check('bank_match_items_side_ck', sql`(${t.statementLineId} IS NULL) <> (${t.journalLineId} IS NULL)`)
  ]
);

/**
 * A reconciliation of a bank account at a statement (D-145, D-146): book + bank-only − book-only = bank, difference zero to submit;
 * prepared by one person and signed off by another; final once signed. Statements are reconciled in date order.
 */
export const bankReconciliations = pgTable(
  'bank_reconciliations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id),
    statementId: uuid('statement_id')
      .notNull()
      .references(() => bankStatements.id),
    statementDate: date('statement_date').notNull(),
    bookBalance: numeric('book_balance', { precision: 18, scale: 3 }).notNull(),
    bankBalance: numeric('bank_balance', { precision: 18, scale: 3 }).notNull(),
    bankOnlyTotal: numeric('bank_only_total', { precision: 18, scale: 3 }).notNull(),
    bookOnlyTotal: numeric('book_only_total', { precision: 18, scale: 3 }).notNull(),
    difference: numeric('difference', { precision: 18, scale: 3 }).notNull(),
    status: bankReconciliationStatus('status').notNull().default('DRAFT'),
    preparedBy: uuid('prepared_by').references(() => users.id),
    preparedByLabel: text('prepared_by_label').notNull(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    signedBy: uuid('signed_by').references(() => users.id),
    signedByLabel: text('signed_by_label'),
    signedAt: timestamp('signed_at', { withTimezone: true }),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('bank_reconciliations_statement_uq').on(t.statementId),
    index('bank_reconciliations_account_idx').on(t.bankAccountId),
    check('bank_reconciliations_signed_ck', sql`${t.status} <> 'SIGNED' OR (${t.signedAt} IS NOT NULL AND ${t.signedByLabel} IS NOT NULL AND ${t.difference} = 0)`),
    check('bank_reconciliations_submitted_ck', sql`${t.status} = 'DRAFT' OR (${t.submittedAt} IS NOT NULL AND ${t.difference} = 0)`)
  ]
);

// ---------- T-19c: payment runs, cheques, supplier bank details and payment files (ADR 0008 section 21, D-148 to D-157) ----------

export const paymentRunStatus = pgEnum('payment_run_status', ['DRAFT', 'SUBMITTED', 'APPROVED', 'RELEASED', 'CANCELLED']);
export const chequeBookStatus = pgEnum('cheque_book_status', ['ACTIVE', 'EXHAUSTED']);
export const chequeStatus = pgEnum('cheque_status', ['ISSUED', 'VOID', 'POST_DATED']);
export const paymentFileFormat = pgEnum('payment_file_format', ['PAIN001', 'CSV']);

/**
 * A supplier's bank account (D-153): entered or changed by one person, verified by another before a transfer may name it; any
 * change makes it unverified again. Numbers are kept whole for payment files and shown masked everywhere else. Never deleted.
 */
export const supplierBankAccounts = pgTable(
  'supplier_bank_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    bankName: text('bank_name').notNull(),
    swiftCode: text('swift_code').notNull(),
    accountNumber: text('account_number').notNull().default(''),
    iban: text('iban').notNull().default(''),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    beneficiaryName: text('beneficiary_name').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    /** The last person to enter or change the details; the verifier must be someone else. */
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedByLabel: text('updated_by_label').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    verifiedBy: uuid('verified_by').references(() => users.id),
    verifiedByLabel: text('verified_by_label'),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdAt: createdAt()
  },
  t => [
    index('supplier_bank_accounts_supplier_idx').on(t.supplierId),
    check('supplier_bank_accounts_number_ck', sql`${t.accountNumber} <> '' OR ${t.iban} <> ''`),
    check('supplier_bank_accounts_verified_ck', sql`(${t.verifiedAt} IS NULL) = (${t.verifiedByLabel} IS NULL)`)
  ]
);

/** A batch of supplier payments built from the payment proposal (D-148 to D-150): one bank account, date and method. */
export const paymentRuns = pgTable(
  'payment_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number').notNull(),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id),
    paymentDate: date('payment_date').notNull(),
    payBy: date('pay_by').notNull(),
    method: paymentMethod('method').notNull(),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    status: paymentRunStatus('status').notNull().default('DRAFT'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedByLabel: text('approved_by_label'),
    approvedTotal: money('approved_total'),
    releasedBy: uuid('released_by').references(() => users.id),
    releasedByLabel: text('released_by_label'),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('payment_runs_company_number_uq').on(t.companyId, t.number),
    index('payment_runs_company_status_idx').on(t.companyId, t.status),
    check('payment_runs_method_ck', sql`${t.method}::text <> 'CASH'`)
  ]
);

/** A cheque book of a bank account (D-152): numbers are given out in order, without gaps, from `next_number`. */
export const chequeBooks = pgTable(
  'cheque_books',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id),
    firstNumber: integer('first_number').notNull(),
    lastNumber: integer('last_number').notNull(),
    nextNumber: integer('next_number').notNull(),
    status: chequeBookStatus('status').notNull().default('ACTIVE'),
    createdBy: uuid('created_by').references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [
    index('cheque_books_account_idx').on(t.bankAccountId),
    uniqueIndex('cheque_books_one_active_uq').on(t.bankAccountId).where(sql`${t.status} = 'ACTIVE'`),
    check('cheque_books_range_ck', sql`${t.firstNumber} >= 1 AND ${t.lastNumber} >= ${t.firstNumber} AND ${t.lastNumber} - ${t.firstNumber} < 1000`),
    check('cheque_books_next_ck', sql`${t.nextNumber} BETWEEN ${t.firstNumber} AND ${t.lastNumber} + 1`)
  ]
);

/** The register of cheques written (D-152): an issued cheque pays one released payment; a spoiled leaf is VOID with a reason. */
export const issuedCheques = pgTable(
  'issued_cheques',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id),
    chequeBookId: uuid('cheque_book_id')
      .notNull()
      .references(() => chequeBooks.id),
    chequeNumber: integer('cheque_number').notNull(),
    paymentId: uuid('payment_id').references(() => supplierPayments.id),
    payee: text('payee').notNull().default(''),
    amount: money('amount'),
    chequeDate: date('cheque_date').notNull(),
    status: chequeStatus('status').notNull(),
    voidReason: text('void_reason'),
    createdBy: uuid('created_by').references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    voidedBy: uuid('voided_by').references(() => users.id),
    voidedByLabel: text('voided_by_label'),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('issued_cheques_account_number_uq').on(t.bankAccountId, t.chequeNumber),
    // T-19f (D-185): a voided post-dated leaf keeps its payment; the payment then takes a new leaf.
    uniqueIndex('issued_cheques_payment_uq').on(t.paymentId).where(sql`${t.status} <> 'VOID'`),
    check('issued_cheques_void_ck', sql`${t.status} <> 'VOID' OR length(trim(coalesce(${t.voidReason}, ''))) > 0`),
    check('issued_cheques_issued_ck', sql`${t.paymentId} IS NOT NULL OR ${t.status} = 'VOID'`)
  ]
);

/** A payment file built for download (D-154): its hash and who made it; the file itself is not kept. Insert-only. */
export const paymentFiles = pgTable(
  'payment_files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    runId: uuid('run_id')
      .notNull()
      .references(() => paymentRuns.id),
    sequence: integer('sequence').notNull(),
    format: paymentFileFormat('format').notNull(),
    fileHash: text('file_hash').notNull(),
    paymentCount: integer('payment_count').notNull(),
    total: money('total').notNull(),
    isDuplicate: boolean('is_duplicate').notNull(),
    reason: text('reason'),
    generatedBy: uuid('generated_by')
      .notNull()
      .references(() => users.id),
    generatedByLabel: text('generated_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('payment_files_run_sequence_uq').on(t.runId, t.sequence),
    check('payment_files_duplicate_ck', sql`NOT ${t.isDuplicate} OR length(trim(coalesce(${t.reason}, ''))) > 0`)
  ]
);

// ---------- Transfers, bank entries and cash accounts (plan T-19d, ADR 0008 section 23, defaults D-158 to D-167) ----------

export const bankTransferStatus = pgEnum('bank_transfer_status', ['DRAFT', 'SUBMITTED', 'APPROVED', 'POSTED', 'REVERSED', 'CANCELLED']);
export const bankEntryKind = pgEnum('bank_entry_kind', ['CHARGE', 'INTEREST', 'OTHER_RECEIPT']);
export const bankEntryStatus = pgEnum('bank_entry_status', ['DRAFT', 'POSTED', 'REVERSED', 'CANCELLED']);

/** The company's treasury accounts (D-158): chosen by a bank.manage holder; charges and interest are refused until set. */
export const treasurySettings = pgTable('treasury_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  chargesAccountId: uuid('charges_account_id').references(() => glAccounts.id),
  interestAccountId: uuid('interest_account_id').references(() => glAccounts.id),
  /** The petty cash over/short account (T-19e, D-173): a count with a difference is signed off only once it is set. */
  pettyCashDifferenceAccountId: uuid('petty_cash_difference_account_id').references(() => glAccounts.id),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedByLabel: text('updated_by_label').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

/**
 * A transfer between two of the company's bank or cash accounts (D-159): entered, approved within limit by someone else and released
 * by a third person who signs on the source account; release posts it once (TR-XFER-1, Dr destination, Cr source) with an XFER number.
 */
export const bankTransfers = pgTable(
  'bank_transfers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number'),
    fromAccountId: uuid('from_account_id')
      .notNull()
      .references(() => bankAccounts.id),
    toAccountId: uuid('to_account_id')
      .notNull()
      .references(() => bankAccounts.id),
    transferDate: date('transfer_date').notNull(),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    amount: money('amount').notNull(),
    reference: text('reference').notNull().default(''),
    notes: text('notes').notNull().default(''),
    status: bankTransferStatus('status').notNull().default('DRAFT'),
    approvalRequestId: uuid('approval_request_id').references(() => approvalRequests.id),
    journalId: uuid('journal_id').references(() => journalEntries.id),
    reversalJournalId: uuid('reversal_journal_id').references(() => journalEntries.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedByLabel: text('approved_by_label'),
    postedBy: uuid('posted_by').references(() => users.id),
    postedByLabel: text('posted_by_label'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    reason: text('reason'),
    /** The petty cash fund this transfer replenishes (T-19e, D-172); its vouchers point back to it. */
    pettyCashFundId: uuid('petty_cash_fund_id').references((): AnyPgColumn => pettyCashFunds.id),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('bank_transfers_company_number_uq').on(t.companyId, t.number),
    index('bank_transfers_company_status_idx').on(t.companyId, t.status),
    check('bank_transfers_accounts_ck', sql`${t.fromAccountId} <> ${t.toAccountId}`),
    check('bank_transfers_amount_ck', sql`${t.amount} > 0`),
    check('bank_transfers_number_ck', sql`(${t.number} IS NULL) = (${t.status} NOT IN ('POSTED', 'REVERSED'))`)
  ]
);

/**
 * A bank charge, interest or other receipt on a bank or cash account (D-160 to D-162), entered by hand or from an unmatched statement
 * line, and posted once by someone other than its creator (TR-CHG-1, TR-INT-1, TR-ORC-1) with a BNK or ORC number.
 */
export const bankEntries = pgTable(
  'bank_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number'),
    kind: bankEntryKind('kind').notNull(),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id),
    entryDate: date('entry_date').notNull(),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    netAmount: money('net_amount').notNull(),
    vatAmount: money('vat_amount').notNull(),
    amount: money('amount').notNull(),
    reference: text('reference').notNull().default(''),
    statementLineId: uuid('statement_line_id').references(() => bankStatementLines.id),
    status: bankEntryStatus('status').notNull().default('DRAFT'),
    journalId: uuid('journal_id').references(() => journalEntries.id),
    reversalJournalId: uuid('reversal_journal_id').references(() => journalEntries.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    postedBy: uuid('posted_by').references(() => users.id),
    postedByLabel: text('posted_by_label'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    reason: text('reason'),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('bank_entries_company_number_uq').on(t.companyId, t.number),
    index('bank_entries_company_status_idx').on(t.companyId, t.status),
    // A statement line is booked by at most one live entry (draft or posted).
    uniqueIndex('bank_entries_statement_line_uq').on(t.statementLineId).where(sql`${t.statementLineId} IS NOT NULL AND ${t.status} IN ('DRAFT', 'POSTED')`),
    check('bank_entries_amount_ck', sql`${t.amount} > 0 AND ${t.netAmount} > 0 AND ${t.vatAmount} >= 0 AND ${t.amount} = ${t.netAmount} + ${t.vatAmount}`),
    check('bank_entries_interest_vat_ck', sql`${t.kind} <> 'INTEREST' OR ${t.vatAmount} = 0`),
    check('bank_entries_number_ck', sql`(${t.number} IS NULL) = (${t.status} NOT IN ('POSTED', 'REVERSED'))`)
  ]
);

/** A line of a bank entry: the account (other receipts; charges and interest use the settings), net, tax code and VAT. */
export const bankEntryLines = pgTable(
  'bank_entry_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    entryId: uuid('entry_id')
      .notNull()
      .references(() => bankEntries.id),
    lineNo: integer('line_no').notNull(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => glAccounts.id),
    description: text('description').notNull(),
    netAmount: money('net_amount').notNull(),
    taxCodeId: uuid('tax_code_id').references(() => taxCodes.id),
    vatRate: numeric('vat_rate', { precision: 7, scale: 4 }).notNull().default('0'),
    vatAmount: money('vat_amount').notNull(),
    createdAt: createdAt()
  },
  t => [uniqueIndex('bank_entry_lines_entry_line_uq').on(t.entryId, t.lineNo), check('bank_entry_lines_amount_ck', sql`${t.netAmount} > 0 AND ${t.vatAmount} >= 0`)]
);

// ---------- Petty cash (plan T-19e, ADR 0008 section 25, defaults D-168 to D-177) ----------

export const pettyCashFundStatus = pgEnum('petty_cash_fund_status', ['ACTIVE', 'CLOSED']);
export const pettyCashVoucherStatus = pgEnum('petty_cash_voucher_status', ['DRAFT', 'SUBMITTED', 'POSTED', 'REVERSED', 'CANCELLED']);
export const pettyCashCountStatus = pgEnum('petty_cash_count_status', ['RECORDED', 'SIGNED', 'CANCELLED']);

/** A petty cash fund (D-168, D-169): one CASH account, one custodian, an imprest amount and a per-voucher limit. */
export const pettyCashFunds = pgTable(
  'petty_cash_funds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id),
    custodianId: uuid('custodian_id')
      .notNull()
      .references(() => users.id),
    custodianLabel: text('custodian_label').notNull(),
    imprestAmount: money('imprest_amount').notNull(),
    voucherLimit: money('voucher_limit').notNull(),
    status: pettyCashFundStatus('status').notNull().default('ACTIVE'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedByLabel: text('updated_by_label'),
    updatedAt: timestamp('updated_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    reason: text('reason'),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('petty_cash_funds_company_code_uq').on(t.companyId, t.code),
    // A cash account carries at most one fund (D-168).
    uniqueIndex('petty_cash_funds_account_uq').on(t.bankAccountId),
    check('petty_cash_funds_amounts_ck', sql`${t.imprestAmount} > 0 AND ${t.voucherLimit} > 0 AND ${t.voucherLimit} <= ${t.imprestAmount}`)
  ]
);

/** A petty cash voucher (D-170): entered by the custodian, posted once by someone else (TR-PC-1) with a PCV number. */
export const pettyCashVouchers = pgTable(
  'petty_cash_vouchers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    fundId: uuid('fund_id')
      .notNull()
      .references(() => pettyCashFunds.id),
    number: text('number'),
    voucherDate: date('voucher_date').notNull(),
    payee: text('payee').notNull(),
    receiptReference: text('receipt_reference').notNull().default(''),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    netAmount: money('net_amount').notNull(),
    vatAmount: money('vat_amount').notNull(),
    amount: money('amount').notNull(),
    status: pettyCashVoucherStatus('status').notNull().default('DRAFT'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    journalId: uuid('journal_id').references(() => journalEntries.id),
    reversalJournalId: uuid('reversal_journal_id').references(() => journalEntries.id),
    replenishmentTransferId: uuid('replenishment_transfer_id').references(() => bankTransfers.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    postedBy: uuid('posted_by').references(() => users.id),
    postedByLabel: text('posted_by_label'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    reason: text('reason'),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('petty_cash_vouchers_company_number_uq').on(t.companyId, t.number),
    index('petty_cash_vouchers_fund_status_idx').on(t.fundId, t.status),
    check('petty_cash_vouchers_amount_ck', sql`${t.amount} > 0 AND ${t.netAmount} > 0 AND ${t.vatAmount} >= 0 AND ${t.amount} = ${t.netAmount} + ${t.vatAmount}`),
    check('petty_cash_vouchers_number_ck', sql`(${t.number} IS NULL) = (${t.status} NOT IN ('POSTED', 'REVERSED'))`)
  ]
);

/** A line of a voucher: expense account, description, net, tax code, VAT and an optional cost centre. Insert-only. */
export const pettyCashVoucherLines = pgTable(
  'petty_cash_voucher_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    voucherId: uuid('voucher_id')
      .notNull()
      .references(() => pettyCashVouchers.id),
    lineNo: integer('line_no').notNull(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => glAccounts.id),
    description: text('description').notNull(),
    netAmount: money('net_amount').notNull(),
    taxCodeId: uuid('tax_code_id')
      .notNull()
      .references(() => taxCodes.id),
    vatRate: numeric('vat_rate', { precision: 7, scale: 4 }).notNull().default('0'),
    vatAmount: money('vat_amount').notNull(),
    costCenter: text('cost_center'),
    createdAt: createdAt()
  },
  t => [uniqueIndex('petty_cash_voucher_lines_voucher_line_uq').on(t.voucherId, t.lineNo), check('petty_cash_voucher_lines_amount_ck', sql`${t.netAmount} > 0 AND ${t.vatAmount} >= 0`)]
);

/** A cash count (D-173): recorded by the custodian, signed off by someone else; a difference posts on sign-off (TR-PC-3, PCD). */
export const pettyCashCounts = pgTable(
  'petty_cash_counts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    fundId: uuid('fund_id')
      .notNull()
      .references(() => pettyCashFunds.id),
    number: text('number'),
    countDate: date('count_date').notNull(),
    countedAmount: money('counted_amount').notNull(),
    expectedAmount: money('expected_amount').notNull(),
    difference: money('difference').notNull(),
    note: text('note').notNull().default(''),
    status: pettyCashCountStatus('status').notNull().default('RECORDED'),
    countedBy: uuid('counted_by')
      .notNull()
      .references(() => users.id),
    countedByLabel: text('counted_by_label').notNull(),
    signedBy: uuid('signed_by').references(() => users.id),
    signedByLabel: text('signed_by_label'),
    signedAt: timestamp('signed_at', { withTimezone: true }),
    journalId: uuid('journal_id').references(() => journalEntries.id),
    reason: text('reason'),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('petty_cash_counts_company_number_uq').on(t.companyId, t.number),
    index('petty_cash_counts_fund_idx').on(t.fundId, t.countDate),
    check('petty_cash_counts_amount_ck', sql`${t.countedAmount} >= 0 AND ${t.difference} = ${t.countedAmount} - ${t.expectedAmount}`)
  ]
);


// ---------- post-dated cheques received (plan T-19f, defaults D-178 to D-187) ----------

export const receivedChequeStatus = pgEnum('received_cheque_status', ['HELD', 'DEPOSITED', 'CLEARED', 'BOUNCED', 'RETURNED', 'CANCELLED']);

/**
 * The register of cheques received from customers (D-178): kept off the ledger until deposited; a deposit creates one draft customer
 * receipt (D-179); cleared (D-180), bounced (D-181, D-182), returned or cancelled (D-183). OMR only (D-187).
 */
export const receivedCheques = pgTable(
  'received_cheques',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    number: text('number').notNull(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    drawerBank: text('drawer_bank').notNull(),
    chequeNumber: text('cheque_number').notNull(),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    amount: money('amount').notNull(),
    chequeDate: date('cheque_date').notNull(),
    receivedDate: date('received_date').notNull(),
    notes: text('notes').notNull().default(''),
    status: receivedChequeStatus('status').notNull().default('HELD'),
    depositBankAccountId: uuid('deposit_bank_account_id').references(() => bankAccounts.id),
    receiptId: uuid('receipt_id').references(() => customerReceipts.id),
    replacedById: uuid('replaced_by_id').references((): AnyPgColumn => receivedCheques.id),
    bounceDate: date('bounce_date'),
    reason: text('reason'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    depositedBy: uuid('deposited_by').references(() => users.id),
    depositedByLabel: text('deposited_by_label'),
    depositedAt: timestamp('deposited_at', { withTimezone: true }),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedByLabel: text('decided_by_label'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('received_cheques_company_number_uq').on(t.companyId, t.number),
    uniqueIndex('received_cheques_receipt_uq').on(t.receiptId),
    uniqueIndex('received_cheques_cheque_uq').on(t.companyId, t.drawerBank, t.chequeNumber).where(sql`${t.status} <> 'CANCELLED'`),
    index('received_cheques_customer_idx').on(t.customerId, t.status),
    check('received_cheques_amount_ck', sql`${t.amount} > 0`),
    check('received_cheques_text_ck', sql`length(trim(${t.drawerBank})) > 0 AND length(trim(${t.chequeNumber})) > 0`)
  ]
);

// ---------- T-19g: bank facilities, guarantees and letters of credit (records only, D-188 to D-197) ----------

export const facilityType = pgEnum('facility_type', ['OVERDRAFT', 'GUARANTEE_LINE', 'LC_LINE', 'SHORT_TERM_LOAN', 'REVOLVING']);
export const facilityStatus = pgEnum('facility_status', ['ACTIVE', 'CLOSED']);
export const instrumentKind = pgEnum('instrument_kind', ['GUARANTEE', 'LC']);
export const guaranteeType = pgEnum('guarantee_type', ['BID', 'PERFORMANCE', 'ADVANCE_PAYMENT', 'RETENTION', 'FINANCIAL', 'OTHER']);
export const instrumentStatus = pgEnum('instrument_status', ['DRAFT', 'SUBMITTED', 'APPROVED', 'ISSUED', 'RELEASED', 'EXPIRED', 'CLAIMED', 'CLOSED', 'CANCELLED']);
export const lcDrawingStatus = pgEnum('lc_drawing_status', ['ACCEPTED', 'SETTLED', 'CANCELLED']);

/** A credit line the company holds with one of its banks (D-189). Off the ledger: utilisation is computed on request (D-190). */
export const bankFacilities = pgTable(
  'bank_facilities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    bankId: uuid('bank_id')
      .notNull()
      .references(() => banks.id),
    facilityType: facilityType('facility_type').notNull(),
    bankReference: text('bank_reference').notNull().default(''),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    limitAmount: money('limit_amount').notNull(),
    startDate: date('start_date').notNull(),
    expiryDate: date('expiry_date').notNull(),
    marginPercent: numeric('margin_percent', { precision: 7, scale: 4 }),
    ratePercent: numeric('rate_percent', { precision: 7, scale: 4 }),
    collateral: text('collateral').notNull().default(''),
    bankAccountId: uuid('bank_account_id').references(() => bankAccounts.id),
    status: facilityStatus('status').notNull().default('ACTIVE'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedByLabel: text('updated_by_label'),
    updatedAt: timestamp('updated_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    reason: text('reason'),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('bank_facilities_company_code_uq').on(t.companyId, t.code),
    check('bank_facilities_limit_ck', sql`${t.limitAmount} > 0`),
    check('bank_facilities_dates_ck', sql`${t.expiryDate} > ${t.startDate}`),
    check('bank_facilities_percent_ck', sql`(${t.marginPercent} IS NULL OR ${t.marginPercent} BETWEEN 0 AND 100) AND (${t.ratePercent} IS NULL OR ${t.ratePercent} BETWEEN 0 AND 100)`),
    check('bank_facilities_account_ck', sql`${t.bankAccountId} IS NULL OR ${t.facilityType} = 'OVERDRAFT'`)
  ]
);

/** Utilisation of a loan or revolving line as advised by the bank (D-190): insert-only, the latest note counts. */
export const facilityUtilisationNotes = pgTable(
  'facility_utilisation_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    facilityId: uuid('facility_id')
      .notNull()
      .references(() => bankFacilities.id),
    asOfDate: date('as_of_date').notNull(),
    amount: money('amount').notNull(),
    note: text('note').notNull().default(''),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    createdAt: createdAt()
  },
  t => [index('facility_utilisation_notes_facility_idx').on(t.facilityId, t.asOfDate), check('facility_utilisation_notes_amount_ck', sql`${t.amount} >= 0`)]
);

/**
 * A bank guarantee given by the company or an import letter of credit (D-191, D-193): entered, approved once within limit and
 * headroom by someone else, then issued (opened) with the bank's reference; ended by release, expiry, claim, closure or cancellation.
 * An amendment (new amount or expiry) waits in the amend_* columns for its own approval (D-192).
 */
export const bankInstruments = pgTable(
  'bank_instruments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    kind: instrumentKind('kind').notNull(),
    number: text('number'),
    facilityId: uuid('facility_id')
      .notNull()
      .references(() => bankFacilities.id),
    guaranteeType: guaranteeType('guarantee_type'),
    beneficiary: text('beneficiary').notNull(),
    customerId: uuid('customer_id').references(() => customers.id),
    supplierId: uuid('supplier_id').references(() => suppliers.id),
    purchaseOrderId: uuid('purchase_order_id').references(() => purchaseOrders.id),
    purpose: text('purpose').notNull().default(''),
    currency: char('currency', { length: 3 }).notNull().references(() => currencies.code),
    amount: money('amount').notNull(),
    tolerancePercent: numeric('tolerance_percent', { precision: 5, scale: 2 }).notNull().default('0'),
    issueDate: date('issue_date').notNull(),
    expiryDate: date('expiry_date').notNull(),
    claimExpiryDate: date('claim_expiry_date'),
    latestShipmentDate: date('latest_shipment_date'),
    incoterm: text('incoterm').notNull().default(''),
    port: text('port').notNull().default(''),
    bankReference: text('bank_reference'),
    status: instrumentStatus('status').notNull().default('DRAFT'),
    approvalRequestId: uuid('approval_request_id').references(() => approvalRequests.id),
    amendAmount: money('amend_amount'),
    amendExpiryDate: date('amend_expiry_date'),
    amendReason: text('amend_reason'),
    amendRequestId: uuid('amend_request_id').references(() => approvalRequests.id),
    amendedAt: timestamp('amended_at', { withTimezone: true }),
    claimAmount: money('claim_amount'),
    endDate: date('end_date'),
    reason: text('reason'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedByLabel: text('approved_by_label'),
    issuedBy: uuid('issued_by').references(() => users.id),
    issuedByLabel: text('issued_by_label'),
    issuedAt: timestamp('issued_at', { withTimezone: true }),
    endedBy: uuid('ended_by').references(() => users.id),
    endedByLabel: text('ended_by_label'),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    createdAt: createdAt()
  },
  t => [
    uniqueIndex('bank_instruments_company_number_uq').on(t.companyId, t.kind, t.number),
    index('bank_instruments_facility_idx').on(t.facilityId, t.status),
    check('bank_instruments_amount_ck', sql`${t.amount} > 0 AND (${t.amendAmount} IS NULL OR ${t.amendAmount} > 0)`),
    check('bank_instruments_dates_ck', sql`${t.expiryDate} > ${t.issueDate} AND (${t.claimExpiryDate} IS NULL OR ${t.claimExpiryDate} >= ${t.expiryDate})`),
    check('bank_instruments_tolerance_ck', sql`${t.tolerancePercent} BETWEEN 0 AND 10`),
    check(
      'bank_instruments_kind_ck',
      sql`(${t.kind} = 'GUARANTEE' AND ${t.guaranteeType} IS NOT NULL AND ${t.supplierId} IS NULL AND ${t.purchaseOrderId} IS NULL AND ${t.latestShipmentDate} IS NULL AND ${t.tolerancePercent} = 0)
        OR (${t.kind} = 'LC' AND ${t.guaranteeType} IS NULL AND ${t.supplierId} IS NOT NULL AND ${t.customerId} IS NULL AND ${t.claimExpiryDate} IS NULL AND ${t.claimAmount} IS NULL)`
    ),
    check('bank_instruments_text_ck', sql`length(trim(${t.beneficiary})) > 0`)
  ]
);

/** A presentation of documents under an opened letter of credit (D-194). Recorded only: the supplier is still paid by a supplier payment. */
export const lcDrawings = pgTable(
  'lc_drawings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    instrumentId: uuid('instrument_id')
      .notNull()
      .references(() => bankInstruments.id),
    drawingDate: date('drawing_date').notNull(),
    amount: money('amount').notNull(),
    reference: text('reference').notNull().default(''),
    supplierInvoiceId: uuid('supplier_invoice_id').references(() => supplierInvoices.id),
    status: lcDrawingStatus('status').notNull().default('ACCEPTED'),
    settledDate: date('settled_date'),
    reason: text('reason'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdByLabel: text('created_by_label').notNull(),
    settledBy: uuid('settled_by').references(() => users.id),
    settledByLabel: text('settled_by_label'),
    createdAt: createdAt()
  },
  t => [index('lc_drawings_instrument_idx').on(t.instrumentId, t.status), check('lc_drawings_amount_ck', sql`${t.amount} > 0`)]
);

/**
 * A branch of a company (T-13e, slice 1): code, name, contact text and a status. Branches are never deleted, only set INACTIVE.
 * A branch belongs to exactly one company (assumption A-1, to confirm with the owner).
 */
export const branches = pgTable(
  'branches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    manager: text('manager').notNull().default(''),
    address: text('address').notNull().default(''),
    phone: text('phone').notNull().default(''),
    email: text('email').notNull().default(''),
    isTaxBranch: boolean('is_tax_branch').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  t => [uniqueIndex('branches_company_code_uq').on(t.companyId, t.code), check('branches_name_ck', sql`length(trim(${t.name})) > 0 AND length(trim(${t.code})) > 0`)]
);
