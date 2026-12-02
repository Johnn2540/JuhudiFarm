/**
 * One-time migration: uploads the product photos that are still served from the static site or from
 * other websites (/products/..., https://...) to Cloudinary and points the database at the Cloudinary URLs.
 * Safe to re-run: images that already have a storage key are skipped.
 *
 *   npm run images:upload            (needs CLOUDINARY_* in .env)
 *   npm run images:upload -- --limit 5   (try a few first)
 */
import fs from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { eq, isNull } from "drizzle-orm";
import * as schema from "../src/db/schema.ts";
import { loadConfig } from "../src/server/config.ts";
import { createStorage, prepareImage } from "../src/server/storage.ts";
import { openDb } from "./_db.ts";

const { values } = parseArgs({ options: { limit: { type: "string" } } });
const cfg = loadConfig();
if (cfg.STORAGE !== "cloudinary") {
  console.error("Cloudinary is not configured. Fill in CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET in .env first.");
  process.exit(1);
}
const storage = createStorage(cfg);
const { db, close } = await openDb();
try {
  const rows = await db
    .select({ img: schema.productImages, slug: schema.products.slug })
    .from(schema.productImages)
    .innerJoin(schema.products, eq(schema.products.id, schema.productImages.productId))
    .where(isNull(schema.productImages.storageKey));
  const todo = values.limit ? rows.slice(0, Number(values.limit)) : rows;
  console.log(`${todo.length} of ${rows.length} images to upload to Cloudinary (folder "${cfg.CLOUDINARY_FOLDER}")`);
  let done = 0,
    failed = 0;
  const queue = [...todo];
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      try {
        let bytes: Buffer;
        if (/^https?:\/\//.test(job.img.url)) {
          // Image hosted on another website: copy it so the shop no longer depends on that site.
          const res = await fetch(job.img.url, { headers: { "User-Agent": "JuhudiFarm-ImageImport/1.0" }, signal: AbortSignal.timeout(30_000) });
          if (!res.ok) throw new Error(`download failed (HTTP ${res.status})`);
          bytes = Buffer.from(await res.arrayBuffer());
        } else if (job.img.url.startsWith("/")) {
          bytes = await fs.readFile(path.join(cfg.siteDir, job.img.url));
        } else throw new Error(`unsupported image address: ${job.img.url}`);
        const stored = await storage.put(await prepareImage(bytes), job.slug);
        await db.update(schema.productImages).set(stored).where(eq(schema.productImages.id, job.img.id));
        done++;
        if (done % 10 === 0) console.log(`  ${done}/${todo.length} uploaded`);
      } catch (e) {
        failed++;
        console.error(`  failed ${job.img.url}: ${(e as Error).message}`);
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  console.log(`Done: ${done} uploaded, ${failed} failed. Re-run to retry failures.`);
} finally {
  await close();
}
