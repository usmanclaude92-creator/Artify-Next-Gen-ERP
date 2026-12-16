// CRM on the AFE API (plan T-18g, defaults D-120 to D-123): 06.01 leads, 06.03 opportunities and the pipeline, 06.04 activities.
// No ledger effect. A lead keeps only the minimal fields of D-120, and its contact details stay out of the audit log (D-122). A
// record is changed by the person who created it or by a sales manager (D-123), and nothing is deleted: a lead is disqualified, an
// opportunity lost. The server decides every rule; these screens only show its answers.

import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { FormModal } from '@/src/components/common/FormModal';
import { SelectField, TextAreaField, TextField } from '@/src/components/common/FormField';
import { actionButton, money, panel, primaryButton, ReasonDialog, td, th, today } from '@/src/modules/procurement/components/server/serverShared';
import type { ActivityDraft, ApiActivityType, ApiLead, ApiOpportunity, ApiOpportunityStage, LeadDraft, OpportunityDraft } from '../../types/o2cApi';
import { ServerLoadState, useServer, useServerAction } from './serverHooks';

const OPEN_STAGES: ApiOpportunityStage[] = ['PROSPECTING', 'PROPOSAL', 'NEGOTIATION'];
const STAGE_LABEL: Record<ApiOpportunityStage, string> = { PROSPECTING: 'Prospecting', PROPOSAL: 'Proposal', NEGOTIATION: 'Negotiation', WON: 'Won', LOST: 'Lost' };
const TONE: Record<string, string> = {
  NEW: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  QUALIFIED: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/30',
  CONVERTED: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30',
  DISQUALIFIED: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30',
  PROSPECTING: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  PROPOSAL: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/10 dark:text-indigo-300 dark:border-indigo-500/30',
  NEGOTIATION: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30',
  WON: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30',
  LOST: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30',
  OVERDUE: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30',
  OPEN: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/10 dark:text-indigo-300 dark:border-indigo-500/30',
  DONE: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30'
};
const Pill: React.FC<{ value: string; label?: string }> = ({ value, label }) => (
  <span className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-bold ${TONE[value] ?? TONE.NEW}`}>{label ?? value.charAt(0) + value.slice(1).toLowerCase()}</span>
);

const Header: React.FC<{ title: string; text: string; action?: React.ReactNode }> = ({ title, text, action }) => (
  <div className="flex flex-wrap items-start justify-between gap-3">
    <div>
      <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">{title}</h2>
      <p className="text-xs text-slate-500 dark:text-slate-400 max-w-3xl">{text}</p>
    </div>
    {action}
  </div>
);

const Empty: React.FC<{ text: string; cols: number }> = ({ text, cols }) => (
  <tr>
    <td colSpan={cols} className="px-3 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
      {text}
    </td>
  </tr>
);

const customerOptions = (customers: { id: string; code: string; name: string }[]) => customers.map(c => ({ value: c.id, label: `${c.code} · ${c.name}` }));

// ---------- 06.01 leads ----------

const NewLeadDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { act, busy } = useServerAction();
  const [draft, setDraft] = useState<LeadDraft>({ organisation: '', contactName: '', contactEmail: '', contactPhone: '', source: '', estimatedValue: '', notes: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (key: keyof LeadDraft) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft(d => ({ ...d, [key]: e.target.value }));
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title="New lead"
      subtitle="Minimal fields only (default D-120). The contact's name, e-mail and phone are not copied into the audit log (D-122)."
      submitLabel="Record lead"
      isSubmitting={busy}
      onSubmit={async e => {
        e.preventDefault();
        const errs: Record<string, string> = {};
        if (!draft.organisation.trim()) errs.organisation = 'Organisation is required.';
        if (!draft.contactName.trim()) errs.contactName = 'Contact name is required.';
        setErrors(errs);
        if (Object.keys(errs).length) return;
        const body: LeadDraft = { organisation: draft.organisation.trim(), contactName: draft.contactName.trim() };
        for (const k of ['contactEmail', 'contactPhone', 'source', 'estimatedValue', 'notes'] as const) if (draft[k]?.trim()) body[k] = draft[k]!.trim();
        if (await act((api, s) => api.createLead(body, s), 'Lead recorded')) onClose();
      }}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <TextField label="Organisation" required value={draft.organisation} error={errors.organisation} onChange={set('organisation')} />
        <TextField label="Contact name" required value={draft.contactName} error={errors.contactName} onChange={set('contactName')} />
        <TextField label="Contact e-mail" type="email" value={draft.contactEmail} onChange={set('contactEmail')} />
        <TextField label="Contact phone" value={draft.contactPhone} onChange={set('contactPhone')} />
        <TextField label="Source" placeholder="Trade fair, referral, website…" value={draft.source} onChange={set('source')} />
        <TextField label="Estimated value (OMR)" inputMode="decimal" value={draft.estimatedValue} onChange={set('estimatedValue')} />
      </div>
      <TextAreaField label="Notes" value={draft.notes} onChange={set('notes')} />
    </FormModal>
  );
};

const ConvertLeadDialog: React.FC<{ lead: ApiLead; onClose: () => void }> = ({ lead, onClose }) => {
  const { data } = useServer();
  const { act, busy } = useServerAction();
  const [customerId, setCustomerId] = useState('');
  const [probability, setProbability] = useState('20');
  const [closeDate, setCloseDate] = useState('');
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title={`Convert ${lead.number} into an opportunity`}
      subtitle={`${lead.organisation} · estimated ${money(lead.estimatedValue)}. Without a customer the opportunity is kept for the prospect; it can be won only once the customer is in the master.`}
      submitLabel="Create opportunity"
      isSubmitting={busy}
      maxWidth="md"
      onSubmit={async e => {
        e.preventDefault();
        const draft: Partial<OpportunityDraft> = { probability: Number(probability) || 0 };
        if (customerId) draft.customerId = customerId;
        if (closeDate) draft.expectedCloseDate = closeDate;
        if (await act((api, s) => api.convertLead(lead.id, draft, s), `${lead.number} converted`)) onClose();
      }}
    >
      <SelectField label="Customer (optional)" placeholder="Keep as a prospect" options={customerOptions(data.customers)} value={customerId} onChange={e => setCustomerId(e.target.value)} />
      <div className="grid grid-cols-2 gap-3">
        <TextField label="Probability (%)" type="number" min={0} max={100} value={probability} onChange={e => setProbability(e.target.value)} />
        <TextField label="Expected close" type="date" value={closeDate} onChange={e => setCloseDate(e.target.value)} />
      </div>
    </FormModal>
  );
};

export const ServerLeadsView: React.FC = () => {
  const { data } = useServer();
  const { act, busy } = useServerAction();
  const [creating, setCreating] = useState(false);
  const [converting, setConverting] = useState<ApiLead | null>(null);
  const [disqualifying, setDisqualifying] = useState<ApiLead | null>(null);
  const opportunityNumber = (id: string | null) => data.opportunities.find(o => o.id === id)?.number ?? '';
  return (
    <div className="space-y-4">
      <ServerLoadState />
      <Header
        title="Leads (server)"
        text="New → qualified → converted into one opportunity, or disqualified with a reason. Nothing is deleted. Lead scoring is not on the server."
        action={
          <button type="button" className={`${primaryButton} inline-flex items-center gap-1.5`} onClick={() => setCreating(true)}>
            <Plus className="w-3.5 h-3.5" aria-hidden="true" /> New lead
          </button>
        }
      />
      <div className={`${panel} overflow-x-auto`}>
        <table className="w-full min-w-[760px]">
          <thead>
            <tr>
              <th className={th}>Lead</th>
              <th className={th}>Organisation</th>
              <th className={th}>Contact</th>
              <th className={th}>Source</th>
              <th className={`${th} text-end`}>Estimated</th>
              <th className={th}>Status</th>
              <th className={th}>Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.leads.length === 0 && <Empty cols={7} text="No leads yet." />}
            {data.leads.map(l => (
              <tr key={l.id}>
                <td className={`${td} font-semibold`}>
                  {l.number}
                  <span className="block text-[11px] font-normal text-slate-500 dark:text-slate-400">{l.createdByLabel}</span>
                </td>
                <td className={td} dir="auto">
                  {l.organisation}
                </td>
                <td className={td}>
                  <span dir="auto">{l.contactName}</span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">{[l.contactEmail, l.contactPhone].filter(Boolean).join(' · ')}</span>
                </td>
                <td className={td}>{l.source || '—'}</td>
                <td className={`${td} text-end tabular-nums`}>{money(l.estimatedValue)}</td>
                <td className={td}>
                  <Pill value={l.status} />
                  {l.status === 'CONVERTED' && <span className="block text-[11px] text-slate-500 dark:text-slate-400">→ {opportunityNumber(l.opportunityId)}</span>}
                  {l.disqualifyReason && <span className="block text-[11px] text-slate-500 dark:text-slate-400">{l.disqualifyReason}</span>}
                </td>
                <td className={td}>
                  <div className="flex flex-wrap gap-1.5">
                    {l.status === 'NEW' && (
                      <button type="button" disabled={busy} className={actionButton} onClick={() => void act((api, s) => api.qualifyLead(l.id, s), `${l.number} qualified`)}>
                        Qualify
                      </button>
                    )}
                    {l.status === 'QUALIFIED' && (
                      <button type="button" disabled={busy} className={actionButton} onClick={() => setConverting(l)}>
                        Convert
                      </button>
                    )}
                    {(l.status === 'NEW' || l.status === 'QUALIFIED') && (
                      <button type="button" disabled={busy} className={actionButton} onClick={() => setDisqualifying(l)}>
                        Disqualify
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {creating && <NewLeadDialog onClose={() => setCreating(false)} />}
      {converting && <ConvertLeadDialog lead={converting} onClose={() => setConverting(null)} />}
      {disqualifying && (
        <ReasonDialog
          title={`Disqualify ${disqualifying.number}`}
          label="Why is the lead disqualified? It is kept, not deleted."
          required
          submitLabel="Disqualify lead"
          onClose={() => setDisqualifying(null)}
          onSubmit={text => act((api, s) => api.disqualifyLead(disqualifying.id, text, s), `${disqualifying.number} disqualified`)}
        />
      )}
    </div>
  );
};

// ---------- 06.03 opportunities and pipeline ----------

const NewOpportunityDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { data } = useServer();
  const { act, busy } = useServerAction();
  const [title, setTitle] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [prospectName, setProspectName] = useState('');
  const [amount, setAmount] = useState('');
  const [probability, setProbability] = useState('10');
  const [closeDate, setCloseDate] = useState('');
  const [error, setError] = useState('');
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title="New opportunity"
      subtitle="For a customer of the master, or for a named prospect. It is won only for a customer."
      submitLabel="Open opportunity"
      isSubmitting={busy}
      onSubmit={async e => {
        e.preventDefault();
        if (!title.trim() || (!customerId && !prospectName.trim())) {
          setError('Give a title and choose a customer or name the prospect.');
          return;
        }
        const draft: OpportunityDraft = { title: title.trim(), probability: Number(probability) || 0 };
        if (customerId) draft.customerId = customerId;
        else draft.prospectName = prospectName.trim();
        if (amount.trim()) draft.amount = amount.trim();
        if (closeDate) draft.expectedCloseDate = closeDate;
        if (await act((api, s) => api.createOpportunity(draft, s), 'Opportunity opened')) onClose();
      }}
    >
      <TextField label="Title" required value={title} error={error} onChange={e => setTitle(e.target.value)} />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <SelectField label="Customer" placeholder="No customer yet (prospect)" options={customerOptions(data.customers)} value={customerId} onChange={e => setCustomerId(e.target.value)} />
        <TextField label="Prospect name" disabled={!!customerId} value={customerId ? '' : prospectName} onChange={e => setProspectName(e.target.value)} />
        <TextField label="Amount (OMR)" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
        <TextField label="Probability (%)" type="number" min={0} max={100} value={probability} onChange={e => setProbability(e.target.value)} />
        <TextField label="Expected close" type="date" value={closeDate} onChange={e => setCloseDate(e.target.value)} />
      </div>
    </FormModal>
  );
};

const WinDialog: React.FC<{ opportunity: ApiOpportunity; onClose: () => void }> = ({ opportunity, onClose }) => {
  const { data } = useServer();
  const { act, busy } = useServerAction();
  const [customerId, setCustomerId] = useState(opportunity.customerId ?? '');
  const [quotationId, setQuotationId] = useState(opportunity.quotationId ?? '');
  const quotations = data.quotations.filter(q => q.customerId === customerId && q.status !== 'CANCELLED');
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title={`Mark ${opportunity.number} as won`}
      subtitle="A won opportunity needs a customer of the master. It is then closed and kept as it is."
      submitLabel="Mark as won"
      isSubmitting={busy}
      maxWidth="md"
      onSubmit={async e => {
        e.preventDefault();
        const change: { customerId?: string; quotationId?: string } = {};
        if (customerId && customerId !== opportunity.customerId) change.customerId = customerId;
        if (quotationId && quotationId !== opportunity.quotationId) change.quotationId = quotationId;
        if (await act((api, s) => api.winOpportunity(opportunity.id, change, s), `${opportunity.number} won`)) onClose();
      }}
    >
      <SelectField label="Customer" required placeholder="Choose the customer" options={customerOptions(data.customers)} value={customerId} onChange={e => { setCustomerId(e.target.value); setQuotationId(''); }} />
      <SelectField label="Quotation (optional)" placeholder="None" options={quotations.map(q => ({ value: q.id, label: `${q.number} · ${money(q.grossTotal)} · ${q.status.toLowerCase()}` }))} value={quotationId} onChange={e => setQuotationId(e.target.value)} />
    </FormModal>
  );
};

export const ServerOpportunitiesView: React.FC = () => {
  const { data } = useServer();
  const { act, busy } = useServerAction();
  const [creating, setCreating] = useState(false);
  const [winning, setWinning] = useState<ApiOpportunity | null>(null);
  const [losing, setLosing] = useState<ApiOpportunity | null>(null);
  const stages = data.pipeline?.stages ?? [];
  return (
    <div className="space-y-4">
      <ServerLoadState />
      <Header
        title="Opportunities and pipeline (server)"
        text="Open stages move freely; won (for a customer of the master) and lost (with a reason) close the opportunity for good. The weighted amount is amount × probability, computed by the server on request."
        action={
          <button type="button" className={`${primaryButton} inline-flex items-center gap-1.5`} onClick={() => setCreating(true)}>
            <Plus className="w-3.5 h-3.5" aria-hidden="true" /> New opportunity
          </button>
        }
      />
      <section aria-label="Pipeline by stage" className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {stages.map(s => (
          <div key={s.stage} className={`${panel} p-3`}>
            <div className="flex items-center justify-between">
              <Pill value={s.stage} label={STAGE_LABEL[s.stage]} />
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200">{s.count}</span>
            </div>
            <p className="mt-2 text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">{money(s.amount, data.pipeline?.currency)}</p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">Weighted {money(s.weighted, data.pipeline?.currency)}</p>
          </div>
        ))}
      </section>
      <div className={`${panel} overflow-x-auto`}>
        <table className="w-full min-w-[820px]">
          <thead>
            <tr>
              <th className={th}>Opportunity</th>
              <th className={th}>Customer or prospect</th>
              <th className={`${th} text-end`}>Amount</th>
              <th className={`${th} text-end`}>Probability</th>
              <th className={th}>Expected close</th>
              <th className={th}>Stage</th>
              <th className={th}>Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.opportunities.length === 0 && <Empty cols={7} text="No opportunities yet." />}
            {data.opportunities.map(o => {
              const open = OPEN_STAGES.includes(o.stage);
              return (
                <tr key={o.id}>
                  <td className={`${td} font-semibold`}>
                    {o.number}
                    <span className="block font-normal" dir="auto">
                      {o.title}
                    </span>
                    {o.leadNumber && <span className="block text-[11px] font-normal text-slate-500 dark:text-slate-400">from {o.leadNumber}</span>}
                  </td>
                  <td className={td} dir="auto">
                    {o.customerName ?? <span className="italic">{o.prospectName} (prospect)</span>}
                    {o.quotationNumber && <span className="block text-[11px] text-slate-500 dark:text-slate-400">{o.quotationNumber}</span>}
                  </td>
                  <td className={`${td} text-end tabular-nums`}>{money(o.amount, o.currency)}</td>
                  <td className={`${td} text-end tabular-nums`}>{o.probability}%</td>
                  <td className={td}>{o.closedOn ? `Closed ${o.closedOn}` : (o.expectedCloseDate ?? '—')}</td>
                  <td className={td}>
                    {open ? (
                      <select
                        aria-label={`Stage of ${o.number}`}
                        disabled={busy}
                        className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100"
                        value={o.stage}
                        onChange={e => void act((api, s) => api.updateOpportunity(o.id, { stage: e.target.value as ApiOpportunityStage }, s), `${o.number} moved to ${STAGE_LABEL[e.target.value as ApiOpportunityStage]}`)}
                      >
                        {OPEN_STAGES.map(s => (
                          <option key={s} value={s}>
                            {STAGE_LABEL[s]}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <>
                        <Pill value={o.stage} label={STAGE_LABEL[o.stage]} />
                        {o.lostReason && <span className="block text-[11px] text-slate-500 dark:text-slate-400">{o.lostReason}</span>}
                      </>
                    )}
                  </td>
                  <td className={td}>
                    {open && (
                      <div className="flex flex-wrap gap-1.5">
                        <button type="button" disabled={busy} className={actionButton} onClick={() => setWinning(o)}>
                          Won
                        </button>
                        <button type="button" disabled={busy} className={actionButton} onClick={() => setLosing(o)}>
                          Lost
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {creating && <NewOpportunityDialog onClose={() => setCreating(false)} />}
      {winning && <WinDialog opportunity={winning} onClose={() => setWinning(null)} />}
      {losing && (
        <ReasonDialog
          title={`Mark ${losing.number} as lost`}
          label="Why was it lost (price, timing, competitor…)?"
          required
          submitLabel="Mark as lost"
          onClose={() => setLosing(null)}
          onSubmit={text => act((api, s) => api.loseOpportunity(losing.id, text, s), `${losing.number} lost`)}
        />
      )}
    </div>
  );
};

// ---------- 06.04 activities ----------

const ACTIVITY_TYPES: { value: ApiActivityType; label: string }[] = [
  { value: 'CALL', label: 'Call' },
  { value: 'MEETING', label: 'Meeting' },
  { value: 'EMAIL', label: 'E-mail' },
  { value: 'TASK', label: 'Task' }
];

const NewActivityDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { data } = useServer();
  const { act, busy } = useServerAction();
  const [type, setType] = useState<ApiActivityType>('CALL');
  const [subject, setSubject] = useState('');
  const [dueDate, setDueDate] = useState(today());
  const [about, setAbout] = useState('');
  const [error, setError] = useState('');
  const options = [
    ...data.leads.filter(l => l.status === 'NEW' || l.status === 'QUALIFIED').map(l => ({ value: `lead:${l.id}`, label: `Lead ${l.number} · ${l.organisation}` })),
    ...data.opportunities.filter(o => OPEN_STAGES.includes(o.stage)).map(o => ({ value: `opp:${o.id}`, label: `Opportunity ${o.number} · ${o.title}` })),
    ...data.customers.map(c => ({ value: `cus:${c.id}`, label: `Customer ${c.code} · ${c.name}` }))
  ];
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title="New activity"
      subtitle="A call, meeting, e-mail or task about a lead, an opportunity or a customer. Once completed it is kept as it was."
      submitLabel="Plan activity"
      isSubmitting={busy}
      maxWidth="md"
      onSubmit={async e => {
        e.preventDefault();
        if (!subject.trim() || !about) {
          setError('Give a subject and choose what the activity is about.');
          return;
        }
        const [kind, ref] = about.split(':') as [string, string];
        const draft: ActivityDraft = { activityType: type, subject: subject.trim(), dueDate };
        if (kind === 'lead') draft.leadId = ref;
        if (kind === 'opp') draft.opportunityId = ref;
        if (kind === 'cus') draft.customerId = ref;
        if (await act((api, s) => api.createActivity(draft, s), 'Activity planned')) onClose();
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <SelectField label="Type" options={ACTIVITY_TYPES} value={type} onChange={e => setType(e.target.value as ApiActivityType)} />
        <TextField label="Due" type="date" required value={dueDate} onChange={e => setDueDate(e.target.value)} />
      </div>
      <TextField label="Subject" required value={subject} error={error} onChange={e => setSubject(e.target.value)} />
      <SelectField label="About" required placeholder="Choose a lead, opportunity or customer" options={options} value={about} onChange={e => setAbout(e.target.value)} />
    </FormModal>
  );
};

export const ServerActivitiesView: React.FC = () => {
  const { data } = useServer();
  const { act } = useServerAction();
  const [creating, setCreating] = useState(false);
  const [openOnly, setOpenOnly] = useState(true);
  const [completing, setCompleting] = useState<string | null>(null);
  const rows = data.activities.filter(a => !openOnly || !a.completedOn);
  const typeLabel = (t: ApiActivityType) => ACTIVITY_TYPES.find(x => x.value === t)?.label ?? t;
  const subjectOf = (id: string) => data.activities.find(a => a.id === id)?.subject ?? '';
  return (
    <div className="space-y-4">
      <ServerLoadState />
      <Header
        title="Activities (server)"
        text="Calls, meetings, e-mails and tasks by due date. Overdue open activities are marked. A completed activity keeps its outcome and is not changed afterwards."
        action={
          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-200">
              <input type="checkbox" checked={openOnly} onChange={e => setOpenOnly(e.target.checked)} /> Open only
            </label>
            <button type="button" className={`${primaryButton} inline-flex items-center gap-1.5`} onClick={() => setCreating(true)}>
              <Plus className="w-3.5 h-3.5" aria-hidden="true" /> New activity
            </button>
          </div>
        }
      />
      <div className={`${panel} overflow-x-auto`}>
        <table className="w-full min-w-[720px]">
          <thead>
            <tr>
              <th className={th}>Due</th>
              <th className={th}>Type</th>
              <th className={th}>Subject</th>
              <th className={th}>About</th>
              <th className={th}>Status</th>
              <th className={th}>Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.length === 0 && <Empty cols={6} text={openOnly ? 'No open activities.' : 'No activities yet.'} />}
            {rows.map(a => (
              <tr key={a.id}>
                <td className={`${td} tabular-nums`}>{a.dueDate}</td>
                <td className={td}>{typeLabel(a.activityType)}</td>
                <td className={td} dir="auto">
                  {a.subject}
                  {a.outcome && <span className="block text-[11px] text-slate-500 dark:text-slate-400">{a.outcome}</span>}
                </td>
                <td className={td} dir="auto">
                  {[a.leadNumber && `Lead ${a.leadNumber}`, a.opportunityNumber && `Opportunity ${a.opportunityNumber}`, a.customerName].filter(Boolean).join(' · ')}
                </td>
                <td className={td}>{a.completedOn ? <Pill value="DONE" label={`Done ${a.completedOn}`} /> : a.overdue ? <Pill value="OVERDUE" label="Overdue" /> : <Pill value="OPEN" label="Open" />}</td>
                <td className={td}>
                  {!a.completedOn && (
                    <button type="button" className={actionButton} onClick={() => setCompleting(a.id)}>
                      Complete
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {creating && <NewActivityDialog onClose={() => setCreating(false)} />}
      {completing && (
        <ReasonDialog
          title={`Complete “${subjectOf(completing)}”`}
          label="Outcome (optional)"
          required={false}
          submitLabel="Mark complete"
          onClose={() => setCompleting(null)}
          onSubmit={text => act((api, s) => api.completeActivity(completing, text, s), 'Activity completed')}
        />
      )}
    </div>
  );
};
