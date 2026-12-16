// T-19e (ADR 0008 section 25, defaults D-168 to D-177): petty cash funds, vouchers, replenishment and cash counts (Finance 16.04),
// on the AFE API in http mode. The server decides who may act (custodian, poster, three people for a replenishment), computes VAT,
// the expected cash and the difference, and posts; this panel only sends what the user typed and shows the answer.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { notify } from '@/src/components/common/Feedback';
import { SelectField, TextField } from '@/src/components/common/FormField';
import { FormModal } from '@/src/components/common/FormModal';
import { HttpError } from '@/src/services/dataSource';
import { getProcurementRepository } from '../../services/procurementRepository';
import type { ApiBankAccount, ApiPettyCashCount, ApiPettyCashFund, ApiPettyCashVoucher, ApiTreasurySettings, PettyCashFundDraft, PettyCashVoucherDraft } from '../../types/p2pApi';
import { actionButton, money, panel, primaryButton, ReasonDialog, ServerStatus, td, th, today } from './serverShared';

const reasons = (error: unknown) => (error instanceof HttpError ? error.reasons.join('; ') : 'The server could not be reached; nothing was saved');
const signed = (v: string, currency: string) => (v.startsWith('-') ? `−${money(v.slice(1), currency)}` : money(v, currency));
const person = (label: string | null | undefined) => (label ? label.split(' <')[0] : '—');
const TAX_CODES = ['VAT-STD', 'VAT-ZERO', 'VAT-EXEMPT', 'VAT-OOS'];

type State = {
  status: 'loading' | 'ready' | 'error';
  funds: ApiPettyCashFund[];
  vouchers: ApiPettyCashVoucher[];
  counts: ApiPettyCashCount[];
  accounts: ApiBankAccount[];
  settings: ApiTreasurySettings | null;
};
type Asking =
  | { kind: 'voucher'; v: ApiPettyCashVoucher; action: 'return' | 'reverse' | 'cancel' }
  | { kind: 'count'; c: ApiPettyCashCount }
  | { kind: 'close'; f: ApiPettyCashFund };

export const PettyCashPanel: React.FC<{ companyId?: string; version?: number; onChanged?: () => void }> = ({ companyId, version, onChanged }) => {
  const api = useMemo(() => getProcurementRepository().p2p, []);
  const scope = useMemo(() => ({ companyId }), [companyId]);
  const [state, setState] = useState<State>({ status: 'loading', funds: [], vouchers: [], counts: [], accounts: [], settings: null });
  const [dialog, setDialog] = useState<'fund' | 'voucher' | 'count' | 'settings' | null>(null);
  const [replenishing, setReplenishing] = useState<ApiPettyCashFund | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const load = useCallback(async () => {
    if (!api) return;
    try {
      const [pc, { bankAccounts }, settings] = await Promise.all([api.loadPettyCash(scope), api.loadTreasury(scope), api.loadTreasurySettings(scope)]);
      if (!Array.isArray(pc?.funds) || !Array.isArray(pc?.vouchers) || !Array.isArray(pc?.counts)) throw new Error('unexpected answer');
      setState({ status: 'ready', ...pc, accounts: bankAccounts, settings });
    } catch {
      setState({ status: 'error', funds: [], vouchers: [], counts: [], accounts: [], settings: null });
    }
  }, [api, scope]);
  useEffect(() => {
    void load();
  }, [load, version]);
  const send = useCallback(
    async (work: () => Promise<unknown>, done: string) => {
      try {
        await work();
        notify(done, 'success');
        await load();
        onChanged?.();
        return true;
      } catch (error) {
        notify(reasons(error), 'error');
        return false;
      }
    },
    [load, onChanged]
  );
  if (!api) return null;
  if (state.status !== 'ready')
    return (
      <div role="status" className="px-4 py-3 rounded-2xl border text-sm bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/30 text-indigo-800 dark:text-indigo-200">
        {state.status === 'error' ? 'Petty cash could not be loaded (your roles may not include treasury).' : 'Loading petty cash…'}
      </div>
    );
  const activeFunds = state.funds.filter(f => f.status === 'ACTIVE');
  const fundAccounts = new Set(state.funds.map(f => f.bankAccountId));
  const freeCash = state.accounts.filter(a => a.kind === 'CASH' && a.status === 'ACTIVE' && !fundAccounts.has(a.id));
  const people = [...new Map([...state.accounts.flatMap(a => a.signatories.map(s => [s.userId, s.userName] as const)), ...state.funds.map(f => [f.custodianId, person(f.custodianLabel)] as const)]).entries()].map(([value, label]) => ({ value, label }));
  const difference = state.settings?.pettyCashDifferenceAccountCode ?? null;

  return (
    <div className={panel}>
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Petty cash (server)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            The custodian enters vouchers and counts the cash; someone else who may post petty cash posts the vouchers and signs off the counts. Replenishment is a transfer for exactly the posted vouchers, approved and released in
            16.02. Difference account: <span className="font-mono">{difference ?? 'not set'}</span>.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={actionButton} onClick={() => setDialog('settings')}>
            Difference account
          </button>
          <button type="button" className={actionButton} onClick={() => setDialog('fund')} disabled={!freeCash.length}>
            New fund
          </button>
          <button type="button" className={actionButton} onClick={() => setDialog('count')} disabled={!activeFunds.length}>
            Record count
          </button>
          <button type="button" className={primaryButton} onClick={() => setDialog('voucher')} disabled={!activeFunds.length}>
            New voucher
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">Petty cash funds</caption>
          <thead className="bg-slate-50 dark:bg-slate-800/60">
            <tr>
              <th className={th}>Fund</th>
              <th className={th}>Custodian</th>
              <th className={`${th} text-end`}>Imprest / limit</th>
              <th className={`${th} text-end`}>Cash (GL)</th>
              <th className={`${th} text-end`}>Spoken for</th>
              <th className={`${th} text-end`}>To replenish</th>
              <th className={th}>Status</th>
              <th className={th}>Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {state.funds.length === 0 && (
              <tr>
                <td className={td} colSpan={8}>
                  No petty cash fund yet. A bank.manage holder sets one up on a cash account that carries no fund.
                </td>
              </tr>
            )}
            {state.funds.map(f => (
              <tr key={f.id}>
                <td className={td}>
                  <span className="font-mono">{f.code}</span> · {f.name}
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {f.bankAccountCode} · GL <span className="font-mono">{f.glAccountCode}</span>
                  </div>
                </td>
                <td className={td}>{person(f.custodianLabel)}</td>
                <td className={`${td} text-end font-mono whitespace-nowrap`}>
                  {money(f.imprestAmount, f.currency)}
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">≤ {money(f.voucherLimit, f.currency)} a voucher</div>
                </td>
                <td className={`${td} text-end font-mono whitespace-nowrap`}>{signed(f.glBalance, f.currency)}</td>
                <td className={`${td} text-end font-mono whitespace-nowrap`}>{money(f.submittedAmount, f.currency)}</td>
                <td className={`${td} text-end font-mono whitespace-nowrap`}>
                  {money(f.unreplenishedAmount, f.currency)}
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {f.openReplenishment ? `Transfer ${f.openReplenishment.number ?? 'draft'} · ${f.openReplenishment.status.toLowerCase()}` : `${f.unreplenishedCount} voucher(s)`}
                  </div>
                </td>
                <td className={td}>
                  <ServerStatus value={f.status} />
                </td>
                <td className={td}>
                  {f.status === 'ACTIVE' && (
                    <div className="flex flex-wrap gap-1">
                      <button type="button" className={actionButton} disabled={!!f.openReplenishment || f.unreplenishedCount === 0} onClick={() => setReplenishing(f)}>
                        Replenish
                      </button>
                      <button type="button" className={actionButton} onClick={() => setAsking({ kind: 'close', f })}>
                        Close
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="px-4 pt-4 pb-1 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Vouchers</h3>
      <div className="overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">Petty cash vouchers</caption>
          <thead className="bg-slate-50 dark:bg-slate-800/60">
            <tr>
              <th className={th}>Number</th>
              <th className={th}>Fund and date</th>
              <th className={th}>Payee</th>
              <th className={th}>Lines</th>
              <th className={`${th} text-end`}>Amount</th>
              <th className={th}>Status</th>
              <th className={th}>Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {state.vouchers.length === 0 && (
              <tr>
                <td className={td} colSpan={7}>
                  No vouchers yet.
                </td>
              </tr>
            )}
            {state.vouchers.map(v => (
              <tr key={v.id}>
                <td className={`${td} font-mono whitespace-nowrap`}>{v.number ?? (v.status === 'CANCELLED' ? '—' : 'Draft')}</td>
                <td className={td}>
                  <span className="font-mono">{v.fundCode}</span> · {v.voucherDate}
                </td>
                <td className={td} dir="auto">
                  {v.payee}
                  {v.receiptReference && <div className="text-[11px] text-slate-500 dark:text-slate-400">Receipt {v.receiptReference}</div>}
                </td>
                <td className={td}>
                  {v.lines.map(l => (
                    <div key={l.lineNo}>
                      <span className="font-mono">{l.accountCode}</span> {l.description} · {money(l.netAmount, v.currency)}
                      {Number(l.vatAmount) ? ` + VAT ${money(l.vatAmount, v.currency)}` : ''} ({l.taxCode}
                      {l.costCenter ? `, ${l.costCenter}` : ''})
                    </div>
                  ))}
                </td>
                <td className={`${td} text-end font-mono whitespace-nowrap`}>{money(v.amount, v.currency)}</td>
                <td className={td}>
                  <ServerStatus value={v.status} />
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {person(v.createdByLabel)}
                    {v.postedByLabel ? ` · posted ${person(v.postedByLabel)}` : ''}
                    {v.replenishmentNumber || v.replenishmentStatus ? ` · replenishment ${v.replenishmentNumber ?? 'draft'} (${(v.replenishmentStatus ?? '').toLowerCase()})` : ''}
                    {v.reason && v.status === 'DRAFT' ? ` · returned: ${v.reason}` : ''}
                  </div>
                </td>
                <td className={td}>
                  <div className="flex flex-wrap gap-1">
                    {v.status === 'DRAFT' && (
                      <button type="button" className={actionButton} onClick={() => void send(() => api.voucherAction(v.id, 'submit', undefined, scope), 'Voucher submitted for posting')}>
                        Submit
                      </button>
                    )}
                    {v.status === 'SUBMITTED' && (
                      <>
                        <button type="button" className={actionButton} onClick={() => void send(() => api.voucherAction(v.id, 'post', undefined, scope), 'Voucher posted')}>
                          Post
                        </button>
                        <button type="button" className={actionButton} onClick={() => setAsking({ kind: 'voucher', v, action: 'return' })}>
                          Return
                        </button>
                      </>
                    )}
                    {(v.status === 'DRAFT' || v.status === 'SUBMITTED') && (
                      <button type="button" className={actionButton} onClick={() => setAsking({ kind: 'voucher', v, action: 'cancel' })}>
                        Cancel
                      </button>
                    )}
                    {v.status === 'POSTED' && (
                      <button type="button" className={actionButton} onClick={() => setAsking({ kind: 'voucher', v, action: 'reverse' })}>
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

      <h3 className="px-4 pt-4 pb-1 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Cash counts</h3>
      <div className="overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">Petty cash counts</caption>
          <thead className="bg-slate-50 dark:bg-slate-800/60">
            <tr>
              <th className={th}>Fund and date</th>
              <th className={`${th} text-end`}>Counted</th>
              <th className={`${th} text-end`}>Expected</th>
              <th className={`${th} text-end`}>Difference</th>
              <th className={th}>Status</th>
              <th className={th}>Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {state.counts.length === 0 && (
              <tr>
                <td className={td} colSpan={6}>
                  No counts yet.
                </td>
              </tr>
            )}
            {state.counts.map(c => (
              <tr key={c.id}>
                <td className={td}>
                  <span className="font-mono">{c.fundCode}</span> · {c.countDate}
                  {c.note && <div className="text-[11px] text-slate-500 dark:text-slate-400">{c.note}</div>}
                </td>
                <td className={`${td} text-end font-mono`}>{money(c.countedAmount)}</td>
                <td className={`${td} text-end font-mono`}>{money(c.expectedAmount)}</td>
                <td className={`${td} text-end font-mono`}>{Number(c.difference) === 0 ? '—' : signed(c.difference, 'OMR')}</td>
                <td className={td}>
                  <ServerStatus value={c.status} />
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {person(c.countedByLabel)}
                    {c.signedByLabel ? ` · signed ${person(c.signedByLabel)}` : ''}
                    {c.number ? ` · ${c.number}` : ''}
                  </div>
                </td>
                <td className={td}>
                  {c.status === 'RECORDED' && (
                    <div className="flex flex-wrap gap-1">
                      <button type="button" className={actionButton} onClick={() => void send(() => api.countAction(c.id, 'sign', undefined, scope), Number(c.difference) === 0 ? 'Count signed off' : 'Count signed off; the difference is posted')}>
                        Sign off
                      </button>
                      <button type="button" className={actionButton} onClick={() => setAsking({ kind: 'count', c })}>
                        Cancel
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {dialog === 'fund' && <FundDialog accounts={freeCash} people={people} onClose={() => setDialog(null)} onSubmit={draft => send(() => api.createFund(draft, scope), 'Petty cash fund set up')} />}
      {dialog === 'voucher' && <VoucherDialog funds={activeFunds} onClose={() => setDialog(null)} onSubmit={draft => send(() => api.createVoucher(draft, scope), 'Voucher saved as a draft; submit it, then someone else posts it')} />}
      {dialog === 'count' && <CountDialog funds={activeFunds} onClose={() => setDialog(null)} onSubmit={draft => send(() => api.recordCount(draft, scope), 'Count recorded; someone else signs it off')} />}
      {dialog === 'settings' && (
        <DifferenceDialog current={difference} onClose={() => setDialog(null)} onSubmit={code => send(() => api.saveTreasurySettings({ pettyCashDifferenceAccountCode: code }, scope), 'Petty cash difference account saved')} />
      )}
      {replenishing && (
        <ReplenishDialog
          fund={replenishing}
          accounts={state.accounts.filter(a => a.status === 'ACTIVE' && !fundAccounts.has(a.id))}
          onClose={() => setReplenishing(null)}
          onSubmit={change => send(() => api.replenishFund(replenishing.id, change, scope), 'Replenishment entered as a draft transfer; submit, approve and release it in 16.02')}
        />
      )}
      {asking && (
        <ReasonDialog
          title={
            asking.kind === 'close'
              ? `Close fund ${asking.f.code}`
              : asking.kind === 'count'
                ? `Cancel the count of ${asking.c.countDate}`
                : `${asking.action === 'return' ? 'Return' : asking.action === 'reverse' ? 'Reverse' : 'Cancel'} voucher ${asking.v.number ?? `of ${asking.v.payee}`}`
          }
          label="Reason"
          required
          submitLabel={asking.kind === 'close' ? 'Close fund' : asking.kind === 'count' ? 'Cancel count' : asking.action === 'return' ? 'Return to custodian' : asking.action === 'reverse' ? 'Reverse' : 'Cancel voucher'}
          onClose={() => setAsking(null)}
          onSubmit={text =>
            asking.kind === 'close'
              ? send(() => api.closeFund(asking.f.id, text, scope), 'Fund closed')
              : asking.kind === 'count'
                ? send(() => api.countAction(asking.c.id, 'cancel', text, scope), 'Count cancelled')
                : send(() => api.voucherAction(asking.v.id, asking.action, text, scope), asking.action === 'return' ? 'Voucher returned to the custodian' : asking.action === 'reverse' ? 'Voucher reversed' : 'Voucher cancelled')
          }
        />
      )}
    </div>
  );
};

const FundDialog: React.FC<{ accounts: ApiBankAccount[]; people: { value: string; label: string }[]; onClose: () => void; onSubmit: (draft: PettyCashFundDraft) => Promise<boolean> }> = ({ accounts, people, onClose, onSubmit }) => {
  const [draft, setDraft] = useState<PettyCashFundDraft>({ code: '', name: '', bankAccountId: accounts[0]?.id ?? '', custodianId: people[0]?.value ?? '', imprestAmount: '', voucherLimit: '' });
  const [sending, setSending] = useState(false);
  const set = (key: keyof PettyCashFundDraft) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setDraft(d => ({ ...d, [key]: e.target.value }));
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title="New petty cash fund"
      submitLabel="Set up fund"
      isSubmitting={sending}
      maxWidth="md"
      onSubmit={async e => {
        e.preventDefault();
        setSending(true);
        const ok = await onSubmit({ ...draft, code: draft.code.trim(), name: draft.name.trim(), imprestAmount: draft.imprestAmount.trim(), voucherLimit: draft.voucherLimit.trim() });
        setSending(false);
        if (ok) onClose();
      }}
    >
      <div className="space-y-3">
        <p className="text-xs text-slate-600 dark:text-slate-300">A fund sits on a cash account that carries no other fund. Its existing balance is kept as it is; nothing is posted when the fund is set up (default D-176).</p>
        <TextField label="Code" required value={draft.code} onChange={set('code')} />
        <TextField label="Name" required value={draft.name} onChange={set('name')} />
        <SelectField label="Cash account" required value={draft.bankAccountId} onChange={set('bankAccountId')} options={accounts.map(a => ({ value: a.id, label: `${a.code} · ${a.name}` }))} />
        <SelectField label="Custodian" required hint="A member of this company who may hold petty cash" value={draft.custodianId} onChange={set('custodianId')} options={people} />
        <TextField label="Imprest amount (OMR)" required inputMode="decimal" value={draft.imprestAmount} onChange={set('imprestAmount')} />
        <TextField label="Limit per voucher (OMR)" required inputMode="decimal" value={draft.voucherLimit} onChange={set('voucherLimit')} />
      </div>
    </FormModal>
  );
};

const emptyLine = () => ({ accountCode: '', description: '', net: '', taxCode: '', costCenter: '' });

const VoucherDialog: React.FC<{ funds: ApiPettyCashFund[]; onClose: () => void; onSubmit: (draft: PettyCashVoucherDraft) => Promise<boolean> }> = ({ funds, onClose, onSubmit }) => {
  const [fundId, setFund] = useState(funds[0]?.id ?? '');
  const [voucherDate, setDate] = useState(today());
  const [payee, setPayee] = useState('');
  const [receiptReference, setReceipt] = useState('');
  const [lines, setLines] = useState([emptyLine()]);
  const [sending, setSending] = useState(false);
  const fund = funds.find(f => f.id === fundId);
  const setLine = (i: number, key: keyof ReturnType<typeof emptyLine>) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setLines(ls => ls.map((l, j) => (j === i ? { ...l, [key]: e.target.value } : l)));
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title="New petty cash voucher"
      submitLabel="Save draft"
      isSubmitting={sending}
      maxWidth="lg"
      onSubmit={async e => {
        e.preventDefault();
        setSending(true);
        const ok = await onSubmit({
          fundId,
          voucherDate,
          payee: payee.trim(),
          ...(receiptReference.trim() ? { receiptReference: receiptReference.trim() } : {}),
          lines: lines.map(l => ({ accountCode: l.accountCode.trim(), description: l.description.trim(), net: l.net.trim(), taxCode: l.taxCode, ...(l.costCenter.trim() ? { costCenter: l.costCenter.trim() } : {}) }))
        });
        setSending(false);
        if (ok) onClose();
      }}
    >
      <div className="space-y-3">
        <p className="text-xs text-slate-600 dark:text-slate-300">
          Only the fund’s custodian enters vouchers. {fund ? `Up to ${money(fund.voucherLimit, fund.currency)} a voucher; ${money(fund.availableAmount, fund.currency)} of cash not already spoken for.` : ''} VAT is computed by the server; a reverse
          charge needs a supplier invoice and is not offered.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <SelectField label="Fund" required value={fundId} onChange={e => setFund(e.target.value)} options={funds.map(f => ({ value: f.id, label: `${f.code} · ${f.name}` }))} />
          <TextField label="Date" type="date" required value={voucherDate} onChange={e => setDate(e.target.value)} />
          <TextField label="Payee" required value={payee} onChange={e => setPayee(e.target.value)} />
          <TextField label="Receipt reference" value={receiptReference} onChange={e => setReceipt(e.target.value)} />
        </div>
        {lines.map((l, i) => (
          <fieldset key={i} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <legend className="px-1 text-[11px] font-bold text-slate-500 dark:text-slate-400">Line {i + 1}</legend>
            <TextField label={`Line ${i + 1} expense account (code)`} required value={l.accountCode} onChange={setLine(i, 'accountCode')} />
            <TextField label={`Line ${i + 1} description`} required value={l.description} onChange={setLine(i, 'description')} />
            <TextField label={`Line ${i + 1} net amount (OMR)`} required inputMode="decimal" value={l.net} onChange={setLine(i, 'net')} />
            <SelectField label={`Line ${i + 1} tax code`} required value={l.taxCode} onChange={setLine(i, 'taxCode')} options={[{ value: '', label: 'Choose…' }, ...TAX_CODES.map(c => ({ value: c, label: c }))]} />
            <TextField label={`Line ${i + 1} cost centre (optional)`} value={l.costCenter} onChange={setLine(i, 'costCenter')} />
          </fieldset>
        ))}
        <div className="flex gap-2">
          <button type="button" className={actionButton} onClick={() => setLines(ls => [...ls, emptyLine()])} disabled={lines.length >= 20}>
            Add line
          </button>
          {lines.length > 1 && (
            <button type="button" className={actionButton} onClick={() => setLines(ls => ls.slice(0, -1))}>
              Remove last line
            </button>
          )}
        </div>
      </div>
    </FormModal>
  );
};

const CountDialog: React.FC<{ funds: ApiPettyCashFund[]; onClose: () => void; onSubmit: (draft: { fundId: string; countDate: string; countedAmount: string; note?: string }) => Promise<boolean> }> = ({ funds, onClose, onSubmit }) => {
  const [fundId, setFund] = useState(funds[0]?.id ?? '');
  const [countDate, setDate] = useState(today());
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title="Record a cash count"
      submitLabel="Record count"
      isSubmitting={sending}
      maxWidth="md"
      onSubmit={async e => {
        e.preventDefault();
        setSending(true);
        const ok = await onSubmit({ fundId, countDate, countedAmount: counted.trim(), ...(note.trim() ? { note: note.trim() } : {}) });
        setSending(false);
        if (ok) onClose();
      }}
    >
      <div className="space-y-3">
        <p className="text-xs text-slate-600 dark:text-slate-300">The custodian counts the cash on hand. The server works out what the fund should hold (its book balance less vouchers submitted and not posted) and the difference.</p>
        <SelectField label="Fund" required value={fundId} onChange={e => setFund(e.target.value)} options={funds.map(f => ({ value: f.id, label: `${f.code} · ${f.name}` }))} />
        <TextField label="Count date" type="date" required value={countDate} onChange={e => setDate(e.target.value)} />
        <TextField label="Cash counted (OMR)" required inputMode="decimal" value={counted} onChange={e => setCounted(e.target.value)} />
        <TextField label="Note" value={note} onChange={e => setNote(e.target.value)} />
      </div>
    </FormModal>
  );
};

const ReplenishDialog: React.FC<{ fund: ApiPettyCashFund; accounts: ApiBankAccount[]; onClose: () => void; onSubmit: (change: { fromAccountId: string; transferDate: string; reference?: string }) => Promise<boolean> }> = ({
  fund,
  accounts,
  onClose,
  onSubmit
}) => {
  const [fromAccountId, setFrom] = useState(accounts.find(a => a.kind === 'BANK')?.id ?? accounts[0]?.id ?? '');
  const [transferDate, setDate] = useState(today());
  const [sending, setSending] = useState(false);
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title={`Replenish ${fund.code}`}
      submitLabel="Enter replenishment"
      isSubmitting={sending}
      maxWidth="md"
      onSubmit={async e => {
        e.preventDefault();
        setSending(true);
        const ok = await onSubmit({ fromAccountId, transferDate });
        setSending(false);
        if (ok) onClose();
      }}
    >
      <div className="space-y-3">
        <p className="text-xs text-slate-600 dark:text-slate-300">
          A draft transfer of {money(fund.unreplenishedAmount, fund.currency)} into {fund.bankAccountCode}, for the {fund.unreplenishedCount} posted voucher(s) not yet replenished. It is then submitted, approved and released in 16.02 by three
          people.
        </p>
        <SelectField label="Pay from" required value={fromAccountId} onChange={e => setFrom(e.target.value)} options={accounts.map(a => ({ value: a.id, label: `${a.code} · ${a.name}` }))} />
        <TextField label="Transfer date" type="date" required value={transferDate} onChange={e => setDate(e.target.value)} />
      </div>
    </FormModal>
  );
};

const DifferenceDialog: React.FC<{ current: string | null; onClose: () => void; onSubmit: (code: string) => Promise<boolean> }> = ({ current, onClose, onSubmit }) => {
  const [code, setCode] = useState(current ?? '');
  const [sending, setSending] = useState(false);
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title="Petty cash difference account"
      submitLabel="Save"
      isSubmitting={sending}
      maxWidth="md"
      onSubmit={async e => {
        e.preventDefault();
        if (!code.trim()) return;
        setSending(true);
        const ok = await onSubmit(code.trim());
        setSending(false);
        if (ok) onClose();
      }}
    >
      <div className="space-y-3">
        <p className="text-xs text-slate-600 dark:text-slate-300">
          The demo chart has no over/short account and none is invented: choose an existing active posting account that is no control account. Until it is set, a count with a difference is recorded but not signed off (default D-173).
        </p>
        <TextField label="Difference account (code)" required value={code} onChange={e => setCode(e.target.value)} />
      </div>
    </FormModal>
  );
};
