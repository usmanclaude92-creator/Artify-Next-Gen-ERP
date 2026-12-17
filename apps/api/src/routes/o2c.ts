import { z } from 'zod';
import type { Database } from '../db/connect.ts';
import { customerStatus, openItemStatus, p2pDocumentStatus, salesLineType, salesOrderStatus, salesQuotationStatus } from '../db/schema.ts';
import { canDo, o2cCompany } from '../o2c/common.ts';
import { changeCredit, createCustomer, getCustomer, listCustomers, updateCustomer } from '../o2c/customers.ts';
import { cancelDelivery, createDelivery, deliveryDto, getDelivery, listDeliveries, postDelivery, reverseDelivery } from '../o2c/deliveries.ts';
import { cancelInvoice, createInvoice, getInvoice, invoiceDto, listArOpenItems, listInvoices, postInvoice, receivablesReconciliation, reverseInvoice } from '../o2c/invoices.ts';
import { cancelOrder, closeOrder, createOrder, customerCredit, decideCreditRelease, getOrder, listOrders, orderDto, releaseOrder, submitOrder, updateOrder } from '../o2c/orders.ts';
import { applyCreditNote, cancelCreditNote, createCreditNote, creditNoteDto, getCreditNote, listCreditNotes, postCreditNote, reverseCreditNote } from '../o2c/creditNotes.ts';
import { cancelQuotation, convertQuotation, createQuotation, decideQuotation, getQuotation, listQuotations, quotationDto, submitQuotation, updateQuotation } from '../o2c/quotations.ts';
import { createDunningRun, getDunningRun, listDunningRuns, statementOf } from '../o2c/dunning.ts';
import { allocateReceipt, cancelReceipt, createReceipt, getReceipt, listReceipts, postReceipt, receiptDto, receivablesAging, reverseReceipt } from '../o2c/receipts.ts';
import { defineRoute } from '../route.ts';
import { idParams, isoDate } from './finance.ts';

// Plan T-18a (docs/adr/0007-t18-order-to-cash-plan.md, defaults D-89 to D-99): customers with credit limits and holds, sales
// orders with the server's credit check and hold release, delivery notes (quantities only), customer invoices posted to the AR
// control account, the AR sub-ledger and its reconciliation. Every action is authorised from the session's roles in the active
// company (O2C_ROLE_ACTIONS) and audited in its transaction. OMR only (D-99).

const TAG = 'Order to cash';
const money = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use an amount with at most 3 decimals, for example 1000.000');
const quantity = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a quantity with at most 3 decimals (default D-97)');
const price = z.string().regex(/^\d{1,12}(\.\d{1,6})?$/, 'Use a unit price with at most 6 decimals (default D-97)');
const percent = z.string().regex(/^\d{1,3}(\.\d{1,4})?$/, 'Use a percentage with at most 4 decimals, for example 7.5');
const code = z.string().trim().min(1).max(40);
const reasonBody = z.object({ reason: z.string().trim().min(3).max(500) });
const noteBody = z.object({ note: z.string().trim().max(500).optional() });
const rejectBody = z.object({ note: z.string().trim().min(3).max(500) });

const customerInput = z.object({
  code: z.string().trim().min(1).max(20),
  name: z.string().trim().min(1).max(200),
  nameAr: z.string().trim().max(200).optional(),
  vatNumber: z.string().trim().min(3).max(30).optional(),
  crNumber: z.string().trim().max(30).optional(),
  country: z.string().trim().min(2).max(60),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).optional(),
  paymentTermsDays: z.number().int().min(0).max(365),
  /** Only a credit.manage holder may set it; otherwise the customer starts at zero (D-90). */
  creditLimit: money.optional()
});
const customerPatch = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  nameAr: z.string().trim().max(200).optional(),
  vatNumber: z.string().trim().min(3).max(30).optional(),
  crNumber: z.string().trim().max(30).optional(),
  paymentTermsDays: z.number().int().min(0).max(365).optional(),
  status: z.enum(customerStatus.enumValues).optional()
});
const creditInput = z.object({ creditLimit: money.optional(), creditHold: z.boolean().optional(), reason: z.string().trim().min(3).max(500) });
const customerDto = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  nameAr: z.string().nullable(),
  vatNumber: z.string().nullable(),
  crNumber: z.string().nullable(),
  country: z.string(),
  currency: z.string(),
  paymentTermsDays: z.number().int(),
  creditLimit: z.string(),
  creditHold: z.boolean(),
  creditHoldReason: z.string().nullable(),
  creditChangedAt: z.string().nullable(),
  status: z.enum(customerStatus.enumValues)
});
const creditDto = z.object({
  customerId: z.uuid(),
  currency: z.string(),
  creditLimit: z.string(),
  openItems: z.string(),
  openOrders: z.string(),
  exposure: z.string(),
  available: z.string(),
  creditHold: z.boolean(),
  creditHoldReason: z.string().nullable(),
  oldestOverdueDays: z.number().int(),
  overdueHold: z.boolean()
});

const orderInput = z.object({
  customerId: z.uuid(),
  orderDate: isoDate,
  customerReference: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(1000).optional(),
  lines: z
    .array(
      z.object({
        lineType: z.enum(salesLineType.enumValues).optional(),
        description: z.string().trim().min(1).max(300),
        quantity,
        uom: z.string().trim().min(1).max(20),
        unitPrice: price,
        discountPercent: percent.optional(),
        taxCode: code,
        accountCode: code,
        costCenter: code.optional(),
        profitCenter: code.optional()
      })
    )
    .min(1)
    .max(200)
});
const creditCheckDto = z.object({ exposure: z.string(), available: z.string(), withinLimit: z.boolean(), reasons: z.array(z.string()) });
const orderDtoSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  customerId: z.uuid(),
  customerName: z.string(),
  currency: z.string(),
  orderDate: z.string(),
  customerReference: z.string(),
  status: z.enum(salesOrderStatus.enumValues),
  netTotal: z.string(),
  vatTotal: z.string(),
  grossTotal: z.string(),
  exchangeRate: z.string(),
  baseGrossTotal: z.string(),
  uninvoicedGross: z.string(),
  notes: z.string(),
  creditExposure: z.string().nullable(),
  creditLimitChecked: z.string().nullable(),
  creditCheckedAt: z.string().nullable(),
  creditRequestId: z.uuid().nullable(),
  releasedByLabel: z.string().nullable(),
  releasedAt: z.string().nullable(),
  closedByLabel: z.string().nullable(),
  closedAt: z.string().nullable(),
  closeReason: z.string().nullable(),
  createdByLabel: z.string(),
  creditCheck: creditCheckDto.optional(),
  lines: z.array(
    z.object({
      id: z.uuid(),
      lineNo: z.number().int(),
      lineType: z.enum(salesLineType.enumValues),
      description: z.string(),
      quantity: z.string(),
      uom: z.string(),
      unitPrice: z.string(),
      discountPercent: z.string(),
      taxCode: z.string(),
      vatRate: z.string(),
      netAmount: z.string(),
      vatAmount: z.string(),
      accountCode: z.string(),
      costCenter: z.string().nullable(),
      profitCenter: z.string().nullable(),
      deliveredQty: z.string(),
      invoicedQty: z.string()
    })
  )
});

const quotationInput = orderInput.omit({ orderDate: true }).extend({ quoteDate: isoDate, validUntil: isoDate.optional() });
const quotationDtoSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  customerId: z.uuid(),
  customerName: z.string(),
  currency: z.string(),
  quoteDate: z.string(),
  validUntil: z.string(),
  expired: z.boolean(),
  customerReference: z.string(),
  status: z.enum(salesQuotationStatus.enumValues),
  netTotal: z.string(),
  vatTotal: z.string(),
  grossTotal: z.string(),
  exchangeRate: z.string(),
  baseGrossTotal: z.string(),
  maxDiscountPercent: z.string(),
  notes: z.string(),
  approvalRequestId: z.uuid().nullable(),
  approvedByLabel: z.string().nullable(),
  orderId: z.uuid().nullable(),
  cancelReason: z.string().nullable(),
  createdByLabel: z.string(),
  lines: z.array(
    z.object({
      id: z.uuid(),
      lineNo: z.number().int(),
      lineType: z.enum(salesLineType.enumValues),
      description: z.string(),
      quantity: z.string(),
      uom: z.string(),
      unitPrice: z.string(),
      discountPercent: z.string(),
      taxCode: z.string(),
      vatRate: z.string(),
      netAmount: z.string(),
      vatAmount: z.string(),
      accountCode: z.string(),
      costCenter: z.string().nullable(),
      profitCenter: z.string().nullable()
    })
  )
});

const dunningRunSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  asOf: z.string(),
  currency: z.string(),
  letterCount: z.number().int(),
  overdueTotal: z.string(),
  createdByLabel: z.string(),
  createdAt: z.string(),
  letters: z.array(
    z.object({
      id: z.uuid(),
      customerId: z.uuid(),
      customerCode: z.string(),
      customerName: z.string(),
      level: z.number().int(),
      oldestDaysOverdue: z.number().int(),
      overdueAmount: z.string(),
      unappliedCredit: z.string(),
      items: z.array(z.object({ invoiceNumber: z.string(), dueDate: z.string(), daysOverdue: z.number().int(), outstanding: z.string() }))
    })
  )
});
const statementSchema = z.object({
  customerId: z.uuid(),
  customerCode: z.string(),
  customerName: z.string(),
  currency: z.string(),
  from: z.string(),
  to: z.string(),
  openingBalance: z.string(),
  totalDebit: z.string(),
  totalCredit: z.string(),
  closingBalance: z.string(),
  lines: z.array(z.object({ date: z.string(), kind: z.string(), reference: z.string(), debit: z.string(), credit: z.string(), balance: z.string() })),
  openItems: z.array(z.object({ invoiceNumber: z.string(), dueDate: z.string(), daysOverdue: z.number().int(), outstanding: z.string() }))
});

const docLines = z.array(z.object({ orderLineId: z.uuid(), quantity })).min(1).max(200);
const deliveryInput = z.object({ orderId: z.uuid(), deliveryDate: isoDate, shipTo: z.string().trim().max(300).optional(), lines: docLines });
const deliveryDtoSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  orderId: z.uuid(),
  orderNumber: z.string(),
  deliveryDate: z.string(),
  shipTo: z.string(),
  status: z.enum(p2pDocumentStatus.enumValues),
  createdByLabel: z.string(),
  postedByLabel: z.string().nullable(),
  postedAt: z.string().nullable(),
  reversedAt: z.string().nullable(),
  lines: z.array(z.object({ id: z.uuid(), lineNo: z.number().int(), orderLineId: z.uuid(), description: z.string(), uom: z.string(), quantity: z.string() }))
});

const invoiceInput = z.object({ orderId: z.uuid(), invoiceDate: isoDate, notes: z.string().trim().max(1000).optional(), lines: docLines });
const invoiceDtoSchema = z.object({
  id: z.uuid(),
  number: z.string().nullable(),
  customerId: z.uuid(),
  customerName: z.string(),
  orderId: z.uuid(),
  orderNumber: z.string(),
  invoiceDate: z.string(),
  dueDate: z.string(),
  currency: z.string(),
  netTotal: z.string(),
  vatTotal: z.string(),
  grossTotal: z.string(),
  exchangeRate: z.string(),
  baseGross: z.string(),
  notes: z.string(),
  status: z.enum(p2pDocumentStatus.enumValues),
  journalId: z.uuid().nullable(),
  journalNumber: z.string().nullable(),
  reversalJournalId: z.uuid().nullable(),
  reversalJournalNumber: z.string().nullable(),
  createdByLabel: z.string(),
  postedByLabel: z.string().nullable(),
  postedAt: z.string().nullable(),
  lines: z.array(
    z.object({
      id: z.uuid(),
      lineNo: z.number().int(),
      orderLineId: z.uuid(),
      description: z.string(),
      quantity: z.string(),
      unitPrice: z.string(),
      discountPercent: z.string(),
      taxCode: z.string(),
      vatRate: z.string(),
      netAmount: z.string(),
      vatAmount: z.string()
    })
  )
});
const openItemDto = z.object({
  id: z.uuid(),
  invoiceId: z.uuid(),
  invoiceNumber: z.string(),
  customerId: z.uuid(),
  customerName: z.string(),
  documentDate: z.string(),
  dueDate: z.string(),
  currency: z.string(),
  amount: z.string(),
  baseAmount: z.string(),
  settledAmount: z.string(),
  settledBase: z.string(),
  outstandingBase: z.string(),
  outstanding: z.string(),
  status: z.enum(openItemStatus.enumValues)
});
const reconciliationDto = z.object({
  currency: z.string(),
  accountCode: z.string(),
  ledgerBalance: z.string(),
  postedBySubLedger: z.string(),
  balanceBeforeSubLedger: z.string(),
  openItems: z.string(),
  unappliedCash: z.string(),
  difference: z.string(),
  reconciled: z.boolean(),
  accountCodes: z.array(z.string()),
  byCurrency: z.array(
    z.object({ currency: z.string(), accountCode: z.string(), postedBySubLedger: z.string(), openItems: z.string(), ledgerBalanceBase: z.string(), openItemsBase: z.string(), reconciled: z.boolean() })
  )
});

const receiptInput = z.object({
  customerId: z.uuid(),
  receiptDate: isoDate,
  bankAccountCode: code,
  amount: money,
  reference: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(1000).optional(),
  /** T-19i (D-212): for a customer kept in a foreign currency, how the receipt is allocated when it posts (oldest first when omitted). */
  allocation: z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('OLDEST_FIRST') }),
    z.object({ mode: z.literal('MANUAL'), allocations: z.array(z.object({ openItemId: z.uuid(), amount: money })).min(1).max(100) })
  ]).optional()
});
const allocationInput = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('OLDEST_FIRST') }),
  z.object({ mode: z.literal('MANUAL'), allocations: z.array(z.object({ openItemId: z.uuid(), amount: money })).min(1).max(100) })
]);
const receiptDtoSchema = z.object({
  id: z.uuid(),
  number: z.string().nullable(),
  customerId: z.uuid(),
  customerName: z.string(),
  receiptDate: z.string(),
  bankAccountCode: z.string(),
  bankAccountName: z.string(),
  currency: z.string(),
  amount: z.string(),
  foreignCurrency: z.string().nullable(),
  foreignAmount: z.string().nullable(),
  exchangeRate: z.string(),
  allocatedAmount: z.string(),
  unallocatedAmount: z.string(),
  reference: z.string(),
  notes: z.string(),
  status: z.enum(p2pDocumentStatus.enumValues),
  journalId: z.uuid().nullable(),
  journalNumber: z.string().nullable(),
  reversalJournalId: z.uuid().nullable(),
  reversalJournalNumber: z.string().nullable(),
  createdByLabel: z.string(),
  postedByLabel: z.string().nullable(),
  postedAt: z.string().nullable(),
  allocations: z.array(z.object({ id: z.uuid(), openItemId: z.uuid(), invoiceNumber: z.string(), amount: z.string(), baseAmount: z.string().nullable(), allocatedByLabel: z.string(), allocatedAt: z.string(), releasedAt: z.string().nullable() }))
});
const buckets = z.object({ CURRENT: z.string(), DAYS_1_30: z.string(), DAYS_31_60: z.string(), DAYS_61_90: z.string(), OVER_90: z.string() });
const agingDto = z.object({
  currency: z.string(),
  asOf: z.string(),
  rows: z.array(z.object({ customerId: z.uuid(), customerName: z.string(), buckets, unapplied: z.string(), net: z.string() })),
  buckets,
  unapplied: z.string(),
  net: z.string()
});

const creditNoteInput = z.object({
  invoiceId: z.uuid(),
  creditDate: isoDate,
  reason: z.string().trim().min(3).max(500),
  lines: z.array(z.object({ invoiceLineId: z.uuid(), quantity, goodsReturned: z.boolean().optional() })).min(1).max(200)
});
const allocationDto = z.object({ id: z.uuid(), openItemId: z.uuid(), invoiceNumber: z.string(), amount: z.string(), allocatedByLabel: z.string(), allocatedAt: z.string(), releasedAt: z.string().nullable() });
const creditNoteDtoSchema = z.object({
  id: z.uuid(),
  number: z.string().nullable(),
  invoiceId: z.uuid(),
  invoiceNumber: z.string(),
  customerId: z.uuid(),
  customerName: z.string(),
  creditDate: z.string(),
  currency: z.string(),
  reason: z.string(),
  netTotal: z.string(),
  vatTotal: z.string(),
  grossTotal: z.string(),
  allocatedAmount: z.string(),
  unallocatedAmount: z.string(),
  status: z.enum(p2pDocumentStatus.enumValues),
  journalId: z.uuid().nullable(),
  journalNumber: z.string().nullable(),
  reversalJournalId: z.uuid().nullable(),
  reversalJournalNumber: z.string().nullable(),
  createdByLabel: z.string(),
  postedByLabel: z.string().nullable(),
  postedAt: z.string().nullable(),
  lines: z.array(
    z.object({ id: z.uuid(), lineNo: z.number(), invoiceLineId: z.uuid(), invoiceLineNo: z.number(), description: z.string(), quantity: z.string(), unitPrice: z.string(), discountPercent: z.string(), taxCode: z.string(), vatRate: z.string(), netAmount: z.string(), vatAmount: z.string(), goodsReturned: z.boolean() })
  ),
  allocations: z.array(allocationDto)
});

export const o2cRoutes = (_db: Database) => [
  // ---------- customers (D-90) ----------
  defineRoute({
    method: 'get',
    url: '/v1/customers',
    tag: TAG,
    summary: 'Customers of the active company',
    auth: 'user',
    success: { status: 200, schema: z.object({ data: z.array(customerDto) }) },
    handler: async ({ session, db }) => ({ data: await listCustomers(db, o2cCompany(session, 'view')) })
  }),
  defineRoute({
    method: 'post',
    url: '/v1/customers',
    tag: TAG,
    summary: 'Add a customer (VAT number unique in the company; a credit limit only by a credit.manage holder, default D-90)',
    auth: 'user',
    idempotent: true,
    body: customerInput,
    success: { status: 201, schema: customerDto },
    handler: async ({ session, db, body }) => createCustomer(db, session, o2cCompany(session, 'customer.manage'), body)
  }),
  defineRoute({
    method: 'patch',
    url: '/v1/customers/:id',
    tag: TAG,
    summary: 'Change a customer, or block or deactivate it (not its credit limit or hold)',
    auth: 'user',
    params: idParams,
    body: customerPatch,
    success: { status: 200, schema: customerDto },
    handler: async ({ session, db, params, body }) => updateCustomer(db, session, o2cCompany(session, 'customer.manage'), params.id, body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/customers/:id/credit',
    tag: TAG,
    summary: 'Change the credit limit or the manual credit hold, with a reason (credit.manage, audited before and after)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: creditInput,
    success: { status: 200, schema: customerDto },
    handler: async ({ session, db, params, body }) => changeCredit(db, session, o2cCompany(session, 'credit.manage'), params.id, body)
  }),
  defineRoute({
    method: 'get',
    url: '/v1/customers/:id/credit',
    tag: TAG,
    summary: 'Credit exposure of a customer: open AR items plus the uninvoiced gross of approved and released orders (D-91)',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: creditDto },
    handler: async ({ session, db, params }) => {
      const companyId = o2cCompany(session, 'view');
      return customerCredit(db, companyId, await getCustomer(db, companyId, params.id));
    }
  }),

  // ---------- sales orders (D-89, D-91, D-92, D-97) ----------
  defineRoute({
    method: 'get',
    url: '/v1/sales/orders',
    tag: TAG,
    summary: 'Sales orders of the active company, newest first',
    auth: 'user',
    query: z.object({ status: z.enum(salesOrderStatus.enumValues).optional(), customerId: z.uuid().optional() }),
    success: { status: 200, schema: z.object({ data: z.array(orderDtoSchema) }) },
    handler: async ({ session, db, query }) => ({ data: await listOrders(db, o2cCompany(session, 'view'), query) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/sales/orders/:id',
    tag: TAG,
    summary: 'A sales order with its lines, delivered and invoiced quantities and last credit check',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: orderDtoSchema },
    handler: async ({ session, db, params }) => orderDto(db, await getOrder(db, o2cCompany(session, 'view'), params.id))
  }),
  defineRoute({
    method: 'post',
    url: '/v1/sales/orders',
    tag: TAG,
    summary: 'Create a draft sales order (free-text lines with a revenue account and a tax code, OMR)',
    auth: 'user',
    idempotent: true,
    body: orderInput,
    success: { status: 201, schema: orderDtoSchema },
    handler: async ({ session, db, body }) => createOrder(db, session, o2cCompany(session, 'so.create'), body)
  }),
  defineRoute({
    method: 'patch',
    url: '/v1/sales/orders/:id',
    tag: TAG,
    summary: 'Replace a draft sales order',
    auth: 'user',
    params: idParams,
    body: orderInput,
    success: { status: 200, schema: orderDtoSchema },
    handler: async ({ session, db, params, body }) => updateOrder(db, session, o2cCompany(session, 'so.create'), params.id, body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/sales/orders/:id/submit',
    tag: TAG,
    summary: 'Submit a draft: the server checks credit; within the limit the order is APPROVED, otherwise ON_CREDIT_HOLD with a release request',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: orderDtoSchema },
    handler: async ({ session, db, params }) => submitOrder(db, session, o2cCompany(session, 'so.create'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/sales/orders/:id/release',
    tag: TAG,
    summary: 'Release an approved order for delivery and invoicing; credit is checked again and an order over the limit goes on hold',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: orderDtoSchema },
    handler: async ({ session, db, params }) => releaseOrder(db, session, o2cCompany(session, 'so.release'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/sales/orders/:id/approve-credit',
    tag: TAG,
    summary: 'Release a credit hold: one approval by a credit.release holder who is not the creator, within their limit (D-91)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: noteBody,
    success: { status: 200, schema: orderDtoSchema },
    handler: async ({ session, db, params, body }) => decideCreditRelease(db, session, o2cCompany(session, 'credit.release'), params.id, true, body.note)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/sales/orders/:id/reject-credit',
    tag: TAG,
    summary: 'Refuse the credit release of an order on hold; it goes back to DRAFT',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: rejectBody,
    success: { status: 200, schema: orderDtoSchema },
    handler: async ({ session, db, params, body }) => decideCreditRelease(db, session, o2cCompany(session, 'credit.release'), params.id, false, body.note)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/sales/orders/:id/cancel',
    tag: TAG,
    summary: 'Cancel an order with nothing delivered or invoiced',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: orderDtoSchema },
    handler: async ({ session, db, params, body }) => cancelOrder(db, session, o2cCompany(session, 'so.create'), params.id, body.reason)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/sales/orders/:id/close',
    tag: TAG,
    summary: 'Close a released order; what is not delivered or invoiced is short-closed (refused while goods are delivered but not invoiced)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: orderDtoSchema },
    handler: async ({ session, db, params, body }) => closeOrder(db, session, o2cCompany(session, 'so.release'), params.id, body.reason)
  }),

  // ---------- quotations (T-18e, D-111 to D-115) ----------
  defineRoute({
    method: 'get',
    url: '/v1/sales/quotations',
    tag: TAG,
    summary: 'Sales quotations of the active company, newest first',
    auth: 'user',
    query: z.object({ status: z.enum(salesQuotationStatus.enumValues).optional(), customerId: z.uuid().optional() }),
    success: { status: 200, schema: z.object({ data: z.array(quotationDtoSchema) }) },
    handler: async ({ session, db, query }) => ({ data: await listQuotations(db, o2cCompany(session, 'view'), query) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/sales/quotations/:id',
    tag: TAG,
    summary: 'A sales quotation with its lines',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: quotationDtoSchema },
    handler: async ({ session, db, params }) => quotationDto(db, await getQuotation(db, o2cCompany(session, 'view'), params.id))
  }),
  defineRoute({
    method: 'post',
    url: '/v1/sales/quotations',
    tag: TAG,
    summary: 'Create a draft quotation, priced like an order, valid for at most 90 days (30 if not given, D-111)',
    auth: 'user',
    idempotent: true,
    body: quotationInput,
    success: { status: 201, schema: quotationDtoSchema },
    handler: async ({ session, db, body }) => createQuotation(db, session, o2cCompany(session, 'quote.create'), body)
  }),
  defineRoute({
    method: 'patch',
    url: '/v1/sales/quotations/:id',
    tag: TAG,
    summary: 'Replace a draft quotation (D-114)',
    auth: 'user',
    params: idParams,
    body: quotationInput,
    success: { status: 200, schema: quotationDtoSchema },
    handler: async ({ session, db, params, body }) => updateQuotation(db, session, o2cCompany(session, 'quote.create'), params.id, body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/sales/quotations/:id/submit',
    tag: TAG,
    summary: 'Submit a draft quotation for its one approval on the gross (D-112)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: quotationDtoSchema },
    handler: async ({ session, db, params }) => submitQuotation(db, session, o2cCompany(session, 'quote.create'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/sales/quotations/:id/approve',
    tag: TAG,
    summary: 'Approve a submitted quotation: quote.approve, APPROVE, within the limit, not the creator (D-112, D-115)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: noteBody,
    success: { status: 200, schema: quotationDtoSchema },
    handler: async ({ session, db, params, body }) => decideQuotation(db, session, o2cCompany(session, 'quote.approve'), params.id, true, body.note)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/sales/quotations/:id/reject',
    tag: TAG,
    summary: 'Reject a submitted quotation; it goes back to DRAFT',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: rejectBody,
    success: { status: 200, schema: quotationDtoSchema },
    handler: async ({ session, db, params, body }) => decideQuotation(db, session, o2cCompany(session, 'quote.approve'), params.id, false, body.note)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/sales/quotations/:id/convert',
    tag: TAG,
    summary: 'Convert an approved, unexpired quotation whole into a draft sales order at the quoted prices (D-113)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: z.object({ orderDate: isoDate.optional() }),
    success: { status: 200, schema: z.object({ quotation: quotationDtoSchema, salesOrder: orderDtoSchema }) },
    handler: async ({ session, db, params, body }) => convertQuotation(db, session, o2cCompany(session, 'so.create'), params.id, body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/sales/quotations/:id/cancel',
    tag: TAG,
    summary: 'Cancel a quotation that is not converted (declined, or replaced after approval)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: quotationDtoSchema },
    handler: async ({ session, db, params, body }) => {
      const approver = canDo(session, 'quote.approve');
      return cancelQuotation(db, session, o2cCompany(session, approver ? 'quote.approve' : 'quote.create'), params.id, body.reason, approver);
    }
  }),

  // ---------- dunning and customer statements (T-18f, D-116 to D-119) ----------
  defineRoute({
    method: 'get',
    url: '/v1/receivables/dunning-runs',
    tag: TAG,
    summary: 'Dunning runs of the active company with their letters, newest first',
    auth: 'user',
    success: { status: 200, schema: z.object({ data: z.array(dunningRunSchema) }) },
    handler: async ({ session, db }) => ({ data: await listDunningRuns(db, o2cCompany(session, 'view')) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/receivables/dunning-runs/:id',
    tag: TAG,
    summary: 'A dunning run with its letters',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: dunningRunSchema },
    handler: async ({ session, db, params }) => getDunningRun(db, o2cCompany(session, 'view'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/receivables/dunning-runs',
    tag: TAG,
    summary: 'Run dunning on a date (today or earlier): one letter per customer with overdue invoices, level 1 to 3 by the oldest; kept as issued, nothing sent',
    auth: 'user',
    idempotent: true,
    body: z.object({ asOf: isoDate.optional() }),
    success: { status: 201, schema: dunningRunSchema },
    handler: async ({ session, db, body }) => createDunningRun(db, session, o2cCompany(session, 'dunning.run'), body)
  }),
  defineRoute({
    method: 'get',
    url: '/v1/customers/:id/statement',
    tag: TAG,
    summary: 'Customer statement: opening balance, posted invoices, receipts, credit notes and reversals with a running balance, and open items',
    auth: 'user',
    params: idParams,
    query: z.object({ from: isoDate.optional(), to: isoDate.optional() }),
    success: { status: 200, schema: statementSchema },
    handler: async ({ session, db, params, query }) => statementOf(db, o2cCompany(session, 'view'), params.id, query)
  }),

  // ---------- delivery notes (D-93) ----------
  defineRoute({
    method: 'get',
    url: '/v1/sales/deliveries',
    tag: TAG,
    summary: 'Delivery notes, newest first',
    auth: 'user',
    query: z.object({ orderId: z.uuid().optional() }),
    success: { status: 200, schema: z.object({ data: z.array(deliveryDtoSchema) }) },
    handler: async ({ session, db, query }) => ({ data: await listDeliveries(db, o2cCompany(session, 'view'), query.orderId) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/sales/deliveries/:id',
    tag: TAG,
    summary: 'A delivery note with its lines',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: deliveryDtoSchema },
    handler: async ({ session, db, params }) => deliveryDto(db, await getDelivery(db, o2cCompany(session, 'view'), params.id))
  }),
  defineRoute({
    method: 'post',
    url: '/v1/sales/deliveries',
    tag: TAG,
    summary: 'Record a draft delivery of goods lines of a released order (quantities only, no over-delivery)',
    auth: 'user',
    idempotent: true,
    body: deliveryInput,
    success: { status: 201, schema: deliveryDtoSchema },
    handler: async ({ session, db, body }) => createDelivery(db, session, o2cCompany(session, 'delivery.post'), body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/sales/deliveries/:id/post',
    tag: TAG,
    summary: 'Post a delivery: the delivered quantities can then be invoiced; nothing is posted to the ledger before Wave 5 (D-93)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: deliveryDtoSchema },
    handler: async ({ session, db, params }) => postDelivery(db, session, o2cCompany(session, 'delivery.post'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/sales/deliveries/:id/reverse',
    tag: TAG,
    summary: 'Reverse a posted delivery whose quantities are not yet invoiced',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: deliveryDtoSchema },
    handler: async ({ session, db, params, body }) => reverseDelivery(db, session, o2cCompany(session, 'delivery.post'), params.id, body.reason)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/sales/deliveries/:id/cancel',
    tag: TAG,
    summary: 'Cancel a draft delivery',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: deliveryDtoSchema },
    handler: async ({ session, db, params, body }) => cancelDelivery(db, session, o2cCompany(session, 'delivery.post'), params.id, body.reason)
  }),

  // ---------- customer invoices and the AR sub-ledger (D-89, D-95, D-96, D-98) ----------
  defineRoute({
    method: 'get',
    url: '/v1/receivables/invoices',
    tag: TAG,
    summary: 'Customer invoices, newest first',
    auth: 'user',
    query: z.object({ status: z.enum(p2pDocumentStatus.enumValues).optional(), orderId: z.uuid().optional() }),
    success: { status: 200, schema: z.object({ data: z.array(invoiceDtoSchema) }) },
    handler: async ({ session, db, query }) => ({ data: await listInvoices(db, o2cCompany(session, 'view'), query) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/receivables/invoices/:id',
    tag: TAG,
    summary: 'A customer invoice with its lines and journals',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: invoiceDtoSchema },
    handler: async ({ session, db, params }) => invoiceDto(db, await getInvoice(db, o2cCompany(session, 'view'), params.id))
  }),
  defineRoute({
    method: 'post',
    url: '/v1/receivables/invoices',
    tag: TAG,
    summary: 'Register a draft invoice on a released order: goods from posted deliveries, services directly; VAT from the tax codes on the invoice date',
    auth: 'user',
    idempotent: true,
    body: invoiceInput,
    success: { status: 201, schema: invoiceDtoSchema },
    handler: async ({ session, db, body }) => createInvoice(db, session, o2cCompany(session, 'invoice.enter'), body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/receivables/invoices/:id/post',
    tag: TAG,
    summary: 'Post an invoice once (rule O2C-INV-1: Dr AR control, Cr revenue, Cr output VAT); its number is allocated now, without gaps',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: invoiceDtoSchema },
    handler: async ({ session, db, params }) => postInvoice(db, session, o2cCompany(session, 'invoice.post'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/receivables/invoices/:id/reverse',
    tag: TAG,
    summary: 'Reverse a posted, unsettled invoice: reversal journal, invoiced quantities restored, open item reversed',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: invoiceDtoSchema },
    handler: async ({ session, db, params, body }) => reverseInvoice(db, session, o2cCompany(session, 'reverse'), params.id, body.reason)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/receivables/invoices/:id/cancel',
    tag: TAG,
    summary: 'Cancel a draft invoice (it never had a number)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: invoiceDtoSchema },
    handler: async ({ session, db, params, body }) => cancelInvoice(db, session, o2cCompany(session, 'invoice.enter'), params.id, body.reason)
  }),
  defineRoute({
    method: 'get',
    url: '/v1/receivables/open-items',
    tag: TAG,
    summary: 'The AR sub-ledger: one item per posted invoice, with its due date',
    auth: 'user',
    query: z.object({ status: z.enum(openItemStatus.enumValues).optional(), customerId: z.uuid().optional() }),
    success: { status: 200, schema: z.object({ data: z.array(openItemDto) }) },
    handler: async ({ session, db, query }) => ({ data: await listArOpenItems(db, o2cCompany(session, 'view'), query) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/receivables/reconciliation',
    tag: TAG,
    summary: 'AR control account against the AR sub-ledger: what the sub-ledger posted equals its open items',
    auth: 'user',
    success: { status: 200, schema: reconciliationDto },
    handler: async ({ session, db }) => receivablesReconciliation(db, o2cCompany(session, 'view'))
  }),
  // ---------- receipts, allocation and aging (T-18c, D-101 to D-105) ----------
  defineRoute({
    method: 'get',
    url: '/v1/receivables/receipts',
    tag: TAG,
    summary: 'Customer receipts, newest first, with their allocations',
    auth: 'user',
    query: z.object({ status: z.enum(p2pDocumentStatus.enumValues).optional(), customerId: z.uuid().optional() }),
    success: { status: 200, schema: z.object({ data: z.array(receiptDtoSchema) }) },
    handler: async ({ session, db, query }) => ({ data: await listReceipts(db, o2cCompany(session, 'view'), query) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/receivables/receipts/:id',
    tag: TAG,
    summary: 'A customer receipt with its allocations and journals',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: receiptDtoSchema },
    handler: async ({ session, db, params }) => receiptDto(db, await getReceipt(db, o2cCompany(session, 'view'), params.id))
  }),
  defineRoute({
    method: 'post',
    url: '/v1/receivables/receipts',
    tag: TAG,
    summary: 'Register a draft receipt from a customer into a bank or cash account (default D-101)',
    auth: 'user',
    idempotent: true,
    body: receiptInput,
    success: { status: 201, schema: receiptDtoSchema },
    handler: async ({ session, db, body }) => createReceipt(db, session, o2cCompany(session, 'receipt.enter'), body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/receivables/receipts/:id/post',
    tag: TAG,
    summary: 'Post a receipt once (rule O2C-RCPT-1: Dr bank, Cr AR control), by someone other than its creator; its RCPT number is allocated now',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: receiptDtoSchema },
    handler: async ({ session, db, params }) => postReceipt(db, session, o2cCompany(session, 'receipt.post'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/receivables/receipts/:id/allocate',
    tag: TAG,
    summary: "Allocate a posted receipt to the customer's open invoices, oldest first or as chosen (default D-103); posts nothing",
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: allocationInput,
    success: { status: 200, schema: receiptDtoSchema },
    handler: async ({ session, db, params, body }) => allocateReceipt(db, session, o2cCompany(session, 'receipt.enter'), params.id, body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/receivables/receipts/:id/reverse',
    tag: TAG,
    summary: 'Reverse a posted receipt: its allocations are released and the invoices reopen, then a reversal journal posts (default D-105)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: receiptDtoSchema },
    handler: async ({ session, db, params, body }) => reverseReceipt(db, session, o2cCompany(session, 'reverse'), params.id, body.reason)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/receivables/receipts/:id/cancel',
    tag: TAG,
    summary: 'Cancel a draft receipt (it never had a number)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: receiptDtoSchema },
    handler: async ({ session, db, params, body }) => cancelReceipt(db, session, o2cCompany(session, 'receipt.enter'), params.id, body.reason)
  }),
  defineRoute({
    method: 'get',
    url: '/v1/receivables/aging',
    tag: TAG,
    summary: 'AR aging by customer on a date, with unallocated cash shown apart (default D-104); computed, never stored',
    auth: 'user',
    query: z.object({ asOf: isoDate.optional() }),
    success: { status: 200, schema: agingDto },
    handler: async ({ session, db, query }) => receivablesAging(db, o2cCompany(session, 'view'), query.asOf)
  }),
  // ---------- customer credit notes (T-18d, D-106 to D-110) ----------
  defineRoute({
    method: 'get',
    url: '/v1/receivables/credit-notes',
    tag: TAG,
    summary: 'Customer credit notes, newest first',
    auth: 'user',
    query: z.object({ status: z.enum(p2pDocumentStatus.enumValues).optional(), invoiceId: z.uuid().optional() }),
    success: { status: 200, schema: z.object({ data: z.array(creditNoteDtoSchema) }) },
    handler: async ({ session, db, query }) => ({ data: await listCreditNotes(db, o2cCompany(session, 'view'), query) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/receivables/credit-notes/:id',
    tag: TAG,
    summary: 'A customer credit note with its lines, applications and journals',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: creditNoteDtoSchema },
    handler: async ({ session, db, params }) => creditNoteDto(db, await getCreditNote(db, o2cCompany(session, 'view'), params.id))
  }),
  defineRoute({
    method: 'post',
    url: '/v1/receivables/credit-notes',
    tag: TAG,
    summary: "Register a draft credit note against a posted invoice, by quantity at the invoice lines' prices and VAT (default D-106)",
    auth: 'user',
    idempotent: true,
    body: creditNoteInput,
    success: { status: 201, schema: creditNoteDtoSchema },
    handler: async ({ session, db, body }) => createCreditNote(db, session, o2cCompany(session, 'credit_note.enter'), body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/receivables/credit-notes/:id/post',
    tag: TAG,
    summary: 'Post a credit note once (rule O2C-CRN-1: Dr revenue, Dr output VAT, Cr AR control) by someone other than its creator; applied to its invoice',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: creditNoteDtoSchema },
    handler: async ({ session, db, params }) => postCreditNote(db, session, o2cCompany(session, 'credit_note.post'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/receivables/credit-notes/:id/allocate',
    tag: TAG,
    summary: "Apply what is left on a posted credit note to the customer's other open invoices (default D-107); posts nothing",
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: allocationInput,
    success: { status: 200, schema: creditNoteDtoSchema },
    handler: async ({ session, db, params, body }) => applyCreditNote(db, session, o2cCompany(session, 'credit_note.enter'), params.id, body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/receivables/credit-notes/:id/reverse',
    tag: TAG,
    summary: 'Reverse a posted credit note: applications released, returned goods back on the order, reversal journal (default D-110)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: creditNoteDtoSchema },
    handler: async ({ session, db, params, body }) => reverseCreditNote(db, session, o2cCompany(session, 'reverse'), params.id, body.reason)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/receivables/credit-notes/:id/cancel',
    tag: TAG,
    summary: 'Cancel a draft credit note (it never had a number)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: creditNoteDtoSchema },
    handler: async ({ session, db, params, body }) => cancelCreditNote(db, session, o2cCompany(session, 'credit_note.enter'), params.id, body.reason)
  })
];
