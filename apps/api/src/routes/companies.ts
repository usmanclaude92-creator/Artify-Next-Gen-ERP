import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { writeAudit } from '../db/audit.ts';
import type { Database } from '../db/connect.ts';
import { companies, currencies } from '../db/schema.ts';
import { AppError, conflict, forbidden, notFound } from '../errors.ts';
import { decodeCursor, pageInfo, pageQuery, toPage } from '../pagination.ts';
import { defineRoute } from '../route.ts';
import type { Session } from '../session.ts';
import { companyDto, companyStatus, toCompanyDto } from './dto.ts';

const requireTenantAdmin = (session: Session) => {
  if (!session.user.isTenantAdmin) throw forbidden('admin_required', 'Only an organisation administrator can do this');
};

const isUniqueViolation = (error: unknown) => (error as { cause?: { code?: string } })?.cause?.code === '23505';

const createBody = z.object({
  code: z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9-]+$/, 'Use letters, numbers and hyphens only'),
  name: z.string().trim().min(2).max(200),
  country: z.string().trim().min(2).max(100),
  baseCurrency: z.string().length(3).transform(v => v.toUpperCase())
});

const patchBody = z
  .object({ name: z.string().trim().min(2).max(200).optional(), status: companyStatus.optional() })
  .refine(v => v.name !== undefined || v.status !== undefined, { message: 'Send at least one field to change' });

const snapshot = (c: typeof companies.$inferSelect) => ({ code: c.code, name: c.name, country: c.country, baseCurrency: c.baseCurrency, status: c.status });

export const companyRoutes = (db: Database) => [
  defineRoute({
    method: 'get',
    url: '/v1/companies',
    tag: 'Companies',
    summary: 'List the companies you can access (all of them for an organisation administrator)',
    auth: 'user',
    query: pageQuery,
    success: { status: 200, schema: z.object({ data: z.array(companyDto), page: pageInfo }) },
    handler: async ({ session, query, db }) => {
      const after = decodeCursor(query.cursor, raw => z.object({ code: z.string() }).parse(raw));
      const scope = session.user.isTenantAdmin
        ? eq(companies.tenantId, session.tenantId)
        : and(eq(companies.tenantId, session.tenantId), inArray(companies.id, session.memberships.map(m => m.companyId).concat('00000000-0000-0000-0000-000000000000')));
      const rows = await db
        .select()
        .from(companies)
        .where(after ? and(scope, gt(companies.code, after.code)) : scope)
        .orderBy(asc(companies.code))
        .limit(query.limit + 1);
      const page = toPage(rows, query.limit, last => ({ code: last.code }));
      return { data: page.data.map(toCompanyDto), page: page.page };
    }
  }),

  defineRoute({
    method: 'post',
    url: '/v1/companies',
    tag: 'Companies',
    summary: 'Create a company (organisation administrators only)',
    auth: 'user',
    idempotent: true,
    body: createBody,
    success: { status: 201, schema: companyDto },
    handler: async ({ session, body, db }) => {
      requireTenantAdmin(session);
      const [currency] = await db.select().from(currencies).where(eq(currencies.code, body.baseCurrency));
      if (!currency) throw new AppError(422, 'unknown_currency', `Currency ${body.baseCurrency} is not supported`);
      try {
        return toCompanyDto(
          await db.transaction(async tx => {
            const [created] = await tx.insert(companies).values({ ...body, tenantId: session.tenantId }).returning();
            await writeAudit(tx, {
              tenantId: session.tenantId,
              companyId: created!.id,
              actorUserId: session.user.id,
              actorLabel: session.actorLabel,
              entity: 'company',
              entityId: created!.id,
              action: 'CREATE',
              after: snapshot(created!),
              requestId: session.requestId
            });
            return created!;
          })
        );
      } catch (error) {
        if (isUniqueViolation(error)) throw conflict('company_code_taken', `A company with code ${body.code} already exists`);
        throw error;
      }
    }
  }),

  defineRoute({
    method: 'patch',
    url: '/v1/companies/:id',
    tag: 'Companies',
    summary: 'Rename a company or change its status (organisation administrators only)',
    auth: 'user',
    params: z.object({ id: z.uuid() }),
    body: patchBody,
    success: { status: 200, schema: companyDto },
    handler: async ({ session, params, body, db }) => {
      requireTenantAdmin(session);
      return toCompanyDto(
        await db.transaction(async tx => {
          const [before] = await tx.select().from(companies).where(and(eq(companies.id, params.id), eq(companies.tenantId, session.tenantId)));
          if (!before) throw notFound('Company');
          const [after] = await tx
            .update(companies)
            .set({ ...(body.name !== undefined ? { name: body.name } : {}), ...(body.status !== undefined ? { status: body.status } : {}), updatedAt: new Date() })
            .where(eq(companies.id, before.id))
            .returning();
          await writeAudit(tx, {
            tenantId: session.tenantId,
            companyId: before.id,
            actorUserId: session.user.id,
            actorLabel: session.actorLabel,
            entity: 'company',
            entityId: before.id,
            action: 'UPDATE',
            before: snapshot(before),
            after: snapshot(after!),
            requestId: session.requestId
          });
          return after!;
        })
      );
    }
  })
];
