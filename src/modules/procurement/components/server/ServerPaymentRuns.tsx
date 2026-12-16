// T-19c (ADR 0008 section 21, defaults D-148 to D-157): payment runs, supplier bank details, cheque books and payment files on
// the AFE API, on the Finance Accounts Payable screen in http mode. The server decides every rule (who may build, approve and
// release, signing limits, verified bank details, cheque numbers); this panel only sends the request and shows the answer.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { notify } from '@/src/components/common/Feedback';
import { SelectField, TextField } from '@/src/components/common/FormField';
import { FormModal } from '@/src/components/common/FormModal';
import { HttpError } from '@/src/services/dataSource';
import { getProcurementRepository } from '../../services/procurementRepository';
import type { ApiBankAccount, ApiCheque, ApiChequeBook, ApiPaymentMethod, ApiPaymentRun, ApiRunPreview, ApiSupplierBankAccount, SupplierBankDraft } from '../../types/p2pApi';
import { actionButton, money, panel, primaryButton, ReasonDialog, ServerStatus, td, th, today } from './serverShared';

type RunAction = 'submit' | 'withdraw' | 'approve' | 'reject' | 'release' | 'cancel';
const LABEL: Record<RunAction, string> = { submit: 'Submit', withdraw: 'Withdraw', approve: 'Approve', reject: 'Reject', release: 'Release', cancel: 'Cancel run' };
const NEXT: Record<string, RunAction[]> = { DRAFT: ['submit', 'cancel'], SUBMITTED: ['approve', 'reject', 'withdraw', 'cancel'], APPROVED: ['release', 'cancel'] };
const NEEDS_TEXT: Partial<Record<RunAction, { title: string; label: string; required: boolean }>> = {
  approve: { title: 'Approve the payment run', label: 'Note (optional)', required: false },
  reject: { title: 'Reject the payment run', label: 'Why it goes back to draft', required: false },
  cancel: { title: 'Cancel the payment run', label: 'Reason', required: true }
};
type Supplier = { id: string; code: string; name: string; currency: string };
type Asking =
  | { kind: 'run'; run: ApiPaymentRun; action: RunAction }
  | { kind: 'remove'; run: ApiPaymentRun; paymentId: string; supplierName: string }
  | { kind: 'file'; run: ApiPaymentRun; format: 'PAIN001' | 'CSV' }
  | { kind: 'leaf'; book: ApiChequeBook };

const reasons = (error: unknown) => (error instanceof HttpError ? error.reasons.join('; ') : 'The server could not be reached; nothing was saved');
const person = (label: string | null) => (label ? label.split(' <')[0] : '');
const sub = 'text-[11px] text-slate-500 dark:text-slate-400';
const heading = 'text-sm font-bold text-slate-900 dark:text-slate-100';

/** Saves the file the server built; it is not kept on the server (only its hash). */
const download = (fileName: string, mediaType: string, content: string) => {
  const url = URL.createObjectURL(new Blob([content], { type: mediaType }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
};

export const PaymentRunsPanel: React.FC<{ companyId?: string; onChanged: () => void }> = ({ companyId, onChanged }) => {
  const api = useMemo(() => getProcurementRepository().p2p, []);
  const scope = useMemo(() => ({ companyId }), [companyId]);
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; runs: ApiPaymentRun[]; bankAccounts: ApiBankAccount[]; banks: ApiSupplierBankAccount[]; suppliers: Supplier[] }>({
    status: 'loading',
    runs: [],
    bankAccounts: [],
    banks: [],
    suppliers: []
  });
  const [cheques, setCheques] = useState<{ accountId: string; books: ApiChequeBook[]; cheques: ApiCheque[] }>({ accountId: '', books: [], cheques: [] });
  const [asking, setAsking] = useState<Asking | null>(null);
  const [building, setBuilding] = useState(false);
  const [editingBank, setEditingBank] = useState<{ supplierId: string; account: ApiSupplierBankAccount | null } | null>(null);
  const [addingBook, setAddingBook] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const chequeAccount = useRef('');
  const loadCheques = useCallback(
    async (accountId: string) => {
      if (!api || !accountId) return;
      chequeAccount.current = accountId;
      try {
        const [books, list] = await Promise.all([api.loadChequeBooks(accountId, scope), api.loadCheques(accountId, scope)]);
        setCheques({ accountId, books, cheques: list });
      } catch {
        setCheques({ accountId, books: [], cheques: [] });
      }
    },
    [api, scope]
  );
  const load = useCallback(async () => {
    if (!api) return;
    try {
      const [runs, treasury, banks] = await Promise.all([api.loadRuns(scope), api.loadTreasury(scope), api.loadSupplierBanks(scope)]);
      setState({ status: 'ready', runs, bankAccounts: treasury.bankAccounts, banks: banks.accounts, suppliers: banks.suppliers });
      const accountId = chequeAccount.current || treasury.bankAccounts.find(a => a.status === 'ACTIVE')?.id || '';
      await loadCheques(accountId);
    } catch {
      setState(s => ({ ...s, status: 'error' }));
    }
  }, [api, scope, loadCheques]);
  useEffect(() => {
    void load();
  }, [load]);

  /** Sends one action, reloads and reports the server's answer; false keeps a dialog open. */
  const send = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      notify(done, 'success');
      await load();
      onChanged();
      return true;
    } catch (error) {
      notify(reasons(error), 'error');
      return false;
    }
  };
  const runAction = (run: ApiPaymentRun, action: RunAction, text?: string) => send(() => api!.runAction(run.id, action, text, scope), `${run.number}: ${LABEL[action].toLowerCase()} done`);
  const file = async (run: ApiPaymentRun, format: 'PAIN001' | 'CSV', reason?: string) => {
    try {
      const f = await api!.runFile(run.id, format, reason, scope);
      download(f.fileName, f.mediaType, f.content);
      notify(`${f.fileName} built${f.duplicate ? ' (marked duplicate)' : ''}; SHA-256 ${f.fileHash.slice(0, 12)}…`, 'success');
      await load();
      return true;
    } catch (error) {
      notify(reasons(error), 'error');
      return false;
    }
  };

  if (!api) return null;
  if (state.status !== 'ready')
    return (
      <div role="status" className="px-4 py-3 rounded-2xl border text-sm bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/30 text-indigo-800 dark:text-indigo-200">
        {state.status === 'error' ? 'Payment runs could not be loaded (your roles may not include treasury).' : 'Loading payment runs…'}
      </div>
    );

  const activeAccounts = state.bankAccounts.filter(a => a.status === 'ACTIVE');
  const supplierName = (id: string) => state.suppliers.find(s => s.id === id)?.name ?? 'Supplier';

  return (
    <div className="space-y-4">
      <div className={panel}>
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className={heading}>Payment runs (server)</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Built from the payment proposal, one payment per supplier. Approved once on the run total, released by a signatory within limit; transfers go to verified supplier bank details, cheques take the next number of the book.
            </p>
          </div>
          <button type="button" className={primaryButton} onClick={() => setBuilding(true)} disabled={!activeAccounts.length}>
            Build a payment run
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px]">
            <thead className="bg-slate-50 dark:bg-slate-800/60">
              <tr>
                <th className={th}>Run</th>
                <th className={th}>Method</th>
                <th className={th}>Pay date</th>
                <th className={th}>From</th>
                <th className={th}>People</th>
                <th className={th}>Status</th>
                <th className={`${th} text-end`}>Total</th>
                <th className={th}>Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {state.runs.length === 0 && (
                <tr>
                  <td className={td} colSpan={8}>
                    No payment runs yet.
                  </td>
                </tr>
              )}
              {state.runs.map(r => (
                <React.Fragment key={r.id}>
                  <tr>
                    <td className={`${td} font-mono whitespace-nowrap`}>
                      <button type="button" className="underline decoration-dotted" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
                        {r.number}
                      </button>
                      <div className={`font-sans ${sub}`}>
                        {r.paymentCount} payment{r.paymentCount === 1 ? '' : 's'}, due by {r.payBy}
                      </div>
                    </td>
                    <td className={td}>{r.method === 'CHEQUE' ? 'Cheque' : 'Bank transfer'}</td>
                    <td className={td}>{r.paymentDate}</td>
                    <td className={`${td} font-mono`}>{r.bankAccountCode}</td>
                    <td className={`${td} text-[11px]`}>
                      <div>Built: {person(r.createdByLabel)}</div>
                      {r.approvedByLabel && <div>Approved: {person(r.approvedByLabel)}</div>}
                      {r.releasedByLabel && <div>Released: {person(r.releasedByLabel)}</div>}
                    </td>
                    <td className={td}>
                      <ServerStatus value={r.status} />
                      {r.cancelReason && <div className={sub}>{r.cancelReason}</div>}
                    </td>
                    <td className={`${td} text-end font-mono`}>{money(r.total, r.currency)}</td>
                    <td className={td}>
                      <div className="flex flex-wrap gap-1">
                        {(NEXT[r.status] ?? []).map(action => (
                          <button key={action} type="button" className={actionButton} onClick={() => (NEEDS_TEXT[action] ? setAsking({ kind: 'run', run: r, action }) : void runAction(r, action))}>
                            {LABEL[action]}
                          </button>
                        ))}
                        {r.status === 'RELEASED' &&
                          r.method === 'TRANSFER' &&
                          (['PAIN001', 'CSV'] as const).map(format => (
                            <button key={format} type="button" className={actionButton} onClick={() => (r.files.length ? setAsking({ kind: 'file', run: r, format }) : void file(r, format))}>
                              {format === 'PAIN001' ? 'pain.001 file' : 'CSV file'}
                            </button>
                          ))}
                      </div>
                    </td>
                  </tr>
                  {open === r.id && (
                    <tr>
                      <td className="px-3 pb-3 bg-slate-50/60 dark:bg-slate-800/30" colSpan={8}>
                        <table className="w-full mt-2">
                          <thead>
                            <tr>
                              <th className={th}>Payment</th>
                              <th className={th}>Supplier</th>
                              <th className={th}>Paid to</th>
                              <th className={th}>Status</th>
                              <th className={`${th} text-end`}>Amount</th>
                              <th className={th}>
                                <span className="sr-only">Actions</span>
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {r.payments.map(p => (
                              <tr key={p.id}>
                                <td className={`${td} font-mono`}>{p.number ?? 'Draft'}</td>
                                <td className={td}>
                                  {p.supplierName} <span className={`font-mono ${sub}`}>{p.supplierCode}</span>
                                </td>
                                <td className={td}>
                                  {p.method === 'CHEQUE' ? (
                                    p.chequeNumber ? (
                                      <span className="font-mono">Cheque {p.chequeNumber}</span>
                                    ) : (
                                      'Cheque on release'
                                    )
                                  ) : p.supplierBankAccount ? (
                                    <span>
                                      {p.supplierBankAccount.bankName} <span className="font-mono">{p.supplierBankAccount.accountMasked}</span>
                                    </span>
                                  ) : (
                                    'No bank details'
                                  )}
                                </td>
                                <td className={td}>
                                  <ServerStatus value={p.status} />
                                </td>
                                <td className={`${td} text-end font-mono`}>{money(p.amount, r.currency)}</td>
                                <td className={td}>
                                  {['DRAFT', 'SUBMITTED', 'APPROVED'].includes(r.status) && p.status !== 'CANCELLED' && (
                                    <button type="button" className={actionButton} onClick={() => setAsking({ kind: 'remove', run: r, paymentId: p.id, supplierName: p.supplierName })}>
                                      Take out
                                    </button>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {r.files.length > 0 && (
                          <div className="mt-2 text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
                            {r.files.map(f => (
                              <div key={f.sequence}>
                                File {f.sequence} ({f.format === 'PAIN001' ? 'pain.001' : 'CSV'}) by {person(f.generatedByLabel)}: {f.paymentCount} payments, {money(f.total, r.currency)}, SHA-256{' '}
                                <span className="font-mono">{f.fileHash.slice(0, 16)}…</span>
                                {f.isDuplicate && <span className="font-semibold text-amber-700 dark:text-amber-300"> duplicate: {f.reason}</span>}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className={panel}>
          <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className={heading}>Supplier bank details</h2>
              <p className={sub}>Shown masked. Verified by someone other than the last person who changed them; any change needs verifying again.</p>
            </div>
            <button type="button" className={actionButton} onClick={() => setEditingBank({ supplierId: state.suppliers[0]?.id ?? '', account: null })} disabled={!state.suppliers.length}>
              Add bank details
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px]">
              <thead className="bg-slate-50 dark:bg-slate-800/60">
                <tr>
                  <th className={th}>Supplier</th>
                  <th className={th}>Account</th>
                  <th className={th}>Verified</th>
                  <th className={th}>Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {state.banks.length === 0 && (
                  <tr>
                    <td className={td} colSpan={4}>
                      No supplier bank details yet.
                    </td>
                  </tr>
                )}
                {state.banks.map(b => (
                  <tr key={b.id} className={b.isActive ? '' : 'opacity-60'}>
                    <td className={td}>
                      {supplierName(b.supplierId)}
                      <div className={sub}>{b.beneficiaryName}</div>
                    </td>
                    <td className={td}>
                      {b.bankName} <span className="font-mono">{b.swiftCode}</span>
                      <div className="font-mono">
                        {b.ibanMasked || b.accountNumberMasked} · {b.currency}
                      </div>
                    </td>
                    <td className={`${td} text-[11px]`}>
                      {!b.isActive ? 'Inactive' : b.verified ? `Yes, by ${person(b.verifiedByLabel)}` : <span className="font-semibold text-amber-700 dark:text-amber-300">Not yet (changed by {person(b.updatedByLabel)})</span>}
                    </td>
                    <td className={td}>
                      <div className="flex flex-wrap gap-1">
                        {b.isActive && !b.verified && (
                          <button type="button" className={actionButton} onClick={() => void send(() => api.verifySupplierBank(b.id, scope), 'Bank details verified')}>
                            Verify
                          </button>
                        )}
                        {b.isActive && (
                          <button type="button" className={actionButton} onClick={() => setEditingBank({ supplierId: b.supplierId, account: b })}>
                            Change
                          </button>
                        )}
                        <button type="button" className={actionButton} onClick={() => void send(() => api.updateSupplierBank(b.id, { isActive: !b.isActive }, scope), b.isActive ? 'Bank details deactivated' : 'Bank details active again; verify them')}>
                          {b.isActive ? 'Deactivate' : 'Activate'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className={panel}>
          <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className={heading}>Cheque books and register</h2>
              <p className={sub}>A cheque takes the next number at release. A spoiled leaf is voided; an issued cheque is voided only by reversing its payment.</p>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-[11px] text-slate-600 dark:text-slate-300">
                <span className="sr-only">Bank account</span>
                <select className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100" value={cheques.accountId} onChange={e => void loadCheques(e.target.value)}>
                  {state.bankAccounts.map(a => (
                    <option key={a.id} value={a.id}>
                      {a.code}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className={actionButton} onClick={() => setAddingBook(true)} disabled={!cheques.accountId || cheques.books.some(b => b.status === 'ACTIVE')}>
                Add cheque book
              </button>
            </div>
          </div>
          <div className="p-4 space-y-2">
            {cheques.books.length === 0 && <p className="text-xs text-slate-500 dark:text-slate-400">No cheque book for this account.</p>}
            {cheques.books.map(b => (
              <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 text-xs">
                <span className="text-slate-700 dark:text-slate-200">
                  <span className="font-mono">
                    {b.firstNumber}–{b.lastNumber}
                  </span>{' '}
                  · next <span className="font-mono">{b.nextNumber ?? 'none'}</span> · {b.leavesLeft} left
                </span>
                <span className="flex items-center gap-2">
                  <ServerStatus value={b.status === 'ACTIVE' ? 'OPEN' : 'CLOSED'} />
                  {b.status === 'ACTIVE' && (
                    <button type="button" className={actionButton} onClick={() => setAsking({ kind: 'leaf', book: b })}>
                      Void next leaf
                    </button>
                  )}
                </span>
              </div>
            ))}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px]">
              <thead className="bg-slate-50 dark:bg-slate-800/60">
                <tr>
                  <th className={th}>Cheque</th>
                  <th className={th}>Payee</th>
                  <th className={th}>Date</th>
                  <th className={th}>Status</th>
                  <th className={`${th} text-end`}>Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {cheques.cheques.length === 0 && (
                  <tr>
                    <td className={td} colSpan={5}>
                      No cheques yet.
                    </td>
                  </tr>
                )}
                {cheques.cheques.map(c => (
                  <tr key={c.id}>
                    <td className={`${td} font-mono`}>
                      {c.number}
                      {c.paymentNumber && <div className={`font-sans ${sub}`}>{c.paymentNumber}</div>}
                    </td>
                    <td className={td}>{c.payee || '(spoiled leaf)'}</td>
                    <td className={td}>{c.date}</td>
                    <td className={td}>
                      <ServerStatus value={c.status === 'VOID' ? 'CANCELLED' : c.presented ? 'MATCHED' : 'ISSUED'} />
                      {c.status === 'ISSUED' && <div className={sub}>{c.presented ? 'Presented (matched on a statement)' : 'Not yet presented'}</div>}
                      {c.voidReason && <div className={sub}>{c.voidReason}</div>}
                    </td>
                    <td className={`${td} text-end font-mono`}>{c.status === 'VOID' && !c.paymentNumber ? '' : money(c.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {asking?.kind === 'run' && NEEDS_TEXT[asking.action] && (
        <ReasonDialog
          title={NEEDS_TEXT[asking.action]!.title}
          label={NEEDS_TEXT[asking.action]!.label}
          required={NEEDS_TEXT[asking.action]!.required}
          submitLabel={LABEL[asking.action]}
          onClose={() => setAsking(null)}
          onSubmit={text => runAction(asking.run, asking.action, text || undefined)}
        />
      )}
      {asking?.kind === 'remove' && (
        <ReasonDialog
          title={`Take ${asking.supplierName} out of ${asking.run.number}`}
          label={asking.run.status === 'APPROVED' ? 'Reason (the run goes back for approval)' : 'Reason'}
          required
          submitLabel="Take out"
          onClose={() => setAsking(null)}
          onSubmit={text => send(() => api.removeRunPayment(asking.run.id, asking.paymentId, text, scope), 'Payment taken out of the run')}
        />
      )}
      {asking?.kind === 'file' && (
        <ReasonDialog
          title={`Build ${asking.run.number} again`}
          label="A file was already built for this run. Why is another needed? It will be marked duplicate."
          required
          submitLabel="Build file"
          onClose={() => setAsking(null)}
          onSubmit={text => file(asking.run, asking.format, text)}
        />
      )}
      {asking?.kind === 'leaf' && (
        <ReasonDialog
          title={`Void cheque ${asking.book.nextNumber}`}
          label="Why the leaf is spoiled"
          required
          submitLabel="Void leaf"
          onClose={() => setAsking(null)}
          onSubmit={text => send(() => api.voidLeaf(asking.book.id, text, scope), `Cheque ${asking.book.nextNumber} voided`)}
        />
      )}
      {building && (
        <BuildRunDialog
          bankAccounts={activeAccounts.filter(a => a.kind !== 'CASH')}
          preview={(payBy, method) => api.previewRun(payBy, method, scope)}
          onClose={() => setBuilding(false)}
          onSubmit={draft => send(() => api.buildRun(draft, scope), 'Payment run built; submit it for approval')}
        />
      )}
      {editingBank && (
        <BankDetailsDialog
          suppliers={state.suppliers}
          supplierId={editingBank.supplierId}
          account={editingBank.account}
          onClose={() => setEditingBank(null)}
          onSubmit={(supplierId, draft) =>
            editingBank.account
              ? send(() => api.updateSupplierBank(editingBank.account!.id, draft, scope), 'Bank details changed; another person verifies them')
              : send(() => api.addSupplierBank(supplierId, draft, scope), 'Bank details added; another person verifies them')
          }
        />
      )}
      {addingBook && (
        <ChequeBookDialog
          onClose={() => setAddingBook(false)}
          onSubmit={(first, last) => send(() => api.addChequeBook(cheques.accountId, first, last, scope), 'Cheque book added')}
        />
      )}
    </div>
  );
};

/** Runs pay by transfer or cheque; cash payments are single payments from a cash account (T-19d, D-163). */
type RunMethod = Exclude<ApiPaymentMethod, 'CASH'>;

/** Previews the run on the server (who is paid, who is left out and why) before it is built. */
const BuildRunDialog: React.FC<{
  bankAccounts: ApiBankAccount[];
  preview: (payBy: string, method: RunMethod) => Promise<ApiRunPreview>;
  onClose: () => void;
  onSubmit: (draft: { bankAccountId: string; paymentDate: string; payBy: string; method: RunMethod; supplierIds: string[] }) => Promise<boolean>;
}> = ({ bankAccounts, preview, onClose, onSubmit }) => {
  const [bankAccountId, setBankAccountId] = useState(bankAccounts[0]?.id ?? '');
  const [paymentDate, setPaymentDate] = useState(today());
  const [payBy, setPayBy] = useState(today());
  const [method, setMethod] = useState<RunMethod>('TRANSFER');
  const [plan, setPlan] = useState<ApiRunPreview | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  useEffect(() => {
    let live = true;
    preview(payBy, method)
      .then(p => {
        if (!live) return;
        setPlan(p);
        setPicked(p.included.map(i => i.supplierId));
      })
      .catch(error => {
        if (live) notify(reasons(error), 'error');
      });
    return () => {
      live = false;
    };
  }, [payBy, method, preview]);
  const total = plan ? plan.included.filter(i => picked.includes(i.supplierId)).reduce((sum, i) => sum + Number(i.amount), 0) : 0;
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title="Build a payment run"
      submitLabel="Build run"
      isSubmitting={sending}
      maxWidth="lg"
      onSubmit={async e => {
        e.preventDefault();
        if (!picked.length) {
          notify('Pick at least one supplier to pay', 'error');
          return;
        }
        setSending(true);
        const ok = await onSubmit({ bankAccountId, paymentDate, payBy, method, supplierIds: picked });
        setSending(false);
        if (ok) onClose();
      }}
    >
      <div className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <SelectField label="From bank account" required value={bankAccountId} onChange={e => setBankAccountId(e.target.value)} options={bankAccounts.map(a => ({ value: a.id, label: `${a.name} (${a.accountNumberMasked})` }))} />
          <SelectField
            label="Method"
            required
            value={method}
            onChange={e => setMethod(e.target.value as RunMethod)}
            options={[
              { value: 'TRANSFER', label: 'Bank transfer (verified details)' },
              { value: 'CHEQUE', label: 'Cheque' }
            ]}
          />
          <TextField label="Pay items due by" type="date" required value={payBy} onChange={e => setPayBy(e.target.value)} />
          <TextField label="Payment date" type="date" required value={paymentDate} onChange={e => setPaymentDate(e.target.value)} />
        </div>
        {!plan && <p className="text-xs text-slate-500 dark:text-slate-400">Asking the server who is due…</p>}
        {plan && (
          <fieldset className="space-y-1">
            <legend className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">Suppliers to pay</legend>
            {plan.included.length === 0 && <p className="text-xs text-slate-500 dark:text-slate-400">No supplier can be paid on these settings.</p>}
            {plan.included.map(i => (
              <label key={i.supplierId} className="flex items-center justify-between gap-2 text-xs text-slate-700 dark:text-slate-200">
                <span className="flex items-center gap-2">
                  <input type="checkbox" checked={picked.includes(i.supplierId)} onChange={e => setPicked(p => (e.target.checked ? [...p, i.supplierId] : p.filter(x => x !== i.supplierId)))} />
                  {i.supplierName} ({i.lines.length} item{i.lines.length === 1 ? '' : 's'})
                </span>
                <span className="font-mono">{money(i.amount, plan.currency)}</span>
              </label>
            ))}
            {plan.excluded.map(x => (
              <div key={x.supplierId} className="text-[11px] text-slate-500 dark:text-slate-400">
                Left out: {x.supplierName}: {x.message}
              </div>
            ))}
            {plan.held.length > 0 && <div className="text-[11px] text-slate-500 dark:text-slate-400">On hold, not paid: {plan.held.map(h => h.documentNumber).join(', ')}</div>}
            <div className="pt-2 text-xs font-semibold text-slate-900 dark:text-slate-100 flex justify-between">
              <span>Run total</span>
              <span className="font-mono">{money(String(total), plan.currency)}</span>
            </div>
          </fieldset>
        )}
      </div>
    </FormModal>
  );
};

const BankDetailsDialog: React.FC<{
  suppliers: Supplier[];
  supplierId: string;
  account: ApiSupplierBankAccount | null;
  onClose: () => void;
  onSubmit: (supplierId: string, draft: SupplierBankDraft) => Promise<boolean>;
}> = ({ suppliers, supplierId: initial, account, onClose, onSubmit }) => {
  const [supplierId, setSupplierId] = useState(initial);
  const [draft, setDraft] = useState<SupplierBankDraft>({
    bankName: account?.bankName ?? '',
    swiftCode: account?.swiftCode ?? '',
    accountNumber: '',
    iban: '',
    currency: account?.currency ?? suppliers.find(s => s.id === initial)?.currency ?? 'OMR',
    beneficiaryName: account?.beneficiaryName ?? ''
  });
  const [sending, setSending] = useState(false);
  const set = (key: keyof SupplierBankDraft) => (e: React.ChangeEvent<HTMLInputElement>) => setDraft(d => ({ ...d, [key]: e.target.value }));
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title={account ? 'Change supplier bank details' : 'Add supplier bank details'}
      submitLabel="Save"
      isSubmitting={sending}
      maxWidth="md"
      onSubmit={async e => {
        e.preventDefault();
        setSending(true);
        const ok = await onSubmit(supplierId, draft);
        setSending(false);
        if (ok) onClose();
      }}
    >
      <div className="space-y-3">
        {!account && <SelectField label="Supplier" required value={supplierId} onChange={e => setSupplierId(e.target.value)} options={suppliers.map(s => ({ value: s.id, label: `${s.name} (${s.code})` }))} />}
        <TextField label="Beneficiary name" required value={draft.beneficiaryName} onChange={set('beneficiaryName')} hint="As the bank holds it" />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <TextField label="Bank" required value={draft.bankName} onChange={set('bankName')} />
          <TextField label="SWIFT/BIC" required value={draft.swiftCode} onChange={set('swiftCode')} />
          <TextField label="IBAN" value={draft.iban} onChange={set('iban')} hint={account ? `Now ${account.ibanMasked || 'none'}; type the full value again` : undefined} />
          <TextField label="Account number" value={draft.accountNumber} onChange={set('accountNumber')} hint={account ? `Now ${account.accountNumberMasked || 'none'}` : 'Or give an IBAN'} />
          <TextField label="Currency" required value={draft.currency} onChange={set('currency')} />
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">Saved details are unverified until another person with treasury rights verifies them; transfers are refused until then.</p>
      </div>
    </FormModal>
  );
};

const ChequeBookDialog: React.FC<{ onClose: () => void; onSubmit: (first: number, last: number) => Promise<boolean> }> = ({ onClose, onSubmit }) => {
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [sending, setSending] = useState(false);
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title="Add a cheque book"
      submitLabel="Add"
      isSubmitting={sending}
      maxWidth="sm"
      onSubmit={async e => {
        e.preventDefault();
        setSending(true);
        const ok = await onSubmit(Number(first), Number(last));
        setSending(false);
        if (ok) onClose();
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <TextField label="First number" type="number" required value={first} onChange={e => setFirst(e.target.value)} />
        <TextField label="Last number" type="number" required value={last} onChange={e => setLast(e.target.value)} />
      </div>
    </FormModal>
  );
};
