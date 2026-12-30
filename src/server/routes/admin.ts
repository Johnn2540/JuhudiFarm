/**
 * Admin API (/api/admin/*). Staff: orders, products, categories, inquiries, dashboard.
 * Admin only: users, settings, audit log.
 * Every write is validated with zod and recorded in the audit log.
 */
import { Hono, type Context } from "hono";
import { and, asc, count, desc, eq, gte, ilike, inArray, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import * as schema from "../../db/schema.ts";
import { parseCsv, toCsv } from "../../lib/csv.ts";
import { normalizeKenyanPhone } from "../../lib/phone.ts";
import { PLACES } from "../../lib/places.ts";
import { formatSpecs, parseSpecs } from "../../lib/specs.ts";
import { settingSchemas, type SettingKey } from "../../lib/settings.ts";
import { uniqueSlug, slugify } from "../../lib/slug.ts";
import { parseWhatsAppOrder } from "../../lib/whatsapp-order.ts";
import type { AppUser, Role } from "../auth.ts";
import { changeEmail, checkPassword, createResetLink, createStaffUser, setPassword } from "../auth.ts";
import { rateLimit } from "../rate-limit.ts";
import type { Deps, Env } from "../app.ts";
import { HttpError } from "../app.ts";
import { audit } from "../services/audit.ts";
import { getCatalog, invalidateCatalog } from "../services/catalog.ts";
import { submitIndexNow } from "../indexnow.ts";
import { KENYA_COUNTIES, PlaceOrderInput, PlanUpdate, STATUS_LABEL, StaffOrderExtras, TRANSITIONS, changeStatus, customerUpdateText, deleteOrder, getOrderDetail, openOrdersForPhone, placeOrder, recordPayment, setDeliveryFee, updateItemPrices, updatePlan } from "../services/orders.ts";
import { renderInvoice, whatsappInvoiceText } from "../services/invoice.ts";
import { getSettings, putSetting } from "../services/settings.ts";
import { getGuides, publishedGuides, saveGuides, todayKe } from "../services/guides.ts";
import { GuideSchema } from "../../lib/guides.ts";
import { renderMarkdown } from "../markdown.ts";
import { dueInstallments, eatDate, summarise } from "../services/installments.ts";
import { removeProductImage, storeProductImage } from "../storage.ts";

const STAFF: Role[] = ["staff", "admin"];
const ADMIN: Role[] = ["admin"];

function need(c: Context<Env>, roles: Role[]): AppUser {
  const u = c.get("user");
  if (!u) throw new HttpError(401, "Please sign in");
  if (u.banned || !roles.includes(u.role)) throw new HttpError(403, "You don't have permission to do this");
  return u;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The ":id" of an order URL; anything that isn't a uuid can't be an order. */
const orderIdParam = (c: Context) => {
  const id = c.req.param("id") ?? "";
  if (!UUID_RE.test(id)) throw new HttpError(404, "Order not found");
  return id;
};

const page = (c: Context) => {
  const p = Math.max(1, Number(c.req.query("page") ?? 1) || 1);
  const size = Math.min(100, Math.max(1, Number(c.req.query("pageSize") ?? 25) || 25));
  return { limit: size, offset: (p - 1) * size, page: p, pageSize: size };
};

const ProductFields = {
  name: z.string().trim().min(2).max(160),
  slug: z.string().trim().max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and dashes").optional(),
  sku: z.string().trim().max(60).nullable().optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  categoryId: z.number().int().positive(),
  priceKes: z.number().int().min(0).max(100_000_000).nullable(),
  compareAtPriceKes: z.number().int().min(0).max(100_000_000).nullable().optional(),
  hidePrice: z.boolean(),
  stockStatus: z.enum(["in_stock", "low", "out", "on_request"]),
  stockQty: z.number().int().min(0).nullable().optional(),
  isNew: z.boolean(),
  isFeatured: z.boolean(),
  isActive: z.boolean(),
  specs: z.record(z.string().max(60), z.string().max(200)),
};
/** New product: anything left out gets its default. */
const ProductInput = z.object({
  ...ProductFields,
  hidePrice: ProductFields.hidePrice.default(false),
  stockStatus: ProductFields.stockStatus.default("on_request"),
  isNew: ProductFields.isNew.default(false),
  isFeatured: ProductFields.isFeatured.default(false),
  isActive: ProductFields.isActive.default(true),
  specs: ProductFields.specs.default({}),
});
/** Update: only the fields sent are changed (no defaults, so a quick price edit can't reset other fields). */
const ProductPatch = z.object(ProductFields).partial();

const CategoryInput = z.object({
  name: z.string().trim().min(2).max(60),
  slug: z.string().trim().max(60).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
  icon: z.string().trim().max(8).nullable().optional(),
  imageUrl: z.string().trim().max(500).nullable().optional(),
  sortOrder: z.number().int().min(0).max(100_000).optional(),
  isActive: z.boolean().optional(),
});

const uniqueViolation = (e: unknown, constraint: string) => String((e as { cause?: { message?: string } }).cause?.message ?? e).includes(constraint);

export function adminRoutes(deps: Deps) {
  const { db, auth, storage, cfg } = deps;
  /** Tell search engines a page changed (live site only; never fails the request). */
  const tellSearchEngines = (...paths: string[]) => submitIndexNow(cfg, paths.map((x) => `${cfg.BASE_URL}${x}`));
  const r = new Hono<Env>();

  /* ------------------------------------------------------------ dashboard */
  r.get("/me", (c) => c.json({ user: need(c, STAFF) }));

  /* ------------------------------------------------- my account (any staff) */
  /** The signed-in staff member's own details, and how they sign in. */
  r.get("/account", async (c) => {
    const u = need(c, STAFF);
    const [row] = await db.select({ name: schema.user.name, email: schema.user.email, phone: schema.user.phone, role: schema.user.role }).from(schema.user).where(eq(schema.user.id, u.id));
    const methods = (await db.select({ p: schema.account.providerId }).from(schema.account).where(eq(schema.account.userId, u.id))).map((m) => m.p);
    return c.json({ ...row!, hasPassword: methods.includes("credential"), google: methods.includes("google") });
  });

  /** Confirms the current password before a change to how this account signs in (email or password). */
  async function confirmPassword(userId: string, password: string | undefined) {
    const ok = await checkPassword(auth, userId, password ?? "");
    if (ok === null) throw new HttpError(400, "Your account signs in with Google only. Ask another admin to set a password for you first.");
    if (!ok) throw new HttpError(400, "Your current password is not right.");
  }

  // Wrong current passwords count towards a per-visitor limit (no guessing from a signed-in browser).
  r.use("/account", rateLimit({ windowMs: 10 * 60_000, max: 30, key: "account" }));
  r.use("/account/*", rateLimit({ windowMs: 10 * 60_000, max: 30, key: "account" }));

  /** Name, phone and sign-in email. A new email needs the current password. */
  r.patch("/account", async (c) => {
    const u = need(c, STAFF);
    const body = z
      .object({
        name: z.string().trim().min(2, "Name is too short").max(80),
        phone: z.string().trim().max(20).nullable(),
        email: z.string().trim().email("Enter a valid email address").max(200),
        currentPassword: z.string().max(200).optional(),
      })
      .parse(await c.req.json());
    const phone = body.phone ? normalizeKenyanPhone(body.phone) : null;
    if (body.phone && !phone) throw new HttpError(400, "Enter a valid Kenyan mobile number, e.g. 0712 345 678");
    const [cur] = await db.select({ email: schema.user.email }).from(schema.user).where(eq(schema.user.id, u.id));
    const email = body.email.toLowerCase();
    const emailChanged = email !== cur!.email.toLowerCase();
    if (emailChanged) {
      await confirmPassword(u.id, body.currentPassword);
      await changeEmail(db, u.id, email).catch((e: Error) => {
        throw new HttpError(409, e.message);
      });
    }
    const [row] = await db
      .update(schema.user)
      .set({ name: body.name, phone, updatedAt: new Date() })
      .where(eq(schema.user.id, u.id))
      .returning({ id: schema.user.id, name: schema.user.name, email: schema.user.email, phone: schema.user.phone, role: schema.user.role });
    await audit(db, u.id, "account.update", "user", u.id, { name: body.name, phone, ...(emailChanged ? { email: { from: cur!.email, to: email } } : {}) });
    return c.json(row);
  });

  /** New password (current one required). Signs the account out on every other device. */
  r.post("/account/password", async (c) => {
    const u = need(c, STAFF);
    const { currentPassword, newPassword } = z
      .object({ currentPassword: z.string().max(200), newPassword: z.string().min(10, "Use at least 10 characters").max(128) })
      .parse(await c.req.json());
    await confirmPassword(u.id, currentPassword);
    if (newPassword === currentPassword) throw new HttpError(400, "Choose a password different from the current one.");
    await setPassword(auth, u.id, newPassword);
    const s = await auth.api.getSession({ headers: c.req.raw.headers });
    await db.delete(schema.session).where(and(eq(schema.session.userId, u.id), s ? ne(schema.session.id, s.session.id) : undefined));
    await audit(db, u.id, "account.password", "user", u.id);
    return c.json({ ok: true });
  });

  r.get("/stats", async (c) => {
    need(c, STAFF);
    const now = new Date();
    const eatMidnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - 3 * 3600_000 + (now.getUTCHours() >= 21 ? 86400_000 : 0));
    const weekAgo = new Date(now.getTime() - 7 * 86400_000);
    const monthAgo = new Date(now.getTime() - 30 * 86400_000);
    const byStatus = await db.select({ status: schema.orders.status, n: count() }).from(schema.orders).groupBy(schema.orders.status);
    const revenue = async (since: Date) =>
      (
        await db
          .select({ n: sql<number>`coalesce(sum(${schema.orders.totalKes}),0)::int` })
          .from(schema.orders)
          .where(and(inArray(schema.orders.status, ["paid", "dispatched", "ready_for_pickup", "completed"]), gte(schema.orders.createdAt, since)))
      )[0]!.n;
    const [today] = await db.select({ n: count() }).from(schema.orders).where(gte(schema.orders.createdAt, eatMidnight));
    const top = await db
      .select({ name: schema.orderItems.productName, qty: sql<number>`sum(${schema.orderItems.qty})::int`, revenue: sql<number>`sum(${schema.orderItems.lineTotalKes})::int` })
      .from(schema.orderItems)
      .innerJoin(schema.orders, eq(schema.orders.id, schema.orderItems.orderId))
      .where(and(gte(schema.orders.createdAt, monthAgo), ne(schema.orders.status, "cancelled")))
      .groupBy(schema.orderItems.productName)
      .orderBy(desc(sql`sum(${schema.orderItems.qty})`))
      .limit(5);
    const [inq] = await db.select({ n: count() }).from(schema.inquiries).where(eq(schema.inquiries.handled, false));
    const [prod] = await db.select({ n: count() }).from(schema.products).where(eq(schema.products.isActive, true));
    const recent = await db.select().from(schema.orders).orderBy(desc(schema.orders.createdAt)).limit(8);
    const todayIso = eatDate();
    const inWeek = eatDate(new Date(Date.now() + 7 * 86400_000));
    const upcoming = await dueInstallments(db, todayIso, inWeek);
    const overdue = await dueInstallments(db, null, eatDate(new Date(Date.now() - 86400_000)));
    const due = (r: (typeof upcoming)[number]) => r.i.amountKes - r.i.paidKes;
    const instRow = (r: (typeof upcoming)[number]) => ({ orderId: r.orderId, ref: r.ref, customerName: r.customerName, customerPhone: r.customerPhone, dueDate: r.i.dueDate, dueKes: due(r) });
    return c.json({
      ordersByStatus: Object.fromEntries(byStatus.map((s) => [s.status, s.n])),
      ordersToday: today!.n,
      revenueWeekKes: await revenue(weekAgo),
      revenueMonthKes: await revenue(monthAgo),
      topProducts: top,
      openInquiries: inq!.n,
      activeProducts: prod!.n,
      recentOrders: recent,
      installments: {
        dueThisWeekKes: upcoming.reduce((s, r) => s + due(r), 0),
        overdueKes: overdue.reduce((s, r) => s + due(r), 0),
        overdueCount: overdue.length,
        list: [...overdue.map((r) => ({ ...instRow(r), overdue: true })), ...upcoming.map((r) => ({ ...instRow(r), overdue: false }))].slice(0, 12),
      },
      integrations: { sms: false, email: false, mpesa: false, storage: cfg.STORAGE },
    });
  });

  /* --------------------------------------------------------------- orders */
  r.get("/orders", async (c) => {
    need(c, STAFF);
    const { limit, offset, page: p, pageSize } = page(c);
    const status = c.req.query("status");
    const q = c.req.query("q")?.trim();
    const conds = [];
    if (status && status in TRANSITIONS) conds.push(eq(schema.orders.status, status as keyof typeof TRANSITIONS));
    if (q) {
      const phone = normalizeKenyanPhone(q);
      conds.push(or(ilike(schema.orders.ref, `%${q}%`), ilike(schema.orders.customerName, `%${q}%`), phone ? eq(schema.orders.customerPhone, phone) : ilike(schema.orders.customerPhone, `%${q}%`)));
    }
    const source = c.req.query("source");
    const known = schema.orderSource.enumValues.find((v) => v === source);
    if (known) conds.push(eq(schema.orders.source, known));
    const where = conds.length ? and(...conds) : undefined;
    const rows = await db
      .select({ o: schema.orders, customerEmail: schema.user.email })
      .from(schema.orders)
      .leftJoin(schema.user, eq(schema.user.id, schema.orders.userId))
      .where(where)
      .orderBy(desc(schema.orders.createdAt))
      .limit(limit)
      .offset(offset);
    const [total] = await db.select({ n: count() }).from(schema.orders).where(where);
    return c.json({ rows: rows.map((r) => ({ ...r.o, customerEmail: r.customerEmail })), total: total!.n, page: p, pageSize });
  });

  /** Everything the "New order" form needs. */
  r.get("/order-form", async (c) => {
    need(c, STAFF);
    const products = await db
      .select({ id: schema.products.id, name: schema.products.name, priceKes: schema.products.priceKes })
      .from(schema.products)
      .where(eq(schema.products.isActive, true))
      .orderBy(asc(schema.products.name));
    return c.json({ products, counties: KENYA_COUNTIES, installments: (await getSettings(db)).installments });
  });

  /** Staff enter an order received on WhatsApp, by phone or at the showroom. */
  r.post("/orders", async (c) => {
    const u = need(c, STAFF);
    const body = await c.req.json();
    const input = PlaceOrderInput.parse(body);
    const extras = StaffOrderExtras.parse(body);
    const { order } = await placeOrder(db, input, null, (await getSettings(db)).installments, { ...extras, actorId: u.id, canSetPrices: ADMIN.includes(u.role) });
    await audit(db, u.id, "order.create", "order", order.id, { ref: order.ref, source: order.source, totalKes: order.totalKes });
    return c.json(order, 201);
  });

  /** Open orders from a phone number: shown while staff type, so an order is not entered twice. */
  r.get("/orders/open", async (c) => {
    need(c, STAFF);
    const phone = normalizeKenyanPhone(c.req.query("phone") ?? "");
    return c.json(phone ? await openOrdersForPhone(db, phone) : []);
  });

  /** Reads a pasted WhatsApp order message for the "New order" form. Saves nothing. */
  r.post("/orders/parse", async (c) => {
    need(c, STAFF);
    const { text } = z.object({ text: z.string().trim().min(1, "Paste the message first").max(20_000) }).parse(await c.req.json());
    const m = parseWhatsAppOrder(text);
    const [existing] = m.ref ? await db.select({ id: schema.orders.id, ref: schema.orders.ref }).from(schema.orders).where(eq(schema.orders.ref, m.ref)) : [];
    if (!m.items.length && !existing) throw new HttpError(400, "No order found in this text. Paste the whole message sent from the shop, or fill in the form below.");
    const norm = (t: string) => t.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
    const products = await db.select({ id: schema.products.id, name: schema.products.name, priceKes: schema.products.priceKes }).from(schema.products).where(eq(schema.products.isActive, true));
    const items = m.items.map((i) => {
      let found = products.filter((p) => norm(p.name) === norm(i.name));
      if (found.length > 1) found = found.filter((p) => p.priceKes === i.unitPriceKes);
      // The shop's price is used, never the message's: customers can edit the text before sending it.
      const p = found.length === 1 ? found[0]! : null;
      return { name: i.name, qty: i.qty, productId: p?.id ?? null, priceKes: p?.priceKes ?? null, messagePriceKes: i.unitPriceKes };
    });
    const county = KENYA_COUNTIES.find((x) => norm(x) === norm(m.county)) ?? "";
    return c.json({ ...m, county, items, existing: existing ?? null });
  });

  r.get("/orders/:id", async (c) => {
    need(c, STAFF);
    const o = await getOrderDetail(db, c.req.param("id"));
    if (!o) throw new HttpError(404, "Order not found");
    const s = await getSettings(db);
    const account = o.userId ? await db.query.user.findFirst({ where: eq(schema.user.id, o.userId), columns: { email: true, name: true } }) : null;
    return c.json({
      ...o,
      customerEmail: account?.email ?? null,
      allowedTransitions: TRANSITIONS[o.status],
      statusLabels: STATUS_LABEL,
      plan: o.installments.length ? summarise(o.installments) : null,
      mpesaEnabled: false,
      /** Ready-made WhatsApp message to the customer about the order's current status (templates/whatsapp/status/). */
      whatsappUpdate: customerUpdateText(o, { businessName: s.business.name, callPhone: s.contact.callPhoneDisplay, location: `${s.location.area}, ${s.location.city}` }),
      /** WhatsApp message with the customer's private invoice link (templates/whatsapp/invoice.hbs). */
      whatsappInvoice: whatsappInvoiceText(o, s, cfg),
    });
  });

  /** Printable invoice / receipt (templates/print/invoice.html.hbs). */
  r.get("/orders/:id/invoice", async (c) => {
    need(c, STAFF);
    const o = await getOrderDetail(db, c.req.param("id"));
    if (!o) throw new HttpError(404, "Order not found");
    return c.html(renderInvoice(o, await getSettings(db), cfg));
  });

  r.post("/orders/:id/status", async (c) => {
    const u = need(c, STAFF);
    const body = z.object({ to: z.enum(schema.orderStatus.enumValues), note: z.string().trim().max(500).optional() }).parse(await c.req.json());
    const { before, order } = await changeStatus(db, c.req.param("id"), body.to, u.id, body.note);
    await audit(db, u.id, "order.status", "order", order.id, { from: before.status, to: body.to, note: body.note });
    return c.json(order);
  });

  r.post("/orders/:id/delivery-fee", async (c) => {
    const u = need(c, STAFF);
    const { feeKes } = z.object({ feeKes: z.number().int().min(0) }).parse(await c.req.json());
    const o = await setDeliveryFee(db, c.req.param("id"), feeKes);
    await audit(db, u.id, "order.delivery_fee", "order", o.id, { feeKes });
    return c.json(o);
  });

  /** Admin: change the agreed unit price of one or more lines. */
  r.post("/orders/:id/prices", async (c) => {
    const u = need(c, ADMIN);
    const body = z.object({ items: z.array(z.object({ itemId: z.number().int().positive(), unitPriceKes: z.number().int().min(0).max(100_000_000) })).min(1).max(50) }).parse(await c.req.json());
    const { order, changes } = await updateItemPrices(db, orderIdParam(c), body.items, u.id);
    if (changes.length) await audit(db, u.id, "order.prices", "order", order.id, { changes, totalKes: order.totalKes });
    return c.json({ ok: true, changed: changes.length });
  });

  /** Admin: set the agreed payment plan (pay in full, or a deposit in shillings + number of payments). */
  r.post("/orders/:id/plan", async (c) => {
    const u = need(c, ADMIN);
    const body = PlanUpdate.parse(await c.req.json());
    const o = await updatePlan(db, orderIdParam(c), body, u.id);
    await audit(db, u.id, "order.plan", "order", o.id, body);
    return c.json({ ok: true });
  });

  /** Admin: delete an order for good. The caller must repeat the order number (?confirm=REF) as a safety check. */
  r.delete("/orders/:id", async (c) => {
    const u = need(c, ADMIN);
    const id = orderIdParam(c);
    const [o] = await db.select({ ref: schema.orders.ref }).from(schema.orders).where(eq(schema.orders.id, id));
    if (!o) throw new HttpError(404, "Order not found");
    if ((c.req.query("confirm") ?? "").trim().toUpperCase() !== o.ref.toUpperCase()) throw new HttpError(400, "Type the order number to confirm deleting it");
    const removed = await deleteOrder(db, id);
    await audit(db, u.id, "order.delete", "order", id, removed);
    return c.json({ ok: true, ref: removed.ref });
  });

  r.post("/orders/:id/payments", async (c) => {
    const u = need(c, STAFF);
    const body = z.object({ method: z.enum(["mpesa", "bank", "cash"]), amountKes: z.number().int().positive(), reference: z.string().trim().max(60).optional() }).parse(await c.req.json());
    const settled = await recordPayment(db, c.req.param("id"), body, u.id);
    await audit(db, u.id, "order.payment", "order", c.req.param("id"), body);
    return c.json({ ok: true, markedPaid: settled });
  });

  /* ------------------------------------------------------------- products */
  r.get("/products", async (c) => {
    need(c, STAFF);
    const { limit, offset, page: p, pageSize } = page(c);
    const q = c.req.query("q")?.trim();
    const cat = Number(c.req.query("category") ?? 0);
    const active = c.req.query("active");
    const conds = [];
    if (q) conds.push(or(ilike(schema.products.name, `%${q}%`), ilike(schema.products.slug, `%${q}%`), ilike(schema.products.sku, `%${q}%`)));
    if (cat) conds.push(eq(schema.products.categoryId, cat));
    if (active === "true" || active === "false") conds.push(eq(schema.products.isActive, active === "true"));
    const where = conds.length ? and(...conds) : undefined;
    const rows = await db.query.products.findMany({
      where,
      orderBy: [asc(schema.products.name)],
      limit,
      offset,
      with: { category: { columns: { name: true } }, images: { orderBy: (i, { asc: a }) => [a(i.sortOrder), a(i.id)], limit: 1 } },
      columns: { search: false },
    });
    const [total] = await db.select({ n: count() }).from(schema.products).where(where);
    return c.json({ rows, total: total!.n, page: p, pageSize });
  });

  r.get("/products/export.csv", async (c) => {
    need(c, STAFF);
    const rows = await db.query.products.findMany({ orderBy: [asc(schema.products.name)], with: { category: { columns: { name: true } } }, columns: { search: false } });
    const csv = toCsv([
      ["slug", "name", "category", "price_kes", "hide_price", "stock_status", "is_active", "is_new", "is_featured", "sku", "description", "specs"],
      ...rows.map((p) => [p.slug, p.name, p.category.name, p.priceKes, p.hidePrice, p.stockStatus, p.isActive, p.isNew, p.isFeatured, p.sku, p.description, formatSpecs(p.specs)]),
    ]);
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="juhudi-products-${new Date().toISOString().slice(0, 10)}.csv"`);
    return c.body(csv);
  });

  /**
   * Bulk update/create from CSV (same columns as the export). Rows with an existing slug are updated;
   * rows with an empty slug are created. An empty description or specs cell leaves the saved one alone. Invalid rows are reported and skipped.
   */
  r.post("/products/import", async (c) => {
    const u = need(c, STAFF);
    const text = await c.req.text();
    const rows = parseCsv(text);
    if (rows.length < 2) throw new HttpError(400, "The CSV file has no data rows");
    const header = rows[0]!.map((h) => h.trim().toLowerCase());
    const col = (name: string) => header.indexOf(name);
    if (col("name") < 0 && col("slug") < 0) throw new HttpError(400, 'The CSV needs at least a "slug" or "name" column');
    const cats = await db.select().from(schema.categories);
    const catByName = new Map(cats.map((ct) => [ct.name.toLowerCase(), ct.id]));
    const existing = await db.select({ id: schema.products.id, slug: schema.products.slug, specs: schema.products.specs }).from(schema.products);
    const savedSpecs = new Map(existing.map((p) => [p.slug, formatSpecs(p.specs).trim()]));
    const bySlug = new Map(existing.map((p) => [p.slug, p.id]));
    const taken = new Set(existing.map((p) => p.slug));
    const bool = (v: string | undefined) => (v === undefined || v.trim() === "" ? undefined : /^(true|yes|1)$/i.test(v.trim()));
    const errors: { line: number; message: string }[] = [];
    let updated = 0,
      created = 0;
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i]!;
      const get = (n: string) => (col(n) >= 0 ? row[col(n)]?.trim() : undefined);
      try {
        const priceRaw = get("price_kes");
        const price = priceRaw === undefined ? undefined : priceRaw === "" ? null : Number(priceRaw.replace(/[,\s]/g, ""));
        if (price !== undefined && price !== null && (!Number.isInteger(price) || price < 0)) throw new Error(`invalid price "${priceRaw}"`);
        const stock = get("stock_status");
        if (stock && !["in_stock", "low", "out", "on_request"].includes(stock)) throw new Error(`invalid stock_status "${stock}"`);
        const catName = get("category");
        const categoryId = catName ? catByName.get(catName.toLowerCase()) : undefined;
        if (catName && !categoryId) throw new Error(`unknown category "${catName}"`);
        const description = get("description");
        if (description && description.length > 5000) throw new Error("description is longer than 5000 characters");
        const specs = get("specs");
        const patch = {
          ...(get("name") ? { name: get("name")! } : {}),
          ...(categoryId ? { categoryId } : {}),
          ...(price !== undefined ? { priceKes: price } : {}),
          ...(bool(get("hide_price")) !== undefined ? { hidePrice: bool(get("hide_price"))! } : {}),
          ...(stock ? { stockStatus: stock as "in_stock" } : {}),
          ...(bool(get("is_active")) !== undefined ? { isActive: bool(get("is_active"))! } : {}),
          ...(bool(get("is_new")) !== undefined ? { isNew: bool(get("is_new"))! } : {}),
          ...(bool(get("is_featured")) !== undefined ? { isFeatured: bool(get("is_featured"))! } : {}),
          ...(get("sku") !== undefined ? { sku: get("sku") || null } : {}),
          ...(description ? { description } : {}),
          ...(specs && specs.replace(/\r\n/g, "\n") !== savedSpecs.get(get("slug") ?? "") ? { specs: parseSpecs(specs) } : {}),
        };
        const slug = get("slug");
        if (slug) {
          const id = bySlug.get(slug);
          if (!id) throw new Error(`no product with slug "${slug}" (leave slug empty to create a new product)`);
          if (Object.keys(patch).length) await db.update(schema.products).set(patch).where(eq(schema.products.id, id));
          updated++;
        } else {
          if (!patch.name || !categoryId) throw new Error("new products need a name and category");
          await db.insert(schema.products).values({ ...patch, name: patch.name, categoryId, slug: uniqueSlug(patch.name, taken), priceKes: patch.priceKes ?? null });
          created++;
        }
      } catch (e) {
        errors.push({ line: i + 1, message: (e as Error).message });
      }
    }
    invalidateCatalog();
    await audit(db, u.id, "product.import", "product", null, { updated, created, errors: errors.length });
    return c.json({ updated, created, errors });
  });

  r.get("/products/:id", async (c) => {
    need(c, STAFF);
    const p = await db.query.products.findFirst({
      where: eq(schema.products.id, c.req.param("id")),
      with: { images: { orderBy: (i, { asc: a }) => [a(i.sortOrder), a(i.id)] }, category: true },
      columns: { search: false },
    });
    if (!p) throw new HttpError(404, "Product not found");
    return c.json(p);
  });

  r.post("/products", async (c) => {
    const u = need(c, STAFF);
    const body = ProductInput.parse(await c.req.json());
    const taken = new Set((await db.select({ slug: schema.products.slug }).from(schema.products)).map((x) => x.slug));
    const slug = body.slug ? (taken.has(body.slug) ? null : body.slug) : uniqueSlug(body.name, taken);
    if (!slug) throw new HttpError(409, "That web address (slug) is already used by another product");
    try {
      const [p] = await db.insert(schema.products).values({ ...body, slug, sku: body.sku || null }).returning({ id: schema.products.id, slug: schema.products.slug });
      invalidateCatalog();
      await audit(db, u.id, "product.create", "product", p!.id, body);
      await tellSearchEngines(`/p/${p!.slug}`);
      return c.json(p, 201);
    } catch (e) {
      if (uniqueViolation(e, "products_sku_uq")) throw new HttpError(409, "Another product already uses this SKU");
      throw e;
    }
  });

  r.patch("/products/:id", async (c) => {
    const u = need(c, STAFF);
    const body = ProductPatch.parse(await c.req.json());
    if (!Object.keys(body).length) throw new HttpError(400, "Nothing to save");
    const id = c.req.param("id");
    try {
      const [p] = await db
        .update(schema.products)
        .set({ ...body, ...(body.sku !== undefined ? { sku: body.sku || null } : {}) })
        .where(eq(schema.products.id, id))
        .returning({ id: schema.products.id, slug: schema.products.slug });
      if (!p) throw new HttpError(404, "Product not found");
      invalidateCatalog();
      await audit(db, u.id, "product.update", "product", id, body);
      await tellSearchEngines(`/p/${p.slug}`);
      return c.json(p);
    } catch (e) {
      if (uniqueViolation(e, "products_slug_uq")) throw new HttpError(409, "That web address (slug) is already used by another product");
      if (uniqueViolation(e, "products_sku_uq")) throw new HttpError(409, "Another product already uses this SKU");
      throw e;
    }
  });

  /** "Delete" archives the product so past orders keep their history. */
  r.delete("/products/:id", async (c) => {
    const u = need(c, STAFF);
    const [p] = await db.update(schema.products).set({ isActive: false, isFeatured: false }).where(eq(schema.products.id, c.req.param("id"))).returning({ id: schema.products.id, slug: schema.products.slug });
    if (!p) throw new HttpError(404, "Product not found");
    invalidateCatalog();
    await audit(db, u.id, "product.archive", "product", p.id);
    await tellSearchEngines(`/p/${p.slug}`);
    return c.json({ ok: true });
  });

  r.post("/products/:id/images", async (c) => {
    const u = need(c, STAFF);
    const id = c.req.param("id");
    const [p] = await db.select({ id: schema.products.id, slug: schema.products.slug, name: schema.products.name }).from(schema.products).where(eq(schema.products.id, id));
    if (!p) throw new HttpError(404, "Product not found");
    const form = await c.req.formData();
    const files = form.getAll("file").filter((f): f is File => typeof f !== "string");
    if (!files.length) throw new HttpError(400, 'Attach one or more images in the "file" field');
    if (files.length > 10) throw new HttpError(400, "Upload at most 10 images at a time");
    const [{ max } = { max: -1 }] = await db.select({ max: sql<number>`coalesce(max(${schema.productImages.sortOrder}), -1)::int` }).from(schema.productImages).where(eq(schema.productImages.productId, id));
    const added = [];
    let order = max;
    for (const f of files) {
      const stored = await storeProductImage(storage, Buffer.from(await f.arrayBuffer()), p.slug);
      const [img] = await db.insert(schema.productImages).values({ productId: id, ...stored, alt: p.name, sortOrder: ++order }).returning();
      added.push(img);
    }
    invalidateCatalog();
    await audit(db, u.id, "product.images_add", "product", id, { count: added.length });
    return c.json(added, 201);
  });

  r.post("/products/:id/images/:imageId/primary", async (c) => {
    const u = need(c, STAFF);
    const id = c.req.param("id");
    const imageId = Number(c.req.param("imageId"));
    const imgs = await db.select().from(schema.productImages).where(eq(schema.productImages.productId, id)).orderBy(asc(schema.productImages.sortOrder), asc(schema.productImages.id));
    if (!imgs.some((i) => i.id === imageId)) throw new HttpError(404, "Image not found");
    const ordered = [imgs.find((i) => i.id === imageId)!, ...imgs.filter((i) => i.id !== imageId)];
    await db.transaction(async (tx) => {
      for (const [i, img] of ordered.entries()) await tx.update(schema.productImages).set({ sortOrder: i }).where(eq(schema.productImages.id, img.id));
    });
    invalidateCatalog();
    await audit(db, u.id, "product.image_primary", "product", id, { imageId });
    return c.json({ ok: true });
  });

  r.delete("/products/:id/images/:imageId", async (c) => {
    const u = need(c, STAFF);
    const [img] = await db
      .delete(schema.productImages)
      .where(and(eq(schema.productImages.id, Number(c.req.param("imageId"))), eq(schema.productImages.productId, c.req.param("id"))))
      .returning();
    if (!img) throw new HttpError(404, "Image not found");
    if (img.storageKey) await removeProductImage(storage, img.storageKey).catch((e) => console.error("[storage] remove failed", e));
    invalidateCatalog();
    await audit(db, u.id, "product.image_delete", "product", img.productId, { url: img.url });
    return c.json({ ok: true });
  });

  /* ----------------------------------------------------------- categories */
  r.get("/categories", async (c) => {
    need(c, STAFF);
    const rows = await db
      .select({ c: schema.categories, products: sql<number>`(select count(*)::int from products p where p.category_id = categories.id)` })
      .from(schema.categories)
      .orderBy(asc(schema.categories.sortOrder), asc(schema.categories.name));
    return c.json(rows.map((x) => ({ ...x.c, productCount: x.products })));
  });

  r.post("/categories", async (c) => {
    const u = need(c, STAFF);
    const body = CategoryInput.parse(await c.req.json());
    try {
      const [ct] = await db.insert(schema.categories).values({ ...body, slug: body.slug ?? slugify(body.name) }).returning();
      invalidateCatalog();
      await audit(db, u.id, "category.create", "category", ct!.id, body);
      return c.json(ct, 201);
    } catch (e) {
      if (uniqueViolation(e, "categories_")) throw new HttpError(409, "A category with this name or web address already exists");
      throw e;
    }
  });

  r.patch("/categories/:id", async (c) => {
    const u = need(c, STAFF);
    const body = CategoryInput.partial().parse(await c.req.json());
    try {
      const [ct] = await db.update(schema.categories).set(body).where(eq(schema.categories.id, Number(c.req.param("id")))).returning();
      if (!ct) throw new HttpError(404, "Category not found");
      invalidateCatalog();
      await audit(db, u.id, "category.update", "category", ct.id, body);
      return c.json(ct);
    } catch (e) {
      if (uniqueViolation(e, "categories_")) throw new HttpError(409, "A category with this name or web address already exists");
      throw e;
    }
  });

  r.delete("/categories/:id", async (c) => {
    const u = need(c, STAFF);
    const id = Number(c.req.param("id"));
    const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(schema.products).where(eq(schema.products.categoryId, id));
    if (n > 0) throw new HttpError(409, `This category has ${n} products. Move or archive them first, or hide the category instead.`);
    const [ct] = await db.delete(schema.categories).where(eq(schema.categories.id, id)).returning();
    if (!ct) throw new HttpError(404, "Category not found");
    invalidateCatalog();
    await audit(db, u.id, "category.delete", "category", id, { name: ct.name });
    return c.json({ ok: true });
  });

  /* ------------------------------------------------------------ inquiries */
  r.get("/inquiries", async (c) => {
    need(c, STAFF);
    const { limit, offset, page: p, pageSize } = page(c);
    const handled = c.req.query("handled");
    const where = handled === "true" || handled === "false" ? eq(schema.inquiries.handled, handled === "true") : undefined;
    const rows = await db
      .select({ i: schema.inquiries, productName: schema.products.name, customerEmail: schema.user.email, accountPhone: schema.user.phone })
      .from(schema.inquiries)
      .leftJoin(schema.products, eq(schema.products.id, schema.inquiries.productId))
      .leftJoin(schema.user, eq(schema.user.id, schema.inquiries.userId))
      .where(where)
      .orderBy(desc(schema.inquiries.createdAt))
      .limit(limit)
      .offset(offset);
    const [total] = await db.select({ n: count() }).from(schema.inquiries).where(where);
    return c.json({
      rows: rows.map((x) => ({ ...x.i, productName: x.productName, customerEmail: x.customerEmail, accountPhone: x.accountPhone })),
      total: total!.n,
      page: p,
      pageSize,
    });
  });

  r.patch("/inquiries/:id", async (c) => {
    const u = need(c, STAFF);
    const { handled } = z.object({ handled: z.boolean() }).parse(await c.req.json());
    const [row] = await db
      .update(schema.inquiries)
      .set({ handled, handledBy: handled ? u.id : null })
      .where(eq(schema.inquiries.id, Number(c.req.param("id"))))
      .returning();
    if (!row) throw new HttpError(404, "Inquiry not found");
    await audit(db, u.id, "inquiry.update", "inquiry", row.id, { handled });
    return c.json(row);
  });

  /* ---------------------------------------------------------------- users */
  r.get("/users", async (c) => {
    need(c, ADMIN);
    const { limit, offset, page: p, pageSize } = page(c);
    const role = c.req.query("role");
    const q = c.req.query("q")?.trim();
    const conds = [];
    if (role === "customer" || role === "staff" || role === "admin") conds.push(eq(schema.user.role, role));
    if (q) {
      const ph = normalizeKenyanPhone(q);
      conds.push(or(ilike(schema.user.name, `%${q}%`), ilike(schema.user.email, `%${q}%`), ph ? eq(schema.user.phone, ph) : undefined));
    }
    const where = conds.length ? and(...conds) : undefined;
    const rows = await db
      .select({
        id: schema.user.id,
        name: schema.user.name,
        email: schema.user.email,
        role: schema.user.role,
        phone: schema.user.phone,
        banned: schema.user.banned,
        createdAt: schema.user.createdAt,
        orders: sql<number>`(select count(*)::int from orders o where o.user_id = "user".id)`,
        /** How they sign in: "credential" (email + password) and/or "google". */
        methods: sql<string[]>`coalesce((select array_agg(distinct a.provider_id order by a.provider_id) from account a where a.user_id = "user".id), '{}')`,
      })
      .from(schema.user)
      .where(where)
      .orderBy(desc(schema.user.createdAt))
      .limit(limit)
      .offset(offset);
    const [total] = await db.select({ n: count() }).from(schema.user).where(where);
    return c.json({ rows, total: total!.n, page: p, pageSize });
  });

  r.post("/users", async (c) => {
    const u = need(c, ADMIN);
    const body = z
      .object({ name: z.string().trim().min(2).max(80), email: z.string().trim().email(), password: z.string().min(10).max(200), role: z.enum(["staff", "admin"]) })
      .parse(await c.req.json());
    try {
      const created = await createStaffUser(auth, body);
      await audit(db, u.id, "user.create", "user", created.id, { email: body.email, role: body.role });
      return c.json({ id: created.id, email: body.email.toLowerCase(), role: body.role }, 201);
    } catch (e) {
      throw new HttpError(409, (e as Error).message);
    }
  });

  r.patch("/users/:id", async (c) => {
    const u = need(c, ADMIN);
    const id = c.req.param("id");
    const body = z
      .object({
        name: z.string().trim().min(2).max(80).optional(),
        email: z.string().trim().email("Enter a valid email address").max(200).optional(),
        phone: z.string().trim().max(20).nullable().optional(),
        role: z.enum(["customer", "staff", "admin"]).optional(),
        banned: z.boolean().optional(),
        banReason: z.string().trim().max(200).nullable().optional(),
      })
      .parse(await c.req.json());
    if (body.phone) {
      const ph = normalizeKenyanPhone(body.phone);
      if (!ph) throw new HttpError(400, "Enter a valid Kenyan mobile number, e.g. 0712 345 678");
      body.phone = ph;
    } else if (body.phone === "") body.phone = null;
    if (id === u.id && (body.role !== undefined || body.banned)) throw new HttpError(400, "You can't change your own role or block yourself");
    const { email, ...rest } = body;
    // Your own sign-in email changes in My account, where your password is checked.
    if (email !== undefined && id === u.id) throw new HttpError(400, "Change your own email in My account.");
    if (email !== undefined)
      await changeEmail(db, id, email).catch((e: Error) => {
        throw new HttpError(e.message === "User not found" ? 404 : 409, e.message);
      });
    const [row] = Object.keys(rest).length
      ? await db.update(schema.user).set({ ...rest, updatedAt: new Date() }).where(eq(schema.user.id, id)).returning({ id: schema.user.id, role: schema.user.role, banned: schema.user.banned })
      : await db.select({ id: schema.user.id, role: schema.user.role, banned: schema.user.banned }).from(schema.user).where(eq(schema.user.id, id));
    if (!row) throw new HttpError(404, "User not found");
    if (body.banned) await db.delete(schema.session).where(eq(schema.session.userId, id)); // sign them out everywhere
    await audit(db, u.id, "user.update", "user", id, body);
    return c.json(row);
  });

  r.post("/users/:id/password", async (c) => {
    const u = need(c, ADMIN);
    const { password } = z.object({ password: z.string().min(10).max(200) }).parse(await c.req.json());
    await setPassword(auth, c.req.param("id"), password).catch((e: Error) => {
      throw new HttpError(e.message === "User not found" ? 404 : 400, e.message);
    });
    await db.delete(schema.session).where(eq(schema.session.userId, c.req.param("id")));
    await audit(db, u.id, "user.password_reset", "user", c.req.param("id"));
    return c.json({ ok: true });
  });

  /**
   * One-time password reset link (24 hours) for staff to send on WhatsApp. Pass the request id to mark that
   * "forgot password" request as handled. Older links for the same user stop working.
   */
  r.post("/users/:id/reset-link", async (c) => {
    const u = need(c, ADMIN);
    const id = c.req.param("id");
    const { inquiryId } = z.object({ inquiryId: z.number().int().positive().optional() }).parse(await c.req.json().catch(() => ({})));
    const link = await createResetLink(auth, db, cfg.BASE_URL, id).catch((e: Error) => {
      throw new HttpError(e.message === "User not found" ? 404 : 400, e.message);
    });
    const [who] = await db.select({ name: schema.user.name, phone: schema.user.phone }).from(schema.user).where(eq(schema.user.id, id));
    if (inquiryId)
      await db
        .update(schema.inquiries)
        .set({ handled: true, handledBy: u.id })
        .where(and(eq(schema.inquiries.id, inquiryId), eq(schema.inquiries.userId, id), eq(schema.inquiries.kind, "password_reset")));
    await audit(db, u.id, "user.reset_link", "user", id, { inquiryId: inquiryId ?? null });
    const s = await getSettings(db);
    const hours = Math.round((link.expiresAt.getTime() - Date.now()) / 3600_000);
    const text = `Hello ${who!.name.split(" ")[0]}, this is ${s.business.name}. Use this link to choose a new password for your shop account (it works once, for ${hours} hours): ${link.url}

If you didn't ask for this, ignore this message.`;
    return c.json({ url: link.url, expiresAt: link.expiresAt, name: who!.name, phone: who!.phone, whatsappText: text });
  });

  /* -------------------------------------------------------- buying guides */
  const GuideInput = GuideSchema.omit({ updated: true });

  r.get("/guides", async (c) => {
    need(c, STAFF);
    return c.json(await getGuides(db));
  });

  /** Create or replace the guide at :slug (the body's slug may differ: that renames it). New guides go first. */
  r.put("/guides/:slug", async (c) => {
    const u = need(c, STAFF);
    const at = c.req.param("slug");
    const g = { ...GuideInput.parse(await c.req.json()), updated: todayKe() };
    const list = [...(await getGuides(db))];
    const i = list.findIndex((x) => x.slug === at);
    if (g.slug !== at && list.some((x) => x.slug === g.slug)) throw new HttpError(409, "Another guide already uses that web address");
    if (i >= 0) list[i] = g;
    else list.unshift(g);
    await saveGuides(db, list, u.id);
    await audit(db, u.id, i >= 0 ? "guide.update" : "guide.create", "guide", g.slug, { title: g.title, published: g.published, ...(g.slug !== at && i >= 0 ? { renamedFrom: at } : {}) });
    await tellSearchEngines(`/guides/${g.slug}`, "/guides", ...(g.slug !== at ? [`/guides/${at}`] : []));
    return c.json(g, i >= 0 ? 200 : 201);
  });

  r.delete("/guides/:slug", async (c) => {
    const u = need(c, STAFF);
    const list = await getGuides(db);
    const g = list.find((x) => x.slug === c.req.param("slug"));
    if (!g) throw new HttpError(404, "Guide not found");
    await saveGuides(db, list.filter((x) => x !== g), u.id);
    await audit(db, u.id, "guide.delete", "guide", g.slug, { title: g.title });
    await tellSearchEngines(`/guides/${g.slug}`, "/guides");
    return c.json({ ok: true });
  });

  /**
   * Search engines (IndexNow): tell Bing and others about every page of the shop at once, e.g. after a big
   * price update or when first setting up. Saving a product or guide already tells them about that page.
   */
  r.post("/seo/indexnow", async (c) => {
    const u = need(c, ADMIN);
    const catalog = await getCatalog(db);
    const used = new Set(catalog.products.map((p) => p.category));
    const guides = await publishedGuides(db);
    const paths = [
      "/", "/services", "/terms", "/privacy", "/llms.txt", "/delivery", ...PLACES.map((p) => `/delivery/${p.slug}`),
      ...catalog.categories.filter((x) => used.has(x.name)).map((x) => `/c/${x.slug}`),
      ...(guides.length ? ["/guides", ...guides.map((g) => `/guides/${g.slug}`)] : []),
      ...catalog.products.map((p) => `/p/${p.slug}`),
    ];
    const result = await submitIndexNow(cfg, paths.map((x) => `${cfg.BASE_URL}${x}`));
    await audit(db, u.id, "seo.indexnow", "site", "all", result);
    return c.json(result);
  });

  /** The guide text as it will look on the website (for the editor's preview). */
  r.post("/guides/preview", async (c) => {
    need(c, STAFF);
    const { body } = z.object({ body: z.string().max(30_000) }).parse(await c.req.json());
    return c.json({ html: renderMarkdown(body).html });
  });

  /* ------------------------------------------------------------- settings */
  r.get("/settings", async (c) => {
    need(c, STAFF);
    return c.json(await getSettings(db));
  });

  r.put("/settings/:key", async (c) => {
    const u = need(c, ADMIN);
    const key = c.req.param("key") as SettingKey;
    if (!(key in settingSchemas)) throw new HttpError(404, "Unknown setting");
    const value = await putSetting(db, key, await c.req.json(), u.id);
    invalidateCatalog();
    await audit(db, u.id, "settings.update", "settings", key, value);
    return c.json(value);
  });

  /* ---------------------------------------------------------- audit & log */
  r.get("/audit", async (c) => {
    need(c, ADMIN);
    const { limit, offset, page: p, pageSize } = page(c);
    const rows = await db
      .select({ a: schema.auditLog, actor: schema.user.name })
      .from(schema.auditLog)
      .leftJoin(schema.user, eq(schema.user.id, schema.auditLog.actorId))
      .orderBy(desc(schema.auditLog.at))
      .limit(limit)
      .offset(offset);
    const [total] = await db.select({ n: count() }).from(schema.auditLog);
    return c.json({ rows: rows.map((x) => ({ ...x.a, actor: x.actor })), total: total!.n, page: p, pageSize });
  });

  return r;
}
