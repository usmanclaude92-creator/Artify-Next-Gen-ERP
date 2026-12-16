// The AR sub-ledger on the AFE API (plan T-18b): open items with their due dates, and the reconciliation of the AR control
// account (1020) with the sub-ledger. Used by Sales 06.07 and by Finance Accounts Receivable; it does not need the Sales store.

import React, { useEffect, useState } from 'react';
import { money, panel, ServerStatus, td, th, today } from '@/src/modules/procurement/components/server/serverShared';
import { getSalesRepository } from '../../services/salesRepository';
import type { ApiArOpenItem, ApiArReconciliation } from '../../types/o2cApi';

export const ReceivablesSubLedger: React.FC<{ openItems: ApiArOpenItem[]; reconciliation: ApiArReconciliation | null }> = ({ openItems, reconciliation }) => {
  const now = today();
  const open = openItems.filter(o => o.status === 'OPEN');
  return (
    <div className={panel}>
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800">
        <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">AR sub-ledger (server)</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">Open items from posted customer invoices, with due dates from the customer&apos;s terms.</p>
      </div>
      {reconciliation && (
        <div className="p-4">
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 space-y-1 text-xs max-w-xl">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-900 dark:text-slate-100">
                AR control <span className="font-mono text-slate-500 dark:text-slate-400">({reconciliation.accountCode})</span>
              </span>
              <span
                className={`px-2 py-0.5 rounded-md border text-[11px] font-bold ${
                  reconciliation.reconciled
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30'
                    : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30'
                }`}
              >
                {reconciliation.reconciled ? 'Reconciled' : 'Difference'}
              </span>
            </div>
            {(
              [
                ['Ledger balance', reconciliation.ledgerBalance],
                ['Balance before the sub-ledger (opening demo data)', reconciliation.balanceBeforeSubLedger],
                ['Posted by customer invoices', reconciliation.postedBySubLedger],
                ['Open items', reconciliation.openItems]
              ] as const
            ).map(([labelText, value]) => (
              <div key={labelText} className="flex justify-between text-slate-600 dark:text-slate-300">
                <span>{labelText}</span>
                <span className="font-mono">{money(value, reconciliation.currency)}</span>
              </div>
            ))}
            <div className="flex justify-between font-semibold text-slate-900 dark:text-slate-100">
              <span>Difference</span>
              <span className="font-mono">{money(reconciliation.difference, reconciliation.currency)}</span>
            </div>
          </div>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[700px]">
          <thead className="bg-slate-50 dark:bg-slate-800/60">
            <tr>
              <th className={th}>Invoice</th>
              <th className={th}>Customer</th>
              <th className={th}>Date</th>
              <th className={th}>Due</th>
              <th className={th}>Status</th>
              <th className={`${th} text-end`}>Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {openItems.length === 0 && (
              <tr>
                <td className={td} colSpan={6}>
                  No open items.
                </td>
              </tr>
            )}
            {openItems.map(o => (
              <tr key={o.id}>
                <td className={`${td} font-mono font-semibold`}>{o.invoiceNumber}</td>
                <td className={td} dir="auto">
                  {o.customerName}
                </td>
                <td className={td}>{o.documentDate}</td>
                <td className={td}>
                  {o.dueDate}
                  {o.status === 'OPEN' && o.dueDate < now && <span className="ms-1.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300">Overdue</span>}
                </td>
                <td className={td}>
                  <ServerStatus value={o.status} />
                </td>
                <td className={`${td} text-end font-mono`}>{money(o.amount, o.currency)}</td>
              </tr>
            ))}
          </tbody>
          {open.length > 0 && (
            <tfoot>
              <tr>
                <td className={`${td} font-semibold`} colSpan={5}>
                  Total open
                </td>
                <td className={`${td} text-end font-mono font-semibold`}>{money(String(open.reduce((sum, o) => sum + Number(o.amount), 0)), open[0].currency)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
};

/** Finance Accounts Receivable with the API: loads the AR sub-ledger for the active company. */
export const ServerReceivablesPanel: React.FC<{ companyId?: string }> = ({ companyId }) => {
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; openItems: ApiArOpenItem[]; reconciliation: ApiArReconciliation | null }>({
    status: 'loading',
    openItems: [],
    reconciliation: null
  });
  useEffect(() => {
    const api = getSalesRepository().o2c;
    if (!api) return;
    let live = true;
    setState({ status: 'loading', openItems: [], reconciliation: null });
    api
      .loadReceivables({ companyId })
      .then(r => live && setState({ status: 'ready', ...r }))
      .catch(() => live && setState({ status: 'error', openItems: [], reconciliation: null }));
    return () => {
      live = false;
    };
  }, [companyId]);
  if (state.status === 'loading') return <p className="text-xs text-slate-500 dark:text-slate-400">Loading the AR sub-ledger…</p>;
  if (state.status === 'error')
    return (
      <p role="alert" className="px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300">
        The AR sub-ledger could not be loaded from the server.
      </p>
    );
  return <ReceivablesSubLedger openItems={state.openItems} reconciliation={state.reconciliation} />;
};
