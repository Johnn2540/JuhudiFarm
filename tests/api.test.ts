/**
 * End-to-end API tests: the real Hono app + Better Auth + services against Postgres (PGlite),
 * with fake SMS / Cloudinary / M-Pesa endpoints. No network access needed.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { and, eq } from "drizzle-orm";
import * as schema from "../src/db/schema.ts";
import { seed, type Catalog } from "../src/db/seed.ts";
import type { AnyDb } from "../src/db/types.ts";
import { loadConfig } from "../src/server/config.ts";
import { createNotifier } from "../src/server/notify.ts";
import { cloudinarySignature, createStorage } from "../src/server/storage.ts";
import { createAuth, createStaffUser } from "../src/server/auth.ts";
import { createApp } from "../src/server/app.ts";
import { resetRateLimits } from "../src/server/rate-limit.ts";
import { invalidateCatalog } from "../src/server/services/catalog.ts";

const BASE = "http://127.0.0.1:8080";
const client = new PGlite({ extensions: { pg_trgm, pgcrypto } });
const db = drizzle(client, { schema }) as unknown as AnyDb;
const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "juhudi-uploads-"));

/* Fake M-Pesa endpoints. */
const mpesaCalls: { url: string; body: unknown }[] = [];
const fakeFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  if (url.includes("/oauth/v1/generate")) return Response.json({ access_token: "tok", expires_in: "3599" });
  if (url.includes("/stkpush/")) {
    mpesaCalls.push({ url, body: JSON.parse(String(init?.body)) });
    return Response.json({ MerchantRequestID: "m-1", CheckoutRequestID: `ws_CO_${mpesaCalls.length}`, ResponseCode: "0", CustomerMessage: "Success. Request accepted for processing" });
  }
  throw new Error(`unexpected fetch ${url}`);
};

const cfg = loadConfig({
  NODE_ENV: "test",
  BASE_URL: BASE,
  SITE_DIR: "./public",
  UPLOAD_DIR: uploadDir,
  STORAGE: "local",
  ORDER_ALERT_PHONES: "+254787769729",
  MPESA_ENABLED: "true",
  MPESA_CONSUMER_KEY: "ck",
  MPESA_CONSUMER_SECRET: "cs",
  MPESA_SHORTCODE: "174379",
  MPESA_PASSKEY: "pk",
  MPESA_CALLBACK_SECRET: "cb-secret",
});
const notifier = createNotifier(cfg, fakeFetch, () => {});
const auth = createAuth(db, cfg, notifier);
const app = createApp({ db, auth, cfg, notifier, storage: createStorage(cfg), fetchImpl: fakeFetch });

/** Minimal cookie-keeping client. */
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

const CATALOG = JSON.parse(fs.readFileSync("data/catalog.json", "utf8")) as Catalog;
const N = CATALOG.products.length;
const C = CATALOG.categories.length;
const inCategory = (name: string) => CATALOG.products.filter((p) => p.category === name).length;

let products: { id: string; uuid: string; slug: string; name: string; price: number | null }[] = [];

before(async () => {
  await migrate(drizzle(client, { schema }), { migrationsFolder: "./drizzle" });
  await seed(db, JSON.parse(fs.readFileSync("data/catalog.json", "utf8")) as Catalog);
  await createStaffUser(auth, { name: "Admin", email: "admin@juhudi.test", password: "admin-password-123", role: "admin" });
  await createStaffUser(auth, { name: "Staff", email: "staff@juhudi.test", password: "staff-password-123", role: "staff" });
});
after(async () => {
  await client.close();
  fs.rmSync(uploadDir, { recursive: true, force: true });
});

async function signIn(email: string, password: string) {
  const a = agent();
  const res = await a("/api/auth/sign-in/email", { method: "POST", json: { email, password } });
  assert.equal(res.status, 200, await res.clone().text());
  return a;
}

describe("storefront", () => {
  test("catalog returns all products, categories and settings", async () => {
    const res = await agent()("/api/catalog");
    assert.equal(res.status, 200);
    const j = (await res.json()) as { products: typeof products; categories: unknown[]; settings: { contact: { callPhoneDisplay: string } } };
    assert.equal(j.products.length, N);
    assert.equal(j.categories.length, C);
    assert.equal(j.settings.contact.callPhoneDisplay, "0787 769 729");
    products = j.products;
  });

  test("product page has product title and structured data", async () => {
    const p = products.find((x) => x.price !== null)!;
    const res = await agent()(`/p/${p.slug}`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, new RegExp(`<title>${p.name.replace(/[()]/g, ".")} \\| Juhudi Farm</title>`));
    assert.match(html, /application\/ld\+json/);
  });

  test("sitemap lists product pages", async () => {
    const xml = await (await agent()("/sitemap.xml")).text();
    assert.equal((xml.match(/<url>/g) ?? []).length, N + 1);
  });
});

describe("placing orders", () => {
  test("validation: delivery needs county and town; phone must be Kenyan", async () => {
    const res = await agent()("/api/orders", { method: "POST", json: { items: [{ id: products[0]!.id, qty: 1 }], customer: { name: "Jane", phone: "12345" }, fulfilment: "delivery" } });
    assert.equal(res.status, 400);
    const j = (await res.json()) as { issues: { path: string }[] };
    assert.deepEqual(j.issues.map((i) => i.path).sort(), ["county", "customer.phone", "town"]);
  });

  test("bots filling the honeypot are rejected", async () => {
    const res = await agent()("/api/orders", { method: "POST", json: { items: [{ id: products[0]!.id, qty: 1 }], customer: { name: "Bot", phone: "0712345678" }, fulfilment: "pickup", website: "spam" } });
    assert.equal(res.status, 400);
  });

  test("price-on-request items cannot be ordered online", async () => {
    const ask = products.find((p) => p.price === null)!;
    const res = await agent()("/api/orders", { method: "POST", json: { items: [{ id: ask.id, qty: 1 }], customer: { name: "Jane", phone: "0712345678" }, fulfilment: "pickup" } });
    assert.equal(res.status, 409);
  });

  test("an order uses database prices, merges duplicate lines and notifies everyone", async () => {
    const p = products.find((x) => x.price !== null)!;
    const before = notifier.outbox.length;
    const res = await agent()("/api/orders", {
      method: "POST",
      json: { items: [{ id: p.id, qty: 1, price: 1 }, { id: p.id, qty: 2 }], customer: { name: "Jane Wanjiku", phone: "0712 345 678" }, fulfilment: "delivery", county: "Nairobi", town: "Mlolongo" },
    });
    assert.equal(res.status, 201, await res.clone().text());
    const j = (await res.json()) as { ref: string; subtotalKes: number; items: { qty: number }[] };
    assert.match(j.ref, /^JUH-\d{6}-[2-9A-HJKMNP-Z]{4}$/);
    assert.equal(j.subtotalKes, p.price! * 3);
    assert.equal(j.items.length, 1);
    const sent = notifier.outbox.slice(before);
    assert.ok(sent.some((m) => m.to.includes("+254787769729") && m.text.includes(j.ref)), "staff alert");
    assert.ok(sent.some((m) => m.to.includes("+254712345678") && m.text.includes(j.ref)), "customer confirmation");
  });

  test("customers can track an order with reference + phone", async () => {
    const [o] = await db.select().from(schema.orders).limit(1);
    const ok = await agent()(`/api/orders/lookup?ref=${o!.ref}&phone=0712345678`);
    assert.equal(ok.status, 200);
    assert.equal(((await ok.json()) as { statusLabel: string }).statusLabel, "New");
    assert.equal((await agent()(`/api/orders/lookup?ref=${o!.ref}&phone=0799999999`)).status, 404);
  });

  test("call-back requests are saved and staff are alerted", async () => {
    const before = notifier.outbox.length;
    const res = await agent()("/api/inquiries", { method: "POST", json: { productId: products[0]!.id, name: "Peter", phone: "0722000111", message: "Is it in stock?" } });
    assert.equal(res.status, 201);
    assert.ok(notifier.outbox.slice(before).some((m) => m.text.includes("Peter")));
  });
});

describe("admin access", () => {
  test("admin API needs a signed-in staff member", async () => {
    assert.equal((await agent()("/api/admin/stats")).status, 401);
  });

  test("wrong password is rejected", async () => {
    const res = await agent()("/api/auth/sign-in/email", { method: "POST", json: { email: "admin@juhudi.test", password: "nope-nope-nope" } });
    assert.equal(res.status, 401);
  });

  test("public sign-up is disabled", async () => {
    const res = await agent()("/api/auth/sign-up/email", { method: "POST", json: { email: "x@y.test", password: "password-12345", name: "X" } });
    assert.notEqual(res.status, 200);
  });

  test("staff can use the dashboard but not manage users or settings", async () => {
    const staff = await signIn("staff@juhudi.test", "staff-password-123");
    assert.equal((await staff("/api/admin/stats")).status, 200);
    assert.equal((await staff("/api/admin/users")).status, 403);
    assert.equal((await staff("/api/admin/settings/contact", { method: "PUT", json: {} })).status, 403);
  });

  test("blocked staff are signed out and cannot sign in", async () => {
    const admin = await signIn("admin@juhudi.test", "admin-password-123");
    await createStaffUser(auth, { name: "Temp", email: "temp@juhudi.test", password: "temp-password-123", role: "staff" });
    const [t] = await db.select().from(schema.user).where(eq(schema.user.email, "temp@juhudi.test"));
    assert.equal((await admin(`/api/admin/users/${t!.id}`, { method: "PATCH", json: { banned: true } })).status, 200);
    const res = await agent()("/api/auth/sign-in/email", { method: "POST", json: { email: "temp@juhudi.test", password: "temp-password-123" } });
    assert.notEqual(res.status, 200);
  });
});

describe("admin: products", () => {
  let admin: ReturnType<typeof agent>;
  let productId = "";
  before(async () => {
    admin = await signIn("admin@juhudi.test", "admin-password-123");
  });

  test("create a product and it appears in the shop", async () => {
    const [cat] = await db.select().from(schema.categories).where(eq(schema.categories.name, "Water Pumps"));
    const res = await admin("/api/admin/products", { method: "POST", json: { name: "Test Solar Pump 2HP", categoryId: cat!.id, priceKes: 45000, stockStatus: "in_stock", isNew: true, specs: { power: "2 HP" } } });
    assert.equal(res.status, 201, await res.clone().text());
    const p = (await res.json()) as { id: string; slug: string };
    productId = p.id;
    assert.equal(p.slug, "test-solar-pump-2hp");
    const cat2 = (await (await agent()("/api/catalog")).json()) as { products: { slug: string; price: number; stock: string }[] };
    const found = cat2.products.find((x) => x.slug === p.slug);
    assert.equal(found?.price, 45000);
    assert.equal(found?.stock, "in");
  });

  test("validation errors are explained", async () => {
    const res = await admin("/api/admin/products", { method: "POST", json: { name: "X", categoryId: 1, priceKes: -5 } });
    assert.equal(res.status, 400);
  });

  test("upload images, set the main image, delete one", async () => {
    const png = await sharp({ create: { width: 1200, height: 900, channels: 3, background: "#2a6" } }).png().toBuffer();
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(png)], { type: "image/png" }), "a.png");
    form.append("file", new Blob([new Uint8Array(png)], { type: "image/png" }), "b.png");
    const res = await admin(`/api/admin/products/${productId}/images`, { method: "POST", body: form });
    assert.equal(res.status, 201, await res.clone().text());
    const imgs = (await res.json()) as { id: number; url: string; thumbUrl: string }[];
    assert.equal(imgs.length, 2);
    assert.ok(fs.existsSync(path.join(uploadDir, imgs[0]!.url.replace("/uploads/", ""))));
    assert.equal((await admin(`/api/admin/products/${productId}/images/${imgs[1]!.id}/primary`, { method: "POST" })).status, 200);
    const shop = (await (await agent()("/api/catalog")).json()) as { products: { uuid: string; image: string; thumb: string }[] };
    assert.equal(shop.products.find((x) => x.uuid === productId)!.image, imgs[1]!.url);
    assert.equal((await admin(`/api/admin/products/${productId}/images/${imgs[0]!.id}`, { method: "DELETE" })).status, 200);
    assert.ok(!fs.existsSync(path.join(uploadDir, imgs[0]!.url.replace("/uploads/", ""))));
  });

  test("non-image uploads are refused", async () => {
    const form = new FormData();
    form.append("file", new Blob(["not an image"], { type: "image/png" }), "x.png");
    const res = await admin(`/api/admin/products/${productId}/images`, { method: "POST", body: form });
    assert.equal(res.status, 400);
  });

  test("damaged images get a clear error, not a server error", async () => {
    const good = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#123" } }).png().toBuffer();
    const broken = Buffer.concat([good.subarray(0, 60), Buffer.alloc(40)]);
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(broken)], { type: "image/png" }), "broken.png");
    const res = await admin(`/api/admin/products/${productId}/images`, { method: "POST", body: form });
    assert.equal(res.status, 400, await res.clone().text());
  });

  test("edit price; archive hides it from the shop", async () => {
    assert.equal((await admin(`/api/admin/products/${productId}`, { method: "PATCH", json: { priceKes: 42000 } })).status, 200);
    let shop = (await (await agent()("/api/catalog")).json()) as { products: { uuid: string; price: number }[] };
    assert.equal(shop.products.find((x) => x.uuid === productId)!.price, 42000);
    assert.equal((await admin(`/api/admin/products/${productId}`, { method: "DELETE" })).status, 200);
    shop = (await (await agent()("/api/catalog")).json()) as { products: { uuid: string; price: number }[] };
    assert.equal(shop.products.find((x) => x.uuid === productId), undefined);
  });

  test("CSV export and bulk price update", async () => {
    const csv = await (await admin("/api/admin/products/export.csv")).text();
    const lines = csv.trim().split(/\r?\n/);
    assert.equal(lines.length, N + 2); // header + catalogue + test product
    const target = products.find((p) => p.price !== null)!;
    const res = await admin("/api/admin/products/import", { method: "POST", body: `slug,price_kes\r\n${target.slug},99999\r\nno-such-slug,5\r\n`, headers: { "Content-Type": "text/csv" } });
    const j = (await res.json()) as { updated: number; errors: { line: number }[] };
    assert.equal(j.updated, 1);
    assert.deepEqual(j.errors.map((e) => e.line), [3]);
    invalidateCatalog();
    const shop = (await (await agent()("/api/catalog")).json()) as { products: { slug: string; price: number }[] };
    assert.equal(shop.products.find((x) => x.slug === target.slug)!.price, 99999);
  });

  test("categories list includes product counts", async () => {
    const cats = (await (await admin("/api/admin/categories")).json()) as { name: string; productCount: number }[];
    assert.equal(cats.length, C);
    assert.equal(cats.find((c) => c.name === "Water Pumps")!.productCount, inCategory("Water Pumps") + 1); // + test product
  });

  test("users list includes order counts", async () => {
    const j = (await (await admin("/api/admin/users?role=staff")).json()) as { rows: { email: string; orders: number }[] };
    assert.ok(j.rows.some((u) => u.email === "staff@juhudi.test" && u.orders === 0));
  });

  test("audit log records admin changes", async () => {
    const j = (await (await admin("/api/admin/audit")).json()) as { rows: { action: string }[] };
    for (const a of ["product.create", "product.update", "product.archive", "product.import"]) assert.ok(j.rows.some((r) => r.action === a), a);
  });
});

describe("admin: orders entered by staff", () => {
  const body = (extra: object = {}) => ({
    source: "whatsapp", customer: { name: "Wanjiku Test", phone: "0711 222 333" }, items: [{ id: products.find((p) => p.price !== null)!.uuid, qty: 1, unitPriceKes: 70000 }],
    fulfilment: "delivery", county: "Embu", town: "Embu town", deliveryFeeKes: 0, depositPercent: 50, ...extra,
  });
  const create = (a: ReturnType<typeof agent>, extra?: object) => a("/api/admin/orders", { method: "POST", json: body(extra) });

  test("staff create a WhatsApp order with a deposit and its invoice shows what to pay", async () => {
    const staff = await signIn("staff@juhudi.test", "staff-password-123");
    const form = (await (await staff("/api/admin/order-form")).json()) as { products: unknown[]; counties: string[] };
    assert.ok(form.products.length > 0 && form.counties.includes("Embu"));
    const sent = notifier.outbox.length;
    const res = await create(staff);
    assert.equal(res.status, 201, await res.clone().text());
    const o = (await res.json()) as { id: string; source: string; totalKes: number; deliveryFeeKes: number };
    assert.deepEqual([o.source, o.totalKes, o.deliveryFeeKes], ["whatsapp", 70000, 0]);
    assert.equal(notifier.outbox.length, sent, "no SMS unless asked");
    const invoice = async () => (await staff(`/api/admin/orders/${o.id}/invoice`)).text();
    assert.match(await invoice(), /Deposit to pay now \(50%\)<\/span><span>KSh 35,000/);
    assert.equal((await staff(`/api/admin/orders/${o.id}/payments`, { method: "POST", json: { method: "mpesa", amountKes: 35000, reference: "STAFFDEP1" } })).status, 200);
    const after = await invoice();
    assert.match(after, /Balance due<\/span><span>KSh 35,000/);
    assert.match(after, /Deposit received, balance payable on delivery/);
  });

  test("a WhatsApp order's invoice is identical to a website order's", async () => {
    const staff = await signIn("staff@juhudi.test", "staff-password-123");
    resetRateLimits();
    const p = ((await (await agent()("/api/catalog")).json()) as { products: typeof products }).products.find((x) => x.price !== null)!;
    const same = { customer: { name: "Same Customer", phone: "0711 555 666" }, items: [{ id: p.id, qty: 2 }], fulfilment: "delivery", county: "Embu", town: "Embu town", notes: "Call first" };
    const web = (await (await agent()("/api/orders", { method: "POST", json: same })).json()) as { ref: string };
    const [webRow] = await db.select().from(schema.orders).where(eq(schema.orders.ref, web.ref));
    const wa = (await (await staff("/api/admin/orders", { method: "POST", json: { ...same, source: "whatsapp" } })).json()) as { id: string; ref: string };
    const invoice = async (id: string, ref: string) => (await (await staff(`/api/admin/orders/${id}/invoice`)).text()).replaceAll(ref, "REF");
    const html = await invoice(wa.id, wa.ref);
    assert.equal(html, await invoice(webRow!.id, web.ref));
    assert.match(html, /class="emblem"><img src="\/juhudi-agro-logo\.webp"/);
  });

  test("instalments include the delivery fee; bad input and customers are refused", async () => {
    const staff = await signIn("staff@juhudi.test", "staff-password-123");
    const res = await create(staff, { source: "phone", depositPercent: undefined, deliveryFeeKes: 2000, notifyCustomer: true, paymentPlan: { type: "installments", depositPercent: 50, frequency: "monthly", count: 2 } });
    assert.equal(res.status, 201, await res.clone().text());
    const { id } = (await res.json()) as { id: string };
    const d = (await (await staff(`/api/admin/orders/${id}`)).json()) as { totalKes: number; plan: { schedule: { amountKes: number }[] } };
    assert.equal(d.totalKes, 72000);
    assert.equal(d.plan.schedule.reduce((s, r) => s + r.amountKes, 0), 72000);
    assert.ok(notifier.outbox.at(-1)!.text.length > 0);
    assert.equal((await create(staff, { customer: { name: "No Phone", phone: "" } })).status, 400);
    assert.equal((await create(staff, { items: [body().items[0], body().items[0]] })).status, 400);
    assert.equal((await create(agent())).status, 401);
  });
});

describe("admin: WhatsApp orders, invoice links and amounts due", () => {
  type Detail = { id: string; ref: string; status: string; totalKes: number; dueNowKes: number; canEditItems: boolean; whatsappInvoiceUrl: string | null; items: { id: number; productName: string }[]; plan: { schedule: { amountKes: number }[] } | null; history: { note: string | null }[] };
  let staff: ReturnType<typeof agent>;
  let priced: typeof products;
  const text = (d: Detail) => new URL(d.whatsappInvoiceUrl!).searchParams.get("text")!;
  const link = (d: Detail) => new URL(/https?:\S+\/i\/\S+/.exec(text(d))![0]).pathname;
  const get = async (id: string) => (await (await staff(`/api/admin/orders/${id}`)).json()) as Detail;
  const post = (p: string, json: object = {}) => staff(`/api/admin/orders${p}`, { method: "POST", json });
  const put = (id: string, items: object[]) => staff(`/api/admin/orders/${id}/items`, { method: "PUT", json: { items } });
  const create = async (extra: object = {}) => {
    const res = await post("", { source: "whatsapp", customer: { name: "Otieno & Sons", phone: "0799 000 111" }, items: [{ id: priced[0]!.uuid, qty: 1, unitPriceKes: 70000 }], fulfilment: "pickup", ...extra });
    assert.equal(res.status, 201, await res.clone().text());
    return get(((await res.json()) as { id: string }).id);
  };
  /** Sends an M-Pesa prompt, checks its amount, and lets Safaricom confirm it. */
  const payByMpesa = async (id: string, expected: number, receipt: string) => {
    const res = await post(`/${id}/mpesa`);
    assert.equal(res.status, 200, await res.clone().text());
    assert.equal((mpesaCalls.at(-1)!.body as { Amount: number }).Amount, expected);
    const Item = [{ Name: "Amount", Value: expected }, { Name: "MpesaReceiptNumber", Value: receipt }];
    await agent()("/api/mpesa/callback/cb-secret", { method: "POST", json: { Body: { stkCallback: { CheckoutRequestID: `ws_CO_${mpesaCalls.length}`, ResultCode: 0, ResultDesc: "ok", CallbackMetadata: { Item } } } } });
  };
  before(async () => {
    staff = await signIn("staff@juhudi.test", "staff-password-123");
    priced = products.filter((p) => p.price !== null && p.price >= 20000);
  });

  test("M-Pesa asks for the deposit, then the balance (also after dispatch), then nothing", async () => {
    const o = await create({ depositPercent: 50 });
    assert.equal((await post(`/${o.id}/mpesa`)).status, 409, "not before the order is confirmed");
    await post(`/${o.id}/status`, { to: "confirmed", notifyCustomer: false });
    const sms = notifier.outbox.length;
    await payByMpesa(o.id, 35000, "DUEDEP1");
    assert.ok(notifier.outbox.slice(sms).some((m) => m.text.includes("DUEDEP1")), "deposit gets a receipt SMS");
    let d = await get(o.id);
    assert.deepEqual([d.status, d.dueNowKes], ["confirmed", 35000]);
    await post(`/${o.id}/status`, { to: "ready_for_pickup", notifyCustomer: false });
    await payByMpesa(o.id, 35000, "DUEBAL1");
    d = await get(o.id);
    assert.deepEqual([d.status, d.dueNowKes], ["ready_for_pickup", 0]);
    assert.equal((await post(`/${o.id}/mpesa`)).status, 409, "nothing left to pay");
    assert.match(text(d), /receipt[\s\S]*Fully paid/);
  });

  test("M-Pesa asks for one instalment at a time; customers' own Pay button does the same", async () => {
    const o = await create({ paymentPlan: { type: "installments", depositPercent: 40, frequency: "monthly", count: 2 } });
    await post(`/${o.id}/status`, { to: "confirmed", notifyCustomer: false });
    await payByMpesa(o.id, 28000, "DUEINS1");
    assert.equal((await get(o.id)).dueNowKes, 21000);
    resetRateLimits();
    const tracked = (await (await agent()(`/api/orders/lookup?ref=${o.ref}&phone=0799000111`)).json()) as { dueNowKes: number };
    assert.equal(tracked.dueNowKes, 21000);
    assert.equal((await agent()(`/api/orders/${o.ref}/pay`, { method: "POST", json: { phone: "0799000111" } })).status, 200);
    assert.equal((mpesaCalls.at(-1)!.body as { Amount: number }).Amount, 21000);
  });

  test("overdue instalments are asked for together", async () => {
    const { amountDueNow } = await import("../src/server/services/orders.ts");
    const row = (seq: number, dueDate: string) => ({ id: seq, orderId: "x", seq, dueDate, amountKes: 1000, paidKes: 0, remindedAt: null });
    assert.equal(amountDueNow({ paymentPlan: "installments", planDepositPercent: 25, totalKes: 4000 }, 0, [row(0, "2020-01-01"), row(1, "2020-02-01"), row(2, "2999-01-01"), row(3, "2999-02-01")]), 2000);
  });

  test("the WhatsApp invoice link works without a login, matches the printed invoice, and cannot be guessed", async () => {
    const o = await create({ depositPercent: 50 });
    assert.ok(o.whatsappInvoiceUrl!.startsWith("https://wa.me/254799000111?text="));
    assert.match(text(o), /Hello Otieno & Sons/);
    assert.match(text(o), /To pay now: KSh 35,000\nFull balance: KSh 70,000/);
    const res = await agent()(link(o));
    assert.equal(res.status, 200);
    assert.match(res.headers.get("cache-control")!, /no-store/);
    assert.match(res.headers.get("x-robots-tag")!, /noindex/);
    assert.equal(await res.text(), await (await staff(`/api/admin/orders/${o.id}/invoice`)).text());
    for (const bad of [o.id, o.ref, "00000000-0000-4000-8000-000000000000"]) assert.equal((await agent()(`/i/${bad}`)).status, 404, bad);
    await post(`/${o.id}/status`, { to: "cancelled", notifyCustomer: false });
    assert.equal((await agent()(link(o))).status, 410, "cancelled orders must not be paid");
    assert.equal((await get(o.id)).whatsappInvoiceUrl, null);
  });

  test("the invoice key is never in public order responses", async () => {
    const o = await create();
    resetRateLimits();
    const body = await (await agent()(`/api/orders/lookup?ref=${o.ref}&phone=0799000111`)).text();
    assert.ok(body.includes(o.ref) && !body.includes(link(o).slice(3)) && !body.includes("invoiceToken"));
  });

  test("items and agreed prices can be changed until something is paid", async () => {
    const o = await create({ fulfilment: "delivery", county: "Embu", town: "Embu town", deliveryFeeKes: 2000, paymentPlan: { type: "installments", depositPercent: 50, frequency: "monthly", count: 2 } });
    const line = { lineId: o.items[0]!.id, qty: 2, unitPriceKes: 60000 };
    const res = await put(o.id, [line, { productId: priced[1]!.uuid, qty: 1, unitPriceKes: 10000 }]);
    assert.equal(res.status, 200, await res.clone().text());
    const d = await get(o.id);
    assert.equal(d.totalKes, 132000);
    assert.equal(d.plan!.schedule.reduce((s, r) => s + r.amountKes, 0), 132000, "plan follows the new total");
    assert.equal(d.dueNowKes, 66000);
    assert.deepEqual(d.items.map((i) => i.productName).sort(), [priced[0]!.name, priced[1]!.name].sort());
    assert.match(d.history.at(-1)!.note!, /KSh 72,000 → KSh 132,000/);
    const kept = d.items.find((i) => i.productName === priced[0]!.name)!.id;
    assert.equal((await put(o.id, [])).status, 400);
    assert.equal((await put(o.id, [{ lineId: line.lineId, qty: 1, unitPriceKes: 1 }])).status, 409, "line replaced meanwhile");
    assert.equal((await put(o.id, [{ lineId: kept, qty: 1, unitPriceKes: 5 }, { productId: priced[0]!.uuid, qty: 1, unitPriceKes: 5 }])).status, 400, "same product twice");
    assert.equal((await agent()(`/api/admin/orders/${o.id}/items`, { method: "PUT", json: { items: [line] } })).status, 401);
    assert.equal((await get(o.id)).totalKes, 132000, "refused changes leave the order alone");
    await post(`/${o.id}/payments`, { method: "cash", amountKes: 500 });
    assert.equal((await put(o.id, [{ lineId: kept, qty: 1, unitPriceKes: 60000 }])).status, 409);
    assert.equal((await get(o.id)).canEditItems, false);
  });

  test("staff see a customer's open orders before entering another", async () => {
    const o = await create({ customer: { name: "Repeat", phone: "0799 000 222" } });
    const open = async (phone: string) => ((await (await staff(`/api/admin/orders/open?phone=${encodeURIComponent(phone)}`)).json()) as { ref: string }[]).map((x) => x.ref);
    assert.deepEqual(await open("+254 799 000 222"), [o.ref]);
    assert.deepEqual(await open("0799"), []);
    await post(`/${o.id}/status`, { to: "cancelled", notifyCustomer: false });
    assert.deepEqual(await open("0799000222"), []);
    assert.equal((await agent()("/api/admin/orders/open?phone=0799000222")).status, 401);
  });

  test("a pasted WhatsApp message fills the form, using shop prices, and keeps the customer's order number", async () => {
    type Parsed = { ref: string; name: string; phone: string; county: string; town: string; items: { productId: string | null; qty: number; priceKes: number; messagePriceKes: number }[]; existing: { ref: string } | null };
    const parse = async (t: string) => (await (await post("/parse", { text: t })).json()) as Parsed;
    const msg = `Hello Juhudi Farm, I would like to place an order.\nOrder ref: JUH-261230-O0I1\n\n1. ${priced[0]!.name} × 2 = KSh 10\n2. No such machine × 1 = KSh 5,000\n\nSubtotal: KSh 5,010\nPayment: in full\nDelivery to: Kangema, Murang’a County (please confirm delivery cost)\n\nName: Njeri\nPhone: 0799 000 333`;
    const m = await parse(msg);
    assert.deepEqual([m.ref, m.name, m.phone, m.county, m.town, m.existing], ["JUH-261230-O0I1", "Njeri", "0799 000 333", "Murang'a", "Kangema", null]);
    assert.deepEqual([m.items[0]!.productId, m.items[0]!.qty, m.items[0]!.priceKes, m.items[0]!.messagePriceKes], [priced[0]!.uuid, 2, priced[0]!.price, 5]);
    assert.equal(m.items[1]!.productId, null);
    assert.equal((await create({ ref: m.ref })).ref, m.ref);
    assert.equal((await parse(msg)).existing!.ref, m.ref, "pasting it again finds the saved order");
    const again = await post("", { source: "whatsapp", ref: m.ref, customer: { name: "Njeri", phone: "0799 000 333" }, items: [{ id: priced[0]!.uuid, qty: 1 }], fulfilment: "pickup" });
    assert.equal(again.status, 409);
    assert.equal((await post("/parse", { text: "Hi, do you have chaff cutters?" })).status, 400);
  });
});

describe("admin: order workflow and payments", () => {
  let admin: ReturnType<typeof agent>;
  let orderId = "";
  before(async () => {
    admin = await signIn("admin@juhudi.test", "admin-password-123");
    const [o] = await db.select().from(schema.orders).limit(1);
    orderId = o!.id;
  });

  test("invalid transitions are refused", async () => {
    const res = await admin(`/api/admin/orders/${orderId}/status`, { method: "POST", json: { to: "completed" } });
    assert.equal(res.status, 409);
  });

  test("confirm, set delivery fee, take a cash part-payment, then M-Pesa settles it", async () => {
    const before = notifier.outbox.length;
    assert.equal((await admin(`/api/admin/orders/${orderId}/status`, { method: "POST", json: { to: "confirmed" } })).status, 200);
    assert.ok(notifier.outbox.slice(before).some((m) => m.text.includes("is confirmed")), "customer told");
    const fee = (await (await admin(`/api/admin/orders/${orderId}/delivery-fee`, { method: "POST", json: { feeKes: 1500 } })).json()) as { totalKes: number; subtotalKes: number };
    assert.equal(fee.totalKes, fee.subtotalKes + 1500);
    const part = (await (await admin(`/api/admin/orders/${orderId}/payments`, { method: "POST", json: { method: "cash", amountKes: 1000 } })).json()) as { markedPaid: boolean };
    assert.equal(part.markedPaid, false);

    // M-Pesa STK push for what is still owed (not the full total again), then Safaricom calls back.
    const stk = await admin(`/api/admin/orders/${orderId}/mpesa`, { method: "POST" });
    assert.equal(stk.status, 200, await stk.clone().text());
    const sent = mpesaCalls.at(-1)!.body as { Amount: number; PhoneNumber: string; CallBackURL: string };
    assert.equal(sent.Amount, fee.totalKes - 1000);
    assert.equal(sent.PhoneNumber, "254712345678");
    assert.ok(sent.CallBackURL.endsWith("/api/mpesa/callback/cb-secret"));
    const callback = {
      Body: {
        stkCallback: {
          MerchantRequestID: "m-1",
          CheckoutRequestID: `ws_CO_${mpesaCalls.length}`,
          ResultCode: 0,
          ResultDesc: "The service request is processed successfully.",
          CallbackMetadata: { Item: [{ Name: "Amount", Value: fee.totalKes - 1000 }, { Name: "MpesaReceiptNumber", Value: "SL21ABC123" }, { Name: "PhoneNumber", Value: 254712345678 }] },
        },
      },
    };
    assert.equal((await agent()("/api/mpesa/callback/wrong", { method: "POST", json: callback })).status, 404);
    assert.equal((await agent()("/api/mpesa/callback/cb-secret", { method: "POST", json: callback })).status, 200);
    const invoice = await admin(`/api/admin/orders/${orderId}/invoice`);
    assert.equal(invoice.status, 200);
    assert.match(await invoice.text(), /Receipt|Invoice/);
    assert.equal((await agent()(`/api/admin/orders/${orderId}/invoice`)).status, 401, "invoice needs staff login");
    const detail = (await (await admin(`/api/admin/orders/${orderId}`)).json()) as { status: string; payments: { status: string; reference: string }[]; history: { toStatus: string }[] };
    assert.equal(detail.status, "paid");
    assert.ok(detail.payments.some((p) => p.status === "succeeded" && p.reference === "SL21ABC123"));
    assert.deepEqual(detail.history.map((h) => h.toStatus), ["new", "confirmed", "paid"]);
  });

  test("dashboard reports revenue and top products", async () => {
    const s = (await (await admin("/api/admin/stats")).json()) as { revenueWeekKes: number; topProducts: unknown[]; integrations: { mpesa: boolean } };
    assert.ok(s.revenueWeekKes > 0);
    assert.ok(s.topProducts.length > 0);
    assert.equal(s.integrations.mpesa, true);
  });

  test("admin edits site settings (validated) and the shop sees them", async () => {
    const bad = await admin("/api/admin/settings/contact", { method: "PUT", json: { callPhoneDisplay: "0787 769 729", callPhoneE164: "12345", whatsappDisplay: null, whatsappE164: null, email: null } });
    assert.equal(bad.status, 400);
    const ok = await admin("/api/admin/settings/contact", {
      method: "PUT",
      json: { callPhoneDisplay: "0787 769 729", callPhoneE164: "+254787769729", whatsappDisplay: "0711 000 222", whatsappE164: "+254711000222", email: null },
    });
    assert.equal(ok.status, 200);
    const shop = (await (await agent()("/api/catalog")).json()) as { settings: { contact: { whatsappE164: string } } };
    assert.equal(shop.settings.contact.whatsappE164, "+254711000222");
  });
});

describe("customer accounts (phone + SMS code)", () => {
  test("sign in with an SMS code, see past orders, sync saved items", async () => {
    resetRateLimits();
    const me = agent();
    assert.equal((await me("/api/auth/phone-number/send-otp", { method: "POST", json: { phoneNumber: "+254712345678" } })).status, 200);
    const code = /code is (\d{6})/.exec(notifier.outbox.at(-1)!.text)![1]!;
    const verify = await me("/api/auth/phone-number/verify", { method: "POST", json: { phoneNumber: "+254712345678", code } });
    assert.equal(verify.status, 200, await verify.clone().text());
    const user = ((await (await me("/api/me")).json()) as { user: { role: string } }).user;
    assert.equal(user.role, "customer");
    const orders = (await (await me("/api/me/orders")).json()) as { ref: string }[];
    assert.ok(orders.length >= 1, "orders placed with this phone before signing in are visible");
    assert.equal((await me("/api/admin/stats")).status, 403, "customers cannot use the admin");
    assert.equal((await me("/api/me/wishlist", { method: "PUT", json: [products[0]!.id, products[1]!.id, "unknown"] })).status, 200);
    assert.deepEqual(((await (await me("/api/me/wishlist")).json()) as string[]).sort(), [products[0]!.id, products[1]!.id].sort());
  });

  test("a wrong code does not sign in", async () => {
    const me = agent();
    await me("/api/auth/phone-number/send-otp", { method: "POST", json: { phoneNumber: "+254733000111" } });
    const res = await me("/api/auth/phone-number/verify", { method: "POST", json: { phoneNumber: "+254733000111", code: "000000" } });
    assert.notEqual(res.status, 200);
  });
});

describe("integrations", () => {
  test("Cloudinary signature matches Cloudinary's documented example", () => {
    const sig = cloudinarySignature({ eager: "w_400,h_300,c_pad|w_260,h_200,c_crop", public_id: "sample_image", timestamp: 1315060510 }, "abcd");
    assert.equal(sig, "bfd09f95f331f558cbd1320e67aa8d488770583e");
  });

  test("Cloudinary storage uploads a signed request and returns CDN URLs", async () => {
    let captured: FormData | null = null;
    const cdnCfg = loadConfig({ NODE_ENV: "test", CLOUDINARY_CLOUD_NAME: "demo-cloud", CLOUDINARY_API_KEY: "123", CLOUDINARY_API_SECRET: "sec" });
    assert.equal(cdnCfg.STORAGE, "cloudinary");
    const storage = createStorage(cdnCfg, async (_u, init) => {
      captured = init?.body as FormData;
      return Response.json({ public_id: "juhudi-farm/products/pump-abc", version: 1700000000, width: 800, height: 600 });
    });
    const img = await storage.put({ data: await sharp({ create: { width: 10, height: 10, channels: 3, background: "#fff" } }).webp().toBuffer(), width: 10, height: 10 }, "pump");
    assert.equal(img.storageKey, "cloudinary:juhudi-farm/products/pump-abc");
    assert.equal(img.thumbUrl, "https://res.cloudinary.com/demo-cloud/image/upload/c_limit,w_320,h_320,f_auto,q_auto/v1700000000/juhudi-farm/products/pump-abc");
    const form = captured as unknown as FormData;
    assert.equal(form.get("api_key"), "123");
    assert.equal(form.get("folder"), "juhudi-farm/products");
    assert.equal(
      form.get("signature"),
      cloudinarySignature({ folder: String(form.get("folder")), public_id: String(form.get("public_id")), timestamp: String(form.get("timestamp")) }, "sec"),
    );
  });

  test("cross-site posts are blocked in production", async () => {
    const prodCfg = loadConfig({ NODE_ENV: "production", BASE_URL: "https://shop.example", DATABASE_URL: "postgres://x", BETTER_AUTH_SECRET: "x".repeat(40), SITE_DIR: "./public" });
    const prodApp = createApp({ db, auth, cfg: prodCfg, notifier, storage: createStorage(prodCfg) });
    const res = await prodApp.request("https://shop.example/api/orders", { method: "POST", headers: { Origin: "https://evil.example", "Content-Type": "application/x-www-form-urlencoded" }, body: "a=1" });
    assert.equal(res.status, 403);
  });
});

describe("Lipa Mdogo Mdogo and WhatsApp orders", () => {
  const rules = { enabled: true, minDepositPercent: 30, maxMonths: 6, minOrderKes: 10000, allowWeekly: true, allowMonthly: true, terms: "Pay a deposit, then the balance in small amounts." };

  test("schedule: exact shillings, month-end safe dates", async () => {
    const { buildSchedule } = await import("../src/server/services/installments.ts");
    const rows = buildSchedule(100000, { depositPercent: 30, frequency: "monthly", count: 6 }, "2026-01-31");
    assert.equal(rows[0]!.amountKes, 30000);
    assert.equal(rows.reduce((s, r) => s + r.amountKes, 0), 100000);
    assert.deepEqual(rows.map((r) => r.dueDate), ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31", "2026-06-30", "2026-07-31"]);
    assert.deepEqual(rows.slice(1).map((r) => r.amountKes), [11666, 11666, 11666, 11666, 11666, 11670]);
    const weekly = buildSchedule(12000, { depositPercent: 50, frequency: "weekly", count: 3 }, "2026-12-30");
    assert.deepEqual(weekly.map((r) => [r.dueDate, r.amountKes]), [["2026-12-30", 6000], ["2027-01-06", 2000], ["2027-01-13", 2000], ["2027-01-20", 2000]]);
  });

  test("plan rules are enforced", async () => {
    const { validatePlan } = await import("../src/server/services/installments.ts");
    assert.equal(validatePlan(50000, { depositPercent: 30, frequency: "monthly", count: 6 }, rules), null);
    assert.match(validatePlan(50000, { depositPercent: 10, frequency: "monthly", count: 3 }, rules)!, /at least 30%/);
    assert.match(validatePlan(5000, { depositPercent: 30, frequency: "monthly", count: 3 }, rules)!, /from KSh 10,000/);
    assert.match(validatePlan(50000, { depositPercent: 30, frequency: "monthly", count: 7 }, rules)!, /longest plan is 6 months/);
    assert.equal(validatePlan(50000, { depositPercent: 30, frequency: "weekly", count: 24 }, rules), null);
    assert.match(validatePlan(50000, { depositPercent: 30, frequency: "weekly", count: 3 }, { ...rules, allowWeekly: false })!, /Weekly payments are not available/);
  });

  let ref = "";
  let orderId = "";
  test("an instalment order is placed with its schedule; bad plans are explained", async () => {
    resetRateLimits();
    const p = products.find((x) => x.price !== null && x.price >= 20000)!;
    const base = { items: [{ id: p.id, qty: 1 }], customer: { name: "Mary Achieng", phone: "0700 111 222" }, fulfilment: "pickup" };
    const bad = await agent()("/api/orders", { method: "POST", json: { ...base, paymentPlan: { type: "installments", depositPercent: 5, frequency: "monthly", count: 3 } } });
    assert.equal(bad.status, 400);
    assert.match(((await bad.json()) as { error: string }).error, /at least 30%/);
    const res = await agent()("/api/orders", { method: "POST", json: { ...base, channel: "whatsapp", paymentPlan: { type: "installments", depositPercent: 40, frequency: "weekly", count: 4 } } });
    assert.equal(res.status, 201, await res.clone().text());
    const j = (await res.json()) as { ref: string; paymentPlan: string; plan: { schedule: { amountKes: number }[]; balanceKes: number } };
    ref = j.ref;
    assert.equal(j.paymentPlan, "installments");
    const wa = (j as unknown as { whatsappText: string }).whatsappText;
    assert.match(wa, new RegExp(`Order ref: ${j.ref}`));
    assert.match(wa, /Lipa Mdogo Mdogo, 40% deposit then 4 weekly payments/);
    assert.equal(j.plan.schedule.length, 5);
    assert.equal(j.plan.schedule[0]!.amountKes, Math.ceil(p.price! * 0.4));
    assert.equal(j.plan.balanceKes, p.price);
    const [o] = await db.select().from(schema.orders).where(eq(schema.orders.ref, ref));
    orderId = o!.id;
    assert.equal(o!.source, "whatsapp");
  });

  test("payments are applied oldest instalment first; paid only when complete", async () => {
    const admin = await signIn("admin@juhudi.test", "admin-password-123");
    await admin(`/api/admin/orders/${orderId}/status`, { method: "POST", json: { to: "confirmed", notifyCustomer: false } });
    let d = (await (await admin(`/api/admin/orders/${orderId}`)).json()) as { status: string; totalKes: number; mpesaEnabled: boolean; plan: { schedule: { amountKes: number; paidKes: number; status: string }[]; paidKes: number } };
    const deposit = d.plan.schedule[0]!.amountKes;
    await admin(`/api/admin/orders/${orderId}/payments`, { method: "POST", json: { method: "cash", amountKes: deposit + 100 } });
    d = (await (await admin(`/api/admin/orders/${orderId}`)).json()) as typeof d;
    assert.equal(d.plan.schedule[0]!.status, "paid");
    assert.equal(d.plan.schedule[1]!.paidKes, 100);
    assert.equal(d.status, "confirmed");
    await admin(`/api/admin/orders/${orderId}/payments`, { method: "POST", json: { method: "mpesa", amountKes: d.totalKes - deposit - 100, reference: "TESTFULL01" } });
    d = (await (await admin(`/api/admin/orders/${orderId}`)).json()) as typeof d;
    assert.equal(d.status, "paid");
    assert.ok(d.plan.schedule.every((r) => r.status === "paid"));
  });

  test("delivery fee is added to the plan; customer tracking shows progress", async () => {
    resetRateLimits();
    const p = products.find((x) => x.price !== null && x.price >= 20000)!;
    const res = await agent()("/api/orders", {
      method: "POST",
      json: { items: [{ id: p.id, qty: 1 }], customer: { name: "Mary Achieng", phone: "0700 111 222" }, fulfilment: "delivery", county: "Machakos", town: "Mlolongo", paymentPlan: { type: "installments", depositPercent: 30, frequency: "monthly", count: 2 } },
    });
    const { ref: r2 } = (await res.json()) as { ref: string };
    const [o] = await db.select().from(schema.orders).where(eq(schema.orders.ref, r2));
    const admin = await signIn("admin@juhudi.test", "admin-password-123");
    await admin(`/api/admin/orders/${o!.id}/delivery-fee`, { method: "POST", json: { feeKes: 2000 } });
    const t = (await (await agent()(`/api/orders/lookup?ref=${r2}&phone=0700111222`)).json()) as { totalKes: number; plan: { schedule: { amountKes: number }[]; next: { amountKes: number } } };
    assert.equal(t.totalKes, p.price! + 2000);
    assert.equal(t.plan.schedule.reduce((s, x) => s + x.amountKes, 0), t.totalKes, "schedule rebuilt to include delivery");
    assert.equal(t.plan.next.amountKes, t.plan.schedule[0]!.amountKes);
  });

  test("reminder SMS the day before a payment is due, sent once", async () => {
    const { sendInstallmentReminders, eatDate } = await import("../src/server/services/installments.ts");
    const [o] = await db.select().from(schema.orders).where(and(eq(schema.orders.paymentPlan, "installments"), eq(schema.orders.status, "new")));
    const admin = await signIn("admin@juhudi.test", "admin-password-123");
    await admin(`/api/admin/orders/${o!.id}/status`, { method: "POST", json: { to: "confirmed", notifyCustomer: false } });
    const tomorrow = eatDate(new Date(Date.now() + 86400_000));
    await db.update(schema.orderInstallments).set({ dueDate: tomorrow }).where(and(eq(schema.orderInstallments.orderId, o!.id), eq(schema.orderInstallments.seq, 1)));
    const before = notifier.outbox.length;
    assert.equal(await sendInstallmentReminders(db, notifier, "Juhudi Farm", "0787 769 729"), 1);
    assert.match(notifier.outbox.at(-1)!.text, /due tomorrow/);
    assert.equal(await sendInstallmentReminders(db, notifier, "Juhudi Farm", "0787 769 729"), 0);
    assert.equal(notifier.outbox.length, before + 1);
    const stats = (await (await admin("/api/admin/stats")).json()) as { installments: { dueThisWeekKes: number; list: unknown[] } };
    assert.ok(stats.installments.dueThisWeekKes > 0 && stats.installments.list.length > 0);
  });
});
