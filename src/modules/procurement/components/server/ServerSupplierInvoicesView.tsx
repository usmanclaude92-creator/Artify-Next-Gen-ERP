// 05.07 Supplier invoices and three-way match on the AFE API (plan T-17b). The server matches the invoice against the
// purchase order and the posted receipts, refuses posting an exception until an override approved by someone else exists,
// posts AP (rule P2P-INV-1) and opens the item with its due date.

import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { FormModal } from '@/src/components/common/FormModal';
import { SelectField, TextField } from '@/src/components/common/FormField';
import type { ApiMatchResult, ApiSupplierInvoice, SupplierInvoiceDraft } from '../../types/p2pApi';
import { PayablesSubLedger } from './ServerPayablesPanel';
import { currencyDecimals } from '@/src/utils/money';
import { actionButton, FxNote, inputClass, money, panel, primaryButton, qty, ReasonDialog, ServerStatus, td, th, today } from './serverShared';
import { ServerLoadState, useServer, useServerAction } from './serverHooks';

const DECIMAL = /^\d+(\.\d+)?$/;
/** Rounded to the document currency's decimals (T-17f: 3 for OMR, 2 for USD). */
const roundTo = (n: number, dp: number) => (Math.round(n * 10 ** dp) / 10 ** dp).toFixed(dp);

const CreateInvoiceDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { data } = useServer();
  const { act, busy } = useServerAction();
  const orders = data.purchaseOrders.filter(p => p.status === 'ISSUED' && p.lines.some(l => Number(l.receivedQty) > Number(l.invoicedQty)));
  const [poId, setPoId] = useState(orders[0]?.id ?? '');
  const po = orders.find(p => p.id === poId);
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(today());
  const [edits, setEdits] = useState<Record<string, { quantity?: string; unitPrice?: string }>>({});
  const [stated, setStated] = useState<{ net?: string; vat?: string; gross?: string }>({});
  const [errors, setErrors] = useState<string[]>([]);

  const lines = (po?.lines ?? []).map(l => ({
    line: l,
    quantity: edits[l.id]?.quantity ?? String(Math.max(0, Number(l.receivedQty) - Number(l.invoicedQty))),
    unitPrice: edits[l.id]?.unitPrice ?? String(Number(l.unitPrice))
  }));
  // Suggested totals from the lines, to save typing; the user enters what the supplier's document states, and the server
  // compares the two with exact decimals.
  const currency = po?.currency ?? 'OMR';
  const dp = currencyDecimals(currency);
  const round = (n: number) => roundTo(n, dp);
  const suggestedNet = lines.reduce((s, l) => s + (DECIMAL.test(l.quantity) && DECIMAL.test(l.unitPrice) ? Number(round(Number(l.quantity) * Number(l.unitPrice))) : 0), 0);
  const suggestedVat = lines.reduce(
    (s, l) => s + (DECIMAL.test(l.quantity) && DECIMAL.test(l.unitPrice) ? Number(round((Number(round(Number(l.quantity) * Number(l.unitPrice))) * Number(l.line.vatRate)) / 100)) : 0),
    0
  );
  const net = stated.net ?? round(suggestedNet);
  const vat = stated.vat ?? round(suggestedVat);
  const gross = stated.gross ?? round(Number(net) + Number(vat));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found: string[] = [];
    if (!po) found.push('Choose an issued purchase order with received goods not yet invoiced.');
    if (!supplierInvoiceNo.trim()) found.push("Enter the supplier's invoice number.");
    const sent = lines.filter(l => DECIMAL.test(l.quantity) && Number(l.quantity) > 0);
    lines.forEach(l => {
      if (!DECIMAL.test(l.quantity)) found.push(`Line ${l.line.lineNo}: enter the quantity invoiced (0 if none).`);
      if (!DECIMAL.test(l.unitPrice)) found.push(`Line ${l.line.lineNo}: enter the unit price.`);
    });
    if (po && sent.length === 0) found.push('Invoice a quantity on at least one line.');
    [
      ['net', net],
      ['VAT', vat],
      ['gross', gross]
    ].forEach(([label, value]) => {
      if (!new RegExp(`^\\d+(\\.\\d{1,${dp}})?$`).test(value)) found.push(`Enter the stated ${label} amount in ${currency} with at most ${dp} decimals.`);
    });
    setErrors(found);
    if (found.length > 0 || !po) return;
    const draft: SupplierInvoiceDraft = {
      poId: po.id,
      supplierInvoiceNo: supplierInvoiceNo.trim(),
      invoiceDate,
      statedNet: net,
      statedVat: vat,
      statedGross: gross,
      lines: sent.map(l => ({ poLineId: l.line.id, quantity: l.quantity, unitPrice: l.unitPrice }))
    };
    if (await act((api, scope) => api.createInvoice(draft, scope), 'Supplier invoice saved as a draft')) onClose();
  };

  return (
    <FormModal isOpen onClose={onClose} title="Register supplier invoice" subtitle="Saved as a draft; check the match, then post." onSubmit={submit} submitLabel="Save draft" isSubmitting={busy} maxWidth="4xl">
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
            setEdits({});
            setStated({});
          }}
          placeholder={orders.length ? undefined : 'Nothing received to invoice'}
          options={orders.map(p => ({ value: p.id, label: `${p.number} · ${p.supplierName}${p.exchangeRate && Number(p.exchangeRate) !== 1 ? ` (${p.currency})` : ''}` }))}
        />
        <TextField label="Supplier invoice number" required value={supplierInvoiceNo} onChange={e => setSupplierInvoiceNo(e.target.value)} />
        <TextField label="Invoice date" type="date" required value={invoiceDate} onChange={e => setInvoiceDate(e.target.value)} />
      </div>
      {po && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px]">
            <thead>
              <tr>
                <th className={th}>#</th>
                <th className={th}>Description</th>
                <th className={`${th} text-end`}>Received</th>
                <th className={`${th} text-end`}>Invoiced before</th>
                <th className={`${th} text-end`}>PO price</th>
                <th className={th}>Quantity</th>
                <th className={th}>Unit price</th>
              </tr>
            </thead>
            <tbody>
              {lines.map(l => (
                <tr key={l.line.id}>
                  <td className={td}>{l.line.lineNo}</td>
                  <td className={td}>{l.line.description}</td>
                  <td className={`${td} text-end`}>{qty(l.line.receivedQty)}</td>
                  <td className={`${td} text-end`}>{qty(l.line.invoicedQty)}</td>
                  <td className={`${td} text-end font-mono`}>{l.line.unitPrice}</td>
                  <td className="p-1 w-28">
                    <input
                      aria-label={`Line ${l.line.lineNo} quantity invoiced`}
                      inputMode="decimal"
                      className={inputClass}
                      value={l.quantity}
                      onChange={e => {
                        setEdits(prev => ({ ...prev, [l.line.id]: { ...prev[l.line.id], quantity: e.target.value } }));
                        setStated({});
                      }}
                    />
                  </td>
                  <td className="p-1 w-28">
                    <input
                      aria-label={`Line ${l.line.lineNo} unit price invoiced`}
                      inputMode="decimal"
                      className={inputClass}
                      value={l.unitPrice}
                      onChange={e => {
                        setEdits(prev => ({ ...prev, [l.line.id]: { ...prev[l.line.id], unitPrice: e.target.value } }));
                        setStated({});
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {po && po.exchangeRate && Number(po.exchangeRate) !== 1 && (
        <p className="px-3 py-2 rounded-lg bg-sky-50 dark:bg-sky-500/10 text-sky-800 dark:text-sky-300">
          Enter the amounts in {currency} as printed. The server fixes the rate in force on the posting date when the draft is saved, posts the payable to the {currency} payables account
          and books the difference from the receipt rates to the FX gain or loss account.
        </p>
      )}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <TextField label="Stated net" required inputMode="decimal" value={net} onChange={e => setStated(prev => ({ ...prev, net: e.target.value }))} hint="As printed on the invoice" />
        <TextField label="Stated VAT" required inputMode="decimal" value={vat} onChange={e => setStated(prev => ({ ...prev, vat: e.target.value }))} />
        <TextField label="Stated gross" required inputMode="decimal" value={gross} onChange={e => setStated(prev => ({ ...prev, gross: e.target.value }))} />
      </div>
    </FormModal>
  );
};

const MatchDialog: React.FC<{ invoice: ApiSupplierInvoice; result: ApiMatchResult; onClose: () => void }> = ({ invoice, result, onClose }) => (
  <FormModal isOpen onClose={onClose} title={`Three-way match: ${invoice.number}`} subtitle={`${invoice.poNumber} · supplier ref. ${invoice.supplierInvoiceNo}`} maxWidth="lg">
    <div className="flex items-center gap-2">
      <span className="font-bold text-slate-900 dark:text-slate-100">Outcome</span>
      <ServerStatus value={result.outcome} />
    </div>
    <div className="grid grid-cols-3 gap-2 text-slate-700 dark:text-slate-200">
      <div>
        Computed net <div className="font-mono font-semibold">{money(result.computed.net, invoice.currency)}</div>
      </div>
      <div>
        Computed VAT <div className="font-mono font-semibold">{money(result.computed.vat, invoice.currency)}</div>
      </div>
      <div>
        Computed gross <div className="font-mono font-semibold">{money(result.computed.gross, invoice.currency)}</div>
      </div>
    </div>
    {[
      ['Refused', result.errors],
      ['Exceptions (need an approved override)', result.exceptions],
      ['Differences within tolerance', result.differences]
    ].map(([title, items]) =>
      (items as string[]).length > 0 ? (
        <div key={title as string}>
          <p className="font-bold text-slate-900 dark:text-slate-100">{title as string}</p>
          <ul className="list-disc ps-5 text-slate-700 dark:text-slate-200">
            {(items as string[]).map(m => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </div>
      ) : null
    )}
    {result.outcome !== 'EXCEPTION' && result.errors.length === 0 && <p className="text-emerald-700 dark:text-emerald-300">The invoice matches; it can be posted.</p>}
  </FormModal>
);

type Pending = { invoice: ApiSupplierInvoice; kind: 'override' | 'reject-override' | 'approve-override' | 'hold' | 'release' | 'reverse' | 'cancel' };
const DIALOG: Record<Pending['kind'], { title: string; label: string; required: boolean; submit: string }> = {
  override: { title: 'Request an override', label: 'Why should this exception be accepted?', required: true, submit: 'Request override' },
  'approve-override': { title: 'Approve the override', label: 'Note (optional)', required: false, submit: 'Approve' },
  'reject-override': { title: 'Reject the override', label: 'Why is it rejected?', required: true, submit: 'Reject' },
  hold: { title: 'Put on payment hold', label: 'Why is it held?', required: true, submit: 'Hold' },
  release: { title: 'Release the payment hold', label: 'Note (optional)', required: false, submit: 'Release' },
  reverse: { title: 'Reverse the invoice', label: 'Why is it reversed?', required: true, submit: 'Reverse' },
  cancel: { title: 'Cancel the draft', label: 'Why is it cancelled?', required: true, submit: 'Cancel invoice' }
};

export const ServerSupplierInvoicesView: React.FC = () => {
  const { data, status } = useServer();
  const { act, busy } = useServerAction();
  const [creating, setCreating] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [match, setMatch] = useState<{ invoice: ApiSupplierInvoice; result: ApiMatchResult } | null>(null);

  const checkMatch = async (invoice: ApiSupplierInvoice) => {
    let result: ApiMatchResult | null = null;
    const ok = await act(async (api, scope) => {
      result = await api.matchInvoice(invoice.id, scope);
    }, 'Match checked');
    if (ok && result) setMatch({ invoice, result });
  };

  const send = (p: Pending, text: string) => {
    const { invoice } = p;
    switch (p.kind) {
      case 'override':
        return act((api, s) => api.submitOverride(invoice.id, text, s), `Override requested for ${invoice.number}`);
      case 'approve-override':
        return act((api, s) => api.approveOverride(invoice.id, text || undefined, s), `Override approved for ${invoice.number}`);
      case 'reject-override':
        return act((api, s) => api.rejectOverride(invoice.id, text, s), `Override rejected for ${invoice.number}`);
      case 'hold':
        return act((api, s) => api.holdInvoice(invoice.id, text, s), `${invoice.number} put on hold`);
      case 'release':
        return act((api, s) => api.releaseInvoice(invoice.id, text || undefined, s), `${invoice.number} released`);
      case 'reverse':
        return act((api, s) => api.reverseInvoice(invoice.id, text, s), `${invoice.number} reversed`);
      case 'cancel':
        return act((api, s) => api.cancelInvoice(invoice.id, text, s), `${invoice.number} cancelled`);
    }
  };

  const button = (label: string, onClick: () => void) => (
    <button type="button" disabled={busy} className={actionButton} onClick={onClick}>
      {label}
    </button>
  );

  return (
    <div className="space-y-4">
      <ServerLoadState />
      <div className={panel}>
        <div className="px-4 py-3 flex items-center justify-between border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Supplier invoices</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">From the server. Matched against the purchase order and posted receipts; zero tolerance (D-45).</p>
          </div>
          <button type="button" className={primaryButton} disabled={status !== 'ready'} onClick={() => setCreating(true)}>
            <Plus className="w-3.5 h-3.5 inline me-1" />
            Register invoice
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px]">
            <thead className="bg-slate-50 dark:bg-slate-800/60">
              <tr>
                <th className={th}>Number</th>
                <th className={th}>Supplier</th>
                <th className={th}>Supplier ref.</th>
                <th className={th}>PO</th>
                <th className={th}>Invoice date</th>
                <th className={th}>Due</th>
                <th className={th}>Status</th>
                <th className={`${th} text-end`}>Gross</th>
                <th className={th}>Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.invoices.length === 0 && status === 'ready' && (
                <tr>
                  <td className={td} colSpan={9}>
                    No supplier invoices yet.
                  </td>
                </tr>
              )}
              {data.invoices.map(inv => (
                <tr key={inv.id}>
                  <td className={`${td} font-mono font-semibold`}>{inv.number}</td>
                  <td className={td}>{inv.supplierName}</td>
                  <td className={td}>{inv.supplierInvoiceNo}</td>
                  <td className={`${td} font-mono`}>{inv.poNumber}</td>
                  <td className={td}>{inv.invoiceDate}</td>
                  <td className={td}>{inv.dueDate ?? '—'}</td>
                  <td className={td}>
                    <span className="inline-flex flex-wrap gap-1">
                      <ServerStatus value={inv.status} />
                      {inv.matchOutcome && <ServerStatus value={inv.matchOutcome} />}
                      {inv.onHold && <ServerStatus value="PENDING" />}
                    </span>
                    {inv.overrideStatus && <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">Override {inv.overrideStatus.toLowerCase()}</div>}
                    {inv.onHold && <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">On payment hold</div>}
                  </td>
                  <td className={`${td} text-end font-mono font-semibold`}>
                    {money(inv.statedGross, inv.currency)}
                    <FxNote rate={inv.exchangeRate} base={inv.baseGross} baseCurrency={data.reconciliation?.currency} />
                  </td>
                  <td className={td}>
                    <div className="flex flex-wrap gap-1.5">
                      {inv.status === 'DRAFT' && (
                        <>
                          {button('Check match', () => void checkMatch(inv))}
                          {button('Post', () => void act((api, s) => api.postInvoice(inv.id, s), `${inv.number} posted to AP`))}
                          {(!inv.overrideStatus || inv.overrideStatus === 'REJECTED' || inv.overrideStatus === 'CANCELLED') && button('Request override', () => setPending({ invoice: inv, kind: 'override' }))}
                          {inv.overrideStatus === 'PENDING' && (
                            <>
                              {button('Approve override', () => setPending({ invoice: inv, kind: 'approve-override' }))}
                              {button('Reject override', () => setPending({ invoice: inv, kind: 'reject-override' }))}
                            </>
                          )}
                          {button('Cancel', () => setPending({ invoice: inv, kind: 'cancel' }))}
                        </>
                      )}
                      {inv.status === 'POSTED' && (
                        <>
                          {inv.onHold ? button('Release hold', () => setPending({ invoice: inv, kind: 'release' })) : button('Hold', () => setPending({ invoice: inv, kind: 'hold' }))}
                          {button('Reverse', () => setPending({ invoice: inv, kind: 'reverse' }))}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <PayablesSubLedger openItems={data.openItems} reconciliation={data.reconciliation} />

      {creating && <CreateInvoiceDialog onClose={() => setCreating(false)} />}
      {match && <MatchDialog invoice={match.invoice} result={match.result} onClose={() => setMatch(null)} />}
      {pending && (
        <ReasonDialog
          title={`${DIALOG[pending.kind].title}: ${pending.invoice.number}`}
          label={DIALOG[pending.kind].label}
          required={DIALOG[pending.kind].required}
          submitLabel={DIALOG[pending.kind].submit}
          onClose={() => setPending(null)}
          onSubmit={text => send(pending, text)}
        />
      )}
    </div>
  );
};
