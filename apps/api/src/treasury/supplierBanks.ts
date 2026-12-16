import { and, asc, eq } from 'drizzle-orm';
import { SUPPLIER_BANK_DETAIL_FIELDS, maskAccountNumber, normalizeBankDetails, supplierBankDetailErrors, type SupplierBankDetails } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { supplierBankAccounts, suppliers } from '../db/schema.ts';
import { forbidden, notFound } from '../errors.ts';
import type { Session } from '../session.ts';
import { treasuryAudit, treasuryRefused } from './common.ts';

// Supplier bank details (plan T-19c, default D-153). Entered or changed by a supplier.bank holder and verified by a
// supplier.bank.verify holder who did not enter or last change them; any change makes them unverified again, and a transfer names
// only verified details. Account numbers and IBANs are kept whole (payment files need them) and shown masked in every response and
// in the audit log. Details are never deleted; they are deactivated.

type Row = typeof supplierBankAccounts.$inferSelect;

export const supplierBankDto = (r: Row) => ({
  id: r.id,
  supplierId: r.supplierId,
  bankName: r.bankName,
  swiftCode: r.swiftCode,
  accountNumberMasked: maskAccountNumber(r.accountNumber),
  ibanMasked: maskAccountNumber(r.iban),
  currency: r.currency.trim(),
  beneficiaryName: r.beneficiaryName,
  isActive: r.isActive,
  verified: r.verifiedAt !== null,
  createdByLabel: r.createdByLabel,
  updatedBy: r.updatedBy,
  updatedByLabel: r.updatedByLabel,
  updatedAt: r.updatedAt.toISOString(),
  verifiedByLabel: r.verifiedByLabel,
  verifiedAt: r.verifiedAt?.toISOString() ?? null
});

/** What the audit log keeps of a set of details: everything but the numbers, which are masked. */
const auditView = (d: SupplierBankDetails | Row) => ({
  bankName: d.bankName,
  swiftCode: d.swiftCode,
  accountNumber: maskAccountNumber(d.accountNumber),
  iban: maskAccountNumber(d.iban),
  currency: d.currency.trim(),
  beneficiaryName: d.beneficiaryName
});

async function getRow(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(supplierBankAccounts).where(and(eq(supplierBankAccounts.id, id), eq(supplierBankAccounts.companyId, companyId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw notFound('Supplier bank account');
  return row;
}

export async function listSupplierBankAccounts(db: Database, companyId: string, supplierId: string | undefined) {
  const rows = await db
    .select()
    .from(supplierBankAccounts)
    .where(and(eq(supplierBankAccounts.companyId, companyId), supplierId ? eq(supplierBankAccounts.supplierId, supplierId) : undefined))
    .orderBy(asc(supplierBankAccounts.createdAt))
    .limit(500);
  return rows.map(supplierBankDto);
}

export async function addSupplierBankAccount(db: Database, session: Session, companyId: string, supplierId: string, input: SupplierBankDetails) {
  return db.transaction(async tx => {
    const [supplier] = await tx.select().from(suppliers).where(and(eq(suppliers.id, supplierId), eq(suppliers.companyId, companyId)));
    if (!supplier) throw notFound('Supplier');
    const details = normalizeBankDetails(input);
    const errors = supplierBankDetailErrors(details);
    if (errors.length) throw treasuryRefused(errors);
    const [row] = await tx
      .insert(supplierBankAccounts)
      .values({ tenantId: session.tenantId, companyId, supplierId, ...details, createdBy: session.user.id, createdByLabel: session.actorLabel, updatedBy: session.user.id, updatedByLabel: session.actorLabel })
      .returning();
    await treasuryAudit(tx, session, companyId, 'supplier_bank_account', row!.id, 'CREATE', null, { supplier: supplier.code, ...auditView(details), verified: false });
    return supplierBankDto(row!);
  });
}

/** Changes the details (they become unverified) or deactivates them. */
export async function updateSupplierBankAccount(db: Database, session: Session, companyId: string, id: string, input: Partial<SupplierBankDetails> & { isActive?: boolean | undefined }) {
  return db.transaction(async tx => {
    const row = await getRow(tx, companyId, id, true);
    const details = normalizeBankDetails({ ...row, ...Object.fromEntries(Object.entries(input).filter(([k, v]) => v !== undefined && k !== 'isActive')) } as SupplierBankDetails);
    const changed = SUPPLIER_BANK_DETAIL_FIELDS.some(f => details[f] !== (f === 'currency' ? row.currency.trim() : row[f]));
    const errors = changed ? supplierBankDetailErrors(details) : [];
    if (errors.length) throw treasuryRefused(errors);
    const isActive = input.isActive ?? row.isActive;
    if (!changed && isActive === row.isActive) return supplierBankDto(row);
    const [after] = await tx
      .update(supplierBankAccounts)
      .set(
        changed
          ? { ...details, isActive, updatedBy: session.user.id, updatedByLabel: session.actorLabel, updatedAt: new Date(), verifiedBy: null, verifiedByLabel: null, verifiedAt: null }
          : { isActive }
      )
      .where(eq(supplierBankAccounts.id, id))
      .returning();
    await treasuryAudit(
      tx,
      session,
      companyId,
      'supplier_bank_account',
      id,
      changed ? 'UPDATE' : isActive ? 'ACTIVATE' : 'DEACTIVATE',
      { ...auditView(row), isActive: row.isActive, verified: row.verifiedAt !== null },
      { ...auditView(after!), isActive, verified: after!.verifiedAt !== null }
    );
    return supplierBankDto(after!);
  });
}

/** Verification by a second person (D-153): someone who did not enter or last change the details. */
export async function verifySupplierBankAccount(db: Database, session: Session, companyId: string, id: string) {
  return db.transaction(async tx => {
    const row = await getRow(tx, companyId, id, true);
    if (row.verifiedAt) throw treasuryRefused(['These bank details are already verified']);
    if (!row.isActive) throw treasuryRefused(['These bank details are deactivated']);
    if (row.updatedBy === session.user.id) throw forbidden('not_second_person', `You entered or last changed these bank details; someone else must verify them (default D-153)`);
    const [after] = await tx
      .update(supplierBankAccounts)
      .set({ verifiedBy: session.user.id, verifiedByLabel: session.actorLabel, verifiedAt: new Date() })
      .where(eq(supplierBankAccounts.id, id))
      .returning();
    await treasuryAudit(tx, session, companyId, 'supplier_bank_account', id, 'VERIFY', { verified: false }, { verified: true, ...auditView(after!) });
    return supplierBankDto(after!);
  });
}
