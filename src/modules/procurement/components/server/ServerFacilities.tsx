// T-19g (ADR 0008 section 29, defaults D-188 to D-197): bank facilities, guarantees and letters of credit (Finance 16.02), on the
// AFE API in http mode. Records only: nothing here posts to the ledger. The server decides who may act (entry, approval by someone
// else within limit, headroom on the facility), numbers the instruments and computes utilisation; this panel only sends what the
// user typed and shows the answer.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { notify } from '@/src/components/common/Feedback';
import { SelectField, TextAreaField, TextField } from '@/src/components/common/FormField';
import { FormModal } from '@/src/components/common/FormModal';
import { HttpError } from '@/src/services/dataSource';
import { getProcurementRepository } from '../../services/procurementRepository';
import type { ApiBankAccount, ApiBankFacility, ApiBankInstrument, ApiExpiringList, ApiFacilityType, ApiGuaranteeType, ApiInstrumentKind, BankFacilityDraft, BankInstrumentDraft, InstrumentAction } from '../../types/p2pApi';
import { actionButton, money, panel, primaryButton, ServerStatus, td, th, today } from './serverShared';

const reasons = (error: unknown) => (error instanceof HttpError ? error.reasons.join('; ') : 'The server could not be reached; nothing was saved');
const person = (label: string | null | undefined) => (label ? label.split(' <')[0] : '—');
const FACILITY_LABEL: Record<ApiFacilityType, string> = { OVERDRAFT: 'Overdraft', GUARANTEE_LINE: 'Guarantee line', LC_LINE: 'LC line', SHORT_TERM_LOAN: 'Short-term loan', REVOLVING: 'Revolving line' };
const GUARANTEE_TYPES: ApiGuaranteeType[] = ['BID', 'PERFORMANCE', 'ADVANCE_PAYMENT', 'RETENTION', 'FINANCIAL', 'OTHER'];
const words = (v: string) => v.charAt(0) + v.slice(1).toLowerCase().replace(/_/g, ' ');
/** An opened letter of credit is stored as ISSUED; it reads "Opened" here (as-built note in ADR 0008 section 30). */
const statusOf = (i: ApiBankInstrument) => (i.kind === 'LC' && i.status === 'ISSUED' ? 'OPENED' : i.status);

type Refs = { id: string; code: string; name: string }[];
type State = {
  status: 'loading' | 'ready' | 'error';
  facilities: ApiBankFacility[];
  guarantees: ApiBankInstrument[];
  lettersOfCredit: ApiBankInstrument[];
  expiring: ApiExpiringList | null;
  banks: Refs;
  suppliers: Refs;
  customers: Refs;
  accounts: ApiBankAccount[];
};

/** One field of an action dialog. */
type Field = { key: string; label: string; kind: 'text' | 'date' | 'amount' | 'area'; required?: boolean; initial?: string; hint?: string };
type Asking = { title: string; submitLabel: string; intro?: string; fields: Field[]; run: (values: Record<string, string>) => Promise<boolean> };

export const FacilitiesPanel: React.FC<{ companyId?: string; version?: number }> = ({ companyId, version }) => {
  const api = useMemo(() => getProcurementRepository().p2p, []);
  const scope = useMemo(() => ({ companyId }), [companyId]);
  const [state, setState] = useState<State>({ status: 'loading', facilities: [], guarantees: [], lettersOfCredit: [], expiring: null, banks: [], suppliers: [], customers: [], accounts: [] });
  const [dialog, setDialog] = useState<'facility' | ApiInstrumentKind | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const load = useCallback(async () => {
    if (!api) return;
    try {
      const [data, { bankAccounts }] = await Promise.all([api.loadFacilities(scope), api.loadTreasury(scope)]);
      if (!Array.isArray(data?.facilities) || !Array.isArray(data?.guarantees) || !Array.isArray(data?.lettersOfCredit)) throw new Error('unexpected answer');
      const soon = data.expiring;
      const expiring = soon && Array.isArray(soon.instruments) && Array.isArray(soon.facilities) ? soon : null;
      setState({ status: 'ready', ...data, expiring, banks: data.banks ?? [], suppliers: data.suppliers ?? [], customers: data.customers ?? [], accounts: Array.isArray(bankAccounts) ? bankAccounts : [] });
    } catch {
      setState({ status: 'error', facilities: [], guarantees: [], lettersOfCredit: [], expiring: null, banks: [], suppliers: [], customers: [], accounts: [] });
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
        return true;
      } catch (error) {
        notify(reasons(error), 'error');
        return false;
      }
    },
    [load]
  );
  if (!api) return null;
  if (state.status !== 'ready')
    return (
      <div role="status" className="px-4 py-3 rounded-2xl border text-sm bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/30 text-indigo-800 dark:text-indigo-200">
        {state.status === 'error' ? 'Bank facilities could not be loaded (your roles may not include treasury).' : 'Loading bank facilities…'}
      </div>
    );

  const act = (i: ApiBankInstrument, change: InstrumentAction, done: string) => send(() => api.instrumentAction(i.kind, i.id, change, scope), done);
  const ask = (a: Asking) => setAsking(a);
  const name = (i: ApiBankInstrument) => i.number ?? `draft ${i.kind === 'GUARANTEE' ? 'guarantee' : 'LC'} for ${i.beneficiary}`;
  const active = state.facilities.filter(f => f.status === 'ACTIVE');
  const lines = (kind: ApiInstrumentKind) => active.filter(f => f.facilityType === (kind === 'GUARANTEE' ? 'GUARANTEE_LINE' : 'LC_LINE'));

  const instrumentActions = (i: ApiBankInstrument) => {
    const label = name(i);
    const buttons: { text: string; onClick: () => void }[] = [];
    const b = (text: string, onClick: () => void) => buttons.push({ text, onClick });
    if (i.status === 'DRAFT') b('Submit', () => void act(i, { action: 'submit' }, 'Submitted for approval'));
    if (i.status === 'SUBMITTED') {
      b('Approve', () => ask({ title: `Approve ${label}`, submitLabel: 'Approve', intro: 'You approve within your limit; the server checks the headroom on the facility and gives the number.', fields: [{ key: 'note', label: 'Note', kind: 'area' }], run: v => act(i, { action: 'approve', ...(v.note ? { note: v.note } : {}) }, 'Approved') }));
      b('Reject', () => ask({ title: `Reject ${label}`, submitLabel: 'Reject', fields: [{ key: 'note', label: 'Note', kind: 'area' }], run: v => act(i, { action: 'reject', ...(v.note ? { note: v.note } : {}) }, 'Returned to draft') }));
    }
    if (i.status === 'APPROVED') b(i.kind === 'LC' ? 'Record opening' : 'Record issue', () => ask({ title: `${i.kind === 'LC' ? 'Opening' : 'Issue'} of ${label}`, submitLabel: 'Save', fields: [{ key: 'bankReference', label: "Bank's reference", kind: 'text', required: true }], run: v => act(i, { action: 'issue', bankReference: v.bankReference! }, i.kind === 'LC' ? 'Opening recorded' : 'Issue recorded') }));
    if (i.status === 'ISSUED' && !i.pendingAmendment) {
      b('Amend', () =>
        ask({
          title: `Amend ${label}`,
          submitLabel: 'Ask for approval',
          intro: 'A new amount or expiry applies only once someone else approves it.',
          fields: [
            { key: 'amount', label: `New amount (${i.currency})`, kind: 'amount', hint: `Now ${money(i.amount, i.currency)}` },
            { key: 'expiryDate', label: 'New expiry date', kind: 'date', hint: `Now ${i.expiryDate}` },
            { key: 'reason', label: 'Reason', kind: 'area', required: true }
          ],
          run: v => act(i, { action: 'amend', reason: v.reason!, ...(v.amount ? { amount: v.amount } : {}), ...(v.expiryDate ? { expiryDate: v.expiryDate } : {}) }, 'Amendment sent for approval')
        })
      );
      if (i.kind === 'GUARANTEE') {
        b('Release', () => ask({ title: `Release ${label}`, submitLabel: 'Release', fields: [{ key: 'endDate', label: 'Date returned', kind: 'date', required: true, initial: today() }, { key: 'reason', label: 'Note', kind: 'area' }], run: v => act(i, { action: 'release', endDate: v.endDate!, ...(v.reason ? { reason: v.reason } : {}) }, 'Guarantee released') }));
        b('Claim', () =>
          ask({
            title: `Claim on ${label}`,
            submitLabel: 'Record claim',
            fields: [
              { key: 'endDate', label: 'Claim date', kind: 'date', required: true, initial: today() },
              { key: 'claimAmount', label: `Amount claimed (${i.currency})`, kind: 'amount', required: true, hint: `At most ${money(i.amount, i.currency)}` },
              { key: 'reason', label: 'Reason', kind: 'area', required: true }
            ],
            run: v => act(i, { action: 'claim', endDate: v.endDate!, claimAmount: v.claimAmount!, reason: v.reason! }, 'Claim recorded')
          })
        );
      } else {
        b('Drawing', () =>
          ask({
            title: `Drawing on ${label}`,
            submitLabel: 'Record drawing',
            intro: `Drawn so far ${money(i.drawnAmount, i.currency)} of ${money(i.ceiling, i.currency)} (amount plus tolerance).`,
            fields: [
              { key: 'drawingDate', label: 'Drawing date', kind: 'date', required: true, initial: today() },
              { key: 'amount', label: `Amount (${i.currency})`, kind: 'amount', required: true },
              { key: 'reference', label: 'Documents reference', kind: 'text' }
            ],
            run: v => send(() => api.addDrawing(i.id, { drawingDate: v.drawingDate!, amount: v.amount!, ...(v.reference ? { reference: v.reference } : {}) }, scope), 'Drawing recorded')
          })
        );
        b('Close', () => ask({ title: `Close ${label}`, submitLabel: 'Close LC', intro: 'An LC that is not fully drawn closes only with a reason.', fields: [{ key: 'endDate', label: 'Close date', kind: 'date', required: true, initial: today() }, { key: 'reason', label: 'Reason', kind: 'area' }], run: v => act(i, { action: 'close', endDate: v.endDate!, ...(v.reason ? { reason: v.reason } : {}) }, 'LC closed') }));
      }
      b('Expire', () => ask({ title: `Expiry of ${label}`, submitLabel: 'Record expiry', intro: `Not before ${i.effectiveExpiry}.`, fields: [{ key: 'endDate', label: 'Date', kind: 'date', required: true, initial: today() }], run: v => act(i, { action: 'expire', endDate: v.endDate! }, 'Expiry recorded') }));
    }
    if (i.pendingAmendment) {
      b('Approve amendment', () => ask({ title: `Approve the amendment of ${label}`, submitLabel: 'Approve', fields: [{ key: 'note', label: 'Note', kind: 'area' }], run: v => act(i, { action: 'amendment/approve', ...(v.note ? { note: v.note } : {}) }, 'Amendment applied') }));
      b('Reject amendment', () => ask({ title: `Reject the amendment of ${label}`, submitLabel: 'Reject', fields: [{ key: 'note', label: 'Note', kind: 'area' }], run: v => act(i, { action: 'amendment/reject', ...(v.note ? { note: v.note } : {}) }, 'Amendment rejected') }));
      b('Withdraw amendment', () => void act(i, { action: 'amendment/cancel' }, 'Amendment withdrawn'));
    }
    if (['DRAFT', 'SUBMITTED', 'APPROVED'].includes(i.status) || (i.kind === 'LC' && i.status === 'ISSUED' && i.drawings.length === 0 && !i.pendingAmendment))
      b('Cancel', () => ask({ title: `Cancel ${label}`, submitLabel: 'Cancel it', fields: [{ key: 'reason', label: 'Reason', kind: 'area', required: true }], run: v => act(i, { action: 'cancel', reason: v.reason! }, 'Cancelled') }));
    return buttons;
  };

  const register = (kind: ApiInstrumentKind, rows: ApiBankInstrument[]) => (
    <>
      <div className="px-4 pt-4 pb-1 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">{kind === 'GUARANTEE' ? 'Bank guarantees' : 'Letters of credit'}</h3>
        <button type="button" className={actionButton} onClick={() => setDialog(kind)} disabled={!lines(kind).length}>
          {kind === 'GUARANTEE' ? 'New guarantee' : 'New letter of credit'}
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">{kind === 'GUARANTEE' ? 'Bank guarantees' : 'Letters of credit'}</caption>
          <thead className="bg-slate-50 dark:bg-slate-800/60">
            <tr>
              <th className={th}>Number</th>
              <th className={th}>{kind === 'GUARANTEE' ? 'Type and beneficiary' : 'Supplier and terms'}</th>
              <th className={th}>Facility</th>
              <th className={`${th} text-end`}>Amount</th>
              <th className={`${th} text-end`}>{kind === 'GUARANTEE' ? 'Uses' : 'Drawn / uses'}</th>
              <th className={th}>Dates</th>
              <th className={th}>Status</th>
              <th className={th}>Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.length === 0 && (
              <tr>
                <td className={td} colSpan={8}>
                  {kind === 'GUARANTEE' ? 'No guarantees yet.' : 'No letters of credit yet.'}
                </td>
              </tr>
            )}
            {rows.map(i => (
              <tr key={i.id}>
                <td className={`${td} font-mono whitespace-nowrap`}>
                  {i.number ?? (i.status === 'CANCELLED' ? '—' : 'Draft')}
                  {i.bankReference && <div className="text-[11px] text-slate-500 dark:text-slate-400">{i.bankReference}</div>}
                </td>
                <td className={td} dir="auto">
                  {kind === 'GUARANTEE' ? (
                    <>
                      {words(i.guaranteeType ?? 'OTHER')} · {i.beneficiary}
                      {i.customerName && <div className="text-[11px] text-slate-500 dark:text-slate-400">Customer {i.customerName}</div>}
                    </>
                  ) : (
                    <>
                      {i.supplierName ?? i.beneficiary}
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {[Number(i.tolerancePercent) ? `±${Number(i.tolerancePercent)}%` : '', i.incoterm, i.port, i.latestShipmentDate ? `ship by ${i.latestShipmentDate}` : ''].filter(Boolean).join(' · ') || '—'}
                      </div>
                    </>
                  )}
                  {i.purpose && <div className="text-[11px] text-slate-500 dark:text-slate-400">{i.purpose}</div>}
                </td>
                <td className={`${td} font-mono`}>{i.facilityCode}</td>
                <td className={`${td} text-end font-mono whitespace-nowrap`}>
                  {money(i.amount, i.currency)}
                  {i.pendingAmendment && (
                    <div className="text-[11px] text-amber-800 dark:text-amber-300 whitespace-normal font-sans max-w-[11rem] ms-auto">
                      Amendment asked: {[i.pendingAmendment.amount ? money(i.pendingAmendment.amount, i.currency) : '', i.pendingAmendment.expiryDate ? `to ${i.pendingAmendment.expiryDate}` : ''].filter(Boolean).join(', ')}
                    </div>
                  )}
                  {i.claimAmount && <div className="text-[11px] text-rose-700 dark:text-rose-300 font-sans">Claimed {money(i.claimAmount, i.currency)}</div>}
                </td>
                <td className={`${td} text-end font-mono whitespace-nowrap`}>
                  {kind === 'LC' && <div className="text-[11px] text-slate-500 dark:text-slate-400">drawn {money(i.drawnAmount, i.currency)}</div>}
                  {money(i.utilisedAmount, i.currency)}
                </td>
                <td className={`${td} whitespace-nowrap`}>
                  {i.issueDate} → {i.expiryDate}
                  {i.claimExpiryDate && i.claimExpiryDate !== i.expiryDate && <div className="text-[11px] text-slate-500 dark:text-slate-400">claims to {i.claimExpiryDate}</div>}
                  {i.endDate && <div className="text-[11px] text-slate-500 dark:text-slate-400">ended {i.endDate}</div>}
                </td>
                <td className={td}>
                  <ServerStatus value={statusOf(i)} />
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {person(i.createdByLabel)}
                    {i.approvedByLabel ? ` · approved ${person(i.approvedByLabel)}` : ''}
                    {i.reason && !['DRAFT', 'SUBMITTED', 'APPROVED', 'ISSUED'].includes(i.status) ? ` · ${i.reason}` : ''}
                  </div>
                </td>
                <td className={td}>
                  <div className="flex flex-wrap gap-1">
                    {instrumentActions(i).map(x => (
                      <button key={x.text} type="button" className={actionButton} onClick={x.onClick}>
                        {x.text}
                      </button>
                    ))}
                  </div>
                  {i.drawings.length > 0 && (
                    <ul className="mt-1 space-y-0.5">
                      {i.drawings.map(d => (
                        <li key={d.id} className="text-[11px] text-slate-600 dark:text-slate-300">
                          {d.drawingDate} · {money(d.amount, i.currency)} {d.reference && `· ${d.reference}`} · {words(d.status)}
                          {d.status === 'ACCEPTED' && (
                            <>
                              {' '}
                              <button type="button" className={actionButton} onClick={() => void send(() => api.drawingAction(i.id, d.id, 'settle', undefined, scope), 'Drawing settled')}>
                                Settled
                              </button>{' '}
                              <button type="button" className={actionButton} onClick={() => ask({ title: `Cancel the drawing of ${d.drawingDate}`, submitLabel: 'Cancel drawing', fields: [{ key: 'reason', label: 'Reason', kind: 'area', required: true }], run: v => send(() => api.drawingAction(i.id, d.id, 'cancel', v.reason, scope), 'Drawing cancelled') })}>
                                Cancel
                              </button>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );

  const soon = state.expiring;
  return (
    <div className={panel}>
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Bank facilities, guarantees and letters of credit (server)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Records only: nothing here posts to the ledger. A guarantee or LC is approved once by someone other than its creator, within their limit and the headroom on its facility; amendments need a new approval.
          </p>
        </div>
        <button type="button" className={primaryButton} onClick={() => setDialog('facility')} disabled={!state.banks.length}>
          New facility
        </button>
      </div>

      {soon && (soon.instruments.length > 0 || soon.facilities.length > 0) && (
        <div role="note" className="mx-4 mt-3 px-3 py-2 rounded-xl border text-xs bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-200">
          <span className="font-bold">Expiring within {soon.days} days: </span>
          {[
            ...soon.instruments.map(x => `${x.number ?? 'draft'} (${x.beneficiary}) ${x.overdue ? `expired ${-x.daysLeft} day(s) ago` : `in ${x.daysLeft} day(s)`}`),
            ...soon.facilities.map(x => `facility ${x.code} ${x.overdue ? `expired ${-x.daysLeft} day(s) ago` : `in ${x.daysLeft} day(s)`}`)
          ].join('; ')}
        </div>
      )}

      <div className="overflow-x-auto mt-2">
        <table className="w-full">
          <caption className="sr-only">Bank facilities</caption>
          <thead className="bg-slate-50 dark:bg-slate-800/60">
            <tr>
              <th className={th}>Facility</th>
              <th className={th}>Bank</th>
              <th className={`${th} text-end`}>Limit</th>
              <th className={`${th} text-end`}>Utilised</th>
              <th className={`${th} text-end`}>Headroom</th>
              <th className={th}>Term</th>
              <th className={th}>Status</th>
              <th className={th}>Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {state.facilities.length === 0 && (
              <tr>
                <td className={td} colSpan={8}>
                  No facility yet. A facility.manage holder records what the bank has granted.
                </td>
              </tr>
            )}
            {state.facilities.map(f => (
              <tr key={f.id}>
                <td className={td}>
                  <span className="font-mono">{f.code}</span> · {f.name}
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {FACILITY_LABEL[f.facilityType]}
                    {f.bankAccountCode ? ` on ${f.bankAccountCode}` : ''}
                    {f.ratePercent ? ` · ${Number(f.ratePercent)}%` : ''}
                    {f.marginPercent ? ` · margin ${Number(f.marginPercent)}%` : ''}
                  </div>
                </td>
                <td className={td}>
                  {f.bankName}
                  {f.bankReference && <div className="text-[11px] text-slate-500 dark:text-slate-400">{f.bankReference}</div>}
                </td>
                <td className={`${td} text-end font-mono whitespace-nowrap`}>{money(f.limitAmount, f.currency)}</td>
                <td className={`${td} text-end font-mono whitespace-nowrap`}>
                  {money(f.utilisedAmount, f.currency)}
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {f.facilityType === 'OVERDRAFT' ? 'from the account balance' : f.advisedUtilisation ? `bank advice ${f.advisedUtilisation.asOfDate}` : f.facilityType === 'GUARANTEE_LINE' || f.facilityType === 'LC_LINE' ? `${f.liveInstruments} live` : 'no advice yet'}
                  </div>
                </td>
                <td className={`${td} text-end font-mono whitespace-nowrap ${Number(f.headroom) < 0 ? 'text-rose-700 dark:text-rose-300' : ''}`}>{money(f.headroom, f.currency)}</td>
                <td className={`${td} whitespace-nowrap`}>
                  {f.startDate} → {f.expiryDate}
                </td>
                <td className={td}>
                  <ServerStatus value={f.status} />
                </td>
                <td className={td}>
                  {f.status === 'ACTIVE' && (
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        className={actionButton}
                        onClick={() =>
                          ask({
                            title: `Change ${f.code}`,
                            submitLabel: 'Save',
                            intro: 'A new limit or expiry needs a reason; the limit never goes below what is in use.',
                            fields: [
                              { key: 'limitAmount', label: `Limit (${f.currency})`, kind: 'amount', initial: f.limitAmount },
                              { key: 'expiryDate', label: 'Expiry date', kind: 'date', initial: f.expiryDate },
                              { key: 'reason', label: 'Reason', kind: 'area' }
                            ],
                            run: v => {
                              const change = { ...(v.limitAmount && Number(v.limitAmount) !== Number(f.limitAmount) ? { limitAmount: v.limitAmount } : {}), ...(v.expiryDate && v.expiryDate !== f.expiryDate ? { expiryDate: v.expiryDate } : {}), ...(v.reason ? { reason: v.reason } : {}) };
                              return send(() => api.updateFacility(f.id, change, scope), 'Facility changed');
                            }
                          })
                        }
                      >
                        Change
                      </button>
                      {(f.facilityType === 'SHORT_TERM_LOAN' || f.facilityType === 'REVOLVING') && (
                        <button
                          type="button"
                          className={actionButton}
                          onClick={() =>
                            ask({
                              title: `Bank advice for ${f.code}`,
                              submitLabel: 'Record',
                              intro: 'The amount drawn as the bank advised it. It is a record only, not a posting.',
                              fields: [
                                { key: 'asOfDate', label: 'As at', kind: 'date', required: true, initial: today() },
                                { key: 'amount', label: `Amount drawn (${f.currency})`, kind: 'amount', required: true },
                                { key: 'note', label: 'Note', kind: 'area' }
                              ],
                              run: v => send(() => api.recordUtilisation(f.id, { asOfDate: v.asOfDate!, amount: v.amount!, ...(v.note ? { note: v.note } : {}) }, scope), 'Utilisation recorded')
                            })
                          }
                        >
                          Utilisation
                        </button>
                      )}
                      <button type="button" className={actionButton} onClick={() => ask({ title: `Close ${f.code}`, submitLabel: 'Close facility', intro: 'Only a facility with no guarantee or LC open on it closes.', fields: [{ key: 'reason', label: 'Reason', kind: 'area', required: true }], run: v => send(() => api.closeFacility(f.id, v.reason!, scope), 'Facility closed') })}>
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

      {register('GUARANTEE', state.guarantees)}
      {register('LC', state.lettersOfCredit)}
      <div className="h-3" />

      {dialog === 'facility' && <FacilityDialog banks={state.banks} accounts={state.accounts.filter(a => (a.kind ?? 'BANK') === 'BANK' && a.status === 'ACTIVE')} onClose={() => setDialog(null)} onSubmit={draft => send(() => api.createFacility(draft, scope), 'Facility recorded')} />}
      {(dialog === 'GUARANTEE' || dialog === 'LC') && (
        <InstrumentDialog kind={dialog} facilities={lines(dialog)} suppliers={state.suppliers} customers={state.customers} onClose={() => setDialog(null)} onSubmit={draft => send(() => api.createInstrument(dialog, draft, scope), 'Draft saved')} />
      )}
      {asking && <FieldsDialog asking={asking} onClose={() => setAsking(null)} />}
    </div>
  );
};

const FieldsDialog: React.FC<{ asking: Asking; onClose: () => void }> = ({ asking, onClose }) => {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(asking.fields.map(f => [f.key, f.initial ?? ''])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title={asking.title}
      submitLabel={asking.submitLabel}
      isSubmitting={sending}
      maxWidth="md"
      onSubmit={async e => {
        e.preventDefault();
        const trimmed = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()]));
        const missing = Object.fromEntries(asking.fields.filter(f => f.required && !trimmed[f.key]).map(f => [f.key, `${f.label} is required.`]));
        setErrors(missing);
        if (Object.keys(missing).length) return;
        setSending(true);
        const ok = await asking.run(trimmed);
        setSending(false);
        if (ok) onClose();
      }}
    >
      <div className="space-y-3">
        {asking.intro && <p className="text-xs text-slate-600 dark:text-slate-300">{asking.intro}</p>}
        {asking.fields.map(f =>
          f.kind === 'area' ? (
            <TextAreaField key={f.key} label={f.label} required={f.required} hint={f.hint} error={errors[f.key]} value={values[f.key]} onChange={e => setValues(v => ({ ...v, [f.key]: e.target.value }))} />
          ) : (
            <TextField
              key={f.key}
              label={f.label}
              required={f.required}
              hint={f.hint}
              error={errors[f.key]}
              type={f.kind === 'date' ? 'date' : 'text'}
              inputMode={f.kind === 'amount' ? 'decimal' : undefined}
              value={values[f.key]}
              onChange={e => setValues(v => ({ ...v, [f.key]: e.target.value }))}
            />
          )
        )}
      </div>
    </FormModal>
  );
};

const FACILITY_TYPES: ApiFacilityType[] = ['GUARANTEE_LINE', 'LC_LINE', 'OVERDRAFT', 'SHORT_TERM_LOAN', 'REVOLVING'];

const FacilityDialog: React.FC<{ banks: Refs; accounts: ApiBankAccount[]; onClose: () => void; onSubmit: (draft: BankFacilityDraft) => Promise<boolean> }> = ({ banks, accounts, onClose, onSubmit }) => {
  const [d, setD] = useState({ code: '', name: '', bankId: banks[0]?.id ?? '', facilityType: 'GUARANTEE_LINE' as ApiFacilityType, bankReference: '', limitAmount: '', startDate: today(), expiryDate: '', ratePercent: '', marginPercent: '', collateral: '', bankAccountId: '' });
  const [sending, setSending] = useState(false);
  const set = (key: keyof typeof d) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setD(x => ({ ...x, [key]: e.target.value }));
  const overdraft = d.facilityType === 'OVERDRAFT';
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title="New bank facility"
      submitLabel="Record facility"
      isSubmitting={sending}
      maxWidth="lg"
      onSubmit={async e => {
        e.preventDefault();
        setSending(true);
        const ok = await onSubmit({
          code: d.code.trim(),
          name: d.name.trim(),
          bankId: d.bankId,
          facilityType: d.facilityType,
          limitAmount: d.limitAmount.trim(),
          startDate: d.startDate,
          expiryDate: d.expiryDate,
          ...(d.bankReference.trim() ? { bankReference: d.bankReference.trim() } : {}),
          ...(d.ratePercent.trim() ? { ratePercent: d.ratePercent.trim() } : {}),
          ...(d.marginPercent.trim() ? { marginPercent: d.marginPercent.trim() } : {}),
          ...(d.collateral.trim() ? { collateral: d.collateral.trim() } : {}),
          ...(overdraft && d.bankAccountId ? { bankAccountId: d.bankAccountId } : {})
        });
        setSending(false);
        if (ok) onClose();
      }}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <p className="sm:col-span-2 text-xs text-slate-600 dark:text-slate-300">What the bank has granted, in the company's currency. Recording it posts nothing (default D-188).</p>
        <TextField label="Code" required value={d.code} onChange={set('code')} />
        <TextField label="Name" required value={d.name} onChange={set('name')} />
        <SelectField label="Bank" required value={d.bankId} onChange={set('bankId')} options={banks.map(b => ({ value: b.id, label: `${b.code} · ${b.name}` }))} />
        <SelectField label="Type" required value={d.facilityType} onChange={set('facilityType')} options={FACILITY_TYPES.map(t => ({ value: t, label: FACILITY_LABEL[t] }))} />
        {overdraft && <SelectField label="Bank account" hint="Utilisation is the account's overdrawn balance" value={d.bankAccountId} onChange={set('bankAccountId')} placeholder="Choose an account" options={accounts.map(a => ({ value: a.id, label: `${a.code} · ${a.name}` }))} />}
        <TextField label="Limit (OMR)" required inputMode="decimal" value={d.limitAmount} onChange={set('limitAmount')} />
        <TextField label="Bank's reference" value={d.bankReference} onChange={set('bankReference')} />
        <TextField label="Start date" type="date" required value={d.startDate} onChange={set('startDate')} />
        <TextField label="Expiry date" type="date" required value={d.expiryDate} onChange={set('expiryDate')} />
        <TextField label="Rate or commission %" inputMode="decimal" value={d.ratePercent} onChange={set('ratePercent')} />
        <TextField label="Cash margin %" inputMode="decimal" value={d.marginPercent} onChange={set('marginPercent')} />
        <div className="sm:col-span-2">
          <TextAreaField label="Collateral" value={d.collateral} onChange={set('collateral')} />
        </div>
      </div>
    </FormModal>
  );
};

const InstrumentDialog: React.FC<{ kind: ApiInstrumentKind; facilities: ApiBankFacility[]; suppliers: Refs; customers: Refs; onClose: () => void; onSubmit: (draft: BankInstrumentDraft) => Promise<boolean> }> = ({ kind, facilities, suppliers, customers, onClose, onSubmit }) => {
  const lc = kind === 'LC';
  const [d, setD] = useState({ facilityId: facilities[0]?.id ?? '', guaranteeType: 'PERFORMANCE' as ApiGuaranteeType, beneficiary: '', customerId: '', supplierId: suppliers[0]?.id ?? '', amount: '', tolerancePercent: '', issueDate: today(), expiryDate: '', claimExpiryDate: '', latestShipmentDate: '', incoterm: '', port: '', purpose: '' });
  const [sending, setSending] = useState(false);
  const set = (key: keyof typeof d) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setD(x => ({ ...x, [key]: e.target.value }));
  const facility = facilities.find(f => f.id === d.facilityId);
  const opt = (key: keyof typeof d) => (d[key].trim() ? { [key]: d[key].trim() } : {});
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title={lc ? 'New letter of credit' : 'New bank guarantee'}
      submitLabel="Save draft"
      isSubmitting={sending}
      maxWidth="lg"
      onSubmit={async e => {
        e.preventDefault();
        setSending(true);
        const common = { facilityId: d.facilityId, amount: d.amount.trim(), issueDate: d.issueDate, expiryDate: d.expiryDate, ...opt('purpose') };
        const ok = await onSubmit(
          lc
            ? { ...common, supplierId: d.supplierId, ...opt('tolerancePercent'), ...opt('latestShipmentDate'), ...opt('incoterm'), ...opt('port') }
            : { ...common, guaranteeType: d.guaranteeType, ...opt('beneficiary'), ...(d.customerId ? { customerId: d.customerId } : {}), ...opt('claimExpiryDate') }
        );
        setSending(false);
        if (ok) onClose();
      }}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <p className="sm:col-span-2 text-xs text-slate-600 dark:text-slate-300">
          Saved as a draft and submitted for approval by someone else. {facility ? `Headroom on ${facility.code}: ${money(facility.headroom, facility.currency)}.` : ''}
        </p>
        <SelectField label={lc ? 'LC line' : 'Guarantee line'} required value={d.facilityId} onChange={set('facilityId')} options={facilities.map(f => ({ value: f.id, label: `${f.code} · ${f.bankName}` }))} />
        {lc ? (
          <SelectField label="Supplier (beneficiary)" required value={d.supplierId} onChange={set('supplierId')} options={suppliers.map(s => ({ value: s.id, label: `${s.code} · ${s.name}` }))} />
        ) : (
          <SelectField label="Guarantee type" required value={d.guaranteeType} onChange={set('guaranteeType')} options={GUARANTEE_TYPES.map(t => ({ value: t, label: words(t) }))} />
        )}
        {!lc && <TextField label="Beneficiary" required value={d.beneficiary} onChange={set('beneficiary')} />}
        {!lc && <SelectField label="Customer (if any)" value={d.customerId} onChange={set('customerId')} placeholder="None" options={customers.map(c => ({ value: c.id, label: `${c.code} · ${c.name}` }))} />}
        <TextField label="Amount (OMR)" required inputMode="decimal" value={d.amount} onChange={set('amount')} />
        {lc && <TextField label="Tolerance % (0 to 10)" inputMode="decimal" value={d.tolerancePercent} onChange={set('tolerancePercent')} />}
        <TextField label="Issue date" type="date" required value={d.issueDate} onChange={set('issueDate')} />
        <TextField label="Expiry date" type="date" required value={d.expiryDate} onChange={set('expiryDate')} />
        {!lc && <TextField label="Claim expiry date" type="date" hint="If claims run past the expiry" value={d.claimExpiryDate} onChange={set('claimExpiryDate')} />}
        {lc && <TextField label="Latest shipment date" type="date" value={d.latestShipmentDate} onChange={set('latestShipmentDate')} />}
        {lc && <TextField label="Incoterm" value={d.incoterm} onChange={set('incoterm')} />}
        {lc && <TextField label="Port" value={d.port} onChange={set('port')} />}
        <div className="sm:col-span-2">
          <TextAreaField label="Purpose" value={d.purpose} onChange={set('purpose')} />
        </div>
      </div>
    </FormModal>
  );
};
