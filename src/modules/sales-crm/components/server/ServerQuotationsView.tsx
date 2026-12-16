// 06.05 Sales quotations on the AFE API (plan T-18e, defaults D-111 to D-115). Draft → submitted for one approval on the gross
// (by a quotation approver other than its creator, within their limit) → approved → converted whole into a draft sales order no
// later than its last valid day. The order is then credit-checked when it is submitted. Every amount is computed by the server.

import React, { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { FxNote, actionButton, money, panel, primaryButton, qty, ReasonDialog, ServerStatus, td, th } from '@/src/modules/procurement/components/server/serverShared';
import type { ApiSalesQuotation } from '../../types/o2cApi';
import { ServerLoadState, useServer, useServerAction } from './serverHooks';
import { CreateSalesOrderDialog } from './ServerSalesOrdersView';

type Pending = { quote: ApiSalesQuotation; kind: 'approve' | 'reject' | 'cancel' | 'convert' };

export const ServerQuotationsView: React.FC = () => {
  const { data, status } = useServer();
  const { act, busy } = useServerAction();
  const [creating, setCreating] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const selected = useMemo(() => data.quotations.find(q => q.id === selectedId) ?? null, [data.quotations, selectedId]);
  const orderNumber = (orderId: string | null) => data.orders.find(o => o.id === orderId)?.number ?? '';

  const actions = (q: ApiSalesQuotation) => (
    <div className="flex flex-wrap gap-1.5">
      {q.status === 'DRAFT' && !q.expired && (
        <button type="button" disabled={busy} className={actionButton} onClick={() => void act((api, s) => api.submitQuotation(q.id, s), `${q.number} submitted for approval`)}>
          Submit
        </button>
      )}
      {q.status === 'SUBMITTED' && (
        <>
          <button type="button" disabled={busy} className={actionButton} onClick={() => setPending({ quote: q, kind: 'approve' })}>
            Approve
          </button>
          <button type="button" disabled={busy} className={actionButton} onClick={() => setPending({ quote: q, kind: 'reject' })}>
            Reject
          </button>
        </>
      )}
      {q.status === 'APPROVED' && !q.expired && (
        <button type="button" disabled={busy} className={actionButton} onClick={() => setPending({ quote: q, kind: 'convert' })}>
          Convert to order
        </button>
      )}
      {(q.status === 'DRAFT' || q.status === 'SUBMITTED' || q.status === 'APPROVED') && (
        <button type="button" disabled={busy} className={actionButton} onClick={() => setPending({ quote: q, kind: 'cancel' })}>
          Cancel
        </button>
      )}
    </div>
  );

  const dialog = pending
    ? {
        approve: { title: `Approve ${pending.quote.number}`, label: `Note (optional). Gross ${money(pending.quote.grossTotal, pending.quote.currency)}${pending.quote.currency !== 'OMR' ? ` (OMR ${pending.quote.baseGrossTotal} for the approval limit)` : ''}, largest discount ${Number(pending.quote.maxDiscountPercent)}%.`, required: false, submit: 'Approve quotation' },
        reject: { title: `Reject ${pending.quote.number}`, label: 'Why is it rejected? The quotation returns to draft.', required: true, submit: 'Reject' },
        cancel: { title: `Cancel ${pending.quote.number}`, label: 'Why is it cancelled (for example, the customer declined)?', required: true, submit: 'Cancel quotation' },
        convert: { title: `Convert ${pending.quote.number} into a sales order`, label: `Order date (YYYY-MM-DD), empty for today. Valid until ${pending.quote.validUntil}.`, required: false, submit: 'Create draft order' }
      }[pending.kind]
    : null;

  return (
    <div className="space-y-4">
      <ServerLoadState />
      <div className={panel}>
        <div className="px-4 py-3 flex items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Sales quotations</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              From the server. Every quotation is approved once, by an approver other than its creator, before it becomes a sales order. Valid for up to 90 days.
            </p>
          </div>
          <button type="button" className={primaryButton} disabled={status !== 'ready'} onClick={() => setCreating(true)}>
            <Plus className="w-3.5 h-3.5 inline me-1" />
            New quotation
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[880px]">
            <thead className="bg-slate-50 dark:bg-slate-800/60">
              <tr>
                <th className={th}>Number</th>
                <th className={th}>Customer</th>
                <th className={th}>Date</th>
                <th className={th}>Valid until</th>
                <th className={th}>Status</th>
                <th className={`${th} text-end`}>Max disc. %</th>
                <th className={`${th} text-end`}>Gross</th>
                <th className={th}>Order</th>
                <th className={th}>Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.quotations.length === 0 && status === 'ready' && (
                <tr>
                  <td className={td} colSpan={9}>
                    No quotations yet.
                  </td>
                </tr>
              )}
              {data.quotations.map(q => (
                <tr key={q.id} className={selectedId === q.id ? 'bg-indigo-50/60 dark:bg-indigo-500/10' : undefined}>
                  <td className={td}>
                    <button type="button" className="font-mono font-semibold text-indigo-700 dark:text-indigo-300 hover:underline" onClick={() => setSelectedId(q.id === selectedId ? null : q.id)}>
                      {q.number}
                    </button>
                  </td>
                  <td className={td} dir="auto">
                    {q.customerName}
                  </td>
                  <td className={td}>{q.quoteDate}</td>
                  <td className={td}>
                    {q.validUntil}
                    {q.expired && <span className="ms-1.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300">Expired</span>}
                  </td>
                  <td className={td}>
                    <ServerStatus value={q.status} />
                  </td>
                  <td className={`${td} text-end`}>{Number(q.maxDiscountPercent)}</td>
                  <td className={`${td} text-end font-mono font-semibold`}>{money(q.grossTotal, q.currency)}
                    <FxNote rate={q.exchangeRate} base={q.baseGrossTotal} />
                  </td>
                  <td className={`${td} font-mono`}>{orderNumber(q.orderId)}</td>
                  <td className={td}>{actions(q)}</td>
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
              {selected.approvedByLabel ? ` · approved by ${selected.approvedByLabel}` : ''}
              {selected.cancelReason ? ` · cancelled: ${selected.cancelReason}` : ''}
              {selected.notes ? ` · ${selected.notes}` : ''}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead className="bg-slate-50 dark:bg-slate-800/60">
                <tr>
                  <th className={th}>#</th>
                  <th className={th}>Description</th>
                  <th className={`${th} text-end`}>Quantity</th>
                  <th className={`${th} text-end`}>Unit price</th>
                  <th className={`${th} text-end`}>Disc. %</th>
                  <th className={th}>VAT</th>
                  <th className={th}>Account</th>
                  <th className={`${th} text-end`}>Net</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {selected.lines.map(l => (
                  <tr key={l.id}>
                    <td className={td}>{l.lineNo}</td>
                    <td className={td}>{l.description}</td>
                    <td className={`${td} text-end`}>
                      {qty(l.quantity)} {l.uom}
                    </td>
                    <td className={`${td} text-end font-mono`}>{l.unitPrice}</td>
                    <td className={`${td} text-end`}>{Number(l.discountPercent)}</td>
                    <td className={td}>{l.taxCode}</td>
                    <td className={td}>{l.accountCode}</td>
                    <td className={`${td} text-end font-mono`}>{money(l.netAmount, selected.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {creating && <CreateSalesOrderDialog kind="quotation" onClose={() => setCreating(false)} />}
      {pending && dialog && (
        <ReasonDialog
          title={dialog.title}
          label={dialog.label}
          required={dialog.required}
          submitLabel={dialog.submit}
          onClose={() => setPending(null)}
          onSubmit={text => {
            const q = pending.quote;
            switch (pending.kind) {
              case 'approve':
                return act((api, s) => api.approveQuotation(q.id, text || undefined, s), `${q.number} approved`);
              case 'reject':
                return act((api, s) => api.rejectQuotation(q.id, text, s), `${q.number} rejected and back in draft`);
              case 'convert':
                return act((api, s) => api.convertQuotation(q.id, text.trim() || undefined, s), `${q.number} converted into a draft sales order`);
              default:
                return act((api, s) => api.cancelQuotation(q.id, text, s), `${q.number} cancelled`);
            }
          }}
        />
      )}
    </div>
  );
};
