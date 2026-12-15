import { compareDecimal } from './decimal.ts';

/** Actions a role can be granted. Mirrors the permission matrix shown in the web app. */
export const PERMISSIONS = ['VIEW', 'CREATE', 'EDIT', 'DELETE', 'APPROVE', 'REJECT', 'EXPORT', 'PRINT', 'POST', 'REVERSE', 'ADMIN'] as const;
export type Permission = (typeof PERMISSIONS)[number];

export type RolePermissions = Record<string, readonly Permission[]>;

/** Default role catalogue (the demo personas). A tenant can replace it with its own. */
export const ROLE_PERMISSIONS: RolePermissions = {
  admin: PERMISSIONS,
  cfo: ['VIEW', 'CREATE', 'EDIT', 'DELETE', 'APPROVE', 'REJECT', 'EXPORT', 'PRINT', 'POST', 'REVERSE', 'ADMIN'],
  ceo: ['VIEW', 'APPROVE', 'EXPORT', 'ADMIN'],
  coo: ['VIEW', 'CREATE', 'EDIT', 'APPROVE', 'EXPORT'],
  finance_manager: ['VIEW', 'CREATE', 'EDIT', 'APPROVE', 'POST', 'EXPORT'],
  procurement_manager: ['VIEW', 'CREATE', 'EDIT', 'APPROVE'],
  project_director: ['VIEW', 'CREATE', 'EDIT', 'APPROVE'],
  auditor: ['VIEW', 'EXPORT', 'PRINT', 'ADMIN'],
  accountant: ['VIEW', 'CREATE', 'EDIT', 'EXPORT', 'PRINT'],
  // T-18a (D-94): a credit controller releases credit holds through approval requests, within their limit.
  credit_controller: ['VIEW', 'APPROVE'],
  viewer: ['VIEW']
};

export interface Principal {
  userId: string;
  companyId: string;
  roles: readonly string[];
  /** Largest document amount (decimal string, in the document's currency) this person may approve. `null` means no approval authority. */
  approvalLimit: string | null;
}

export interface ApprovableDocument {
  id: string;
  companyId: string;
  type: string;
  /** Decimal string, for example "142500.000". */
  amount: string;
  createdBy: string;
}

export type DenyCode = 'WRONG_COMPANY' | 'NO_PERMISSION' | 'SELF_APPROVAL' | 'NO_APPROVAL_AUTHORITY' | 'OVER_LIMIT';
export type Decision = { allowed: true } | { allowed: false; code: DenyCode; message: string };

export function permissionsOf(roles: readonly string[], catalogue: RolePermissions = ROLE_PERMISSIONS): Set<Permission> {
  return new Set(roles.flatMap(role => catalogue[role] ?? []));
}

export function can(principal: Pick<Principal, 'roles'>, permission: Permission, catalogue: RolePermissions = ROLE_PERMISSIONS): boolean {
  return permissionsOf(principal.roles, catalogue).has(permission);
}

/**
 * Whether `principal` may approve `doc`. The API calls this on every approval, so the rules hold
 * even when someone bypasses the web app and calls the API directly:
 * same company, APPROVE permission, never your own document (maker/checker), and within your limit.
 */
export function decideApproval(principal: Principal, doc: ApprovableDocument, catalogue: RolePermissions = ROLE_PERMISSIONS): Decision {
  if (doc.companyId !== principal.companyId) {
    return { allowed: false, code: 'WRONG_COMPANY', message: 'The document belongs to a different company than the active session.' };
  }
  if (!can(principal, 'APPROVE', catalogue)) {
    return { allowed: false, code: 'NO_PERMISSION', message: 'Your roles do not include approval rights.' };
  }
  if (doc.createdBy === principal.userId) {
    return { allowed: false, code: 'SELF_APPROVAL', message: 'You cannot approve a document you created (segregation of duties).' };
  }
  if (principal.approvalLimit === null) {
    return { allowed: false, code: 'NO_APPROVAL_AUTHORITY', message: 'No approval limit is set for you in this company.' };
  }
  if (compareDecimal(doc.amount, principal.approvalLimit) > 0) {
    return { allowed: false, code: 'OVER_LIMIT', message: `The amount exceeds your approval limit of ${principal.approvalLimit}.` };
  }
  return { allowed: true };
}

/** A pair of roles one person must not hold at the same time (for example payment entry and payment release). */
export interface SodRule {
  id: string;
  roles: readonly [string, string];
  description: string;
}

export function findRoleConflicts(roles: readonly string[], rules: readonly SodRule[]): SodRule[] {
  const held = new Set(roles);
  return rules.filter(rule => held.has(rule.roles[0]) && held.has(rule.roles[1]));
}
