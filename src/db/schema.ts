/**
 * Juhudi Farm database schema (PostgreSQL on Neon, managed with Drizzle ORM).
 *
 * Conventions
 * - Money is stored as whole Kenyan shillings in integer columns (`*_kes`). Never floats.
 * - `price_kes` NULL means "price on request".
 * - Timestamps are `timestamptz`; `updated_at` is refreshed by Drizzle on every update.
 * - Products and categories are archived (`is_active = false`), never hard-deleted, so
 *   historic orders keep their references. Order lines also snapshot name + price.
 * - The `user` / `session` / `account` / `verification` tables follow Better Auth's
 *   schema (with the admin plugin's `role` / `banned` fields) so auth plugs in later.
 */
import { relations, sql } from "drizzle-orm";
import {
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const tsvector = customType<{ data: string }>({
  dataType() {
    return "tsvector";
  },
});

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/* ------------------------------------------------------------------ enums */

export const stockStatus = pgEnum("stock_status", ["in_stock", "low", "out", "on_request"]);
export const orderStatus = pgEnum("order_status", [
  "new",
  "confirmed",
  "awaiting_payment",
  "paid",
  "dispatched",
  "ready_for_pickup",
  "completed",
  "cancelled",
]);
export const fulfilment = pgEnum("fulfilment", ["delivery", "pickup"]);
export const orderSource = pgEnum("order_source", ["web", "phone", "walk_in", "whatsapp"]);
/** "full": pay the whole amount. "installments": Lipa Mdogo Mdogo (deposit + scheduled payments). */
export const paymentPlan = pgEnum("payment_plan", ["full", "installments"]);
export const planFrequency = pgEnum("plan_frequency", ["weekly", "monthly"]);
export const paymentMethod = pgEnum("payment_method", ["mpesa", "bank", "cash"]);
export const paymentStatus = pgEnum("payment_status", ["pending", "succeeded", "failed", "refunded"]);
export const userRole = pgEnum("user_role", ["customer", "staff", "admin"]);

/* ---------------------------------------------------------------- catalog */

export const categories = pgTable(
  "categories",
  {
    id: serial("id").primaryKey(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    icon: text("icon"),
    imageUrl: text("image_url"),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("categories_slug_uq").on(t.slug), uniqueIndex("categories_name_uq").on(t.name)],
);

export const products = pgTable(
  "products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Id used by the original static site (e.g. "j-chaff", "l-11137875"); keeps old links/carts mappable. */
    legacyId: text("legacy_id"),
    slug: text("slug").notNull(),
    sku: text("sku"),
    name: text("name").notNull(),
    description: text("description"),
    categoryId: integer("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    /** NULL = "price on request". */
    priceKes: integer("price_kes"),
    compareAtPriceKes: integer("compare_at_price_kes"),
    stockStatus: stockStatus("stock_status").notNull().default("on_request"),
    stockQty: integer("stock_qty"),
    isNew: boolean("is_new").notNull().default(false),
    isFeatured: boolean("is_featured").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    /** Free-form specifications, e.g. {"engine": "18 HP", "fuel": "diesel"}. */
    specs: jsonb("specs").$type<Record<string, string>>().notNull().default({}),
    search: tsvector("search").generatedAlwaysAs(
      sql`to_tsvector('english', coalesce(name, '') || ' ' || coalesce(sku, '') || ' ' || coalesce(description, ''))`,
    ),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("products_slug_uq").on(t.slug),
    uniqueIndex("products_legacy_id_uq").on(t.legacyId),
    uniqueIndex("products_sku_uq").on(t.sku),
    index("products_category_active_idx").on(t.categoryId, t.isActive),
    index("products_search_idx").using("gin", t.search),
    index("products_name_trgm_idx").using("gin", sql`${t.name} gin_trgm_ops`),
    check("products_price_nonneg", sql`${t.priceKes} IS NULL OR ${t.priceKes} >= 0`),
    check("products_compare_nonneg", sql`${t.compareAtPriceKes} IS NULL OR ${t.compareAtPriceKes} >= 0`),
    check("products_stock_qty_nonneg", sql`${t.stockQty} IS NULL OR ${t.stockQty} >= 0`),
  ],
);

export const productImages = pgTable(
  "product_images",
  {
    id: serial("id").primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    /** Smaller (320px) version for product cards; falls back to url. */
    thumbUrl: text("thumb_url"),
    /** Object-storage key (Cloudflare R2 / Cloudinary). NULL while images are still served from /products/. */
    storageKey: text("storage_key"),
    alt: text("alt"),
    width: integer("width"),
    height: integer("height"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("product_images_product_idx").on(t.productId, t.sortOrder)],
);

/* --------------------------------------------------------- users / auth */
/* Shapes follow Better Auth (+ admin plugin). Table names are singular on purpose. */

export const user = pgTable(
  "user",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    /** Better Auth phone-number plugin fields (customer OTP login). */
    phoneNumber: text("phone_number"),
    phoneNumberVerified: boolean("phone_number_verified").notNull().default(false),
    role: userRole("role").notNull().default("customer"),
    banned: boolean("banned").notNull().default(false),
    banReason: text("ban_reason"),
    banExpires: timestamp("ban_expires", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("user_email_uq").on(t.email), uniqueIndex("user_phone_number_uq").on(t.phoneNumber)],
);

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    impersonatedBy: text("impersonated_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("session_token_uq").on(t.token), index("session_user_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    /** Password hash for email+password logins (hashed by Better Auth). */
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("account_user_idx").on(t.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

/* ----------------------------------------------------------------- orders */

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Customer-facing reference, e.g. "JUH-261202-AB12". */
    ref: text("ref").notNull(),
    status: orderStatus("status").notNull().default("new"),
    source: orderSource("source").notNull().default("web"),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    customerName: text("customer_name").notNull(),
    customerPhone: text("customer_phone").notNull(),
    fulfilment: fulfilment("fulfilment").notNull(),
    county: text("county"),
    town: text("town"),
    notes: text("notes"),
    subtotalKes: integer("subtotal_kes").notNull(),
    /** NULL until staff confirm the delivery cost. */
    deliveryFeeKes: integer("delivery_fee_kes"),
    totalKes: integer("total_kes").notNull(),
    paymentPlan: paymentPlan("payment_plan").notNull().default("full"),
    /**
     * Lipa Mdogo Mdogo: deposit percentage chosen, how often and how many payments after the deposit.
     * With payment_plan "full", a deposit percentage means: deposit first, balance on delivery/pickup.
     */
    planDepositPercent: integer("plan_deposit_percent"),
    planFrequency: planFrequency("plan_frequency"),
    planCount: integer("plan_count"),
    /** Unguessable key of the customer's invoice link (/i/<token>). Change it to disable a link that was shared. */
    invoiceToken: uuid("invoice_token").notNull().defaultRandom(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("orders_ref_uq").on(t.ref),
    uniqueIndex("orders_invoice_token_uq").on(t.invoiceToken),
    index("orders_status_created_idx").on(t.status, t.createdAt.desc()),
    index("orders_phone_idx").on(t.customerPhone),
    index("orders_user_idx").on(t.userId),
    check("orders_amounts_nonneg", sql`${t.subtotalKes} >= 0 AND ${t.totalKes} >= 0 AND (${t.deliveryFeeKes} IS NULL OR ${t.deliveryFeeKes} >= 0)`),
    check("orders_delivery_needs_town", sql`${t.fulfilment} = 'pickup' OR ${t.town} IS NOT NULL`),
    check("orders_plan_complete", sql`${t.paymentPlan} = 'full' OR (${t.planDepositPercent} IS NOT NULL AND ${t.planFrequency} IS NOT NULL AND ${t.planCount} IS NOT NULL)`),
  ],
);

/** Lipa Mdogo Mdogo schedule: seq 0 is the deposit, then one row per scheduled payment. */
export const orderInstallments = pgTable(
  "order_installments",
  {
    id: serial("id").primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    amountKes: integer("amount_kes").notNull(),
    /** Filled automatically from the order's successful payments (oldest instalment first). */
    paidKes: integer("paid_kes").notNull().default(0),
    remindedAt: timestamp("reminded_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("order_installments_order_seq_uq").on(t.orderId, t.seq),
    index("order_installments_due_idx").on(t.dueDate),
    check("order_installments_amounts", sql`${t.amountKes} > 0 AND ${t.paidKes} >= 0 AND ${t.paidKes} <= ${t.amountKes}`),
  ],
);

export const orderItems = pgTable(
  "order_items",
  {
    id: serial("id").primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
    /** Snapshots: what the customer saw when ordering, even if the product changes later. */
    productName: text("product_name").notNull(),
    unitPriceKes: integer("unit_price_kes").notNull(),
    qty: integer("qty").notNull(),
    lineTotalKes: integer("line_total_kes").notNull(),
  },
  (t) => [
    index("order_items_order_idx").on(t.orderId),
    index("order_items_product_idx").on(t.productId),
    check("order_items_qty_pos", sql`${t.qty} > 0 AND ${t.qty} <= 1000`),
    check("order_items_amounts", sql`${t.unitPriceKes} >= 0 AND ${t.lineTotalKes} = ${t.unitPriceKes} * ${t.qty}`),
  ],
);

export const orderStatusHistory = pgTable(
  "order_status_history",
  {
    id: serial("id").primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    fromStatus: orderStatus("from_status"),
    toStatus: orderStatus("to_status").notNull(),
    changedBy: text("changed_by").references(() => user.id, { onDelete: "set null" }),
    note: text("note"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("order_status_history_order_idx").on(t.orderId, t.at)],
);

export const payments = pgTable(
  "payments",
  {
    id: serial("id").primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    method: paymentMethod("method").notNull(),
    status: paymentStatus("status").notNull().default("pending"),
    amountKes: integer("amount_kes").notNull(),
    /** M-Pesa receipt number (e.g. "SL21ABC123"), bank reference, etc. */
    reference: text("reference"),
    /** Provider request id, e.g. M-Pesa STK CheckoutRequestID, used to match callbacks. */
    providerRef: text("provider_ref"),
    /** Phone the payment was requested from (M-Pesa). */
    payerPhone: text("payer_phone"),
    recordedBy: text("recorded_by").references(() => user.id, { onDelete: "set null" }),
    /** Raw provider payload (e.g. Daraja STK callback) for reconciliation. */
    raw: jsonb("raw"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("payments_order_idx").on(t.orderId),
    uniqueIndex("payments_method_reference_uq").on(t.method, t.reference),
    uniqueIndex("payments_provider_ref_uq").on(t.providerRef),
    check("payments_amount_pos", sql`${t.amountKes} > 0`),
  ],
);

/* ------------------------------------------------------------ engagement */

export const inquiries = pgTable(
  "inquiries",
  {
    id: serial("id").primaryKey(),
    productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
    name: text("name"),
    phone: text("phone").notNull(),
    message: text("message"),
    handled: boolean("handled").notNull().default(false),
    handledBy: text("handled_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("inquiries_handled_created_idx").on(t.handled, t.createdAt.desc())],
);

export const wishlists = pgTable(
  "wishlists",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.productId] })],
);

/* ------------------------------------------------------- site management */

/** Admin-editable site content: contacts, location, hero text, featured product, etc. */
export const siteSettings = pgTable("site_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
  updatedAt: updatedAt(),
});

export const auditLog = pgTable(
  "audit_log",
  {
    id: serial("id").primaryKey(),
    actorId: text("actor_id").references(() => user.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    entity: text("entity").notNull(),
    entityId: text("entity_id"),
    diff: jsonb("diff"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_log_entity_idx").on(t.entity, t.entityId), index("audit_log_at_idx").on(t.at.desc())],
);

/* -------------------------------------------------------------- relations */

export const categoriesRelations = relations(categories, ({ many }) => ({ products: many(products) }));
export const productsRelations = relations(products, ({ one, many }) => ({
  category: one(categories, { fields: [products.categoryId], references: [categories.id] }),
  images: many(productImages),
}));
export const productImagesRelations = relations(productImages, ({ one }) => ({
  product: one(products, { fields: [productImages.productId], references: [products.id] }),
}));
export const ordersRelations = relations(orders, ({ one, many }) => ({
  user: one(user, { fields: [orders.userId], references: [user.id] }),
  items: many(orderItems),
  history: many(orderStatusHistory),
  payments: many(payments),
  installments: many(orderInstallments),
}));
export const orderInstallmentsRelations = relations(orderInstallments, ({ one }) => ({
  order: one(orders, { fields: [orderInstallments.orderId], references: [orders.id] }),
}));
export const orderItemsRelations = relations(orderItems, ({ one }) => ({
  order: one(orders, { fields: [orderItems.orderId], references: [orders.id] }),
  product: one(products, { fields: [orderItems.productId], references: [products.id] }),
}));
export const orderStatusHistoryRelations = relations(orderStatusHistory, ({ one }) => ({
  order: one(orders, { fields: [orderStatusHistory.orderId], references: [orders.id] }),
}));
export const paymentsRelations = relations(payments, ({ one }) => ({
  order: one(orders, { fields: [payments.orderId], references: [orders.id] }),
}));
export const userRelations = relations(user, ({ many }) => ({ orders: many(orders), sessions: many(session) }));

/* ----------------------------------------------------------------- types */

export type Category = typeof categories.$inferSelect;
export type Product = typeof products.$inferSelect;
export type NewProduct = typeof products.$inferInsert;
export type Order = typeof orders.$inferSelect;
export type OrderItem = typeof orderItems.$inferSelect;
export type Payment = typeof payments.$inferSelect;
export type OrderInstallment = typeof orderInstallments.$inferSelect;
export type SiteSetting = typeof siteSettings.$inferSelect;
