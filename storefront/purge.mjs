// Removes CSS rules that no page or script uses (keeps every jx-/jc- class the storefront can add at runtime).
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { PurgeCSS } from "purgecss";

const R = fileURLToPath(new URL("../public/", import.meta.url));
const css = R + "assets/styles-cA_f1dir.css";
const before = fs.statSync(css).size;
const [res] = await new PurgeCSS().purge({
  content: [R + "index.html", R + "assets/index-CpYymylC.js", R + "assets/index-CxagyLRP.js"],
  css: [css],
  keyframes: true,
  fontFace: false,
  variables: false,
  safelist: { standard: ["html", "body", "jx-lock", "jx-has-bar", "has-err", /^jx-/, /^jc/, /^is-/], greedy: [/^jx-/] },
  defaultExtractor: (c) => c.match(/[\w-/:%.\[\]#()]+(?<!:)/g) || [],
});
fs.writeFileSync(css, res.css);
console.log("purged css:", before, "->", fs.statSync(css).size, "bytes");
