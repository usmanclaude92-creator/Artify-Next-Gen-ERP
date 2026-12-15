import { sql } from 'drizzle-orm';
import {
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
export const journalType = pgEnum('journal_type', ['GENERAL', 'AP_INVOICE', 'AR_INVOICE', 'PAYMENT', 'RECEIPT', 'DEPRECIATION', 'ACCRUAL', 'FX_REVALUATION', 'YEAR_END']);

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
