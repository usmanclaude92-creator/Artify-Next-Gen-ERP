// T-19j (ADR 0008 section 35, defaults D-218 to D-221): module 04 on the AFE API. In http mode each functional area shows the
// server panels built in T-19a to T-19i (the same ones Finance 16.02 to 16.04 use); the browser demo views are not shown, so no
// figure on these screens comes from demo data. Every action is decided by the server.

import React, { useEffect, useMemo, useState } from 'react';
import { ServerPayablesPanel } from '@/src/modules/procurement/components/server/ServerPayablesPanel';
import { BankReconciliationPanel } from '@/src/modules/procurement/components/server/ServerBankReconciliation';
import { BankEntriesPanel, CashPositionPanel, TransfersPanel } from '@/src/modules/procurement/components/server/ServerTreasury';
import { PettyCashPanel } from '@/src/modules/procurement/components/server/ServerPettyCash';
import { CashForecastPanel } from '@/src/modules/procurement/components/server/ServerCashForecast';
import { FacilitiesPanel } from '@/src/modules/procurement/components/server/ServerFacilities';
import { getProcurementRepository } from '@/src/modules/procurement/services/procurementRepository';
import type { ApiBankAccount } from '@/src/modules/procurement/types/p2pApi';
import { ServerReceivablesPanel } from '@/src/modules/sales-crm/components/server/ServerReceivablesPanel';
import { panel, ServerStatus, td, th } from '@/src/modules/procurement/components/server/serverShared';

/** 04.01: the bank and cash accounts as the server holds them (read only; account numbers masked). */
export const BankAccountsPanel: React.FC<{ companyId?: string }> = ({ companyId }) => {
  const api = useMemo(() => getProcurementRepository().p2p, []);
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; accounts: ApiBankAccount[] }>({ status: 'loading', accounts: [] });
  useEffect(() => {
    let live = true;
    setState({ status: 'loading', accounts: [] });
    api
      ?.loadTreasury({ companyId })
      .then(({ bankAccounts }) => live && setState({ status: 'ready', accounts: bankAccounts }))
      .catch(() => live && setState({ status: 'error', accounts: [] }));
    return () => {
      live = false;
    };
  }, [api, companyId]);

  return (
    <section className={`${panel} overflow-x-auto`} aria-label="Bank and cash accounts">
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700">
        <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Bank and cash accounts</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          From the server. Each account is linked to one GL account that only payments, receipts, transfers and bank entries post to. Numbers are masked.
        </p>
      </div>
      {state.status !== 'ready' ? (
        <p role="status" className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
          {state.status === 'error' ? 'The accounts could not be loaded (your roles may not include treasury).' : 'Loading the accounts…'}
        </p>
      ) : (
        <table className="min-w-full text-xs">
          <thead>
            <tr>
              <th className={th}>Code</th>
              <th className={th}>Name</th>
              <th className={th}>Kind</th>
              <th className={th}>Bank</th>
              <th className={th}>Account no.</th>
              <th className={th}>Currency</th>
              <th className={th}>GL account</th>
              <th className={th}>Status</th>
              <th className={th}>Signatories</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {state.accounts.length === 0 && (
              <tr>
                <td className={td} colSpan={9}>
                  No bank or cash accounts yet.
                </td>
              </tr>
            )}
            {state.accounts.map(a => (
              <tr key={a.id}>
                <td className={`${td} font-mono`}>{a.code}</td>
                <td className={td}>{a.name}</td>
                <td className={td}>{a.kind === 'CASH' ? 'Cash' : 'Bank'}</td>
                <td className={td}>{a.bankName || '—'}</td>
                <td className={`${td} font-mono`}>{a.accountNumberMasked || '—'}</td>
                <td className={td}>{a.currency}</td>
                <td className={td}>
                  <span className="font-mono">{a.glAccountCode}</span> {a.glAccountName}
                </td>
                <td className={td}>
                  <ServerStatus value={a.status} />
                </td>
                <td className={td}>
                  {a.signatories.filter(s => s.isActive).map(s => `${s.userName} (≤ ${s.signingLimit})`).join('; ') || '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
};

/** The server screen of one functional area of module 04, or null for an area without one (the dashboard). */
export const BankingServerScreen: React.FC<{ areaId: string; companyId?: string }> = ({ areaId, companyId }) => {
  const [version, setVersion] = useState(0);
  const bump = () => setVersion(v => v + 1);
  switch (areaId) {
    case 'bank-management':
    case '04.01':
      return <BankAccountsPanel companyId={companyId} />;
    case 'cash-management':
    case '04.02':
      return <CashPositionPanel companyId={companyId} version={version} />;
    case 'payment-management':
    case '04.03':
      return <ServerPayablesPanel companyId={companyId} />;
    case 'receipt-management':
    case '04.04':
      return <ServerReceivablesPanel companyId={companyId} />;
    case 'bank-reconciliation':
    case '04.05':
      return (
        <div className="space-y-6">
          <BankReconciliationPanel companyId={companyId} version={version} onChanged={bump} />
          <BankEntriesPanel companyId={companyId} version={version} onChanged={bump} />
        </div>
      );
    case 'petty-cash':
    case '04.06':
      return <PettyCashPanel companyId={companyId} version={version} onChanged={bump} />;
    case 'treasury-mgmt':
    case '04.07':
      return (
        <div className="space-y-6">
          <CashForecastPanel companyId={companyId} version={version} />
          <TransfersPanel companyId={companyId} onChanged={bump} />
          <FacilitiesPanel companyId={companyId} version={version} />
        </div>
      );
    default:
      return null;
  }
};
