/**
 * Database client for scripts run from a developer machine or CI (migrate, seed).
 * Uses node-postgres over the *direct* (unpooled) Neon connection string.
 */
import "dotenv/config";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema.ts";

/** `forScripts`: prefer the direct (unpooled) URL, as migrations/seeding should not go through PgBouncer. */
export function connect(forScripts = false) {
  const url = (forScripts ? process.env.DATABASE_URL_UNPOOLED : undefined) || process.env.DATABASE_URL || process.env.DATABASE_URL_UNPOOLED;
  if (!url) throw new Error("Set DATABASE_URL_UNPOOLED (or DATABASE_URL) in .env, see .env.example");
  const pool = new pg.Pool({ connectionString: url, max: forScripts ? 3 : 10 });
  const db = drizzle(pool, { schema });
  return { db, pool, close: () => pool.end(), host: new URL(url).host };
}
