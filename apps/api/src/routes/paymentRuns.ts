import { z } from 'zod';
import type { Database } from '../db/connect.ts';
import { paymentRunStatus } from '../db/schema.ts';
import { defineRoute } from '../route.ts';
import { addChequeBook, listChequeBooks, listCheques, voidLeaf } from '../treasury/cheques.ts';
import { canDoTreasury, treasuryCompany } from '../treasury/common.ts';
import { buildRun, cancelRun, decideRun, getRunDto, listRuns, paymentFile, previewRun, releaseRun, removeRunPayment, submitRun, withdrawRun } from '../treasury/paymentRuns.ts';
import { addSupplierBankAccount, listSupplierBankAccounts, updateSupplierBankAccount, verifySupplierBankAccount } from '../treasury/supplierBanks.ts';
import { idParams, isoDate } from './finance.ts';

// Plan T-19c (docs/adr/0008-t19-banking-treasury-plan.md section 21, defaults D-148 to D-157): payment runs, supplier bank details,
// cheque books, the cheque register and payment files. Reading needs `view` in treasury; each change its own action (D-156).

const TAG = 'Banking and treasury';
const method = z.enum(['TRANSFER', 'CHEQUE']);
const reasonBody = z.object({ reason: z.string().trim().min(3).max(500) });
const noteBody = z.object({ note: z.string().trim().max(500).optional() });
const text = (max: number) => z.string().trim().max(max);

const runPaymentSchema = z.object({
  id: z.uuid(),
  number: z.string().nullable(),
  supplierId: z.uuid(),
  supplierName: z.string(),
  supplierCode: z.string(),
  amount: z.string(),
  status: z.string(),
  method,
  supplierBankAccount: z.object({ bankName: z.string(), beneficiaryName: z.string(), accountMasked: z.string(), verified: z.boolean() }).nullable(),
  chequeNumber: z.string().nullable(),
  lineCount: z.number()
});
const runSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  bankAccountId: z.uuid(),
  bankAccountCode: z.string(),
  bankAccountName: z.string(),
  paymentDate: isoDate,
  payBy: isoDate,
  method,
  currency: z.string(),
  status: z.enum(paymentRunStatus.enumValues),
  total: z.string(),
  paymentCount: z.number(),
  createdBy: z.uuid(),
  createdByLabel: z.string(),
  approvedByLabel: z.string().nullable(),
  approvedTotal: z.string().nullable(),
  releasedByLabel: z.string().nullable(),
  releasedAt: z.string().nullable(),
  cancelReason: z.string().nullable(),
  createdAt: z.string(),
  payments: z.array(runPaymentSchema),
  files: z.array(
    z.object({ sequence: z.number(), format: z.enum(['PAIN001', 'CSV']), fileHash: z.string(), paymentCount: z.number(), total: z.string(), isDuplicate: z.boolean(), reason: z.string().nullable(), generatedByLabel: z.string(), createdAt: z.string() })
  )
});
const exclusionSchema = z.object({ supplierId: z.uuid(), supplierName: z.string(), reason: z.string(), message: z.string() });
const runInput = z.object({ bankAccountId: z.uuid(), paymentDate: isoDate, payBy: isoDate, method, supplierIds: z.array(z.uuid()).max(500).optional(), notes: text(1000).optional() });

const supplierBankSchema = z.object({
  id: z.uuid(),
  supplierId: z.uuid(),
  bankName: z.string(),
  swiftCode: z.string(),
  accountNumberMasked: z.string(),
  ibanMasked: z.string(),
  currency: z.string(),
  beneficiaryName: z.string(),
  isActive: z.boolean(),
  verified: z.boolean(),
  createdByLabel: z.string(),
  updatedBy: z.uuid().nullable(),
  updatedByLabel: z.string(),
  updatedAt: z.string(),
  verifiedByLabel: z.string().nullable(),
  verifiedAt: z.string().nullable()
});
const bankDetails = z.object({
  bankName: text(120).min(1),
  swiftCode: text(11),
  accountNumber: text(40).default(''),
  iban: text(40).default(''),
  currency: z.string().trim().length(3),
  beneficiaryName: text(140).min(1)
});

const chequeBookSchema = z.object({
  id: z.uuid(),
  bankAccountId: z.uuid(),
  firstNumber: z.string(),
  lastNumber: z.string(),
  nextNumber: z.string().nullable(),
  leavesLeft: z.number(),
  status: z.enum(['ACTIVE', 'EXHAUSTED']),
  createdByLabel: z.string(),
  createdAt: z.string()
});
const chequeSchema = z.object({
  id: z.uuid(),
  bankAccountId: z.uuid(),
  chequeBookId: z.uuid(),
  number: z.string(),
  paymentId: z.uuid().nullable(),
  paymentNumber: z.string().nullable(),
  payee: z.string(),
  amount: z.string().nullable(),
  date: isoDate,
  status: z.enum(['ISSUED', 'VOID', 'POST_DATED']),
  presented: z.boolean(),
  voidReason: z.string().nullable(),
  createdByLabel: z.string(),
  voidedByLabel: z.string().nullable()
});

export const paymentRunRoutes = (_db: Database) => [
  // ---------- payment runs (D-148 to D-150) ----------
  defineRoute({
    method: 'get',
    url: '/v1/payables/payment-runs',
    tag: TAG,
    summary: 'Payment runs of the active company, newest first',
    auth: 'user',
    query: z.object({ status: z.enum(paymentRunStatus.enumValues).optional() }),
    success: { status: 200, schema: z.object({ data: z.array(runSchema) }) },
    handler: async ({ session, db, query }) => ({ data: await listRuns(db, treasuryCompany(session, 'view'), query) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/payables/payment-runs/preview',
    tag: TAG,
    summary: 'What a run would pay and leave out, from the payment proposal as at the pay-by date (nothing is created)',
    auth: 'user',
    query: z.object({ payBy: isoDate, method, supplierIds: z.string().optional() }),
    success: {
      status: 200,
      schema: z.object({
        currency: z.string(),
        payBy: isoDate,
        method,
        total: z.string(),
        included: z.array(z.object({ supplierId: z.uuid(), supplierName: z.string(), amount: z.string(), lines: z.array(z.object({ openItemId: z.uuid(), amount: z.string() })), supplierBankAccountId: z.uuid().nullable() })),
        excluded: z.array(exclusionSchema),
        held: z.array(z.object({ supplierName: z.string(), documentNumber: z.string(), amount: z.string() }))
      })
    },
    handler: async ({ session, db, query }) =>
      previewRun(db, treasuryCompany(session, 'view'), { payBy: query.payBy, method: query.method, supplierIds: query.supplierIds ? query.supplierIds.split(',').filter(Boolean) : undefined })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/payables/payment-runs/:id',
    tag: TAG,
    summary: 'A payment run with its payments and downloaded files',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: runSchema },
    handler: async ({ session, db, params }) => getRunDto(db, treasuryCompany(session, 'view'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/payment-runs',
    tag: TAG,
    summary: 'Build a draft run from the payment proposal: one draft payment per picked supplier (D-148)',
    auth: 'user',
    idempotent: true,
    body: runInput,
    success: { status: 201, schema: z.object({ run: runSchema, excluded: z.array(exclusionSchema) }) },
    handler: async ({ session, db, body }) => buildRun(db, session, treasuryCompany(session, 'payment.enter'), body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/payment-runs/:id/submit',
    tag: TAG,
    summary: 'Send the run for approval (its creator)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: runSchema },
    handler: async ({ session, db, params }) => submitRun(db, session, treasuryCompany(session, 'payment.enter'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/payment-runs/:id/withdraw',
    tag: TAG,
    summary: 'Take a submitted run back to draft before it is decided (its creator)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: runSchema },
    handler: async ({ session, db, params }) => withdrawRun(db, session, treasuryCompany(session, 'payment.enter'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/payment-runs/:id/approve',
    tag: TAG,
    summary: 'Approve the whole run: not its creator, within your limit on the total and on each payment (D-149)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: noteBody,
    success: { status: 200, schema: runSchema },
    handler: async ({ session, db, params, body }) => decideRun(db, session, treasuryCompany(session, 'payment.approve'), params.id, true, body.note)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/payment-runs/:id/reject',
    tag: TAG,
    summary: 'Reject the run back to draft',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: noteBody,
    success: { status: 200, schema: runSchema },
    handler: async ({ session, db, params, body }) => decideRun(db, session, treasuryCompany(session, 'payment.approve'), params.id, false, body.note)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/payment-runs/:id/release',
    tag: TAG,
    summary: 'Release the approved run: a signatory who neither built nor approved it, within the signing limit on the total (D-149)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: runSchema },
    handler: async ({ session, db, params }) => releaseRun(db, session, treasuryCompany(session, 'payment.release'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/payment-runs/:id/payments/:paymentId/remove',
    tag: TAG,
    summary: 'Take one payment out of a run not yet released; an approved run then needs approval again (D-150)',
    auth: 'user',
    idempotent: true,
    params: z.object({ id: z.uuid(), paymentId: z.uuid() }),
    body: reasonBody,
    success: { status: 200, schema: runSchema },
    handler: async ({ session, db, params, body }) =>
      removeRunPayment(db, session, treasuryCompany(session, 'payment.enter'), params.id, params.paymentId, body.reason, canDoTreasury(session, 'payment.approve'))
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/payment-runs/:id/cancel',
    tag: TAG,
    summary: 'Cancel a run not yet released, with its payments (its creator or a payment approver)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: runSchema },
    handler: async ({ session, db, params, body }) => cancelRun(db, session, treasuryCompany(session, 'view'), params.id, body.reason, canDoTreasury(session, 'payment.approve'))
  }),
  // Not idempotent on purpose: a replay would keep the file, with full account numbers, in the idempotency store (D-154).
  defineRoute({
    method: 'post',
    url: '/v1/payables/payment-runs/:id/file',
    tag: TAG,
    summary: 'Build the payment file of a released transfer run for download (pain.001 or CSV); a repeat needs a reason (D-154)',
    auth: 'user',
    params: idParams,
    body: z.object({ format: z.enum(['PAIN001', 'CSV']), reason: text(500).optional() }),
    success: { status: 200, schema: z.object({ fileName: z.string(), mediaType: z.string(), content: z.string(), fileHash: z.string(), duplicate: z.boolean() }) },
    handler: async ({ session, db, params, body }) => paymentFile(db, session, treasuryCompany(session, 'payment.file'), params.id, body.format, body.reason)
  }),

  // ---------- supplier bank details (D-153) ----------
  defineRoute({
    method: 'get',
    url: '/v1/supplier-bank-accounts',
    tag: TAG,
    summary: 'Supplier bank details of the active company (numbers masked)',
    auth: 'user',
    query: z.object({ supplierId: z.uuid().optional() }),
    success: { status: 200, schema: z.object({ data: z.array(supplierBankSchema) }) },
    handler: async ({ session, db, query }) => ({ data: await listSupplierBankAccounts(db, treasuryCompany(session, 'view'), query.supplierId) })
  }),
  defineRoute({
    method: 'post',
    url: '/v1/suppliers/:id/bank-accounts',
    tag: TAG,
    summary: 'Enter bank details for a supplier; they are unverified until someone else verifies them',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: bankDetails,
    success: { status: 201, schema: supplierBankSchema },
    handler: async ({ session, db, params, body }) => addSupplierBankAccount(db, session, treasuryCompany(session, 'supplier.bank'), params.id, body)
  }),
  defineRoute({
    method: 'patch',
    url: '/v1/supplier-bank-accounts/:id',
    tag: TAG,
    summary: 'Change supplier bank details (they become unverified) or deactivate them',
    auth: 'user',
    params: idParams,
    body: bankDetails.partial().extend({ accountNumber: text(40).optional(), iban: text(40).optional(), isActive: z.boolean().optional() }),
    success: { status: 200, schema: supplierBankSchema },
    handler: async ({ session, db, params, body }) => updateSupplierBankAccount(db, session, treasuryCompany(session, 'supplier.bank'), params.id, body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/supplier-bank-accounts/:id/verify',
    tag: TAG,
    summary: 'Verify supplier bank details: not the person who entered or last changed them (D-153)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: supplierBankSchema },
    handler: async ({ session, db, params }) => verifySupplierBankAccount(db, session, treasuryCompany(session, 'supplier.bank.verify'), params.id)
  }),

  // ---------- cheque books and the register (D-152) ----------
  defineRoute({
    method: 'get',
    url: '/v1/bank-accounts/:id/cheque-books',
    tag: TAG,
    summary: 'Cheque books of a bank account',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: z.object({ data: z.array(chequeBookSchema) }) },
    handler: async ({ session, db, params }) => ({ data: await listChequeBooks(db, treasuryCompany(session, 'view'), params.id) })
  }),
  defineRoute({
    method: 'post',
    url: '/v1/bank-accounts/:id/cheque-books',
    tag: TAG,
    summary: 'Record a cheque book (number range) for a bank account; one active book per account',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: z.object({ firstNumber: z.number().int().min(1).max(99999999), lastNumber: z.number().int().min(1).max(99999999) }),
    success: { status: 201, schema: chequeBookSchema },
    handler: async ({ session, db, params, body }) => addChequeBook(db, session, treasuryCompany(session, 'bank.manage'), params.id, body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/cheque-books/:id/void-leaf',
    tag: TAG,
    summary: 'Record the next leaf of a cheque book as spoiled (void with a reason; the number is never used)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: chequeBookSchema },
    handler: async ({ session, db, params, body }) => voidLeaf(db, session, treasuryCompany(session, 'bank.manage'), params.id, body.reason)
  }),
  defineRoute({
    method: 'get',
    url: '/v1/cheques',
    tag: TAG,
    summary: 'The cheque register, newest number first; presented once the payment is matched on a statement',
    auth: 'user',
    query: z.object({ bankAccountId: z.uuid().optional(), status: z.enum(['ISSUED', 'VOID', 'POST_DATED']).optional() }),
    success: { status: 200, schema: z.object({ data: z.array(chequeSchema) }) },
    handler: async ({ session, db, query }) => ({ data: await listCheques(db, treasuryCompany(session, 'view'), query) })
  })
];
