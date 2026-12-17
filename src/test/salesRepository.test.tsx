// Sales on the AFE API (plan T-18b, defaults D-89 to D-100): the repository's http calls, the store in http mode (loading, error,
// company switch, no localStorage), the demo-only screens refusing changes, and the server screens acting through the API.
// Demo mode stays as it was.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createHttpSalesRepository, getSalesRepository, mockSalesRepository, type O2CApi, type SalesRepository } from '@/src/modules/sales-crm/services/salesRepository';
import { DEMO_READ_ONLY_MESSAGE, SalesCrmProvider, useSalesCrm } from '@/src/modules/sales-crm/services/salesCrmStore';
import { ServerSalesOrdersView } from '@/src/modules/sales-crm/components/server/ServerSalesOrdersView';
import { ServerDeliveryBillingView } from '@/src/modules/sales-crm/components/server/ServerDeliveryBillingView';
import { ServerCustomersView } from '@/src/modules/sales-crm/components/server/ServerCustomersView';
import { ServerQuotationsView } from '@/src/modules/sales-crm/components/server/ServerQuotationsView';
import { ServerActivitiesView, ServerLeadsView, ServerOpportunitiesView } from '@/src/modules/sales-crm/components/server/ServerCrmViews';
import { FeedbackHost } from '@/src/components/common/Feedback';
import { EMPTY_O2C_SNAPSHOT, type ApiCustomerInvoice, type ApiCustomerReceipt, type ApiSalesOrder, type O2CSnapshot } from '@/src/modules/sales-crm/types/o2cApi';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const order = (number: string, over: Partial<ApiSalesOrder> = {}): ApiSalesOrder => ({
  id: uuid(Number(number.replace(/\D/g, ''))),
  number,
  customerId: 'c-1',
  customerName: 'Al Noor Trading LLC (demo)',
  currency: 'OMR',
  orderDate: '2026-12-01',
  customerReference: '',
  status: 'DRAFT',
  netTotal: '7700.000',
  vatTotal: '385.000',
  grossTotal: '8085.000',
  exchangeRate: '1.00000000',
  baseGrossTotal: '8085.000',
  uninvoicedGross: '8085.000',
  notes: '',
  creditExposure: null,
  creditLimitChecked: null,
  creditCheckedAt: null,
  creditRequestId: null,
  releasedByLabel: null,
  releasedAt: null,
  closedByLabel: null,
  closedAt: null,
  closeReason: null,
  createdByLabel: 'Yousuf',
  lines: [
    {
      id: 'l-1',
      lineNo: 1,
      lineType: 'GOODS',
      description: 'Display shelving units',
      quantity: '100.000',
      uom: 'EA',
      unitPrice: '80.000000',
      discountPercent: '10.0000',
      taxCode: 'VAT-STD',
      vatRate: '5.0000',
      netAmount: '7200.000',
      vatAmount: '360.000',
      accountCode: '4020',
      costCenter: null,
      profitCenter: null,
      deliveredQty: '60.000',
      invoicedQty: '0.000'
    }
  ],
  ...over
});

const invoice = (over: Partial<ApiCustomerInvoice> = {}): ApiCustomerInvoice => ({
  id: 'i-1',
  number: null,
  customerId: 'c-1',
  customerName: 'Al Noor Trading LLC (demo)',
  orderId: uuid(1),
  orderNumber: 'SO-2026-0001',
  invoiceDate: '2026-12-05',
  dueDate: '2027-01-04',
  currency: 'OMR',
  netTotal: '4320.000',
  vatTotal: '216.000',
  grossTotal: '4536.000',
  exchangeRate: '1.00000000',
  baseGross: '4536.000',
  notes: '',
  status: 'DRAFT',
  journalId: null,
  journalNumber: null,
  reversalJournalId: null,
  reversalJournalNumber: null,
  createdByLabel: 'Huda',
  postedByLabel: null,
  postedAt: null,
  lines: [],
  ...over
});

const snapshot = (over: Partial<O2CSnapshot> = {}): O2CSnapshot => ({
  ...EMPTY_O2C_SNAPSHOT,
  customers: [
    { id: 'c-1', code: 'CUS-0001', name: 'Al Noor Trading LLC (demo)', nameAr: null, vatNumber: null, crNumber: null, country: 'Oman', currency: 'OMR', paymentTermsDays: 30, creditLimit: '50000.000', creditHold: false, creditHoldReason: null, creditChangedAt: null, status: 'ACTIVE' }
  ],
  orders: [order('SO-2026-0001')],
  reconciliation: { currency: 'OMR', accountCode: '1020', ledgerBalance: '5680000.000', postedBySubLedger: '0.000', balanceBeforeSubLedger: '5680000.000', openItems: '0.000', unappliedCash: '0.000', difference: '0.000', reconciled: true, accountCodes: ['1020', '1021'], byCurrency: [] },
  ...over
});

/** A stand-in for the server: records the calls and answers from `data`. */
const fakeApi = (data: (companyId?: string) => O2CSnapshot, refuse?: string[], answers: Record<string, unknown> = {}) => {
  const calls: string[] = [];
  const answer = async (name: string) => {
    calls.push(name);
    if (refuse) {
      const { HttpError } = await import('@/src/services/dataSource');
      throw new HttpError(422, 'o2c_refused', '/x', { errors: refuse.map(message => ({ message })) });
    }
    const key = name.split(':')[0]!;
    return (key in answers ? answers[key] : {}) as never;
  };
  const api = new Proxy({} as O2CApi, {
    get: (_t, prop: string) => {
      if (prop === 'load') return async (scope?: { companyId?: string }) => (calls.push(`load:${scope?.companyId ?? ''}`), data(scope?.companyId));
      return (...args: unknown[]) => answer(`${prop}:${typeof args[0] === 'string' ? args[0] : JSON.stringify(args[0])}`);
    }
  });
  const repository: SalesRepository = { kind: 'http', o2c: api };
  return { repository, calls };
};

describe('sales repository', () => {
  it('is demo data unless the API is configured', () => {
    expect(getSalesRepository()).toBe(mockSalesRepository);
    vi.stubEnv('VITE_DATA_SOURCE', 'http');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.test');
    expect(getSalesRepository().kind).toBe('http');
  });

  it('loads every document list with the company header, and tolerates no Finance access', async () => {
    const seen: { url: string; company: string | null }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        seen.push({ url, company: new Headers(init?.headers).get('X-Company-Id') });
        if (url.includes('/v1/finance/')) return json({ code: 'forbidden' }, 403);
        if (url.endsWith('/v1/receivables/reconciliation')) return json(snapshot().reconciliation);
        if (url.endsWith('/v1/receivables/aging')) return json({ currency: 'OMR', asOf: '2026-12-15', rows: [], buckets: {}, unapplied: '0.000', net: '0.000' });
        if (url.endsWith('/v1/sales/orders')) return json({ data: [order('SO-2026-0001')] });
        return json({ data: [] });
      })
    );
    const data = await createHttpSalesRepository('https://api.test').o2c!.load({ companyId: 'c-1' });
    expect(data.orders.map(o => o.number)).toEqual(['SO-2026-0001']);
    expect(data.taxCodes).toEqual([]);
    expect(data.reconciliation?.reconciled).toBe(true);
    expect(seen.every(s => s.company === 'c-1')).toBe(true);
    expect(seen.map(s => new URL(s.url).pathname).sort()).toEqual(
      ['/v1/crm/activities', '/v1/crm/leads', '/v1/crm/opportunities', '/v1/crm/pipeline', '/v1/customers', '/v1/finance/accounts', '/v1/finance/tax-codes', '/v1/receivables/invoices', '/v1/receivables/open-items', '/v1/receivables/reconciliation', '/v1/receivables/receipts', '/v1/receivables/credit-notes', '/v1/receivables/dunning-runs', '/v1/receivables/aging', '/v1/sales/deliveries', '/v1/sales/orders', '/v1/sales/quotations'].sort()
    );
  });

  it('sends actions as idempotent POSTs with the fields and reasons the API needs', async () => {
    const sent: { url: string; body: unknown; key: string | null }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        sent.push({ url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined, key: new Headers(init?.headers).get('Idempotency-Key') });
        return json(order('SO-2026-0001'), 200);
      })
    );
    const api = createHttpSalesRepository('https://api.test').o2c!;
    const scope = { companyId: 'c-1' };
    await api.submitOrder('o 1', scope);
    await api.approveCredit('o1', ' ', scope);
    await api.rejectCredit('o1', 'Over exposure', scope);
    await api.createDelivery({ orderId: 'o1', date: '2026-12-03', lines: [{ orderLineId: 'l-1', quantity: '60' }] }, scope);
    await api.createInvoice({ orderId: 'o1', date: '2026-12-05', lines: [{ orderLineId: 'l-1', quantity: '60' }] }, scope);
    await api.reverseInvoice('i1', 'Wrong customer', scope);
    await api.changeCredit('c1', { creditLimit: '20000.000', creditHold: false, reason: 'Annual review' }, scope);
    await api.createReceipt({ customerId: 'c1', receiptDate: '2026-12-10', bankAccountCode: '1011', amount: '1500.000' }, scope);
    await api.allocateReceipt('r1', { mode: 'MANUAL', allocations: [{ openItemId: 'a1', amount: '200' }] }, scope);
    await api.reverseReceipt('r1', 'Returned by the bank', scope);
    await api.createCreditNote({ invoiceId: 'i1', creditDate: '2026-12-08', reason: 'Damaged', lines: [{ invoiceLineId: 'il1', quantity: '10', goodsReturned: true }] }, scope);
    expect(sent.map(s => new URL(s.url).pathname)).toEqual([
      '/v1/sales/orders/o%201/submit',
      '/v1/sales/orders/o1/approve-credit',
      '/v1/sales/orders/o1/reject-credit',
      '/v1/sales/deliveries',
      '/v1/receivables/invoices',
      '/v1/receivables/invoices/i1/reverse',
      '/v1/customers/c1/credit',
      '/v1/receivables/receipts',
      '/v1/receivables/receipts/r1/allocate',
      '/v1/receivables/receipts/r1/reverse',
      '/v1/receivables/credit-notes'
    ]);
    expect(sent[1].body).toEqual({});
    expect(sent[2].body).toEqual({ note: 'Over exposure' });
    expect(sent[3].body).toEqual({ orderId: 'o1', deliveryDate: '2026-12-03', lines: [{ orderLineId: 'l-1', quantity: '60' }] });
    expect(sent[4].body).toEqual({ orderId: 'o1', invoiceDate: '2026-12-05', lines: [{ orderLineId: 'l-1', quantity: '60' }] });
    expect(sent[5].body).toEqual({ reason: 'Wrong customer' });
    expect(sent[7].body).toEqual({ customerId: 'c1', receiptDate: '2026-12-10', bankAccountCode: '1011', amount: '1500.000' });
    expect(sent[8].body).toEqual({ mode: 'MANUAL', allocations: [{ openItemId: 'a1', amount: '200' }] });
    expect(sent[9].body).toEqual({ reason: 'Returned by the bank' });
    expect(sent[10].body).toEqual({ invoiceId: 'i1', creditDate: '2026-12-08', reason: 'Damaged', lines: [{ invoiceLineId: 'il1', quantity: '10', goodsReturned: true }] });
    expect(new Set(sent.map(s => s.key)).size).toBe(11);
  });
});

const Probe: React.FC = () => {
  const { dataSource, server, addLead, leads } = useSalesCrm();
  return (
    <div>
      <p data-testid="probe">{`${dataSource}|${server?.status ?? 'none'}|${server?.data.orders.map(o => o.number).join(',') ?? ''}|demo leads ${leads.length > 0}`}</p>
      <button type="button" onClick={() => addLead({} as never)}>
        demo change
      </button>
    </div>
  );
};

describe('sales store against the API', () => {
  beforeEach(() => localStorage.clear());

  it('loads from the server, keeps demo screens read-only and writes nothing to localStorage', async () => {
    const { repository, calls } = fakeApi(() => snapshot());
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    localStorage.setItem('artify_erp_sales_crm_leads', '[]');
    setItem.mockClear();
    render(
      <>
        <FeedbackHost />
        <SalesCrmProvider repository={repository} companyId="c-1">
          <Probe />
        </SalesCrmProvider>
      </>
    );
    // The browser copy is ignored with the API: the demo seed is shown read-only.
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe('http|ready|SO-2026-0001|demo leads true'));
    expect(calls).toEqual(['load:c-1']);
    fireEvent.click(screen.getByText('demo change'));
    expect(await screen.findByText(DEMO_READ_ONLY_MESSAGE)).toBeTruthy();
    expect(setItem.mock.calls.filter(([key]) => String(key).startsWith('artify_erp_sales_crm'))).toEqual([]);
    setItem.mockRestore();
  });

  it('starts empty and reloads when the company changes, and shows a load error', async () => {
    const { repository, calls } = fakeApi(companyId => (companyId === 'c-2' ? snapshot({ orders: [order('SO-2026-0101')] }) : snapshot()));
    const { rerender } = render(
      <SalesCrmProvider repository={repository} companyId="c-1">
        <Probe />
      </SalesCrmProvider>
    );
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toContain('SO-2026-0001'));
    rerender(
      <SalesCrmProvider repository={repository} companyId="c-2">
        <Probe />
      </SalesCrmProvider>
    );
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toContain('ready|SO-2026-0101|'));
    expect(calls).toEqual(['load:c-1', 'load:c-2']);

    const failing: SalesRepository = { kind: 'http', o2c: { load: async () => Promise.reject(new Error('down')) } as unknown as O2CApi };
    render(
      <SalesCrmProvider repository={failing}>
        <ServerSalesOrdersView />
      </SalesCrmProvider>
    );
    expect(await screen.findByText('Sales documents could not be loaded from the server.')).toBeTruthy();
  });

  it('keeps the demo data and the browser copy in demo mode', () => {
    render(
      <SalesCrmProvider repository={mockSalesRepository}>
        <Probe />
      </SalesCrmProvider>
    );
    expect(screen.getByTestId('probe').textContent).toBe('mock|none||demo leads true');
    expect(localStorage.getItem('artify_erp_sales_crm_leads')).not.toBeNull();
  });
});

describe('sales server screens', () => {
  const renderWith = (repository: SalesRepository, view: React.ReactNode) =>
    render(
      <>
        <FeedbackHost />
        <SalesCrmProvider repository={repository} companyId="c-1">
          {view}
        </SalesCrmProvider>
      </>
    );

  it('submits a draft order and releases a credit hold through the order, then reloads', async () => {
    const held = order('SO-2026-0002', { status: 'ON_CREDIT_HOLD', grossTotal: '12600.000' });
    const { repository, calls } = fakeApi(() => snapshot({ orders: [order('SO-2026-0001'), held] }));
    renderWith(repository, <ServerSalesOrdersView />);
    const row = (await screen.findByText('SO-2026-0001')).closest('tr')!;
    fireEvent.click(within(row).getByText('Submit'));
    await waitFor(() => expect(calls).toContain(`submitOrder:${order('SO-2026-0001').id}`));
    const heldRow = screen.getByText('SO-2026-0002').closest('tr')!;
    fireEvent.click(within(heldRow).getByText('Release credit hold'));
    fireEvent.click(await screen.findByRole('button', { name: 'Release hold' }));
    await waitFor(() => expect(calls).toContain(`approveCredit:${held.id}`));
    expect(calls.filter(c => c.startsWith('load:')).length).toBeGreaterThanOrEqual(3);
  });

  it("shows the server's reasons when it refuses", async () => {
    const { repository } = fakeApi(() => snapshot(), ['Your roles in this company do not allow credit.release in sales and receivables']);
    renderWith(repository, <ServerSalesOrdersView />);
    const row = (await screen.findByText('SO-2026-0001')).closest('tr')!;
    fireEvent.click(within(row).getByText('Submit'));
    expect(await screen.findByText('Your roles in this company do not allow credit.release in sales and receivables')).toBeTruthy();
  });

  it('invoices what was delivered: a draft has no number until it posts', async () => {
    const released = order('SO-2026-0001', { status: 'RELEASED' });
    const { repository, calls } = fakeApi(() => snapshot({ orders: [released], invoices: [invoice(), invoice({ id: 'i-2', number: 'INV-2026-0001', status: 'POSTED', journalNumber: 'JV-2026-0045' })] }));
    renderWith(repository, <ServerDeliveryBillingView />);
    expect(await screen.findByText('Draft invoice')).toBeTruthy();
    expect(screen.getByText('JV-2026-0045')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /New invoice/ }));
    const quantity = await screen.findByLabelText('Line 1 quantity to invoice');
    // Goods are invoiced up to what was delivered (60 of 100).
    expect((quantity as HTMLInputElement).value).toBe('60');
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(calls.some(c => c.startsWith('createInvoice:') && c.includes('"quantity":"60"'))).toBe(true));
    const draftRow = screen.getByText('Draft invoice').closest('tr')!;
    fireEvent.click(within(draftRow).getByText('Post'));
    await waitFor(() => expect(calls).toContain('postInvoice:i-1'));
  });

  it('lists customers and changes credit with a reason', async () => {
    const { repository, calls } = fakeApi(() => snapshot());
    renderWith(repository, <ServerCustomersView />);
    const row = (await screen.findByText('CUS-0001')).closest('tr')!;
    fireEvent.click(within(row).getByText('Change credit'));
    fireEvent.change(await screen.findByLabelText(/Reason/), { target: { value: 'Annual review' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save credit' }));
    await waitFor(() => expect(calls.some(c => c.startsWith('changeCredit:c-1'))).toBe(true));
  });

  it('creates a customer in USD and shows foreign orders with their OMR equivalent (T-18h)', async () => {
    const usdOrder = order('SO-2026-0009', { currency: 'USD', grossTotal: '2683.280', exchangeRate: '0.38450000', baseGrossTotal: '1031.721' });
    const { repository, calls } = fakeApi(() => snapshot({ orders: [usdOrder] }));
    const view = renderWith(repository, <ServerCustomersView />);
    fireEvent.click(await screen.findByRole('button', { name: /New customer/ }));
    fireEvent.change(await screen.findByLabelText(/^Code/), { target: { value: 'CUS-USD' } });
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Gulf Data Centres FZE (demo)' } });
    fireEvent.change(screen.getByLabelText(/^Currency/), { target: { value: 'USD' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create customer' }));
    await waitFor(() => expect(calls.some(c => c.startsWith('createCustomer:') && c.includes('"currency":"USD"'))).toBe(true));
    view.unmount();
    renderWith(repository, <ServerSalesOrdersView />);
    const row = (await screen.findByText('SO-2026-0009')).closest('tr')!;
    expect(within(row).getByText(/USD 2,683\.28/)).toBeTruthy();
    expect(within(row).getByText(/OMR 1,031\.721 at 0\.3845/)).toBeTruthy();
  });

  it('posts a draft receipt, allocates a posted one oldest first, and shows aging with unallocated cash apart', async () => {
    const receipt = (over: Partial<ApiCustomerReceipt>): ApiCustomerReceipt => ({
      id: 'r-1', number: null, customerId: 'c-1', customerName: 'Al Noor Trading LLC (demo)', receiptDate: '2026-12-10', bankAccountCode: '1011', bankAccountName: 'Bank', currency: 'OMR',
      amount: '1500.000', allocatedAmount: '0.000', unallocatedAmount: '0.000', reference: 'TT-77', notes: '', status: 'DRAFT', journalId: null, journalNumber: null, reversalJournalId: null,
      reversalJournalNumber: null, createdByLabel: 'Huda', postedByLabel: null, postedAt: null, allocations: [], ...over
    });
    const aging = { currency: 'OMR', asOf: '2026-12-15', rows: [{ customerId: 'c-1', customerName: 'Al Noor Trading LLC (demo)', buckets: { CURRENT: '0.000', DAYS_1_30: '600.000', DAYS_31_60: '0.000', DAYS_61_90: '0.000', OVER_90: '0.000' }, unapplied: '300.000', net: '300.000' }], buckets: { CURRENT: '0.000', DAYS_1_30: '600.000', DAYS_31_60: '0.000', DAYS_61_90: '0.000', OVER_90: '0.000' }, unapplied: '300.000', net: '300.000' };
    const { repository, calls } = fakeApi(() => snapshot({ receipts: [receipt({}), receipt({ id: 'r-2', number: 'RCPT-2026-0001', status: 'POSTED', unallocatedAmount: '300.000', journalNumber: 'JV-2026-0050' })], aging }));
    renderWith(repository, <ServerDeliveryBillingView />);
    const posted = (await screen.findByText('RCPT-2026-0001')).closest('tr')!;
    expect(screen.getByText('AR aging on 2026-12-15 (server)')).toBeTruthy();
    expect(screen.getAllByText(/−OMR 300\.000/).length).toBeGreaterThan(0);
    fireEvent.click(within(posted).getByText('Allocate oldest first'));
    await waitFor(() => expect(calls).toContain('allocateReceipt:r-2'));
    const draft = screen.getAllByText('TT-77', { selector: 'span' })[0]!.closest('tr')!;
    fireEvent.click(within(draft).getByText('Post'));
    await waitFor(() => expect(calls).toContain('postReceipt:r-1'));
  });

  it('shows a receipt in a foreign currency with its face amount and the bank leg at the rate (T-19i)', async () => {
    const usd: ApiCustomerReceipt = {
      id: 'r-usd', number: 'RCPT-2026-0009', customerId: 'c-1', customerName: 'Al Noor Trading LLC (demo)', receiptDate: '2026-12-10', bankAccountCode: '1011', bankAccountName: 'Bank', currency: 'OMR',
      amount: '1046.479', foreignCurrency: 'USD', foreignAmount: '2683.280', exchangeRate: '0.39000000', allocatedAmount: '2683.280', unallocatedAmount: '0.00', reference: 'TT-USD', notes: '', status: 'POSTED',
      journalId: 'j-1', journalNumber: 'JV-2026-0060', reversalJournalId: null, reversalJournalNumber: null, createdByLabel: 'Huda', postedByLabel: 'Laila', postedAt: '2026-12-10T08:00:00.000Z', allocations: []
    };
    const { repository } = fakeApi(() => snapshot({ receipts: [usd] }));
    renderWith(repository, <ServerDeliveryBillingView />);
    const row = (await screen.findByText('RCPT-2026-0009')).closest('tr')!;
    expect(within(row).getByText(/USD 2,683\.28/)).toBeTruthy();
    expect(within(row).getByText(/Bank OMR 1,046\.479 at 0\.39/)).toBeTruthy();
  });

  it('raises a credit note on a posted invoice with returned goods, and posts a draft', async () => {
    const released = order('SO-2026-0001', { status: 'RELEASED' });
    const posted = invoice({ id: 'i-2', number: 'INV-2026-0001', status: 'POSTED', orderId: released.id, lines: [{ id: 'il-1', lineNo: 1, orderLineId: released.lines[0].id, description: 'Display shelving units', quantity: '60.000', unitPrice: '80', discountPercent: '10', taxCode: 'VAT-STD', vatRate: '5', netAmount: '4320.000', vatAmount: '216.000' }] } as never);
    const draftNote = { id: 'cn-1', number: null, invoiceId: 'i-2', invoiceNumber: 'INV-2026-0001', customerId: 'c-1', customerName: 'Al Noor Trading LLC (demo)', creditDate: '2026-12-08', currency: 'OMR', reason: 'Damaged on arrival', netTotal: '720.000', vatTotal: '36.000', grossTotal: '756.000', allocatedAmount: '0.000', unallocatedAmount: '0.000', status: 'DRAFT' as const, journalId: null, journalNumber: null, reversalJournalId: null, reversalJournalNumber: null, createdByLabel: 'Huda', postedByLabel: null, postedAt: null, lines: [], allocations: [] };
    const { repository, calls } = fakeApi(() => snapshot({ orders: [released], invoices: [posted], creditNotes: [draftNote] }));
    renderWith(repository, <ServerDeliveryBillingView />);
    const row = (await screen.findByText('Damaged on arrival')).closest('tr')!;
    fireEvent.click(within(row).getByText('Post'));
    await waitFor(() => expect(calls).toContain('postCreditNote:cn-1'));
    fireEvent.click(screen.getByRole('button', { name: /New credit note/ }));
    fireEvent.change(await screen.findByLabelText('Line 1 quantity to credit'), { target: { value: '10' } });
    fireEvent.click(screen.getByLabelText('Returned'));
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: 'Ten units damaged' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(calls.some(c => c.startsWith('createCreditNote:') && c.includes('"goodsReturned":true') && c.includes('"quantity":"10"'))).toBe(true));
  });

  it('creates a quotation with a validity date, submits a draft, approves and converts an approved one', async () => {
    const base = order('SO-2026-0001');
    const quote = (id: string, number: string, status: 'DRAFT' | 'SUBMITTED' | 'APPROVED', expired = false) => ({
      id, number, customerId: 'c-1', customerName: 'Al Noor Trading LLC (demo)', currency: 'OMR', quoteDate: '2026-12-10', validUntil: '2027-01-09', expired, customerReference: '', status,
      netTotal: '7200.000', vatTotal: '360.000', grossTotal: '7560.000', exchangeRate: '1.00000000', baseGrossTotal: '7560.000', maxDiscountPercent: '10.0000', notes: '', approvalRequestId: null, approvedByLabel: null, orderId: null, cancelReason: null, createdByLabel: 'Yousuf',
      lines: base.lines.map(({ deliveredQty: _d, invoicedQty: _i, ...l }) => l)
    });
    const taxCodes = [{ code: 'VAT-STD', name: 'Standard', rate: '5', isActive: true }] as never;
    const accounts = [{ code: '4020', name: 'Sales', accountClass: 'REVENUE', isActive: true, isPostable: true }] as never;
    const { repository, calls } = fakeApi(() => snapshot({ taxCodes, accounts, quotations: [quote('q-1', 'QUO-2026-0001', 'DRAFT'), quote('q-2', 'QUO-2026-0002', 'SUBMITTED'), quote('q-3', 'QUO-2026-0003', 'APPROVED'), quote('q-4', 'QUO-2026-0004', 'APPROVED', true)] }));
    renderWith(repository, <ServerQuotationsView />);
    const row = async (number: string) => (await screen.findByText(number)).closest('tr')!;
    fireEvent.click(within(await row('QUO-2026-0001')).getByText('Submit'));
    await waitFor(() => expect(calls).toContain('submitQuotation:q-1'));
    // An expired quotation cannot be converted.
    expect(within(await row('QUO-2026-0004')).queryByText('Convert to order')).toBeNull();
    expect(within(await row('QUO-2026-0004')).getByText('Expired')).toBeTruthy();
    fireEvent.click(within(await row('QUO-2026-0002')).getByText('Approve'));
    fireEvent.click(await screen.findByRole('button', { name: 'Approve quotation' }));
    await waitFor(() => expect(calls.some(c => c.startsWith('approveQuotation:q-2'))).toBe(true));
    fireEvent.click(within(await row('QUO-2026-0003')).getByText('Convert to order'));
    fireEvent.click(await screen.findByRole('button', { name: 'Create draft order' }));
    await waitFor(() => expect(calls.some(c => c.startsWith('convertQuotation:q-3'))).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: /New quotation/ }));
    fireEvent.change(await screen.findByLabelText(/^Valid until/), { target: { value: '2027-01-31' } });
    fireEvent.change(screen.getByLabelText('Line 1 description'), { target: { value: 'Shelving' } });
    fireEvent.change(screen.getByLabelText('Line 1 unit price'), { target: { value: '80' } });
    fireEvent.change(screen.getByLabelText('Line 1 revenue account'), { target: { value: '4020' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(calls.some(c => c.startsWith('createQuotation:') && c.includes('"validUntil":"2027-01-31"') && c.includes('"quoteDate"'))).toBe(true));
  });

  it('runs dunning, shows the letters by level and prepares a customer statement', async () => {
    const run = {
      id: 'd-1', number: 'DUN-2026-0001', asOf: '2026-12-15', currency: 'OMR', letterCount: 1, overdueTotal: '1050.000', createdByLabel: 'Huda', createdAt: '2026-12-15T10:00:00Z',
      letters: [{ id: 'l-1', customerId: 'c-1', customerCode: 'CUS-0001', customerName: 'Al Noor Trading LLC (demo)', level: 3, oldestDaysOverdue: 122, overdueAmount: '1050.000', unappliedCredit: '0.000', items: [{ invoiceNumber: 'INV-2026-0009', dueDate: '2026-08-15', daysOverdue: 122, outstanding: '1050.000' }] }]
    };
    const statement = { customerId: 'c-1', customerCode: 'CUS-0001', customerName: 'Al Noor Trading LLC (demo)', currency: 'OMR', from: '2026-01-01', to: '2026-12-15', openingBalance: '0.000', totalDebit: '1050.000', totalCredit: '0.000', closingBalance: '1050.000', lines: [{ date: '2026-07-01', kind: 'INVOICE', reference: 'INV-2026-0009', debit: '1050.000', credit: '0.000', balance: '1050.000' }], openItems: [] };
    const { repository, calls } = fakeApi(() => snapshot({ dunningRuns: [run] }), undefined, { loadStatement: statement });
    renderWith(repository, <ServerDeliveryBillingView />);
    const letter = await screen.findByRole('article', { name: /Dunning letter to Al Noor/ });
    expect(within(letter).getByText(/Level 3/)).toBeTruthy();
    expect(within(letter).getByText('INV-2026-0009')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Run dunning' }));
    await waitFor(() => expect(calls.some(c => c.startsWith('runDunning:'))).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Show statement' }));
    await waitFor(() => expect(calls).toContain('loadStatement:c-1'));
    expect(await screen.findByText('Closing balance')).toBeTruthy();
  });

  it('qualifies, converts and disqualifies leads, moves and closes opportunities, and completes activities (T-18g)', async () => {
    const lead = (id: string, number: string, status: 'NEW' | 'QUALIFIED' | 'CONVERTED') => ({
      id, number, organisation: `Org ${number}`, contactName: 'Sample Contact', contactEmail: 'contact@example.com', contactPhone: '', source: 'Referral', estimatedValue: '12000.000', status, notes: '',
      opportunityId: status === 'CONVERTED' ? 'o-1' : null, disqualifyReason: null, createdByLabel: 'Yousuf', createdAt: '2026-12-15T09:00:00Z'
    });
    const opp = (id: string, number: string, stage: 'PROSPECTING' | 'WON') => ({
      id, number, title: `Deal ${number}`, customerId: null, customerName: null, prospectName: 'Prospect Co', leadId: null, leadNumber: null, currency: 'OMR', amount: '5000.000', probability: 20, stage,
      expectedCloseDate: null, quotationId: null, quotationNumber: null, lostReason: null, closedOn: stage === 'WON' ? '2026-12-15' : null, createdByLabel: 'Yousuf'
    });
    const pipeline = { currency: 'OMR', stages: (['PROSPECTING', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST'] as const).map(stage => ({ stage, count: stage === 'PROSPECTING' ? 1 : 0, amount: stage === 'PROSPECTING' ? '5000.000' : '0.000', weighted: stage === 'PROSPECTING' ? '1000.000' : '0.000' })) };
    const activity = { id: 'a-1', activityType: 'CALL' as const, subject: 'Follow-up call', dueDate: '2026-12-01', leadId: 'l-1', leadNumber: 'LEAD-2026-0001', opportunityId: null, opportunityNumber: null, customerId: null, customerName: null, completedOn: null, outcome: '', overdue: true, createdByLabel: 'Yousuf' };
    const data = () => snapshot({ leads: [lead('l-1', 'LEAD-2026-0001', 'NEW'), lead('l-2', 'LEAD-2026-0002', 'QUALIFIED'), lead('l-3', 'LEAD-2026-0003', 'CONVERTED')], opportunities: [opp('o-1', 'OPP-2026-0001', 'PROSPECTING'), opp('o-2', 'OPP-2026-0002', 'WON')], activities: [activity], pipeline });
    const { repository, calls } = fakeApi(data);
    const view = renderWith(repository, <ServerLeadsView />);
    const row = async (text: string) => (await screen.findByText(text)).closest('tr')!;
    fireEvent.click(within(await row('LEAD-2026-0001')).getByText('Qualify'));
    await waitFor(() => expect(calls).toContain('qualifyLead:l-1'));
    expect(within(await row('LEAD-2026-0003')).queryByText('Disqualify')).toBeNull();
    fireEvent.click(within(await row('LEAD-2026-0002')).getByText('Convert'));
    fireEvent.change(await screen.findByLabelText(/^Customer/), { target: { value: 'c-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create opportunity' }));
    await waitFor(() => expect(calls.some(c => c.startsWith('convertLead:l-2'))).toBe(true));
    fireEvent.click(within(await row('LEAD-2026-0001')).getByText('Disqualify'));
    fireEvent.change(await screen.findByLabelText(/disqualified/), { target: { value: 'No budget' } });
    fireEvent.click(screen.getByRole('button', { name: 'Disqualify lead' }));
    await waitFor(() => expect(calls.some(c => c.startsWith('disqualifyLead:l-1'))).toBe(true));
    view.unmount();

    const opps = renderWith(repository, <ServerOpportunitiesView />);
    const pipe = await screen.findByRole('region', { name: 'Pipeline by stage' });
    expect(within(pipe).getByText(/Weighted OMR 1,000.000/)).toBeTruthy();
    expect(within(await row('OPP-2026-0002')).queryByRole('button', { name: 'Won' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Stage of OPP-2026-0001'), { target: { value: 'NEGOTIATION' } });
    await waitFor(() => expect(calls).toContain('updateOpportunity:o-1'));
    fireEvent.click(within(await row('OPP-2026-0001')).getByText('Won'));
    fireEvent.change(await screen.findByLabelText(/^Customer/), { target: { value: 'c-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mark as won' }));
    await waitFor(() => expect(calls).toContain('winOpportunity:o-1'));
    opps.unmount();

    renderWith(repository, <ServerActivitiesView />);
    expect(within(await row('Follow-up call')).getByText('Overdue')).toBeTruthy();
    fireEvent.click(within(await row('Follow-up call')).getByText('Complete'));
    fireEvent.click(await screen.findByRole('button', { name: 'Mark complete' }));
    await waitFor(() => expect(calls).toContain('completeActivity:a-1'));
  });
});

describe('received cheques on the server (T-19f)', () => {
  const cheque = {
    id: uuid(901),
    number: 'CHQR-2026-0001',
    customerId: 'c-1',
    customerCode: 'CUS-0001',
    customerName: 'Al Noor Trading LLC (demo)',
    drawerBank: 'Bank Dhofar (demo)',
    chequeNumber: '700001',
    currency: 'OMR',
    amount: '1050.000',
    chequeDate: '2026-12-05',
    receivedDate: '2026-11-28',
    notes: '',
    status: 'HELD',
    depositBankAccountId: null,
    depositBankAccountCode: null,
    depositBankAccountName: null,
    receiptId: null,
    receiptNumber: null,
    receiptStatus: null,
    creditedOnStatement: false,
    replacedById: null,
    replacedByNumber: null,
    bounceDate: null,
    reason: null,
    createdByLabel: 'Huda',
    depositedByLabel: null,
    decidedByLabel: null
  };

  it('lists the register and the due list, and deposits a held cheque into a bank account through the API', async () => {
    vi.stubEnv('VITE_DATA_SOURCE', 'http');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.test');
    const sent: { path: string; body: unknown; company: string | null; key: string | null }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        const headers = new Headers(init?.headers);
        if (init?.method === 'POST') {
          sent.push({ path: url.pathname, body: JSON.parse(String(init.body)), company: headers.get('X-Company-Id'), key: headers.get('Idempotency-Key') });
          return json({ ...cheque, status: 'DEPOSITED', depositBankAccountCode: 'BA-OPER', receiptId: 'r-1', receiptStatus: 'DRAFT' });
        }
        if (url.pathname === '/v1/cheques/received/due') return json({ today: '2026-12-17', days: 7, received: [{ ...cheque, overdue: true }], issued: [] });
        if (url.pathname === '/v1/cheques/received') return json({ data: [cheque], heldByCustomer: [{ customerId: 'c-1', customerName: cheque.customerName, count: 1, amount: '1050.000' }], depositAccounts: [{ id: 'b-1', code: 'BA-OPER', name: 'Operating account (demo)' }] });
        return json({ data: [] });
      })
    );
    const { ReceivedChequesSection } = await import('@/src/modules/sales-crm/components/server/ServerReceivedChequesSection');
    const changed = vi.fn();
    render(
      <>
        <FeedbackHost />
        <ReceivedChequesSection companyId="c-1" customers={[]} onChanged={changed} />
      </>
    );
    const row = (await screen.findByText('CHQR-2026-0001')).closest('tr')!;
    expect(screen.getByText(/Due within 7 days or overdue \(1\)/)).toBeTruthy();
    expect(screen.getByText('Overdue')).toBeTruthy();
    fireEvent.click(within(row).getByText('Deposit'));
    expect(await screen.findByLabelText(/Into bank account/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Deposit date/), { target: { value: '2026-12-10' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Deposit' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ path: `/v1/cheques/received/${cheque.id}/deposit`, body: { bankAccountId: 'b-1', depositDate: '2026-12-10' }, company: 'c-1' });
    expect(sent[0]!.key).toBeTruthy();
    await waitFor(() => expect(changed).toHaveBeenCalled());
  });

  it('sends clear without a body and bounce, return and cancel with a reason', async () => {
    const sent: { path: string; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        sent.push({ path: new URL(String(input)).pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        return json(cheque);
      })
    );
    const api = createHttpSalesRepository('https://api.test').o2c!;
    await api.chequeAction('x', 'clear', undefined);
    await api.chequeAction('x', 'bounce', 'Refer to drawer');
    await api.createReceivedCheque({ customerId: 'c-1', drawerBank: 'B', chequeNumber: '1', amount: '1', chequeDate: '2026-12-20', receivedDate: '2026-12-17' });
    expect(sent).toEqual([
      { path: '/v1/cheques/received/x/clear', body: {} },
      { path: '/v1/cheques/received/x/bounce', body: { reason: 'Refer to drawer' } },
      { path: '/v1/cheques/received', body: { customerId: 'c-1', drawerBank: 'B', chequeNumber: '1', amount: '1', chequeDate: '2026-12-20', receivedDate: '2026-12-17' } }
    ]);
  });
});
