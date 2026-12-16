// T-19d (ADR 0008 section 23, defaults D-158 to D-167): transfers between own accounts and the cash position (Finance 16.02), bank
// entries (charges, interest, other receipts) and booking an unmatched statement line (Finance 16.04), on the AFE API in http mode.
// The server decides who may do what, computes VAT and posts; these panels only send what the user typed and show the answer.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { notify } from '@/src/components/common/Feedback';
import { SelectField, TextField } from '@/src/components/common/FormField';
import { FormModal } from '@/src/components/common/FormModal';
import { HttpError } from '@/src/services/dataSource';
import { getProcurementRepository } from '../../services/procurementRepository';
import type { ApiBankAccount, ApiBankEntry, ApiBankEntryKind, ApiBankTransfer, ApiCashPosition, ApiTreasurySettings, BankEntryDraft, BankTransferDraft } from '../../types/p2pApi';
import { actionButton, money, panel, primaryButton, ReasonDialog, ServerStatus, td, th, today } from './serverShared';

const reasons = (error: unknown) => (error instanceof HttpError ? error.reasons.join('; ') : 'The server could not be reached; nothing was saved');
const signed = (v: string, currency: string) => (v.startsWith('-') ? `−${money(v.slice(1), currency)}` : money(v, currency));
const person = (label: string | null | undefined) => (label ? label.split(' <')[0] : '—');
const KIND: Record<ApiBankEntryKind, string> = { CHARGE: 'Bank charge', INTEREST: 'Interest', OTHER_RECEIPT: 'Other receipt' };
const accountLabel = (a: ApiBankAccount) => (a.kind === 'CASH' ? `${a.code} · ${a.name} (cash)` : `${a.code} · ${a.name} (${a.accountNumberMasked})`);

const LoadState: React.FC<{ status: 'loading' | 'error'; what: string }> = ({ status, what }) => (
  <div role="status" className="px-4 py-3 rounded-2xl border text-sm bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/30 text-indigo-800 dark:text-indigo-200">
    {status === 'error' ? `${what} could not be loaded (your roles may not include treasury).` : `Loading ${what.toLowerCase()}…`}
  </div>
);

/** Runs a server call, reports the result, then reloads. */
const useSend = (reload: () => Promise<void>, onChanged?: () => void) =>
  useCallback(
    async (work: () => Promise<unknown>, done: string) => {
      try {
        await work();
        notify(done, 'success');
        await reload();
        onChanged?.();
        return true;
      } catch (error) {
        notify(reasons(error), 'error');
        return false;
      }
    },
    [reload, onChanged]
  );

// ---------- cash position (D-165) ----------

export const CashPositionPanel: React.FC<{ companyId?: string; version?: number }> = ({ companyId, version }) => {
  const api = useMemo(() => getProcurementRepository().p2p, []);
  const scope = useMemo(() => ({ companyId }), [companyId]);
  const [asOf, setAsOf] = useState(today());
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; position: ApiCashPosition | null }>({ status: 'loading', position: null });
  useEffect(() => {
    if (!api) return;
    let live = true;
    api
      .loadPosition(asOf, scope)
      .then(position => live && setState(position?.totals && Array.isArray(position.accounts) ? { status: 'ready', position } : { status: 'error', position: null }))
      .catch(() => live && setState({ status: 'error', position: null }));
    return () => {
      live = false;
    };
  }, [api, scope, asOf, version]);
  if (!api) return null;
  if (state.status !== 'ready' || !state.position) return <LoadState status={state.status === 'error' ? 'error' : 'loading'} what="The cash position" />;
  const p = state.position;
  return (
    <div className={panel}>
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Cash position (server)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">Book balance of each bank and cash account at the date, its last statement and signed reconciliation, and what is approved but not yet released. Computed on request; nothing is stored.</p>
        </div>
        <label className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2">
          As at
          <input type="date" aria-label="Cash position date" className="rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 text-xs" value={asOf} onChange={e => e.target.value && setAsOf(e.target.value)} />
        </label>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 p-4">
        {[
          ['Bank accounts', p.totals.bank],
          ['Cash accounts', p.totals.cash],
          ['Approved, not released (out)', p.totals.pendingOut],
          ['After what is approved', p.totals.afterPending]
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">{label}</div>
            <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100">{signed(value, p.currency)}</div>
          </div>
        ))}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead className="bg-slate-50 dark:bg-slate-800/60">
            <tr>
              <th className={th}>Account</th>
              <th className={th}>GL</th>
              <th className={`${th} text-end`}>Book balance</th>
              <th className={th}>Last statement</th>
              <th className={th}>Last reconciled</th>
              <th className={`${th} text-end`}>Pending out</th>
              <th className={`${th} text-end`}>Pending in</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {p.accounts.map(a => (
              <tr key={a.id}>
                <td className={td}>
                  <span className="font-mono">{a.code}</span> {a.kind === 'CASH' && <span className="ms-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">CASH</span>}
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">{a.name}</div>
                </td>
                <td className={`${td} font-mono`}>{a.glAccountCode}</td>
                <td className={`${td} text-end font-mono`}>{signed(a.bookBalance, a.currency)}</td>
                <td className={td}>{a.lastStatementDate ? `${a.lastStatementDate} · ${signed(a.lastStatementBalance ?? '0', a.currency)}` : a.kind === 'CASH' ? 'No statements' : 'None yet'}</td>
                <td className={td}>{a.lastReconciledDate ? `${a.lastReconciledDate} · ${person(a.lastReconciledBy)}` : '—'}</td>
                <td className={`${td} text-end font-mono`}>{money(a.pendingOut, a.currency)}</td>
                <td className={`${td} text-end font-mono`}>{money(a.pendingIn, a.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// ---------- transfers (D-159) ----------

export const TransfersPanel: React.FC<{ companyId?: string; onChanged?: () => void }> = ({ companyId, onChanged }) => {
  const api = useMemo(() => getProcurementRepository().p2p, []);
  const scope = useMemo(() => ({ companyId }), [companyId]);
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; transfers: ApiBankTransfer[]; accounts: ApiBankAccount[] }>({ status: 'loading', transfers: [], accounts: [] });
  const [entering, setEntering] = useState(false);
  const [asking, setAsking] = useState<{ t: ApiBankTransfer; action: 'reject' | 'reverse' | 'cancel' } | null>(null);
  const load = useCallback(async () => {
    if (!api) return;
    try {
      const [transfers, { bankAccounts }] = await Promise.all([api.loadTransfers(scope), api.loadTreasury(scope)]);
      setState({ status: 'ready', transfers, accounts: bankAccounts });
    } catch {
      setState({ status: 'error', transfers: [], accounts: [] });
    }
  }, [api, scope]);
  useEffect(() => {
    setState({ status: 'loading', transfers: [], accounts: [] });
    void load();
  }, [load]);
  const send = useSend(load, onChanged);
  if (!api) return null;
  if (state.status !== 'ready') return <LoadState status={state.status} what="Transfers" />;
  const active = state.accounts.filter(a => a.status === 'ACTIVE');
  return (
    <div className={panel}>
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Transfers between own accounts (server)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">Entered by one person, approved within limit by a second and released by a third who signs on the source account. Release posts Dr destination, Cr source once, with an XFER number.</p>
        </div>
        <button type="button" className={primaryButton} onClick={() => setEntering(true)} disabled={active.length < 2}>
          New transfer
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead className="bg-slate-50 dark:bg-slate-800/60">
            <tr>
              <th className={th}>Number</th>
              <th className={th}>From → to</th>
              <th className={th}>Date</th>
              <th className={`${th} text-end`}>Amount</th>
              <th className={th}>Status</th>
              <th className={th}>People</th>
              <th className={th}>Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {state.transfers.length === 0 && (
              <tr>
                <td className={td} colSpan={7}>
                  No transfers yet.
                </td>
              </tr>
            )}
            {state.transfers.map(t => (
              <tr key={t.id}>
                <td className={`${td} font-mono whitespace-nowrap`}>{t.number ?? (t.status === 'DRAFT' ? 'Draft' : '—')}</td>
                <td className={td}>
                  <span className="font-mono">{t.fromAccountCode}</span> → <span className="font-mono">{t.toAccountCode}</span>
                  {t.reference && <div className="text-[11px] text-slate-500 dark:text-slate-400">{t.reference}</div>}
                </td>
                <td className={td}>{t.transferDate}</td>
                <td className={`${td} text-end font-mono`}>{money(t.amount, t.currency)}</td>
                <td className={td}>
                  <ServerStatus value={t.status === 'POSTED' ? 'RELEASED' : t.status} />
                </td>
                <td className={td}>
                  <div>Entered: {person(t.createdByLabel)}</div>
                  {t.approvedByLabel && <div>Approved: {person(t.approvedByLabel)}</div>}
                  {t.postedByLabel && <div>Released: {person(t.postedByLabel)}</div>}
                </td>
                <td className={td}>
                  <div className="flex flex-wrap gap-1">
                    {t.status === 'DRAFT' && (
                      <button type="button" className={actionButton} onClick={() => void send(() => api.transferAction(t.id, 'submit', undefined, scope), 'Transfer sent for approval')}>
                        Submit
                      </button>
                    )}
                    {t.status === 'SUBMITTED' && (
                      <>
                        <button type="button" className={actionButton} onClick={() => void send(() => api.transferAction(t.id, 'approve', undefined, scope), 'Transfer approved')}>
                          Approve
                        </button>
                        <button type="button" className={actionButton} onClick={() => setAsking({ t, action: 'reject' })}>
                          Reject
                        </button>
                      </>
                    )}
                    {t.status === 'APPROVED' && (
                      <button type="button" className={actionButton} onClick={() => void send(() => api.transferAction(t.id, 'release', undefined, scope), 'Transfer released and posted')}>
                        Release
                      </button>
                    )}
                    {['DRAFT', 'SUBMITTED', 'APPROVED'].includes(t.status) && (
                      <button type="button" className={actionButton} onClick={() => setAsking({ t, action: 'cancel' })}>
                        Cancel
                      </button>
                    )}
                    {t.status === 'POSTED' && (
                      <button type="button" className={actionButton} onClick={() => setAsking({ t, action: 'reverse' })}>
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
      {entering && (
        <TransferDialog
          accounts={active}
          onClose={() => setEntering(false)}
          onSubmit={draft => send(() => api.createTransfer(draft, scope), 'Transfer entered; submit it for approval')}
        />
      )}
      {asking && (
        <ReasonDialog
          title={`${asking.action === 'reject' ? 'Reject' : asking.action === 'reverse' ? 'Reverse' : 'Cancel'} transfer ${asking.t.number ?? ''}`}
          label={asking.action === 'reject' ? 'Note (optional)' : 'Reason'}
          required={asking.action !== 'reject'}
          submitLabel={asking.action === 'reject' ? 'Reject' : asking.action === 'reverse' ? 'Reverse' : 'Cancel transfer'}
          onClose={() => setAsking(null)}
          onSubmit={text => send(() => api.transferAction(asking.t.id, asking.action, text || undefined, scope), `Transfer ${asking.action === 'reject' ? 'rejected' : asking.action === 'reverse' ? 'reversed' : 'cancelled'}`)}
        />
      )}
    </div>
  );
};

const TransferDialog: React.FC<{ accounts: ApiBankAccount[]; onClose: () => void; onSubmit: (draft: BankTransferDraft) => Promise<boolean> }> = ({ accounts, onClose, onSubmit }) => {
  const [fromAccountId, setFrom] = useState(accounts[0]?.id ?? '');
  const [toAccountId, setTo] = useState(accounts[1]?.id ?? '');
  const [transferDate, setDate] = useState(today());
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const options = accounts.map(a => ({ value: a.id, label: accountLabel(a) }));
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title="New transfer between own accounts"
      submitLabel="Enter transfer"
      isSubmitting={sending}
      maxWidth="md"
      onSubmit={async e => {
        e.preventDefault();
        if (!/^\d{1,15}(\.\d{1,3})?$/.test(amount.trim()) || Number(amount) <= 0) {
          setError('Give a positive amount with at most 3 decimals.');
          return;
        }
        setSending(true);
        const ok = await onSubmit({ fromAccountId, toAccountId, transferDate, amount: amount.trim(), ...(reference.trim() ? { reference: reference.trim() } : {}) });
        setSending(false);
        if (ok) onClose();
      }}
    >
      <div className="space-y-3">
        <SelectField label="From account" required value={fromAccountId} onChange={e => setFrom(e.target.value)} options={options} />
        <SelectField label="To account" required value={toAccountId} onChange={e => setTo(e.target.value)} options={options} />
        <TextField label="Transfer date" type="date" required value={transferDate} onChange={e => setDate(e.target.value)} />
        <TextField label="Amount (OMR)" required inputMode="decimal" value={amount} error={error} onChange={e => setAmount(e.target.value)} />
        <TextField label="Reference" value={reference} onChange={e => setReference(e.target.value)} />
      </div>
    </FormModal>
  );
};

// ---------- bank entries (D-158, D-160 to D-162) ----------

export const BankEntriesPanel: React.FC<{ companyId?: string; version?: number; onChanged?: () => void }> = ({ companyId, version, onChanged }) => {
  const api = useMemo(() => getProcurementRepository().p2p, []);
  const scope = useMemo(() => ({ companyId }), [companyId]);
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; entries: ApiBankEntry[]; settings: ApiTreasurySettings | null; accounts: ApiBankAccount[] }>({ status: 'loading', entries: [], settings: null, accounts: [] });
  const [entering, setEntering] = useState(false);
  const [settingUp, setSettingUp] = useState(false);
  const [asking, setAsking] = useState<{ e: ApiBankEntry; action: 'reverse' | 'cancel' } | null>(null);
  const load = useCallback(async () => {
    if (!api) return;
    try {
      const [entries, settings, { bankAccounts }] = await Promise.all([api.loadEntries(scope), api.loadTreasurySettings(scope), api.loadTreasury(scope)]);
      setState({ status: 'ready', entries, settings, accounts: bankAccounts });
    } catch {
      setState({ status: 'error', entries: [], settings: null, accounts: [] });
    }
  }, [api, scope]);
  useEffect(() => {
    void load();
  }, [load, version]);
  const send = useSend(load, onChanged);
  if (!api) return null;
  if (state.status !== 'ready') return <LoadState status={state.status} what="Bank entries" />;
  const s = state.settings;
  return (
    <div className={panel}>
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Bank charges, interest and other receipts (server)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Entered by hand or from an unmatched statement line (“Book” above), posted once by someone other than the creator. Charges account:{' '}
            <span className="font-mono">{s?.chargesAccountCode ?? 'not set'}</span> · interest account: <span className="font-mono">{s?.interestAccountCode ?? 'not set'}</span>.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={actionButton} onClick={() => setSettingUp(true)}>
            Accounts
          </button>
          <button type="button" className={primaryButton} onClick={() => setEntering(true)} disabled={!state.accounts.some(a => a.status === 'ACTIVE')}>
            New entry
          </button>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead className="bg-slate-50 dark:bg-slate-800/60">
            <tr>
              <th className={th}>Number</th>
              <th className={th}>Kind</th>
              <th className={th}>Account and date</th>
              <th className={th}>Lines</th>
              <th className={`${th} text-end`}>Amount</th>
              <th className={th}>Status</th>
              <th className={th}>Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {state.entries.length === 0 && (
              <tr>
                <td className={td} colSpan={7}>
                  No bank entries yet.
                </td>
              </tr>
            )}
            {state.entries.map(e => (
              <tr key={e.id}>
                <td className={`${td} font-mono whitespace-nowrap`}>{e.number ?? (e.status === 'DRAFT' ? 'Draft' : '—')}</td>
                <td className={td}>
                  {KIND[e.kind]}
                  {e.statementLineId && <div className="text-[11px] text-slate-500 dark:text-slate-400">From a statement line</div>}
                </td>
                <td className={td}>
                  <span className="font-mono">{e.bankAccountCode}</span> · {e.entryDate}
                  {e.reference && <div className="text-[11px] text-slate-500 dark:text-slate-400">{e.reference}</div>}
                </td>
                <td className={td}>
                  {e.lines.map(l => (
                    <div key={l.lineNo}>
                      <span className="font-mono">{l.accountCode}</span> {l.description} · {money(l.netAmount, e.currency)}
                      {l.taxCode ? ` + VAT ${money(l.vatAmount, e.currency)} (${l.taxCode})` : ''}
                    </div>
                  ))}
                </td>
                <td className={`${td} text-end font-mono whitespace-nowrap`}>{e.kind === 'CHARGE' ? '−' : ''}{money(e.amount, e.currency)}</td>
                <td className={td}>
                  <ServerStatus value={e.status} />
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {person(e.createdByLabel)}
                    {e.postedByLabel ? ` · posted ${person(e.postedByLabel)}` : ''}
                  </div>
                </td>
                <td className={td}>
                  <div className="flex flex-wrap gap-1">
                    {e.status === 'DRAFT' && (
                      <>
                        <button type="button" className={actionButton} onClick={() => void send(() => api.entryAction(e.id, 'post', undefined, scope), 'Entry posted')}>
                          Post
                        </button>
                        <button type="button" className={actionButton} onClick={() => setAsking({ e, action: 'cancel' })}>
                          Cancel
                        </button>
                      </>
                    )}
                    {e.status === 'POSTED' && (
                      <button type="button" className={actionButton} onClick={() => setAsking({ e, action: 'reverse' })}>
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
      {entering && <EntryDialog accounts={state.accounts.filter(a => a.status === 'ACTIVE')} onClose={() => setEntering(false)} onSubmit={draft => send(() => api.createEntry(draft, scope), 'Entry saved as a draft; someone else posts it')} />}
      {settingUp && <SettingsDialog settings={s} onClose={() => setSettingUp(false)} onSubmit={change => send(() => api.saveTreasurySettings(change, scope), 'Treasury accounts saved')} />}
      {asking && (
        <ReasonDialog
          title={`${asking.action === 'reverse' ? 'Reverse' : 'Cancel'} ${KIND[asking.e.kind].toLowerCase()} ${asking.e.number ?? ''}`}
          label="Reason"
          required
          submitLabel={asking.action === 'reverse' ? 'Reverse' : 'Cancel entry'}
          onClose={() => setAsking(null)}
          onSubmit={text => send(() => api.entryAction(asking.e.id, asking.action, text, scope), asking.action === 'reverse' ? 'Entry reversed' : 'Entry cancelled')}
        />
      )}
    </div>
  );
};

const SettingsDialog: React.FC<{ settings: ApiTreasurySettings | null; onClose: () => void; onSubmit: (change: { chargesAccountCode?: string; interestAccountCode?: string }) => Promise<boolean> }> = ({ settings, onClose, onSubmit }) => {
  const [charges, setCharges] = useState(settings?.chargesAccountCode ?? '');
  const [interest, setInterest] = useState(settings?.interestAccountCode ?? '');
  const [sending, setSending] = useState(false);
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title="Treasury accounts"
      submitLabel="Save"
      isSubmitting={sending}
      maxWidth="md"
      onSubmit={async e => {
        e.preventDefault();
        setSending(true);
        const ok = await onSubmit({ ...(charges.trim() ? { chargesAccountCode: charges.trim() } : {}), ...(interest.trim() ? { interestAccountCode: interest.trim() } : {}) });
        setSending(false);
        if (ok) onClose();
      }}
    >
      <div className="space-y-3">
        <p className="text-xs text-slate-600 dark:text-slate-300">Nothing is invented: choose existing active posting accounts that are no control account. Until both are set, charges and interest are refused (default D-158).</p>
        <TextField label="Bank charges expense account (code)" value={charges} onChange={e => setCharges(e.target.value)} />
        <TextField label="Interest income account (code)" value={interest} onChange={e => setInterest(e.target.value)} />
      </div>
    </FormModal>
  );
};

/** A bank entry by hand, or from a statement line (then account, date, reference and amount come from the line). */
export const EntryDialog: React.FC<{
  accounts: ApiBankAccount[];
  line?: { id: string; bankAccountId: string; amount: string; bookingDate: string; reference: string; description: string };
  onClose: () => void;
  onSubmit: (draft: BankEntryDraft) => Promise<boolean>;
}> = ({ accounts, line, onClose, onSubmit }) => {
  const credit = line ? !line.amount.startsWith('-') : true;
  const [kind, setKind] = useState<ApiBankEntryKind>(line ? (credit ? 'INTEREST' : 'CHARGE') : 'CHARGE');
  const [bankAccountId, setAccount] = useState(line?.bankAccountId ?? accounts[0]?.id ?? '');
  const [entryDate, setDate] = useState(line?.bookingDate ?? today());
  const [description, setDescription] = useState(line?.description ?? '');
  const [net, setNet] = useState(line ? line.amount.replace('-', '') : '');
  const [taxCode, setTaxCode] = useState('');
  const [accountCode, setAccountCode] = useState('');
  const [sending, setSending] = useState(false);
  const kinds: ApiBankEntryKind[] = line ? (credit ? ['INTEREST', 'OTHER_RECEIPT'] : ['CHARGE']) : ['CHARGE', 'INTEREST', 'OTHER_RECEIPT'];
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title={line ? `Book statement line ${line.reference || line.description}` : 'New bank entry'}
      submitLabel="Save draft"
      isSubmitting={sending}
      maxWidth="md"
      onSubmit={async e => {
        e.preventDefault();
        setSending(true);
        const ok = await onSubmit({
          kind,
          bankAccountId,
          ...(line ? { fromStatementLineId: line.id } : { entryDate }),
          lines: [{ description: description.trim() || KIND[kind], net: net.trim(), ...(taxCode ? { taxCode } : {}), ...(kind === 'OTHER_RECEIPT' && accountCode.trim() ? { accountCode: accountCode.trim() } : {}) }]
        });
        setSending(false);
        if (ok) onClose();
      }}
    >
      <div className="space-y-3">
        {line && (
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Statement line of {line.bookingDate}: {signed(line.amount, 'OMR')}. The net plus VAT must add up to it; once posted, the line is matched to the entry.
          </p>
        )}
        <SelectField label="Kind" required value={kind} onChange={e => setKind(e.target.value as ApiBankEntryKind)} options={kinds.map(k => ({ value: k, label: KIND[k] }))} />
        {!line && <SelectField label="Bank or cash account" required value={bankAccountId} onChange={e => setAccount(e.target.value)} options={accounts.map(a => ({ value: a.id, label: accountLabel(a) }))} />}
        {!line && <TextField label="Date" type="date" required value={entryDate} onChange={e => setDate(e.target.value)} />}
        {kind === 'OTHER_RECEIPT' && <TextField label="Credit account (code)" required hint="Never AR, AP, GR/IR or a bank account; customer money goes through receipts" value={accountCode} onChange={e => setAccountCode(e.target.value)} />}
        <TextField label="Description" required value={description} onChange={e => setDescription(e.target.value)} />
        <TextField label="Net amount (OMR)" required inputMode="decimal" value={net} onChange={e => setNet(e.target.value)} />
        {kind !== 'INTEREST' && (
          <SelectField
            label="Tax code"
            required={kind === 'CHARGE'}
            hint={kind === 'CHARGE' ? 'Choose the VAT treatment of the charge; confirm it with your tax advisor (default D-161)' : undefined}
            value={taxCode}
            onChange={e => setTaxCode(e.target.value)}
            options={[{ value: '', label: 'Choose…' }, ...['VAT-STD', 'VAT-ZERO', 'VAT-EXEMPT', 'VAT-OOS'].map(c => ({ value: c, label: c }))]}
          />
        )}
      </div>
    </FormModal>
  );
};

/** Opens the entry dialog for an unmatched statement line (used by the reconciliation panel). */
export const BookLineButton: React.FC<{
  companyId?: string;
  line: { id: string; amount: string; bookingDate: string; reference: string; description: string };
  bankAccountId: string;
  onBooked: () => void;
}> = ({ companyId, line, bankAccountId, onBooked }) => {
  const api = useMemo(() => getProcurementRepository().p2p, []);
  const [open, setOpen] = useState(false);
  if (!api) return null;
  return (
    <>
      <button type="button" className="text-[11px] underline text-indigo-700 dark:text-indigo-300" onClick={() => setOpen(true)}>
        Book
      </button>
      {open && (
        <EntryDialog
          accounts={[]}
          line={{ ...line, bankAccountId }}
          onClose={() => setOpen(false)}
          onSubmit={async draft => {
            try {
              await api.createEntry(draft, { companyId });
              notify('Entry saved as a draft; someone else posts it and the line is matched', 'success');
              onBooked();
              return true;
            } catch (error) {
              notify(reasons(error), 'error');
              return false;
            }
          }}
        />
      )}
    </>
  );
};
