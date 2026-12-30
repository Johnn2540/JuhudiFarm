/** Invoice / receipt page, and the link staff send to customers on WhatsApp. */
import type { AnyDb } from "../../db/types.ts";
import { render } from "../templates.ts";
import { summarise } from "./installments.ts";
import { amountDueNow, depositAmount, paidTotal, type getOrderDetail } from "./orders.ts";
import { getSettings } from "./settings.ts";

type Detail = NonNullable<Awaited<ReturnType<typeof getOrderDetail>>>;

export async function renderInvoice(db: AnyDb, o: Detail): Promise<string> {
  const s = await getSettings(db);
  const paid = o.payments.filter((p) => p.status === "succeeded");
  const paidKes = paidTotal(o.payments);
  const depositKes = depositAmount(o);
  return render("print/invoice.html", {
    business: s.business.name,
    contact: s.contact,
    location: s.location,
    order: o,
    items: o.items.map((i) => ({ name: i.productName, qty: i.qty, unitPriceKes: i.unitPriceKes, lineTotalKes: i.lineTotalKes })),
    plan: o.installments.length ? summarise(o.installments) : null,
    payments: paid.map((p) => ({ ...p, method: p.method === "mpesa" ? "M-Pesa" : p.method === "bank" ? "Bank" : "Cash" })),
    paidKes,
    balanceKes: Math.max(0, o.totalKes - paidKes),
    deposit: depositKes === null ? null : { amountKes: depositKes, dueKes: Math.max(0, depositKes - paidKes), afterKes: o.totalKes - depositKes },
  });
}

/** Opens the customer's WhatsApp chat with a ready-made message and their private invoice link. */
export async function whatsappInvoiceUrl(db: AnyDb, o: Detail, baseUrl: string): Promise<string> {
  const s = await getSettings(db);
  const paidKes = paidTotal(o.payments);
  const text = render("whatsapp/invoice", {
    business: s.business.name,
    callPhone: s.contact.callPhoneDisplay,
    order: o,
    paidKes,
    balanceKes: Math.max(0, o.totalKes - paidKes),
    dueNowKes: amountDueNow(o, paidKes, o.installments),
    invoiceUrl: `${baseUrl.replace(/\/$/, "")}/i/${o.invoiceToken}`,
  });
  return `https://wa.me/${o.customerPhone.replace(/^\+/, "")}?text=${encodeURIComponent(text)}`;
}
