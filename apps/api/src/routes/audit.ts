import { and, desc, eq, lt } from 'drizzle-orm';
import { z } from 'zod';
import { can } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { auditLog } from '../db/schema.ts';
import { forbidden } from '../errors.ts';
import { decodeCursor, pageInfo, toPage } from '../pagination.ts';
import { defineRoute } from '../route.ts';

const query = z.object({
  entity: z.string().optional(),
  entityId: z.string().optional(),
  companyId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().optional()
});

const entryDto = z.object({
  id: z.number().int(),
  at: z.iso.datetime(),
  actor: z.string(),
  entity: z.string(),
  entityId: z.string(),
  action: z.string(),
  companyId: z.uuid().nullable(),
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
  requestId: z.string().nullable()
});

export const auditRoutes = (db: Database) => [
  defineRoute({
    method: 'get',
    url: '/v1/audit-log',
    tag: 'Audit',
    summary: 'Read the audit trail, newest first. Organisation admins see everything; others need admin rights in the active company.',
    auth: 'user',
    query,
    success: { status: 200, schema: z.object({ data: z.array(entryDto), page: pageInfo }) },
    handler: async ({ session, query: q }) => {
      let scopeCompany = q.companyId;
      if (!session.user.isTenantAdmin) {
        if (!session.principal || !can(session.principal, 'ADMIN')) {
          throw forbidden('audit_access_denied', 'Reading the audit trail needs admin rights in the active company');
        }
        scopeCompany = session.principal.companyId;
      }
      const after = decodeCursor(q.cursor, raw => z.object({ id: z.number().int() }).parse(raw));
      const filters = [
        eq(auditLog.tenantId, session.tenantId),
        scopeCompany ? eq(auditLog.companyId, scopeCompany) : undefined,
        q.entity ? eq(auditLog.entity, q.entity) : undefined,
        q.entityId ? eq(auditLog.entityId, q.entityId) : undefined,
        after ? lt(auditLog.id, after.id) : undefined
      ].filter(Boolean);
      const rows = await db.select().from(auditLog).where(and(...filters)).orderBy(desc(auditLog.id)).limit(q.limit + 1);
      const page = toPage(rows, q.limit, last => ({ id: last.id }));
      return {
        data: page.data.map(r => ({
          id: r.id,
          at: r.at.toISOString(),
          actor: r.actorLabel,
          entity: r.entity,
          entityId: r.entityId,
          action: r.action,
          companyId: r.companyId,
          before: r.before ?? null,
          after: r.after ?? null,
          requestId: r.requestId
        })),
        page: page.page
      };
    }
  })
];
