// T-19a (ADR 0008, defaults D-129 to D-138): bank accounts and supplier payments on the AFE API, on the Finance Accounts Payable
// screen in http mode. The server decides every rule (who may enter, approve and release, signatories, what is still open); this
// panel only sends the request and shows the server's answer or its reasons for refusing.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { notify } from '@/src/components/common/Feedback';
import { SelectField, TextField } from '@/src/components/common/FormField';
import { FormModal } from '@/src/components/common/FormModal';
import { HttpError } from '@/src/services/dataSource';
import { getProcurementRepository } from '../../services/procurementRepository';
import type { ApiBankAccount, ApiOpenItem, ApiSupplierPayment } from '../../types/p2pApi';
import { actionButton, money, panel, primaryButton, ReasonDialog, ServerStatus, td, th, today } from './serverShared';

type Action = 'submit' | 'approve' | 'reject' | 'post' | 'reverse' | 'cancel' | 'issue-cheque' | 'void-cheque';
const LABEL: Record<Action, string> = { submit: 'Submit', approve: 'Approve', reject: 'Reject', post: 'Release', reverse: 'Reverse', cancel: 'Cancel', 'issue-cheque': 'Issue post-dated cheque', 'void-cheque': 'Void cheque' };
const NEXT: Record<string, Action[]> = { DRAFT: ['submit', 'cancel'], SUBMITTED: ['approve', 'reject', 'cancel'], APPROVED: ['post', 'cancel'], POSTED: ['reverse'] };
const NEEDS_TEXT: Partial<Record<Action, { title: string; label: string; required: boolean }>> = {
  approve: { title: 'Approve the payment', label: 'Note (optional)', required: false },
  reject: { title: 'Reject the payment', label: 'Why it goes back to draft', required: false },
  reverse: { title: 'Reverse the released payment', label: 'Reason', required: true },
  cancel: { title: 'Cancel the payment', label: 'Reason', required: true },
  'void-cheque': { title: 'Void the post-dated cheque', label: 'Reason', required: true }
};

/**
 * T-19f (D-184, D-185): an approved cheque payment dated after today is handed over as a post-dated cheque and released on or after
 * its date; while the cheque is out it can only be voided (the payment stays approved). The server decides; this only offers.
 */
const actionsFor = (p: ApiSupplierPayment): Action[] => {
  if (p.status !== 'APPROVED' || p.method !== 'CHEQUE') return NEXT[p.status] ?? [];
  if (p.chequeStatus === 'POST_DATED') return p.paymentDate > today() ? ['void-cheque'] : ['post', 'void-cheque'];
  return p.paymentDate > today() ? ['issue-cheque', 'cancel'] : ['post', 'cancel'];
};

const reasons = (error: unknown) => (error instanceof HttpError ? error.reasons.join('; ') : 'The server could not be reached; nothing was saved');

export const SupplierPaymentsPanel: React.FC<{ companyId?: string; openItems: ApiOpenItem[]; onChanged: () => void }> = ({ companyId, openItems, onChanged }) => {
  const api = useMemo(() => getProcurementRepository().p2p, []);
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; bankAccounts: ApiBankAccount[]; payments: ApiSupplierPayment[] }>({ status: 'loading', bankAccounts: [], payments: [] });
  const [asking, setAsking] = useState<{ payment: ApiSupplierPayment; action: Action } | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    if (!api) return;
    try {
      setState({ status: 'ready', ...(await api.loadTreasury({ companyId })) });
    } catch {
      setState({ status: 'error', bankAccounts: [], payments: [] });
    }
  }, [api, companyId]);
  useEffect(() => {
    setState({ status: 'loading', bankAccounts: [], payments: [] });
    void load();
  }, [load]);

  const run = async (payment: ApiSupplierPayment, action: Action, text?: string) => {
    if (!api) return false;
    try {
      const after = await api.paymentAction(payment.id, action, text, { companyId });
      notify(action === 'issue-cheque' ? `Post-dated cheque ${after.chequeNumber ?? ''} handed over; nothing posts until release` : action === 'void-cheque' ? 'Post-dated cheque voided; the payment stays approved' : `${after.number ?? 'Payment'} is ${after.status.toLowerCase()}`, 'success');
      await load();
      onChanged();
      return true;
    } catch (error) {
      notify(reasons(error), 'error');
      return false;
    }
  };

  if (state.status !== 'ready')
    return (
      <div role="status" className="px-4 py-3 rounded-2xl border text-sm bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/30 text-indigo-800 dark:text-indigo-200">
        {state.status === 'error' ? 'Bank accounts and payments could not be loaded (your roles may not include treasury).' : 'Loading bank accounts and payments…'}
      </div>
    );

  return (
    <div className={panel}>
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Supplier payments (server)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">Entered, approved within limit and released by a signatory of the bank account: three different people. Release posts Dr AP control, Cr bank once.</p>
        </div>
        <button type="button" className={primaryButton} onClick={() => setCreating(true)} disabled={!state.bankAccounts.some(a => a.status === 'ACTIVE')}>
          Pay a supplier
        </button>
      </div>
      <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
        {state.bankAccounts.map(a => (
          <div key={a.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 text-xs space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-900 dark:text-slate-100">
                {a.name} <span className="font-mono text-slate-500 dark:text-slate-400">({a.code})</span>
              </span>
              <ServerStatus value={a.status === 'ACTIVE' ? 'OPEN' : 'CLOSED'} />
            </div>
            <div className="text-slate-600 dark:text-slate-300">
              {a.bankName} · <span className="font-mono">{a.accountNumberMasked}</span> · {a.currency}
            </div>
            <div className="text-slate-600 dark:text-slate-300">
              GL <span className="font-mono">{a.glAccountCode}</span> {a.glAccountName} (bank account: payments and receipts only)
            </div>
            <div className="text-slate-600 dark:text-slate-300">
              Signatories:{' '}
              {a.signatories.filter(s => s.isActive).length
                ? a.signatories
                    .filter(s => s.isActive)
                    .map(s => `${s.userName} (up to ${money(s.signingLimit, a.currency)})`)
                    .join(', ')
                : 'none'}
            </div>
          </div>
        ))}
        {state.bankAccounts.length === 0 && <p className="text-xs text-slate-500 dark:text-slate-400">No bank account is set up for this company.</p>}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px]">
          <thead className="bg-slate-50 dark:bg-slate-800/60">
            <tr>
              <th className={th}>Payment</th>
              <th className={th}>Supplier</th>
              <th className={th}>Date</th>
              <th className={th}>From</th>
              <th className={th}>Settles</th>
              <th className={th}>People</th>
              <th className={th}>Status</th>
              <th className={`${th} text-end`}>Amount</th>
              <th className={th}>Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {state.payments.length === 0 && (
              <tr>
                <td className={td} colSpan={9}>
                  No supplier payments yet.
                </td>
              </tr>
            )}
            {state.payments.map(p => (
              <tr key={p.id}>
                <td className={`${td} font-mono whitespace-nowrap`}>
                  {p.number ?? 'Draft'}
                  {p.journalNumber && <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Journal {p.journalNumber}</div>}
                  {p.reversalJournalNumber && <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Reversed by {p.reversalJournalNumber}</div>}
                </td>
                <td className={td}>{p.supplierName}</td>
                <td className={td}>{p.paymentDate}</td>
                <td className={`${td} font-mono`}>
                  {p.bankAccountCode} ({p.bankGlAccountCode})
                  {p.method === 'CASH' && <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">In cash</div>}
                  {p.method === 'CHEQUE' && (
                    <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                      {p.chequeNumber ? `Cheque ${p.chequeNumber}${p.chequeStatus === 'VOID' ? ' (void)' : p.chequeStatus === 'POST_DATED' ? `, post-dated ${p.paymentDate}` : ''}` : 'By cheque'}
                    </div>
                  )}
                  {p.method === 'TRANSFER' && p.supplierBankAccount && <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">To {p.supplierBankAccount.accountMasked}</div>}
                </td>
                <td className={td}>
                  {p.lines.map(l => (
                    <div key={l.id} className={l.releasedAt ? 'line-through text-slate-500 dark:text-slate-400' : ''}>
                      <span className="font-mono">{l.documentNumber}</span> {money(l.amount, p.foreignCurrency ?? p.currency)}
                    </div>
                  ))}
                </td>
                <td className={`${td} text-[11px]`}>
                  <div>Entered: {p.createdByLabel.split(' <')[0]}</div>
                  {p.approvedByLabel && <div>Approved: {p.approvedByLabel.split(' <')[0]}</div>}
                  {p.postedByLabel && <div>Released: {p.postedByLabel.split(' <')[0]}</div>}
                </td>
                <td className={td}>
                  <ServerStatus value={p.status} />
                </td>
                <td className={`${td} text-end font-mono`}>
                  {p.foreignCurrency && p.foreignAmount ? (
                    <>
                      <div>{money(p.foreignAmount, p.foreignCurrency)}</div>
                      <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                        Bank {money(p.amount, p.currency)} at {Number(p.exchangeRate)}
                      </div>
                    </>
                  ) : (
                    money(p.amount, p.currency)
                  )}
                </td>
                <td className={td}>
                  <div className="flex flex-wrap gap-1">
                    {p.runId && p.status !== 'POSTED' && <span className="text-[11px] text-slate-500 dark:text-slate-400">In a payment run</span>}
                    {(p.runId && p.status !== 'POSTED' ? [] : actionsFor(p)).map(action => (
                      <button key={action} type="button" className={actionButton} onClick={() => (NEEDS_TEXT[action] ? setAsking({ payment: p, action }) : void run(p, action))}>
                        {LABEL[action]}
                      </button>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {asking && NEEDS_TEXT[asking.action] && (
        <ReasonDialog
          title={NEEDS_TEXT[asking.action]!.title}
          label={NEEDS_TEXT[asking.action]!.label}
          required={NEEDS_TEXT[asking.action]!.required}
          submitLabel={LABEL[asking.action]}
          onClose={() => setAsking(null)}
          onSubmit={text => run(asking.payment, asking.action, text || undefined)}
        />
      )}
      {creating && (
        <NewPaymentDialog
          bankAccounts={state.bankAccounts.filter(a => a.status === 'ACTIVE')}
          openItems={openItems}
          onClose={() => setCreating(false)}
          onSubmit={async draft => {
            if (!api) return false;
            try {
              await api.createPayment(draft, { companyId });
              notify('Draft payment entered; submit it for approval', 'success');
              await load();
              return true;
            } catch (error) {
              notify(reasons(error), 'error');
              return false;
            }
          }}
        />
      )}
    </div>
  );
};

/** Pays every open, unheld item of one supplier in full (credit notes netted); the server checks and may refuse. */
const NewPaymentDialog: React.FC<{
  bankAccounts: ApiBankAccount[];
  openItems: ApiOpenItem[];
  onClose: () => void;
  onSubmit: (draft: { supplierId: string; bankAccountId: string; paymentDate: string; reference?: string; method?: 'CASH' | 'CHEQUE' }) => Promise<boolean>;
}> = ({ bankAccounts, openItems, onClose, onSubmit }) => {
  const suppliers = useMemo(() => {
    const open = openItems.filter(o => o.status === 'OPEN' && !o.onHold && o.currency === (bankAccounts[0]?.currency ?? 'OMR'));
    const bySupplier = new Map<string, { name: string; total: number; currency: string }>();
    for (const o of open) {
      const row = bySupplier.get(o.supplierId) ?? { name: o.supplierName, total: 0, currency: o.currency };
      row.total += Number(o.outstanding ?? o.amount);
      bySupplier.set(o.supplierId, row);
    }
    return [...bySupplier.entries()].filter(([, r]) => r.total > 0);
  }, [openItems, bankAccounts]);
  const [supplierId, setSupplierId] = useState(suppliers[0]?.[0] ?? '');
  const [bankAccountId, setBankAccountId] = useState(bankAccounts[0]?.id ?? '');
  const [paymentDate, setPaymentDate] = useState(today());
  const [reference, setReference] = useState('');
  const [byCheque, setByCheque] = useState(false);
  const [sending, setSending] = useState(false);
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title="Pay a supplier"
      submitLabel="Enter draft"
      isSubmitting={sending}
      maxWidth="md"
      onSubmit={async e => {
        e.preventDefault();
        setSending(true);
        // T-19d (D-163): a cash account pays only in cash.
        const cash = bankAccounts.find(a => a.id === bankAccountId)?.kind === 'CASH';
        const ok = await onSubmit({ supplierId, bankAccountId, paymentDate, ...(cash ? { method: 'CASH' as const } : byCheque ? { method: 'CHEQUE' as const } : {}), ...(reference.trim() ? { reference: reference.trim() } : {}) });
        setSending(false);
        if (ok) onClose();
      }}
    >
      <div className="space-y-3">
        <SelectField
          label="Supplier"
          required
          value={supplierId}
          onChange={e => setSupplierId(e.target.value)}
          placeholder={suppliers.length ? undefined : 'No supplier has open items to pay'}
          options={suppliers.map(([id, r]) => ({ value: id, label: `${r.name}: ${money(String(r.total), r.currency)} open` }))}
        />
        <SelectField label="From bank account" required value={bankAccountId} onChange={e => setBankAccountId(e.target.value)} options={bankAccounts.map(a => ({ value: a.id, label: a.kind === 'CASH' ? `${a.name} (cash)` : `${a.name} (${a.accountNumberMasked})` }))} />
        {bankAccounts.find(a => a.id === bankAccountId)?.kind !== 'CASH' && (
          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
            <input type="checkbox" checked={byCheque} onChange={e => setByCheque(e.target.checked)} className="rounded border-slate-300 dark:border-slate-600" />
            Pay by cheque (dated after today: handed over as a post-dated cheque and released on its date)
          </label>
        )}
        <TextField label="Payment date" type="date" required value={paymentDate} onChange={e => setPaymentDate(e.target.value)} />
        <TextField label="Reference" value={reference} onChange={e => setReference(e.target.value)} hint="For example the bank transfer reference" />
        <p className="text-xs text-slate-500 dark:text-slate-400">Every open item of the supplier that is not on hold is paid in full, credit notes netted. Another person approves it and a signatory of the account releases it.</p>
      </div>
    </FormModal>
  );
};
