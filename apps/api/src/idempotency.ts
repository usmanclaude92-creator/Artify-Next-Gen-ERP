import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Database } from './db/connect.ts';
import { idempotencyKeys } from './db/schema.ts';
import { AppError, badRequest, conflict } from './errors.ts';

export const hashRequest = (method: string, url: string, body: unknown) =>
  createHash('sha256').update(`${method} ${url}\n${JSON.stringify(body ?? null)}`).digest('hex');

export interface IdempotentResult {
  status: number;
  body: unknown;
  replayed: boolean;
}

/**
 * Makes a POST safe to retry. The first request with a key runs and its response is stored; a retry with
 * the same key and the same request returns that stored response instead of running again (so a payment
 * or posting is never done twice); the same key with a different request is rejected.
 * Failed requests are not stored, so they can be retried with the same key.
 */
export async function runIdempotent(
  db: Database,
  opts: { tenantId: string; /** Keys are private to this scope (the user), so one user can never replay another's stored response. */ scope?: string; key: string | undefined; method: string; url: string; body: unknown; successStatus: number },
  execute: () => Promise<unknown>
): Promise<IdempotentResult> {
  const { tenantId } = opts;
  if (!opts.key) throw badRequest('idempotency_key_required', 'An Idempotency-Key header is required for this request');
  if (opts.key.length > 200) throw badRequest('idempotency_key_invalid', 'The Idempotency-Key header is too long');
  const key = opts.scope ? `${opts.scope}:${opts.key}` : opts.key;
  const requestHash = hashRequest(opts.method, opts.url, opts.body);

  const inserted = await db.insert(idempotencyKeys).values({ tenantId, key, requestHash }).onConflictDoNothing().returning({ key: idempotencyKeys.key });
  if (inserted.length === 0) {
    const [existing] = await db.select().from(idempotencyKeys).where(and(eq(idempotencyKeys.tenantId, tenantId), eq(idempotencyKeys.key, key)));
    if (!existing) return runIdempotent(db, opts, execute); // deleted in between: try again
    if (existing.requestHash !== requestHash) {
      throw new AppError(422, 'idempotency_key_reuse', 'This Idempotency-Key was already used for a different request');
    }
    if (existing.statusCode === null) throw conflict('request_in_progress', 'The original request with this key is still being processed');
    return { status: existing.statusCode, body: existing.responseBody, replayed: true };
  }

  try {
    const body = await execute();
    await db
      .update(idempotencyKeys)
      .set({ statusCode: opts.successStatus, responseBody: body as never })
      .where(and(eq(idempotencyKeys.tenantId, tenantId), eq(idempotencyKeys.key, key)));
    return { status: opts.successStatus, body, replayed: false };
  } catch (error) {
    await db.delete(idempotencyKeys).where(and(eq(idempotencyKeys.tenantId, tenantId), eq(idempotencyKeys.key, key)));
    throw error;
  }
}
