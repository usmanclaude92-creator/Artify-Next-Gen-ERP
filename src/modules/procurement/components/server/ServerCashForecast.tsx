// T-19h (ADR 0008 section 31, defaults D-198 to D-207): the 13-week cash-flow forecast (Finance 16.02), on the AFE API in http mode.
// The server computes every figure from its own data on request and stores nothing; this panel only shows the answer, the
// documents behind each week and what was left out.

import React, { useEffect, useMemo, useState } from 'react';
import { getProcurementRepository } from '../../services/procurementRepository';
import type { ApiCashForecast, ApiForecastWeek } from '../../types/p2pApi';
import { actionButton, money, panel, td, th } from './serverShared';

const signed = (v: string, currency: string) => (v.startsWith('-') ? `−${money(v.slice(1), currency)}` : money(v, currency));
const KIND: Record<string, string> = { PAYABLE: 'Supplier invoice', PAYMENT: 'Approved payment', RECEIVABLE: 'Customer invoice', CHEQUE: 'Cheque received' };

export const CashForecastPanel: React.FC<{ companyId?: string; version?: number }> = ({ companyId, version }) => {
  const api = useMemo(() => getProcurementRepository().p2p, []);
  const scope = useMemo(() => ({ companyId }), [companyId]);
  const [weeks, setWeeks] = useState(13);
  const [open, setOpen] = useState<number | null>(null);
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; forecast: ApiCashForecast | null }>({ status: 'loading', forecast: null });
  useEffect(() => {
    if (!api) return;
    let live = true;
    api
      .loadForecast(weeks, scope)
      .then(forecast => live && setState(Array.isArray(forecast?.rows) && forecast?.totals && forecast?.excluded ? { status: 'ready', forecast } : { status: 'error', forecast: null }))
      .catch(() => live && setState({ status: 'error', forecast: null }));
    return () => {
      live = false;
    };
  }, [api, scope, weeks, version]);
  if (!api) return null;
  if (state.status !== 'ready' || !state.forecast)
    return (
      <div role="status" className="px-4 py-3 rounded-2xl border text-sm bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/30 text-indigo-800 dark:text-indigo-200">
        {state.status === 'error' ? 'The cash-flow forecast could not be loaded (your roles may not include treasury).' : 'Loading the cash-flow forecast…'}
      </div>
    );
  const f = state.forecast;
  const c = f.currency;
  const x = f.excluded;
  const unreconciled = f.accounts.filter(a => a.neverReconciled);
  const detail: ApiForecastWeek | undefined = f.rows.find(r => r.week === open);

  return (
    <div className={panel}>
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Cash-flow forecast (server)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            From today's book balances: customer invoices on their due dates (no collection delay), held cheques on their dates, supplier invoices on their due dates (overdue in week 1) and approved payments on their dates. Computed on request; nothing is stored.
          </p>
        </div>
        <label className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2">
          Weeks
          <select aria-label="Forecast weeks" className="rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 text-xs" value={weeks} onChange={e => setWeeks(Number(e.target.value))}>
            {[4, 8, 13].map(w => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 p-4">
        {[
          ['Opening (book)', f.opening],
          ['Money in', f.totals.inflows],
          ['Money out', f.totals.outflows],
          [`Closing, week ${f.weeks}`, f.totals.closing]
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">{label}</div>
            <div className={`text-sm font-bold font-mono ${value.startsWith('-') ? 'text-rose-700 dark:text-rose-300' : 'text-slate-900 dark:text-slate-100'}`}>{signed(value, c)}</div>
          </div>
        ))}
      </div>

      {f.negativeWeeks.length > 0 && (
        <div role="alert" className="mx-4 mb-3 px-3 py-2 rounded-xl border text-xs bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300">
          The balance is projected below zero in week{f.negativeWeeks.length > 1 ? 's' : ''} {f.negativeWeeks.join(', ')}.
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">Cash-flow forecast by week</caption>
          <thead className="bg-slate-50 dark:bg-slate-800/60">
            <tr>
              <th className={th}>Week</th>
              <th className={`${th} text-end`}>Customers</th>
              <th className={`${th} text-end`}>Cheques</th>
              <th className={`${th} text-end`}>Suppliers</th>
              <th className={`${th} text-end`}>Payments</th>
              <th className={`${th} text-end`}>Net</th>
              <th className={`${th} text-end`}>Closing</th>
              <th className={th}>
                <span className="sr-only">Details</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {f.rows.map(r => (
              <tr key={r.week} className={r.negative ? 'bg-rose-50/60 dark:bg-rose-500/5' : undefined}>
                <td className={`${td} whitespace-nowrap`}>
                  <span className="font-semibold">W{r.week}</span>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {r.startDate.slice(5)} → {r.endDate.slice(5)}
                  </div>
                </td>
                <td className={`${td} text-end font-mono whitespace-nowrap`}>{Number(r.receivables) ? money(r.receivables, c) : '—'}</td>
                <td className={`${td} text-end font-mono whitespace-nowrap`}>{Number(r.cheques) ? money(r.cheques, c) : '—'}</td>
                <td className={`${td} text-end font-mono whitespace-nowrap`}>{Number(r.payables) ? signed(r.payables, c) : '—'}</td>
                <td className={`${td} text-end font-mono whitespace-nowrap`}>{Number(r.payments) ? money(r.payments, c) : '—'}</td>
                <td className={`${td} text-end font-mono whitespace-nowrap`}>{signed(r.net, c)}</td>
                <td className={`${td} text-end font-mono whitespace-nowrap font-semibold ${r.negative ? 'text-rose-700 dark:text-rose-300' : ''}`}>{signed(r.closing, c)}</td>
                <td className={td}>
                  {r.documents.length > 0 && (
                    <button type="button" className={`${actionButton} whitespace-nowrap`} aria-expanded={open === r.week} onClick={() => setOpen(open === r.week ? null : r.week)}>
                      {open === r.week ? 'Hide' : `${r.documents.length} doc${r.documents.length > 1 ? 's' : ''}`}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {detail && (
        <div className="mx-4 my-3 rounded-xl border border-slate-200 dark:border-slate-700">
          <h3 className="px-3 pt-2 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Week {detail.week} ({detail.startDate} to {detail.endDate})
          </h3>
          <ul className="px-3 py-2 space-y-1">
            {detail.documents.map(d => (
              <li key={`${d.kind}-${d.id}`} className="text-xs text-slate-700 dark:text-slate-200 flex flex-wrap gap-x-2">
                <span className={d.kind === 'RECEIVABLE' || d.kind === 'CHEQUE' ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}>{d.kind === 'RECEIVABLE' || d.kind === 'CHEQUE' ? 'In' : 'Out'}</span>
                <span>{KIND[d.kind]}</span>
                <span className="font-mono">{d.number}</span>
                <span dir="auto">{d.party}</span>
                <span>{d.date}</span>
                <span className="font-mono">{signed(d.amount, c)}</span>
                {d.note && <span className="text-slate-500 dark:text-slate-400">({d.note})</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="px-4 pb-4 pt-1 grid gap-2 lg:grid-cols-2 text-xs text-slate-600 dark:text-slate-300">
        <div>
          <h3 className="font-bold text-slate-700 dark:text-slate-200">Left out, with totals</h3>
          <ul className="list-disc ps-4">
            <li>Overdue customer invoices (timing unknown): {money(x.overdueReceivables, c)}</li>
            <li>Supplier invoices on hold: {money(x.heldPayables, c)}</li>
            <li>Payments not yet approved: {money(x.unapprovedPayments, c)}</li>
            {x.foreignCurrency.map(fc => (
              <li key={fc.currency}>
                Items in {fc.currency} (until foreign currency is built): in {money(sumOf(fc.receivables, fc.cheques), fc.currency)}, out {money(sumOf(fc.payables, fc.payments), fc.currency)}
              </li>
            ))}
            {(Number(f.afterHorizon.inflows) !== 0 || Number(f.afterHorizon.outflows) !== 0) && (
              <li>
                After week {f.weeks}: in {money(f.afterHorizon.inflows, c)}, out {signed(f.afterHorizon.outflows, c)}
              </li>
            )}
          </ul>
        </div>
        <div>
          <h3 className="font-bold text-slate-700 dark:text-slate-200">Not in the forecast</h3>
          <p>{x.notIncluded.join('; ')}.</p>
          {unreconciled.length > 0 && <p className="mt-1">Never reconciled: {unreconciled.map(a => a.code).join(', ')}.</p>}
        </div>
      </div>
    </div>
  );
};

const sumOf = (a: string, b: string) => String(Number(a) + Number(b));
