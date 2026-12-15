// 05.06 Goods receipts on the AFE API (plan T-17b). A receipt against an issued purchase order is saved as a draft, then
// posted: the server books the GR/IR accrual (rule P2P-GRN-1) and refuses quantities above what is still open. T-17e: a
// service line is confirmed (no rejected quantity), a line that needs inspection is inspected by someone other than the
// receiver before the receipt posts, and a draft can be cancelled.

import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { FormModal } from '@/src/components/common/FormModal';
import { SelectField, TextField } from '@/src/components/common/FormField';
import type { ApiGoodsReceipt, GoodsReceiptDraft, ReceiptInspection } from '../../types/p2pApi';
import { actionButton, FxNote, inputClass, money, panel, primaryButton, qty, ReasonDialog, ServerStatus, td, th, today } from './serverShared';
import { ServerLoadState, useServer, useServerAction } from './serverHooks';

const DECIMAL = /^\d+(\.\d+)?$/;
/** What is still open on a line, for the form's default only; the server checks the real figure when posting. */
const open = (ordered: string, received: string) => Math.max(0, Number(ordered) - Number(received));

const CreateReceiptDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { data } = useServer();
  const { act, busy } = useServerAction();
  const orders = data.purchaseOrders.filter(p => p.status === 'ISSUED');
  const [poId, setPoId] = useState(orders[0]?.id ?? '');
  const po = orders.find(p => p.id === poId);
  const [receiptDate, setReceiptDate] = useState(today());
  const [deliveryNote, setDeliveryNote] = useState('');
  const [accepted, setAccepted] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const valueFor = (lineId: string, fallback: number) => accepted[lineId] ?? String(fallback);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!po) return setErrors(['Choose an issued purchase order.']);
    const lines: GoodsReceiptDraft['lines'] = [];
    const found: string[] = [];
    po.lines.forEach(l => {
      const value = valueFor(l.id, open(l.quantity, l.receivedQty)).trim();
      if (!DECIMAL.test(value)) found.push(`Line ${l.lineNo}: enter the quantity received (0 if none).`);
      else if (Number(value) > 0) lines.push({ poLineId: l.id, quantityAccepted: value });
    });
    if (found.length === 0 && lines.length === 0) found.push('Enter a received quantity on at least one line.');
    setErrors(found);
    if (found.length > 0) return;
    const draft: GoodsReceiptDraft = { poId: po.id, receiptDate, deliveryNote: deliveryNote.trim() || undefined, lines };
    if (await act((api, scope) => api.createReceipt(draft, scope), 'Goods receipt saved as a draft')) onClose();
  };

  return (
    <FormModal isOpen onClose={onClose} title="New goods receipt" subtitle="Against an issued purchase order. Post it to book the accrual." onSubmit={submit} submitLabel="Save draft" isSubmitting={busy} maxWidth="2xl">
      {errors.length > 0 && (
        <ul role="alert" className="px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 list-disc ps-6">
          {errors.map(m => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <SelectField
          label="Purchase order"
          required
          value={poId}
          onChange={e => {
            setPoId(e.target.value);
            setAccepted({});
          }}
          placeholder={orders.length ? undefined : 'No issued purchase order'}
          options={orders.map(p => ({ value: p.id, label: `${p.number} · ${p.supplierName}` }))}
        />
        <TextField label="Receipt date" type="date" required value={receiptDate} onChange={e => setReceiptDate(e.target.value)} />
        <TextField label="Delivery note" value={deliveryNote} onChange={e => setDeliveryNote(e.target.value)} />
      </div>
      {po && (
        <table className="w-full">
          <thead>
            <tr>
              <th className={th}>#</th>
              <th className={th}>Description</th>
              <th className={`${th} text-end`}>Ordered</th>
              <th className={`${th} text-end`}>Received before</th>
              <th className={th}>Received or confirmed now</th>
            </tr>
          </thead>
          <tbody>
            {po.lines.map(l => (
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
                <td className={`${td} text-end`}>{qty(l.receivedQty)}</td>
                <td className="p-1 w-32">
                  <input
                    aria-label={`Line ${l.lineNo} quantity received now`}
                    inputMode="decimal"
                    className={inputClass}
                    value={valueFor(l.id, open(l.quantity, l.receivedQty))}
                    onChange={e => setAccepted(prev => ({ ...prev, [l.id]: e.target.value }))}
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

/** Splits each pending line's delivered quantity into accepted and rejected (D-72); only the accepted part posts. */
const InspectDialog: React.FC<{ receipt: ApiGoodsReceipt; onClose: () => void }> = ({ receipt, onClose }) => {
  const { act, busy } = useServerAction();
  const pending = receipt.lines.filter(l => l.inspection === 'PENDING');
  const delivered = (l: (typeof pending)[number]) => Number(l.quantityAccepted) + Number(l.quantityRejected);
  const [rejected, setRejected] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<string[]>([]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found: string[] = [];
    const lines: ReceiptInspection['lines'] = [];
    pending.forEach(l => {
      const value = (rejected[l.id] ?? '0').trim();
      if (!DECIMAL.test(value) || Number(value) > delivered(l)) found.push(`Line ${l.lineNo}: the rejected quantity must be between 0 and the ${qty(String(delivered(l)))} delivered.`);
      else lines.push({ lineId: l.id, quantityAccepted: String(Math.round((delivered(l) - Number(value)) * 1000) / 1000), quantityRejected: value, note: notes[l.id]?.trim() || undefined });
    });
    setErrors(found);
    if (found.length > 0) return;
    if (await act((api, s) => api.inspectReceipt(receipt.id, { lines }, s), `${receipt.number} inspected`)) onClose();
  };

  return (
    <FormModal isOpen onClose={onClose} title={`Inspect ${receipt.number}`} subtitle="Someone other than the receiver records what passed. Accepted plus rejected must equal what was delivered." onSubmit={submit} submitLabel="Record inspection" isSubmitting={busy} maxWidth="2xl">
      {errors.length > 0 && (
        <ul role="alert" className="px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 list-disc ps-6">
          {errors.map(m => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
      <table className="w-full">
        <thead>
          <tr>
            <th className={th}>#</th>
            <th className={th}>Description</th>
            <th className={`${th} text-end`}>Delivered</th>
            <th className={th}>Rejected</th>
            <th className={`${th} text-end`}>Accepted</th>
            <th className={th}>Note</th>
          </tr>
        </thead>
        <tbody>
          {pending.map(l => {
            const value = rejected[l.id] ?? '0';
            const accepted = DECIMAL.test(value.trim()) ? delivered(l) - Number(value) : null;
            return (
              <tr key={l.id}>
                <td className={td}>{l.lineNo}</td>
                <td className={td}>{l.description}</td>
                <td className={`${td} text-end`}>{qty(String(delivered(l)))}</td>
                <td className="p-1 w-28">
                  <input aria-label={`Line ${l.lineNo} quantity rejected`} inputMode="decimal" className={inputClass} value={value} onChange={e => setRejected(prev => ({ ...prev, [l.id]: e.target.value }))} />
                </td>
                <td className={`${td} text-end font-mono`}>{accepted === null || accepted < 0 ? '—' : qty(String(accepted))}</td>
                <td className="p-1">
                  <input aria-label={`Line ${l.lineNo} inspection note`} className={inputClass} value={notes[l.id] ?? ''} onChange={e => setNotes(prev => ({ ...prev, [l.id]: e.target.value }))} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </FormModal>
  );
};

const inspectionLabel = (l: ApiGoodsReceipt['lines'][number]) => {
  if (l.inspection === 'PENDING') return <span className="ms-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">Pending inspection</span>;
  if (l.inspection === 'INSPECTED')
    return (
      <span className="ms-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300" title={l.inspectionNote || undefined}>
        Inspected by {l.inspectedByLabel}
      </span>
    );
  return null;
};

export const ServerGoodsReceiptsView: React.FC = () => {
  const { data, status } = useServer();
  const { act, busy } = useServerAction();
  const [creating, setCreating] = useState(false);
  const [reversing, setReversing] = useState<ApiGoodsReceipt | null>(null);
  const [inspecting, setInspecting] = useState<ApiGoodsReceipt | null>(null);
  const [cancelling, setCancelling] = useState<ApiGoodsReceipt | null>(null);
  const valueOf = (r: ApiGoodsReceipt) => String(r.lines.reduce((sum, l) => sum + Number(l.value), 0));
  // T-17f (D-79): a receipt in a foreign currency is carried on GR/IR in the base currency at the rate of its date.
  const baseValueOf = (r: ApiGoodsReceipt) => String(r.lines.reduce((sum, l) => sum + Number(l.baseValue ?? l.value), 0));

  return (
    <div className="space-y-4">
      <ServerLoadState />
      <div className={panel}>
        <div className="px-4 py-3 flex items-center justify-between border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Goods receipts</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">From the server. Posting books the receipt to GR/IR; services are confirmed, lines that need inspection are inspected first, and a receipt already invoiced cannot be reversed.</p>
          </div>
          <button type="button" className={primaryButton} disabled={status !== 'ready'} onClick={() => setCreating(true)}>
            <Plus className="w-3.5 h-3.5 inline me-1" />
            New goods receipt
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px]">
            <thead className="bg-slate-50 dark:bg-slate-800/60">
              <tr>
                <th className={th}>Number</th>
                <th className={th}>Purchase order</th>
                <th className={th}>Date</th>
                <th className={th}>Delivery note</th>
                <th className={th}>Status</th>
                <th className={th}>Lines</th>
                <th className={`${th} text-end`}>Value</th>
                <th className={th}>Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.receipts.length === 0 && status === 'ready' && (
                <tr>
                  <td className={td} colSpan={8}>
                    No goods receipts yet.
                  </td>
                </tr>
              )}
              {data.receipts.map(r => (
                <tr key={r.id}>
                  <td className={`${td} font-mono font-semibold`}>{r.number}</td>
                  <td className={`${td} font-mono`}>{r.poNumber}</td>
                  <td className={td}>{r.receiptDate}</td>
                  <td className={td}>{r.deliveryNote || '—'}</td>
                  <td className={td}>
                    <ServerStatus value={r.status} />
                  </td>
                  <td className={td}>
                    {r.lines.map(l => (
                      <div key={l.id}>
                        {l.poLineNo}. {l.description}
                        {l.lineType === 'SERVICE' ? ' (service confirmed)' : ''}: {qty(l.quantityAccepted)}
                        {Number(l.quantityRejected) > 0 && <span className="text-rose-700 dark:text-rose-300"> · {qty(l.quantityRejected)} rejected</span>}
                        {inspectionLabel(l)}
                      </div>
                    ))}
                  </td>
                  <td className={`${td} text-end font-mono`}>
                    {r.status === 'DRAFT' && r.currency && r.currency !== (data.reconciliation?.currency ?? 'OMR') ? (
                      <span className="text-xs text-slate-500 dark:text-slate-400">{r.currency}, valued at the rate of the receipt date when posted</span>
                    ) : (
                      <>
                        {money(valueOf(r), r.currency)}
                        <FxNote rate={r.exchangeRate} base={baseValueOf(r)} baseCurrency={data.reconciliation?.currency} label="GR/IR" />
                      </>
                    )}
                  </td>
                  <td className={td}>
                    <div className="flex flex-wrap gap-1.5">
                      {r.status === 'DRAFT' && r.lines.some(l => l.inspection === 'PENDING') && (
                        <button type="button" disabled={busy} className={actionButton} onClick={() => setInspecting(r)}>
                          Inspect
                        </button>
                      )}
                      {r.status === 'DRAFT' && (
                        <button type="button" disabled={busy} className={actionButton} onClick={() => void act((api, s) => api.postReceipt(r.id, s), `${r.number} posted`)}>
                          Post
                        </button>
                      )}
                      {r.status === 'DRAFT' && (
                        <button type="button" disabled={busy} className={actionButton} onClick={() => setCancelling(r)}>
                          Cancel
                        </button>
                      )}
                      {r.status === 'POSTED' && (
                        <button type="button" disabled={busy} className={actionButton} onClick={() => setReversing(r)}>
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
      {creating && <CreateReceiptDialog onClose={() => setCreating(false)} />}
      {inspecting && <InspectDialog receipt={inspecting} onClose={() => setInspecting(null)} />}
      {cancelling && (
        <ReasonDialog
          title={`Cancel ${cancelling.number}`}
          label="Why is it cancelled?"
          required
          submitLabel="Cancel receipt"
          onClose={() => setCancelling(null)}
          onSubmit={text => act((api, s) => api.cancelReceipt(cancelling.id, text, s), `${cancelling.number} cancelled`)}
        />
      )}
      {reversing && (
        <ReasonDialog
          title={`Reverse ${reversing.number}`}
          label="Why is it reversed?"
          required
          submitLabel="Reverse"
          onClose={() => setReversing(null)}
          onSubmit={text => act((api, s) => api.reverseReceipt(reversing.id, text, s), `${reversing.number} reversed`)}
        />
      )}
    </div>
  );
};
