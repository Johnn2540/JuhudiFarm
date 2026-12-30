/** Opens the same database the server would use (Neon via DATABASE_URL, else the local dev database). */
import "dotenv/config";
import { connect } from "../src/db/node.ts";
import { openLocalDb } from "../src/db/local.ts";

export async function openDb() {
  if (process.env.DATABASE_URL || process.env.DATABASE_URL_UNPOOLED) {
    const c = connect(true);
    console.log(`[db] ${c.host}`);
    return c;
  }
  console.log("[db] local development database (./.local-db)");
  return openLocalDb(process.env.LOCAL_DB_DIR || "./.local-db");
}
