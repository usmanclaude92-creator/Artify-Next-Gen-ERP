import { z } from 'zod';
import { STATEMENT_MAX_BYTES } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { defineRoute } from '../route.ts';
import { treasuryCompany } from '../treasury/common.ts';
import {
  autoMatchStatement,
  createManualMatch,
  getReconciliation,
  getStatement,
  getStatementFormat,
  importStatement,
  listReconciliations,
  listStatements,
  prepareReconciliation,
  putStatementFormat,
  rejectReconciliation,
  signOffReconciliation,
  submitReconciliation,
  undoMatch,
  unmatched
} from '../treasury/statements.ts';
import { idParams, isoDate } from './finance.ts';

// Plan T-19b (docs/adr/0008-t19-banking-treasury-plan.md section 19, defaults D-139 to D-147): bank statement formats and imports,
// matching and reconciliation. Reading needs `view` in treasury; importing `statement.import`; matching and preparing
// `bank.reconcile`; signing off or rejecting `bank.signoff` (never by the preparer).

const TAG = 'Bank statements and reconciliation';
const money = z.string().regex(/^-?\d{1,15}(\.\d{1,3})?$/, 'Use an amount with at most 3 decimals, for example 1000.000');
const column = z.number().int().min(1).max(50);
const reasonBody = z.object({ reason: z.string().trim().min(3).max(500) });
const accountQuery = z.object({ bankAccountId: z.uuid().optional() });

const formatSchema = z.object({
  delimiter: z.enum([',', ';']),
  hasHeader: z.boolean(),
  dateFormat: z.enum(['YYYY-MM-DD', 'DD/MM/YYYY']),
  dateColumn: column,
  valueDateColumn: column.nullable().optional(),
  amountColumn: column.nullable().optional(),
  debitColumn: column.nullable().optional(),
  creditColumn: column.nullable().optional(),
  referenceColumn: column.nullable().optional(),
  counterpartyColumn: column.nullable().optional(),
  descriptionColumn: column.nullable().optional()
});
const reconciliationSchema = z.object({
  id: z.uuid(),
  bankAccountId: z.uuid(),
  statementId: z.uuid(),
  statementDate: isoDate,
  bookBalance: z.string(),
  bankBalance: z.string(),
  bankOnlyTotal: z.string(),
  bookOnlyTotal: z.string(),
  difference: z.string(),
  status: z.enum(['DRAFT', 'SUBMITTED', 'SIGNED']),
  preparedBy: z.uuid().nullable(),
  preparedByLabel: z.string(),
  submittedAt: z.string().nullable(),
  signedByLabel: z.string().nullable(),
  signedAt: z.string().nullable()
});
const statementSchema = z.object({
  id: z.uuid(),
  bankAccountId: z.uuid(),
  statementNo: z.string(),
  fromDate: isoDate,
  statementDate: isoDate,
  currency: z.string(),
  openingBalance: z.string(),
  closingBalance: z.string(),
  format: z.enum(['CSV', 'MT940']),
  lineCount: z.number(),
  importedByLabel: z.string(),
  importedAt: z.string()
});
const statementLineSchema = z.object({ id: z.uuid(), lineNo: z.number(), bookingDate: isoDate, valueDate: isoDate, amount: z.string(), reference: z.string(), counterparty: z.string(), description: z.string(), matchId: z.uuid().nullable(), matchRule: z.enum(['R1', 'R2', 'MANUAL']).nullable() });
const openStatementLineSchema = z.object({ id: z.uuid(), statementId: z.uuid(), bookingDate: isoDate, valueDate: isoDate, amount: z.string(), reference: z.string(), counterparty: z.string(), description: z.string() });
const bookLineSchema = z.object({ id: z.uuid(), date: isoDate, amount: z.string(), journalId: z.uuid(), journalNumber: z.string(), voucherType: z.string(), reference: z.string(), narration: z.string() });
const matchSchema = z.object({ id: z.uuid(), bankAccountId: z.uuid(), rule: z.enum(['R1', 'R2', 'MANUAL']), isActive: z.boolean(), createdByLabel: z.string(), undoneByLabel: z.string().nullable(), statementLineIds: z.array(z.uuid()), journalLineIds: z.array(z.uuid()), amount: z.string() });
const figuresSchema = z.object({ bookBalance: z.string(), bankBalance: z.string(), bankOnly: z.string(), bookOnly: z.string(), difference: z.string() });

export const bankStatementRoutes = (_db: Database) => [
  defineRoute({
    method: 'get',
    url: '/v1/bank-accounts/:id/statement-format',
    tag: TAG,
    summary: 'The CSV column mapping of a bank account (null until set up)',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: z.object({ format: formatSchema.extend({ updatedByLabel: z.string() }).nullable() }) },
    handler: async ({ session, db, params }) => ({ format: await getStatementFormat(db, treasuryCompany(session, 'view'), params.id) })
  }),
  defineRoute({
    method: 'post',
    url: '/v1/bank-accounts/:id/statement-format',
    tag: TAG,
    summary: 'Set the CSV column mapping of a bank account (D-139)',
    auth: 'user',
    params: idParams,
    body: formatSchema,
    success: { status: 200, schema: formatSchema.extend({ updatedByLabel: z.string() }) },
    handler: async ({ session, db, params, body }) => putStatementFormat(db, session, treasuryCompany(session, 'statement.import'), params.id, body)
  }),
  defineRoute({
    method: 'get',
    url: '/v1/bank-accounts/:id/unmatched',
    tag: TAG,
    summary: 'Statement lines and book lines of the account not yet matched (D-144)',
    auth: 'user',
    params: idParams,
    query: z.object({ upTo: isoDate.optional() }),
    success: { status: 200, schema: z.object({ cutoff: isoDate.nullable(), statementLines: z.array(openStatementLineSchema), bookLines: z.array(bookLineSchema) }) },
    handler: async ({ session, db, params, query }) => unmatched(db, treasuryCompany(session, 'view'), params.id, query.upTo)
  }),
  defineRoute({
    method: 'get',
    url: '/v1/bank-statements',
    tag: TAG,
    summary: 'Imported bank statements, newest first, with their reconciliation',
    auth: 'user',
    query: accountQuery,
    success: { status: 200, schema: z.object({ data: z.array(statementSchema.extend({ reconciliation: reconciliationSchema.nullable() })) }) },
    handler: async ({ session, db, query }) => ({ data: await listStatements(db, treasuryCompany(session, 'view'), query.bankAccountId) })
  }),
  defineRoute({
    method: 'post',
    url: '/v1/bank-statements',
    tag: TAG,
    summary: 'Import a statement file (CSV or MT940) as text; checked and stored with its lines (D-139, D-140)',
    auth: 'user',
    idempotent: true,
    body: z.object({
      bankAccountId: z.uuid(),
      format: z.enum(['CSV', 'MT940']),
      content: z.string().min(1).max(STATEMENT_MAX_BYTES),
      statementNo: z.string().trim().max(40).optional(),
      fromDate: isoDate.optional(),
      statementDate: isoDate.optional(),
      openingBalance: money.optional(),
      closingBalance: money.optional()
    }),
    success: { status: 201, schema: statementSchema },
    handler: async ({ session, db, body }) => importStatement(db, session, treasuryCompany(session, 'statement.import'), body)
  }),
  defineRoute({
    method: 'get',
    url: '/v1/bank-statements/:id',
    tag: TAG,
    summary: 'A statement with its lines and how each is matched',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: statementSchema.extend({ reconciliation: reconciliationSchema.nullable(), lines: z.array(statementLineSchema) }) },
    handler: async ({ session, db, params }) => getStatement(db, treasuryCompany(session, 'view'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/bank-statements/:id/auto-match',
    tag: TAG,
    summary: 'Match the statement by rules R1 (document number) and R2 (amount and date, single candidate) (D-142)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: z.object({ matched: z.number(), matches: z.array(matchSchema), leftUnmatched: z.number() }) },
    handler: async ({ session, db, params }) => autoMatchStatement(db, session, treasuryCompany(session, 'bank.reconcile'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/bank-matches',
    tag: TAG,
    summary: 'Match statement lines with book lines by hand; the amounts must sum exactly (D-143)',
    auth: 'user',
    idempotent: true,
    body: z.object({ bankAccountId: z.uuid(), statementLineIds: z.array(z.uuid()).max(200), journalLineIds: z.array(z.uuid()).min(1).max(200) }),
    success: { status: 201, schema: matchSchema },
    handler: async ({ session, db, body }) => createManualMatch(db, session, treasuryCompany(session, 'bank.reconcile'), body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/bank-matches/:id/undo',
    tag: TAG,
    summary: 'Undo a match, unless a signed reconciliation covers it (D-143, D-146)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: matchSchema },
    handler: async ({ session, db, params, body }) => undoMatch(db, session, treasuryCompany(session, 'bank.reconcile'), params.id, body.reason)
  }),
  defineRoute({
    method: 'get',
    url: '/v1/bank-reconciliations',
    tag: TAG,
    summary: 'Bank reconciliations, newest first',
    auth: 'user',
    query: accountQuery,
    success: { status: 200, schema: z.object({ data: z.array(reconciliationSchema) }) },
    handler: async ({ session, db, query }) => ({ data: await listReconciliations(db, treasuryCompany(session, 'view'), query.bankAccountId) })
  }),
  defineRoute({
    method: 'post',
    url: '/v1/bank-reconciliations',
    tag: TAG,
    summary: 'Prepare (or refresh, by its preparer) the reconciliation of a statement (D-145)',
    auth: 'user',
    idempotent: true,
    body: z.object({ statementId: z.uuid() }),
    success: { status: 200, schema: reconciliationSchema },
    handler: async ({ session, db, body }) => prepareReconciliation(db, session, treasuryCompany(session, 'bank.reconcile'), body.statementId)
  }),
  defineRoute({
    method: 'get',
    url: '/v1/bank-reconciliations/:id',
    tag: TAG,
    summary: 'A reconciliation with its reconciling items as they stand now',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: reconciliationSchema.extend({ statementNo: z.string(), current: figuresSchema, bankOnlyLines: z.array(openStatementLineSchema), bookOnlyLines: z.array(bookLineSchema) }) },
    handler: async ({ session, db, params }) => getReconciliation(db, treasuryCompany(session, 'view'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/bank-reconciliations/:id/submit',
    tag: TAG,
    summary: 'Submit a draft with no unexplained difference (its preparer, D-145)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: reconciliationSchema },
    handler: async ({ session, db, params }) => submitReconciliation(db, session, treasuryCompany(session, 'bank.reconcile'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/bank-reconciliations/:id/sign-off',
    tag: TAG,
    summary: 'Sign off a submitted reconciliation; never by its preparer; final (D-146)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: reconciliationSchema },
    handler: async ({ session, db, params }) => signOffReconciliation(db, session, treasuryCompany(session, 'bank.signoff'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/bank-reconciliations/:id/reject',
    tag: TAG,
    summary: 'Send a submitted reconciliation back to its preparer with a reason',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: reconciliationSchema },
    handler: async ({ session, db, params, body }) => rejectReconciliation(db, session, treasuryCompany(session, 'bank.signoff'), params.id, body.reason)
  })
];
