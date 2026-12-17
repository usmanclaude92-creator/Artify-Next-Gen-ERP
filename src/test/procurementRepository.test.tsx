// Procurement on the AFE API (plans T-17b to T-17g, defaults D-54, D-56 to D-88): the repository's http calls, the store in http mode (loading,
// error, company switch, no localStorage) and the demo-only screens refusing changes. Demo mode stays as it was.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createHttpProcurementRepository, getProcurementRepository, mockProcurementRepository, type P2PApi, type ProcurementRepository } from '@/src/modules/procurement/services/procurementRepository';
import { DEMO_READ_ONLY_MESSAGE, ProcurementProvider, useProcurement } from '@/src/modules/procurement/services/procurementStore';
import { ServerGoodsReceiptsView } from '@/src/modules/procurement/components/server/ServerGoodsReceiptsView';
import { ServerPurchaseOrdersView } from '@/src/modules/procurement/components/server/ServerPurchaseOrdersView';
import { ServerRequisitionsView } from '@/src/modules/procurement/components/server/ServerRequisitionsView';
import { ServerReturnsView } from '@/src/modules/procurement/components/server/ServerReturnsView';
import { ServerPayablesPanel } from '@/src/modules/procurement/components/server/ServerPayablesPanel';
import { ServerSupplierInvoicesView } from '@/src/modules/procurement/components/server/ServerSupplierInvoicesView';
import { BankReconciliationPanel } from '@/src/modules/procurement/components/server/ServerBankReconciliation';
import { PaymentRunsPanel } from '@/src/modules/procurement/components/server/ServerPaymentRuns';
import { BankEntriesPanel, CashPositionPanel, TransfersPanel } from '@/src/modules/procurement/components/server/ServerTreasury';
import { PettyCashPanel } from '@/src/modules/procurement/components/server/ServerPettyCash';
import { FacilitiesPanel } from '@/src/modules/procurement/components/server/ServerFacilities';
import { CashForecastPanel } from '@/src/modules/procurement/components/server/ServerCashForecast';
import { FeedbackHost } from '@/src/components/common/Feedback';
import { EMPTY_P2P_SNAPSHOT, type ApiGoodsReceipt, type ApiPurchaseOrder, type ApiPurchaseReturn, type ApiRequisition, type ApiSupplierInvoice, type ApiSupplierNote, type P2PSnapshot } from '@/src/modules/procurement/types/p2pApi';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const po = (number: string, over: Partial<ApiPurchaseOrder> = {}): ApiPurchaseOrder => ({
  id: `00000000-0000-4000-8000-${number.replace(/\D/g, '').padStart(12, '0')}`,
  number,
  supplierId: 's-1',
  supplierName: 'Sahil Office Supplies LLC (demo)',
  currency: 'OMR',
  orderDate: '2026-12-01',
  status: 'SUBMITTED',
  netTotal: '1000.000',
  vatTotal: '50.000',
  grossTotal: '1050.000',
  notes: '',
  approvalRequestId: null,
  approvedByLabel: null,
  issuedAt: null,
  createdByLabel: 'Aisha',
  lines: [],
  ...over
});

const snapshot = (over: Partial<P2PSnapshot> = {}): P2PSnapshot => ({
  ...EMPTY_P2P_SNAPSHOT,
  suppliers: [{ id: 's-1', code: 'SUP-0001', name: 'Sahil Office Supplies LLC (demo)', nameAr: null, vatNumber: null, crNumber: null, country: 'Oman', currency: 'OMR', paymentTermsDays: 30, status: 'ACTIVE' }],
  purchaseOrders: [po('PO-2026-0001')],
  reconciliation: {
    currency: 'OMR',
    payables: { accountCode: '2010', ledgerBalance: '5131050.000', postedBySubLedger: '1050.000', balanceBeforeSubLedger: '5130000.000', openItems: '1050.000', difference: '0.000', reconciled: true },
    goodsReceivedNotInvoiced: { accountCode: '2015', ledgerBalance: '0.000', receivedNotCleared: '0.000', difference: '0.000', reconciled: true }
  },
  ...over
});

/** A stand-in for the server: records the calls and answers from `data`. */
const fakeApi = (data: (companyId?: string) => P2PSnapshot, refuse?: string[]) => {
  const calls: string[] = [];
  const answer = async (name: string) => {
    calls.push(name);
    if (refuse) {
      const { HttpError } = await import('@/src/services/dataSource');
      throw new HttpError(403, 'forbidden', '/x', { errors: refuse.map(message => ({ message })) });
    }
    return {} as never;
  };
  const api = new Proxy({} as P2PApi, {
    get: (_t, prop: string) => {
      if (prop === 'load') return async (scope?: { companyId?: string }) => (calls.push(`load:${scope?.companyId ?? ''}`), data(scope?.companyId));
      if (prop === 'loadPayables') return async () => ({ openItems: [], reconciliation: null });
      return (...args: unknown[]) => answer(`${prop}:${String(args[0])}`);
    }
  });
  const repository: ProcurementRepository = { kind: 'http', p2p: api };
  return { repository, calls };
};

describe('procurement repository', () => {
  it('is demo data unless the API is configured', () => {
    expect(getProcurementRepository()).toBe(mockProcurementRepository);
    vi.stubEnv('VITE_DATA_SOURCE', 'http');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.test');
    expect(getProcurementRepository().kind).toBe('http');
  });

  it('loads every document list with the company header, and tolerates no Finance access', async () => {
    const seen: { url: string; company: string | null }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        seen.push({ url, company: new Headers(init?.headers).get('X-Company-Id') });
        if (url.includes('/v1/finance/')) return json({ code: 'forbidden' }, 403);
        if (url.endsWith('/v1/payables/reconciliation')) return json(snapshot().reconciliation);
        if (url.endsWith('/v1/procurement/purchase-orders')) return json({ data: [po('PO-2026-0001')] });
        return json({ data: [] });
      })
    );
    const data = await createHttpProcurementRepository('https://api.test').p2p!.load({ companyId: 'c-1' });
    expect(data.purchaseOrders.map(p => p.number)).toEqual(['PO-2026-0001']);
    expect(data.taxCodes).toEqual([]);
    expect(data.accounts).toEqual([]);
    expect(data.reconciliation?.payables.reconciled).toBe(true);
    expect(seen.every(s => s.company === 'c-1')).toBe(true);
    expect(seen.map(s => new URL(s.url).pathname).sort()).toEqual(
      ['/v1/finance/accounts', '/v1/finance/tax-codes', '/v1/payables/credit-notes', '/v1/payables/invoices', '/v1/payables/open-items', '/v1/payables/reconciliation', '/v1/procurement/goods-receipts', '/v1/procurement/purchase-orders', '/v1/procurement/requisitions', '/v1/procurement/returns', '/v1/suppliers'].sort()
    );
  });

  it('sends actions as idempotent POSTs with decimal strings and the reasons the API needs', async () => {
    const sent: { url: string; body: unknown; key: string | null; company: string | null }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        sent.push({ url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined, key: headers.get('Idempotency-Key'), company: headers.get('X-Company-Id') });
        return json(po('PO-2026-0001'), 201);
      })
    );
    const api = createHttpProcurementRepository('https://api.test').p2p!;
    const scope = { companyId: 'c-1' };
    await api.createPurchaseOrder({ supplierId: 's-1', orderDate: '2026-12-01', lines: [{ description: 'Paper', quantity: '100', uom: 'BOX', unitPrice: '10.000', taxCode: 'VAT-STD', accountCode: '6020' }] }, scope);
    await api.approvePurchaseOrder('p 1', '  ', scope);
    await api.rejectPurchaseOrder('p1', 'Over budget', scope);
    await api.reverseInvoice('i1', 'Duplicate', scope);
    await api.convertRequisition('r1', { supplierId: 's-1', orderDate: '2026-12-10', lines: [{ lineId: 'l1', taxCode: 'VAT-STD', unitPrice: '9.5' }] }, scope);
    expect(sent.map(s => s.url)).toEqual([
      'https://api.test/v1/procurement/purchase-orders',
      'https://api.test/v1/procurement/purchase-orders/p%201/approve',
      'https://api.test/v1/procurement/purchase-orders/p1/reject',
      'https://api.test/v1/payables/invoices/i1/reverse',
      'https://api.test/v1/procurement/requisitions/r1/convert'
    ]);
    expect(sent[0].body).toMatchObject({ lines: [{ quantity: '100', unitPrice: '10.000' }] });
    expect(sent[1].body).toEqual({});
    expect(sent[2].body).toEqual({ note: 'Over budget' });
    expect(sent[3].body).toEqual({ reason: 'Duplicate' });
    expect(sent[4].body).toEqual({ supplierId: 's-1', orderDate: '2026-12-10', lines: [{ lineId: 'l1', taxCode: 'VAT-STD', unitPrice: '9.5' }] });
    expect(new Set(sent.map(s => s.key)).size).toBe(5);
    expect(sent.every(s => s.company === 'c-1')).toBe(true);
  });
});

const Probe: React.FC = () => {
  const { dataSource, server, createRequisition, purchaseOrders } = useProcurement();
  return (
    <div>
      <p data-testid="probe">{`${dataSource}|${server?.status ?? 'none'}|${server?.data.purchaseOrders.map(p => p.number).join(',') ?? ''}|demo POs ${purchaseOrders.length > 0}`}</p>
      <button type="button" onClick={() => createRequisition({} as never)}>
        demo change
      </button>
    </div>
  );
};

describe('procurement store against the API', () => {
  beforeEach(() => localStorage.clear());

  it('loads from the server, keeps demo screens read-only and writes nothing to localStorage', async () => {
    const { repository, calls } = fakeApi(() => snapshot());
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    render(
      <>
        <FeedbackHost />
        <ProcurementProvider repository={repository} companyId="c-1">
          <Probe />
        </ProcurementProvider>
      </>
    );
    expect(screen.getByTestId('probe').textContent).toContain('http|loading');
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe('http|ready|PO-2026-0001|demo POs true'));
    expect(calls).toEqual(['load:c-1']);
    fireEvent.click(screen.getByText('demo change'));
    expect(await screen.findByText(DEMO_READ_ONLY_MESSAGE)).toBeTruthy();
    expect(setItem.mock.calls.filter(([key]) => String(key).startsWith('artify_erp_procurement'))).toEqual([]);
    setItem.mockRestore();
  });

  it('starts empty and reloads when the company changes, and shows a load error', async () => {
    const { repository, calls } = fakeApi(companyId => (companyId === 'c-2' ? snapshot({ purchaseOrders: [po('PO-2026-0101')] }) : snapshot()));
    const { rerender } = render(
      <ProcurementProvider repository={repository} companyId="c-1">
        <Probe />
      </ProcurementProvider>
    );
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toContain('PO-2026-0001'));
    rerender(
      <ProcurementProvider repository={repository} companyId="c-2">
        <Probe />
      </ProcurementProvider>
    );
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toContain('ready|PO-2026-0101|'));
    expect(calls).toEqual(['load:c-1', 'load:c-2']);

    const failing: ProcurementRepository = { kind: 'http', p2p: { ...({} as P2PApi), load: async () => Promise.reject(new Error('down')) } as P2PApi };
    render(
      <ProcurementProvider repository={failing}>
        <ServerPurchaseOrdersView />
      </ProcurementProvider>
    );
    expect(await screen.findByText('Procurement documents could not be loaded from the server.')).toBeTruthy();
  });

  it('keeps the demo data in demo mode', async () => {
    render(
      <ProcurementProvider repository={mockProcurementRepository}>
        <Probe />
      </ProcurementProvider>
    );
    expect(screen.getByTestId('probe').textContent).toBe('mock|none||demo POs true');
  });
});

describe('server screens', () => {
  it('approves a purchase order on the server and shows its refusal reasons', async () => {
    const { repository, calls } = fakeApi(() => snapshot());
    render(
      <ProcurementProvider repository={repository} companyId="c-1">
        <ServerPurchaseOrdersView />
      </ProcurementProvider>
    );
    await screen.findByText('PO-2026-0001');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    });
    await waitFor(() => expect(calls).toContain(`approvePurchaseOrder:${po('PO-2026-0001').id}`));
    expect(calls.filter(c => c.startsWith('load:'))).toHaveLength(2);

    const refused = fakeApi(() => snapshot(), ['You cannot approve a purchase order you created (segregation of duties).']);
    render(
      <>
        <FeedbackHost />
        <ProcurementProvider repository={refused.repository} companyId="c-1">
          <ServerPurchaseOrdersView />
        </ProcurementProvider>
      </>
    );
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(2));
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Approve' })[1]);
    });
    expect(await screen.findByText('You cannot approve a purchase order you created (segregation of duties).')).toBeTruthy();
  });

  it('shows the AP sub-ledger reconciliation under the supplier invoices', async () => {
    const { repository } = fakeApi(() => snapshot());
    render(
      <ProcurementProvider repository={repository} companyId="c-1">
        <ServerSupplierInvoicesView />
      </ProcurementProvider>
    );
    expect(await screen.findByText('AP sub-ledger (server)')).toBeTruthy();
    expect(screen.getAllByText('Reconciled')).toHaveLength(2);
    expect(screen.getByText('No supplier invoices yet.')).toBeTruthy();
  });
});

const requisition = (number: string, over: Partial<ApiRequisition> = {}): ApiRequisition => ({
  id: `10000000-0000-4000-8000-${number.replace(/\D/g, '').padStart(12, '0')}`,
  number,
  title: 'Printer paper for the finance office (demo)',
  neededBy: '2026-12-20',
  notes: '',
  status: 'APPROVED',
  currency: 'OMR',
  estimatedTotal: '1102.000',
  approvalRequestId: null,
  approvedByLabel: 'Zaid',
  poId: null,
  poNumber: null,
  poStatus: null,
  createdByLabel: 'Aisha',
  createdAt: '2026-12-01T08:00:00.000Z',
  lines: [
    { id: 'l-1', lineNo: 1, description: 'Printer paper, boxes', quantity: '100.000', uom: 'BOX', estimatedUnitPrice: '10.000000', estimatedAmount: '1000.000', accountCode: '6020', accountName: 'Office supplies', costCenter: 'CC-ADM' },
    { id: 'l-2', lineNo: 2, description: 'Toner cartridges', quantity: '4.000', uom: 'EA', estimatedUnitPrice: '25.500000', estimatedAmount: '102.000', accountCode: '6020', accountName: 'Office supplies', costCenter: null }
  ],
  ...over
});

describe('requisitions on the server (T-17c)', () => {
  it('lists requisitions with their order, and converts an approved one whole into a draft order', async () => {
    const converted: unknown[] = [];
    const { repository, calls } = fakeApi(() =>
      snapshot({ requisitions: [requisition('PR-2026-0002'), requisition('PR-2026-0001', { status: 'CONVERTED', poId: 'p-1', poNumber: 'PO-2026-0007', poStatus: 'DRAFT' })] })
    );
    const api = repository.p2p!;
    const spy: ProcurementRepository = {
      kind: 'http',
      p2p: new Proxy(api, { get: (t, prop: string) => (prop === 'convertRequisition' ? async (id: string, body: unknown) => (converted.push({ id, body }), {}) : (t as never)[prop]) })
    };
    render(
      <ProcurementProvider repository={spy} companyId="c-1">
        <ServerRequisitionsView />
      </ProcurementProvider>
    );
    expect(await screen.findByText('PR-2026-0002')).toBeTruthy();
    expect(screen.getByText('PO-2026-0007')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Convert to PO' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Convert to PO' }));
    fireEvent.change(screen.getByLabelText('Line 1 unit price'), { target: { value: '9.5' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create draft order' }));
    });
    await waitFor(() => expect(converted).toHaveLength(1));
    expect(converted[0]).toMatchObject({
      id: requisition('PR-2026-0002').id,
      body: { supplierId: 's-1', lines: [{ lineId: 'l-1', taxCode: 'VAT-STD', unitPrice: '9.5' }, { lineId: 'l-2', taxCode: 'VAT-STD', unitPrice: '25.5' }] }
    });
    expect(calls.filter(c => c.startsWith('load:'))).toHaveLength(2);
  });

  it('checks a new requisition before sending it', async () => {
    const { repository, calls } = fakeApi(() => snapshot());
    render(
      <ProcurementProvider repository={repository} companyId="c-1">
        <ServerRequisitionsView />
      </ProcurementProvider>
    );
    expect(await screen.findByText('No requisitions yet.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'New requisition' }));
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: 'ab' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    });
    expect(screen.getByText('Enter a title of at least 3 characters.')).toBeTruthy();
    expect(screen.getByText('Line 1: choose an expense or asset account.')).toBeTruthy();
    expect(calls.some(c => c.startsWith('createRequisition'))).toBe(false);
  });
});

const invoice: ApiSupplierInvoice = {
  id: 'i-1',
  number: 'PINV-2026-0001',
  supplierId: 's-1',
  supplierName: 'Sahil Office Supplies LLC (demo)',
  poId: 'p-1',
  poNumber: 'PO-2026-0001',
  supplierInvoiceNo: 'SI-1',
  invoiceDate: '2026-12-08',
  postingDate: '2026-12-08',
  dueDate: '2027-01-07',
  currency: 'OMR',
  statedNet: '1000.000',
  statedVat: '50.000',
  statedGross: '1050.000',
  status: 'POSTED',
  onHold: false,
  matchOutcome: 'MATCHED',
  overrideRequestId: null,
  overrideStatus: null,
  journalId: 'j-1',
  reversalJournalId: null,
  createdByLabel: 'Salim',
  postedByLabel: 'Salim',
  lines: [{ id: 'il-1', lineNo: 1, poLineId: 'pl-1', description: 'Printer paper, boxes', quantity: '100.000', unitPrice: '10.000000', taxCode: 'VAT-STD', vatRate: '5.0000', netAmount: '1000.000', vatAmount: '50.000', clearing: '1000.000' }]
};
const purchaseReturn: ApiPurchaseReturn = {
  id: 'r-1',
  number: 'PRET-2026-0001',
  poId: 'p-1',
  poNumber: 'PO-2026-0001',
  receiptId: 'g-1',
  receiptNumber: 'GRN-2026-0001',
  returnDate: '2026-12-10',
  reason: 'Damaged boxes',
  status: 'POSTED',
  journalId: 'j-2',
  reversalJournalId: null,
  createdByLabel: 'Khalid',
  postedByLabel: 'Khalid',
  value: '200.000',
  lines: [{ id: 'rl-1', lineNo: 1, receiptLineId: 'gl-1', poLineId: 'pl-1', poLineNo: 1, description: 'Printer paper, boxes', unitPrice: '10.000000', quantity: '20.000', value: '200.000' }]
};
const creditNote: ApiSupplierNote = {
  id: 'n-1',
  number: 'PCN-2026-0001',
  kind: 'CREDIT_NOTE',
  supplierId: 's-1',
  supplierName: 'Sahil Office Supplies LLC (demo)',
  invoiceId: 'i-1',
  invoiceNumber: 'PINV-2026-0001',
  supplierInvoiceNo: 'SI-1',
  poId: 'p-1',
  poNumber: 'PO-2026-0001',
  supplierDocumentNo: 'CN-77',
  documentDate: '2026-12-12',
  postingDate: '2026-12-12',
  currency: 'OMR',
  reason: 'Credit for the damaged boxes',
  statedNet: '200.000',
  statedVat: '10.000',
  statedGross: '210.000',
  status: 'DRAFT',
  journalId: null,
  reversalJournalId: null,
  createdByLabel: 'Salim',
  postedByLabel: null,
  lines: []
};

describe('returns, credit notes and debit notes on the server (T-17d)', () => {
  it('lists returns and notes with the actions their status allows', async () => {
    const { repository, calls } = fakeApi(() => snapshot({ invoices: [invoice], returns: [purchaseReturn], notes: [creditNote] }));
    render(
      <ProcurementProvider repository={repository} companyId="c-1">
        <ServerReturnsView />
      </ProcurementProvider>
    );
    expect(await screen.findByText('PRET-2026-0001')).toBeTruthy();
    expect(screen.getByText('PCN-2026-0001')).toBeTruthy();
    expect(screen.getByText('CN-77')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reverse' })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    });
    await waitFor(() => expect(calls).toContain('postNote:n-1'));
  });

  it('raises a debit note: a quantity proposes its net at the invoice price, and the server computes the VAT', async () => {
    const created: unknown[] = [];
    const { repository } = fakeApi(() => snapshot({ invoices: [invoice] }));
    const spy: ProcurementRepository = {
      kind: 'http',
      p2p: new Proxy(repository.p2p!, { get: (t, prop: string) => (prop === 'createNote' ? async (body: unknown) => (created.push(body), {}) : (t as never)[prop]) })
    };
    render(
      <ProcurementProvider repository={spy} companyId="c-1">
        <ServerReturnsView />
      </ProcurementProvider>
    );
    expect(await screen.findByText('No credit or debit notes yet.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'New credit or debit note' }));
    // A credit note needs the supplier's number and printed figures.
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: 'Short delivery' } });
    fireEvent.change(screen.getByLabelText('Line 1 quantity credited'), { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText(/^Supplier credit note no/), { target: { value: '  ' } });
    for (const label of [/^Net \(as printed/, /^VAT \(as printed/, /^Gross \(as printed/]) fireEvent.change(screen.getByLabelText(label), { target: { value: 'x' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    });
    expect(screen.getByText("Enter the supplier's credit note number.")).toBeTruthy();
    expect(screen.getByText("Enter the credit note's net, VAT and gross as printed.")).toBeTruthy();
    expect(created).toHaveLength(0);
    fireEvent.change(screen.getByLabelText(/^Kind/), { target: { value: 'DEBIT_NOTE' } });
    expect((screen.getByLabelText('Line 1 net amount credited') as HTMLInputElement).value).toBe('200.000');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    });
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toEqual({ kind: 'DEBIT_NOTE', invoiceId: 'i-1', documentDate: expect.any(String), reason: 'Short delivery', lines: [{ invoiceLineId: 'il-1', quantity: '20', netAmount: '200.000' }] });
  });
});

describe('service lines, inspection and closing on the server (T-17e)', () => {
  const spyOn = (repository: ProcurementRepository, name: string, sink: unknown[][]): ProcurementRepository => ({
    kind: 'http',
    p2p: new Proxy(repository.p2p!, { get: (t, prop: string) => (prop === name ? async (...args: unknown[]) => (sink.push(args), {}) : (t as never)[prop]) })
  });

  it('inspects a pending receipt line: the rejected part is checked against the delivery and the rest is accepted', async () => {
    const receipt: ApiGoodsReceipt = {
      id: 'r-1',
      number: 'GRN-2026-0007',
      poId: 'p-1',
      poNumber: 'PO-2026-0009',
      receiptDate: '2026-12-05',
      deliveryNote: 'DN-1',
      status: 'DRAFT',
      journalId: null,
      reversalJournalId: null,
      createdByLabel: 'Khalid',
      postedByLabel: null,
      lines: [
        { id: 'rl-1', lineNo: 1, poLineId: 'pl-1', poLineNo: 1, description: 'Printer paper, boxes', lineType: 'GOODS', quantityAccepted: '50.000', quantityRejected: '0.000', value: '0.000', inspection: 'PENDING', inspectionNote: '', inspectedByLabel: null, inspectedAt: null },
        { id: 'rl-2', lineNo: 2, poLineId: 'pl-2', poLineNo: 2, description: 'Installation, days', lineType: 'SERVICE', quantityAccepted: '2.000', quantityRejected: '0.000', value: '0.000', inspection: 'NOT_REQUIRED', inspectionNote: '', inspectedByLabel: null, inspectedAt: null }
      ]
    };
    const sent: unknown[][] = [];
    const { repository } = fakeApi(() => snapshot({ receipts: [receipt] }));
    render(
      <ProcurementProvider repository={spyOn(repository, 'inspectReceipt', sent)} companyId="c-1">
        <ServerGoodsReceiptsView />
      </ProcurementProvider>
    );
    expect(await screen.findByText('Pending inspection')).toBeTruthy();
    expect(screen.getByText(/Installation, days \(service confirmed\)/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Inspect' }));
    fireEvent.change(screen.getByLabelText('Line 1 quantity rejected'), { target: { value: '60' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Record inspection' }));
    });
    expect(screen.getByText(/the rejected quantity must be between 0 and the 50 delivered/)).toBeTruthy();
    expect(sent).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('Line 1 quantity rejected'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('Line 1 inspection note'), { target: { value: '5 boxes crushed' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Record inspection' }));
    });
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]![0]).toBe('r-1');
    expect(sent[0]![1]).toEqual({ lines: [{ lineId: 'rl-1', quantityAccepted: '45', quantityRejected: '5', note: '5 boxes crushed' }] });
  });

  it('sends service and inspection flags with a new order, closes an issued one with a reason and shows what was short-closed', async () => {
    const created: unknown[][] = [];
    const issued = po('PO-2026-0002', { status: 'ISSUED' });
    const closed = po('PO-2026-0003', {
      status: 'CLOSED',
      closedAt: '2026-12-14T10:00:00.000Z',
      closedByLabel: 'Aisha',
      closeReason: 'Supplier cannot deliver the rest',
      lines: [{ id: 'pl-9', lineNo: 1, description: 'Printer paper, boxes', quantity: '10.000', uom: 'BOX', unitPrice: '10', netAmount: '100.000', taxCode: 'VAT-STD', vatRate: '5', vatAmount: '5.000', accountCode: '6020', costCenter: null, profitCenter: null, receivedQty: '6.000', receivedValue: '60.000', invoicedQty: '6.000', clearedValue: '60.000', lineType: 'GOODS', inspectionRequired: false }]
    });
    const { repository, calls } = fakeApi(() => snapshot({ purchaseOrders: [issued, closed] }));
    render(
      <ProcurementProvider repository={spyOn(repository, 'createPurchaseOrder', created)} companyId="c-1">
        <ServerPurchaseOrdersView />
      </ProcurementProvider>
    );
    await screen.findByText('PO-2026-0002');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.change(screen.getByLabelText(/^Why is it closed/), { target: { value: 'Supplier cannot deliver the rest' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Close order' }));
    });
    await waitFor(() => expect(calls).toContain(`closePurchaseOrder:${issued.id}`));

    fireEvent.click(screen.getByRole('button', { name: 'PO-2026-0003' }));
    expect(screen.getByText('Short-closed')).toBeTruthy();
    expect(screen.getByText(/closed 2026-12-14 by Aisha: Supplier cannot deliver the rest/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'New purchase order' }));
    fireEvent.change(screen.getByLabelText('Line 1 type'), { target: { value: 'SERVICE' } });
    expect((screen.getByLabelText('Line 1 needs inspection') as HTMLInputElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Line 1 type'), { target: { value: 'GOODS' } });
    fireEvent.click(screen.getByLabelText('Line 1 needs inspection'));
    fireEvent.change(screen.getByLabelText('Line 1 description'), { target: { value: 'Printer paper, boxes' } });
    fireEvent.change(screen.getByLabelText('Line 1 unit price'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Line 1 account'), { target: { value: '6020' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Save/ }));
    });
    await waitFor(() => expect(created).toHaveLength(1));
    expect((created[0]![0] as { lines: unknown[] }).lines[0]).toMatchObject({ lineType: 'GOODS', inspectionRequired: true });
  });
});

describe('purchases in a foreign currency on the server (T-17f)', () => {
  const usdLine = { id: 'pl-u1', lineNo: 1, description: 'Cloud licences, seats', quantity: '100.000', uom: 'EA', unitPrice: '2.500000', netAmount: '250.000', taxCode: 'VAT-STD', vatRate: '5.0000', vatAmount: '12.500', accountCode: '6040', costCenter: null, profitCenter: null, receivedQty: '60.000', receivedValue: '150.000', invoicedQty: '0.000', clearedValue: '0.000', receivedBase: '57.675', clearedBase: '0.000', lineType: 'GOODS' as const, inspectionRequired: false };
  const usdOrder = po('PO-2026-0011', { supplierId: 's-4', supplierName: 'Gulf Cloud Software FZE (demo)', currency: 'USD', status: 'ISSUED', netTotal: '250.000', vatTotal: '12.500', grossTotal: '262.500', exchangeRate: '0.38450000', baseGrossTotal: '100.931', lines: [usdLine] });
  const usdSnapshot = () =>
    snapshot({
      suppliers: [...snapshot().suppliers, { id: 's-4', code: 'SUP-0004', name: 'Gulf Cloud Software FZE (demo)', nameAr: null, vatNumber: null, crNumber: 'CR-DEMO-0004', country: 'United Arab Emirates', currency: 'USD', paymentTermsDays: 30, status: 'ACTIVE' }],
      purchaseOrders: [usdOrder],
      openItems: [{ id: 'oi-1', documentType: 'INVOICE', invoiceId: 'i-1', invoiceNumber: 'PINV-2026-0003', supplierInvoiceNo: 'US-1', creditNoteId: null, documentNumber: 'PINV-2026-0003', supplierId: 's-4', supplierName: 'Gulf Cloud Software FZE (demo)', documentDate: '2026-11-20', dueDate: '2026-12-20', currency: 'USD', amount: '262.500', baseAmount: '101.063', status: 'OPEN', onHold: false }],
      reconciliation: {
        currency: 'OMR',
        payables: {
          accountCode: '2010',
          accountCodes: ['2010', '2012'],
          ledgerBalance: '5130101.063',
          postedBySubLedger: '101.063',
          balanceBeforeSubLedger: '5130000.000',
          openItems: '101.063',
          difference: '0.000',
          reconciled: true,
          byCurrency: [{ accountCode: '2012', currency: 'USD', postedBySubLedger: '262.50', openItems: '262.50', postedBySubLedgerBase: '101.063', openItemsBase: '101.063', ledgerBalanceBase: '101.325', difference: '0.00', reconciled: true }]
        },
        goodsReceivedNotInvoiced: { accountCode: '2015', ledgerBalance: '57.675', receivedNotCleared: '57.675', difference: '0.000', reconciled: true }
      }
    });

  it('shows a USD order with its OMR equivalent, and what is still on GR/IR in OMR', async () => {
    const { repository } = fakeApi(usdSnapshot);
    render(
      <ProcurementProvider repository={repository} companyId="c-1">
        <ServerPurchaseOrdersView />
      </ProcurementProvider>
    );
    expect(await screen.findByText('USD 262.50')).toBeTruthy();
    expect(screen.getByText(/≈ OMR 100.931 at 0.3845/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'PO-2026-0011' }));
    expect(screen.getByText(/In USD at 0.3845 on 2026-12-01: approved for OMR 100.931/)).toBeTruthy();
    expect(screen.getByText(/OMR 57.675 not yet invoiced/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'New purchase order' }));
    fireEvent.change(screen.getByLabelText(/^Supplier/), { target: { value: 's-4' } });
    expect(screen.getByText(/This supplier invoices in USD/)).toBeTruthy();
  });

  it('enters a USD invoice with 2 decimals, and reconciles AP per currency with items added up in OMR', async () => {
    const created: unknown[][] = [];
    const { repository } = fakeApi(usdSnapshot);
    const spied: ProcurementRepository = { kind: 'http', p2p: new Proxy(repository.p2p!, { get: (t, prop: string) => (prop === 'createInvoice' ? async (...args: unknown[]) => (created.push(args), {}) : (t as never)[prop]) }) };
    render(
      <ProcurementProvider repository={spied} companyId="c-1">
        <ServerSupplierInvoicesView />
      </ProcurementProvider>
    );
    expect(await screen.findByText('Accounts payable in USD')).toBeTruthy();
    expect(screen.getAllByText('Reconciled')).toHaveLength(3);
    expect(screen.getByText('≈ OMR 101.063')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Register invoice' }));
    expect((screen.getByLabelText(/^Stated net/) as HTMLInputElement).value).toBe('150.00');
    expect((screen.getByLabelText(/^Stated gross/) as HTMLInputElement).value).toBe('157.50');
    fireEvent.change(screen.getByLabelText(/^Supplier invoice number/), { target: { value: 'US-2' } });
    fireEvent.change(screen.getByLabelText(/^Stated net/), { target: { value: '150.001' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    });
    expect(screen.getByText(/Enter the stated net amount in USD with at most 2 decimals/)).toBeTruthy();
    expect(created).toHaveLength(0);
    fireEvent.change(screen.getByLabelText(/^Stated net/), { target: { value: '150.00' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    });
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]![0]).toMatchObject({ statedNet: '150.00', statedVat: '7.50', statedGross: '157.50' });
  });
});

describe('AP aging and the payment proposal on the server (T-17g)', () => {
  const zero = { CURRENT: '0.000', DAYS_1_30: '0.000', DAYS_31_60: '0.000', DAYS_61_90: '0.000', OVER_90: '0.000' };
  const item = (over: Record<string, unknown>) => ({ id: `i-${String(over.documentNumber)}`, documentType: 'INVOICE', invoiceNumber: 'PINV-2026-0001', supplierId: 's-1', supplierName: 'Sahil Office Supplies LLC (demo)', currency: 'OMR', onHold: false, ...over });
  const aging = {
    currency: 'OMR',
    asOf: '2026-12-15',
    rows: [
      { supplierId: 's-1', supplierName: 'Sahil Office Supplies LLC (demo)', currency: 'OMR', buckets: { ...zero, CURRENT: '630.000', DAYS_61_90: '315.000' }, total: '945.000', baseBuckets: { ...zero, CURRENT: '630.000', DAYS_61_90: '315.000' }, baseTotal: '945.000' },
      { supplierId: 's-4', supplierName: 'Gulf Cloud Software FZE (demo)', currency: 'USD', buckets: { CURRENT: '262.50', DAYS_1_30: '0.00', DAYS_31_60: '0.00', DAYS_61_90: '0.00', OVER_90: '0.00' }, total: '262.50', baseBuckets: { ...zero, CURRENT: '100.931' }, baseTotal: '100.931' }
    ],
    baseBuckets: { ...zero, CURRENT: '730.931', DAYS_61_90: '315.000' },
    baseTotal: '1045.931'
  };
  const proposal = (payBy: string) => ({
    currency: 'OMR',
    payBy,
    groups: [
      {
        supplierId: 's-1',
        supplierName: 'Sahil Office Supplies LLC (demo)',
        currency: 'OMR',
        items: [item({ documentNumber: 'PINV-2026-0001', dueDate: '2026-10-10', amount: '420.000', baseAmount: '420.000' }), item({ documentType: 'CREDIT_NOTE', documentNumber: 'SCN-2026-0001', dueDate: '2026-12-05', amount: '-105.000', baseAmount: '-105.000' })],
        amount: '315.000',
        baseAmount: '315.000',
        proposed: true,
        exclusion: null
      },
      { supplierId: 's-2', supplierName: 'Wadi Facilities Services LLC (demo)', currency: 'OMR', items: [], amount: '-5.000', baseAmount: '-5.000', proposed: false, exclusion: 'CREDIT_EXCEEDS_DUE' }
    ],
    held: [item({ documentNumber: 'PINV-2026-0002', dueDate: '2026-12-31', amount: '630.000', baseAmount: '630.000', onHold: true })],
    totals: [{ currency: 'OMR', amount: '315.000', baseAmount: '315.000' }],
    baseTotal: '315.000'
  });

  it('shows the aging by supplier and currency and the read-only proposal, for the active company', async () => {
    vi.stubEnv('VITE_DATA_SOURCE', 'http');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.test');
    const seen: { url: URL; company: string | null }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        seen.push({ url, company: new Headers(init?.headers).get('X-Company-Id') });
        if (init?.method && init.method !== 'GET') return json({ code: 'unexpected' }, 500);
        if (url.pathname === '/v1/payables/reconciliation') return json(snapshot().reconciliation);
        if (url.pathname === '/v1/payables/aging') return json(aging);
        if (url.pathname === '/v1/payables/payment-proposal') return json(proposal(url.searchParams.get('payBy')!));
        return json({ data: [] });
      })
    );
    render(<ServerPayablesPanel companyId="c-1" />);
    expect(await screen.findByText('AP aging (server)')).toBeTruthy();
    expect(await screen.findByText('All suppliers, in OMR')).toBeTruthy();
    expect(screen.getByText('OMR 1,045.931')).toBeTruthy();
    expect(screen.getByText('≈ OMR 100.931')).toBeTruthy();
    expect(await screen.findByText(/Propose OMR 315.000/)).toBeTruthy();
    expect(screen.getByText(/Not proposed: credits of OMR -5.000 exceed what is due/)).toBeTruthy();
    expect(screen.getByText(/PINV-2026-0002 \(Sahil Office Supplies LLC \(demo\), OMR 630.000, due 2026-12-31\)/)).toBeTruthy();
    expect(screen.getByText('Credit note')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Due by'), { target: { value: '2027-01-31' } });
    await waitFor(() => expect(seen.some(s => s.url.searchParams.get('payBy') === '2027-01-31')).toBe(true));
    fireEvent.change(screen.getByLabelText('As of'), { target: { value: '2027-01-20' } });
    await waitFor(() => expect(seen.some(s => s.url.searchParams.get('asOf') === '2027-01-20')).toBe(true));
    expect(seen.every(s => s.company === 'c-1')).toBe(true);
    // T-19a: payments are entered from a bank account; with none set up the button stays disabled.
    expect((await screen.findByRole('button', { name: 'Pay a supplier' })).hasAttribute('disabled')).toBe(true);
  });

  it('says so when the server cannot give the proposal', async () => {
    vi.stubEnv('VITE_DATA_SOURCE', 'http');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.test');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        if (url.pathname === '/v1/payables/reconciliation') return json(snapshot().reconciliation);
        if (url.pathname === '/v1/payables/payment-proposal') return json({ code: 'forbidden' }, 403);
        if (url.pathname === '/v1/payables/aging') return json({ ...aging, rows: [] });
        return json({ data: [] });
      })
    );
    render(<ServerPayablesPanel companyId="c-1" />);
    expect(await screen.findByText('The payment proposal could not be loaded from the server.')).toBeTruthy();
    expect((await screen.findAllByText('No open items.', { selector: 'td[colspan="8"]' })).length).toBeGreaterThan(0);
  });
});

describe('bank accounts and supplier payments on the server (T-19a)', () => {
  const account = { id: 'b-1', code: 'BA-OPER', name: 'Operating current account (demo)', bankName: 'Muscat Demo Bank SAOG (demo)', accountNumberMasked: '••••••••1011', ibanMasked: '', currency: 'OMR', glAccountCode: '1011', glAccountName: 'Operating', status: 'ACTIVE', signatories: [{ id: 's-1', userId: 'u-1', userName: 'Nasser Al-Harthy', signingLimit: '5000000.000', validFrom: '2026-01-01', validTo: null, isActive: true }] };
  const payment = (over: Record<string, unknown>) => ({ id: 'p-1', number: null, supplierId: 's-1', supplierName: 'Sahil Office Supplies LLC (demo)', bankAccountId: 'b-1', bankAccountCode: 'BA-OPER', bankGlAccountCode: '1011', paymentDate: '2026-12-10', currency: 'OMR', amount: '945.000', reference: '', status: 'APPROVED', journalNumber: null, reversalJournalNumber: null, createdByLabel: 'Maryam Al-Kindi <m@demo>', approvedByLabel: 'Zaid Al-Habsi <z@demo>', postedByLabel: null, lines: [{ id: 'l-1', openItemId: 'i-1', documentType: 'INVOICE', documentNumber: 'PINV-2026-0001', dueDate: '2027-01-01', amount: '945.000', releasedAt: null }], ...over });

  it('shows masked bank accounts and payments, and releases an approved payment on the server', async () => {
    vi.stubEnv('VITE_DATA_SOURCE', 'http');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.test');
    const posts: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        if (init?.method === 'POST') {
          posts.push(url.pathname);
          expect(new Headers(init.headers).get('Idempotency-Key')).toBeTruthy();
          return json(payment({ status: 'POSTED', number: 'PAY-2026-0001', journalNumber: 'JV-2026-0100', postedByLabel: 'Nasser Al-Harthy <n@demo>' }));
        }
        if (url.pathname === '/v1/payables/reconciliation') return json(snapshot().reconciliation);
        if (url.pathname === '/v1/bank-accounts') return json({ data: [account] });
        if (url.pathname === '/v1/payables/payments') return json({ data: [payment({})] });
        const zero = { CURRENT: '0.000', DAYS_1_30: '0.000', DAYS_31_60: '0.000', DAYS_61_90: '0.000', OVER_90: '0.000' };
        if (url.pathname === '/v1/payables/aging') return json({ currency: 'OMR', asOf: '2026-12-15', rows: [], baseBuckets: zero, baseTotal: '0.000' });
        if (url.pathname === '/v1/payables/payment-proposal') return json({ currency: 'OMR', payBy: '2026-12-15', groups: [], held: [], totals: [], baseTotal: '0.000' });
        if (url.pathname === '/v1/payables/open-items')
          return json({ data: [{ id: 'i-1', documentType: 'INVOICE', invoiceId: 'v-1', invoiceNumber: 'PINV-2026-0001', supplierInvoiceNo: 'S-1', creditNoteId: null, documentNumber: 'PINV-2026-0001', supplierId: 's-1', supplierName: 'Sahil Office Supplies LLC (demo)', documentDate: '2026-12-02', dueDate: '2027-01-01', currency: 'OMR', amount: '1050.000', baseAmount: '1050.000', settledAmount: '300.000', outstanding: '750.000', status: 'OPEN', onHold: false }] });
        return json({ data: [] });
      })
    );
    render(
      <>
        <FeedbackHost />
        <ServerPayablesPanel companyId="c-1" />
      </>
    );
    expect(await screen.findByText('Supplier payments (server)')).toBeTruthy();
    expect(screen.getByText(/••••••••1011/)).toBeTruthy();
    expect(screen.getByText(/Nasser Al-Harthy \(up to OMR 5,000,000.000\)/)).toBeTruthy();
    expect(screen.getByText('paid OMR 300.000')).toBeTruthy();
    expect(screen.getByText('Approved: Zaid Al-Habsi')).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Release' }));
    });
    await waitFor(() => expect(posts).toEqual(['/v1/payables/payments/p-1/post']));
    expect(await screen.findByText('PAY-2026-0001 is posted')).toBeTruthy();
  });
});

describe('bank statements and reconciliation on the server (T-19b)', () => {
  const account = { id: 'b-1', code: 'BA-OPER', name: 'Operating current account (demo)', bankName: 'Muscat Demo Bank SAOG (demo)', accountNumberMasked: '••••••••1011', ibanMasked: '', currency: 'OMR', glAccountCode: '1011', glAccountName: 'Operating', status: 'ACTIVE', signatories: [] };
  const rec = { id: 'r-1', bankAccountId: 'b-1', statementId: 'st-1', statementDate: '2026-12-15', bookBalance: '5129345.000', bankBalance: '5129972.500', bankOnlyTotal: '-2.500', bookOnlyTotal: '-630.000', difference: '0.000', status: 'SUBMITTED', preparedBy: 'u-2', preparedByLabel: 'Zaid Al-Habsi <z@demo>', submittedAt: '2026-12-16T08:00:00Z', signedByLabel: null, signedAt: null };
  const statement = { id: 'st-1', bankAccountId: 'b-1', statementNo: '00012/001', fromDate: '2026-12-01', statementDate: '2026-12-15', currency: 'OMR', openingBalance: '5130000.000', closingBalance: '5129972.500', format: 'MT940', lineCount: 2, importedByLabel: 'Zaid Al-Habsi <z@demo>', importedAt: '2026-12-16T08:00:00Z', reconciliation: rec };

  it('lists statements, shows matches and reconciling items, and signs off on the server', async () => {
    vi.stubEnv('VITE_DATA_SOURCE', 'http');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.test');
    const posts: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        if (init?.method === 'POST') {
          posts.push(url.pathname);
          expect(new Headers(init.headers).get('Idempotency-Key')).toBeTruthy();
          return json({ ...rec, status: 'SIGNED', signedByLabel: 'Nasser Al-Harthy <n@demo>' });
        }
        if (url.pathname === '/v1/bank-accounts') return json({ data: [account] });
        if (url.pathname === '/v1/bank-statements') return json({ data: [statement] });
        if (url.pathname === '/v1/bank-statements/st-1')
          return json({ ...statement, lines: [
            { id: 'l-1', lineNo: 1, bookingDate: '2026-12-10', valueDate: '2026-12-10', amount: '-1050.000', reference: 'PAY-2026-0001 BK1', counterparty: '', description: 'Transfer', matchId: 'm-1', matchRule: 'R1' },
            { id: 'l-2', lineNo: 2, bookingDate: '2026-12-15', valueDate: '2026-12-15', amount: '-2.500', reference: '', counterparty: '', description: 'Account maintenance charge', matchId: null, matchRule: null }
          ] });
        if (url.pathname === '/v1/bank-accounts/b-1/unmatched')
          return json({ cutoff: '2026-12-01', statementLines: [], bookLines: [{ id: 'j-1', date: '2026-12-14', amount: '-630.000', journalId: 'jv-1', journalNumber: 'JV-2026-0050', voucherType: 'PAYMENT', reference: 'PAY-2026-0002', narration: 'Supplier payment' }] });
        return json({ data: [] });
      })
    );
    render(
      <>
        <FeedbackHost />
        <BankReconciliationPanel companyId="c-1" />
      </>
    );
    expect(await screen.findByText('Bank statements and reconciliation (server)')).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    });
    expect(await screen.findByText('R1 · document number')).toBeTruthy();
    expect(screen.getByText('Not matched')).toBeTruthy();
    expect(screen.getByText('PAY-2026-0002')).toBeTruthy();
    expect(screen.getByText('Prepared: Zaid Al-Habsi')).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sign off' }));
    });
    await waitFor(() => expect(posts).toEqual(['/v1/bank-reconciliations/r-1/sign-off']));
    expect(await screen.findByText('Reconciliation signed off')).toBeTruthy();
  });
});

describe('payment runs, supplier bank details and cheques on the server (T-19c)', () => {
  const account = { id: 'b-1', code: 'BA-OPER', name: 'Operating current account (demo)', bankName: 'Muscat Demo Bank SAOG (demo)', accountNumberMasked: '••••••••1011', ibanMasked: '', currency: 'OMR', glAccountCode: '1011', glAccountName: 'Operating', status: 'ACTIVE', signatories: [] };
  const run = (over: Record<string, unknown>) => ({
    id: 'r-1',
    number: 'PRUN-2026-0001',
    bankAccountId: 'b-1',
    bankAccountCode: 'BA-OPER',
    bankAccountName: 'Operating',
    paymentDate: '2026-12-16',
    payBy: '2026-12-31',
    method: 'TRANSFER',
    currency: 'OMR',
    status: 'RELEASED',
    total: '1680.000',
    paymentCount: 2,
    createdBy: 'u-1',
    createdByLabel: 'Maryam Al-Kindi <m@demo>',
    approvedByLabel: 'Zaid Al-Habsi <z@demo>',
    approvedTotal: '1680.000',
    releasedByLabel: 'Nasser Al-Harthy <n@demo>',
    releasedAt: '2026-12-16T10:00:00.000Z',
    cancelReason: null,
    createdAt: '2026-12-16T09:00:00.000Z',
    payments: [{ id: 'p-1', number: 'PAY-2026-0001', supplierId: 's-1', supplierName: 'Sahil Office Supplies LLC (demo)', supplierCode: 'SUP-0001', amount: '1050.000', status: 'POSTED', method: 'TRANSFER', supplierBankAccount: { bankName: 'Demo Bank', beneficiaryName: 'Sahil', accountMasked: '•••••••••••••••••••1001', verified: true }, chequeNumber: null, lineCount: 1 }],
    files: [],
    ...over
  });
  const bank = { id: 'sb-1', supplierId: 's-2', bankName: 'Demo Bank', swiftCode: 'DEMOOMRX', accountNumberMasked: '', ibanMasked: '•••••••••••••••••••1002', currency: 'OMR', beneficiaryName: 'Gulf Steel (demo)', isActive: true, verified: false, createdByLabel: 'Maryam', updatedBy: 'u-1', updatedByLabel: 'Maryam Al-Kindi <m@demo>', updatedAt: '2026-12-16T09:00:00.000Z', verifiedByLabel: null, verifiedAt: null };

  it('lists runs with masked payees, builds a pain.001 file for download, verifies bank details and shows the cheque register', async () => {
    vi.stubEnv('VITE_DATA_SOURCE', 'http');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.test');
    const posts: { path: string; body: unknown; key: string | null }[] = [];
    const created = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        expect(new Headers(init?.headers).get('X-Company-Id')).toBe('c-1');
        if (init?.method === 'POST') {
          posts.push({ path: url.pathname, body: JSON.parse(String(init.body)), key: new Headers(init.headers).get('Idempotency-Key') });
          if (url.pathname.endsWith('/file')) return json({ fileName: 'PRUN-2026-0001-1.xml', mediaType: 'application/xml', content: '<Document/>', fileHash: 'ab'.repeat(32), duplicate: false });
          return json({ ...bank, verified: true, verifiedByLabel: 'Zaid Al-Habsi <z@demo>' });
        }
        if (url.pathname === '/v1/payables/payment-runs') return json({ data: [run({}), run({ id: 'r-2', number: 'PRUN-2026-0002', status: 'SUBMITTED', approvedByLabel: null, releasedByLabel: null, method: 'CHEQUE' })] });
        if (url.pathname === '/v1/bank-accounts') return json({ data: [account] });
        if (url.pathname === '/v1/supplier-bank-accounts') return json({ data: [bank] });
        if (url.pathname === '/v1/suppliers') return json({ data: [{ id: 's-2', code: 'SUP-0002', name: 'Gulf Steel Trading (demo)', currency: 'OMR' }] });
        if (url.pathname === '/v1/bank-accounts/b-1/cheque-books') return json({ data: [{ id: 'cb-1', bankAccountId: 'b-1', firstNumber: '001001', lastNumber: '001003', nextNumber: '001003', leavesLeft: 1, status: 'ACTIVE', createdByLabel: 'x' }] });
        if (url.pathname === '/v1/cheques') {
          expect(url.searchParams.get('bankAccountId')).toBe('b-1');
          return json({ data: [{ id: 'q-1', bankAccountId: 'b-1', number: '001002', paymentNumber: 'PAY-2026-0002', payee: 'Gulf Steel Trading (demo)', amount: '630.000', date: '2026-12-16', status: 'ISSUED', presented: true, voidReason: null }] });
        }
        return json({ data: [] });
      })
    );
    render(
      <>
        <FeedbackHost />
        <PaymentRunsPanel companyId="c-1" onChanged={() => undefined} />
      </>
    );
    expect(await screen.findByText('PRUN-2026-0001')).toBeTruthy();
    expect(screen.getByText('Released: Nasser Al-Harthy')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(await screen.findByText('Presented (matched on a statement)')).toBeTruthy();
    expect(screen.getByText(/1 left/)).toBeTruthy();
    expect(screen.getByText(/Not yet \(changed by Maryam Al-Kindi\)/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'PRUN-2026-0001' }));
    expect(screen.getByText('•••••••••••••••••••1001')).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'pain.001 file' }));
    });
    await waitFor(() => expect(created).toHaveBeenCalledTimes(1));
    expect(posts[0]).toEqual({ path: '/v1/payables/payment-runs/r-1/file', body: { format: 'PAIN001' }, key: expect.any(String) });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    });
    await waitFor(() => expect(posts.map(p => p.path)).toContain('/v1/supplier-bank-accounts/sb-1/verify'));
  });
});

describe('transfers, bank entries and the cash position on the server (T-19d)', () => {
  const oper = { id: 'b-1', code: 'BA-OPER', name: 'Operating current account (demo)', kind: 'BANK', bankName: 'Muscat Demo Bank SAOG (demo)', accountNumberMasked: '••••••••1011', ibanMasked: '', currency: 'OMR', glAccountCode: '1011', glAccountName: 'Operating', status: 'ACTIVE', signatories: [] };
  const petty = { ...oper, id: 'b-2', code: 'CASH-HO', name: 'Head office petty cash (demo)', kind: 'CASH', bankName: null, accountNumberMasked: '', glAccountCode: '1015' };
  const transfer = { id: 't-1', number: null, fromAccountId: 'b-1', fromAccountCode: 'BA-OPER', fromAccountName: 'Operating', toAccountId: 'b-2', toAccountCode: 'CASH-HO', toAccountName: 'Petty cash', transferDate: '2026-12-15', currency: 'OMR', amount: '500.000', reference: 'Float top-up', notes: '', status: 'APPROVED', createdBy: 'u-3', createdByLabel: 'Aisha Al-Balushi <a@demo>', approvedByLabel: 'Zaid Al-Habsi <z@demo>', postedByLabel: null, postedAt: null, journalId: null, reversalJournalId: null, reason: null, createdAt: '2026-12-15T08:00:00Z' };
  const charge = { id: 'e-1', number: null, kind: 'CHARGE', bankAccountId: 'b-1', bankAccountCode: 'BA-OPER', bankAccountName: 'Operating', entryDate: '2026-12-15', currency: 'OMR', netAmount: '2.381', vatAmount: '0.119', amount: '2.500', reference: 'CHG', statementLineId: 'l-2', status: 'DRAFT', createdBy: 'u-2', createdByLabel: 'Zaid Al-Habsi <z@demo>', postedByLabel: null, postedAt: null, journalId: null, reversalJournalId: null, reason: null, createdAt: '2026-12-16T08:00:00Z', lines: [{ lineNo: 1, accountCode: '6040', accountName: 'Bank charges', description: 'Monthly fee', netAmount: '2.381', taxCode: 'VAT-STD', vatRate: '5', vatAmount: '0.119' }] };

  const serve = (posts: { path: string; body: unknown }[]) =>
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (init?.method === 'POST' || init?.method === 'PATCH') {
        posts.push({ path: url.pathname, body: JSON.parse(String(init.body ?? '{}')) });
        expect(new Headers(init.headers).get('X-Company-Id')).toBe('c-1');
        return json({});
      }
      if (url.pathname === '/v1/bank-accounts') return json({ data: [oper, petty] });
      if (url.pathname === '/v1/bank-transfers') return json({ data: [transfer] });
      if (url.pathname === '/v1/bank-entries') return json({ data: [charge] });
      if (url.pathname === '/v1/treasury/settings') return json({ chargesAccountCode: '6040', chargesAccountName: 'Bank charges', interestAccountCode: '4030', interestAccountName: 'Other income', updatedByLabel: null, updatedAt: null });
      if (url.pathname === '/v1/treasury/position') {
        expect(url.searchParams.get('asOf')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        return json({ asOf: url.searchParams.get('asOf'), currency: 'OMR', accounts: [{ ...oper, bookBalance: '5129345.000', lastStatementDate: '2026-12-15', lastStatementBalance: '5129972.500', lastReconciledDate: null, lastReconciledBy: null, pendingOut: '500.000', pendingIn: '0.000' }, { ...petty, bookBalance: '250.000', lastStatementDate: null, lastStatementBalance: null, lastReconciledDate: null, lastReconciledBy: null, pendingOut: '0.000', pendingIn: '500.000' }], totals: { bank: '5129345.000', cash: '250.000', book: '5129595.000', pendingOut: '500.000', afterPending: '5129095.000' } });
      }
      return json({ data: [] });
    });

  it('releases an approved transfer and shows the cash position with what is pending', async () => {
    vi.stubEnv('VITE_DATA_SOURCE', 'http');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.test');
    const posts: { path: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', serve(posts));
    render(
      <>
        <FeedbackHost />
        <TransfersPanel companyId="c-1" />
        <CashPositionPanel companyId="c-1" />
      </>
    );
    expect(await screen.findByText('Transfers between own accounts (server)')).toBeTruthy();
    expect(screen.getByText('Approved: Zaid Al-Habsi')).toBeTruthy();
    expect(await screen.findByText('Cash position (server)')).toBeTruthy();
    expect(screen.getByText('No statements')).toBeTruthy();
    expect(screen.getAllByText('OMR 5,129,095.000').length).toBeGreaterThan(0);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Release' }));
    });
    await waitFor(() => expect(posts.map(p => p.path)).toEqual(['/v1/bank-transfers/t-1/release']));
  });

  it('lists bank entries with their VAT, posts a draft and saves the treasury accounts', async () => {
    vi.stubEnv('VITE_DATA_SOURCE', 'http');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.test');
    const posts: { path: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', serve(posts));
    render(
      <>
        <FeedbackHost />
        <BankEntriesPanel companyId="c-1" />
      </>
    );
    expect(await screen.findByText('Bank charges, interest and other receipts (server)')).toBeTruthy();
    expect(screen.getByText('From a statement line')).toBeTruthy();
    expect(screen.getByText(/VAT OMR 0.119 \(VAT-STD\)/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    });
    await waitFor(() => expect(posts.map(p => p.path)).toEqual(['/v1/bank-entries/e-1/post']));
    fireEvent.click(screen.getByRole('button', { name: 'Accounts' }));
    fireEvent.change(screen.getByLabelText('Bank charges expense account (code)'), { target: { value: '6041' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });
    await waitFor(() => expect(posts[1]).toEqual({ path: '/v1/treasury/settings', body: { chargesAccountCode: '6041', interestAccountCode: '4030' } }));
  });
});


describe('petty cash on the server (T-19e)', () => {
  const oper = { id: 'b-1', code: 'BA-OPER', name: 'Operating current account (demo)', kind: 'BANK', bankName: 'Muscat Demo Bank SAOG (demo)', accountNumberMasked: '••••••••1011', ibanMasked: '', currency: 'OMR', glAccountCode: '1011', glAccountName: 'Operating', status: 'ACTIVE', signatories: [{ id: 's-1', userId: 'u-1', userName: 'Nasser Al-Harthy', signingLimit: '5000000.000', validFrom: '2026-01-01', validTo: null, isActive: true }] };
  const petty = { ...oper, id: 'b-2', code: 'CA-PC', name: 'HQ petty cash (demo)', kind: 'CASH', bankName: null, accountNumberMasked: '', glAccountCode: '1015', signatories: [] };
  const fund = { id: 'f-1', code: 'PC-HQ', name: 'HQ petty cash', bankAccountId: 'b-2', bankAccountCode: 'CA-PC', bankAccountName: 'HQ petty cash (demo)', glAccountCode: '1015', glAccountName: 'HQ Petty Cash Imprest', currency: 'OMR', custodianId: 'u-3', custodianLabel: 'Maryam Al-Kindi <m@demo>', imprestAmount: '500.000', voucherLimit: '50.000', status: 'ACTIVE', glBalance: '485.500', submittedAmount: '0.000', availableAmount: '485.500', unreplenishedAmount: '14.500', unreplenishedCount: 1, openReplenishment: null, createdByLabel: 'Zaid', updatedByLabel: null, updatedAt: null, closedAt: null, reason: null, createdAt: '2026-12-16T08:00:00Z' };
  const voucher = { id: 'v-1', number: null, fundId: 'f-1', fundCode: 'PC-HQ', fundName: 'HQ petty cash', voucherDate: '2026-12-15', payee: 'Corner stationery shop (demo)', receiptReference: 'R-1001', currency: 'OMR', netAmount: '14.000', vatAmount: '0.500', amount: '14.500', status: 'SUBMITTED', submittedAt: '2026-12-15T09:00:00Z', replenishmentTransferId: null, replenishmentNumber: null, replenishmentStatus: null, createdBy: 'u-3', createdByLabel: 'Maryam Al-Kindi <m@demo>', postedByLabel: null, postedAt: null, journalId: null, reversalJournalId: null, reason: null, createdAt: '2026-12-15T08:00:00Z', lines: [{ lineNo: 1, accountCode: '6020', accountName: 'Office', description: 'Printer paper', netAmount: '10.000', taxCode: 'VAT-STD', vatRate: '5', vatAmount: '0.500', costCenter: 'CC-ADM' }] };
  const count = { id: 'k-1', number: null, fundId: 'f-1', fundCode: 'PC-HQ', fundName: 'HQ petty cash', countDate: '2026-12-15', countedAmount: '484.250', expectedAmount: '485.500', difference: '-1.250', note: 'Month end', status: 'RECORDED', countedBy: 'u-3', countedByLabel: 'Maryam Al-Kindi <m@demo>', signedByLabel: null, signedAt: null, journalId: null, reason: null, createdAt: '2026-12-15T10:00:00Z' };

  it('lists funds, vouchers and counts, posts a voucher, replenishes the fund and sets the difference account', async () => {
    vi.stubEnv('VITE_DATA_SOURCE', 'http');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.test');
    const posts: { path: string; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        if (init?.method === 'POST' || init?.method === 'PATCH') {
          posts.push({ path: url.pathname, body: JSON.parse(String(init.body ?? '{}')) });
          expect(new Headers(init.headers).get('X-Company-Id')).toBe('c-1');
          return json({});
        }
        if (url.pathname === '/v1/bank-accounts') return json({ data: [oper, petty] });
        if (url.pathname === '/v1/petty-cash/funds') return json({ data: [fund] });
        if (url.pathname === '/v1/petty-cash/vouchers') return json({ data: [voucher] });
        if (url.pathname === '/v1/petty-cash/counts') return json({ data: [count] });
        if (url.pathname === '/v1/treasury/settings') return json({ chargesAccountCode: null, chargesAccountName: null, interestAccountCode: null, interestAccountName: null, pettyCashDifferenceAccountCode: null, pettyCashDifferenceAccountName: null, updatedByLabel: null, updatedAt: null });
        return json({ data: [] });
      })
    );
    render(
      <>
        <FeedbackHost />
        <PettyCashPanel companyId="c-1" />
      </>
    );
    expect(await screen.findByText('Petty cash (server)')).toBeTruthy();
    expect(screen.getAllByText('OMR 485.500').length).toBeGreaterThan(0);
    expect(screen.getByText(/Printer paper · OMR 10.000 \+ VAT OMR 0.500 \(VAT-STD, CC-ADM\)/)).toBeTruthy();
    expect(screen.getByText('−OMR 1.250')).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    });
    await waitFor(() => expect(posts.map(p => p.path)).toEqual(['/v1/petty-cash/vouchers/v-1/post']));
    fireEvent.click(screen.getByRole('button', { name: 'Replenish' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Enter replenishment' }));
    });
    await waitFor(() => expect(posts[1]).toMatchObject({ path: '/v1/petty-cash/funds/f-1/replenish', body: { fromAccountId: 'b-1' } }));
    fireEvent.click(screen.getByRole('button', { name: 'Difference account' }));
    fireEvent.change(screen.getByLabelText(/Difference account \(code\)/), { target: { value: '6020' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });
    await waitFor(() => expect(posts[2]).toEqual({ path: '/v1/treasury/settings', body: { pettyCashDifferenceAccountCode: '6020' } }));
  });
});

describe('post-dated supplier cheques (T-19f)', () => {
  it('issues without a body and voids with a reason', async () => {
    const sent: { path: string; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        sent.push({ path: new URL(String(input)).pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        return new Response(JSON.stringify({ id: 'p-1', status: 'APPROVED', chequeStatus: 'POST_DATED' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      })
    );
    const api = createHttpProcurementRepository('https://api.test').p2p!;
    await api.paymentAction('p-1', 'issue-cheque', undefined);
    await api.paymentAction('p-1', 'void-cheque', 'Supplier lost it');
    expect(sent).toEqual([
      { path: '/v1/payables/payments/p-1/issue-cheque', body: {} },
      { path: '/v1/payables/payments/p-1/void-cheque', body: { reason: 'Supplier lost it' } }
    ]);
  });
});

describe('bank facilities, guarantees and letters of credit (T-19g)', () => {
  const oper = { id: 'b-1', code: 'BA-OPER', name: 'Operating current account (demo)', kind: 'BANK', bankName: 'Muscat Demo Bank SAOG (demo)', accountNumberMasked: '••••••••1011', ibanMasked: '', currency: 'OMR', glAccountCode: '1011', glAccountName: 'Operating', status: 'ACTIVE', signatories: [] };
  const facility = (over: Record<string, unknown> = {}) => ({ id: 'f-1', code: 'BG-LINE', name: 'Guarantee line (demo)', bankId: 'k-1', bankCode: 'BMD', bankName: 'Muscat Demo Bank SAOG (demo)', facilityType: 'GUARANTEE_LINE', bankReference: '', currency: 'OMR', limitAmount: '100000.000', utilisedAmount: '40000.000', headroom: '60000.000', liveInstruments: 1, openInstruments: 2, advisedUtilisation: null, startDate: '2026-01-01', expiryDate: '2027-12-31', marginPercent: null, ratePercent: '1.2500', collateral: '', bankAccountId: null, bankAccountCode: null, status: 'ACTIVE', createdByLabel: 'Zaid', updatedByLabel: null, updatedAt: null, closedAt: null, reason: null, createdAt: '2026-12-01T08:00:00Z', ...over });
  const instrument = (over: Record<string, unknown> = {}) => ({ id: 'g-1', kind: 'GUARANTEE', number: 'BG-2026-0001', facilityId: 'f-1', facilityCode: 'BG-LINE', facilityName: 'Guarantee line', guaranteeType: 'PERFORMANCE', beneficiary: 'Ministry of Housing (demo)', customerId: null, customerName: null, supplierId: null, supplierName: null, purchaseOrderId: null, purchaseOrderNumber: null, purpose: 'Tender T-77 (demo)', currency: 'OMR', amount: '40000.000', tolerancePercent: '0.00', ceiling: '40000.000', drawnAmount: '0.000', settledAmount: '0.000', utilisedAmount: '40000.000', issueDate: '2026-12-01', expiryDate: '2027-06-30', claimExpiryDate: null, effectiveExpiry: '2027-06-30', latestShipmentDate: null, incoterm: '', port: '', bankReference: 'BMCT/BG/0001', status: 'ISSUED', pendingAmendment: null, amendedAt: null, claimAmount: null, endDate: null, reason: null, createdBy: 'u-3', createdByLabel: 'Maryam Al-Kindi <m@demo>', approvedByLabel: 'Zaid Al-Habsi <z@demo>', issuedByLabel: 'Maryam', endedByLabel: null, createdAt: '2026-12-01T08:00:00Z', drawings: [], ...over });
  const draft = instrument({ id: 'g-2', number: null, status: 'SUBMITTED', bankReference: '', utilisedAmount: '0.000', beneficiary: 'Port authority (demo)' });
  const lc = instrument({ id: 'l-1', kind: 'LC', number: 'LC-2026-0001', facilityId: 'f-2', facilityCode: 'LC-LINE', guaranteeType: null, beneficiary: 'Sahil Office Supplies LLC (demo)', supplierId: 's-1', supplierName: 'SUP-0001 Sahil Office Supplies LLC (demo)', amount: '10000.000', tolerancePercent: '5.00', ceiling: '10500.000', drawnAmount: '6000.000', utilisedAmount: '10500.000', incoterm: 'CIF', drawings: [{ id: 'd-1', drawingDate: '2026-12-10', amount: '6000.000', reference: 'Docs set 1', supplierInvoiceId: null, supplierInvoiceNumber: null, status: 'ACCEPTED', settledDate: null, reason: null, createdByLabel: 'Maryam', settledByLabel: null }] });

  it('shows limits, headroom and the registers, and sends the actions the server decides', async () => {
    vi.stubEnv('VITE_DATA_SOURCE', 'http');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.test');
    const posts: { path: string; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        if (init?.method === 'POST' || init?.method === 'PATCH') {
          posts.push({ path: url.pathname, body: JSON.parse(String(init.body ?? '{}')) });
          expect(new Headers(init.headers).get('X-Company-Id')).toBe('c-1');
          expect(new Headers(init.headers).get('Idempotency-Key')).toBeTruthy();
          return json({});
        }
        if (url.pathname === '/v1/bank-accounts') return json({ data: [oper] });
        if (url.pathname === '/v1/treasury/facilities') return json({ data: [facility(), facility({ id: 'f-2', code: 'LC-LINE', name: 'Import LC line (demo)', facilityType: 'LC_LINE', limitAmount: '500000.000', utilisedAmount: '10500.000', headroom: '489500.000' })] });
        if (url.pathname === '/v1/treasury/guarantees') return json({ data: [instrument(), draft] });
        if (url.pathname === '/v1/treasury/letters-of-credit') return json({ data: [lc] });
        if (url.pathname === '/v1/treasury/instruments/expiring') {
          expect(url.searchParams.get('days')).toBe('30');
          return json({ today: '2026-12-17', days: 30, instruments: [{ id: 'g-1', kind: 'GUARANTEE', number: 'BG-2026-0009', beneficiary: 'Water board (demo)', amount: '5000.000', status: 'ISSUED', facilityCode: 'BG-LINE', expiryDate: '2026-12-27', daysLeft: 10, overdue: false }], facilities: [] });
        }
        if (url.pathname === '/v1/banks') return json({ data: [{ id: 'k-1', code: 'BMD', name: 'Muscat Demo Bank SAOG (demo)' }] });
        if (url.pathname === '/v1/suppliers') return json({ data: [{ id: 's-1', code: 'SUP-0001', name: 'Sahil Office Supplies LLC (demo)' }] });
        return json({ data: [] });
      })
    );
    render(
      <>
        <FeedbackHost />
        <FacilitiesPanel companyId="c-1" />
      </>
    );
    expect(await screen.findByText('Bank facilities, guarantees and letters of credit (server)')).toBeTruthy();
    expect(screen.getByText('OMR 60,000.000')).toBeTruthy();
    expect(screen.getByText(/BG-2026-0009 \(Water board \(demo\)\) in 10 day\(s\)/)).toBeTruthy();
    expect(screen.getByText('OPENED')).toBeTruthy();
    expect(screen.getByText(/±5% · CIF/)).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    });
    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Approve' }));
    });
    await waitFor(() => expect(posts[0]).toEqual({ path: '/v1/treasury/guarantees/g-2/approve', body: {} }));

    fireEvent.click(screen.getByRole('button', { name: 'Claim' }));
    fireEvent.change(screen.getByLabelText(/Amount claimed/), { target: { value: '12000' } });
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: 'Advance not repaid' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Record claim' }));
    });
    await waitFor(() => expect(posts[1]).toMatchObject({ path: '/v1/treasury/guarantees/g-1/claim', body: { claimAmount: '12000', reason: 'Advance not repaid' } }));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Settled' }));
    });
    await waitFor(() => expect(posts[2]).toEqual({ path: '/v1/treasury/letters-of-credit/l-1/drawings/d-1/settle', body: {} }));

    fireEvent.click(screen.getByRole('button', { name: 'New letter of credit' }));
    fireEvent.change(screen.getByLabelText(/^Amount \(OMR\)/), { target: { value: '25000' } });
    fireEvent.change(screen.getByLabelText(/^Expiry date/), { target: { value: '2027-03-31' } });
    fireEvent.change(screen.getByLabelText(/^Tolerance/), { target: { value: '5' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    });
    await waitFor(() => expect(posts[3]).toMatchObject({ path: '/v1/treasury/letters-of-credit', body: { facilityId: 'f-2', supplierId: 's-1', amount: '25000', expiryDate: '2027-03-31', tolerancePercent: '5' } }));
    expect((posts[3]!.body as Record<string, unknown>).guaranteeType).toBeUndefined();
  });
});

describe('13-week cash-flow forecast (T-19h)', () => {
  const week = (n: number, over: Record<string, unknown> = {}) => ({ week: n, startDate: `2026-12-${String(16 + n).padStart(2, '0')}`, endDate: `2026-12-${String(16 + n).padStart(2, '0')}`, opening: '1000.000', receivables: '0.000', cheques: '0.000', inflows: '0.000', payables: '0.000', payments: '0.000', outflows: '0.000', net: '0.000', closing: '1000.000', negative: false, documents: [], ...over });
  it('shows the weeks, flags a negative week and opens the documents behind a week', async () => {
    vi.stubEnv('VITE_DATA_SOURCE', 'http');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.test');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        if (url.pathname === '/v1/treasury/forecast') {
          expect(url.searchParams.get('weeks')).toBe('13');
          return json({
            asOf: '2026-12-17', currency: 'OMR', weeks: 2, opening: '1000.000',
            accounts: [{ id: 'b-1', code: 'BA-OPER', name: 'Operating', kind: 'BANK', bookBalance: '1000.000', lastReconciledDate: null, lastReconciledBalance: null, neverReconciled: true }],
            rows: [
              week(1, { payables: '1500.000', outflows: '1500.000', net: '-1500.000', closing: '-500.000', negative: true, documents: [{ kind: 'PAYABLE', id: 'i-1', number: 'SINV-2026-0007', party: 'Sahil Office Supplies LLC (demo)', date: '2026-12-20', amount: '1500.000' }] }),
              week(2, { opening: '-500.000', receivables: '2000.000', inflows: '2000.000', net: '2000.000', closing: '1500.000' })
            ],
            totals: { receivables: '2000.000', cheques: '0.000', payables: '1500.000', payments: '0.000', inflows: '2000.000', outflows: '1500.000', net: '500.000', closing: '1500.000' },
            negativeWeeks: [1], afterHorizon: { inflows: '0.000', outflows: '0.000' },
            excluded: { heldPayables: '300.000', overdueReceivables: '450.000', unapprovedPayments: '0.000', foreignCurrency: [{ currency: 'USD', payables: '100.00', payments: '0.00', receivables: '0.00', cheques: '0.00' }], notIncluded: ['Payroll'] }
          });
        }
        return json({ data: [] });
      })
    );
    render(<CashForecastPanel companyId="c-1" />);
    expect(await screen.findByText('Cash-flow forecast (server)')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('week 1');
    expect(screen.getAllByText('−OMR 500.000').length).toBeGreaterThan(0);
    expect(screen.getByText(/Overdue customer invoices.*OMR 450.000/)).toBeTruthy();
    expect(screen.getByText(/Items in USD/)).toBeTruthy();
    expect(screen.getByText(/Never reconciled: BA-OPER/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '1 doc' }));
    expect(screen.getByText('SINV-2026-0007')).toBeTruthy();
  });
});
