// Customer receipts and AR aging on the AFE API (plan T-18c, defaults D-101 to D-105). A receipt is entered as a draft, posted by
// another person (Dr bank or cash, Cr AR control; numbered then) and allocated to the customer's open invoices, oldest first or by
// hand; allocation posts nothing and what is not allocated stays a credit on the customer. Reversing a receipt releases its
// allocations. Used by Sales 06.07 and Finance Accounts Receivable; the actions come from the caller.

import React, { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { FormModal } from '@/src/components/common/FormModal';
import { SelectField, TextField } from '@/src/components/common/FormField';
import { actionButton, inputClass, money, panel, primaryButton, ReasonDialog, ServerStatus, td, th, today } from '@/src/modules/procurement/components/server/serverShared';
import type { O2CApi } from '../../services/salesRepository';
import type { ApiAgingBuckets, ApiCustomerReceipt, ApiReceivablesAging, O2CSnapshot } from '../../types/o2cApi';

/** Runs one server action and reports it; resolves true when the server accepted it. */
export type ReceiptAct = (action: (api: O2CApi, scope: { companyId?: string }) => Promise<unknown>, done: string) => Promise<boolean>;

const MONEY = /^\d+(\.\d{1,3})?$/;
const BUCKETS: [keyof ApiAgingBuckets, string][] = [
  ['CURRENT', 'Not yet due'],
  ['DAYS_1_30', '1–30 days'],
  ['DAYS_31_60', '31–60 days'],
  ['DAYS_61_90', '61–90 days'],
  ['OVER_90', 'Over 90 days']
];

const receiptLabel = (r: ApiCustomerReceipt) => r.number ?? `Draft receipt (${r.customerName})`;

const NewReceiptDialog: React.FC<{ data: O2CSnapshot; act: ReceiptAct; busy: boolean; onClose: () => void }> = ({ data, act, busy, onClose }) => {
  const customers = data.customers.filter(c => c.status === 'ACTIVE');
  const banks = data.accounts.filter(a => a.accountClass === 'ASSET' && a.isPostable && a.isActive);
  const [customerId, setCustomerId] = useState(customers[0]?.id ?? '');
  const [bankAccountCode, setBank] = useState(banks.find(a => a.code === '1011')?.code ?? banks[0]?.code ?? '1011');
  const [receiptDate, setDate] = useState(today());
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const open = data.openItems.filter(o => o.customerId === customerId && o.status === 'OPEN');
  const owed = open.reduce((sum, o) => sum + Number(o.outstanding), 0);
  const customerCurrency = customers.find(c => c.id === customerId)?.currency ?? 'OMR';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found: Record<string, string> = {};
    if (!customerId) found.customer = 'Choose a customer.';
    if (!bankAccountCode.trim()) found.bank = 'Choose the bank or cash account that received the money.';
    if (!MONEY.test(amount.trim()) || Number(amount) <= 0) found.amount = 'Enter a positive amount with at most 3 decimals.';
    setErrors(found);
    if (Object.keys(found).length) return;
    const done = await act(
      (api, s) => api.createReceipt({ customerId, receiptDate, bankAccountCode: bankAccountCode.trim(), amount: amount.trim(), ...(reference.trim() ? { reference: reference.trim() } : {}) }, s),
      'Receipt saved as a draft; another person posts it'
    );
    if (done) onClose();
  };

  return (
    <FormModal isOpen onClose={onClose} title="New customer receipt" subtitle="Posted by someone other than you (default D-101). It is numbered when it posts." onSubmit={submit} submitLabel="Save draft" isSubmitting={busy} maxWidth="lg">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <SelectField label="Customer" required value={customerId} error={errors.customer} onChange={e => setCustomerId(e.target.value)} options={customers.map(c => ({ value: c.id, label: `${c.code} · ${c.name}` }))} />
        {banks.length > 0 ? (
          <SelectField label="Received into" required value={bankAccountCode} error={errors.bank} onChange={e => setBank(e.target.value)} options={banks.map(a => ({ value: a.code, label: `${a.code} · ${a.name}` }))} />
        ) : (
          <TextField label="Received into (account code)" required value={bankAccountCode} error={errors.bank} onChange={e => setBank(e.target.value)} hint="A bank or cash account, for example 1011." />
        )}
        <TextField label="Receipt date" type="date" required value={receiptDate} onChange={e => setDate(e.target.value)} />
        <TextField
          label={`Amount (${customerCurrency})`}
          inputMode="decimal"
          required
          value={amount}
          error={errors.amount}
          onChange={e => setAmount(e.target.value)}
          hint={customerId ? `Open on this customer's invoices: ${money(String(owed), customerCurrency)}${customerCurrency !== 'OMR' ? '. Allocated in full to the oldest invoices when posted; the bank amount is at the rate of the receipt date.' : ''}` : undefined}
        />
        <TextField label="Bank reference" value={reference} onChange={e => setReference(e.target.value)} />
      </div>
    </FormModal>
  );
};

const AllocateDialog: React.FC<{ receipt: ApiCustomerReceipt; data: O2CSnapshot; act: ReceiptAct; busy: boolean; onClose: () => void }> = ({ receipt, data, act, busy, onClose }) => {
  const items = data.openItems.filter(o => o.customerId === receipt.customerId && o.status === 'OPEN' && Number(o.outstanding) > 0).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const available = Number(receipt.unallocatedAmount);

  const suggest = () => {
    // The same rule the server applies (D-103): oldest due date first, never more than an item's balance or what is available.
    let left = Math.round(available * 1000);
    const next: Record<string, string> = {};
    for (const item of items) {
      if (left <= 0) break;
      const take = Math.min(Math.round(Number(item.outstanding) * 1000), left);
      next[item.id] = (take / 1000).toFixed(3);
      left -= take;
    }
    setAmounts(next);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const allocations = Object.entries(amounts)
      .map(([openItemId, amount]) => ({ openItemId, amount: amount.trim() }))
      .filter(a => a.amount !== '' && Number(a.amount) !== 0);
    if (allocations.some(a => !MONEY.test(a.amount))) return setError('Enter amounts with at most 3 decimals.');
    if (allocations.length === 0) return setError('Enter an amount on at least one invoice, or use the oldest-first suggestion.');
    setError('');
    const done = await act((api, s) => api.allocateReceipt(receipt.id, { mode: 'MANUAL', allocations }, s), `${receiptLabel(receipt)} allocated`);
    if (done) onClose();
  };

  return (
    <FormModal isOpen onClose={onClose} title={`Allocate ${receiptLabel(receipt)}`} subtitle={`${money(receipt.unallocatedAmount, receipt.currency)} left to allocate. Allocation posts nothing; what stays unallocated is a credit on ${receipt.customerName}.`} onSubmit={submit} submitLabel="Allocate" isSubmitting={busy} maxWidth="2xl">
      {error && (
        <p role="alert" className="px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs">
          {error}
        </p>
      )}
      {items.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">This customer has no open invoices. The receipt stays unallocated until an invoice is posted.</p>
      ) : (
        <>
          <button type="button" className={actionButton} onClick={suggest}>
            Suggest oldest first
          </button>
          <table className="w-full">
            <thead>
              <tr>
                <th className={th}>Invoice</th>
                <th className={th}>Due</th>
                <th className={`${th} text-end`}>Open</th>
                <th className={th}>Allocate</th>
              </tr>
            </thead>
            <tbody>
              {items.map(item => (
                <tr key={item.id}>
                  <td className={`${td} font-mono`}>{item.invoiceNumber}</td>
                  <td className={td}>{item.dueDate}</td>
                  <td className={`${td} text-end font-mono`}>{money(item.outstanding, item.currency)}</td>
                  <td className="p-1 w-36">
                    <input aria-label={`Amount to allocate to ${item.invoiceNumber}`} inputMode="decimal" className={inputClass} value={amounts[item.id] ?? ''} onChange={e => setAmounts(prev => ({ ...prev, [item.id]: e.target.value }))} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </FormModal>
  );
};

type Pending = { kind: 'reverse' | 'cancel'; receipt: ApiCustomerReceipt };

export const ReceiptsSection: React.FC<{ data: O2CSnapshot; act: ReceiptAct; busy: boolean }> = ({ data, act, busy }) => {
  const [creating, setCreating] = useState(false);
  const [allocating, setAllocating] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const allocatingReceipt = useMemo(() => data.receipts.find(r => r.id === allocating) ?? null, [data.receipts, allocating]);

  return (
    <div className={panel}>
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Customer receipts (server)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">Entered by one person, posted by another: Dr bank or cash, Cr AR control. Then allocated to open invoices.</p>
        </div>
        <button type="button" className={`${primaryButton} inline-flex items-center gap-1.5`} onClick={() => setCreating(true)}>
          <Plus className="w-3.5 h-3.5" aria-hidden="true" /> New receipt
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px]">
          <thead className="bg-slate-50 dark:bg-slate-800/60">
            <tr>
              <th className={th}>Receipt</th>
              <th className={th}>Customer</th>
              <th className={th}>Date</th>
              <th className={th}>Into</th>
              <th className={th}>Status</th>
              <th className={`${th} text-end`}>Amount</th>
              <th className={`${th} text-end`}>Unallocated</th>
              <th className={th}>Allocated to</th>
              <th className={th}>Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.receipts.length === 0 && (
              <tr>
                <td className={td} colSpan={9}>
                  No receipts yet.
                </td>
              </tr>
            )}
            {data.receipts.map(r => {
              const live = r.allocations.filter(a => !a.releasedAt);
              return (
                <tr key={r.id}>
                  <td className={td}>
                    <span className="font-mono font-semibold">{r.number ?? 'Draft'}</span>
                    {r.journalNumber && <span className="block text-[11px] text-slate-500 dark:text-slate-400">{r.journalNumber}{r.reversalJournalNumber ? ` · reversed by ${r.reversalJournalNumber}` : ''}</span>}
                    {r.reference && <span className="block text-[11px] text-slate-500 dark:text-slate-400">{r.reference}</span>}
                  </td>
                  <td className={td} dir="auto">
                    {r.customerName}
                  </td>
                  <td className={td}>{r.receiptDate}</td>
                  <td className={`${td} font-mono`}>{r.bankAccountCode}</td>
                  <td className={td}>
                    <ServerStatus value={r.status} />
                  </td>
                  <td className={`${td} text-end font-mono`}>
                    {r.foreignCurrency && r.foreignAmount ? (
                      <>
                        <div>{money(r.foreignAmount, r.foreignCurrency)}</div>
                        <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                          Bank {money(r.amount, r.currency)} at {Number(r.exchangeRate)}
                        </div>
                      </>
                    ) : (
                      money(r.amount, r.currency)
                    )}
                  </td>
                  <td className={`${td} text-end font-mono`}>{r.status === 'POSTED' ? money(r.unallocatedAmount, r.foreignCurrency ?? r.currency) : '—'}</td>
                  <td className={td}>
                    {live.length === 0 ? (
                      <span className="text-slate-500 dark:text-slate-400">{r.allocations.length ? 'Released' : '—'}</span>
                    ) : (
                      live.map(a => (
                        <span key={a.id} className="block">
                          <span className="font-mono">{a.invoiceNumber}</span> {money(a.amount, r.foreignCurrency ?? r.currency)}
                        </span>
                      ))
                    )}
                  </td>
                  <td className={td}>
                    <div className="flex flex-wrap gap-1.5">
                      {r.status === 'DRAFT' && (
                        <>
                          <button type="button" className={actionButton} disabled={busy} onClick={() => void act((api, s) => api.postReceipt(r.id, s), 'Receipt posted')}>
                            Post
                          </button>
                          <button type="button" className={actionButton} disabled={busy} onClick={() => setPending({ kind: 'cancel', receipt: r })}>
                            Cancel
                          </button>
                        </>
                      )}
                      {r.status === 'POSTED' && Number(r.unallocatedAmount) > 0 && (
                        <>
                          <button type="button" className={actionButton} disabled={busy} onClick={() => void act((api, s) => api.allocateReceipt(r.id, { mode: 'OLDEST_FIRST' }, s), `${receiptLabel(r)} allocated oldest first`)}>
                            Allocate oldest first
                          </button>
                          <button type="button" className={actionButton} disabled={busy} onClick={() => setAllocating(r.id)}>
                            Allocate…
                          </button>
                        </>
                      )}
                      {r.status === 'POSTED' && (
                        <button type="button" className={actionButton} disabled={busy} onClick={() => setPending({ kind: 'reverse', receipt: r })}>
                          Reverse
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {creating && <NewReceiptDialog data={data} act={act} busy={busy} onClose={() => setCreating(false)} />}
      {allocatingReceipt && <AllocateDialog receipt={allocatingReceipt} data={data} act={act} busy={busy} onClose={() => setAllocating(null)} />}
      {pending && (
        <ReasonDialog
          title={`${pending.kind === 'reverse' ? 'Reverse' : 'Cancel'} ${receiptLabel(pending.receipt)}`}
          label={pending.kind === 'reverse' ? 'Why is it reversed? Its allocations are released, the invoices reopen and a reversing journal is posted.' : 'Why is it cancelled?'}
          required
          submitLabel={pending.kind === 'reverse' ? 'Reverse' : 'Cancel receipt'}
          onClose={() => setPending(null)}
          onSubmit={text =>
            pending.kind === 'reverse'
              ? act((api, s) => api.reverseReceipt(pending.receipt.id, text, s), `${receiptLabel(pending.receipt)} reversed`)
              : act((api, s) => api.cancelReceipt(pending.receipt.id, text, s), 'Draft receipt cancelled')
          }
        />
      )}
    </div>
  );
};

/** AR aging by customer (D-104): the AP buckets, with unallocated cash shown apart and netted. */
export const ReceivablesAgingTable: React.FC<{ aging: ApiReceivablesAging | null }> = ({ aging }) => {
  if (!aging) return null;
  return (
    <div className={panel}>
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800">
        <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">AR aging on {aging.asOf} (server)</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">What is still open on posted invoices, by days past due. Unallocated receipts are a credit shown apart.</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px]">
          <thead className="bg-slate-50 dark:bg-slate-800/60">
            <tr>
              <th className={th}>Customer</th>
              {BUCKETS.map(([key, text]) => (
                <th key={key} className={`${th} text-end`}>
                  {text}
                </th>
              ))}
              <th className={`${th} text-end`}>Unallocated cash</th>
              <th className={`${th} text-end`}>Net owed</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {aging.rows.length === 0 && (
              <tr>
                <td className={td} colSpan={BUCKETS.length + 3}>
                  Nothing is owed.
                </td>
              </tr>
            )}
            {aging.rows.map(row => (
              <tr key={row.customerId}>
                <td className={td} dir="auto">
                  {row.customerName}
                </td>
                {BUCKETS.map(([key]) => (
                  <td key={key} className={`${td} text-end font-mono ${key !== 'CURRENT' && Number(row.buckets[key]) > 0 ? 'text-rose-700 dark:text-rose-300 font-semibold' : ''}`}>
                    {money(row.buckets[key], aging.currency)}
                  </td>
                ))}
                <td className={`${td} text-end font-mono`}>{Number(row.unapplied) > 0 ? `−${money(row.unapplied, aging.currency)}` : money('0', aging.currency)}</td>
                <td className={`${td} text-end font-mono font-semibold`}>{money(row.net, aging.currency)}</td>
              </tr>
            ))}
          </tbody>
          {aging.rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={`${td} font-semibold`}>Total</td>
                {BUCKETS.map(([key]) => (
                  <td key={key} className={`${td} text-end font-mono font-semibold`}>
                    {money(aging.buckets[key], aging.currency)}
                  </td>
                ))}
                <td className={`${td} text-end font-mono font-semibold`}>{Number(aging.unapplied) > 0 ? `−${money(aging.unapplied, aging.currency)}` : money('0', aging.currency)}</td>
                <td className={`${td} text-end font-mono font-semibold`}>{money(aging.net, aging.currency)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
};
