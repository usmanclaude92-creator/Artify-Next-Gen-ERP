import { z } from 'zod';
import type { Database } from '../db/connect.ts';
import { receivedChequeStatus } from '../db/schema.ts';
import { o2cCompany } from '../o2c/common.ts';
import { defineRoute } from '../route.ts';
import { treasuryCompany } from '../treasury/common.ts';
import { issuePostDatedCheque, voidPostDatedCheque } from '../treasury/payments.ts';
import {
  bounceCheque,
  chequesDueList,
  clearCheque,
  closeHeldCheque,
  createReceivedCheque,
  depositAccounts,
  depositCheque,
  getReceivedCheque,
  heldByCustomer,
  listReceivedCheques,
  receivedChequeDto
} from '../treasury/receivedCheques.ts';
import { idParams, isoDate } from './finance.ts';
import { paymentSchema } from './treasury.ts';

// Plan T-19f (docs/adr/0008-t19-banking-treasury-plan.md section 27, defaults D-178 to D-187): post-dated cheques received from
// customers (a register off the ledger, deposited as a customer receipt, cleared, bounced, returned or cancelled; receivables actions)
// and post-dated cheques issued for supplier payments (treasury release rule).

const TAG = 'Banking and treasury';
const positive = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a positive amount with at most 3 decimals');
const text = (max: number) => z.string().trim().max(max);
const reasonBody = z.object({ reason: z.string().trim().min(3).max(500) });

const receivedChequeSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  customerId: z.uuid(),
  customerCode: z.string(),
  customerName: z.string(),
  drawerBank: z.string(),
  chequeNumber: z.string(),
  currency: z.string(),
  amount: z.string(),
  chequeDate: isoDate,
  receivedDate: isoDate,
  notes: z.string(),
  status: z.enum(receivedChequeStatus.enumValues),
  depositBankAccountId: z.uuid().nullable(),
  depositBankAccountCode: z.string().nullable(),
  depositBankAccountName: z.string().nullable(),
  receiptId: z.uuid().nullable(),
  receiptNumber: z.string().nullable(),
  receiptStatus: z.string().nullable(),
  creditedOnStatement: z.boolean(),
  replacedById: z.uuid().nullable(),
  replacedByNumber: z.string().nullable(),
  bounceDate: isoDate.nullable(),
  reason: z.string().nullable(),
  createdByLabel: z.string(),
  depositedByLabel: z.string().nullable(),
  depositedAt: z.string().nullable(),
  decidedByLabel: z.string().nullable(),
  decidedAt: z.string().nullable(),
  createdAt: z.string()
});

const dueSchema = z.object({
  today: isoDate,
  days: z.number(),
  received: z.array(receivedChequeSchema.extend({ overdue: z.boolean() })),
  issued: z.array(z.object({ id: z.uuid(), paymentId: z.uuid().nullable(), number: z.string(), bankAccountCode: z.string(), payee: z.string(), amount: z.string(), chequeDate: isoDate, overdue: z.boolean() }))
});

export function postDatedChequeRoutes(_db: Database) {
  return [
    defineRoute({
      method: 'get',
      url: '/v1/cheques/received',
      tag: TAG,
      summary: 'Cheques received from customers, by cheque date (default D-178)',
      auth: 'user',
      query: z.object({ status: z.enum(receivedChequeStatus.enumValues).optional(), customerId: z.uuid().optional() }),
      success: { status: 200, schema: z.object({ data: z.array(receivedChequeSchema), heldByCustomer: z.array(z.object({ customerId: z.uuid(), customerName: z.string(), count: z.number(), amount: z.string() })), depositAccounts: z.array(z.object({ id: z.uuid(), code: z.string(), name: z.string() })) }) },
      handler: async ({ session, db, query }) => {
        const companyId = o2cCompany(session, 'view');
        return { data: await listReceivedCheques(db, companyId, query), heldByCustomer: await heldByCustomer(db, companyId), depositAccounts: await depositAccounts(db, companyId) };
      }
    }),
    defineRoute({
      method: 'get',
      url: '/v1/cheques/received/due',
      tag: TAG,
      summary: 'Held cheques and post-dated issued cheques due within the window or overdue, computed on request (default D-186)',
      auth: 'user',
      query: z.object({ days: z.coerce.number().int().min(0).max(366).optional() }),
      success: { status: 200, schema: dueSchema },
      handler: async ({ session, db, query }) => chequesDueList(db, o2cCompany(session, 'view'), query.days ?? 7)
    }),
    defineRoute({
      method: 'get',
      url: '/v1/cheques/received/:id',
      tag: TAG,
      summary: 'A received cheque',
      auth: 'user',
      params: idParams,
      success: { status: 200, schema: receivedChequeSchema },
      handler: async ({ session, db, params }) => receivedChequeDto(db, await getReceivedCheque(db, o2cCompany(session, 'view'), params.id))
    }),
    defineRoute({
      method: 'post',
      url: '/v1/cheques/received',
      tag: TAG,
      summary: 'Record a cheque received from a customer: off the ledger until deposited, CHQR number (default D-178)',
      auth: 'user',
      idempotent: true,
      body: z.object({
        customerId: z.uuid(),
        drawerBank: text(100).min(1),
        chequeNumber: text(30).min(1),
        amount: positive,
        chequeDate: isoDate,
        receivedDate: isoDate,
        notes: text(500).optional()
      }),
      success: { status: 201, schema: receivedChequeSchema },
      handler: async ({ session, db, body }) => createReceivedCheque(db, session, o2cCompany(session, 'receipt.enter'), body)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/cheques/received/:id/deposit',
      tag: TAG,
      summary: 'Deposit a held cheque on or after its date into a bank account: creates one draft customer receipt (default D-179)',
      auth: 'user',
      idempotent: true,
      params: idParams,
      body: z.object({ bankAccountId: z.uuid(), depositDate: isoDate.optional() }),
      success: { status: 200, schema: receivedChequeSchema },
      handler: async ({ session, db, params, body }) => depositCheque(db, session, o2cCompany(session, 'receipt.enter'), params.id, body)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/cheques/received/:id/clear',
      tag: TAG,
      summary: 'Mark a deposited cheque cleared once its receipt is posted (default D-180)',
      auth: 'user',
      idempotent: true,
      params: idParams,
      success: { status: 200, schema: receivedChequeSchema },
      handler: async ({ session, db, params }) => clearCheque(db, session, o2cCompany(session, 'receipt.post'), params.id)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/cheques/received/:id/bounce',
      tag: TAG,
      summary: 'Record a bounced cheque: its receipt is cancelled or reversed and the customer put on credit hold (defaults D-181, D-182)',
      auth: 'user',
      idempotent: true,
      params: idParams,
      body: reasonBody,
      success: { status: 200, schema: receivedChequeSchema },
      handler: async ({ session, db, params, body }) => bounceCheque(db, session, o2cCompany(session, 'receipt.post'), params.id, body.reason)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/cheques/received/:id/return',
      tag: TAG,
      summary: 'Return a held cheque to the customer, optionally naming its replacement (default D-183)',
      auth: 'user',
      idempotent: true,
      params: idParams,
      body: reasonBody.extend({ replacedById: z.uuid().optional() }),
      success: { status: 200, schema: receivedChequeSchema },
      handler: async ({ session, db, params, body }) => closeHeldCheque(db, session, o2cCompany(session, 'receipt.enter'), params.id, 'RETURNED', body.reason, body.replacedById)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/cheques/received/:id/cancel',
      tag: TAG,
      summary: 'Cancel a held cheque entered in error (default D-183)',
      auth: 'user',
      idempotent: true,
      params: idParams,
      body: reasonBody,
      success: { status: 200, schema: receivedChequeSchema },
      handler: async ({ session, db, params, body }) => closeHeldCheque(db, session, o2cCompany(session, 'receipt.enter'), params.id, 'CANCELLED', body.reason)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/payables/payments/:id/issue-cheque',
      tag: TAG,
      summary: 'Hand over a post-dated cheque for an approved cheque payment dated after today; nothing posts until release (default D-184)',
      auth: 'user',
      idempotent: true,
      params: idParams,
      success: { status: 200, schema: paymentSchema },
      handler: async ({ session, db, params }) => issuePostDatedCheque(db, session, treasuryCompany(session, 'payment.release'), params.id)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/payables/payments/:id/void-cheque',
      tag: TAG,
      summary: 'Void the post-dated cheque of an approved payment before release; the payment stays approved (default D-185)',
      auth: 'user',
      idempotent: true,
      params: idParams,
      body: reasonBody,
      success: { status: 200, schema: paymentSchema },
      handler: async ({ session, db, params, body }) => voidPostDatedCheque(db, session, treasuryCompany(session, 'payment.release'), params.id, body.reason)
    })
  ];
}
