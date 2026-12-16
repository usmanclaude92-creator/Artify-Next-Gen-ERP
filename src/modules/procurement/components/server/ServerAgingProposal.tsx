// T-17g (ADR 0006 section 18, defaults D-85 to D-88): AP aging and the payment proposal for Treasury, on the Finance
// Accounts Payable screen in http mode. Both are read only and computed by the server on request; nothing is reserved or paid
// until payments move to the server (Wave 4).

import React, { useEffect, useState } from "react";
import type { RepositoryScope } from "@/src/services/dataSource";
import {
  getProcurementRepository,
  type P2PApi,
} from "../../services/procurementRepository";
import type {
  ApiAgingBucket,
  ApiAgingReport,
  ApiPaymentProposal,
} from "../../types/p2pApi";
import { inputClass, money, panel, td, th, today } from "./serverShared";

const BUCKETS: { key: ApiAgingBucket; label: string }[] = [
  { key: "CURRENT", label: "Not yet due" },
  { key: "DAYS_1_30", label: "1-30 days" },
  { key: "DAYS_31_60", label: "31-60 days" },
  { key: "DAYS_61_90", label: "61-90 days" },
  { key: "OVER_90", label: "Over 90 days" },
];

const DOCUMENT_LABEL = {
  INVOICE: "Invoice",
  CREDIT_NOTE: "Credit note",
  DEBIT_NOTE: "Debit note",
} as const;

type Load<T> = { status: "loading" | "ready" | "error"; data: T | null };

function useServerReport<T>(
  load: (api: P2PApi, date: string, scope: RepositoryScope) => Promise<T>,
  date: string,
  companyId?: string,
): Load<T> {
  const [state, setState] = useState<Load<T>>({
    status: "loading",
    data: null,
  });
  useEffect(() => {
    const api = getProcurementRepository().p2p;
    if (!api || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    let cancelled = false;
    setState((s) => ({ status: "loading", data: s.data }));
    load(api, date, { companyId }).then(
      (data) => !cancelled && setState({ status: "ready", data }),
      () => !cancelled && setState({ status: "error", data: null }),
    );
    return () => {
      cancelled = true;
    };
    // `load` is a module-level function, so it never changes.
  }, [date, companyId]);
  return state;
}

const loadAging = (api: P2PApi, date: string, scope: RepositoryScope) =>
  api.loadAging(date, scope);
const loadProposal = (api: P2PApi, date: string, scope: RepositoryScope) =>
  api.loadPaymentProposal(date, scope);

const DateInput: React.FC<{
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
}> = ({ id, label, value, onChange }) => (
  <label
    htmlFor={id}
    className="flex items-center gap-2 whitespace-nowrap text-xs font-semibold text-slate-700 dark:text-slate-200"
  >
    {label}
    <input
      id={id}
      type="date"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`${inputClass} w-auto`}
    />
  </label>
);

const ReportStatus: React.FC<{
  status: Load<unknown>["status"];
  what: string;
}> = ({ status, what }) =>
  status === "ready" ? null : (
    <p
      role="status"
      className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300"
    >
      {status === "error"
        ? `The ${what} could not be loaded from the server.`
        : `Loading the ${what}…`}
    </p>
  );

export const AgingReportPanel: React.FC<{ companyId?: string }> = ({
  companyId,
}) => {
  const [asOf, setAsOf] = useState(today());
  const report = useServerReport<ApiAgingReport>(loadAging, asOf, companyId);
  const data = report.data;
  return (
    <div className={panel}>
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            AP aging (server)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Open items by days past their due date, per supplier and currency.
            Totals in {data?.currency ?? "the base currency"} at the booking
            rates.
          </p>
        </div>
        <DateInput
          id="ap-aging-as-of"
          label="As of"
          value={asOf}
          onChange={setAsOf}
        />
      </div>
      <ReportStatus status={report.status} what="AP aging" />
      {data && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px]">
            <thead className="bg-slate-50 dark:bg-slate-800/60">
              <tr>
                <th className={th}>Supplier</th>
                <th className={th}>Currency</th>
                {BUCKETS.map((b) => (
                  <th key={b.key} className={`${th} text-end`}>
                    {b.label}
                  </th>
                ))}
                <th className={`${th} text-end`}>Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.rows.length === 0 && (
                <tr>
                  <td className={td} colSpan={BUCKETS.length + 3}>
                    No open items.
                  </td>
                </tr>
              )}
              {data.rows.map((r) => (
                <tr key={`${r.supplierId}-${r.currency}`}>
                  <td className={td}>{r.supplierName}</td>
                  <td className={`${td} font-mono`}>{r.currency}</td>
                  {BUCKETS.map((b) => (
                    <td
                      key={b.key}
                      className={`${td} text-end font-mono whitespace-nowrap ${b.key !== "CURRENT" && Number(r.buckets[b.key]) > 0 ? "font-bold text-rose-700 dark:text-rose-300" : ""}`}
                    >
                      {Number(r.buckets[b.key]) === 0
                        ? "–"
                        : money(r.buckets[b.key], r.currency)}
                    </td>
                  ))}
                  <td
                    className={`${td} text-end font-mono font-semibold whitespace-nowrap`}
                  >
                    {money(r.total, r.currency)}
                    {r.currency !== data.currency && (
                      <span className="block text-[11px] font-normal text-slate-500 dark:text-slate-400">
                        ≈ {money(r.baseTotal, data.currency)}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            {data.rows.length > 0 && (
              <tfoot>
                <tr className="border-t border-slate-200 dark:border-slate-700">
                  <td className={`${td} font-bold`} colSpan={2}>
                    All suppliers, in {data.currency}
                  </td>
                  {BUCKETS.map((b) => (
                    <td
                      key={b.key}
                      className={`${td} text-end font-mono font-bold whitespace-nowrap`}
                    >
                      {money(data.baseBuckets[b.key], data.currency)}
                    </td>
                  ))}
                  <td
                    className={`${td} text-end font-mono font-bold whitespace-nowrap`}
                  >
                    {money(data.baseTotal, data.currency)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </div>
  );
};

export const PaymentProposalPanel: React.FC<{ companyId?: string }> = ({
  companyId,
}) => {
  const [payBy, setPayBy] = useState(today());
  const proposal = useServerReport<ApiPaymentProposal>(
    loadProposal,
    payBy,
    companyId,
  );
  const data = proposal.data;
  return (
    <div className={panel}>
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Payment proposal for Treasury (read only)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Posted invoices due by the date and not on hold, less every open
            credit or debit note of the same supplier and currency. Nothing is
            reserved, approved or paid here: enter a supplier payment to pay it.
          </p>
        </div>
        <DateInput
          id="ap-proposal-pay-by"
          label="Due by"
          value={payBy}
          onChange={setPayBy}
        />
      </div>
      <ReportStatus status={proposal.status} what="payment proposal" />
      {data && (
        <div className="p-4 space-y-3">
          {data.groups.length === 0 && (
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Nothing is due by {data.payBy}.
            </p>
          )}
          {data.groups.map((g) => (
            <div
              key={`${g.supplierId}-${g.currency}`}
              className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden"
            >
              <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-slate-800/50">
                <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  {g.supplierName}{" "}
                  <span className="font-mono text-slate-500 dark:text-slate-400">
                    ({g.currency})
                  </span>
                </span>
                {g.proposed ? (
                  <span className="text-xs font-mono font-bold text-slate-900 dark:text-slate-100">
                    Propose {money(g.amount, g.currency)}
                    {g.currency !== data.currency && (
                      <span className="font-normal text-slate-500 dark:text-slate-400">
                        {" "}
                        ≈ {money(g.baseAmount, data.currency)}
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-md border text-[11px] font-bold bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30">
                    Not proposed: credits of {money(g.amount, g.currency)}{" "}
                    exceed what is due
                  </span>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px]">
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {g.items.map((i) => (
                      <tr key={i.id}>
                        <td className={`${td} font-mono whitespace-nowrap`}>
                          {i.documentNumber}
                        </td>
                        <td className={td}>
                          {DOCUMENT_LABEL[i.documentType]}
                          {i.documentType !== "INVOICE" && (
                            <span className="text-slate-500 dark:text-slate-400">
                              {" "}
                              on {i.invoiceNumber}
                            </span>
                          )}
                        </td>
                        <td className={`${td} whitespace-nowrap`}>
                          Due {i.dueDate}
                        </td>
                        <td
                          className={`${td} text-end font-mono whitespace-nowrap`}
                        >
                          {money(i.amount, i.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
          {data.held.length > 0 && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
              <span className="font-bold">On hold, not proposed:</span>{" "}
              {data.held
                .map(
                  (i) =>
                    `${i.documentNumber} (${i.supplierName}, ${money(i.amount, i.currency)}, due ${i.dueDate})`,
                )
                .join("; ")}
            </div>
          )}
          {data.totals.length > 0 && (
            <div className="flex flex-wrap justify-end gap-x-6 gap-y-1 pt-1 text-xs font-mono font-bold text-slate-900 dark:text-slate-100">
              {data.totals.map((t) => (
                <span key={t.currency}>
                  {money(t.amount, t.currency)}
                  {t.currency !== data.currency && (
                    <span className="font-normal text-slate-500 dark:text-slate-400">
                      {" "}
                      ≈ {money(t.baseAmount, data.currency)}
                    </span>
                  )}
                </span>
              ))}
              <span>Total {money(data.baseTotal, data.currency)}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
