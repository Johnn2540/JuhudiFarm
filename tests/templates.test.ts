/** Handlebars message templates: all compile, and render the right values. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseWhatsAppOrder } from "../src/lib/whatsapp-order.ts";
import { render, templateNames } from "../src/server/templates.ts";

const order = {
  ref: "JUH-261202-AB12",
  source: "web",
  customerName: "Jane Wanjiku",
  customerPhone: "+254712345678",
  fulfilment: "delivery",
  county: "Machakos",
  town: "Mlolongo",
  notes: "Call before delivery",
  subtotalKes: 45500,
  deliveryFeeKes: null,
  totalKes: 45500,
  paymentPlan: "installments",
  planDepositPercent: 40,
  planFrequency: "weekly",
  planCount: 4,
  createdAt: new Date("2026-12-02T09:00:00Z"),
};
const plan = {
  deposit: 18200,
  schedule: [
    { seq: 0, dueDate: "2026-12-02", amountKes: 18200, paidKes: 0, status: "due" },
    { seq: 1, dueDate: "2026-12-09", amountKes: 6825, paidKes: 0, status: "upcoming" },
  ],
  paidKes: 0,
  balanceKes: 45500,
};
const items = [{ name: "E2E Solar Pump", qty: 1, unitPriceKes: 45500, lineTotalKes: 45500 }];
const base = { business: "Juhudi Farm", location: { area: "Mlolongo", city: "Nairobi" }, email: "jane@example.test", order, items, plan, callPhone: "0787 769 729", adminUrl: "https://x/admin/orders/1" };

test("every template compiles and renders", () => {
  const names = templateNames();
  assert.ok(names.length >= 11, names.join(","));
  for (const n of names) {
    const out = render(n, { ...base, code: "123456", ref: order.ref, dueKes: 6825, dueDate: "2026-12-09", receipt: "SL21ABC", amountKes: 1000, name: "Peter", phone: "+254722000111", contact: { callPhoneDisplay: "0787 769 729", email: null }, location: { area: "Mlolongo", city: "Nairobi" }, payments: [], paidKes: 0, balanceKes: 45500 });
    assert.ok(out.length > 10, n);
  }
});

test("WhatsApp order text lists items, plan and customer", () => {
  const wa = render("whatsapp/order", base);
  assert.match(wa, /Order ref: JUH-261202-AB12/);
  assert.match(wa, /1\. E2E Solar Pump\n {4}1 × KSh 45,500 = KSh 45,500/);
  assert.match(wa, /Deposit: KSh 18,200 by 2 Dec 2026/);
  assert.match(wa, /Delivery to: Mlolongo, Machakos County/);
  assert.match(wa, /Phone: 0712 345 678/);
  assert.match(wa, /Email: jane@example\.test/);
  assert.match(wa, /Notes: Call before delivery/);
  assert.ok(!/\n{3,}/.test(wa), "no double blank lines");
  const pickup = render("whatsapp/order", { ...base, plan: null, email: null, order: { ...order, fulfilment: "pickup", paymentPlan: "full", notes: null } });
  assert.match(pickup, /Collection: pickup at your Mlolongo showroom/);
  assert.match(pickup, /Payment: in full/);
  assert.ok(!pickup.includes("Email:") && !pickup.includes("Notes:"));
});

test("invoice escapes HTML and shows the balance", () => {
  const html = render("print/invoice.html", {
    ...base,
    order: { ...order, customerName: "<script>alert(1)</script>" },
    contact: { callPhoneDisplay: "0787 769 729", email: null },
    location: { area: "Mlolongo", city: "Nairobi" },
    payments: [{ createdAt: new Date(), method: "Cash", reference: "", amountKes: 1000 }],
    paidKes: 1000,
    balanceKes: 44500,
    state: "part",
    website: "juhudifarm.co.ke",
  });
  assert.ok(!html.includes("<script>alert(1)</script>"), "customer input is escaped");
  assert.match(html, /Balance due<\/span><span class="num">KSh 44,500/);
  assert.match(html, /Part paid/);
  assert.match(html, /How to pay/);
  assert.match(html, /Lipa Mdogo Mdogo plan/);
});

test("the WhatsApp order text can be read back into an order", () => {
  const notes = "Call first\nPhone: 0700 000 000";
  const two = [...items, { name: "Pipe 2 x 3 m", qty: 12, unitPriceKes: 100, lineTotalKes: 1200 }];
  const wa = render("whatsapp/order", { ...base, items: two, order: { ...order, town: "Syokimau, Gate B", notes } });
  // As copied from a phone: Windows line ends and invisible direction marks.
  assert.deepEqual(parseWhatsAppOrder("\u200e" + wa.replace(/\n/g, "\r\n")), {
    ref: order.ref, name: "Jane Wanjiku", phone: "0712 345 678", fulfilment: "delivery", county: "Machakos", town: "Syokimau, Gate B", notes,
    plan: { depositPercent: 40, count: 4, frequency: "weekly" },
    items: [{ name: "E2E Solar Pump", qty: 1, unitPriceKes: 45500 }, { name: "Pipe 2 x 3 m", qty: 12, unitPriceKes: 100 }],
  });
  const pickup = parseWhatsAppOrder(render("whatsapp/order", { ...base, plan: null, order: { ...order, fulfilment: "pickup", notes: null } }));
  assert.deepEqual([pickup.fulfilment, pickup.plan, pickup.notes], ["pickup", null, ""]);
  assert.deepEqual(parseWhatsAppOrder("Hello, is this available?").items, []);
});
