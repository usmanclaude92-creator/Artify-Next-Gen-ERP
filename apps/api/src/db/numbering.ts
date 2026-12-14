import { and, eq, sql } from 'drizzle-orm';
import { formatDocumentNumber } from '@artify/domain';
import { numberSeries } from './schema.ts';
import type { Executor } from './audit.ts';

/**
 * Allocates the next document number for a company, for example JV-2026-0045.
 * One atomic UPDATE ... RETURNING takes the counter, so concurrent callers never get the same number.
 * Run it inside the posting transaction: if that transaction rolls back, the number is released
 * and the sequence has no gap.
 */
export async function allocateNumber(executor: Executor, companyId: string, documentType: string, year?: number): Promise<string> {
  const rows = await executor
    .update(numberSeries)
    .set({ nextValue: sql`${numberSeries.nextValue} + 1` })
    .where(and(eq(numberSeries.companyId, companyId), eq(numberSeries.documentType, documentType)))
    .returning({ prefix: numberSeries.prefix, padding: numberSeries.padding, issued: sql<number>`${numberSeries.nextValue} - 1` });
  const row = rows[0];
  if (!row) throw new Error(`No number series for ${documentType} in company ${companyId}`);
  return formatDocumentNumber(row.prefix, row.issued, row.padding, year);
}
