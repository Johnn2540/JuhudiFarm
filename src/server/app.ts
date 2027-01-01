/**
 * HTTP application (Hono): storefront API (catalogue, orders, order tracking, call-backs), staff sign-in,
 * admin API, SEO routes (product pages, sitemap) and static files (storefront, admin panel, uploads).
 */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { compress } from "hono/compress";
import { csrf } from "hono/csrf";
import { secureHeaders } from "hono/secure-headers";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import * as schema from "../db/schema.ts";
import type { AnyDb } from "../db/types.ts";
import { normalizeKenyanPhone } from "../lib/phone.ts";
import type { Auth, AppUser } from "./auth.ts";
import type { Config } from "./config.ts";
import type { Storage } from "./storage.ts";
import { UploadError } from "./storage.ts";
import { getCatalog, type StoreProduct } from "./services/catalog.ts";
import { abs, breadcrumbLd, categorySlug, findCategory, hoursLines, ldScript, llmsFullTxt, llmsTxt, merchantFeed, metaDescription, productLd, productSummary, robotsTxt, stockText, storeLd, verifyMeta, websiteLd } from "./seo.ts";
import { publishedGuides } from "./services/guides.ts";
import { renderMarkdown } from "./markdown.ts";
import { categoryFaq, deliveryFaq, faqLd, productFaq } from "./faq.ts";
import { indexNowKey } from "./indexnow.ts";
import type { Guide } from "../lib/guides.ts";
import { PLACES, REGIONS } from "../lib/places.ts";
import { getSettings } from "./services/settings.ts";
import { OrderError, PlaceOrderInput, STATUS_LABEL, placeOrder } from "./services/orders.ts";
import { summarise } from "./services/installments.ts";
import { orderForInvoiceLink, renderInvoice } from "./services/invoice.ts";
import { adminRoutes } from "./routes/admin.ts";
import { rateLimit } from "./rate-limit.ts";
import { render, renderPage } from "./templates.ts";

export type Deps = { db: AnyDb; auth: Auth; cfg: Config; storage: Storage };
export type Env = { Variables: { user: AppUser | null } };

const kes = (n: number) => `KSh ${n.toLocaleString("en-KE")}`;
const BOOT = Date.now().toString(36);

export function createApp(deps: Deps) {
  const { db, auth, cfg } = deps;
  const app = new Hono<Env>();

  /* ------------------------------------------------------------ middleware */
  app.use("*", secureHeaders({ contentSecurityPolicy: undefined, crossOriginEmbedderPolicy: false, xFrameOptions: "SAMEORIGIN" }));
  app.use("*", compress());
  // Reject cross-site form/JSON posts to our API.
  app.use("/api/*", csrf({ origin: (o) => cfg.trustedOrigins.includes(o) || cfg.NODE_ENV !== "production" }));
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
    // Same for every visitor: Vercel's edge (Mumbai for Kenya) answers instead of the US server, refreshing every
    // ~10 s, so admin changes (prices, hidden prices, stock) reach the shop within about a minute at most.
    edgeCache(c, 10, 50);
    c.header("ETag", etag);
    if (c.req.header("If-None-Match") === etag) return c.body(null, 304);
    return c.json(data);
  });

  app.get("/api/products/:slug", async (c) => {
    const p = (await getCatalog(db)).products.find((x) => x.slug === c.req.param("slug"));
    if (!p) return c.json({ error: "Product not found" }, 404);
    return c.json(p);
  });

  /**
   * Two ways to order:
   *  - "app": placed on the website by a signed-in customer (email + password account);
   *  - "whatsapp": no account needed; the order is saved first, then the customer sends it to us on WhatsApp.
   */
  app.post("/api/orders", rateLimit({ windowMs: 10 * 60_000, max: 8, key: "orders" }), async (c) => {
    const input = PlaceOrderInput.parse(await c.req.json());
    const user = c.get("user");
    const s = await getSettings(db);
    if (input.channel === "app" && !user) throw new HttpError(401, "Please sign in or create an account to place your order on the website.");
    if (input.channel === "whatsapp" && !s.contact.whatsappE164) throw new HttpError(409, "WhatsApp ordering is not available right now. Please place your order on the website.");
    const { order, lines } = await placeOrder(db, input, user?.id ?? null, s.installments);
    if (user) await rememberPhone(user, order.customerPhone);
    const inst = order.paymentPlan === "installments" ? await db.select().from(schema.orderInstallments).where(eq(schema.orderInstallments.orderId, order.id)) : [];
    const plan = inst.length ? summarise(inst) : null;
    // The order is now in Admin → Orders (staff see a "new orders" badge). Wording lives in templates/.
    const t = {
      business: s.business.name,
      location: s.location,
      email: user?.email ?? null,
      order,
      items: lines.map((l) => ({ name: l.productName, qty: l.qty, unitPriceKes: l.unitPriceKes, lineTotalKes: l.lineTotalKes })),
      plan,
    };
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
        whatsappText: input.channel === "whatsapp" ? render("whatsapp/order", t) : undefined,
        /** The shop's WhatsApp number (digits only, for https://wa.me/<number>). */
        whatsappTo: input.channel === "whatsapp" ? s.contact.whatsappE164!.replace(/^\+/, "") : undefined,
      },
      201,
    );
  });

  /* --------------------------------------------------------- my account */
  /** The signed-in user (or null) and which sign-in methods the shop offers. */
  app.get("/api/me", (c) => {
    const u = c.get("user");
    return c.json({ user: u ? { id: u.id, name: u.name, email: u.email, role: u.role, phone: u.phone ?? null } : null, auth: { google: cfg.googleEnabled } });
  });

  /** The signed-in customer saves their phone number (Google only shares name and email) and can fix their name. */
  app.patch("/api/me", async (c) => {
    const u = c.get("user");
    if (!u) throw new HttpError(401, "Please sign in");
    const body = z.object({ phone: z.string().trim().max(20).optional(), name: z.string().trim().min(2).max(80).optional() }).parse(await c.req.json());
    const set: { phone?: string; name?: string } = {};
    if (body.phone !== undefined) {
      const phone = normalizeKenyanPhone(body.phone);
      if (!phone) throw new HttpError(400, "Enter a valid Kenyan mobile number, e.g. 0712 345 678.");
      set.phone = phone;
    }
    if (body.name !== undefined) set.name = body.name;
    if (!Object.keys(set).length) throw new HttpError(400, "Nothing to save");
    const [row] = await db
      .update(schema.user)
      .set(set)
      .where(eq(schema.user.id, u.id))
      .returning({ id: schema.user.id, name: schema.user.name, email: schema.user.email, role: schema.user.role, phone: schema.user.phone });
    return c.json({ user: row });
  });

  /** First phone number a signed-in customer gives us (order or request) becomes their account phone. */
  async function rememberPhone(u: AppUser, phone: string) {
    if (u.phone) return;
    await db.update(schema.user).set({ phone }).where(and(eq(schema.user.id, u.id), isNull(schema.user.phone)));
  }

  /**
   * "Forgot password": the shop sends no email, so the request goes to Admin → Requests and an admin sends a
   * reset link on WhatsApp. The answer is the same whether or not the email has an account.
   */
  app.post("/api/password-help", rateLimit({ windowMs: 10 * 60_000, max: 5, key: "password-help" }), async (c) => {
    const body = z
      .object({ email: z.string().trim().toLowerCase().email().max(200), phone: z.string().trim().min(9).max(20), website: z.string().max(0).optional() })
      .parse(await c.req.json());
    const phone = normalizeKenyanPhone(body.phone);
    if (!phone) throw new HttpError(400, "Enter a valid Kenyan phone number, e.g. 0712 345 678.");
    const [acct] = await db.select({ id: schema.user.id, name: schema.user.name }).from(schema.user).where(eq(schema.user.email, body.email)).limit(1);
    // One open request per email is enough: a repeat only refreshes the phone number.
    const [open] = await db
      .select({ id: schema.inquiries.id })
      .from(schema.inquiries)
      .where(and(eq(schema.inquiries.kind, "password_reset"), eq(schema.inquiries.email, body.email), eq(schema.inquiries.handled, false)))
      .limit(1);
    if (open) await db.update(schema.inquiries).set({ phone, createdAt: new Date() }).where(eq(schema.inquiries.id, open.id));
    else
      await db.insert(schema.inquiries).values({
        kind: "password_reset",
        email: body.email,
        phone,
        name: acct?.name ?? null,
        userId: acct?.id ?? null,
        message: "Forgot password: please send a reset link.",
      });
    return c.json({ ok: true }, 201);
  });

  /** The signed-in customer's own requests (call-backs, quotes, questions), newest first. */
  app.get("/api/me/requests", async (c) => {
    const u = c.get("user");
    if (!u) throw new HttpError(401, "Please sign in");
    const rows = await db
      .select({ id: schema.inquiries.id, message: schema.inquiries.message, phone: schema.inquiries.phone, handled: schema.inquiries.handled, createdAt: schema.inquiries.createdAt, productName: schema.products.name })
      .from(schema.inquiries)
      .leftJoin(schema.products, eq(schema.products.id, schema.inquiries.productId))
      .where(and(eq(schema.inquiries.userId, u.id), eq(schema.inquiries.kind, "request")))
      .orderBy(desc(schema.inquiries.createdAt))
      .limit(50);
    return c.json(rows);
  });

  /** The signed-in customer's own orders, newest first. */
  app.get("/api/me/orders", async (c) => {
    const u = c.get("user");
    if (!u) throw new HttpError(401, "Please sign in");
    const rows = await db.query.orders.findMany({
      where: eq(schema.orders.userId, u.id),
      orderBy: (o, { desc }) => [desc(o.createdAt)],
      limit: 50,
      with: { items: true, installments: true },
    });
    return c.json(rows.map(publicOrder));
  });

  /** Order tracking without an account: reference + the phone number used to order. */
  app.get("/api/orders/lookup", rateLimit({ windowMs: 60_000, max: 20, key: "lookup" }), async (c) => {
    const ref = (c.req.query("ref") ?? "").trim().toUpperCase();
    const phone = normalizeKenyanPhone(c.req.query("phone") ?? "");
    if (!ref || !phone) return c.json({ error: "Enter your order reference and phone number" }, 400);
    const o = await db.query.orders.findFirst({ where: and(eq(schema.orders.ref, ref), eq(schema.orders.customerPhone, phone)), with: { items: true, installments: true } });
    if (!o) return c.json({ error: "No order found with that reference and phone number" }, 404);
    return c.json(publicOrder(o));
  });

  /**
   * Call-back requests and customer requests (quotes, questions). Anyone can ask for a call back about a
   * product; a signed-in customer's request is linked to their account so they can follow it in My account.
   */
  app.post("/api/inquiries", rateLimit({ windowMs: 10 * 60_000, max: 6, key: "inquiries" }), async (c) => {
    const user = c.get("user");
    const body = z
      .object({
        productId: z.string().max(64).optional(),
        name: z.string().trim().max(80).optional(),
        phone: z.string().trim().min(9).max(20),
        message: z.string().trim().max(1000).optional(),
        website: z.string().max(0).optional(),
      })
      .parse(await c.req.json());
    const phone = normalizeKenyanPhone(body.phone);
    if (!phone) throw new HttpError(400, "Enter a valid Kenyan phone number, e.g. 0712 345 678.");
    let productId: string | null = null;
    if (body.productId) {
      const p = (await getCatalog(db)).products.find((x) => x.id === body.productId || x.uuid === body.productId);
      if (p) productId = p.uuid;
    }
    const [row] = await db
      .insert(schema.inquiries)
      .values({ productId, name: body.name || user?.name || null, phone, message: body.message || null, userId: user?.id ?? null })
      .returning({ id: schema.inquiries.id });
    if (user) await rememberPhone(user, phone);
    return c.json({ ok: true, id: row!.id }, 201);
  });

  /* ----------------------------------------------------------------- admin */
  app.route("/api/admin", adminRoutes(deps));

  /* ------------------------------------------------------------------- SEO */
  app.get("/robots.txt", (c) => {
    edgeCache(c, 3600, 86_400);
    return c.text(robotsTxt(cfg.BASE_URL));
  });
  app.get("/llms.txt", async (c) => {
    edgeCache(c, 300, 86_400);
    c.header("Content-Type", "text/markdown; charset=utf-8");
    return c.body(llmsTxt(await getCatalog(db), cfg.BASE_URL, await publishedGuides(db)));
  });
  app.get("/llms-full.txt", async (c) => {
    edgeCache(c, 300, 86_400);
    c.header("Content-Type", "text/markdown; charset=utf-8");
    return c.body(llmsFullTxt(await getCatalog(db), cfg.BASE_URL, await publishedGuides(db)));
  });
  /** IndexNow ownership key (see indexnow.ts). */
  const nowKey = indexNowKey(cfg);
  app.get(`/${nowKey}.txt`, (c) => {
    c.header("Content-Type", "text/plain; charset=utf-8");
    return c.body(nowKey);
  });
  /** Google Merchant Center product feed (add this address in Merchant Center → Products → Feeds). */
  app.get("/merchant-feed.xml", async (c) => {
    c.header("Content-Type", "application/xml; charset=utf-8");
    edgeCache(c, 3600, 86_400);
    return c.body(merchantFeed(await getCatalog(db), cfg.BASE_URL));
  });
  app.get("/sitemap.xml", async (c) => {
    const catalog = await getCatalog(db);
    const rows = await db.select({ slug: schema.products.slug, updatedAt: schema.products.updatedAt }).from(schema.products).where(eq(schema.products.isActive, true));
    const changed = new Map(rows.map((r) => [r.slug, r.updatedAt.toISOString().slice(0, 10)]));
    const guides = await publishedGuides(db);
    const used = new Set(catalog.products.map((p) => p.category));
    // A category changed when its newest product did.
    const catChanged = new Map<string, string>();
    for (const p of catalog.products) {
      const d = changed.get(p.slug);
      if (d && d > (catChanged.get(p.category) ?? "")) catChanged.set(p.category, d);
    }
    const newest = [...catChanged.values()].sort().at(-1);
    const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const image = (p: StoreProduct) => (p.image ? `<image:image><image:loc>${esc(abs(cfg.BASE_URL, p.image))}</image:loc></image:image>` : "");
    const urls = [
      `<url><loc>${cfg.BASE_URL}/</loc>${newest ? `<lastmod>${newest}</lastmod>` : ""}<changefreq>daily</changefreq></url>`,
      ...Object.keys(PAGES).map((p) => `<url><loc>${cfg.BASE_URL}/${p}</loc><changefreq>monthly</changefreq></url>`),
      ...["/delivery", ...PLACES.map((p) => `/delivery/${p.slug}`)].map((p) => `<url><loc>${cfg.BASE_URL}${p}</loc><changefreq>weekly</changefreq></url>`),
      ...catalog.categories.filter((x) => used.has(x.name)).map((x) => `<url><loc>${cfg.BASE_URL}/c/${x.slug}</loc>${catChanged.has(x.name) ? `<lastmod>${catChanged.get(x.name)}</lastmod>` : ""}<changefreq>weekly</changefreq></url>`),
      ...(guides.length ? [`<url><loc>${cfg.BASE_URL}/guides</loc><changefreq>weekly</changefreq></url>`] : []),
      ...guides.map((g) => `<url><loc>${cfg.BASE_URL}/guides/${g.slug}</loc><lastmod>${g.updated}</lastmod></url>`),
      ...catalog.products.map((p) => `<url><loc>${cfg.BASE_URL}/p/${p.slug}</loc>${changed.has(p.slug) ? `<lastmod>${changed.get(p.slug)}</lastmod>` : ""}${image(p)}</url>`),
    ];
    c.header("Content-Type", "application/xml");
    edgeCache(c, 300, 86_400);
    return c.body(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">${urls.join("")}</urlset>`);
  });

  /** What every server-rendered page (layout.html.hbs) needs: settings, contacts, footer categories, business structured data. */
  async function pageBase(page: string, pagePath: string) {
    const catalog = await getCatalog(db);
    const s = catalog.settings;
    const counts = new Map<string, number>();
    for (const p of catalog.products) counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
    const cats = catalog.categories.filter((x) => counts.get(x.name)).map((x) => ({ name: x.name, slug: x.slug, n: counts.get(x.name)! }));
    const wa = s.contact.whatsappE164 ? `https://wa.me/${s.contact.whatsappE164.replace(/^\+/, "")}` : null;
    const data = {
      page,
      path: pagePath,
      s,
      baseUrl: cfg.BASE_URL,
      host: new URL(cfg.BASE_URL).host.replace(/^www\./, ""),
      cssHref: await siteCss(),
      pwaHead: await pwaHead(),
      year: new Date().getFullYear(),
      waUrl: wa,
      waAdvice: wa && `${wa}?text=${encodeURIComponent(`Hello ${s.business.name}, I need help choosing the right machine. This is what I need it for: `)}`,
      waDiffers: !!s.contact.whatsappE164 && s.contact.whatsappE164 !== s.contact.callPhoneE164,
      cats,
      hours: hoursLines(s),
      verifyMeta: verifyMeta(s),
      hasGuides: (await publishedGuides(db)).length > 0,
      footCats: FOOTER_CATS.map((name) => cats.find((x) => x.name === name)).filter(Boolean),
    };
    return { catalog, s, cats, wa, data, siteLd: [storeLd(s, cfg.BASE_URL), websiteLd(s, cfg.BASE_URL)] };
  }

  /**
   * Information pages: /services, /terms, /privacy. Rendered on the server (readable without JavaScript and by
   * search engines and Google's sign-in review) with the shop's header, footer and styles. Contacts, location
   * and Lipa Mdogo Mdogo terms come from Admin → Site settings, so the pages never go out of date.
   */
  for (const [page, meta] of Object.entries(PAGES)) {
    app.get(`/${page}`, async (c) => {
      const { catalog, s, cats, data, siteLd } = await pageBase(page, `/${page}`);
      const i = s.installments;
      const freq = [i.allowWeekly && "weekly", i.allowMonthly && "monthly"].filter(Boolean).join(" or ");
      const n = i.enabled ? 7 : 6; // terms: sections after the optional Lipa Mdogo Mdogo one
      const html = renderPage(page, {
        ...data,
        title: meta.title,
        description: meta.description(s.business.name, `${s.location.area}, ${s.location.city}`),
        ld: ldScript(...siteLd, breadcrumbLd([["Home", `${cfg.BASE_URL}/`], [meta.title, `${cfg.BASE_URL}/${page}`]])),
        updated: LEGAL_UPDATED,
        places: PLACES,
        productCount: Math.max(10, Math.floor(catalog.products.length / 10) * 10),
        categoryCount: cats.length,
        inst: { ...i, freqText: freq || "regular" },
        sec: { delivery: n, faults: n + 1, use: n + 2, liability: n + 3, site: n + 4, changes: n + 5, contact: n + 6 },
      });
      edgeCache(c, 300, 86_400);
      return c.html(html);
    });
    app.get(`/${page}/`, (c) => c.redirect(`/${page}`, 301));
  }

  /** The shop's stylesheet address, including its "?v=" version, taken from the built index.html. */
  let cssHref: string | null = null;
  async function siteCss() {
    if (cssHref) return cssHref;
    const html = await fs.readFile(path.join(cfg.siteDir, "index.html"), "utf8").catch(() => "");
    cssHref = /href="(\/assets\/styles-[^"]+\.css(?:\?v=[a-z0-9]+)?)"/.exec(html)?.[1] ?? "/assets/styles-cA_f1dir.css";
    return cssHref;
  }

  /**
   * <head> tags that make the shop installable on phones: manifest, iPhone icon and the install card (public/pwa.js).
   * The script's address changes with its contents, so phones and Cloudflare never keep an old copy.
   */
  let pwaTags: string | null = null;
  async function pwaHead() {
    if (pwaTags) return pwaTags;
    const js = await fs.readFile(path.join(cfg.siteDir, "pwa.js")).catch(() => null);
    const v = js ? `?v=${createHash("sha256").update(js).digest("hex").slice(0, 10)}` : "";
    pwaTags = [
      `<link rel="manifest" href="/manifest.webmanifest">`,
      `<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">`,
      `<meta name="apple-mobile-web-app-title" content="Juhudi Farm">`,
      `<script src="/pwa.js${v}" defer></script>`,
    ].join("");
    return pwaTags;
  }

  /** Shown by the service worker (public/sw.js) when there is no internet. Self-contained: no other files needed. */
  app.get("/offline", async (c) => {
    c.header("X-Robots-Tag", "noindex");
    edgeCache(c, 300, 86_400);
    return c.html(render("pages/offline.html", { s: (await getCatalog(db)).settings }));
  });

  /** Card data for templates/pages/_pcard.html.hbs. */
  const card = (p: StoreProduct) => ({
    slug: p.slug, name: p.name, category: p.category, isNew: p.isNew,
    price: p.price, priced: p.price !== null,
    img: p.thumb || p.image, contain: p.image.includes("/logike/"),
  });

  /**
   * Homepage: the built shop, plus a canonical address, absolute share-preview image and the business's
   * structured data (from Admin → Site settings) in the <head>. The page body is untouched (the shop hydrates it).
   */
  app.get("/", async (c) => {
    const html = await fs.readFile(path.join(cfg.siteDir, "index.html"), "utf8").catch(() => null);
    if (!html) return c.text("Not found", 404);
    const catalog = await getCatalog(db);
    const s = catalog.settings;
    const used = new Set(catalog.products.map((p) => p.category));
    const head = [
      `<link rel="canonical" href="${cfg.BASE_URL}/">`,
      verifyMeta(s),
      `<meta property="og:url" content="${cfg.BASE_URL}/">`,
      `<meta property="og:image" content="${cfg.BASE_URL}/products/chaff-cutter.jpeg">`,
      ldScript(storeLd(s, cfg.BASE_URL, catalog.categories.filter((x) => used.has(x.name))), websiteLd(s, cfg.BASE_URL)),
      await pwaHead(),
    ].join("");
    edgeCache(c, 300, 86_400);
    return c.html(html.replace(/<meta property="og:image"[^>]*>/, "").replace("</head>", `${head}</head>`));
  });

  /**
   * Product page, rendered on the server: name, photo, price (or "Ask for price"), description, specifications
   * and related products, readable by search engines and AI assistants without JavaScript. "Order online"
   * opens the product in the shop (/?p=<slug>) to add it to the cart.
   */
  app.get("/p/:slug", async (c) => {
    const { catalog, s, wa, data, siteLd } = await pageBase("product", `/p/${c.req.param("slug")}`);
    const p = catalog.products.find((x) => x.slug === c.req.param("slug"));
    if (!p) {
      const html = await fs.readFile(path.join(cfg.siteDir, "index.html"), "utf8").catch(() => null);
      return html ? c.html(html, 404) : c.notFound();
    }
    const url = `${cfg.BASE_URL}/p/${p.slug}`;
    const catSlug = categorySlug(catalog, p.category);
    const inCat = catalog.products.filter((x) => x.category === p.category);
    const summary = productSummary(p, s);
    const img = p.image ? abs(cfg.BASE_URL, p.image) : null;
    const where = `${s.location.area}, ${s.location.city}`;
    const description =
      p.price !== null
        ? metaDescription([`${p.name} for ${kes(p.price)} at ${s.business.name}, ${where}.`, `Delivery across ${s.location.country}.`, `Call ${s.contact.callPhoneDisplay}.`, s.installments.enabled && p.price >= s.installments.minOrderKes && "Lipa Mdogo Mdogo available.", `${stockText(p)}.`])
        : metaDescription([`${p.name} in ${s.location.country}: ask ${s.business.name}, ${where}, for today's price.`, `Delivery across ${s.location.country}.`, `Call ${s.contact.callPhoneDisplay}.`, `${stockText(p)}.`]);
    const faq = productFaq(p, s, catSlug);
    const html = renderPage("product", {
      ...data,
      title: p.price !== null ? `${p.name} Price in ${s.location.country}` : `${p.name} in ${s.location.country}`,
      description,
      ogType: "product",
      ogImage: img,
      ld: ldScript(
        ...siteLd,
        productLd(p, s, cfg.BASE_URL, summary),
        breadcrumbLd([["Home", `${cfg.BASE_URL}/`], [p.category, `${cfg.BASE_URL}/c/${catSlug}`], [p.name, url]]),
        faqLd(url, faq),
      ),
      faq,
      p,
      priced: p.price !== null,
      oldPrice: p.price !== null && p.oldPrice !== null && p.oldPrice > p.price,
      stock: stockText(p),
      img: p.image || null,
      contain: p.image.includes("/logike/"),
      paras: summary.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean),
      specs: Object.entries(p.specs ?? {}),
      catSlug,
      catCount: inCat.length,
      guides: (await publishedGuides(db)).filter((g) => g.categories.includes(catSlug)).map(guideLink),
      related: inCat.filter((x) => x.slug !== p.slug).slice(0, 12).map(card),
      waOrder: wa && `${wa}?text=${encodeURIComponent(p.price !== null ? `Hello ${s.business.name}, I would like to order: ${p.name} (${url})` : `Hello ${s.business.name}, what is the price and availability of: ${p.name}? (${url})`)}`,
    });
    edgeCache(c, 60, 600);
    return c.html(html);
  });
  app.get("/p/:slug/", (c) => c.redirect(`/p/${c.req.param("slug")}`, 301));

  /** Category page: every product in the category, with buying questions answered from the live settings. */
  app.get("/c/:slug", async (c) => {
    const { catalog, s, cats, data, siteLd } = await pageBase("category", `/c/${c.req.param("slug")}`);
    const cat = findCategory(catalog, c.req.param("slug"));
    const products = cat ? catalog.products.filter((x) => x.category === cat.name) : [];
    if (!cat || !products.length) {
      const html = await fs.readFile(path.join(cfg.siteDir, "index.html"), "utf8").catch(() => null);
      return html ? c.html(html, 404) : c.notFound();
    }
    if (cat.slug !== c.req.param("slug")) return c.redirect(`/c/${cat.slug}`, 301);
    const url = `${cfg.BASE_URL}/c/${cat.slug}`;
    const i = s.installments;
    const guides = (await publishedGuides(db)).filter((g) => g.categories.includes(cat.slug));
    const faq = categoryFaq(cat, products, s, guides);
    const prices = products.filter((x) => x.price !== null).map((x) => x.price!);
    const html = renderPage("category", {
      ...data,
      title: `${cat.name} for Sale in ${s.location.country}: Prices in ${s.location.city}`,
      description: `${products.length} ${cat.name.toLowerCase()}${prices.length ? ` from ${kes(Math.min(...prices))}` : ""} at ${s.business.name}, ${s.location.area}, ${s.location.city}. Delivery across ${s.location.country}${i.enabled ? ", Lipa Mdogo Mdogo available" : ""}. Call ${s.contact.callPhoneDisplay}.`,
      ogImage: products.find((x) => x.image)?.image ? abs(cfg.BASE_URL, products.find((x) => x.image)!.image) : null,
      ld: ldScript(
        ...siteLd,
        {
          "@type": "CollectionPage",
          "@id": `${url}#page`,
          name: cat.name,
          url,
          isPartOf: { "@id": `${cfg.BASE_URL}/#website` },
          mainEntity: { "@type": "ItemList", numberOfItems: products.length, itemListElement: products.map((p, n) => ({ "@type": "ListItem", position: n + 1, url: `${cfg.BASE_URL}/p/${p.slug}`, name: p.name })) },
        },
        breadcrumbLd([["Home", `${cfg.BASE_URL}/`], [cat.name, url]]),
        faqLd(url, faq),
      ),
      cat,
      count: products.length,
      faq,
      guides: guides.map(guideLink),
      products: products.map(card),
      others: cats.filter((x) => x.name !== cat.name),
    });
    edgeCache(c, 300, 86_400);
    return c.html(html);
  });
  app.get("/c/:slug/", (c) => c.redirect(`/c/${c.req.param("slug")}`, 301));

  /** Delivery areas: every county on one page, and a page for the showroom's town and each major city (src/lib/places.ts). */
  app.get("/delivery", async (c) => {
    const { s, wa, data, siteLd } = await pageBase("delivery", "/delivery");
    const url = `${cfg.BASE_URL}/delivery`;
    const faq = deliveryFaq(s, null, null);
    edgeCache(c, 300, 86_400);
    return c.html(
      renderPage("delivery", {
        ...data,
        title: `Farm Machinery Delivery Across ${s.location.country}`,
        description: metaDescription([`${s.business.name} delivers tractors, chaff cutters, pumps, generators and more to all 47 counties in ${s.location.country}.`, `Call ${s.contact.callPhoneDisplay}.`]),
        ld: ldScript(...siteLd, breadcrumbLd([["Home", `${cfg.BASE_URL}/`], ["Delivery areas", url]]), faqLd(url, faq)),
        places: PLACES,
        regions: REGIONS.map((r) => ({ name: r.name, list: r.counties.join(", ") })),
        faq,
        waAsk: wa && `${wa}?text=${encodeURIComponent(`Hello ${s.business.name}, how much is delivery? Machine: … County and nearest town: …`)}`,
      }),
    );
  });
  app.get("/delivery/", (c) => c.redirect("/delivery", 301));

  app.get("/delivery/:slug", async (c) => {
    const place = PLACES.find((x) => x.slug === c.req.param("slug"));
    if (!place) {
      const html = await fs.readFile(path.join(cfg.siteDir, "index.html"), "utf8").catch(() => null);
      return html ? c.html(html, 404) : c.notFound();
    }
    const { catalog, s, wa, data, siteLd } = await pageBase("place", `/delivery/${place.slug}`);
    const url = `${cfg.BASE_URL}/delivery/${place.slug}`;
    // Suggested categories that have products, with today's lowest price; then two or three machines from each.
    const needs = place.needs.flatMap((n) => {
      const cat = catalog.categories.find((x) => x.slug === n.slug);
      const items = cat ? catalog.products.filter((p) => p.category === cat.name) : [];
      if (!cat || !items.length) return [];
      const prices = items.filter((p) => p.price !== null).map((p) => p.price!);
      return [{ ...n, name: cat.name, items, from: prices.length ? Math.min(...prices) : null }];
    });
    const per = Math.ceil(8 / Math.max(1, needs.length));
    const products = needs.flatMap((n) => [...n.items].sort((a, b) => Number(b.isFeatured) - Number(a.isFeatured) || Number(b.price !== null) - Number(a.price !== null)).slice(0, per));
    const priced = needs.find((n) => n.from !== null);
    const faq = deliveryFaq(s, place, priced ? { name: priced.name, slug: priced.slug, from: priced.from! } : null);
    const guides = (await publishedGuides(db)).filter((g) => g.categories.some((x) => needs.some((n) => n.slug === x)));
    const html = renderPage("place", {
      ...data,
      title: place.title,
      description: place.showroom
        ? metaDescription([`Visit the ${s.business.name} showroom in ${s.location.area}, ${s.location.city}: tractors, chaff cutters, pumps, generators and more.`, `Call ${s.contact.callPhoneDisplay}.`])
        : metaDescription([`Buy ${needs.slice(0, 3).map((n) => n.name.toLowerCase()).join(", ")} and more in ${place.name}, delivered from our ${s.location.area} showroom.`, `Call ${s.contact.callPhoneDisplay}.`, s.installments.enabled && "Lipa Mdogo Mdogo available."]),
      ld: ldScript(
        ...siteLd,
        place.showroom
          ? { "@type": "WebPage", "@id": `${url}#page`, name: place.heading, url, about: { "@id": `${cfg.BASE_URL}/#store` }, isPartOf: { "@id": `${cfg.BASE_URL}/#website` } }
          : { "@type": "Service", "@id": `${url}#service`, name: place.heading, serviceType: "Farm machinery sales and delivery", url, provider: { "@id": `${cfg.BASE_URL}/#store` }, areaServed: { "@type": "City", name: place.name, containedInPlace: { "@type": "Country", name: s.location.country } } },
        breadcrumbLd([["Home", `${cfg.BASE_URL}/`], ["Delivery areas", `${cfg.BASE_URL}/delivery`], [place.name, url]]),
        faqLd(url, faq),
      ),
      place,
      needs,
      nearby: `${place.nearby.slice(0, -1).join(", ")} and ${place.nearby.at(-1)}`,
      products: products.map(card),
      guides: guides.map(guideLink),
      faq,
      waAsk: wa && `${wa}?text=${encodeURIComponent(place.showroom ? `Hello ${s.business.name}, I would like to visit the showroom to see: ` : `Hello ${s.business.name}, how much is delivery to ${place.name}? Machine: `)}`,
    });
    edgeCache(c, 300, 86_400);
    return c.html(html);
  });
  app.get("/delivery/:slug/", (c) => c.redirect(`/delivery/${c.req.param("slug")}`, 301));

  /** Buying guides: articles that answer farmers' questions before they buy, each with matching products. */
  app.get("/guides", async (c) => {
    const { s, data, siteLd } = await pageBase("guides", "/guides");
    const guides = await publishedGuides(db);
    if (!guides.length) return c.redirect("/", 302);
    const url = `${cfg.BASE_URL}/guides`;
    const html = renderPage("guides", {
      ...data,
      title: "Buying guides for farm machinery",
      description: `Plain advice from ${s.business.name} on choosing chaff cutters, water pumps, generators, posho mills and more for your farm or business in ${s.location.country}.`,
      ld: ldScript(
        ...siteLd,
        {
          "@type": "CollectionPage",
          "@id": `${url}#page`,
          name: "Buying guides",
          url,
          isPartOf: { "@id": `${cfg.BASE_URL}/#website` },
          mainEntity: { "@type": "ItemList", itemListElement: guides.map((g, n) => ({ "@type": "ListItem", position: n + 1, url: `${url}/${g.slug}`, name: g.title })) },
        },
        breadcrumbLd([["Home", `${cfg.BASE_URL}/`], ["Buying guides", url]]),
      ),
      guides: guides.map(guideLink),
    });
    edgeCache(c, 300, 86_400);
    return c.html(html);
  });
  app.get("/guides/", (c) => c.redirect("/guides", 301));

  app.get("/guides/:slug", async (c) => {
    const slug = c.req.param("slug");
    const { catalog, s, cats, wa, data, siteLd } = await pageBase("guide", `/guides/${slug}`);
    const guides = await publishedGuides(db);
    const g = guides.find((x) => x.slug === slug);
    if (!g) {
      const html = await fs.readFile(path.join(cfg.siteDir, "index.html"), "utf8").catch(() => null);
      return html ? c.html(html, 404) : c.notFound();
    }
    const url = `${cfg.BASE_URL}/guides/${g.slug}`;
    const { html: body, headings } = renderMarkdown(g.body);
    const gcats = g.categories.map((slug) => cats.find((x) => x.slug === slug)).filter((x): x is (typeof cats)[number] => !!x);
    // Machines for this job: featured and priced ones first, from the guide's categories.
    const pool = catalog.products.filter((p) => gcats.some((x) => x.name === p.category));
    const picks = [...pool].sort((a, b) => Number(b.isFeatured) - Number(a.isFeatured) || Number(b.price !== null) - Number(a.price !== null)).slice(0, 8);
    const img = picks.find((p) => p.image)?.image;
    const html = renderPage("guide", {
      ...data,
      title: g.title,
      description: g.description,
      ogType: "article",
      ogImage: img ? abs(cfg.BASE_URL, img) : null,
      ld: ldScript(
        ...siteLd,
        {
          "@type": "Article",
          "@id": `${url}#article`,
          headline: g.title.slice(0, 110),
          description: g.description,
          url,
          mainEntityOfPage: url,
          dateModified: g.updated,
          inLanguage: "en-KE",
          ...(img ? { image: abs(cfg.BASE_URL, img) } : {}),
          author: { "@id": `${cfg.BASE_URL}/#store` },
          publisher: { "@id": `${cfg.BASE_URL}/#store` },
          ...(gcats.length ? { about: gcats.map((x) => ({ "@type": "Thing", name: x.name, url: `${cfg.BASE_URL}/c/${x.slug}` })) } : {}),
        },
        breadcrumbLd([["Home", `${cfg.BASE_URL}/`], ["Buying guides", `${cfg.BASE_URL}/guides`], [g.title, url]]),
      ),
      g: guideLink(g),
      body,
      toc: headings.length >= 3 ? headings : [],
      gcats,
      products: picks.map(card),
      others: guides.filter((x) => x.slug !== g.slug).map(guideLink),
      waAsk: wa && `${wa}?text=${encodeURIComponent(`Hello ${s.business.name}, I read your guide "${g.title}" and I need advice. This is what I need: `)}`,
    });
    edgeCache(c, 300, 86_400);
    return c.html(html);
  });
  app.get("/guides/:slug/", (c) => c.redirect(`/guides/${c.req.param("slug")}`, 301));

  /* ---------------------------------------------------------------- static */
  /** The customer's private invoice link, sent by staff on WhatsApp. No sign-in: the key in the link is the proof. */
  app.get("/i/:ref/:key", rateLimit({ windowMs: 60_000, max: 60, key: "invoice" }), async (c) => {
    c.header("Cache-Control", "private, no-store");
    c.header("X-Robots-Tag", "noindex, nofollow");
    const o = await orderForInvoiceLink(db, cfg, c.req.param("ref") ?? "", c.req.param("key") ?? "");
    if (!o) return c.text("This invoice link is not valid. Please ask us for a new one.", 404);
    if (o.status === "cancelled") return c.text(`Order ${o.ref} was cancelled. Please do not pay for it. Contact us if you have a question.`, 410);
    return c.html(renderInvoice(o, await getSettings(db), cfg));
  });

  app.get("/uploads/*", staticDir(cfg.uploadDir, "/uploads", { immutable: true }));
  app.get("/admin", (c) => c.redirect("/admin/"));
  app.get("/admin/*", staticDir(cfg.adminDir, "/admin", { spa: true, hashedAssets: true }));
  app.get("*", staticDir(cfg.siteDir, "", {}));

  return app;
}

/** What templates need to link to a guide. */
const guideLink = (g: Guide) => ({
  slug: g.slug,
  title: g.title,
  description: g.description,
  updated: new Date(`${g.updated}T00:00:00+03:00`).toLocaleDateString("en-KE", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Nairobi" }),
  updatedIso: g.updated,
});

/** Same "Shop" links as the shop's own footer (storefront JFooter). */
const FOOTER_CATS = ["Tractors", "Chaff Cutters", "Water Pumps", "Generators", "Solar & Power", "Engines & Motors", "Dairy Equipment", "Irrigation"];

/** When the terms and privacy policy last changed (shown on the pages). Update it with any change to their wording. */
const LEGAL_UPDATED = "4 December 2026";

const PAGES: Record<string, { title: string; description: (biz: string, place: string) => string }> = {
  services: {
    title: "Our services",
    description: (biz, place) => `What ${biz} does for you: farm machinery and equipment, advice before you buy, a showroom in ${place}, Lipa Mdogo Mdogo, and delivery or pickup.`,
  },
  terms: {
    title: "Terms of service",
    description: (biz) => `Terms for buying from ${biz}: orders, prices, payment, Lipa Mdogo Mdogo, delivery, faults and returns.`,
  },
  privacy: {
    title: "Privacy policy",
    description: (biz) => `How ${biz} collects, uses and protects your personal information, and your rights under Kenya's Data Protection Act, 2019.`,
  },
};

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type OrderWithItems = schema.Order & { items: schema.OrderItem[]; installments?: schema.OrderInstallment[] };
function publicOrder(o: OrderWithItems) {
  return {
    ref: o.ref,
    status: o.status,
    statusLabel: STATUS_LABEL[o.status],
    channel: o.source === "whatsapp" ? "whatsapp" : "app",
    createdAt: o.createdAt,
    fulfilment: o.fulfilment,
    subtotalKes: o.subtotalKes,
    deliveryFeeKes: o.deliveryFeeKes,
    totalKes: o.totalKes,
    paymentPlan: o.paymentPlan,
    plan: o.paymentPlan === "installments" && o.installments?.length ? summarise(o.installments) : null,
    items: o.items.map((i) => ({ name: i.productName, qty: i.qty, unitPriceKes: i.unitPriceKes, lineTotalKes: i.lineTotalKes })),
  };
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
  ".ico": "image/x-icon", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml", ".webmanifest": "application/manifest+json",
};

/**
 * Lets Vercel's CDN serve a response for `cdnSeconds` (then, with `staleSeconds`, serve the old copy while it
 * fetches a fresh one) while browsers re-check every time. Only for responses that are the same for everyone.
 */
function edgeCache(c: Context, cdnSeconds: number, staleSeconds = 0) {
  c.header("Cache-Control", "public, max-age=0, must-revalidate");
  c.header("Vercel-CDN-Cache-Control", `max-age=${cdnSeconds}${staleSeconds ? `, stale-while-revalidate=${staleSeconds}` : ""}`);
}

/** Serves files from `root`. `spa`: unknown paths fall back to index.html. `hashedAssets`: files in assets/ have content hashes in their names (Vite). */
function staticDir(root: string, prefix: string, opts: { spa?: boolean; immutable?: boolean; hashedAssets?: boolean }) {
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
    if (ext === ".html") {
      // Built files: the edge keeps them until the next deploy (Vercel clears its CDN cache on every deploy);
      // browsers still check for a newer version on every visit.
      edgeCache(c, 31_536_000);
    } else if (opts.immutable || (opts.hashedAssets && /^\/assets\//.test(rel))) {
      c.header("Cache-Control", "public, max-age=31536000, immutable");
      c.header("Vercel-CDN-Cache-Control", "max-age=31536000");
    } else if (rel === "/sw.js") c.header("Cache-Control", "no-cache, no-store, must-revalidate"); // updates must reach phones at once
    else c.header("Cache-Control", "public, max-age=86400");
    return c.body(new Uint8Array(data));
  };
}

