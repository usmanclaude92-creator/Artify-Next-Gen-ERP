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
  /** T-19d (D-163): a bank account, or a cash account (no bank, number, statements or cheque books). Older servers omit it. */
  kind?: 'BANK' | 'CASH';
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
  /** The bank leg in the base currency. */
  amount: string;
  /** T-19i (D-208): for a supplier kept in a foreign currency, its currency, the face amount paid and the rate of the payment date. */
  foreignCurrency?: string | null;
  foreignAmount?: string | null;
  exchangeRate?: string;
  reference: string;
  status: ApiSupplierPaymentStatus;
  journalNumber: string | null;
  reversalJournalNumber: string | null;
  createdByLabel: string;
  approvedByLabel: string | null;
  postedByLabel: string | null;
  lines: { id: string; openItemId: string; documentType: 'INVOICE' | 'CREDIT_NOTE'; documentNumber: string; dueDate: string; amount: string; baseAmount?: string | null; releasedAt: string | null }[];
  /** T-19c (D-149 to D-152): the run it belongs to, how it is paid, the supplier's bank account (masked) or its cheque. */
  runId?: string | null;
  method?: ApiPaymentMethod;
  supplierBankAccount?: ApiRunSupplierBank | null;
  chequeNumber?: string | null;
  /** T-19f (D-184): POST_DATED while a post-dated cheque is out and the payment is not yet released. */
  chequeStatus?: 'ISSUED' | 'VOID' | 'POST_DATED' | null;
}

/** T-19c: TRANSFER or CHEQUE; T-19d (D-163): CASH, only from a cash account (never in a run). */
export type ApiPaymentMethod = 'TRANSFER' | 'CHEQUE' | 'CASH';
export interface ApiRunSupplierBank {
  bankName: string;
  beneficiaryName: string;
  accountMasked: string;
  verified: boolean;
}

/** A payment run (T-19c, D-148 to D-150): one payment per supplier, approved and released as a whole. */
export interface ApiPaymentRun {
  id: string;
  number: string;
  bankAccountId: string;
  bankAccountCode: string;
  bankAccountName: string;
  paymentDate: string;
  payBy: string;
  method: ApiPaymentMethod;
  currency: string;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'RELEASED' | 'CANCELLED';
  total: string;
  paymentCount: number;
  createdByLabel: string;
  approvedByLabel: string | null;
  approvedTotal: string | null;
  releasedByLabel: string | null;
  releasedAt: string | null;
  cancelReason: string | null;
  payments: {
    id: string;
    number: string | null;
    supplierId: string;
    supplierName: string;
    supplierCode: string;
    amount: string;
    status: ApiSupplierPaymentStatus;
    method: ApiPaymentMethod;
    supplierBankAccount: ApiRunSupplierBank | null;
    chequeNumber: string | null;
    lineCount: number;
  }[];
  files: { sequence: number; format: 'PAIN001' | 'CSV'; fileHash: string; paymentCount: number; total: string; isDuplicate: boolean; reason: string | null; generatedByLabel: string; createdAt: string }[];
}

export interface ApiRunPreview {
  currency: string;
  payBy: string;
  method: ApiPaymentMethod;
  included: { supplierId: string; supplierName: string; amount: string; lines: { openItemId: string; amount: string }[]; supplierBankAccountId: string | null }[];
  excluded: { supplierId: string; supplierName: string; reason: string; message: string }[];
  total: string;
  held: { supplierName: string; documentNumber: string; amount: string }[];
}

export interface PaymentRunDraft {
  bankAccountId: string;
  paymentDate: string;
  payBy: string;
  method: Exclude<ApiPaymentMethod, 'CASH'>;
  supplierIds?: string[];
}

/** Supplier bank details (T-19c, D-153): masked; verified by someone other than the last person who changed them. */
export interface ApiSupplierBankAccount {
  id: string;
  supplierId: string;
  bankName: string;
  swiftCode: string;
  accountNumberMasked: string;
  ibanMasked: string;
  currency: string;
  beneficiaryName: string;
  isActive: boolean;
  verified: boolean;
  updatedByLabel: string;
  verifiedByLabel: string | null;
  verifiedAt: string | null;
}

export interface SupplierBankDraft {
  bankName: string;
  swiftCode: string;
  accountNumber: string;
  iban: string;
  currency: string;
  beneficiaryName: string;
}

/** A cheque book of a bank account and the cheques issued from it (T-19c, D-152). */
export interface ApiChequeBook {
  id: string;
  bankAccountId: string;
  firstNumber: string;
  lastNumber: string;
  nextNumber: string | null;
  leavesLeft: number;
  status: 'ACTIVE' | 'EXHAUSTED';
  createdByLabel: string;
}

export interface ApiCheque {
  id: string;
  bankAccountId: string;
  number: string;
  paymentNumber: string | null;
  payee: string;
  amount: string;
  date: string;
  status: 'ISSUED' | 'VOID';
  presented: boolean;
  voidReason: string | null;
}

/** A payment file built for download (T-19c, D-154); the server keeps only its hash. */
export interface ApiPaymentFile {
  fileName: string;
  mediaType: string;
  content: string;
  fileHash: string;
  duplicate: boolean;
}

export interface SupplierPaymentDraft {
  supplierId: string;
  bankAccountId: string;
  paymentDate: string;
  reference?: string;
  method?: ApiPaymentMethod;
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

// ---------- T-19d (ADR 0008 section 23, defaults D-158 to D-167): transfers, bank entries, cash accounts, cash position ----------

export type ApiTransferStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'POSTED' | 'REVERSED' | 'CANCELLED';

/** A transfer between two of the company's own accounts (D-159): entered, approved and released by three people. */
export interface ApiBankTransfer {
  id: string;
  number: string | null;
  fromAccountId: string;
  fromAccountCode: string;
  fromAccountName: string;
  toAccountId: string;
  toAccountCode: string;
  toAccountName: string;
  transferDate: string;
  currency: string;
  amount: string;
  reference: string;
  notes: string;
  /** Set when the transfer replenishes a petty cash fund (T-19e, D-172). */
  pettyCashFundId?: string | null;
  status: ApiTransferStatus;
  createdBy: string;
  createdByLabel: string;
  approvedByLabel: string | null;
  postedByLabel: string | null;
  postedAt: string | null;
  journalId: string | null;
  reversalJournalId: string | null;
  reason: string | null;
  createdAt: string;
}

export interface BankTransferDraft {
  fromAccountId: string;
  toAccountId: string;
  transferDate: string;
  amount: string;
  reference?: string;
}

export type ApiBankEntryKind = 'CHARGE' | 'INTEREST' | 'OTHER_RECEIPT';

/** A bank charge, interest or other receipt (D-160 to D-162), posted once by someone other than its creator. */
export interface ApiBankEntry {
  id: string;
  number: string | null;
  kind: ApiBankEntryKind;
  bankAccountId: string;
  bankAccountCode: string;
  bankAccountName: string;
  entryDate: string;
  currency: string;
  netAmount: string;
  vatAmount: string;
  amount: string;
  reference: string;
  statementLineId: string | null;
  status: 'DRAFT' | 'POSTED' | 'REVERSED' | 'CANCELLED';
  createdBy: string;
  createdByLabel: string;
  postedByLabel: string | null;
  postedAt: string | null;
  journalId: string | null;
  reversalJournalId: string | null;
  reason: string | null;
  createdAt: string;
  lines: { lineNo: number; accountCode: string; accountName: string; description: string; netAmount: string; taxCode: string | null; vatRate: string; vatAmount: string }[];
}

export interface BankEntryDraft {
  kind: ApiBankEntryKind;
  bankAccountId: string;
  entryDate?: string;
  reference?: string;
  fromStatementLineId?: string;
  lines: { accountCode?: string; description: string; net: string; taxCode?: string }[];
}

/** The bank charges and interest income accounts (D-158); null until a bank.manage holder chooses them. */
export interface ApiTreasurySettings {
  chargesAccountCode: string | null;
  chargesAccountName: string | null;
  interestAccountCode: string | null;
  interestAccountName: string | null;
  /** The petty cash over/short account (T-19e, D-173); a count with a difference is not signed off until it is set. */
  pettyCashDifferenceAccountCode?: string | null;
  pettyCashDifferenceAccountName?: string | null;
  updatedByLabel: string | null;
  updatedAt: string | null;
}

/** The cash position as at a date (D-165): read only, computed by the server. */
export interface ApiCashPosition {
  asOf: string;
  currency: string;
  accounts: {
    id: string;
    code: string;
    name: string;
    kind: 'BANK' | 'CASH';
    status: 'ACTIVE' | 'CLOSED';
    currency: string;
    glAccountCode: string;
    glAccountName: string;
    bookBalance: string;
    lastStatementDate: string | null;
    lastStatementBalance: string | null;
    lastReconciledDate: string | null;
    lastReconciledBy: string | null;
    pendingOut: string;
    pendingIn: string;
  }[];
  totals: { bank: string; cash: string; book: string; pendingOut: string; afterPending: string };
}

// ---------- T-19e (ADR 0008 section 25, defaults D-168 to D-177): petty cash funds, vouchers, replenishment and counts ----------

/** A petty cash fund on one cash account with one custodian (D-168, D-169); figures computed by the server. */
export interface ApiPettyCashFund {
  id: string;
  code: string;
  name: string;
  bankAccountId: string;
  bankAccountCode: string;
  bankAccountName: string;
  glAccountCode: string;
  glAccountName: string;
  currency: string;
  custodianId: string;
  custodianLabel: string;
  imprestAmount: string;
  voucherLimit: string;
  status: 'ACTIVE' | 'CLOSED';
  glBalance: string;
  submittedAmount: string;
  availableAmount: string;
  unreplenishedAmount: string;
  unreplenishedCount: number;
  openReplenishment: { id: string; number: string | null; status: ApiTransferStatus; amount: string; createdByLabel: string } | null;
  createdByLabel: string;
  updatedByLabel: string | null;
  updatedAt: string | null;
  closedAt: string | null;
  reason: string | null;
  createdAt: string;
}

export interface PettyCashFundDraft {
  code: string;
  name: string;
  bankAccountId: string;
  custodianId: string;
  imprestAmount: string;
  voucherLimit: string;
}

export type ApiPettyCashVoucherStatus = 'DRAFT' | 'SUBMITTED' | 'POSTED' | 'REVERSED' | 'CANCELLED';

/** A petty cash voucher (D-170): entered by the custodian, posted once by someone else (TR-PC-1, PCV number). */
export interface ApiPettyCashVoucher {
  id: string;
  number: string | null;
  fundId: string;
  fundCode: string;
  fundName: string;
  voucherDate: string;
  payee: string;
  receiptReference: string;
  currency: string;
  netAmount: string;
  vatAmount: string;
  amount: string;
  status: ApiPettyCashVoucherStatus;
  submittedAt: string | null;
  replenishmentTransferId: string | null;
  replenishmentNumber: string | null;
  replenishmentStatus: ApiTransferStatus | null;
  createdBy: string;
  createdByLabel: string;
  postedByLabel: string | null;
  postedAt: string | null;
  journalId: string | null;
  reversalJournalId: string | null;
  reason: string | null;
  createdAt: string;
  lines: { lineNo: number; accountCode: string; accountName: string; description: string; netAmount: string; taxCode: string; vatRate: string; vatAmount: string; costCenter: string | null }[];
}

export interface PettyCashVoucherDraft {
  fundId: string;
  voucherDate: string;
  payee: string;
  receiptReference?: string;
  lines: { accountCode: string; description: string; net: string; taxCode: string; costCenter?: string }[];
}

/** A cash count (D-173): recorded by the custodian, signed off by someone else; a difference posts on sign-off (TR-PC-3). */
export interface ApiPettyCashCount {
  id: string;
  number: string | null;
  fundId: string;
  fundCode: string;
  fundName: string;
  countDate: string;
  countedAmount: string;
  expectedAmount: string;
  difference: string;
  note: string;
  status: 'RECORDED' | 'SIGNED' | 'CANCELLED';
  countedBy: string;
  countedByLabel: string;
  signedByLabel: string | null;
  signedAt: string | null;
  journalId: string | null;
  reason: string | null;
  createdAt: string;
}

// T-19g (ADR 0008 section 29, defaults D-188 to D-197): bank facilities, guarantees and letters of credit, records only.
export type ApiFacilityType = 'OVERDRAFT' | 'GUARANTEE_LINE' | 'LC_LINE' | 'SHORT_TERM_LOAN' | 'REVOLVING';

/** A facility the bank has granted (D-189); utilisation and headroom are computed by the server (D-190). */
export interface ApiBankFacility {
  id: string;
  code: string;
  name: string;
  bankId: string;
  bankCode: string;
  bankName: string;
  facilityType: ApiFacilityType;
  bankReference: string;
  currency: string;
  limitAmount: string;
  utilisedAmount: string;
  headroom: string;
  liveInstruments: number;
  openInstruments: number;
  advisedUtilisation: { asOfDate: string; amount: string; note: string; createdByLabel: string } | null;
  startDate: string;
  expiryDate: string;
  marginPercent: string | null;
  ratePercent: string | null;
  collateral: string;
  bankAccountId: string | null;
  bankAccountCode: string | null;
  status: 'ACTIVE' | 'CLOSED';
  createdByLabel: string;
  updatedByLabel: string | null;
  updatedAt: string | null;
  closedAt: string | null;
  reason: string | null;
  createdAt: string;
}

export interface BankFacilityDraft {
  code: string;
  name: string;
  bankId: string;
  facilityType: ApiFacilityType;
  bankReference?: string;
  limitAmount: string;
  startDate: string;
  expiryDate: string;
  marginPercent?: string | null;
  ratePercent?: string | null;
  collateral?: string;
  bankAccountId?: string | null;
}

export type ApiInstrumentKind = 'GUARANTEE' | 'LC';
export type ApiInstrumentStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'ISSUED' | 'RELEASED' | 'EXPIRED' | 'CLAIMED' | 'CLOSED' | 'CANCELLED';
export type ApiGuaranteeType = 'BID' | 'PERFORMANCE' | 'ADVANCE_PAYMENT' | 'RETENTION' | 'FINANCIAL' | 'OTHER';

export interface ApiLcDrawing {
  id: string;
  drawingDate: string;
  amount: string;
  reference: string;
  supplierInvoiceId: string | null;
  supplierInvoiceNumber: string | null;
  status: 'ACCEPTED' | 'SETTLED' | 'CANCELLED';
  settledDate: string | null;
  reason: string | null;
  createdByLabel: string;
  settledByLabel: string | null;
}

/** A guarantee (D-191) or a letter of credit (D-193): approved once by someone else, issued by the bank, then ended. */
export interface ApiBankInstrument {
  id: string;
  kind: ApiInstrumentKind;
  number: string | null;
  facilityId: string;
  facilityCode: string;
  facilityName: string;
  guaranteeType: ApiGuaranteeType | null;
  beneficiary: string;
  customerId: string | null;
  customerName: string | null;
  supplierId: string | null;
  supplierName: string | null;
  purchaseOrderId: string | null;
  purchaseOrderNumber: string | null;
  purpose: string;
  currency: string;
  amount: string;
  tolerancePercent: string;
  ceiling: string;
  drawnAmount: string;
  settledAmount: string;
  utilisedAmount: string;
  issueDate: string;
  expiryDate: string;
  claimExpiryDate: string | null;
  effectiveExpiry: string;
  latestShipmentDate: string | null;
  incoterm: string;
  port: string;
  bankReference: string;
  status: ApiInstrumentStatus;
  pendingAmendment: { amount: string | null; expiryDate: string | null; reason: string } | null;
  amendedAt: string | null;
  claimAmount: string | null;
  endDate: string | null;
  reason: string | null;
  createdBy: string;
  createdByLabel: string;
  approvedByLabel: string | null;
  issuedByLabel: string | null;
  endedByLabel: string | null;
  createdAt: string;
  drawings: ApiLcDrawing[];
}

export interface BankInstrumentDraft {
  facilityId: string;
  amount: string;
  issueDate: string;
  expiryDate: string;
  beneficiary?: string;
  purpose?: string;
  guaranteeType?: ApiGuaranteeType;
  customerId?: string | null;
  claimExpiryDate?: string | null;
  supplierId?: string;
  purchaseOrderId?: string | null;
  tolerancePercent?: string;
  latestShipmentDate?: string | null;
  incoterm?: string;
  port?: string;
}

export interface ApiExpiringList {
  today: string;
  days: number;
  instruments: { id: string; kind: ApiInstrumentKind; number: string | null; beneficiary: string; amount: string; status: ApiInstrumentStatus; facilityCode: string; expiryDate: string; daysLeft: number; overdue: boolean }[];
  facilities: { id: string; code: string; name: string; facilityType: ApiFacilityType; limitAmount: string; expiryDate: string; daysLeft: number; overdue: boolean }[];
}

export type InstrumentAction =
  | { action: 'submit' }
  | { action: 'approve' | 'reject'; note?: string }
  | { action: 'issue'; bankReference: string }
  | { action: 'amend'; amount?: string; expiryDate?: string; reason: string }
  | { action: 'amendment/approve' | 'amendment/reject' | 'amendment/cancel'; note?: string }
  | { action: 'cancel'; reason: string }
  | { action: 'expire' | 'release' | 'close'; endDate: string; reason?: string }
  | { action: 'claim'; endDate: string; claimAmount: string; reason: string };

// T-19h (ADR 0008 section 31, defaults D-198 to D-207): the 13-week cash-flow forecast, computed on request, never stored.
export interface ApiForecastDocument {
  kind: 'PAYABLE' | 'PAYMENT' | 'RECEIVABLE' | 'CHEQUE';
  id: string;
  number: string;
  party: string;
  date: string;
  amount: string;
  note?: string;
}

export interface ApiForecastWeek {
  week: number;
  startDate: string;
  endDate: string;
  opening: string;
  receivables: string;
  cheques: string;
  inflows: string;
  payables: string;
  payments: string;
  outflows: string;
  net: string;
  closing: string;
  negative: boolean;
  documents: ApiForecastDocument[];
}

export interface ApiCashForecast {
  asOf: string;
  currency: string;
  weeks: number;
  opening: string;
  accounts: { id: string; code: string; name: string; kind: 'BANK' | 'CASH'; bookBalance: string; lastReconciledDate: string | null; lastReconciledBalance: string | null; neverReconciled: boolean }[];
  rows: ApiForecastWeek[];
  totals: { receivables: string; cheques: string; payables: string; payments: string; inflows: string; outflows: string; net: string; closing: string };
  negativeWeeks: number[];
  afterHorizon: { inflows: string; outflows: string };
  excluded: {
    heldPayables: string;
    overdueReceivables: string;
    unapprovedPayments: string;
    foreignCurrency: { currency: string; payables: string; payments: string; receivables: string; cheques: string }[];
    notIncluded: string[];
  };
}
