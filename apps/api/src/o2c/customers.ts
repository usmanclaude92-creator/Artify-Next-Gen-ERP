import { asc, eq } from 'drizzle-orm';
import type { Database } from '../db/connect.ts';
import { customers } from '../db/schema.ts';
import { conflict, forbidden, notFound } from '../errors.ts';
import type { Session } from '../session.ts';
import { arAccountFor, baseCurrencyOf, canDo, o2cAudit, o2cRefused, pgCode } from './common.ts';

// Customer master (plan T-18a, default D-90): one per company for Sales (06) and Receivables (16.03); VAT number unique per company
// when given; in the base currency or (T-18h, D-124) a currency with exactly one AR control account kept in it. The credit limit and the manual credit hold are changed only by credit.manage holders (D-94).

type Customer = typeof customers.$inferSelect;

export const customerDto = (c: Customer) => ({
  id: c.id,
  code: c.code,
  name: c.name,
  nameAr: c.nameAr,
  vatNumber: c.vatNumber,
  crNumber: c.crNumber,
  country: c.country,
  currency: c.currency.trim(),
  paymentTermsDays: c.paymentTermsDays,
  creditLimit: c.creditLimit,
  creditHold: c.creditHold,
  creditHoldReason: c.creditHoldReason,
  creditChangedAt: c.creditChangedAt?.toISOString() ?? null,
  status: c.status
});

export interface CustomerInput {
  code: string;
  name: string;
  nameAr?: string | undefined;
  vatNumber?: string | undefined;
  crNumber?: string | undefined;
  country: string;
  currency?: string | undefined;
  paymentTermsDays: number;
  creditLimit?: string | undefined;
}

export interface CustomerPatch {
  name?: string | undefined;
  nameAr?: string | undefined;
  vatNumber?: string | undefined;
  crNumber?: string | undefined;
  paymentTermsDays?: number | undefined;
  status?: Customer['status'] | undefined;
}

export interface CreditInput {
  creditLimit?: string | undefined;
  creditHold?: boolean | undefined;
  reason: string;
}

const duplicate = (error: unknown) =>
  pgCode(error) === '23505' ? conflict('customer_exists', 'A customer with this code or VAT number already exists in the company (default D-90)') : error;

export async function getCustomer(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(customers).where(eq(customers.id, id));
  const [row] = lock ? await query.for('update') : await query;
  if (!row || row.companyId !== companyId) throw notFound('Customer');
  return row;
}

export async function listCustomers(db: Database, companyId: string) {
  const rows = await db.select().from(customers).where(eq(customers.companyId, companyId)).orderBy(asc(customers.code));
  return rows.map(customerDto);
}

/** A new customer; a credit limit above zero may be set only by a credit.manage holder (D-90, D-94). */
export async function createCustomer(db: Database, session: Session, companyId: string, input: CustomerInput) {
  if (input.creditLimit !== undefined && !canDo(session, 'credit.manage')) throw forbidden('permission_denied', 'Only a credit.manage holder sets a credit limit; the customer starts with a limit of zero (default D-90)');
  const base = await baseCurrencyOf(db, companyId);
  const currency = (input.currency ?? base.code).trim().toUpperCase();
  // D-124: a customer kept in a foreign currency needs exactly one active AR control account in that currency.
  if (currency !== base.code) await arAccountFor(db, companyId, currency);
  try {
    return await db.transaction(async tx => {
      const credit = input.creditLimit !== undefined;
      const [row] = await tx
        .insert(customers)
        .values({
          tenantId: session.tenantId,
          companyId,
          code: input.code,
          name: input.name,
          nameAr: input.nameAr ?? null,
          vatNumber: input.vatNumber ?? null,
          crNumber: input.crNumber ?? null,
          country: input.country,
          currency,
          paymentTermsDays: input.paymentTermsDays,
          creditLimit: input.creditLimit ?? '0',
          ...(credit ? { creditChangedBy: session.user.id, creditChangedAt: new Date() } : {}),
          createdBy: session.user.id,
          createdByLabel: session.actorLabel
        })
        .returning();
      const dto = customerDto(row!);
      await o2cAudit(tx, session, companyId, 'customer', row!.id, 'CREATE', null, dto);
      return dto;
    });
  } catch (error) {
    throw duplicate(error);
  }
}

export async function updateCustomer(db: Database, session: Session, companyId: string, id: string, patch: CustomerPatch) {
  try {
    return await db.transaction(async tx => {
      const before = await getCustomer(tx, companyId, id, true);
      const set: Partial<Customer> = {};
      if (patch.name !== undefined) set.name = patch.name;
      if (patch.nameAr !== undefined) set.nameAr = patch.nameAr;
      if (patch.vatNumber !== undefined) set.vatNumber = patch.vatNumber;
      if (patch.crNumber !== undefined) set.crNumber = patch.crNumber;
      if (patch.paymentTermsDays !== undefined) set.paymentTermsDays = patch.paymentTermsDays;
      if (patch.status !== undefined) set.status = patch.status;
      if (Object.keys(set).length === 0) return customerDto(before);
      const [after] = await tx.update(customers).set(set).where(eq(customers.id, id)).returning();
      await o2cAudit(tx, session, companyId, 'customer', id, 'UPDATE', customerDto(before), customerDto(after!));
      return customerDto(after!);
    });
  } catch (error) {
    throw duplicate(error);
  }
}

/** Changes the credit limit or puts the customer on (or off) a manual credit hold, with a reason (D-90, D-91). */
export async function changeCredit(db: Database, session: Session, companyId: string, id: string, input: CreditInput) {
  if (input.creditLimit === undefined && input.creditHold === undefined) throw o2cRefused(['Give a new credit limit, a credit hold, or both']);
  return db.transaction(async tx => {
    const before = await getCustomer(tx, companyId, id, true);
    const [after] = await tx
      .update(customers)
      .set({
        ...(input.creditLimit !== undefined ? { creditLimit: input.creditLimit } : {}),
        ...(input.creditHold !== undefined ? { creditHold: input.creditHold, creditHoldReason: input.creditHold ? input.reason : null } : {}),
        creditChangedBy: session.user.id,
        creditChangedAt: new Date()
      })
      .where(eq(customers.id, id))
      .returning();
    await o2cAudit(
      tx,
      session,
      companyId,
      'customer',
      id,
      'CREDIT_CHANGE',
      { creditLimit: before.creditLimit, creditHold: before.creditHold },
      { creditLimit: after!.creditLimit, creditHold: after!.creditHold, reason: input.reason }
    );
    return customerDto(after!);
  });
}
