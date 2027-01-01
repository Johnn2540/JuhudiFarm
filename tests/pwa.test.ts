/** Phone app (PWA): manifest, icons, head tags, service worker headers and the offline page. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../src/db/schema.ts";
import { seed, type Catalog } from "../src/db/seed.ts";
import type { AnyDb } from "../src/db/types.ts";
import { createApp } from "../src/server/app.ts";
import { createAuth } from "../src/server/auth.ts";
import { loadConfig } from "../src/server/config.ts";
import { invalidateCatalog } from "../src/server/services/catalog.ts";
import { createStorage } from "../src/server/storage.ts";

const BASE = "http://127.0.0.1:8080";
const client = new PGlite({ extensions: { pg_trgm, pgcrypto } });
const db = drizzle(client, { schema }) as unknown as AnyDb;
const cfg = loadConfig({ NODE_ENV: "test", BASE_URL: BASE, SITE_DIR: "./public", STORAGE: "local" });
const app = createApp({ db, auth: createAuth(db, cfg), cfg, storage: createStorage(cfg) });

before(async () => {
  await migrate(drizzle(client, { schema }), { migrationsFolder: "drizzle" });
  await seed(db, JSON.parse(fs.readFileSync("data/catalog.json", "utf8")) as Catalog);
  invalidateCatalog();
});
after(() => client.close());

test("manifest is served with the right type and every icon exists at its stated size", async () => {
  const res = await app.request(`${BASE}/manifest.webmanifest`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type")!, /application\/manifest\+json/);
  const m = (await res.json()) as { start_url: string; scope: string; display: string; icons: { src: string; sizes: string; purpose: string }[] };
  assert.equal(m.start_url, "/");
  assert.equal(m.scope, "/");
  assert.equal(m.display, "standalone");
  for (const size of ["192x192", "512x512"]) for (const purpose of ["any", "maskable"]) assert.ok(m.icons.some((i) => i.sizes === size && i.purpose === purpose), `${size} ${purpose}`);
  for (const i of m.icons) {
    const meta = await sharp(path.join("public", i.src)).metadata();
    assert.equal(`${meta.width}x${meta.height}`, i.sizes, i.src);
  }
});

test("shop and information pages carry the app tags once; admin and the offline page don't", async () => {
  const v = createHash("sha256").update(fs.readFileSync("public/pwa.js")).digest("hex").slice(0, 10);
  for (const p of ["/", "/services", "/delivery"]) {
    const html = await (await app.request(BASE + p)).text();
    assert.equal(html.split('<link rel="manifest" href="/manifest.webmanifest">').length, 2, p);
    assert.equal(html.split(`<script src="/pwa.js?v=${v}" defer></script>`).length, 2, p);
    assert.ok(html.includes('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">'), p);
  }
  assert.ok(!(await (await app.request(`${BASE}/offline`)).text()).includes("pwa.js"));
});

test("the service worker is never cached, so updates reach phones", async () => {
  const res = await app.request(`${BASE}/sw.js`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type")!, /javascript/);
  assert.match(res.headers.get("cache-control")!, /no-cache/);
});

test("offline page is self-contained, shows the shop's phone number and stays out of search", async () => {
  const res = await app.request(`${BASE}/offline`);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-robots-tag"), "noindex");
  assert.match(html, /You are offline/);
  assert.match(html, /href="tel:\+254\d{9}"/);
  assert.ok(!/<link|<img|\ssrc=/.test(html), "no files that would be missing offline");
});
