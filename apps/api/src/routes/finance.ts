import { and, desc, eq, lt, or, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { MANUAL_JOURNAL_TYPES, type FinancialStatementTotals } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { accountClass, journalEntries, journalStatus, journalType, periodStatus } from '../db/schema.ts';
import { forbidden } from '../errors.ts';
import { accountLedger, chartWithBalances, financialStatements, createJournal, getJournal, journalsWithLines, postJournal, reverseJournal, submitJournal, trialBalance } from '../finance/ledger.ts';
import { listPeriods } from '../finance/periods.ts';
import { decodeCursor, pageInfo, toPage } from '../pagination.ts';
import { defineRoute } from '../route.ts';
import { requirePermission, type Session } from '../session.ts';

// Plan T-16a (docs/adr/0005-t16-finance-on-the-database-plan.md): manual journals, posting, reversal and the trial balance
// for the active company, on the server. Only base-currency lines can be posted until exchange rates exist (Q-3, Q-4).

export const amount = z.string();
export const isoDate = z.iso.date();
export const idParams = z.object({ id: z.uuid() });

export const activeCompany = (session: Session): string => {
  if (!session.principal || !session.companyId) throw forbidden('company_required', 'Choose a company you belong to (X-Company-Id) for this action');
  return session.companyId;
};

const lineDto = z.object({
  lineNo: z.number().int(),
  accountId: z.uuid(),
  accountCode: z.string(),
  accountName: z.string(),
  currency: z.string(),
  rate: z.string(),
  debit: amount,
  credit: amount,
  baseDebit: amount,
  baseCredit: amount,
  description: z.string(),
  costCenter: z.string().nullable(),
  profitCenter: z.string().nullable(),
  counterparty: z.string().nullable()
});

export const journalDto = z.object({
  id: z.uuid(),
  number: z.string(),
  voucherType: z.enum(journalType.enumValues),
  status: z.enum(journalStatus.enumValues),
  voucherDate: isoDate,
  postingDate: isoDate,
  periodId: z.uuid().nullable(),
  periodCode: z.string().nullable(),
  currency: z.string(),
  totalDebit: amount,
  totalCredit: amount,
  reference: z.string(),
  narration: z.string(),
  reversalOf: z.uuid().nullable(),
  reversedBy: z.uuid().nullable(),
  createdBy: z.uuid().nullable(),
  createdByLabel: z.string(),
  postedBy: z.uuid().nullable(),
  postedByLabel: z.string().nullable(),
  postedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  lines: z.array(lineDto)
});

export const periodDto = z.object({
  id: z.uuid(),
  code: z.string(),
  fiscalYear: z.number().int(),
  periodNo: z.number().int(),
  startsOn: isoDate,
  endsOn: isoDate,
  status: z.enum(periodStatus.enumValues),
  statusChangedAt: z.iso.datetime().nullable(),
  statusNote: z.string().nullable()
});

export const accountDto = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  nameAr: z.string().nullable(),
  accountClass: z.enum(accountClass.enumValues),
  subClass: z.string(),
  parentCode: z.string().nullable(),
  level: z.number().int(),
  isPostable: z.boolean(),
  isReconcilable: z.boolean(),
  isActive: z.boolean(),
  currency: z.string().nullable(),
  description: z.string(),
  opening: amount,
  debit: amount,
  credit: amount,
  balance: amount
});

const tbRow = z.object({
  accountId: z.uuid(),
  accountCode: z.string(),
  accountName: z.string(),
  accountClass: z.enum(accountClass.enumValues),
  level: z.number().int(),
  isPostable: z.boolean(),
  openingDebit: amount,
  openingCredit: amount,
  periodDebit: amount,
  periodCredit: amount,
  closingDebit: amount,
  closingCredit: amount,
  balance: amount
});

const statementTotals = z.object({
  totalDebit: amount,
  totalCredit: amount,
  isTrialBalanceInSync: z.boolean(),
  totalRevenue: amount,
  costOfSales: amount,
  grossProfit: amount,
  operatingExpenses: amount,
  operatingProfit: amount,
  netIncome: amount,
  currentAssets: amount,
  nonCurrentAssets: amount,
  totalAssets: amount,
  currentLiabilities: amount,
  nonCurrentLiabilities: amount,
  totalLiabilities: amount,
  equity: amount,
  totalEquityAndLiabilities: amount,
  isBalanceSheetBalanced: z.boolean(),
  netCashChange: amount,
  investingCashFlow: amount,
  financingCashFlow: amount,
  operatingCashFlow: amount
}) satisfies z.ZodType<FinancialStatementTotals>;

const dimensionCode = z.string().trim().min(1).max(20).optional();

export const lineInput = z.object({
  accountCode: z.string().trim().min(1).max(20),
  debit: z.string().trim().max(40).default('0'),
  credit: z.string().trim().max(40).default('0'),
  currency: z
    .string()
    .trim()
    .length(3)
    .transform(v => v.toUpperCase())
    .optional(),
  description: z.string().trim().max(500).default(''),
  costCenter: dimensionCode,
  profitCenter: dimensionCode,
  counterparty: dimensionCode
});

const createBody = z.object({
  voucherType: z.enum(MANUAL_JOURNAL_TYPES),
  voucherDate: isoDate,
  postingDate: isoDate,
  reference: z.string().trim().max(100).default(''),
  narration: z.string().trim().min(1, 'A narration is required').max(1000),
  lines: z.array(lineInput).min(1).max(200),
  post: z.boolean().default(false)
});

const listQuery = z.object({
  status: z.enum(journalStatus.enumValues).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().optional()
});

export const financeRoutes = (_db: Database) => [
  defineRoute({
    method: 'get',
    url: '/v1/finance/periods',
    tag: 'Finance',
    summary: 'Fiscal periods of the active company',
    auth: 'user',
    success: { status: 200, schema: z.object({ data: z.array(periodDto) }) },
    handler: async ({ session, db }) => {
      const companyId = activeCompany(session);
      requirePermission(session, 'VIEW');
      return { data: await listPeriods(db, companyId) };
    }
  }),

  defineRoute({
    method: 'get',
    url: '/v1/finance/accounts',
    tag: 'Finance',
    summary: 'Chart of accounts of the active company with balances for a fiscal year (default: the year of the current open period)',
    auth: 'user',
    query: z.object({
      fiscalYear: z.coerce.number().int().min(2000).max(2100).optional()
    }),
    success: {
      status: 200,
      schema: z.object({
        fiscalYear: z.number().int().nullable(),
        data: z.array(accountDto)
      })
    },
    handler: async ({ session, query, db }) => {
      const companyId = activeCompany(session);
      requirePermission(session, 'VIEW');
      const chart = await chartWithBalances(db, companyId, query.fiscalYear);
      return { fiscalYear: chart.fiscalYear, data: chart.accounts };
    }
  }),

  defineRoute({
    method: 'get',
    url: '/v1/finance/journals',
    tag: 'Finance',
    summary: 'Journals of the active company, newest posting date first',
    auth: 'user',
    query: listQuery,
    success: {
      status: 200,
      schema: z.object({ data: z.array(journalDto), page: pageInfo })
    },
    handler: async ({ session, query, db }) => {
      const companyId = activeCompany(session);
      requirePermission(session, 'VIEW');
      const after = decodeCursor(query.cursor, raw => z.object({ date: isoDate, number: z.string() }).parse(raw));
      const filters: (SQL | undefined)[] = [
        eq(journalEntries.companyId, companyId),
        query.status ? eq(journalEntries.status, query.status) : undefined,
        after
          ? or(lt(journalEntries.postingDate, after.date), and(eq(journalEntries.postingDate, after.date), lt(journalEntries.number, after.number)))
          : undefined
      ];
      const rows = await db
        .select()
        .from(journalEntries)
        .where(and(...filters))
        .orderBy(desc(journalEntries.postingDate), desc(journalEntries.number))
        .limit(query.limit + 1);
      const page = toPage(rows, query.limit, last => ({
        date: last.postingDate,
        number: last.number
      }));
      return { data: await journalsWithLines(db, page.data), page: page.page };
    }
  }),

  defineRoute({
    method: 'get',
    url: '/v1/finance/journals/:id',
    tag: 'Finance',
    summary: 'One journal with its lines',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: journalDto },
    handler: async ({ session, params, db }) => {
      const companyId = activeCompany(session);
      requirePermission(session, 'VIEW');
      return getJournal(db, companyId, params.id);
    }
  }),

  defineRoute({
    method: 'post',
    url: '/v1/finance/journals',
    tag: 'Finance',
    summary: 'Create a manual journal as a draft, or create and post it (post: true) in one step',
    auth: 'user',
    idempotent: true,
    body: createBody,
    success: { status: 201, schema: journalDto },
    handler: async ({ session, body, db }) => {
      const companyId = activeCompany(session);
      requirePermission(session, 'CREATE');
      if (body.post) requirePermission(session, 'POST');
      return createJournal(db, session, companyId, body);
    }
  }),

  defineRoute({
    method: 'post',
    url: '/v1/finance/journals/:id/post',
    tag: 'Finance',
    summary: 'Post a draft journal to the general ledger (it can never be changed afterwards, only reversed)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: journalDto },
    handler: async ({ session, params, db }) => {
      const companyId = activeCompany(session);
      requirePermission(session, 'POST');
      return postJournal(db, session, companyId, params.id);
    }
  }),

  defineRoute({
    method: 'post',
    url: '/v1/finance/journals/:id/submit',
    tag: 'Finance',
    summary: 'Submit a draft journal for approval: it becomes SUBMITTED and an approval request for its total is opened (default D-36)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: journalDto.extend({ approvalRequestId: z.uuid() }) },
    handler: async ({ session, params, db }) => {
      const companyId = activeCompany(session);
      requirePermission(session, 'CREATE');
      return submitJournal(db, session, companyId, params.id);
    }
  }),

  defineRoute({
    method: 'post',
    url: '/v1/finance/journals/:id/reverse',
    tag: 'Finance',
    summary: 'Reverse a posted journal with an equal and opposite journal in the current open period',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: z.object({ reason: z.string().trim().max(500).optional() }).optional(),
    success: { status: 201, schema: journalDto },
    handler: async ({ session, params, body, db }) => {
      const companyId = activeCompany(session);
      requirePermission(session, 'REVERSE');
      return reverseJournal(db, session, companyId, params.id, body?.reason || undefined);
    }
  }),

  defineRoute({
    method: 'get',
    url: '/v1/finance/accounts/:id/ledger',
    tag: 'Finance',
    summary: 'Account ledger: opening balance, posted lines with a running balance, closing balance (account and its sub-accounts)',
    auth: 'user',
    params: idParams,
    query: z.object({ from: isoDate.optional(), to: isoDate.optional() }),
    success: {
      status: 200,
      schema: z.object({
        account: z.object({ id: z.uuid(), code: z.string(), name: z.string(), accountClass: z.enum(accountClass.enumValues) }),
        from: isoDate,
        to: isoDate,
        opening: amount,
        debit: amount,
        credit: amount,
        closing: amount,
        truncated: z.boolean(),
        lines: z.array(
          z.object({
            journalId: z.uuid(),
            number: z.string(),
            postingDate: isoDate,
            voucherType: z.enum(journalType.enumValues),
            reference: z.string(),
            narration: z.string(),
            lineNo: z.number().int(),
            accountCode: z.string(),
            accountName: z.string(),
            description: z.string(),
            debit: amount,
            credit: amount,
            runningBalance: amount
          })
        )
      })
    },
    handler: async ({ session, params, query, db }) => {
      const companyId = activeCompany(session);
      requirePermission(session, 'VIEW');
      return accountLedger(db, companyId, params.id, query);
    }
  }),

  defineRoute({
    method: 'get',
    url: '/v1/finance/statements',
    tag: 'Finance',
    summary: 'Financial statement totals for a fiscal year (income statement, balance sheet, cash flow), exact decimals',
    auth: 'user',
    query: z.object({ fiscalYear: z.coerce.number().int().min(2000).max(2100).optional() }),
    success: { status: 200, schema: z.object({ fiscalYear: z.number().int().nullable(), totals: statementTotals }) },
    handler: async ({ session, query, db }) => {
      const companyId = activeCompany(session);
      requirePermission(session, 'VIEW');
      return financialStatements(db, companyId, query.fiscalYear);
    }
  }),

  defineRoute({
    method: 'get',
    url: '/v1/finance/trial-balance',
    tag: 'Finance',
    summary: 'Trial balance for a fiscal period (default: the current open period)',
    auth: 'user',
    query: z.object({ periodId: z.uuid().optional() }),
    success: {
      status: 200,
      schema: z.object({
        period: z
          .object({
            id: z.uuid(),
            code: z.string(),
            startsOn: isoDate,
            endsOn: isoDate,
            status: z.enum(periodStatus.enumValues)
          })
          .nullable(),
        rows: z.array(tbRow),
        totals: z.object({
          openingDebit: amount,
          openingCredit: amount,
          periodDebit: amount,
          periodCredit: amount,
          closingDebit: amount,
          closingCredit: amount
        }),
        balanced: z.boolean()
      })
    },
    handler: async ({ session, query, db }) => {
      const companyId = activeCompany(session);
      requirePermission(session, 'VIEW');
      return trialBalance(db, companyId, query.periodId);
    }
  })
];
