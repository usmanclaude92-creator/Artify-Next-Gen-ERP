// 06.02 Customers on the AFE API (plan T-18b, defaults D-90 and D-91). One customer master for Sales and Finance; the credit
// limit and the hold are changed only by a credit.manage holder, with a reason, and the exposure is computed by the server.

import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { notify } from '@/src/components/common/Feedback';
import { FormModal } from '@/src/components/common/FormModal';
import { SelectField, TextAreaField, TextField } from '@/src/components/common/FormField';
import { actionButton, money, panel, primaryButton, td, th } from '@/src/modules/procurement/components/server/serverShared';
import type { ApiCustomer, ApiCustomerCredit, CustomerDraft } from '../../types/o2cApi';
import { ServerLoadState, useServer, useServerAction } from './serverHooks';

const AMOUNT = /^\d{1,15}(\.\d{1,3})?$/;

const CreateCustomerDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { act, busy } = useServerAction();
  const [form, setForm] = useState({ code: '', name: '', vatNumber: '', crNumber: '', country: 'Oman', currency: 'OMR', terms: '30', creditLimit: '' });
  const [errors, setErrors] = useState<string[]>([]);
  const set = (patch: Partial<typeof form>) => setForm(prev => ({ ...prev, ...patch }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found: string[] = [];
    if (!form.code.trim()) found.push('Enter a customer code.');
    if (!form.name.trim()) found.push('Enter the customer name.');
    if (!/^\d{1,3}$/.test(form.terms) || Number(form.terms) > 365) found.push('Payment terms are 0 to 365 days.');
    if (form.creditLimit && !AMOUNT.test(form.creditLimit)) found.push('Enter the credit limit as an amount, for example 25000.000.');
    setErrors(found);
    if (found.length > 0) return;
    const draft: CustomerDraft = {
      code: form.code.trim(),
      name: form.name.trim(),
      vatNumber: form.vatNumber.trim() || undefined,
      crNumber: form.crNumber.trim() || undefined,
      country: form.country.trim() || 'Oman',
      currency: form.currency === 'OMR' ? undefined : form.currency,
      paymentTermsDays: Number(form.terms),
      creditLimit: form.creditLimit || undefined
    };
    if (await act((api, s) => api.createCustomer(draft, s), `Customer ${draft.code} created`)) onClose();
  };

  return (
    <FormModal isOpen onClose={onClose} title="New customer" subtitle="Saved on the server. Credit limits are in OMR." onSubmit={submit} submitLabel="Create customer" isSubmitting={busy} maxWidth="xl">
      {errors.length > 0 && (
        <ul role="alert" className="px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 list-disc ps-6">
          {errors.map(m => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <TextField label="Code" required value={form.code} onChange={e => set({ code: e.target.value })} hint="For example CUS-0010" />
        <TextField label="Name" required value={form.name} onChange={e => set({ name: e.target.value })} />
        <TextField label="VAT number" value={form.vatNumber} onChange={e => set({ vatNumber: e.target.value })} hint="Unique in the company when given" />
        <TextField label="CR number" value={form.crNumber} onChange={e => set({ crNumber: e.target.value })} />
        <TextField label="Country" required value={form.country} onChange={e => set({ country: e.target.value })} />
        <SelectField
          label="Currency"
          value={form.currency}
          onChange={e => set({ currency: e.target.value })}
          options={[
            { value: 'OMR', label: 'OMR (base currency)' },
            { value: 'USD', label: 'USD' }
          ]}
          hint="A foreign currency needs its own receivables control account; receipts and credit notes stay OMR only (D-127)."
        />
        <TextField label="Payment terms (days)" required inputMode="numeric" value={form.terms} onChange={e => set({ terms: e.target.value })} />
        <TextField
          label="Credit limit (OMR)"
          inputMode="decimal"
          value={form.creditLimit}
          onChange={e => set({ creditLimit: e.target.value })}
          hint="Only a credit controller may set it; otherwise the customer starts at zero."
        />
      </div>
    </FormModal>
  );
};

const CreditDialog: React.FC<{ customer: ApiCustomer; onClose: () => void }> = ({ customer, onClose }) => {
  const { act, busy } = useServerAction();
  const [limit, setLimit] = useState(customer.creditLimit);
  const [hold, setHold] = useState(customer.creditHold);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  return (
    <FormModal
      isOpen
      onClose={onClose}
      title={`Credit of ${customer.code}`}
      subtitle="Needs the credit.manage permission; every change is audited with the reason."
      submitLabel="Save credit"
      isSubmitting={busy}
      maxWidth="md"
      onSubmit={async e => {
        e.preventDefault();
        if (!AMOUNT.test(limit)) return setError('Enter the credit limit as an amount, for example 25000.000.');
        if (reason.trim().length < 3) return setError('Give a reason of at least 3 characters.');
        setError('');
        if (await act((api, s) => api.changeCredit(customer.id, { creditLimit: limit, creditHold: hold, reason: reason.trim() }, s), `Credit of ${customer.code} saved`)) onClose();
      }}
    >
      {error && (
        <p role="alert" className="px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300">
          {error}
        </p>
      )}
      <TextField label="Credit limit (OMR)" required inputMode="decimal" value={limit} onChange={e => setLimit(e.target.value)} />
      <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
        <input type="checkbox" className="w-4 h-4 accent-indigo-600" checked={hold} onChange={e => setHold(e.target.checked)} />
        Credit hold (no new orders are released and no deliveries post)
      </label>
      <TextAreaField label="Reason" required value={reason} onChange={e => setReason(e.target.value)} rows={2} />
    </FormModal>
  );
};

export const ServerCustomersView: React.FC = () => {
  const { data, status, run } = useServer();
  const [creating, setCreating] = useState(false);
  const [crediting, setCrediting] = useState<ApiCustomer | null>(null);
  const [credit, setCredit] = useState<ApiCustomerCredit | null>(null);
  const [creditFor, setCreditFor] = useState<string | null>(null);

  const showCredit = async (customer: ApiCustomer) => {
    setCreditFor(customer.id);
    setCredit(null);
    let answer: ApiCustomerCredit | null = null;
    const result = await run(async (api, s) => {
      answer = await api.loadCredit(customer.id, s);
    });
    if (result.ok === false) {
      notify(result.errors.join(' '), 'error');
      setCreditFor(null);
      return;
    }
    setCredit(answer);
  };

  return (
    <div className="space-y-4">
      <ServerLoadState />
      <div className={panel}>
        <div className="px-4 py-3 flex items-center justify-between border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Customers</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">One customer master for Sales and Finance, from the server. Credit exposure is computed there from open invoices and uninvoiced orders.</p>
          </div>
          <button type="button" className={primaryButton} disabled={status !== 'ready'} onClick={() => setCreating(true)}>
            <Plus className="w-3.5 h-3.5 inline me-1" />
            New customer
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px]">
            <thead className="bg-slate-50 dark:bg-slate-800/60">
              <tr>
                <th className={th}>Code</th>
                <th className={th}>Name</th>
                <th className={th}>VAT number</th>
                <th className={th}>Currency</th>
                <th className={th}>Terms</th>
                <th className={`${th} text-end`}>Credit limit (OMR)</th>
                <th className={th}>Credit</th>
                <th className={th}>Status</th>
                <th className={th}>Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.customers.length === 0 && status === 'ready' && (
                <tr>
                  <td className={td} colSpan={9}>
                    No customers yet.
                  </td>
                </tr>
              )}
              {data.customers.map(c => (
                <tr key={c.id}>
                  <td className={`${td} font-mono font-semibold`}>{c.code}</td>
                  <td className={td} dir="auto">
                    {c.name}
                  </td>
                  <td className={td}>{c.vatNumber ?? '—'}</td>
                  <td className={`${td} font-mono`}>{c.currency}</td>
                  <td className={td}>{c.paymentTermsDays} days</td>
                  <td className={`${td} text-end font-mono`}>{money(c.creditLimit, 'OMR')}</td>
                  <td className={td}>
                    {c.creditHold ? (
                      <span className="text-amber-800 dark:text-amber-300 font-semibold" title={c.creditHoldReason ?? undefined}>
                        On hold
                      </span>
                    ) : (
                      'Open'
                    )}
                  </td>
                  <td className={td}>{c.status}</td>
                  <td className={td}>
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" className={actionButton} onClick={() => void showCredit(c)}>
                        Exposure
                      </button>
                      <button type="button" className={actionButton} onClick={() => setCrediting(c)}>
                        Change credit
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {creditFor && (
        <div className={`${panel} p-4 text-xs space-y-1`} aria-live="polite">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Credit exposure · {data.customers.find(c => c.id === creditFor)?.code}</h3>
          {credit ? (
            <dl className="grid grid-cols-2 md:grid-cols-6 gap-2 text-slate-700 dark:text-slate-200">
              {(
                [
                  ['Limit', credit.creditLimit],
                  ['Open invoices', credit.openItems],
                  ['Uninvoiced orders', credit.openOrders],
                  ['Exposure', credit.exposure],
                  ['Available', credit.available]
                ] as const
              ).map(([label, value]) => (
                <div key={label}>
                  <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
                  <dd className="font-mono font-semibold">{money(value, credit.currency)}</dd>
                </div>
              ))}
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Hold</dt>
                <dd className="font-semibold">{credit.creditHold ? `Yes: ${credit.creditHoldReason ?? ''}` : 'No'}</dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Oldest overdue</dt>
                <dd className={`font-semibold ${credit.overdueHold ? 'text-rose-700 dark:text-rose-300' : ''}`}>
                  {credit.oldestOverdueDays > 0 ? `${credit.oldestOverdueDays} days${credit.overdueHold ? ': new orders go on credit hold' : ''}` : 'None'}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="text-slate-500 dark:text-slate-400">Loading…</p>
          )}
        </div>
      )}

      {creating && <CreateCustomerDialog onClose={() => setCreating(false)} />}
      {crediting && <CreditDialog customer={crediting} onClose={() => setCrediting(null)} />}
    </div>
  );
};
