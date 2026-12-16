// Dunning and customer statements on the AFE API (plan T-18f, defaults D-116 to D-119). A dunning run writes, on a date, one letter
// per customer with overdue invoices, at level 1 (1-30 days), 2 (31-60) or 3 (over 60, which also puts new orders on credit hold);
// the letters are kept as issued and nothing is sent. A statement is computed from the posted documents. Used by Sales 06.07 and
// Finance 16.03.

import React, { useState } from 'react';
import { TextField, SelectField } from '@/src/components/common/FormField';
import { actionButton, money, panel, primaryButton, td, th, today } from '@/src/modules/procurement/components/server/serverShared';
import type { ApiCustomerStatement, O2CSnapshot } from '../../types/o2cApi';
import type { ReceiptAct } from './ServerReceiptsSection';

const LEVELS: Record<number, { label: string; tone: string }> = {
  1: { label: 'Level 1 · reminder', tone: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-amber-200 dark:border-amber-500/30' },
  2: { label: 'Level 2 · second notice', tone: 'bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-500/10 dark:text-orange-200 dark:border-orange-500/30' },
  3: { label: 'Level 3 · final notice, orders on hold', tone: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30' }
};

const KIND: Record<string, string> = {
  INVOICE: 'Invoice',
  RECEIPT: 'Receipt',
  CREDIT_NOTE: 'Credit note',
  INVOICE_REVERSAL: 'Invoice reversed',
  RECEIPT_REVERSAL: 'Receipt reversed',
  CREDIT_NOTE_REVERSAL: 'Credit note reversed'
};

export const DunningSection: React.FC<{ data: O2CSnapshot; act: ReceiptAct; busy: boolean }> = ({ data, act, busy }) => {
  const [asOf, setAsOf] = useState(today());
  const [openRun, setOpenRun] = useState<string | null>(null);
  const run = data.dunningRuns.find(r => r.id === (openRun ?? data.dunningRuns[0]?.id));
  return (
    <div className={panel}>
      <div className="px-4 py-3 flex flex-wrap items-end justify-between gap-3 border-b border-slate-100 dark:border-slate-800">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Dunning (server)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            One letter per customer with overdue invoices, at the level of the oldest: 1 to 30 days, 31 to 60, over 60. Letters are kept as issued; nothing is sent or charged.
          </p>
        </div>
        <div className="flex items-end gap-2">
          <div className="w-40">
            <TextField label="Run on" type="date" value={asOf} max={today()} onChange={e => setAsOf(e.target.value)} />
          </div>
          <button type="button" className={primaryButton} disabled={busy} onClick={() => void act((api, s) => api.runDunning(asOf || undefined, s), 'Dunning run recorded')}>
            Run dunning
          </button>
        </div>
      </div>
      {data.dunningRuns.length === 0 ? (
        <p className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">No dunning runs yet.</p>
      ) : (
        <div className="p-4 space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {data.dunningRuns.map(r => (
              <button key={r.id} type="button" aria-pressed={r.id === run?.id} className={`${actionButton} ${r.id === run?.id ? 'ring-2 ring-indigo-500' : ''}`} onClick={() => setOpenRun(r.id)}>
                {r.number} · {r.asOf} · {r.letterCount} letters
              </button>
            ))}
          </div>
          {run && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {run.letters.map(l => (
                <article key={l.id} aria-label={`Dunning letter to ${l.customerName}`} className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-bold text-slate-900 dark:text-slate-100" dir="auto">
                        {l.customerName}
                      </p>
                      <p className="text-slate-500 dark:text-slate-400">
                        {l.customerCode} · {run.number} of {run.asOf}
                      </p>
                    </div>
                    <span className={`px-2 py-0.5 rounded-md border text-[11px] font-bold ${LEVELS[l.level]?.tone ?? ''}`}>{LEVELS[l.level]?.label ?? `Level ${l.level}`}</span>
                  </div>
                  <table className="w-full">
                    <thead>
                      <tr>
                        <th className={th}>Invoice</th>
                        <th className={th}>Due</th>
                        <th className={`${th} text-end`}>Days</th>
                        <th className={`${th} text-end`}>Outstanding</th>
                      </tr>
                    </thead>
                    <tbody>
                      {l.items.map(i => (
                        <tr key={i.invoiceNumber}>
                          <td className={`${td} font-mono`}>{i.invoiceNumber}</td>
                          <td className={td}>{i.dueDate}</td>
                          <td className={`${td} text-end`}>{i.daysOverdue}</td>
                          <td className={`${td} text-end font-mono`}>{money(i.outstanding, run.currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="text-slate-600 dark:text-slate-300">
                    Overdue <strong className="font-mono">{money(l.overdueAmount, run.currency)}</strong>
                    {Number(l.unappliedCredit) > 0 ? ` · unapplied credit on account ${money(l.unappliedCredit, run.currency)}` : ''}
                  </p>
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const CustomerStatementSection: React.FC<{ data: O2CSnapshot; act: ReceiptAct; busy: boolean }> = ({ data, act, busy }) => {
  const now = today();
  const [chosen, setCustomerId] = useState('');
  const customerId = chosen || data.customers[0]?.id || '';
  const [from, setFrom] = useState(`${now.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(now);
  const [statement, setStatement] = useState<ApiCustomerStatement | null>(null);
  const show = () =>
    void act(
      (api, s) =>
        api.loadStatement(customerId, from, to, s).then(r => {
          setStatement(r);
        }),
      'Statement prepared'
    );
  return (
    <div className={panel}>
      <div className="px-4 py-3 flex flex-wrap items-end justify-between gap-3 border-b border-slate-100 dark:border-slate-800">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Customer statement (server)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">Posted invoices, receipts, credit notes and their reversals, with a running balance.</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-64">
            <SelectField label="Customer" value={customerId} onChange={e => setCustomerId(e.target.value)} options={data.customers.map(c => ({ value: c.id, label: `${c.code} · ${c.name}` }))} />
          </div>
          <div className="w-36">
            <TextField label="From" type="date" value={from} onChange={e => setFrom(e.target.value)} />
          </div>
          <div className="w-36">
            <TextField label="To" type="date" value={to} onChange={e => setTo(e.target.value)} />
          </div>
          <button type="button" className={primaryButton} disabled={busy || !customerId} onClick={show}>
            Show statement
          </button>
        </div>
      </div>
      {statement && (
        <div className="overflow-x-auto">
          <p className="px-4 pt-3 text-xs text-slate-600 dark:text-slate-300">
            <strong dir="auto">{statement.customerName}</strong> · {statement.from} to {statement.to}
          </p>
          <table className="w-full min-w-[680px]">
            <thead className="bg-slate-50 dark:bg-slate-800/60">
              <tr>
                <th className={th}>Date</th>
                <th className={th}>Document</th>
                <th className={th}>Reference</th>
                <th className={`${th} text-end`}>Debit</th>
                <th className={`${th} text-end`}>Credit</th>
                <th className={`${th} text-end`}>Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              <tr>
                <td className={td} colSpan={5}>
                  Opening balance
                </td>
                <td className={`${td} text-end font-mono`}>{money(statement.openingBalance, statement.currency)}</td>
              </tr>
              {statement.lines.map((l, i) => (
                <tr key={`${l.reference}-${l.kind}-${i}`}>
                  <td className={td}>{l.date}</td>
                  <td className={td}>{KIND[l.kind] ?? l.kind}</td>
                  <td className={`${td} font-mono`}>{l.reference}</td>
                  <td className={`${td} text-end font-mono`}>{Number(l.debit) ? money(l.debit, statement.currency) : ''}</td>
                  <td className={`${td} text-end font-mono`}>{Number(l.credit) ? money(l.credit, statement.currency) : ''}</td>
                  <td className={`${td} text-end font-mono`}>{money(l.balance, statement.currency)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className={`${td} font-semibold`} colSpan={3}>
                  Closing balance
                </td>
                <td className={`${td} text-end font-mono`}>{money(statement.totalDebit, statement.currency)}</td>
                <td className={`${td} text-end font-mono`}>{money(statement.totalCredit, statement.currency)}</td>
                <td className={`${td} text-end font-mono font-semibold`}>{money(statement.closingBalance, statement.currency)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
};
