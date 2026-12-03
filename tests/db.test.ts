/**
 * Database tests against a real Postgres engine (PGlite, in-process, no server needed):
 * migrations, seed idempotency, search, and the integrity rules enforced by constraints.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq, sql } from "drizzle-orm";
import * as schema from "../src/db/schema.ts";
import { seed, type AnyDb, type Catalog } from "../src/db/seed.ts";
import { defaultSettings } from "../src/lib/settings.ts";

const catalog = JSON.parse(fs.readFileSync("data/catalog.json", "utf8")) as Catalog;
const N = catalog.products.length;
const C = catalog.categories.length;
const client = new PGlite({ extensions: { pg_trgm, pgcrypto } });
const db = drizzle(client, { schema });
const anyDb = db as unknown as AnyDb;

/** Runs `fn` and asserts Postgres rejects it with a message matching `re`. */
async function rejects(fn: () => Promise<unknown>, re: RegExp) {
  await assert.rejects(fn, (e: unknown) => {
    const msg = String((e as { cause?: { message?: string } }).cause?.message ?? (e as Error).message);
    assert.match(msg, re);
    return true;
  });
}

before(async () => {
  await migrate(db, { migrationsFolder: "./drizzle" });
});
after(async () => {
  await client.close();
});

describe("seed", () => {
  test("loads the full catalogue and default settings", async () => {
    const r = await seed(anyDb, catalog);
    assert.equal(r.categories, C);
    assert.equal(r.products, N);
    assert.equal(r.images, N);
    assert.equal(r.settings, Object.keys(defaultSettings).length);
  });

  test("is idempotent and keeps slugs stable", async () => {
    const before = await db.select({ id: schema.products.id, slug: schema.products.slug }).from(schema.products);
    const r = await seed(anyDb, catalog);
    assert.equal(r.products, N);
    assert.equal(r.images, N);
    assert.equal(r.imagesAdded, 0);
    const after = await db.select({ id: schema.products.id, slug: schema.products.slug }).from(schema.products);
    assert.deepEqual(new Map(after.map((p) => [p.id, p.slug])), new Map(before.map((p) => [p.id, p.slug])));
  });

  test("never overwrites settings the admin has changed", async () => {
    await db
      .update(schema.siteSettings)
      .set({ value: { area: "Mlolongo", city: "Nairobi", country: "Kenya", mapUrl: "https://example.com/edited" } })
      .where(eq(schema.siteSettings.key, "location"));
    await seed(anyDb, catalog);
    const [row] = await db.select().from(schema.siteSettings).where(eq(schema.siteSettings.key, "location"));
    assert.equal((row!.value as { mapUrl: string }).mapUrl, "https://example.com/edited");
  });

  test("slugs are unique and URL-safe; prices and flags carried over", async () => {
    const rows = await db.select().from(schema.products);
    assert.equal(new Set(rows.map((p) => p.slug)).size, rows.length);
    for (const p of rows) assert.match(p.slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.equal(rows.filter((p) => p.priceKes === null).length, catalog.products.filter((p) => p.priceKes === null).length);
    assert.equal(rows.filter((p) => p.isNew).length, catalog.products.filter((p) => p.isNew).length);
    const featured = rows.filter((p) => p.isFeatured);
    assert.equal(featured.length, 1);
    assert.equal(featured[0]!.name, "18 HP Walking Tractor");
    const [settings] = await db.select().from(schema.siteSettings).where(eq(schema.siteSettings.key, "featured"));
    assert.equal((settings!.value as { productSlug: string }).productSlug, featured[0]!.slug);
  });

  test("default is add-only: keeps admin edits, re-adds only what is missing; --update overwrites", async () => {
    const [edited, removed] = catalog.products.filter((p) => p.legacyId !== "j-new-07" && p.priceKes !== null);
    const P = schema.products;
    // an admin renames and re-prices one product, gives it a second photo; another product is missing
    await db.update(P).set({ name: "Edited by admin", priceKes: 1 }).where(eq(P.legacyId, edited!.legacyId));
    const [ed] = await db.select({ id: P.id }).from(P).where(eq(P.legacyId, edited!.legacyId));
    await db.update(schema.productImages).set({ url: "/uploads/admin-photo.webp" }).where(eq(schema.productImages.productId, ed!.id));
    await db.delete(P).where(eq(P.legacyId, removed!.legacyId));
    await db.update(P).set({ isFeatured: false }).where(eq(P.legacyId, "j-new-07"));
    await db.update(P).set({ isFeatured: true }).where(eq(P.legacyId, edited!.legacyId));

    const r = await seed(anyDb, catalog);
    assert.equal(r.productsAdded, 1);
    assert.equal(r.categoriesAdded, 0);
    assert.equal(r.imagesAdded, 1, "only the re-added product gets a photo");
    assert.equal(r.products, N);
    const [kept] = await db.select().from(P).where(eq(P.legacyId, edited!.legacyId));
    assert.equal(kept!.name, "Edited by admin");
    assert.equal(kept!.priceKes, 1);
    const photos = await db.select({ url: schema.productImages.url }).from(schema.productImages).where(eq(schema.productImages.productId, ed!.id));
    assert.deepEqual(photos.map((x) => x.url), ["/uploads/admin-photo.webp"], "no catalogue photo added next to the admin's");
    assert.equal((await db.select().from(P).where(eq(P.isFeatured, true))).length, 1, "the admin's featured choice stays the only one");
    const [back] = await db.select().from(P).where(eq(P.legacyId, removed!.legacyId));
    assert.equal(back!.name, removed!.name);

    const u = await seed(anyDb, catalog, { update: true });
    assert.equal(u.productsAdded, 0);
    const [over] = await db.select().from(P).where(eq(P.legacyId, edited!.legacyId));
    assert.equal(over!.name, edited!.name);
    assert.equal(over!.priceKes, edited!.priceKes);
    const featured = await db.select({ legacyId: P.legacyId }).from(P).where(eq(P.isFeatured, true));
    assert.deepEqual(featured.map((x) => x.legacyId), ["j-new-07"]);
  });
});

describe("search", () => {
  test("full-text search finds chaff cutters", async () => {
    const rows = await db
      .select({ name: schema.products.name })
      .from(schema.products)
      .where(sql`${schema.products.search} @@ plainto_tsquery('english', 'chaff cutter')`);
    assert.ok(rows.length >= 4, `expected >= 4 chaff cutters, got ${rows.length}`);
    for (const r of rows) assert.match(r.name.toLowerCase(), /chaff/);
  });

  test("trigram search tolerates typos", async () => {
    const rows = await db
      .select({ name: schema.products.name })
      .from(schema.products)
      .where(sql`word_similarity('chaf cuter', ${schema.products.name}) > 0.4`)
      .orderBy(sql`word_similarity('chaf cuter', ${schema.products.name}) desc`)
      .limit(5);
    assert.ok(rows.length > 0 && /chaff/i.test(rows[0]!.name), JSON.stringify(rows));
  });
});

describe("integrity rules", () => {
  const anyProduct = async () => (await db.select().from(schema.products).limit(1))[0]!;

  test("prices cannot be negative", async () => {
    const p = await anyProduct();
    await rejects(() => db.update(schema.products).set({ priceKes: -1 }).where(eq(schema.products.id, p.id)), /products_price_nonneg/);
  });

  test("a category with products cannot be deleted", async () => {
    const p = await anyProduct();
    await rejects(() => db.delete(schema.categories).where(eq(schema.categories.id, p.categoryId)), /foreign key/);
  });

  test("delivery orders need a town", async () => {
    await rejects(
      () =>
        db.insert(schema.orders).values({
          ref: "JUH-TEST-NOTOWN",
          customerName: "Test",
          customerPhone: "+254712345678",
          fulfilment: "delivery",
          subtotalKes: 100,
          totalKes: 100,
        }),
      /orders_delivery_needs_town/,
    );
  });

  test("order line totals must equal price x qty", async () => {
    const [o] = await db
      .insert(schema.orders)
      .values({ ref: "JUH-TEST-LINES", customerName: "Test", customerPhone: "+254712345678", fulfilment: "pickup", subtotalKes: 0, totalKes: 0 })
      .returning();
    await rejects(
      () => db.insert(schema.orderItems).values({ orderId: o!.id, productName: "X", unitPriceKes: 100, qty: 2, lineTotalKes: 150 }),
      /order_items_amounts/,
    );
  });

  test("a complete order is written in one transaction", async () => {
    const p = (await db.select().from(schema.products).where(sql`${schema.products.priceKes} is not null`).limit(1))[0]!;
    const id = await db.transaction(async (tx) => {
      const [o] = await tx
        .insert(schema.orders)
        .values({
          ref: "JUH-261202-TEST",
          customerName: "Jane Wanjiku",
          customerPhone: "+254712345678",
          fulfilment: "delivery",
          county: "Nairobi",
          town: "Mlolongo",
          subtotalKes: p.priceKes! * 2,
          totalKes: p.priceKes! * 2,
        })
        .returning();
      await tx.insert(schema.orderItems).values({
        orderId: o!.id,
        productId: p.id,
        productName: p.name,
        unitPriceKes: p.priceKes!,
        qty: 2,
        lineTotalKes: p.priceKes! * 2,
      });
      await tx.insert(schema.orderStatusHistory).values({ orderId: o!.id, toStatus: "new", note: "Created from website" });
      return o!.id;
    });
    const order = await db.query.orders.findFirst({ where: eq(schema.orders.id, id), with: { items: true, history: true } });
    assert.equal(order!.items.length, 1);
    assert.equal(order!.history[0]!.toStatus, "new");
    await rejects(
      () => db.insert(schema.orders).values({ ref: "JUH-261202-TEST", customerName: "Dup", customerPhone: "+254700000000", fulfilment: "pickup", subtotalKes: 0, totalKes: 0 }),
      /orders_ref_uq/,
    );
  });
});
