import { and, eq, inArray } from 'drizzle-orm';
import type { Database } from './connect.ts';
import { glAccounts, numberSeries, procurementSettings, suppliers } from './schema.ts';

/**
 * Procure-to-pay demo data (plan T-17a, defaults D-40, D-42, D-49, D-55) in the finance demo company (HOLD-01): the GR/IR
 * clearing account 2015 (a new fictional demo account), the control-account markers on 2015 and 2010, the P2P settings with
 * zero tolerances, the supplier-invoice and requisition number series and a few fictional suppliers. Loaded on the owner connection after the
 * ledger seed. Safe to run repeatedly.
 */
export const GRIR_ACCOUNT_CODE = '2015';
export const AP_ACCOUNT_CODE = '2010';
const SEED_LABEL = 'Demo data (seed)';

/** Fictional suppliers: names, VAT and CR numbers are invented for the demo. */
export const DEMO_SUPPLIERS = [
  { code: 'SUP-0001', name: 'Sahil Office Supplies LLC (demo)', vatNumber: 'OM1100000001', crNumber: 'CR-DEMO-0001', paymentTermsDays: 30 },
  { code: 'SUP-0002', name: 'Wadi Facilities Services LLC (demo)', vatNumber: 'OM1100000002', crNumber: 'CR-DEMO-0002', paymentTermsDays: 45 },
  { code: 'SUP-0003', name: 'Qurum IT Hardware Trading (demo)', vatNumber: 'OM1100000003', crNumber: 'CR-DEMO-0003', paymentTermsDays: 60 }
] as const;

export async function seedP2PDemo(db: Database, tenantId: string, companyId: string): Promise<void> {
  await db.transaction(async tx => {
    const [parent] = await tx.select().from(glAccounts).where(and(eq(glAccounts.companyId, companyId), eq(glAccounts.code, '2000')));
    if (!parent) return;
    await tx
      .insert(glAccounts)
      .values({
        companyId,
        code: GRIR_ACCOUNT_CODE,
        name: 'Goods Received Not Invoiced (GR/IR)',
        accountClass: 'LIABILITY',
        subClass: 'CURRENT_LIABILITY',
        parentId: parent.id,
        currency: 'OMR',
        isReconcilable: true,
        isActive: true,
        description: 'Clearing account for goods and services received but not yet invoiced (demo, default D-40).',
        controlKind: 'GRIR'
      })
      .onConflictDoNothing();
    await tx.update(glAccounts).set({ controlKind: 'AP' }).where(and(eq(glAccounts.companyId, companyId), eq(glAccounts.code, AP_ACCOUNT_CODE)));
    const accounts = await tx.select().from(glAccounts).where(and(eq(glAccounts.companyId, companyId), inArray(glAccounts.code, [GRIR_ACCOUNT_CODE, AP_ACCOUNT_CODE])));
    const idOf = (code: string) => accounts.find(a => a.code === code)!.id;
    await tx.insert(procurementSettings).values({ companyId, grirAccountId: idOf(GRIR_ACCOUNT_CODE), apAccountId: idOf(AP_ACCOUNT_CODE) }).onConflictDoNothing();
    await tx.insert(numberSeries).values({ companyId, documentType: 'PINV', prefix: 'PINV', padding: 4 }).onConflictDoNothing();
    // Purchase requisitions (plan T-17c, D-56).
    await tx.insert(numberSeries).values({ companyId, documentType: 'PR', prefix: 'PR', padding: 4 }).onConflictDoNothing();
    // Purchase returns, supplier credit notes and our debit notes (plan T-17d, D-60, D-62).
    await tx.insert(numberSeries).values({ companyId, documentType: 'PRET', prefix: 'PRET', padding: 4 }).onConflictDoNothing();
    await tx.insert(numberSeries).values({ companyId, documentType: 'PCN', prefix: 'PCN', padding: 4 }).onConflictDoNothing();
    await tx.insert(numberSeries).values({ companyId, documentType: 'PDN', prefix: 'PDN', padding: 4 }).onConflictDoNothing();
    await tx
      .insert(suppliers)
      .values(DEMO_SUPPLIERS.map(s => ({ tenantId, companyId, ...s, country: 'Oman', currency: 'OMR', createdByLabel: SEED_LABEL })))
      .onConflictDoNothing();
  });
}
