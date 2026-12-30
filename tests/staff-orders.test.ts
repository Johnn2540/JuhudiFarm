/**
 * Orders entered by staff (WhatsApp, phone, showroom), the customer's private invoice link, and reading
 * pasted WhatsApp messages. Runs the real Hono app against Postgres (PGlite) with the real catalogue.
 */
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../src/db/schema.ts";
import type { AnyDb } from "../src/db/types.ts";
import { seed, type Catalog } from "../src/db/seed.ts";
import { loadConfig } from "../src/server/config.ts";
import { createStorage } from "../src/server/storage.ts";
import { createAuth, createStaffUser } from "../src/server/auth.ts";
import { createApp } from "../src/server/app.ts";
import { resetRateLimits } from "../src/server/rate-limit.ts";

const BASE = "http://127.0.0.1:8080";
const client = new PGlite({ extensions: { pg_trgm, pgcrypto } });
const db = drizzle(client, { schema }) as unknown as AnyDb;
const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "juhudi-staff-orders-"));
const cfg = loadConfig({ NODE_ENV: "test", BASE_URL: BASE, SITE_DIR: "./public", UPLOAD_DIR: uploadDir, STORAGE: "local" });
const auth = createAuth(db, cfg);
const app = createApp({ db, auth, cfg, storage: createStorage(cfg) });

function agent() {
  const jar = new Map<string, string>();
  return async (p: string, init: RequestInit & { json?: unknown } = {}) => {
    const headers = new Headers(init.headers);
    headers.set("Origin", BASE);
    if (jar.size) headers.set("Cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
    let body = init.body;
    if (init.json !== undefined) {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(init.json);
    }
    const res = await app.request(BASE + p, { ...init, headers, body });
    for (const sc of res.headers.getSetCookie()) {
      const [kv] = sc.split(";");
      const i = kv!.indexOf("=");
      jar.set(kv!.slice(0, i), kv!.slice(i + 1));
    }
    return res;
  };
}
type Agent = ReturnType<typeof agent>;
async function signIn(email: string, password: string) {
  const a = agent();
  const res = await a("/api/auth/sign-in/email", { method: "POST", json: { email, password } });
  assert.equal(res.status, 200, await res.clone().text());
  return a;
}

let admin: Agent;
let staff: Agent;
type P = { id: string; name: string; priceKes: number | null };
type Detail = { id: string; ref: string; status: string; source: string; totalKes: number; deliveryFeeKes: number | null; whatsappInvoice: string | null; plan: { schedule: { amountKes: number }[] } | null; history: { note: string | null }[]; items: { unitPriceKes: number }[] };
let priced: P[] = [];
let unpriced: P;
const get = async (id: string) => (await (await staff(`/api/admin/orders/${id}`)).json()) as Detail;
const post = (p: string, json: object, a = staff) => a(`/api/admin/orders${p}`, { method: "POST", json });
const input = (extra: object = {}) => ({ source: "whatsapp", customer: { name: "Otieno & Sons", phone: "0799 000 111" }, items: [{ id: priced[0]!.id, qty: 1 }], fulfilment: "pickup", ...extra });
async function create(extra: object = {}, a = staff) {
  const res = await post("", input(extra), a);
  assert.equal(res.status, 201, await res.clone().text());
  return get(((await res.json()) as { id: string }).id);
}
const link = (d: Detail) => new URL(/https?:\S+\/i\/\S+/.exec(d.whatsappInvoice!)![0]).pathname;

before(async () => {
  await migrate(drizzle(client, { schema }), { migrationsFolder: "./drizzle" });
  await seed(db, JSON.parse(fs.readFileSync("data/catalog.json", "utf8")) as Catalog);
  await createStaffUser(auth, { name: "Admin", email: "admin@juhudi.test", password: "admin-password-123", role: "admin" });
  await createStaffUser(auth, { name: "Staff", email: "staff@juhudi.test", password: "staff-password-123", role: "staff" });
  admin = await signIn("admin@juhudi.test", "admin-password-123");
  staff = await signIn("staff@juhudi.test", "staff-password-123");
  const { products } = (await (await staff("/api/admin/order-form")).json()) as { products: P[] };
  priced = products.filter((p) => p.priceKes !== null && p.priceKes >= 20_000);
  unpriced = products.find((p) => p.priceKes === null)!;
});
beforeEach(() => resetRateLimits());
after(async () => {
  await client.close();
  fs.rmSync(uploadDir, { recursive: true, force: true });
});

describe("orders entered by staff", () => {
  test("a WhatsApp order is saved like any other, with its delivery fee and instalment plan", async () => {
    const price = priced[0]!.priceKes!;
    const o = await create({ fulfilment: "delivery", county: "Embu", town: "Embu town", deliveryFeeKes: 2000, paymentPlan: { type: "installments", depositPercent: 50, frequency: "monthly", count: 2 } });
    assert.deepEqual([o.source, o.status, o.deliveryFeeKes, o.totalKes], ["whatsapp", "new", 2000, price + 2000]);
    assert.equal(o.plan!.schedule.reduce((s, r) => s + r.amountKes, 0), price + 2000);
    assert.equal(o.history[0]!.note, "WhatsApp order entered by staff");
    const list = (await (await staff("/api/admin/orders?source=whatsapp")).json()) as { rows: { id: string }[] };
    assert.ok(list.rows.some((r) => r.id === o.id));
    const phone = await create({ source: "phone" });
    const byPhone = (await (await staff("/api/admin/orders?source=phone")).json()) as { rows: { id: string }[] };
    assert.deepEqual(byPhone.rows.map((r) => r.id), [phone.id]);
  });

  test("only admins can agree a different price; staff can price items that have none", async () => {
    const cheap = { items: [{ id: priced[0]!.id, qty: 1, unitPriceKes: 5 }] };
    const no = await post("", input(cheap));
    assert.equal(no.status, 403);
    assert.match(await no.text(), /Only an admin can change the price/);
    assert.equal((await create(cheap, admin)).totalKes, 5);
    assert.equal((await post("", input({ items: [{ id: unpriced.id, qty: 1 }] }))).status, 409);
    assert.equal((await create({ items: [{ id: unpriced.id, qty: 2, unitPriceKes: 1500 }] })).totalKes, 3000);
  });

  test("a hidden price stays hidden from customers but staff can use it", async () => {
    await db.update(schema.products).set({ hidePrice: true }).where(eq(schema.products.id, priced[2]!.id));
    assert.equal((await create({ items: [{ id: priced[2]!.id, qty: 1 }] })).totalKes, priced[2]!.priceKes);
  });

  test("bad input, customers and visitors are refused", async () => {
    assert.equal((await post("", input({ customer: { name: "No Phone", phone: "" } }))).status, 400);
    assert.equal((await post("", input({ items: [input().items[0], input().items[0]] }))).status, 400);
    assert.equal((await post("", input({ source: "web" }))).status, 400);
    assert.equal((await post("", input({ paymentPlan: { type: "installments", depositPercent: 1, frequency: "monthly", count: 2 } }))).status, 400);
    for (const [p, init] of [["", { method: "POST", json: input() }], ["/open?phone=0799000111", {}], ["/parse", { method: "POST", json: { text: "x" } }]] as const) assert.equal((await agent()(`/api/admin/orders${p}`, init)).status, 401, p);
    assert.equal((await agent()("/api/admin/order-form")).status, 401);
  });

  test("open orders for a phone number are listed until closed", async () => {
    const o = await create({ customer: { name: "Repeat", phone: "0799 000 222" } });
    const open = async (phone: string) => ((await (await staff(`/api/admin/orders/open?phone=${encodeURIComponent(phone)}`)).json()) as { ref: string }[]).map((x) => x.ref);
    assert.deepEqual(await open("+254 799 000 222"), [o.ref]);
    assert.deepEqual(await open("0799"), []);
    await post(`/${o.id}/status`, { to: "cancelled" });
    assert.deepEqual(await open("0799000222"), []);
  });
});

describe("private invoice link", () => {
  test("opens without signing in, matches the printed invoice, and can't be guessed", async () => {
    const o = await create();
    const other = await create();
    assert.match(o.whatsappInvoice!, /Hello Otieno & Sons, here is your invoice/);
    const res = await agent()(link(o));
    assert.equal(res.status, 200);
    assert.match(res.headers.get("cache-control")!, /no-store/);
    assert.match(res.headers.get("x-robots-tag")!, /noindex/);
    assert.equal(await res.text(), await (await staff(`/api/admin/orders/${o.id}/invoice`)).text());
    const key = link(o).split("/")[3]!;
    for (const bad of [`/i/${o.ref}/x`, `/i/${o.ref}/${"A".repeat(key.length)}`, `/i/${other.ref}/${key}`, `/i/JUH-000000-ZZZZ/${key}`]) assert.equal((await agent()(bad)).status, 404, bad);
    const tracked = await (await agent()(`/api/orders/lookup?ref=${o.ref}&phone=0799000111`)).text();
    assert.ok(tracked.includes(o.ref) && !tracked.includes(key), "tracking an order does not reveal the link");
  });

  test("the message follows the payments; cancelled orders can't be paid from the link", async () => {
    const price = priced[0]!.priceKes!;
    const text = (n: number) => `KSh ${n.toLocaleString("en-KE")}`;
    const o = await create({ paymentPlan: { type: "installments", depositPercent: 50, frequency: "monthly", count: 2 } });
    assert.ok(o.whatsappInvoice!.includes(`Next payment: ${text(o.plan!.schedule[0]!.amountKes)}\nFull balance: ${text(price)}`), o.whatsappInvoice!);
    await post(`/${o.id}/payments`, { method: "cash", amountKes: price });
    assert.match((await get(o.id)).whatsappInvoice!, /your receipt[\s\S]*Fully paid/);
    const c = await create();
    assert.ok(c.whatsappInvoice!.includes(`Balance to pay: ${text(price)}`) && !c.whatsappInvoice!.includes("Full balance"));
    await post(`/${c.id}/status`, { to: "cancelled" });
    assert.equal((await agent()(link(c))).status, 410);
    assert.equal((await get(c.id)).whatsappInvoice, null);
  });
});

test("a pasted WhatsApp message fills the form with shop prices and keeps the customer's order number", async () => {
  type Parsed = { ref: string; name: string; phone: string; county: string; town: string; items: { productId: string | null; qty: number; priceKes: number; messagePriceKes: number }[]; existing: { ref: string } | null };
  const parse = async (text: string) => (await (await post("/parse", { text })).json()) as Parsed;
  const msg = `Hello Juhudi Farm, I would like to place this order.\n\n*Order ref: JUH-261230-O0I1*\n\n1. ${priced[0]!.name}\n    2 × KSh 5 = KSh 10\n2. No such machine\n    1 × KSh 5,000 = KSh 5,000\n\n*Subtotal: KSh 5,010*\nDelivery to: Kangema, Murang’a County (please confirm the delivery cost)\nPayment: in full, once you confirm the order\n\n*My details*\nName: Njeri\nPhone: 0799 000 333\n\nPlease confirm availability and the next steps. Thank you.`;
  const m = await parse(msg);
  assert.deepEqual([m.ref, m.name, m.phone, m.county, m.town, m.existing], ["JUH-261230-O0I1", "Njeri", "0799 000 333", "Murang'a", "Kangema", null]);
  assert.deepEqual([m.items[0]!.productId, m.items[0]!.qty, m.items[0]!.priceKes, m.items[0]!.messagePriceKes], [priced[0]!.id, 2, priced[0]!.priceKes, 5]);
  assert.equal(m.items[1]!.productId, null);
  assert.equal((await create({ ref: m.ref })).ref, m.ref);
  assert.equal((await parse(msg)).existing!.ref, m.ref, "pasting it again finds the saved order");
  assert.equal((await post("", input({ ref: m.ref }))).status, 409);
  assert.equal((await post("/parse", { text: "Hi, do you have chaff cutters?" })).status, 400);
});
