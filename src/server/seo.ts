/**
 * Search engines and AI assistants: structured data (schema.org JSON-LD), robots.txt and /llms.txt.
 * Everything comes from the live catalogue and Admin → Site settings, so it never goes out of date.
 */
import { slugify } from "../lib/slug.ts";
import { PLACES } from "../lib/places.ts";
import type { StoreCatalog, StoreProduct } from "./services/catalog.ts";
import type { Settings } from "./services/settings.ts";

/** Crawlers of AI search and assistants. They read the HTML the server sends (most do not run JavaScript). */
export const AI_CRAWLERS = ["OAI-SearchBot", "ChatGPT-User", "GPTBot", "PerplexityBot", "Perplexity-User", "ClaudeBot", "Claude-SearchBot", "Claude-User", "Google-Extended", "Applebot-Extended"];

const PRIVATE = ["/admin", "/api/"];

/**
 * robots.txt. AI crawlers are named so they are clearly welcome (a named group replaces "*" for that crawler,
 * so each group repeats the private paths).
 */
export function robotsTxt(baseUrl: string): string {
  const deny = PRIVATE.map((p) => `Disallow: ${p}`).join("\n");
  return [
    `User-agent: *\n${deny}`,
    `# AI search and assistants: welcome to read the shop\n${AI_CRAWLERS.map((b) => `User-agent: ${b}`).join("\n")}\nAllow: /\n${deny}`,
    `Sitemap: ${baseUrl}/sitemap.xml`,
  ].join("\n\n") + "\n";
}

/**
 * Search Console / Bing Webmaster ownership tags from Admin → Site settings ("" while none are set).
 * The codes are limited to letters, digits, "_" and "-" by the settings schema, so they are safe in HTML.
 */
export function verifyMeta(s: Settings): string {
  return [
    s.search.googleVerification && `<meta name="google-site-verification" content="${s.search.googleVerification}">`,
    s.search.bingVerification && `<meta name="msvalidate.01" content="${s.search.bingVerification}">`,
  ].filter(Boolean).join("");
}

/** "<script type=application/ld+json>" for one or more schema.org objects (safe inside HTML). */
export function ldScript(...items: object[]): string {
  const data = items.length === 1 ? { "@context": "https://schema.org", ...items[0] } : { "@context": "https://schema.org", "@graph": items };
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;
}

export const abs = (baseUrl: string, u: string) => (/^https?:\/\//.test(u) ? u : `${baseUrl}${u.startsWith("/") ? "" : "/"}${u}`);

/**
 * <title> text: the shop's name is added only when it fits, because Google cuts long titles off and the
 * product name and "Price in Kenya" matter more.
 */
export const pageTitle = (title: string, business: string) => (`${title} | ${business}`.length <= 65 ? `${title} | ${business}` : title);

/** Joins sentences while they fit in a search-result description; the first is always kept. */
export function metaDescription(parts: (string | false | null)[], max = 160): string {
  let out = "";
  for (const p of parts) if (p && (!out || out.length + 1 + p.length <= max)) out += (out ? " " : "") + p;
  return out;
}

const DAY_LD = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** "08:00" → "8:00 am", "13:30" → "1:30 pm", "12:00" → "12:00 pm". */
export function clock(t: string): string {
  const [h, m] = t.split(":").map(Number) as [number, number];
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

/**
 * Opening hours as lines for people (00:00–23:59 means open all day: schema.org's way of writing 24 hours), with days that share hours grouped:
 * ["Mon – Fri: 8:00 am – 6:00 pm", "Sat: 9:00 am – 2:00 pm", "Sun: Closed"]. Empty while no hours are set.
 */
export function hoursLines(s: Settings): string[] {
  const days = s.hours.days;
  if (days.every((d) => d === null)) return [];
  const allDay = (d: (typeof days)[number] | undefined) => !!d && d.opens === "00:00" && d.closes === "23:59";
  if (days.every(allDay)) return ["Open 24 hours, 7 days a week"];
  const key = (i: number) => (days[i] ? `${days[i]!.opens}-${days[i]!.closes}` : "closed");
  const out: string[] = [];
  for (let i = 0; i < 7; ) {
    let j = i;
    while (j + 1 < 7 && key(j + 1) === key(i)) j++;
    const label = i === j ? DAY_SHORT[i] : `${DAY_SHORT[i]} – ${DAY_SHORT[j]}`;
    const d = days[i];
    out.push(`${label}: ${allDay(d) ? "Open 24 hours" : d ? `${clock(d.opens)} – ${clock(d.closes)}` : "Closed"}`);
    i = j + 1;
  }
  return out;
}

/** schema.org opening hours: one entry per group of days with the same hours (closed days are left out). */
function openingHoursLd(s: Settings) {
  const groups = new Map<string, string[]>();
  s.hours.days.forEach((d, i) => {
    if (!d) return;
    const k = `${d.opens}-${d.closes}`;
    groups.set(k, [...(groups.get(k) ?? []), DAY_LD[i]!]);
  });
  return [...groups].map(([k, dayOfWeek]) => {
    const [opens, closes] = k.split("-");
    return { "@type": "OpeningHoursSpecification", dayOfWeek, opens, closes };
  });
}

const countryCode = (c: string) => ({ kenya: "KE" })[c.trim().toLowerCase()] ?? c;

/** The shop as a local business (Google's local results, maps and AI answers about "where to buy …"). */
export function storeLd(s: Settings, baseUrl: string, cats: { name: string; slug: string }[] = []): object {
  const sameAs = [...new Set([s.location.mapUrl, ...s.location.profiles])].filter((u) => !/google\.com\/maps\/search/.test(u)); // a search link is not the shop's own profile
  return {
    "@type": "Store",
    "@id": `${baseUrl}/#store`,
    name: s.business.name,
    slogan: s.business.tagline,
    description: `Farm machinery and equipment shop in ${s.location.area}, ${s.location.city}: tractors, chaff cutters, posho mills, water pumps, generators, solar kits, motorcycles, tuk-tuks and more, with delivery across ${s.location.country}.`,
    url: `${baseUrl}/`,
    logo: `${baseUrl}/juhudi-agro-logo.webp`,
    image: `${baseUrl}/products/chaff-cutter.jpeg`,
    telephone: s.contact.callPhoneE164,
    ...(s.contact.email ? { email: s.contact.email } : {}),
    address: { "@type": "PostalAddress", ...(s.location.street ? { streetAddress: s.location.street } : {}), addressLocality: s.location.area, addressRegion: s.location.city, addressCountry: countryCode(s.location.country) },
    ...(s.location.lat !== null && s.location.lng !== null ? { geo: { "@type": "GeoCoordinates", latitude: s.location.lat, longitude: s.location.lng } } : {}),
    hasMap: s.location.mapUrl,
    ...(hoursLines(s).length ? { openingHoursSpecification: openingHoursLd(s) } : {}),
    areaServed: [{ "@type": "Country", name: s.location.country }, ...PLACES.map((p) => ({ "@type": "City", name: p.name }))],
    currenciesAccepted: "KES",
    contactPoint: [
      { "@type": "ContactPoint", contactType: "sales", telephone: s.contact.callPhoneE164, areaServed: countryCode(s.location.country), availableLanguage: ["en", "sw"] },
      ...(s.contact.whatsappE164 && s.contact.whatsappE164 !== s.contact.callPhoneE164
        ? [{ "@type": "ContactPoint", contactType: "WhatsApp orders", telephone: s.contact.whatsappE164, url: `https://wa.me/${s.contact.whatsappE164.replace(/^\+/, "")}` }]
        : []),
    ],
    ...(sameAs.length ? { sameAs } : {}),
    ...(cats.length
      ? { hasOfferCatalog: { "@type": "OfferCatalog", name: `${s.business.name} products`, itemListElement: cats.map((c) => ({ "@type": "OfferCatalog", name: c.name, url: `${baseUrl}/c/${c.slug}` })) } }
      : {}),
  };
}

export function websiteLd(s: Settings, baseUrl: string): object {
  return { "@type": "WebSite", "@id": `${baseUrl}/#website`, name: s.business.name, url: `${baseUrl}/`, inLanguage: "en-KE", publisher: { "@id": `${baseUrl}/#store` } };
}

export function breadcrumbLd(items: [name: string, url: string][]): object {
  return { "@type": "BreadcrumbList", itemListElement: items.map(([name, item], i) => ({ "@type": "ListItem", position: i + 1, name, item })) };
}

/** Second-hand products carry a "Condition" specification starting with "Used"; everything else is sold new. */
export const isUsed = (p: StoreProduct) => Object.entries(p.specs ?? {}).some(([k, v]) => /^condition$/i.test(k.trim()) && /^(used|second[- ]?hand)/i.test(v.trim()));

/** Google Shopping does not take motor vehicles, so these categories stay out of the product feed. */
const NOT_IN_FEED = new Set(["Motorcycles", "Tuk-Tuks"]);

const AVAIL = { in: "InStock", low: "LimitedAvailability", out: "OutOfStock", ask: "BackOrder" } as const;

export function productLd(p: StoreProduct, s: Settings, baseUrl: string, description: string): object {
  const url = `${baseUrl}/p/${p.slug}`;
  const props = Object.entries(p.specs ?? {}).map(([name, value]) => ({ "@type": "PropertyValue", name, value }));
  const brand = Object.entries(p.specs ?? {}).find(([k]) => /^(brand|make|manufacturer)$/i.test(k.trim()))?.[1]?.trim();
  return {
    "@type": "Product",
    "@id": `${url}#product`,
    name: p.name,
    url,
    description,
    ...(p.image ? { image: abs(baseUrl, p.image) } : {}),
    category: p.category,
    ...(brand ? { brand: { "@type": "Brand", name: brand } } : {}),
    ...(props.length ? { additionalProperty: props } : {}),
    // A price only when the shop shows one: never invent prices for "Ask for price" products.
    ...(p.price !== null
      ? { offers: { "@type": "Offer", priceCurrency: "KES", price: p.price, availability: `https://schema.org/${AVAIL[p.stock]}`, itemCondition: `https://schema.org/${isUsed(p) ? "UsedCondition" : "NewCondition"}`, url, seller: { "@id": `${baseUrl}/#store` } } }
      : {}),
  };
}

/** The category a URL slug names (the category's own slug, or one made from its name). */
export function findCategory(catalog: StoreCatalog, slug: string) {
  return catalog.categories.find((c) => c.slug === slug) ?? catalog.categories.find((c) => slugify(c.name) === slug) ?? null;
}

export const categorySlug = (catalog: StoreCatalog, name: string) => catalog.categories.find((c) => c.name === name)?.slug ?? slugify(name);

/** A plain description for products the admin has not written one for yet (facts only). */
export function productSummary(p: StoreProduct, s: Settings): string {
  if (p.description?.trim()) return p.description.trim();
  return `${p.name}, available from ${s.business.name} in ${s.location.area}, ${s.location.city}. Ask us about it on ${s.contact.callPhoneDisplay}${s.contact.whatsappE164 ? " (calls and WhatsApp)" : ""}, visit our showroom, or order online with delivery across ${s.location.country}.`;
}

const STOCK_TEXT = { in: "In stock", low: "Few left", out: "Out of stock", ask: "Available on order" } as const;
export const stockText = (p: StoreProduct) => STOCK_TEXT[p.stock];

/**
 * /llms.txt: a short Markdown guide to the shop for AI assistants (https://llmstxt.org): who we are, how
 * to order, and links to every category and product page.
 */
export function llmsTxt(catalog: StoreCatalog, baseUrl: string, guides: { slug: string; title: string; description: string }[] = []): string {
  const s = catalog.settings;
  const i = s.installments;
  const kes = (n: number) => `KSh ${n.toLocaleString("en-KE")}`;
  const byCat = new Map<string, StoreProduct[]>();
  for (const p of catalog.products) byCat.set(p.category, [...(byCat.get(p.category) ?? []), p]);
  const lines = [
    `# ${s.business.name}`,
    "",
    `> ${s.business.name} sells farm machinery and equipment from its showroom in ${s.location.area}, ${s.location.city}, ${s.location.country}: tractors, chaff cutters, posho mills, water pumps, generators, solar kits, motorcycles, tuk-tuks and more. ${catalog.products.length} products in ${byCat.size} categories, with delivery to any county in ${s.location.country}.`,
    "",
    "## Contact and ordering",
    "",
    `- Phone: ${s.contact.callPhoneDisplay} (${s.contact.callPhoneE164})`,
    ...(s.contact.whatsappE164 ? [`- WhatsApp orders (no account needed): ${s.contact.whatsappDisplay}, https://wa.me/${s.contact.whatsappE164.replace(/^\+/, "")}`] : []),
    ...(s.contact.email ? [`- Email: ${s.contact.email}`] : []),
    `- Showroom: ${s.location.street ? `${s.location.street}, ` : ""}${s.location.area}, ${s.location.city}, ${s.location.country} (map: ${s.location.mapUrl}${s.location.lat !== null ? `; coordinates ${s.location.lat}, ${s.location.lng}` : ""})`,
    ...(hoursLines(s).length ? [`- Opening hours (East Africa Time): ${hoursLines(s).join("; ")}${s.hours.note ? `. ${s.hours.note}` : ""}`] : []),
    `- Website orders: add products to the cart at ${baseUrl}/ and check out with an account; every order gets an order number for tracking.`,
    "- Prices: shown on the product page where available; otherwise ask for a quote by phone or WhatsApp.",
    `- Delivery: to any county in ${s.location.country}; the cost depends on the location and the size of the machine and is confirmed before payment. Pickup from the showroom is also possible.`,
    ...(i.enabled
      ? [`- Lipa Mdogo Mdogo (pay in instalments): a deposit of at least ${i.minDepositPercent}%, then ${[i.allowWeekly && "weekly", i.allowMonthly && "monthly"].filter(Boolean).join(" or ")} payments over up to ${i.maxMonths} months, for orders from ${kes(i.minOrderKes)}. The machine is released once fully paid.`]
      : []),
    "",
    "## Pages",
    "",
    `- [Services](${baseUrl}/services): advice, showroom, ordering, Lipa Mdogo Mdogo, delivery and pickup`,
    `- [Delivery areas](${baseUrl}/delivery): all 47 counties, how delivery works`,
    ...PLACES.map((p) => `- [${p.title}](${baseUrl}/delivery/${p.slug}): ${p.intro}`),
    `- [Terms of service](${baseUrl}/terms)`,
    `- [Privacy policy](${baseUrl}/privacy)`,
    `- [Full details for AI assistants](${baseUrl}/llms-full.txt): every product with its description and specifications, and the buying guides in full`,
    "",
    ...(guides.length
      ? ["## Buying guides", "", ...guides.map((g) => `- [${g.title}](${baseUrl}/guides/${g.slug}): ${g.description}`), ""]
      : []),
    "## Categories",
    "",
    ...catalog.categories.filter((c) => byCat.get(c.name)?.length).map((c) => `- [${c.name}](${baseUrl}/c/${c.slug}): ${byCat.get(c.name)!.length} ${byCat.get(c.name)!.length === 1 ? "product" : "products"}`),
  ];
  for (const c of catalog.categories) {
    const ps = byCat.get(c.name);
    if (!ps?.length) continue;
    lines.push("", `## ${c.name}`, "", ...ps.map((p) => `- [${p.name}](${baseUrl}/p/${p.slug}): ${p.price !== null ? kes(p.price) : "ask for price"}, ${stockText(p).toLowerCase()}`));
  }
  return lines.join("\n") + "\n";
}

const xml = (v: string) =>
  v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const GOOGLE_AVAIL = { in: "in_stock", low: "in_stock", out: "out_of_stock", ask: "backorder" } as const;

/**
 * Google Merchant Center product feed (RSS 2.0 with the g: namespace): every product with a price shown in
 * the shop and a photo, so they can appear free in Google Shopping. "Ask for price" products are left out:
 * Google needs a price, and the shop never publishes hidden ones. Prices and stock match the product pages.
 */
export function merchantFeed(catalog: StoreCatalog, baseUrl: string, now = new Date()): string {
  const s = catalog.settings;
  const ready = new Date(now.getTime() + 3 * 3600_000 + s.search.orderLeadDays * 86_400_000).toISOString().slice(0, 10);
  const tag = (k: string, v: string | number) => `<g:${k}>${xml(String(v))}</g:${k}>`;
  const items = catalog.products
    .filter((p) => p.price !== null && p.price > 0 && p.image && !NOT_IN_FEED.has(p.category))
    .map((p) => {
      const sale = p.oldPrice !== null && p.oldPrice > p.price!;
      const desc = productSummary(p, s).replace(/\s+/g, " ").slice(0, 4990);
      return [
        "<item>",
        tag("id", p.uuid),
        tag("title", p.name.slice(0, 150)),
        tag("description", desc),
        tag("link", `${baseUrl}/p/${p.slug}`),
        tag("image_link", abs(baseUrl, p.image)),
        tag("availability", GOOGLE_AVAIL[p.stock]),
        ...(p.stock === "ask" ? [tag("availability_date", `${ready}T09:00+0300`)] : []),
        tag("price", `${(sale ? p.oldPrice! : p.price!).toFixed(2)} KES`),
        ...(sale ? [tag("sale_price", `${p.price!.toFixed(2)} KES`)] : []),
        tag("condition", isUsed(p) ? "used" : "new"),
        tag("identifier_exists", "no"),
        tag("product_type", p.category),
        "</item>",
      ].join("");
    });
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel>`,
    `<title>${xml(s.business.name)}</title><link>${xml(baseUrl)}/</link>`,
    `<description>${xml(`Farm machinery and equipment from ${s.business.name}, ${s.location.area}, ${s.location.city}, ${s.location.country}`)}</description>`,
    ...items,
    `</channel></rss>`,
    "",
  ].join("\n");
}

/**
 * /llms-full.txt: everything in /llms.txt, plus each product's description and specifications and the full text
 * of the buying guides, so an AI assistant can answer detailed questions from one file.
 */
export function llmsFullTxt(catalog: StoreCatalog, baseUrl: string, guides: { slug: string; title: string; description: string; body: string }[] = []): string {
  const s = catalog.settings;
  const kes = (n: number) => `KSh ${n.toLocaleString("en-KE")}`;
  const head = llmsTxt(catalog, baseUrl, guides).split("\n## Categories")[0]!.trimEnd();
  const lines = [head, ""];
  for (const c of catalog.categories) {
    const ps = catalog.products.filter((p) => p.category === c.name);
    if (!ps.length) continue;
    lines.push(`## ${c.name}`, "", `Category page: ${baseUrl}/c/${c.slug}`, "");
    for (const p of ps) {
      lines.push(`### ${p.name}`, "", `- Page: ${baseUrl}/p/${p.slug}`, `- Price: ${p.price !== null ? kes(p.price) : "ask for price"}${p.price !== null && p.oldPrice !== null && p.oldPrice > p.price ? ` (was ${kes(p.oldPrice)})` : ""}`, `- Availability: ${stockText(p).toLowerCase()}`);
      for (const [k, v] of Object.entries(p.specs ?? {})) lines.push(`- ${k}: ${v}`);
      lines.push("", productSummary(p, s), "");
    }
  }
  if (guides.length) {
    lines.push("## Buying guides in full", "");
    for (const g of guides) lines.push(`### ${g.title}`, "", `Page: ${baseUrl}/guides/${g.slug}`, "", g.body.trim().replace(/^(#{2,3}) /gm, "#### "), "");
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n") + "\n";
}
