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
    status: periodStatus('status').notNull().default('OPEN')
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
