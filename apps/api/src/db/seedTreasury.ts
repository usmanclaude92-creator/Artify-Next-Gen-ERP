import { and, eq, inArray } from 'drizzle-orm';
import type { Database } from './connect.ts';
import { bankAccountSignatories, bankAccounts, banks, glAccounts, numberSeries, supplierBankAccounts, suppliers, users } from './schema.ts';

/**
 * Banking and treasury demo data (plan T-19a, defaults D-129 and D-131) in the finance demo company (HOLD-01): a fictional bank, the
 * operating current account on GL 1011 (marked BANK, so only payments and receipts post to it) and two signatories; T-19d adds the
 * payroll account on GL 1012 with the same signatories (D-164) and the XFER, BNK and ORC number series (D-167), and the PCV and PCD series of petty cash (T-19e, D-177; no fund is seeded), and the CHQR series of received cheques (T-19f, D-187), and the BG and LC series of guarantees and letters of credit (T-19g, D-197; no facility is seeded). Loaded on the
 * owner connection after the O2C seed. Safe to run repeatedly. The bank, the account number and the limits are invented.
 */
export const BANK_GL_CODE = '1011';
const SEED_LABEL = 'Demo data (seed)';
export const DEMO_SIGNATORIES = [
  { subject: 'demo-cfo', signingLimit: '5000000.000' },
  { subject: 'demo-finance', signingLimit: '250000.000' }
] as const;

export async function seedTreasuryDemo(db: Database, tenantId: string, companyId: string): Promise<void> {
  await db.transaction(async tx => {
    const [gl] = await tx.select().from(glAccounts).where(and(eq(glAccounts.companyId, companyId), eq(glAccounts.code, BANK_GL_CODE)));
    if (!gl) return;
    await tx.insert(banks).values({ tenantId, companyId, code: 'BNK-01', name: 'Muscat Demo Bank SAOG (demo)', swiftCode: 'DEMOOMRX', country: 'Oman', createdByLabel: SEED_LABEL }).onConflictDoNothing();
    const [bank] = await tx.select().from(banks).where(and(eq(banks.companyId, companyId), eq(banks.code, 'BNK-01')));
    await tx
      .insert(bankAccounts)
      .values({ tenantId, companyId, bankId: bank!.id, code: 'BA-OPER', name: 'Operating current account (demo)', accountNumber: '0000 0000 0000 1011', currency: 'OMR', glAccountId: gl.id, createdByLabel: SEED_LABEL })
      .onConflictDoNothing();
    await tx.update(glAccounts).set({ controlKind: 'BANK' }).where(eq(glAccounts.id, gl.id));
    const [account] = await tx.select().from(bankAccounts).where(eq(bankAccounts.glAccountId, gl.id));
    await tx.insert(numberSeries).values({ companyId, documentType: 'PRUN', prefix: 'PRUN', padding: 4 }).onConflictDoNothing();
    // T-19d (D-167): transfers, bank entries (charges and interest) and other receipts are numbered at posting.
    for (const series of ['XFER', 'BNK', 'ORC', 'PCV', 'PCD', 'CHQR', 'BG', 'LC']) await tx.insert(numberSeries).values({ companyId, documentType: series, prefix: series, padding: 4 }).onConflictDoNothing();
    await seedSupplierBankDetails(tx, tenantId, companyId);
    await seedSignatories(tx, tenantId, companyId, account!.id);
    // T-19d (D-164): a second account on the existing GL 1012 (payroll account), so transfers can be shown. Number invented.
    const [payrollGl] = await tx.select().from(glAccounts).where(and(eq(glAccounts.companyId, companyId), eq(glAccounts.code, PAYROLL_GL_CODE)));
    if (!payrollGl) return;
    await tx
      .insert(bankAccounts)
      .values({ tenantId, companyId, bankId: bank!.id, code: 'BA-PAYR', name: 'Payroll current account (demo)', accountNumber: '0000 0000 0000 1012', currency: 'OMR', glAccountId: payrollGl.id, createdByLabel: SEED_LABEL })
      .onConflictDoNothing();
    await tx.update(glAccounts).set({ controlKind: 'BANK' }).where(eq(glAccounts.id, payrollGl.id));
    const [payroll] = await tx.select().from(bankAccounts).where(eq(bankAccounts.glAccountId, payrollGl.id));
    await seedSignatories(tx, tenantId, companyId, payroll!.id);
  });
}

export const PAYROLL_GL_CODE = '1012';

async function seedSignatories(tx: Database, tenantId: string, companyId: string, accountId: string) {
  const existing = await tx.select().from(bankAccountSignatories).where(eq(bankAccountSignatories.bankAccountId, accountId));
  if (existing.length) return;
  const people = await tx.select().from(users).where(and(eq(users.tenantId, tenantId), inArray(users.subject, DEMO_SIGNATORIES.map(s => s.subject))));
  await tx.insert(bankAccountSignatories).values(
    DEMO_SIGNATORIES.map(s => ({ tenantId, companyId, bankAccountId: accountId, userId: people.find(p => p.subject === s.subject)!.id, userLabel: people.find(p => p.subject === s.subject)!.fullName, signingLimit: s.signingLimit, validFrom: '2026-01-01', createdByLabel: SEED_LABEL }))
  );
}

/**
 * Verified bank details for the base-currency demo suppliers (T-19c, default D-153): entered by the demo AP clerk and verified by the
 * demo finance manager, so transfers can be paid in the demo. The bank, the IBANs (valid check digits, invented bank code 999) and
 * the beneficiaries are fictional.
 */
export const DEMO_SUPPLIER_IBANS: Record<string, string> = {
  'SUP-0001': 'OM979990000000000001001',
  'SUP-0002': 'OM709990000000000001002',
  'SUP-0003': 'OM439990000000000001003'
};

async function seedSupplierBankDetails(tx: Database, tenantId: string, companyId: string) {
  const people = await tx.select().from(users).where(and(eq(users.tenantId, tenantId), inArray(users.subject, ['demo-ap', 'demo-finance'])));
  const clerk = people.find(p => p.subject === 'demo-ap');
  const verifier = people.find(p => p.subject === 'demo-finance');
  if (!clerk || !verifier) return;
  const rows = await tx.select().from(suppliers).where(and(eq(suppliers.companyId, companyId), inArray(suppliers.code, Object.keys(DEMO_SUPPLIER_IBANS))));
  for (const supplier of rows) {
    const [existing] = await tx.select({ id: supplierBankAccounts.id }).from(supplierBankAccounts).where(eq(supplierBankAccounts.supplierId, supplier.id));
    if (existing) continue;
    const [added] = await tx
      .insert(supplierBankAccounts)
      .values({
        tenantId,
        companyId,
        supplierId: supplier.id,
        bankName: 'Muscat Demo Bank SAOG (demo)',
        swiftCode: 'DEMOOMRX',
        iban: DEMO_SUPPLIER_IBANS[supplier.code]!,
        currency: 'OMR',
        beneficiaryName: supplier.name,
        createdBy: clerk.id,
        createdByLabel: SEED_LABEL,
        updatedBy: clerk.id,
        updatedByLabel: SEED_LABEL
      })
      .returning();
    await tx.update(supplierBankAccounts).set({ verifiedBy: verifier.id, verifiedByLabel: SEED_LABEL, verifiedAt: new Date() }).where(eq(supplierBankAccounts.id, added!.id));
  }
}
