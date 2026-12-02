/**
 * Development-only database: an embedded Postgres (PGlite) stored in ./.local-db.
 * Used automatically when DATABASE_URL is empty, so the app runs before Neon is set up.
 * On first start it applies migrations and seeds the catalogue.
 */
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { sql } from "drizzle-orm";
import * as schema from "./schema.ts";
import { seed, type Catalog } from "./seed.ts";
import type { AnyDb } from "./types.ts";

export async function openLocalDb(dataDir = "./.local-db") {
  const client = new PGlite(dataDir, { extensions: { pg_trgm, pgcrypto } });
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "./drizzle" });
  const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.products);
  if (n === 0 && fs.existsSync("data/catalog.json")) {
    const catalog = JSON.parse(fs.readFileSync("data/catalog.json", "utf8")) as Catalog;
    console.log("[local-db] seeding catalogue:", await seed(db as unknown as AnyDb, catalog));
  }
  return { db: db as unknown as AnyDb, close: () => client.close() };
}
