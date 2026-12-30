// public/assets/styles-cA_f1dir.css = original Tailwind base (base/) + minified src/juhudi.css. purge.mjs then removes unused rules.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const base = fs.readFileSync(path.join(here, "base", "styles-cA_f1dir.css"), "utf8");
const ours = (await transform(fs.readFileSync(path.join(here, "src", "juhudi.css"), "utf8"), { loader: "css", minify: true })).code;
fs.writeFileSync(path.join(here, "..", "public", "assets", "styles-cA_f1dir.css"), base + ours);
console.log("css assembled");
