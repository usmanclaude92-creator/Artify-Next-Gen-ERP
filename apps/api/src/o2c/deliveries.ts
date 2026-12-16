import { and, asc, desc, eq } from 'drizzle-orm';
import { QUANTITY_SCALE, addDecimal, compareDecimal, subtractDecimal } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { allocateNumber } from '../db/numbering.ts';
import { customers, deliveryNoteLines, deliveryNotes, salesOrderLines } from '../db/schema.ts';
import { notFound } from '../errors.ts';
import type { Session } from '../session.ts';
import { o2cAudit, o2cRefused, yearOf } from './common.ts';
import { assertReleased, getOrder, orderLines } from './orders.ts';

// Delivery notes (plan T-18a, default D-93): quantities of goods lines delivered against a released order. Nothing posts to the
// ledger before Wave 5 (no stock or cost of sales); a posted delivery allows invoicing of what it delivered.

type Delivery = typeof deliveryNotes.$inferSelect;

export interface DeliveryInput {
  orderId: string;
  deliveryDate: string;
  shipTo?: string | undefined;
  lines: { orderLineId: string; quantity: string }[];
}

export async function getDelivery(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(deliveryNotes).where(and(eq(deliveryNotes.id, id), eq(deliveryNotes.companyId, companyId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw notFound('Delivery note');
  return row;
}

export async function deliveryDto(db: Database, d: Delivery) {
  const lines = await db.select().from(deliveryNoteLines).where(eq(deliveryNoteLines.deliveryId, d.id)).orderBy(asc(deliveryNoteLines.lineNo));
  const so = await getOrder(db, d.companyId, d.orderId);
  const ol = await orderLines(db, d.orderId);
  return {
    id: d.id,
    number: d.number,
    orderId: d.orderId,
    orderNumber: so.number,
    deliveryDate: d.deliveryDate,
    shipTo: d.shipTo,
    status: d.status,
    createdByLabel: d.createdByLabel,
    postedByLabel: d.postedByLabel,
    postedAt: d.postedAt?.toISOString() ?? null,
    reversedAt: d.reversedAt?.toISOString() ?? null,
    lines: lines.map(l => {
      const o = ol.find(x => x.id === l.orderLineId);
      return { id: l.id, lineNo: l.lineNo, orderLineId: l.orderLineId, description: o?.description ?? '', uom: o?.uom ?? '', quantity: l.quantity };
    })
  };
}

/** What each delivery line may still deliver: goods lines of this order, never more than ordered minus delivered (D-93). */
function deliveryErrors(input: DeliveryInput['lines'], ol: (typeof salesOrderLines.$inferSelect)[]): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  input.forEach((l, i) => {
    const where = `Line ${i + 1}`;
    const o = ol.find(x => x.id === l.orderLineId);
    if (!o) return void errors.push(`${where}: not a line of this sales order`);
    if (seen.has(o.id)) errors.push(`${where}: order line ${o.lineNo} is listed twice`);
    seen.add(o.id);
    if (o.lineType !== 'GOODS') errors.push(`${where}: order line ${o.lineNo} is a service; services are invoiced directly, not delivered (default D-89)`);
    if (compareDecimal(l.quantity, '0', QUANTITY_SCALE) <= 0) errors.push(`${where}: the quantity must be positive`);
    const open = subtractDecimal(o.quantity, o.deliveredQty, QUANTITY_SCALE);
    if (compareDecimal(l.quantity, open, QUANTITY_SCALE) > 0) errors.push(`${where}: ${l.quantity} exceeds the ${open} still to deliver on order line ${o.lineNo}`);
  });
  return errors;
}

export async function createDelivery(db: Database, session: Session, companyId: string, input: DeliveryInput) {
  return db.transaction(async tx => {
    const so = await assertReleased(tx, companyId, input.orderId);
    const errors = deliveryErrors(input.lines, await orderLines(tx, so.id));
    if (errors.length) throw o2cRefused(errors);
    const number = await allocateNumber(tx, companyId, 'DN', yearOf(input.deliveryDate));
    const [d] = await tx
      .insert(deliveryNotes)
      .values({ tenantId: session.tenantId, companyId, number, orderId: so.id, deliveryDate: input.deliveryDate, shipTo: input.shipTo ?? '', createdBy: session.user.id, createdByLabel: session.actorLabel })
      .returning();
    await tx.insert(deliveryNoteLines).values(input.lines.map((l, i) => ({ deliveryId: d!.id, companyId, lineNo: i + 1, orderLineId: l.orderLineId, quantity: l.quantity })));
    const dto = await deliveryDto(tx, d!);
    await o2cAudit(tx, session, companyId, 'delivery_note', d!.id, 'CREATE', null, dto);
    return dto;
  });
}

/** Posts a draft delivery: the order must still be released and the customer not on a manual credit hold (D-91, D-93). */
export async function postDelivery(db: Database, session: Session, companyId: string, id: string) {
  return db.transaction(async tx => {
    const d = await getDelivery(tx, companyId, id, true);
    if (d.status === 'POSTED') return deliveryDto(tx, d);
    if (d.status !== 'DRAFT') throw o2cRefused([`${d.number} is ${d.status.toLowerCase()}`]);
    const so = await assertReleased(tx, companyId, d.orderId, true);
    const [customer] = await tx.select().from(customers).where(eq(customers.id, so.customerId));
    if (customer!.creditHold) throw o2cRefused([`Customer ${customer!.code} is on credit hold; nothing is delivered until Credit lifts it (default D-91)`]);
    if (customer!.status !== 'ACTIVE') throw o2cRefused([`Customer ${customer!.code} is ${customer!.status.toLowerCase()}`]);
    const ol = await orderLines(tx, so.id, true);
    const lines = await tx.select().from(deliveryNoteLines).where(eq(deliveryNoteLines.deliveryId, id));
    const errors = deliveryErrors(lines.map(l => ({ orderLineId: l.orderLineId, quantity: l.quantity })), ol);
    if (errors.length) throw o2cRefused(errors);
    for (const l of lines) {
      const o = ol.find(x => x.id === l.orderLineId)!;
      await tx.update(salesOrderLines).set({ deliveredQty: addDecimal(o.deliveredQty, l.quantity, QUANTITY_SCALE) }).where(eq(salesOrderLines.id, o.id));
    }
    const [after] = await tx.update(deliveryNotes).set({ status: 'POSTED', postedBy: session.user.id, postedByLabel: session.actorLabel, postedAt: new Date() }).where(eq(deliveryNotes.id, id)).returning();
    await o2cAudit(tx, session, companyId, 'delivery_note', id, 'POST', { status: d.status }, { status: 'POSTED', order: so.number, lines: lines.map(l => ({ orderLineId: l.orderLineId, quantity: l.quantity })) });
    return deliveryDto(tx, after!);
  });
}

/** Reverses a posted delivery while its quantities are not yet invoiced: the order's delivered counters go back. */
export async function reverseDelivery(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const d = await getDelivery(tx, companyId, id, true);
    if (d.status !== 'POSTED') throw o2cRefused([`${d.number} is ${d.status.toLowerCase()}; only a posted delivery can be reversed`]);
    const so = await assertReleased(tx, companyId, d.orderId, true);
    const ol = await orderLines(tx, so.id, true);
    const lines = await tx.select().from(deliveryNoteLines).where(eq(deliveryNoteLines.deliveryId, id));
    const errors: string[] = [];
    for (const l of lines) {
      const o = ol.find(x => x.id === l.orderLineId)!;
      const left = subtractDecimal(o.deliveredQty, l.quantity, QUANTITY_SCALE);
      if (compareDecimal(left, o.invoicedQty, QUANTITY_SCALE) < 0) errors.push(`Order line ${o.lineNo}: ${o.invoicedQty} is already invoiced; reverse the invoice first`);
    }
    if (errors.length) throw o2cRefused(errors);
    for (const l of lines) {
      const o = ol.find(x => x.id === l.orderLineId)!;
      o.deliveredQty = subtractDecimal(o.deliveredQty, l.quantity, QUANTITY_SCALE);
      await tx.update(salesOrderLines).set({ deliveredQty: o.deliveredQty }).where(eq(salesOrderLines.id, o.id));
    }
    const [after] = await tx.update(deliveryNotes).set({ status: 'REVERSED', reversedBy: session.user.id, reversedAt: new Date() }).where(eq(deliveryNotes.id, id)).returning();
    await o2cAudit(tx, session, companyId, 'delivery_note', id, 'REVERSE', { status: 'POSTED' }, { status: 'REVERSED', reason });
    return deliveryDto(tx, after!);
  });
}

export async function cancelDelivery(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const d = await getDelivery(tx, companyId, id, true);
    if (d.status !== 'DRAFT') throw o2cRefused([`${d.number} is ${d.status.toLowerCase()}; only a draft can be cancelled`]);
    const [after] = await tx.update(deliveryNotes).set({ status: 'CANCELLED' }).where(eq(deliveryNotes.id, id)).returning();
    await o2cAudit(tx, session, companyId, 'delivery_note', id, 'CANCEL', { status: d.status }, { status: 'CANCELLED', reason });
    return deliveryDto(tx, after!);
  });
}

export async function listDeliveries(db: Database, companyId: string, orderId?: string) {
  const rows = await db
    .select()
    .from(deliveryNotes)
    .where(and(eq(deliveryNotes.companyId, companyId), orderId ? eq(deliveryNotes.orderId, orderId) : undefined))
    .orderBy(desc(deliveryNotes.createdAt))
    .limit(200);
  return Promise.all(rows.map(d => deliveryDto(db, d)));
}
