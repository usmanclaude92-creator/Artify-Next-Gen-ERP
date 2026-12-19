import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { can } from '@artify/domain';
import { writeAudit } from '../db/audit.ts';
import type { Database } from '../db/connect.ts';
import { branches, companies } from '../db/schema.ts';
import { conflict, forbidden, notFound } from '../errors.ts';
import { decodeCursor, pageInfo, pageQuery, toPage } from '../pagination.ts';
import { defineRoute } from '../route.ts';
import type { Session } from '../session.ts';

// Plan T-13e, first slice: branches of a company. DEFAULTS until the owner decides (flagged in docs/adr/0003):
//  A-1 a branch belongs to exactly one company; code unique within the company;
//  A-5 an organisation administrator, or anyone with ADMIN in the active company, may create and change branches;
//  A-6 branches are never deleted, only set inactive; a company cannot be closed while a branch is active is NOT enforced on the server yet.

const branchDto = z.object({
  id: z.uuid(),
  companyId: z.uuid(),
  companyCode: z.string(),
  code: z.string(),
  name: z.string(),
  manager: z.string(),
  address: z.string(),
  phone: z.string(),
  email: z.string(),
  isTaxBranch: z.boolean(),
  isActive: z.boolean(),
  createdAt: z.iso.datetime()
});

const fields = {
  name: z.string().trim().min(2).max(200),
  manager: z.string().trim().max(200),
  address: z.string().trim().max(500),
  phone: z.string().trim().max(50),
  email: z.string().trim().max(200),
  isTaxBranch: z.boolean(),
  isActive: z.boolean()
};

const toDto = (b: typeof branches.$inferSelect, companyCode: string) => ({
  id: b.id,
  companyId: b.companyId,
  companyCode,
  code: b.code,
  name: b.name,
  manager: b.manager,
  address: b.address,
  phone: b.phone,
  email: b.email,
  isTaxBranch: b.isTaxBranch,
  isActive: b.isActive,
  createdAt: b.createdAt.toISOString()
});
const snapshot = (b: typeof branches.$inferSelect) => ({ code: b.code, name: b.name, manager: b.manager, address: b.address, phone: b.phone, email: b.email, isTaxBranch: b.isTaxBranch, isActive: b.isActive });

const mayManage = (session: Session, companyId: string) => {
  if (session.user.isTenantAdmin) return;
  if (session.companyId === companyId && session.principal && can(session.principal, 'ADMIN')) return;
  throw forbidden('permission_denied', 'Only an organisation administrator or a company administrator can manage branches');
};
const isUnique = (error: unknown) => (error as { cause?: { code?: string } })?.cause?.code === '23505';

export const branchRoutes = (_db: Database) => [
  defineRoute({
    method: 'get',
    url: '/v1/branches',
    tag: 'Branches',
    summary: 'Branches of the active company (an organisation administrator without an active company sees all companies)',
    auth: 'user',
    query: pageQuery,
    success: { status: 200, schema: z.object({ data: z.array(branchDto), page: pageInfo }) },
    handler: async ({ session, query, db }) => {
      const after = decodeCursor(query.cursor, raw => z.object({ key: z.string() }).parse(raw));
      const rows = await db
        .select({ b: branches, companyCode: companies.code })
        .from(branches)
        .innerJoin(companies, eq(companies.id, branches.companyId))
        .where(eq(branches.tenantId, session.tenantId))
        .orderBy(asc(companies.code), asc(branches.code));
      const flat = rows.map(r => ({ ...toDto(r.b, r.companyCode), key: sqlKey(r.companyCode, r.b.code) }));
      const rest = after ? flat.filter(r => r.key > after.key) : flat;
      const page = toPage(rest.slice(0, query.limit + 1), query.limit, last => ({ key: last.key }));
      return { data: page.data.map(({ key: _k, ...dto }) => dto), page: page.page };
    }
  }),

  defineRoute({
    method: 'post',
    url: '/v1/branches',
    tag: 'Branches',
    summary: 'Create a branch of a company',
    auth: 'user',
    idempotent: true,
    body: z.object({
      companyId: z.uuid(),
      code: z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9-]+$/, 'Use letters, numbers and hyphens only'),
      name: fields.name,
      manager: fields.manager.default(''),
      address: fields.address.default(''),
      phone: fields.phone.default(''),
      email: fields.email.default(''),
      isTaxBranch: fields.isTaxBranch.default(false)
    }),
    success: { status: 201, schema: branchDto },
    handler: async ({ session, body, db }) => {
      mayManage(session, body.companyId);
      const [company] = await db.select({ id: companies.id, code: companies.code }).from(companies).where(and(eq(companies.id, body.companyId), eq(companies.tenantId, session.tenantId)));
      if (!company) throw notFound('Company');
      try {
        const [created] = await db.insert(branches).values({ ...body, tenantId: session.tenantId }).returning();
        await writeAudit(db, { tenantId: session.tenantId, companyId: company.id, actorUserId: session.user.id, actorLabel: session.actorLabel, entity: 'branch', entityId: created!.id, action: 'CREATE', after: snapshot(created!), requestId: session.requestId });
        return toDto(created!, company.code);
      } catch (error) {
        if (isUnique(error)) throw conflict('branch_code_taken', `Branch code ${body.code} is already used in this company`);
        throw error;
      }
    }
  }),

  defineRoute({
    method: 'patch',
    url: '/v1/branches/:id',
    tag: 'Branches',
    summary: 'Change a branch (code and company never change); set it inactive instead of deleting',
    auth: 'user',
    params: z.object({ id: z.uuid() }),
    body: z
      .object({ name: fields.name, manager: fields.manager, address: fields.address, phone: fields.phone, email: fields.email, isTaxBranch: fields.isTaxBranch, isActive: fields.isActive })
      .partial()
      .refine(v => Object.values(v).some(x => x !== undefined), { message: 'Send at least one field to change' }),
    success: { status: 200, schema: branchDto },
    handler: async ({ session, params, body, db }) => {
      const [row] = await db
        .select({ b: branches, companyCode: companies.code })
        .from(branches)
        .innerJoin(companies, eq(companies.id, branches.companyId))
        .where(and(eq(branches.id, params.id), eq(branches.tenantId, session.tenantId)));
      if (!row) throw notFound('Branch');
      mayManage(session, row.b.companyId);
      const [after] = await db.update(branches).set({ ...body, updatedAt: new Date() }).where(eq(branches.id, row.b.id)).returning();
      await writeAudit(db, { tenantId: session.tenantId, companyId: row.b.companyId, actorUserId: session.user.id, actorLabel: session.actorLabel, entity: 'branch', entityId: row.b.id, action: 'UPDATE', before: snapshot(row.b), after: snapshot(after!), requestId: session.requestId });
      return toDto(after!, row.companyCode);
    }
  })
];

const sqlKey = (companyCode: string, code: string) => `${companyCode}\u0000${code}`;
