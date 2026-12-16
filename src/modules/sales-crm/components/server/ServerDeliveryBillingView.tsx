// 06.07 Delivery and billing on the AFE API (plan T-18b, defaults D-89, D-93, D-96, D-98). Delivery notes record quantities only
// (no stock or cost before Wave 5). Customer invoices bill delivered goods and ordered services of a released order; the invoice
// number is allocated only when it posts, and posting writes Dr AR control, Cr revenue and Cr output VAT. Credit notes (T-18d),
// customer receipts, their allocation and AR aging (T-18c) follow.

import React, { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { FormModal } from '@/src/components/common/FormModal';
import { SelectField, TextField } from '@/src/components/common/FormField';
import { FxNote, actionButton, inputClass, money, panel, primaryButton, qty, ReasonDialog, ServerStatus, td, th, today } from '@/src/modules/procurement/components/server/serverShared';
import type { ApiCustomerInvoice, ApiDeliveryNote, ApiSalesOrder, ApiSalesOrderLine } from '../../types/o2cApi';
import { ReceivablesSubLedger } from './ServerReceivablesPanel';
import { CreditNotesSection } from './ServerCreditNotesSection';
import { CustomerStatementSection, DunningSection } from './ServerDunningSection';
import { ReceiptsSection, ReceivablesAgingTable } from './ServerReceiptsSection';
import { ServerLoadState, useServer, useServerAction } from './serverHooks';

type DocKind = 'delivery' | 'invoice';
const DECIMAL = /^\d+(\.\d+)?$/;

/** What is still open on an order line: goods to deliver, or delivered goods and ordered services to invoice. */
const openQty = (kind: DocKind, l: ApiSalesOrderLine) => {
  if (kind === 'delivery') return l.lineType === 'SERVICE' ? 0 : Number(l.quantity) - Number(l.deliveredQty);
  return (l.lineType === 'SERVICE' ? Number(l.quantity) : Number(l.deliveredQty)) - Number(l.invoicedQty);
};

const CreateDocumentDialog: React.FC<{ kind: DocKind; onClose: () => void }> = ({ kind, onClose }) => {
  const { data } = useServer();
  const { act, busy } = useServerAction();
  const released = data.orders.filter(o => o.status === 'RELEASED' && o.lines.some(l => openQty(kind, l) > 0));
  const [orderId, setOrderId] = useState(released[0]?.id ?? '');
  const [date, setDate] = useState(today());
  const order: ApiSalesOrder | undefined = released.find(o => o.id === orderId);
  const lines = (order?.lines ?? []).filter(l => openQty(kind, l) > 0);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const valueOf = (l: ApiSalesOrderLine) => quantities[l.id] ?? String(openQty(kind, l));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found: string[] = [];
    if (!order) found.push('Choose a released order.');
    const chosen = lines.map(l => ({ orderLineId: l.id, quantity: valueOf(l).trim() })).filter(l => l.quantity !== '' && Number(l.quantity) !== 0);
    chosen.forEach(l => {
      if (!DECIMAL.test(l.quantity)) found.push(`Enter quantities as numbers, for example 10 or 2.5.`);
    });
    if (order && chosen.length === 0) found.push('Enter a quantity on at least one line.');
    setErrors([...new Set(found)]);
    if (found.length > 0 || !order) return;
    const draft = { orderId: order.id, date, lines: chosen };
    const done = await act(
      (api, s) => (kind === 'delivery' ? api.createDelivery(draft, s) : api.createInvoice(draft, s)),
      kind === 'delivery' ? 'Delivery note saved as a draft' : 'Invoice saved as a draft; it is numbered when it posts'
    );
    if (done) onClose();
  };

  return (
    <FormModal
      isOpen
      onClose={onClose}
      title={kind === 'delivery' ? 'New delivery note' : 'New customer invoice'}
      subtitle={kind === 'delivery' ? 'Quantities only: no stock or cost moves before Wave 5.' : 'Goods are invoiced up to what was delivered; services up to what was ordered.'}
      onSubmit={submit}
      submitLabel="Save draft"
      isSubmitting={busy}
      maxWidth="2xl"
    >
      {errors.length > 0 && (
        <ul role="alert" className="px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 list-disc ps-6">
          {errors.map(m => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <SelectField
          label="Released order"
          required
          value={orderId}
          onChange={e => {
            setOrderId(e.target.value);
            setQuantities({});
          }}
          placeholder={released.length ? undefined : `No released order with anything left to ${kind === 'delivery' ? 'deliver' : 'invoice'}`}
          options={released.map(o => ({ value: o.id, label: `${o.number} · ${o.customerName}` }))}
        />
        <TextField label={kind === 'delivery' ? 'Delivery date' : 'Invoice date'} type="date" required value={date} onChange={e => setDate(e.target.value)} />
      </div>
      {lines.length > 0 && (
        <table className="w-full">
          <thead>
            <tr>
              <th className={th}>#</th>
              <th className={th}>Description</th>
              <th className={`${th} text-end`}>Open</th>
              <th className={th}>{kind === 'delivery' ? 'Deliver' : 'Invoice'}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map(l => (
              <tr key={l.id}>
                <td className={td}>{l.lineNo}</td>
                <td className={td}>{l.description}</td>
                <td className={`${td} text-end`}>
                  {qty(String(openQty(kind, l)))} {l.uom}
                </td>
                <td className="p-1 w-32">
                  <input
                    aria-label={`Line ${l.lineNo} quantity to ${kind === 'delivery' ? 'deliver' : 'invoice'}`}
                    inputMode="decimal"
                    className={inputClass}
                    value={valueOf(l)}
                    onChange={e => setQuantities(prev => ({ ...prev, [l.id]: e.target.value }))}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </FormModal>
  );
};

type Pending = { kind: 'reverse-delivery' | 'cancel-delivery'; doc: ApiDeliveryNote } | { kind: 'reverse-invoice' | 'cancel-invoice'; doc: ApiCustomerInvoice };

export const ServerDeliveryBillingView: React.FC = () => {
  const { data, status } = useServer();
  const { act, busy } = useServerAction();
  const [creating, setCreating] = useState<DocKind | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [invoiceId, setInvoiceId] = useState<string | null>(null);
  const invoice = useMemo(() => data.invoices.find(i => i.id === invoiceId) ?? null, [data.invoices, invoiceId]);
  const label = (i: ApiCustomerInvoice) => i.number ?? 'Draft invoice';

  return (
    <div className="space-y-4">
      <ServerLoadState />
      <div className={panel}>
        <div className="px-4 py-3 flex items-center justify-between border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Delivery notes</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">Quantities delivered against released orders. Nothing posts to the ledger before Wave 5; a delivery can be reversed until it is invoiced.</p>
          </div>
          <button type="button" className={primaryButton} disabled={status !== 'ready'} onClick={() => setCreating('delivery')}>
            <Plus className="w-3.5 h-3.5 inline me-1" />
            New delivery note
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px]">
            <thead className="bg-slate-50 dark:bg-slate-800/60">
              <tr>
                <th className={th}>Number</th>
                <th className={th}>Order</th>
                <th className={th}>Date</th>
                <th className={th}>Lines</th>
                <th className={th}>Status</th>
                <th className={th}>Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.deliveries.length === 0 && status === 'ready' && (
                <tr>
                  <td className={td} colSpan={6}>
                    No delivery notes yet.
                  </td>
                </tr>
              )}
              {data.deliveries.map(d => (
                <tr key={d.id}>
                  <td className={`${td} font-mono font-semibold`}>{d.number}</td>
                  <td className={`${td} font-mono`}>{d.orderNumber}</td>
                  <td className={td}>{d.deliveryDate}</td>
                  <td className={td}>{d.lines.map(l => `${qty(l.quantity)} ${l.uom} ${l.description}`).join('; ')}</td>
                  <td className={td}>
                    <ServerStatus value={d.status} />
                  </td>
                  <td className={td}>
                    <div className="flex flex-wrap gap-1.5">
                      {d.status === 'DRAFT' && (
                        <>
                          <button type="button" disabled={busy} className={actionButton} onClick={() => void act((api, s) => api.postDelivery(d.id, s), `${d.number} posted`)}>
                            Post
                          </button>
                          <button type="button" disabled={busy} className={actionButton} onClick={() => setPending({ kind: 'cancel-delivery', doc: d })}>
                            Cancel
                          </button>
                        </>
                      )}
                      {d.status === 'POSTED' && (
                        <button type="button" disabled={busy} className={actionButton} onClick={() => setPending({ kind: 'reverse-delivery', doc: d })}>
                          Reverse
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className={panel}>
        <div className="px-4 py-3 flex items-center justify-between border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Customer invoices</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              A draft has no number; posting allocates the next INV number and writes Dr AR control, Cr revenue per line and Cr output VAT. A posted invoice is corrected by reversing it.
            </p>
          </div>
          <button type="button" className={primaryButton} disabled={status !== 'ready'} onClick={() => setCreating('invoice')}>
            <Plus className="w-3.5 h-3.5 inline me-1" />
            New invoice
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px]">
            <thead className="bg-slate-50 dark:bg-slate-800/60">
              <tr>
                <th className={th}>Number</th>
                <th className={th}>Customer</th>
                <th className={th}>Order</th>
                <th className={th}>Date</th>
                <th className={th}>Due</th>
                <th className={th}>Status</th>
                <th className={`${th} text-end`}>Gross</th>
                <th className={th}>Journal</th>
                <th className={th}>Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.invoices.length === 0 && status === 'ready' && (
                <tr>
                  <td className={td} colSpan={9}>
                    No customer invoices yet.
                  </td>
                </tr>
              )}
              {data.invoices.map(i => (
                <tr key={i.id} className={invoiceId === i.id ? 'bg-indigo-50/60 dark:bg-indigo-500/10' : undefined}>
                  <td className={td}>
                    <button type="button" className="font-mono font-semibold text-indigo-700 dark:text-indigo-300 hover:underline" onClick={() => setInvoiceId(i.id === invoiceId ? null : i.id)}>
                      {label(i)}
                    </button>
                  </td>
                  <td className={td} dir="auto">
                    {i.customerName}
                  </td>
                  <td className={`${td} font-mono`}>{i.orderNumber}</td>
                  <td className={td}>{i.invoiceDate}</td>
                  <td className={td}>{i.dueDate}</td>
                  <td className={td}>
                    <ServerStatus value={i.status} />
                  </td>
                  <td className={`${td} text-end font-mono font-semibold`}>{money(i.grossTotal, i.currency)}
                    <FxNote rate={i.exchangeRate} base={i.baseGross} />
                  </td>
                  <td className={`${td} font-mono`}>
                    {i.journalNumber ?? '—'}
                    {i.reversalJournalNumber ? ` / ${i.reversalJournalNumber}` : ''}
                  </td>
                  <td className={td}>
                    <div className="flex flex-wrap gap-1.5">
                      {i.status === 'DRAFT' && (
                        <>
                          <button type="button" disabled={busy} className={actionButton} onClick={() => void act((api, s) => api.postInvoice(i.id, s), 'Invoice posted')}>
                            Post
                          </button>
                          <button type="button" disabled={busy} className={actionButton} onClick={() => setPending({ kind: 'cancel-invoice', doc: i })}>
                            Cancel
                          </button>
                        </>
                      )}
                      {i.status === 'POSTED' && (
                        <button type="button" disabled={busy} className={actionButton} onClick={() => setPending({ kind: 'reverse-invoice', doc: i })}>
                          Reverse
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {invoice && (
          <div className="border-t border-slate-100 dark:border-slate-800 overflow-x-auto">
            <table className="w-full min-w-[700px]">
              <thead className="bg-slate-50 dark:bg-slate-800/60">
                <tr>
                  <th className={th}>#</th>
                  <th className={th}>Description</th>
                  <th className={`${th} text-end`}>Qty</th>
                  <th className={`${th} text-end`}>Unit price</th>
                  <th className={`${th} text-end`}>Disc. %</th>
                  <th className={th}>VAT</th>
                  <th className={`${th} text-end`}>Net</th>
                  <th className={`${th} text-end`}>VAT amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {invoice.lines.map(l => (
                  <tr key={l.id}>
                    <td className={td}>{l.lineNo}</td>
                    <td className={td}>{l.description}</td>
                    <td className={`${td} text-end`}>{qty(l.quantity)}</td>
                    <td className={`${td} text-end font-mono`}>{l.unitPrice}</td>
                    <td className={`${td} text-end`}>{Number(l.discountPercent)}</td>
                    <td className={td}>
                      {l.taxCode} ({Number(l.vatRate)}%)
                    </td>
                    <td className={`${td} text-end font-mono`}>{money(l.netAmount, invoice.currency)}</td>
                    <td className={`${td} text-end font-mono`}>{money(l.vatAmount, invoice.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <CreditNotesSection data={data} act={act} busy={busy} />
      <ReceiptsSection data={data} act={act} busy={busy} />
      <ReceivablesAgingTable aging={data.aging} />
      <DunningSection data={data} act={act} busy={busy} />
      <CustomerStatementSection data={data} act={act} busy={busy} />
      <ReceivablesSubLedger openItems={data.openItems} reconciliation={data.reconciliation} />

      {creating && <CreateDocumentDialog kind={creating} onClose={() => setCreating(null)} />}
      {pending && (
        <ReasonDialog
          title={`${pending.kind.startsWith('reverse') ? 'Reverse' : 'Cancel'} ${pending.kind.endsWith('invoice') ? label(pending.doc as ApiCustomerInvoice) : (pending.doc as ApiDeliveryNote).number}`}
          label={
            pending.kind === 'reverse-invoice'
              ? 'Why is it reversed? A reversing journal is posted and the open item is closed.'
              : pending.kind === 'reverse-delivery'
                ? 'Why is it reversed? The delivered quantities go back on the order.'
                : 'Why is it cancelled?'
          }
          required
          submitLabel={pending.kind.startsWith('reverse') ? 'Reverse' : 'Cancel document'}
          onClose={() => setPending(null)}
          onSubmit={text => {
            switch (pending.kind) {
              case 'reverse-delivery':
                return act((api, s) => api.reverseDelivery(pending.doc.id, text, s), `${pending.doc.number} reversed`);
              case 'cancel-delivery':
                return act((api, s) => api.cancelDelivery(pending.doc.id, text, s), `${pending.doc.number} cancelled`);
              case 'reverse-invoice':
                return act((api, s) => api.reverseInvoice(pending.doc.id, text, s), `${label(pending.doc)} reversed`);
              default:
                return act((api, s) => api.cancelInvoice(pending.doc.id, text, s), 'Draft invoice cancelled');
            }
          }}
        />
      )}
    </div>
  );
};
