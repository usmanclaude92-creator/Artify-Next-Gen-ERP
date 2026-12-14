import { z } from 'zod';
import type { companies } from '../db/schema.ts';

export const companyStatus = z.enum(['ACTIVE', 'SUSPENDED', 'CLOSED']);

export const companyDto = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  country: z.string(),
  baseCurrency: z.string().length(3),
  status: companyStatus,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime()
});
export type CompanyDto = z.infer<typeof companyDto>;

export const toCompanyDto = (row: typeof companies.$inferSelect): CompanyDto => ({
  id: row.id,
  code: row.code,
  name: row.name,
  country: row.country,
  baseCurrency: row.baseCurrency,
  status: row.status,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString()
});
