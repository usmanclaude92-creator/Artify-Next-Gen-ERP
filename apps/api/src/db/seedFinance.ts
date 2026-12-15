import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { initialChartOfAccounts, initialJournalEntries } from '../../../../src/modules/finance/data/initialFinanceData.ts';
import type { Database } from './connect.ts';
import { exchangeRates, financeDimensions, financeSettings, fiscalPeriods, glAccounts, journalEntries, journalLines, numberSeries, taxCodes } from './schema.ts';

/**
 * The Finance demo ledger (plan T-16a): the web demo's fictional chart of accounts and balances, as real journals, in ONE
 * company (HOLD-01, owner decision Q-1). The web seed stores balances that its three vouchers do not explain, so the ledger is
 * rebuilt as (owner decision Q-2, proposed default):
 *   1. an opening-balances journal on 2025-12-31 (a closed FY2025 period 12 is added for it), from each posting account's opening balance;
 *   2. the three demo vouchers JV-2026-0042 to 0044, unchanged;
 *   3. one summary journal on 2026-03-31 with the rest of each posting account's period debits and credits.
 * The ledger's balances then equal the web demo's chart to the baisa (tested). The JV counter continues at 0045 (Q-6).
 * Loaded on the owner connection, which may post into closed periods; request handlers cannot. Safe to run repeatedly.
 */

export const FINANCE_DEMO_COMPANY = 'HOLD-01';
const SEED_LABEL = 'Demo data (seed)';
const toAmount = (n: number) => n.toFixed(3);

type SeedLine = { accountCode: string; debit: string; credit: string; description: string };

/** Fictional demo rates: OMR per one unit of the currency, from 2026-01-01 (D-33). Not market data. */
export const DEMO_RATES: Record<string, string> = { USD: '0.38450000', EUR: '0.41800000', GBP: '0.48700000', AED: '0.10470000', SAR: '0.10250000', INR: '0.00462000' };

/** Oman VAT at 5% from 16 April 2021 (default D-34; treatments and accounts to be confirmed with a tax advisor). */
export const VAT_EFFECTIVE_FROM = '2021-04-16';
export const DEMO_TAX_CODES = [
  { code: 'VAT-STD', name: 'Standard rated 5%', treatment: 'STANDARD', rate: '5.0000', accounts: true },
  { code: 'VAT-ZERO', name: 'Zero rated 0%', treatment: 'ZERO_RATED', rate: '0.0000', accounts: true },
  { code: 'VAT-EXEMPT', name: 'Exempt', treatment: 'EXEMPT', rate: '0.0000', accounts: false },
  { code: 'VAT-OOS', name: 'Out of scope', treatment: 'OUT_OF_SCOPE', rate: '0.0000', accounts: false },
  { code: 'VAT-RC', name: 'Reverse charge 5% (imported services)', treatment: 'REVERSE_CHARGE', rate: '5.0000', accounts: true }
] as const;

export const DEMO_DIMENSIONS = [
  { kind: 'COST_CENTER', code: 'CC-ADM', name: 'Administration' },
  { kind: 'COST_CENTER', code: 'CC-FIN', name: 'Finance' },
  { kind: 'COST_CENTER', code: 'CC-OPS', name: 'Site operations' },
  { kind: 'PROFIT_CENTER', code: 'PC-MCT', name: 'Muscat head office' },
  { kind: 'PROFIT_CENTER', code: 'PC-SOH', name: 'Sohar branch' }
] as const;

export async function seedFinanceDemo(db: Database, tenantId: string, companyId: string): Promise<void> {
  const existing = await db.select({ id: glAccounts.id }).from(glAccounts).where(eq(glAccounts.companyId, companyId)).limit(1);
  if (existing.length > 0) return;

  await db.transaction(async tx => {
    // Chart of accounts, with parents linked by code.
    const idOf = new Map(initialChartOfAccounts.map(a => [a.code, randomUUID()]));
    await tx.insert(glAccounts).values(
      initialChartOfAccounts.map(a => ({
        id: idOf.get(a.code)!,
        companyId,
        code: a.code,
        name: a.name,
        nameAr: a.nameAr ?? null,
        accountClass: a.accountClass,
        subClass: a.subClass,
        parentId: a.parentCode ? idOf.get(a.parentCode)! : null,
        currency: a.currency,
        isReconcilable: a.isReconcilable,
        isActive: a.isActive,
        description: a.description ?? null
      }))
    );
    const isLeaf = (code: string) => !initialChartOfAccounts.some(c => c.parentCode === code);
    const debitNature = (accountClass: string) => accountClass === 'ASSET' || accountClass === 'EXPENSE';

    // The period the opening balances are posted in.
    await tx.insert(fiscalPeriods).values({ companyId, fiscalYear: 2025, periodNo: 12, startsOn: '2025-12-01', endsOn: '2025-12-31', status: 'CLOSED' }).onConflictDoNothing();
    const periods = await tx.select().from(fiscalPeriods).where(eq(fiscalPeriods.companyId, companyId));
    const periodFor = (date: string) => periods.find(p => date >= p.startsOn && date <= p.endsOn)!;

    const post = async (j: { number: string; voucherType: (typeof journalEntries.$inferInsert)['voucherType']; date: string; reference: string; narration: string; createdBy: string; postedBy: string; postedAt: Date; lines: SeedLine[] }) => {
      const id = randomUUID();
      const total = j.lines.reduce((s, l) => s + Number(l.debit), 0);
      await tx.insert(journalEntries).values({
        id,
        tenantId,
        companyId,
        number: j.number,
        voucherType: j.voucherType,
        voucherDate: j.date,
        postingDate: j.date,
        currency: 'OMR',
        totalDebit: toAmount(total),
        totalCredit: toAmount(total),
        reference: j.reference,
        narration: j.narration,
        createdByLabel: j.createdBy
      });
      await tx.insert(journalLines).values(
        j.lines.map((l, i) => ({ entryId: id, companyId, lineNo: i + 1, accountId: idOf.get(l.accountCode)!, currency: 'OMR', debit: l.debit, credit: l.credit, baseDebit: l.debit, baseCredit: l.credit, description: l.description }))
      );
      await tx.update(journalEntries).set({ status: 'POSTED', periodId: periodFor(j.date).id, postedByLabel: j.postedBy, postedAt: j.postedAt }).where(eq(journalEntries.id, id));
    };

    // 1. Opening balances (natural sign: positive debit-natured balances are debits, contra balances go to the other side).
    const opening: SeedLine[] = initialChartOfAccounts
      .filter(a => isLeaf(a.code) && a.openingBalance !== 0)
      .map(a => {
        const onDebit = debitNature(a.accountClass) === a.openingBalance > 0;
        const amount = toAmount(Math.abs(a.openingBalance));
        return { accountCode: a.code, debit: onDebit ? amount : '0.000', credit: onDebit ? '0.000' : amount, description: 'Opening balance brought forward' };
      });
    await post({ number: 'JV-2025-0001', voucherType: 'GENERAL', date: '2025-12-31', reference: 'OPENING-BALANCES', narration: 'Opening balances of the demo ledger, brought forward to FY2026.', createdBy: SEED_LABEL, postedBy: SEED_LABEL, postedAt: new Date('2026-01-01T00:00:00Z'), lines: opening });

    // 2. The three demo vouchers as they are in the web demo.
    for (const jv of initialJournalEntries) {
      await post({
        number: jv.voucherNumber,
        voucherType: jv.voucherType,
        date: jv.postingDate,
        reference: jv.reference,
        narration: jv.narration,
        createdBy: jv.createdBy,
        postedBy: jv.postedBy ?? SEED_LABEL,
        postedAt: new Date(`${(jv.postedAt ?? `${jv.postingDate} 00:00`).replace(' ', 'T')}:00Z`),
        lines: jv.lines.map(l => ({ accountCode: l.accountCode, debit: toAmount(l.debit), credit: toAmount(l.credit), description: l.description }))
      });
    }

    // 3. The rest of the period movements, per posting account.
    const voucherTotals = (code: string, side: 'debit' | 'credit') => initialJournalEntries.flatMap(j => j.lines).filter(l => l.accountCode === code).reduce((s, l) => s + l[side], 0);
    const summary: SeedLine[] = initialChartOfAccounts
      .filter(a => isLeaf(a.code))
      .flatMap(a => {
        const debit = a.currentDebit - voucherTotals(a.code, 'debit');
        const credit = a.currentCredit - voucherTotals(a.code, 'credit');
        if (debit < 0 || credit < 0) throw new Error(`Demo seed: the vouchers on ${a.code} exceed its period movements`);
        return [
          ...(debit > 0 ? [{ accountCode: a.code, debit: toAmount(debit), credit: '0.000', description: 'Q1 2026 activity (summary)' }] : []),
          ...(credit > 0 ? [{ accountCode: a.code, debit: '0.000', credit: toAmount(credit), description: 'Q1 2026 activity (summary)' }] : [])
        ];
      });
    await post({ number: 'JV-2026-0041', voucherType: 'GENERAL', date: '2026-03-31', reference: 'Q1-2026-SUMMARY', narration: 'Q1 2026 activity of the demo ledger that is not itemised as separate vouchers (summary).', createdBy: SEED_LABEL, postedBy: SEED_LABEL, postedAt: new Date('2026-03-31T12:00:00Z'), lines: summary });

    // Finance configuration (plan T-16b, d, e; defaults D-32 to D-37): system accounts, fictional demo exchange rates, the VAT
    // tax codes (to be confirmed with a tax advisor, D-34) and a few cost and profit centres.
    await tx.insert(financeSettings).values({ companyId, retainedEarningsAccountId: idOf.get('3020')!, fxGainLossAccountId: idOf.get('6050')! });
    await tx.insert(exchangeRates).values(
      Object.entries(DEMO_RATES).map(([currency, rate]) => ({ companyId, currency, rateDate: '2026-01-01', rate, createdByLabel: SEED_LABEL }))
    );
    await tx.insert(taxCodes).values(
      DEMO_TAX_CODES.map(t => ({
        companyId,
        code: t.code,
        name: t.name,
        treatment: t.treatment,
        rate: t.rate,
        outputAccountId: t.accounts ? idOf.get('2020')! : null,
        inputAccountId: t.accounts ? idOf.get('1050')! : null,
        effectiveFrom: VAT_EFFECTIVE_FROM
      }))
    );
    await tx.insert(financeDimensions).values(DEMO_DIMENSIONS.map(d => ({ companyId, ...d })));

    // The next journal number continues after the demo vouchers: JV-2026-0045.
    await tx.update(numberSeries).set({ nextValue: sql`greatest(${numberSeries.nextValue}, 45)` }).where(and(eq(numberSeries.companyId, companyId), eq(numberSeries.documentType, 'JV')));
  });
}
