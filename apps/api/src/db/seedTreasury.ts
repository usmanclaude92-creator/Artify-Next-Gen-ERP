import { and, eq, inArray } from 'drizzle-orm';
import type { Database } from './connect.ts';
import { bankAccountSignatories, bankAccounts, banks, glAccounts, users } from './schema.ts';

/**
 * Banking and treasury demo data (plan T-19a, defaults D-129 and D-131) in the finance demo company (HOLD-01): a fictional bank, the
 * operating current account on GL 1011 (marked BANK, so only payments and receipts post to it) and two signatories. Loaded on the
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
    const existing = await tx.select().from(bankAccountSignatories).where(eq(bankAccountSignatories.bankAccountId, account!.id));
    if (existing.length) return;
    const people = await tx.select().from(users).where(and(eq(users.tenantId, tenantId), inArray(users.subject, DEMO_SIGNATORIES.map(s => s.subject))));
    await tx.insert(bankAccountSignatories).values(
      DEMO_SIGNATORIES.map(s => ({ tenantId, companyId, bankAccountId: account!.id, userId: people.find(p => p.subject === s.subject)!.id, userLabel: people.find(p => p.subject === s.subject)!.fullName, signingLimit: s.signingLimit, validFrom: '2026-01-01', createdByLabel: SEED_LABEL }))
    );
  });
}
