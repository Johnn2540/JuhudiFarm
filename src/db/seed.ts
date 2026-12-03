/**
 * Idempotent seed: loads data/catalog.json (categories, products, images) and default site settings.
 *
 * Default (add-only, safe against a live shop):
 *  - categories missing by name and products missing by legacy_id are inserted, each new product with its photo;
 *  - existing categories, products and photos are never changed, so edits made in the admin are kept;
 *  - site settings are inserted only when missing.
 *
 * `{ update: true }` (npm run db:seed -- --update) also overwrites existing products' name, category, price, "new"
 * and "featured" flags and categories' icon/order from the file, and adds the file's photo to products that lack
 * that URL. Admin edits to those fields are lost. Product slugs are never changed, so public URLs stay stable.
 */
import { inArray, isNull, sql } from "drizzle-orm";
import type { AnyDb } from "./types.ts";
import * as schema from "./schema.ts";
import { uniqueSlug } from "../lib/slug.ts";
import { defaultSettings, settingSchemas, type SettingKey } from "../lib/settings.ts";

export type { AnyDb };

export type Catalog = {
  categories: { name: string; icon: string; sortOrder: number }[];
  products: {
    legacyId: string;
    name: string;
    category: string;
    priceKes: number | null;
    isNew: boolean;
    description?: string | null;
    image: { url: string; width: number | null; height: number | null };
  }[];
};

/** The 18 HP walking tractor was the featured product on the static site. */
const FEATURED_LEGACY_ID = "j-new-07";

export async function seed(db: AnyDb, catalog: Catalog, opts: { update?: boolean } = {}) {
  const update = opts.update === true;
  return db.transaction(async (tx) => {
    const { categories, products, productImages, siteSettings } = schema;

    /* categories */
    const liveCats = await tx.select({ name: categories.name, slug: categories.slug }).from(categories);
    const liveCatSlug = new Map(liveCats.map((c) => [c.name, c.slug]));
    const catTaken = new Set(liveCats.map((c) => c.slug));
    const catRows = catalog.categories.map((c) => ({
      name: c.name,
      slug: liveCatSlug.get(c.name) ?? uniqueSlug(c.name, catTaken),
      icon: c.icon,
      sortOrder: c.sortOrder,
    }));
    const categoriesAdded = catRows.filter((c) => !liveCatSlug.has(c.name)).length;
    const catInsert = tx.insert(categories).values(catRows);
    await (update
      ? catInsert.onConflictDoUpdate({ target: categories.name, set: { icon: sql`excluded.icon`, sortOrder: sql`excluded.sort_order` } })
      : catInsert.onConflictDoNothing({ target: categories.name }));
    const catIds = new Map(
      (await tx.select({ id: categories.id, name: categories.name }).from(categories)).map((r) => [r.name, r.id]),
    );

    /* products: reuse existing slugs so URLs stay stable */
    const existing = await tx.select({ legacyId: products.legacyId, slug: products.slug, isFeatured: products.isFeatured }).from(products);
    const slugByLegacy = new Map(existing.map((r) => [r.legacyId, r.slug]));
    const taken = new Set(existing.map((r) => r.slug));
    // Add-only: never mark a second product as featured if the shop already has one.
    const hasFeatured = existing.some((r) => r.isFeatured);
    const prodRows = catalog.products.map((p) => {
      const categoryId = catIds.get(p.category);
      if (!categoryId) throw new Error(`Unknown category "${p.category}" for ${p.legacyId}`);
      return {
        legacyId: p.legacyId,
        slug: slugByLegacy.get(p.legacyId) ?? uniqueSlug(p.name, taken),
        name: p.name,
        categoryId,
        priceKes: p.priceKes,
        description: p.description ?? null,
        stockStatus: "on_request" as const,
        isNew: p.isNew,
        isFeatured: p.legacyId === FEATURED_LEGACY_ID && (update || !hasFeatured),
      };
    });
    const newLegacy = new Set(prodRows.filter((r) => !slugByLegacy.has(r.legacyId)).map((r) => r.legacyId));
    const prodInsert = tx.insert(products).values(prodRows);
    await (update
      ? prodInsert.onConflictDoUpdate({
          target: products.legacyId,
          set: {
            name: sql`excluded.name`,
            categoryId: sql`excluded.category_id`,
            priceKes: sql`excluded.price_kes`,
            description: sql`coalesce(excluded.description, ${products.description})`,
            isNew: sql`excluded.is_new`,
            isFeatured: sql`excluded.is_featured`,
            updatedAt: sql`now()`,
          },
        })
      : prodInsert.onConflictDoNothing({ target: products.legacyId }));
    const ids = await tx
      .select({ id: products.id, legacyId: products.legacyId, slug: products.slug })
      .from(products)
      .where(inArray(products.legacyId, catalog.products.map((p) => p.legacyId)));
    const idByLegacy = new Map(ids.map((r) => [r.legacyId, r.id]));

    /* images: new products get their catalogue photo; with `update`, any product lacking that URL gets it too */
    const have = new Set(
      (await tx.select({ productId: productImages.productId, url: productImages.url }).from(productImages)).map(
        (r) => `${r.productId} ${r.url}`,
      ),
    );
    const imgRows = catalog.products
      .map((p) => ({
        productId: idByLegacy.get(p.legacyId)!,
        url: p.image.url,
        alt: p.name,
        width: p.image.width,
        height: p.image.height,
        sortOrder: 0,
      }))
      .filter((r, i) => (update || newLegacy.has(catalog.products[i]!.legacyId)) && !have.has(`${r.productId} ${r.url}`));
    if (imgRows.length) await tx.insert(productImages).values(imgRows);

    /* site settings: insert defaults only when the key is missing */
    const featuredSlug = ids.find((r) => r.legacyId === FEATURED_LEGACY_ID)?.slug ?? null;
    const settingRows = (Object.keys(defaultSettings) as SettingKey[]).map((key) => {
      const value = key === "featured" ? { productSlug: featuredSlug } : defaultSettings[key];
      return { key, value: settingSchemas[key].parse(value) };
    });
    await tx.insert(siteSettings).values(settingRows).onConflictDoNothing({ target: siteSettings.key });

    /* summary */
    const count = async (table: typeof categories | typeof products | typeof productImages | typeof siteSettings) =>
      (await tx.select({ n: sql<number>`count(*)::int` }).from(table))[0]!.n;
    return {
      categories: await count(categories),
      products: await count(products),
      images: await count(productImages),
      settings: await count(siteSettings),
      categoriesAdded,
      productsAdded: newLegacy.size,
      imagesAdded: imgRows.length,
      unhosted: (await tx.select({ n: sql<number>`count(*)::int` }).from(productImages).where(isNull(productImages.storageKey)))[0]!.n,
    };
  });
}

