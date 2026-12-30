/**
 * Lipa Mdogo Mdogo (pay in small amounts): deposit + scheduled weekly/monthly payments.
 * The machine is released once the order is fully paid. Amounts are whole shillings.
 *
 * Schedule rules (identical on the storefront preview and here):
 *  - deposit = ceil(total × depositPercent / 100), due on the order date (seq 0);
 *  - the balance is split into `count` equal payments, any remainder added to the last one;
 *  - payment i is due i weeks / i months after the order date (month-end safe).
 */
import { and, asc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import * as schema from "../../db/schema.ts";
import type { AnyDb } from "../../db/types.ts";
import type { SettingValue } from "../../lib/settings.ts";
import type { Notifier } from "../notify.ts";
import { render } from "../templates.ts";

export type InstallmentSettings = SettingValue<"installments">;
export const PlanChoice = z.object({
  depositPercent: z.number().int().min(0).max(90),
  frequency: z.enum(["weekly", "monthly"]),
  count: z.number().int().min(1).max(104),
});
export type PlanChoice = z.infer<typeof PlanChoice>;
export type ScheduleRow = { seq: number; dueDate: string; amountKes: number };

/** Max number of payments after the deposit for a frequency. */
export const maxCount = (s: InstallmentSettings, f: PlanChoice["frequency"]) => (f === "weekly" ? s.maxMonths * 4 : s.maxMonths);

/** Returns a customer-friendly reason the plan is not allowed, or null if it is fine. */
export function validatePlan(totalKes: number, c: PlanChoice, s: InstallmentSettings): string | null {
  if (!s.enabled) return "Lipa Mdogo Mdogo is not available right now. Please choose Pay in full.";
  if (totalKes < s.minOrderKes) return `Lipa Mdogo Mdogo is available on orders from KSh ${s.minOrderKes.toLocaleString("en-KE")}.`;
  if (c.frequency === "weekly" && !s.allowWeekly) return "Weekly payments are not available. Please choose monthly.";
  if (c.frequency === "monthly" && !s.allowMonthly) return "Monthly payments are not available. Please choose weekly.";
  if (c.depositPercent < s.minDepositPercent) return `The deposit must be at least ${s.minDepositPercent}% of the order.`;
  if (c.count > maxCount(s, c.frequency)) return `The longest plan is ${s.maxMonths} month${s.maxMonths === 1 ? "" : "s"}.`;
  const balance = totalKes - Math.ceil((totalKes * c.depositPercent) / 100);
  if (balance < c.count) return "This plan has more payments than the balance allows. Choose fewer payments.";
  return null;
}

/** "YYYY-MM-DD" in Kenyan time (UTC+3). */
export function eatDate(d = new Date()): string {
  return new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
}

function addPeriod(isoDate: string, f: PlanChoice["frequency"], n: number): string {
  const [y, m, d] = isoDate.split("-").map(Number) as [number, number, number];
  if (f === "weekly") return new Date(Date.UTC(y, m - 1, d + 7 * n)).toISOString().slice(0, 10);
  const target = new Date(Date.UTC(y, m - 1 + n, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

export function buildSchedule(totalKes: number, c: PlanChoice, startIso: string): ScheduleRow[] {
  const deposit = Math.ceil((totalKes * c.depositPercent) / 100);
  const balance = totalKes - deposit;
  const each = Math.floor(balance / c.count);
  const rows: ScheduleRow[] = [];
  if (deposit > 0) rows.push({ seq: 0, dueDate: startIso, amountKes: deposit });
  for (let i = 1; i <= c.count; i++) rows.push({ seq: i, dueDate: addPeriod(startIso, c.frequency, i), amountKes: i === c.count ? balance - each * (c.count - 1) : each });
  return rows.filter((r) => r.amountKes > 0);
}

type Tx = Parameters<Parameters<AnyDb["transaction"]>[0]>[0] | AnyDb;

export async function writeSchedule(tx: Tx, orderId: string, rows: ScheduleRow[]) {
  await tx.delete(schema.orderInstallments).where(eq(schema.orderInstallments.orderId, orderId));
  if (rows.length) await tx.insert(schema.orderInstallments).values(rows.map((r) => ({ ...r, orderId })));
}

/** Spreads the order's successful payments over its instalments, oldest first. */
export async function allocatePayments(db: Tx, orderId: string) {
  const rows = await db.select().from(schema.orderInstallments).where(eq(schema.orderInstallments.orderId, orderId)).orderBy(asc(schema.orderInstallments.seq));
  if (!rows.length) return;
  const [p] = await db
    .select({ n: sql<number>`coalesce(sum(${schema.payments.amountKes}), 0)::int` })
    .from(schema.payments)
    .where(and(eq(schema.payments.orderId, orderId), eq(schema.payments.status, "succeeded")));
  let left = p?.n ?? 0;
  for (const r of rows) {
    const paid = Math.min(r.amountKes, left);
    left -= paid;
    if (paid !== r.paidKes) await db.update(schema.orderInstallments).set({ paidKes: paid }).where(eq(schema.orderInstallments.id, r.id));
  }
}

/**
 * Keeps the schedule in line with the order total after the delivery fee or the items change:
 * before any payment the whole schedule is rebuilt; afterwards the difference goes on the last instalment.
 */
export async function rescheduleForTotal(db: Tx, order: schema.Order) {
  if (order.paymentPlan !== "installments") return;
  const rows = await db.select().from(schema.orderInstallments).where(eq(schema.orderInstallments.orderId, order.id)).orderBy(asc(schema.orderInstallments.seq));
  const scheduled = rows.reduce((s, r) => s + r.amountKes, 0);
  if (scheduled === order.totalKes) return;
  const paid = rows.reduce((s, r) => s + r.paidKes, 0);
  if (paid === 0 || !rows.length) {
    const choice = { depositPercent: order.planDepositPercent!, frequency: order.planFrequency!, count: order.planCount! };
    await writeSchedule(db, order.id, buildSchedule(order.totalKes, choice, eatDate(order.createdAt)));
  } else {
    const last = rows.at(-1)!;
    const amount = last.amountKes + (order.totalKes - scheduled);
    if (amount > 0) await db.update(schema.orderInstallments).set({ amountKes: amount }).where(eq(schema.orderInstallments.id, last.id));
  }
  await allocatePayments(db, order.id);
}

export type PlanSummary = {
  schedule: { seq: number; dueDate: string; amountKes: number; paidKes: number; status: "paid" | "part" | "due" | "overdue" | "upcoming" }[];
  paidKes: number;
  balanceKes: number;
  next: { dueDate: string; amountKes: number } | null;
  overdueKes: number;
};

export function summarise(rows: schema.OrderInstallment[], today = eatDate()): PlanSummary {
  const sorted = [...rows].sort((a, b) => a.seq - b.seq);
  const schedule = sorted.map((r) => ({
    seq: r.seq,
    dueDate: r.dueDate,
    amountKes: r.amountKes,
    paidKes: r.paidKes,
    status: (r.paidKes >= r.amountKes ? "paid" : r.dueDate < today ? "overdue" : r.dueDate === today ? "due" : r.paidKes > 0 ? "part" : "upcoming") as PlanSummary["schedule"][number]["status"],
  }));
  const paidKes = sorted.reduce((s, r) => s + r.paidKes, 0);
  const total = sorted.reduce((s, r) => s + r.amountKes, 0);
  const open = schedule.find((r) => r.paidKes < r.amountKes);
  return {
    schedule,
    paidKes,
    balanceKes: total - paidKes,
    next: open ? { dueDate: open.dueDate, amountKes: open.amountKes - open.paidKes } : null,
    overdueKes: schedule.filter((r) => r.status === "overdue").reduce((s, r) => s + (r.amountKes - r.paidKes), 0),
  };
}

const ACTIVE = ["new", "confirmed", "awaiting_payment"] as const;

/** Unpaid instalments due between two dates (inclusive), for orders still being paid. */
export async function dueInstallments(db: AnyDb, from: string | null, to: string) {
  return db
    .select({ i: schema.orderInstallments, ref: schema.orders.ref, orderId: schema.orders.id, customerName: schema.orders.customerName, customerPhone: schema.orders.customerPhone })
    .from(schema.orderInstallments)
    .innerJoin(schema.orders, eq(schema.orders.id, schema.orderInstallments.orderId))
    .where(
      and(
        inArray(schema.orders.status, [...ACTIVE]),
        sql`${schema.orderInstallments.paidKes} < ${schema.orderInstallments.amountKes}`,
        from ? gte(schema.orderInstallments.dueDate, from) : undefined,
        lte(schema.orderInstallments.dueDate, to),
      ),
    )
    .orderBy(asc(schema.orderInstallments.dueDate));
}

/**
 * SMS reminder the day before an instalment is due (once per instalment).
 * Only for confirmed orders, so customers are not chased before staff have agreed the plan.
 */
export async function sendInstallmentReminders(db: AnyDb, notifier: Notifier, businessName: string, callPhone: string, now = new Date()) {
  const tomorrow = eatDate(new Date(now.getTime() + 86400_000));
  const rows = await db
    .select({ i: schema.orderInstallments, ref: schema.orders.ref, phone: schema.orders.customerPhone })
    .from(schema.orderInstallments)
    .innerJoin(schema.orders, eq(schema.orders.id, schema.orderInstallments.orderId))
    .where(
      and(
        inArray(schema.orders.status, ["confirmed", "awaiting_payment"]),
        eq(schema.orderInstallments.dueDate, tomorrow),
        isNull(schema.orderInstallments.remindedAt),
        sql`${schema.orderInstallments.paidKes} < ${schema.orderInstallments.amountKes}`,
      ),
    );
  for (const r of rows) {
    const due = r.i.amountKes - r.i.paidKes;
    await notifier.sms([r.phone], render("sms/installment-reminder", { business: businessName, ref: r.ref, dueKes: due, dueDate: r.i.dueDate, callPhone }));
    await db.update(schema.orderInstallments).set({ remindedAt: now }).where(eq(schema.orderInstallments.id, r.i.id));
  }
  return rows.length;
}
