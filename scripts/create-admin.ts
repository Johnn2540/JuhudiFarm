/**
 * Creates the first admin (or another staff) account.
 *   npm run admin:create -- --email you@example.com --name "Your Name" --password "a-long-password"
 *   add --role staff for a staff account (default: admin)
 */
import { parseArgs } from "node:util";
import { loadConfig } from "../src/server/config.ts";
import { createNotifier } from "../src/server/notify.ts";
import { createAuth, createStaffUser } from "../src/server/auth.ts";
import { openDb } from "./_db.ts";

const { values } = parseArgs({ options: { email: { type: "string" }, name: { type: "string" }, password: { type: "string" }, role: { type: "string", default: "admin" } } });
if (!values.email || !values.name || !values.password) {
  console.error('Usage: npm run admin:create -- --email you@example.com --name "Your Name" --password "at-least-10-characters" [--role staff]');
  process.exit(1);
}
if (values.role !== "admin" && values.role !== "staff") throw new Error("--role must be admin or staff");

const cfg = loadConfig();
const { db, close } = await openDb();
try {
  const auth = createAuth(db, cfg, createNotifier(cfg));
  const u = await createStaffUser(auth, { email: values.email, name: values.name, password: values.password, role: values.role });
  console.log(`Created ${values.role} account for ${u.email}. Sign in at ${cfg.BASE_URL}/admin`);
} finally {
  await close();
}
