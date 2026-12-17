// T-19f (ADR 0008 section 27, defaults D-178 to D-187): cheques received from customers on the AFE API, on the Finance Accounts
// Receivable screen in http mode. A cheque is kept in a register off the ledger until it is deposited on or after its date; the
// deposit creates a draft customer receipt that another person posts in the receipts section. The server decides every rule; this
// section only sends the request and shows the answer or the reasons for refusing.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { notify } from '@/src/components/common/Feedback';
import { SelectField, TextField } from '@/src/components/common/FormField';
import { FormModal } from '@/src/components/common/FormModal';
import { HttpError } from '@/src/services/dataSource';
import { actionButton, money, panel, primaryButton, ReasonDialog, ServerStatus, td, th, today } from '@/src/modules/procurement/components/server/serverShared';
import { getSalesRepository } from '../../services/salesRepository';
import type { ApiChequesDue, ApiCustomer, ApiReceivedCheque, ApiReceivedCheques, ReceivedChequeDraft } from '../../types/o2cApi';

type ReasonAction = 'bounce' | 'return' | 'cancel';
const REASON: Record<ReasonAction, { title: string; label: string; submit: string }> = {
  bounce: { title: 'Record a bounced cheque', label: 'Why the bank returned it', submit: 'Record bounce' },
  return: { title: 'Return the cheque to the customer', label: 'Reason', submit: 'Return' },
  cancel: { title: 'Cancel the cheque entry', label: 'Reason', submit: 'Cancel entry' }
};
const MONEY = /^\d+(\.\d{1,3})?$/;
const reasons = (error: unknown) => (error instanceof HttpError ? error.reasons.join('; ') : 'The server could not be reached; nothing was saved');

export const ReceivedChequesSection: React.FC<{ companyId?: string; customers: ApiCustomer[]; onChanged: () => void }> = ({ companyId, customers, onChanged }) => {
  const api = useMemo(() => getSalesRepository().o2c, []);
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; cheques: ApiReceivedCheques; due: ApiChequesDue | null }>({ status: 'loading', cheques: { data: [], heldByCustomer: [], depositAccounts: [] }, due: null });
  const [asking, setAsking] = useState<{ cheque: ApiReceivedCheque; action: ReasonAction } | null>(null);
  const [depositing, setDepositing] = useState<ApiReceivedCheque | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    if (!api) return;
    try {
      const [cheques, due] = await Promise.all([api.loadReceivedCheques({ companyId }), api.loadChequesDue(7, { companyId })]);
      setState({ status: 'ready', cheques, due });
    } catch {
      setState(s => ({ ...s, status: 'error' }));
    }
  }, [api, companyId]);
  useEffect(() => {
    setState({ status: 'loading', cheques: { data: [], heldByCustomer: [], depositAccounts: [] }, due: null });
    void load();
  }, [load]);

  const send = async (work: () => Promise<unknown>, done: string) => {
    try {
      await work();
      notify(done, 'success');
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
        {state.status === 'error' ? 'Received cheques could not be loaded (your roles may not include receivables).' : 'Loading received cheques…'}
      </div>
    );

  const { data: cheques, heldByCustomer, depositAccounts } = state.cheques;
  const now = today();
  const dueCount = (state.due?.received.length ?? 0) + (state.due?.issued.length ?? 0);

  return (
    <div className={panel}>
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Received cheques (server)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Held off the ledger: they do not reduce what the customer owes. Deposited on or after the cheque date as a draft receipt that another person posts. A bounce reverses the receipt and puts the customer on credit hold.
          </p>
        </div>
        <button type="button" className={primaryButton} onClick={() => setCreating(true)}>
          Record a cheque
        </button>
      </div>
      <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 space-y-1">
          <div className="font-bold text-slate-900 dark:text-slate-100">Held by customer</div>
          {heldByCustomer.length === 0 && <div className="text-slate-500 dark:text-slate-400">No cheques held.</div>}
          {heldByCustomer.map(h => (
            <div key={h.customerId} className="flex justify-between text-slate-600 dark:text-slate-300">
              <span dir="auto">
                {h.customerName} ({h.count})
              </span>
              <span className="font-mono">{money(h.amount)}</span>
            </div>
          ))}
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 space-y-1">
          <div className="font-bold text-slate-900 dark:text-slate-100">Due within 7 days or overdue ({dueCount})</div>
          {dueCount === 0 && <div className="text-slate-500 dark:text-slate-400">Nothing due.</div>}
          {state.due?.received.map(c => (
            <div key={c.id} className="flex justify-between text-slate-600 dark:text-slate-300">
              <span>
                Received <span className="font-mono">{c.chequeNumber}</span> from <span dir="auto">{c.customerName}</span> on {c.chequeDate}
                {c.overdue && <span className="ms-1.5 font-semibold text-rose-700 dark:text-rose-300">Overdue</span>}
              </span>
              <span className="font-mono">{money(c.amount, c.currency)}</span>
            </div>
          ))}
          {state.due?.issued.map(c => (
            <div key={c.id} className="flex justify-between text-slate-600 dark:text-slate-300">
              <span>
                Issued <span className="font-mono">{c.number}</span> ({c.bankAccountCode}) to <span dir="auto">{c.payee}</span> on {c.chequeDate}
              </span>
              <span className="font-mono">{money(c.amount)}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px]">
          <thead className="bg-slate-50 dark:bg-slate-800/60">
            <tr>
              <th className={th}>Register</th>
              <th className={th}>Customer</th>
              <th className={th}>Cheque</th>
              <th className={th}>Cheque date</th>
              <th className={th}>Deposit</th>
              <th className={th}>Status</th>
              <th className={`${th} text-end`}>Amount</th>
              <th className={th}>Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {cheques.length === 0 && (
              <tr>
                <td className={td} colSpan={8}>
                  No cheques recorded yet.
                </td>
              </tr>
            )}
            {cheques.map(c => (
              <tr key={c.id}>
                <td className={`${td} font-mono whitespace-nowrap`}>
                  {c.number}
                  <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Received {c.receivedDate}</div>
                </td>
                <td className={td} dir="auto">
                  {c.customerName}
                </td>
                <td className={td}>
                  <span className="font-mono">{c.chequeNumber}</span>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400" dir="auto">
                    {c.drawerBank}
                  </div>
                </td>
                <td className={td}>
                  {c.chequeDate}
                  {c.status === 'HELD' && c.chequeDate > now && <div className="text-[11px] text-slate-500 dark:text-slate-400">Post-dated</div>}
                </td>
                <td className={`${td} text-[11px]`}>
                  {c.depositBankAccountCode && (
                    <div>
                      Into <span className="font-mono">{c.depositBankAccountCode}</span>
                    </div>
                  )}
                  {c.receiptId && (
                    <div>
                      Receipt {c.receiptNumber && <span className="font-mono">{c.receiptNumber} </span>}({(c.receiptStatus ?? '').toLowerCase()})
                    </div>
                  )}
                  {c.creditedOnStatement && <div className="text-emerald-700 dark:text-emerald-300">Credited on a bank statement</div>}
                  {c.bounceDate && <div className="text-rose-700 dark:text-rose-300">Bounced {c.bounceDate}</div>}
                  {c.reason && <div dir="auto">{c.reason}</div>}
                  {c.replacedByNumber && <div>Replaced by {c.replacedByNumber}</div>}
                </td>
                <td className={td}>
                  <ServerStatus value={c.status} />
                </td>
                <td className={`${td} text-end font-mono`}>{money(c.amount, c.currency)}</td>
                <td className={td}>
                  <div className="flex flex-wrap gap-1">
                    {c.status === 'HELD' && (
                      <>
                        <button type="button" className={actionButton} onClick={() => setDepositing(c)}>
                          Deposit
                        </button>
                        <button type="button" className={actionButton} onClick={() => setAsking({ cheque: c, action: 'return' })}>
                          Return
                        </button>
                        <button type="button" className={actionButton} onClick={() => setAsking({ cheque: c, action: 'cancel' })}>
                          Cancel
                        </button>
                      </>
                    )}
                    {c.status === 'DEPOSITED' && (
                      <>
                        <button type="button" className={actionButton} onClick={() => void send(() => api!.chequeAction(c.id, 'clear', undefined, { companyId }), `${c.number} cleared`)}>
                          Mark cleared
                        </button>
                        <button type="button" className={actionButton} onClick={() => setAsking({ cheque: c, action: 'bounce' })}>
                          Bounced
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {asking && (
        <ReasonDialog
          title={REASON[asking.action].title}
          label={REASON[asking.action].label}
          required
          submitLabel={REASON[asking.action].submit}
          onClose={() => setAsking(null)}
          onSubmit={text => send(() => api!.chequeAction(asking.cheque.id, asking.action, text, { companyId }), `${asking.cheque.number}: ${REASON[asking.action].submit.toLowerCase()} recorded`)}
        />
      )}
      {depositing && (
        <DepositDialog
          cheque={depositing}
          accounts={depositAccounts}
          onClose={() => setDepositing(null)}
          onSubmit={(bankAccountId, depositDate) => send(() => api!.depositCheque(depositing.id, bankAccountId, depositDate, { companyId }), `${depositing.number} deposited; another person posts its receipt`)}
        />
      )}
      {creating && (
        <NewChequeDialog
          customers={customers.filter(c => c.status === 'ACTIVE')}
          onClose={() => setCreating(false)}
          onSubmit={draft => send(() => api!.createReceivedCheque(draft, { companyId }), 'Cheque recorded; nothing is posted until it is deposited')}
        />
      )}
    </div>
  );
};

const DepositDialog: React.FC<{ cheque: ApiReceivedCheque; accounts: { id: string; code: string; name: string }[]; onClose: () => void; onSubmit: (bankAccountId: string, depositDate: string) => Promise<boolean> }> = ({
  cheque,
  accounts,
  onClose,
  onSubmit
}) => {
  const [bankAccountId, setBankAccountId] = useState(accounts[0]?.id ?? '');
  const [depositDate, setDepositDate] = useState(today());
  const [sending, setSending] = useState(false);
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title={`Deposit cheque ${cheque.chequeNumber}`}
      submitLabel="Deposit"
      isSubmitting={sending}
      maxWidth="md"
      onSubmit={async e => {
        e.preventDefault();
        setSending(true);
        const ok = await onSubmit(bankAccountId, depositDate);
        setSending(false);
        if (ok) onClose();
      }}
    >
      <div className="space-y-3">
        <SelectField label="Into bank account" required value={bankAccountId} onChange={e => setBankAccountId(e.target.value)} placeholder={accounts.length ? undefined : 'No active bank account'} options={accounts.map(a => ({ value: a.id, label: `${a.name} (${a.code})` }))} />
        <TextField label="Deposit date" type="date" required value={depositDate} onChange={e => setDepositDate(e.target.value)} hint={`On or after the cheque date, ${cheque.chequeDate}, and not in the future`} />
        <p className="text-xs text-slate-500 dark:text-slate-400">A draft receipt of {money(cheque.amount, cheque.currency)} is created; someone other than you posts it.</p>
      </div>
    </FormModal>
  );
};

const NewChequeDialog: React.FC<{ customers: ApiCustomer[]; onClose: () => void; onSubmit: (draft: ReceivedChequeDraft) => Promise<boolean> }> = ({ customers, onClose, onSubmit }) => {
  const [draft, setDraft] = useState<ReceivedChequeDraft>({ customerId: customers[0]?.id ?? '', drawerBank: '', chequeNumber: '', amount: '', chequeDate: today(), receivedDate: today() });
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const set = (change: Partial<ReceivedChequeDraft>) => setDraft(d => ({ ...d, ...change }));
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title="Record a received cheque"
      submitLabel="Record"
      isSubmitting={sending}
      maxWidth="md"
      onSubmit={async e => {
        e.preventDefault();
        if (!MONEY.test(draft.amount.trim())) {
          setError('Use an amount with at most 3 decimals, for example 1050.000.');
          return;
        }
        setError('');
        setSending(true);
        const ok = await onSubmit({ ...draft, amount: draft.amount.trim(), drawerBank: draft.drawerBank.trim(), chequeNumber: draft.chequeNumber.trim() });
        setSending(false);
        if (ok) onClose();
      }}
    >
      <div className="space-y-3">
        <SelectField label="Customer" required value={draft.customerId} onChange={e => set({ customerId: e.target.value })} placeholder={customers.length ? undefined : 'No active customer'} options={customers.map(c => ({ value: c.id, label: `${c.code} ${c.name}` }))} />
        <TextField label="Drawn on bank" required value={draft.drawerBank} onChange={e => set({ drawerBank: e.target.value })} />
        <TextField label="Cheque number" required value={draft.chequeNumber} onChange={e => set({ chequeNumber: e.target.value })} />
        <TextField label="Amount (OMR)" required inputMode="decimal" value={draft.amount} error={error} onChange={e => set({ amount: e.target.value })} />
        <TextField label="Cheque date" type="date" required value={draft.chequeDate} onChange={e => set({ chequeDate: e.target.value })} hint="A later date makes it a post-dated cheque" />
        <TextField label="Received on" type="date" required value={draft.receivedDate} onChange={e => set({ receivedDate: e.target.value })} />
      </div>
    </FormModal>
  );
};
