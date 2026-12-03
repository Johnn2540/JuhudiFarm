/**
 * Seeds categories, products, images and default site settings from data/catalog.json.
 * Default: add-only (missing categories/products are inserted; existing ones and admin edits are kept). Safe to re-run.
 * `--update`: also overwrite existing products/categories from the file (admin edits to those fields are lost).
 */
import fs from "node:fs";
import { seed, type Catalog } from "../src/db/seed.ts";
import { openDb } from "./_db.ts";

const catalog = JSON.parse(fs.readFileSync("data/catalog.json", "utf8")) as Catalog;
const { db, close } = await openDb();
const update = process.argv.includes("--update");
console.log(update
  ? `Seeding ${catalog.products.length} products with --update: existing products and categories will be OVERWRITTEN from data/catalog.json ...`
  : `Seeding ${catalog.products.length} products (add-only: existing products and admin edits are kept) ...`);
try {
  console.log(await seed(db, catalog, { update }));
} finally {
  await close();
}
