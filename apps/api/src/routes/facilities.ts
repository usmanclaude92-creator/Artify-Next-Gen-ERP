import { z } from 'zod';
import type { Database } from '../db/connect.ts';
import { facilityStatus, facilityType, guaranteeType, instrumentKind, instrumentStatus, lcDrawingStatus } from '../db/schema.ts';
import { defineRoute } from '../route.ts';
import { canDoTreasury, treasuryCompany } from '../treasury/common.ts';
import {
  addDrawing,
  amendInstrument,
  cancelInstrument,
  closeFacility,
  createFacility,
  createInstrument,
  decideAmendment,
  decideDrawing,
  decideInstrument,
  endInstrument,
  expiringList,
  facilityExposureReport,
  getFacilityDto,
  getInstrumentDto,
  issueInstrument,
  listFacilities,
  listInstruments,
  recordUtilisation,
  submitInstrument,
  updateFacility
} from '../treasury/facilities.ts';
import { idParams, isoDate } from './finance.ts';

// Plan T-19g (docs/adr/0008-t19-banking-treasury-plan.md section 29, defaults D-188 to D-197): bank facilities, guarantees and letters
// of credit, records only. Reading needs `view` in treasury.

const TAG = 'Banking and treasury';
const positive = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a positive amount with at most 3 decimals');
const percent = z.string().regex(/^\d{1,3}(\.\d{1,4})?$/, 'Use a percentage with at most 4 decimals');
const text = (max: number) => z.string().trim().max(max);
const reasonBody = z.object({ reason: z.string().trim().min(3).max(500) });
const noteBody = z.object({ note: text(500).optional() });

const facilitySchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  bankId: z.uuid(),
  bankCode: z.string(),
  bankName: z.string(),
  facilityType: z.enum(facilityType.enumValues),
  bankReference: z.string(),
  currency: z.string(),
  limitAmount: z.string(),
  utilisedAmount: z.string(),
  headroom: z.string(),
  liveInstruments: z.number(),
  openInstruments: z.number(),
  advisedUtilisation: z.object({ asOfDate: isoDate, amount: z.string(), note: z.string(), createdByLabel: z.string() }).nullable(),
  startDate: isoDate,
  expiryDate: isoDate,
  marginPercent: z.string().nullable(),
  ratePercent: z.string().nullable(),
  collateral: z.string(),
  bankAccountId: z.uuid().nullable(),
  bankAccountCode: z.string().nullable(),
  status: z.enum(facilityStatus.enumValues),
  createdByLabel: z.string(),
  updatedByLabel: z.string().nullable(),
  updatedAt: z.string().nullable(),
  closedAt: z.string().nullable(),
  reason: z.string().nullable(),
  createdAt: z.string()
});

const instrumentSchema = z.object({
  id: z.uuid(),
  kind: z.enum(instrumentKind.enumValues),
  number: z.string().nullable(),
  facilityId: z.uuid(),
  facilityCode: z.string(),
  facilityName: z.string(),
  guaranteeType: z.enum(guaranteeType.enumValues).nullable(),
  beneficiary: z.string(),
  customerId: z.uuid().nullable(),
  customerName: z.string().nullable(),
  supplierId: z.uuid().nullable(),
  supplierName: z.string().nullable(),
  purchaseOrderId: z.uuid().nullable(),
  purchaseOrderNumber: z.string().nullable(),
  purpose: z.string(),
  currency: z.string(),
  amount: z.string(),
  tolerancePercent: z.string(),
  ceiling: z.string(),
  drawnAmount: z.string(),
  settledAmount: z.string(),
  utilisedAmount: z.string(),
  issueDate: isoDate,
  expiryDate: isoDate,
  claimExpiryDate: isoDate.nullable(),
  effectiveExpiry: isoDate,
  latestShipmentDate: isoDate.nullable(),
  incoterm: z.string(),
  port: z.string(),
  bankReference: z.string().nullable(),
  status: z.enum(instrumentStatus.enumValues),
  pendingAmendment: z.object({ amount: z.string().nullable(), expiryDate: isoDate.nullable(), reason: z.string() }).nullable(),
  amendedAt: z.string().nullable(),
  claimAmount: z.string().nullable(),
  endDate: isoDate.nullable(),
  reason: z.string().nullable(),
  createdBy: z.uuid(),
  createdByLabel: z.string(),
  approvedByLabel: z.string().nullable(),
  issuedByLabel: z.string().nullable(),
  endedByLabel: z.string().nullable(),
  createdAt: z.string(),
  drawings: z.array(
    z.object({
      id: z.uuid(),
      drawingDate: isoDate,
      amount: z.string(),
      reference: z.string(),
      supplierInvoiceId: z.uuid().nullable(),
      supplierInvoiceNumber: z.string().nullable(),
      status: z.enum(lcDrawingStatus.enumValues),
      settledDate: isoDate.nullable(),
      reason: z.string().nullable(),
      createdByLabel: z.string(),
      settledByLabel: z.string().nullable()
    })
  )
});

const facilityBody = z.object({
  code: text(20).min(1),
  name: text(100).min(1),
  bankId: z.uuid(),
  facilityType: z.enum(facilityType.enumValues),
  bankReference: text(60).optional(),
  limitAmount: positive,
  startDate: isoDate,
  expiryDate: isoDate,
  marginPercent: percent.nullable().optional(),
  ratePercent: percent.nullable().optional(),
  collateral: text(500).optional(),
  bankAccountId: z.uuid().nullable().optional()
});

const instrumentBody = z.object({
  facilityId: z.uuid(),
  amount: positive,
  issueDate: isoDate,
  expiryDate: isoDate,
  beneficiary: text(200).optional(),
  purpose: text(500).optional()
});
const guaranteeBody = instrumentBody.extend({ guaranteeType: z.enum(guaranteeType.enumValues), customerId: z.uuid().nullable().optional(), claimExpiryDate: isoDate.nullable().optional() });
const lcBody = instrumentBody.extend({
  supplierId: z.uuid(),
  purchaseOrderId: z.uuid().nullable().optional(),
  tolerancePercent: z.string().regex(/^\d{1,2}(\.\d{1,2})?$/, 'Use a percentage with at most 2 decimals').optional(),
  latestShipmentDate: isoDate.nullable().optional(),
  incoterm: text(20).optional(),
  port: text(100).optional()
});

const drawingParams = z.object({ id: z.uuid(), drawingId: z.uuid() });

export function facilityRoutes(_db: Database) {
  const ofKind = (kind: 'GUARANTEE' | 'LC') => {
    const base = kind === 'GUARANTEE' ? '/v1/treasury/guarantees' : '/v1/treasury/letters-of-credit';
    const name = kind === 'GUARANTEE' ? 'guarantee' : 'letter of credit';
    return [
      defineRoute({
        method: 'get',
        url: base,
        tag: TAG,
        summary: `Bank ${name}s, newest first`,
        auth: 'user',
        query: z.object({ status: z.enum(instrumentStatus.enumValues).optional(), facilityId: z.uuid().optional() }),
        success: { status: 200, schema: z.object({ data: z.array(instrumentSchema) }) },
        handler: async ({ session, db, query }) => ({ data: await listInstruments(db, treasuryCompany(session, 'view'), { kind, ...query }) })
      }),
      defineRoute({
        method: 'get',
        url: `${base}/:id`,
        tag: TAG,
        summary: `A ${name}`,
        auth: 'user',
        params: idParams,
        success: { status: 200, schema: instrumentSchema },
        handler: async ({ session, db, params }) => getInstrumentDto(db, treasuryCompany(session, 'view'), params.id)
      }),
      defineRoute({
        method: 'post',
        url: `${base}/:id/submit`,
        tag: TAG,
        summary: `Send a draft ${name} for approval (one request on its amount); its creator only`,
        auth: 'user',
        idempotent: true,
        params: idParams,
        success: { status: 200, schema: instrumentSchema },
        handler: async ({ session, db, params }) => submitInstrument(db, session, treasuryCompany(session, 'instrument.enter'), params.id)
      }),
      defineRoute({
        method: 'post',
        url: `${base}/:id/approve`,
        tag: TAG,
        summary: `Approve a ${name} within your limit and the facility's headroom; not your own entry (D-191, D-195). Gives its number`,
        auth: 'user',
        idempotent: true,
        params: idParams,
        body: noteBody,
        success: { status: 200, schema: instrumentSchema },
        handler: async ({ session, db, params, body }) => decideInstrument(db, session, treasuryCompany(session, 'instrument.approve'), params.id, true, body.note)
      }),
      defineRoute({
        method: 'post',
        url: `${base}/:id/reject`,
        tag: TAG,
        summary: `Reject a submitted ${name}; it returns to draft`,
        auth: 'user',
        idempotent: true,
        params: idParams,
        body: noteBody,
        success: { status: 200, schema: instrumentSchema },
        handler: async ({ session, db, params, body }) => decideInstrument(db, session, treasuryCompany(session, 'instrument.approve'), params.id, false, body.note)
      }),
      defineRoute({
        method: 'post',
        url: `${base}/:id/issue`,
        tag: TAG,
        summary: `Record that the bank ${kind === 'LC' ? 'opened the letter of credit' : 'issued the guarantee'}, with its reference`,
        auth: 'user',
        idempotent: true,
        params: idParams,
        body: z.object({ bankReference: text(60).min(1) }),
        success: { status: 200, schema: instrumentSchema },
        handler: async ({ session, db, params, body }) => issueInstrument(db, session, treasuryCompany(session, 'instrument.enter'), params.id, body.bankReference)
      }),
      defineRoute({
        method: 'post',
        url: `${base}/:id/amend`,
        tag: TAG,
        summary: `Ask to change the amount or expiry of an issued ${name}: a new approval on the new amount (D-192)`,
        auth: 'user',
        idempotent: true,
        params: idParams,
        body: z.object({ amount: positive.optional(), expiryDate: isoDate.optional(), reason: z.string().trim().min(3).max(500) }),
        success: { status: 200, schema: instrumentSchema },
        handler: async ({ session, db, params, body }) => amendInstrument(db, session, treasuryCompany(session, 'instrument.enter'), params.id, body)
      }),
      defineRoute({
        method: 'post',
        url: `${base}/:id/amendment/approve`,
        tag: TAG,
        summary: 'Approve the pending amendment within your limit and the headroom; not by whoever asked for it (D-192, D-195)',
        auth: 'user',
        idempotent: true,
        params: idParams,
        body: noteBody,
        success: { status: 200, schema: instrumentSchema },
        handler: async ({ session, db, params, body }) => decideAmendment(db, session, treasuryCompany(session, 'instrument.approve'), params.id, 'approve', body.note)
      }),
      defineRoute({
        method: 'post',
        url: `${base}/:id/amendment/reject`,
        tag: TAG,
        summary: 'Reject the pending amendment; the old values stay',
        auth: 'user',
        idempotent: true,
        params: idParams,
        body: noteBody,
        success: { status: 200, schema: instrumentSchema },
        handler: async ({ session, db, params, body }) => decideAmendment(db, session, treasuryCompany(session, 'instrument.approve'), params.id, 'reject', body.note)
      }),
      defineRoute({
        method: 'post',
        url: `${base}/:id/amendment/cancel`,
        tag: TAG,
        summary: 'Withdraw the pending amendment',
        auth: 'user',
        idempotent: true,
        params: idParams,
        body: noteBody,
        success: { status: 200, schema: instrumentSchema },
        handler: async ({ session, db, params, body }) => decideAmendment(db, session, treasuryCompany(session, 'instrument.enter'), params.id, 'cancel', body.note)
      }),
      defineRoute({
        method: 'post',
        url: `${base}/:id/expire`,
        tag: TAG,
        summary: `Mark an issued ${name} expired, on or after its ${kind === 'GUARANTEE' ? 'claim expiry (or expiry)' : 'expiry'}`,
        auth: 'user',
        idempotent: true,
        params: idParams,
        body: z.object({ endDate: isoDate, reason: text(500).optional() }),
        success: { status: 200, schema: instrumentSchema },
        handler: async ({ session, db, params, body }) => endInstrument(db, session, treasuryCompany(session, 'instrument.enter'), params.id, 'EXPIRED', body)
      }),
      defineRoute({
        method: 'post',
        url: `${base}/:id/cancel`,
        tag: TAG,
        summary: kind === 'GUARANTEE' ? 'Cancel a guarantee not yet issued, with a reason' : 'Cancel a letter of credit not yet opened, or an opened one with no drawings (approvers only), with a reason',
        auth: 'user',
        idempotent: true,
        params: idParams,
        body: reasonBody,
        success: { status: 200, schema: instrumentSchema },
        handler: async ({ session, db, params, body }) => cancelInstrument(db, session, treasuryCompany(session, 'instrument.enter'), params.id, body.reason, canDoTreasury(session, 'instrument.approve'))
      })
    ];
  };

  return [
    // ---------- facilities (D-189, D-190) ----------
    defineRoute({
      method: 'get',
      url: '/v1/treasury/facilities',
      tag: TAG,
      summary: 'Bank facilities with their utilisation and headroom, computed on request (D-190)',
      auth: 'user',
      success: { status: 200, schema: z.object({ data: z.array(facilitySchema) }) },
      handler: async ({ session, db }) => ({ data: await listFacilities(db, treasuryCompany(session, 'view')) })
    }),
    defineRoute({
      method: 'get',
      url: '/v1/treasury/facilities/exposure',
      tag: TAG,
      summary: 'Utilisation and headroom per active facility and per bank (D-197); read only',
      auth: 'user',
      success: {
        status: 200,
        schema: z.object({
          facilities: z.array(facilitySchema),
          byBank: z.array(z.object({ bankId: z.uuid(), bankCode: z.string(), bankName: z.string(), limitAmount: z.string(), utilisedAmount: z.string(), headroom: z.string(), facilities: z.number() })),
          totals: z.object({ limitAmount: z.string(), utilisedAmount: z.string(), headroom: z.string() })
        })
      },
      handler: async ({ session, db }) => facilityExposureReport(db, treasuryCompany(session, 'view'))
    }),
    defineRoute({
      method: 'get',
      url: '/v1/treasury/facilities/:id',
      tag: TAG,
      summary: 'A bank facility',
      auth: 'user',
      params: idParams,
      success: { status: 200, schema: facilitySchema },
      handler: async ({ session, db, params }) => getFacilityDto(db, treasuryCompany(session, 'view'), params.id)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/treasury/facilities',
      tag: TAG,
      summary: 'Set up a facility with one of the company’s banks (D-189); nothing posts (D-188)',
      auth: 'user',
      idempotent: true,
      body: facilityBody,
      success: { status: 201, schema: facilitySchema },
      handler: async ({ session, db, body }) => createFacility(db, session, treasuryCompany(session, 'facility.manage'), body)
    }),
    defineRoute({
      method: 'patch',
      url: '/v1/treasury/facilities/:id',
      tag: TAG,
      summary: 'Change a facility; a change of limit or expiry needs a reason, and the limit never goes below what live instruments use',
      auth: 'user',
      params: idParams,
      body: z.object({
        name: text(100).min(1).optional(),
        bankReference: text(60).optional(),
        limitAmount: positive.optional(),
        expiryDate: isoDate.optional(),
        marginPercent: percent.nullable().optional(),
        ratePercent: percent.nullable().optional(),
        collateral: text(500).optional(),
        bankAccountId: z.uuid().nullable().optional(),
        reason: text(500).optional()
      }),
      success: { status: 200, schema: facilitySchema },
      handler: async ({ session, db, params, body }) => updateFacility(db, session, treasuryCompany(session, 'facility.manage'), params.id, body)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/treasury/facilities/:id/close',
      tag: TAG,
      summary: 'Close a facility with no guarantee or letter of credit open on it; final',
      auth: 'user',
      idempotent: true,
      params: idParams,
      body: reasonBody,
      success: { status: 200, schema: facilitySchema },
      handler: async ({ session, db, params, body }) => closeFacility(db, session, treasuryCompany(session, 'facility.manage'), params.id, body.reason)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/treasury/facilities/:id/utilisation',
      tag: TAG,
      summary: 'Record the utilisation of a loan or revolving line as advised by the bank (D-190)',
      auth: 'user',
      idempotent: true,
      params: idParams,
      body: z.object({ asOfDate: isoDate, amount: z.string().regex(/^\d{1,15}(\.\d{1,3})?$/), note: text(500).optional() }),
      success: { status: 200, schema: facilitySchema },
      handler: async ({ session, db, params, body }) => recordUtilisation(db, session, treasuryCompany(session, 'facility.manage'), params.id, body)
    }),
    // ---------- guarantees (D-191, D-192) ----------
    defineRoute({
      method: 'post',
      url: '/v1/treasury/guarantees',
      tag: TAG,
      summary: 'Enter a draft bank guarantee given by the company on a guarantee line (D-191)',
      auth: 'user',
      idempotent: true,
      body: guaranteeBody,
      success: { status: 201, schema: instrumentSchema },
      handler: async ({ session, db, body }) => createInstrument(db, session, treasuryCompany(session, 'instrument.enter'), 'GUARANTEE', body)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/treasury/guarantees/:id/release',
      tag: TAG,
      summary: 'Record that the beneficiary returned an issued guarantee',
      auth: 'user',
      idempotent: true,
      params: idParams,
      body: z.object({ endDate: isoDate, reason: text(500).optional() }),
      success: { status: 200, schema: instrumentSchema },
      handler: async ({ session, db, params, body }) => endInstrument(db, session, treasuryCompany(session, 'instrument.enter'), params.id, 'RELEASED', body)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/treasury/guarantees/:id/claim',
      tag: TAG,
      summary: 'Record a claim under an issued guarantee, within its amount; recorded only, nothing posts (D-188, D-192)',
      auth: 'user',
      idempotent: true,
      params: idParams,
      body: z.object({ endDate: isoDate, claimAmount: positive, reason: z.string().trim().min(3).max(500) }),
      success: { status: 200, schema: instrumentSchema },
      handler: async ({ session, db, params, body }) => endInstrument(db, session, treasuryCompany(session, 'instrument.approve'), params.id, 'CLAIMED', body)
    }),
    ...ofKind('GUARANTEE'),
    // ---------- letters of credit (D-193, D-194) ----------
    defineRoute({
      method: 'post',
      url: '/v1/treasury/letters-of-credit',
      tag: TAG,
      summary: 'Enter a draft import letter of credit for a supplier on an LC line (D-193)',
      auth: 'user',
      idempotent: true,
      body: lcBody,
      success: { status: 201, schema: instrumentSchema },
      handler: async ({ session, db, body }) => createInstrument(db, session, treasuryCompany(session, 'instrument.enter'), 'LC', body)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/treasury/letters-of-credit/:id/close',
      tag: TAG,
      summary: 'Close an opened letter of credit: fully drawn and settled, or with a reason (D-194)',
      auth: 'user',
      idempotent: true,
      params: idParams,
      body: z.object({ endDate: isoDate, reason: text(500).optional() }),
      success: { status: 200, schema: instrumentSchema },
      handler: async ({ session, db, params, body }) => endInstrument(db, session, treasuryCompany(session, 'instrument.enter'), params.id, 'CLOSED', body)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/treasury/letters-of-credit/:id/drawings',
      tag: TAG,
      summary: 'Accept a drawing (documents presented) within the LC amount plus tolerance (D-194); recorded only',
      auth: 'user',
      idempotent: true,
      params: idParams,
      body: z.object({ drawingDate: isoDate, amount: positive, reference: text(60).optional(), supplierInvoiceId: z.uuid().nullable().optional() }),
      success: { status: 201, schema: instrumentSchema },
      handler: async ({ session, db, params, body }) => addDrawing(db, session, treasuryCompany(session, 'instrument.enter'), params.id, body)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/treasury/letters-of-credit/:id/drawings/:drawingId/settle',
      tag: TAG,
      summary: 'Record that the bank settled a drawing (the supplier invoice is still paid by a supplier payment)',
      auth: 'user',
      idempotent: true,
      params: drawingParams,
      body: z.object({ settledDate: isoDate.optional() }),
      success: { status: 200, schema: instrumentSchema },
      handler: async ({ session, db, params, body }) => decideDrawing(db, session, treasuryCompany(session, 'instrument.enter'), params.id, params.drawingId, 'settle', body)
    }),
    defineRoute({
      method: 'post',
      url: '/v1/treasury/letters-of-credit/:id/drawings/:drawingId/cancel',
      tag: TAG,
      summary: 'Cancel an accepted drawing with a reason',
      auth: 'user',
      idempotent: true,
      params: drawingParams,
      body: reasonBody,
      success: { status: 200, schema: instrumentSchema },
      handler: async ({ session, db, params, body }) => decideDrawing(db, session, treasuryCompany(session, 'instrument.enter'), params.id, params.drawingId, 'cancel', body)
    }),
    ...ofKind('LC'),
    // ---------- expiring list (D-197) ----------
    defineRoute({
      method: 'get',
      url: '/v1/treasury/instruments/expiring',
      tag: TAG,
      summary: 'Live guarantees and letters of credit, and active facilities, expiring within N days (default 30) or past; read only',
      auth: 'user',
      query: z.object({ days: z.coerce.number().int().min(0).max(366).default(30) }),
      success: {
        status: 200,
        schema: z.object({
          today: isoDate,
          days: z.number(),
          instruments: z.array(z.object({ id: z.uuid(), kind: z.enum(instrumentKind.enumValues), number: z.string().nullable(), beneficiary: z.string(), amount: z.string(), status: z.enum(instrumentStatus.enumValues), facilityCode: z.string(), expiryDate: isoDate, daysLeft: z.number(), overdue: z.boolean() })),
          facilities: z.array(z.object({ id: z.uuid(), code: z.string(), name: z.string(), facilityType: z.enum(facilityType.enumValues), limitAmount: z.string(), expiryDate: isoDate, daysLeft: z.number(), overdue: z.boolean() }))
        })
      },
      handler: async ({ session, db, query }) => expiringList(db, treasuryCompany(session, 'view'), query.days)
    })
  ];
}
