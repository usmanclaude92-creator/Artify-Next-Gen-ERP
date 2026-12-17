// ==========================================
// MODULE 06: SALES & CRM. The order-to-cash documents as the AFE API returns them (plans T-18a to T-18d, defaults D-89 to D-110).
// Money, quantities and prices are exact decimal strings; the screens convert them to numbers only to display them.
// ==========================================

import type { ApiAccountOption, ApiTaxCodeOption } from '@/src/modules/procurement/types/p2pApi';

export type ApiCustomerStatus = 'ACTIVE' | 'BLOCKED' | 'INACTIVE';
export type ApiSalesOrderStatus = 'DRAFT' | 'APPROVED' | 'ON_CREDIT_HOLD' | 'RELEASED' | 'CLOSED' | 'CANCELLED';
export type ApiSalesLineType = 'GOODS' | 'SERVICE';
export type ApiQuotationStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'CONVERTED' | 'CANCELLED';
export type ApiO2CDocumentStatus = 'DRAFT' | 'POSTED' | 'REVERSED' | 'CANCELLED';

export interface ApiCustomer {
  id: string;
  code: string;
  name: string;
  nameAr: string | null;
  vatNumber: string | null;
  crNumber: string | null;
  country: string;
  currency: string;
  paymentTermsDays: number;
  creditLimit: string;
  creditHold: boolean;
  creditHoldReason: string | null;
  creditChangedAt: string | null;
  status: ApiCustomerStatus;
}

/** The server's view of a customer's credit: limit, exposure (open AR and uninvoiced orders) and what is still available. */
export interface ApiCustomerCredit {
  customerId: string;
  currency: string;
  creditLimit: string;
  openItems: string;
  openOrders: string;
  exposure: string;
  available: string;
  creditHold: boolean;
  creditHoldReason: string | null;
  /** T-18f (D-118): days the oldest outstanding invoice is overdue; over 60 new orders go on credit hold. */
  oldestOverdueDays: number;
  overdueHold: boolean;
}

export interface ApiCreditCheck {
  exposure: string;
  available: string;
  withinLimit: boolean;
  reasons: string[];
}

export interface ApiSalesOrderLine {
  id: string;
  lineNo: number;
  lineType: ApiSalesLineType;
  description: string;
  quantity: string;
  uom: string;
  unitPrice: string;
  discountPercent: string;
  taxCode: string;
  vatRate: string;
  netAmount: string;
  vatAmount: string;
  accountCode: string;
  costCenter: string | null;
  profitCenter: string | null;
  deliveredQty: string;
  invoicedQty: string;
}

export interface ApiSalesOrder {
  id: string;
  number: string;
  customerId: string;
  customerName: string;
  currency: string;
  orderDate: string;
  customerReference: string;
  status: ApiSalesOrderStatus;
  netTotal: string;
  vatTotal: string;
  grossTotal: string;
  /** T-18h (D-125): the rate on the document date (1 in OMR) and the gross in the base currency. */
  exchangeRate: string;
  baseGrossTotal: string;
  uninvoicedGross: string;
  notes: string;
  creditExposure: string | null;
  creditLimitChecked: string | null;
  creditCheckedAt: string | null;
  creditRequestId: string | null;
  releasedByLabel: string | null;
  releasedAt: string | null;
  closedByLabel: string | null;
  closedAt: string | null;
  closeReason: string | null;
  createdByLabel: string;
  creditCheck?: ApiCreditCheck;
  lines: ApiSalesOrderLine[];
}

/** A sales quotation (T-18e, D-111 to D-115): approved once, then converted whole into a draft order before it expires. */
export interface ApiSalesQuotation {
  id: string;
  number: string;
  customerId: string;
  customerName: string;
  currency: string;
  quoteDate: string;
  validUntil: string;
  expired: boolean;
  customerReference: string;
  status: ApiQuotationStatus;
  netTotal: string;
  vatTotal: string;
  grossTotal: string;
  /** T-18h (D-125): the rate on the document date (1 in OMR) and the gross in the base currency. */
  exchangeRate: string;
  baseGrossTotal: string;
  maxDiscountPercent: string;
  notes: string;
  approvalRequestId: string | null;
  approvedByLabel: string | null;
  orderId: string | null;
  cancelReason: string | null;
  createdByLabel: string;
  lines: Omit<ApiSalesOrderLine, 'deliveredQty' | 'invoicedQty'>[];
}

export interface ApiDeliveryNote {
  id: string;
  number: string;
  orderId: string;
  orderNumber: string;
  deliveryDate: string;
  shipTo: string;
  status: ApiO2CDocumentStatus;
  createdByLabel: string;
  postedByLabel: string | null;
  postedAt: string | null;
  reversedAt: string | null;
  lines: { id: string; lineNo: number; orderLineId: string; description: string; uom: string; quantity: string }[];
}

export interface ApiCustomerInvoice {
  id: string;
  /** Allocated only when the invoice posts (D-98); null while it is a draft. */
  number: string | null;
  customerId: string;
  customerName: string;
  orderId: string;
  orderNumber: string;
  invoiceDate: string;
  dueDate: string;
  currency: string;
  netTotal: string;
  vatTotal: string;
  grossTotal: string;
  /** T-18h (D-126): the rate on the invoice date (1 in OMR) and the gross in the base currency. */
  exchangeRate: string;
  baseGross: string;
  notes: string;
  status: ApiO2CDocumentStatus;
  journalId: string | null;
  journalNumber: string | null;
  reversalJournalId: string | null;
  reversalJournalNumber: string | null;
  createdByLabel: string;
  postedByLabel: string | null;
  postedAt: string | null;
  lines: {
    id: string;
    lineNo: number;
    orderLineId: string;
    description: string;
    quantity: string;
    unitPrice: string;
    discountPercent: string;
    taxCode: string;
    vatRate: string;
    netAmount: string;
    vatAmount: string;
  }[];
}

export interface ApiArOpenItem {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  documentDate: string;
  dueDate: string;
  currency: string;
  amount: string;
  baseAmount: string;
  /** What receipts allocated to it have settled (T-18c). */
  settledAmount: string;
  outstanding: string;
  status: 'OPEN' | 'CLOSED' | 'REVERSED';
}

export interface ApiArReconciliation {
  currency: string;
  accountCode: string;
  ledgerBalance: string;
  postedBySubLedger: string;
  balanceBeforeSubLedger: string;
  openItems: string;
  /** Receipts not yet allocated: a credit the customers hold, deducted from the open items (D-102). */
  unappliedCash: string;
  difference: string;
  reconciled: boolean;
  /** T-18h (D-128): every AR control account, and per foreign currency what the sub-ledger posted against its open items. */
  accountCodes: string[];
  byCurrency: { currency: string; accountCode: string; postedBySubLedger: string; openItems: string; ledgerBalanceBase: string; openItemsBase: string; reconciled: boolean }[];
}

export interface ApiReceiptAllocation {
  id: string;
  openItemId: string;
  invoiceNumber: string;
  amount: string;
  allocatedByLabel: string;
  allocatedAt: string;
  releasedAt: string | null;
}

/** A customer receipt (plan T-18c, D-101 to D-105): numbered when it posts, Dr bank Cr AR control. */
export interface ApiCustomerReceipt {
  id: string;
  number: string | null;
  customerId: string;
  customerName: string;
  receiptDate: string;
  bankAccountCode: string;
  bankAccountName: string;
  currency: string;
  /** The bank leg in the base currency. */
  amount: string;
  /** T-19i (D-208): for a customer kept in a foreign currency, its currency, the face amount received (allocated in full when posted) and the rate of the receipt date. */
  foreignCurrency?: string | null;
  foreignAmount?: string | null;
  exchangeRate?: string;
  allocatedAmount: string;
  unallocatedAmount: string;
  reference: string;
  notes: string;
  status: ApiO2CDocumentStatus;
  journalId: string | null;
  journalNumber: string | null;
  reversalJournalId: string | null;
  reversalJournalNumber: string | null;
  createdByLabel: string;
  postedByLabel: string | null;
  postedAt: string | null;
  allocations: ApiReceiptAllocation[];
}

/** A customer credit note (plan T-18d, D-106 to D-110): against one posted invoice, numbered when it posts. */
export interface ApiCustomerCreditNote {
  id: string;
  number: string | null;
  invoiceId: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  creditDate: string;
  currency: string;
  reason: string;
  netTotal: string;
  vatTotal: string;
  grossTotal: string;
  allocatedAmount: string;
  unallocatedAmount: string;
  status: ApiO2CDocumentStatus;
  journalId: string | null;
  journalNumber: string | null;
  reversalJournalId: string | null;
  reversalJournalNumber: string | null;
  createdByLabel: string;
  postedByLabel: string | null;
  postedAt: string | null;
  lines: { id: string; lineNo: number; invoiceLineId: string; invoiceLineNo: number; description: string; quantity: string; unitPrice: string; discountPercent: string; taxCode: string; vatRate: string; netAmount: string; vatAmount: string; goodsReturned: boolean }[];
  allocations: ApiReceiptAllocation[];
}

export type ApiAgingBuckets = Record<'CURRENT' | 'DAYS_1_30' | 'DAYS_31_60' | 'DAYS_61_90' | 'OVER_90', string>;

/** AR aging (D-104): computed by the server on a date, with unallocated cash apart. */
export interface ApiReceivablesAging {
  currency: string;
  asOf: string;
  rows: { customerId: string; customerName: string; buckets: ApiAgingBuckets; unapplied: string; net: string }[];
  buckets: ApiAgingBuckets;
  unapplied: string;
  net: string;
}

// ---------- what the screens send ----------

export interface ApiDunningItem {
  invoiceNumber: string;
  dueDate: string;
  daysOverdue: number;
  outstanding: string;
}

/** A dunning run (T-18f, D-116, D-117): letters at level 1 to 3 by the oldest overdue invoice, kept as issued; nothing is sent. */
export interface ApiDunningRun {
  id: string;
  number: string;
  asOf: string;
  currency: string;
  letterCount: number;
  overdueTotal: string;
  createdByLabel: string;
  createdAt: string;
  letters: {
    id: string;
    customerId: string;
    customerCode: string;
    customerName: string;
    level: number;
    oldestDaysOverdue: number;
    overdueAmount: string;
    unappliedCredit: string;
    items: ApiDunningItem[];
  }[];
}

/** A customer statement (T-18f, D-119), computed from the posted documents. */
export interface ApiCustomerStatement {
  customerId: string;
  customerCode: string;
  customerName: string;
  currency: string;
  from: string;
  to: string;
  openingBalance: string;
  totalDebit: string;
  totalCredit: string;
  closingBalance: string;
  lines: { date: string; kind: string; reference: string; debit: string; credit: string; balance: string }[];
  openItems: ApiDunningItem[];
}

export interface CustomerDraft {
  code: string;
  name: string;
  nameAr?: string;
  vatNumber?: string;
  crNumber?: string;
  country: string;
  /** T-18h (D-124): the base currency when left out; a foreign one needs its own AR control account. */
  currency?: string;
  paymentTermsDays: number;
  creditLimit?: string;
}

export interface CreditChange {
  creditLimit?: string;
  creditHold?: boolean;
  reason: string;
}

export interface SalesOrderLineDraft {
  lineType: ApiSalesLineType;
  description: string;
  quantity: string;
  uom: string;
  unitPrice: string;
  discountPercent?: string;
  taxCode: string;
  accountCode: string;
}

export interface SalesOrderDraft {
  customerId: string;
  orderDate: string;
  customerReference?: string;
  notes?: string;
  lines: SalesOrderLineDraft[];
}

export interface QuotationDraft extends Omit<SalesOrderDraft, 'orderDate'> {
  quoteDate: string;
  validUntil?: string;
}

export interface ReceiptDraft {
  customerId: string;
  receiptDate: string;
  bankAccountCode: string;
  amount: string;
  reference?: string;
  notes?: string;
}

export interface CreditNoteDraft {
  invoiceId: string;
  creditDate: string;
  reason: string;
  lines: { invoiceLineId: string; quantity: string; goodsReturned?: boolean }[];
}

export type ReceiptAllocationDraft = { mode: 'OLDEST_FIRST' } | { mode: 'MANUAL'; allocations: { openItemId: string; amount: string }[] };

export interface O2CDocumentDraft {
  orderId: string;
  /** The delivery or invoice date. */
  date: string;
  lines: { orderLineId: string; quantity: string }[];
}


// ---------- CRM (plan T-18g, defaults D-120 to D-123): no ledger effect ----------

export type ApiLeadStatus = 'NEW' | 'QUALIFIED' | 'CONVERTED' | 'DISQUALIFIED';
export type ApiOpportunityStage = 'PROSPECTING' | 'PROPOSAL' | 'NEGOTIATION' | 'WON' | 'LOST';
export type ApiActivityType = 'CALL' | 'MEETING' | 'EMAIL' | 'TASK';

/** A lead with the minimal fields of D-120; its contact details stay out of the audit log (D-122). */
export interface ApiLead {
  id: string;
  number: string;
  organisation: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  source: string;
  estimatedValue: string;
  status: ApiLeadStatus;
  notes: string;
  opportunityId: string | null;
  disqualifyReason: string | null;
  createdByLabel: string;
  createdAt: string;
}

export interface ApiOpportunity {
  id: string;
  number: string;
  title: string;
  customerId: string | null;
  customerName: string | null;
  prospectName: string;
  leadId: string | null;
  leadNumber: string | null;
  currency: string;
  amount: string;
  probability: number;
  stage: ApiOpportunityStage;
  expectedCloseDate: string | null;
  quotationId: string | null;
  quotationNumber: string | null;
  lostReason: string | null;
  closedOn: string | null;
  createdByLabel: string;
}

export interface ApiActivity {
  id: string;
  activityType: ApiActivityType;
  subject: string;
  dueDate: string;
  leadId: string | null;
  leadNumber: string | null;
  opportunityId: string | null;
  opportunityNumber: string | null;
  customerId: string | null;
  customerName: string | null;
  completedOn: string | null;
  outcome: string;
  overdue: boolean;
  createdByLabel: string;
}

export interface ApiPipeline {
  currency: string;
  stages: { stage: ApiOpportunityStage; count: number; amount: string; weighted: string }[];
}

export interface LeadDraft {
  organisation: string;
  contactName: string;
  contactEmail?: string;
  contactPhone?: string;
  source?: string;
  estimatedValue?: string;
  notes?: string;
}

export interface OpportunityDraft {
  title: string;
  customerId?: string | null;
  prospectName?: string;
  amount?: string;
  probability?: number;
  stage?: ApiOpportunityStage;
  expectedCloseDate?: string | null;
  quotationId?: string | null;
}

export interface ActivityDraft {
  activityType: ApiActivityType;
  subject: string;
  dueDate: string;
  leadId?: string;
  opportunityId?: string;
  customerId?: string;
}

export interface O2CSnapshot {
  customers: ApiCustomer[];
  orders: ApiSalesOrder[];
  quotations: ApiSalesQuotation[];
  deliveries: ApiDeliveryNote[];
  invoices: ApiCustomerInvoice[];
  openItems: ApiArOpenItem[];
  reconciliation: ApiArReconciliation | null;
  receipts: ApiCustomerReceipt[];
  creditNotes: ApiCustomerCreditNote[];
  dunningRuns: ApiDunningRun[];
  aging: ApiReceivablesAging | null;
  leads: ApiLead[];
  opportunities: ApiOpportunity[];
  activities: ApiActivity[];
  pipeline: ApiPipeline | null;
  taxCodes: ApiTaxCodeOption[];
  accounts: ApiAccountOption[];
}

/** A cheque received from a customer (T-19f, D-178 to D-183): off the ledger until deposited as a customer receipt. */
export type ApiReceivedChequeStatus = 'HELD' | 'DEPOSITED' | 'CLEARED' | 'BOUNCED' | 'RETURNED' | 'CANCELLED';
export interface ApiReceivedCheque {
  id: string;
  number: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  drawerBank: string;
  chequeNumber: string;
  currency: string;
  amount: string;
  chequeDate: string;
  receivedDate: string;
  notes: string;
  status: ApiReceivedChequeStatus;
  depositBankAccountId: string | null;
  depositBankAccountCode: string | null;
  depositBankAccountName: string | null;
  receiptId: string | null;
  receiptNumber: string | null;
  receiptStatus: string | null;
  /** The bank credited the deposit on a statement; it is shown, not taken as clearance. */
  creditedOnStatement: boolean;
  replacedById: string | null;
  replacedByNumber: string | null;
  bounceDate: string | null;
  reason: string | null;
  createdByLabel: string;
  depositedByLabel: string | null;
  decidedByLabel: string | null;
}
export interface ApiReceivedCheques {
  data: ApiReceivedCheque[];
  heldByCustomer: { customerId: string; customerName: string; count: number; amount: string }[];
  depositAccounts: { id: string; code: string; name: string }[];
}
export interface ApiChequesDue {
  today: string;
  days: number;
  received: (ApiReceivedCheque & { overdue: boolean })[];
  issued: { id: string; paymentId: string | null; number: string; bankAccountCode: string; payee: string; amount: string; chequeDate: string; overdue: boolean }[];
}
export interface ReceivedChequeDraft {
  customerId: string;
  drawerBank: string;
  chequeNumber: string;
  amount: string;
  chequeDate: string;
  receivedDate: string;
  notes?: string;
}

export const EMPTY_O2C_SNAPSHOT: O2CSnapshot = {
  customers: [],
  orders: [],
  quotations: [],
  deliveries: [],
  invoices: [],
  openItems: [],
  reconciliation: null,
  receipts: [],
  creditNotes: [],
  dunningRuns: [],
  aging: null,
  leads: [],
  opportunities: [],
  activities: [],
  pipeline: null,
  taxCodes: [],
  accounts: []
};
