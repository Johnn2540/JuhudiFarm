// Cache-busting for the shop's fixed asset names. Cloudflare tells browsers to keep /assets/* for hours, so a
// phone could keep running yesterday's JavaScript after a deploy. This adds "?v=<hash of the three files>" to
// every reference (public/index.html and inside both JS chunks, which import each other), so a new build means
// new URLs. Every reference gets the same suffix, so each module still loads exactly once. Safe to re-run.
// Runs twice in storefront:build: right after storefront:js (which writes the app chunk with plain imports, so
// the page would otherwise load the vendor chunk under two URLs and React would crash during prerendering),
// and again at the end, once the CSS is final.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const R = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const ASSETS = ["index-CpYymylC.js", "index-CxagyLRP.js", "styles-cA_f1dir.css"];
const REF = /(index-CpYymylC\.js|index-CxagyLRP\.js|styles-cA_f1dir\.css)(\?v=[a-z0-9]+)?/g;
const files = [path.join(R, "index.html"), ...ASSETS.filter((a) => a.endsWith(".js")).map((a) => path.join(R, "assets", a))];

const strip = (s) => s.replace(REF, "$1");
const h = crypto.createHash("sha256");
for (const a of ASSETS) h.update(strip(fs.readFileSync(path.join(R, "assets", a), "utf8")));
const v = BigInt("0x" + h.digest("hex").slice(0, 12)).toString(36);

let total = 0;
for (const f of files) {
  const src = fs.readFileSync(f, "utf8");
  let n = 0;
  const out = src.replace(REF, (_m, name) => (n++, `${name}?v=${v}`));
  if (!n) throw new Error(`No asset references found in ${path.relative(R, f)}`);
  if (out !== src) fs.writeFileSync(f, out);
  total += n;
}
console.log(`assets versioned: ?v=${v} (${total} references)`);
