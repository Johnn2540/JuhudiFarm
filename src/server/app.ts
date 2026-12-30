/**
 * HTTP application (Hono): storefront API, customer API, auth, admin API, M-Pesa callback,
 * SEO routes (product pages, sitemap) and static files (storefront, admin panel, uploads).
 */
import fs from "node:fs/promises";
import path from "node:path";
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { compress } from "hono/compress";
import { csrf } from "hono/csrf";
import { secureHeaders } from "hono/secure-headers";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import * as schema from "../db/schema.ts";
import type { AnyDb } from "../db/types.ts";
import { normalizeKenyanPhone } from "../lib/phone.ts";
import type { Auth, AppUser } from "./auth.ts";
import type { Config } from "./config.ts";
import type { Notifier } from "./notify.ts";
import type { Storage } from "./storage.ts";
import { UploadError } from "./storage.ts";
import { createMpesa, mpesaConfigured, parseStkCallback } from "./mpesa.ts";
import { getCatalog } from "./services/catalog.ts";
import { getSettings } from "./services/settings.ts";
import { OrderError, PlaceOrderInput, STATUS_LABEL, amountDueNow, getOrderDetail, ordersForCustomer, paidTotal, placeOrder, settleIfPaid } from "./services/orders.ts";
import { allocatePayments, summarise } from "./services/installments.ts";
import { renderInvoice } from "./services/invoice.ts";
import { adminRoutes } from "./routes/admin.ts";
import { rateLimit } from "./rate-limit.ts";
import { render } from "./templates.ts";

export type Deps = { db: AnyDb; auth: Auth; cfg: Config; notifier: Notifier; storage: Storage; fetchImpl?: typeof fetch };
export type Env = { Variables: { user: AppUser | null } };

const kes = (n: number) => `KSh ${n.toLocaleString("en-KE")}`;
const BOOT = Date.now().toString(36);

export function createApp(deps: Deps) {
  const { db, auth, cfg, notifier } = deps;
  const app = new Hono<Env>();
  const mpesa = mpesaConfigured(cfg) ? createMpesa(cfg, deps.fetchImpl) : null;

  /* ------------------------------------------------------------ middleware */
  app.use("*", secureHeaders({ contentSecurityPolicy: undefined, crossOriginEmbedderPolicy: false, xFrameOptions: "SAMEORIGIN" }));
  app.use("*", compress());
  // Reject cross-site form/JSON posts to our API (M-Pesa callback is server-to-server, exempt).
  app.use("/api/*", async (c, next) => {
    if (c.req.path.startsWith("/api/mpesa/callback/")) return next();
    return csrf({ origin: (o) => o === new URL(cfg.BASE_URL).origin || cfg.NODE_ENV !== "production" })(c, next);
  });
  app.use("/api/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    const s = await auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
    c.set("user", (s?.user as AppUser | undefined) ?? null);
    await next();
  });

  app.onError((err, c) => {
    if (err instanceof HTTPException) return err.getResponse();
    if (err instanceof z.ZodError) return c.json({ error: "Please check the highlighted fields.", issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }, 400);
    if (err instanceof OrderError) return c.json({ error: err.message, details: err.details }, err.status as 400);
    if (err instanceof UploadError) return c.json({ error: err.message }, 400);
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status as 400);
    console.error("[error]", c.req.method, c.req.path, err);
    return c.json({ error: "Something went wrong. Please try again." }, 500);
  });

  /* ------------------------------------------------------------------ auth */
  app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));

  /* ---------------------------------------------------------------- public */
  app.get("/healthz", async (c) => {
    await db.select({ k: schema.siteSettings.key }).from(schema.siteSettings).limit(1);
    return c.json({ ok: true });
  });

  app.get("/api/catalog", async (c) => {
    const data = await getCatalog(db);
    // Browsers re-check every time (a cheap 304 when nothing changed), so admin edits show on the next page load.
    // BOOT keeps tags from an earlier server process from matching after a restart.
    const etag = `W/"catalog-${BOOT}-${data.version}"`;
    c.header("Cache-Control", "no-cache");
    c.header("ETag", etag);
    if (c.req.header("If-None-Match") === etag) return c.body(null, 304);
    return c.json({ ...data, mpesa: Boolean(mpesa) });
  });

  app.get("/api/products/:slug", async (c) => {
    const p = (await getCatalog(db)).products.find((x) => x.slug === c.req.param("slug"));
    if (!p) return c.json({ error: "Product not found" }, 404);
    return c.json(p);
  });

  app.post("/api/orders", rateLimit({ windowMs: 10 * 60_000, max: 8, key: "orders" }), async (c) => {
    const input = PlaceOrderInput.parse(await c.req.json());
    const user = c.get("user");
    const s = await getSettings(db);
    const { order, lines } = await placeOrder(db, input, user?.role === "customer" ? user.id : null, s.installments);
    const inst = order.paymentPlan === "installments" ? await db.select().from(schema.orderInstallments).where(eq(schema.orderInstallments.orderId, order.id)) : [];
    const plan = inst.length ? summarise(inst) : null;
    // Wording lives in templates/ (Handlebars). Notifications never block or fail the order.
    const t = {
      business: s.business.name,
      order,
      items: lines.map((l) => ({ name: l.productName, qty: l.qty, unitPriceKes: l.unitPriceKes, lineTotalKes: l.lineTotalKes })),
      plan: plan ? { ...plan, deposit: plan.schedule[0]!.amountKes } : null,
      adminUrl: `${cfg.BASE_URL}/admin/orders/${order.id}`,
    };
    void notifier.sms(cfg.ORDER_ALERT_PHONES, render("sms/order-alert", t));
    void notifier.email(cfg.ORDER_ALERT_EMAILS, render("email/new-order-subject", t), render("email/new-order", t));
    void notifier.sms([order.customerPhone], render("sms/order-received", t));
    return c.json(
      {
        ref: order.ref,
        status: order.status,
        channel: input.channel,
        subtotalKes: order.subtotalKes,
        paymentPlan: order.paymentPlan,
        plan,
        items: t.items.map(({ name, qty, lineTotalKes }) => ({ name, qty, lineTotalKes })),
        /** Ready-made order text for "Order via WhatsApp" (templates/whatsapp/order.hbs). */
        whatsappText: render("whatsapp/order", t),
      },
      201,
    );
  });

  /** Order tracking without an account: reference + the phone number used to order. */
  app.get("/api/orders/lookup", rateLimit({ windowMs: 60_000, max: 20, key: "lookup" }), async (c) => {
    const ref = (c.req.query("ref") ?? "").trim().toUpperCase();
    const phone = normalizeKenyanPhone(c.req.query("phone") ?? "");
    if (!ref || !phone) return c.json({ error: "Enter your order reference and phone number" }, 400);
    const o = await db.query.orders.findFirst({ where: and(eq(schema.orders.ref, ref), eq(schema.orders.customerPhone, phone)), with: { items: true, installments: true, payments: true } });
    if (!o) return c.json({ error: "No order found with that reference and phone number" }, 404);
    return c.json(publicOrder(o));
  });

  /** Customer pays an order by M-Pesa STK push (only when configured and the order is confirmed with a known total). */
  app.post("/api/orders/:ref/pay", rateLimit({ windowMs: 10 * 60_000, max: 5, key: "pay" }), async (c) => {
    if (!mpesa) return c.json({ error: "M-Pesa payments are not available yet. Please call us." }, 503);
    const body = z.object({ phone: z.string() }).parse(await c.req.json());
    const phone = normalizeKenyanPhone(body.phone);
    const o = await db.query.orders.findFirst({ where: eq(schema.orders.ref, (c.req.param("ref") ?? "").toUpperCase()), with: { installments: true, payments: true } });
    if (!o || !phone || o.customerPhone !== phone) return c.json({ error: "Order not found for this phone number" }, 404);
    if (!["confirmed", "awaiting_payment"].includes(o.status) || (o.fulfilment === "delivery" && o.deliveryFeeKes === null))
      return c.json({ error: "We need to confirm your order before you pay. We'll call you shortly." }, 409);
    const amountKes = amountDueNow(o, paidTotal(o.payments), o.installments);
    if (amountKes <= 0) return c.json({ error: "This order is already fully paid." }, 409);
    const res = await mpesa.stkPush({ phoneE164: phone, amountKes, accountRef: o.ref.replace(/-/g, ""), description: "Juhudi Farm" });
    await db.insert(schema.payments).values({ orderId: o.id, method: "mpesa", status: "pending", amountKes, providerRef: res.checkoutRequestId, payerPhone: phone });
    return c.json({ message: res.customerMessage || "Check your phone and enter your M-Pesa PIN." });
  });

  app.post("/api/mpesa/callback/:secret", async (c) => {
    if (!mpesa || c.req.param("secret") !== cfg.MPESA_CALLBACK_SECRET) return c.json({ ResultCode: 1, ResultDesc: "Rejected" }, 404);
    const cb = parseStkCallback(await c.req.json().catch(() => null));
    if (!cb) return c.json({ ResultCode: 1, ResultDesc: "Invalid payload" }, 400);
    const [p] = await db.select().from(schema.payments).where(eq(schema.payments.providerRef, cb.checkoutRequestId));
    if (p && p.status === "pending") {
      const ok = cb.resultCode === 0 && cb.amount !== undefined && cb.amount >= p.amountKes;
      await db
        .update(schema.payments)
        .set({ status: ok ? "succeeded" : "failed", reference: cb.receipt ?? null, raw: cb })
        .where(eq(schema.payments.id, p.id));
      if (ok) {
        await allocatePayments(db, p.orderId);
        await settleIfPaid(db, p.orderId, null);
        // Deposits and instalments get a receipt SMS too, not only the payment that completes the order.
        const [o] = await db.select().from(schema.orders).where(eq(schema.orders.id, p.orderId));
        const s = await getSettings(db);
        const t = { business: s.business.name, order: o, receipt: cb.receipt, amountKes: cb.amount };
        void notifier.sms([o!.customerPhone], render("sms/payment-received", t));
        void notifier.sms(cfg.ORDER_ALERT_PHONES, render("sms/payment-alert", t));
      }
    }
    return c.json({ ResultCode: 0, ResultDesc: "Accepted" });
  });

  app.post("/api/inquiries", rateLimit({ windowMs: 10 * 60_000, max: 6, key: "inquiries" }), async (c) => {
    const body = z
      .object({
        productId: z.string().max(64).optional(),
        name: z.string().trim().max(80).optional(),
        phone: z.string().trim().min(9).max(20),
        message: z.string().trim().max(500).optional(),
        website: z.string().max(0).optional(),
      })
      .parse(await c.req.json());
    const phone = normalizeKenyanPhone(body.phone);
    if (!phone) throw new z.ZodError([{ code: "custom", path: ["phone"], message: "Enter a valid Kenyan phone number", input: body.phone }]);
    let productId: string | null = null;
    let productName = "";
    if (body.productId) {
      const p = (await getCatalog(db)).products.find((x) => x.id === body.productId || x.uuid === body.productId);
      if (p) ((productId = p.uuid), (productName = p.name));
    }
    await db.insert(schema.inquiries).values({ productId, name: body.name || null, phone, message: body.message || null });
    void notifier.sms(cfg.ORDER_ALERT_PHONES, render("sms/callback-alert", { name: body.name ?? "", phone, productName, message: body.message }));
    return c.json({ ok: true }, 201);
  });

  /* -------------------------------------------------------------- customer */
  const requireCustomer = async (c: Context<Env>) => {
    const u = c.get("user");
    if (!u) throw new HttpError(401, "Please sign in");
    return u;
  };
  app.get("/api/me", (c) => c.json({ user: c.get("user") }));
  app.get("/api/me/orders", async (c) => {
    const u = await requireCustomer(c);
    const orders = await ordersForCustomer(db, u.id, u.phoneNumberVerified ? (u.phoneNumber ?? null) : null);
    return c.json(orders.map(publicOrder));
  });
  app.get("/api/me/wishlist", async (c) => {
    const u = await requireCustomer(c);
    const rows = await db
      .select({ id: schema.products.id, legacyId: schema.products.legacyId })
      .from(schema.wishlists)
      .innerJoin(schema.products, eq(schema.products.id, schema.wishlists.productId))
      .where(eq(schema.wishlists.userId, u.id));
    return c.json(rows.map((r) => r.legacyId ?? r.id));
  });
  /** Replaces the wishlist with the given product ids (legacy ids or uuids). */
  app.put("/api/me/wishlist", async (c) => {
    const u = await requireCustomer(c);
    const ids = z.array(z.string().max(64)).max(500).parse(await c.req.json());
    const catalog = await getCatalog(db);
    const uuids = [...new Set(ids.map((i) => catalog.products.find((p) => p.id === i || p.uuid === i)?.uuid).filter((x): x is string => Boolean(x)))];
    await db.transaction(async (tx) => {
      await tx.delete(schema.wishlists).where(eq(schema.wishlists.userId, u.id));
      if (uuids.length) await tx.insert(schema.wishlists).values(uuids.map((productId) => ({ userId: u.id, productId })));
    });
    return c.json({ ok: true, count: uuids.length });
  });

  /* ----------------------------------------------------------------- admin */
  app.route("/api/admin", adminRoutes(deps, mpesa));

  /* ------------------------------------------------------------------- SEO */
  app.get("/robots.txt", (c) => c.text(`User-agent: *\nDisallow: /admin\nDisallow: /api/\nSitemap: ${cfg.BASE_URL}/sitemap.xml\n`));
  app.get("/sitemap.xml", async (c) => {
    const rows = await db.select({ slug: schema.products.slug, updatedAt: schema.products.updatedAt }).from(schema.products).where(eq(schema.products.isActive, true));
    const urls = [`<url><loc>${cfg.BASE_URL}/</loc><changefreq>daily</changefreq></url>`, ...rows.map((r) => `<url><loc>${cfg.BASE_URL}/p/${r.slug}</loc><lastmod>${r.updatedAt.toISOString().slice(0, 10)}</lastmod></url>`)];
    c.header("Content-Type", "application/xml");
    return c.body(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join("")}</urlset>`);
  });

  /** Product landing page: the storefront HTML with product-specific title, description and structured data. */
  app.get("/p/:slug", async (c) => {
    const catalog = await getCatalog(db);
    const p = catalog.products.find((x) => x.slug === c.req.param("slug"));
    const html = await fs.readFile(path.join(cfg.siteDir, "index.html"), "utf8").catch(() => null);
    if (!html) return c.notFound();
    if (!p) return c.html(html, 404);
    const s = catalog.settings;
    const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
    const title = `${p.name} | ${s.business.name}`;
    const desc = `${p.name}${p.price !== null ? ` for ${kes(p.price)}` : ""}. ${p.category} from ${s.business.name}, ${s.location.area}, ${s.location.city}. Call ${s.contact.callPhoneDisplay}.`;
    const img = p.image.startsWith("http") ? p.image : `${cfg.BASE_URL}${p.image}`;
    const ld = {
      "@context": "https://schema.org",
      "@type": "Product",
      name: p.name,
      image: img,
      category: p.category,
      brand: { "@type": "Brand", name: s.business.name },
      ...(p.price !== null ? { offers: { "@type": "Offer", priceCurrency: "KES", price: p.price, availability: "https://schema.org/InStock", url: `${cfg.BASE_URL}/p/${p.slug}` } } : {}),
    };
    const head = [
      `<title>${esc(title)}</title>`,
      `<meta name="description" content="${esc(desc)}">`,
      `<link rel="canonical" href="${cfg.BASE_URL}/p/${p.slug}">`,
      `<meta property="og:title" content="${esc(title)}">`,
      `<meta property="og:description" content="${esc(desc)}">`,
      `<meta property="og:image" content="${esc(img)}">`,
      `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>`,
      // The storefront router only knows "/": start the app at "/?p=<slug>" (same route, the router ignores
      // the query); the shop opens the product from it. Search engines keep the /p/<slug> canonical URL.
      `<script>window.__JUHUDI_SLUG=${JSON.stringify(p.slug).replace(/</g, "\\u003c")};try{history.replaceState(null,"","/?p="+encodeURIComponent(window.__JUHUDI_SLUG))}catch(e){}</script>`,
    ].join("");
    const out = html
      .replace(/<title>[^<]*<\/title>/, "")
      .replace(/<meta name="description"[^>]*>/, "")
      .replace(/<meta property="og:(title|description|image)"[^>]*>/g, "")
      .replace("</head>", `${head}</head>`);
    return c.html(out);
  });

  /** The customer's private invoice link, sent by staff on WhatsApp. No login: the token is the key. */
  app.get("/i/:token", rateLimit({ windowMs: 60_000, max: 60, key: "invoice" }), async (c) => {
    c.header("Cache-Control", "private, no-store");
    c.header("X-Robots-Tag", "noindex, nofollow");
    const token = c.req.param("token") ?? "";
    const [row] = z.string().uuid().safeParse(token).success ? await db.select({ id: schema.orders.id }).from(schema.orders).where(eq(schema.orders.invoiceToken, token)) : [];
    const o = row && (await getOrderDetail(db, row.id));
    if (!o) return c.text("This invoice link is not valid. Please ask us for a new one.", 404);
    if (o.status === "cancelled") return c.text(`Order ${o.ref} was cancelled. Please do not pay for it. Contact us if you have a question.`, 410);
    return c.html(await renderInvoice(db, o));
  });

  /* ---------------------------------------------------------------- static */
  app.get("/uploads/*", staticDir(cfg.uploadDir, "/uploads", { immutable: true }));
  app.get("/admin", (c) => c.redirect("/admin/"));
  app.get("/admin/*", staticDir(cfg.adminDir, "/admin", { spa: true }));
  app.get("*", staticDir(cfg.siteDir, "", {}));

  return app;
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type OrderWithItems = schema.Order & { items: schema.OrderItem[]; installments?: schema.OrderInstallment[]; payments: schema.Payment[] };
function publicOrder(o: OrderWithItems) {
  return {
    ref: o.ref,
    status: o.status,
    statusLabel: STATUS_LABEL[o.status],
    createdAt: o.createdAt,
    fulfilment: o.fulfilment,
    subtotalKes: o.subtotalKes,
    deliveryFeeKes: o.deliveryFeeKes,
    totalKes: o.totalKes,
    /** What "Pay with M-Pesa" will ask for: deposit, next instalment or balance. */
    dueNowKes: amountDueNow(o, paidTotal(o.payments), o.installments),
    paymentPlan: o.paymentPlan,
    plan: o.paymentPlan === "installments" && o.installments?.length ? summarise(o.installments) : null,
    items: o.items.map((i) => ({ name: i.productName, qty: i.qty, unitPriceKes: i.unitPriceKes, lineTotalKes: i.lineTotalKes })),
  };
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
  ".ico": "image/x-icon", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml",
};

/** Serves files from `root`. `spa`: unknown paths fall back to index.html. */
function staticDir(root: string, prefix: string, opts: { spa?: boolean; immutable?: boolean }) {
  return async (c: Context) => {
    let rel = decodeURIComponent(c.req.path.slice(prefix.length) || "/");
    if (rel.endsWith("/")) rel += "index.html";
    const file = path.join(root, path.normalize(rel));
    if (!file.startsWith(root)) return c.text("Forbidden", 403);
    let data: Buffer | null = await fs.readFile(file).catch(() => null);
    let served = file;
    if (!data && opts.spa) {
      served = path.join(root, "index.html");
      data = await fs.readFile(served).catch(() => null);
    }
    if (!data) return c.text("Not found", 404);
    const ext = path.extname(served).toLowerCase();
    c.header("Content-Type", TYPES[ext] ?? "application/octet-stream");
    c.header("Cache-Control", ext === ".html" ? "no-cache" : opts.immutable ? "public, max-age=31536000, immutable" : "public, max-age=86400");
    return c.body(new Uint8Array(data));
  };
}

