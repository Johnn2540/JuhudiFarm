/**
 * Orders: placing (from the website), status workflow, delivery fee, payments.
 * Prices always come from the database, never from the browser.
 */
import { and, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import * as schema from "../../db/schema.ts";
import type { AnyDb } from "../../db/types.ts";
import { makeOrderRef } from "../../lib/order-ref.ts";
import { ORDER_REF } from "../../lib/whatsapp-order.ts";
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

/** Extra fields staff may set when they enter an order (the rest is checked by PlaceOrderInput). */
export const StaffOrderExtras = z.object({
  source: z.enum(["whatsapp", "phone", "walk_in"]),
  /** unitPriceKes: price agreed with the customer; the catalogue price is used when it is left out. */
  items: z
    .array(z.object({ id: z.string(), unitPriceKes: z.number().int().min(1).max(20_000_000).optional() }))
    .refine((v) => new Set(v.map((i) => i.id)).size === v.length, "Each product can only be listed once; change its quantity instead"),
  deliveryFeeKes: z.number().int().min(0).max(1_000_000).optional(),
  /** Deposit first, balance on delivery/pickup (not for Lipa Mdogo Mdogo, which has its own deposit). */
  depositPercent: z.number().int().min(1).max(99).optional(),
  notifyCustomer: z.boolean().default(false),
  /** Order number the customer already has (from a WhatsApp message whose order never reached the server). */
  ref: z.string().regex(ORDER_REF, "This is not a valid order number").optional(),
});
export type StaffOrder = z.infer<typeof StaffOrderExtras> & { actorId: string };

const SOURCE_NOTE = { whatsapp: "WhatsApp order entered by staff", phone: "Phone order entered by staff", walk_in: "Walk-in order entered by staff" };

/** Deposit agreed on an order paid as "deposit first, balance on delivery", or null. */
export function depositAmount(o: Pick<schema.Order, "paymentPlan" | "planDepositPercent" | "totalKes">): number | null {
  return o.paymentPlan === "full" && o.planDepositPercent ? Math.ceil((o.totalKes * o.planDepositPercent) / 100) : null;
}

/** Sum of an order's successful payments. */
export const paidTotal = (payments: Pick<schema.Payment, "status" | "amountKes">[]) => payments.reduce((s, p) => s + (p.status === "succeeded" ? p.amountKes : 0), 0);

/**
 * What the customer should pay next: the rest of the agreed deposit, the next (and any overdue)
 * Lipa Mdogo Mdogo instalments, or otherwise the whole balance. 0 when fully paid.
 */
export function amountDueNow(o: Pick<schema.Order, "paymentPlan" | "planDepositPercent" | "totalKes">, paidKes: number, installments: schema.OrderInstallment[] = []): number {
  const balance = Math.max(0, o.totalKes - paidKes);
  const deposit = depositAmount(o);
  if (deposit !== null && paidKes < deposit) return Math.min(balance, deposit - paidKes);
  if (o.paymentPlan === "installments" && installments.length) {
    const plan = summarise(installments);
    const due = Math.max(plan.overdueKes, plan.next?.amountKes ?? 0);
    if (due > 0) return Math.min(balance, due);
  }
  return balance;
}

export class OrderError extends Error {
  constructor(message: string, public status = 400, public details?: unknown) {
    super(message);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function placeOrder(db: AnyDb, input: PlaceOrderInput, userId: string | null, installmentRules: InstallmentSettings, staff?: StaffOrder) {
  const phone = normalizeKenyanPhone(input.customer.phone)!;

  // Abuse guard: at most 5 web orders per phone per hour (staff are not limited).
  if (!staff) {
    const [recent] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.orders)
      .where(and(eq(schema.orders.customerPhone, phone), gte(schema.orders.createdAt, new Date(Date.now() - 3600_000))));
    if ((recent?.n ?? 0) >= 5) throw new OrderError("Too many orders from this phone number. Please call us to complete your order.", 429);
  }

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
  const priceOf = (i: string) => agreed.get(i) ?? byKey.get(i)!.priceKes;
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
  if (plan && staff?.depositPercent) throw new OrderError("Choose either a deposit with the balance on delivery, or Lipa Mdogo Mdogo.", 400);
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
            planDepositPercent: plan?.depositPercent ?? staff?.depositPercent ?? null,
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

/** SMS sent to the customer when an order enters a status (templates/sms/status/<status>.hbs), or null if there is none. */
export function customerStatusSms(o: schema.Order, to: Status, businessName: string, callPhone: string): string | null {
  if (!STATUS_SMS.has(to)) return null;
  return render(`sms/status/${to}`, { business: businessName, order: o, callPhone });
}
const STATUS_SMS = new Set<Status>(["confirmed", "awaiting_payment", "paid", "dispatched", "ready_for_pickup", "cancelled"]);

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

export const EDITABLE: Status[] = ["new", "confirmed", "awaiting_payment"];

/** A line already on the order (lineId: keeps the product and name the customer ordered) or a new product. */
const EditLine = z.object({
  lineId: z.number().int().positive().optional(),
  productId: z.string().uuid().optional(),
  qty: z.number().int().min(1).max(100),
  unitPriceKes: z.number().int().min(1).max(20_000_000),
}).refine((l) => (l.lineId === undefined) !== (l.productId === undefined), "Choose a product");
export const EditItemsInput = z.object({ items: z.array(EditLine).min(1, "An order needs at least one item").max(50) });

/** Replaces an order's items and agreed prices. Only before any payment, so invoices already paid against never change. */
export async function editItems(db: AnyDb, orderId: string, items: z.infer<typeof EditItemsInput>["items"], actorId: string) {
  return db.transaction(async (tx) => {
    // The row lock also holds back new payments (their foreign key needs this row) until we are done.
    const [o] = await tx.select().from(schema.orders).where(eq(schema.orders.id, orderId)).for("update");
    if (!o) throw new OrderError("Order not found", 404);
    if (!EDITABLE.includes(o.status)) throw new OrderError(`Items cannot be changed on an order that is ${STATUS_LABEL[o.status].toLowerCase()}`, 409);
    const pays = await tx.select().from(schema.payments).where(eq(schema.payments.orderId, orderId));
    if (paidTotal(pays) > 0) throw new OrderError("Items cannot be changed after a payment has been recorded", 409);

    const old = new Map((await tx.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, orderId))).map((l) => [l.id, l]));
    const newIds = items.flatMap((i) => (i.productId ? [i.productId] : []));
    const products = new Map(
      (newIds.length ? await tx.select().from(schema.products).where(and(eq(schema.products.isActive, true), inArray(schema.products.id, newIds))) : []).map((p) => [p.id, p]),
    );
    const lines = items.map((i) => {
      const kept = i.lineId !== undefined ? old.get(i.lineId) : undefined;
      const added = i.productId ? products.get(i.productId) : undefined;
      if (!kept && !added) throw new OrderError("Some items are no longer available. Reload the order and try again.", 409);
      return { orderId, productId: kept ? kept.productId : added!.id, productName: kept?.productName ?? added!.name, unitPriceKes: i.unitPriceKes, qty: i.qty, lineTotalKes: i.unitPriceKes * i.qty };
    });
    const keys = items.map((i, n) => lines[n]!.productId ?? `line-${i.lineId}`);
    if (new Set(keys).size !== keys.length) throw new OrderError("Each product can only be listed once; change its quantity instead");
    const subtotal = lines.reduce((s, l) => s + l.lineTotalKes, 0);
    const total = subtotal + (o.deliveryFeeKes ?? 0);
    if (total > 2_000_000_000) throw new OrderError("The order total is too large");

    await tx.delete(schema.orderItems).where(eq(schema.orderItems.orderId, orderId));
    await tx.insert(schema.orderItems).values(lines);
    const [updated] = await tx.update(schema.orders).set({ subtotalKes: subtotal, totalKes: total }).where(eq(schema.orders.id, orderId)).returning();
    await rescheduleForTotal(tx, updated!);
    const kes = (n: number) => `KSh ${n.toLocaleString("en-KE")}`;
    await tx.insert(schema.orderStatusHistory).values({ orderId, fromStatus: o.status, toStatus: o.status, changedBy: actorId, note: `Items updated by staff. Total ${kes(o.totalKes)} → ${kes(total)}` });
    return { before: o, order: updated! };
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

export async function ordersForCustomer(db: AnyDb, userId: string, phone: string | null) {
  return db.query.orders.findMany({
    where: phone ? or(eq(schema.orders.userId, userId), eq(schema.orders.customerPhone, phone)) : eq(schema.orders.userId, userId),
    orderBy: [desc(schema.orders.createdAt)],
    limit: 50,
    with: { items: true, installments: true, payments: true },
  });
}
