import { z } from 'zod';
import { badRequest } from './errors.ts';

export const pageQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().optional()
});

export const pageInfo = z.object({ limit: z.number().int(), nextCursor: z.string().nullable() });

export function encodeCursor(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

export function decodeCursor<T>(cursor: string | undefined, parse: (raw: unknown) => T): T | undefined {
  if (!cursor) return undefined;
  try {
    return parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
  } catch {
    throw badRequest('invalid_cursor', 'The pagination cursor is not valid');
  }
}

/** Query for `limit + 1` rows, then pass them here: it trims the extra row and builds the next cursor. */
export function toPage<T>(rows: T[], limit: number, cursorOf: (last: T) => unknown) {
  const hasMore = rows.length > limit;
  const data = hasMore ? rows.slice(0, limit) : rows;
  const last = data[data.length - 1];
  return { data, page: { limit, nextCursor: hasMore && last ? encodeCursor(cursorOf(last)) : null } };
}
