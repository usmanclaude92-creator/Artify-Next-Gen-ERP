// ==========================================
// MODULE 05: PROCUREMENT. The procure-to-pay documents as the AFE API returns them (plan T-17a/T-17b, defaults D-40 to D-55).
// Money, quantities and prices are exact decimal strings; the screens convert them to numbers only to display them.
// ==========================================

export type ApiSupplierStatus = 'ACTIVE' | 'BLOCKED' | 'INACTIVE';
export type ApiPurchaseOrderStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'ISSUED' | 'CLOSED' | 'CANCELLED';
export type ApiRequisitionStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'CONVERTED' | 'CANCELLED';
export type ApiDocumentStatus = 'DRAFT' | 'POSTED' | 'REVERSED' | 'CANCELLED';
export type ApiMatchOutcome = 'MATCHED' | 'WITHIN_TOLERANCE' | 'EXCEPTION';

export interface ApiSupplier {
  id: string;
  code: string;
  name: string;
  nameAr: string | null;
  vatNumber: string | null;
  crNumber: string | null;
  country: string;
  currency: string;
  paymentTermsDays: number;
  status: ApiSupplierStatus;
}

export interface ApiPurchaseOrderLine {
  id: string;
  lineNo: number;
  description: string;
  quantity: string;
  uom: string;
  unitPrice: string;
  netAmount: string;
  taxCode: string;
  vatRate: string;
  vatAmount: string;
  accountCode: string;
  costCenter: string | null;
  profitCenter: string | null;
  receivedQty: string;
  receivedValue: string;
  invoicedQty: string;
  clearedValue: string;
  /** T-17f: the received and cleared values in the base currency, at the receipt rates (GR/IR is kept in base). */
  receivedBase?: string;
  clearedBase?: string;
  /** The requisition line this order line came from (T-17c). */
  requisitionLineId?: string | null;
  /** T-17e: GOODS or SERVICE, and whether receipts need an inspection before they post. */
  lineType?: ApiPoLineType;
  inspectionRequired?: boolean;
}

export type ApiPoLineType = 'GOODS' | 'SERVICE';
export type ApiInspectionStatus = 'NOT_REQUIRED' | 'PENDING' | 'INSPECTED';

export interface ApiPurchaseOrder {
  id: string;
  number: string;
  supplierId: string;
  supplierName: string;
  currency: string;
  orderDate: string;
  status: ApiPurchaseOrderStatus;
  netTotal: string;
  vatTotal: string;
  grossTotal: string;
  /** T-17f: base units per one order-currency unit on the order date ("1.00000000" in the base currency) and the gross in base. */
  exchangeRate?: string;
  baseGrossTotal?: string;
  notes: string;
  approvalRequestId: string | null;
  approvedByLabel: string | null;
  issuedAt: string | null;
  /** T-17e: set when the order is closed (final). */
  closedByLabel?: string | null;
  closedAt?: string | null;
  closeReason?: string | null;
  createdByLabel: string;
  requisitionId?: string | null;
  requisitionNumber?: string | null;
  lines: ApiPurchaseOrderLine[];
}

export interface ApiRequisitionLine {
  id: string;
  lineNo: number;
  description: string;
  quantity: string;
  uom: string;
  estimatedUnitPrice: string;
  estimatedAmount: string;
  accountCode: string;
  accountName: string;
  costCenter: string | null;
}

/** A purchase requisition (plan T-17c, defaults D-56 to D-59). */
export interface ApiRequisition {
  id: string;
  number: string;
  title: string;
  neededBy: string | null;
  notes: string;
  status: ApiRequisitionStatus;
  currency: string;
  estimatedTotal: string;
  approvalRequestId: string | null;
  approvedByLabel: string | null;
  poId: string | null;
  poNumber: string | null;
  poStatus: ApiPurchaseOrderStatus | null;
  createdByLabel: string;
  createdAt: string;
  lines: ApiRequisitionLine[];
}

export interface ApiGoodsReceipt {
  id: string;
  number: string;
  poId: string;
  poNumber: string;
  /** T-17f: the order's currency and the rate fixed when the receipt posted. */
  currency?: string;
  exchangeRate?: string;
  receiptDate: string;
  deliveryNote: string;
  status: ApiDocumentStatus;
  journalId: string | null;
  reversalJournalId: string | null;
  createdByLabel: string;
  postedByLabel: string | null;
  lines: {
    id: string;
    lineNo: number;
    poLineId: string;
    poLineNo: number;
    description: string;
    lineType?: ApiPoLineType;
    quantityAccepted: string;
    quantityRejected: string;
    value: string;
    baseValue?: string;
    inspection?: ApiInspectionStatus;
    inspectionNote?: string;
    inspectedByLabel?: string | null;
    inspectedAt?: string | null;
  }[];
}

export interface ApiSupplierInvoice {
  id: string;
  number: string;
  supplierId: string;
  supplierName: string;
  poId: string;
  poNumber: string;
  supplierInvoiceNo: string;
  invoiceDate: string;
  postingDate: string;
  dueDate: string | null;
  currency: string;
  statedNet: string;
  statedVat: string;
  statedGross: string;
  /** T-17f: the rate in force on the posting date, fixed when the invoice was entered, and the gross in base at that rate. */
  exchangeRate?: string;
  baseGross?: string;
  status: ApiDocumentStatus;
  onHold: boolean;
  matchOutcome: string | null;
  overrideRequestId: string | null;
  overrideStatus: string | null;
  journalId: string | null;
  reversalJournalId: string | null;
  createdByLabel: string;
  postedByLabel: string | null;
  lines: { id: string; lineNo: number; poLineId: string; description: string; quantity: string; unitPrice: string; taxCode: string; vatRate: string; netAmount: string; vatAmount: string; clearing: string; clearingBase?: string }[];
}

export interface ApiMatchResult {
  outcome: ApiMatchOutcome;
  errors: string[];
  exceptions: string[];
  differences: string[];
  lines: { lineNo: number; net: string; vat: string }[];
  computed: { net: string; vat: string; gross: string };
}

export interface ApiOpenItem {
  id: string;
  /** An invoice opens a positive item; a credit or debit note a negative one against the invoice it reduces (T-17d). */
  documentType: 'INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
  invoiceId: string;
  invoiceNumber: string;
  supplierInvoiceNo: string;
  creditNoteId: string | null;
  documentNumber: string;
  supplierId: string;
  supplierName: string;
  documentDate: string;
  dueDate: string;
  currency: string;
  amount: string;
  baseAmount?: string;
  /** T-19a (D-133): what posted supplier payments settled, and what is still open. */
  settledAmount?: string;
  outstanding?: string;
  status: 'OPEN' | 'CLOSED' | 'REVERSED';
  onHold: boolean;
}

/** A bank account on the server (T-19a, D-129, D-136): linked to one BANK GL account, its number masked. */
export interface ApiBankAccount {
  id: string;
  code: string;
  name: string;
  bankName: string;
  accountNumberMasked: string;
  ibanMasked: string;
  currency: string;
  glAccountCode: string;
  glAccountName: string;
  status: 'ACTIVE' | 'CLOSED';
  signatories: { id: string; userId: string; userName: string; signingLimit: string; validFrom: string; validTo: string | null; isActive: boolean }[];
}

export type ApiSupplierPaymentStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'POSTED' | 'REVERSED' | 'CANCELLED';

/** A supplier payment (T-19a, D-132 to D-135): entered, approved and released by three people; posts Dr AP, Cr bank once. */
export interface ApiSupplierPayment {
  id: string;
  number: string | null;
  supplierId: string;
  supplierName: string;
  bankAccountId: string;
  bankAccountCode: string;
  bankGlAccountCode: string;
  paymentDate: string;
  currency: string;
  amount: string;
  reference: string;
  status: ApiSupplierPaymentStatus;
  journalNumber: string | null;
  reversalJournalNumber: string | null;
  createdByLabel: string;
  approvedByLabel: string | null;
  postedByLabel: string | null;
  lines: { id: string; openItemId: string; documentType: 'INVOICE' | 'CREDIT_NOTE'; documentNumber: string; dueDate: string; amount: string; releasedAt: string | null }[];
}

export interface SupplierPaymentDraft {
  supplierId: string;
  bankAccountId: string;
  paymentDate: string;
  reference?: string;
  /** Omitted: every payable item of the supplier is paid in full. */
  lines?: { openItemId: string; amount: string }[];
}

/** A return of goods against a posted receipt (T-17d, D-60, D-61). */
export interface ApiPurchaseReturn {
  id: string;
  number: string;
  poId: string;
  poNumber: string;
  receiptId: string;
  receiptNumber: string;
  returnDate: string;
  reason: string;
  status: ApiDocumentStatus;
  journalId: string | null;
  reversalJournalId: string | null;
  createdByLabel: string;
  postedByLabel: string | null;
  value: string;
  lines: { id: string; lineNo: number; receiptLineId: string; poLineId: string; poLineNo: number; description: string; unitPrice: string; quantity: string; value: string }[];
}

export type ApiNoteKind = 'CREDIT_NOTE' | 'DEBIT_NOTE';

/** A supplier's credit note or a debit note we raise, against a posted invoice (T-17d, D-62 to D-67). */
export interface ApiSupplierNote {
  id: string;
  number: string;
  kind: ApiNoteKind;
  supplierId: string;
  supplierName: string;
  invoiceId: string;
  invoiceNumber: string;
  supplierInvoiceNo: string;
  poId: string;
  poNumber: string;
  supplierDocumentNo: string;
  documentDate: string;
  postingDate: string;
  currency: string;
  reason: string;
  statedNet: string;
  statedVat: string;
  statedGross: string;
  status: ApiDocumentStatus;
  journalId: string | null;
  reversalJournalId: string | null;
  createdByLabel: string;
  postedByLabel: string | null;
  lines: { id: string; lineNo: number; invoiceLineId: string; invoiceLineNo: number; poLineId: string; description: string; quantity: string; taxCode: string; vatRate: string; netAmount: string; vatAmount: string; clearing: string }[];
}

export interface ApiCurrencyReconciliation {
  accountCode: string;
  currency: string;
  postedBySubLedger: string;
  openItems: string;
  postedBySubLedgerBase: string;
  openItemsBase: string;
  ledgerBalanceBase: string;
  difference: string;
  reconciled: boolean;
}

export interface ApiReconciliation {
  currency: string;
  payables: {
    accountCode: string;
    /** T-17f: every AP control account (one per currency). */
    accountCodes?: string[];
    ledgerBalance: string;
    postedBySubLedger: string;
    balanceBeforeSubLedger: string;
    openItems: string;
    difference: string;
    reconciled: boolean;
    /** T-17f: each AP control account kept in a foreign currency, reconciled in its own currency. */
    byCurrency?: ApiCurrencyReconciliation[];
  };
  goodsReceivedNotInvoiced: { accountCode: string; ledgerBalance: string; receivedNotCleared: string; difference: string; reconciled: boolean };
}

/** T-17g (D-85): aging buckets, from not yet due to over 90 days past due. */
export type ApiAgingBucket = 'CURRENT' | 'DAYS_1_30' | 'DAYS_31_60' | 'DAYS_61_90' | 'OVER_90';
export type ApiBucketAmounts = Record<ApiAgingBucket, string>;

export interface ApiAgingReport {
  currency: string;
  asOf: string;
  rows: { supplierId: string; supplierName: string; currency: string; buckets: ApiBucketAmounts; total: string; baseBuckets: ApiBucketAmounts; baseTotal: string }[];
  baseBuckets: ApiBucketAmounts;
  baseTotal: string;
}

export interface ApiPayableItem {
  id: string;
  documentType: 'INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
  documentNumber: string;
  invoiceNumber: string;
  supplierId: string;
  supplierName: string;
  dueDate: string;
  currency: string;
  amount: string;
  baseAmount: string;
  onHold: boolean;
}

/** T-17g (D-86): read only; computed by the server on request, nothing is reserved or paid until Wave 4. */
export interface ApiPaymentProposal {
  currency: string;
  payBy: string;
  groups: { supplierId: string; supplierName: string; currency: string; items: ApiPayableItem[]; amount: string; baseAmount: string; proposed: boolean; exclusion: 'CREDIT_EXCEEDS_DUE' | null }[];
  held: ApiPayableItem[];
  totals: { currency: string; amount: string; baseAmount: string }[];
  baseTotal: string;
}

/** A VAT code and a posting account the PO form offers; both come from the Finance configuration on the server. */
export interface ApiTaxCodeOption {
  code: string;
  name: string;
  rate: string;
  isActive: boolean;
}
export interface ApiAccountOption {
  code: string;
  name: string;
  accountClass: string;
  isPostable: boolean;
  isActive: boolean;
}

// ---------- what the screens send ----------

export interface PurchaseOrderDraft {
  supplierId: string;
  orderDate: string;
  notes?: string;
  lines: { description: string; quantity: string; uom: string; unitPrice: string; taxCode: string; accountCode: string; costCenter?: string; lineType?: ApiPoLineType; inspectionRequired?: boolean }[];
}

export interface RequisitionDraft {
  title: string;
  neededBy?: string;
  notes?: string;
  lines: { description: string; quantity: string; uom: string; estimatedUnitPrice: string; accountCode: string; costCenter?: string }[];
}

/** Converts a whole approved requisition into one draft purchase order (D-58). */
export interface RequisitionConversion {
  supplierId: string;
  orderDate?: string;
  notes?: string;
  lines: { lineId: string; taxCode: string; unitPrice?: string }[];
}

export interface GoodsReceiptDraft {
  poId: string;
  receiptDate: string;
  deliveryNote?: string;
  lines: { poLineId: string; quantityAccepted: string; quantityRejected?: string }[];
}

/** T-17e: the inspection of a draft receipt's pending lines; each splits the delivered quantity. */
export interface ReceiptInspection {
  lines: { lineId: string; quantityAccepted: string; quantityRejected: string; note?: string }[];
}

export interface PurchaseReturnDraft {
  receiptId: string;
  returnDate: string;
  reason: string;
  lines: { receiptLineId: string; quantity: string }[];
}

export interface SupplierNoteDraft {
  kind: ApiNoteKind;
  invoiceId: string;
  supplierDocumentNo?: string;
  documentDate: string;
  reason: string;
  statedNet?: string;
  statedVat?: string;
  statedGross?: string;
  lines: { invoiceLineId: string; quantity: string; netAmount: string }[];
}

export interface SupplierInvoiceDraft {
  poId: string;
  supplierInvoiceNo: string;
  invoiceDate: string;
  postingDate?: string;
  statedNet: string;
  statedVat: string;
  statedGross: string;
  lines: { poLineId: string; quantity: string; unitPrice: string }[];
}

/** Everything the procure-to-pay screens read for one company. */
export interface P2PSnapshot {
  suppliers: ApiSupplier[];
  requisitions: ApiRequisition[];
  purchaseOrders: ApiPurchaseOrder[];
  receipts: ApiGoodsReceipt[];
  invoices: ApiSupplierInvoice[];
  returns: ApiPurchaseReturn[];
  notes: ApiSupplierNote[];
  openItems: ApiOpenItem[];
  reconciliation: ApiReconciliation | null;
  taxCodes: ApiTaxCodeOption[];
  accounts: ApiAccountOption[];
}

export const EMPTY_P2P_SNAPSHOT: P2PSnapshot = {
  suppliers: [],
  requisitions: [],
  purchaseOrders: [],
  receipts: [],
  invoices: [],
  returns: [],
  notes: [],
  openItems: [],
  reconciliation: null,
  taxCodes: [],
  accounts: []
};

// ---------- T-19b: bank statements and reconciliation (ADR 0008 section 19, defaults D-139 to D-147) ----------

export type ApiReconciliationStatus = 'DRAFT' | 'SUBMITTED' | 'SIGNED';
export interface ApiBankReconciliation {
  id: string;
  bankAccountId: string;
  statementId: string;
  statementDate: string;
  bookBalance: string;
  bankBalance: string;
  bankOnlyTotal: string;
  bookOnlyTotal: string;
  difference: string;
  status: ApiReconciliationStatus;
  preparedBy: string | null;
  preparedByLabel: string;
  submittedAt: string | null;
  signedByLabel: string | null;
  signedAt: string | null;
}
export interface ApiBankStatement {
  id: string;
  bankAccountId: string;
  statementNo: string;
  fromDate: string;
  statementDate: string;
  currency: string;
  openingBalance: string;
  closingBalance: string;
  format: 'CSV' | 'MT940';
  lineCount: number;
  importedByLabel: string;
  importedAt: string;
  reconciliation: ApiBankReconciliation | null;
}
export interface ApiStatementLine {
  id: string;
  lineNo: number;
  bookingDate: string;
  valueDate: string;
  amount: string;
  reference: string;
  counterparty: string;
  description: string;
  matchId: string | null;
  matchRule: 'R1' | 'R2' | 'MANUAL' | null;
}
export interface ApiOpenStatementLine {
  id: string;
  statementId: string;
  bookingDate: string;
  valueDate: string;
  amount: string;
  reference: string;
  counterparty: string;
  description: string;
}
export interface ApiBookLine {
  id: string;
  date: string;
  amount: string;
  journalId: string;
  journalNumber: string;
  voucherType: string;
  reference: string;
  narration: string;
}
export interface ApiUnmatched {
  cutoff: string | null;
  statementLines: ApiOpenStatementLine[];
  bookLines: ApiBookLine[];
}
export interface ApiStatementDetail extends ApiBankStatement {
  lines: ApiStatementLine[];
}
export interface StatementFormatDraft {
  delimiter: ',' | ';';
  hasHeader: boolean;
  dateFormat: 'YYYY-MM-DD' | 'DD/MM/YYYY';
  dateColumn: number;
  valueDateColumn?: number | null;
  amountColumn?: number | null;
  debitColumn?: number | null;
  creditColumn?: number | null;
  referenceColumn?: number | null;
  counterpartyColumn?: number | null;
  descriptionColumn?: number | null;
}
export interface StatementImportDraft {
  bankAccountId: string;
  format: 'CSV' | 'MT940';
  content: string;
  statementNo?: string;
  fromDate?: string;
  statementDate?: string;
  openingBalance?: string;
  closingBalance?: string;
}
