import { auditLog } from './schema.ts';
import type { Database } from './connect.ts';

/** A transaction handle or the database itself: whatever `.insert()` can run on. */
export type Executor = Pick<Database, 'insert' | 'select' | 'update' | 'execute'>;

export interface AuditEntry {
  tenantId: string;
  companyId?: string | null;
  actorUserId?: string | null;
  actorLabel: string;
  entity: string;
  entityId: string;
  action: string;
  before?: unknown;
  after?: unknown;
  requestId?: string | null;
}

/**
 * Writes one audit row. Call it inside the same transaction as the change it describes, so a change
 * and its audit record either both happen or neither does.
 */
export async function writeAudit(executor: Executor, entry: AuditEntry): Promise<void> {
  await executor.insert(auditLog).values({
    tenantId: entry.tenantId,
    companyId: entry.companyId ?? null,
    actorUserId: entry.actorUserId ?? null,
    actorLabel: entry.actorLabel,
    entity: entry.entity,
    entityId: entry.entityId,
    action: entry.action,
    before: entry.before ?? null,
    after: entry.after ?? null,
    requestId: entry.requestId ?? null
  });
}
