// The AP sub-ledger on the AFE API (plan T-17b): open items with their due dates, and the reconciliation of the AP control
// account (2010) and GR/IR (2015) with the sub-ledger. Used by Procurement 05.07 and by Finance Accounts Payable.

import React, { useEffect, useState } from 'react';
import { getProcurementRepository } from '../../services/procurementRepository';
import type { ApiOpenItem, ApiReconciliation } from '../../types/p2pApi';
import { AgingReportPanel, PaymentProposalPanel } from './ServerAgingProposal';
import { money, panel, ServerStatus, td, th, today } from './serverShared';
import { PaymentRunsPanel } from './ServerPaymentRuns';
import { CashPositionPanel, TransfersPanel } from './ServerTreasury';
import { FacilitiesPanel } from './ServerFacilities';
import { CashForecastPanel } from './ServerCashForecast';
import { SupplierPaymentsPanel } from './ServerSupplierPayments';

const ReconciliationCard: React.FC<{ title: string; account: string; ledger: string; ledgerLabel?: string; subLedger: string; subLabel: string; difference: string; reconciled: boolean; currency: string }> = ({
  title,
  account,
  ledger,
  ledgerLabel = 'Ledger balance',
  subLedger,
  subLabel,
  difference,
  reconciled,
  currency
}) => (
  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 space-y-1 text-xs">
    <div className="flex items-center justify-between">
      <span className="font-bold text-slate-900 dark:text-slate-100">
        {title} <span className="font-mono text-slate-500 dark:text-slate-400">({account})</span>
      </span>
      <span
        className={`px-2 py-0.5 rounded-md border text-[11px] font-bold ${
          reconciled
            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30'
            : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30'
        }`}
      >
        {reconciled ? 'Reconciled' : 'Difference'}
      </span>
    </div>
    <div className="flex justify-between text-slate-600 dark:text-slate-300">
      <span>{ledgerLabel}</span>
      <span className="font-mono">{money(ledger, currency)}</span>
    </div>
    <div className="flex justify-between text-slate-600 dark:text-slate-300">
      <span>{subLabel}</span>
      <span className="font-mono">{money(subLedger, currency)}</span>
    </div>
    <div className="flex justify-between font-semibold text-slate-900 dark:text-slate-100">
      <span>Difference</span>
      <span className="font-mono">{money(difference, currency)}</span>
    </div>
  </div>
);

export const PayablesSubLedger: React.FC<{ openItems: ApiOpenItem[]; reconciliation: ApiReconciliation | null }> = ({ openItems, reconciliation }) => {
  const now = today();
  const open = openItems.filter(o => o.status === 'OPEN');
  return (
    <div className={panel}>
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800">
        <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">AP sub-ledger (server)</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">Open items from posted supplier invoices and credit or debit notes. Released supplier payments settle them (T-19a); an item closes when fully paid.</p>
      </div>
      {reconciliation && (
        <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
          <ReconciliationCard
            title={reconciliation.payables.byCurrency?.length ? `Accounts payable, all currencies in ${reconciliation.currency}` : 'Accounts payable'}
            account={(reconciliation.payables.accountCodes?.length ? reconciliation.payables.accountCodes : [reconciliation.payables.accountCode]).join(', ')}
            ledger={reconciliation.payables.postedBySubLedger}
            ledgerLabel="Ledger, posted by the sub-ledger"
            subLedger={reconciliation.payables.openItems}
            subLabel="Open items"
            difference={reconciliation.payables.difference}
            reconciled={reconciliation.payables.reconciled}
            currency={reconciliation.currency}
          />
          <ReconciliationCard
            title="Goods received not invoiced"
            account={reconciliation.goodsReceivedNotInvoiced.accountCode}
            ledger={reconciliation.goodsReceivedNotInvoiced.ledgerBalance}
            subLedger={reconciliation.goodsReceivedNotInvoiced.receivedNotCleared}
            subLabel="Received, not yet invoiced"
            difference={reconciliation.goodsReceivedNotInvoiced.difference}
            reconciled={reconciliation.goodsReceivedNotInvoiced.reconciled}
            currency={reconciliation.currency}
          />
          {/* T-17f (D-81): each payables account kept in a foreign currency, reconciled in its own currency. */}
          {(reconciliation.payables.byCurrency ?? []).map(c => (
            <ReconciliationCard
              key={c.accountCode}
              title={`Accounts payable in ${c.currency}`}
              account={c.accountCode}
              ledger={c.postedBySubLedger}
              ledgerLabel={`Ledger, posted by the sub-ledger (${money(c.postedBySubLedgerBase, reconciliation.currency)}; ${money(c.ledgerBalanceBase, reconciliation.currency)} after revaluation)`}
              subLedger={c.openItems}
              subLabel={`Open items (${money(c.openItemsBase, reconciliation.currency)} at their invoice rates)`}
              difference={c.difference}
              reconciled={c.reconciled}
              currency={c.currency}
            />
          ))}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px]">
          <thead className="bg-slate-50 dark:bg-slate-800/60">
            <tr>
              <th className={th}>Document</th>
              <th className={th}>Supplier</th>
              <th className={th}>Supplier ref.</th>
              <th className={th}>Document date</th>
              <th className={th}>Due date</th>
              <th className={th}>Status</th>
              <th className={`${th} text-end`}>Amount</th>
              <th className={`${th} text-end`}>Still open</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {openItems.length === 0 && (
              <tr>
                <td className={td} colSpan={8}>
                  No open items.
                </td>
              </tr>
            )}
            {openItems.map(o => (
              <tr key={o.id}>
                <td className={`${td} font-mono whitespace-nowrap`}>
                  {o.documentNumber ?? o.invoiceNumber}
                  {o.documentType && o.documentType !== 'INVOICE' && <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">{o.documentType === 'CREDIT_NOTE' ? 'Credit note' : 'Debit note'} on {o.invoiceNumber}</div>}
                </td>
                <td className={td}>{o.supplierName}</td>
                <td className={td}>{o.supplierInvoiceNo}</td>
                <td className={td}>{o.documentDate}</td>
                <td className={`${td} ${o.status === 'OPEN' && o.dueDate < now ? 'font-bold text-rose-700 dark:text-rose-300' : ''}`}>{o.dueDate}</td>
                <td className={td}>
                  <span className="inline-flex gap-1">
                    <ServerStatus value={o.status} />
                    {o.onHold && <ServerStatus value="PENDING" />}
                  </span>
                </td>
                <td className={`${td} text-end font-mono`}>
                  {money(o.amount, o.currency)}
                  {o.baseAmount !== undefined && reconciliation && o.currency !== reconciliation.currency && (
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">≈ {money(o.baseAmount, reconciliation.currency)}</span>
                  )}
                </td>
                <td className={`${td} text-end font-mono`}>
                  {o.status === 'REVERSED' ? '—' : money(o.outstanding ?? (o.status === 'OPEN' ? o.amount : '0'), o.currency)}
                  {o.settledAmount && Number(o.settledAmount) !== 0 && <span className="block text-[11px] text-slate-500 dark:text-slate-400">paid {money(o.settledAmount, o.currency)}</span>}
                </td>
              </tr>
            ))}
          </tbody>
          {open.length > 0 && (
            <tfoot>
              <tr className="border-t border-slate-200 dark:border-slate-700">
                <td className={`${td} font-bold`} colSpan={7}>
                  Open total ({open.length})
                </td>
                <td className={`${td} text-end font-mono font-bold`}>
                  {/* Items in several currencies add up in the base currency, at their invoice rates (T-17f), less what payments settled (T-19a). */}
                  {money(String(open.reduce((sum, o) => sum + Number(o.baseAmount ?? o.amount) - Number(o.settledAmount ?? 0), 0)), reconciliation?.currency ?? open[0].currency)}
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
};

/** For the Finance payables screen: loads the AP sub-ledger of one company from the server. */
export const ServerPayablesPanel: React.FC<{ companyId?: string }> = ({ companyId }) => {
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; openItems: ApiOpenItem[]; reconciliation: ApiReconciliation | null; companyId?: string }>({ status: 'loading', openItems: [], reconciliation: null });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const api = getProcurementRepository().p2p;
    if (!api) return;
    let cancelled = false;
    // A reload after a payment keeps what is shown; a new company starts empty.
    setState(s => (s.status === 'ready' && s.companyId === companyId ? s : { status: 'loading', openItems: [], reconciliation: null, companyId }));
    api.loadPayables({ companyId }).then(
      r => !cancelled && setState({ status: 'ready', ...r, companyId }),
      () => !cancelled && setState({ status: 'error', openItems: [], reconciliation: null, companyId })
    );
    return () => {
      cancelled = true;
    };
  }, [companyId, version]);
  if (state.status !== 'ready')
    return (
      <div role="status" className="px-4 py-3 rounded-2xl border text-sm bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/30 text-indigo-800 dark:text-indigo-200">
        {state.status === 'error' ? 'The AP sub-ledger could not be loaded from the server.' : 'Loading the AP sub-ledger…'}
      </div>
    );
  return (
    <div className="space-y-4">
      <PayablesSubLedger openItems={state.openItems} reconciliation={state.reconciliation} />
      {/* T-19a (D-129 to D-138): bank accounts and supplier payments; a change reloads the sub-ledger above. */}
      <SupplierPaymentsPanel companyId={companyId} openItems={state.openItems} onChanged={() => setVersion(v => v + 1)} />
      <PaymentRunsPanel companyId={companyId} onChanged={() => setVersion(v => v + 1)} />
      <TransfersPanel companyId={companyId} onChanged={() => setVersion(v => v + 1)} />
      <CashPositionPanel companyId={companyId} version={version} />
      {/* T-19h (D-198 to D-207): the 13-week cash-flow forecast, computed on request. */}
      <CashForecastPanel companyId={companyId} version={version} />
      {/* T-19g (D-188 to D-197): bank facilities, guarantees and letters of credit, records only. */}
      <FacilitiesPanel companyId={companyId} version={version} />
      {/* T-17g (D-85 to D-88): aging and the read-only payment proposal handed to Treasury. */}
      <AgingReportPanel companyId={companyId} />
      <PaymentProposalPanel companyId={companyId} />
    </div>
  );
};
