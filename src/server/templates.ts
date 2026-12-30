/**
 * Message templates (Handlebars, files in /templates). Edit the .hbs files to change any WhatsApp
 * message or the printable invoice: no code changes needed. Templates are cached after first use
 * (restart the server after editing them in production).
 *
 * Helpers: {{kes amount}} → "KSh 12,500" · {{date iso}} → "2 Dec 2026" · {{phone "+2547…"}} → "0712 345 678"
 *          {{#if (eq a b)}} · {{inc n}} (1-based numbering) · {{plural n "payment" "payments"}}
 */
import fs from "node:fs";
import path from "node:path";
import Handlebars from "handlebars";
import { displayKenyanPhone } from "../lib/phone.ts";
import { pageTitle } from "./seo.ts";

// Resolve from the project root so the same path works in local Node and in Vercel's bundled function.
const DIR = path.resolve(process.cwd(), "templates");
const hb = Handlebars.create();

hb.registerHelper("kes", (n: unknown) => (typeof n === "number" ? `KSh ${n.toLocaleString("en-KE")}` : "—"));
hb.registerHelper("date", (d: unknown) => {
  if (!d) return "";
  const date = typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + "T00:00:00+03:00") : new Date(d as string);
  return date.toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" });
});
hb.registerHelper("datetime", (d: unknown) =>
  d ? new Date(d as string).toLocaleString("en-KE", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" }) : "",
);
hb.registerHelper("phone", (p: unknown) => (typeof p === "string" && p.startsWith("+254") ? displayKenyanPhone(p) : String(p ?? "")));
hb.registerHelper("eq", (a: unknown, b: unknown) => a === b);
hb.registerHelper("pageTitle", (t: unknown, business: unknown) => pageTitle(String(t ?? ""), String(business ?? "")));
hb.registerHelper("inc", (n: unknown) => Number(n) + 1);
hb.registerHelper("plural", (n: unknown, one: string, many: string) => (Number(n) === 1 ? one : many));

const cache = new Map<string, Handlebars.TemplateDelegate>();

/** Files named "_<name>.html.hbs" in templates/pages are partials: {{> <name>}}. */
let partialsReady = false;
function registerPartials() {
  if (partialsReady) return;
  const dir = path.join(DIR, "pages");
  if (fs.existsSync(dir))
    for (const f of fs.readdirSync(dir)) {
      const m = /^_(.+)\.html\.hbs$/.exec(f);
      if (m) hb.registerPartial(m[1]!, fs.readFileSync(path.join(dir, f), "utf8"));
    }
  partialsReady = true;
}

/** Renders templates/<name>.hbs. Text templates (WhatsApp) are not HTML-escaped; `.html` ones are. */
export function render(name: string, data: Record<string, unknown>): string {
  registerPartials();
  let tpl = cache.get(name);
  if (!tpl) {
    const src = fs.readFileSync(path.join(DIR, `${name}.hbs`), "utf8").replace(/\r\n/g, "\n"); // Windows checkouts
    tpl = hb.compile(src, { noEscape: !name.endsWith(".html"), strict: false });
    cache.set(name, tpl);
  }
  // Drop blank lines left by {{#if}} blocks (at most one empty line in a row).
  return tpl(data).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * A public information page (templates/pages/<name>.html.hbs) inside the shared page layout
 * (templates/pages/layout.html.hbs: the shop's header and footer).
 */
export function renderPage(name: string, data: Record<string, unknown>): string {
  const body = render(`pages/${name}.html`, data);
  return render("pages/layout.html", { ...data, body });
}

/** Lists every template (used by tests to make sure all of them compile). */
export function templateNames(): string[] {
  const walk = (d: string, prefix = ""): string[] =>
    fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name), `${prefix}${e.name}/`) : e.name.endsWith(".hbs") && !e.name.startsWith("_") ? [`${prefix}${e.name.slice(0, -4)}`] : []));
  return walk(DIR);
}
