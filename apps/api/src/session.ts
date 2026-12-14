import { and, eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { can, type Permission, type Principal } from '@artify/domain';
import type { TokenVerifier } from './auth.ts';
import type { Config } from './config.ts';
import type { Database } from './db/connect.ts';
import type { RlsScope } from './db/rls.ts';
import { companies, memberships, tenants, users } from './db/schema.ts';
import { forbidden, unauthorized } from './errors.ts';

export interface Membership {
  companyId: string;
  roles: string[];
  approvalLimit: string | null;
}

export interface Session {
  tenantId: string;
  user: { id: string; email: string; fullName: string; isTenantAdmin: boolean };
  memberships: Membership[];
  /** The company the request acts in (from `X-Company-Id`), once validated against the user's memberships. */
  companyId?: string;
  principal?: Principal;
  requestId: string;
  /** How this sign-in was established; from the verified token. */
  identity: { mfa: boolean; expiresAt: number };
  /** Name and email recorded on audit rows. */
  actorLabel: string;
}

export interface SessionDeps {
  config: Config;
  db: Database;
  verify: TokenVerifier;
  /** Per-user request limit, counted once the token is verified. */
  userLimiter?: { hit(key: string): void };
}

/**
 * Turns a bearer token into a session: verifies it, finds the user in the tenant, checks the account is
 * active, loads their company memberships and, when `X-Company-Id` is sent, binds the request to one
 * company the user belongs to. What a person may do comes from our database, never from the token.
 */
export async function authenticate(req: FastifyRequest, deps: SessionDeps): Promise<Session> {
  const header = req.headers.authorization;
  if (!header?.toLowerCase().startsWith('bearer ')) throw unauthorized('missing_token', 'Authentication is required');
  const identity = await deps.verify(header.slice(7).trim());
  deps.userLimiter?.hit(identity.subject);

  const tenantCode = identity.tenant ?? deps.config.TENANT_CODE;
  const [tenant] = await deps.db.select().from(tenants).where(eq(tenants.code, tenantCode));
  if (!tenant) throw forbidden('unknown_tenant', 'This account does not belong to a known organisation');

  const [user] = await deps.db.select().from(users).where(and(eq(users.tenantId, tenant.id), eq(users.subject, identity.subject)));
  if (!user) throw forbidden('unknown_user', 'No user account exists for this sign-in');
  if (user.status !== 'ACTIVE') throw forbidden('account_disabled', 'This account is locked or disabled');

  const rows = await deps.db.select().from(memberships).where(eq(memberships.userId, user.id));
  const session: Session = {
    tenantId: tenant.id,
    user: { id: user.id, email: user.email, fullName: user.fullName, isTenantAdmin: user.isTenantAdmin },
    memberships: rows.map(r => ({ companyId: r.companyId, roles: r.roles, approvalLimit: r.approvalLimit })),
    requestId: req.id,
    identity: { mfa: identity.mfa, expiresAt: identity.expiresAt },
    actorLabel: `${user.fullName} <${user.email}>`
  };

  const requested = req.headers['x-company-id'];
  if (typeof requested === 'string' && requested) {
    const membership = session.memberships.find(m => m.companyId === requested);
    if (membership) {
      session.companyId = requested;
      session.principal = { userId: user.id, companyId: requested, roles: membership.roles, approvalLimit: membership.approvalLimit };
    } else if (user.isTenantAdmin) {
      // Tenant administrators may open any company in their tenant, with the admin role and no approval authority.
      const [company] = await deps.db.select({ id: companies.id }).from(companies).where(and(eq(companies.id, requested), eq(companies.tenantId, tenant.id)));
      if (!company) throw forbidden('company_not_allowed', 'You do not have access to this company');
      session.companyId = requested;
      session.principal = { userId: user.id, companyId: requested, roles: ['admin'], approvalLimit: null };
    } else {
      throw forbidden('company_not_allowed', 'You do not have access to this company');
    }
  }
  return session;
}

/** The row-level-security context for a session: only what the server authorised, never what the request claimed. */
export function rlsScopeOf(session: Session): RlsScope {
  return {
    tenantId: session.tenantId,
    userId: session.user.id,
    isTenantAdmin: session.user.isTenantAdmin,
    companyIds: session.memberships.map(m => m.companyId),
    companyId: session.companyId
  };
}

/**
 * Server-side permission check for the active company. The decision uses the roles stored in our database for this
 * user and company (never the token, never anything the browser sends), so it holds for direct API calls too.
 */
export function requirePermission(session: Session, permission: Permission, denied?: { code: string; message: string }): void {
  if (session.principal && can(session.principal, permission)) return;
  if (denied) throw forbidden(denied.code, denied.message);
  if (!session.principal) throw forbidden('company_required', 'Choose a company you belong to (X-Company-Id) for this action');
  throw forbidden('permission_denied', `Your roles in this company do not include ${permission}`);
}
