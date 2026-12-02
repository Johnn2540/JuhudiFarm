/** Applies pending migrations in ./drizzle (Neon via DATABASE_URL_UNPOOLED/DATABASE_URL, else the local dev database). */
import "dotenv/config";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { connect } from "../src/db/node.ts";
import { openLocalDb } from "../src/db/local.ts";

if (process.env.DATABASE_URL || process.env.DATABASE_URL_UNPOOLED) {
  const { db, close, host } = connect(true);
  console.log(`Migrating ${host} ...`);
  try {
    await migrate(db, { migrationsFolder: "./drizzle" });
    console.log("Migrations applied.");
  } finally {
    await close();
  }
} else {
  // The local database applies migrations every time it is opened.
  const { close } = await openLocalDb(process.env.LOCAL_DB_DIR || "./.local-db");
  await close();
  console.log("Local development database is up to date.");
}
