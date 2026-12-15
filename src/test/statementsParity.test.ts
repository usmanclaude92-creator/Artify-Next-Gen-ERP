import { describe, expect, it } from 'vitest';
import { computeStatementTotals } from '../../packages/domain/src/statements.ts';
import { initialChartOfAccounts } from '@/src/modules/finance/data/initialFinanceData';
import { computeFinancialStatements } from '@/src/modules/finance/services/financialStatements';

// Plan T-16c: the server computes the statements with exact decimals (packages/domain); the web app with numbers.
// On the demo chart both must give the same figures to the baisa.
describe('financial statements: server rules equal the web rules', () => {
  it('gives the same totals on the demo chart', () => {
    const server = computeStatementTotals(
      initialChartOfAccounts.map(a => ({
        code: a.code,
        parentCode: a.parentCode ?? null,
        accountClass: a.accountClass,
        subClass: a.subClass,
        debit: a.currentDebit.toFixed(3),
        credit: a.currentCredit.toFixed(3),
        balance: a.closingBalance.toFixed(3)
      }))
    );
    const web = computeFinancialStatements(initialChartOfAccounts);
    for (const [key, value] of Object.entries(server)) {
      const expected = (web as unknown as Record<string, number | boolean>)[key];
      expect({ key, value }).toEqual({ key, value: typeof expected === 'number' ? (Math.round(expected * 1000) / 1000).toFixed(3) : expected });
    }
  });
});
