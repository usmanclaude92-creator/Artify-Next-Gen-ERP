// ==========================================
// MODULE 06: SALES & CRM. Repository (plans T-18b to T-18d, defaults D-89 to D-110).
// Where the order-to-cash screens get their data. In demo mode (the default) there is no server: the store keeps its fictional
// seed and browser storage, unchanged. With the API (VITE_DATA_SOURCE=http) customers, sales orders, delivery notes, customer
// invoices, customer receipts, credit notes and the AR sub-ledger come from the server, every action is decided there, and nothing is written to localStorage.
// Every call carries the active company (T-08 scope headers).
// ==========================================

import { fetchJson, getDataSourceConfig, scopeHeaders, type DataSourceKind, type RepositoryScope } from '@/src/services/dataSource';
import type { ApiAccountOption, ApiTaxCodeOption } from '@/src/modules/procurement/types/p2pApi';
import type {
  ApiArOpenItem,
  ApiArReconciliation,
  ApiCustomer,
  ApiCustomerCredit,
  ApiCustomerCreditNote,
  ApiCustomerInvoice,
  ApiCustomerReceipt,
  ApiDeliveryNote,
  ApiReceivablesAging,
  ApiSalesOrder,
  CreditChange,
  CreditNoteDraft,
  CustomerDraft,
  O2CDocumentDraft,
  O2CSnapshot,
  QuotationDraft,
  ApiDunningRun,
  ApiLead,
  ApiOpportunity,
  ApiActivity,
  ApiPipeline,
  LeadDraft,
  OpportunityDraft,
  ActivityDraft,
  ApiCustomerStatement,
  ApiSalesQuotation,
  ReceiptAllocationDraft,
  ReceiptDraft,
  SalesOrderDraft,
  ApiReceivedCheque,
  ApiReceivedCheques,
  ApiChequesDue,
  ReceivedChequeDraft
} from '../types/o2cApi';

/** The order-to-cash documents on the server. Each action returns the document as the server stored it. */
export interface O2CApi {
  load(scope?: RepositoryScope): Promise<O2CSnapshot>;
  /** The AR sub-ledger alone (open items, reconciliation, receipts and aging), for the Finance receivables screen. */
  loadReceivables(scope?: RepositoryScope): Promise<Pick<O2CSnapshot, 'openItems' | 'reconciliation' | 'receipts' | 'creditNotes' | 'dunningRuns' | 'aging'>>;
  loadCredit(customerId: string, scope?: RepositoryScope): Promise<ApiCustomerCredit>;

  createCustomer(draft: CustomerDraft, scope?: RepositoryScope): Promise<ApiCustomer>;
  changeCredit(customerId: string, change: CreditChange, scope?: RepositoryScope): Promise<ApiCustomer>;

  createQuotation(draft: QuotationDraft, scope?: RepositoryScope): Promise<ApiSalesQuotation>;
  submitQuotation(id: string, scope?: RepositoryScope): Promise<ApiSalesQuotation>;
  approveQuotation(id: string, note: string | undefined, scope?: RepositoryScope): Promise<ApiSalesQuotation>;
  rejectQuotation(id: string, note: string, scope?: RepositoryScope): Promise<ApiSalesQuotation>;
  convertQuotation(id: string, orderDate: string | undefined, scope?: RepositoryScope): Promise<{ quotation: ApiSalesQuotation; salesOrder: ApiSalesOrder }>;
  cancelQuotation(id: string, reason: string, scope?: RepositoryScope): Promise<ApiSalesQuotation>;

  createOrder(draft: SalesOrderDraft, scope?: RepositoryScope): Promise<ApiSalesOrder>;
  submitOrder(id: string, scope?: RepositoryScope): Promise<ApiSalesOrder>;
  releaseOrder(id: string, scope?: RepositoryScope): Promise<ApiSalesOrder>;
  approveCredit(id: string, note: string | undefined, scope?: RepositoryScope): Promise<ApiSalesOrder>;
  rejectCredit(id: string, note: string, scope?: RepositoryScope): Promise<ApiSalesOrder>;
  cancelOrder(id: string, reason: string, scope?: RepositoryScope): Promise<ApiSalesOrder>;
  closeOrder(id: string, reason: string, scope?: RepositoryScope): Promise<ApiSalesOrder>;

  createDelivery(draft: O2CDocumentDraft, scope?: RepositoryScope): Promise<ApiDeliveryNote>;
  postDelivery(id: string, scope?: RepositoryScope): Promise<ApiDeliveryNote>;
  reverseDelivery(id: string, reason: string, scope?: RepositoryScope): Promise<ApiDeliveryNote>;
  cancelDelivery(id: string, reason: string, scope?: RepositoryScope): Promise<ApiDeliveryNote>;

  createInvoice(draft: O2CDocumentDraft, scope?: RepositoryScope): Promise<ApiCustomerInvoice>;
  postInvoice(id: string, scope?: RepositoryScope): Promise<ApiCustomerInvoice>;
  reverseInvoice(id: string, reason: string, scope?: RepositoryScope): Promise<ApiCustomerInvoice>;
  cancelInvoice(id: string, reason: string, scope?: RepositoryScope): Promise<ApiCustomerInvoice>;

  createReceipt(draft: ReceiptDraft, scope?: RepositoryScope): Promise<ApiCustomerReceipt>;
  postReceipt(id: string, scope?: RepositoryScope): Promise<ApiCustomerReceipt>;
  allocateReceipt(id: string, allocation: ReceiptAllocationDraft, scope?: RepositoryScope): Promise<ApiCustomerReceipt>;
  /** T-19f: cheques received from customers (register, deposit, clear, bounce, return, cancel) and the maturity list. */
  loadReceivedCheques(scope?: RepositoryScope): Promise<ApiReceivedCheques>;
  loadChequesDue(days: number, scope?: RepositoryScope): Promise<ApiChequesDue>;
  createReceivedCheque(draft: ReceivedChequeDraft, scope?: RepositoryScope): Promise<ApiReceivedCheque>;
  depositCheque(id: string, bankAccountId: string, depositDate: string | undefined, scope?: RepositoryScope): Promise<ApiReceivedCheque>;
  chequeAction(id: string, action: 'clear' | 'bounce' | 'return' | 'cancel', reason: string | undefined, scope?: RepositoryScope): Promise<ApiReceivedCheque>;
  reverseReceipt(id: string, reason: string, scope?: RepositoryScope): Promise<ApiCustomerReceipt>;
  cancelReceipt(id: string, reason: string, scope?: RepositoryScope): Promise<ApiCustomerReceipt>;

  createCreditNote(draft: CreditNoteDraft, scope?: RepositoryScope): Promise<ApiCustomerCreditNote>;
  postCreditNote(id: string, scope?: RepositoryScope): Promise<ApiCustomerCreditNote>;
  allocateCreditNote(id: string, allocation: ReceiptAllocationDraft, scope?: RepositoryScope): Promise<ApiCustomerCreditNote>;
  reverseCreditNote(id: string, reason: string, scope?: RepositoryScope): Promise<ApiCustomerCreditNote>;
  cancelCreditNote(id: string, reason: string, scope?: RepositoryScope): Promise<ApiCustomerCreditNote>;

  runDunning(asOf: string | undefined, scope?: RepositoryScope): Promise<ApiDunningRun>;
  loadStatement(customerId: string, from: string, to: string, scope?: RepositoryScope): Promise<ApiCustomerStatement>;

  // CRM (T-18g, D-120 to D-123)
  loadCrm(scope?: RepositoryScope): Promise<Pick<O2CSnapshot, 'leads' | 'opportunities' | 'activities' | 'pipeline'>>;
  createLead(draft: LeadDraft, scope?: RepositoryScope): Promise<ApiLead>;
  qualifyLead(leadId: string, scope?: RepositoryScope): Promise<ApiLead>;
  disqualifyLead(leadId: string, reason: string, scope?: RepositoryScope): Promise<ApiLead>;
  convertLead(leadId: string, draft: Partial<OpportunityDraft>, scope?: RepositoryScope): Promise<{ lead: ApiLead; opportunity: ApiOpportunity }>;
  createOpportunity(draft: OpportunityDraft, scope?: RepositoryScope): Promise<ApiOpportunity>;
  updateOpportunity(opportunityId: string, change: Partial<OpportunityDraft>, scope?: RepositoryScope): Promise<ApiOpportunity>;
  winOpportunity(opportunityId: string, change: { customerId?: string; quotationId?: string }, scope?: RepositoryScope): Promise<ApiOpportunity>;
  loseOpportunity(opportunityId: string, reason: string, scope?: RepositoryScope): Promise<ApiOpportunity>;
  createActivity(draft: ActivityDraft, scope?: RepositoryScope): Promise<ApiActivity>;
  completeActivity(activityId: string, outcome: string, scope?: RepositoryScope): Promise<ApiActivity>;
}

export interface SalesRepository {
  readonly kind: DataSourceKind;
  /** Present when the order-to-cash documents live on the server; absent for the demo data. */
  readonly o2c?: O2CApi;
}

export const mockSalesRepository: SalesRepository = { kind: 'mock' };

const newIdempotencyKey = () => globalThis.crypto.randomUUID();
const id = (value: string) => encodeURIComponent(value);

export const createHttpSalesRepository = (apiBaseUrl: string): SalesRepository => {
  const get = <T,>(path: string, scope?: RepositoryScope) => fetchJson<T>(`${apiBaseUrl}${path}`, { headers: scopeHeaders(scope) });
  const post = <T,>(path: string, scope: RepositoryScope | undefined, body: unknown) =>
    fetchJson<T>(`${apiBaseUrl}${path}`, {
      method: 'POST',
      headers: { ...scopeHeaders(scope), 'Content-Type': 'application/json', 'Idempotency-Key': newIdempotencyKey() },
      body: JSON.stringify(body ?? {})
    });
  const patch = <T,>(path: string, scope: RepositoryScope | undefined, body: unknown) =>
    fetchJson<T>(`${apiBaseUrl}${path}`, { method: 'PATCH', headers: { ...scopeHeaders(scope), 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  const list = <T,>(path: string, scope?: RepositoryScope) => get<{ data: T[] }>(path, scope).then(r => r.data);
  // The order form offers the Finance VAT codes and revenue accounts. A user without Finance access still sees the sales
  // documents; the form then takes the codes as typed, and the server checks them.
  const optional = <T,>(path: string, scope?: RepositoryScope) => list<T>(path, scope).catch((): T[] => []);
  const note = (text: string | undefined) => (text && text.trim() ? { note: text.trim() } : {});

  const loadReceivables = async (scope?: RepositoryScope) => {
    const [openItems, reconciliation, receipts, creditNotes, dunningRuns, aging] = await Promise.all([
      list<ApiArOpenItem>('/v1/receivables/open-items', scope),
      get<ApiArReconciliation>('/v1/receivables/reconciliation', scope),
      list<ApiCustomerReceipt>('/v1/receivables/receipts', scope),
      list<ApiCustomerCreditNote>('/v1/receivables/credit-notes', scope),
      list<ApiDunningRun>('/v1/receivables/dunning-runs', scope),
      get<ApiReceivablesAging>('/v1/receivables/aging', scope)
    ]);
    return { openItems, reconciliation, receipts, creditNotes, dunningRuns, aging };
  };

  const loadCrm = async (scope?: RepositoryScope) => {
    const [leads, opportunities, activities, pipeline] = await Promise.all([
      list<ApiLead>('/v1/crm/leads', scope),
      list<ApiOpportunity>('/v1/crm/opportunities', scope),
      list<ApiActivity>('/v1/crm/activities', scope),
      get<ApiPipeline>('/v1/crm/pipeline', scope)
    ]);
    return { leads, opportunities, activities, pipeline };
  };

  const o2c: O2CApi = {
    load: async scope => {
      const today = new Date().toISOString().slice(0, 10);
      const [customers, orders, quotations, deliveries, invoices, receivables, crm, taxCodes, accounts] = await Promise.all([
        list<ApiCustomer>('/v1/customers', scope),
        list<ApiSalesOrder>('/v1/sales/orders', scope),
        list<ApiSalesQuotation>('/v1/sales/quotations', scope),
        list<ApiDeliveryNote>('/v1/sales/deliveries', scope),
        list<ApiCustomerInvoice>('/v1/receivables/invoices', scope),
        loadReceivables(scope),
        loadCrm(scope),
        optional<ApiTaxCodeOption>(`/v1/finance/tax-codes?on=${today}`, scope),
        optional<ApiAccountOption>('/v1/finance/accounts', scope)
      ]);
      return { customers, orders, quotations, deliveries, invoices, ...receivables, ...crm, taxCodes, accounts };
    },
    loadReceivables,
    loadCredit: (customerId, scope) => get(`/v1/customers/${id(customerId)}/credit`, scope),

    createCustomer: (draft, scope) => post('/v1/customers', scope, draft),
    changeCredit: (customerId, change, scope) => post(`/v1/customers/${id(customerId)}/credit`, scope, change),

    createQuotation: (draft, scope) => post('/v1/sales/quotations', scope, draft),
    submitQuotation: (quoteId, scope) => post(`/v1/sales/quotations/${id(quoteId)}/submit`, scope, {}),
    approveQuotation: (quoteId, text, scope) => post(`/v1/sales/quotations/${id(quoteId)}/approve`, scope, note(text)),
    rejectQuotation: (quoteId, text, scope) => post(`/v1/sales/quotations/${id(quoteId)}/reject`, scope, { note: text }),
    convertQuotation: (quoteId, orderDate, scope) => post(`/v1/sales/quotations/${id(quoteId)}/convert`, scope, orderDate ? { orderDate } : {}),
    cancelQuotation: (quoteId, reason, scope) => post(`/v1/sales/quotations/${id(quoteId)}/cancel`, scope, { reason }),

    createOrder: (draft, scope) => post('/v1/sales/orders', scope, draft),
    submitOrder: (orderId, scope) => post(`/v1/sales/orders/${id(orderId)}/submit`, scope, {}),
    releaseOrder: (orderId, scope) => post(`/v1/sales/orders/${id(orderId)}/release`, scope, {}),
    approveCredit: (orderId, text, scope) => post(`/v1/sales/orders/${id(orderId)}/approve-credit`, scope, note(text)),
    rejectCredit: (orderId, text, scope) => post(`/v1/sales/orders/${id(orderId)}/reject-credit`, scope, { note: text }),
    cancelOrder: (orderId, reason, scope) => post(`/v1/sales/orders/${id(orderId)}/cancel`, scope, { reason }),
    closeOrder: (orderId, reason, scope) => post(`/v1/sales/orders/${id(orderId)}/close`, scope, { reason }),

    createDelivery: ({ orderId, date, lines }, scope) => post('/v1/sales/deliveries', scope, { orderId, deliveryDate: date, lines }),
    postDelivery: (deliveryId, scope) => post(`/v1/sales/deliveries/${id(deliveryId)}/post`, scope, {}),
    reverseDelivery: (deliveryId, reason, scope) => post(`/v1/sales/deliveries/${id(deliveryId)}/reverse`, scope, { reason }),
    cancelDelivery: (deliveryId, reason, scope) => post(`/v1/sales/deliveries/${id(deliveryId)}/cancel`, scope, { reason }),

    createInvoice: ({ orderId, date, lines }, scope) => post('/v1/receivables/invoices', scope, { orderId, invoiceDate: date, lines }),
    postInvoice: (invoiceId, scope) => post(`/v1/receivables/invoices/${id(invoiceId)}/post`, scope, {}),
    reverseInvoice: (invoiceId, reason, scope) => post(`/v1/receivables/invoices/${id(invoiceId)}/reverse`, scope, { reason }),
    cancelInvoice: (invoiceId, reason, scope) => post(`/v1/receivables/invoices/${id(invoiceId)}/cancel`, scope, { reason }),

    createReceipt: (draft, scope) => post('/v1/receivables/receipts', scope, draft),
    postReceipt: (receiptId, scope) => post(`/v1/receivables/receipts/${id(receiptId)}/post`, scope, {}),
    allocateReceipt: (receiptId, allocation, scope) => post(`/v1/receivables/receipts/${id(receiptId)}/allocate`, scope, allocation),
    loadReceivedCheques: scope => get('/v1/cheques/received', scope),
    loadChequesDue: (days, scope) => get(`/v1/cheques/received/due?days=${Math.max(0, Math.min(366, Math.trunc(days)))}`, scope),
    createReceivedCheque: (draft, scope) => post('/v1/cheques/received', scope, draft),
    depositCheque: (chequeId, bankAccountId, depositDate, scope) => post(`/v1/cheques/received/${id(chequeId)}/deposit`, scope, depositDate ? { bankAccountId, depositDate } : { bankAccountId }),
    chequeAction: (chequeId, action, reason, scope) => post(`/v1/cheques/received/${id(chequeId)}/${action}`, scope, action === 'clear' ? {} : { reason: reason ?? '' }),
    reverseReceipt: (receiptId, reason, scope) => post(`/v1/receivables/receipts/${id(receiptId)}/reverse`, scope, { reason }),
    cancelReceipt: (receiptId, reason, scope) => post(`/v1/receivables/receipts/${id(receiptId)}/cancel`, scope, { reason }),

    createCreditNote: (draft, scope) => post('/v1/receivables/credit-notes', scope, draft),
    postCreditNote: (noteId, scope) => post(`/v1/receivables/credit-notes/${id(noteId)}/post`, scope, {}),
    allocateCreditNote: (noteId, allocation, scope) => post(`/v1/receivables/credit-notes/${id(noteId)}/allocate`, scope, allocation),
    reverseCreditNote: (noteId, reason, scope) => post(`/v1/receivables/credit-notes/${id(noteId)}/reverse`, scope, { reason }),
    cancelCreditNote: (noteId, reason, scope) => post(`/v1/receivables/credit-notes/${id(noteId)}/cancel`, scope, { reason }),

    runDunning: (asOf, scope) => post('/v1/receivables/dunning-runs', scope, asOf ? { asOf } : {}),
    loadStatement: (customerId, from, to, scope) => get(`/v1/customers/${id(customerId)}/statement?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, scope),

    loadCrm,
    createLead: (draft, scope) => post('/v1/crm/leads', scope, draft),
    qualifyLead: (leadId, scope) => post(`/v1/crm/leads/${id(leadId)}/qualify`, scope, {}),
    disqualifyLead: (leadId, reason, scope) => post(`/v1/crm/leads/${id(leadId)}/disqualify`, scope, { reason }),
    convertLead: (leadId, draft, scope) => post(`/v1/crm/leads/${id(leadId)}/convert`, scope, draft),
    createOpportunity: (draft, scope) => post('/v1/crm/opportunities', scope, draft),
    updateOpportunity: (opportunityId, change, scope) => patch(`/v1/crm/opportunities/${id(opportunityId)}`, scope, change),
    winOpportunity: (opportunityId, change, scope) => post(`/v1/crm/opportunities/${id(opportunityId)}/win`, scope, change),
    loseOpportunity: (opportunityId, reason, scope) => post(`/v1/crm/opportunities/${id(opportunityId)}/lose`, scope, { reason }),
    createActivity: (draft, scope) => post('/v1/crm/activities', scope, draft),
    completeActivity: (activityId, outcome, scope) => post(`/v1/crm/activities/${id(activityId)}/complete`, scope, { outcome })
  };

  return { kind: 'http', o2c };
};

export const getSalesRepository = (): SalesRepository => {
  const config = getDataSourceConfig();
  return config.kind === 'http' && config.apiBaseUrl ? createHttpSalesRepository(config.apiBaseUrl) : mockSalesRepository;
};
