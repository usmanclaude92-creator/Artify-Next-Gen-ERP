import { and, asc, eq, lte } from 'drizzle-orm';
import { dueRuns, prepareJournalLines, type JournalLineInput, type RecurringFrequency } from '@artify/domain';
import { writeAudit } from '../db/audit.ts';
import type { Database } from '../db/connect.ts';
import { recurringJournals } from '../db/schema.ts';
import { AppError, notFound } from '../errors.ts';
import type { Session } from '../session.ts';
import { createJournal, ledgerContext, refused, type CreateJournalInput } from './ledger.ts';

// Plan T-16g: recurring journals (default D-39). A template creates a DRAFT journal on each due date; drafts are posted like
// any other journal, so the period and approval rules (D-31, D-36) still apply. Nothing is posted automatically.

type Template = typeof recurringJournals.$inferSelect;

const templateDto = (t: Template) => ({
  id: t.id,
  name: t.name,
  voucherType: t.voucherType,
  reference: t.reference,
  narration: t.narration,
  lines: t.lines as JournalLineInput[],
  frequency: t.frequency,
  dayOfMonth: t.dayOfMonth,
  nextRunDate: t.nextRunDate,
  endDate: t.endDate,
  isActive: t.isActive,
  lastRunAt: t.lastRunAt?.toISOString() ?? null,
  createdByLabel: t.createdByLabel
});

export async function listTemplates(db: Database, companyId: string) {
  return (await db.select().from(recurringJournals).where(eq(recurringJournals.companyId, companyId)).orderBy(asc(recurringJournals.nextRunDate), asc(recurringJournals.name))).map(templateDto);
}

const auditTemplate = (tx: Database, session: Session, companyId: string, id: string, action: string, before: unknown, after: unknown) =>
  writeAudit(tx, { tenantId: session.tenantId, companyId, actorUserId: session.user.id, actorLabel: session.actorLabel, entity: 'recurring_journal', entityId: id, action, before, after, requestId: session.requestId });

export interface TemplateInput {
  name: string;
  voucherType: CreateJournalInput['voucherType'];
  reference: string;
  narration: string;
  lines: JournalLineInput[];
  frequency: RecurringFrequency;
  startDate: string;
  endDate?: string;
}

/** Stores a template after checking its lines would post as they stand (balanced, active posting accounts, rates in force). */
export async function createTemplate(db: Database, session: Session, companyId: string, input: TemplateInput) {
  if (input.endDate && input.endDate < input.startDate) throw refused(['The end date is before the start date']);
  const prepared = prepareJournalLines(input.lines, await ledgerContext(db, companyId, input.startDate), { post: true, voucherType: input.voucherType });
  if (!prepared.ok) throw refused(prepared.errors);
  return db.transaction(async tx => {
    const [row] = await tx
      .insert(recurringJournals)
      .values({
        tenantId: session.tenantId,
        companyId,
        name: input.name,
        voucherType: input.voucherType,
        reference: input.reference,
        narration: input.narration,
        lines: input.lines,
        frequency: input.frequency,
        dayOfMonth: Number(input.startDate.slice(8, 10)),
        nextRunDate: input.startDate,
        endDate: input.endDate ?? null,
        createdBy: session.user.id,
        createdByLabel: session.actorLabel
      })
      .returning();
    await auditTemplate(tx, session, companyId, row!.id, 'CREATE', null, { name: input.name, frequency: input.frequency, startDate: input.startDate, endDate: input.endDate ?? null, total: prepared.totalDebit });
    return templateDto(row!);
  });
}

export async function setTemplateActive(db: Database, session: Session, companyId: string, id: string, isActive: boolean) {
  return db.transaction(async tx => {
    const [before] = await tx.select().from(recurringJournals).where(and(eq(recurringJournals.id, id), eq(recurringJournals.companyId, companyId)));
    if (!before) throw notFound('Recurring journal');
    const [row] = await tx.update(recurringJournals).set({ isActive }).where(eq(recurringJournals.id, id)).returning();
    await auditTemplate(tx, session, companyId, id, isActive ? 'ACTIVATE' : 'DEACTIVATE', { isActive: before.isActive }, { isActive });
    return templateDto(row!);
  });
}

/**
 * Creates the drafts that are due up to `asOf` (default today) for every active template, at most 24 per template per run.
 * A template whose lines no longer pass the rules is skipped and reported, and stays due. Finished templates are deactivated.
 */
export async function runDueTemplates(db: Database, session: Session, companyId: string, asOf: string) {
  const created: { templateId: string; template: string; journalId: string; number: string; postingDate: string }[] = [];
  const skipped: { templateId: string; template: string; runDate: string; errors: string[] }[] = [];
  const due = await db
    .select({ id: recurringJournals.id })
    .from(recurringJournals)
    .where(and(eq(recurringJournals.companyId, companyId), eq(recurringJournals.isActive, true), lte(recurringJournals.nextRunDate, asOf)))
    .orderBy(asc(recurringJournals.nextRunDate));
  for (const { id } of due) {
    await db.transaction(async tx => {
      const [t] = await tx.select().from(recurringJournals).where(eq(recurringJournals.id, id)).for('update');
      if (!t || !t.isActive || t.nextRunDate > asOf) return; // another run took it meanwhile
      const runs = dueRuns(t.nextRunDate, asOf, t.frequency, t.dayOfMonth, t.endDate);
      for (const date of runs.dates) {
        try {
          const journal = await createJournal(tx, session, companyId, {
            voucherType: t.voucherType,
            voucherDate: date,
            postingDate: date,
            reference: t.reference || `REC-${t.name}`.slice(0, 100),
            narration: `${t.narration} (${date})`,
            lines: t.lines as JournalLineInput[],
            post: false
          });
          created.push({ templateId: t.id, template: t.name, journalId: journal.id, number: journal.number, postingDate: date });
        } catch (error) {
          if (!(error instanceof AppError)) throw error;
          skipped.push({ templateId: t.id, template: t.name, runDate: date, errors: (error.extra as { errors?: { message: string }[] } | undefined)?.errors?.map(e => e.message) ?? [error.message] });
          break;
        }
      }
      const advanced = created.filter(c => c.templateId === t.id);
      if (advanced.length === 0) return;
      const following = dueRuns(advanced[advanced.length - 1]!.postingDate, advanced[advanced.length - 1]!.postingDate, t.frequency, t.dayOfMonth, null).next;
      const finished = !!t.endDate && following > t.endDate;
      await tx.update(recurringJournals).set({ nextRunDate: following, isActive: !finished, lastRunAt: new Date() }).where(eq(recurringJournals.id, t.id));
      await auditTemplate(tx, session, companyId, t.id, 'RUN', { nextRunDate: t.nextRunDate }, { created: advanced.map(c => c.number), nextRunDate: following, finished });
    });
  }
  return { asOf, created, skipped };
}
