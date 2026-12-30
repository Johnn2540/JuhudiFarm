/**
 * Message templates (Handlebars, files in /templates). Edit the .hbs files to change any SMS, email,
 * WhatsApp text or the printable invoice: no code changes needed. Templates are cached after first use
 * (restart the server after editing them in production).
 *
 * Helpers: {{kes amount}} → "KSh 12,500" · {{date iso}} → "2 Dec 2026" · {{phone "+2547…"}} → "0712 345 678"
 *          {{#if (eq a b)}} · {{inc n}} (1-based numbering) · {{plural n "payment" "payments"}}
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Handlebars from "handlebars";
import { displayKenyanPhone } from "../lib/phone.ts";

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "templates");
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
hb.registerHelper("inc", (n: unknown) => Number(n) + 1);
hb.registerHelper("plural", (n: unknown, one: string, many: string) => (Number(n) === 1 ? one : many));

const cache = new Map<string, Handlebars.TemplateDelegate>();

/** Renders templates/<name>.hbs. Text templates (SMS/email/WhatsApp) are not HTML-escaped; `.html` ones are. */
export function render(name: string, data: Record<string, unknown>): string {
  let tpl = cache.get(name);
  if (!tpl) {
    const src = fs.readFileSync(path.join(DIR, `${name}.hbs`), "utf8");
    tpl = hb.compile(src, { noEscape: !name.endsWith(".html"), strict: false });
    cache.set(name, tpl);
  }
  // Collapse the whitespace that template line breaks add to one-line messages (SMS), keep it elsewhere.
  const out = tpl(data);
  return name.startsWith("sms/") ? out.replace(/\s+/g, " ").trim() : out.trim();
}

/** Lists every template (used by tests to make sure all of them compile). */
export function templateNames(): string[] {
  const walk = (d: string, prefix = ""): string[] =>
    fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name), `${prefix}${e.name}/`) : e.name.endsWith(".hbs") ? [`${prefix}${e.name.slice(0, -4)}`] : []));
  return walk(DIR);
}
