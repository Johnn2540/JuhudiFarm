/** Server entry point: `npm run dev` (development) / `npm start` (production). */
import { serve } from "@hono/node-server";
import { loadConfig } from "./config.ts";
import { connect } from "../db/node.ts";
import { openLocalDb } from "../db/local.ts";
import { createNotifier } from "./notify.ts";
import { createStorage } from "./storage.ts";
import { createAuth } from "./auth.ts";
import { createApp } from "./app.ts";
import { getSettings } from "./services/settings.ts";
import { sendInstallmentReminders } from "./services/installments.ts";

const cfg = loadConfig();
const database = cfg.DATABASE_URL ? connect() : await openLocalDb(process.env.LOCAL_DB_DIR || "./.local-db");
if (!cfg.DATABASE_URL) console.log("[db] DATABASE_URL is empty: using the local development database in " + (process.env.LOCAL_DB_DIR || "./.local-db"));
else console.log(`[db] connected to ${(database as ReturnType<typeof connect>).host}`);

const notifier = createNotifier(cfg);
const storage = createStorage(cfg);
const auth = createAuth(database.db, cfg, notifier);
const app = createApp({ db: database.db, auth, cfg, notifier, storage });

// Lipa Mdogo Mdogo: SMS reminder the day before each payment is due (checked hourly).
const remind = async () => {
  try {
    const s = await getSettings(database.db);
    const n = await sendInstallmentReminders(database.db, notifier, s.business.name, s.contact.callPhoneDisplay);
    if (n) console.log(`[reminders] sent ${n} Lipa Mdogo Mdogo reminder(s)`);
  } catch (e) {
    console.error("[reminders] failed", e);
  }
};
setTimeout(remind, 60_000);
const reminderTimer = setInterval(remind, 3600_000);

const server = serve({ fetch: app.fetch, port: cfg.PORT, hostname: cfg.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1" }, (info) => {
  console.log(`Juhudi Farm running at ${cfg.BASE_URL} (port ${info.port})`);
  console.log(`  storefront: ${cfg.siteDir}`);
  console.log(`  admin:      ${cfg.BASE_URL}/admin`);
  console.log(`  images:     ${storage.kind}`);
  console.log(`  sms:        ${cfg.AT_USERNAME ? "Africa's Talking" : "logged to console (AT_* not set)"}`);
  console.log(`  m-pesa:     ${cfg.MPESA_ENABLED ? "enabled" : "disabled"}`);
});

const shutdown = async () => {
  clearInterval(reminderTimer);
  server.close();
  await database.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
