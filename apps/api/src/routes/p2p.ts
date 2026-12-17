import { z } from 'zod';
import type { Database } from '../db/connect.ts';
import { canP2P } from '@artify/domain';
import { inspectionStatus, p2pDocumentStatus, poLineType, purchaseOrderStatus, supplierNoteKind, purchaseRequisitionStatus, supplierStatus } from '../db/schema.ts';
import { p2pCompany } from '../p2p/common.ts';
import { cancelRequisition, convertRequisition, createRequisition, decideRequisition, getRequisition, listRequisitions, prDto, submitRequisition, updateRequisition } from '../p2p/requisitions.ts';
import {
  cancelInvoice,
  cancelReceipt,
  createInvoice,
  createReceipt,
  decideOverride,
  getInvoiceDto,
  getReceiptDto,
  holdInvoice,
  inspectReceipt,
  listInvoices,
  listOpenItems,
  listPostingEvents,
  listReceipts,
  matchDraftInvoice,
  postInvoice,
  postReceipt,
  reconciliation,
  reverseInvoice,
  reverseReceipt,
  submitOverride
} from '../p2p/documents.ts';
import {
  cancelPurchaseOrder,
  closePurchaseOrder,
  createPurchaseOrder,
  createSupplier,
  decidePurchaseOrder,
  getPurchaseOrder,
  issuePurchaseOrder,
  listPurchaseOrders,
  listSuppliers,
  poDto,
  submitPurchaseOrder,
  updatePurchaseOrder,
  updateSupplier
} from '../p2p/purchasing.ts';
import { cancelNote, cancelReturn, createNote, createReturn, getNoteDto, getReturnDto, listNotes, listReturns, postNote, postReturn, reverseNote, reverseReturn } from '../p2p/returns.ts';
import { payablesAging, payablesProposal } from '../p2p/payables.ts';
import { defineRoute } from '../route.ts';
import { idParams, isoDate } from './finance.ts';

// Plan T-17a (docs/adr/0006-t17-procure-to-pay-plan.md, defaults D-40 to D-55): suppliers, purchase orders, goods receipts,
// supplier invoices with three-way match, the AP sub-ledger and the posting events that link each document to its journal.
// Every action is authorised from the session's roles in the active company (P2P_ROLE_ACTIONS) and audited in its transaction.

const money = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use an amount with at most 3 decimals, for example 1000.000');
const quantity = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a quantity with at most 3 decimals (default D-51)');
const price = z.string().regex(/^\d{1,12}(\.\d{1,6})?$/, 'Use a unit price with at most 6 decimals (default D-51)');
const code = z.string().trim().min(1).max(40);
const reasonBody = z.object({ reason: z.string().trim().min(3).max(500) });
const noteBody = z.object({ note: z.string().trim().max(500).optional() });
const rejectBody = z.object({ note: z.string().trim().min(3).max(500) });

const supplierInput = z.object({
  code: z.string().trim().min(1).max(20),
  name: z.string().trim().min(1).max(200),
  nameAr: z.string().trim().max(200).optional(),
  vatNumber: z.string().trim().min(3).max(30).optional(),
  crNumber: z.string().trim().max(30).optional(),
  country: z.string().trim().min(2).max(60),
  paymentTermsDays: z.number().int().min(0).max(365),
  /** T-17f (D-76): the invoicing currency, ISO 4217; the base currency when left out. */
  currency: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, 'Use a three-letter currency code, for example USD')
    .optional()
});
const supplierPatch = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  nameAr: z.string().trim().max(200).optional(),
  vatNumber: z.string().trim().min(3).max(30).optional(),
  crNumber: z.string().trim().max(30).optional(),
  paymentTermsDays: z.number().int().min(0).max(365).optional(),
  status: z.enum(supplierStatus.enumValues).optional()
});
const supplierDto = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  nameAr: z.string().nullable(),
  vatNumber: z.string().nullable(),
  crNumber: z.string().nullable(),
  country: z.string(),
  currency: z.string(),
  paymentTermsDays: z.number().int(),
  status: z.enum(supplierStatus.enumValues)
});

const poInput = z.object({
  supplierId: z.uuid(),
  orderDate: isoDate,
  notes: z.string().trim().max(1000).optional(),
  lines: z
    .array(
      z.object({
        description: z.string().trim().min(1).max(300),
        quantity,
        uom: z.string().trim().min(1).max(20),
        unitPrice: price,
        taxCode: code,
        accountCode: code,
        costCenter: code.optional(),
        profitCenter: code.optional(),
        lineType: z.enum(poLineType.enumValues).optional(),
        inspectionRequired: z.boolean().optional()
      })
    )
    .min(1)
    .max(200)
});
const poDtoSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  supplierId: z.uuid(),
  supplierName: z.string(),
  currency: z.string(),
  orderDate: isoDate,
  status: z.enum(purchaseOrderStatus.enumValues),
  netTotal: z.string(),
  vatTotal: z.string(),
  grossTotal: z.string(),
  exchangeRate: z.string(),
  baseGrossTotal: z.string(),
  notes: z.string(),
  approvalRequestId: z.uuid().nullable(),
  approvedByLabel: z.string().nullable(),
  issuedAt: z.string().nullable(),
  closedByLabel: z.string().nullable(),
  closedAt: z.string().nullable(),
  closeReason: z.string().nullable(),
  createdByLabel: z.string(),
  requisitionId: z.uuid().nullable(),
  requisitionNumber: z.string().nullable(),
  lines: z.array(
    z.object({
      id: z.uuid(),
      lineNo: z.number().int(),
      description: z.string(),
      quantity: z.string(),
      uom: z.string(),
      unitPrice: z.string(),
      netAmount: z.string(),
      taxCode: z.string(),
      vatRate: z.string(),
      vatAmount: z.string(),
      accountCode: z.string(),
      costCenter: z.string().nullable(),
      profitCenter: z.string().nullable(),
      receivedQty: z.string(),
      receivedValue: z.string(),
      invoicedQty: z.string(),
      clearedValue: z.string(),
      receivedBase: z.string(),
      clearedBase: z.string(),
      requisitionLineId: z.uuid().nullable(),
      lineType: z.enum(poLineType.enumValues),
      inspectionRequired: z.boolean()
    })
  )
});

const receiptInput = z.object({
  poId: z.uuid(),
  receiptDate: isoDate,
  deliveryNote: z.string().trim().max(100).optional(),
  lines: z
    .array(z.object({ poLineId: z.uuid(), quantityAccepted: quantity, quantityRejected: quantity.optional() }))
    .min(1)
    .max(200)
});
const receiptDto = z.object({
  id: z.uuid(),
  number: z.string(),
  poId: z.uuid(),
  poNumber: z.string(),
  currency: z.string(),
  exchangeRate: z.string(),
  receiptDate: isoDate,
  deliveryNote: z.string(),
  status: z.enum(p2pDocumentStatus.enumValues),
  journalId: z.uuid().nullable(),
  reversalJournalId: z.uuid().nullable(),
  createdByLabel: z.string(),
  postedByLabel: z.string().nullable(),
  lines: z.array(
    z.object({
      id: z.uuid(),
      lineNo: z.number().int(),
      poLineId: z.uuid(),
      poLineNo: z.number().int(),
      description: z.string(),
      lineType: z.enum(poLineType.enumValues),
      quantityAccepted: z.string(),
      quantityRejected: z.string(),
      value: z.string(),
      baseValue: z.string(),
      inspection: z.enum(inspectionStatus.enumValues),
      inspectionNote: z.string(),
      inspectedByLabel: z.string().nullable(),
      inspectedAt: z.string().nullable()
    })
  )
});
const inspectionInput = z.object({
  lines: z
    .array(z.object({ lineId: z.uuid(), quantityAccepted: quantity, quantityRejected: quantity, note: z.string().trim().max(300).optional() }))
    .min(1)
    .max(200)
});

const invoiceInput = z.object({
  poId: z.uuid(),
  supplierInvoiceNo: z.string().trim().min(1).max(50),
  invoiceDate: isoDate,
  postingDate: isoDate.optional(),
  statedNet: money,
  statedVat: money,
  statedGross: money,
  lines: z
    .array(z.object({ poLineId: z.uuid(), quantity, unitPrice: price, taxCode: code.optional() }))
    .min(1)
    .max(200)
});
const invoiceDto = z.object({
  id: z.uuid(),
  number: z.string(),
  supplierId: z.uuid(),
  supplierName: z.string(),
  poId: z.uuid(),
  poNumber: z.string(),
  supplierInvoiceNo: z.string(),
  invoiceDate: isoDate,
  postingDate: isoDate,
  dueDate: isoDate.nullable(),
  currency: z.string(),
  statedNet: z.string(),
  statedVat: z.string(),
  statedGross: z.string(),
  exchangeRate: z.string(),
  baseGross: z.string(),
  status: z.enum(p2pDocumentStatus.enumValues),
  onHold: z.boolean(),
  matchOutcome: z.string().nullable(),
  overrideRequestId: z.uuid().nullable(),
  overrideStatus: z.string().nullable(),
  journalId: z.uuid().nullable(),
  reversalJournalId: z.uuid().nullable(),
  createdByLabel: z.string(),
  postedByLabel: z.string().nullable(),
  lines: z.array(
    z.object({
      id: z.uuid(),
      lineNo: z.number().int(),
      poLineId: z.uuid(),
      description: z.string(),
      quantity: z.string(),
      unitPrice: z.string(),
      taxCode: z.string(),
      vatRate: z.string(),
      netAmount: z.string(),
      vatAmount: z.string(),
      clearing: z.string(),
      clearingBase: z.string()
    })
  )
});
const matchDto = z.object({
  outcome: z.enum(['MATCHED', 'WITHIN_TOLERANCE', 'EXCEPTION']),
  errors: z.array(z.string()),
  exceptions: z.array(z.string()),
  differences: z.array(z.string()),
  lines: z.array(z.object({ lineNo: z.number().int(), net: z.string(), vat: z.string() })),
  computed: z.object({ net: z.string(), vat: z.string(), gross: z.string() })
});
const openItemDto = z.object({
  id: z.uuid(),
  documentType: z.enum(['INVOICE', 'CREDIT_NOTE', 'DEBIT_NOTE']),
  invoiceId: z.uuid(),
  invoiceNumber: z.string(),
  supplierInvoiceNo: z.string(),
  creditNoteId: z.uuid().nullable(),
  documentNumber: z.string(),
  supplierId: z.uuid(),
  supplierName: z.string(),
  documentDate: isoDate,
  dueDate: isoDate,
  currency: z.string(),
  amount: z.string(),
  baseAmount: z.string(),
  settledAmount: z.string(),
  settledBase: z.string(),
  outstandingBase: z.string(),
  outstanding: z.string(),
  status: z.enum(['OPEN', 'CLOSED', 'REVERSED']),
  onHold: z.boolean()
});
// Purchase returns and supplier credit / debit notes (plan T-17d, defaults D-60 to D-67).
const returnInput = z.object({
  receiptId: z.uuid(),
  returnDate: isoDate,
  reason: z.string().trim().min(3).max(500),
  lines: z.array(z.object({ receiptLineId: z.uuid(), quantity })).min(1).max(200)
});
const returnDto = z.object({
  id: z.uuid(),
  number: z.string(),
  poId: z.uuid(),
  poNumber: z.string(),
  receiptId: z.uuid(),
  receiptNumber: z.string(),
  returnDate: isoDate,
  reason: z.string(),
  status: z.enum(p2pDocumentStatus.enumValues),
  journalId: z.uuid().nullable(),
  reversalJournalId: z.uuid().nullable(),
  createdByLabel: z.string(),
  postedByLabel: z.string().nullable(),
  value: z.string(),
  lines: z.array(z.object({ id: z.uuid(), lineNo: z.number(), receiptLineId: z.uuid(), poLineId: z.uuid(), poLineNo: z.number(), description: z.string(), unitPrice: z.string(), quantity: z.string(), value: z.string() }))
});
const noteInput = z.object({
  kind: z.enum(supplierNoteKind.enumValues),
  invoiceId: z.uuid(),
  supplierDocumentNo: z.string().trim().max(50).optional(),
  documentDate: isoDate,
  postingDate: isoDate.optional(),
  reason: z.string().trim().min(3).max(500),
  statedNet: money.optional(),
  statedVat: money.optional(),
  statedGross: money.optional(),
  lines: z.array(z.object({ invoiceLineId: z.uuid(), quantity, netAmount: money })).min(1).max(200)
});
const noteDto = z.object({
  id: z.uuid(),
  number: z.string(),
  kind: z.enum(supplierNoteKind.enumValues),
  supplierId: z.uuid(),
  supplierName: z.string(),
  invoiceId: z.uuid(),
  invoiceNumber: z.string(),
  supplierInvoiceNo: z.string(),
  poId: z.uuid(),
  poNumber: z.string(),
  supplierDocumentNo: z.string(),
  documentDate: isoDate,
  postingDate: isoDate,
  currency: z.string(),
  reason: z.string(),
  statedNet: z.string(),
  statedVat: z.string(),
  statedGross: z.string(),
  status: z.enum(p2pDocumentStatus.enumValues),
  journalId: z.uuid().nullable(),
  reversalJournalId: z.uuid().nullable(),
  createdByLabel: z.string(),
  postedByLabel: z.string().nullable(),
  lines: z.array(
    z.object({ id: z.uuid(), lineNo: z.number(), invoiceLineId: z.uuid(), invoiceLineNo: z.number(), poLineId: z.uuid(), description: z.string(), quantity: z.string(), taxCode: z.string(), vatRate: z.string(), netAmount: z.string(), vatAmount: z.string(), clearing: z.string() })
  )
});
const bucketAmounts = z.object({ CURRENT: z.string(), DAYS_1_30: z.string(), DAYS_31_60: z.string(), DAYS_61_90: z.string(), OVER_90: z.string() });
const agingDto = z.object({
  currency: z.string(),
  asOf: z.string(),
  rows: z.array(z.object({ supplierId: z.uuid(), supplierName: z.string(), currency: z.string(), buckets: bucketAmounts, total: z.string(), baseBuckets: bucketAmounts, baseTotal: z.string() })),
  baseBuckets: bucketAmounts,
  baseTotal: z.string()
});
const payableItemDto = z.object({
  id: z.uuid(),
  documentType: z.enum(['INVOICE', 'CREDIT_NOTE', 'DEBIT_NOTE']),
  documentNumber: z.string(),
  invoiceNumber: z.string(),
  supplierId: z.uuid(),
  supplierName: z.string(),
  dueDate: z.string(),
  currency: z.string(),
  amount: z.string(),
  baseAmount: z.string(),
  onHold: z.boolean()
});
const proposalDto = z.object({
  currency: z.string(),
  payBy: z.string(),
  groups: z.array(
    z.object({
      supplierId: z.uuid(),
      supplierName: z.string(),
      currency: z.string(),
      items: z.array(payableItemDto),
      amount: z.string(),
      baseAmount: z.string(),
      proposed: z.boolean(),
      exclusion: z.enum(['CREDIT_EXCEEDS_DUE']).nullable()
    })
  ),
  held: z.array(payableItemDto),
  totals: z.array(z.object({ currency: z.string(), amount: z.string(), baseAmount: z.string() })),
  baseTotal: z.string()
});
const reconciliationDto = z.object({
  currency: z.string(),
  payables: z.object({
    accountCode: z.string(),
    accountCodes: z.array(z.string()),
    ledgerBalance: z.string(),
    postedBySubLedger: z.string(),
    balanceBeforeSubLedger: z.string(),
    openItems: z.string(),
    difference: z.string(),
    reconciled: z.boolean(),
    byCurrency: z.array(
      z.object({
        accountCode: z.string(),
        currency: z.string(),
        postedBySubLedger: z.string(),
        openItems: z.string(),
        postedBySubLedgerBase: z.string(),
        openItemsBase: z.string(),
        ledgerBalanceBase: z.string(),
        difference: z.string(),
        reconciled: z.boolean()
      })
    )
  }),
  goodsReceivedNotInvoiced: z.object({ accountCode: z.string(), ledgerBalance: z.string(), receivedNotCleared: z.string(), difference: z.string(), reconciled: z.boolean() })
});
const postingEventDto = z.object({
  id: z.uuid(),
  sourceType: z.string(),
  sourceId: z.uuid(),
  eventType: z.string(),
  ruleId: z.string(),
  journalId: z.uuid(),
  journalNumber: z.string(),
  createdByLabel: z.string(),
  createdAt: z.string()
});

const prInput = z.object({
  title: z.string().trim().min(3).max(200),
  neededBy: isoDate.optional(),
  notes: z.string().trim().max(1000).optional(),
  lines: z
    .array(
      z.object({
        description: z.string().trim().min(1).max(300),
        quantity,
        uom: z.string().trim().min(1).max(20),
        estimatedUnitPrice: price,
        accountCode: code,
        costCenter: code.optional()
      })
    )
    .min(1)
    .max(200)
});
const prDtoSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  title: z.string(),
  neededBy: isoDate.nullable(),
  notes: z.string(),
  status: z.enum(purchaseRequisitionStatus.enumValues),
  currency: z.string(),
  estimatedTotal: z.string(),
  approvalRequestId: z.uuid().nullable(),
  approvedByLabel: z.string().nullable(),
  poId: z.uuid().nullable(),
  poNumber: z.string().nullable(),
  poStatus: z.enum(purchaseOrderStatus.enumValues).nullable(),
  createdByLabel: z.string(),
  createdAt: z.string(),
  lines: z.array(
    z.object({
      id: z.uuid(),
      lineNo: z.number().int(),
      description: z.string(),
      quantity: z.string(),
      uom: z.string(),
      estimatedUnitPrice: z.string(),
      estimatedAmount: z.string(),
      accountCode: z.string(),
      accountName: z.string(),
      costCenter: z.string().nullable()
    })
  )
});
const prConvertInput = z.object({
  supplierId: z.uuid(),
  orderDate: isoDate.optional(),
  notes: z.string().trim().max(1000).optional(),
  lines: z
    .array(z.object({ lineId: z.uuid(), taxCode: code, unitPrice: price.optional() }))
    .min(1)
    .max(200)
});

const TAG = 'Procure to pay';

export const p2pRoutes = (_db: Database) => [
  // ---------- suppliers ----------
  defineRoute({
    method: 'get',
    url: '/v1/suppliers',
    tag: TAG,
    summary: 'Suppliers of the active company',
    auth: 'user',
    success: { status: 200, schema: z.object({ data: z.array(supplierDto) }) },
    handler: async ({ session, db }) => ({ data: await listSuppliers(db, p2pCompany(session, 'view')) })
  }),
  defineRoute({
    method: 'post',
    url: '/v1/suppliers',
    tag: TAG,
    summary: 'Add a supplier (VAT number unique in the company; no bank details yet, default D-46)',
    auth: 'user',
    idempotent: true,
    body: supplierInput,
    success: { status: 201, schema: supplierDto },
    handler: async ({ session, db, body }) => createSupplier(db, session, p2pCompany(session, 'supplier.manage'), body)
  }),
  defineRoute({
    method: 'patch',
    url: '/v1/suppliers/:id',
    tag: TAG,
    summary: 'Change a supplier, or block or deactivate it',
    auth: 'user',
    params: idParams,
    body: supplierPatch,
    success: { status: 200, schema: supplierDto },
    handler: async ({ session, db, params, body }) => updateSupplier(db, session, p2pCompany(session, 'supplier.manage'), params.id, body)
  }),

  // ---------- purchase requisitions (T-17c, defaults D-56 to D-59) ----------
  defineRoute({
    method: 'get',
    url: '/v1/procurement/requisitions',
    tag: TAG,
    summary: 'Purchase requisitions of the active company, newest first',
    auth: 'user',
    query: z.object({ status: z.enum(purchaseRequisitionStatus.enumValues).optional() }),
    success: { status: 200, schema: z.object({ data: z.array(prDtoSchema) }) },
    handler: async ({ session, db, query }) => ({ data: await listRequisitions(db, p2pCompany(session, 'view'), query.status) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/procurement/requisitions/:id',
    tag: TAG,
    summary: 'A purchase requisition with its lines and the order it became',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: prDtoSchema },
    handler: async ({ session, db, params }) => prDto(db, await getRequisition(db, p2pCompany(session, 'view'), params.id))
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/requisitions',
    tag: TAG,
    summary: 'Raise a draft purchase requisition (estimated prices before VAT, base currency)',
    auth: 'user',
    idempotent: true,
    body: prInput,
    success: { status: 201, schema: prDtoSchema },
    handler: async ({ session, db, body }) => createRequisition(db, session, p2pCompany(session, 'pr.create'), body)
  }),
  defineRoute({
    method: 'patch',
    url: '/v1/procurement/requisitions/:id',
    tag: TAG,
    summary: 'Replace your own draft requisition',
    auth: 'user',
    params: idParams,
    body: prInput,
    success: { status: 200, schema: prDtoSchema },
    handler: async ({ session, db, params, body }) => updateRequisition(db, session, p2pCompany(session, 'pr.create'), params.id, body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/requisitions/:id/submit',
    tag: TAG,
    summary: 'Submit your draft for its approval (every requisition needs one, default D-56)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: prDtoSchema },
    handler: async ({ session, db, params }) => submitRequisition(db, session, p2pCompany(session, 'pr.create'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/requisitions/:id/approve',
    tag: TAG,
    summary: 'Approve a submitted requisition (APPROVE, within your limit, never your own)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: noteBody,
    success: { status: 200, schema: prDtoSchema },
    handler: async ({ session, db, params, body }) => decideRequisition(db, session, p2pCompany(session, 'view'), params.id, true, body.note)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/requisitions/:id/reject',
    tag: TAG,
    summary: 'Reject a submitted requisition back to draft; a reason is required',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: rejectBody,
    success: { status: 200, schema: prDtoSchema },
    handler: async ({ session, db, params, body }) => decideRequisition(db, session, p2pCompany(session, 'view'), params.id, false, body.note)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/requisitions/:id/cancel',
    tag: TAG,
    summary: 'Cancel a requisition that has not been converted (the requester, or anyone who may raise orders)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: prDtoSchema },
    handler: async ({ session, db, params, body }) =>
      cancelRequisition(db, session, p2pCompany(session, 'pr.create'), params.id, body.reason, canP2P(session.principal?.roles ?? [], 'po.create'))
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/requisitions/:id/convert',
    tag: TAG,
    summary: 'Convert an approved requisition, whole, into one draft purchase order for one supplier (default D-58)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: prConvertInput,
    success: { status: 201, schema: z.object({ requisition: prDtoSchema, purchaseOrder: poDtoSchema }) },
    handler: async ({ session, db, params, body }) => convertRequisition(db, session, p2pCompany(session, 'po.create'), params.id, body)
  }),

  // ---------- purchase orders ----------
  defineRoute({
    method: 'get',
    url: '/v1/procurement/purchase-orders',
    tag: TAG,
    summary: 'Purchase orders of the active company, newest first',
    auth: 'user',
    query: z.object({ status: z.enum(purchaseOrderStatus.enumValues).optional() }),
    success: { status: 200, schema: z.object({ data: z.array(poDtoSchema) }) },
    handler: async ({ session, db, query }) => ({ data: await listPurchaseOrders(db, p2pCompany(session, 'view'), query.status) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/procurement/purchase-orders/:id',
    tag: TAG,
    summary: 'A purchase order with its lines and received and invoiced quantities',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: poDtoSchema },
    handler: async ({ session, db, params }) => poDto(db, await getPurchaseOrder(db, p2pCompany(session, 'view'), params.id))
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/purchase-orders',
    tag: TAG,
    summary: 'Create a draft purchase order (non-stock lines, base currency only; defaults D-41, D-48)',
    auth: 'user',
    idempotent: true,
    body: poInput,
    success: { status: 201, schema: poDtoSchema },
    handler: async ({ session, db, body }) => createPurchaseOrder(db, session, p2pCompany(session, 'po.create'), body)
  }),
  defineRoute({
    method: 'patch',
    url: '/v1/procurement/purchase-orders/:id',
    tag: TAG,
    summary: 'Replace a draft purchase order',
    auth: 'user',
    params: idParams,
    body: poInput,
    success: { status: 200, schema: poDtoSchema },
    handler: async ({ session, db, params, body }) => updatePurchaseOrder(db, session, p2pCompany(session, 'po.create'), params.id, body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/purchase-orders/:id/submit',
    tag: TAG,
    summary: 'Submit a draft for its approval (every order needs one, default D-44)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: poDtoSchema },
    handler: async ({ session, db, params }) => submitPurchaseOrder(db, session, p2pCompany(session, 'po.create'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/purchase-orders/:id/approve',
    tag: TAG,
    summary: 'Approve a submitted order (APPROVE, within your limit, never your own order)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: noteBody,
    success: { status: 200, schema: poDtoSchema },
    handler: async ({ session, db, params, body }) => decidePurchaseOrder(db, session, p2pCompany(session, 'view'), params.id, true, body.note)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/purchase-orders/:id/reject',
    tag: TAG,
    summary: 'Reject a submitted order back to draft; a reason is required',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: rejectBody,
    success: { status: 200, schema: poDtoSchema },
    handler: async ({ session, db, params, body }) => decidePurchaseOrder(db, session, p2pCompany(session, 'view'), params.id, false, body.note)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/purchase-orders/:id/issue',
    tag: TAG,
    summary: 'Issue an approved order to the supplier',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: poDtoSchema },
    handler: async ({ session, db, params }) => issuePurchaseOrder(db, session, p2pCompany(session, 'po.issue'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/purchase-orders/:id/cancel',
    tag: TAG,
    summary: 'Cancel an order nothing has been received against',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: poDtoSchema },
    handler: async ({ session, db, params, body }) => cancelPurchaseOrder(db, session, p2pCompany(session, 'po.create'), params.id, body.reason)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/purchase-orders/:id/close',
    tag: TAG,
    summary: 'Close an issued order once everything received is invoiced; what was never received is short-closed (final)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: poDtoSchema },
    handler: async ({ session, db, params, body }) => closePurchaseOrder(db, session, p2pCompany(session, 'po.issue'), params.id, body.reason)
  }),

  // ---------- goods receipts ----------
  defineRoute({
    method: 'get',
    url: '/v1/procurement/goods-receipts',
    tag: TAG,
    summary: 'Goods receipts of the active company, optionally of one order',
    auth: 'user',
    query: z.object({ poId: z.uuid().optional() }),
    success: { status: 200, schema: z.object({ data: z.array(receiptDto) }) },
    handler: async ({ session, db, query }) => ({ data: await listReceipts(db, p2pCompany(session, 'view'), query.poId) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/procurement/goods-receipts/:id',
    tag: TAG,
    summary: 'A goods receipt',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: receiptDto },
    handler: async ({ session, db, params }) => getReceiptDto(db, p2pCompany(session, 'view'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/goods-receipts',
    tag: TAG,
    summary: 'Record a draft goods receipt against an issued order',
    auth: 'user',
    idempotent: true,
    body: receiptInput,
    success: { status: 201, schema: receiptDto },
    handler: async ({ session, db, body }) => createReceipt(db, session, p2pCompany(session, 'receipt.post'), body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/goods-receipts/:id/post',
    tag: TAG,
    summary: 'Post a goods receipt: Dr expense or asset, Cr GR/IR at the order price (rule P2P-GRN-1); exactly once',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: receiptDto },
    handler: async ({ session, db, params }) => postReceipt(db, session, p2pCompany(session, 'receipt.post'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/goods-receipts/:id/inspect',
    tag: TAG,
    summary: 'Inspect a draft receipt: split each pending line into accepted and rejected (by someone other than its recorder)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: inspectionInput,
    success: { status: 200, schema: receiptDto },
    handler: async ({ session, db, params, body }) => inspectReceipt(db, session, p2pCompany(session, 'receipt.post'), params.id, body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/goods-receipts/:id/reverse',
    tag: TAG,
    summary: 'Reverse a posted receipt that has not been invoiced',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: receiptDto },
    handler: async ({ session, db, params, body }) => reverseReceipt(db, session, p2pCompany(session, 'reverse'), params.id, body.reason)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/goods-receipts/:id/cancel',
    tag: TAG,
    summary: 'Cancel a draft receipt',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: receiptDto },
    handler: async ({ session, db, params, body }) => cancelReceipt(db, session, p2pCompany(session, 'receipt.post'), params.id, body.reason)
  }),

  // ---------- supplier invoices ----------
  defineRoute({
    method: 'get',
    url: '/v1/payables/invoices',
    tag: TAG,
    summary: 'Supplier invoices of the active company, newest first',
    auth: 'user',
    query: z.object({ status: z.enum(p2pDocumentStatus.enumValues).optional() }),
    success: { status: 200, schema: z.object({ data: z.array(invoiceDto) }) },
    handler: async ({ session, db, query }) => ({ data: await listInvoices(db, p2pCompany(session, 'view'), query.status) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/payables/invoices/:id',
    tag: TAG,
    summary: 'A supplier invoice',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: invoiceDto },
    handler: async ({ session, db, params }) => getInvoiceDto(db, p2pCompany(session, 'view'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/invoices',
    tag: TAG,
    summary: 'Enter a draft supplier invoice against an order (one per supplier invoice number, default D-49)',
    auth: 'user',
    idempotent: true,
    body: invoiceInput,
    success: { status: 201, schema: invoiceDto },
    handler: async ({ session, db, body }) => createInvoice(db, session, p2pCompany(session, 'invoice.enter'), body)
  }),
  defineRoute({
    method: 'get',
    url: '/v1/payables/invoices/:id/match',
    tag: TAG,
    summary: 'Three-way match of an invoice against its order and receipts (a draft is matched now; nothing changes)',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: matchDto },
    handler: async ({ session, db, params }) => matchDraftInvoice(db, p2pCompany(session, 'view'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/invoices/:id/submit-override',
    tag: TAG,
    summary: 'Ask for approval to post an invoice that does not match (default D-42)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: invoiceDto },
    handler: async ({ session, db, params, body }) => submitOverride(db, session, p2pCompany(session, 'invoice.enter'), params.id, body.reason)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/invoices/:id/override/approve',
    tag: TAG,
    summary: 'Approve an override (never your own invoice, within your limit)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: noteBody,
    success: { status: 200, schema: invoiceDto },
    handler: async ({ session, db, params, body }) => decideOverride(db, session, p2pCompany(session, 'override.approve'), params.id, true, body.note)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/invoices/:id/override/reject',
    tag: TAG,
    summary: 'Reject an override; a reason is required',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: rejectBody,
    success: { status: 200, schema: invoiceDto },
    handler: async ({ session, db, params, body }) => decideOverride(db, session, p2pCompany(session, 'override.approve'), params.id, false, body.note)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/invoices/:id/post',
    tag: TAG,
    summary: 'Post a matched invoice: clears GR/IR, books input VAT and the payable, opens the AP item (rule P2P-INV-1); exactly once',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: invoiceDto },
    handler: async ({ session, db, params }) => postInvoice(db, session, p2pCompany(session, 'invoice.post'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/invoices/:id/reverse',
    tag: TAG,
    summary: 'Reverse a posted, unpaid invoice',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: invoiceDto },
    handler: async ({ session, db, params, body }) => reverseInvoice(db, session, p2pCompany(session, 'reverse'), params.id, body.reason)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/invoices/:id/hold',
    tag: TAG,
    summary: 'Put a posted invoice on hold (not ready for payment)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: invoiceDto },
    handler: async ({ session, db, params, body }) => holdInvoice(db, session, p2pCompany(session, 'invoice.post'), params.id, true, body.reason)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/invoices/:id/release',
    tag: TAG,
    summary: 'Release a held invoice',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: noteBody,
    success: { status: 200, schema: invoiceDto },
    handler: async ({ session, db, params, body }) => holdInvoice(db, session, p2pCompany(session, 'invoice.post'), params.id, false, body.note)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/invoices/:id/cancel',
    tag: TAG,
    summary: 'Cancel a draft invoice (its supplier invoice number can then be entered again)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: invoiceDto },
    handler: async ({ session, db, params, body }) => cancelInvoice(db, session, p2pCompany(session, 'invoice.enter'), params.id, body.reason)
  }),

  // ---------- purchase returns (T-17d) ----------
  defineRoute({
    method: 'get',
    url: '/v1/procurement/returns',
    tag: TAG,
    summary: 'Purchase returns of the active company, optionally of one receipt',
    auth: 'user',
    query: z.object({ receiptId: z.uuid().optional() }),
    success: { status: 200, schema: z.object({ data: z.array(returnDto) }) },
    handler: async ({ session, db, query }) => ({ data: await listReturns(db, p2pCompany(session, 'view'), query.receiptId) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/procurement/returns/:id',
    tag: TAG,
    summary: 'A purchase return',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: returnDto },
    handler: async ({ session, db, params }) => getReturnDto(db, p2pCompany(session, 'view'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/returns',
    tag: TAG,
    summary: 'Record a draft return of goods against a posted receipt (default D-60)',
    auth: 'user',
    idempotent: true,
    body: returnInput,
    success: { status: 201, schema: returnDto },
    handler: async ({ session, db, body }) => createReturn(db, session, p2pCompany(session, 'receipt.post'), body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/returns/:id/post',
    tag: TAG,
    summary: 'Post a return: Dr GR/IR, Cr expense or asset at the order price (rule P2P-RET-1); exactly once',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: returnDto },
    handler: async ({ session, db, params }) => postReturn(db, session, p2pCompany(session, 'receipt.post'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/returns/:id/reverse',
    tag: TAG,
    summary: 'Reverse a posted return',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: returnDto },
    handler: async ({ session, db, params, body }) => reverseReturn(db, session, p2pCompany(session, 'reverse'), params.id, body.reason)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/procurement/returns/:id/cancel',
    tag: TAG,
    summary: 'Cancel a draft return',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: returnDto },
    handler: async ({ session, db, params, body }) => cancelReturn(db, session, p2pCompany(session, 'receipt.post'), params.id, body.reason)
  }),

  // ---------- supplier credit notes and our debit notes (T-17d) ----------
  defineRoute({
    method: 'get',
    url: '/v1/payables/credit-notes',
    tag: TAG,
    summary: 'Supplier credit notes and debit notes of the active company, newest first',
    auth: 'user',
    query: z.object({ invoiceId: z.uuid().optional(), kind: z.enum(supplierNoteKind.enumValues).optional() }),
    success: { status: 200, schema: z.object({ data: z.array(noteDto) }) },
    handler: async ({ session, db, query }) => ({ data: await listNotes(db, p2pCompany(session, 'view'), query) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/payables/credit-notes/:id',
    tag: TAG,
    summary: 'A credit or debit note',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: noteDto },
    handler: async ({ session, db, params }) => getNoteDto(db, p2pCompany(session, 'view'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/credit-notes',
    tag: TAG,
    summary: "Enter a draft supplier credit note or raise a debit note against a posted invoice (defaults D-62, D-66)",
    auth: 'user',
    idempotent: true,
    body: noteInput,
    success: { status: 201, schema: noteDto },
    handler: async ({ session, db, body }) => createNote(db, session, p2pCompany(session, 'invoice.enter'), body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/credit-notes/:id/post',
    tag: TAG,
    summary: 'Post a note: Dr AP, Cr GR/IR and input VAT, opens a negative AP item (rule P2P-CRN-1); exactly once; not by its creator',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: noteDto },
    handler: async ({ session, db, params }) => postNote(db, session, p2pCompany(session, 'invoice.post'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/credit-notes/:id/reverse',
    tag: TAG,
    summary: 'Reverse a posted, unsettled note',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: noteDto },
    handler: async ({ session, db, params, body }) => reverseNote(db, session, p2pCompany(session, 'reverse'), params.id, body.reason)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/payables/credit-notes/:id/cancel',
    tag: TAG,
    summary: 'Cancel a draft note (a credit note number can then be entered again)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: noteDto },
    handler: async ({ session, db, params, body }) => cancelNote(db, session, p2pCompany(session, 'invoice.enter'), params.id, body.reason)
  }),

  // ---------- AP sub-ledger and posting events ----------
  defineRoute({
    method: 'get',
    url: '/v1/payables/open-items',
    tag: TAG,
    summary: 'AP open items of the active company, by due date',
    auth: 'user',
    query: z.object({ status: z.enum(['OPEN', 'CLOSED', 'REVERSED']).optional() }),
    success: { status: 200, schema: z.object({ data: z.array(openItemDto) }) },
    handler: async ({ session, db, query }) => ({ data: await listOpenItems(db, p2pCompany(session, 'view'), { status: query.status }) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/payables/due',
    tag: TAG,
    summary: 'Invoices ready for payment: posted, not on hold and due by the date (default today; default D-52)',
    auth: 'user',
    query: z.object({ dueBy: isoDate.optional() }),
    success: { status: 200, schema: z.object({ data: z.array(openItemDto) }) },
    handler: async ({ session, db, query }) => ({ data: await listOpenItems(db, p2pCompany(session, 'view'), { dueBy: query.dueBy ?? new Date().toISOString().slice(0, 10), readyOnly: true }) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/payables/reconciliation',
    tag: TAG,
    summary: 'AP control and GR/IR balances against the sub-ledger',
    auth: 'user',
    success: { status: 200, schema: reconciliationDto },
    handler: async ({ session, db }) => reconciliation(db, p2pCompany(session, 'view'))
  }),
  // T-17g (D-85 to D-88): read only; computed from the open items on each request, nothing stored or paid until Wave 4.
  defineRoute({
    method: 'get',
    url: '/v1/payables/aging',
    tag: TAG,
    summary: 'AP aging by supplier and currency on a date (default today): not yet due, 1-30, 31-60, 61-90, over 90 days past due',
    auth: 'user',
    query: z.object({ asOf: isoDate.optional() }),
    success: { status: 200, schema: agingDto },
    handler: async ({ session, db, query }) => payablesAging(db, p2pCompany(session, 'view'), query.asOf ?? new Date().toISOString().slice(0, 10))
  }),
  defineRoute({
    method: 'get',
    url: '/v1/payables/payment-proposal',
    tag: TAG,
    summary: 'Payment proposal for Treasury (read only): invoices due by the date and not on hold, net of open credit and debit notes, per supplier and currency',
    auth: 'user',
    query: z.object({ payBy: isoDate.optional() }),
    success: { status: 200, schema: proposalDto },
    handler: async ({ session, db, query }) => payablesProposal(db, p2pCompany(session, 'view'), query.payBy ?? new Date().toISOString().slice(0, 10))
  }),
  defineRoute({
    method: 'get',
    url: '/v1/posting-events',
    tag: TAG,
    summary: 'Which journal each document event posted, under which rule (plan T-26)',
    auth: 'user',
    query: z.object({ sourceType: z.enum(['goods_receipt', 'supplier_invoice', 'customer_invoice', 'customer_receipt', 'customer_credit_note']).optional(), sourceId: z.uuid().optional() }),
    success: { status: 200, schema: z.object({ data: z.array(postingEventDto) }) },
    handler: async ({ session, db, query }) => ({ data: await listPostingEvents(db, p2pCompany(session, 'view'), query) })
  })
];
