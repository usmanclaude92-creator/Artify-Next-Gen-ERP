import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  compareDecimal,
  decideApproval,
  drawingErrors,
  effectiveExpiry,
  expiringWithin,
  facilityErrors,
  facilityExposure,
  headroomErrors,
  INSTRUMENT_APPROVAL_TYPES,
  instrumentErrors,
  instrumentUtilisation,
  type InstrumentKind,
  lcCeiling,
  normalizeDecimal,
  subtractDecimal,
  sumDecimal
} from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { allocateNumber } from '../db/numbering.ts';
import { approvalRequests, bankAccounts, bankFacilities, bankInstruments, banks, customers, facilityUtilisationNotes, lcDrawings, purchaseOrders, supplierInvoices, suppliers } from '../db/schema.ts';
import { AppError, conflict, forbidden, notFound } from '../errors.ts';
import type { Session } from '../session.ts';
import { baseCurrencyOf, sodRefused, today, treasuryAudit, treasuryRefused, yearOf } from './common.ts';

// Bank facilities, guarantees and letters of credit (plan T-19g, docs/adr/0008-t19-banking-treasury-plan.md section 29, defaults
// D-188 to D-197). Records only: nothing here posts to the ledger (D-188). Utilisation and headroom are computed on request (D-190).
// A guarantee or LC is entered (instrument.enter), approved once within the approver's limit and the facility's headroom by someone
// other than its creator (instrument.approve; request types bank_guarantee and letter_of_credit, refused by /v1/approvals), then
// issued (opened) with the bank's reference.

type Facility = typeof bankFacilities.$inferSelect;
type Instrument = typeof bankInstruments.$inferSelect;
type Drawing = typeof lcDrawings.$inferSelect;

const OPEN_INSTRUMENT = ['DRAFT', 'SUBMITTED', 'APPROVED', 'ISSUED'] as const;
const kindLabel = (k: InstrumentKind) => (k === 'GUARANTEE' ? 'guarantee' : 'letter of credit');
const entity = (k: InstrumentKind) => (k === 'GUARANTEE' ? 'bank_guarantee' : 'letter_of_credit');
const isUnique = (error: unknown) => (error as { cause?: { code?: string }; code?: string })?.cause?.code === '23505' || (error as { code?: string })?.code === '23505';

/** Posted balance (debit − credit) of a GL account, as the database helper of migration 0045 computes it. */
async function glBalance(db: Database, glAccountId: string, scale: number) {
  const result = await db.execute(sql`select petty_cash_gl_balance(${glAccountId}::uuid)::text as balance`);
  return normalizeDecimal((result as unknown as { rows: { balance: string }[] }).rows[0]?.balance ?? '0', scale);
}

// ---------- facilities (D-189, D-190) ----------

export interface FacilityInput {
  code: string;
  name: string;
  bankId: string;
  facilityType: Facility['facilityType'];
  bankReference?: string | undefined;
  limitAmount: string;
  startDate: string;
  expiryDate: string;
  marginPercent?: string | null | undefined;
  ratePercent?: string | null | undefined;
  collateral?: string | undefined;
  bankAccountId?: string | null | undefined;
}

async function drawingsOf(db: Database, instrumentIds: string[]) {
  if (!instrumentIds.length) return [] as Drawing[];
  return db.select().from(lcDrawings).where(inArray(lcDrawings.instrumentId, instrumentIds)).orderBy(lcDrawings.drawingDate, lcDrawings.createdAt);
}

const exposureOf = (i: Instrument, drawings: Drawing[], scale: number) => ({
  kind: i.kind,
  status: i.status,
  amount: i.amount,
  tolerancePercent: i.tolerancePercent,
  settledDrawings: sumDecimal(drawings.filter(d => d.instrumentId === i.id && d.status === 'SETTLED').map(d => d.amount), scale)
});

/** The figures of a facility: utilisation, headroom, live instruments, the advised utilisation of a loan (D-190). */
async function facilityFigures(db: Database, f: Facility, scale: number) {
  const instruments = await db.select().from(bankInstruments).where(eq(bankInstruments.facilityId, f.id));
  const drawings = await drawingsOf(db, instruments.filter(i => i.kind === 'LC').map(i => i.id));
  let overdraftGlBalance: string | null = null;
  if (f.facilityType === 'OVERDRAFT' && f.bankAccountId) {
    const [acct] = await db.select({ glAccountId: bankAccounts.glAccountId }).from(bankAccounts).where(eq(bankAccounts.id, f.bankAccountId));
    if (acct) overdraftGlBalance = await glBalance(db, acct.glAccountId, scale);
  }
  const [note] = await db.select().from(facilityUtilisationNotes).where(eq(facilityUtilisationNotes.facilityId, f.id)).orderBy(desc(facilityUtilisationNotes.asOfDate), desc(facilityUtilisationNotes.createdAt)).limit(1);
  const exposure = facilityExposure(
    { type: f.facilityType, limit: f.limitAmount, instruments: instruments.map(i => exposureOf(i, drawings, scale)), overdraftGlBalance, advisedUtilisation: note?.amount ?? null },
    scale
  );
  return { exposure, note: note ?? null, open: instruments.filter(i => (OPEN_INSTRUMENT as readonly string[]).includes(i.status)).length };
}

export async function facilityDto(db: Database, f: Facility, scale?: number) {
  const s = scale ?? (await baseCurrencyOf(db, f.companyId)).scale;
  const [bank] = await db.select({ code: banks.code, name: banks.name }).from(banks).where(eq(banks.id, f.bankId));
  const [acct] = f.bankAccountId ? await db.select({ code: bankAccounts.code }).from(bankAccounts).where(eq(bankAccounts.id, f.bankAccountId)) : [];
  const fig = await facilityFigures(db, f, s);
  return {
    id: f.id,
    code: f.code,
    name: f.name,
    bankId: f.bankId,
    bankCode: bank?.code ?? '',
    bankName: bank?.name ?? '',
    facilityType: f.facilityType,
    bankReference: f.bankReference,
    currency: f.currency.trim(),
    limitAmount: f.limitAmount,
    utilisedAmount: fig.exposure.utilised,
    headroom: fig.exposure.headroom,
    liveInstruments: fig.exposure.live,
    openInstruments: fig.open,
    advisedUtilisation: fig.note ? { asOfDate: fig.note.asOfDate, amount: fig.note.amount, note: fig.note.note, createdByLabel: fig.note.createdByLabel } : null,
    startDate: f.startDate,
    expiryDate: f.expiryDate,
    marginPercent: f.marginPercent,
    ratePercent: f.ratePercent,
    collateral: f.collateral,
    bankAccountId: f.bankAccountId,
    bankAccountCode: acct?.code ?? null,
    status: f.status,
    createdByLabel: f.createdByLabel,
    updatedByLabel: f.updatedByLabel,
    updatedAt: f.updatedAt?.toISOString() ?? null,
    closedAt: f.closedAt?.toISOString() ?? null,
    reason: f.reason,
    createdAt: f.createdAt.toISOString()
  };
}

export async function getFacility(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(bankFacilities).where(and(eq(bankFacilities.id, id), eq(bankFacilities.companyId, companyId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw notFound('Facility');
  return row;
}

export const getFacilityDto = async (db: Database, companyId: string, id: string) => facilityDto(db, await getFacility(db, companyId, id));

export async function listFacilities(db: Database, companyId: string) {
  const { scale } = await baseCurrencyOf(db, companyId);
  const rows = await db.select().from(bankFacilities).where(eq(bankFacilities.companyId, companyId)).orderBy(bankFacilities.code);
  return Promise.all(rows.map(r => facilityDto(db, r, scale)));
}

async function facilityAccount(db: Database, companyId: string, bankAccountId: string | null | undefined) {
  if (!bankAccountId) return null;
  const [acct] = await db.select().from(bankAccounts).where(and(eq(bankAccounts.id, bankAccountId), eq(bankAccounts.companyId, companyId)));
  if (!acct) throw notFound('Bank account');
  return { bankId: acct.bankId, kind: acct.kind, status: acct.status };
}

/** Sets up a facility with one of the company's banks, in the base currency (D-189). Nothing posts. */
export async function createFacility(db: Database, session: Session, companyId: string, input: FacilityInput) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const [bank] = await tx.select().from(banks).where(and(eq(banks.id, input.bankId), eq(banks.companyId, companyId)));
    if (!bank) throw notFound('Bank');
    const limit = normalizeDecimal(input.limitAmount, base.scale);
    const errors = facilityErrors({ type: input.facilityType, limit, startDate: input.startDate, expiryDate: input.expiryDate, marginPercent: input.marginPercent, ratePercent: input.ratePercent, bankId: bank.id, bankAccount: await facilityAccount(tx, companyId, input.bankAccountId) }, base.scale);
    if (errors.length) throw treasuryRefused(errors);
    let f: Facility;
    try {
      [f] = (await tx
        .insert(bankFacilities)
        .values({
          tenantId: session.tenantId,
          companyId,
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
          bankId: bank.id,
          facilityType: input.facilityType,
          bankReference: input.bankReference?.trim() ?? '',
          currency: base.code,
          limitAmount: limit,
          startDate: input.startDate,
          expiryDate: input.expiryDate,
          marginPercent: input.marginPercent || null,
          ratePercent: input.ratePercent || null,
          collateral: input.collateral?.trim() ?? '',
          bankAccountId: input.bankAccountId ?? null,
          createdBy: session.user.id,
          createdByLabel: session.actorLabel
        })
        .returning()) as [Facility];
    } catch (error) {
      if (isUnique(error)) throw conflict('facility_code_taken', `Facility ${input.code} already exists in this company`);
      throw error;
    }
    const dto = await facilityDto(tx, f, base.scale);
    await treasuryAudit(tx, session, companyId, 'bank_facility', f.id, 'CREATE', null, dto);
    return dto;
  });
}

/** Changes a facility (D-189). A change of limit or expiry needs a reason; the limit never goes below what live instruments use. */
export async function updateFacility(
  db: Database,
  session: Session,
  companyId: string,
  id: string,
  input: { name?: string | undefined; bankReference?: string | undefined; limitAmount?: string | undefined; expiryDate?: string | undefined; marginPercent?: string | null | undefined; ratePercent?: string | null | undefined; collateral?: string | undefined; bankAccountId?: string | null | undefined; reason?: string | undefined }
) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const f = await getFacility(tx, companyId, id, true);
    if (f.status !== 'ACTIVE') throw treasuryRefused([`Facility ${f.code} is closed`]);
    const limit = input.limitAmount !== undefined ? normalizeDecimal(input.limitAmount, base.scale) : f.limitAmount;
    const expiry = input.expiryDate ?? f.expiryDate;
    const bankAccountId = input.bankAccountId !== undefined ? input.bankAccountId : f.bankAccountId;
    const marginPercent = input.marginPercent !== undefined ? input.marginPercent || null : f.marginPercent;
    const ratePercent = input.ratePercent !== undefined ? input.ratePercent || null : f.ratePercent;
    const errors = facilityErrors({ type: f.facilityType, limit, startDate: f.startDate, expiryDate: expiry, marginPercent, ratePercent, bankId: f.bankId, bankAccount: await facilityAccount(tx, companyId, bankAccountId) }, base.scale);
    const keyChange = compareDecimal(limit, f.limitAmount, base.scale) !== 0 || expiry !== f.expiryDate;
    if (keyChange && !input.reason?.trim()) errors.push('Say why the limit or expiry changes (default D-189)');
    const fig = await facilityFigures(tx, f, base.scale);
    if ((f.facilityType === 'GUARANTEE_LINE' || f.facilityType === 'LC_LINE') && compareDecimal(limit, fig.exposure.utilised, base.scale) < 0) {
      errors.push(`Live guarantees and letters of credit use ${fig.exposure.utilised}; the limit cannot go below that (default D-195)`);
    }
    if (errors.length) throw treasuryRefused(errors);
    const before = await facilityDto(tx, f, base.scale);
    const [after] = await tx
      .update(bankFacilities)
      .set({
        name: input.name?.trim() ?? f.name,
        bankReference: input.bankReference?.trim() ?? f.bankReference,
        limitAmount: limit,
        expiryDate: expiry,
        marginPercent,
        ratePercent,
        collateral: input.collateral?.trim() ?? f.collateral,
        bankAccountId,
        reason: input.reason?.trim() || f.reason,
        updatedBy: session.user.id,
        updatedByLabel: session.actorLabel,
        updatedAt: new Date()
      })
      .where(eq(bankFacilities.id, id))
      .returning();
    const dto = await facilityDto(tx, after!, base.scale);
    await treasuryAudit(tx, session, companyId, 'bank_facility', id, 'UPDATE', before, { ...dto, reason: input.reason ?? null });
    return dto;
  });
}

/** Closes a facility with a reason, once no guarantee or LC is open on it (D-189). */
export async function closeFacility(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const f = await getFacility(tx, companyId, id, true);
    if (f.status !== 'ACTIVE') throw treasuryRefused([`Facility ${f.code} is already closed`]);
    const [open] = await tx.select({ id: bankInstruments.id }).from(bankInstruments).where(and(eq(bankInstruments.facilityId, id), inArray(bankInstruments.status, [...OPEN_INSTRUMENT]))).limit(1);
    if (open) throw treasuryRefused([`Facility ${f.code} still has a guarantee or letter of credit open on it (default D-189)`]);
    const [after] = await tx
      .update(bankFacilities)
      .set({ status: 'CLOSED', reason, closedAt: new Date(), updatedBy: session.user.id, updatedByLabel: session.actorLabel, updatedAt: new Date() })
      .where(eq(bankFacilities.id, id))
      .returning();
    await treasuryAudit(tx, session, companyId, 'bank_facility', id, 'CLOSE', { status: 'ACTIVE' }, { status: 'CLOSED', reason });
    return facilityDto(tx, after!);
  });
}

/** Records the utilisation of a loan or revolving line as advised by the bank (D-190); insert-only, the latest counts. */
export async function recordUtilisation(db: Database, session: Session, companyId: string, id: string, input: { asOfDate: string; amount: string; note?: string | undefined }) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const f = await getFacility(tx, companyId, id, true);
    const errors: string[] = [];
    if (f.status !== 'ACTIVE') errors.push(`Facility ${f.code} is closed`);
    if (f.facilityType !== 'SHORT_TERM_LOAN' && f.facilityType !== 'REVOLVING') errors.push('Utilisation is recorded by hand only for loans and revolving lines; the others are computed (default D-190)');
    if (input.asOfDate > today()) errors.push('Utilisation is not recorded for a future date');
    if (errors.length) throw treasuryRefused(errors);
    const amount = normalizeDecimal(input.amount, base.scale);
    const [note] = await tx
      .insert(facilityUtilisationNotes)
      .values({ tenantId: session.tenantId, companyId, facilityId: id, asOfDate: input.asOfDate, amount, note: input.note?.trim() ?? '', createdBy: session.user.id, createdByLabel: session.actorLabel })
      .returning();
    await treasuryAudit(tx, session, companyId, 'bank_facility', id, 'UTILISATION', null, { asOfDate: note!.asOfDate, amount, note: note!.note });
    return facilityDto(tx, f, base.scale);
  });
}

/** Utilisation and headroom per facility and per bank, computed on request (D-197). */
export async function facilityExposureReport(db: Database, companyId: string) {
  const { scale } = await baseCurrencyOf(db, companyId);
  const facilities = (await listFacilities(db, companyId)).filter(f => f.status === 'ACTIVE');
  const byBank = new Map<string, { bankId: string; bankCode: string; bankName: string; limitAmount: string; utilisedAmount: string; headroom: string; facilities: number }>();
  for (const f of facilities) {
    const b = byBank.get(f.bankId) ?? { bankId: f.bankId, bankCode: f.bankCode, bankName: f.bankName, limitAmount: '0', utilisedAmount: '0', headroom: '0', facilities: 0 };
    b.limitAmount = sumDecimal([b.limitAmount, f.limitAmount], scale);
    b.utilisedAmount = sumDecimal([b.utilisedAmount, f.utilisedAmount], scale);
    b.headroom = subtractDecimal(b.limitAmount, b.utilisedAmount, scale);
    b.facilities += 1;
    byBank.set(f.bankId, b);
  }
  const limit = sumDecimal(facilities.map(f => f.limitAmount), scale);
  const utilised = sumDecimal(facilities.map(f => f.utilisedAmount), scale);
  return { facilities, byBank: [...byBank.values()], totals: { limitAmount: limit, utilisedAmount: utilised, headroom: subtractDecimal(limit, utilised, scale) } };
}

// ---------- guarantees and letters of credit (D-191 to D-195) ----------

export interface InstrumentInput {
  facilityId: string;
  guaranteeType?: Instrument['guaranteeType'] | undefined;
  beneficiary?: string | undefined;
  customerId?: string | null | undefined;
  supplierId?: string | null | undefined;
  purchaseOrderId?: string | null | undefined;
  purpose?: string | undefined;
  amount: string;
  tolerancePercent?: string | undefined;
  issueDate: string;
  expiryDate: string;
  claimExpiryDate?: string | null | undefined;
  latestShipmentDate?: string | null | undefined;
  incoterm?: string | undefined;
  port?: string | undefined;
}

export async function instrumentDto(db: Database, i: Instrument, scale?: number) {
  const s = scale ?? (await baseCurrencyOf(db, i.companyId)).scale;
  const [facility] = await db.select({ code: bankFacilities.code, name: bankFacilities.name }).from(bankFacilities).where(eq(bankFacilities.id, i.facilityId));
  const [customer] = i.customerId ? await db.select({ name: customers.name }).from(customers).where(eq(customers.id, i.customerId)) : [];
  const [supplier] = i.supplierId ? await db.select({ code: suppliers.code, name: suppliers.name }).from(suppliers).where(eq(suppliers.id, i.supplierId)) : [];
  const [po] = i.purchaseOrderId ? await db.select({ number: purchaseOrders.number }).from(purchaseOrders).where(eq(purchaseOrders.id, i.purchaseOrderId)) : [];
  const drawings = i.kind === 'LC' ? await drawingsOf(db, [i.id]) : [];
  const invoices = drawings.some(d => d.supplierInvoiceId)
    ? await db.select({ id: supplierInvoices.id, number: supplierInvoices.number }).from(supplierInvoices).where(inArray(supplierInvoices.id, drawings.filter(d => d.supplierInvoiceId).map(d => d.supplierInvoiceId!)))
    : [];
  return {
    id: i.id,
    kind: i.kind,
    number: i.number,
    facilityId: i.facilityId,
    facilityCode: facility?.code ?? '',
    facilityName: facility?.name ?? '',
    guaranteeType: i.guaranteeType,
    beneficiary: i.beneficiary,
    customerId: i.customerId,
    customerName: customer?.name ?? null,
    supplierId: i.supplierId,
    supplierName: supplier ? `${supplier.code} ${supplier.name}` : null,
    purchaseOrderId: i.purchaseOrderId,
    purchaseOrderNumber: po?.number ?? null,
    purpose: i.purpose,
    currency: i.currency.trim(),
    amount: i.amount,
    tolerancePercent: i.tolerancePercent,
    ceiling: i.kind === 'LC' ? lcCeiling(i.amount, i.tolerancePercent, s) : i.amount,
    drawnAmount: sumDecimal(drawings.filter(d => d.status !== 'CANCELLED').map(d => d.amount), s),
    settledAmount: sumDecimal(drawings.filter(d => d.status === 'SETTLED').map(d => d.amount), s),
    utilisedAmount: instrumentUtilisation(exposureOf(i, drawings, s), s),
    issueDate: i.issueDate,
    expiryDate: i.expiryDate,
    claimExpiryDate: i.claimExpiryDate,
    effectiveExpiry: effectiveExpiry(i),
    latestShipmentDate: i.latestShipmentDate,
    incoterm: i.incoterm,
    port: i.port,
    bankReference: i.bankReference,
    status: i.status,
    pendingAmendment: i.amendRequestId ? { amount: i.amendAmount, expiryDate: i.amendExpiryDate, reason: i.amendReason ?? '' } : null,
    amendedAt: i.amendedAt?.toISOString() ?? null,
    claimAmount: i.claimAmount,
    endDate: i.endDate,
    reason: i.reason,
    createdBy: i.createdBy,
    createdByLabel: i.createdByLabel,
    approvedByLabel: i.approvedByLabel,
    issuedByLabel: i.issuedByLabel,
    endedByLabel: i.endedByLabel,
    createdAt: i.createdAt.toISOString(),
    drawings: drawings.map(d => ({
      id: d.id,
      drawingDate: d.drawingDate,
      amount: d.amount,
      reference: d.reference,
      supplierInvoiceId: d.supplierInvoiceId,
      supplierInvoiceNumber: invoices.find(x => x.id === d.supplierInvoiceId)?.number ?? null,
      status: d.status,
      settledDate: d.settledDate,
      reason: d.reason,
      createdByLabel: d.createdByLabel,
      settledByLabel: d.settledByLabel
    }))
  };
}

export async function getInstrument(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(bankInstruments).where(and(eq(bankInstruments.id, id), eq(bankInstruments.companyId, companyId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw notFound('Guarantee or letter of credit');
  return row;
}

export const getInstrumentDto = async (db: Database, companyId: string, id: string) => instrumentDto(db, await getInstrument(db, companyId, id));

export async function listInstruments(db: Database, companyId: string, filter: { kind?: InstrumentKind | undefined; status?: Instrument['status'] | undefined; facilityId?: string | undefined }) {
  const { scale } = await baseCurrencyOf(db, companyId);
  const rows = await db
    .select()
    .from(bankInstruments)
    .where(
      and(
        eq(bankInstruments.companyId, companyId),
        filter.kind ? eq(bankInstruments.kind, filter.kind) : undefined,
        filter.status ? eq(bankInstruments.status, filter.status) : undefined,
        filter.facilityId ? eq(bankInstruments.facilityId, filter.facilityId) : undefined
      )
    )
    .orderBy(desc(bankInstruments.createdAt))
    .limit(200);
  return Promise.all(rows.map(r => instrumentDto(db, r, scale)));
}

/** Enters a draft guarantee or LC on an active facility of the right type (D-191, D-193). Nothing posts. */
export async function createInstrument(db: Database, session: Session, companyId: string, kind: InstrumentKind, input: InstrumentInput) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const f = await getFacility(tx, companyId, input.facilityId);
    let beneficiary = input.beneficiary?.trim() ?? '';
    if (kind === 'GUARANTEE' && input.customerId) {
      const [c] = await tx.select().from(customers).where(and(eq(customers.id, input.customerId), eq(customers.companyId, companyId)));
      if (!c) throw notFound('Customer');
      if (!beneficiary) beneficiary = c.name;
    }
    if (kind === 'LC') {
      const [sup] = input.supplierId ? await tx.select().from(suppliers).where(and(eq(suppliers.id, input.supplierId), eq(suppliers.companyId, companyId))) : [];
      if (input.supplierId && !sup) throw notFound('Supplier');
      if (sup && sup.status !== 'ACTIVE') throw treasuryRefused([`Supplier ${sup.code} is ${sup.status.toLowerCase()}`]);
      if (sup && !beneficiary) beneficiary = sup.name;
      if (input.purchaseOrderId) {
        const [po] = await tx.select().from(purchaseOrders).where(and(eq(purchaseOrders.id, input.purchaseOrderId), eq(purchaseOrders.companyId, companyId)));
        if (!po) throw notFound('Purchase order');
        if (po.supplierId !== input.supplierId) throw treasuryRefused([`Purchase order ${po.number} is for another supplier`]);
      }
    }
    const amount = normalizeDecimal(input.amount, base.scale);
    const tolerance = kind === 'LC' ? input.tolerancePercent || '0' : '0';
    const errors = instrumentErrors(
      {
        kind,
        amount,
        issueDate: input.issueDate,
        expiryDate: input.expiryDate,
        claimExpiryDate: kind === 'GUARANTEE' ? input.claimExpiryDate : input.claimExpiryDate,
        latestShipmentDate: input.latestShipmentDate,
        tolerancePercent: kind === 'GUARANTEE' ? input.tolerancePercent : tolerance,
        beneficiary,
        guaranteeType: input.guaranteeType,
        supplierId: input.supplierId,
        facility: { type: f.facilityType, status: f.status, currency: f.currency.trim() },
        currency: base.code
      },
      base.scale
    );
    if (errors.length) throw treasuryRefused(errors);
    const [i] = await tx
      .insert(bankInstruments)
      .values({
        tenantId: session.tenantId,
        companyId,
        kind,
        facilityId: f.id,
        guaranteeType: kind === 'GUARANTEE' ? input.guaranteeType! : null,
        beneficiary,
        customerId: kind === 'GUARANTEE' ? (input.customerId ?? null) : null,
        supplierId: kind === 'LC' ? input.supplierId! : null,
        purchaseOrderId: kind === 'LC' ? (input.purchaseOrderId ?? null) : null,
        purpose: input.purpose?.trim() ?? '',
        currency: base.code,
        amount,
        tolerancePercent: tolerance,
        issueDate: input.issueDate,
        expiryDate: input.expiryDate,
        claimExpiryDate: kind === 'GUARANTEE' ? (input.claimExpiryDate ?? null) : null,
        latestShipmentDate: kind === 'LC' ? (input.latestShipmentDate ?? null) : null,
        incoterm: kind === 'LC' ? (input.incoterm?.trim() ?? '') : '',
        port: kind === 'LC' ? (input.port?.trim() ?? '') : '',
        createdBy: session.user.id,
        createdByLabel: session.actorLabel
      })
      .returning();
    const dto = await instrumentDto(tx, i!, base.scale);
    await treasuryAudit(tx, session, companyId, entity(kind), i!.id, 'CREATE', null, dto);
    return dto;
  });
}

/** Sends a draft for approval: one request of its type on its amount. Only its creator submits it. */
export async function submitInstrument(db: Database, session: Session, companyId: string, id: string) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const i = await getInstrument(tx, companyId, id, true);
    if (i.status !== 'DRAFT') throw treasuryRefused([`The ${kindLabel(i.kind)} is ${i.status.toLowerCase()}; only a draft can be submitted`]);
    if (i.createdBy !== session.user.id) throw forbidden('not_creator', `Only ${i.createdByLabel}, who entered this ${kindLabel(i.kind)}, can submit it`);
    const [request] = await tx
      .insert(approvalRequests)
      .values({ tenantId: session.tenantId, companyId, documentType: INSTRUMENT_APPROVAL_TYPES[i.kind], documentId: i.id, description: `${i.kind === 'GUARANTEE' ? 'Guarantee' : 'Letter of credit'} for ${i.beneficiary}`, amount: i.amount, currency: base.code, requestedBy: session.user.id })
      .returning();
    const [after] = await tx.update(bankInstruments).set({ status: 'SUBMITTED', approvalRequestId: request!.id }).where(eq(bankInstruments.id, id)).returning();
    await treasuryAudit(tx, session, companyId, entity(i.kind), id, 'SUBMIT', { status: i.status }, { status: 'SUBMITTED', approvalRequestId: request!.id, amount: i.amount });
    return instrumentDto(tx, after!, base.scale);
  });
}

/** Utilisation of the facility without this instrument, and what the instrument would use at `amount` (D-195). */
async function headroomCheck(tx: Database, i: Instrument, amount: string, scale: number) {
  const [f] = await tx.select().from(bankFacilities).where(eq(bankFacilities.id, i.facilityId)).for('update');
  const others = (await tx.select().from(bankInstruments).where(eq(bankInstruments.facilityId, i.facilityId))).filter(x => x.id !== i.id);
  const drawings = await drawingsOf(tx, [...others.filter(x => x.kind === 'LC').map(x => x.id), i.id]);
  const otherUtilisation = sumDecimal(others.map(x => instrumentUtilisation(exposureOf(x, drawings, scale), scale)), scale);
  const newUtilisation = instrumentUtilisation({ ...exposureOf(i, drawings, scale), amount, status: 'APPROVED' }, scale);
  return headroomErrors({ facilityLimit: f!.limitAmount, facilityExpiry: f!.expiryDate, facilityStatus: f!.status, otherUtilisation, newUtilisation, today: today() }, scale);
}

/** Checks the request and the approver (decideApproval: APPROVE, within limit, never your own entry). */
async function checkDecision(tx: Database, session: Session, companyId: string, i: Instrument, requestId: string, amount: string) {
  const [request] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, requestId)).for('update');
  if (!request || request.status !== 'PENDING') throw conflict('approval_not_pending', 'This request has already been decided or cancelled');
  const base = await baseCurrencyOf(tx, companyId);
  if (request.currency.trim() !== base.code) throw new AppError(422, 'approval_currency_unsupported', `Approval limits are in ${base.code}; this request is in ${request.currency}`);
  if (compareDecimal(request.amount, amount, base.scale) !== 0) throw treasuryRefused([`The approval request is for ${request.amount}, but the ${kindLabel(i.kind)} is for ${amount}`]);
  if (i.createdBy === session.user.id) throw sodRefused(`You entered this ${kindLabel(i.kind)}; someone else must approve it (default D-191)`);
  const decision = decideApproval(session.principal!, { id: request.id, companyId, type: INSTRUMENT_APPROVAL_TYPES[i.kind], amount, createdBy: i.createdBy });
  if (decision.allowed === false) throw forbidden(decision.code.toLowerCase(), decision.message);
  return { request, base };
}

/** Approves (within limit and headroom, with a BG or LC number) or rejects (back to draft) a submitted instrument (D-191, D-195). */
export async function decideInstrument(db: Database, session: Session, companyId: string, id: string, approve: boolean, note: string | undefined) {
  return db.transaction(async tx => {
    const i = await getInstrument(tx, companyId, id, true);
    if (i.status !== 'SUBMITTED' || !i.approvalRequestId) throw treasuryRefused([`The ${kindLabel(i.kind)} is ${i.status.toLowerCase()}; it is not waiting for approval`]);
    const { request, base } = await checkDecision(tx, session, companyId, i, i.approvalRequestId, i.amount);
    if (approve) {
      const errors = await headroomCheck(tx, i, i.amount, base.scale);
      if (errors.length) throw treasuryRefused(errors);
    }
    await tx.update(approvalRequests).set({ status: approve ? 'APPROVED' : 'REJECTED', decidedBy: session.user.id, decidedAt: new Date(), decisionNote: note ?? null }).where(eq(approvalRequests.id, request.id));
    const number = approve ? await allocateNumber(tx, companyId, i.kind === 'GUARANTEE' ? 'BG' : 'LC', yearOf(today())) : null;
    const [after] = await tx
      .update(bankInstruments)
      .set(approve ? { status: 'APPROVED', number, approvedBy: session.user.id, approvedByLabel: session.actorLabel } : { status: 'DRAFT', approvalRequestId: null })
      .where(eq(bankInstruments.id, id))
      .returning();
    await treasuryAudit(tx, session, companyId, 'approval_request', request.id, approve ? 'APPROVE' : 'REJECT', { status: 'PENDING' }, { status: approve ? 'APPROVED' : 'REJECTED', decisionNote: note ?? null });
    await treasuryAudit(tx, session, companyId, entity(i.kind), id, approve ? 'APPROVE' : 'REJECT', { status: i.status }, { status: after!.status, number, note: note ?? null });
    return instrumentDto(tx, after!, base.scale);
  });
}

/** Records that the bank issued the guarantee or opened the LC, with its reference (D-191, D-193). */
export async function issueInstrument(db: Database, session: Session, companyId: string, id: string, bankReference: string) {
  return db.transaction(async tx => {
    const i = await getInstrument(tx, companyId, id, true);
    if (i.status !== 'APPROVED') throw treasuryRefused([`The ${kindLabel(i.kind)} is ${i.status.toLowerCase()}; only an approved one is issued`]);
    const [after] = await tx
      .update(bankInstruments)
      .set({ status: 'ISSUED', bankReference: bankReference.trim(), issuedBy: session.user.id, issuedByLabel: session.actorLabel, issuedAt: new Date() })
      .where(eq(bankInstruments.id, id))
      .returning();
    await treasuryAudit(tx, session, companyId, entity(i.kind), id, 'ISSUE', { status: i.status }, { status: 'ISSUED', bankReference: bankReference.trim() });
    return instrumentDto(tx, after!);
  });
}

/** Asks to change the amount or expiry of an issued instrument: a reason and a new approval request on the new amount (D-192). */
export async function amendInstrument(db: Database, session: Session, companyId: string, id: string, input: { amount?: string | undefined; expiryDate?: string | undefined; reason: string }) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const i = await getInstrument(tx, companyId, id, true);
    const errors: string[] = [];
    if (i.status !== 'ISSUED') errors.push(`The ${kindLabel(i.kind)} is ${i.status.toLowerCase()}; only an issued one is amended`);
    if (i.amendRequestId) errors.push('An amendment is already waiting for approval');
    const amount = input.amount !== undefined ? normalizeDecimal(input.amount, base.scale) : null;
    if (amount === null && !input.expiryDate) errors.push('Give a new amount or a new expiry date');
    if (amount !== null && compareDecimal(amount, '0', base.scale) <= 0) errors.push('The amount must be positive');
    if (amount !== null && compareDecimal(amount, i.amount, base.scale) === 0 && (!input.expiryDate || input.expiryDate === i.expiryDate)) errors.push('Nothing changes');
    if (input.expiryDate && input.expiryDate <= i.issueDate) errors.push('The expiry date must be after the issue date');
    if (amount !== null && i.kind === 'LC') {
      const drawings = await drawingsOf(tx, [i.id]);
      const drawn = sumDecimal(drawings.filter(d => d.status !== 'CANCELLED').map(d => d.amount), base.scale);
      if (compareDecimal(lcCeiling(amount, i.tolerancePercent, base.scale), drawn, base.scale) < 0) errors.push(`${drawn} is already drawn on this LC`);
    }
    if (errors.length) throw treasuryRefused(errors);
    const [request] = await tx
      .insert(approvalRequests)
      .values({ tenantId: session.tenantId, companyId, documentType: INSTRUMENT_APPROVAL_TYPES[i.kind], documentId: i.id, description: `Amendment of ${i.number}`, amount: amount ?? i.amount, currency: base.code, requestedBy: session.user.id })
      .returning();
    const [after] = await tx
      .update(bankInstruments)
      .set({ amendRequestId: request!.id, amendAmount: amount, amendExpiryDate: input.expiryDate ?? null, amendReason: input.reason })
      .where(eq(bankInstruments.id, id))
      .returning();
    await treasuryAudit(tx, session, companyId, entity(i.kind), id, 'AMEND', { amount: i.amount, expiryDate: i.expiryDate }, { amount: amount ?? i.amount, expiryDate: input.expiryDate ?? i.expiryDate, reason: input.reason, approvalRequestId: request!.id });
    return instrumentDto(tx, after!, base.scale);
  });
}

/**
 * Decides a pending amendment (D-192, D-195): approval by an instrument.approve holder who did not ask for it, within their limit and
 * the facility's headroom at the new amount, applies it; rejection or cancellation drops it. The old values stay in the audit log.
 */
export async function decideAmendment(db: Database, session: Session, companyId: string, id: string, decision: 'approve' | 'reject' | 'cancel', note: string | undefined) {
  return db.transaction(async tx => {
    const i = await getInstrument(tx, companyId, id, true);
    if (!i.amendRequestId) throw treasuryRefused(['No amendment is waiting for a decision']);
    const amount = i.amendAmount ?? i.amount;
    const [request] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, i.amendRequestId));
    const base = await baseCurrencyOf(tx, companyId);
    if (decision === 'approve') {
      if (request?.requestedBy === session.user.id) throw sodRefused('You asked for this amendment; someone else must approve it (default D-192)');
      await checkDecision(tx, session, companyId, { ...i, createdBy: request!.requestedBy }, i.amendRequestId, amount);
      const errors = await headroomCheck(tx, i, amount, base.scale);
      if (errors.length) throw treasuryRefused(errors);
    } else if (!request || request.status !== 'PENDING') throw conflict('approval_not_pending', 'This request has already been decided or cancelled');
    const status = decision === 'approve' ? 'APPROVED' : decision === 'reject' ? 'REJECTED' : 'CANCELLED';
    await tx.update(approvalRequests).set({ status, decidedBy: session.user.id, decidedAt: new Date(), decisionNote: note ?? null }).where(eq(approvalRequests.id, i.amendRequestId));
    const expiry = i.amendExpiryDate ?? i.expiryDate;
    const claimExpiry = i.claimExpiryDate && i.claimExpiryDate < expiry ? expiry : i.claimExpiryDate;
    const [after] = await tx
      .update(bankInstruments)
      .set(
        decision === 'approve'
          ? { amount, expiryDate: expiry, claimExpiryDate: claimExpiry, amendRequestId: null, amendAmount: null, amendExpiryDate: null, amendReason: null, amendedAt: new Date() }
          : { amendRequestId: null, amendAmount: null, amendExpiryDate: null, amendReason: null }
      )
      .where(eq(bankInstruments.id, id))
      .returning();
    await treasuryAudit(tx, session, companyId, 'approval_request', i.amendRequestId, decision.toUpperCase(), { status: 'PENDING' }, { status, decisionNote: note ?? null });
    await treasuryAudit(
      tx,
      session,
      companyId,
      entity(i.kind),
      id,
      `AMENDMENT_${status}`,
      { amount: i.amount, expiryDate: i.expiryDate, claimExpiryDate: i.claimExpiryDate },
      decision === 'approve' ? { amount, expiryDate: expiry, claimExpiryDate: claimExpiry, reason: i.amendReason } : { note: note ?? null }
    );
    return instrumentDto(tx, after!, base.scale);
  });
}

/**
 * Ends an issued instrument (D-192, D-194): a guarantee is RELEASED or CLAIMED (recorded only, D-188), a letter of credit CLOSED; either
 * EXPIRED on or after its effective expiry. The end date is not in the future.
 */
export async function endInstrument(
  db: Database,
  session: Session,
  companyId: string,
  id: string,
  status: 'RELEASED' | 'EXPIRED' | 'CLAIMED' | 'CLOSED',
  input: { endDate: string; reason?: string | undefined; claimAmount?: string | undefined }
) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const i = await getInstrument(tx, companyId, id, true);
    const errors: string[] = [];
    if (i.status !== 'ISSUED') errors.push(`The ${kindLabel(i.kind)} is ${i.status.toLowerCase()}; only an issued one is ${status.toLowerCase()}`);
    if ((status === 'RELEASED' || status === 'CLAIMED') && i.kind !== 'GUARANTEE') errors.push(`Only a guarantee is ${status.toLowerCase()}`);
    if (status === 'CLOSED' && i.kind !== 'LC') errors.push('Only a letter of credit is closed; a guarantee is released');
    if (i.amendRequestId) errors.push('Decide or cancel the pending amendment first');
    if (input.endDate > today()) errors.push('The date is not in the future');
    if (status === 'EXPIRED' && input.endDate < effectiveExpiry(i)) errors.push(`It expires on or after ${effectiveExpiry(i)}`);
    const claimAmount = status === 'CLAIMED' ? normalizeDecimal(input.claimAmount ?? '0', base.scale) : null;
    if (claimAmount !== null && (compareDecimal(claimAmount, '0', base.scale) <= 0 || compareDecimal(claimAmount, i.amount, base.scale) > 0)) errors.push(`A claim is positive and at most ${i.amount} (default D-192)`);
    if (status === 'CLAIMED' && !input.reason?.trim()) errors.push('Record what was claimed and why');
    if (i.kind === 'LC') {
      const drawings = await drawingsOf(tx, [i.id]);
      if (drawings.some(d => d.status === 'ACCEPTED')) errors.push('Settle or cancel its accepted drawings first (default D-194)');
      const settled = sumDecimal(drawings.filter(d => d.status === 'SETTLED').map(d => d.amount), base.scale);
      if (status === 'CLOSED' && compareDecimal(settled, i.amount, base.scale) < 0 && !input.reason?.trim()) errors.push('A letter of credit not fully drawn is closed only with a reason (default D-194)');
    }
    if (errors.length) throw treasuryRefused(errors);
    const [after] = await tx
      .update(bankInstruments)
      .set({ status, endDate: input.endDate, reason: input.reason?.trim() || null, claimAmount, endedBy: session.user.id, endedByLabel: session.actorLabel, endedAt: new Date() })
      .where(eq(bankInstruments.id, id))
      .returning();
    await treasuryAudit(tx, session, companyId, entity(i.kind), id, status === 'CLAIMED' ? 'CLAIM' : status === 'RELEASED' ? 'RELEASE' : status === 'CLOSED' ? 'CLOSE' : 'EXPIRE', { status: i.status }, { status, endDate: input.endDate, claimAmount, reason: input.reason ?? null });
    return instrumentDto(tx, after!, base.scale);
  });
}

/**
 * Cancels an instrument with a reason: a draft, submitted or approved one by its creator or an instrument.approve holder (an open request
 * goes with it); an opened LC with no drawings only by an instrument.approve holder (D-194).
 */
export async function cancelInstrument(db: Database, session: Session, companyId: string, id: string, reason: string, mayApprove: boolean) {
  return db.transaction(async tx => {
    const i = await getInstrument(tx, companyId, id, true);
    const errors: string[] = [];
    if (!['DRAFT', 'SUBMITTED', 'APPROVED'].includes(i.status) && !(i.kind === 'LC' && i.status === 'ISSUED')) errors.push(`The ${kindLabel(i.kind)} is ${i.status.toLowerCase()}; it cannot be cancelled${i.kind === 'GUARANTEE' && i.status === 'ISSUED' ? ' (release it instead)' : ''}`);
    if (i.status === 'ISSUED' && !mayApprove) throw forbidden('permission_denied', 'Only an approver cancels an opened letter of credit');
    if (i.status !== 'ISSUED' && i.createdBy !== session.user.id && !mayApprove) throw forbidden('not_creator', `Only ${i.createdByLabel}, who entered it, or an approver can cancel it`);
    if (i.kind === 'LC' && (await drawingsOf(tx, [i.id])).some(d => d.status !== 'CANCELLED')) errors.push('A letter of credit with drawings is closed, not cancelled (default D-194)');
    if (i.amendRequestId) errors.push('Decide or cancel the pending amendment first');
    if (errors.length) throw treasuryRefused(errors);
    if (i.approvalRequestId) {
      await tx.update(approvalRequests).set({ status: 'CANCELLED', decidedBy: session.user.id, decidedAt: new Date(), decisionNote: reason }).where(and(eq(approvalRequests.id, i.approvalRequestId), eq(approvalRequests.status, 'PENDING')));
    }
    const [after] = await tx.update(bankInstruments).set({ status: 'CANCELLED', reason }).where(eq(bankInstruments.id, id)).returning();
    await treasuryAudit(tx, session, companyId, entity(i.kind), id, 'CANCEL', { status: i.status }, { status: 'CANCELLED', reason });
    return instrumentDto(tx, after!);
  });
}

// ---------- LC drawings (D-194) ----------

/** Accepts a presentation of documents under an opened LC, within its amount plus tolerance; optionally linked to a posted invoice. */
export async function addDrawing(db: Database, session: Session, companyId: string, id: string, input: { drawingDate: string; amount: string; reference?: string | undefined; supplierInvoiceId?: string | null | undefined }) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const i = await getInstrument(tx, companyId, id, true);
    if (i.kind !== 'LC') throw treasuryRefused(['Drawings are made under letters of credit only']);
    const drawings = await drawingsOf(tx, [i.id]);
    const amount = normalizeDecimal(input.amount, base.scale);
    const errors = drawingErrors(
      { status: i.status, amount, ceiling: lcCeiling(i.amount, i.tolerancePercent, base.scale), drawnSoFar: sumDecimal(drawings.filter(d => d.status !== 'CANCELLED').map(d => d.amount), base.scale), drawingDate: input.drawingDate, today: today() },
      base.scale
    );
    if (input.supplierInvoiceId) {
      const [inv] = await tx.select().from(supplierInvoices).where(and(eq(supplierInvoices.id, input.supplierInvoiceId), eq(supplierInvoices.companyId, companyId)));
      if (!inv) throw notFound('Supplier invoice');
      if (inv.supplierId !== i.supplierId || inv.status !== 'POSTED') errors.push(`Invoice ${inv.number} is not a posted invoice of the LC's supplier`);
    }
    if (errors.length) throw treasuryRefused(errors);
    const [d] = await tx
      .insert(lcDrawings)
      .values({ tenantId: session.tenantId, companyId, instrumentId: i.id, drawingDate: input.drawingDate, amount, reference: input.reference?.trim() ?? '', supplierInvoiceId: input.supplierInvoiceId ?? null, createdBy: session.user.id, createdByLabel: session.actorLabel })
      .returning();
    await treasuryAudit(tx, session, companyId, 'lc_drawing', d!.id, 'CREATE', null, { lc: i.number, drawingDate: d!.drawingDate, amount, reference: d!.reference, supplierInvoiceId: d!.supplierInvoiceId });
    return instrumentDto(tx, i, base.scale);
  });
}

/** Settles (recorded only, D-188) or cancels an accepted drawing. */
export async function decideDrawing(db: Database, session: Session, companyId: string, id: string, drawingId: string, action: 'settle' | 'cancel', input: { settledDate?: string | undefined; reason?: string | undefined }) {
  return db.transaction(async tx => {
    const i = await getInstrument(tx, companyId, id, true);
    const [d] = await tx.select().from(lcDrawings).where(and(eq(lcDrawings.id, drawingId), eq(lcDrawings.instrumentId, i.id))).for('update');
    if (!d) throw notFound('Drawing');
    const errors: string[] = [];
    if (d.status !== 'ACCEPTED') errors.push(`The drawing is ${d.status.toLowerCase()}`);
    const settledDate = input.settledDate ?? today();
    if (action === 'settle' && (settledDate > today() || settledDate < d.drawingDate)) errors.push('The settlement date is between the drawing date and today');
    if (action === 'cancel' && !input.reason?.trim()) errors.push('Say why the drawing is cancelled');
    if (errors.length) throw treasuryRefused(errors);
    await tx
      .update(lcDrawings)
      .set(action === 'settle' ? { status: 'SETTLED', settledDate, settledBy: session.user.id, settledByLabel: session.actorLabel } : { status: 'CANCELLED', reason: input.reason!.trim() })
      .where(eq(lcDrawings.id, d.id));
    await treasuryAudit(tx, session, companyId, 'lc_drawing', d.id, action === 'settle' ? 'SETTLE' : 'CANCEL', { status: d.status }, action === 'settle' ? { status: 'SETTLED', settledDate } : { status: 'CANCELLED', reason: input.reason });
    return instrumentDto(tx, i);
  });
}

// ---------- expiring list (D-197) ----------

/** Live instruments (approved or issued) and active facilities expiring within `days` of today, or already past, computed on request. */
export async function expiringList(db: Database, companyId: string, days: number) {
  const now = today();
  const rows = await db.select().from(bankInstruments).where(and(eq(bankInstruments.companyId, companyId), inArray(bankInstruments.status, ['APPROVED', 'ISSUED'])));
  const facilities = await db.select().from(bankFacilities).where(and(eq(bankFacilities.companyId, companyId), eq(bankFacilities.status, 'ACTIVE')));
  const instruments = expiringWithin(
    rows.map(r => ({ id: r.id, kind: r.kind, number: r.number, beneficiary: r.beneficiary, amount: r.amount, status: r.status, facilityCode: facilities.find(f => f.id === r.facilityId)?.code ?? '', expiryDate: effectiveExpiry(r) })),
    now,
    days
  );
  return {
    today: now,
    days,
    instruments,
    facilities: expiringWithin(facilities.map(f => ({ id: f.id, code: f.code, name: f.name, facilityType: f.facilityType, limitAmount: f.limitAmount, expiryDate: f.expiryDate })), now, days)
  };
}
