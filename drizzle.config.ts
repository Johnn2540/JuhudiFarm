import "dotenv/config";
import { defineConfig } from "drizzle-kit";

// DATABASE_URL_UNPOOLED is preferred for migrations (direct connection, not PgBouncer).
const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL ?? "";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url },
  strict: true,
  verbose: true,
});
