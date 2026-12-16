// 06.06 Sales orders on the AFE API (plan T-18b, defaults D-89, D-91, D-92, D-97). Draft → submitted: the server checks the
// customer's credit; within the limit the order is approved, over it the order waits ON CREDIT HOLD until a credit controller
// (not its creator) releases it on the order. Every amount and the VAT are computed by the server.

import React, { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { FormModal } from '@/src/components/common/FormModal';
import { SelectField, TextAreaField, TextField } from '@/src/components/common/FormField';
import { FxNote, actionButton, inputClass, money, panel, primaryButton, qty, ReasonDialog, ServerStatus, td, th, today } from '@/src/modules/procurement/components/server/serverShared';
import type { ApiSalesOrder, SalesOrderLineDraft } from '../../types/o2cApi';
import { ServerLoadState, useServer, useServerAction } from './serverHooks';

const DECIMAL = /^\d+(\.\d+)?$/;
const blankLine = (taxCode: string): SalesOrderLineDraft => ({ lineType: 'GOODS', description: '', quantity: '1', uom: 'EA', unitPrice: '', discountPercent: '0', taxCode, accountCode: '' });

/** The order form; with `kind="quotation"` it saves a quotation with a validity date instead (T-18e, D-111). */
export const CreateSalesOrderDialog: React.FC<{ onClose: () => void; kind?: 'order' | 'quotation' }> = ({ onClose, kind = 'order' }) => {
  const isQuote = kind === 'quotation';
  const { data } = useServer();
  const { act, busy } = useServerAction();
  const customers = data.customers.filter(c => c.status === 'ACTIVE');
  const taxCodes = data.taxCodes.filter(t => t.isActive);
  const accounts = data.accounts.filter(a => a.isActive && a.isPostable && a.accountClass === 'REVENUE');
  const defaultTax = taxCodes.find(t => t.code === 'VAT-STD')?.code ?? taxCodes[0]?.code ?? 'VAT-STD';
  const [customerId, setCustomerId] = useState(customers[0]?.id ?? '');
  const [orderDate, setOrderDate] = useState(today());
  const [validUntil, setValidUntil] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<SalesOrderLineDraft[]>([blankLine(defaultTax)]);
  const [errors, setErrors] = useState<string[]>([]);
  const setLine = (index: number, patch: Partial<SalesOrderLineDraft>) => setLines(prev => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  // A preview only: the server computes the stored amounts, discount and VAT with exact decimals, rounded per line.
  const preview = lines.reduce(
    (sum, l) => sum + (DECIMAL.test(l.quantity) && DECIMAL.test(l.unitPrice) ? Number(l.quantity) * Number(l.unitPrice) * (1 - Number(l.discountPercent || 0) / 100) : 0),
    0
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found: string[] = [];
    if (!customerId) found.push('Choose a customer.');
    lines.forEach((l, i) => {
      if (!l.description.trim()) found.push(`Line ${i + 1}: enter a description.`);
      if (!DECIMAL.test(l.quantity) || Number(l.quantity) <= 0) found.push(`Line ${i + 1}: enter a quantity above zero.`);
      if (!DECIMAL.test(l.unitPrice)) found.push(`Line ${i + 1}: enter a unit price.`);
      if (l.discountPercent && (!DECIMAL.test(l.discountPercent) || Number(l.discountPercent) > 100)) found.push(`Line ${i + 1}: the discount is 0 to 100 percent.`);
      if (!l.taxCode.trim()) found.push(`Line ${i + 1}: choose a VAT code.`);
      if (!l.accountCode.trim()) found.push(`Line ${i + 1}: choose a revenue account.`);
    });
    setErrors(found);
    if (found.length > 0) return;
    const common = {
      customerId,
      customerReference: reference.trim() || undefined,
      notes: notes.trim() || undefined,
      lines: lines.map(l => ({ ...l, description: l.description.trim(), uom: l.uom.trim() || 'EA', discountPercent: l.discountPercent || undefined }))
    };
    const saved = isQuote
      ? await act((api, s) => api.createQuotation({ ...common, quoteDate: orderDate, validUntil: validUntil || undefined }, s), 'Quotation saved as a draft')
      : await act((api, s) => api.createOrder({ ...common, orderDate }, s), 'Sales order saved as a draft');
    if (saved) onClose();
  };

  return (
    <FormModal
      isOpen
      onClose={onClose}
      title={isQuote ? 'New quotation' : 'New sales order'}
      subtitle={isQuote ? 'Saved on the server as a draft. Valid for up to 90 days (30 if left empty). OMR only.' : 'Saved on the server as a draft. OMR only.'}
      onSubmit={submit}
      submitLabel="Save draft"
      isSubmitting={busy}
      maxWidth="4xl"
    >
      {errors.length > 0 && (
        <ul role="alert" className="px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 list-disc ps-6">
          {errors.map(m => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
      <div className={`grid grid-cols-1 gap-3 ${isQuote ? 'md:grid-cols-4' : 'md:grid-cols-3'}`}>
        <SelectField
          label="Customer"
          required
          value={customerId}
          onChange={e => setCustomerId(e.target.value)}
          placeholder={customers.length ? undefined : 'No active customer'}
          options={customers.map(c => ({ value: c.id, label: `${c.code} · ${c.name}${c.creditHold ? ' (on hold)' : ''}` }))}
        />
        <TextField label={isQuote ? 'Quotation date' : 'Order date'} type="date" required value={orderDate} onChange={e => setOrderDate(e.target.value)} />
        {isQuote && <TextField label="Valid until" type="date" value={validUntil} onChange={e => setValidUntil(e.target.value)} hint="Empty: 30 days" />}
        <TextField label="Customer reference" value={reference} onChange={e => setReference(e.target.value)} hint={isQuote ? 'Their RFQ number' : 'Their PO or LPO number'} />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px]">
          <thead>
            <tr>
              <th className={th}>Type</th>
              <th className={th}>Description</th>
              <th className={th}>Qty</th>
              <th className={th}>UoM</th>
              <th className={th}>Unit price</th>
              <th className={th}>Disc. %</th>
              <th className={th}>VAT code</th>
              <th className={th}>Revenue account</th>
              <th className={th}>
                <span className="sr-only">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td className="p-1 w-24">
                  <select aria-label={`Line ${i + 1} type`} className={inputClass} value={l.lineType} onChange={e => setLine(i, { lineType: e.target.value as SalesOrderLineDraft['lineType'] })}>
                    <option value="GOODS">Goods</option>
                    <option value="SERVICE">Service</option>
                  </select>
                </td>
                <td className="p-1">
                  <input aria-label={`Line ${i + 1} description`} className={inputClass} value={l.description} onChange={e => setLine(i, { description: e.target.value })} />
                </td>
                <td className="p-1 w-20">
                  <input aria-label={`Line ${i + 1} quantity`} inputMode="decimal" className={inputClass} value={l.quantity} onChange={e => setLine(i, { quantity: e.target.value })} />
                </td>
                <td className="p-1 w-16">
                  <input aria-label={`Line ${i + 1} unit of measure`} className={inputClass} value={l.uom} onChange={e => setLine(i, { uom: e.target.value })} />
                </td>
                <td className="p-1 w-28">
                  <input aria-label={`Line ${i + 1} unit price`} inputMode="decimal" className={inputClass} value={l.unitPrice} onChange={e => setLine(i, { unitPrice: e.target.value })} />
                </td>
                <td className="p-1 w-20">
                  <input aria-label={`Line ${i + 1} discount percent`} inputMode="decimal" className={inputClass} value={l.discountPercent ?? ''} onChange={e => setLine(i, { discountPercent: e.target.value })} />
                </td>
                <td className="p-1 w-32">
                  {taxCodes.length > 0 ? (
                    <select aria-label={`Line ${i + 1} VAT code`} className={inputClass} value={l.taxCode} onChange={e => setLine(i, { taxCode: e.target.value })}>
                      {taxCodes.map(t => (
                        <option key={t.code} value={t.code}>
                          {t.code} ({Number(t.rate)}%)
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input aria-label={`Line ${i + 1} VAT code`} className={inputClass} value={l.taxCode} onChange={e => setLine(i, { taxCode: e.target.value })} />
                  )}
                </td>
                <td className="p-1 w-44">
                  {accounts.length > 0 ? (
                    <select aria-label={`Line ${i + 1} revenue account`} className={inputClass} value={l.accountCode} onChange={e => setLine(i, { accountCode: e.target.value })}>
                      <option value="">Choose…</option>
                      {accounts.map(a => (
                        <option key={a.code} value={a.code}>
                          {a.code} · {a.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input aria-label={`Line ${i + 1} revenue account`} className={inputClass} value={l.accountCode} onChange={e => setLine(i, { accountCode: e.target.value })} />
                  )}
                </td>
                <td className="p-1 w-8">
                  <button
                    type="button"
                    aria-label={`Remove line ${i + 1}`}
                    disabled={lines.length === 1}
                    onClick={() => setLines(prev => prev.filter((_, j) => j !== i))}
                    className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-rose-700 dark:hover:text-rose-300 disabled:opacity-40"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between">
        <button type="button" className={actionButton} onClick={() => setLines(prev => [...prev, blankLine(defaultTax)])}>
          <Plus className="w-3.5 h-3.5 inline me-1" />
          Add line
        </button>
        <span className="text-slate-600 dark:text-slate-300">
          Net before VAT (preview): <strong>{money(String(preview))}</strong>
        </span>
      </div>
      {(taxCodes.length === 0 || accounts.length === 0) && (
        <p className="text-slate-500 dark:text-slate-400">Your role cannot read the Finance VAT codes or chart of accounts: type the codes; the server checks them.</p>
      )}
      <TextAreaField label="Notes" value={notes} onChange={e => setNotes(e.target.value)} rows={2} />
    </FormModal>
  );
};

type Pending = { order: ApiSalesOrder; kind: 'reject-credit' | 'cancel' | 'close' | 'approve-credit' };

export const ServerSalesOrdersView: React.FC = () => {
  const { data, status } = useServer();
  const { act, busy } = useServerAction();
  const [creating, setCreating] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const selected = useMemo(() => data.orders.find(o => o.id === selectedId) ?? null, [data.orders, selectedId]);

  const actions = (o: ApiSalesOrder) => (
    <div className="flex flex-wrap gap-1.5">
      {o.status === 'DRAFT' && (
        <button type="button" disabled={busy} className={actionButton} onClick={() => void act((api, s) => api.submitOrder(o.id, s), `${o.number} submitted; credit checked`)}>
          Submit
        </button>
      )}
      {o.status === 'APPROVED' && (
        <button type="button" disabled={busy} className={actionButton} onClick={() => void act((api, s) => api.releaseOrder(o.id, s), `${o.number} released for delivery`)}>
          Release
        </button>
      )}
      {o.status === 'ON_CREDIT_HOLD' && (
        <>
          <button type="button" disabled={busy} className={actionButton} onClick={() => setPending({ order: o, kind: 'approve-credit' })}>
            Release credit hold
          </button>
          <button type="button" disabled={busy} className={actionButton} onClick={() => setPending({ order: o, kind: 'reject-credit' })}>
            Reject
          </button>
        </>
      )}
      {o.status === 'RELEASED' && (
        <button type="button" disabled={busy} className={actionButton} onClick={() => setPending({ order: o, kind: 'close' })}>
          Close
        </button>
      )}
      {(o.status === 'DRAFT' || o.status === 'APPROVED' || o.status === 'ON_CREDIT_HOLD') && (
        <button type="button" disabled={busy} className={actionButton} onClick={() => setPending({ order: o, kind: 'cancel' })}>
          Cancel
        </button>
      )}
    </div>
  );

  const dialog = pending
    ? {
        'approve-credit': { title: `Release the credit hold on ${pending.order.number}`, label: 'Note (optional)', required: false, submit: 'Release hold' },
        'reject-credit': { title: `Reject ${pending.order.number}`, label: 'Why is the credit release rejected? The order returns to draft.', required: true, submit: 'Reject' },
        cancel: { title: `Cancel ${pending.order.number}`, label: 'Why is it cancelled?', required: true, submit: 'Cancel order' },
        close: { title: `Close ${pending.order.number}`, label: 'Why is it closed? Quantities never delivered or invoiced are short-closed; closing is final.', required: true, submit: 'Close order' }
      }[pending.kind]
    : null;

  return (
    <div className="space-y-4">
      <ServerLoadState />
      <div className={panel}>
        <div className="px-4 py-3 flex items-center justify-between border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Sales orders</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              From the server. Submitting checks the customer&apos;s credit; an order over its limit waits on credit hold until a credit controller other than its creator releases it.
            </p>
          </div>
          <button type="button" className={primaryButton} disabled={status !== 'ready'} onClick={() => setCreating(true)}>
            <Plus className="w-3.5 h-3.5 inline me-1" />
            New sales order
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px]">
            <thead className="bg-slate-50 dark:bg-slate-800/60">
              <tr>
                <th className={th}>Number</th>
                <th className={th}>Customer</th>
                <th className={th}>Order date</th>
                <th className={th}>Status</th>
                <th className={`${th} text-end`}>Net</th>
                <th className={`${th} text-end`}>VAT</th>
                <th className={`${th} text-end`}>Gross</th>
                <th className={`${th} text-end`}>Uninvoiced</th>
                <th className={th}>Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.orders.length === 0 && status === 'ready' && (
                <tr>
                  <td className={td} colSpan={9}>
                    No sales orders yet.
                  </td>
                </tr>
              )}
              {data.orders.map(o => (
                <tr key={o.id} className={selectedId === o.id ? 'bg-indigo-50/60 dark:bg-indigo-500/10' : undefined}>
                  <td className={td}>
                    <button type="button" className="font-mono font-semibold text-indigo-700 dark:text-indigo-300 hover:underline" onClick={() => setSelectedId(o.id === selectedId ? null : o.id)}>
                      {o.number}
                    </button>
                  </td>
                  <td className={td} dir="auto">
                    {o.customerName}
                  </td>
                  <td className={td}>{o.orderDate}</td>
                  <td className={td}>
                    <ServerStatus value={o.status} />
                  </td>
                  <td className={`${td} text-end font-mono`}>{money(o.netTotal, o.currency)}</td>
                  <td className={`${td} text-end font-mono`}>{money(o.vatTotal, o.currency)}</td>
                  <td className={`${td} text-end font-mono font-semibold`}>{money(o.grossTotal, o.currency)}
                    <FxNote rate={o.exchangeRate} base={o.baseGrossTotal} />
                  </td>
                  <td className={`${td} text-end font-mono`}>{money(o.uninvoicedGross, o.currency)}</td>
                  <td className={td}>{actions(o)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {selected && (
        <div className={panel}>
          <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {selected.number} · <span dir="auto">{selected.customerName}</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Created by {selected.createdByLabel}
              {selected.customerReference ? ` · customer reference ${selected.customerReference}` : ''}
              {selected.creditExposure !== null ? ` · credit checked: exposure ${money(selected.creditExposure)} of limit ${money(selected.creditLimitChecked)}` : ''}
              {selected.releasedByLabel ? ` · released by ${selected.releasedByLabel}` : ''}
              {selected.closedAt ? ` · closed ${selected.closedAt.slice(0, 10)} by ${selected.closedByLabel ?? ''}: ${selected.closeReason ?? ''}` : ''}
              {selected.notes ? ` · ${selected.notes}` : ''}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px]">
              <thead className="bg-slate-50 dark:bg-slate-800/60">
                <tr>
                  <th className={th}>#</th>
                  <th className={th}>Description</th>
                  <th className={`${th} text-end`}>Ordered</th>
                  <th className={`${th} text-end`}>Unit price</th>
                  <th className={`${th} text-end`}>Disc. %</th>
                  <th className={th}>VAT</th>
                  <th className={th}>Account</th>
                  <th className={`${th} text-end`}>Delivered</th>
                  <th className={`${th} text-end`}>Invoiced</th>
                  <th className={`${th} text-end`}>Net</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {selected.lines.map(l => (
                  <tr key={l.id}>
                    <td className={td}>{l.lineNo}</td>
                    <td className={td}>
                      {l.description}
                      {l.lineType === 'SERVICE' && <span className="ms-1.5 text-[11px] font-semibold text-violet-700 dark:text-violet-300">Service</span>}
                    </td>
                    <td className={`${td} text-end`}>
                      {qty(l.quantity)} {l.uom}
                    </td>
                    <td className={`${td} text-end font-mono`}>{l.unitPrice}</td>
                    <td className={`${td} text-end`}>{Number(l.discountPercent)}</td>
                    <td className={td}>{l.taxCode}</td>
                    <td className={td}>{l.accountCode}</td>
                    <td className={`${td} text-end`}>{l.lineType === 'SERVICE' ? '—' : qty(l.deliveredQty)}</td>
                    <td className={`${td} text-end`}>{qty(l.invoicedQty)}</td>
                    <td className={`${td} text-end font-mono`}>{money(l.netAmount, selected.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {creating && <CreateSalesOrderDialog onClose={() => setCreating(false)} />}
      {pending && dialog && (
        <ReasonDialog
          title={dialog.title}
          label={dialog.label}
          required={dialog.required}
          submitLabel={dialog.submit}
          onClose={() => setPending(null)}
          onSubmit={text => {
            const o = pending.order;
            switch (pending.kind) {
              case 'approve-credit':
                return act((api, s) => api.approveCredit(o.id, text || undefined, s), `Credit hold on ${o.number} released`);
              case 'reject-credit':
                return act((api, s) => api.rejectCredit(o.id, text, s), `${o.number} rejected and back in draft`);
              case 'close':
                return act((api, s) => api.closeOrder(o.id, text, s), `${o.number} closed`);
              default:
                return act((api, s) => api.cancelOrder(o.id, text, s), `${o.number} cancelled`);
            }
          }}
        />
      )}
    </div>
  );
};
