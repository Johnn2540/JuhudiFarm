/**
 * Admin controls added for the shop owner: hide a product's price ("Ask for price"), quick price edits,
 * changing an order's prices and Lipa Mdogo Mdogo deposit/plan, and deleting orders.
 * Runs the real Hono app against Postgres (PGlite) with the real catalogue.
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
import { and, eq } from "drizzle-orm";
import * as schema from "../src/db/schema.ts";
import type { AnyDb } from "../src/db/types.ts";
import { seed, type Catalog } from "../src/db/seed.ts";
import { loadConfig } from "../src/server/config.ts";
import { createStorage } from "../src/server/storage.ts";
import { createAuth, createStaffUser } from "../src/server/auth.ts";
import { createApp } from "../src/server/app.ts";
import { resetRateLimits } from "../src/server/rate-limit.ts";
import { invalidateCatalog } from "../src/server/services/catalog.ts";

const BASE = "http://127.0.0.1:8080";
const client = new PGlite({ extensions: { pg_trgm, pgcrypto } });
const db = drizzle(client, { schema }) as unknown as AnyDb;
const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "juhudi-admin-orders-"));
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
type StoreP = { id: string; uuid: string; slug: string; name: string; price: number | null; oldPrice: number | null };
type Detail = {
  id: string; ref: string; status: string; subtotalKes: number; deliveryFeeKes: number | null; totalKes: number; paymentPlan: string;
  planDepositKes: number | null; planDepositPercent: number | null; planCount: number | null; planFrequency: string | null;
  items: { id: number; unitPriceKes: number; qty: number; lineTotalKes: number }[];
  history: { fromStatus: string | null; toStatus: string; note: string | null }[];
  plan: { schedule: { seq: number; amountKes: number; paidKes: number }[]; paidKes: number } | null;
};

const catalog = async () => ((await (await agent()("/api/catalog")).json()) as { products: StoreP[] }).products;
const detail = async (id: string) => (await (await admin(`/api/admin/orders/${id}`)).json()) as Detail;
let phoneN = 0;
/** Places a WhatsApp order (no account needed) for priced products; returns the order id. */
async function order(items: { id: string; qty: number }[], extra: Record<string, unknown> = {}) {
  resetRateLimits();
  const phone = `07${String(10_000_000 + ++phoneN).slice(-8)}`;
  const res = await agent()("/api/orders", { method: "POST", json: { items, customer: { name: "Test Customer", phone }, fulfilment: "pickup", channel: "whatsapp", ...extra } });
  assert.equal(res.status, 201, await res.clone().text());
  const ref = ((await res.json()) as { ref: string }).ref;
  const [o] = await db.select({ id: schema.orders.id }).from(schema.orders).where(eq(schema.orders.ref, ref));
  return o!.id;
}
const pay = (id: string, amountKes: number, reference: string) => admin(`/api/admin/orders/${id}/payments`, { method: "POST", json: { method: "mpesa", amountKes, reference } });

let priced: StoreP[] = [];
before(async () => {
  await migrate(drizzle(client, { schema }), { migrationsFolder: "./drizzle" });
  await seed(db, JSON.parse(fs.readFileSync("data/catalog.json", "utf8")) as Catalog);
  await createStaffUser(auth, { name: "Admin", email: "admin@juhudi.test", password: "admin-password-123", role: "admin" });
  await createStaffUser(auth, { name: "Staff", email: "staff@juhudi.test", password: "staff-password-123", role: "staff" });
  admin = await signIn("admin@juhudi.test", "admin-password-123");
  staff = await signIn("staff@juhudi.test", "staff-password-123");
  priced = (await catalog()).filter((p) => p.price !== null && p.price >= 20_000);
  assert.ok(priced.length >= 3);
});
beforeEach(() => resetRateLimits());
after(async () => {
  await client.close();
  fs.rmSync(uploadDir, { recursive: true, force: true });
});

describe("product price: quick edit and hide", () => {
  test("changing only the price keeps every other field (no defaults applied on update)", async () => {
    const p = priced[0]!;
    await db.update(schema.products).set({ isNew: true, isFeatured: true, stockStatus: "in_stock", specs: { Engine: "10 HP" } }).where(eq(schema.products.id, p.uuid));
    const res = await admin(`/api/admin/products/${p.uuid}`, { method: "PATCH", json: { priceKes: 77_000 } });
    assert.equal(res.status, 200, await res.clone().text());
    const [row] = await db.select().from(schema.products).where(eq(schema.products.id, p.uuid));
    assert.equal(row!.priceKes, 77_000);
    assert.deepEqual([row!.isNew, row!.isFeatured, row!.isActive, row!.stockStatus, row!.hidePrice], [true, true, true, "in_stock", false]);
    assert.deepEqual(row!.specs, { Engine: "10 HP" });
    assert.equal((await admin(`/api/admin/products/${p.uuid}`, { method: "PATCH", json: {} })).status, 400);
  });

  test("a hidden price never reaches customers, can't be ordered online, and comes back when shown again", async () => {
    const p = priced[1]!;
    await db.update(schema.products).set({ compareAtPriceKes: p.price! + 5000 }).where(eq(schema.products.id, p.uuid));
    assert.equal((await admin(`/api/admin/products/${p.uuid}`, { method: "PATCH", json: { hidePrice: true } })).status, 200);
    const hidden = (await catalog()).find((x) => x.uuid === p.uuid)!;
    assert.equal(hidden.price, null);
    assert.equal(hidden.oldPrice, null);

    const page = await (await agent()(`/p/${p.slug}`)).text();
    assert.ok(!page.includes('"@type":"Offer"'), "product page still offers a price");

    resetRateLimits();
    const ord = await agent()("/api/orders", { method: "POST", json: { items: [{ id: p.id, qty: 1 }], customer: { name: "Jane", phone: "0711000999" }, fulfilment: "pickup", channel: "whatsapp" } });
    assert.equal(ord.status, 409);
    assert.deepEqual(((await ord.json()) as { details: { priceOnRequest: string[] } }).details.priceOnRequest, [p.id]);

    // Staff still see the price; the CSV says it is hidden.
    const a = (await (await admin(`/api/admin/products/${p.uuid}`)).json()) as { priceKes: number; hidePrice: boolean };
    assert.deepEqual([a.priceKes, a.hidePrice], [p.price, true]);
    const csv = await (await admin("/api/admin/products/export.csv")).text();
    assert.match(csv.split("\n")[0]!, /price_kes,hide_price,/);
    assert.ok(csv.split("\n").some((l) => l.startsWith(p.slug + ",") && l.includes(`,${p.price},true,`)));

    assert.equal((await admin(`/api/admin/products/${p.uuid}`, { method: "PATCH", json: { hidePrice: false } })).status, 200);
    assert.equal((await catalog()).find((x) => x.uuid === p.uuid)!.price, p.price);
  });

  test("CSV import can hide and show prices", async () => {
    const p = priced[2]!;
    const res = await admin("/api/admin/products/import", { method: "POST", headers: { "Content-Type": "text/csv" }, body: `slug,hide_price\n${p.slug},yes\n` });
    assert.equal(((await res.json()) as { updated: number }).updated, 1);
    assert.equal((await catalog()).find((x) => x.uuid === p.uuid)!.price, null);
    await admin("/api/admin/products/import", { method: "POST", headers: { "Content-Type": "text/csv" }, body: `slug,hide_price\n${p.slug},no\n` });
    // Descriptions and specs: filled in from the CSV, kept when the cell is empty, unchanged by re-importing an export.
    const imp = async (body: string) => (await (await admin("/api/admin/products/import", { method: "POST", headers: { "Content-Type": "text/csv" }, body })).json()) as { updated: number; errors: { message: string }[] };
    assert.equal((await imp(`slug,description,specs\n${p.slug},Cuts napier grass.,Power: 7.5 HP; Fuel: Petrol\n`)).updated, 1);
    assert.equal((await imp(`slug,description,specs\n${p.slug},,\n`)).errors.length, 0);
    assert.match((await imp(`slug,specs\n${p.slug},just words\n`)).errors[0]!.message, /specs must look like/);
    const all = await imp(await (await admin("/api/admin/products/export.csv")).text());
    assert.deepEqual(all.errors, []);
    const [saved] = await db.select().from(schema.products).where(eq(schema.products.slug, p.slug));
    assert.equal(saved!.description, "Cuts napier grass.");
    assert.deepEqual(saved!.specs, { Power: "7.5 HP", Fuel: "Petrol" });
    invalidateCatalog();
    assert.equal((await catalog()).find((x) => x.uuid === p.uuid)!.price, p.price);
  });
});

describe("order prices", () => {
  test("only admins can change prices", async () => {
    const id = await order([{ id: priced[0]!.id, qty: 1 }]);
    const o = await detail(id);
    const res = await staff(`/api/admin/orders/${id}/prices`, { method: "POST", json: { items: [{ itemId: o.items[0]!.id, unitPriceKes: 1 }] } });
    assert.equal(res.status, 403);
  });

  test("new prices update the lines, subtotal and total, and are logged", async () => {
    const id = await order([{ id: priced[0]!.id, qty: 2 }, { id: priced[1]!.id, qty: 1 }]);
    const o = await detail(id);
    const [a, b] = o.items;
    const res = await admin(`/api/admin/orders/${id}/prices`, { method: "POST", json: { items: [{ itemId: a!.id, unitPriceKes: 30_000 }, { itemId: b!.id, unitPriceKes: b!.unitPriceKes }] } });
    assert.equal(res.status, 200, await res.clone().text());
    assert.equal(((await res.json()) as { changed: number }).changed, 1);
    const n = await detail(id);
    assert.equal(n.items.find((i) => i.id === a!.id)!.lineTotalKes, 60_000);
    assert.equal(n.subtotalKes, 60_000 + b!.unitPriceKes);
    assert.equal(n.totalKes, n.subtotalKes);
    const h = n.history.at(-1)!;
    assert.equal(h.fromStatus, h.toStatus);
    assert.match(h.note!, /Prices changed: .*KSh 30,000/);
    const log = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "order.prices"), eq(schema.auditLog.entityId, id)));
    assert.equal(log.length, 1);
  });

  test("refuses unknown items, totals below what was paid, and paid orders", async () => {
    const id = await order([{ id: priced[0]!.id, qty: 1 }]);
    const o = await detail(id);
    const itemId = o.items[0]!.id;
    assert.equal((await admin(`/api/admin/orders/${id}/prices`, { method: "POST", json: { items: [{ itemId: 999_999, unitPriceKes: 5 }] } })).status, 400);
    assert.equal((await admin(`/api/admin/orders/${id}/prices`, { method: "POST", json: { items: [{ itemId, unitPriceKes: -1 }] } })).status, 400);
    assert.equal((await pay(id, 10_000, "PRC0000001")).status, 200);
    const low = await admin(`/api/admin/orders/${id}/prices`, { method: "POST", json: { items: [{ itemId, unitPriceKes: 9_000 }] } });
    assert.equal(low.status, 409);
    assert.match(((await low.json()) as { error: string }).error, /less than the KSh 10,000 already paid/);
    // Lowering the price to exactly what was paid settles the order.
    assert.equal((await admin(`/api/admin/orders/${id}/prices`, { method: "POST", json: { items: [{ itemId, unitPriceKes: 10_000 }] } })).status, 200);
    assert.equal((await detail(id)).status, "paid");
    const after = await admin(`/api/admin/orders/${id}/prices`, { method: "POST", json: { items: [{ itemId, unitPriceKes: 12_000 }] } });
    assert.equal(after.status, 409);
    assert.equal((await admin(`/api/admin/orders/not-a-uuid/prices`, { method: "POST", json: { items: [{ itemId, unitPriceKes: 1 }] } })).status, 404);
  });

  test("with Lipa Mdogo Mdogo, the schedule follows the new total", async () => {
    const p = priced[0]!;
    const id = await order([{ id: p.id, qty: 1 }], { paymentPlan: { type: "installments", depositPercent: 40, frequency: "monthly", count: 3 } });
    const o = await detail(id);
    await admin(`/api/admin/orders/${id}/prices`, { method: "POST", json: { items: [{ itemId: o.items[0]!.id, unitPriceKes: 60_000 }] } });
    const n = await detail(id);
    assert.equal(n.plan!.schedule.reduce((s, r) => s + r.amountKes, 0), 60_000);
    assert.equal(n.plan!.schedule[0]!.amountKes, 24_000); // 40% of the new total, nothing paid yet
    // After a payment, a change goes on the last instalment.
    await pay(id, 24_000, "PRC0000002");
    await admin(`/api/admin/orders/${id}/prices`, { method: "POST", json: { items: [{ itemId: o.items[0]!.id, unitPriceKes: 57_000 }] } });
    const m = await detail(id);
    assert.equal(m.plan!.schedule[0]!.amountKes, 24_000);
    assert.equal(m.plan!.schedule.reduce((s, r) => s + r.amountKes, 0), 57_000);
    assert.equal(m.plan!.paidKes, 24_000);
  });
});

describe("order deposit and payment plan", () => {
  test("only admins; sets an exact deposit and schedule; validates", async () => {
    const id = await order([{ id: priced[0]!.id, qty: 1 }]);
    const o = await detail(id);
    const total = o.totalKes;
    const plan = { type: "installments", depositKes: 5_000, frequency: "weekly", count: 4 };
    assert.equal((await staff(`/api/admin/orders/${id}/plan`, { method: "POST", json: plan })).status, 403);
    assert.equal((await admin(`/api/admin/orders/${id}/plan`, { method: "POST", json: { ...plan, depositKes: total } })).status, 400);
    assert.equal((await admin(`/api/admin/orders/${id}/plan`, { method: "POST", json: { ...plan, frequency: "daily" } })).status, 400);
    const res = await admin(`/api/admin/orders/${id}/plan`, { method: "POST", json: plan });
    assert.equal(res.status, 200, await res.clone().text());
    const n = await detail(id);
    assert.deepEqual([n.paymentPlan, n.planDepositKes, n.planFrequency, n.planCount], ["installments", 5_000, "weekly", 4]);
    assert.equal(n.planDepositPercent, Math.round((5_000 * 100) / total));
    assert.equal(n.plan!.schedule.length, 5);
    assert.equal(n.plan!.schedule[0]!.amountKes, 5_000);
    assert.equal(n.plan!.schedule.reduce((s, r) => s + r.amountKes, 0), total);
    assert.match(n.history.at(-1)!.note!, /KSh 5,000 deposit, then 4 weekly payments/);
    // The invoice shows the agreed deposit in shillings.
    assert.match(await (await admin(`/api/admin/orders/${id}/invoice`)).text(), /KSh 5,000 deposit, then 4 weekly payments/);
  });

  test("a no-deposit plan, then back to pay in full", async () => {
    const id = await order([{ id: priced[1]!.id, qty: 1 }]);
    assert.equal((await admin(`/api/admin/orders/${id}/plan`, { method: "POST", json: { type: "installments", depositKes: 0, frequency: "monthly", count: 2 } })).status, 200);
    let n = await detail(id);
    assert.equal(n.plan!.schedule.length, 2);
    assert.equal(n.plan!.schedule[0]!.seq, 1);
    assert.equal((await admin(`/api/admin/orders/${id}/plan`, { method: "POST", json: { type: "full" } })).status, 200);
    n = await detail(id);
    assert.deepEqual([n.paymentPlan, n.planDepositKes, n.planCount, n.plan], ["full", null, null, null]);
    assert.equal((await db.select().from(schema.orderInstallments).where(eq(schema.orderInstallments.orderId, id))).length, 0);
  });

  test("the agreed deposit is kept when the delivery fee is set later", async () => {
    const id = await order([{ id: priced[0]!.id, qty: 1 }], { fulfilment: "delivery", county: "Machakos", town: "Athi River" });
    await admin(`/api/admin/orders/${id}/plan`, { method: "POST", json: { type: "installments", depositKes: 7_000, frequency: "monthly", count: 3 } });
    assert.equal((await admin(`/api/admin/orders/${id}/delivery-fee`, { method: "POST", json: { feeKes: 2_500 } })).status, 200);
    const n = await detail(id);
    assert.equal(n.plan!.schedule[0]!.amountKes, 7_000);
    assert.equal(n.plan!.schedule.reduce((s, r) => s + r.amountKes, 0), n.totalKes);
  });

  test("payments already made are applied to the new schedule", async () => {
    const id = await order([{ id: priced[0]!.id, qty: 1 }]);
    await pay(id, 8_000, "PLN0000001");
    await admin(`/api/admin/orders/${id}/plan`, { method: "POST", json: { type: "installments", depositKes: 6_000, frequency: "monthly", count: 2 } });
    const n = await detail(id);
    assert.equal(n.plan!.schedule[0]!.paidKes, 6_000);
    assert.equal(n.plan!.schedule[1]!.paidKes, 2_000);
  });
});

describe("delete orders", () => {
  test("staff can't; the order number must be typed; wrong ids are 404", async () => {
    const id = await order([{ id: priced[0]!.id, qty: 1 }]);
    const { ref } = await detail(id);
    assert.equal((await staff(`/api/admin/orders/${id}?confirm=${ref}`, { method: "DELETE" })).status, 403);
    assert.equal((await admin(`/api/admin/orders/${id}`, { method: "DELETE" })).status, 400);
    assert.equal((await admin(`/api/admin/orders/${id}?confirm=JUH-000000-XXXX`, { method: "DELETE" })).status, 400);
    assert.equal((await admin(`/api/admin/orders/00000000-0000-4000-8000-000000000000?confirm=${ref}`, { method: "DELETE" })).status, 404);
    assert.equal((await admin(`/api/admin/orders/nope?confirm=${ref}`, { method: "DELETE" })).status, 404);
    assert.equal((await admin(`/api/admin/orders/${id}`)).status, 200);
  });

  test("removes the order with its items, schedule, history and payments, and keeps a summary in the audit log", async () => {
    const id = await order([{ id: priced[0]!.id, qty: 1 }], { paymentPlan: { type: "installments", depositPercent: 40, frequency: "monthly", count: 3 } });
    await pay(id, 5_000, "DEL0000001");
    const { ref } = await detail(id);
    const res = await admin(`/api/admin/orders/${id}?confirm=${ref.toLowerCase()}`, { method: "DELETE" });
    assert.equal(res.status, 200, await res.clone().text());
    assert.equal((await admin(`/api/admin/orders/${id}`)).status, 404);
    for (const t of [schema.orderItems, schema.orderInstallments, schema.orderStatusHistory, schema.payments] as const)
      assert.equal((await db.select().from(t).where(eq(t.orderId, id))).length, 0);
    const [log] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "order.delete"), eq(schema.auditLog.entityId, id)));
    const diff = log!.diff as { ref: string; payments: { amountKes: number; reference: string }[]; items: unknown[] };
    assert.equal(diff.ref, ref);
    assert.deepEqual(diff.payments.map((p) => [p.amountKes, p.reference]), [[5_000, "DEL0000001"]]);
    assert.equal(diff.items.length, 1);
    // The payment reference can be used again once the order is gone.
    const id2 = await order([{ id: priced[0]!.id, qty: 1 }]);
    assert.equal((await pay(id2, 1_000, "DEL0000001")).status, 200);
  });
});

describe("caching (fast pages from Vercel's edge, nothing personal cached)", () => {
  test("shared pages and the catalogue may be cached at the edge; browsers always re-check", async () => {
    const slug = priced[0]!.slug;
    for (const [p, cdn] of [["/", "max-age=300, stale-while-revalidate=86400"], ["/services", "max-age=300, stale-while-revalidate=86400"], [`/p/${slug}`, "max-age=60, stale-while-revalidate=600"], ["/c/tractors", "max-age=300, stale-while-revalidate=86400"], ["/sitemap.xml", "max-age=300, stale-while-revalidate=86400"], ["/llms.txt", "max-age=300, stale-while-revalidate=86400"], ["/api/catalog", "max-age=10, stale-while-revalidate=50"]] as const) {
      const res = await agent()(p);
      assert.equal(res.status, 200, p);
      assert.equal(res.headers.get("cache-control"), "public, max-age=0, must-revalidate", p);
      assert.equal(res.headers.get("vercel-cdn-cache-control"), cdn, p);
    }
  });

  test("personal and admin API answers are never cached", async () => {
    for (const p of ["/api/me", "/api/admin/stats", "/api/me/orders"]) {
      const res = await admin(p);
      assert.equal(res.headers.get("cache-control"), "no-store", p);
      assert.equal(res.headers.get("vercel-cdn-cache-control"), null, p);
    }
  });
});
