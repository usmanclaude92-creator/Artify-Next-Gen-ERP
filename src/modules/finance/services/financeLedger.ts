// ==========================================
// Ledger arithmetic (plan T-02): applying posted lines to the chart of accounts, and reversals.
// Pure functions shared by the store and the tests.
// ==========================================
import type { ChartOfAccount, JournalEntry, JournalLine } from '../types/financeTypes';

const round3 = (value: number): number => Math.round((value + Number.EPSILON) * 1000) / 1000;

const isDebitNature = (accountClass: ChartOfAccount['accountClass']) =>
  accountClass === 'ASSET' || accountClass === 'EXPENSE';

/**
 * Applies posted lines to the chart. closingBalance stays in the account's natural sign (see financialStatements.ts).
 * Every ancestor receives the same movement, so header and control accounts always equal the sum of their children:
 * control accounts (level 2) also roll up debits and credits; level 1 headers roll up the closing balance only,
 * as in the seed data.
 */
export function applyLinesToChart(accounts: ChartOfAccount[], lines: JournalLine[]): ChartOfAccount[] {
  const byCode = new Map(accounts.map(a => [a.code, a]));
  const movement = new Map<string, { debit: number; credit: number; closing: number }>();
  const add = (code: string, debit: number, credit: number, closing: number) => {
    const m = movement.get(code) ?? { debit: 0, credit: 0, closing: 0 };
    movement.set(code, { debit: m.debit + debit, credit: m.credit + credit, closing: m.closing + closing });
  };

  for (const line of lines) {
    const account = byCode.get(line.accountCode) ?? accounts.find(a => a.id === line.accountId);
    if (!account) continue;
    const closing = isDebitNature(account.accountClass) ? line.baseDebit - line.baseCredit : line.baseCredit - line.baseDebit;
    add(account.code, line.baseDebit, line.baseCredit, closing);
    const seen = new Set([account.code]);
    let parent = account.parentCode ? byCode.get(account.parentCode) : undefined;
    while (parent && !seen.has(parent.code)) {
      seen.add(parent.code);
      const rollsUpMovement = parent.level >= 2;
      add(parent.code, rollsUpMovement ? line.baseDebit : 0, rollsUpMovement ? line.baseCredit : 0, closing);
      parent = parent.parentCode ? byCode.get(parent.parentCode) : undefined;
    }
  }

  return accounts.map(a => {
    const m = movement.get(a.code);
    if (!m) return a;
    return {
      ...a,
      currentDebit: round3(a.currentDebit + m.debit),
      currentCredit: round3(a.currentCredit + m.credit),
      closingBalance: round3(a.closingBalance + m.closing)
    };
  });
}

/** A reversal is a new voucher with every line's debit and credit swapped; the original is never edited or deleted. */
export function buildReversalEntry(
  original: JournalEntry,
  target: { period: string; date: string; reason?: string }
): Omit<JournalEntry, 'id' | 'voucherNumber'> {
  return {
    voucherDate: target.date,
    postingDate: target.date,
    period: target.period,
    voucherType: original.voucherType,
    reference: `REV-${original.voucherNumber}`,
    narration: `Reversal of ${original.voucherNumber}${target.reason ? `: ${target.reason}` : ''}`,
    currency: original.currency,
    totalDebit: original.totalCredit,
    totalCredit: original.totalDebit,
    status: 'POSTED',
    createdBy: 'System (reversal)',
    postedBy: 'SYSTEM_GL_ENGINE',
    postedAt: new Date().toISOString().replace('T', ' ').slice(0, 16),
    reversalOf: original.id,
    lines: original.lines.map((l, i) => ({
      ...l,
      id: `${l.id}-rev${i + 1}`,
      debit: l.credit,
      credit: l.debit,
      baseDebit: l.baseCredit,
      baseCredit: l.baseDebit,
      description: `Reversal: ${l.description}`
    }))
  };
}
