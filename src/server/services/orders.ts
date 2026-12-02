/**
 * Orders: placing (from the website), status workflow, delivery fee, payments.
 * Prices always come from the database, never from the browser.
 */
import { and, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import * as schema from "../../db/schema.ts";
import type { AnyDb } from "../../db/types.ts";
import { makeOrderRef } from "../../lib/order-ref.ts";
import { normalizeKenyanPhone } from "../../lib/phone.ts";
import { render } from "../templates.ts";
import { PlanChoice, allocatePayments, buildSchedule, eatDate, rescheduleForTotal, summarise, validatePlan, writeSchedule, type InstallmentSettings } from "./installments.ts";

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

export class OrderError extends Error {
  constructor(message: string, public status = 400, public details?: unknown) {
    super(message);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function placeOrder(db: AnyDb, input: PlaceOrderInput, userId: string | null, installmentRules: InstallmentSettings) {
  const phone = normalizeKenyanPhone(input.customer.phone)!;

  // Abuse guard: at most 5 web orders per phone per hour.
  const [recent] = await db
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
  const noPrice = ids.filter((i) => byKey.get(i)!.priceKes === null);
  if (noPrice.length) throw new OrderError("Some items have no online price. Please call us for a quote.", 409, { priceOnRequest: noPrice });

  const lines = ids.map((i) => {
    const p = byKey.get(i)!;
    const qty = qtyById.get(i)!;
    return { productId: p.id, productName: p.name, unitPriceKes: p.priceKes!, qty, lineTotalKes: p.priceKes! * qty };
  });
  const subtotal = lines.reduce((s, l) => s + l.lineTotalKes, 0);
  const plan = input.paymentPlan.type === "installments" ? input.paymentPlan : null;
  if (plan) {
    const why = validatePlan(subtotal, plan, installmentRules);
    if (why) throw new OrderError(why, 400, { field: "paymentPlan" });
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const ref = makeOrderRef();
    try {
      const order = await db.transaction(async (tx) => {
        const [o] = await tx
          .insert(schema.orders)
          .values({
            ref,
            source: input.channel === "whatsapp" ? "whatsapp" : "web",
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
            deliveryFeeKes: input.fulfilment === "pickup" ? 0 : null,
            totalKes: subtotal,
          })
          .returning();
        await tx.insert(schema.orderItems).values(lines.map((l) => ({ ...l, orderId: o!.id })));
        await tx.insert(schema.orderStatusHistory).values({ orderId: o!.id, toStatus: "new", note: input.channel === "whatsapp" ? "Placed on the website and sent on WhatsApp" : "Placed on the website" });
        if (plan) await writeSchedule(tx, o!.id, buildSchedule(subtotal, plan, eatDate()));
        return o!;
      });
      return { order, lines };
    } catch (e) {
      if (String((e as { cause?: { message?: string } }).cause?.message ?? e).includes("orders_ref_uq")) continue; // ref collision, retry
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

export async function setDeliveryFee(db: AnyDb, orderId: string, feeKes: number) {
  if (!Number.isInteger(feeKes) || feeKes < 0 || feeKes > 1_000_000) throw new OrderError("Delivery fee must be a whole number of shillings");
  const [o] = await db
    .update(schema.orders)
    .set({ deliveryFeeKes: feeKes, totalKes: sql`${schema.orders.subtotalKes} + ${feeKes}` })
    .where(and(eq(schema.orders.id, orderId), inArray(schema.orders.status, ["new", "confirmed", "awaiting_payment"])))
    .returning();
  if (!o) throw new OrderError("Delivery fee can only be changed before payment", 409);
  await rescheduleForTotal(db, o);
  return o;
}

/** Sum of successful payments for an order. */
export async function paidAmount(db: AnyDb, orderId: string) {
  const [r] = await db
    .select({ n: sql<number>`coalesce(sum(${schema.payments.amountKes}), 0)::int` })
    .from(schema.payments)
    .where(and(eq(schema.payments.orderId, orderId), eq(schema.payments.status, "succeeded")));
  return r?.n ?? 0;
}

/** Marks the order paid when successful payments cover the total. Returns true if the status changed. */
export async function settleIfPaid(db: AnyDb, orderId: string, actorId: string | null) {
  const [o] = await db.select().from(schema.orders).where(eq(schema.orders.id, orderId));
  if (!o || !["new", "confirmed", "awaiting_payment"].includes(o.status)) return false;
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
