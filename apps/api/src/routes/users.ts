import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { O2C_ROLE_ACTIONS, P2P_ROLE_ACTIONS, PERMISSIONS, ROLE_PERMISSIONS, TREASURY_ROLE_ACTIONS } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { companies, memberships, users } from '../db/schema.ts';
import { writeAudit } from '../db/audit.ts';
import { AppError, conflict, forbidden, notFound } from '../errors.ts';
import { decodeCursor, pageInfo, pageQuery, toPage } from '../pagination.ts';
import { defineRoute } from '../route.ts';

// Plan T-13d (docs/adr/0003-module-01-on-the-api-plan.md): who has access to what. Organisation administrators create users, change
// their status and set their company roles. DEFAULTS until the owner decides (D-03), each flagged in the ADR:
//  A-2 the role catalogue is the fixed list in @artify/domain (ROLE_PERMISSIONS); no custom roles;
//  A-3 a new user is created here, not invited by email; their sign-in id (`subject`) is linked later (PATCH) and until then the
//      account cannot sign in;
//  A-4 an administrator cannot lock, disable or demote themselves; users are never deleted, only set LOCKED or DISABLED.

const userDto = z.object({
  id: z.uuid(),
  email: z.string(),
  fullName: z.string(),
  status: z.enum(['ACTIVE', 'LOCKED', 'DISABLED']),
  isTenantAdmin: z.boolean(),
  createdAt: z.iso.datetime(),
  signInLinked: z.boolean(),
  memberships: z.array(z.object({ companyId: z.uuid(), companyCode: z.string(), roles: z.array(z.string()), approvalLimit: z.string().nullable() }))
});

const isUnique = (error: unknown) => (error as { cause?: { code?: string } })?.cause?.code === '23505';
const requireAdmin = (session: { user: { isTenantAdmin: boolean } }) => {
  if (!session.user.isTenantAdmin) throw forbidden('admin_required', 'Only an organisation administrator can do this');
};
/** Every role the domain rules know: the general permission roles plus the roles named by the procure-to-pay, order-to-cash and treasury rules. */
const KNOWN_ROLES = new Set([...Object.keys(ROLE_PERMISSIONS), ...Object.keys(P2P_ROLE_ACTIONS), ...Object.keys(O2C_ROLE_ACTIONS), ...Object.keys(TREASURY_ROLE_ACTIONS)]);
const roleName = z.string().refine(r => KNOWN_ROLES.has(r), 'Unknown role');
const membershipBody = z.object({
  companyId: z.uuid(),
  roles: z.array(roleName).max(20).transform(r => [...new Set(r)]),
  approvalLimit: z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a non-negative amount with up to 3 decimals').nullable().optional()
});
const userSnapshot = (u: typeof users.$inferSelect) => ({ email: u.email, fullName: u.fullName, status: u.status, isTenantAdmin: u.isTenantAdmin, linked: !u.subject.startsWith('pending:') });
const baseUser = z.object({ id: z.uuid(), email: z.string(), fullName: z.string(), status: z.enum(['ACTIVE', 'LOCKED', 'DISABLED']), isTenantAdmin: z.boolean(), createdAt: z.iso.datetime(), signInLinked: z.boolean() });
const toBase = (u: typeof users.$inferSelect) => ({ id: u.id, email: u.email, fullName: u.fullName, status: u.status, isTenantAdmin: u.isTenantAdmin, createdAt: u.createdAt.toISOString(), signInLinked: !u.subject.startsWith('pending:') });

export const userRoutes = (_db: Database) => [
  defineRoute({
    method: 'get',
    url: '/v1/users',
    tag: 'Users',
    summary: 'List the organisation’s users with their company memberships and roles (organisation administrators only)',
    auth: 'user',
    query: pageQuery,
    success: { status: 200, schema: z.object({ data: z.array(userDto), page: pageInfo }) },
    handler: async ({ session, query, db }) => {
      if (!session.user.isTenantAdmin) throw forbidden('admin_required', 'Only an organisation administrator can list users');
      const after = decodeCursor(query.cursor, raw => z.object({ email: z.string() }).parse(raw));
      const scope = eq(users.tenantId, session.tenantId);
      const rows = await db
        .select()
        .from(users)
        .where(after ? and(scope, gt(users.email, after.email)) : scope)
        .orderBy(asc(users.email))
        .limit(query.limit + 1);
      const page = toPage(rows, query.limit, last => ({ email: last.email }));
      const ids = page.data.map(u => u.id);
      const member = ids.length
        ? await db
            .select({ userId: memberships.userId, companyId: memberships.companyId, companyCode: companies.code, roles: memberships.roles, approvalLimit: memberships.approvalLimit })
            .from(memberships)
            .innerJoin(companies, eq(companies.id, memberships.companyId))
            .where(inArray(memberships.userId, ids))
            .orderBy(asc(companies.code))
        : [];
      return {
        data: page.data.map(u => ({
          id: u.id,
          email: u.email,
          fullName: u.fullName,
          status: u.status,
          isTenantAdmin: u.isTenantAdmin,
          createdAt: u.createdAt.toISOString(),
          signInLinked: !u.subject.startsWith('pending:'),
          memberships: member.filter(m => m.userId === u.id).map(m => ({ companyId: m.companyId, companyCode: m.companyCode, roles: m.roles, approvalLimit: m.approvalLimit }))
        })),
        page: page.page
      };
    }
  }),

  defineRoute({
    method: 'post',
    url: '/v1/users',
    tag: 'Users',
    summary: 'Create a user (organisation administrators only); the sign-in id is linked afterwards',
    auth: 'user',
    idempotent: true,
    body: z.object({
      email: z.string().trim().toLowerCase().pipe(z.email()),
      fullName: z.string().trim().min(2).max(200),
      isTenantAdmin: z.boolean().optional()
    }),
    success: { status: 201, schema: baseUser },
    handler: async ({ session, body, db }) => {
      requireAdmin(session);
      try {
        const [created] = await db.insert(users).values({ tenantId: session.tenantId, subject: `pending:${body.email}`, email: body.email, fullName: body.fullName, isTenantAdmin: body.isTenantAdmin ?? false }).returning();
        await writeAudit(db, { tenantId: session.tenantId, companyId: null, actorUserId: session.user.id, actorLabel: session.actorLabel, entity: 'user', entityId: created!.id, action: 'CREATE', after: userSnapshot(created!), requestId: session.requestId });
        return toBase(created!);
      } catch (error) {
        if (isUnique(error)) throw conflict('user_email_taken', `A user with email ${body.email} already exists`);
        throw error;
      }
    }
  }),

  defineRoute({
    method: 'patch',
    url: '/v1/users/:id',
    tag: 'Users',
    summary: 'Change a user’s name, status, administrator flag or linked sign-in id (organisation administrators only)',
    auth: 'user',
    params: z.object({ id: z.uuid() }),
    body: z
      .object({
        fullName: z.string().trim().min(2).max(200).optional(),
        status: z.enum(['ACTIVE', 'LOCKED', 'DISABLED']).optional(),
        isTenantAdmin: z.boolean().optional(),
        subject: z.string().trim().min(3).max(200).optional()
      })
      .refine(v => Object.values(v).some(x => x !== undefined), { message: 'Send at least one field to change' }),
    success: { status: 200, schema: baseUser },
    handler: async ({ session, params, body, db }) => {
      requireAdmin(session);
      if (params.id === session.user.id && ((body.status !== undefined && body.status !== 'ACTIVE') || body.isTenantAdmin === false)) {
        throw new AppError(422, 'self_lockout', 'You cannot lock, disable or demote your own account');
      }
      const [before] = await db.select().from(users).where(and(eq(users.id, params.id), eq(users.tenantId, session.tenantId)));
      if (!before) throw notFound('User');
      try {
        const [after] = await db
          .update(users)
          .set({
            ...(body.fullName !== undefined ? { fullName: body.fullName } : {}),
            ...(body.status !== undefined ? { status: body.status } : {}),
            ...(body.isTenantAdmin !== undefined ? { isTenantAdmin: body.isTenantAdmin } : {}),
            ...(body.subject !== undefined ? { subject: body.subject } : {})
          })
          .where(eq(users.id, before.id))
          .returning();
        await writeAudit(db, { tenantId: session.tenantId, companyId: null, actorUserId: session.user.id, actorLabel: session.actorLabel, entity: 'user', entityId: before.id, action: 'UPDATE', before: userSnapshot(before), after: userSnapshot(after!), requestId: session.requestId });
        return toBase(after!);
      } catch (error) {
        if (isUnique(error)) throw conflict('subject_taken', 'That sign-in id is already linked to another user');
        throw error;
      }
    }
  }),

  defineRoute({
    method: 'post',
    url: '/v1/users/:id/memberships',
    tag: 'Users',
    summary: 'Give a user access to a company with roles and an approval limit, or change them (organisation administrators only)',
    auth: 'user',
    idempotent: true,
    params: z.object({ id: z.uuid() }),
    body: membershipBody,
    success: { status: 200, schema: z.object({ companyId: z.uuid(), roles: z.array(z.string()), approvalLimit: z.string().nullable() }) },
    handler: async ({ session, params, body, db }) => {
      requireAdmin(session);
      const [user] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, params.id), eq(users.tenantId, session.tenantId)));
      const [company] = await db.select({ id: companies.id }).from(companies).where(and(eq(companies.id, body.companyId), eq(companies.tenantId, session.tenantId)));
      if (!user) throw notFound('User');
      if (!company) throw notFound('Company');
      const [before] = await db.select().from(memberships).where(and(eq(memberships.userId, user.id), eq(memberships.companyId, company.id)));
      const approvalLimit = body.approvalLimit ?? null;
      const [after] = before
        ? await db.update(memberships).set({ roles: body.roles, approvalLimit }).where(and(eq(memberships.userId, user.id), eq(memberships.companyId, company.id))).returning()
        : await db.insert(memberships).values({ userId: user.id, companyId: company.id, roles: body.roles, approvalLimit }).returning();
      await writeAudit(db, {
        tenantId: session.tenantId,
        companyId: company.id,
        actorUserId: session.user.id,
        actorLabel: session.actorLabel,
        entity: 'membership',
        entityId: user.id,
        action: before ? 'UPDATE' : 'CREATE',
        before: before ? { roles: before.roles, approvalLimit: before.approvalLimit } : undefined,
        after: { roles: after!.roles, approvalLimit: after!.approvalLimit },
        requestId: session.requestId
      });
      return { companyId: company.id, roles: after!.roles, approvalLimit: after!.approvalLimit };
    }
  }),

  defineRoute({
    method: 'post',
    url: '/v1/users/:id/memberships/:companyId/remove',
    tag: 'Users',
    summary: 'Remove a user’s access to a company (organisation administrators only)',
    auth: 'user',
    idempotent: true,
    params: z.object({ id: z.uuid(), companyId: z.uuid() }),
    success: { status: 200, schema: z.object({ removed: z.boolean() }) },
    handler: async ({ session, params, db }) => {
      requireAdmin(session);
      const removed = await db.delete(memberships).where(and(eq(memberships.userId, params.id), eq(memberships.companyId, params.companyId))).returning();
      if (!removed.length) throw notFound('Membership');
      await writeAudit(db, { tenantId: session.tenantId, companyId: params.companyId, actorUserId: session.user.id, actorLabel: session.actorLabel, entity: 'membership', entityId: params.id, action: 'DELETE', before: { roles: removed[0]!.roles, approvalLimit: removed[0]!.approvalLimit }, requestId: session.requestId });
      return { removed: true };
    }
  }),

  defineRoute({
    method: 'get',
    url: '/v1/roles',
    tag: 'Users',
    summary: 'The role catalogue: what each role may do, and how many memberships you can see use it',
    auth: 'user',
    success: {
      status: 200,
      schema: z.object({
        permissions: z.array(z.string()),
        data: z.array(z.object({ role: z.string(), permissions: z.array(z.string()), memberCount: z.number().int() }))
      })
    },
    handler: async ({ db }) => {
      // The database only returns memberships the caller may see (their companies, or all for an administrator).
      const rows = await db.select({ roles: memberships.roles }).from(memberships);
      const counts = new Map<string, number>();
      for (const r of rows) for (const role of r.roles) counts.set(role, (counts.get(role) ?? 0) + 1);
      const names = [...new Set([...KNOWN_ROLES, ...counts.keys()])].sort();
      return {
        permissions: [...PERMISSIONS],
        data: names.map(role => ({ role, permissions: [...(ROLE_PERMISSIONS[role] ?? [])], memberCount: counts.get(role) ?? 0 }))
      };
    }
  })
];
