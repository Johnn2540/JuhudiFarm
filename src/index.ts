/** Vercel entry point. The existing src/server/index.ts remains the local Node server. */
import { attachDatabasePool } from "@vercel/functions";
import "hono";
import { connect } from "./db/node.ts";
import { createApp } from "./server/app.ts";
import { createAuth } from "./server/auth.ts";
import { loadConfig } from "./server/config.ts";
import { createStorage } from "./server/storage.ts";

const cfg = loadConfig();
const database = connect();
attachDatabasePool(database.pool);

const app = createApp({
  db: database.db,
  auth: createAuth(database.db, cfg),
  cfg,
  storage: createStorage(cfg),
});

export default app;
