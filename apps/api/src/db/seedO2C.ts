import { and, eq } from 'drizzle-orm';
import type { Database } from './connect.ts';
import { customers, glAccounts, numberSeries, salesSettings } from './schema.ts';

/**
 * Order-to-cash demo data (plan T-18a, defaults D-90, D-95, D-98) in the finance demo company (HOLD-01): the AR control marker on
 * 1020 Trade Accounts Receivable, the sales settings, the delivery-note, receipt (T-18c) and credit-note (T-18d) number series (SO and INV exist for every company) and a
 * few fictional customers. Loaded on the owner connection after the ledger and P2P seeds. Safe to run repeatedly.
 */
export const AR_ACCOUNT_CODE = '1020';
/** T-18h (D-124): a fictional AR control account kept in US dollars, so sales to customers in USD and their revaluation can be shown. */
export const AR_USD_ACCOUNT_CODE = '1021';
const SEED_LABEL = 'Demo data (seed)';

/** Fictional customers: names, VAT and CR numbers and limits are invented for the demo. */
export const DEMO_CUSTOMERS = [
  { code: 'CUS-0001', name: 'Batinah Retail Group LLC (demo)', vatNumber: 'OM1200000001', crNumber: 'CR-DEMO-1001', paymentTermsDays: 30, creditLimit: '50000.000' },
  { code: 'CUS-0002', name: 'Seeb Engineering Services SAOC (demo)', vatNumber: 'OM1200000002', crNumber: 'CR-DEMO-1002', paymentTermsDays: 45, creditLimit: '10000.000' },
  { code: 'CUS-0003', name: 'Nizwa Hospitality Co. (demo)', vatNumber: 'OM1200000003', crNumber: 'CR-DEMO-1003', paymentTermsDays: 60, creditLimit: '0.000' }
] as const;

export async function seedO2CDemo(db: Database, tenantId: string, companyId: string): Promise<void> {
  await db.transaction(async tx => {
    const [ar] = await tx.select().from(glAccounts).where(and(eq(glAccounts.companyId, companyId), eq(glAccounts.code, AR_ACCOUNT_CODE)));
    if (!ar) return;
    await tx.update(glAccounts).set({ controlKind: 'AR' }).where(eq(glAccounts.id, ar.id));
    await tx
      .insert(glAccounts)
      .values({
        companyId,
        code: AR_USD_ACCOUNT_CODE,
        name: 'Trade Accounts Receivable - USD (demo)',
        accountClass: ar.accountClass,
        subClass: ar.subClass,
        parentId: ar.parentId,
        currency: 'USD',
        isReconcilable: true,
        isActive: true,
        description: 'Receivables control account kept in US dollars for customers invoiced in USD (demo, default D-124). Revalued at period end.',
        controlKind: 'AR'
      })
      .onConflictDoNothing();
    await tx.insert(salesSettings).values({ companyId, arAccountId: ar.id }).onConflictDoNothing();
    await tx.insert(numberSeries).values({ companyId, documentType: 'DN', prefix: 'DN', padding: 4 }).onConflictDoNothing();
    await tx.insert(numberSeries).values({ companyId, documentType: 'RCPT', prefix: 'RCPT', padding: 4 }).onConflictDoNothing();
    await tx.insert(numberSeries).values({ companyId, documentType: 'SCN', prefix: 'SCN', padding: 4 }).onConflictDoNothing();
    await tx.insert(numberSeries).values({ companyId, documentType: 'QUO', prefix: 'QUO', padding: 4 }).onConflictDoNothing();
    await tx.insert(numberSeries).values({ companyId, documentType: 'DUN', prefix: 'DUN', padding: 4 }).onConflictDoNothing();
    await tx.insert(numberSeries).values({ companyId, documentType: 'LEAD', prefix: 'LEAD', padding: 4 }).onConflictDoNothing();
    await tx.insert(numberSeries).values({ companyId, documentType: 'OPP', prefix: 'OPP', padding: 4 }).onConflictDoNothing();
    await tx
      .insert(customers)
      .values(DEMO_CUSTOMERS.map(c => ({ tenantId, companyId, ...c, country: 'Oman', currency: 'OMR', createdByLabel: SEED_LABEL })))
      .onConflictDoNothing();
  });
}
