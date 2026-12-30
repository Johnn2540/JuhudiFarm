/**
 * End-to-end API tests: the real Hono app + Better Auth + services against Postgres (PGlite),
 * with Cloudinary stubs. No network access needed.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { and, eq } from "drizzle-orm";
import * as schema from "../src/db/schema.ts";
import { seed, type Catalog } from "../src/db/seed.ts";
import type { AnyDb } from "../src/db/types.ts";
import { loadConfig } from "../src/server/config.ts";
import { cloudinarySignature, createStorage } from "../src/server/storage.ts";
import { createAuth, createStaffUser } from "../src/server/auth.ts";
import { createApp } from "../src/server/app.ts";
import { resetRateLimits } from "../src/server/rate-limit.ts";
import { invalidateCatalog } from "../src/server/services/catalog.ts";
import { KENYA_COUNTIES } from "../src/server/services/orders.ts";
import { PLACES, REGIONS } from "../src/lib/places.ts";
import { parseSpecs } from "../src/lib/specs.ts";
import { isUsed, merchantFeed, metaDescription, pageTitle, productLd } from "../src/server/seo.ts";
import { indexNowEnabled, indexNowKey, submitIndexNow } from "../src/server/indexnow.ts";

const BASE = "http://127.0.0.1:8080";
const client = new PGlite({ extensions: { pg_trgm, pgcrypto } });
const db = drizzle(client, { schema }) as unknown as AnyDb;
const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "juhudi-uploads-"));

const cfg = loadConfig({
  NODE_ENV: "test",
  BASE_URL: BASE,
  SITE_DIR: "./public",
  UPLOAD_DIR: uploadDir,
  STORAGE: "local",
});
const auth = createAuth(db, cfg);
const app = createApp({ db, auth, cfg, storage: createStorage(cfg) });

/** Minimal cookie-keeping client. */
function agent() {
  const jar = new Map<string, string>();
  return async (p: string, init: RequestInit & { json?: unknown } = {}) => {
    const headers = new Headers(init.headers);
    headers.set("Origin", BASE);
    if (jar.size) headers.set("Cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
    let body = init.body;
    if (init.json !== undefined) {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(init.json);
    }
    const res = await app.request(BASE + p, { ...init, headers, body });
    for (const sc of res.headers.getSetCookie()) {
      const [kv] = sc.split(";");
      const i = kv!.indexOf("=");
      jar.set(kv!.slice(0, i), kv!.slice(i + 1));
    }
    return res;
  };
}

const CATALOG = JSON.parse(fs.readFileSync("data/catalog.json", "utf8")) as Catalog;
const N = CATALOG.products.length;
const C = CATALOG.categories.length;
const inCategory = (name: string) => CATALOG.products.filter((p) => p.category === name).length;

let products: { id: string; uuid: string; slug: string; name: string; price: number | null; category: string }[] = [];

before(async () => {
  await migrate(drizzle(client, { schema }), { migrationsFolder: "./drizzle" });
  await seed(db, JSON.parse(fs.readFileSync("data/catalog.json", "utf8")) as Catalog);
  await createStaffUser(auth, { name: "Admin", email: "admin@juhudi.test", password: "admin-password-123", role: "admin" });
  await createStaffUser(auth, { name: "Staff", email: "staff@juhudi.test", password: "staff-password-123", role: "staff" });
});
after(async () => {
  await client.close();
  fs.rmSync(uploadDir, { recursive: true, force: true });
});

async function signIn(email: string, password: string) {
  const a = agent();
  const res = await a("/api/auth/sign-in/email", { method: "POST", json: { email, password } });
  assert.equal(res.status, 200, await res.clone().text());
  return a;
}

describe("storefront", () => {
  test("catalog returns all products, categories and settings", async () => {
    const res = await agent()("/api/catalog");
    assert.equal(res.status, 200);
    const j = (await res.json()) as { products: typeof products; categories: unknown[]; settings: { contact: { callPhoneDisplay: string } } };
    assert.equal(j.products.length, N);
    assert.equal(j.categories.length, C);
    assert.equal(j.settings.contact.callPhoneDisplay, "0787 769 729");
    products = j.products;
  });

  test("product page is rendered on the server: title, heading, links and structured data, readable without JavaScript", async () => {
    const p = products.find((x) => x.price !== null)!;
    const res = await agent()(`/p/${p.slug}`);
    assert.equal(res.status, 200);
    const html = await res.text();
    const name = p.name.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
    const full = `${p.name} Price in Kenya | Juhudi Farm`;
    assert.ok(html.includes(`<title>${name} Price in Kenya${full.length <= 65 ? " | Juhudi Farm" : ""}</title>`));
    assert.ok(html.includes(`<h1>${name}</h1>`));
    assert.ok(html.includes(`<link rel="canonical" href="${BASE}/p/${p.slug}">`));
    assert.ok(html.includes('class="jx-header"') && html.includes('class="jx-foot"'));
    assert.ok(html.includes(`href="/?p=${p.slug}"`), "Order online opens the product in the shop");
    assert.match(html, /href="https:\/\/wa\.me\/254787769729\?text(=|&#x3D;)Hello/, "WhatsApp order link");
    assert.ok(!html.includes('<script class="$tsr"'), "a page of its own, not the shop shell");
    const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)![1]!);
    const types = (ld["@graph"] as { "@type": string }[]).map((x) => x["@type"]);
    assert.deepEqual(types, ["Store", "WebSite", "Product", "BreadcrumbList", "FAQPage"]);
    const prod = ld["@graph"][2];
    assert.equal(prod.offers.price, p.price);
    assert.equal(prod.offers.priceCurrency, "KES");
    assert.equal(prod.offers.itemCondition, "https://schema.org/NewCondition");
    // Questions and answers: visible on the page and in the structured data, with the real price.
    const faq = ld["@graph"][4].mainEntity as { name: string; acceptedAnswer: { text: string } }[];
    assert.equal(faq[0]!.name, `How much is the ${p.name} in Kenya?`);
    assert.ok(faq[0]!.acceptedAnswer.text.includes(`KSh ${p.price!.toLocaleString("en-KE")}`), faq[0]!.acceptedAnswer.text);
    assert.ok(faq.some((f) => f.name.startsWith("Do you deliver")));
    assert.ok(html.includes(`Questions about the ${name}`));
    assert.ok(!faq.some((f) => /<|&amp;/.test(f.acceptedAnswer.text)), "plain text answers in structured data");
    assert.ok(html.includes('<meta property="og:locale" content="en_KE">'));
    assert.match(prod.image, /^http/);
    const crumbs = ld["@graph"][3].itemListElement.map((x: { item: string }) => x.item);
    assert.ok(crumbs[1].startsWith(`${BASE}/c/`), crumbs[1]);
  });

  test("unknown product and category addresses answer 404", async () => {
    assert.equal((await agent()("/p/no-such-product")).status, 404);
    assert.equal((await agent()("/c/no-such-category")).status, 404);
  });

  test("category page lists its products as links, with buying questions and other categories", async () => {
    const res = await agent()("/c/chaff-cutters");
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes("<h1>Chaff Cutters</h1>"));
    assert.ok(html.includes(`<link rel="canonical" href="${BASE}/c/chaff-cutters">`));
    const mine = products.filter((x) => x.category === "Chaff Cutters");
    assert.ok(mine.length > 0);
    for (const p of mine) assert.ok(html.includes(`href="/p/${p.slug}"`), p.slug);
    assert.ok(html.includes("Do you deliver?") && html.includes("Lipa Mdogo Mdogo"));
    assert.ok(html.includes('href="/c/tractors"'), "links to other categories");
    assert.match(html, /"@type":"CollectionPage"/);
    assert.match(html, /<title>Chaff Cutters for Sale in Kenya: Prices in Nairobi \| Juhudi Farm<\/title>/);
    const graph = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)![1]!)["@graph"] as { "@type": string; mainEntity: { name: string; acceptedAnswer: { text: string } }[] }[];
    const faq = graph.find((x) => x["@type"] === "FAQPage")!.mainEntity;
    const prices = mine.filter((x) => x.price !== null).map((x) => x.price!);
    if (prices.length) assert.ok(faq[0]!.acceptedAnswer.text.includes(`KSh ${Math.min(...prices).toLocaleString("en-KE")}`), "price range answer");
    assert.ok(faq.some((f) => f.name === "Do you deliver?"));
    // Trailing slash: one address per page.
    assert.equal((await agent()("/c/chaff-cutters/")).status, 301);
  });

  test("homepage: canonical address, absolute share image and the business's structured data", async () => {
    const html = await (await agent()("/")).text();
    assert.ok(html.includes(`<link rel="canonical" href="${BASE}/">`));
    assert.ok(html.includes(`<meta property="og:image" content="${BASE}/products/chaff-cutter.jpeg">`));
    assert.equal((html.match(/property="og:image"/g) ?? []).length, 1);
    const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)![1]!);
    const store = ld["@graph"][0];
    assert.equal(store["@type"], "Store");
    assert.equal(store.telephone, "+254787769729");
    assert.ok(store.hasOfferCatalog.itemListElement.some((x: { url: string }) => x.url === `${BASE}/c/chaff-cutters`), "the shop lists its categories");
    assert.ok(html.includes('<a href="/delivery">Delivery areas</a>'), "homepage links to the delivery areas");
    assert.match(html, /<title>[^<]*Kenya[^<]*<\/title>/);
    assert.equal(store.address.addressLocality, "Mlolongo");
    assert.equal(store.address.addressCountry, "KE");
    // The shop links to product and category pages (crawlable), not only to buttons.
    assert.match(html, /<a href="\/p\/[a-z0-9-]+" class="jc-imgb"/);
    assert.match(html, /<a href="\/c\/[a-z0-9-]+" class="jx-cat"/);
  });

  test("robots.txt welcomes AI search crawlers but keeps them out of the admin and the API", async () => {
    const txt = await (await agent()("/robots.txt")).text();
    for (const bot of ["OAI-SearchBot", "GPTBot", "PerplexityBot", "ClaudeBot", "Google-Extended"]) assert.ok(txt.includes(`User-agent: ${bot}`), bot);
    assert.equal((txt.match(/Disallow: \/admin/g) ?? []).length, 2);
    assert.equal((txt.match(/Disallow: \/api\//g) ?? []).length, 2);
    assert.ok(txt.includes(`Sitemap: ${BASE}/sitemap.xml`));
  });

  test("llms.txt summarises the shop for AI assistants, with links to every category and product", async () => {
    const res = await agent()("/llms.txt");
    assert.match(res.headers.get("content-type")!, /text\/markdown/);
    const md = await res.text();
    assert.ok(md.startsWith("# Juhudi Farm\n"));
    assert.ok(md.includes("0787 769 729") && md.includes("Mlolongo") && md.includes("Lipa Mdogo Mdogo"));
    assert.ok(md.includes(`(${BASE}/c/tractors)`));
    for (const p of products) assert.ok(md.includes(`(${BASE}/p/${p.slug})`), p.slug);
  });

  test("sitemap lists the homepage, the information pages, every category with products and every product page", async () => {
    const xml = await (await agent()("/sitemap.xml")).text();
    const cats = new Set(products.map((p) => p.category)).size;
    assert.equal((xml.match(/<url>/g) ?? []).length, N + 4 + cats + 1 + 4 + 1 + PLACES.length, "+ /guides, the 4 built-in guides, /delivery and its places");
    assert.ok(xml.includes(`<loc>${BASE}/guides/how-to-choose-a-chaff-cutter</loc><lastmod>`));
    for (const p of ["services", "terms", "privacy"]) assert.ok(xml.includes(`<loc>${BASE}/${p}</loc>`), p);
    assert.ok(xml.includes(`<loc>${BASE}/c/chaff-cutters</loc><lastmod>`), "categories carry the date their newest product changed");
    assert.ok(xml.includes('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"'));
    assert.match(xml, new RegExp(`<loc>${BASE}/p/[a-z0-9-]+</loc>(<lastmod>[^<]+</lastmod>)?<image:image><image:loc>https?://`), "product photos for Google Images");
  });

  test("llms-full.txt gives AI assistants every product's details and the buying guides in full", async () => {
    const res = await agent()("/llms-full.txt");
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type")!, /text\/markdown/);
    const md = await res.text();
    assert.ok(md.startsWith("# Juhudi Farm\n"));
    assert.ok(md.includes("## Buying guides in full") && md.includes("### How to choose a chaff cutter for your dairy farm"));
    const p = products.find((x) => x.price !== null)!;
    assert.ok(md.includes(`### ${p.name}\n\n- Page: ${BASE}/p/${p.slug}\n- Price: KSh ${p.price!.toLocaleString("en-KE")}`), p.slug);
    assert.ok(!/\n\n\n/.test(md));
    assert.ok((await (await agent()("/llms.txt")).text()).includes(`(${BASE}/llms-full.txt)`));
  });

  test("IndexNow: ownership key file, and only the live site submits pages", async () => {
    const key = indexNowKey(cfg);
    assert.match(key, /^[0-9a-f]{32}$/);
    const res = await agent()(`/${key}.txt`);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), key);
    assert.equal(indexNowEnabled(cfg), false, "tests and local copies never submit");
    assert.equal(indexNowEnabled({ NODE_ENV: "production", BASE_URL: "https://juhudi-farm-abc.vercel.app" }), false, "nor preview deployments");
    const live = { NODE_ENV: "production" as const, BASE_URL: "https://www.juhudifarm.co.ke", BETTER_AUTH_SECRET: "x".repeat(40) };
    let sent: { url: string; body: { host: string; key: string; keyLocation: string; urlList: string[] } } | null = null;
    const fake = (async (url: string, init: RequestInit) => {
      sent = { url, body: JSON.parse(init.body as string) };
      return new Response(null, { status: 202 });
    }) as unknown as typeof fetch;
    const r = await submitIndexNow(live, ["https://www.juhudifarm.co.ke/p/a", "https://www.juhudifarm.co.ke/p/a", "https://evil.example/p/b"], fake);
    assert.deepEqual(r, { sent: 1, status: 202 });
    assert.equal(sent!.url, "https://api.indexnow.org/indexnow");
    assert.deepEqual(sent!.body.urlList, ["https://www.juhudifarm.co.ke/p/a"], "deduplicated, own site only");
    assert.equal(sent!.body.keyLocation, `https://www.juhudifarm.co.ke/${indexNowKey(live)}.txt`);
    const down = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    assert.equal((await submitIndexNow(live, ["https://www.juhudifarm.co.ke/"], down)).sent, 0, "never throws");
  });

  test("information pages: services, terms and privacy render with the shop's header, footer and live settings", async () => {
    for (const [p, title] of [["services", "Our services"], ["terms", "Terms of service"], ["privacy", "Privacy policy"]] as const) {
      const res = await agent()(`/${p}`);
      assert.equal(res.status, 200, p);
      assert.match(res.headers.get("content-type")!, /text\/html/);
      const html = await res.text();
      assert.ok(html.includes(`<title>${title} | Juhudi Farm</title>`), p);
      assert.ok(html.includes(`<link rel="canonical" href="${BASE}/${p}">`), p);
      assert.match(html, /<link rel="stylesheet" href="\/assets\/styles-cA_f1dir\.css(\?v=[a-z0-9]+)?">/);
      assert.ok(html.includes('class="jx-header"') && html.includes('class="jx-foot"'), p);
      assert.ok(html.includes('href="tel:+254787769729"') && html.includes("Mlolongo"), p);
      assert.ok(html.includes('href="/terms"') && html.includes('href="/privacy"'), p);
      assert.equal((html.match(/<h1>/g) ?? []).length, 1, p);
      assert.ok(!/\{\{|\[object Object\]|undefined/.test(html), `${p}: template left-overs`);
    }
    const svc = await (await agent()("/services")).text();
    assert.match(svc, /At least 30% of the order/);
    assert.match(svc, /KSh 10,000/);
    assert.ok(svc.includes('href="/c/chaff-cutters"'), "category chips open the category pages");
    const terms = await (await agent()("/terms")).text();
    const nums = [...terms.matchAll(/<h2 id="[^"]+">(\d+)\./g)].map((m) => Number(m[1]));
    assert.deepEqual(nums, nums.map((_, i) => i + 1), "terms sections numbered in order");
    const privacy = await (await agent()("/privacy")).text();
    assert.match(privacy, /Data Protection Act, 2019/);
    assert.match(privacy, /api-services-user-data-policy/);
    assert.equal((await agent()("/terms/")).headers.get("location"), "/terms");
  });

  test("delivery areas: all 47 counties, and a different page for the showroom's town and each major city", async () => {
    assert.deepEqual(REGIONS.flatMap((r) => r.counties).sort(), [...KENYA_COUNTIES].sort(), "every county exactly once");
    const hub = await (await agent()("/delivery")).text();
    for (const x of ["Turkana", "Lamu", "Murang&#x27;a"]) assert.ok(hub.includes(x), x);
    const catSlugs = new Set((await (await agent()("/api/catalog")).json() as { categories: { slug: string }[] }).categories.map((x) => x.slug));
    const md = await (await agent()("/llms.txt")).text();
    const titles = new Set<string>();
    for (const p of PLACES) {
      for (const n of p.needs) assert.ok(catSlugs.has(n.slug), `${p.slug}: ${n.slug}`);
      const res = await agent()(`/delivery/${p.slug}`);
      assert.equal(res.status, 200, p.slug);
      const html = await res.text();
      assert.ok(hub.includes(`href="/delivery/${p.slug}"`), p.slug);
      assert.ok(md.includes(`${BASE}/delivery/${p.slug}`), p.slug);
      assert.ok(html.includes(`<link rel="canonical" href="${BASE}/delivery/${p.slug}">`));
      assert.equal((html.match(/<h1>/g) ?? []).length, 1);
      assert.ok(!/\{\{|\[object Object\]|undefined|null/.test(html.replace(/<script[\s\S]*?<\/script>/g, "")), `${p.slug}: template left-overs`);
      const title = /<title>([^<]*)/.exec(html)![1]!;
      assert.ok(title.includes(p.name) && title.length <= 65, title);
      titles.add(title);
      const types = (JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)![1]!)["@graph"] as { "@type": string }[]).map((x) => x["@type"]);
      assert.deepEqual(types, ["Store", "WebSite", p.showroom ? "WebPage" : "Service", "BreadcrumbList", "FAQPage"]);
      if (!p.showroom) assert.ok(html.includes("Our showroom is in Mlolongo"), "never claims a branch");
      assert.ok(html.includes('href="/p/'), "machines to buy");
    }
    assert.equal(titles.size, PLACES.length);
    assert.equal((await agent()("/delivery/atlantis")).status, 404);
    assert.equal((await agent()("/delivery/nakuru/")).headers.get("location"), "/delivery/nakuru");
  });

  test("used products are never presented to Google as new, and vehicles stay out of the Shopping feed", async () => {
    const cat = (await (await agent()("/api/catalog")).json()) as Parameters<typeof merchantFeed>[0];
    const base = { ...cat.products.find((x) => x.price !== null && x.image)!, category: "Tools & Equipment" };
    const used = { ...base, specs: { Condition: "Used, good condition" } };
    assert.equal(isUsed(used), true);
    assert.equal(isUsed({ ...base, specs: { Condition: "New" } }), false);
    assert.match(JSON.stringify(productLd(used, cat.settings, BASE, "x")), /UsedCondition/);
    assert.match(merchantFeed({ ...cat, products: [used] }, BASE), /<g:condition>used</);
    assert.ok(!merchantFeed({ ...cat, products: [{ ...base, category: "Motorcycles" }] }, BASE).includes("<item>"));
  });

  test("search titles and descriptions fit, and specs can be written in one CSV cell", () => {
    assert.equal(pageTitle("Short", "Juhudi Farm"), "Short | Juhudi Farm");
    assert.equal(pageTitle("x".repeat(60), "Juhudi Farm"), "x".repeat(60));
    assert.equal(metaDescription(["One.", false, "x".repeat(200), "Two."]), "One. Two.");
    assert.deepEqual(parseSpecs("Power: 7.5 HP; Ratio: 1:2"), { Power: "7.5 HP", Ratio: "1:2" });
    assert.deepEqual(parseSpecs("Power: 7.5 HP\nUse: hay; straw"), { Power: "7.5 HP", Use: "hay; straw" });
    assert.throws(() => parseSpecs("7.5 HP"), /specs must look like/);
  });

  test("Google Shopping feed: priced products with photos, prices and stock as on the product pages", async () => {
    const res = await agent()("/merchant-feed.xml");
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type")!, /application\/xml/);
    const xml = await res.text();
    assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
    assert.ok(xml.includes('xmlns:g="http://base.google.com/ns/1.0"'));
    const items = xml.match(/<item>.*?<\/item>/g) ?? [];
    const priced = products.filter((p) => p.price !== null && p.price > 0);
    assert.ok(items.length > 0 && items.length <= priced.length, `${items.length} items`);
    for (const p of products.filter((x) => x.price === null)) assert.ok(!xml.includes(`/p/${p.slug}<`), `no ask-for-price product: ${p.slug}`);
    const p = priced.find((x) => xml.includes(`<g:link>${BASE}/p/${x.slug}</g:link>`))!;
    const item = items.find((x) => x.includes(`<g:link>${BASE}/p/${p.slug}</g:link>`))!;
    assert.ok(item.includes(`<g:id>${p.uuid}</g:id>`));
    assert.ok(item.includes(`<g:price>${p.price!.toFixed(2)} KES</g:price>`) || item.includes(`<g:sale_price>${p.price!.toFixed(2)} KES</g:sale_price>`));
    assert.match(item, /<g:image_link>http:\/\/127\.0\.0\.1:8080\/[^<]+<\/g:image_link>/);
    assert.match(item, /<g:availability>(in_stock|out_of_stock|backorder)<\/g:availability>/);
    if (item.includes("backorder")) assert.match(item, /<g:availability_date>\d{4}-\d{2}-\d{2}T09:00\+0300<\/g:availability_date>/);
    assert.ok(item.includes("<g:condition>new</g:condition>") && item.includes("<g:identifier_exists>no</g:identifier_exists>"));
    assert.ok(!/&(?!amp;|lt;|gt;|quot;|apos;)/.test(xml), "every & escaped");
  });

  test("buying guides: list, article with matching products, links from category and product pages, llms.txt", async () => {
    const list = await agent()("/guides");
    assert.equal(list.status, 200);
    const lh = await list.text();
    assert.ok(lh.includes("<title>Buying guides for farm machinery | Juhudi Farm</title>"));
    for (const slug of ["how-to-choose-a-chaff-cutter", "how-to-choose-a-water-pump", "what-size-generator-do-i-need", "starting-a-posho-mill-business"]) assert.ok(lh.includes(`href="/guides/${slug}"`), slug);

    const res = await agent()("/guides/how-to-choose-a-chaff-cutter");
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes("<title>How to choose a chaff cutter for your dairy farm | Juhudi Farm</title>"));
    assert.ok(html.includes(`<link rel="canonical" href="${BASE}/guides/how-to-choose-a-chaff-cutter">`));
    assert.equal((html.match(/<h1>/g) ?? []).length, 1);
    assert.ok(html.includes('<h2 id="1-choose-the-power-source">1. Choose the power source</h2>'));
    assert.ok(html.includes("<strong>Electric</strong>") && html.includes('<a href="/c/chaff-cutters">chaff cutters</a>'));
    assert.ok(html.includes('class="jx-guide-toc"'), "table of contents");
    const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)![1]!)["@graph"];
    const art = ld.find((x: { "@type": string }) => x["@type"] === "Article");
    assert.equal(art.headline, "How to choose a chaff cutter for your dairy farm");
    assert.equal(art.publisher["@id"], `${BASE}/#store`);
    const chaff = products.filter((p) => p.category === "Chaff Cutters");
    assert.ok(chaff.some((p) => html.includes(`href="/p/${p.slug}"`)), "shows chaff cutters");
    assert.ok(html.includes('href="/guides/how-to-choose-a-water-pump"'), "links other guides");
    assert.ok(!/\{\{|\[object Object\]|undefined/.test(html), "template left-overs");

    assert.ok((await (await agent()("/c/chaff-cutters")).text()).includes('href="/guides/how-to-choose-a-chaff-cutter"'), "category links its guide");
    assert.ok((await (await agent()(`/p/${chaff[0]!.slug}`)).text()).includes('href="/guides/how-to-choose-a-chaff-cutter"'), "product links its guide");
    assert.ok((await (await agent()("/services")).text()).includes('href="/guides"'), "nav and footer link the guides");
    assert.ok((await (await agent()("/llms.txt")).text()).includes(`[How to choose a chaff cutter for your dairy farm](${BASE}/guides/how-to-choose-a-chaff-cutter)`));
    assert.equal((await agent()("/guides/no-such-guide")).status, 404);
    assert.equal((await agent()("/guides/how-to-choose-a-chaff-cutter/")).headers.get("location"), "/guides/how-to-choose-a-chaff-cutter");
  });

  test("terms number their sections correctly when Lipa Mdogo Mdogo is switched off", async () => {
    const [row] = await db.select().from(schema.siteSettings).where(eq(schema.siteSettings.key, "installments"));
    const v = row!.value as Record<string, unknown>;
    await db.update(schema.siteSettings).set({ value: { ...v, enabled: false } }).where(eq(schema.siteSettings.key, "installments"));
    invalidateCatalog();
    try {
      const terms = await (await agent()("/terms")).text();
      assert.ok(!terms.includes('id="lipa-mdogo-mdogo"'));
      const nums = [...terms.matchAll(/<h2 id="[^"]+">(\d+)\./g)].map((m) => Number(m[1]));
      assert.deepEqual(nums, nums.map((_, i) => i + 1));
      assert.ok(!(await (await agent()("/services")).text()).includes("Lipa Mdogo Mdogo</h2>"));
    } finally {
      await db.update(schema.siteSettings).set({ value: v }).where(eq(schema.siteSettings.key, "installments"));
      invalidateCatalog();
    }
  });
});

describe("placing orders", () => {
  test("validation: delivery needs county and town; phone must be Kenyan", async () => {
    const res = await agent()("/api/orders", { method: "POST", json: { items: [{ id: products[0]!.id, qty: 1 }], customer: { name: "Jane", phone: "12345" }, fulfilment: "delivery" } });
    assert.equal(res.status, 400);
    const j = (await res.json()) as { issues: { path: string }[] };
    assert.deepEqual(j.issues.map((i) => i.path).sort(), ["county", "customer.phone", "town"]);
  });

  test("bots filling the honeypot are rejected", async () => {
    const res = await agent()("/api/orders", { method: "POST", json: { items: [{ id: products[0]!.id, qty: 1 }], customer: { name: "Bot", phone: "0712345678" }, fulfilment: "pickup", website: "spam" } });
    assert.equal(res.status, 400);
  });

  test("price-on-request items cannot be ordered online", async () => {
    const ask = products.find((p) => p.price === null)!;
    const res = await agent()("/api/orders", { method: "POST", json: { items: [{ id: ask.id, qty: 1 }], customer: { name: "Jane", phone: "0712345678" }, fulfilment: "pickup", channel: "whatsapp" } });
    assert.equal(res.status, 409);
  });

  test("a WhatsApp order needs no account, uses database prices, merges lines and returns the message for the shop's number", async () => {
    const p = products.find((x) => x.price !== null)!;
    const res = await agent()("/api/orders", {
      method: "POST",
      json: { items: [{ id: p.id, qty: 1, price: 1 }, { id: p.id, qty: 2 }], customer: { name: "Jane Wanjiku", phone: "0712 345 678" }, fulfilment: "delivery", county: "Nairobi", town: "Mlolongo", channel: "whatsapp" },
    });
    assert.equal(res.status, 201, await res.clone().text());
    const j = (await res.json()) as { ref: string; subtotalKes: number; items: { qty: number }[]; whatsappText: string; whatsappTo: string };
    assert.match(j.ref, /^JUH-\d{6}-[2-9A-HJKMNP-Z]{4}$/);
    assert.equal(j.subtotalKes, p.price! * 3);
    assert.equal(j.items.length, 1);
    assert.equal(j.whatsappTo, "254787769729");
    assert.ok(j.whatsappText.includes(j.ref));
    assert.ok(j.whatsappText.includes(`3 × KSh ${p.price!.toLocaleString("en-KE")}`), j.whatsappText);
    assert.match(j.whatsappText, /Name: Jane Wanjiku\nPhone: 0712 345 678/);
    const [o] = await db.select().from(schema.orders).where(eq(schema.orders.ref, j.ref));
    assert.equal(o!.source, "whatsapp");
    assert.equal(o!.userId, null);
  });

  test("a website order needs a signed-in account", async () => {
    const p = products.find((x) => x.price !== null)!;
    const res = await agent()("/api/orders", { method: "POST", json: { items: [{ id: p.id, qty: 1 }], customer: { name: "Jane", phone: "0712345678" }, fulfilment: "pickup", channel: "app" } });
    assert.equal(res.status, 401);
    assert.match(((await res.json()) as { error: string }).error, /sign in/i);
  });

  test("customers can track an order with reference + phone", async () => {
    const [o] = await db.select().from(schema.orders).limit(1);
    const ok = await agent()(`/api/orders/lookup?ref=${o!.ref}&phone=0712345678`);
    assert.equal(ok.status, 200);
    assert.equal(((await ok.json()) as { statusLabel: string }).statusLabel, "New");
    assert.equal((await agent()(`/api/orders/lookup?ref=${o!.ref}&phone=0799999999`)).status, 404);
  });

  test("call-back requests are saved", async () => {
    const res = await agent()("/api/inquiries", { method: "POST", json: { productId: products[0]!.id, name: "Peter", phone: "0722000111", message: "Is it in stock?" } });
    assert.equal(res.status, 201);
    assert.equal((await db.select().from(schema.inquiries)).length, 1);
  });
});

describe("admin access", () => {
  test("admin API needs a signed-in staff member", async () => {
    assert.equal((await agent()("/api/admin/stats")).status, 401);
  });

  test("wrong password is rejected", async () => {
    const res = await agent()("/api/auth/sign-in/email", { method: "POST", json: { email: "admin@juhudi.test", password: "nope-nope-nope" } });
    assert.equal(res.status, 401);
  });

  test("sign-up creates customers only: they cannot reach the admin or make themselves staff", async () => {
    const a = agent();
    const res = await a("/api/auth/sign-up/email", { method: "POST", json: { email: "Sneaky@Example.test", password: "password-123", name: "Sneaky", role: "admin" } });
    assert.equal(res.status, 200, await res.clone().text());
    const [u] = await db.select().from(schema.user).where(eq(schema.user.email, "sneaky@example.test"));
    assert.equal(u!.role, "customer");
    assert.equal((await a("/api/admin/stats")).status, 403);
    assert.equal((await a("/api/admin/orders")).status, 403);
    const dup = await agent()("/api/auth/sign-up/email", { method: "POST", json: { email: "sneaky@example.test", password: "password-456", name: "Again" } });
    assert.notEqual(dup.status, 200, "an email can only have one account");
    const short = await agent()("/api/auth/sign-up/email", { method: "POST", json: { email: "short@example.test", password: "1234567", name: "Short" } });
    assert.notEqual(short.status, 200, "passwords need 8 characters");
  });

  test("staff can use the dashboard but not manage users or settings", async () => {
    const staff = await signIn("staff@juhudi.test", "staff-password-123");
    assert.equal((await staff("/api/admin/stats")).status, 200);
    assert.equal((await staff("/api/admin/users")).status, 403);
    assert.equal((await staff("/api/admin/settings/contact", { method: "PUT", json: {} })).status, 403);
  });

  test("blocked staff are signed out and cannot sign in", async () => {
    const admin = await signIn("admin@juhudi.test", "admin-password-123");
    await createStaffUser(auth, { name: "Temp", email: "temp@juhudi.test", password: "temp-password-123", role: "staff" });
    const [t] = await db.select().from(schema.user).where(eq(schema.user.email, "temp@juhudi.test"));
    assert.equal((await admin(`/api/admin/users/${t!.id}`, { method: "PATCH", json: { banned: true } })).status, 200);
    const res = await agent()("/api/auth/sign-in/email", { method: "POST", json: { email: "temp@juhudi.test", password: "temp-password-123" } });
    assert.notEqual(res.status, 200);
  });
});

describe("admin: products", () => {
  let admin: ReturnType<typeof agent>;
  let productId = "";
  before(async () => {
    admin = await signIn("admin@juhudi.test", "admin-password-123");
  });

  test("create a product and it appears in the shop", async () => {
    const [cat] = await db.select().from(schema.categories).where(eq(schema.categories.name, "Water Pumps"));
    const res = await admin("/api/admin/products", { method: "POST", json: { name: "Test Solar Pump 2HP", categoryId: cat!.id, priceKes: 45000, stockStatus: "in_stock", isNew: true, specs: { power: "2 HP" } } });
    assert.equal(res.status, 201, await res.clone().text());
    const p = (await res.json()) as { id: string; slug: string };
    productId = p.id;
    assert.equal(p.slug, "test-solar-pump-2hp");
    const cat2 = (await (await agent()("/api/catalog")).json()) as { products: { slug: string; price: number; stock: string }[] };
    const found = cat2.products.find((x) => x.slug === p.slug);
    assert.equal(found?.price, 45000);
    assert.equal(found?.stock, "in");
  });

  test("validation errors are explained", async () => {
    const res = await admin("/api/admin/products", { method: "POST", json: { name: "X", categoryId: 1, priceKes: -5 } });
    assert.equal(res.status, 400);
  });

  test("upload images, set the main image, delete one", async () => {
    const png = await sharp({ create: { width: 1200, height: 900, channels: 3, background: "#2a6" } }).png().toBuffer();
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(png)], { type: "image/png" }), "a.png");
    form.append("file", new Blob([new Uint8Array(png)], { type: "image/png" }), "b.png");
    const res = await admin(`/api/admin/products/${productId}/images`, { method: "POST", body: form });
    assert.equal(res.status, 201, await res.clone().text());
    const imgs = (await res.json()) as { id: number; url: string; thumbUrl: string }[];
    assert.equal(imgs.length, 2);
    assert.ok(fs.existsSync(path.join(uploadDir, imgs[0]!.url.replace("/uploads/", ""))));
    assert.equal((await admin(`/api/admin/products/${productId}/images/${imgs[1]!.id}/primary`, { method: "POST" })).status, 200);
    const shop = (await (await agent()("/api/catalog")).json()) as { products: { uuid: string; image: string; thumb: string }[] };
    assert.equal(shop.products.find((x) => x.uuid === productId)!.image, imgs[1]!.url);
    assert.equal((await admin(`/api/admin/products/${productId}/images/${imgs[0]!.id}`, { method: "DELETE" })).status, 200);
    assert.ok(!fs.existsSync(path.join(uploadDir, imgs[0]!.url.replace("/uploads/", ""))));
  });

  test("non-image uploads are refused", async () => {
    const form = new FormData();
    form.append("file", new Blob(["not an image"], { type: "image/png" }), "x.png");
    const res = await admin(`/api/admin/products/${productId}/images`, { method: "POST", body: form });
    assert.equal(res.status, 400);
  });

  test("damaged images get a clear error, not a server error", async () => {
    const good = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#123" } }).png().toBuffer();
    const broken = Buffer.concat([good.subarray(0, 60), Buffer.alloc(40)]);
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(broken)], { type: "image/png" }), "broken.png");
    const res = await admin(`/api/admin/products/${productId}/images`, { method: "POST", body: form });
    assert.equal(res.status, 400, await res.clone().text());
  });

  test("edit price; archive hides it from the shop", async () => {
    assert.equal((await admin(`/api/admin/products/${productId}`, { method: "PATCH", json: { priceKes: 42000 } })).status, 200);
    let shop = (await (await agent()("/api/catalog")).json()) as { products: { uuid: string; price: number }[] };
    assert.equal(shop.products.find((x) => x.uuid === productId)!.price, 42000);
    assert.equal((await admin(`/api/admin/products/${productId}`, { method: "DELETE" })).status, 200);
    shop = (await (await agent()("/api/catalog")).json()) as { products: { uuid: string; price: number }[] };
    assert.equal(shop.products.find((x) => x.uuid === productId), undefined);
  });

  test("CSV export and bulk price update", async () => {
    const csv = await (await admin("/api/admin/products/export.csv")).text();
    const lines = csv.trim().split(/\r?\n/);
    assert.equal(lines.length, N + 2); // header + catalogue + test product
    const target = products.find((p) => p.price !== null)!;
    const res = await admin("/api/admin/products/import", { method: "POST", body: `slug,price_kes\r\n${target.slug},99999\r\nno-such-slug,5\r\n`, headers: { "Content-Type": "text/csv" } });
    const j = (await res.json()) as { updated: number; errors: { line: number }[] };
    assert.equal(j.updated, 1);
    assert.deepEqual(j.errors.map((e) => e.line), [3]);
    invalidateCatalog();
    const shop = (await (await agent()("/api/catalog")).json()) as { products: { slug: string; price: number }[] };
    assert.equal(shop.products.find((x) => x.slug === target.slug)!.price, 99999);
  });

  test("categories list includes product counts", async () => {
    const cats = (await (await admin("/api/admin/categories")).json()) as { name: string; productCount: number }[];
    assert.equal(cats.length, C);
    assert.equal(cats.find((c) => c.name === "Water Pumps")!.productCount, inCategory("Water Pumps") + 1); // + test product
  });

  test("users list includes order counts", async () => {
    const j = (await (await admin("/api/admin/users?role=staff")).json()) as { rows: { email: string; orders: number }[] };
    assert.ok(j.rows.some((u) => u.email === "staff@juhudi.test" && u.orders === 0));
  });

  test("audit log records admin changes", async () => {
    const j = (await (await admin("/api/admin/audit")).json()) as { rows: { action: string }[] };
    for (const a of ["product.create", "product.update", "product.archive", "product.import"]) assert.ok(j.rows.some((r) => r.action === a), a);
  });
});

describe("admin: order workflow and payments", () => {
  let admin: ReturnType<typeof agent>;
  let orderId = "";
  before(async () => {
    admin = await signIn("admin@juhudi.test", "admin-password-123");
    const [o] = await db.select().from(schema.orders).limit(1);
    orderId = o!.id;
  });

  test("invalid transitions are refused", async () => {
    const res = await admin(`/api/admin/orders/${orderId}/status`, { method: "POST", json: { to: "completed" } });
    assert.equal(res.status, 409);
  });

  test("confirm, set delivery fee and record manual payments", async () => {
    assert.equal((await admin(`/api/admin/orders/${orderId}/status`, { method: "POST", json: { to: "confirmed" } })).status, 200);
    const fee = (await (await admin(`/api/admin/orders/${orderId}/delivery-fee`, { method: "POST", json: { feeKes: 1500 } })).json()) as { totalKes: number; subtotalKes: number };
    assert.equal(fee.totalKes, fee.subtotalKes + 1500);
    const part = (await (await admin(`/api/admin/orders/${orderId}/payments`, { method: "POST", json: { method: "cash", amountKes: 1000 } })).json()) as { markedPaid: boolean };
    assert.equal(part.markedPaid, false);

    const full = await admin(`/api/admin/orders/${orderId}/payments`, { method: "POST", json: { method: "mpesa", amountKes: fee.totalKes - 1000, reference: "MANUAL-MPESA-01" } });
    assert.equal(full.status, 200, await full.clone().text());
    const invoice = await admin(`/api/admin/orders/${orderId}/invoice`);
    assert.equal(invoice.status, 200);
    assert.match(await invoice.text(), /Receipt|Invoice/);
    assert.equal((await agent()(`/api/admin/orders/${orderId}/invoice`)).status, 401, "invoice needs staff login");
    const detail = (await (await admin(`/api/admin/orders/${orderId}`)).json()) as { status: string; payments: { status: string; reference: string }[]; history: { toStatus: string }[] };
    assert.equal(detail.status, "paid");
    assert.ok(detail.payments.some((p) => p.status === "succeeded" && p.reference === "MANUAL-MPESA-01"));
    assert.deepEqual(detail.history.map((h) => h.toStatus), ["new", "confirmed", "paid"]);
  });

  test("dashboard reports revenue and top products", async () => {
    const s = (await (await admin("/api/admin/stats")).json()) as { revenueWeekKes: number; topProducts: unknown[]; integrations: { mpesa: boolean } };
    assert.ok(s.revenueWeekKes > 0);
    assert.ok(s.topProducts.length > 0);
    assert.equal(s.integrations.mpesa, false);
  });

  test("admin edits site settings (validated) and the shop sees them", async () => {
    const bad = await admin("/api/admin/settings/contact", { method: "PUT", json: { callPhoneDisplay: "0787 769 729", callPhoneE164: "12345", whatsappDisplay: null, whatsappE164: null, email: null } });
    assert.equal(bad.status, 400);
    const ok = await admin("/api/admin/settings/contact", {
      method: "PUT",
      json: { callPhoneDisplay: "0787 769 729", callPhoneE164: "+254787769729", whatsappDisplay: "0711 000 222", whatsappE164: "+254711000222", email: null },
    });
    assert.equal(ok.status, 200);
    const shop = (await (await agent()("/api/catalog")).json()) as { settings: { contact: { whatsappE164: string } } };
    assert.equal(shop.settings.contact.whatsappE164, "+254711000222");
  });
});

describe("integrations", () => {
  test("Vercel previews use their deployment URL and require persistent image storage", () => {
    const preview = loadConfig({
      NODE_ENV: "production",
      VERCEL: "1",
      VERCEL_URL: "shop-preview.vercel.app",
      VERCEL_BRANCH_URL: "shop-git-main.vercel.app",
      DATABASE_URL: "postgres://db",
      BETTER_AUTH_SECRET: "x".repeat(40),
      CLOUDINARY_CLOUD_NAME: "cloud",
      CLOUDINARY_API_KEY: "key",
      CLOUDINARY_API_SECRET: "secret",
    });
    assert.equal(preview.BASE_URL, "https://shop-preview.vercel.app");
    assert.ok(preview.trustedOrigins.includes("https://shop-preview.vercel.app"));
    assert.ok(preview.trustedOrigins.includes("https://shop-git-main.vercel.app"));
    assert.equal(preview.STORAGE, "cloudinary");
    assert.throws(
      () => loadConfig({ NODE_ENV: "production", VERCEL: "1", DATABASE_URL: "postgres://db", BETTER_AUTH_SECRET: "x".repeat(40) }),
      /Vercel storage is ephemeral/,
    );
  });

  test("Cloudinary signature matches Cloudinary's documented example", () => {
    const sig = cloudinarySignature({ eager: "w_400,h_300,c_pad|w_260,h_200,c_crop", public_id: "sample_image", timestamp: 1315060510 }, "abcd");
    assert.equal(sig, "bfd09f95f331f558cbd1320e67aa8d488770583e");
  });

  test("Cloudinary storage uploads a signed request and returns CDN URLs", async () => {
    let captured: FormData | null = null;
    const cdnCfg = loadConfig({ NODE_ENV: "test", CLOUDINARY_CLOUD_NAME: "demo-cloud", CLOUDINARY_API_KEY: "123", CLOUDINARY_API_SECRET: "sec" });
    assert.equal(cdnCfg.STORAGE, "cloudinary");
    const storage = createStorage(cdnCfg, async (_u, init) => {
      captured = init?.body as FormData;
      return Response.json({ public_id: "juhudi-farm/products/pump-abc", version: 1700000000, width: 800, height: 600 });
    });
    const img = await storage.put({ data: await sharp({ create: { width: 10, height: 10, channels: 3, background: "#fff" } }).webp().toBuffer(), width: 10, height: 10 }, "pump");
    assert.equal(img.storageKey, "cloudinary:juhudi-farm/products/pump-abc");
    assert.equal(img.thumbUrl, "https://res.cloudinary.com/demo-cloud/image/upload/c_limit,w_320,h_320,f_auto,q_auto/v1700000000/juhudi-farm/products/pump-abc");
    const form = captured as unknown as FormData;
    assert.equal(form.get("api_key"), "123");
    assert.equal(form.get("folder"), "juhudi-farm/products");
    assert.equal(
      form.get("signature"),
      cloudinarySignature({ folder: String(form.get("folder")), public_id: String(form.get("public_id")), timestamp: String(form.get("timestamp")) }, "sec"),
    );
  });

  test("cross-site posts are blocked in production", async () => {
    const prodCfg = loadConfig({ NODE_ENV: "production", BASE_URL: "https://shop.example", DATABASE_URL: "postgres://x", BETTER_AUTH_SECRET: "x".repeat(40), SITE_DIR: "./public" });
    const prodApp = createApp({ db, auth, cfg: prodCfg, storage: createStorage(prodCfg) });
    const res = await prodApp.request("https://shop.example/api/orders", { method: "POST", headers: { Origin: "https://evil.example", "Content-Type": "application/x-www-form-urlencoded" }, body: "a=1" });
    assert.equal(res.status, 403);
  });
});

describe("Lipa Mdogo Mdogo and WhatsApp orders", () => {
  const rules = { enabled: true, minDepositPercent: 30, maxMonths: 6, minOrderKes: 10000, allowWeekly: true, allowMonthly: true, terms: "Pay a deposit, then the balance in small amounts." };

  test("schedule: exact shillings, month-end safe dates", async () => {
    const { buildSchedule } = await import("../src/server/services/installments.ts");
    const rows = buildSchedule(100000, { depositPercent: 30, frequency: "monthly", count: 6 }, "2026-01-31");
    assert.equal(rows[0]!.amountKes, 30000);
    assert.equal(rows.reduce((s, r) => s + r.amountKes, 0), 100000);
    assert.deepEqual(rows.map((r) => r.dueDate), ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31", "2026-06-30", "2026-07-31"]);
    assert.deepEqual(rows.slice(1).map((r) => r.amountKes), [11666, 11666, 11666, 11666, 11666, 11670]);
    const weekly = buildSchedule(12000, { depositPercent: 50, frequency: "weekly", count: 3 }, "2026-12-30");
    assert.deepEqual(weekly.map((r) => [r.dueDate, r.amountKes]), [["2026-12-30", 6000], ["2027-01-06", 2000], ["2027-01-13", 2000], ["2027-01-20", 2000]]);
  });

  test("plan rules are enforced", async () => {
    const { validatePlan } = await import("../src/server/services/installments.ts");
    assert.equal(validatePlan(50000, { depositPercent: 30, frequency: "monthly", count: 6 }, rules), null);
    assert.match(validatePlan(50000, { depositPercent: 10, frequency: "monthly", count: 3 }, rules)!, /at least 30%/);
    assert.match(validatePlan(5000, { depositPercent: 30, frequency: "monthly", count: 3 }, rules)!, /from KSh 10,000/);
    assert.match(validatePlan(50000, { depositPercent: 30, frequency: "monthly", count: 7 }, rules)!, /longest plan is 6 months/);
    assert.equal(validatePlan(50000, { depositPercent: 30, frequency: "weekly", count: 24 }, rules), null);
    assert.match(validatePlan(50000, { depositPercent: 30, frequency: "weekly", count: 3 }, { ...rules, allowWeekly: false })!, /Weekly payments are not available/);
  });

  let ref = "";
  let orderId = "";
  test("an instalment order is placed with its schedule; bad plans are explained", async () => {
    resetRateLimits();
    const p = products.find((x) => x.price !== null && x.price >= 20000)!;
    const base = { items: [{ id: p.id, qty: 1 }], customer: { name: "Mary Achieng", phone: "0700 111 222" }, fulfilment: "pickup" };
    const bad = await agent()("/api/orders", { method: "POST", json: { ...base, channel: "whatsapp", paymentPlan: { type: "installments", depositPercent: 5, frequency: "monthly", count: 3 } } });
    assert.equal(bad.status, 400);
    assert.match(((await bad.json()) as { error: string }).error, /at least 30%/);
    const res = await agent()("/api/orders", { method: "POST", json: { ...base, channel: "whatsapp", paymentPlan: { type: "installments", depositPercent: 40, frequency: "weekly", count: 4 } } });
    assert.equal(res.status, 201, await res.clone().text());
    const j = (await res.json()) as { ref: string; paymentPlan: string; plan: { schedule: { amountKes: number }[]; balanceKes: number } };
    ref = j.ref;
    assert.equal(j.paymentPlan, "installments");
    const wa = (j as unknown as { whatsappText: string }).whatsappText;
    assert.match(wa, new RegExp(`Order ref: ${j.ref}`));
    assert.match(wa, /Lipa Mdogo Mdogo, 40% deposit then 4 weekly payments/);
    assert.equal(j.plan.schedule.length, 5);
    assert.equal(j.plan.schedule[0]!.amountKes, Math.ceil(p.price! * 0.4));
    assert.equal(j.plan.balanceKes, p.price);
    const [o] = await db.select().from(schema.orders).where(eq(schema.orders.ref, ref));
    orderId = o!.id;
    assert.equal(o!.source, "whatsapp");
  });

  test("payments are applied oldest instalment first; paid only when complete", async () => {
    const admin = await signIn("admin@juhudi.test", "admin-password-123");
    await admin(`/api/admin/orders/${orderId}/status`, { method: "POST", json: { to: "confirmed", notifyCustomer: false } });
    let d = (await (await admin(`/api/admin/orders/${orderId}`)).json()) as { status: string; totalKes: number; mpesaEnabled: boolean; plan: { schedule: { amountKes: number; paidKes: number; status: string }[]; paidKes: number } };
    const deposit = d.plan.schedule[0]!.amountKes;
    await admin(`/api/admin/orders/${orderId}/payments`, { method: "POST", json: { method: "cash", amountKes: deposit + 100 } });
    d = (await (await admin(`/api/admin/orders/${orderId}`)).json()) as typeof d;
    assert.equal(d.plan.schedule[0]!.status, "paid");
    assert.equal(d.plan.schedule[1]!.paidKes, 100);
    assert.equal(d.status, "confirmed");
    await admin(`/api/admin/orders/${orderId}/payments`, { method: "POST", json: { method: "mpesa", amountKes: d.totalKes - deposit - 100, reference: "TESTFULL01" } });
    d = (await (await admin(`/api/admin/orders/${orderId}`)).json()) as typeof d;
    assert.equal(d.status, "paid");
    assert.equal(d.mpesaEnabled, false);
    assert.ok(d.plan.schedule.every((r) => r.status === "paid"));
  });

  test("delivery fee is added to the plan; customer tracking shows progress", async () => {
    resetRateLimits();
    const p = products.find((x) => x.price !== null && x.price >= 20000)!;
    const res = await agent()("/api/orders", {
      method: "POST",
      json: { items: [{ id: p.id, qty: 1 }], customer: { name: "Mary Achieng", phone: "0700 111 222" }, fulfilment: "delivery", county: "Machakos", town: "Mlolongo", channel: "whatsapp", paymentPlan: { type: "installments", depositPercent: 30, frequency: "monthly", count: 2 } },
    });
    const { ref: r2 } = (await res.json()) as { ref: string };
    const [o] = await db.select().from(schema.orders).where(eq(schema.orders.ref, r2));
    const admin = await signIn("admin@juhudi.test", "admin-password-123");
    await admin(`/api/admin/orders/${o!.id}/delivery-fee`, { method: "POST", json: { feeKes: 2000 } });
    const t = (await (await agent()(`/api/orders/lookup?ref=${r2}&phone=0700111222`)).json()) as { totalKes: number; plan: { schedule: { amountKes: number }[]; next: { amountKes: number } } };
    assert.equal(t.totalKes, p.price! + 2000);
    assert.equal(t.plan.schedule.reduce((s, x) => s + x.amountKes, 0), t.totalKes, "schedule rebuilt to include delivery");
    assert.equal(t.plan.next.amountKes, t.plan.schedule[0]!.amountKes);
  });

});

describe("customer accounts and website orders", () => {
  let jane: ReturnType<typeof agent>;
  let ref = "";
  before(async () => {
    resetRateLimits();
    jane = agent();
    const res = await jane("/api/auth/sign-up/email", { method: "POST", json: { email: "jane@example.test", password: "jane-password-1", name: "Jane Wanjiku" } });
    assert.equal(res.status, 200, await res.clone().text());
  });

  test("a new account is signed in straight away and /api/me shows it", async () => {
    const me = (await (await jane("/api/me")).json()) as { user: { email: string; name: string; role: string } };
    assert.deepEqual([me.user.email, me.user.name, me.user.role], ["jane@example.test", "Jane Wanjiku", "customer"]);
    assert.equal(((await (await agent()("/api/me")).json()) as { user: unknown }).user, null);
  });

  test("a signed-in customer places a website order; staff see it with the account email", async () => {
    const p = products.find((x) => x.price !== null)!;
    const res = await jane("/api/orders", { method: "POST", json: { items: [{ id: p.id, qty: 2 }], customer: { name: "Jane Wanjiku", phone: "0712 000 333" }, fulfilment: "pickup", notes: "Call after 5pm", channel: "app" } });
    assert.equal(res.status, 201, await res.clone().text());
    const j = (await res.json()) as { ref: string; channel: string; whatsappText?: string };
    ref = j.ref;
    assert.equal(j.channel, "app");
    assert.equal(j.whatsappText, undefined);
    const admin = await signIn("admin@juhudi.test", "admin-password-123");
    const list = (await (await admin("/api/admin/orders?source=web")).json()) as { rows: { ref: string; source: string; customerEmail: string | null }[] };
    const row = list.rows.find((r) => r.ref === ref)!;
    assert.equal(row.source, "web");
    assert.equal(row.customerEmail, "jane@example.test");
    assert.ok(list.rows.every((r) => r.source === "web"));
    const [o] = await db.select().from(schema.orders).where(eq(schema.orders.ref, ref));
    const d = (await (await admin(`/api/admin/orders/${o!.id}`)).json()) as { customerEmail: string; customerPhone: string; notes: string; whatsappUpdate: string };
    assert.equal(d.customerEmail, "jane@example.test");
    assert.equal(d.customerPhone, "+254712000333");
    assert.equal(d.notes, "Call after 5pm");
    assert.match(d.whatsappUpdate, new RegExp(`Hello Jane Wanjiku, thank you for your order ${ref}`));
  });

  test("customers see only their own orders", async () => {
    const mine = (await (await jane("/api/me/orders")).json()) as { ref: string; channel: string }[];
    assert.deepEqual(mine.map((o) => o.ref), [ref]);
    assert.equal(mine[0]!.channel, "app");
    const peter = agent();
    await peter("/api/auth/sign-up/email", { method: "POST", json: { email: "peter@example.test", password: "peter-password-1", name: "Peter Otieno" } });
    assert.deepEqual(await (await peter("/api/me/orders")).json(), []);
    assert.equal((await agent()("/api/me/orders")).status, 401);
  });

  test("sign out, then sign in again with the same email and password", async () => {
    await jane("/api/auth/sign-out", { method: "POST", json: {} });
    assert.equal(((await (await jane("/api/me")).json()) as { user: unknown }).user, null);
    assert.equal((await agent()("/api/auth/sign-in/email", { method: "POST", json: { email: "jane@example.test", password: "wrong-password" } })).status, 401);
    const again = await signIn("JANE@example.test", "jane-password-1");
    assert.equal(((await (await again("/api/me/orders")).json()) as unknown[]).length, 1);
  });

  test("an admin can reset a customer's forgotten password", async () => {
    const admin = await signIn("admin@juhudi.test", "admin-password-123");
    const [u] = await db.select().from(schema.user).where(eq(schema.user.email, "jane@example.test"));
    assert.equal((await admin(`/api/admin/users/${u!.id}/password`, { method: "POST", json: { password: "new-jane-pass-1" } })).status, 200);
    await signIn("jane@example.test", "new-jane-pass-1");
  });

  test("WhatsApp ordering is refused when the shop has no WhatsApp number", async () => {
    const admin = await signIn("admin@juhudi.test", "admin-password-123");
    const contact = { callPhoneDisplay: "0787 769 729", callPhoneE164: "+254787769729", whatsappDisplay: null, whatsappE164: null, email: null };
    assert.equal((await admin("/api/admin/settings/contact", { method: "PUT", json: contact })).status, 200);
    const p = products.find((x) => x.price !== null)!;
    const res = await agent()("/api/orders", { method: "POST", json: { items: [{ id: p.id, qty: 1 }], customer: { name: "Jane", phone: "0712345678" }, fulfilment: "pickup", channel: "whatsapp" } });
    assert.equal(res.status, 409);
    await admin("/api/admin/settings/contact", { method: "PUT", json: { ...contact, whatsappDisplay: "0787 769 729", whatsappE164: "+254787769729" } });
  });
  test("opening hours and map coordinates: 24/7 and Mlolongo by default, editable, hidden when cleared", async () => {
    const admin = await signIn("admin@juhudi.test", "admin-password-123");
    const ldOf = (html: string) => JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)![1]!)["@graph"][0];
    // Defaults: open 24/7 at Google's Mlolongo pin.
    let home = await (await agent()("/")).text();
    assert.deepEqual(ldOf(home).geo, { "@type": "GeoCoordinates", latitude: -1.3887197, longitude: 36.9384886 });
    assert.deepEqual(ldOf(home).openingHoursSpecification, [{ "@type": "OpeningHoursSpecification", dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"], opens: "00:00", closes: "23:59" }]);
    assert.ok(home.includes('"telephone":"+254787769729"'));

    const settings = (await (await admin("/api/admin/settings")).json()) as { location: Record<string, unknown> };
    assert.equal(settings.location.lat, -1.3887197);
    // A location saved before coordinates existed picks up the default pin.
    const { lat: _lat, lng: _lng, ...old } = settings.location;
    assert.equal((await admin("/api/admin/settings/location", { method: "PUT", json: old })).status, 200);
    assert.equal(((await (await admin("/api/admin/settings")).json()) as typeof settings).location.lng, 36.9384886);

    // Cleared by the admin: nothing published.
    await admin("/api/admin/settings/hours", { method: "PUT", json: { days: Array(7).fill(null), note: "" } });
    await admin("/api/admin/settings/location", { method: "PUT", json: { ...settings.location, lat: null, lng: null } });
    home = await (await agent()("/")).text();
    assert.equal(ldOf(home).openingHoursSpecification, undefined);
    assert.equal(ldOf(home).geo, undefined);
    assert.ok(!(await (await agent()("/c/tractors")).text()).includes("jx-foot-hrs"));

    // Bad values are refused.
    const day = { opens: "08:00", closes: "17:30" };
    assert.equal((await admin("/api/admin/settings/hours", { method: "PUT", json: { days: [day], note: "" } })).status, 400, "7 days");
    assert.equal((await admin("/api/admin/settings/hours", { method: "PUT", json: { days: Array(7).fill({ opens: "18:00", closes: "08:00" }), note: "" } })).status, 400, "closes before opening");
    assert.equal((await admin("/api/admin/settings/location", { method: "PUT", json: { ...settings.location, lat: -1.39, lng: null } })).status, 400, "both coordinates");

    const days = [day, day, day, day, day, { opens: "09:00", closes: "14:00" }, null];
    assert.equal((await admin("/api/admin/settings/hours", { method: "PUT", json: { days, note: "Closed on public holidays" } })).status, 200);
    assert.equal((await admin("/api/admin/settings/location", { method: "PUT", json: { ...settings.location, lat: -1.3912, lng: 36.9358 } })).status, 200);

    home = await (await agent()("/")).text();
    const store = ldOf(home);
    assert.deepEqual(store.geo, { "@type": "GeoCoordinates", latitude: -1.3912, longitude: 36.9358 });
    assert.deepEqual(store.openingHoursSpecification, [
      { "@type": "OpeningHoursSpecification", dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], opens: "08:00", closes: "17:30" },
      { "@type": "OpeningHoursSpecification", dayOfWeek: ["Saturday"], opens: "09:00", closes: "14:00" },
    ]);
    const page = await (await agent()("/c/tractors")).text();
    for (const line of ["Mon – Fri: 8:00 am – 5:30 pm", "Sat: 9:00 am – 2:00 pm", "Sun: Closed", "Closed on public holidays"]) assert.ok(page.includes(line), line);
    const md = await (await agent()("/llms.txt")).text();
    assert.match(md, /Opening hours \(East Africa Time\): Mon – Fri: 8:00 am – 5:30 pm; Sat: 9:00 am – 2:00 pm; Sun: Closed\. Closed on public holidays/);
    assert.ok(md.includes("coordinates -1.3912, 36.9358"));

    // Open around the clock: one plain line, and schema.org's 00:00–23:59 for every day.
    await admin("/api/admin/settings/hours", { method: "PUT", json: { days: Array(7).fill({ opens: "00:00", closes: "23:59" }), note: "" } });
    assert.ok((await (await agent()("/c/tractors")).text()).includes("Open 24 hours, 7 days a week"));
    const h24 = ldOf(await (await agent()("/")).text()).openingHoursSpecification;
    assert.deepEqual(h24, [{ "@type": "OpeningHoursSpecification", dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"], opens: "00:00", closes: "23:59" }]);

    // Back to the defaults for the other tests.
    await admin("/api/admin/settings/location", { method: "PUT", json: settings.location });
  });

  test("Google Search Console and Bing ownership codes go into every page's <head>", async () => {
    const admin = await signIn("admin@juhudi.test", "admin-password-123");
    const get = async (u: string) => (await agent()(u)).text();
    assert.ok(!(await get("/")).includes("google-site-verification"), "nothing while unset");

    // The whole tag Google shows is accepted; only the code is kept.
    const r = await admin("/api/admin/settings/search", { method: "PUT", json: { googleVerification: ' <meta name="google-site-verification" content="AbC-12_xyz" /> ', bingVerification: "1F2E3D4C" } });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { googleVerification: "AbC-12_xyz", bingVerification: "1F2E3D4C", orderLeadDays: 7 });
    for (const u of ["/", "/services", "/c/tractors"]) {
      const html = await get(u);
      const head = html.slice(0, html.indexOf("</head>"));
      assert.ok(head.includes('<meta name="google-site-verification" content="AbC-12_xyz">'), u);
      assert.ok(head.includes('<meta name="msvalidate.01" content="1F2E3D4C">'), u);
    }

    // Anything that could break out of the tag is refused.
    for (const bad of ['x"><script>alert(1)</script>', "a b"]) {
      assert.equal((await admin("/api/admin/settings/search", { method: "PUT", json: { googleVerification: bad, bingVerification: "" } })).status, 400, bad);
    }

    await admin("/api/admin/settings/search", { method: "PUT", json: { googleVerification: "", bingVerification: "" } });
    assert.ok(!(await get("/services")).includes("google-site-verification"), "removed when cleared");
  });
});

describe("admin: buying guides", () => {
  const body = "Intro paragraph about **pumps**.\n\n## Section one\n\n- item [pumps](/c/water-pumps)\n- [bad](javascript:alert(1)) <script>alert(1)</script>\n\nEnd.";
  const guide = { slug: "test-guide-on-pumps", title: "A test guide on pumps", description: "A test guide about choosing pumps, long enough for the summary rule.", body: body + " ".repeat(1) + "x".repeat(60), categories: ["water-pumps"], published: true };

  test("staff create, preview, edit, rename, unpublish and delete a guide; text is made safe", async () => {
    const staff = await signIn("staff@juhudi.test", "staff-password-123");
    assert.equal((await agent()("/api/admin/guides")).status, 401);
    const list0 = (await (await staff("/api/admin/guides")).json()) as { slug: string }[];
    assert.equal(list0.length, 4, "the built-in guides");

    const created = await staff(`/api/admin/guides/${guide.slug}`, { method: "PUT", json: guide });
    assert.equal(created.status, 201, await created.clone().text());
    assert.match(((await created.json()) as { updated: string }).updated, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(((await (await staff("/api/admin/guides")).json()) as { slug: string }[])[0]!.slug, guide.slug, "new guides first");

    const page = await (await agent()(`/guides/${guide.slug}`)).text();
    assert.ok(page.includes("<strong>pumps</strong>") && page.includes('<a href="/c/water-pumps">pumps</a>'));
    assert.ok(!page.includes("<script>alert(1)") && page.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), "HTML escaped");
    assert.ok(!page.includes('href="javascript:'), "unsafe links stay text");

    const prev = (await (await staff("/api/admin/guides/preview", { method: "POST", json: { body: "## Hi\n\n**x** <b>y</b>" } })).json()) as { html: string };
    assert.equal(prev.html, '<h2 id="hi">Hi</h2>\n<p><strong>x</strong> &lt;b&gt;y&lt;/b&gt;</p>');

    // Bad input refused.
    assert.equal((await staff(`/api/admin/guides/${guide.slug}`, { method: "PUT", json: { ...guide, description: "too short" } })).status, 400);
    assert.equal((await staff(`/api/admin/guides/${guide.slug}`, { method: "PUT", json: { ...guide, slug: "Bad Slug!" } })).status, 400);
    assert.equal((await staff(`/api/admin/guides/${guide.slug}`, { method: "PUT", json: { ...guide, slug: "how-to-choose-a-water-pump" } })).status, 409, "slug taken");

    // Rename + unpublish: hidden from the site, sitemap and lists.
    const renamed = { ...guide, slug: "test-guide-renamed", published: false };
    assert.equal((await staff(`/api/admin/guides/${guide.slug}`, { method: "PUT", json: renamed })).status, 200);
    assert.equal((await agent()(`/guides/${guide.slug}`)).status, 404);
    assert.equal((await agent()("/guides/test-guide-renamed")).status, 404, "draft hidden");
    assert.ok(!(await (await agent()("/sitemap.xml")).text()).includes("test-guide"));

    assert.equal((await staff("/api/admin/guides/test-guide-renamed", { method: "DELETE" })).status, 200);
    assert.equal(((await (await staff("/api/admin/guides")).json()) as unknown[]).length, 4);
    assert.equal((await staff("/api/admin/guides/test-guide-renamed", { method: "DELETE" })).status, 404);
  });
});

describe("my account: staff and admins change their own details", () => {
  const PW = "kevin-password-123";
  let kevin: Awaited<ReturnType<typeof signIn>>;
  let kevinId = "";

  before(async () => {
    resetRateLimits();
    const admin = await signIn("admin@juhudi.test", "admin-password-123");
    const res = await admin("/api/admin/users", { method: "POST", json: { name: "Kevin Staff", email: "kevin@juhudi.test", password: PW, role: "staff" } });
    assert.equal(res.status, 201);
    kevinId = ((await res.json()) as { id: string }).id;
    kevin = await signIn("kevin@juhudi.test", PW);
  });

  test("shows their details and how they sign in", async () => {
    const a = (await (await kevin("/api/admin/account")).json()) as { name: string; email: string; role: string; hasPassword: boolean; google: boolean };
    assert.deepEqual([a.name, a.email, a.role, a.hasPassword, a.google], ["Kevin Staff", "kevin@juhudi.test", "staff", true, false]);
    assert.equal((await agent()("/api/admin/account")).status, 401);
  });

  test("name and phone change without a password; a bad phone is refused", async () => {
    const ok = await kevin("/api/admin/account", { method: "PATCH", json: { name: "Kevin Otieno", phone: "0722 333 444", email: "kevin@juhudi.test" } });
    assert.equal(ok.status, 200);
    const row = (await ok.json()) as { name: string; phone: string };
    assert.deepEqual([row.name, row.phone], ["Kevin Otieno", "+254722333444"]);
    assert.equal((await kevin("/api/admin/account", { method: "PATCH", json: { name: "Kevin Otieno", phone: "12345", email: "kevin@juhudi.test" } })).status, 400);
  });

  test("a new sign-in email needs the current password and must be free", async () => {
    const body = { name: "Kevin Otieno", phone: null, email: "Kevin.O@Juhudi.test" };
    assert.equal((await kevin("/api/admin/account", { method: "PATCH", json: body })).status, 400, "no password");
    const wrong = await kevin("/api/admin/account", { method: "PATCH", json: { ...body, currentPassword: "not-my-password" } });
    assert.equal(wrong.status, 400);
    assert.match(((await wrong.json()) as { error: string }).error, /current password is not right/);
    assert.equal((await kevin("/api/admin/account", { method: "PATCH", json: { ...body, email: "admin@juhudi.test", currentPassword: PW } })).status, 409, "taken");
    const ok = await kevin("/api/admin/account", { method: "PATCH", json: { ...body, currentPassword: PW } });
    assert.equal(ok.status, 200);
    assert.equal(((await ok.json()) as { email: string }).email, "kevin.o@juhudi.test");
    // Still signed in; the new email signs in, the old one no longer does.
    assert.equal((await kevin("/api/admin/me")).status, 200);
    await signIn("kevin.o@juhudi.test", PW);
    assert.equal((await agent()("/api/auth/sign-in/email", { method: "POST", json: { email: "kevin@juhudi.test", password: PW } })).status, 401);
    const [log] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "account.update"), eq(schema.auditLog.entityId, kevinId)));
    assert.ok(log, "change is in the activity log");
  });

  test("a new password needs the current one and signs out other devices", async () => {
    const phone = await signIn("kevin.o@juhudi.test", PW);
    assert.equal((await kevin("/api/admin/account/password", { method: "POST", json: { currentPassword: "wrong-password", newPassword: "kevin-new-pass-456" } })).status, 400);
    assert.equal((await kevin("/api/admin/account/password", { method: "POST", json: { currentPassword: PW, newPassword: "short" } })).status, 400);
    assert.equal((await kevin("/api/admin/account/password", { method: "POST", json: { currentPassword: PW, newPassword: PW } })).status, 400, "same password");
    assert.equal((await kevin("/api/admin/account/password", { method: "POST", json: { currentPassword: PW, newPassword: "kevin-new-pass-456" } })).status, 200);
    assert.equal((await kevin("/api/admin/me")).status, 200, "this device stays signed in");
    assert.equal((await phone("/api/admin/me")).status, 401, "other device signed out");
    await signIn("kevin.o@juhudi.test", "kevin-new-pass-456");
  });

  test("admins change other people's email in Users, but their own only in My account", async () => {
    resetRateLimits();
    const admin = await signIn("admin@juhudi.test", "admin-password-123");
    const [me] = await db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, "admin@juhudi.test"));
    assert.equal((await admin(`/api/admin/users/${me!.id}`, { method: "PATCH", json: { email: "boss@juhudi.test" } })).status, 400);
    assert.equal((await admin(`/api/admin/users/${kevinId}`, { method: "PATCH", json: { email: "admin@juhudi.test" } })).status, 409);
    assert.equal((await admin(`/api/admin/users/${kevinId}`, { method: "PATCH", json: { email: "not-an-email" } })).status, 400);
    assert.equal((await admin(`/api/admin/users/${kevinId}`, { method: "PATCH", json: { email: "kevin@juhudi.test", name: "Kevin O." } })).status, 200);
    const [k] = await db.select().from(schema.user).where(eq(schema.user.id, kevinId));
    assert.deepEqual([k!.email, k!.name, k!.emailVerified], ["kevin@juhudi.test", "Kevin O.", true]);
    // A customer's new email is not treated as verified (Google sign-in by the real owner takes over safely).
    const [cust] = await db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.role, "customer")).limit(1);
    if (cust) {
      assert.equal((await admin(`/api/admin/users/${cust.id}`, { method: "PATCH", json: { email: "renamed-customer@example.test" } })).status, 200);
      const [c2] = await db.select({ v: schema.user.emailVerified }).from(schema.user).where(eq(schema.user.id, cust.id));
      assert.equal(c2!.v, false);
    }
  });
});
