// 05.02 Purchase requisitions on the AFE API (plan T-17c, defaults D-56 to D-59). Draft → submitted → approved by someone
// other than the requester within their limit → converted, whole, into one draft purchase order for one supplier, which then
// needs its own approval (05.05). Every rule is decided by the server.

import React, { useMemo, useState } from 'react';
import { ArrowRightLeft, Plus, Trash2 } from 'lucide-react';
import { FormModal } from '@/src/components/common/FormModal';
import { SelectField, TextAreaField, TextField } from '@/src/components/common/FormField';
import type { ApiRequisition, RequisitionConversion, RequisitionDraft } from '../../types/p2pApi';
import { actionButton, inputClass, money, panel, primaryButton, qty, ReasonDialog, ServerStatus, td, th, today } from './serverShared';
import { ServerLoadState, useServer, useServerAction } from './serverHooks';

type Line = RequisitionDraft['lines'][number];
const blankLine = (): Line => ({ description: '', quantity: '1', uom: 'EA', estimatedUnitPrice: '', accountCode: '', costCenter: '' });
const DECIMAL = /^\d+(\.\d+)?$/;

const ErrorList: React.FC<{ errors: string[] }> = ({ errors }) =>
  errors.length > 0 ? (
    <ul role="alert" className="px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 list-disc ps-6">
      {errors.map(m => (
        <li key={m}>{m}</li>
      ))}
    </ul>
  ) : null;

const CreateRequisitionDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { data } = useServer();
  const { act, busy } = useServerAction();
  const accounts = data.accounts.filter(a => a.isActive && a.isPostable && (a.accountClass === 'EXPENSE' || a.accountClass === 'ASSET'));
  const [title, setTitle] = useState('');
  const [neededBy, setNeededBy] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>([blankLine()]);
  const [errors, setErrors] = useState<string[]>([]);
  const setLine = (index: number, patch: Partial<Line>) => setLines(prev => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  // A preview only: the server stores the estimate with exact decimals.
  const preview = lines.reduce((sum, l) => sum + (DECIMAL.test(l.quantity) && DECIMAL.test(l.estimatedUnitPrice) ? Number(l.quantity) * Number(l.estimatedUnitPrice) : 0), 0);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found: string[] = [];
    if (title.trim().length < 3) found.push('Enter a title of at least 3 characters.');
    lines.forEach((l, i) => {
      if (!l.description.trim()) found.push(`Line ${i + 1}: enter a description.`);
      if (!DECIMAL.test(l.quantity) || Number(l.quantity) <= 0) found.push(`Line ${i + 1}: enter a quantity above zero.`);
      if (!DECIMAL.test(l.estimatedUnitPrice)) found.push(`Line ${i + 1}: enter an estimated unit price.`);
      if (!l.accountCode.trim()) found.push(`Line ${i + 1}: choose an expense or asset account.`);
    });
    setErrors(found);
    if (found.length > 0) return;
    const draft: RequisitionDraft = {
      title: title.trim(),
      neededBy: neededBy || undefined,
      notes: notes.trim() || undefined,
      lines: lines.map(l => ({ ...l, description: l.description.trim(), uom: l.uom.trim() || 'EA', costCenter: l.costCenter?.trim() || undefined }))
    };
    if (await act((api, scope) => api.createRequisition(draft, scope), 'Requisition saved as a draft')) onClose();
  };

  return (
    <FormModal isOpen onClose={onClose} title="New purchase requisition" subtitle="Saved on the server as a draft. Estimated prices before VAT, OMR only." onSubmit={submit} submitLabel="Save draft" isSubmitting={busy} maxWidth="4xl">
      <ErrorList errors={errors} />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <TextField label="Title" required value={title} onChange={e => setTitle(e.target.value)} />
        <TextField label="Needed by" type="date" value={neededBy} onChange={e => setNeededBy(e.target.value)} />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[680px]">
          <thead>
            <tr>
              <th className={th}>Description</th>
              <th className={th}>Qty</th>
              <th className={th}>UoM</th>
              <th className={th}>Est. unit price</th>
              <th className={th}>Account</th>
              <th className={th}>Cost centre</th>
              <th className={th}>
                <span className="sr-only">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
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
                  <input aria-label={`Line ${i + 1} estimated unit price`} inputMode="decimal" className={inputClass} value={l.estimatedUnitPrice} onChange={e => setLine(i, { estimatedUnitPrice: e.target.value })} />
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
        <button type="button" className={actionButton} onClick={() => setLines(prev => [...prev, blankLine()])}>
          <Plus className="w-3.5 h-3.5 inline me-1" />
          Add line
        </button>
        <span className="text-slate-600 dark:text-slate-300">
          Estimated total (preview): <strong>{money(String(preview))}</strong>
        </span>
      </div>
      {accounts.length === 0 && <p className="text-slate-500 dark:text-slate-400">Your role cannot read the Finance chart of accounts: type the account codes; the server checks them.</p>}
      <TextAreaField label="Notes" value={notes} onChange={e => setNotes(e.target.value)} rows={2} />
    </FormModal>
  );
};

/** Converts the whole requisition into one draft purchase order (D-58): the buyer picks the supplier, VAT codes and prices. */
const ConvertDialog: React.FC<{ pr: ApiRequisition; onClose: () => void }> = ({ pr, onClose }) => {
  const { data } = useServer();
  const { act, busy } = useServerAction();
  const suppliers = data.suppliers.filter(s => s.status === 'ACTIVE');
  const taxCodes = data.taxCodes.filter(t => t.isActive);
  const defaultTax = taxCodes.find(t => t.code === 'VAT-STD')?.code ?? taxCodes[0]?.code ?? 'VAT-STD';
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? '');
  const [orderDate, setOrderDate] = useState(today());
  const [lines, setLines] = useState(pr.lines.map(l => ({ lineId: l.id, taxCode: defaultTax, unitPrice: String(Number(l.estimatedUnitPrice)) })));
  const [errors, setErrors] = useState<string[]>([]);
  const setLine = (index: number, patch: Partial<(typeof lines)[number]>) => setLines(prev => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found: string[] = [];
    if (!supplierId) found.push('Choose a supplier.');
    lines.forEach((l, i) => {
      if (!DECIMAL.test(l.unitPrice)) found.push(`Line ${i + 1}: enter a unit price.`);
      if (!l.taxCode.trim()) found.push(`Line ${i + 1}: choose a VAT code.`);
    });
    setErrors(found);
    if (found.length > 0) return;
    const conversion: RequisitionConversion = { supplierId, orderDate, lines: lines.map(l => ({ lineId: l.lineId, taxCode: l.taxCode.trim(), unitPrice: l.unitPrice })) };
    if (await act((api, scope) => api.convertRequisition(pr.id, conversion, scope), `${pr.number} converted into a draft purchase order; submit it for approval in 05.05`)) onClose();
  };

  return (
    <FormModal isOpen onClose={onClose} title={`Convert ${pr.number} into a purchase order`} subtitle="The whole requisition becomes one draft order. The order needs its own approval before it is issued." onSubmit={submit} submitLabel="Create draft order" isSubmitting={busy} maxWidth="2xl">
      <ErrorList errors={errors} />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <SelectField
          label="Supplier"
          required
          value={supplierId}
          onChange={e => setSupplierId(e.target.value)}
          placeholder={suppliers.length ? undefined : 'No active supplier'}
          options={suppliers.map(s => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
        />
        <TextField label="Order date" type="date" required value={orderDate} onChange={e => setOrderDate(e.target.value)} />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[600px]">
          <thead>
            <tr>
              <th className={th}>Line</th>
              <th className={`${th} text-end`}>Qty</th>
              <th className={th}>Unit price</th>
              <th className={th}>VAT code</th>
            </tr>
          </thead>
          <tbody>
            {pr.lines.map((l, i) => (
              <tr key={l.id}>
                <td className={td}>
                  {l.lineNo}. {l.description}
                  <span className="block text-slate-500 dark:text-slate-400">
                    {l.accountCode}
                    {l.costCenter ? ` · ${l.costCenter}` : ''} · estimate {l.estimatedUnitPrice}
                  </span>
                </td>
                <td className={`${td} text-end`}>
                  {qty(l.quantity)} {l.uom}
                </td>
                <td className="p-1 w-32">
                  <input aria-label={`Line ${i + 1} unit price`} inputMode="decimal" className={inputClass} value={lines[i]!.unitPrice} onChange={e => setLine(i, { unitPrice: e.target.value })} />
                </td>
                <td className="p-1 w-36">
                  {taxCodes.length > 0 ? (
                    <select aria-label={`Line ${i + 1} VAT code`} className={inputClass} value={lines[i]!.taxCode} onChange={e => setLine(i, { taxCode: e.target.value })}>
                      {taxCodes.map(t => (
                        <option key={t.code} value={t.code}>
                          {t.code} ({Number(t.rate)}%)
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input aria-label={`Line ${i + 1} VAT code`} className={inputClass} value={lines[i]!.taxCode} onChange={e => setLine(i, { taxCode: e.target.value })} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {taxCodes.length === 0 && <p className="text-slate-500 dark:text-slate-400">Your role cannot read the Finance VAT codes: type the codes; the server checks them.</p>}
    </FormModal>
  );
};

type Pending = { pr: ApiRequisition; kind: 'reject' | 'cancel' };

export const ServerRequisitionsView: React.FC = () => {
  const { data, status } = useServer();
  const { act, busy } = useServerAction();
  const [creating, setCreating] = useState(false);
  const [converting, setConverting] = useState<ApiRequisition | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const selected = useMemo(() => data.requisitions.find(p => p.id === selectedId) ?? null, [data.requisitions, selectedId]);

  const actions = (pr: ApiRequisition) => (
    <div className="flex flex-wrap gap-1.5">
      {pr.status === 'DRAFT' && (
        <button type="button" disabled={busy} className={actionButton} onClick={() => void act((api, s) => api.submitRequisition(pr.id, s), `${pr.number} submitted for approval`)}>
          Submit
        </button>
      )}
      {pr.status === 'SUBMITTED' && (
        <>
          <button type="button" disabled={busy} className={actionButton} onClick={() => void act((api, s) => api.approveRequisition(pr.id, undefined, s), `${pr.number} approved`)}>
            Approve
          </button>
          <button type="button" disabled={busy} className={actionButton} onClick={() => setPending({ pr, kind: 'reject' })}>
            Reject
          </button>
        </>
      )}
      {pr.status === 'APPROVED' && (
        <button type="button" disabled={busy} className={actionButton} onClick={() => setConverting(pr)}>
          <ArrowRightLeft className="w-3.5 h-3.5 inline me-1" />
          Convert to PO
        </button>
      )}
      {(pr.status === 'DRAFT' || pr.status === 'SUBMITTED' || pr.status === 'APPROVED') && (
        <button type="button" disabled={busy} className={actionButton} onClick={() => setPending({ pr, kind: 'cancel' })}>
          Cancel
        </button>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <ServerLoadState />
      <div className={panel}>
        <div className="px-4 py-3 flex items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Purchase requisitions</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">From the server. Approval needs another user with the right permission and limit; an approved requisition becomes a draft order.</p>
          </div>
          <button type="button" className={primaryButton} disabled={status !== 'ready'} onClick={() => setCreating(true)}>
            <Plus className="w-3.5 h-3.5 inline me-1" />
            New requisition
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px]">
            <thead className="bg-slate-50 dark:bg-slate-800/60">
              <tr>
                <th className={th}>Number</th>
                <th className={th}>Title</th>
                <th className={th}>Requested by</th>
                <th className={th}>Needed by</th>
                <th className={th}>Status</th>
                <th className={`${th} text-end`}>Estimate</th>
                <th className={th}>Order</th>
                <th className={th}>Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.requisitions.length === 0 && status === 'ready' && (
                <tr>
                  <td className={td} colSpan={8}>
                    No requisitions yet.
                  </td>
                </tr>
              )}
              {data.requisitions.map(pr => (
                <tr key={pr.id} className={selectedId === pr.id ? 'bg-indigo-50/60 dark:bg-indigo-500/10' : undefined}>
                  <td className={td}>
                    <button type="button" className="font-mono font-semibold whitespace-nowrap text-indigo-700 dark:text-indigo-300 hover:underline" onClick={() => setSelectedId(pr.id === selectedId ? null : pr.id)}>
                      {pr.number}
                    </button>
                  </td>
                  <td className={td}>{pr.title}</td>
                  <td className={td}>{pr.createdByLabel}</td>
                  <td className={td}>{pr.neededBy ?? '—'}</td>
                  <td className={td}>
                    <ServerStatus value={pr.status} />
                  </td>
                  <td className={`${td} text-end font-mono font-semibold`}>{money(pr.estimatedTotal, pr.currency)}</td>
                  <td className={td}>{pr.poNumber ? <span className="font-mono whitespace-nowrap">{pr.poNumber}</span> : '—'}</td>
                  <td className={td}>{actions(pr)}</td>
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
              {selected.number} · {selected.title}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Requested by {selected.createdByLabel}
              {selected.approvedByLabel ? ` · approved by ${selected.approvedByLabel}` : ''}
              {selected.poNumber ? ` · converted into ${selected.poNumber} (${selected.poStatus?.toLowerCase()})` : ''}
              {selected.notes ? ` · ${selected.notes}` : ''}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px]">
              <thead className="bg-slate-50 dark:bg-slate-800/60">
                <tr>
                  <th className={th}>#</th>
                  <th className={th}>Description</th>
                  <th className={`${th} text-end`}>Quantity</th>
                  <th className={`${th} text-end`}>Est. unit price</th>
                  <th className={th}>Account</th>
                  <th className={`${th} text-end`}>Estimate</th>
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
                    <td className={`${td} text-end font-mono`}>{l.estimatedUnitPrice}</td>
                    <td className={td}>
                      {l.accountCode}
                      {l.accountName ? ` · ${l.accountName}` : ''}
                      {l.costCenter ? ` · ${l.costCenter}` : ''}
                    </td>
                    <td className={`${td} text-end font-mono`}>{money(l.estimatedAmount, selected.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {creating && <CreateRequisitionDialog onClose={() => setCreating(false)} />}
      {converting && <ConvertDialog pr={converting} onClose={() => setConverting(null)} />}
      {pending && (
        <ReasonDialog
          title={`${pending.kind === 'reject' ? 'Reject' : 'Cancel'} ${pending.pr.number}`}
          label={pending.kind === 'reject' ? 'Why is it rejected?' : 'Why is it cancelled?'}
          required
          submitLabel={pending.kind === 'reject' ? 'Reject' : 'Cancel requisition'}
          onClose={() => setPending(null)}
          onSubmit={text =>
            pending.kind === 'reject'
              ? act((api, s) => api.rejectRequisition(pending.pr.id, text, s), `${pending.pr.number} rejected`)
              : act((api, s) => api.cancelRequisition(pending.pr.id, text, s), `${pending.pr.number} cancelled`)
          }
        />
      )}
    </div>
  );
};
