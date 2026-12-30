/**
 * Orders: placing (from the website, or entered by staff), status workflow, delivery fee, payments.
 * Prices always come from the database, never from the customer's browser.
 */
import { and, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import * as schema from "../../db/schema.ts";
import type { AnyDb } from "../../db/types.ts";
import { makeOrderRef } from "../../lib/order-ref.ts";
import { ORDER_REF } from "../../lib/whatsapp-order.ts";
import { normalizeKenyanPhone } from "../../lib/phone.ts";
import { render } from "../templates.ts";
import { PlanChoice, allocatePayments, buildSchedule, eatDate, planSchedule, rescheduleForTotal, summarise, validatePlan, writeSchedule, type InstallmentSettings, type Tx } from "./installments.ts";

export const KENYA_COUNTIES = [
  "Baringo", "Bomet", "Bungoma", "Busia", "Elgeyo-Marakwet", "Embu", "Garissa", "Homa Bay", "Isiolo", "Kajiado", "Kakamega",
  "Kericho", "Kiambu", "Kilifi", "Kirinyaga", "Kisii", "Kisumu", "Kitui", "Kwale", "Laikipia", "Lamu", "Machakos", "Makueni",
  "Mandera", "Marsabit", "Meru", "Migori", "Mombasa", "Murang'a", "Nairobi", "Nakuru", "Nandi", "Narok", "Nyamira", "Nyandarua",
  "Nyeri", "Samburu", "Siaya", "Taita-Taveta", "Tana River", "Tharaka-Nithi", "Trans Nzoia", "Turkana", "Uasin Gishu", "Vihiga",
  "Wajir", "West Pokot",
] as const;

export const PlaceOrderInput = z
  .object({
    items: z.array(z.object({ id: z.string().min(1).max(64), qty: z.number().int().min(1).max(100) })).min(1).max(50),
    customer: z.object({
      name: z.string().trim().max(80),
      phone: z.string().trim().max(20),
    }),
    fulfilment: z.enum(["delivery", "pickup"]),
    county: z.enum(KENYA_COUNTIES).optional(),
    town: z.string().trim().max(80).optional(),
    notes: z.string().trim().max(500).optional(),
    /** "app": placed in the shop. "whatsapp": the customer also sends it to us on WhatsApp. */
    channel: z.enum(["app", "whatsapp"]).default("app"),
    paymentPlan: z.discriminatedUnion("type", [z.object({ type: z.literal("full") }), PlanChoice.extend({ type: z.literal("installments") })]).default({ type: "full" }),
    /** Honeypot: real customers never fill this hidden field. */
    website: z.string().max(0).optional(),
  })
  // All field rules live here so the customer sees every problem at once, not one per attempt.
  .superRefine((v, ctx) => {
    if (v.customer.name.length < 2) ctx.addIssue({ code: "custom", path: ["customer", "name"], message: "Please enter your full name" });
    if (!normalizeKenyanPhone(v.customer.phone)) ctx.addIssue({ code: "custom", path: ["customer", "phone"], message: "Enter a valid Kenyan phone number, e.g. 0712 345 678" });
    if (v.fulfilment === "delivery") {
      if (!v.county) ctx.addIssue({ code: "custom", path: ["county"], message: "Choose a county for delivery" });
      if (!v.town || v.town.length < 2) ctx.addIssue({ code: "custom", path: ["town"], message: "Enter your town or area for delivery" });
    }
  });
export type PlaceOrderInput = z.infer<typeof PlaceOrderInput>;

/** Extra fields for an order entered by staff (the rest is checked by PlaceOrderInput). */
export const StaffOrderExtras = z.object({
  source: z.enum(["whatsapp", "phone", "walk_in"]),
  items: z
    .array(z.object({ id: z.string(), unitPriceKes: z.number().int().min(1).max(20_000_000).optional() }))
    .refine((v) => new Set(v.map((i) => i.id)).size === v.length, "Each product can only be listed once; change its quantity instead"),
  deliveryFeeKes: z.number().int().min(0).max(1_000_000).optional(),
  /** Order number the customer already has (from a WhatsApp message whose order never reached the server). */
  ref: z.string().regex(ORDER_REF, "This is not a valid order number").optional(),
});
/** canSetPrices: admins may agree any price; other staff only price products that have no price in the shop. */
export type StaffOrder = z.infer<typeof StaffOrderExtras> & { actorId: string; canSetPrices: boolean };
const SOURCE_NOTE = { whatsapp: "WhatsApp order entered by staff", phone: "Phone order entered by staff", walk_in: "Showroom order entered by staff" };

export class OrderError extends Error {
  constructor(message: string, public status = 400, public details?: unknown) {
    super(message);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function placeOrder(db: AnyDb, input: PlaceOrderInput, userId: string | null, installmentRules: InstallmentSettings, staff?: StaffOrder) {
  const phone = normalizeKenyanPhone(input.customer.phone)!;

  // Abuse guard: at most 5 web orders per phone per hour (staff are not limited).
  const [recent] = staff
    ? []
    : await db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.orders)
        .where(and(eq(schema.orders.customerPhone, phone), gte(schema.orders.createdAt, new Date(Date.now() - 3600_000))));
  if ((recent?.n ?? 0) >= 5) throw new OrderError("Too many orders from this phone number. Please call us to complete your order.", 429);

  // Merge duplicate lines.
  const qtyById = new Map<string, number>();
  for (const it of input.items) qtyById.set(it.id, Math.min(100, (qtyById.get(it.id) ?? 0) + it.qty));
  const ids = [...qtyById.keys()];
  const uuids = ids.filter((i) => UUID.test(i));
  const found = await db
    .select()
    .from(schema.products)
    .where(and(eq(schema.products.isActive, true), or(inArray(schema.products.legacyId, ids), uuids.length ? inArray(schema.products.id, uuids) : sql`false`)));
  const byKey = new Map<string, schema.Product>();
  for (const p of found) {
    if (p.legacyId) byKey.set(p.legacyId, p);
    byKey.set(p.id, p);
  }
  const unavailable = ids.filter((i) => !byKey.has(i));
  if (unavailable.length) throw new OrderError("Some items are no longer available. Please review your cart.", 409, { unavailable });
  const agreed = new Map(staff?.items.map((i) => [i.id, i.unitPriceKes]));
  const priceOf = (i: string): number | null => {
    const p = byKey.get(i)!;
    if (!staff) return p.hidePrice ? null : p.priceKes;
    const a = agreed.get(i);
    if (a !== undefined && p.priceKes !== null && a !== p.priceKes && !staff.canSetPrices) throw new OrderError(`Only an admin can change the price of ${p.name} (${kesText(p.priceKes)}).`, 403);
    return a ?? p.priceKes;
  };
  const noPrice = ids.filter((i) => priceOf(i) === null);
  if (noPrice.length) throw new OrderError(staff ? "Enter the agreed price for items without a set price." : "Some items have no online price. Please call us for a quote.", 409, { priceOnRequest: noPrice });

  const lines = ids.map((i) => {
    const p = byKey.get(i)!;
    const qty = qtyById.get(i)!;
    const price = priceOf(i)!;
    return { productId: p.id, productName: p.name, unitPriceKes: price, qty, lineTotalKes: price * qty };
  });
  const subtotal = lines.reduce((s, l) => s + l.lineTotalKes, 0);
  const plan = input.paymentPlan.type === "installments" ? input.paymentPlan : null;
  const fee = input.fulfilment === "pickup" ? 0 : (staff?.deliveryFeeKes ?? null);
  const total = subtotal + (fee ?? 0);
  if (total > 2_000_000_000) throw new OrderError("The order total is too large");
  if (plan) {
    const why = validatePlan(subtotal, plan, installmentRules);
    if (why) throw new OrderError(why, 400, { field: "paymentPlan" });
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const ref = staff?.ref ?? makeOrderRef();
    try {
      const order = await db.transaction(async (tx) => {
        const [o] = await tx
          .insert(schema.orders)
          .values({
            ref,
            source: staff?.source ?? (input.channel === "whatsapp" ? "whatsapp" : "web"),
            paymentPlan: plan ? "installments" : "full",
            planDepositPercent: plan?.depositPercent ?? null,
            planFrequency: plan?.frequency ?? null,
            planCount: plan?.count ?? null,
            userId,
            customerName: input.customer.name,
            customerPhone: phone,
            fulfilment: input.fulfilment,
            county: input.fulfilment === "delivery" ? input.county! : null,
            town: input.fulfilment === "delivery" ? input.town! : null,
            notes: input.notes || null,
            subtotalKes: subtotal,
            deliveryFeeKes: fee,
            totalKes: total,
          })
          .returning();
        await tx.insert(schema.orderItems).values(lines.map((l) => ({ ...l, orderId: o!.id })));
        await tx.insert(schema.orderStatusHistory).values({ orderId: o!.id, toStatus: "new", changedBy: staff?.actorId ?? null, note: staff ? SOURCE_NOTE[staff.source] : input.channel === "whatsapp" ? "Placed on the website and sent on WhatsApp" : "Placed on the website" });
        if (plan) await writeSchedule(tx, o!.id, buildSchedule(total, plan, eatDate()));
        return o!;
      });
      return { order, lines };
    } catch (e) {
      if (String((e as { cause?: { message?: string } }).cause?.message ?? e).includes("orders_ref_uq")) {
        if (staff?.ref) throw new OrderError(`Order ${staff.ref} is already saved. Find it under Orders instead of entering it again.`, 409);
        continue; // ref collision, retry
      }
      throw e;
    }
  }
  throw new OrderError("Could not create the order, please try again.", 500);
}

/* ---------------------------------------------------------------- workflow */

type Status = (typeof schema.orderStatus.enumValues)[number];

export const TRANSITIONS: Record<Status, Status[]> = {
  new: ["confirmed", "cancelled"],
  confirmed: ["awaiting_payment", "paid", "dispatched", "ready_for_pickup", "cancelled"],
  awaiting_payment: ["paid", "cancelled"],
  paid: ["dispatched", "ready_for_pickup", "completed"],
  dispatched: ["completed"],
  ready_for_pickup: ["completed"],
  completed: [],
  cancelled: [],
};

export const STATUS_LABEL: Record<Status, string> = {
  new: "New",
  confirmed: "Confirmed",
  awaiting_payment: "Awaiting payment",
  paid: "Paid",
  dispatched: "Dispatched",
  ready_for_pickup: "Ready for pickup",
  completed: "Completed",
  cancelled: "Cancelled",
};

/**
 * Ready-made WhatsApp message for the customer about the order's current status
 * (templates/whatsapp/status/<status>.hbs). Staff send it from the admin with one click.
 */
export function customerUpdateText(
  o: schema.Order & { items: schema.OrderItem[]; installments: schema.OrderInstallment[]; payments: schema.Payment[] },
  s: { businessName: string; callPhone: string; location: string },
): string {
  const paid = o.payments.filter((p) => p.status === "succeeded").reduce((n, p) => n + p.amountKes, 0);
  return render(`whatsapp/status/${o.status}`, {
    business: s.businessName,
    callPhone: s.callPhone,
    location: s.location,
    order: o,
    items: o.items.map((i) => ({ name: i.productName, qty: i.qty, unitPriceKes: i.unitPriceKes, lineTotalKes: i.lineTotalKes })),
    plan: o.installments.length ? summarise(o.installments) : null,
    paidKes: paid,
    balanceKes: Math.max(0, o.totalKes - paid),
  });
}

export async function changeStatus(db: AnyDb, orderId: string, to: Status, actorId: string | null, note?: string) {
  return db.transaction(async (tx) => {
    const [o] = await tx.select().from(schema.orders).where(eq(schema.orders.id, orderId)).for("update");
    if (!o) throw new OrderError("Order not found", 404);
    if (!TRANSITIONS[o.status].includes(to)) throw new OrderError(`Cannot change an order from "${STATUS_LABEL[o.status]}" to "${STATUS_LABEL[to]}"`, 409);
    const [updated] = await tx.update(schema.orders).set({ status: to }).where(eq(schema.orders.id, orderId)).returning();
    await tx.insert(schema.orderStatusHistory).values({ orderId, fromStatus: o.status, toStatus: to, changedBy: actorId, note: note || null });
    return { before: o, order: updated! };
  });
}

/** Orders whose amounts staff may still change (nothing has been released to the customer yet). */
const EDITABLE: Status[] = ["new", "confirmed", "awaiting_payment"];
const kesText = (n: number) => `KSh ${n.toLocaleString("en-KE")}`;

export async function setDeliveryFee(db: AnyDb, orderId: string, feeKes: number) {
  if (!Number.isInteger(feeKes) || feeKes < 0 || feeKes > 1_000_000) throw new OrderError("Delivery fee must be a whole number of shillings");
  return db.transaction(async (tx) => {
    const [o] = await tx
      .update(schema.orders)
      .set({ deliveryFeeKes: feeKes, totalKes: sql`${schema.orders.subtotalKes} + ${feeKes}` })
      .where(and(eq(schema.orders.id, orderId), inArray(schema.orders.status, EDITABLE)))
      .returning();
    if (!o) throw new OrderError("Delivery fee can only be changed before payment", 409);
    const paid = await paidAmount(tx, orderId);
    if (o.totalKes < paid) throw new OrderError(`The new total (${kesText(o.totalKes)}) would be less than the ${kesText(paid)} already paid.`, 409);
    if (!(await rescheduleForTotal(tx, o))) throw new OrderError("This change is bigger than the last unpaid instalment. Change the payment plan first.", 409);
    return o;
  });
}

/**
 * Admin: changes the unit price of order lines (e.g. an agreed discount, or a price confirmed by phone).
 * Recomputes the subtotal and total, keeps the Lipa Mdogo Mdogo schedule in line and logs the change in the history.
 */
export async function updateItemPrices(db: AnyDb, orderId: string, prices: { itemId: number; unitPriceKes: number }[], actorId: string | null) {
  for (const p of prices)
    if (!Number.isInteger(p.unitPriceKes) || p.unitPriceKes < 0 || p.unitPriceKes > 100_000_000) throw new OrderError("Prices must be whole numbers of shillings");
  const out = await db.transaction(async (tx) => {
    const [o] = await tx.select().from(schema.orders).where(eq(schema.orders.id, orderId)).for("update");
    if (!o) throw new OrderError("Order not found", 404);
    if (!EDITABLE.includes(o.status)) throw new OrderError(`Prices can't be changed once an order is ${STATUS_LABEL[o.status].toLowerCase()}.`, 409);
    const items = await tx.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, orderId)).orderBy(schema.orderItems.id);
    const byId = new Map(items.map((i) => [i.id, i]));
    const newPrice = new Map<number, number>();
    for (const p of prices) {
      if (!byId.has(p.itemId)) throw new OrderError("That item is not on this order", 400);
      newPrice.set(p.itemId, p.unitPriceKes);
    }
    const changed = items.filter((i) => newPrice.has(i.id) && newPrice.get(i.id) !== i.unitPriceKes);
    if (!changed.length) return { order: o, changes: [] as { item: string; from: number; to: number }[] };
    const subtotal = items.reduce((s, i) => s + (newPrice.get(i.id) ?? i.unitPriceKes) * i.qty, 0);
    const total = subtotal + (o.deliveryFeeKes ?? 0);
    const paid = await paidAmount(tx, orderId);
    if (total < paid) throw new OrderError(`The new total (${kesText(total)}) would be less than the ${kesText(paid)} already paid.`, 409);
    for (const i of changed) {
      const to = newPrice.get(i.id)!;
      await tx.update(schema.orderItems).set({ unitPriceKes: to, lineTotalKes: to * i.qty }).where(eq(schema.orderItems.id, i.id));
    }
    const [u] = await tx.update(schema.orders).set({ subtotalKes: subtotal, totalKes: total }).where(eq(schema.orders.id, orderId)).returning();
    if (u!.planDepositKes !== null && u!.planDepositKes >= total)
      throw new OrderError(`The agreed deposit (${kesText(u!.planDepositKes)}) would be more than the new total. Change the payment plan first.`, 409);
    if (!(await rescheduleForTotal(tx, u!))) throw new OrderError("This price change is bigger than the last unpaid instalment. Change the payment plan first.", 409);
    const changes = changed.map((i) => ({ item: i.productName, from: i.unitPriceKes, to: newPrice.get(i.id)! }));
    const note = `Prices changed: ${changes.map((c) => `${c.item} ${kesText(c.from)} → ${kesText(c.to)}`).join("; ")}. New total ${kesText(total)}.`;
    await tx.insert(schema.orderStatusHistory).values({ orderId, fromStatus: o.status, toStatus: o.status, changedBy: actorId, note });
    return { order: u!, changes };
  });
  if (out.changes.length) await settleIfPaid(db, orderId, actorId);
  return out;
}

export const PlanUpdate = z.discriminatedUnion("type", [
  z.object({ type: z.literal("full") }),
  z.object({
    type: z.literal("installments"),
    depositKes: z.number().int().min(0).max(100_000_000),
    frequency: z.enum(["weekly", "monthly"]),
    count: z.number().int().min(1).max(104),
  }),
]);
export type PlanUpdate = z.infer<typeof PlanUpdate>;

/**
 * Admin: sets the payment plan agreed with the customer: pay in full, or Lipa Mdogo Mdogo with an exact deposit
 * and number of payments. Admins may agree terms outside the shop's standard rules (e.g. a lower deposit).
 */
export async function updatePlan(db: AnyDb, orderId: string, plan: PlanUpdate, actorId: string | null) {
  const out = await db.transaction(async (tx) => {
    const [o] = await tx.select().from(schema.orders).where(eq(schema.orders.id, orderId)).for("update");
    if (!o) throw new OrderError("Order not found", 404);
    if (!EDITABLE.includes(o.status)) throw new OrderError(`The payment plan can't be changed once an order is ${STATUS_LABEL[o.status].toLowerCase()}.`, 409);
    let note: string;
    let u: schema.Order;
    if (plan.type === "full") {
      [u] = (await tx
        .update(schema.orders)
        .set({ paymentPlan: "full", planDepositPercent: null, planDepositKes: null, planFrequency: null, planCount: null })
        .where(eq(schema.orders.id, orderId))
        .returning()) as [schema.Order];
      await writeSchedule(tx, orderId, []);
      note = "Payment plan changed to pay in full.";
    } else {
      const total = o.totalKes;
      if (total <= 0) throw new OrderError("Set the item prices before adding a payment plan.", 409);
      if (plan.depositKes >= total) throw new OrderError(`The deposit must be less than the order total (${kesText(total)}).`, 400);
      if (total - plan.depositKes < plan.count) throw new OrderError("The balance is too small for that many payments. Choose fewer payments.", 400);
      [u] = (await tx
        .update(schema.orders)
        .set({
          paymentPlan: "installments",
          planDepositKes: plan.depositKes,
          planDepositPercent: Math.min(100, Math.round((plan.depositKes * 100) / total)),
          planFrequency: plan.frequency,
          planCount: plan.count,
        })
        .where(eq(schema.orders.id, orderId))
        .returning()) as [schema.Order];
      await writeSchedule(tx, orderId, planSchedule(u));
      await allocatePayments(tx, orderId);
      note = `Payment plan: ${kesText(plan.depositKes)} deposit, then ${plan.count} ${plan.frequency} payment${plan.count === 1 ? "" : "s"}.`;
    }
    await tx.insert(schema.orderStatusHistory).values({ orderId, fromStatus: o.status, toStatus: o.status, changedBy: actorId, note });
    return u;
  });
  return out;
}

/**
 * Admin: permanently deletes an order with its items, schedule, history and payments.
 * Returns a summary for the audit log (the only record left afterwards).
 */
export async function deleteOrder(db: AnyDb, orderId: string) {
  return db.transaction(async (tx) => {
    const [o] = await tx.select().from(schema.orders).where(eq(schema.orders.id, orderId)).for("update");
    if (!o) throw new OrderError("Order not found", 404);
    const items = await tx.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, orderId));
    const pays = await tx.select().from(schema.payments).where(eq(schema.payments.orderId, orderId));
    await tx.delete(schema.payments).where(eq(schema.payments.orderId, orderId));
    await tx.delete(schema.orders).where(eq(schema.orders.id, orderId)); // items, schedule and history cascade
    return {
      ref: o.ref,
      status: o.status,
      source: o.source,
      customerName: o.customerName,
      customerPhone: o.customerPhone,
      totalKes: o.totalKes,
      createdAt: o.createdAt,
      items: items.map((i) => ({ name: i.productName, qty: i.qty, unitPriceKes: i.unitPriceKes })),
      payments: pays.map((p) => ({ method: p.method, status: p.status, amountKes: p.amountKes, reference: p.reference, at: p.createdAt })),
    };
  });
}

/** Orders from this phone that are still open, newest first (warns staff before they enter an order twice). */
export async function openOrdersForPhone(db: AnyDb, phone: string) {
  return db
    .select({ id: schema.orders.id, ref: schema.orders.ref, status: schema.orders.status, totalKes: schema.orders.totalKes, createdAt: schema.orders.createdAt })
    .from(schema.orders)
    .where(and(eq(schema.orders.customerPhone, phone), inArray(schema.orders.status, EDITABLE)))
    .orderBy(desc(schema.orders.createdAt))
    .limit(5);
}

/** Sum of successful payments for an order. */
export async function paidAmount(db: Tx, orderId: string) {
  const [r] = await db
    .select({ n: sql<number>`coalesce(sum(${schema.payments.amountKes}), 0)::int` })
    .from(schema.payments)
    .where(and(eq(schema.payments.orderId, orderId), eq(schema.payments.status, "succeeded")));
  return r?.n ?? 0;
}

/** Marks the order paid when successful payments cover the total. Returns true if the status changed. */
export async function settleIfPaid(db: AnyDb, orderId: string, actorId: string | null) {
  const [o] = await db.select().from(schema.orders).where(eq(schema.orders.id, orderId));
  if (!o || !["new", "confirmed", "awaiting_payment"].includes(o.status) || o.totalKes <= 0) return false;
  if ((await paidAmount(db, orderId)) < o.totalKes) return false;
  await db.transaction(async (tx) => {
    await tx.update(schema.orders).set({ status: "paid" }).where(eq(schema.orders.id, orderId));
    await tx.insert(schema.orderStatusHistory).values({ orderId, fromStatus: o.status, toStatus: "paid", changedBy: actorId, note: "Payment received" });
  });
  return true;
}

export async function recordPayment(
  db: AnyDb,
  orderId: string,
  p: { method: "mpesa" | "bank" | "cash"; amountKes: number; reference?: string | null },
  actorId: string | null,
) {
  if (!Number.isInteger(p.amountKes) || p.amountKes <= 0) throw new OrderError("Amount must be a positive whole number of shillings");
  const [o] = await db.select().from(schema.orders).where(eq(schema.orders.id, orderId));
  if (!o) throw new OrderError("Order not found", 404);
  if (o.status === "cancelled") throw new OrderError("Cannot record a payment on a cancelled order", 409);
  try {
    await db.insert(schema.payments).values({ orderId, method: p.method, status: "succeeded", amountKes: p.amountKes, reference: p.reference || null, recordedBy: actorId });
  } catch (e) {
    if (String((e as { cause?: { message?: string } }).cause?.message ?? e).includes("payments_method_reference_uq"))
      throw new OrderError("A payment with this reference is already recorded", 409);
    throw e;
  }
  await allocatePayments(db, orderId);
  return settleIfPaid(db, orderId, actorId);
}

export async function getOrderDetail(db: AnyDb, id: string) {
  return db.query.orders.findFirst({
    where: eq(schema.orders.id, id),
    with: {
      items: true,
      history: { orderBy: (h, { asc }) => [asc(h.at)] },
      payments: { orderBy: (p, { asc }) => [asc(p.createdAt)] },
      installments: { orderBy: (i, { asc }) => [asc(i.seq)] },
    },
  });
}
