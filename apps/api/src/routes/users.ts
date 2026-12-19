import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { PERMISSIONS, ROLE_PERMISSIONS } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { companies, memberships, users } from '../db/schema.ts';
import { forbidden } from '../errors.ts';
import { decodeCursor, pageInfo, pageQuery, toPage } from '../pagination.ts';
import { defineRoute } from '../route.ts';

// Plan T-13 (docs/adr/0003-module-01-on-the-api-plan.md), read-only slice: who has access to what. Nothing here changes a user,
// a role or a membership; that needs the role catalogue and invitation rules the owner has not defined yet (D-03).

const userDto = z.object({
  id: z.uuid(),
  email: z.string(),
  fullName: z.string(),
  status: z.enum(['ACTIVE', 'LOCKED', 'DISABLED']),
  isTenantAdmin: z.boolean(),
  createdAt: z.iso.datetime(),
  memberships: z.array(z.object({ companyId: z.uuid(), companyCode: z.string(), roles: z.array(z.string()), approvalLimit: z.string().nullable() }))
});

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
          memberships: member.filter(m => m.userId === u.id).map(m => ({ companyId: m.companyId, companyCode: m.companyCode, roles: m.roles, approvalLimit: m.approvalLimit }))
        })),
        page: page.page
      };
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
      const names = [...new Set([...Object.keys(ROLE_PERMISSIONS), ...counts.keys()])].sort();
      return {
        permissions: [...PERMISSIONS],
        data: names.map(role => ({ role, permissions: [...(ROLE_PERMISSIONS[role] ?? [])], memberCount: counts.get(role) ?? 0 }))
      };
    }
  })
];
