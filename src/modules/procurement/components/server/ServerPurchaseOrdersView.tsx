// 05.05 Purchase orders on the AFE API (plan T-17b). Draft → submitted → approved by someone else within their limit →
// issued to the supplier; every step, the totals and the VAT are decided by the server.

import React, { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { FormModal } from '@/src/components/common/FormModal';
import { SelectField, TextAreaField, TextField } from '@/src/components/common/FormField';
import type { ApiPurchaseOrder, PurchaseOrderDraft } from '../../types/p2pApi';
import { actionButton, FxNote, inputClass, money, panel, primaryButton, qty, ReasonDialog, ServerStatus, td, th, today } from './serverShared';
import { ServerLoadState, useServer, useServerAction } from './serverHooks';

type Line = PurchaseOrderDraft['lines'][number];
const blankLine = (taxCode: string): Line => ({ description: '', quantity: '1', uom: 'EA', unitPrice: '', taxCode, accountCode: '', costCenter: '', lineType: 'GOODS', inspectionRequired: false });
const DECIMAL = /^\d+(\.\d+)?$/;

const CreatePurchaseOrderDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { data } = useServer();
  const { act, busy } = useServerAction();
  const suppliers = data.suppliers.filter(s => s.status === 'ACTIVE');
  const taxCodes = data.taxCodes.filter(t => t.isActive);
  const accounts = data.accounts.filter(a => a.isActive && a.isPostable && (a.accountClass === 'EXPENSE' || a.accountClass === 'ASSET'));
  // Without Finance access the codes cannot be listed: the form then starts from the standard-rated code and takes what is
  // typed; the server refuses a code that does not exist or is not in force.
  const defaultTax = taxCodes.find(t => t.code === 'VAT-STD')?.code ?? taxCodes[0]?.code ?? 'VAT-STD';
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? '');
  // T-17f (D-76): the order takes the supplier's currency; in a foreign currency it is approved for its base equivalent.
  const baseCurrency = data.reconciliation?.currency ?? 'OMR';
  const currency = suppliers.find(s => s.id === supplierId)?.currency ?? baseCurrency;
  const [orderDate, setOrderDate] = useState(today());
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>([blankLine(defaultTax)]);
  const [errors, setErrors] = useState<string[]>([]);

  const setLine = (index: number, patch: Partial<Line>) => setLines(prev => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  // A preview only: the server computes the stored amounts and VAT with exact decimals.
  const preview = lines.reduce((sum, l) => sum + (DECIMAL.test(l.quantity) && DECIMAL.test(l.unitPrice) ? Number(l.quantity) * Number(l.unitPrice) : 0), 0);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found: string[] = [];
    if (!supplierId) found.push('Choose a supplier.');
    lines.forEach((l, i) => {
      if (!l.description.trim()) found.push(`Line ${i + 1}: enter a description.`);
      if (!DECIMAL.test(l.quantity) || Number(l.quantity) <= 0) found.push(`Line ${i + 1}: enter a quantity above zero.`);
      if (!DECIMAL.test(l.unitPrice)) found.push(`Line ${i + 1}: enter a unit price.`);
      if (!l.taxCode.trim()) found.push(`Line ${i + 1}: choose a VAT code.`);
      if (!l.accountCode.trim()) found.push(`Line ${i + 1}: choose an expense or asset account.`);
    });
    setErrors(found);
    if (found.length > 0) return;
    const draft: PurchaseOrderDraft = {
      supplierId,
      orderDate,
      notes: notes.trim() || undefined,
      lines: lines.map(l => ({ ...l, description: l.description.trim(), uom: l.uom.trim() || 'EA', costCenter: l.costCenter?.trim() || undefined, inspectionRequired: l.lineType !== 'SERVICE' && !!l.inspectionRequired }))
    };
    if (await act((api, scope) => api.createPurchaseOrder(draft, scope), 'Purchase order saved as a draft')) onClose();
  };

  return (
    <FormModal isOpen onClose={onClose} title="New purchase order" subtitle="Saved on the server as a draft. OMR only." onSubmit={submit} submitLabel="Save draft" isSubmitting={busy} maxWidth="4xl">
      {errors.length > 0 && (
        <ul role="alert" className="px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 list-disc ps-6">
          {errors.map(m => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <SelectField
          label="Supplier"
          required
          value={supplierId}
          onChange={e => setSupplierId(e.target.value)}
          placeholder={suppliers.length ? undefined : 'No active supplier'}
          options={suppliers.map(s => ({ value: s.id, label: `${s.code} · ${s.name}${s.currency !== baseCurrency ? ` (${s.currency})` : ''}` }))}
        />
        <TextField label="Order date" type="date" required value={orderDate} onChange={e => setOrderDate(e.target.value)} />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px]">
          <thead>
            <tr>
              <th className={th}>Type</th>
              <th className={th}>Description</th>
              <th className={th}>Qty</th>
              <th className={th}>UoM</th>
              <th className={th}>Unit price</th>
              <th className={th}>VAT code</th>
              <th className={th}>Account</th>
              <th className={th}>Cost centre</th>
              <th className={th}>Inspect</th>
              <th className={th}>
                <span className="sr-only">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td className="p-1 w-24">
                  <select aria-label={`Line ${i + 1} type`} className={inputClass} value={l.lineType ?? 'GOODS'} onChange={e => setLine(i, { lineType: e.target.value as Line['lineType'], ...(e.target.value === 'SERVICE' ? { inspectionRequired: false } : {}) })}>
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
                    <select aria-label={`Line ${i + 1} account`} className={inputClass} value={l.accountCode} onChange={e => setLine(i, { accountCode: e.target.value })}>
                      <option value="">Choose…</option>
                      {accounts.map(a => (
                        <option key={a.code} value={a.code}>
                          {a.code} · {a.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input aria-label={`Line ${i + 1} account`} className={inputClass} value={l.accountCode} onChange={e => setLine(i, { accountCode: e.target.value })} />
                  )}
                </td>
                <td className="p-1 w-24">
                  <input aria-label={`Line ${i + 1} cost centre`} className={inputClass} value={l.costCenter ?? ''} onChange={e => setLine(i, { costCenter: e.target.value })} />
                </td>
                <td className="p-1 w-14 text-center">
                  <input
                    type="checkbox"
                    aria-label={`Line ${i + 1} needs inspection`}
                    className="w-4 h-4 accent-indigo-600"
                    disabled={l.lineType === 'SERVICE'}
                    checked={!!l.inspectionRequired && l.lineType !== 'SERVICE'}
                    onChange={e => setLine(i, { inspectionRequired: e.target.checked })}
                  />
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
          Net before VAT (preview): <strong>{money(String(preview), currency)}</strong>
        </span>
      </div>
      {currency !== baseCurrency && (
        <p className="px-3 py-2 rounded-lg bg-sky-50 dark:bg-sky-500/10 text-sky-800 dark:text-sky-300">
          This supplier invoices in {currency}. The order is priced in {currency} and approved for its {baseCurrency} equivalent at the rate in force on the order date;
          receipts and invoices use the rates of their own dates, and the difference goes to the FX gain or loss account.
        </p>
      )}
      {(taxCodes.length === 0 || accounts.length === 0) && (
        <p className="text-slate-500 dark:text-slate-400">
          Your role cannot read the Finance {taxCodes.length === 0 ? 'VAT codes' : ''}
          {taxCodes.length === 0 && accounts.length === 0 ? ' and ' : ''}
          {accounts.length === 0 ? 'chart of accounts' : ''}: type the codes; the server checks them.
        </p>
      )}
      <TextAreaField label="Notes" value={notes} onChange={e => setNotes(e.target.value)} rows={2} />
    </FormModal>
  );
};

type Pending = { po: ApiPurchaseOrder; kind: 'reject' | 'cancel' | 'close' };

export const ServerPurchaseOrdersView: React.FC = () => {
  const { data, status } = useServer();
  const { act, busy } = useServerAction();
  const [creating, setCreating] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const selected = useMemo(() => data.purchaseOrders.find(p => p.id === selectedId) ?? null, [data.purchaseOrders, selectedId]);

  const actions = (po: ApiPurchaseOrder) => (
    <div className="flex flex-wrap gap-1.5">
      {po.status === 'DRAFT' && (
        <button type="button" disabled={busy} className={actionButton} onClick={() => void act((api, s) => api.submitPurchaseOrder(po.id, s), `${po.number} submitted for approval`)}>
          Submit
        </button>
      )}
      {po.status === 'SUBMITTED' && (
        <>
          <button type="button" disabled={busy} className={actionButton} onClick={() => void act((api, s) => api.approvePurchaseOrder(po.id, undefined, s), `${po.number} approved`)}>
            Approve
          </button>
          <button type="button" disabled={busy} className={actionButton} onClick={() => setPending({ po, kind: 'reject' })}>
            Reject
          </button>
        </>
      )}
      {po.status === 'APPROVED' && (
        <button type="button" disabled={busy} className={actionButton} onClick={() => void act((api, s) => api.issuePurchaseOrder(po.id, s), `${po.number} issued to the supplier`)}>
          Issue
        </button>
      )}
      {po.status === 'ISSUED' && (
        <button type="button" disabled={busy} className={actionButton} onClick={() => setPending({ po, kind: 'close' })}>
          Close
        </button>
      )}
      {(po.status === 'DRAFT' || po.status === 'SUBMITTED' || po.status === 'APPROVED') && (
        <button type="button" disabled={busy} className={actionButton} onClick={() => setPending({ po, kind: 'cancel' })}>
          Cancel
        </button>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <ServerLoadState />
      <div className={panel}>
        <div className="px-4 py-3 flex items-center justify-between border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Purchase orders</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">From the server. Approval needs another user with the right permission and limit. An issued order closes once everything received is invoiced; closing is final.</p>
          </div>
          <button type="button" className={primaryButton} disabled={status !== 'ready'} onClick={() => setCreating(true)}>
            <Plus className="w-3.5 h-3.5 inline me-1" />
            New purchase order
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px]">
            <thead className="bg-slate-50 dark:bg-slate-800/60">
              <tr>
                <th className={th}>Number</th>
                <th className={th}>Supplier</th>
                <th className={th}>Order date</th>
                <th className={th}>Status</th>
                <th className={`${th} text-end`}>Net</th>
                <th className={`${th} text-end`}>VAT</th>
                <th className={`${th} text-end`}>Gross</th>
                <th className={th}>Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.purchaseOrders.length === 0 && status === 'ready' && (
                <tr>
                  <td className={td} colSpan={8}>
                    No purchase orders yet.
                  </td>
                </tr>
              )}
              {data.purchaseOrders.map(po => (
                <tr key={po.id} className={selectedId === po.id ? 'bg-indigo-50/60 dark:bg-indigo-500/10' : undefined}>
                  <td className={td}>
                    <button type="button" className="font-mono font-semibold text-indigo-700 dark:text-indigo-300 hover:underline" onClick={() => setSelectedId(po.id === selectedId ? null : po.id)}>
                      {po.number}
                    </button>
                  </td>
                  <td className={td}>{po.supplierName}</td>
                  <td className={td}>{po.orderDate}</td>
                  <td className={td}>
                    <ServerStatus value={po.status} />
                  </td>
                  <td className={`${td} text-end font-mono`}>{money(po.netTotal, po.currency)}</td>
                  <td className={`${td} text-end font-mono`}>{money(po.vatTotal, po.currency)}</td>
                  <td className={`${td} text-end font-mono font-semibold`}>
                    {money(po.grossTotal, po.currency)}
                    <FxNote rate={po.exchangeRate} base={po.baseGrossTotal} baseCurrency={data.reconciliation?.currency} />
                  </td>
                  <td className={td}>{actions(po)}</td>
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
              {selected.number} · {selected.supplierName}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Created by {selected.createdByLabel}
              {selected.approvedByLabel ? ` · approved by ${selected.approvedByLabel}` : ''}
              {selected.issuedAt ? ` · issued ${selected.issuedAt.slice(0, 10)}` : ''}
              {selected.requisitionNumber ? ` · from requisition ${selected.requisitionNumber}` : ''}
              {selected.closedAt ? ` · closed ${selected.closedAt.slice(0, 10)} by ${selected.closedByLabel ?? ''}: ${selected.closeReason ?? ''}` : ''}
              {selected.notes ? ` · ${selected.notes}` : ''}
            </p>
            {selected.exchangeRate && Number(selected.exchangeRate) !== 1 && (
              <p className="text-xs text-sky-800 dark:text-sky-300 mt-1">
                In {selected.currency} at {Number(selected.exchangeRate)} on {selected.orderDate}: approved for {money(selected.baseGrossTotal, data.reconciliation?.currency ?? 'OMR')}. Goods received are carried on GR/IR in{' '}
                {data.reconciliation?.currency ?? 'OMR'} ({money(String(selected.lines.reduce((sum, l) => sum + Number(l.receivedBase ?? 0) - Number(l.clearedBase ?? 0), 0)), data.reconciliation?.currency ?? 'OMR')} not yet invoiced).
              </p>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead className="bg-slate-50 dark:bg-slate-800/60">
                <tr>
                  <th className={th}>#</th>
                  <th className={th}>Description</th>
                  <th className={`${th} text-end`}>Ordered</th>
                  <th className={`${th} text-end`}>Unit price</th>
                  <th className={th}>VAT</th>
                  <th className={th}>Account</th>
                  <th className={`${th} text-end`}>Received</th>
                  <th className={`${th} text-end`}>Invoiced</th>
                  {selected.status === 'CLOSED' && <th className={`${th} text-end`}>Short-closed</th>}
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
                      {l.inspectionRequired && <span className="ms-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">Needs inspection</span>}
                    </td>
                    <td className={`${td} text-end`}>
                      {qty(l.quantity)} {l.uom}
                    </td>
                    <td className={`${td} text-end font-mono`}>{l.unitPrice}</td>
                    <td className={td}>{l.taxCode}</td>
                    <td className={td}>
                      {l.accountCode}
                      {l.costCenter ? ` · ${l.costCenter}` : ''}
                    </td>
                    <td className={`${td} text-end`}>{qty(l.receivedQty)}</td>
                    <td className={`${td} text-end`}>{qty(l.invoicedQty)}</td>
                    {selected.status === 'CLOSED' && <td className={`${td} text-end`}>{qty(String(Math.max(0, Number(l.quantity) - Number(l.receivedQty))))}</td>}
                    <td className={`${td} text-end font-mono`}>{money(l.netAmount, selected.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {creating && <CreatePurchaseOrderDialog onClose={() => setCreating(false)} />}
      {pending && (
        <ReasonDialog
          title={`${pending.kind === 'reject' ? 'Reject' : pending.kind === 'close' ? 'Close' : 'Cancel'} ${pending.po.number}`}
          label={pending.kind === 'reject' ? 'Why is it rejected?' : pending.kind === 'close' ? 'Why is it closed? Quantities never received are short-closed; closing is final.' : 'Why is it cancelled?'}
          required
          submitLabel={pending.kind === 'reject' ? 'Reject' : pending.kind === 'close' ? 'Close order' : 'Cancel order'}
          onClose={() => setPending(null)}
          onSubmit={text =>
            pending.kind === 'reject'
              ? act((api, s) => api.rejectPurchaseOrder(pending.po.id, text, s), `${pending.po.number} rejected`)
              : pending.kind === 'close'
                ? act((api, s) => api.closePurchaseOrder(pending.po.id, text, s), `${pending.po.number} closed`)
                : act((api, s) => api.cancelPurchaseOrder(pending.po.id, text, s), `${pending.po.number} cancelled`)
          }
        />
      )}
    </div>
  );
};
