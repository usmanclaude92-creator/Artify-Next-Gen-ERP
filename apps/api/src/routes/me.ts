import { eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { permissionsOf } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { companies } from '../db/schema.ts';
import { defineRoute } from '../route.ts';

export const meRoute = (db: Database) =>
  defineRoute({
    method: 'get',
    url: '/v1/me',
    tag: 'Session',
    summary: 'The signed-in user, the companies they can work in and their roles there',
    auth: 'user',
    success: {
      status: 200,
      schema: z.object({
        user: z.object({ id: z.uuid(), email: z.string(), fullName: z.string(), isTenantAdmin: z.boolean() }),
        companies: z.array(z.object({ id: z.uuid(), code: z.string(), name: z.string(), roles: z.array(z.string()), approvalLimit: z.string().nullable() })),
        activeCompanyId: z.uuid().nullable(),
        /** Permissions the server grants in the active company. For display only: every action is checked again on the server. */
        permissions: z.array(z.string()),
        session: z.object({ mfa: z.boolean(), expiresAt: z.iso.datetime() })
      })
    },
    handler: async ({ session, db }) => {
      const ids = session.memberships.map(m => m.companyId);
      const rows = session.user.isTenantAdmin
        ? await db.select().from(companies).where(eq(companies.tenantId, session.tenantId)).orderBy(companies.code)
        : ids.length
          ? await db.select().from(companies).where(inArray(companies.id, ids)).orderBy(companies.code)
          : [];
      const byCompany = new Map(session.memberships.map(m => [m.companyId, m]));
      return {
        user: session.user,
        companies: rows.map(c => ({
          id: c.id,
          code: c.code,
          name: c.name,
          roles: byCompany.get(c.id)?.roles ?? ['admin'],
          approvalLimit: byCompany.get(c.id)?.approvalLimit ?? null
        })),
        activeCompanyId: session.companyId ?? null,
        permissions: session.principal ? [...permissionsOf(session.principal.roles)].sort() : [],
        session: { mfa: session.identity.mfa, expiresAt: new Date(session.identity.expiresAt * 1000).toISOString() }
      };
    }
  });
