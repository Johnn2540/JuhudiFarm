/** Invoice / receipt page, and the private link to it that staff send to customers on WhatsApp. */
import { createHmac, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import * as schema from "../../db/schema.ts";
import type { AnyDb } from "../../db/types.ts";
import type { SettingValue } from "../../lib/settings.ts";
import type { Config } from "../config.ts";
import { render } from "../templates.ts";
import { summarise } from "./installments.ts";
import { getOrderDetail } from "./orders.ts";

type Detail = NonNullable<Awaited<ReturnType<typeof getOrderDetail>>>;
type Settings = { business: SettingValue<"business">; contact: SettingValue<"contact">; location: SettingValue<"location"> };
type Cfg = Pick<Config, "BETTER_AUTH_SECRET" | "BASE_URL">;

const paidOf = (o: Detail) => o.payments.reduce((sum, p) => sum + (p.status === "succeeded" ? p.amountKes : 0), 0);

export function renderInvoice(o: Detail, s: Settings, cfg: Cfg): string {
  const paid = o.payments.filter((p) => p.status === "succeeded");
  const paidKes = paidOf(o);
  const state = o.status === "cancelled" ? "cancelled" : paidKes >= o.totalKes && o.totalKes > 0 ? "paid" : paidKes > 0 ? "part" : "unpaid";
  return render("print/invoice.html", {
    business: s.business.name,
    tagline: s.business.tagline,
    website: new URL(cfg.BASE_URL).host.replace(/^www\./, ""),
    state,
    printedAt: new Date(),
    contact: s.contact,
    location: s.location,
    order: o,
    items: o.items.map((i) => ({ name: i.productName, qty: i.qty, unitPriceKes: i.unitPriceKes, lineTotalKes: i.lineTotalKes })),
    plan: o.installments.length ? summarise(o.installments) : null,
    payments: paid.map((p) => ({ ...p, method: p.method === "mpesa" ? "M-Pesa" : p.method === "bank" ? "Bank" : "Cash" })),
    paidKes,
    balanceKes: Math.max(0, o.totalKes - paidKes),
  });
}

/**
 * Key in the customer's invoice link. Signed with the auth secret (nothing to store): only this server can make it,
 * and it is tied to the order's internal id, so knowing an order number is not enough to open its invoice.
 * Changing BETTER_AUTH_SECRET disables every link already sent.
 */
const invoiceKey = (cfg: Cfg, orderId: string) => createHmac("sha256", cfg.BETTER_AUTH_SECRET ?? cfg.BASE_URL).update(`invoice:${orderId}`).digest("base64url").slice(0, 24);

/** The order behind an invoice link, or null when the order number or key is wrong. */
export async function orderForInvoiceLink(db: AnyDb, cfg: Cfg, ref: string, key: string): Promise<Detail | null> {
  const [row] = await db.select({ id: schema.orders.id }).from(schema.orders).where(eq(schema.orders.ref, ref));
  if (!row) return null;
  const want = Buffer.from(invoiceKey(cfg, row.id));
  const got = Buffer.from(key);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  return (await getOrderDetail(db, row.id)) ?? null;
}

/** Ready-made WhatsApp message with the invoice link (templates/whatsapp/invoice.hbs); null for cancelled orders. */
export function whatsappInvoiceText(o: Detail, s: Settings, cfg: Cfg): string | null {
  if (o.status === "cancelled") return null;
  const paidKes = paidOf(o);
  const balanceKes = Math.max(0, o.totalKes - paidKes);
  const plan = o.installments.length ? summarise(o.installments) : null;
  // Lipa Mdogo Mdogo: the next instalment, or everything overdue.
  const dueNowKes = Math.min(balanceKes, plan ? Math.max(plan.overdueKes, plan.next?.amountKes ?? 0) || balanceKes : balanceKes);
  return render("whatsapp/invoice", {
    business: s.business.name,
    callPhone: s.contact.callPhoneDisplay,
    order: o,
    paidKes,
    balanceKes,
    dueNowKes,
    invoiceUrl: `${cfg.BASE_URL.replace(/\/$/, "")}/i/${o.ref}/${invoiceKey(cfg, o.id)}`,
  });
}
