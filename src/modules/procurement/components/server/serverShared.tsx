// Shared pieces of the procure-to-pay and order-to-cash screens that run against the AFE API (plans T-17b, T-18b).
// The server decides every rule (permissions, segregation of duties, matching, posting); these screens only send what the
// user typed and show the server's answer or its reasons for refusing.

import React, { useState } from 'react';
import { FormModal } from '@/src/components/common/FormModal';
import { TextAreaField } from '@/src/components/common/FormField';
import { formatMoney } from '@/src/utils/money';

/** Amounts arrive as exact decimal strings; they become numbers only here, to display them. */
export const money = (value: string | null | undefined, currency = 'OMR') => formatMoney(value === null || value === undefined ? 0 : Number(value), currency);
export const qty = (value: string) => Number(value).toLocaleString('en-GB', { maximumFractionDigits: 3 });

const TONE: Record<string, string> = {
  DRAFT: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  SUBMITTED: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30',
  PENDING: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30',
  EXCEPTION: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30',
  APPROVED: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/30',
  CONVERTED: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30',
  RELEASED: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/10 dark:text-indigo-300 dark:border-indigo-500/30',
  ON_CREDIT_HOLD: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30',
  OPENED: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/10 dark:text-indigo-300 dark:border-indigo-500/30',
  CLAIMED: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30',
  ISSUED: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/10 dark:text-indigo-300 dark:border-indigo-500/30',
  POSTED: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30',
  MATCHED: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30',
  WITHIN_TOLERANCE: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30',
  OPEN: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/10 dark:text-indigo-300 dark:border-indigo-500/30',
  CLOSED: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  REVERSED: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30',
  CANCELLED: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30',
  REJECTED: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30'
};

/**
 * T-17f: the base-currency equivalent the server fixed for a document in a foreign currency (its rate and base amount). Nothing
 * is shown for a document in the base currency, whose rate is 1.
 */
export const FxNote: React.FC<{ rate?: string | null; base?: string | null; baseCurrency?: string; label?: string }> = ({ rate, base, baseCurrency = 'OMR', label }) =>
  rate && Number(rate) !== 1 && base !== undefined && base !== null ? (
    <span className="block text-[11px] font-normal text-slate-500 dark:text-slate-400">
      {label ? `${label} ` : '≈ '}
      {money(base, baseCurrency)} at {Number(rate).toFixed(Math.max(4, (rate.split('.')[1] ?? '').replace(/0+$/, '').length))}
    </span>
  ) : null;

export const ServerStatus: React.FC<{ value: string }> = ({ value }) => (
  <span className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-bold ${TONE[value] ?? TONE.DRAFT}`}>{value.replace(/_/g, ' ')}</span>
);

export const actionButton =
  'px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed';
export const primaryButton = 'px-3.5 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50 disabled:cursor-not-allowed';
export const panel = 'bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xs';
export const th = 'px-3 py-2 text-start text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400';
export const td = 'px-3 py-2 text-xs text-slate-700 dark:text-slate-200 align-top';
export const inputClass =
  'w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100';

/** Asks for the reason or note a server action needs (reject, cancel, reverse, hold, override). */
export const ReasonDialog: React.FC<{
  title: string;
  label: string;
  /** The server needs at least 3 characters for a reason; a note may be left empty. */
  required: boolean;
  submitLabel: string;
  onClose: () => void;
  onSubmit: (text: string) => Promise<boolean>;
}> = ({ title, label, required, submitLabel, onClose, onSubmit }) => {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title={title}
      submitLabel={submitLabel}
      isSubmitting={sending}
      maxWidth="md"
      onSubmit={async e => {
        e.preventDefault();
        if (required && text.trim().length < 3) {
          setError('Give a reason of at least 3 characters.');
          return;
        }
        setSending(true);
        const ok = await onSubmit(text.trim());
        setSending(false);
        if (ok) onClose();
      }}
    >
      <TextAreaField label={label} required={required} value={text} error={error} onChange={e => setText(e.target.value)} />
    </FormModal>
  );
};

/** Today's date (UTC) as the API's ISO date. */
export const today = () => new Date().toISOString().slice(0, 10);
