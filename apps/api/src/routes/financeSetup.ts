import { z } from 'zod';
import { MANUAL_JOURNAL_TYPES, RECURRING_FREQUENCIES } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { dimensionKind, journalType, recurringFrequency, taxTreatment } from '../db/schema.ts';
import { changePeriodStatus, closeFiscalYear, openFiscalYear } from '../finance/periods.ts';
import { createTemplate, listTemplates, runDueTemplates, setTemplateActive } from '../finance/recurring.ts';
import { intercompanyBalances, revalueForeignBalances } from '../finance/revaluation.ts';
import { createAccount, createDimension, createTaxCode, getSettings, listDimensions, listRates, listTaxCodes, setRate, updateAccount, updateDimension, updateSettings } from '../finance/setup.ts';
import { defineRoute } from '../route.ts';
import { requirePermission, type Session } from '../session.ts';
import { accountDto, activeCompany, amount, idParams, isoDate, journalDto, lineInput, periodDto } from './finance.ts';

// Plan T-16b, d, e, g, h (docs/adr/0005-t16-finance-on-the-database-plan.md, defaults D-31 to D-39): period control and year-end,
// exchange rates and VAT codes, chart maintenance and dimensions, recurring journals, FX revaluation and intercompany balances.
// Every action is authorised here from the session's roles in the company and audited in the same transaction.

const need = (session: Session, ...permissions: Parameters<typeof requirePermission>[1][]) => {
  const companyId = activeCompany(session);
  for (const p of permissions) requirePermission(session, p);
  return companyId;
};

const reason = z.object({ reason: z.string().trim().min(3).max(500).optional() });
const today = () => new Date().toISOString().slice(0, 10);
const currencyCode = z
  .string()
  .trim()
  .length(3)
  .transform(v => v.toUpperCase());

const rateDto = z.object({ id: z.uuid(), currency: z.string(), rateDate: isoDate, rate: z.string(), createdByLabel: z.string(), createdAt: z.iso.datetime() });
const taxCodeDto = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  treatment: z.enum(taxTreatment.enumValues),
  rate: z.string(),
  outputAccountCode: z.string().nullable(),
  inputAccountCode: z.string().nullable(),
  effectiveFrom: isoDate,
  effectiveTo: isoDate.nullable(),
  isActive: z.boolean()
});
const dimensionDto = z.object({ id: z.uuid(), kind: z.enum(dimensionKind.enumValues), code: z.string(), name: z.string(), isActive: z.boolean() });
const settingsDto = z.object({ retainedEarningsAccountCode: z.string().nullable(), fxGainLossAccountCode: z.string().nullable() });
const templateDto = z.object({
  id: z.uuid(),
  name: z.string(),
  voucherType: z.enum(journalType.enumValues),
  reference: z.string(),
  narration: z.string(),
  lines: z.array(
    z.object({
      accountCode: z.string(),
      debit: z.string(),
      credit: z.string(),
      currency: z.string().optional(),
      description: z.string().optional(),
      costCenter: z.string().optional(),
      profitCenter: z.string().optional(),
      counterparty: z.string().optional()
    })
  ),
  frequency: z.enum(recurringFrequency.enumValues),
  dayOfMonth: z.number().int(),
  nextRunDate: isoDate,
  endDate: isoDate.nullable(),
  isActive: z.boolean(),
  lastRunAt: z.iso.datetime().nullable(),
  createdByLabel: z.string()
});

const periodAction = (action: 'CLOSE' | 'REOPEN' | 'LOCK', summary: string) =>
  defineRoute({
    method: 'post',
    url: `/v1/finance/periods/:id/${action.toLowerCase()}`,
    tag: 'Finance',
    summary,
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: action === 'REOPEN' ? z.object({ reason: z.string().trim().min(3, 'Give a reason for reopening the period').max(500) }) : reason.optional(),
    success: { status: 200, schema: periodDto },
    handler: async ({ session, params, body, db }) => {
      // Close and reopen: POST and APPROVE (CFO, finance manager). Lock: ADMIN and POST (CFO). Default D-31.
      const companyId = action === 'LOCK' ? need(session, 'ADMIN', 'POST') : need(session, 'POST', 'APPROVE');
      return changePeriodStatus(db, session, companyId, params.id, action, body?.reason);
    }
  });

export const financeSetupRoutes = (_db: Database) => [
  // ---------- periods and year-end (T-16b) ----------
  periodAction('CLOSE', 'Close a fiscal period (soft close): nothing posts to it; periods close in order (default D-31)'),
  periodAction('REOPEN', 'Reopen a closed period with a reason; periods reopen in reverse order and a locked period never reopens'),
  periodAction('LOCK', 'Lock a closed period (hard close): it can no longer be reopened through the API'),

  defineRoute({
    method: 'post',
    url: '/v1/finance/fiscal-years',
    tag: 'Finance',
    summary: 'Add the next fiscal year: twelve calendar months, all open (default D-31)',
    auth: 'user',
    idempotent: true,
    body: z.object({ fiscalYear: z.number().int().min(2000).max(2100) }),
    success: { status: 201, schema: z.object({ data: z.array(periodDto) }) },
    handler: async ({ session, body, db }) => ({ data: await openFiscalYear(db, session, need(session, 'ADMIN', 'POST'), body.fiscalYear) })
  }),

  defineRoute({
    method: 'post',
    url: '/v1/finance/fiscal-years/:year/close',
    tag: 'Finance',
    summary: 'Year-end closing: revenue and expenses to retained earnings on the last day, then the last period is closed (default D-32)',
    auth: 'user',
    idempotent: true,
    params: z.object({ year: z.coerce.number().int().min(2000).max(2100) }),
    success: { status: 200, schema: z.object({ journal: journalDto.nullable(), period: periodDto }) },
    handler: async ({ session, params, db }) => closeFiscalYear(db, session, need(session, 'ADMIN', 'POST'), params.year)
  }),

  // ---------- exchange rates and VAT (T-16d) ----------
  defineRoute({
    method: 'get',
    url: '/v1/finance/exchange-rates',
    tag: 'Finance',
    summary: 'Exchange rates of the active company (base units per one foreign unit); with `on`, the rate in force that day per currency',
    auth: 'user',
    query: z.object({ currency: currencyCode.optional(), on: isoDate.optional() }),
    success: { status: 200, schema: z.object({ data: z.array(rateDto) }) },
    handler: async ({ session, query, db }) => ({ data: await listRates(db, need(session, 'VIEW'), query) })
  }),

  defineRoute({
    method: 'post',
    url: '/v1/finance/exchange-rates',
    tag: 'Finance',
    summary: 'Set the rate of a currency for a day (one per currency per day; a second entry replaces it, audited) (default D-33)',
    auth: 'user',
    idempotent: true,
    body: z.object({ currency: currencyCode, rateDate: isoDate, rate: z.string().trim().max(30) }),
    success: { status: 201, schema: rateDto },
    handler: async ({ session, body, db }) => setRate(db, session, need(session, 'EDIT', 'POST'), body)
  }),

  defineRoute({
    method: 'get',
    url: '/v1/finance/tax-codes',
    tag: 'Finance',
    summary: 'VAT tax codes of the active company; with `on`, only the versions in force that day (default D-34)',
    auth: 'user',
    query: z.object({ on: isoDate.optional() }),
    success: { status: 200, schema: z.object({ data: z.array(taxCodeDto) }) },
    handler: async ({ session, query, db }) => ({ data: await listTaxCodes(db, need(session, 'VIEW'), query.on) })
  }),

  defineRoute({
    method: 'post',
    url: '/v1/finance/tax-codes',
    tag: 'Finance',
    summary: 'Add a VAT tax code, or a new version of one from a later date',
    auth: 'user',
    idempotent: true,
    body: z.object({
      code: z
        .string()
        .trim()
        .regex(/^[A-Z0-9-]{2,20}$/, 'Use 2 to 20 capital letters, digits or hyphens'),
      name: z.string().trim().min(1).max(200),
      treatment: z.enum(taxTreatment.enumValues),
      rate: z.string().trim().max(10),
      outputAccountCode: z.string().trim().max(20).optional(),
      inputAccountCode: z.string().trim().max(20).optional(),
      effectiveFrom: isoDate
    }),
    success: { status: 201, schema: taxCodeDto },
    handler: async ({ session, body, db }) => createTaxCode(db, session, need(session, 'ADMIN', 'EDIT'), body)
  }),

  // ---------- chart of accounts, dimensions and settings (T-16e) ----------
  defineRoute({
    method: 'post',
    url: '/v1/finance/accounts',
    tag: 'Finance',
    summary: 'Add an account to the chart; a sub-account takes its parent class (default D-35)',
    auth: 'user',
    idempotent: true,
    body: z.object({
      code: z.string().trim().max(10),
      name: z.string().trim().min(1).max(200),
      nameAr: z.string().trim().max(200).optional(),
      accountClass: z.enum(['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE']).optional(),
      subClass: z.string().trim().min(1).max(40).optional(),
      parentCode: z.string().trim().max(10).optional(),
      currency: currencyCode.optional(),
      isReconcilable: z.boolean().optional(),
      description: z.string().trim().max(1000).optional()
    }),
    success: { status: 201, schema: accountDto },
    handler: async ({ session, body, db }) => createAccount(db, session, need(session, 'ADMIN', 'EDIT'), body)
  }),

  defineRoute({
    method: 'patch',
    url: '/v1/finance/accounts/:id',
    tag: 'Finance',
    summary: 'Rename, describe, activate or deactivate an account (only with a zero balance and no drafts using it)',
    auth: 'user',
    params: idParams,
    body: z
      .object({
        name: z.string().trim().min(1).max(200).optional(),
        nameAr: z.string().trim().max(200).nullable().optional(),
        description: z.string().trim().max(1000).nullable().optional(),
        isReconcilable: z.boolean().optional(),
        isActive: z.boolean().optional()
      })
      .refine(b => Object.keys(b).length > 0, 'Nothing to change'),
    success: { status: 200, schema: accountDto },
    handler: async ({ session, params, body, db }) => updateAccount(db, session, need(session, 'ADMIN', 'EDIT'), params.id, body)
  }),

  defineRoute({
    method: 'get',
    url: '/v1/finance/dimensions',
    tag: 'Finance',
    summary: 'Cost centres and profit centres of the active company (reporting dimensions, not access boundaries; default D-37)',
    auth: 'user',
    query: z.object({ kind: z.enum(dimensionKind.enumValues).optional() }),
    success: { status: 200, schema: z.object({ data: z.array(dimensionDto) }) },
    handler: async ({ session, query, db }) => ({ data: await listDimensions(db, need(session, 'VIEW'), query.kind) })
  }),

  defineRoute({
    method: 'post',
    url: '/v1/finance/dimensions',
    tag: 'Finance',
    summary: 'Add a cost centre or profit centre',
    auth: 'user',
    idempotent: true,
    body: z.object({
      kind: z.enum(dimensionKind.enumValues),
      code: z
        .string()
        .trim()
        .regex(/^[A-Z0-9-]{2,20}$/, 'Use 2 to 20 capital letters, digits or hyphens'),
      name: z.string().trim().min(1).max(200)
    }),
    success: { status: 201, schema: dimensionDto },
    handler: async ({ session, body, db }) => createDimension(db, session, need(session, 'ADMIN', 'EDIT'), body)
  }),

  defineRoute({
    method: 'patch',
    url: '/v1/finance/dimensions/:id',
    tag: 'Finance',
    summary: 'Rename, activate or deactivate a cost centre or profit centre',
    auth: 'user',
    params: idParams,
    body: z.object({ name: z.string().trim().min(1).max(200).optional(), isActive: z.boolean().optional() }).refine(b => Object.keys(b).length > 0, 'Nothing to change'),
    success: { status: 200, schema: dimensionDto },
    handler: async ({ session, params, body, db }) => updateDimension(db, session, need(session, 'ADMIN', 'EDIT'), params.id, body)
  }),

  defineRoute({
    method: 'get',
    url: '/v1/finance/settings',
    tag: 'Finance',
    summary: 'The accounts the system postings use: retained earnings (year-end) and FX gain or loss (revaluation)',
    auth: 'user',
    success: { status: 200, schema: settingsDto },
    handler: async ({ session, db }) => getSettings(db, need(session, 'VIEW'))
  }),

  defineRoute({
    method: 'patch',
    url: '/v1/finance/settings',
    tag: 'Finance',
    summary: 'Change the retained earnings and FX gain or loss accounts',
    auth: 'user',
    body: z.object({ retainedEarningsAccountCode: z.string().trim().max(10), fxGainLossAccountCode: z.string().trim().max(10) }),
    success: { status: 200, schema: settingsDto },
    handler: async ({ session, body, db }) => updateSettings(db, session, need(session, 'ADMIN', 'EDIT'), body)
  }),

  // ---------- recurring journals (T-16g) ----------
  defineRoute({
    method: 'get',
    url: '/v1/finance/recurring-journals',
    tag: 'Finance',
    summary: 'Recurring journal templates of the active company (default D-39)',
    auth: 'user',
    success: { status: 200, schema: z.object({ data: z.array(templateDto) }) },
    handler: async ({ session, db }) => ({ data: await listTemplates(db, need(session, 'VIEW')) })
  }),

  defineRoute({
    method: 'post',
    url: '/v1/finance/recurring-journals',
    tag: 'Finance',
    summary: 'Add a recurring journal template; its lines must post as they stand',
    auth: 'user',
    idempotent: true,
    body: z.object({
      name: z.string().trim().min(1).max(200),
      voucherType: z.enum(MANUAL_JOURNAL_TYPES),
      reference: z.string().trim().max(100).default(''),
      narration: z.string().trim().min(1).max(1000),
      lines: z.array(lineInput).min(2).max(200),
      frequency: z.enum(RECURRING_FREQUENCIES),
      startDate: isoDate,
      endDate: isoDate.optional()
    }),
    success: { status: 201, schema: templateDto },
    handler: async ({ session, body, db }) => createTemplate(db, session, need(session, 'CREATE'), body)
  }),

  defineRoute({
    method: 'patch',
    url: '/v1/finance/recurring-journals/:id',
    tag: 'Finance',
    summary: 'Pause or resume a recurring journal template',
    auth: 'user',
    params: idParams,
    body: z.object({ isActive: z.boolean() }),
    success: { status: 200, schema: templateDto },
    handler: async ({ session, params, body, db }) => setTemplateActive(db, session, need(session, 'EDIT'), params.id, body.isActive)
  }),

  defineRoute({
    method: 'post',
    url: '/v1/finance/recurring-journals/run',
    tag: 'Finance',
    summary: 'Create the draft journals that are due up to a date (default today); nothing is posted',
    auth: 'user',
    idempotent: true,
    body: z.object({ asOf: isoDate.optional() }).optional(),
    success: {
      status: 200,
      schema: z.object({
        asOf: isoDate,
        created: z.array(z.object({ templateId: z.uuid(), template: z.string(), journalId: z.uuid(), number: z.string(), postingDate: isoDate })),
        skipped: z.array(z.object({ templateId: z.uuid(), template: z.string(), runDate: isoDate, errors: z.array(z.string()) }))
      })
    },
    handler: async ({ session, body, db }) => runDueTemplates(db, session, need(session, 'CREATE'), body?.asOf ?? today())
  }),

  // ---------- FX revaluation and intercompany (T-16h) ----------
  defineRoute({
    method: 'post',
    url: '/v1/finance/fx-revaluation',
    tag: 'Finance',
    summary: 'Revalue foreign-currency balances at the period-end closing rate; reversed automatically on the next day (default D-38)',
    auth: 'user',
    idempotent: true,
    body: z.object({ periodId: z.uuid() }),
    success: { status: 200, schema: z.object({ revaluation: journalDto.nullable(), reversal: journalDto.nullable() }) },
    handler: async ({ session, body, db }) => revalueForeignBalances(db, session, need(session, 'POST'), body.periodId)
  }),

  defineRoute({
    method: 'get',
    url: '/v1/finance/intercompany',
    tag: 'Finance',
    summary: 'Posted balances of the active company per intercompany counterparty (tagging only; no matching or elimination yet)',
    auth: 'user',
    query: z.object({ asOf: isoDate.optional() }),
    success: {
      status: 200,
      schema: z.object({ data: z.array(z.object({ counterpartyCode: z.string(), counterpartyName: z.string(), lines: z.number().int(), debit: amount, credit: amount, balance: amount })) })
    },
    handler: async ({ session, query, db }) => ({ data: await intercompanyBalances(db, need(session, 'VIEW'), query.asOf) })
  })
];
