// ==========================================
// MODULE 05: PROCUREMENT. Repository (plans T-17b to T-17d, defaults D-54, D-56 to D-67).
// Where the procure-to-pay screens get their data. In demo mode (the default) there is no server: the store keeps its
// fictional seed and browser storage, unchanged. With the API (VITE_DATA_SOURCE=http) suppliers, requisitions, purchase orders, goods
// receipts, supplier invoices, returns, credit and debit notes and the AP sub-ledger come from the server, every action is decided there, and nothing is
// written to localStorage. Every call carries the active company (T-08 scope headers).
// ==========================================

import { fetchJson, getDataSourceConfig, scopeHeaders, type DataSourceKind, type RepositoryScope } from '@/src/services/dataSource';
import type {
  ApiAccountOption,
  ApiAgingReport,
  ApiGoodsReceipt,
  ApiMatchResult,
  ApiBankAccount,
  ApiOpenItem,
  ApiPaymentProposal,
  ApiPurchaseOrder,
  ApiPurchaseReturn,
  ApiReconciliation,
  ApiRequisition,
  ApiSupplier,
  ApiSupplierInvoice,
  ApiSupplierNote,
  ApiTaxCodeOption,
  GoodsReceiptDraft,
  P2PSnapshot,
  PurchaseOrderDraft,
  PurchaseReturnDraft,
  ReceiptInspection,
  RequisitionConversion,
  RequisitionDraft,
  SupplierInvoiceDraft,
  SupplierNoteDraft,
  ApiSupplierPayment,
  ApiPaymentRun,
  ApiBankEntry,
  ApiBankTransfer,
  ApiCashPosition,
  ApiTreasurySettings,
  ApiBankFacility,
  ApiCashForecast,
  ApiBankInstrument,
  ApiExpiringList,
  ApiInstrumentKind,
  BankFacilityDraft,
  BankInstrumentDraft,
  InstrumentAction,
  ApiPettyCashCount,
  ApiPettyCashFund,
  ApiPettyCashVoucher,
  PettyCashFundDraft,
  PettyCashVoucherDraft,
  BankEntryDraft,
  BankTransferDraft,
  ApiRunPreview,
  PaymentRunDraft,
  ApiSupplierBankAccount,
  SupplierBankDraft,
  ApiChequeBook,
  ApiCheque,
  ApiPaymentFile,
  SupplierPaymentDraft,
  ApiBankReconciliation,
  ApiBankStatement,
  ApiStatementDetail,
  ApiUnmatched,
  StatementFormatDraft,
  StatementImportDraft
} from '../types/p2pApi';

/** The procure-to-pay documents on the server. Each action returns the document as the server stored it. */
export interface P2PApi {
  load(scope?: RepositoryScope): Promise<P2PSnapshot>;
  /** The AP sub-ledger alone (open items and reconciliation), for the Finance payables screen. */
  loadPayables(scope?: RepositoryScope): Promise<Pick<P2PSnapshot, 'openItems' | 'reconciliation'>>;
  /** T-17g: AP aging on a date and the read-only payment proposal for Treasury. */
  loadAging(asOf: string, scope?: RepositoryScope): Promise<ApiAgingReport>;
  loadPaymentProposal(payBy: string, scope?: RepositoryScope): Promise<ApiPaymentProposal>;

  createRequisition(draft: RequisitionDraft, scope?: RepositoryScope): Promise<ApiRequisition>;
  submitRequisition(id: string, scope?: RepositoryScope): Promise<ApiRequisition>;
  approveRequisition(id: string, note: string | undefined, scope?: RepositoryScope): Promise<ApiRequisition>;
  rejectRequisition(id: string, note: string, scope?: RepositoryScope): Promise<ApiRequisition>;
  cancelRequisition(id: string, reason: string, scope?: RepositoryScope): Promise<ApiRequisition>;
  convertRequisition(id: string, conversion: RequisitionConversion, scope?: RepositoryScope): Promise<{ requisition: ApiRequisition; purchaseOrder: ApiPurchaseOrder }>;

  createPurchaseOrder(draft: PurchaseOrderDraft, scope?: RepositoryScope): Promise<ApiPurchaseOrder>;
  submitPurchaseOrder(id: string, scope?: RepositoryScope): Promise<ApiPurchaseOrder>;
  approvePurchaseOrder(id: string, note: string | undefined, scope?: RepositoryScope): Promise<ApiPurchaseOrder>;
  rejectPurchaseOrder(id: string, note: string, scope?: RepositoryScope): Promise<ApiPurchaseOrder>;
  issuePurchaseOrder(id: string, scope?: RepositoryScope): Promise<ApiPurchaseOrder>;
  cancelPurchaseOrder(id: string, reason: string, scope?: RepositoryScope): Promise<ApiPurchaseOrder>;
  closePurchaseOrder(id: string, reason: string, scope?: RepositoryScope): Promise<ApiPurchaseOrder>;

  createReceipt(draft: GoodsReceiptDraft, scope?: RepositoryScope): Promise<ApiGoodsReceipt>;
  postReceipt(id: string, scope?: RepositoryScope): Promise<ApiGoodsReceipt>;
  reverseReceipt(id: string, reason: string, scope?: RepositoryScope): Promise<ApiGoodsReceipt>;
  inspectReceipt(id: string, inspection: ReceiptInspection, scope?: RepositoryScope): Promise<ApiGoodsReceipt>;
  cancelReceipt(id: string, reason: string, scope?: RepositoryScope): Promise<ApiGoodsReceipt>;

  createInvoice(draft: SupplierInvoiceDraft, scope?: RepositoryScope): Promise<ApiSupplierInvoice>;
  matchInvoice(id: string, scope?: RepositoryScope): Promise<ApiMatchResult>;
  submitOverride(id: string, reason: string, scope?: RepositoryScope): Promise<ApiSupplierInvoice>;
  approveOverride(id: string, note: string | undefined, scope?: RepositoryScope): Promise<ApiSupplierInvoice>;
  rejectOverride(id: string, note: string, scope?: RepositoryScope): Promise<ApiSupplierInvoice>;
  postInvoice(id: string, scope?: RepositoryScope): Promise<ApiSupplierInvoice>;
  reverseInvoice(id: string, reason: string, scope?: RepositoryScope): Promise<ApiSupplierInvoice>;
  holdInvoice(id: string, reason: string, scope?: RepositoryScope): Promise<ApiSupplierInvoice>;
  releaseInvoice(id: string, note: string | undefined, scope?: RepositoryScope): Promise<ApiSupplierInvoice>;
  cancelInvoice(id: string, reason: string, scope?: RepositoryScope): Promise<ApiSupplierInvoice>;

  createReturn(draft: PurchaseReturnDraft, scope?: RepositoryScope): Promise<ApiPurchaseReturn>;
  postReturn(id: string, scope?: RepositoryScope): Promise<ApiPurchaseReturn>;
  reverseReturn(id: string, reason: string, scope?: RepositoryScope): Promise<ApiPurchaseReturn>;
  cancelReturn(id: string, reason: string, scope?: RepositoryScope): Promise<ApiPurchaseReturn>;

  createNote(draft: SupplierNoteDraft, scope?: RepositoryScope): Promise<ApiSupplierNote>;
  postNote(id: string, scope?: RepositoryScope): Promise<ApiSupplierNote>;
  reverseNote(id: string, reason: string, scope?: RepositoryScope): Promise<ApiSupplierNote>;
  cancelNote(id: string, reason: string, scope?: RepositoryScope): Promise<ApiSupplierNote>;

  /** T-19a: bank accounts and supplier payments (entered, approved, released by three people). */
  loadTreasury(scope?: RepositoryScope): Promise<{ bankAccounts: ApiBankAccount[]; payments: ApiSupplierPayment[] }>;
  createPayment(draft: SupplierPaymentDraft, scope?: RepositoryScope): Promise<ApiSupplierPayment>;
  paymentAction(id: string, action: 'submit' | 'approve' | 'reject' | 'post' | 'reverse' | 'cancel' | 'issue-cheque' | 'void-cheque', text: string | undefined, scope?: RepositoryScope): Promise<ApiSupplierPayment>;
  /** T-19c: payment runs, supplier bank details, cheque books and the cheque register; payment files for download. */
  loadRuns(scope?: RepositoryScope): Promise<ApiPaymentRun[]>;
  previewRun(payBy: string, method: 'TRANSFER' | 'CHEQUE', scope?: RepositoryScope): Promise<ApiRunPreview>;
  buildRun(draft: PaymentRunDraft, scope?: RepositoryScope): Promise<{ run: ApiPaymentRun; excluded: ApiRunPreview['excluded'] }>;
  runAction(id: string, action: 'submit' | 'withdraw' | 'approve' | 'reject' | 'release' | 'cancel', text: string | undefined, scope?: RepositoryScope): Promise<ApiPaymentRun>;
  removeRunPayment(runId: string, paymentId: string, reason: string, scope?: RepositoryScope): Promise<ApiPaymentRun>;
  runFile(runId: string, format: 'PAIN001' | 'CSV', reason: string | undefined, scope?: RepositoryScope): Promise<ApiPaymentFile>;
  loadSupplierBanks(scope?: RepositoryScope): Promise<{ accounts: ApiSupplierBankAccount[]; suppliers: { id: string; code: string; name: string; currency: string }[] }>;
  addSupplierBank(supplierId: string, draft: SupplierBankDraft, scope?: RepositoryScope): Promise<ApiSupplierBankAccount>;
  updateSupplierBank(id: string, change: Partial<SupplierBankDraft> & { isActive?: boolean }, scope?: RepositoryScope): Promise<ApiSupplierBankAccount>;
  verifySupplierBank(id: string, scope?: RepositoryScope): Promise<ApiSupplierBankAccount>;
  loadChequeBooks(bankAccountId: string, scope?: RepositoryScope): Promise<ApiChequeBook[]>;
  addChequeBook(bankAccountId: string, firstNumber: number, lastNumber: number, scope?: RepositoryScope): Promise<ApiChequeBook>;
  voidLeaf(chequeBookId: string, reason: string, scope?: RepositoryScope): Promise<unknown>;
  loadCheques(bankAccountId: string, scope?: RepositoryScope): Promise<ApiCheque[]>;
  // T-19b: bank statements, matching and reconciliation (Finance 16.04).
  loadStatements(scope?: RepositoryScope): Promise<ApiBankStatement[]>;
  loadStatement(id: string, scope?: RepositoryScope): Promise<ApiStatementDetail>;
  loadUnmatched(bankAccountId: string, scope?: RepositoryScope): Promise<ApiUnmatched>;
  loadStatementFormat(bankAccountId: string, scope?: RepositoryScope): Promise<StatementFormatDraft | null>;
  saveStatementFormat(bankAccountId: string, format: StatementFormatDraft, scope?: RepositoryScope): Promise<StatementFormatDraft>;
  importStatement(draft: StatementImportDraft, scope?: RepositoryScope): Promise<ApiBankStatement>;
  autoMatch(statementId: string, scope?: RepositoryScope): Promise<{ matched: number; leftUnmatched: number }>;
  matchLines(bankAccountId: string, statementLineIds: string[], journalLineIds: string[], scope?: RepositoryScope): Promise<unknown>;
  undoMatch(matchId: string, reason: string, scope?: RepositoryScope): Promise<unknown>;
  prepareReconciliation(statementId: string, scope?: RepositoryScope): Promise<ApiBankReconciliation>;
  reconciliationAction(id: string, action: 'submit' | 'sign-off' | 'reject', reason: string | undefined, scope?: RepositoryScope): Promise<ApiBankReconciliation>;
  // T-19d: transfers between own accounts, bank entries, treasury settings and the cash position (Finance 16.02, 16.04).
  loadTransfers(scope?: RepositoryScope): Promise<ApiBankTransfer[]>;
  createTransfer(draft: BankTransferDraft, scope?: RepositoryScope): Promise<ApiBankTransfer>;
  transferAction(id: string, action: 'submit' | 'approve' | 'reject' | 'release' | 'reverse' | 'cancel', text: string | undefined, scope?: RepositoryScope): Promise<ApiBankTransfer>;
  loadEntries(scope?: RepositoryScope): Promise<ApiBankEntry[]>;
  createEntry(draft: BankEntryDraft, scope?: RepositoryScope): Promise<ApiBankEntry>;
  entryAction(id: string, action: 'post' | 'reverse' | 'cancel', reason: string | undefined, scope?: RepositoryScope): Promise<ApiBankEntry>;
  loadTreasurySettings(scope?: RepositoryScope): Promise<ApiTreasurySettings>;
  saveTreasurySettings(change: { chargesAccountCode?: string; interestAccountCode?: string; pettyCashDifferenceAccountCode?: string }, scope?: RepositoryScope): Promise<ApiTreasurySettings>;
  loadPosition(asOf: string, scope?: RepositoryScope): Promise<ApiCashPosition>;
  // T-19e: petty cash funds, vouchers, replenishment and counts (Finance 16.04).
  loadPettyCash(scope?: RepositoryScope): Promise<{ funds: ApiPettyCashFund[]; vouchers: ApiPettyCashVoucher[]; counts: ApiPettyCashCount[] }>;
  createFund(draft: PettyCashFundDraft, scope?: RepositoryScope): Promise<ApiPettyCashFund>;
  updateFund(fundId: string, change: { name?: string; custodianId?: string; imprestAmount?: string; voucherLimit?: string }, scope?: RepositoryScope): Promise<ApiPettyCashFund>;
  closeFund(fundId: string, reason: string, scope?: RepositoryScope): Promise<ApiPettyCashFund>;
  replenishFund(fundId: string, change: { fromAccountId: string; transferDate: string; reference?: string }, scope?: RepositoryScope): Promise<{ fund: ApiPettyCashFund; transfer: ApiBankTransfer }>;
  createVoucher(draft: PettyCashVoucherDraft, scope?: RepositoryScope): Promise<ApiPettyCashVoucher>;
  voucherAction(voucherId: string, action: 'submit' | 'post' | 'return' | 'reverse' | 'cancel', reason: string | undefined, scope?: RepositoryScope): Promise<ApiPettyCashVoucher>;
  recordCount(draft: { fundId: string; countDate: string; countedAmount: string; note?: string }, scope?: RepositoryScope): Promise<ApiPettyCashCount>;
  countAction(countId: string, action: 'sign' | 'cancel', reason: string | undefined, scope?: RepositoryScope): Promise<ApiPettyCashCount>;
  // T-19g: bank facilities, guarantees and letters of credit, records only (Finance 16.02).
  loadFacilities(scope?: RepositoryScope): Promise<{ facilities: ApiBankFacility[]; guarantees: ApiBankInstrument[]; lettersOfCredit: ApiBankInstrument[]; expiring: ApiExpiringList; banks: { id: string; code: string; name: string }[]; suppliers: { id: string; code: string; name: string }[]; customers: { id: string; code: string; name: string }[] }>;
  createFacility(draft: BankFacilityDraft, scope?: RepositoryScope): Promise<ApiBankFacility>;
  updateFacility(facilityId: string, change: { name?: string; bankReference?: string; limitAmount?: string; expiryDate?: string; marginPercent?: string | null; ratePercent?: string | null; collateral?: string; reason?: string }, scope?: RepositoryScope): Promise<ApiBankFacility>;
  closeFacility(facilityId: string, reason: string, scope?: RepositoryScope): Promise<ApiBankFacility>;
  recordUtilisation(facilityId: string, change: { asOfDate: string; amount: string; note?: string }, scope?: RepositoryScope): Promise<ApiBankFacility>;
  createInstrument(kind: ApiInstrumentKind, draft: BankInstrumentDraft, scope?: RepositoryScope): Promise<ApiBankInstrument>;
  instrumentAction(kind: ApiInstrumentKind, instrumentId: string, change: InstrumentAction, scope?: RepositoryScope): Promise<ApiBankInstrument>;
  addDrawing(lcId: string, draft: { drawingDate: string; amount: string; reference?: string }, scope?: RepositoryScope): Promise<ApiBankInstrument>;
  drawingAction(lcId: string, drawingId: string, action: 'settle' | 'cancel', reason: string | undefined, scope?: RepositoryScope): Promise<ApiBankInstrument>;
  // T-19h: the 13-week cash-flow forecast (Finance 16.02), read only.
  loadForecast(weeks: number, scope?: RepositoryScope): Promise<ApiCashForecast>;
}

export interface ProcurementRepository {
  readonly kind: DataSourceKind;
  /** Present when the procure-to-pay documents live on the server; absent for the demo data. */
  readonly p2p?: P2PApi;
}

export const mockProcurementRepository: ProcurementRepository = { kind: 'mock' };

const newIdempotencyKey = () => globalThis.crypto.randomUUID();
const id = (value: string) => encodeURIComponent(value);

export const createHttpProcurementRepository = (apiBaseUrl: string): ProcurementRepository => {
  const get = <T,>(path: string, scope?: RepositoryScope) => fetchJson<T>(`${apiBaseUrl}${path}`, { headers: scopeHeaders(scope) });
  const post = <T,>(path: string, scope: RepositoryScope | undefined, body: unknown) =>
    fetchJson<T>(`${apiBaseUrl}${path}`, {
      method: 'POST',
      headers: { ...scopeHeaders(scope), 'Content-Type': 'application/json', 'Idempotency-Key': newIdempotencyKey() },
      body: JSON.stringify(body ?? {})
    });
  const list = <T,>(path: string, scope?: RepositoryScope) => get<{ data: T[] }>(path, scope).then(r => r.data);
  const patch = <T,>(path: string, scope: RepositoryScope | undefined, body: unknown) =>
    fetchJson<T>(`${apiBaseUrl}${path}`, {
      method: 'PATCH',
      headers: { ...scopeHeaders(scope), 'Content-Type': 'application/json', 'Idempotency-Key': newIdempotencyKey() },
      body: JSON.stringify(body ?? {})
    });
  // The PO form offers the Finance VAT codes and posting accounts. A user without Finance access still sees the
  // procurement documents; the form then takes the codes as typed, and the server checks them.
  const optional = <T,>(path: string, scope?: RepositoryScope) => list<T>(path, scope).catch((): T[] => []);
  const note = (text: string | undefined) => (text && text.trim() ? { note: text.trim() } : {});

  const loadPayables = async (scope?: RepositoryScope) => {
    const [openItems, reconciliation] = await Promise.all([list<ApiOpenItem>('/v1/payables/open-items', scope), get<ApiReconciliation>('/v1/payables/reconciliation', scope)]);
    return { openItems, reconciliation };
  };
  const day = (value: string) => encodeURIComponent(value);

  const p2p: P2PApi = {
    load: async scope => {
      const today = new Date().toISOString().slice(0, 10);
      const [suppliers, requisitions, purchaseOrders, receipts, invoices, returns, notes, payables, taxCodes, accounts] = await Promise.all([
        list<ApiSupplier>('/v1/suppliers', scope),
        list<ApiRequisition>('/v1/procurement/requisitions', scope),
        list<ApiPurchaseOrder>('/v1/procurement/purchase-orders', scope),
        list<ApiGoodsReceipt>('/v1/procurement/goods-receipts', scope),
        list<ApiSupplierInvoice>('/v1/payables/invoices', scope),
        list<ApiPurchaseReturn>('/v1/procurement/returns', scope),
        list<ApiSupplierNote>('/v1/payables/credit-notes', scope),
        loadPayables(scope),
        optional<ApiTaxCodeOption>(`/v1/finance/tax-codes?on=${today}`, scope),
        optional<ApiAccountOption>('/v1/finance/accounts', scope)
      ]);
      return { suppliers, requisitions, purchaseOrders, receipts, invoices, returns, notes, ...payables, taxCodes, accounts };
    },
    loadPayables,

    createRequisition: (draft, scope) => post('/v1/procurement/requisitions', scope, draft),
    submitRequisition: (prId, scope) => post(`/v1/procurement/requisitions/${id(prId)}/submit`, scope, {}),
    approveRequisition: (prId, text, scope) => post(`/v1/procurement/requisitions/${id(prId)}/approve`, scope, note(text)),
    rejectRequisition: (prId, text, scope) => post(`/v1/procurement/requisitions/${id(prId)}/reject`, scope, { note: text }),
    cancelRequisition: (prId, reason, scope) => post(`/v1/procurement/requisitions/${id(prId)}/cancel`, scope, { reason }),
    convertRequisition: (prId, conversion, scope) => post(`/v1/procurement/requisitions/${id(prId)}/convert`, scope, conversion),

    createPurchaseOrder: (draft, scope) => post('/v1/procurement/purchase-orders', scope, draft),
    submitPurchaseOrder: (poId, scope) => post(`/v1/procurement/purchase-orders/${id(poId)}/submit`, scope, {}),
    approvePurchaseOrder: (poId, text, scope) => post(`/v1/procurement/purchase-orders/${id(poId)}/approve`, scope, note(text)),
    rejectPurchaseOrder: (poId, text, scope) => post(`/v1/procurement/purchase-orders/${id(poId)}/reject`, scope, { note: text }),
    issuePurchaseOrder: (poId, scope) => post(`/v1/procurement/purchase-orders/${id(poId)}/issue`, scope, {}),
    cancelPurchaseOrder: (poId, reason, scope) => post(`/v1/procurement/purchase-orders/${id(poId)}/cancel`, scope, { reason }),
    closePurchaseOrder: (poId, reason, scope) => post(`/v1/procurement/purchase-orders/${id(poId)}/close`, scope, { reason }),

    createReceipt: (draft, scope) => post('/v1/procurement/goods-receipts', scope, draft),
    postReceipt: (receiptId, scope) => post(`/v1/procurement/goods-receipts/${id(receiptId)}/post`, scope, {}),
    reverseReceipt: (receiptId, reason, scope) => post(`/v1/procurement/goods-receipts/${id(receiptId)}/reverse`, scope, { reason }),
    inspectReceipt: (receiptId, inspection, scope) => post(`/v1/procurement/goods-receipts/${id(receiptId)}/inspect`, scope, inspection),
    cancelReceipt: (receiptId, reason, scope) => post(`/v1/procurement/goods-receipts/${id(receiptId)}/cancel`, scope, { reason }),

    loadAging: (asOf, scope) => get<ApiAgingReport>(`/v1/payables/aging?asOf=${day(asOf)}`, scope),
    loadPaymentProposal: (payBy, scope) => get<ApiPaymentProposal>(`/v1/payables/payment-proposal?payBy=${day(payBy)}`, scope),
    createInvoice: (draft, scope) => post('/v1/payables/invoices', scope, draft),
    matchInvoice: (invoiceId, scope) => get(`/v1/payables/invoices/${id(invoiceId)}/match`, scope),
    submitOverride: (invoiceId, reason, scope) => post(`/v1/payables/invoices/${id(invoiceId)}/submit-override`, scope, { reason }),
    approveOverride: (invoiceId, text, scope) => post(`/v1/payables/invoices/${id(invoiceId)}/override/approve`, scope, note(text)),
    rejectOverride: (invoiceId, text, scope) => post(`/v1/payables/invoices/${id(invoiceId)}/override/reject`, scope, { note: text }),
    postInvoice: (invoiceId, scope) => post(`/v1/payables/invoices/${id(invoiceId)}/post`, scope, {}),
    reverseInvoice: (invoiceId, reason, scope) => post(`/v1/payables/invoices/${id(invoiceId)}/reverse`, scope, { reason }),
    holdInvoice: (invoiceId, reason, scope) => post(`/v1/payables/invoices/${id(invoiceId)}/hold`, scope, { reason }),
    releaseInvoice: (invoiceId, text, scope) => post(`/v1/payables/invoices/${id(invoiceId)}/release`, scope, note(text)),
    cancelInvoice: (invoiceId, reason, scope) => post(`/v1/payables/invoices/${id(invoiceId)}/cancel`, scope, { reason }),

    createReturn: (draft, scope) => post('/v1/procurement/returns', scope, draft),
    postReturn: (returnId, scope) => post(`/v1/procurement/returns/${id(returnId)}/post`, scope, {}),
    reverseReturn: (returnId, reason, scope) => post(`/v1/procurement/returns/${id(returnId)}/reverse`, scope, { reason }),
    cancelReturn: (returnId, reason, scope) => post(`/v1/procurement/returns/${id(returnId)}/cancel`, scope, { reason }),

    createNote: (draft, scope) => post('/v1/payables/credit-notes', scope, draft),
    postNote: (noteId, scope) => post(`/v1/payables/credit-notes/${id(noteId)}/post`, scope, {}),
    reverseNote: (noteId, reason, scope) => post(`/v1/payables/credit-notes/${id(noteId)}/reverse`, scope, { reason }),
    cancelNote: (noteId, reason, scope) => post(`/v1/payables/credit-notes/${id(noteId)}/cancel`, scope, { reason }),
    loadTreasury: async scope => {
      const [bankAccounts, payments] = await Promise.all([list<ApiBankAccount>('/v1/bank-accounts', scope), list<ApiSupplierPayment>('/v1/payables/payments', scope)]);
      return { bankAccounts, payments };
    },
    createPayment: (draft, scope) => post('/v1/payables/payments', scope, draft),
    paymentAction: (paymentId, action, text, scope) =>
      post(`/v1/payables/payments/${id(paymentId)}/${action}`, scope, action === 'reverse' || action === 'cancel' || action === 'void-cheque' ? { reason: text ?? '' } : action === 'approve' || action === 'reject' ? note(text) : {}),
    loadRuns: scope => list<ApiPaymentRun>('/v1/payables/payment-runs', scope),
    previewRun: (payBy, method, scope) => get<ApiRunPreview>(`/v1/payables/payment-runs/preview?payBy=${day(payBy)}&method=${method}`, scope),
    buildRun: (draft, scope) => post('/v1/payables/payment-runs', scope, draft),
    runAction: (runId, action, text, scope) =>
      post(`/v1/payables/payment-runs/${id(runId)}/${action}`, scope, action === 'cancel' ? { reason: text ?? '' } : action === 'approve' || action === 'reject' ? note(text) : {}),
    removeRunPayment: (runId, paymentId, reason, scope) => post(`/v1/payables/payment-runs/${id(runId)}/payments/${id(paymentId)}/remove`, scope, { reason }),
    runFile: (runId, format, reason, scope) => post(`/v1/payables/payment-runs/${id(runId)}/file`, scope, reason ? { format, reason } : { format }),
    loadSupplierBanks: async scope => {
      const [accounts, suppliers] = await Promise.all([list<ApiSupplierBankAccount>('/v1/supplier-bank-accounts', scope), optional<ApiSupplier>('/v1/suppliers', scope)]);
      return { accounts, suppliers: suppliers.map(s => ({ id: s.id, code: s.code, name: s.name, currency: s.currency })) };
    },
    addSupplierBank: (supplierId, draft, scope) => post(`/v1/suppliers/${id(supplierId)}/bank-accounts`, scope, draft),
    updateSupplierBank: (accountId, change, scope) => patch(`/v1/supplier-bank-accounts/${id(accountId)}`, scope, change),
    verifySupplierBank: (accountId, scope) => post(`/v1/supplier-bank-accounts/${id(accountId)}/verify`, scope, {}),
    loadChequeBooks: (accountId, scope) => list<ApiChequeBook>(`/v1/bank-accounts/${id(accountId)}/cheque-books`, scope),
    addChequeBook: (accountId, firstNumber, lastNumber, scope) => post(`/v1/bank-accounts/${id(accountId)}/cheque-books`, scope, { firstNumber, lastNumber }),
    voidLeaf: (bookId, reason, scope) => post(`/v1/cheque-books/${id(bookId)}/void-leaf`, scope, { reason }),
    loadCheques: (accountId, scope) => list<ApiCheque>(`/v1/cheques?bankAccountId=${id(accountId)}`, scope),
    loadStatements: scope => list<ApiBankStatement>('/v1/bank-statements', scope),
    loadStatement: (statementId, scope) => get(`/v1/bank-statements/${id(statementId)}`, scope),
    loadUnmatched: (accountId, scope) => get(`/v1/bank-accounts/${id(accountId)}/unmatched`, scope),
    loadStatementFormat: (accountId, scope) => get<{ format: StatementFormatDraft | null }>(`/v1/bank-accounts/${id(accountId)}/statement-format`, scope).then(r => r.format),
    saveStatementFormat: (accountId, format, scope) => post(`/v1/bank-accounts/${id(accountId)}/statement-format`, scope, format),
    importStatement: (draft, scope) => post('/v1/bank-statements', scope, draft),
    autoMatch: (statementId, scope) => post(`/v1/bank-statements/${id(statementId)}/auto-match`, scope, {}),
    matchLines: (bankAccountId, statementLineIds, journalLineIds, scope) => post('/v1/bank-matches', scope, { bankAccountId, statementLineIds, journalLineIds }),
    undoMatch: (matchId, reason, scope) => post(`/v1/bank-matches/${id(matchId)}/undo`, scope, { reason }),
    prepareReconciliation: (statementId, scope) => post('/v1/bank-reconciliations', scope, { statementId }),
    reconciliationAction: (recId, action, reason, scope) => post(`/v1/bank-reconciliations/${id(recId)}/${action}`, scope, action === 'reject' ? { reason: reason ?? '' } : {}),
    loadTransfers: scope => list<ApiBankTransfer>('/v1/bank-transfers', scope),
    createTransfer: (draft, scope) => post('/v1/bank-transfers', scope, draft),
    transferAction: (transferId, action, text, scope) =>
      post(`/v1/bank-transfers/${id(transferId)}/${action}`, scope, action === 'reverse' || action === 'cancel' ? { reason: text ?? '' } : action === 'approve' || action === 'reject' ? note(text) : {}),
    loadEntries: scope => list<ApiBankEntry>('/v1/bank-entries', scope),
    createEntry: (draft, scope) => post('/v1/bank-entries', scope, draft),
    entryAction: (entryId, action, reason, scope) => post(`/v1/bank-entries/${id(entryId)}/${action}`, scope, action === 'post' ? {} : { reason: reason ?? '' }),
    loadTreasurySettings: scope => get<ApiTreasurySettings>('/v1/treasury/settings', scope),
    saveTreasurySettings: (change, scope) => patch('/v1/treasury/settings', scope, change),
    loadPosition: (asOf, scope) => get<ApiCashPosition>(`/v1/treasury/position?asOf=${day(asOf)}`, scope),
    loadPettyCash: async scope => {
      const [funds, vouchers, counts] = await Promise.all([list<ApiPettyCashFund>('/v1/petty-cash/funds', scope), list<ApiPettyCashVoucher>('/v1/petty-cash/vouchers', scope), list<ApiPettyCashCount>('/v1/petty-cash/counts', scope)]);
      return { funds, vouchers, counts };
    },
    createFund: (draft, scope) => post('/v1/petty-cash/funds', scope, draft),
    updateFund: (fundId, change, scope) => patch(`/v1/petty-cash/funds/${id(fundId)}`, scope, change),
    closeFund: (fundId, reason, scope) => post(`/v1/petty-cash/funds/${id(fundId)}/close`, scope, { reason }),
    replenishFund: (fundId, change, scope) => post(`/v1/petty-cash/funds/${id(fundId)}/replenish`, scope, change),
    createVoucher: (draft, scope) => post('/v1/petty-cash/vouchers', scope, draft),
    voucherAction: (voucherId, action, reason, scope) => post(`/v1/petty-cash/vouchers/${id(voucherId)}/${action}`, scope, action === 'submit' || action === 'post' ? {} : { reason: reason ?? '' }),
    recordCount: (draft, scope) => post('/v1/petty-cash/counts', scope, draft),
    countAction: (countId, action, reason, scope) => post(`/v1/petty-cash/counts/${id(countId)}/${action}`, scope, action === 'sign' ? {} : { reason: reason ?? '' }),
    loadFacilities: async scope => {
      const pick = (r: { id: string; code: string; name: string }) => ({ id: r.id, code: r.code, name: r.name });
      const [facilities, guarantees, lettersOfCredit, expiring, banks, suppliers, customers] = await Promise.all([
        list<ApiBankFacility>('/v1/treasury/facilities', scope),
        list<ApiBankInstrument>('/v1/treasury/guarantees', scope),
        list<ApiBankInstrument>('/v1/treasury/letters-of-credit', scope),
        get<ApiExpiringList>('/v1/treasury/instruments/expiring?days=30', scope),
        list<{ id: string; code: string; name: string }>('/v1/banks', scope),
        optional<ApiSupplier>('/v1/suppliers', scope),
        optional<{ id: string; code: string; name: string }>('/v1/customers', scope)
      ]);
      return { facilities, guarantees, lettersOfCredit, expiring, banks: banks.map(pick), suppliers: suppliers.map(pick), customers: customers.map(pick) };
    },
    createFacility: (draft, scope) => post('/v1/treasury/facilities', scope, draft),
    updateFacility: (facilityId, change, scope) => patch(`/v1/treasury/facilities/${id(facilityId)}`, scope, change),
    closeFacility: (facilityId, reason, scope) => post(`/v1/treasury/facilities/${id(facilityId)}/close`, scope, { reason }),
    recordUtilisation: (facilityId, change, scope) => post(`/v1/treasury/facilities/${id(facilityId)}/utilisation`, scope, change),
    createInstrument: (kind, draft, scope) => post(kind === 'GUARANTEE' ? '/v1/treasury/guarantees' : '/v1/treasury/letters-of-credit', scope, draft),
    instrumentAction: (kind, instrumentId, change, scope) => {
      const { action, ...body } = change;
      return post(`/v1/treasury/${kind === 'GUARANTEE' ? 'guarantees' : 'letters-of-credit'}/${id(instrumentId)}/${action}`, scope, body);
    },
    addDrawing: (lcId, draft, scope) => post(`/v1/treasury/letters-of-credit/${id(lcId)}/drawings`, scope, draft),
    loadForecast: (weeks, scope) => get<ApiCashForecast>(`/v1/treasury/forecast?weeks=${Math.min(13, Math.max(1, Math.trunc(weeks)))}`, scope),
    drawingAction: (lcId, drawingId, action, reason, scope) => post(`/v1/treasury/letters-of-credit/${id(lcId)}/drawings/${id(drawingId)}/${action}`, scope, action === 'settle' ? {} : { reason: reason ?? '' })
  };

  return { kind: 'http', p2p };
};

export const getProcurementRepository = (): ProcurementRepository => {
  const config = getDataSourceConfig();
  return config.kind === 'http' && config.apiBaseUrl ? createHttpProcurementRepository(config.apiBaseUrl) : mockProcurementRepository;
};
