/**
 * Database client for the running app (server functions / serverless).
 * Uses Neon's HTTP driver over the *pooled* connection string: no persistent
 * connections, ideal for serverless platforms (Vercel, Netlify, Cloudflare).
 *
 * Never import this from browser code: DATABASE_URL must stay on the server.
 */
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set (see .env.example)");

export const db = drizzle(neon(url), { schema });
export type DB = typeof db;
export { schema };
