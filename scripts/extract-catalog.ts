/**
 * One-off migration helper: pulls the product catalogue that is currently hard-coded in the
 * static site's JavaScript bundle into data/catalog.json (the seed source for the database).
 *
 *   npm run catalog:extract                 # reads ./public
 *   npm run catalog:extract -- path/to/site  # reads another copy of the site
 */
import fs from "node:fs";
import path from "node:path";
import { imageSize } from "image-size";

const site = path.resolve(process.argv[2] ?? "./public");
const bundle = fs.readFileSync(path.join(site, "assets", "index-CpYymylC.js"), "utf8");

function sliceArray(startMarker: string, endMarker: string): unknown[] {
  const start = bundle.indexOf(startMarker);
  if (start < 0) throw new Error(`Marker not found: ${startMarker}`);
  const from = start + startMarker.length - 1; // keep the opening "["
  const end = bundle.indexOf(endMarker, from);
  if (end < 0) throw new Error(`End marker not found: ${endMarker}`);
  return JSON.parse(bundle.slice(from, end + endMarker.indexOf("]") + 1));
}

type RawProduct = { id: string; name: string; category: string; price: number | null; stock: string; image: string; isNew?: boolean; description?: string };
type RawCategory = { name: string; icon: string };

const rawProducts = sliceArray(",_=[", "],Es=") as RawProduct[];
const rawCategories = sliceArray(",I=[", "}]") as RawCategory[];
const remote: string[] = [];

const dims = (url: string) => {
  if (/^https?:\/\//.test(url)) {
    remote.push(url);
    return { width: null, height: null };
  }
  try {
    const { width, height } = imageSize(fs.readFileSync(path.join(site, url)));
    return { width: width ?? null, height: height ?? null };
  } catch {
    return { width: null, height: null };
  }
};

const missing: string[] = [];
const products = rawProducts.map((p) => {
  const d = dims(p.image);
  if (d.width === null && !/^https?:\/\//.test(p.image)) missing.push(p.image);
  return {
    legacyId: p.id,
    name: p.name.trim(),
    category: p.category,
    priceKes: p.price ?? null,
    isNew: Boolean(p.isNew),
    description: p.description?.trim() || null,
    image: { url: p.image, ...d },
  };
});

const categories = rawCategories.map((c, i) => ({ name: c.name, icon: c.icon, sortOrder: (i + 1) * 10 }));
const known = new Set(categories.map((c) => c.name));
const orphans = [...new Set(products.map((p) => p.category))].filter((c) => !known.has(c));
if (orphans.length) throw new Error(`Products reference unknown categories: ${orphans.join(", ")}`);

const out = {
  source: "Extracted from the static site bundle (agr/assets/index-CpYymylC.js)",
  extractedAt: new Date().toISOString(),
  categories,
  products,
};
fs.mkdirSync("data", { recursive: true });
fs.writeFileSync("data/catalog.json", JSON.stringify(out, null, 2) + "\n");
console.log(`catalog.json: ${categories.length} categories, ${products.length} products` +
  `, ${products.filter((p) => p.priceKes === null).length} price-on-request, ${products.filter((p) => p.isNew).length} new` +
  (missing.length ? `, ${missing.length} images missing: ${missing.slice(0, 5).join(", ")}` : ", all local images found") +
  (remote.length ? `, ${remote.length} images hosted on other websites (run npm run images:upload to copy them to Cloudinary)` : ""));
