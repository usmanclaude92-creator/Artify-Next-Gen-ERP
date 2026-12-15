// 05.08 Purchase returns, supplier credit notes and our debit notes on the AFE API (plan T-17d, defaults D-60 to D-67).
// A return is recorded against a posted goods receipt and posts the receipt in reverse (rule P2P-RET-1). A supplier credit note,
// or a debit note we raise, is entered against a posted invoice and posts the invoice in reverse with a negative AP item (rule
// P2P-CRN-1); someone other than its creator posts it. The server checks every quantity, amount and duty; this screen sends what
// was typed and shows the answer.

import React, { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { FormModal } from '@/src/components/common/FormModal';
import { SelectField, TextField } from '@/src/components/common/FormField';
import type { ApiNoteKind, ApiPurchaseReturn, ApiSupplierNote, PurchaseReturnDraft, SupplierNoteDraft } from '../../types/p2pApi';
import { actionButton, inputClass, money, panel, primaryButton, qty, ReasonDialog, ServerStatus, td, th, today } from './serverShared';
import { ServerLoadState, useServer, useServerAction } from './serverHooks';

const DECIMAL = /^\d+(\.\d+)?$/;
const KIND_LABEL: Record<ApiNoteKind, string> = { CREDIT_NOTE: 'Supplier credit note', DEBIT_NOTE: 'Debit note (ours)' };

const ErrorList: React.FC<{ errors: string[] }> = ({ errors }) =>
  errors.length > 0 ? (
    <ul role="alert" className="px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 list-disc ps-6">
      {errors.map(m => (
        <li key={m}>{m}</li>
      ))}
    </ul>
  ) : null;

const CreateReturnDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { data } = useServer();
  const { act, busy } = useServerAction();
  const receipts = data.receipts.filter(r => r.status === 'POSTED');
  const [receiptId, setReceiptId] = useState(receipts[0]?.id ?? '');
  const receipt = receipts.find(r => r.id === receiptId);
  const [returnDate, setReturnDate] = useState(today());
  const [reason, setReason] = useState('');
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<string[]>([]);
  // Already returned per receipt line, by posted returns: for the form's guidance only; the server checks the real figure.
  const returned = useMemo(() => {
    const out: Record<string, number> = {};
    data.returns.filter(r => r.status === 'POSTED').forEach(r => r.lines.forEach(l => (out[l.receiptLineId] = (out[l.receiptLineId] ?? 0) + Number(l.quantity))));
    return out;
  }, [data.returns]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receipt) return setErrors(['Choose a posted goods receipt.']);
    const found: string[] = [];
    if (reason.trim().length < 3) found.push('Give the reason for the return (at least 3 characters).');
    const lines: PurchaseReturnDraft['lines'] = [];
    receipt.lines.forEach(l => {
      const value = (quantities[l.id] ?? '0').trim();
      if (!DECIMAL.test(value)) found.push(`Line ${l.poLineNo}: enter the quantity returned (0 if none).`);
      else if (Number(value) > 0) lines.push({ receiptLineId: l.id, quantity: value });
    });
    if (found.length === 0 && lines.length === 0) found.push('Enter a quantity to return on at least one line.');
    setErrors(found);
    if (found.length > 0) return;
    const draft: PurchaseReturnDraft = { receiptId: receipt.id, returnDate, reason: reason.trim(), lines };
    if (await act((api, scope) => api.createReturn(draft, scope), 'Return saved as a draft')) onClose();
  };

  return (
    <FormModal isOpen onClose={onClose} title="New purchase return" subtitle="Against a posted goods receipt. Posting reverses the receipt's accrual at the order price." onSubmit={submit} submitLabel="Save draft" isSubmitting={busy} maxWidth="2xl">
      <ErrorList errors={errors} />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <SelectField
          label="Goods receipt"
          required
          value={receiptId}
          onChange={e => {
            setReceiptId(e.target.value);
            setQuantities({});
          }}
          placeholder={receipts.length ? undefined : 'No posted goods receipt'}
          options={receipts.map(r => ({ value: r.id, label: `${r.number} · ${r.poNumber}` }))}
        />
        <TextField label="Return date" type="date" required value={returnDate} onChange={e => setReturnDate(e.target.value)} />
        <TextField label="Reason" required value={reason} onChange={e => setReason(e.target.value)} hint="For example: damaged in transit" />
      </div>
      {receipt && (
        <table className="w-full">
          <thead>
            <tr>
              <th className={th}>#</th>
              <th className={th}>Description</th>
              <th className={`${th} text-end`}>Accepted</th>
              <th className={`${th} text-end`}>Returned before</th>
              <th className={th}>Return now</th>
            </tr>
          </thead>
          <tbody>
            {receipt.lines.map(l => (
              <tr key={l.id}>
                <td className={td}>{l.poLineNo}</td>
                <td className={td}>{l.description}</td>
                <td className={`${td} text-end`}>{qty(l.quantityAccepted)}</td>
                <td className={`${td} text-end`}>{qty(String(returned[l.id] ?? 0))}</td>
                <td className="p-1 w-32">
                  <input aria-label={`Line ${l.poLineNo} quantity returned now`} inputMode="decimal" className={inputClass} value={quantities[l.id] ?? '0'} onChange={e => setQuantities(prev => ({ ...prev, [l.id]: e.target.value }))} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </FormModal>
  );
};

const CreateNoteDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { data } = useServer();
  const { act, busy } = useServerAction();
  const invoices = data.invoices.filter(i => i.status === 'POSTED');
  const [kind, setKind] = useState<ApiNoteKind>('CREDIT_NOTE');
  const [invoiceId, setInvoiceId] = useState(invoices[0]?.id ?? '');
  const invoice = invoices.find(i => i.id === invoiceId);
  const [documentNo, setDocumentNo] = useState('');
  const [documentDate, setDocumentDate] = useState(today());
  const [reason, setReason] = useState('');
  const [stated, setStated] = useState({ net: '', vat: '', gross: '' });
  const [lines, setLines] = useState<Record<string, { quantity: string; net: string }>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const credited = useMemo(() => {
    const out: Record<string, { qty: number; net: number }> = {};
    data.notes
      .filter(n => n.status === 'POSTED')
      .forEach(n => n.lines.forEach(l => (out[l.invoiceLineId] = { qty: (out[l.invoiceLineId]?.qty ?? 0) + Number(l.quantity), net: (out[l.invoiceLineId]?.net ?? 0) + Number(l.netAmount) })));
    return out;
  }, [data.notes]);
  const lineOf = (id: string) => lines[id] ?? { quantity: '0', net: '0' };
  const setLine = (id: string, unitPrice: string, patch: Partial<{ quantity: string; net: string }>) =>
    setLines(prev => {
      const current = prev[id] ?? { quantity: '0', net: '0' };
      const next = { ...current, ...patch };
      // Typing a quantity proposes its net at the invoice price; the net can then be changed for a price-only or partial credit.
      if (patch.quantity !== undefined && DECIMAL.test(patch.quantity)) next.net = (Number(patch.quantity) * Number(unitPrice)).toFixed(3);
      return { ...prev, [id]: next };
    });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoice) return setErrors(['Choose a posted supplier invoice.']);
    const found: string[] = [];
    if (reason.trim().length < 3) found.push('Give the reason (at least 3 characters).');
    if (kind === 'CREDIT_NOTE' && !documentNo.trim()) found.push("Enter the supplier's credit note number.");
    if (kind === 'CREDIT_NOTE' && ![stated.net, stated.vat, stated.gross].every(v => DECIMAL.test(v.trim()))) found.push("Enter the credit note's net, VAT and gross as printed.");
    const out: SupplierNoteDraft['lines'] = [];
    invoice.lines.forEach(l => {
      const v = lineOf(l.id);
      if (!DECIMAL.test(v.quantity.trim()) || !DECIMAL.test(v.net.trim())) found.push(`Line ${l.lineNo}: enter a quantity and a net amount (0 if none).`);
      else if (Number(v.quantity) > 0 || Number(v.net) > 0) out.push({ invoiceLineId: l.id, quantity: v.quantity.trim(), netAmount: v.net.trim() });
    });
    if (found.length === 0 && out.length === 0) found.push('Enter a quantity or an amount to credit on at least one line.');
    setErrors(found);
    if (found.length > 0) return;
    const draft: SupplierNoteDraft = {
      kind,
      invoiceId: invoice.id,
      documentDate,
      reason: reason.trim(),
      lines: out,
      ...(kind === 'CREDIT_NOTE' ? { supplierDocumentNo: documentNo.trim(), statedNet: stated.net.trim(), statedVat: stated.vat.trim(), statedGross: stated.gross.trim() } : {})
    };
    if (await act((api, scope) => api.createNote(draft, scope), `${KIND_LABEL[kind]} saved as a draft`)) onClose();
  };

  return (
    <FormModal
      isOpen
      onClose={onClose}
      title="New credit or debit note"
      subtitle="Against a posted invoice. It reduces what is owed; someone other than you posts it."
      onSubmit={submit}
      submitLabel="Save draft"
      isSubmitting={busy}
      maxWidth="4xl"
    >
      <ErrorList errors={errors} />
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        <SelectField
          label="Kind"
          required
          value={kind}
          onChange={e => setKind(e.target.value as ApiNoteKind)}
          options={(Object.keys(KIND_LABEL) as ApiNoteKind[]).map(k => ({ value: k, label: KIND_LABEL[k] }))}
        />
        <SelectField
          label="Supplier invoice"
          required
          value={invoiceId}
          onChange={e => {
            setInvoiceId(e.target.value);
            setLines({});
          }}
          placeholder={invoices.length ? undefined : 'No posted invoice'}
          options={invoices.map(i => ({ value: i.id, label: `${i.number} · ${i.supplierName} · ${i.supplierInvoiceNo}` }))}
        />
        <TextField label="Document date" type="date" required value={documentDate} onChange={e => setDocumentDate(e.target.value)} />
        {kind === 'CREDIT_NOTE' ? <TextField label="Supplier credit note no." required value={documentNo} onChange={e => setDocumentNo(e.target.value)} /> : <div />}
      </div>
      <TextField label="Reason" required value={reason} onChange={e => setReason(e.target.value)} hint="For example: 20 damaged boxes returned, or agreed price reduction" />
      {invoice && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px]">
            <thead>
              <tr>
                <th className={th}>#</th>
                <th className={th}>Description</th>
                <th className={`${th} text-end`}>Invoiced</th>
                <th className={`${th} text-end`}>Net invoiced</th>
                <th className={`${th} text-end`}>Credited before</th>
                <th className={th}>Quantity</th>
                <th className={th}>Net amount</th>
              </tr>
            </thead>
            <tbody>
              {invoice.lines.map(l => (
                <tr key={l.id}>
                  <td className={td}>{l.lineNo}</td>
                  <td className={td}>{l.description}</td>
                  <td className={`${td} text-end`}>{qty(l.quantity)}</td>
                  <td className={`${td} text-end font-mono whitespace-nowrap`}>{money(l.netAmount, invoice.currency)}</td>
                  <td className={`${td} text-end whitespace-nowrap`}>
                    {qty(String(credited[l.id]?.qty ?? 0))} · {money(String(credited[l.id]?.net ?? 0), invoice.currency)}
                  </td>
                  <td className="p-1 w-28">
                    <input aria-label={`Line ${l.lineNo} quantity credited`} inputMode="decimal" className={inputClass} value={lineOf(l.id).quantity} onChange={e => setLine(l.id, l.unitPrice, { quantity: e.target.value })} />
                  </td>
                  <td className="p-1 w-32">
                    <input aria-label={`Line ${l.lineNo} net amount credited`} inputMode="decimal" className={inputClass} value={lineOf(l.id).net} onChange={e => setLine(l.id, l.unitPrice, { net: e.target.value })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {kind === 'CREDIT_NOTE' ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <TextField label="Net (as printed)" required inputMode="decimal" value={stated.net} onChange={e => setStated(s => ({ ...s, net: e.target.value }))} />
          <TextField label="VAT (as printed)" required inputMode="decimal" value={stated.vat} onChange={e => setStated(s => ({ ...s, vat: e.target.value }))} />
          <TextField label="Gross (as printed)" required inputMode="decimal" value={stated.gross} onChange={e => setStated(s => ({ ...s, gross: e.target.value }))} hint="Must equal the credit computed from the invoice, VAT at the invoice's rate." />
        </div>
      ) : (
        <p className="text-xs text-slate-500 dark:text-slate-400">VAT is computed by the server at each invoice line's own rate.</p>
      )}
    </FormModal>
  );
};

export const ServerReturnsView: React.FC = () => {
  const { data, status } = useServer();
  const { act, busy } = useServerAction();
  const [creatingReturn, setCreatingReturn] = useState(false);
  const [creatingNote, setCreatingNote] = useState(false);
  const [reversingReturn, setReversingReturn] = useState<ApiPurchaseReturn | null>(null);
  const [cancellingReturn, setCancellingReturn] = useState<ApiPurchaseReturn | null>(null);
  const [reversingNote, setReversingNote] = useState<ApiSupplierNote | null>(null);
  const [cancellingNote, setCancellingNote] = useState<ApiSupplierNote | null>(null);

  return (
    <div className="space-y-4">
      <ServerLoadState />
      <div className={panel}>
        <div className="px-4 py-3 flex flex-wrap gap-2 items-center justify-between border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Purchase returns</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">From the server. Posting books Dr GR/IR, Cr the order line's account at the order price, and lowers the quantity received.</p>
          </div>
          <button type="button" className={primaryButton} disabled={status !== 'ready'} onClick={() => setCreatingReturn(true)}>
            <Plus className="w-3.5 h-3.5 inline me-1" />
            New return
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px]">
            <thead className="bg-slate-50 dark:bg-slate-800/60">
              <tr>
                <th className={th}>Number</th>
                <th className={th}>Receipt</th>
                <th className={th}>Date</th>
                <th className={th}>Reason</th>
                <th className={th}>Status</th>
                <th className={th}>Lines</th>
                <th className={`${th} text-end`}>Value</th>
                <th className={th}>Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.returns.length === 0 && status === 'ready' && (
                <tr>
                  <td className={td} colSpan={8}>
                    No purchase returns yet.
                  </td>
                </tr>
              )}
              {data.returns.map(r => (
                <tr key={r.id}>
                  <td className={`${td} font-mono font-semibold whitespace-nowrap`}>{r.number}</td>
                  <td className={`${td} font-mono whitespace-nowrap`}>
                    {r.receiptNumber}
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">{r.poNumber}</div>
                  </td>
                  <td className={`${td} whitespace-nowrap`}>{r.returnDate}</td>
                  <td className={td}>{r.reason}</td>
                  <td className={td}>
                    <ServerStatus value={r.status} />
                  </td>
                  <td className={td}>
                    {r.lines.map(l => (
                      <div key={l.id}>
                        {l.poLineNo}. {l.description}: {qty(l.quantity)}
                      </div>
                    ))}
                  </td>
                  <td className={`${td} text-end font-mono whitespace-nowrap`}>{r.status === 'DRAFT' ? '—' : money(r.value)}</td>
                  <td className={td}>
                    <div className="flex flex-wrap gap-1.5">
                      {r.status === 'DRAFT' && (
                        <>
                          <button type="button" disabled={busy} className={actionButton} onClick={() => void act((api, s) => api.postReturn(r.id, s), `${r.number} posted`)}>
                            Post
                          </button>
                          <button type="button" disabled={busy} className={actionButton} onClick={() => setCancellingReturn(r)}>
                            Cancel
                          </button>
                        </>
                      )}
                      {r.status === 'POSTED' && (
                        <button type="button" disabled={busy} className={actionButton} onClick={() => setReversingReturn(r)}>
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
        <div className="px-4 py-3 flex flex-wrap gap-2 items-center justify-between border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Supplier credit notes and debit notes</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">Posting books Dr AP, Cr GR/IR and input VAT, and opens a negative item in the AP sub-ledger. The person who entered a note cannot post it.</p>
          </div>
          <button type="button" className={primaryButton} disabled={status !== 'ready'} onClick={() => setCreatingNote(true)}>
            <Plus className="w-3.5 h-3.5 inline me-1" />
            New credit or debit note
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px]">
            <thead className="bg-slate-50 dark:bg-slate-800/60">
              <tr>
                <th className={th}>Number</th>
                <th className={th}>Kind</th>
                <th className={th}>Invoice</th>
                <th className={th}>Supplier</th>
                <th className={th}>Date</th>
                <th className={th}>Reason</th>
                <th className={th}>Status</th>
                <th className={`${th} text-end`}>Gross</th>
                <th className={th}>Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.notes.length === 0 && status === 'ready' && (
                <tr>
                  <td className={td} colSpan={9}>
                    No credit or debit notes yet.
                  </td>
                </tr>
              )}
              {data.notes.map(n => (
                <tr key={n.id}>
                  <td className={`${td} font-mono font-semibold whitespace-nowrap`}>
                    {n.number}
                    {n.supplierDocumentNo && <div className="font-sans font-normal text-[11px] text-slate-500 dark:text-slate-400">{n.supplierDocumentNo}</div>}
                  </td>
                  <td className={`${td} whitespace-nowrap`}>{KIND_LABEL[n.kind]}</td>
                  <td className={`${td} font-mono whitespace-nowrap`}>
                    {n.invoiceNumber}
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">{n.poNumber}</div>
                  </td>
                  <td className={td}>{n.supplierName}</td>
                  <td className={`${td} whitespace-nowrap`}>{n.documentDate}</td>
                  <td className={td}>{n.reason}</td>
                  <td className={td}>
                    <ServerStatus value={n.status} />
                  </td>
                  <td className={`${td} text-end font-mono whitespace-nowrap`}>
                    {money(n.statedGross, n.currency)}
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">VAT {money(n.statedVat, n.currency)}</div>
                  </td>
                  <td className={td}>
                    <div className="flex flex-wrap gap-1.5">
                      {n.status === 'DRAFT' && (
                        <>
                          <button type="button" disabled={busy} className={actionButton} onClick={() => void act((api, s) => api.postNote(n.id, s), `${n.number} posted`)}>
                            Post
                          </button>
                          <button type="button" disabled={busy} className={actionButton} onClick={() => setCancellingNote(n)}>
                            Cancel
                          </button>
                        </>
                      )}
                      {n.status === 'POSTED' && (
                        <button type="button" disabled={busy} className={actionButton} onClick={() => setReversingNote(n)}>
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

      {creatingReturn && <CreateReturnDialog onClose={() => setCreatingReturn(false)} />}
      {creatingNote && <CreateNoteDialog onClose={() => setCreatingNote(false)} />}
      {reversingReturn && (
        <ReasonDialog
          title={`Reverse ${reversingReturn.number}`}
          label="Why is it reversed?"
          required
          submitLabel="Reverse"
          onClose={() => setReversingReturn(null)}
          onSubmit={text => act((api, s) => api.reverseReturn(reversingReturn.id, text, s), `${reversingReturn.number} reversed`)}
        />
      )}
      {cancellingReturn && (
        <ReasonDialog
          title={`Cancel ${cancellingReturn.number}`}
          label="Why is it cancelled?"
          required
          submitLabel="Cancel return"
          onClose={() => setCancellingReturn(null)}
          onSubmit={text => act((api, s) => api.cancelReturn(cancellingReturn.id, text, s), `${cancellingReturn.number} cancelled`)}
        />
      )}
      {reversingNote && (
        <ReasonDialog
          title={`Reverse ${reversingNote.number}`}
          label="Why is it reversed?"
          required
          submitLabel="Reverse"
          onClose={() => setReversingNote(null)}
          onSubmit={text => act((api, s) => api.reverseNote(reversingNote.id, text, s), `${reversingNote.number} reversed`)}
        />
      )}
      {cancellingNote && (
        <ReasonDialog
          title={`Cancel ${cancellingNote.number}`}
          label="Why is it cancelled?"
          required
          submitLabel="Cancel note"
          onClose={() => setCancellingNote(null)}
          onSubmit={text => act((api, s) => api.cancelNote(cancellingNote.id, text, s), `${cancellingNote.number} cancelled`)}
        />
      )}
    </div>
  );
};
