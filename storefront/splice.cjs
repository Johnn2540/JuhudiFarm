// Rebuild public/assets/index-CpYymylC.js = pre-redesign bundle (cart store, icons, React glue)
// + the Juhudi UI (src/partA.jsx + src/partB.jsx)
// + the embedded product/category data from ../data/catalog.json (single source of truth;
//   the live shop replaces it with the database catalogue as soon as /api/catalog answers).
// Run via `npm run storefront:build` (from the repository root).
const fs = require("fs");
const path = require("path");
const SRC = path.join(__dirname, "base", "index-CpYymylC.js");
const OUT = path.join(__dirname, "..", "public", "assets", "index-CpYymylC.js");
const CATALOG = path.join(__dirname, "..", "data", "catalog.json");

let s = fs.readFileSync(SRC, "utf8");
const A = fs.readFileSync(path.join(__dirname, "build", "partA.min.js"), "utf8");
const B = fs.readFileSync(path.join(__dirname, "build", "partB.min.js"), "utf8");
const catalog = JSON.parse(fs.readFileSync(CATALOG, "utf8"));

/* Same slugs as the database seed (src/lib/slug.ts: slugify + uniqueSlug, in catalogue order), so the
   pre-rendered shop links to the real /p/<slug> and /c/<slug> pages. */
const slugify = (s) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/g, "");
const uniqueSlug = (s, taken) => { const base = slugify(s) || "item"; let x = base; for (let i = 2; taken.has(x); i++) x = base + "-" + i; taken.add(x); return x; };
const taken = new Set(), catTaken = new Set();

/* embedded data from catalog.json */
const products = catalog.products.map((p) => {
  const o = { id: p.legacyId, slug: uniqueSlug(p.name, taken), name: p.name, category: p.category, price: p.priceKes, stock: "ask", image: p.image.url.replace(/^\/products\/([\w-]+)\.jpe?g$/, "/products/$1.webp") };
  if (p.isNew) o.isNew = true;
  if (p.description) o.description = p.description;
  return o;
});
const categories = catalog.categories.map((c) => ({ name: c.name, icon: c.icon, slug: uniqueSlug(c.name, catTaken) }));

const i0 = s.indexOf(",I=[");
const i1 = s.indexOf("}]", i0) + 2;
if (i0 < 0 || i1 < 2) throw new Error("category array marker missing");
s = s.slice(0, i0) + ",I=" + JSON.stringify(categories) + s.slice(i1);

const a0 = s.indexOf("function js(){"), a1 = s.indexOf("const b=s=>`https://images.unsplash"), b0 = s.indexOf("function X({product:s})");
if (a0 < 0 || a1 < 0 || b0 < 0) throw new Error("splice markers missing " + [a0, a1, b0]);
let data = s.slice(a1, b0);
const d0 = data.indexOf(",_=[") + 3, d1 = data.indexOf("],Es=") + 1;
if (d0 < 3 || d1 < 1) throw new Error("product array marker missing");
data = data.slice(0, d0) + JSON.stringify(products) + data.slice(d1);
s = s.slice(0, a0) + A + "\n" + data + B;

const w1 = 'o(x?"Removed from Wishlist":"Added to Wishlist ❤️",x?"info":"success")';
if (s.split(w1).length !== 2) throw new Error("wishlist toast marker missing");
s = s.replace(w1, 'o(x?`Removed from saved items`:`Saved: ${m.name} ❤️`,x?"info":"success")');
// Expose setWish (replace the whole saved-items list) so it can sync with a signed-in account.
const w2 = "cartCount:C,dec:jd}";
if (s.split(w2).length !== 2) throw new Error("provider value marker missing");
s = s.replace(w2, "cartCount:C,dec:jd,setWish:W=>a({type:\"HYDRATE\",state:{...t,wishlist:W}})}");
fs.writeFileSync(OUT, s);
console.log(`app bundle rebuilt: ${s.length} bytes, ${products.length} products, ${categories.length} categories`);
