import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const get = vi.fn();
const post = vi.fn();
const patch = vi.fn();
vi.mock('@/src/services/apiClient', () => ({ api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: (...a: unknown[]) => patch(...a) } }));
const notify = vi.fn();
vi.mock('@/src/components/common/Feedback', () => ({ notify: (...a: unknown[]) => notify(...a) }));
import { BranchesPanel, FiscalPeriodsPanel, UsersPanel } from '@/src/modules/system-management/components/server/ServerAdminScreens';

const company = { id: 'c-1', code: 'C1', name: 'Company One' };
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Module 01 server panels', () => {
  it('lists users and roles, creates a user and saves company access through the API', async () => {
    get.mockImplementation(async (path: string) => {
      if (path === '/v1/users') return { data: [{ id: 'u-1', email: 'a@x.test', fullName: 'Ann Lee', status: 'ACTIVE', isTenantAdmin: false, signInLinked: false, createdAt: '2026-01-01T00:00:00.000Z', memberships: [{ companyId: 'c-1', companyCode: 'C1', roles: ['buyer'], approvalLimit: null }] }], page: {} };
      if (path === '/v1/roles') return { permissions: [], data: [{ role: 'buyer', permissions: [], memberCount: 1 }, { role: 'viewer', permissions: ['VIEW'], memberCount: 0 }] };
      return { data: [company], page: {} };
    });
    post.mockResolvedValue({});
    render(<UsersPanel />);
    expect(await screen.findByText('Ann Lee')).toBeTruthy();
    expect(screen.getByText('Sign-in not linked yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add user' }));
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Bo Chan' } });
    fireEvent.change(screen.getByLabelText('Work email'), { target: { value: 'bo@x.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create user' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/v1/users', { body: { email: 'bo@x.test', fullName: 'Bo Chan' } }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByLabelText('viewer'));
    fireEvent.change(within(dialog).getByLabelText('Approval limit'), { target: { value: '100.000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save access' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/v1/users/{id}/memberships', { params: { id: 'u-1' }, body: { companyId: 'c-1', roles: ['buyer', 'viewer'], approvalLimit: '100.000' } }));
  });

  it('shows the server reason when a change is refused', async () => {
    get.mockImplementation(async (path: string) => (path === '/v1/users' ? { data: [{ id: 'u-1', email: 'a@x.test', fullName: 'Ann Lee', status: 'ACTIVE', isTenantAdmin: true, signInLinked: true, createdAt: '2026-01-01T00:00:00.000Z', memberships: [] }], page: {} } : path === '/v1/roles' ? { permissions: [], data: [] } : { data: [company], page: {} }));
    const { HttpError } = await import('@/src/services/dataSource');
    patch.mockRejectedValue(new HttpError(422, 'self_lockout', 'x', { title: 'You cannot lock, disable or demote your own account' }));
    render(<UsersPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Lock' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/v1/users/{id}', { params: { id: 'u-1' }, body: { status: 'LOCKED' } }));
    await waitFor(() => expect(notify).toHaveBeenCalledWith('You cannot lock, disable or demote your own account', 'error'));
  });

  it('adds and deactivates a branch', async () => {
    get.mockImplementation(async (path: string) => (path === '/v1/branches' ? { data: [{ id: 'b-1', companyId: 'c-1', companyCode: 'C1', code: 'MCT', name: 'Muscat', manager: '', address: '', phone: '', email: '', isTaxBranch: false, isActive: true }], page: {} } : { data: [company], page: {} }));
    post.mockResolvedValue({});
    patch.mockResolvedValue({});
    render(<BranchesPanel companyId="c-1" />);
    expect(await screen.findByText('Muscat')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Set inactive' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/v1/branches/{id}', { scope: { companyId: 'c-1' }, params: { id: 'b-1' }, body: { isActive: false } }));
    fireEvent.click(screen.getByRole('button', { name: 'Add branch' }));
    fireEvent.change(screen.getByLabelText('Branch code'), { target: { value: 'SLL' } });
    fireEvent.change(screen.getByLabelText('Branch name'), { target: { value: 'Salalah' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save branch' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/v1/branches', expect.objectContaining({ body: expect.objectContaining({ companyId: 'c-1', code: 'SLL', name: 'Salalah' }) })));
  });

  it('closes, locks and adds periods', async () => {
    get.mockImplementation(async (path: string) => (path === '/v1/finance/periods' ? { data: [{ id: 'p-1', code: '2026-01', fiscalYear: 2026, periodNo: 1, startsOn: '2026-01-01', endsOn: '2026-01-31', status: 'OPEN', statusNote: null }, { id: 'p-2', code: '2026-02', fiscalYear: 2026, periodNo: 2, startsOn: '2026-02-01', endsOn: '2026-02-28', status: 'CLOSED', statusNote: null }] } : { data: [company], page: {} }));
    post.mockResolvedValue({});
    render(<FiscalPeriodsPanel companyId="c-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/v1/finance/periods/{id}/close', { scope: { companyId: 'c-1' }, params: { id: 'p-1' }, body: {} }));
    fireEvent.click(screen.getByRole('button', { name: 'Lock' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/v1/finance/periods/{id}/lock', { scope: { companyId: 'c-1' }, params: { id: 'p-2' }, body: {} }));
    fireEvent.change(screen.getByLabelText('New fiscal year'), { target: { value: '2027' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add year' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/v1/finance/fiscal-years', { scope: { companyId: 'c-1' }, body: { fiscalYear: 2027 } }));
  });
});
