import { z } from 'zod';
import type { Database } from '../db/connect.ts';
import { bankTransferStatus, pettyCashCountStatus, pettyCashFundStatus, pettyCashVoucherStatus } from '../db/schema.ts';
import { defineRoute } from '../route.ts';
import { treasuryCompany } from '../treasury/common.ts';
import {
  cancelCount,
  cancelVoucher,
  closeFund,
  createFund,
  createVoucher,
  getFundDto,
  getVoucherDto,
  listCounts,
  listFunds,
  listVouchers,
  postVoucher,
  recordCount,
  replenishFund,
  returnVoucher,
  reverseVoucher,
  signCount,
  submitVoucher,
  updateFund
} from '../treasury/pettyCash.ts';
import { transferSchema } from './bankTransfers.ts';
import { idParams, isoDate } from './finance.ts';

// Plan T-19e (docs/adr/0008-t19-banking-treasury-plan.md section 25, defaults D-168 to D-177): petty cash funds, vouchers,
// replenishment and cash counts. Reading needs `view` in treasury.

const TAG = 'Banking and treasury';
const positive = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a positive amount with at most 3 decimals');
const text = (max: number) => z.string().trim().max(max);
const reasonBody = z.object({ reason: z.string().trim().min(3).max(500) });
const code = text(20).min(1);

const fundSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  bankAccountId: z.uuid(),
  bankAccountCode: z.string(),
  bankAccountName: z.string(),
  glAccountCode: z.string(),
  glAccountName: z.string(),
  currency: z.string(),
  custodianId: z.uuid(),
  custodianLabel: z.string(),
  imprestAmount: z.string(),
  voucherLimit: z.string(),
  status: z.enum(pettyCashFundStatus.enumValues),
  glBalance: z.string(),
  submittedAmount: z.string(),
  availableAmount: z.string(),
  unreplenishedAmount: z.string(),
  unreplenishedCount: z.number(),
  openReplenishment: z.object({ id: z.uuid(), number: z.string().nullable(), status: z.enum(bankTransferStatus.enumValues), amount: z.string(), createdByLabel: z.string() }).nullable(),
  createdByLabel: z.string(),
  updatedByLabel: z.string().nullable(),
  updatedAt: z.string().nullable(),
  closedAt: z.string().nullable(),
  reason: z.string().nullable(),
  createdAt: z.string()
});
const voucherSchema = z.object({
  id: z.uuid(),
  number: z.string().nullable(),
  fundId: z.uuid(),
  fundCode: z.string(),
  fundName: z.string(),
  voucherDate: isoDate,
  payee: z.string(),
  receiptReference: z.string(),
  currency: z.string(),
  netAmount: z.string(),
  vatAmount: z.string(),
  amount: z.string(),
  status: z.enum(pettyCashVoucherStatus.enumValues),
  submittedAt: z.string().nullable(),
  replenishmentTransferId: z.uuid().nullable(),
  replenishmentNumber: z.string().nullable(),
  replenishmentStatus: z.enum(bankTransferStatus.enumValues).nullable(),
  createdBy: z.uuid(),
  createdByLabel: z.string(),
  postedByLabel: z.string().nullable(),
  postedAt: z.string().nullable(),
  journalId: z.uuid().nullable(),
  reversalJournalId: z.uuid().nullable(),
  reason: z.string().nullable(),
  createdAt: z.string(),
  lines: z.array(
    z.object({
      lineNo: z.number(),
      accountCode: z.string(),
      accountName: z.string(),
      description: z.string(),
      netAmount: z.string(),
      taxCode: z.string(),
      vatRate: z.string(),
      vatAmount: z.string(),
      costCenter: z.string().nullable()
    })
  )
});
const countSchema = z.object({
  id: z.uuid(),
  number: z.string().nullable(),
  fundId: z.uuid(),
  fundCode: z.string(),
  fundName: z.string(),
  countDate: isoDate,
  countedAmount: z.string(),
  expectedAmount: z.string(),
  difference: z.string(),
  note: z.string(),
  status: z.enum(pettyCashCountStatus.enumValues),
  countedBy: z.uuid(),
  countedByLabel: z.string(),
  signedByLabel: z.string().nullable(),
  signedAt: z.string().nullable(),
  journalId: z.uuid().nullable(),
  reason: z.string().nullable(),
  createdAt: z.string()
});

export function pettyCashRoutes(_db: Database) {
  const voucherAction = (action: 'submit' | 'post' | 'return' | 'reverse' | 'cancel', summary: string) =>
    defineRoute({
      method: 'post',
      url: `/v1/petty-cash/vouchers/:id/${action}`,
      tag: TAG,
      summary,
      auth: 'user',
      idempotent: true,
      params: idParams,
      ...(action === 'submit' || action === 'post' ? {} : { body: reasonBody }),
      success: { status: 200, schema: voucherSchema },
      handler: async ({ session, db, params, body }: { session: Parameters<typeof treasuryCompany>[0]; db: Database; params: { id: string }; body?: { reason: string } }) => {
        if (action === 'submit') return submitVoucher(db, session, treasuryCompany(session, 'pettycash.custodian'), params.id);
        if (action === 'post') return postVoucher(db, session, treasuryCompany(session, 'pettycash.post'), params.id);
        if (action === 'return') return returnVoucher(db, session, treasuryCompany(session, 'pettycash.post'), params.id, body!.reason);
        if (action === 'reverse') return reverseVoucher(db, session, treasuryCompany(session, 'pettycash.post'), params.id, body!.reason);
        return cancelVoucher(db, session, treasuryCompany(session, 'view'), params.id, body!.reason);
      }
    });
  return [
    // ---------- funds (D-168, D-169, D-175) ----------
    defineRoute({
      method: 'get',
      url: '/v1/petty-cash/funds',
      tag: TAG,
      summary: 'Petty cash funds with their balance, cash spoken for and vouchers waiting for replenishment',
      auth: 'user',
      success: { status: 200, schema: z.object({ data: z.array(fundSchema) }) },
      handler: async ({ session, db }) => ({ data: await listFunds(db, treasuryCompany(session, 'view')) })
    }),
    defineRoute({
      method: 'get',
      url: '/v1/petty-cash/funds/:id',
      tag: TAG,
      summary: 'A petty cash fund',
      auth: 'user',
      params: idParams,
      success: { status: 200, schema: fundSchema },
      handler: async ({ session, db, params }) => getFundDto(db, treasuryCompany(session, 'view'), params.id)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/petty-cash/funds',
      tag: TAG,
      summary: 'Set up a petty cash fund on a cash account with a custodian, an imprest amount and a voucher limit (D-168, D-169)',
      auth: 'user',
      idempotent: true,
      body: z.object({ code, name: text(100).min(1), bankAccountId: z.uuid(), custodianId: z.uuid(), imprestAmount: positive, voucherLimit: positive }),
      success: { status: 201, schema: fundSchema },
      handler: async ({ session, db, body }) => createFund(db, session, treasuryCompany(session, 'bank.manage'), body)
    }),
    defineRoute({
      method: 'patch',
      url: '/v1/petty-cash/funds/:id',
      tag: TAG,
      summary: 'Change a fund’s name, custodian (no voucher open), imprest amount or voucher limit',
      auth: 'user',
      params: idParams,
      body: z.object({ name: text(100).min(1).optional(), custodianId: z.uuid().optional(), imprestAmount: positive.optional(), voucherLimit: positive.optional() }),
      success: { status: 200, schema: fundSchema },
      handler: async ({ session, db, params, body }) => updateFund(db, session, treasuryCompany(session, 'bank.manage'), params.id, body)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/petty-cash/funds/:id/close',
      tag: TAG,
      summary: 'Close a fund with nothing open and a zero balance (D-175); final',
      auth: 'user',
      idempotent: true,
      params: idParams,
      body: reasonBody,
      success: { status: 200, schema: fundSchema },
      handler: async ({ session, db, params, body }) => closeFund(db, session, treasuryCompany(session, 'bank.manage'), params.id, body.reason)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/petty-cash/funds/:id/replenish',
      tag: TAG,
      summary: 'Enter the replenishment: a draft transfer into the fund for exactly the posted vouchers not yet replenished (D-172)',
      auth: 'user',
      idempotent: true,
      params: idParams,
      body: z.object({ fromAccountId: z.uuid(), transferDate: isoDate, reference: text(100).optional() }),
      success: { status: 201, schema: z.object({ fund: fundSchema, transfer: transferSchema }) },
      handler: async ({ session, db, params, body }) => replenishFund(db, session, treasuryCompany(session, 'transfer.enter'), params.id, body)
    }),
    // ---------- vouchers (D-169 to D-171) ----------
    defineRoute({
      method: 'get',
      url: '/v1/petty-cash/vouchers',
      tag: TAG,
      summary: 'Petty cash vouchers, newest first (at most 200)',
      auth: 'user',
      query: z.object({ fundId: z.uuid().optional(), status: z.enum(pettyCashVoucherStatus.enumValues).optional() }),
      success: { status: 200, schema: z.object({ data: z.array(voucherSchema) }) },
      handler: async ({ session, db, query }) => ({ data: await listVouchers(db, treasuryCompany(session, 'view'), query) })
    }),
    defineRoute({
      method: 'get',
      url: '/v1/petty-cash/vouchers/:id',
      tag: TAG,
      summary: 'A petty cash voucher',
      auth: 'user',
      params: idParams,
      success: { status: 200, schema: voucherSchema },
      handler: async ({ session, db, params }) => getVoucherDto(db, treasuryCompany(session, 'view'), params.id)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/petty-cash/vouchers',
      tag: TAG,
      summary: 'Enter a draft voucher (the custodian): payee, receipt and expense lines, each with a tax code (D-170, D-171)',
      auth: 'user',
      idempotent: true,
      body: z.object({
        fundId: z.uuid(),
        voucherDate: isoDate,
        payee: text(200).min(1),
        receiptReference: text(100).optional(),
        lines: z
          .array(z.object({ accountCode: code, description: text(200).min(1), net: positive, taxCode: code, costCenter: code.optional() }))
          .min(1)
          .max(20)
      }),
      success: { status: 201, schema: voucherSchema },
      handler: async ({ session, db, body }) => createVoucher(db, session, treasuryCompany(session, 'pettycash.custodian'), body)
    }),
    voucherAction('submit', 'Send the voucher for posting (the custodian), within the cash not already spoken for (D-169)'),
    voucherAction('post', 'Post the voucher (rule TR-PC-1, PCV number): someone who may post petty cash, not the custodian (D-170)'),
    voucherAction('return', 'Return a submitted voucher to its custodian with a reason'),
    voucherAction('reverse', 'Reverse a posted voucher not covered by a live replenishment (D-172)'),
    voucherAction('cancel', 'Cancel a voucher not yet posted (the custodian or someone who may post petty cash)'),
    // ---------- counts (D-173) ----------
    defineRoute({
      method: 'get',
      url: '/v1/petty-cash/counts',
      tag: TAG,
      summary: 'Petty cash counts, newest first (at most 200)',
      auth: 'user',
      query: z.object({ fundId: z.uuid().optional() }),
      success: { status: 200, schema: z.object({ data: z.array(countSchema) }) },
      handler: async ({ session, db, query }) => ({ data: await listCounts(db, treasuryCompany(session, 'view'), query) })
    }),
    defineRoute({
      method: 'post',
      url: '/v1/petty-cash/counts',
      tag: TAG,
      summary: 'Record a cash count (the custodian); the expected amount is the GL balance less vouchers submitted (D-173)',
      auth: 'user',
      idempotent: true,
      body: z.object({ fundId: z.uuid(), countDate: isoDate, countedAmount: z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use an amount with at most 3 decimals'), note: text(500).optional() }),
      success: { status: 201, schema: countSchema },
      handler: async ({ session, db, body }) => recordCount(db, session, treasuryCompany(session, 'pettycash.custodian'), body)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/petty-cash/counts/:id/sign',
      tag: TAG,
      summary: 'Sign off a count (not the counter or custodian); a difference posts to the difference account (rule TR-PC-3, PCD number)',
      auth: 'user',
      idempotent: true,
      params: idParams,
      success: { status: 200, schema: countSchema },
      handler: async ({ session, db, params }) => signCount(db, session, treasuryCompany(session, 'pettycash.post'), params.id)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/petty-cash/counts/:id/cancel',
      tag: TAG,
      summary: 'Cancel a recorded count (the counter or someone who may post petty cash)',
      auth: 'user',
      idempotent: true,
      params: idParams,
      body: reasonBody,
      success: { status: 200, schema: countSchema },
      handler: async ({ session, db, params, body }) => cancelCount(db, session, treasuryCompany(session, 'view'), params.id, body.reason)
    })
  ];
}
