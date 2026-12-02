import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type * as schema from "./schema.ts";

/** Any Drizzle Postgres database with our schema (node-postgres, Neon, PGlite). */
export type AnyDb = PgDatabase<PgQueryResultHKT, typeof schema>;
