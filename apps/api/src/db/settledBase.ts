import { sql } from 'drizzle-orm';
import { apOpenItems, arOpenItems } from './schema.ts';

// T-19i (D-211): what the payments or receipts in force have released from an open item, in the base currency. For a base-currency item
// it equals `settled_amount`; for a foreign one `settled_amount` is in the item's currency and this is the booked base value released.
export const apSettledBase = sql<string>`coalesce((select sum(coalesce(pa.base_amount, pa.amount)) from payment_allocations pa join supplier_payments sp on sp.id = pa.payment_id where pa.open_item_id = ${apOpenItems.id} and pa.released_at is null and sp.status = 'POSTED'), 0)`;
export const arSettledBase = sql<string>`coalesce((select sum(coalesce(ra.base_amount, ra.amount)) from receipt_allocations ra where ra.open_item_id = ${arOpenItems.id} and ra.released_at is null), 0)`;
