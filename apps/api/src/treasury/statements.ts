import { createHash } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import {
  autoMatch,
  compareDecimal,
  csvMappingErrors,
  manualMatchErrors,
  normalizeDecimal,
  parseCsvStatement,
  parseMt940,
  reconciliationFigures,
  statementErrors,
  statementFingerprint,
  subtractDecimal,
  sumDecimal,
  type CsvStatementMapping,
  type ParsedStatementLine,
  type ReconciliationFigures,
  type StatementHeader
} from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { bankMatchItems, bankMatches, bankReconciliations, bankStatementFormats, bankStatementLines, bankStatements, journalEntries, journalLines } from '../db/schema.ts';
import { conflict, forbidden, notFound } from '../errors.ts';
import type { Session } from '../session.ts';
import { chequeNumbersOfJournals } from './cheques.ts';
import { getBankAccount } from './banks.ts';
import { baseCurrencyOf, treasuryAudit, treasuryRefused } from './common.ts';

// Bank statements, matching and reconciliation (plan T-19b, ADR 0008 section 19, defaults D-139 to D-147). Statement files are
// parsed as text by `@artify/domain`, never executed; statements and their lines are insert-only. Matching pairs statement lines
// with posted journal lines of the bank account's GL account (payments, receipts and their reversals); a reconciliation is prepared
// by one person and signed off by another, and is final once signed. The database repeats every rule (migration 0039).

type Statement = typeof bankStatements.$inferSelect;
type Reconciliation = typeof bankReconciliations.$inferSelect;

const isUnique = (error: unknown) => (error as { cause?: { code?: string }; code?: string })?.cause?.code === '23505' || (error as { code?: string })?.code === '23505';
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

// ---------- CSV formats (D-139) ----------

const formatDto = (f: typeof bankStatementFormats.$inferSelect): CsvStatementMapping & { updatedByLabel: string } => ({
  delimiter: f.delimiter === 'SEMICOLON' ? ';' : ',',
  hasHeader: f.hasHeader,
  dateFormat: f.dateFormat as CsvStatementMapping['dateFormat'],
  dateColumn: f.dateColumn,
  valueDateColumn: f.valueDateColumn,
  amountColumn: f.amountColumn,
  debitColumn: f.debitColumn,
  creditColumn: f.creditColumn,
  referenceColumn: f.referenceColumn,
  counterpartyColumn: f.counterpartyColumn,
  descriptionColumn: f.descriptionColumn,
  updatedByLabel: f.updatedByLabel
});

export async function getStatementFormat(db: Database, companyId: string, accountId: string) {
  await getBankAccount(db, companyId, accountId);
  const [f] = await db.select().from(bankStatementFormats).where(eq(bankStatementFormats.bankAccountId, accountId));
  return f ? formatDto(f) : null;
}

export async function putStatementFormat(db: Database, session: Session, companyId: string, accountId: string, input: CsvStatementMapping) {
  const errors = csvMappingErrors(input);
  if (errors.length) throw treasuryRefused(errors);
  return db.transaction(async tx => {
    const a = await getBankAccount(tx, companyId, accountId, true);
    if (a.status !== 'ACTIVE') throw treasuryRefused([`${a.code} is closed`]);
    const values = {
      delimiter: input.delimiter === ';' ? 'SEMICOLON' : 'COMMA',
      hasHeader: input.hasHeader,
      dateFormat: input.dateFormat,
      dateColumn: input.dateColumn,
      valueDateColumn: input.valueDateColumn ?? null,
      amountColumn: input.amountColumn ?? null,
      debitColumn: input.debitColumn ?? null,
      creditColumn: input.creditColumn ?? null,
      referenceColumn: input.referenceColumn ?? null,
      counterpartyColumn: input.counterpartyColumn ?? null,
      descriptionColumn: input.descriptionColumn ?? null,
      updatedBy: session.user.id,
      updatedByLabel: session.actorLabel
    };
    const [before] = await tx.select().from(bankStatementFormats).where(eq(bankStatementFormats.bankAccountId, accountId));
    const [after] = before
      ? await tx.update(bankStatementFormats).set(values).where(eq(bankStatementFormats.id, before.id)).returning()
      : await tx.insert(bankStatementFormats).values({ tenantId: session.tenantId, companyId, bankAccountId: accountId, ...values }).returning();
    const dto = formatDto(after!);
    await treasuryAudit(tx, session, companyId, 'bank_statement_format', after!.id, before ? 'UPDATE' : 'CREATE', before ? formatDto(before) : null, { ...dto, bankAccount: a.code });
    return dto;
  });
}

// ---------- book side (D-144) ----------

/** The posted balance of a GL account before a date (debit positive), as the database computes it. */
async function bookBalanceBefore(db: Database, glAccountId: string, date: string): Promise<string> {
  const result = await db.execute(sql`select bank_book_balance_before(${glAccountId}::uuid, ${date}::date)::text as balance`);
  return (result as unknown as { rows: { balance: string }[] }).rows[0]?.balance ?? '0';
}

export interface BookLine {
  id: string;
  date: string;
  amount: string;
  journalId: string;
  journalNumber: string;
  voucherType: string;
  reference: string;
  narration: string;
}

/** Posted journal lines of the bank GL account between two posting dates, matched or not. */
async function bookLines(db: Database, glAccountId: string, range: { from?: string | undefined; to?: string | undefined }, scale: number): Promise<BookLine[]> {
  const filters = [eq(journalLines.accountId, glAccountId), eq(journalEntries.status, 'POSTED')];
  if (range.from) filters.push(gte(journalEntries.postingDate, range.from));
  if (range.to) filters.push(lte(journalEntries.postingDate, range.to));
  const rows = await db
    .select({ id: journalLines.id, date: journalEntries.postingDate, debit: journalLines.baseDebit, credit: journalLines.baseCredit, journalId: journalEntries.id, number: journalEntries.number, voucherType: journalEntries.voucherType, reference: journalEntries.reference, narration: journalEntries.narration })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
    .where(and(...filters))
    .orderBy(asc(journalEntries.postingDate), asc(journalEntries.number));
  return rows.map(r => ({ id: r.id, date: r.date, amount: subtractDecimal(r.debit, r.credit, scale), journalId: r.journalId, journalNumber: r.number, voucherType: r.voucherType, reference: r.reference, narration: r.narration }));
}
async function activeMatchedIds(db: Database, ids: { journal?: string[]; statement?: string[] }) {
  const matchedJournal = new Map<string, { matchId: string }>();
  const matchedStatement = new Map<string, { matchId: string }>();
  if (ids.journal?.length) {
    for (const r of await db.select({ id: bankMatchItems.journalLineId, matchId: bankMatchItems.matchId }).from(bankMatchItems).where(and(eq(bankMatchItems.isActive, true), inArray(bankMatchItems.journalLineId, ids.journal)))) matchedJournal.set(r.id!, { matchId: r.matchId });
  }
  if (ids.statement?.length) {
    for (const r of await db.select({ id: bankMatchItems.statementLineId, matchId: bankMatchItems.matchId }).from(bankMatchItems).where(and(eq(bankMatchItems.isActive, true), inArray(bankMatchItems.statementLineId, ids.statement)))) matchedStatement.set(r.id!, { matchId: r.matchId });
  }
  return { matchedJournal, matchedStatement };
}

/** The first day the account's statements cover: book lines before it are part of the first opening balance (D-140). */
async function cutoffOf(db: Database, accountId: string): Promise<string | null> {
  const [first] = await db.select({ fromDate: bankStatements.fromDate }).from(bankStatements).where(eq(bankStatements.bankAccountId, accountId)).orderBy(asc(bankStatements.statementDate)).limit(1);
  return first?.fromDate ?? null;
}

// ---------- statements (D-139, D-140) ----------

export interface ImportInput {
  bankAccountId: string;
  format: 'CSV' | 'MT940';
  content: string;
  statementNo?: string | undefined;
  fromDate?: string | undefined;
  statementDate?: string | undefined;
  openingBalance?: string | undefined;
  closingBalance?: string | undefined;
}

const statementDto = (s: Statement) => ({
  id: s.id,
  bankAccountId: s.bankAccountId,
  statementNo: s.statementNo,
  fromDate: s.fromDate,
  statementDate: s.statementDate,
  currency: s.currency.trim(),
  openingBalance: s.openingBalance,
  closingBalance: s.closingBalance,
  format: s.format,
  lineCount: s.lineCount,
  importedByLabel: s.importedByLabel,
  importedAt: s.createdAt.toISOString()
});

/** Imports a statement (D-139, D-140): parsed on the server, checked, stored with its lines in one transaction. */
export async function importStatement(db: Database, session: Session, companyId: string, input: ImportInput) {
  const base = await baseCurrencyOf(db, companyId);
  const scale = base.scale;
  return db.transaction(async tx => {
    const a = await getBankAccount(tx, companyId, input.bankAccountId, true);
    if (a.status !== 'ACTIVE') throw treasuryRefused([`${a.code} is closed`]);
    if (a.kind === 'CASH') throw treasuryRefused([`${a.code} is a cash account; it has no bank statements (default D-163)`]);
    let header: StatementHeader;
    let lines: ParsedStatementLine[];
    let statementNo = input.statementNo?.trim() ?? '';
    if (input.format === 'MT940') {
      const parsed = parseMt940(input.content, scale);
      if (!parsed.ok) throw treasuryRefused(parsed.errors);
      const p = parsed.statement;
      const ours = a.accountNumber.replace(/\s+/g, '');
      const theirs = (p.accountId ?? '').replace(/\s+/g, '').split('/').pop() ?? '';
      if (!theirs || ours.slice(-4) !== theirs.slice(-4)) throw treasuryRefused([`The statement is for account ending ${theirs.slice(-4) || '(none)'}, not ${a.code} (ending ${ours.slice(-4)})`]);
      header = { currency: p.currency!, fromDate: p.openingDate!, statementDate: p.closingDate!, openingBalance: p.openingBalance!, closingBalance: p.closingBalance! };
      lines = p.lines;
      statementNo = statementNo || (p.statementNo ?? '');
    } else {
      const [f] = await tx.select().from(bankStatementFormats).where(eq(bankStatementFormats.bankAccountId, a.id));
      if (!f) throw treasuryRefused([`Set up the CSV columns of ${a.code} before importing a CSV statement`]);
      const missing = (['fromDate', 'statementDate', 'openingBalance', 'closingBalance'] as const).filter(k => !input[k]);
      if (missing.length) throw treasuryRefused([`A CSV statement needs ${missing.join(', ')}`]);
      const parsed = parseCsvStatement(input.content, formatDto(f), scale);
      if (!parsed.ok) throw treasuryRefused(parsed.errors);
      header = { currency: a.currency.trim(), fromDate: input.fromDate!, statementDate: input.statementDate!, openingBalance: input.openingBalance!, closingBalance: input.closingBalance! };
      lines = parsed.statement.lines;
    }
    const fileHash = createHash('sha256').update(statementFingerprint(header, lines, scale)).digest('hex');
    const [duplicate] = await tx.select({ id: bankStatements.id }).from(bankStatements).where(and(eq(bankStatements.bankAccountId, a.id), eq(bankStatements.fileHash, fileHash)));
    if (duplicate) throw conflict('statement_already_imported', 'This statement has already been imported (default D-140)');
    const [previous] = await tx.select().from(bankStatements).where(eq(bankStatements.bankAccountId, a.id)).orderBy(desc(bankStatements.statementDate)).limit(1);
    const before = previous ? '0' : await bookBalanceBefore(tx, a.glAccountId, header.fromDate);
    const errors = statementErrors(header, lines, { accountCurrency: a.currency, previous: previous ? { statementDate: previous.statementDate, closingBalance: previous.closingBalance } : null, bookBalanceBefore: before }, scale);
    if (errors.length) throw treasuryRefused(errors);
    let s: Statement;
    try {
      [s] = (await tx
        .insert(bankStatements)
        .values({
          tenantId: session.tenantId,
          companyId,
          bankAccountId: a.id,
          statementNo,
          fromDate: header.fromDate,
          statementDate: header.statementDate,
          currency: header.currency,
          openingBalance: normalizeDecimal(header.openingBalance, scale),
          closingBalance: normalizeDecimal(header.closingBalance, scale),
          format: input.format,
          fileHash,
          lineCount: lines.length,
          importedBy: session.user.id,
          importedByLabel: session.actorLabel
        })
        .returning()) as [Statement];
    } catch (error) {
      if (isUnique(error)) throw conflict('statement_already_imported', 'A statement with this date or content has already been imported (default D-140)');
      throw error;
    }
    if (lines.length) {
      await tx.insert(bankStatementLines).values(
        lines.map((l, i) => ({ tenantId: session.tenantId, companyId, statementId: s.id, bankAccountId: a.id, lineNo: i + 1, bookingDate: l.bookingDate, valueDate: l.valueDate, amount: l.amount, reference: l.reference.slice(0, 200), counterparty: l.counterparty.slice(0, 200), description: l.description.slice(0, 500) }))
      );
    }
    const dto = statementDto(s);
    await treasuryAudit(tx, session, companyId, 'bank_statement', s.id, 'IMPORT', null, { ...dto, bankAccount: a.code });
    return dto;
  });
}

export async function listStatements(db: Database, companyId: string, accountId?: string) {
  const filters = [eq(bankStatements.companyId, companyId)];
  if (accountId) filters.push(eq(bankStatements.bankAccountId, accountId));
  const rows = await db.select().from(bankStatements).where(and(...filters)).orderBy(desc(bankStatements.statementDate));
  const recs = rows.length ? await db.select().from(bankReconciliations).where(inArray(bankReconciliations.statementId, rows.map(r => r.id))) : [];
  return rows.map(s => ({ ...statementDto(s), reconciliation: recs.find(r => r.statementId === s.id) ? reconciliationDto(recs.find(r => r.statementId === s.id)!) : null }));
}

export async function getStatement(db: Database, companyId: string, id: string) {
  const [s] = await db.select().from(bankStatements).where(and(eq(bankStatements.id, id), eq(bankStatements.companyId, companyId)));
  if (!s) throw notFound('Bank statement');
  const lines = await db.select().from(bankStatementLines).where(eq(bankStatementLines.statementId, id)).orderBy(asc(bankStatementLines.lineNo));
  const { matchedStatement } = await activeMatchedIds(db, { statement: lines.map(l => l.id) });
  const matchIds = [...new Set([...matchedStatement.values()].map(m => m.matchId))];
  const matches = matchIds.length ? await db.select().from(bankMatches).where(inArray(bankMatches.id, matchIds)) : [];
  const [rec] = await db.select().from(bankReconciliations).where(eq(bankReconciliations.statementId, id));
  return {
    ...statementDto(s),
    reconciliation: rec ? reconciliationDto(rec) : null,
    lines: lines.map(l => {
      const m = matchedStatement.get(l.id);
      const match = m ? matches.find(x => x.id === m.matchId) : undefined;
      return { id: l.id, lineNo: l.lineNo, bookingDate: l.bookingDate, valueDate: l.valueDate, amount: l.amount, reference: l.reference, counterparty: l.counterparty, description: l.description, matchId: match?.id ?? null, matchRule: match?.rule ?? null };
    })
  };
}

// ---------- unmatched lists and matching (D-142 to D-144) ----------

/** What is not yet matched on both sides of a bank account, up to a date (default: everything). */
export async function unmatched(db: Database, companyId: string, accountId: string, upTo?: string) {
  const { scale } = await baseCurrencyOf(db, companyId);
  const a = await getBankAccount(db, companyId, accountId);
  const cutoff = await cutoffOf(db, a.id);
  const statementFilters = [eq(bankStatementLines.bankAccountId, a.id)];
  if (upTo) statementFilters.push(lte(bankStatementLines.bookingDate, upTo));
  const sLines = await db.select().from(bankStatementLines).where(and(...statementFilters)).orderBy(asc(bankStatementLines.bookingDate), asc(bankStatementLines.lineNo));
  const jLines = await bookLines(db, a.glAccountId, { from: cutoff ?? undefined, to: upTo }, scale);
  const { matchedJournal, matchedStatement } = await activeMatchedIds(db, { journal: jLines.map(l => l.id), statement: sLines.map(l => l.id) });
  // As at a date (D-145), a line is cleared only when every line of its match is dated on or before it: a payment cleared by a later
  // statement was still outstanding at this one.
  const lastDate = upTo ? await matchLastDates(db, [...new Set([...matchedJournal.values(), ...matchedStatement.values()].map(m => m.matchId))]) : new Map<string, string>();
  const cleared = (m: { matchId: string } | undefined) => !!m && (!upTo || (lastDate.get(m.matchId) ?? '') <= upTo);
  return {
    cutoff,
    statementLines: sLines.filter(l => !cleared(matchedStatement.get(l.id))).map(l => ({ id: l.id, statementId: l.statementId, bookingDate: l.bookingDate, valueDate: l.valueDate, amount: normalizeDecimal(l.amount, scale), reference: l.reference, counterparty: l.counterparty, description: l.description })),
    bookLines: jLines.filter(l => !cleared(matchedJournal.get(l.id)))
  };
}

/** The latest date among the lines of each match: statement lines by booking date, journal lines by posting date. */
async function matchLastDates(db: Database, matchIds: string[]): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (!matchIds.length) return result;
  const rows = await db
    .select({ matchId: bankMatchItems.matchId, bookingDate: bankStatementLines.bookingDate, postingDate: journalEntries.postingDate })
    .from(bankMatchItems)
    .leftJoin(bankStatementLines, eq(bankStatementLines.id, bankMatchItems.statementLineId))
    .leftJoin(journalLines, eq(journalLines.id, bankMatchItems.journalLineId))
    .leftJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
    .where(and(eq(bankMatchItems.isActive, true), inArray(bankMatchItems.matchId, matchIds)));
  for (const r of rows) {
    const d = r.bookingDate ?? r.postingDate ?? '';
    if (d > (result.get(r.matchId) ?? '')) result.set(r.matchId, d);
  }
  return result;
}

const matchDto = (m: typeof bankMatches.$inferSelect, items: (typeof bankMatchItems.$inferSelect)[]) => ({
  id: m.id,
  bankAccountId: m.bankAccountId,
  rule: m.rule,
  isActive: m.isActive,
  createdByLabel: m.createdByLabel,
  undoneByLabel: m.undoneByLabel,
  statementLineIds: items.filter(i => i.statementLineId).map(i => i.statementLineId!),
  journalLineIds: items.filter(i => i.journalLineId).map(i => i.journalLineId!),
  amount: sumDecimal(items.filter(i => i.journalLineId).map(i => i.amount), 3)
});

export async function insertMatch(tx: Database, session: Session, companyId: string, accountId: string, rule: 'R1' | 'R2' | 'MANUAL', statementItems: { id: string; amount: string }[], journalItems: { id: string; amount: string }[]) {
  const [m] = await tx.insert(bankMatches).values({ tenantId: session.tenantId, companyId, bankAccountId: accountId, rule, createdBy: session.user.id, createdByLabel: session.actorLabel }).returning();
  const items = await tx
    .insert(bankMatchItems)
    .values([
      ...statementItems.map(s => ({ tenantId: session.tenantId, companyId, matchId: m!.id, statementLineId: s.id, amount: s.amount })),
      ...journalItems.map(j => ({ tenantId: session.tenantId, companyId, matchId: m!.id, journalLineId: j.id, amount: j.amount }))
    ])
    .returning();
  return matchDto(m!, items);
}

/** Automatic matching of one statement's open lines (D-142), run on request; each match records its rule and who ran it. */
export async function autoMatchStatement(db: Database, session: Session, companyId: string, statementId: string) {
  const { scale } = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const [s] = await tx.select().from(bankStatements).where(and(eq(bankStatements.id, statementId), eq(bankStatements.companyId, companyId)));
    if (!s) throw notFound('Bank statement');
    const a = await getBankAccount(tx, companyId, s.bankAccountId, true);
    const open = await unmatched(tx, companyId, a.id);
    const bank = open.statementLines.filter(l => l.statementId === s.id).map(l => ({ id: l.id, valueDate: l.valueDate, amount: l.amount, reference: l.reference, description: l.description }));
    // T-19c (D-152): a cheque payment is also found by its cheque number.
    const cheques = await chequeNumbersOfJournals(tx, open.bookLines.map(l => l.journalId));
    const book = open.bookLines.map(l => ({ id: l.id, date: l.date, amount: l.amount, documentNumbers: [l.journalNumber, l.reference, cheques.get(l.journalId) ?? ''].filter(Boolean) }));
    const pairs = autoMatch(bank, book, scale);
    const created = [];
    for (const p of pairs) {
      const amount = bank.find(b => b.id === p.statementLineId)!.amount;
      created.push(await insertMatch(tx, session, companyId, a.id, p.rule, [{ id: p.statementLineId, amount }], [{ id: p.journalLineId, amount }]));
    }
    await treasuryAudit(tx, session, companyId, 'bank_statement', s.id, 'AUTO_MATCH', null, { bankAccount: a.code, matched: created.length, rules: created.map(m => m.rule) });
    return { matched: created.length, matches: created, leftUnmatched: bank.length - created.length };
  });
}

/** A manual match by a person (D-143): the chosen lines must sum exactly; each line is in one active match at most. */
export async function createManualMatch(db: Database, session: Session, companyId: string, input: { bankAccountId: string; statementLineIds: string[]; journalLineIds: string[] }) {
  const { scale } = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const a = await getBankAccount(tx, companyId, input.bankAccountId, true);
    const open = await unmatched(tx, companyId, a.id);
    const sItems = input.statementLineIds.map(id => open.statementLines.find(l => l.id === id));
    const jItems = input.journalLineIds.map(id => open.bookLines.find(l => l.id === id));
    if (sItems.some(x => !x) || jItems.some(x => !x)) throw treasuryRefused(['Every chosen line must be an unmatched line of this bank account']);
    if (new Set(input.statementLineIds).size !== input.statementLineIds.length || new Set(input.journalLineIds).size !== input.journalLineIds.length) throw treasuryRefused(['A line is chosen twice']);
    const errors = manualMatchErrors(sItems.map(x => x!.amount), jItems.map(x => x!.amount), scale);
    if (errors.length) throw treasuryRefused(errors);
    try {
      const dto = await insertMatch(tx, session, companyId, a.id, 'MANUAL', sItems.map(x => ({ id: x!.id, amount: x!.amount })), jItems.map(x => ({ id: x!.id, amount: x!.amount })));
      await treasuryAudit(tx, session, companyId, 'bank_match', dto.id, 'CREATE', null, { ...dto, bankAccount: a.code });
      return dto;
    } catch (error) {
      if (isUnique(error)) throw conflict('line_already_matched', 'A chosen line has just been matched by someone else');
      throw error;
    }
  });
}

/** Undoes a match (D-143); refused once a signed reconciliation covers it (D-146). */
export async function undoMatch(db: Database, session: Session, companyId: string, matchId: string, reason: string) {
  return db.transaction(async tx => {
    const [m] = await tx.select().from(bankMatches).where(and(eq(bankMatches.id, matchId), eq(bankMatches.companyId, companyId))).for('update');
    if (!m) throw notFound('Match');
    if (!m.isActive) throw treasuryRefused(['The match has already been undone']);
    const [signed] = await tx.select({ id: bankReconciliations.id }).from(bankReconciliations).where(and(eq(bankReconciliations.bankAccountId, m.bankAccountId), eq(bankReconciliations.status, 'SIGNED'), sql`${bankReconciliations.signedAt} > ${m.createdAt}`)).limit(1);
    if (signed) throw treasuryRefused(['A signed reconciliation covers this match; it cannot be undone (default D-146)']);
    const [after] = await tx.update(bankMatches).set({ isActive: false, undoneBy: session.user.id, undoneByLabel: session.actorLabel, undoneAt: new Date() }).where(eq(bankMatches.id, m.id)).returning();
    await tx.update(bankMatchItems).set({ isActive: false }).where(and(eq(bankMatchItems.matchId, m.id), eq(bankMatchItems.isActive, true)));
    const items = await tx.select().from(bankMatchItems).where(eq(bankMatchItems.matchId, m.id));
    const dto = matchDto(after!, items);
    await treasuryAudit(tx, session, companyId, 'bank_match', m.id, 'UNDO', { isActive: true }, { isActive: false, reason });
    return dto;
  });
}

// ---------- reconciliation (D-145, D-146) ----------

const reconciliationDto = (r: Reconciliation) => ({
  id: r.id,
  bankAccountId: r.bankAccountId,
  statementId: r.statementId,
  statementDate: r.statementDate,
  bookBalance: r.bookBalance,
  bankBalance: r.bankBalance,
  bankOnlyTotal: r.bankOnlyTotal,
  bookOnlyTotal: r.bookOnlyTotal,
  difference: r.difference,
  status: r.status,
  preparedBy: r.preparedBy,
  preparedByLabel: r.preparedByLabel,
  submittedAt: r.submittedAt?.toISOString() ?? null,
  signedByLabel: r.signedByLabel,
  signedAt: r.signedAt?.toISOString() ?? null
});

/** Today's figures for a statement: book balance at its date, unmatched lines on both sides up to it (D-145). */
async function computeFigures(db: Database, companyId: string, s: Statement): Promise<{ figures: ReconciliationFigures; open: Awaited<ReturnType<typeof unmatched>> }> {
  const { scale } = await baseCurrencyOf(db, companyId);
  const a = await getBankAccount(db, companyId, s.bankAccountId);
  const open = await unmatched(db, companyId, a.id, s.statementDate);
  const book = await bookBalanceBefore(db, a.glAccountId, nextDay(s.statementDate));
  const figures = reconciliationFigures({ bookBalance: book, bankBalance: s.closingBalance, bankOnly: open.statementLines.map(l => l.amount), bookOnly: open.bookLines.map(l => l.amount) }, scale);
  return { figures, open };
}

async function statementFor(db: Database, companyId: string, statementId: string) {
  const [s] = await db.select().from(bankStatements).where(and(eq(bankStatements.id, statementId), eq(bankStatements.companyId, companyId)));
  if (!s) throw notFound('Bank statement');
  return s;
}

async function reconciliationFor(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(bankReconciliations).where(and(eq(bankReconciliations.id, id), eq(bankReconciliations.companyId, companyId)));
  const [r] = lock ? await query.for('update') : await query;
  if (!r) throw notFound('Bank reconciliation');
  return r;
}

const sameFigures = (r: Reconciliation, f: ReconciliationFigures, scale: number) =>
  compareDecimal(r.bookBalance, f.bookBalance, scale) === 0 && compareDecimal(r.bankOnlyTotal, f.bankOnly, scale) === 0 && compareDecimal(r.bookOnlyTotal, f.bookOnly, scale) === 0 && compareDecimal(r.difference, f.difference, scale) === 0;

/** The reconciliation with its reconciling items as they stand now (for a signed one, its stored figures are what was signed). */
export async function getReconciliation(db: Database, companyId: string, id: string) {
  const r = await reconciliationFor(db, companyId, id);
  const s = await statementFor(db, companyId, r.statementId);
  const { figures, open } = await computeFigures(db, companyId, s);
  return { ...reconciliationDto(r), statementNo: s.statementNo, current: figures, bankOnlyLines: open.statementLines, bookOnlyLines: open.bookLines };
}

export async function listReconciliations(db: Database, companyId: string, accountId?: string) {
  const filters = [eq(bankReconciliations.companyId, companyId)];
  if (accountId) filters.push(eq(bankReconciliations.bankAccountId, accountId));
  return (await db.select().from(bankReconciliations).where(and(...filters)).orderBy(desc(bankReconciliations.statementDate))).map(reconciliationDto);
}

/** Prepares (or refreshes, by its preparer) the draft reconciliation of a statement. */
export async function prepareReconciliation(db: Database, session: Session, companyId: string, statementId: string) {
  return db.transaction(async tx => {
    const s = await statementFor(tx, companyId, statementId);
    await getBankAccount(tx, companyId, s.bankAccountId, true);
    const { figures } = await computeFigures(tx, companyId, s);
    const values = { bookBalance: figures.bookBalance, bankBalance: figures.bankBalance, bankOnlyTotal: figures.bankOnly, bookOnlyTotal: figures.bookOnly, difference: figures.difference };
    const [existing] = await tx.select().from(bankReconciliations).where(eq(bankReconciliations.statementId, s.id)).for('update');
    if (existing) {
      if (existing.status !== 'DRAFT') throw treasuryRefused([`The reconciliation is already ${existing.status.toLowerCase()}`]);
      if (existing.preparedBy !== session.user.id) throw forbidden('not_preparer', `Only ${existing.preparedByLabel}, who prepared it, may refresh this reconciliation`);
      const [after] = await tx.update(bankReconciliations).set(values).where(eq(bankReconciliations.id, existing.id)).returning();
      await treasuryAudit(tx, session, companyId, 'bank_reconciliation', existing.id, 'REFRESH', reconciliationDto(existing), reconciliationDto(after!));
      return reconciliationDto(after!);
    }
    const [r] = await tx
      .insert(bankReconciliations)
      .values({ tenantId: session.tenantId, companyId, bankAccountId: s.bankAccountId, statementId: s.id, statementDate: s.statementDate, ...values, preparedBy: session.user.id, preparedByLabel: session.actorLabel })
      .returning();
    await treasuryAudit(tx, session, companyId, 'bank_reconciliation', r!.id, 'PREPARE', null, reconciliationDto(r!));
    return reconciliationDto(r!);
  });
}

/** The preparer submits a draft with no unexplained difference (D-145). */
export async function submitReconciliation(db: Database, session: Session, companyId: string, id: string) {
  const { scale } = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const r = await reconciliationFor(tx, companyId, id, true);
    if (r.status !== 'DRAFT') throw treasuryRefused([`The reconciliation is ${r.status.toLowerCase()}, not a draft`]);
    if (r.preparedBy !== session.user.id) throw forbidden('not_preparer', `Only ${r.preparedByLabel}, who prepared it, may submit this reconciliation`);
    const s = await statementFor(tx, companyId, r.statementId);
    const { figures } = await computeFigures(tx, companyId, s);
    if (compareDecimal(figures.difference, '0', scale) !== 0) throw treasuryRefused([`There is an unexplained difference of ${figures.difference}; match or explain every line first (default D-145)`]);
    const [after] = await tx
      .update(bankReconciliations)
      .set({ bookBalance: figures.bookBalance, bankOnlyTotal: figures.bankOnly, bookOnlyTotal: figures.bookOnly, difference: figures.difference, status: 'SUBMITTED', submittedAt: new Date() })
      .where(eq(bankReconciliations.id, r.id))
      .returning();
    await treasuryAudit(tx, session, companyId, 'bank_reconciliation', r.id, 'SUBMIT', { status: 'DRAFT' }, reconciliationDto(after!));
    return reconciliationDto(after!);
  });
}

/** Signed off by someone other than the preparer, in statement order, only while the figures are those submitted (D-146). */
export async function signOffReconciliation(db: Database, session: Session, companyId: string, id: string) {
  const { scale } = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const r = await reconciliationFor(tx, companyId, id, true);
    if (r.status !== 'SUBMITTED') throw treasuryRefused([`The reconciliation is ${r.status.toLowerCase()}; only a submitted one is signed off`]);
    if (r.preparedBy === session.user.id) throw forbidden('segregation_of_duties', 'You prepared this reconciliation; someone else must sign it off (default D-146)');
    const s = await statementFor(tx, companyId, r.statementId);
    const earlier = await tx.select({ id: bankStatements.id, statementNo: bankStatements.statementNo, statementDate: bankStatements.statementDate }).from(bankStatements).where(and(eq(bankStatements.bankAccountId, r.bankAccountId), sql`${bankStatements.statementDate} < ${r.statementDate}`));
    if (earlier.length) {
      const signed = await tx.select({ statementId: bankReconciliations.statementId }).from(bankReconciliations).where(and(inArray(bankReconciliations.statementId, earlier.map(e => e.id)), eq(bankReconciliations.status, 'SIGNED')));
      const missing = earlier.filter(e => !signed.some(x => x.statementId === e.id));
      if (missing.length) throw treasuryRefused([`Sign off the earlier statements first (${missing.map(m => m.statementNo || m.statementDate).join(', ')}) (default D-146)`]);
    }
    const { figures } = await computeFigures(tx, companyId, s);
    if (!sameFigures(r, figures, scale)) throw treasuryRefused(['Matches changed after the reconciliation was submitted; reject it so the preparer can refresh it']);
    const [after] = await tx.update(bankReconciliations).set({ status: 'SIGNED', signedBy: session.user.id, signedByLabel: session.actorLabel, signedAt: new Date() }).where(eq(bankReconciliations.id, r.id)).returning();
    await treasuryAudit(tx, session, companyId, 'bank_reconciliation', r.id, 'SIGN_OFF', { status: 'SUBMITTED' }, reconciliationDto(after!));
    return reconciliationDto(after!);
  });
}

/** Sends a submitted reconciliation back to its preparer as a draft, with a reason. */
export async function rejectReconciliation(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const r = await reconciliationFor(tx, companyId, id, true);
    if (r.status !== 'SUBMITTED') throw treasuryRefused([`The reconciliation is ${r.status.toLowerCase()}; only a submitted one is rejected`]);
    if (r.preparedBy === session.user.id) throw forbidden('segregation_of_duties', 'You prepared this reconciliation; someone else reviews it (default D-146)');
    const [after] = await tx.update(bankReconciliations).set({ status: 'DRAFT', submittedAt: null }).where(eq(bankReconciliations.id, r.id)).returning();
    await treasuryAudit(tx, session, companyId, 'bank_reconciliation', r.id, 'REJECT', { status: 'SUBMITTED' }, { status: 'DRAFT', reason });
    return reconciliationDto(after!);
  });
}
