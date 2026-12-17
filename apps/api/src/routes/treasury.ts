import { z } from 'zod';
import type { Database } from '../db/connect.ts';
import { supplierPaymentStatus } from '../db/schema.ts';
import { defineRoute } from '../route.ts';
import { addSignatory, closeBankAccount, createBank, createBankAccount, deactivateSignatory, getBankAccountDto, listBankAccounts, listBanks } from '../treasury/banks.ts';
import { canDoTreasury, treasuryCompany } from '../treasury/common.ts';
import { cancelPayment, createPayment, decidePayment, getPaymentDto, listPayments, postPayment, reversePayment, submitPayment, updatePayment } from '../treasury/payments.ts';
import { idParams, isoDate } from './finance.ts';

// Plan T-19a (docs/adr/0008-t19-banking-treasury-plan.md, defaults D-129 to D-138): banks, bank accounts, signatories and supplier
// payments. Reading needs `view` in treasury; each change needs its own treasury action (D-130).

const TAG = 'Banking and treasury';
const money = z.string().regex(/^-?\d{1,15}(\.\d{1,3})?$/, 'Use an amount with at most 3 decimals, for example 1000.000');
const positive = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a positive amount with at most 3 decimals');
const text = (max: number) => z.string().trim().max(max);
const reasonBody = z.object({ reason: z.string().trim().min(3).max(500) });
const noteBody = z.object({ note: z.string().trim().max(500).optional() });

const bankSchema = z.object({ id: z.uuid(), code: z.string(), name: z.string(), swiftCode: z.string(), country: z.string(), isActive: z.boolean(), createdByLabel: z.string() });
const signatorySchema = z.object({ id: z.uuid(), userId: z.uuid(), userName: z.string(), signingLimit: z.string(), validFrom: isoDate, validTo: isoDate.nullable(), isActive: z.boolean(), createdByLabel: z.string() });
const bankAccountSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  kind: z.enum(['BANK', 'CASH']),
  bankId: z.uuid().nullable(),
  bankName: z.string(),
  accountNumberMasked: z.string(),
  ibanMasked: z.string(),
  currency: z.string(),
  glAccountCode: z.string(),
  glAccountName: z.string(),
  status: z.enum(['ACTIVE', 'CLOSED']),
  createdByLabel: z.string(),
  signatories: z.array(signatorySchema)
});
export const paymentSchema = z.object({
  id: z.uuid(),
  number: z.string().nullable(),
  supplierId: z.uuid(),
  supplierName: z.string(),
  supplierCode: z.string(),
  bankAccountId: z.uuid(),
  bankAccountCode: z.string(),
  bankAccountName: z.string(),
  bankGlAccountCode: z.string(),
  paymentDate: isoDate,
  currency: z.string(),
  amount: z.string(),
  foreignCurrency: z.string().nullable(),
  foreignAmount: z.string().nullable(),
  exchangeRate: z.string(),
  reference: z.string(),
  notes: z.string(),
  status: z.enum(supplierPaymentStatus.enumValues),
  approvalRequestId: z.uuid().nullable(),
  journalId: z.uuid().nullable(),
  journalNumber: z.string().nullable(),
  reversalJournalId: z.uuid().nullable(),
  reversalJournalNumber: z.string().nullable(),
  reversalReason: z.string().nullable(),
  runId: z.uuid().nullable(),
  method: z.enum(['TRANSFER', 'CHEQUE', 'CASH']),
  supplierBankAccountId: z.uuid().nullable(),
  supplierBankAccount: z.object({ bankName: z.string(), beneficiaryName: z.string(), accountMasked: z.string(), verified: z.boolean() }).nullable(),
  chequeNumber: z.string().nullable(),
  chequeStatus: z.enum(['ISSUED', 'VOID', 'POST_DATED']).nullable(),
  createdBy: z.uuid(),
  createdByLabel: z.string(),
  approvedByLabel: z.string().nullable(),
  postedByLabel: z.string().nullable(),
  postedAt: z.string().nullable(),
  lines: z.array(
    z.object({
      id: z.uuid(),
      openItemId: z.uuid(),
      documentType: z.enum(['INVOICE', 'CREDIT_NOTE']),
      documentNumber: z.string(),
      supplierInvoiceNo: z.string(),
      dueDate: isoDate,
      itemAmount: z.string(),
      amount: z.string(),
      baseAmount: z.string().nullable(),
      releasedAt: z.string().nullable()
    })
  )
});
const paymentInput = z.object({
  supplierId: z.uuid(),
  bankAccountId: z.uuid(),
  paymentDate: isoDate,
  reference: text(120).optional(),
  notes: text(1000).optional(),
  lines: z.array(z.object({ openItemId: z.uuid(), amount: money })).max(200).optional(),
  method: z.enum(['TRANSFER', 'CHEQUE', 'CASH']).optional(),
  supplierBankAccountId: z.uuid().optional(),
  duplicateReason: text(500).optional()
});
const accountParams = z.object({ id: z.uuid(), signatoryId: z.uuid() });

export const treasuryRoutes = (_db: Database) => [
  // ---------- banks and bank accounts ----------
  defineRoute({
    method: 'get',
    url: '/v1/banks',
    tag: TAG,
    summary: 'Banks of the active company',
    auth: 'user',
    success: { status: 200, schema: z.object({ data: z.array(bankSchema) }) },
    handler: async ({ session, db }) => ({ data: await listBanks(db, treasuryCompany(session, 'view')) })
  }),
  defineRoute({
    method: 'post',
    url: '/v1/banks',
    tag: TAG,
    summary: 'Record a bank the company holds accounts with',
    auth: 'user',
    idempotent: true,
    body: z.object({ code: text(20).min(1), name: text(200).min(1), swiftCode: text(11).optional(), country: text(80).optional() }),
    success: { status: 201, schema: bankSchema },
    handler: async ({ session, db, body }) => createBank(db, session, treasuryCompany(session, 'bank.manage'), body)
  }),
  defineRoute({
    method: 'get',
    url: '/v1/bank-accounts',
    tag: TAG,
    summary: 'Bank accounts of the active company, numbers masked to the last four characters (D-136)',
    auth: 'user',
    success: { status: 200, schema: z.object({ data: z.array(bankAccountSchema) }) },
    handler: async ({ session, db }) => ({ data: await listBankAccounts(db, treasuryCompany(session, 'view')) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/bank-accounts/:id',
    tag: TAG,
    summary: 'A bank account with its signatories',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: bankAccountSchema },
    handler: async ({ session, db, params }) => getBankAccountDto(db, treasuryCompany(session, 'view'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/bank-accounts',
    tag: TAG,
    summary: 'Open a bank or cash account on one GL posting account, which becomes a BANK control account (D-129, D-163)',
    auth: 'user',
    idempotent: true,
    body: z.object({
      kind: z.enum(['BANK', 'CASH']).optional(),
      bankId: z.uuid().optional(),
      code: text(20).min(1),
      name: text(200).min(1),
      accountNumber: text(40).optional(),
      iban: text(40).optional(),
      glAccountCode: text(20).min(1)
    }),
    success: { status: 201, schema: bankAccountSchema },
    handler: async ({ session, db, body }) => createBankAccount(db, session, treasuryCompany(session, 'bank.manage'), body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/bank-accounts/:id/close',
    tag: TAG,
    summary: 'Close a bank account with no payment waiting; it is never reopened',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: bankAccountSchema },
    handler: async ({ session, db, params, body }) => closeBankAccount(db, session, treasuryCompany(session, 'bank.manage'), params.id, body.reason)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/bank-accounts/:id/signatories',
    tag: TAG,
    summary: 'Add a signatory who may release payments from the account up to a limit (D-131); nobody adds themselves',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: z.object({ userId: z.uuid(), signingLimit: positive, validFrom: isoDate, validTo: isoDate.optional() }),
    success: { status: 201, schema: signatorySchema },
    handler: async ({ session, db, params, body }) => addSignatory(db, session, treasuryCompany(session, 'bank.manage'), params.id, body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/bank-accounts/:id/signatories/:signatoryId/deactivate',
    tag: TAG,
    summary: 'End a signatory\'s authority; kept for the record',
    auth: 'user',
    idempotent: true,
    params: accountParams,
    body: reasonBody,
    success: { status: 200, schema: signatorySchema },
    handler: async ({ session, db, params, body }) => deactivateSignatory(db, session, treasuryCompany(session, 'bank.manage'), params.id, params.signatoryId, body.reason)
  }),

  // ---------- supplier payments ----------
  defineRoute({
    method: 'get',
    url: '/v1/payables/payments',
    tag: TAG,
    summary: 'Supplier payments of the active company, newest first',
    auth: 'user',
    query: z.object({ status: z.enum(supplierPaymentStatus.enumValues).optional(), supplierId: z.uuid().optional(), runId: z.uuid().optional() }),
    success: { status: 200, schema: z.object({ data: z.array(paymentSchema) }) },
    handler: async ({ session, db, query }) => ({ data: await listPayments(db, treasuryCompany(session, 'view'), query) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/payables/payments/:id',
    tag: TAG,
    summary: 'A supplier payment with its lines',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: paymentSchema },
    handler: async ({ session, db, params }) => getPaymentDto(db, treasuryCompany(session, 'view'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/payments',
    tag: TAG,
    summary: 'Enter a draft payment to one supplier from one bank account; without lines every payable item is paid in full (D-133)',
    auth: 'user',
    idempotent: true,
    body: paymentInput,
    success: { status: 201, schema: paymentSchema },
    handler: async ({ session, db, body }) => createPayment(db, session, treasuryCompany(session, 'payment.enter'), body)
  }),
  defineRoute({
    method: 'patch',
    url: '/v1/payables/payments/:id',
    tag: TAG,
    summary: 'Change the date, reference or notes of a draft payment (its creator)',
    auth: 'user',
    params: idParams,
    body: z.object({ paymentDate: isoDate.optional(), reference: text(120).optional(), notes: text(1000).optional() }),
    success: { status: 200, schema: paymentSchema },
    handler: async ({ session, db, params, body }) => updatePayment(db, session, treasuryCompany(session, 'payment.enter'), params.id, body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/payments/:id/submit',
    tag: TAG,
    summary: 'Send a draft payment for approval (its creator)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: paymentSchema },
    handler: async ({ session, db, params }) => submitPayment(db, session, treasuryCompany(session, 'payment.enter'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/payments/:id/approve',
    tag: TAG,
    summary: 'Approve a submitted payment: not its creator, APPROVE and within your limit (D-132)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: noteBody,
    success: { status: 200, schema: paymentSchema },
    handler: async ({ session, db, params, body }) => decidePayment(db, session, treasuryCompany(session, 'payment.approve'), params.id, true, body.note)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/payments/:id/reject',
    tag: TAG,
    summary: 'Reject a submitted payment; it returns to draft',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: noteBody,
    success: { status: 200, schema: paymentSchema },
    handler: async ({ session, db, params, body }) => decidePayment(db, session, treasuryCompany(session, 'payment.approve'), params.id, false, body.note)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/payments/:id/post',
    tag: TAG,
    summary: 'Release an approved payment: a signatory who neither entered nor approved it; posts Dr AP control, Cr bank once (TR-PAY-1)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: paymentSchema },
    handler: async ({ session, db, params }) => postPayment(db, session, treasuryCompany(session, 'payment.release'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/payments/:id/reverse',
    tag: TAG,
    summary: 'Reverse a released payment: the items it settled are open again (D-135)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: paymentSchema },
    handler: async ({ session, db, params, body }) => reversePayment(db, session, treasuryCompany(session, 'reverse'), params.id, body.reason)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/payments/:id/cancel',
    tag: TAG,
    summary: 'Cancel a payment not yet released (its creator or a payment approver)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: paymentSchema },
    handler: async ({ session, db, params, body }) => cancelPayment(db, session, treasuryCompany(session, 'view'), params.id, body.reason, canDoTreasury(session, 'payment.approve'))
  })
];
