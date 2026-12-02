/** Server entry point: `npm run dev` (development) / `npm start` (production). */
import { serve } from "@hono/node-server";
import { loadConfig } from "./config.ts";
import { connect } from "../db/node.ts";
import { openLocalDb } from "../db/local.ts";
import { createStorage } from "./storage.ts";
import { createAuth } from "./auth.ts";
import { createApp } from "./app.ts";

const cfg = loadConfig();
const localDir = process.env.LOCAL_DB_DIR || "./.local-db";
const database = cfg.DATABASE_URL ? connect() : await openLocalDb(localDir);
if (cfg.DATABASE_URL) console.log(`[db] connected to Neon (${(database as ReturnType<typeof connect>).host})`);
else console.log(`[db] DATABASE_URL is empty: using the local development database in ${localDir}`);

const storage = createStorage(cfg);
const auth = createAuth(database.db, cfg);
const app = createApp({ db: database.db, auth, cfg, storage });

const server = serve({ fetch: app.fetch, port: cfg.PORT, hostname: cfg.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1" }, (info) => {
  console.log(`Juhudi Farm running at ${cfg.BASE_URL} (port ${info.port})`);
  console.log(`  storefront: ${cfg.siteDir}`);
  console.log(`  admin:      ${cfg.BASE_URL}/admin`);
  console.log(`  database:   ${cfg.DATABASE_URL ? "Neon" : "local (development)"}`);
  console.log(`  images:     ${storage.kind}`);
});

const shutdown = async () => {
  server.close();
  await database.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
