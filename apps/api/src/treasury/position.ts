import { and, asc, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import { normalizeDecimal, positionTotals, sumDecimal } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { bankAccounts, bankReconciliations, bankStatements, bankTransfers, glAccounts, journalEntries, journalLines, supplierPayments } from '../db/schema.ts';
import { baseCurrencyOf } from './common.ts';

// The cash position (plan T-19d, default D-165): read only, computed on request, nothing stored. Per bank and cash account the book
// balance at the date (posted journal lines of its GL account up to that posting date), the last statement on or before it, the
// last signed reconciliation, and what is approved but not yet released (supplier payments and transfers), with totals.

export async function cashPosition(db: Database, companyId: string, asOf: string) {
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  const accounts = await db.select().from(bankAccounts).where(eq(bankAccounts.companyId, companyId)).orderBy(asc(bankAccounts.code));
  const glIds = accounts.map(a => a.glAccountId);
  const gls = glIds.length ? await db.select({ id: glAccounts.id, code: glAccounts.code, name: glAccounts.name }).from(glAccounts).where(inArray(glAccounts.id, glIds)) : [];
  const balances = glIds.length
    ? await db
        .select({ accountId: journalLines.accountId, balance: sql<string>`coalesce(sum(${journalLines.baseDebit} - ${journalLines.baseCredit}), 0)::text` })
        .from(journalLines)
        .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
        .where(and(inArray(journalLines.accountId, glIds), eq(journalEntries.status, 'POSTED'), lte(journalEntries.postingDate, asOf)))
        .groupBy(journalLines.accountId)
    : [];
  const payments = await db
    .select({ bankAccountId: supplierPayments.bankAccountId, amount: supplierPayments.amount })
    .from(supplierPayments)
    .where(and(eq(supplierPayments.companyId, companyId), eq(supplierPayments.status, 'APPROVED')));
  const transfers = await db
    .select({ from: bankTransfers.fromAccountId, to: bankTransfers.toAccountId, amount: bankTransfers.amount })
    .from(bankTransfers)
    .where(and(eq(bankTransfers.companyId, companyId), eq(bankTransfers.status, 'APPROVED')));
  const rows = await Promise.all(
    accounts.map(async a => {
      const [statement] = await db
        .select({ statementDate: bankStatements.statementDate, closingBalance: bankStatements.closingBalance })
        .from(bankStatements)
        .where(and(eq(bankStatements.bankAccountId, a.id), lte(bankStatements.statementDate, asOf)))
        .orderBy(desc(bankStatements.statementDate))
        .limit(1);
      const [reconciliation] = await db
        .select({ statementDate: bankReconciliations.statementDate, signedByLabel: bankReconciliations.signedByLabel })
        .from(bankReconciliations)
        .where(and(eq(bankReconciliations.bankAccountId, a.id), eq(bankReconciliations.status, 'SIGNED'), lte(bankReconciliations.statementDate, asOf)))
        .orderBy(desc(bankReconciliations.statementDate))
        .limit(1);
      const gl = gls.find(g => g.id === a.glAccountId);
      const pendingPayments = sumDecimal(payments.filter(p => p.bankAccountId === a.id).map(p => p.amount), s);
      const transfersOut = sumDecimal(transfers.filter(t => t.from === a.id).map(t => t.amount), s);
      return {
        id: a.id,
        code: a.code,
        name: a.name,
        kind: a.kind,
        status: a.status,
        currency: a.currency.trim(),
        glAccountCode: gl?.code ?? '',
        glAccountName: gl?.name ?? '',
        bookBalance: normalizeDecimal(balances.find(b => b.accountId === a.glAccountId)?.balance ?? '0', s),
        lastStatementDate: statement?.statementDate ?? null,
        lastStatementBalance: statement ? normalizeDecimal(statement.closingBalance, s) : null,
        lastReconciledDate: reconciliation?.statementDate ?? null,
        lastReconciledBy: reconciliation?.signedByLabel ?? null,
        pendingOut: sumDecimal([pendingPayments, transfersOut], s),
        pendingIn: sumDecimal(transfers.filter(t => t.to === a.id).map(t => t.amount), s)
      };
    })
  );
  return { asOf, currency: base.code, accounts: rows, totals: positionTotals(rows, s) };
}
