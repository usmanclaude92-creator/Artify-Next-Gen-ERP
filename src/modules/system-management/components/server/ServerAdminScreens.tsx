// Module 01 on the AFE API: users, roles, branches and fiscal periods (plan T-13d to T-13f, defaults A-1 to A-6 in docs/adr/0003).
// The server decides every rule (administrator only, no self lock-out, period order); these panels send what the user typed
// and show the server's answer or its reasons for refusing. Shown instead of the demo views when VITE_DATA_SOURCE=http.

import React, { useCallback, useEffect, useState } from 'react';
import { api } from '@/src/services/apiClient';
import { HttpError } from '@/src/services/dataSource';
import { notify } from '@/src/components/common/Feedback';
import { FormModal } from '@/src/components/common/FormModal';
import { actionButton, inputClass, panel, primaryButton, ServerStatus, td, th } from '@/src/modules/procurement/components/server/serverShared';

type UsersResponse = Awaited<ReturnType<typeof api.get<'/v1/users'>>>;
type ApiUserRow = UsersResponse['data'][number];
type Role = { role: string; permissions: string[]; memberCount: number };
type Company = { id: string; code: string; name: string };
type Branch = { id: string; companyId: string; companyCode: string; code: string; name: string; manager: string; address: string; phone: string; email: string; isTaxBranch: boolean; isActive: boolean };
type Period = { id: string; code: string; fiscalYear: number; periodNo: number; startsOn: string; endsOn: string; status: 'OPEN' | 'CLOSED' | 'LOCKED'; statusNote: string | null };

const reasonsOf = (e: unknown) => (e instanceof HttpError ? e.reasons.join(' ') : 'The request failed.');
const label = (s: string) => <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">{s}</label>;

/** Loads with a status; `reload` fetches again after a change. */
function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; value?: T; message?: string }>({ status: 'loading' });
  const run = useCallback(() => {
    let live = true;
    load()
      .then(value => live && setState({ status: 'ready', value }))
      .catch(e => live && setState({ status: 'error', message: reasonsOf(e) }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => run(), [run]);
  return { ...state, reload: run };
}

const Box: React.FC<{ title: string; note: string; action?: React.ReactNode; children: React.ReactNode }> = ({ title, note, action, children }) => (
  <section className={`${panel} overflow-x-auto`} aria-label={title}>
    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700 flex items-start justify-between gap-3">
      <div>
        <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">{title}</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">{note}</p>
      </div>
      {action}
    </div>
    {children}
  </section>
);

const Status: React.FC<{ status: string; message?: string }> = ({ status, message }) =>
  status === 'loading' ? <p className="p-4 text-xs text-slate-500 dark:text-slate-400">Loading from the server…</p> : status === 'error' ? <p role="alert" className="p-4 text-xs text-rose-700 dark:text-rose-300">{message ?? 'Could not load.'}</p> : null;

// ---------------------------------------------------------------- users and access (01.02)

export const UsersPanel: React.FC = () => {
  const users = useLoad(() => api.get('/v1/users', { query: { limit: 100 } }), []);
  const roles = useLoad(() => api.get('/v1/roles'), []);
  const companies = useLoad(() => api.get('/v1/companies', { query: { limit: 100 } }), []);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ email: '', fullName: '' });
  const [access, setAccess] = useState<{ user: ApiUserRow; companyId: string; roles: string[]; limit: string } | null>(null);
  const [link, setLink] = useState<{ user: ApiUserRow; subject: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      notify(done);
      users.reload();
      roles.reload();
      return true;
    } catch (e) {
      notify(reasonsOf(e), 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const setStatus = (u: ApiUserRow, status: 'ACTIVE' | 'LOCKED' | 'DISABLED') => act(() => api.patch('/v1/users/{id}', { params: { id: u.id }, body: { status } }), `${u.fullName} is now ${status.toLowerCase()}.`);
  const companyList = (companies.value?.data ?? []) as Company[];

  return (
    <div className="space-y-6">
      <Box
        title="Users and company access"
        note="From the server. Only organisation administrators can change users. A new user can sign in once their sign-in id is linked."
        action={<button type="button" className={primaryButton} onClick={() => setCreateOpen(true)}>Add user</button>}
      >
        <Status status={users.status} message={users.message} />
        {users.status === 'ready' && (
          <table className="w-full">
            <thead><tr><th className={th}>User</th><th className={th}>Status</th><th className={th}>Company access</th><th className={th}>Actions</th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {users.value!.data.map(u => (
                <tr key={u.id}>
                  <td className={td}>
                    <span className="font-semibold">{u.fullName}</span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">{u.email}{u.isTenantAdmin ? ' · organisation administrator' : ''}</span>
                    {!u.signInLinked && <span className="block text-[11px] text-amber-700 dark:text-amber-300">Sign-in not linked yet</span>}
                  </td>
                  <td className={td}><ServerStatus value={u.status === 'DISABLED' ? 'CANCELLED' : u.status === 'LOCKED' ? 'PENDING' : 'OPEN'} /><span className="ms-2">{u.status.toLowerCase()}</span></td>
                  <td className={td}>
                    {u.memberships.length === 0 && <span className="text-slate-500 dark:text-slate-400">None</span>}
                    {u.memberships.map(m => (
                      <div key={m.companyId} className="mb-1">
                        <span className="font-mono">{m.companyCode}</span>: {m.roles.join(', ') || 'no role'}
                        {m.approvalLimit ? ` (limit ${m.approvalLimit})` : ''}
                        <button type="button" className={`${actionButton} ms-2`} disabled={busy} onClick={() => setAccess({ user: u, companyId: m.companyId, roles: m.roles, limit: m.approvalLimit ?? '' })}>Edit</button>
                        <button
                          type="button"
                          className={`${actionButton} ms-1`}
                          disabled={busy}
                          onClick={() => act(() => api.post('/v1/users/{id}/memberships/{companyId}/remove', { params: { id: u.id, companyId: m.companyId } }), `Access to ${m.companyCode} removed.`)}
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </td>
                  <td className={`${td} space-x-1 space-y-1`}>
                    <button type="button" className={actionButton} disabled={busy} onClick={() => setAccess({ user: u, companyId: companyList[0]?.id ?? '', roles: [], limit: '' })}>Add access</button>
                    {u.status === 'ACTIVE' ? (
                      <>
                        <button type="button" className={actionButton} disabled={busy} onClick={() => setStatus(u, 'LOCKED')}>Lock</button>
                        <button type="button" className={actionButton} disabled={busy} onClick={() => setStatus(u, 'DISABLED')}>Disable</button>
                      </>
                    ) : (
                      <button type="button" className={actionButton} disabled={busy} onClick={() => setStatus(u, 'ACTIVE')}>Activate</button>
                    )}
                    <button type="button" className={actionButton} disabled={busy} onClick={() => setLink({ user: u, subject: '' })}>Link sign-in</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Box>

      <Box title="Roles" note="The role catalogue the server enforces. What each role may do, and how many company memberships use it.">
        <Status status={roles.status} message={roles.message} />
        {roles.status === 'ready' && (
          <table className="w-full">
            <thead><tr><th className={th}>Role</th><th className={th}>Permissions</th><th className={th}>Members</th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {roles.value!.data.map(r => (
                <tr key={r.role}>
                  <td className={`${td} font-mono`}>{r.role}</td>
                  <td className={td}>{r.permissions.length ? r.permissions.join(', ') : 'Module-specific actions only'}</td>
                  <td className={td}>{r.memberCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Box>

      <FormModal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Add user"
        subtitle="Creates the account. Give company access afterwards, and link the sign-in id so they can sign in."
        submitLabel="Create user"
        onSubmit={async e => {
          e.preventDefault();
          if (await act(() => api.post('/v1/users', { body: { email: form.email, fullName: form.fullName } }), 'User created.')) {
            setCreateOpen(false);
            setForm({ email: '', fullName: '' });
          }
        }}
      >
        <div className="space-y-3">
          <div>{label('Full name')}<input aria-label="Full name" required minLength={2} className={inputClass} value={form.fullName} onChange={e => setForm({ ...form, fullName: e.target.value })} /></div>
          <div>{label('Work email')}<input aria-label="Work email" type="email" required className={inputClass} value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} /></div>
        </div>
      </FormModal>

      <FormModal
        isOpen={!!access}
        onClose={() => setAccess(null)}
        title={access ? `Company access for ${access.user.fullName}` : ''}
        subtitle="Roles come from the server's catalogue. The approval limit is in the company's base currency."
        submitLabel="Save access"
        onSubmit={async e => {
          e.preventDefault();
          if (!access) return;
          const ok = await act(
            () => api.post('/v1/users/{id}/memberships', { params: { id: access.user.id }, body: { companyId: access.companyId, roles: access.roles, approvalLimit: access.limit.trim() === '' ? null : access.limit.trim() } }),
            'Access saved.'
          );
          if (ok) setAccess(null);
        }}
      >
        {access && (
          <div className="space-y-3">
            <div>
              {label('Company')}
              <select aria-label="Company" className={inputClass} value={access.companyId} onChange={e => setAccess({ ...access, companyId: e.target.value })}>
                {companyList.map(c => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
              </select>
            </div>
            <fieldset>
              <legend className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Roles</legend>
              <div className="grid grid-cols-2 gap-1">
                {(roles.value?.data ?? []).map(r => (
                  <label key={r.role} className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
                    <input type="checkbox" checked={access.roles.includes(r.role)} onChange={e => setAccess({ ...access, roles: e.target.checked ? [...access.roles, r.role] : access.roles.filter(x => x !== r.role) })} />
                    <span className="font-mono">{r.role}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div>{label('Approval limit (blank = no approval authority)')}<input aria-label="Approval limit" className={inputClass} inputMode="decimal" value={access.limit} onChange={e => setAccess({ ...access, limit: e.target.value })} placeholder="e.g. 25000.000" /></div>
          </div>
        )}
      </FormModal>

      <FormModal
        isOpen={!!link}
        onClose={() => setLink(null)}
        title={link ? `Link sign-in for ${link.user.fullName}` : ''}
        subtitle="Paste the user id shown by the identity provider (Neon Auth) after they register. Until it is linked they cannot sign in."
        submitLabel="Link"
        onSubmit={async e => {
          e.preventDefault();
          if (!link) return;
          if (await act(() => api.patch('/v1/users/{id}', { params: { id: link.user.id }, body: { subject: link.subject } }), 'Sign-in linked.')) setLink(null);
        }}
      >
        {link && <div>{label('Sign-in id')}<input aria-label="Sign-in id" required minLength={3} className={`${inputClass} font-mono`} value={link.subject} onChange={e => setLink({ ...link, subject: e.target.value })} /></div>}
      </FormModal>
    </div>
  );
};

// ---------------------------------------------------------------- branches (01.01.02)

export const BranchesPanel: React.FC<{ companyId?: string }> = ({ companyId }) => {
  const scope = companyId ? { companyId } : undefined;
  const branches = useLoad(() => api.get('/v1/branches', { scope, query: { limit: 100 } }), [companyId]);
  const companies = useLoad(() => api.get('/v1/companies', { query: { limit: 100 } }), []);
  const [edit, setEdit] = useState<{ id?: string; companyId: string; code: string; name: string; manager: string; address: string; phone: string; email: string; isTaxBranch: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const companyList = (companies.value?.data ?? []) as Company[];
  const rows = (branches.value?.data ?? []) as Branch[];

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!edit) return;
    setBusy(true);
    try {
      const sc = { companyId: edit.companyId };
      if (edit.id) await api.patch('/v1/branches/{id}', { scope: sc, params: { id: edit.id }, body: { name: edit.name, manager: edit.manager, address: edit.address, phone: edit.phone, email: edit.email, isTaxBranch: edit.isTaxBranch } });
      else await api.post('/v1/branches', { scope: sc, body: { companyId: edit.companyId, code: edit.code, name: edit.name, manager: edit.manager, address: edit.address, phone: edit.phone, email: edit.email, isTaxBranch: edit.isTaxBranch } });
      notify('Branch saved.');
      setEdit(null);
      branches.reload();
    } catch (err) {
      notify(reasonsOf(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  const toggle = async (b: Branch) => {
    setBusy(true);
    try {
      await api.patch('/v1/branches/{id}', { scope: { companyId: b.companyId }, params: { id: b.id }, body: { isActive: !b.isActive } });
      notify(b.isActive ? 'Branch set inactive.' : 'Branch activated.');
      branches.reload();
    } catch (err) {
      notify(reasonsOf(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  const blank = { companyId: companyId ?? companyList[0]?.id ?? '', code: '', name: '', manager: '', address: '', phone: '', email: '', isTaxBranch: false };
  const field = (k: 'code' | 'name' | 'manager' | 'address' | 'phone' | 'email', text: string, opts?: { required?: boolean; disabled?: boolean }) => (
    <div>{label(text)}<input aria-label={text} className={inputClass} required={opts?.required} disabled={opts?.disabled} value={edit?.[k] ?? ''} onChange={e => edit && setEdit({ ...edit, [k]: e.target.value })} /></div>
  );

  return (
    <>
      <Box title="Branches" note="From the server. A branch belongs to one company; branches are set inactive, never deleted." action={<button type="button" className={primaryButton} onClick={() => setEdit(blank)}>Add branch</button>}>
        <Status status={branches.status} message={branches.message} />
        {branches.status === 'ready' && (
          <table className="w-full">
            <thead><tr><th className={th}>Company</th><th className={th}>Code</th><th className={th}>Name</th><th className={th}>Manager</th><th className={th}>Status</th><th className={th}>Actions</th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.length === 0 && <tr><td className={td} colSpan={6}>No branches yet.</td></tr>}
              {rows.map(b => (
                <tr key={b.id}>
                  <td className={`${td} font-mono`}>{b.companyCode}</td>
                  <td className={`${td} font-mono`}>{b.code}</td>
                  <td className={td}>{b.name}{b.isTaxBranch ? ' · tax branch' : ''}</td>
                  <td className={td}>{b.manager || '—'}</td>
                  <td className={td}><ServerStatus value={b.isActive ? 'OPEN' : 'CLOSED'} /></td>
                  <td className={`${td} space-x-1`}>
                    <button type="button" className={actionButton} disabled={busy} onClick={() => setEdit({ ...b })}>Edit</button>
                    <button type="button" className={actionButton} disabled={busy} onClick={() => toggle(b)}>{b.isActive ? 'Set inactive' : 'Activate'}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Box>
      <FormModal isOpen={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit branch' : 'Add branch'} submitLabel="Save branch" onSubmit={save}>
        {edit && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              {label('Company')}
              <select aria-label="Company" className={inputClass} disabled={!!edit.id} value={edit.companyId} onChange={e => setEdit({ ...edit, companyId: e.target.value })}>
                {companyList.map(c => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
              </select>
            </div>
            {field('code', 'Branch code', { required: true, disabled: !!edit.id })}
            {field('name', 'Branch name', { required: true })}
            {field('manager', 'Manager')}
            {field('address', 'Address')}
            {field('phone', 'Phone')}
            {field('email', 'Email')}
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200"><input type="checkbox" checked={edit.isTaxBranch} onChange={e => setEdit({ ...edit, isTaxBranch: e.target.checked })} />Tax branch</label>
          </div>
        )}
      </FormModal>
    </>
  );
};

// ---------------------------------------------------------------- fiscal years and posting periods (01.01.04, 01.01.05, 01.04)

export const FiscalPeriodsPanel: React.FC<{ companyId?: string }> = ({ companyId }) => {
  const companies = useLoad(() => api.get('/v1/companies', { query: { limit: 100 } }), []);
  const list = (companies.value?.data ?? []) as Company[];
  const [picked, setPicked] = useState('');
  const active = companyId ?? (picked || list[0]?.id);
  const periods = useLoad(async () => (active ? api.get('/v1/finance/periods', { scope: { companyId: active } }) : { data: [] }), [active]);
  const [busy, setBusy] = useState(false);
  const [year, setYear] = useState('');
  const rows = ((periods.value as { data: Period[] } | undefined)?.data ?? []) as Period[];

  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      notify(done);
      periods.reload();
    } catch (e) {
      notify(reasonsOf(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const scope = { companyId: active };
  const [reopening, setReopening] = useState<{ period: Period; reason: string } | null>(null);
  const reopen = (p: Period) => setReopening({ period: p, reason: '' });

  return (
    <Box
      title="Fiscal years and posting periods"
      note="From the server. Periods close in order and reopen in reverse order; a locked period never reopens. Each period has one status for all ledgers."
      action={
        <div className="flex items-end gap-2">
          {!companyId && (
            <select aria-label="Company" className={inputClass} value={active ?? ''} onChange={e => setPicked(e.target.value)}>
              {list.map(c => <option key={c.id} value={c.id}>{c.code}</option>)}
            </select>
          )}
          <input aria-label="New fiscal year" className={`${inputClass} w-24`} inputMode="numeric" placeholder="Year" value={year} onChange={e => setYear(e.target.value)} />
          <button type="button" className={primaryButton} disabled={busy || !/^\d{4}$/.test(year)} onClick={() => act(() => api.post('/v1/finance/fiscal-years', { scope, body: { fiscalYear: Number(year) } }), `Fiscal year ${year} added.`).then(() => setYear(''))}>Add year</button>
        </div>
      }
    >
      <Status status={periods.status} message={periods.message} />
      {periods.status === 'ready' && (
        <table className="w-full">
          <thead><tr><th className={th}>Period</th><th className={th}>From</th><th className={th}>To</th><th className={th}>Status</th><th className={th}>Actions</th></tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.length === 0 && <tr><td className={td} colSpan={5}>No periods yet. Add a fiscal year.</td></tr>}
            {rows.map(p => (
              <tr key={p.id}>
                <td className={`${td} font-mono`}>{p.code}</td>
                <td className={td}>{p.startsOn}</td>
                <td className={td}>{p.endsOn}</td>
                <td className={td}><ServerStatus value={p.status} />{p.statusNote ? <span className="block text-[11px] text-slate-500 dark:text-slate-400">{p.statusNote}</span> : null}</td>
                <td className={`${td} space-x-1`}>
                  {p.status === 'OPEN' && <button type="button" className={actionButton} disabled={busy} onClick={() => act(() => api.post('/v1/finance/periods/{id}/close', { scope, params: { id: p.id }, body: {} }), `${p.code} closed.`)}>Close</button>}
                  {p.status === 'CLOSED' && (
                    <>
                      <button type="button" className={actionButton} disabled={busy} onClick={() => reopen(p)}>Reopen</button>
                      <button type="button" className={actionButton} disabled={busy} onClick={() => act(() => api.post('/v1/finance/periods/{id}/lock', { scope, params: { id: p.id }, body: {} }), `${p.code} locked.`)}>Lock</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <FormModal
        isOpen={!!reopening}
        onClose={() => setReopening(null)}
        title={reopening ? `Reopen ${reopening.period.code}` : ''}
        subtitle="Say why the period is reopened; the reason is kept in the audit trail."
        submitLabel="Reopen period"
        onSubmit={async e => {
          e.preventDefault();
          if (!reopening) return;
          await act(() => api.post('/v1/finance/periods/{id}/reopen', { scope, params: { id: reopening.period.id }, body: { reason: reopening.reason.trim() } }), `${reopening.period.code} reopened.`);
          setReopening(null);
        }}
      >
        {reopening && <div>{label('Reason')}<input aria-label="Reason" required minLength={3} className={inputClass} value={reopening.reason} onChange={e => setReopening({ ...reopening, reason: e.target.value })} /></div>}
      </FormModal>
    </Box>
  );
};
