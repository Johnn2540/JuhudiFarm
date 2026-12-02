/**
 * Sets a new password for an admin/staff account (and signs it out everywhere).
 *   npm run admin:password -- --email you@example.com --password "new-long-password"
 */
import { parseArgs } from "node:util";
import { eq } from "drizzle-orm";
import * as schema from "../src/db/schema.ts";
import { loadConfig } from "../src/server/config.ts";
import { createAuth, setPassword } from "../src/server/auth.ts";
import { openDb } from "./_db.ts";

const { values } = parseArgs({ options: { email: { type: "string" }, password: { type: "string" } } });
if (!values.email || !values.password) {
  console.error('Usage: npm run admin:password -- --email you@example.com --password "at-least-10-characters"');
  process.exit(1);
}
const cfg = loadConfig();
const { db, close } = await openDb();
try {
  const [u] = await db.select().from(schema.user).where(eq(schema.user.email, values.email.trim().toLowerCase()));
  if (!u) throw new Error(`No account with email ${values.email}`);
  await setPassword(createAuth(db, cfg), u.id, values.password);
  await db.delete(schema.session).where(eq(schema.session.userId, u.id));
  console.log(`Password updated for ${u.email}.`);
} finally {
  await close();
}
