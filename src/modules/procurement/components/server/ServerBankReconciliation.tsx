// T-19b (ADR 0008 section 19, defaults D-139 to D-147): bank statements, matching and reconciliation on the AFE API, on the Finance
// Cash & Bank screen in http mode. The server parses the statement files, matches, computes the reconciliation and decides who may
// do what; this panel only sends the request and shows the server's answer or its reasons for refusing.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { notify } from '@/src/components/common/Feedback';
import { SelectField, TextAreaField, TextField } from '@/src/components/common/FormField';
import { FormModal } from '@/src/components/common/FormModal';
import { HttpError } from '@/src/services/dataSource';
import { getProcurementRepository } from '../../services/procurementRepository';
import type { ApiBankAccount, ApiBankStatement, ApiStatementDetail, ApiUnmatched, StatementFormatDraft, StatementImportDraft } from '../../types/p2pApi';
import { actionButton, money, panel, primaryButton, ReasonDialog, ServerStatus, td, th, today } from './serverShared';
import { BookLineButton } from './ServerTreasury';

const reasons = (error: unknown) => (error instanceof HttpError ? error.reasons.join('; ') : 'The server could not be reached; nothing was saved');
const RULE: Record<string, string> = { R1: 'R1 · document number', R2: 'R2 · amount and date', MANUAL: 'Manual' };
const signed = (v: string, currency: string) => (v.startsWith('-') ? `−${money(v.slice(1), currency)}` : money(v, currency));
const sum = (values: string[]) => values.reduce((t, v) => t + Math.round(Number(v) * 1000), 0) / 1000;

type State = { status: 'loading' | 'ready' | 'error'; bankAccounts: ApiBankAccount[]; statements: ApiBankStatement[] };

export const BankReconciliationPanel: React.FC<{ companyId?: string; version?: number; onChanged?: () => void }> = ({ companyId, version, onChanged }) => {
  const api = useMemo(() => getProcurementRepository().p2p, []);
  const [state, setState] = useState<State>({ status: 'loading', bankAccounts: [], statements: [] });
  const [accountId, setAccountId] = useState('');
  const [selected, setSelected] = useState<ApiStatementDetail | null>(null);
  const [open, setOpen] = useState<ApiUnmatched | null>(null);
  const [pickedBank, setPickedBank] = useState<string[]>([]);
  const [pickedBook, setPickedBook] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [mapping, setMapping] = useState(false);
  const [asking, setAsking] = useState<{ kind: 'undo'; matchId: string } | { kind: 'reject'; id: string } | null>(null);
  const scope = useMemo(() => ({ companyId }), [companyId]);

  const load = useCallback(async () => {
    if (!api) return;
    try {
      const [{ bankAccounts }, statements] = await Promise.all([api.loadTreasury(scope), api.loadStatements(scope)]);
      setState({ status: 'ready', bankAccounts, statements });
      setAccountId(current => current || bankAccounts.find(a => a.status === 'ACTIVE')?.id || '');
    } catch {
      setState({ status: 'error', bankAccounts: [], statements: [] });
    }
  }, [api, scope]);
  useEffect(() => {
    setState({ status: 'loading', bankAccounts: [], statements: [] });
    setSelected(null);
    setAccountId('');
    void load();
  }, [load]);

  const openStatement = useCallback(
    async (statementId: string) => {
      if (!api) return;
      try {
        const detail = await api.loadStatement(statementId, scope);
        setSelected(detail);
        setOpen(await api.loadUnmatched(detail.bankAccountId, scope));
        setPickedBank([]);
        setPickedBook([]);
      } catch (error) {
        notify(reasons(error), 'error');
      }
    },
    [api, scope]
  );
  // A bank entry posted in the panel below matches its statement line: show the statement again.
  const selectedId = selected?.id;
  useEffect(() => {
    if (version && selectedId) void openStatement(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  const act = async (work: () => Promise<string>) => {
    try {
      notify(await work(), 'success');
      await load();
      if (selected) await openStatement(selected.id);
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
        {state.status === 'error' ? 'Bank statements could not be loaded (your roles may not include treasury).' : 'Loading bank statements…'}
      </div>
    );

  const account = state.bankAccounts.find(a => a.id === accountId);
  const currency = account?.currency ?? 'OMR';
  const statements = state.statements.filter(s => s.bankAccountId === accountId);
  const rec = selected?.reconciliation ?? null;
  const bankSum = sum((open?.statementLines ?? []).filter(l => pickedBank.includes(l.id)).map(l => l.amount));
  const bookSum = sum((open?.bookLines ?? []).filter(l => pickedBook.includes(l.id)).map(l => l.amount));
  const toggle = (list: string[], set: (v: string[]) => void, value: string) => set(list.includes(value) ? list.filter(v => v !== value) : [...list, value]);

  return (
    <div className={panel}>
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Bank statements and reconciliation (server)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Statements are imported as MT940 or CSV and checked against the previous closing balance. Matching is by rule (R1 document number, R2 amount and date with one candidate) or by hand; a reconciliation is prepared by one person and signed off by another.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {state.bankAccounts.length > 1 && (
            <label className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2">
              Account
              <select aria-label="Bank account" className="rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 text-xs" value={accountId} onChange={e => { setAccountId(e.target.value); setSelected(null); }}>
                {state.bankAccounts.map(a => (
                  <option key={a.id} value={a.id}>
                    {a.code} {a.accountNumberMasked}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button type="button" className={actionButton} onClick={() => setMapping(true)} disabled={!account}>
            CSV columns
          </button>
          <button type="button" className={primaryButton} onClick={() => setImporting(true)} disabled={!account || account.status !== 'ACTIVE'}>
            Import statement
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full">
          <thead className="bg-slate-50 dark:bg-slate-800/60">
            <tr>
              <th className={th}>Statement</th>
              <th className={th}>Period</th>
              <th className={`${th} text-end`}>Opening</th>
              <th className={`${th} text-end`}>Closing</th>
              <th className={th}>Lines</th>
              <th className={th}>Reconciliation</th>
              <th className={th}>Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {statements.length === 0 && (
              <tr>
                <td className={td} colSpan={7}>
                  No statements for {account?.code ?? 'this account'} yet.
                </td>
              </tr>
            )}
            {statements.map(s => (
              <tr key={s.id} className={selected?.id === s.id ? 'bg-indigo-50/60 dark:bg-indigo-500/10' : ''}>
                <td className={`${td} font-mono`}>
                  {s.statementNo || s.statementDate}
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 font-sans">
                    {s.format} · {s.importedByLabel.split(' <')[0]}
                  </div>
                </td>
                <td className={td}>
                  {s.fromDate} to {s.statementDate}
                </td>
                <td className={`${td} text-end font-mono`}>{signed(s.openingBalance, s.currency)}</td>
                <td className={`${td} text-end font-mono`}>{signed(s.closingBalance, s.currency)}</td>
                <td className={td}>{s.lineCount}</td>
                <td className={td}>{s.reconciliation ? <ServerStatus value={s.reconciliation.status} /> : <span className="text-slate-500 dark:text-slate-400">Not prepared</span>}</td>
                <td className={td}>
                  <button type="button" className={actionButton} onClick={() => void openStatement(s.id)}>
                    Open
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selected && open && (
        <div className="border-t border-slate-100 dark:border-slate-800 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Statement {selected.statementNo || selected.statementDate}: lines
            </h3>
            <button type="button" className={actionButton} onClick={() => void act(async () => { const r = await api.autoMatch(selected.id, scope); return `${r.matched} line(s) matched by rule; ${r.leftUnmatched} left for a person`; })}>
              Auto-match (R1, R2)
            </button>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
            <table className="w-full">
              <thead className="bg-slate-50 dark:bg-slate-800/60">
                <tr>
                  <th className={th}>Pick</th>
                  <th className={th}>Date</th>
                  <th className={th}>Reference and details</th>
                  <th className={`${th} text-end`}>Amount</th>
                  <th className={th}>Match</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {selected.lines.map(l => (
                  <tr key={l.id}>
                    <td className={td}>
                      {!l.matchId && (
                        <input type="checkbox" aria-label={`Pick statement line ${l.lineNo}`} checked={pickedBank.includes(l.id)} onChange={() => toggle(pickedBank, setPickedBank, l.id)} />
                      )}
                    </td>
                    <td className={td}>{l.valueDate}</td>
                    <td className={td}>
                      <span className="font-mono">{l.reference || '—'}</span>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">{l.description}</div>
                    </td>
                    <td className={`${td} text-end font-mono`}>{signed(l.amount, currency)}</td>
                    <td className={td}>
                      {l.matchId ? (
                        <span className="inline-flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">{RULE[l.matchRule ?? 'MANUAL']}</span>
                          {rec?.status !== 'SIGNED' && (
                            <button type="button" className="text-[11px] underline text-slate-600 dark:text-slate-300" onClick={() => setAsking({ kind: 'undo', matchId: l.matchId! })}>
                              Undo
                            </button>
                          )}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-2">
                          <span className="text-amber-700 dark:text-amber-300 text-[11px] font-semibold">Not matched</span>
                          {rec?.status !== 'SIGNED' && (
                            <BookLineButton
                              companyId={companyId}
                              line={l}
                              bankAccountId={selected.bankAccountId}
                              onBooked={() => {
                                onChanged?.();
                                void openStatement(selected.id);
                              }}
                            />
                          )}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 mb-2">Book lines on GL {account?.glAccountCode} not yet matched</h3>
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
              <table className="w-full">
                <thead className="bg-slate-50 dark:bg-slate-800/60">
                  <tr>
                    <th className={th}>Pick</th>
                    <th className={th}>Date</th>
                    <th className={th}>Journal</th>
                    <th className={th}>Document</th>
                    <th className={`${th} text-end`}>Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {open.bookLines.length === 0 && (
                    <tr>
                      <td className={td} colSpan={5}>
                        Every book line since {open.cutoff} is matched.
                      </td>
                    </tr>
                  )}
                  {open.bookLines.map(l => (
                    <tr key={l.id}>
                      <td className={td}>
                        <input type="checkbox" aria-label={`Pick book line ${l.journalNumber}`} checked={pickedBook.includes(l.id)} onChange={() => toggle(pickedBook, setPickedBook, l.id)} />
                      </td>
                      <td className={td}>{l.date}</td>
                      <td className={`${td} font-mono`}>{l.journalNumber}</td>
                      <td className={td}>
                        <span className="font-mono">{l.reference}</span>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">{l.narration}</div>
                      </td>
                      <td className={`${td} text-end font-mono`}>{signed(l.amount, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
              <span>
                Picked: statement {signed(bankSum.toFixed(3), currency)} · books {signed(bookSum.toFixed(3), currency)}
              </span>
              <button
                type="button"
                className={primaryButton}
                disabled={!pickedBook.length || bankSum !== bookSum}
                onClick={() => void act(async () => { await api.matchLines(selected.bankAccountId, pickedBank, pickedBook, scope); return 'Lines matched'; })}
              >
                Match picked lines
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Reconciliation at {selected.statementDate}</h3>
              {rec && <ServerStatus value={rec.status} />}
            </div>
            {rec ? (
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-xs">
                <dt className="text-slate-600 dark:text-slate-300">Book balance (GL {account?.glAccountCode})</dt>
                <dd className="text-end font-mono">{signed(rec.bookBalance, currency)}</dd>
                <dt className="text-slate-600 dark:text-slate-300">+ On the statement, not in the books</dt>
                <dd className="text-end font-mono">{signed(rec.bankOnlyTotal, currency)}</dd>
                <dt className="text-slate-600 dark:text-slate-300">− In the books, not yet on a statement</dt>
                <dd className="text-end font-mono">{signed(rec.bookOnlyTotal, currency)}</dd>
                <dt className="text-slate-600 dark:text-slate-300">Statement closing balance</dt>
                <dd className="text-end font-mono">{signed(rec.bankBalance, currency)}</dd>
                <dt className="font-semibold text-slate-900 dark:text-slate-100">Unexplained difference</dt>
                <dd className="text-end font-mono font-semibold">{signed(rec.difference, currency)}</dd>
                <dt className="text-slate-600 dark:text-slate-300">People</dt>
                <dd className="text-end">
                  Prepared: {rec.preparedByLabel.split(' <')[0]}
                  {rec.signedByLabel ? ` · Signed off: ${rec.signedByLabel.split(' <')[0]}` : ''}
                </dd>
              </dl>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">Not prepared yet. Match what you can first; what stays unmatched is listed as a reconciling item.</p>
            )}
            <div className="flex flex-wrap gap-2">
              {(!rec || rec.status === 'DRAFT') && (
                <button type="button" className={actionButton} onClick={() => void act(async () => { await api.prepareReconciliation(selected.id, scope); return rec ? 'Reconciliation refreshed' : 'Reconciliation prepared'; })}>
                  {rec ? 'Refresh' : 'Prepare'}
                </button>
              )}
              {rec?.status === 'DRAFT' && (
                <button type="button" className={primaryButton} onClick={() => void act(async () => { await api.reconciliationAction(rec.id, 'submit', undefined, scope); return 'Reconciliation submitted for sign-off'; })}>
                  Submit
                </button>
              )}
              {rec?.status === 'SUBMITTED' && (
                <>
                  <button type="button" className={primaryButton} onClick={() => void act(async () => { await api.reconciliationAction(rec.id, 'sign-off', undefined, scope); return 'Reconciliation signed off'; })}>
                    Sign off
                  </button>
                  <button type="button" className={actionButton} onClick={() => setAsking({ kind: 'reject', id: rec.id })}>
                    Reject
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {asking && (
        <ReasonDialog
          title={asking.kind === 'undo' ? 'Undo the match' : 'Reject the reconciliation'}
          label="Reason"
          required
          submitLabel={asking.kind === 'undo' ? 'Undo match' : 'Reject'}
          onClose={() => setAsking(null)}
          onSubmit={async text => {
            const done = await act(async () => {
              if (asking.kind === 'undo') await api.undoMatch(asking.matchId, text, scope);
              else await api.reconciliationAction(asking.id, 'reject', text, scope);
              return asking.kind === 'undo' ? 'Match undone' : 'Sent back to the preparer';
            });
            if (done) setAsking(null);
            return done;
          }}
        />
      )}
      {importing && account && <ImportDialog account={account} onClose={() => setImporting(false)} onImport={draft => act(async () => { const s = await api.importStatement(draft, scope); setImporting(false); return `Statement ${s.statementNo || s.statementDate} imported with ${s.lineCount} line(s)`; })} />}
      {mapping && account && (
        <MappingDialog
          load={() => api.loadStatementFormat(account.id, scope)}
          onClose={() => setMapping(false)}
          onSave={format => act(async () => { await api.saveStatementFormat(account.id, format, scope); setMapping(false); return `CSV columns of ${account.code} saved`; })}
        />
      )}
    </div>
  );
};

const ImportDialog: React.FC<{ account: ApiBankAccount; onClose: () => void; onImport: (draft: StatementImportDraft) => Promise<boolean> }> = ({ account, onClose, onImport }) => {
  const [format, setFormat] = useState<'MT940' | 'CSV'>('MT940');
  const [content, setContent] = useState('');
  const [header, setHeader] = useState({ statementNo: '', fromDate: '', statementDate: today(), openingBalance: '', closingBalance: '' });
  const [sending, setSending] = useState(false);
  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 1_000_000) {
      notify('The file is larger than 1 MB', 'error');
      return;
    }
    setContent(await file.text());
  };
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title={`Import a statement for ${account.code}`}
      submitLabel="Import"
      isSubmitting={sending}
      maxWidth="lg"
      onSubmit={async e => {
        e.preventDefault();
        setSending(true);
        const draft: StatementImportDraft = format === 'MT940' ? { bankAccountId: account.id, format, content } : { bankAccountId: account.id, format, content, ...header };
        await onImport(draft);
        setSending(false);
      }}
    >
      <div className="space-y-3">
        <SelectField label="Format" value={format} onChange={e => setFormat(e.target.value as 'MT940' | 'CSV')} options={[{ value: 'MT940', label: 'MT940 (balances come from the file)' }, { value: 'CSV', label: 'CSV (with the account\'s column mapping)' }]} />
        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
          Statement file
          <input type="file" accept=".sta,.mt940,.txt,.csv" className="mt-1 block text-xs" onChange={e => void readFile(e.target.files?.[0])} />
        </label>
        <TextAreaField label="Or paste the file content" value={content} onChange={e => setContent(e.target.value)} rows={6} required hint="Read as text on the server; never executed. At most 1 MB and 5,000 lines." />
        {format === 'CSV' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <TextField label="Statement number" value={header.statementNo} onChange={e => setHeader({ ...header, statementNo: e.target.value })} />
            <TextField label="First day" type="date" required value={header.fromDate} onChange={e => setHeader({ ...header, fromDate: e.target.value })} />
            <TextField label="Statement date" type="date" required value={header.statementDate} onChange={e => setHeader({ ...header, statementDate: e.target.value })} />
            <TextField label="Opening balance" required value={header.openingBalance} onChange={e => setHeader({ ...header, openingBalance: e.target.value })} hint="Negative when overdrawn" />
            <TextField label="Closing balance" required value={header.closingBalance} onChange={e => setHeader({ ...header, closingBalance: e.target.value })} />
          </div>
        )}
      </div>
    </FormModal>
  );
};

const COLUMNS: { key: keyof StatementFormatDraft; label: string }[] = [
  { key: 'dateColumn', label: 'Booking date column' },
  { key: 'valueDateColumn', label: 'Value date column' },
  { key: 'amountColumn', label: 'Signed amount column' },
  { key: 'debitColumn', label: 'Debit (money out) column' },
  { key: 'creditColumn', label: 'Credit (money in) column' },
  { key: 'referenceColumn', label: 'Reference column' },
  { key: 'counterpartyColumn', label: 'Counterparty column' },
  { key: 'descriptionColumn', label: 'Details column' }
];

const MappingDialog: React.FC<{ load: () => Promise<StatementFormatDraft | null>; onClose: () => void; onSave: (format: StatementFormatDraft) => Promise<boolean> }> = ({ load, onClose, onSave }) => {
  const [format, setFormat] = useState<StatementFormatDraft>({ delimiter: ',', hasHeader: true, dateFormat: 'YYYY-MM-DD', dateColumn: 1, amountColumn: 2, referenceColumn: 3, descriptionColumn: 4 });
  const [sending, setSending] = useState(false);
  useEffect(() => {
    void load().then(f => f && setFormat(f), () => undefined);
  }, [load]);
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title="CSV columns of the account"
      submitLabel="Save"
      isSubmitting={sending}
      maxWidth="lg"
      onSubmit={async e => {
        e.preventDefault();
        setSending(true);
        await onSave(format);
        setSending(false);
      }}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <SelectField label="Separator" value={format.delimiter} onChange={e => setFormat({ ...format, delimiter: e.target.value as ',' | ';' })} options={[{ value: ',', label: 'Comma' }, { value: ';', label: 'Semicolon' }]} />
        <SelectField label="Dates" value={format.dateFormat} onChange={e => setFormat({ ...format, dateFormat: e.target.value as StatementFormatDraft['dateFormat'] })} options={[{ value: 'YYYY-MM-DD', label: 'YYYY-MM-DD' }, { value: 'DD/MM/YYYY', label: 'DD/MM/YYYY' }]} />
        <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 sm:col-span-2">
          <input type="checkbox" checked={format.hasHeader} onChange={e => setFormat({ ...format, hasHeader: e.target.checked })} />
          The first row holds column names
        </label>
        {COLUMNS.map(c => (
          <TextField
            key={c.key}
            label={c.label}
            type="number"
            value={format[c.key] === null || format[c.key] === undefined ? '' : String(format[c.key])}
            onChange={e => setFormat({ ...format, [c.key]: e.target.value === '' ? null : Number(e.target.value) })}
          />
        ))}
        <p className="text-xs text-slate-500 dark:text-slate-400 sm:col-span-2">Columns count from 1. Map one signed amount column, or a debit and a credit column. Amounts use "." as the decimal point.</p>
      </div>
    </FormModal>
  );
};
