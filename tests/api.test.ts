/**
 * End-to-end API tests: the real Hono app + Better Auth + services against Postgres (PGlite),
 * with Cloudinary stubs. No network access needed.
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
import { cloudinarySignature, createStorage } from "../src/server/storage.ts";
import { createAuth, createStaffUser } from "../src/server/auth.ts";
import { createApp } from "../src/server/app.ts";
import { resetRateLimits } from "../src/server/rate-limit.ts";
import { invalidateCatalog } from "../src/server/services/catalog.ts";

const BASE = "http://127.0.0.1:8080";
const client = new PGlite({ extensions: { pg_trgm, pgcrypto } });
const db = drizzle(client, { schema }) as unknown as AnyDb;
const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "juhudi-uploads-"));

const cfg = loadConfig({
  NODE_ENV: "test",
  BASE_URL: BASE,
  SITE_DIR: "./public",
  UPLOAD_DIR: uploadDir,
  STORAGE: "local",
});
const auth = createAuth(db, cfg);
const app = createApp({ db, auth, cfg, storage: createStorage(cfg) });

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

  test("sitemap lists the homepage, the information pages and every product page", async () => {
    const xml = await (await agent()("/sitemap.xml")).text();
    assert.equal((xml.match(/<url>/g) ?? []).length, N + 4);
    for (const p of ["services", "terms", "privacy"]) assert.ok(xml.includes(`<loc>${BASE}/${p}</loc>`), p);
  });

  test("information pages: services, terms and privacy render with the shop's header, footer and live settings", async () => {
    for (const [p, title] of [["services", "Our services"], ["terms", "Terms of service"], ["privacy", "Privacy policy"]] as const) {
      const res = await agent()(`/${p}`);
      assert.equal(res.status, 200, p);
      assert.match(res.headers.get("content-type")!, /text\/html/);
      const html = await res.text();
      assert.ok(html.includes(`<title>${title} | Juhudi Farm</title>`), p);
      assert.ok(html.includes(`<link rel="canonical" href="${BASE}/${p}">`), p);
      assert.match(html, /<link rel="stylesheet" href="\/assets\/styles-cA_f1dir\.css(\?v=[a-z0-9]+)?">/);
      assert.ok(html.includes('class="jx-header"') && html.includes('class="jx-foot"'), p);
      assert.ok(html.includes('href="tel:+254787769729"') && html.includes("Mlolongo"), p);
      assert.ok(html.includes('href="/terms"') && html.includes('href="/privacy"'), p);
      assert.equal((html.match(/<h1>/g) ?? []).length, 1, p);
      assert.ok(!/\{\{|\[object Object\]|undefined/.test(html), `${p}: template left-overs`);
    }
    const svc = await (await agent()("/services")).text();
    assert.match(svc, /At least 30% of the order/);
    assert.match(svc, /KSh 10,000/);
    assert.ok(svc.includes('href="/?cat=Chaff%20Cutters"'));
    const terms = await (await agent()("/terms")).text();
    const nums = [...terms.matchAll(/<h2 id="[^"]+">(\d+)\./g)].map((m) => Number(m[1]));
    assert.deepEqual(nums, nums.map((_, i) => i + 1), "terms sections numbered in order");
    const privacy = await (await agent()("/privacy")).text();
    assert.match(privacy, /Data Protection Act, 2019/);
    assert.match(privacy, /api-services-user-data-policy/);
    assert.equal((await agent()("/terms/")).headers.get("location"), "/terms");
  });

  test("terms number their sections correctly when Lipa Mdogo Mdogo is switched off", async () => {
    const [row] = await db.select().from(schema.siteSettings).where(eq(schema.siteSettings.key, "installments"));
    const v = row!.value as Record<string, unknown>;
    await db.update(schema.siteSettings).set({ value: { ...v, enabled: false } }).where(eq(schema.siteSettings.key, "installments"));
    invalidateCatalog();
    try {
      const terms = await (await agent()("/terms")).text();
      assert.ok(!terms.includes('id="lipa-mdogo-mdogo"'));
      const nums = [...terms.matchAll(/<h2 id="[^"]+">(\d+)\./g)].map((m) => Number(m[1]));
      assert.deepEqual(nums, nums.map((_, i) => i + 1));
      assert.ok(!(await (await agent()("/services")).text()).includes("Lipa Mdogo Mdogo</h2>"));
    } finally {
      await db.update(schema.siteSettings).set({ value: v }).where(eq(schema.siteSettings.key, "installments"));
      invalidateCatalog();
    }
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
    const res = await agent()("/api/orders", { method: "POST", json: { items: [{ id: ask.id, qty: 1 }], customer: { name: "Jane", phone: "0712345678" }, fulfilment: "pickup", channel: "whatsapp" } });
    assert.equal(res.status, 409);
  });

  test("a WhatsApp order needs no account, uses database prices, merges lines and returns the message for the shop's number", async () => {
    const p = products.find((x) => x.price !== null)!;
    const res = await agent()("/api/orders", {
      method: "POST",
      json: { items: [{ id: p.id, qty: 1, price: 1 }, { id: p.id, qty: 2 }], customer: { name: "Jane Wanjiku", phone: "0712 345 678" }, fulfilment: "delivery", county: "Nairobi", town: "Mlolongo", channel: "whatsapp" },
    });
    assert.equal(res.status, 201, await res.clone().text());
    const j = (await res.json()) as { ref: string; subtotalKes: number; items: { qty: number }[]; whatsappText: string; whatsappTo: string };
    assert.match(j.ref, /^JUH-\d{6}-[2-9A-HJKMNP-Z]{4}$/);
    assert.equal(j.subtotalKes, p.price! * 3);
    assert.equal(j.items.length, 1);
    assert.equal(j.whatsappTo, "254787769729");
    assert.ok(j.whatsappText.includes(j.ref));
    assert.ok(j.whatsappText.includes(`3 × KSh ${p.price!.toLocaleString("en-KE")}`), j.whatsappText);
    assert.match(j.whatsappText, /Name: Jane Wanjiku\nPhone: 0712 345 678/);
    const [o] = await db.select().from(schema.orders).where(eq(schema.orders.ref, j.ref));
    assert.equal(o!.source, "whatsapp");
    assert.equal(o!.userId, null);
  });

  test("a website order needs a signed-in account", async () => {
    const p = products.find((x) => x.price !== null)!;
    const res = await agent()("/api/orders", { method: "POST", json: { items: [{ id: p.id, qty: 1 }], customer: { name: "Jane", phone: "0712345678" }, fulfilment: "pickup", channel: "app" } });
    assert.equal(res.status, 401);
    assert.match(((await res.json()) as { error: string }).error, /sign in/i);
  });

  test("customers can track an order with reference + phone", async () => {
    const [o] = await db.select().from(schema.orders).limit(1);
    const ok = await agent()(`/api/orders/lookup?ref=${o!.ref}&phone=0712345678`);
    assert.equal(ok.status, 200);
    assert.equal(((await ok.json()) as { statusLabel: string }).statusLabel, "New");
    assert.equal((await agent()(`/api/orders/lookup?ref=${o!.ref}&phone=0799999999`)).status, 404);
  });

  test("call-back requests are saved", async () => {
    const res = await agent()("/api/inquiries", { method: "POST", json: { productId: products[0]!.id, name: "Peter", phone: "0722000111", message: "Is it in stock?" } });
    assert.equal(res.status, 201);
    assert.equal((await db.select().from(schema.inquiries)).length, 1);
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

  test("sign-up creates customers only: they cannot reach the admin or make themselves staff", async () => {
    const a = agent();
    const res = await a("/api/auth/sign-up/email", { method: "POST", json: { email: "Sneaky@Example.test", password: "password-123", name: "Sneaky", role: "admin" } });
    assert.equal(res.status, 200, await res.clone().text());
    const [u] = await db.select().from(schema.user).where(eq(schema.user.email, "sneaky@example.test"));
    assert.equal(u!.role, "customer");
    assert.equal((await a("/api/admin/stats")).status, 403);
    assert.equal((await a("/api/admin/orders")).status, 403);
    const dup = await agent()("/api/auth/sign-up/email", { method: "POST", json: { email: "sneaky@example.test", password: "password-456", name: "Again" } });
    assert.notEqual(dup.status, 200, "an email can only have one account");
    const short = await agent()("/api/auth/sign-up/email", { method: "POST", json: { email: "short@example.test", password: "1234567", name: "Short" } });
    assert.notEqual(short.status, 200, "passwords need 8 characters");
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

  test("confirm, set delivery fee and record manual payments", async () => {
    assert.equal((await admin(`/api/admin/orders/${orderId}/status`, { method: "POST", json: { to: "confirmed" } })).status, 200);
    const fee = (await (await admin(`/api/admin/orders/${orderId}/delivery-fee`, { method: "POST", json: { feeKes: 1500 } })).json()) as { totalKes: number; subtotalKes: number };
    assert.equal(fee.totalKes, fee.subtotalKes + 1500);
    const part = (await (await admin(`/api/admin/orders/${orderId}/payments`, { method: "POST", json: { method: "cash", amountKes: 1000 } })).json()) as { markedPaid: boolean };
    assert.equal(part.markedPaid, false);

    const full = await admin(`/api/admin/orders/${orderId}/payments`, { method: "POST", json: { method: "mpesa", amountKes: fee.totalKes - 1000, reference: "MANUAL-MPESA-01" } });
    assert.equal(full.status, 200, await full.clone().text());
    const invoice = await admin(`/api/admin/orders/${orderId}/invoice`);
    assert.equal(invoice.status, 200);
    assert.match(await invoice.text(), /Receipt|Invoice/);
    assert.equal((await agent()(`/api/admin/orders/${orderId}/invoice`)).status, 401, "invoice needs staff login");
    const detail = (await (await admin(`/api/admin/orders/${orderId}`)).json()) as { status: string; payments: { status: string; reference: string }[]; history: { toStatus: string }[] };
    assert.equal(detail.status, "paid");
    assert.ok(detail.payments.some((p) => p.status === "succeeded" && p.reference === "MANUAL-MPESA-01"));
    assert.deepEqual(detail.history.map((h) => h.toStatus), ["new", "confirmed", "paid"]);
  });

  test("dashboard reports revenue and top products", async () => {
    const s = (await (await admin("/api/admin/stats")).json()) as { revenueWeekKes: number; topProducts: unknown[]; integrations: { mpesa: boolean } };
    assert.ok(s.revenueWeekKes > 0);
    assert.ok(s.topProducts.length > 0);
    assert.equal(s.integrations.mpesa, false);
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

describe("integrations", () => {
  test("Vercel previews use their deployment URL and require persistent image storage", () => {
    const preview = loadConfig({
      NODE_ENV: "production",
      VERCEL: "1",
      VERCEL_URL: "shop-preview.vercel.app",
      VERCEL_BRANCH_URL: "shop-git-main.vercel.app",
      DATABASE_URL: "postgres://db",
      BETTER_AUTH_SECRET: "x".repeat(40),
      CLOUDINARY_CLOUD_NAME: "cloud",
      CLOUDINARY_API_KEY: "key",
      CLOUDINARY_API_SECRET: "secret",
    });
    assert.equal(preview.BASE_URL, "https://shop-preview.vercel.app");
    assert.ok(preview.trustedOrigins.includes("https://shop-preview.vercel.app"));
    assert.ok(preview.trustedOrigins.includes("https://shop-git-main.vercel.app"));
    assert.equal(preview.STORAGE, "cloudinary");
    assert.throws(
      () => loadConfig({ NODE_ENV: "production", VERCEL: "1", DATABASE_URL: "postgres://db", BETTER_AUTH_SECRET: "x".repeat(40) }),
      /Vercel storage is ephemeral/,
    );
  });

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
    const prodApp = createApp({ db, auth, cfg: prodCfg, storage: createStorage(prodCfg) });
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
    const bad = await agent()("/api/orders", { method: "POST", json: { ...base, channel: "whatsapp", paymentPlan: { type: "installments", depositPercent: 5, frequency: "monthly", count: 3 } } });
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
    assert.equal(d.mpesaEnabled, false);
    assert.ok(d.plan.schedule.every((r) => r.status === "paid"));
  });

  test("delivery fee is added to the plan; customer tracking shows progress", async () => {
    resetRateLimits();
    const p = products.find((x) => x.price !== null && x.price >= 20000)!;
    const res = await agent()("/api/orders", {
      method: "POST",
      json: { items: [{ id: p.id, qty: 1 }], customer: { name: "Mary Achieng", phone: "0700 111 222" }, fulfilment: "delivery", county: "Machakos", town: "Mlolongo", channel: "whatsapp", paymentPlan: { type: "installments", depositPercent: 30, frequency: "monthly", count: 2 } },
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

});

describe("customer accounts and website orders", () => {
  let jane: ReturnType<typeof agent>;
  let ref = "";
  before(async () => {
    resetRateLimits();
    jane = agent();
    const res = await jane("/api/auth/sign-up/email", { method: "POST", json: { email: "jane@example.test", password: "jane-password-1", name: "Jane Wanjiku" } });
    assert.equal(res.status, 200, await res.clone().text());
  });

  test("a new account is signed in straight away and /api/me shows it", async () => {
    const me = (await (await jane("/api/me")).json()) as { user: { email: string; name: string; role: string } };
    assert.deepEqual([me.user.email, me.user.name, me.user.role], ["jane@example.test", "Jane Wanjiku", "customer"]);
    assert.equal(((await (await agent()("/api/me")).json()) as { user: unknown }).user, null);
  });

  test("a signed-in customer places a website order; staff see it with the account email", async () => {
    const p = products.find((x) => x.price !== null)!;
    const res = await jane("/api/orders", { method: "POST", json: { items: [{ id: p.id, qty: 2 }], customer: { name: "Jane Wanjiku", phone: "0712 000 333" }, fulfilment: "pickup", notes: "Call after 5pm", channel: "app" } });
    assert.equal(res.status, 201, await res.clone().text());
    const j = (await res.json()) as { ref: string; channel: string; whatsappText?: string };
    ref = j.ref;
    assert.equal(j.channel, "app");
    assert.equal(j.whatsappText, undefined);
    const admin = await signIn("admin@juhudi.test", "admin-password-123");
    const list = (await (await admin("/api/admin/orders?source=web")).json()) as { rows: { ref: string; source: string; customerEmail: string | null }[] };
    const row = list.rows.find((r) => r.ref === ref)!;
    assert.equal(row.source, "web");
    assert.equal(row.customerEmail, "jane@example.test");
    assert.ok(list.rows.every((r) => r.source === "web"));
    const [o] = await db.select().from(schema.orders).where(eq(schema.orders.ref, ref));
    const d = (await (await admin(`/api/admin/orders/${o!.id}`)).json()) as { customerEmail: string; customerPhone: string; notes: string; whatsappUpdate: string };
    assert.equal(d.customerEmail, "jane@example.test");
    assert.equal(d.customerPhone, "+254712000333");
    assert.equal(d.notes, "Call after 5pm");
    assert.match(d.whatsappUpdate, new RegExp(`Hello Jane Wanjiku, thank you for your order ${ref}`));
  });

  test("customers see only their own orders", async () => {
    const mine = (await (await jane("/api/me/orders")).json()) as { ref: string; channel: string }[];
    assert.deepEqual(mine.map((o) => o.ref), [ref]);
    assert.equal(mine[0]!.channel, "app");
    const peter = agent();
    await peter("/api/auth/sign-up/email", { method: "POST", json: { email: "peter@example.test", password: "peter-password-1", name: "Peter Otieno" } });
    assert.deepEqual(await (await peter("/api/me/orders")).json(), []);
    assert.equal((await agent()("/api/me/orders")).status, 401);
  });

  test("sign out, then sign in again with the same email and password", async () => {
    await jane("/api/auth/sign-out", { method: "POST", json: {} });
    assert.equal(((await (await jane("/api/me")).json()) as { user: unknown }).user, null);
    assert.equal((await agent()("/api/auth/sign-in/email", { method: "POST", json: { email: "jane@example.test", password: "wrong-password" } })).status, 401);
    const again = await signIn("JANE@example.test", "jane-password-1");
    assert.equal(((await (await again("/api/me/orders")).json()) as unknown[]).length, 1);
  });

  test("an admin can reset a customer's forgotten password", async () => {
    const admin = await signIn("admin@juhudi.test", "admin-password-123");
    const [u] = await db.select().from(schema.user).where(eq(schema.user.email, "jane@example.test"));
    assert.equal((await admin(`/api/admin/users/${u!.id}/password`, { method: "POST", json: { password: "new-jane-pass-1" } })).status, 200);
    await signIn("jane@example.test", "new-jane-pass-1");
  });

  test("WhatsApp ordering is refused when the shop has no WhatsApp number", async () => {
    const admin = await signIn("admin@juhudi.test", "admin-password-123");
    const contact = { callPhoneDisplay: "0787 769 729", callPhoneE164: "+254787769729", whatsappDisplay: null, whatsappE164: null, email: null };
    assert.equal((await admin("/api/admin/settings/contact", { method: "PUT", json: contact })).status, 200);
    const p = products.find((x) => x.price !== null)!;
    const res = await agent()("/api/orders", { method: "POST", json: { items: [{ id: p.id, qty: 1 }], customer: { name: "Jane", phone: "0712345678" }, fulfilment: "pickup", channel: "whatsapp" } });
    assert.equal(res.status, 409);
    await admin("/api/admin/settings/contact", { method: "PUT", json: { ...contact, whatsappDisplay: "0787 769 729", whatsappE164: "+254787769729" } });
  });
});
