import type { ERPUserRole, PermissionAction } from '../types/erp';
import type { ServerProfile } from './AuthContext';

const KNOWN: PermissionAction[] = ['VIEW', 'CREATE', 'EDIT', 'DELETE', 'APPROVE', 'REJECT', 'EXPORT', 'PRINT', 'POST', 'REVERSE', 'ADMIN'] as PermissionAction[];

/**
 * The "active role" the screens display when real sign-in is on. It is built only from what the server returned for the
 * signed-in user, so it can never be switched in the browser. The server still re-checks every action.
 */
export function roleFromProfile(profile: ServerProfile | undefined, email = ''): ERPUserRole {
  const name = profile?.user.fullName || email || 'Signed-in user';
  const active = profile?.companies.find(c => c.id === profile.activeCompanyId) ?? profile?.companies[0];
  return {
    id: profile?.user.id ?? 'signed-in',
    name,
    title: active?.roles.join(', ') || (profile?.user.isTenantAdmin ? 'admin' : 'member'),
    department: profile?.companies.map(c => c.code).join(', ') || '-',
    avatar: name
      .split(/\s+/)
      .map(w => w[0])
      .filter(Boolean)
      .slice(0, 2)
      .join('')
      .toUpperCase(),
    permissions: KNOWN.filter(p => profile?.permissions.includes(p))
  };
}
