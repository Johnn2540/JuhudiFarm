/** Storefront catalogue: active categories + products (with primary image) + settings, cached briefly. */
import { and, asc, eq, sql } from "drizzle-orm";
import * as schema from "../../db/schema.ts";
import type { AnyDb } from "../../db/types.ts";
import { getSettings, type Settings } from "./settings.ts";

export type StoreProduct = {
  /** Stable id used by carts: the legacy static-site id when present, else the uuid. */
  id: string;
  uuid: string;
  slug: string;
  name: string;
  category: string;
  description: string | null;
  price: number | null;
  oldPrice: number | null;
  stock: "in" | "low" | "out" | "ask";
  image: string;
  thumb: string | null;
  isNew: boolean;
  isFeatured: boolean;
  specs: Record<string, string>;
};
export type StoreCatalog = { version: number; categories: { name: string; slug: string; icon: string | null }[]; products: StoreProduct[]; settings: Settings };

const STOCK = { in_stock: "in", low: "low", out: "out", on_request: "ask" } as const;
const TTL_MS = 30_000;
let cache: { at: number; data: StoreCatalog } | null = null;
let version = 1;

/** Call after any admin change to products, categories, images or settings. */
export function invalidateCatalog() {
  cache = null;
  version++;
}

export async function getCatalog(db: AnyDb): Promise<StoreCatalog> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.data;
  const cats = await db
    .select({ id: schema.categories.id, name: schema.categories.name, slug: schema.categories.slug, icon: schema.categories.icon })
    .from(schema.categories)
    .where(eq(schema.categories.isActive, true))
    .orderBy(asc(schema.categories.sortOrder), asc(schema.categories.name));
  const catById = new Map(cats.map((c) => [c.id, c]));

  const firstImage = db
    .selectDistinctOn([schema.productImages.productId], {
      productId: schema.productImages.productId,
      url: schema.productImages.url,
      thumbUrl: schema.productImages.thumbUrl,
    })
    .from(schema.productImages)
    .orderBy(schema.productImages.productId, asc(schema.productImages.sortOrder), asc(schema.productImages.id))
    .as("img");

  const rows = await db
    .select({ p: schema.products, url: firstImage.url, thumbUrl: firstImage.thumbUrl })
    .from(schema.products)
    .leftJoin(firstImage, eq(firstImage.productId, schema.products.id))
    .where(and(eq(schema.products.isActive, true)))
    .orderBy(sql`${schema.products.createdAt} asc`, asc(schema.products.name));

  const products: StoreProduct[] = [];
  for (const { p, url, thumbUrl } of rows) {
    const cat = catById.get(p.categoryId);
    if (!cat) continue; // product in an archived category is hidden
    products.push({
      id: p.legacyId ?? p.id,
      uuid: p.id,
      slug: p.slug,
      name: p.name,
      category: cat.name,
      description: p.description,
      // A hidden price never leaves the server: customers see "Ask for price".
      price: p.hidePrice ? null : p.priceKes,
      oldPrice: p.hidePrice ? null : p.compareAtPriceKes,
      stock: STOCK[p.stockStatus],
      image: url ?? "",
      thumb: thumbUrl,
      isNew: p.isNew,
      isFeatured: p.isFeatured,
      specs: p.specs,
    });
  }
  const data: StoreCatalog = { version, categories: cats.map(({ name, slug, icon }) => ({ name, slug, icon })), products, settings: await getSettings(db) };
  cache = { at: Date.now(), data };
  return data;
}
