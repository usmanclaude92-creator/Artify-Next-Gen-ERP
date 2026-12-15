// Customer credit notes on the AFE API (plan T-18d, defaults D-106 to D-110). A credit note credits quantities of one posted
// invoice's lines at that invoice's price and VAT; it is posted by another person (Dr revenue, Dr output VAT, Cr AR control,
// numbered then) and applied to its invoice first; what the invoice no longer owes stays a credit to apply to other invoices.
// A line can record that the goods came back, which takes them off the order. Used by Sales 06.07 and Finance 16.03.

import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { FormModal } from '@/src/components/common/FormModal';
import { SelectField, TextField } from '@/src/components/common/FormField';
import { actionButton, inputClass, money, panel, primaryButton, qty, ReasonDialog, ServerStatus, td, th, today } from '@/src/modules/procurement/components/server/serverShared';
import type { ApiCustomerCreditNote, O2CSnapshot } from '../../types/o2cApi';
import type { ReceiptAct } from './ServerReceiptsSection';

const DECIMAL = /^\d+(\.\d{1,3})?$/;
const noteLabel = (n: ApiCustomerCreditNote) => n.number ?? `Draft credit note (${n.invoiceNumber})`;

/** What each invoice line may still be credited: its quantity less what posted credit notes took. */
const creditable = (data: O2CSnapshot, invoiceId: string, lineId: string, quantity: string) =>
  Number(quantity) -
  data.creditNotes
    .filter(n => n.invoiceId === invoiceId && n.status === 'POSTED')
    .flatMap(n => n.lines)
    .filter(l => l.invoiceLineId === lineId)
    .reduce((sum, l) => sum + Number(l.quantity), 0);

const NewCreditNoteDialog: React.FC<{ data: O2CSnapshot; act: ReceiptAct; busy: boolean; onClose: () => void }> = ({ data, act, busy, onClose }) => {
  const invoices = data.invoices.filter(i => i.status === 'POSTED');
  const [invoiceId, setInvoiceId] = useState(invoices[0]?.id ?? '');
  const [creditDate, setDate] = useState(today());
  const [reason, setReason] = useState('');
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [returned, setReturned] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const invoice = invoices.find(i => i.id === invoiceId);
  const order = data.orders.find(o => o.id === invoice?.orderId);
  const isGoods = (orderLineId: string) => order?.lines.find(l => l.id === orderLineId)?.lineType === 'GOODS';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found: string[] = [];
    if (!invoice) found.push('Choose a posted invoice.');
    if (reason.trim().length < 3) found.push('Give the reason for the credit (at least 3 characters).');
    const lines = (invoice?.lines ?? [])
      .map(l => ({ invoiceLineId: l.id, quantity: (quantities[l.id] ?? '').trim(), ...(returned[l.id] ? { goodsReturned: true } : {}) }))
      .filter(l => l.quantity !== '' && Number(l.quantity) !== 0);
    if (lines.some(l => !DECIMAL.test(l.quantity))) found.push('Enter quantities as numbers with at most 3 decimals.');
    if (invoice && lines.length === 0) found.push('Enter a quantity to credit on at least one line.');
    setErrors(found);
    if (found.length || !invoice) return;
    const done = await act((api, s) => api.createCreditNote({ invoiceId: invoice.id, creditDate, reason: reason.trim(), lines }, s), 'Credit note saved as a draft; another person posts it');
    if (done) onClose();
  };

  return (
    <FormModal isOpen onClose={onClose} title="New customer credit note" subtitle="Against a posted invoice, at its prices and VAT. Posted by someone other than you; numbered when it posts." onSubmit={submit} submitLabel="Save draft" isSubmitting={busy} maxWidth="2xl">
      {errors.length > 0 && (
        <ul role="alert" className="px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 list-disc ps-6 text-xs">
          {errors.map(m => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <SelectField
          label="Invoice"
          required
          value={invoiceId}
          onChange={e => {
            setInvoiceId(e.target.value);
            setQuantities({});
            setReturned({});
          }}
          placeholder={invoices.length ? undefined : 'No posted invoice'}
          options={invoices.map(i => ({ value: i.id, label: `${i.number} · ${i.customerName} · ${money(i.grossTotal, i.currency)}` }))}
        />
        <TextField label="Credit date" type="date" required value={creditDate} onChange={e => setDate(e.target.value)} />
        <div className="md:col-span-2">
          <TextField label="Reason" required value={reason} onChange={e => setReason(e.target.value)} />
        </div>
      </div>
      {invoice && (
        <table className="w-full">
          <thead>
            <tr>
              <th className={th}>#</th>
              <th className={th}>Description</th>
              <th className={`${th} text-end`}>Can credit</th>
              <th className={th}>Credit</th>
              <th className={th}>Goods returned</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map(l => (
              <tr key={l.id}>
                <td className={td}>{l.lineNo}</td>
                <td className={td}>{l.description}</td>
                <td className={`${td} text-end`}>{qty(String(creditable(data, invoice.id, l.id, l.quantity)))}</td>
                <td className="p-1 w-28">
                  <input aria-label={`Line ${l.lineNo} quantity to credit`} inputMode="decimal" className={inputClass} value={quantities[l.id] ?? ''} onChange={e => setQuantities(prev => ({ ...prev, [l.id]: e.target.value }))} />
                </td>
                <td className={td}>
                  {isGoods(l.orderLineId) ? (
                    <label className="inline-flex items-center gap-1.5">
                      <input type="checkbox" checked={!!returned[l.id]} onChange={e => setReturned(prev => ({ ...prev, [l.id]: e.target.checked }))} />
                      Returned
                    </label>
                  ) : (
                    <span className="text-slate-500 dark:text-slate-400">Service</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </FormModal>
  );
};

type Pending = { kind: 'reverse' | 'cancel'; note: ApiCustomerCreditNote };

export const CreditNotesSection: React.FC<{ data: O2CSnapshot; act: ReceiptAct; busy: boolean }> = ({ data, act, busy }) => {
  const [creating, setCreating] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  return (
    <div className={panel}>
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Customer credit notes (server)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">Dr revenue and output VAT, Cr AR control. Applied to the invoice first; the rest stays a credit for other invoices.</p>
        </div>
        <button type="button" className={`${primaryButton} inline-flex items-center gap-1.5`} onClick={() => setCreating(true)}>
          <Plus className="w-3.5 h-3.5" aria-hidden="true" /> New credit note
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px]">
          <thead className="bg-slate-50 dark:bg-slate-800/60">
            <tr>
              <th className={th}>Credit note</th>
              <th className={th}>Invoice</th>
              <th className={th}>Customer</th>
              <th className={th}>Date</th>
              <th className={th}>Status</th>
              <th className={`${th} text-end`}>Gross</th>
              <th className={`${th} text-end`}>Unapplied</th>
              <th className={th}>Lines</th>
              <th className={th}>Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.creditNotes.length === 0 && (
              <tr>
                <td className={td} colSpan={9}>
                  No credit notes yet.
                </td>
              </tr>
            )}
            {data.creditNotes.map(n => (
              <tr key={n.id}>
                <td className={td}>
                  <span className="font-mono font-semibold">{n.number ?? 'Draft'}</span>
                  {n.journalNumber && <span className="block text-[11px] text-slate-500 dark:text-slate-400">{n.journalNumber}{n.reversalJournalNumber ? ` · reversed by ${n.reversalJournalNumber}` : ''}</span>}
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">{n.reason}</span>
                </td>
                <td className={`${td} font-mono`}>{n.invoiceNumber}</td>
                <td className={td} dir="auto">
                  {n.customerName}
                </td>
                <td className={td}>{n.creditDate}</td>
                <td className={td}>
                  <ServerStatus value={n.status} />
                </td>
                <td className={`${td} text-end font-mono`}>{money(n.grossTotal, n.currency)}</td>
                <td className={`${td} text-end font-mono`}>{n.status === 'POSTED' ? money(n.unallocatedAmount, n.currency) : '—'}</td>
                <td className={td}>
                  {n.lines.map(l => (
                    <span key={l.id} className="block">
                      {qty(l.quantity)} × {l.description}
                      {l.goodsReturned && <span className="ms-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">returned</span>}
                    </span>
                  ))}
                </td>
                <td className={td}>
                  <div className="flex flex-wrap gap-1.5">
                    {n.status === 'DRAFT' && (
                      <>
                        <button type="button" className={actionButton} disabled={busy} onClick={() => void act((api, s) => api.postCreditNote(n.id, s), 'Credit note posted')}>
                          Post
                        </button>
                        <button type="button" className={actionButton} disabled={busy} onClick={() => setPending({ kind: 'cancel', note: n })}>
                          Cancel
                        </button>
                      </>
                    )}
                    {n.status === 'POSTED' && Number(n.unallocatedAmount) > 0 && (
                      <button type="button" className={actionButton} disabled={busy} onClick={() => void act((api, s) => api.allocateCreditNote(n.id, { mode: 'OLDEST_FIRST' }, s), `${noteLabel(n)} applied oldest first`)}>
                        Apply oldest first
                      </button>
                    )}
                    {n.status === 'POSTED' && (
                      <button type="button" className={actionButton} disabled={busy} onClick={() => setPending({ kind: 'reverse', note: n })}>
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
      {creating && <NewCreditNoteDialog data={data} act={act} busy={busy} onClose={() => setCreating(false)} />}
      {pending && (
        <ReasonDialog
          title={`${pending.kind === 'reverse' ? 'Reverse' : 'Cancel'} ${noteLabel(pending.note)}`}
          label={pending.kind === 'reverse' ? 'Why is it reversed? Its applications are released, returned goods go back on the order and a reversing journal is posted.' : 'Why is it cancelled?'}
          required
          submitLabel={pending.kind === 'reverse' ? 'Reverse' : 'Cancel credit note'}
          onClose={() => setPending(null)}
          onSubmit={text =>
            pending.kind === 'reverse'
              ? act((api, s) => api.reverseCreditNote(pending.note.id, text, s), `${noteLabel(pending.note)} reversed`)
              : act((api, s) => api.cancelCreditNote(pending.note.id, text, s), 'Draft credit note cancelled')
          }
        />
      )}
    </div>
  );
};
