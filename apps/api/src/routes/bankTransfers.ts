import { z } from 'zod';
import type { Database } from '../db/connect.ts';
import { bankEntryKind, bankEntryStatus, bankTransferStatus } from '../db/schema.ts';
import { defineRoute } from '../route.ts';
import { cancelEntry, createEntry, getEntryDto, getTreasurySettings, listEntries, postEntry, putTreasurySettings, reverseEntry } from '../treasury/bankEntries.ts';
import { canDoTreasury, today, treasuryCompany } from '../treasury/common.ts';
import { cashPosition } from '../treasury/position.ts';
import { cashForecast } from '../treasury/forecast.ts';
import { cancelTransfer, createTransfer, decideTransfer, getTransferDto, listTransfers, releaseTransfer, reverseTransfer, submitTransfer } from '../treasury/transfers.ts';
import { idParams, isoDate } from './finance.ts';

// Plan T-19d (docs/adr/0008-t19-banking-treasury-plan.md section 23, defaults D-158 to D-167): treasury settings, transfers between
// own accounts, bank entries (charges, interest, other receipts) and the cash position. Reading needs `view` in treasury.

const TAG = 'Banking and treasury';

const money = z.string();
const forecastDocument = z.object({ kind: z.enum(['PAYABLE', 'PAYMENT', 'RECEIVABLE', 'CHEQUE']), id: z.uuid(), number: z.string(), party: z.string(), date: isoDate, amount: money, note: z.string().optional() });
const forecastSchema = z.object({
  asOf: isoDate,
  currency: z.string(),
  weeks: z.number().int(),
  opening: money,
  accounts: z.array(z.object({ id: z.uuid(), code: z.string(), name: z.string(), kind: z.enum(['BANK', 'CASH']), bookBalance: money, lastReconciledDate: isoDate.nullable(), lastReconciledBalance: money.nullable(), neverReconciled: z.boolean() })),
  rows: z.array(
    z.object({
      week: z.number().int(),
      startDate: isoDate,
      endDate: isoDate,
      opening: money,
      receivables: money,
      cheques: money,
      inflows: money,
      payables: money,
      payments: money,
      outflows: money,
      net: money,
      closing: money,
      negative: z.boolean(),
      documents: z.array(forecastDocument)
    })
  ),
  totals: z.object({ receivables: money, cheques: money, payables: money, payments: money, inflows: money, outflows: money, net: money, closing: money }),
  negativeWeeks: z.array(z.number().int()),
  afterHorizon: z.object({ inflows: money, outflows: money }),
  excluded: z.object({
    heldPayables: money,
    overdueReceivables: money,
    unapprovedPayments: money,
    foreignCurrency: z.array(z.object({ currency: z.string(), payables: money, payments: money, receivables: money, cheques: money })),
    notIncluded: z.array(z.string())
  })
});

const positive = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a positive amount with at most 3 decimals');
const text = (max: number) => z.string().trim().max(max);
const reasonBody = z.object({ reason: z.string().trim().min(3).max(500) });
const noteBody = z.object({ note: z.string().trim().max(500).optional() });
const code = text(20).min(1);

const settingsSchema = z.object({
  chargesAccountCode: z.string().nullable(),
  chargesAccountName: z.string().nullable(),
  interestAccountCode: z.string().nullable(),
  interestAccountName: z.string().nullable(),
  pettyCashDifferenceAccountCode: z.string().nullable(),
  pettyCashDifferenceAccountName: z.string().nullable(),
  updatedByLabel: z.string().nullable(),
  updatedAt: z.string().nullable()
});
export const transferSchema = z.object({
  id: z.uuid(),
  number: z.string().nullable(),
  fromAccountId: z.uuid(),
  fromAccountCode: z.string(),
  fromAccountName: z.string(),
  toAccountId: z.uuid(),
  toAccountCode: z.string(),
  toAccountName: z.string(),
  transferDate: isoDate,
  currency: z.string(),
  amount: z.string(),
  reference: z.string(),
  notes: z.string(),
  pettyCashFundId: z.uuid().nullable(),
  status: z.enum(bankTransferStatus.enumValues),
  createdBy: z.uuid(),
  createdByLabel: z.string(),
  approvedByLabel: z.string().nullable(),
  postedByLabel: z.string().nullable(),
  postedAt: z.string().nullable(),
  journalId: z.uuid().nullable(),
  reversalJournalId: z.uuid().nullable(),
  reason: z.string().nullable(),
  createdAt: z.string()
});
const entrySchema = z.object({
  id: z.uuid(),
  number: z.string().nullable(),
  kind: z.enum(bankEntryKind.enumValues),
  bankAccountId: z.uuid(),
  bankAccountCode: z.string(),
  bankAccountName: z.string(),
  entryDate: isoDate,
  currency: z.string(),
  netAmount: z.string(),
  vatAmount: z.string(),
  amount: z.string(),
  reference: z.string(),
  statementLineId: z.uuid().nullable(),
  status: z.enum(bankEntryStatus.enumValues),
  createdBy: z.uuid(),
  createdByLabel: z.string(),
  postedByLabel: z.string().nullable(),
  postedAt: z.string().nullable(),
  journalId: z.uuid().nullable(),
  reversalJournalId: z.uuid().nullable(),
  reason: z.string().nullable(),
  createdAt: z.string(),
  lines: z.array(
    z.object({ lineNo: z.number(), accountCode: z.string(), accountName: z.string(), description: z.string(), netAmount: z.string(), taxCode: z.string().nullable(), vatRate: z.string(), vatAmount: z.string() })
  )
});
const positionSchema = z.object({
  asOf: isoDate,
  currency: z.string(),
  accounts: z.array(
    z.object({
      id: z.uuid(),
      code: z.string(),
      name: z.string(),
      kind: z.enum(['BANK', 'CASH']),
      status: z.enum(['ACTIVE', 'CLOSED']),
      currency: z.string(),
      glAccountCode: z.string(),
      glAccountName: z.string(),
      bookBalance: z.string(),
      lastStatementDate: isoDate.nullable(),
      lastStatementBalance: z.string().nullable(),
      lastReconciledDate: isoDate.nullable(),
      lastReconciledBy: z.string().nullable(),
      pendingOut: z.string(),
      pendingIn: z.string()
    })
  ),
  totals: z.object({ bank: z.string(), cash: z.string(), book: z.string(), pendingOut: z.string(), afterPending: z.string() })
});

export function bankTransferRoutes(_db: Database) {
  return [
    defineRoute({
      method: 'get',
      url: '/v1/treasury/settings',
      tag: TAG,
      summary: 'The bank charges, interest income and petty cash difference accounts (D-158, D-173); unset until a bank.manage holder chooses them',
      auth: 'user',
      success: { status: 200, schema: settingsSchema },
      handler: async ({ session, db }) => getTreasurySettings(db, treasuryCompany(session, 'view'))
    }),
    defineRoute({
      method: 'patch',
      url: '/v1/treasury/settings',
      tag: TAG,
      summary: 'Choose the bank charges, interest income and petty cash difference accounts: active posting accounts that are no control account (D-158, D-173)',
      auth: 'user',
      body: z.object({ chargesAccountCode: code.optional(), interestAccountCode: code.optional(), pettyCashDifferenceAccountCode: code.optional() }),
      success: { status: 200, schema: settingsSchema },
      handler: async ({ session, db, body }) => putTreasurySettings(db, session, treasuryCompany(session, 'bank.manage'), body)
    }),
    defineRoute({
      method: 'get',
      url: '/v1/treasury/position',
      tag: TAG,
      summary: 'The cash position as at a date: book balance, last statement and reconciliation, approved but not released (D-165)',
      auth: 'user',
      query: z.object({ asOf: isoDate.optional() }),
      success: { status: 200, schema: positionSchema },
      handler: async ({ session, db, query }) => cashPosition(db, treasuryCompany(session, 'view'), query.asOf ?? today())
    }),
    // ---------- 13-week cash-flow forecast (T-19h, D-198 to D-207) ----------
    defineRoute({
      method: 'get',
      url: '/v1/treasury/forecast',
      tag: TAG,
      summary: 'The 13-week cash-flow forecast, computed on request from server data; read only, nothing stored (D-198 to D-207)',
      auth: 'user',
      query: z.object({ asOf: isoDate.optional(), weeks: z.coerce.number().int().min(1).max(13).default(13) }),
      success: { status: 200, schema: forecastSchema },
      handler: async ({ session, db, query }) => {
        const companyId = treasuryCompany(session, 'view');
        const now = today();
        // D-199: the forecast starts today or later, never in the past.
        return cashForecast(db, companyId, query.asOf && query.asOf > now ? query.asOf : now, query.weeks);
      }
    }),
    // ---------- transfers (D-159) ----------
    defineRoute({
      method: 'get',
      url: '/v1/bank-transfers',
      tag: TAG,
      summary: 'Transfers between own accounts, newest first (at most 200)',
      auth: 'user',
      query: z.object({ status: z.enum(bankTransferStatus.enumValues).optional() }),
      success: { status: 200, schema: z.object({ data: z.array(transferSchema) }) },
      handler: async ({ session, db, query }) => ({ data: await listTransfers(db, treasuryCompany(session, 'view'), query) })
    }),
    defineRoute({
      method: 'get',
      url: '/v1/bank-transfers/:id',
      tag: TAG,
      summary: 'A transfer between own accounts',
      auth: 'user',
      params: idParams,
      success: { status: 200, schema: transferSchema },
      handler: async ({ session, db, params }) => getTransferDto(db, treasuryCompany(session, 'view'), params.id)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/bank-transfers',
      tag: TAG,
      summary: 'Enter a draft transfer between two of the company’s bank or cash accounts (D-159)',
      auth: 'user',
      idempotent: true,
      body: z.object({ fromAccountId: z.uuid(), toAccountId: z.uuid(), transferDate: isoDate, amount: positive, reference: text(100).optional(), notes: text(1000).optional() }),
      success: { status: 201, schema: transferSchema },
      handler: async ({ session, db, body }) => createTransfer(db, session, treasuryCompany(session, 'transfer.enter'), body)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/bank-transfers/:id/submit',
      tag: TAG,
      summary: 'Send the transfer for approval (its creator)',
      auth: 'user',
      idempotent: true,
      params: idParams,
      success: { status: 200, schema: transferSchema },
      handler: async ({ session, db, params }) => submitTransfer(db, session, treasuryCompany(session, 'transfer.enter'), params.id)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/bank-transfers/:id/approve',
      tag: TAG,
      summary: 'Approve the transfer: not its creator, within your limit (D-159)',
      auth: 'user',
      idempotent: true,
      params: idParams,
      body: noteBody,
      success: { status: 200, schema: transferSchema },
      handler: async ({ session, db, params, body }) => decideTransfer(db, session, treasuryCompany(session, 'payment.approve'), params.id, true, body.note)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/bank-transfers/:id/reject',
      tag: TAG,
      summary: 'Reject the transfer back to draft',
      auth: 'user',
      idempotent: true,
      params: idParams,
      body: noteBody,
      success: { status: 200, schema: transferSchema },
      handler: async ({ session, db, params, body }) => decideTransfer(db, session, treasuryCompany(session, 'payment.approve'), params.id, false, body.note)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/bank-transfers/:id/release',
      tag: TAG,
      summary: 'Release the approved transfer: a signatory of the source account who neither entered nor approved it (D-159)',
      auth: 'user',
      idempotent: true,
      params: idParams,
      success: { status: 200, schema: transferSchema },
      handler: async ({ session, db, params }) => releaseTransfer(db, session, treasuryCompany(session, 'payment.release'), params.id)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/bank-transfers/:id/reverse',
      tag: TAG,
      summary: 'Reverse a released transfer by a reversing journal',
      auth: 'user',
      idempotent: true,
      params: idParams,
      body: reasonBody,
      success: { status: 200, schema: transferSchema },
      handler: async ({ session, db, params, body }) => reverseTransfer(db, session, treasuryCompany(session, 'reverse'), params.id, body.reason)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/bank-transfers/:id/cancel',
      tag: TAG,
      summary: 'Cancel a transfer not yet released (its creator or a payment approver)',
      auth: 'user',
      idempotent: true,
      params: idParams,
      body: reasonBody,
      success: { status: 200, schema: transferSchema },
      handler: async ({ session, db, params, body }) => cancelTransfer(db, session, treasuryCompany(session, 'view'), params.id, body.reason, canDoTreasury(session, 'payment.approve'))
    }),
    // ---------- bank entries (D-160 to D-162) ----------
    defineRoute({
      method: 'get',
      url: '/v1/bank-entries',
      tag: TAG,
      summary: 'Bank charges, interest and other receipts, newest first (at most 200)',
      auth: 'user',
      query: z.object({ status: z.enum(bankEntryStatus.enumValues).optional(), bankAccountId: z.uuid().optional() }),
      success: { status: 200, schema: z.object({ data: z.array(entrySchema) }) },
      handler: async ({ session, db, query }) => ({ data: await listEntries(db, treasuryCompany(session, 'view'), query) })
    }),
    defineRoute({
      method: 'get',
      url: '/v1/bank-entries/:id',
      tag: TAG,
      summary: 'A bank entry with its lines',
      auth: 'user',
      params: idParams,
      success: { status: 200, schema: entrySchema },
      handler: async ({ session, db, params }) => getEntryDto(db, treasuryCompany(session, 'view'), params.id)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/bank-entries',
      tag: TAG,
      summary: 'Enter a draft bank charge, interest or other receipt, by hand or from an unmatched statement line (D-160 to D-162)',
      auth: 'user',
      idempotent: true,
      body: z.object({
        kind: z.enum(bankEntryKind.enumValues),
        bankAccountId: z.uuid(),
        entryDate: isoDate.optional(),
        reference: text(100).optional(),
        fromStatementLineId: z.uuid().optional(),
        lines: z.array(z.object({ accountCode: code.optional(), description: text(200).min(1), net: positive, taxCode: text(20).optional() })).min(1).max(20)
      }),
      success: { status: 201, schema: entrySchema },
      handler: async ({ session, db, body }) => {
        // Charges may also be entered by the AP clerk (bank.charge, D-166); interest and other receipts need bank.entry.
        const companyId = treasuryCompany(session, body.kind === 'CHARGE' && canDoTreasury(session, 'bank.charge') ? 'bank.charge' : 'bank.entry');
        return createEntry(db, session, companyId, body);
      }
    }),
    defineRoute({
      method: 'post',
      url: '/v1/bank-entries/:id/post',
      tag: TAG,
      summary: 'Post the entry once: a bank.entry holder other than its creator; a statement line it was made from is matched (D-160)',
      auth: 'user',
      idempotent: true,
      params: idParams,
      success: { status: 200, schema: entrySchema },
      handler: async ({ session, db, params }) => postEntry(db, session, treasuryCompany(session, 'bank.entry'), params.id)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/bank-entries/:id/reverse',
      tag: TAG,
      summary: 'Reverse a posted entry by a reversing journal; undo its statement match first (D-144)',
      auth: 'user',
      idempotent: true,
      params: idParams,
      body: reasonBody,
      success: { status: 200, schema: entrySchema },
      handler: async ({ session, db, params, body }) => reverseEntry(db, session, treasuryCompany(session, 'reverse'), params.id, body.reason)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/bank-entries/:id/cancel',
      tag: TAG,
      summary: 'Cancel a draft entry; its statement line is free again',
      auth: 'user',
      idempotent: true,
      params: idParams,
      body: reasonBody,
      success: { status: 200, schema: entrySchema },
      handler: async ({ session, db, params, body }) => {
        const companyId = treasuryCompany(session, canDoTreasury(session, 'bank.entry') ? 'bank.entry' : 'bank.charge');
        return cancelEntry(db, session, companyId, params.id, body.reason);
      }
    })
  ];
}
