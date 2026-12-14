import React, { StrictMode } from 'react';
import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { SystemManagementProvider, useSystemManagement } from '@/src/modules/system-management/services/systemManagementStore';

// StrictMode (used in main.tsx) runs state updaters twice in development; each change must be audited once.
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <StrictMode>
    <SystemManagementProvider>{children}</SystemManagementProvider>
  </StrictMode>
);

describe('System Management audit trail', () => {
  it('writes one audit entry per user lock toggle and applies the change once', () => {
    localStorage.clear();
    const { result } = renderHook(() => useSystemManagement(), { wrapper });
    const user = result.current.users[0];
    const before = result.current.auditTrail.length;

    act(() => result.current.toggleUserLock(user.id));

    expect(result.current.auditTrail.length - before).toBe(1);
    expect(result.current.users.find(u => u.id === user.id)!.status).toBe(user.status === 'Locked' ? 'Active' : 'Locked');
  });

  it('writes one audit entry per security policy toggle', () => {
    localStorage.clear();
    const { result } = renderHook(() => useSystemManagement(), { wrapper });
    const policy = result.current.securityPolicies[0];
    const before = result.current.auditTrail.length;

    act(() => result.current.toggleSecurityPolicy(policy.id));

    expect(result.current.auditTrail.length - before).toBe(1);
    expect(result.current.securityPolicies.find(p => p.id === policy.id)!.status).toBe(policy.status === 'Enforced' ? 'Draft' : 'Enforced');
  });
});
