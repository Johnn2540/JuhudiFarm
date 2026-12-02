/** Seeds categories, products, images and default site settings from data/catalog.json. Safe to re-run. */
import fs from "node:fs";
import { seed, type Catalog } from "../src/db/seed.ts";
import { openDb } from "./_db.ts";

const catalog = JSON.parse(fs.readFileSync("data/catalog.json", "utf8")) as Catalog;
const { db, close } = await openDb();
console.log(`Seeding ${catalog.products.length} products ...`);
try {
  console.log(await seed(db, catalog));
} finally {
  await close();
}
