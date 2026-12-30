/**
 * Questions and answers shown on product and category pages, built from live data (prices, stock, settings).
 * Each answer has an HTML version for the page and a plain-text version for FAQPage structured data, so
 * search engines and AI assistants can quote a direct answer ("How much is a chaff cutter in Kenya?").
 */
import type { Settings } from "./services/settings.ts";
import type { StoreProduct } from "./services/catalog.ts";
import type { Place } from "../lib/places.ts";
import { hoursLines } from "./seo.ts";

export type Faq = { q: string; html: string; text: string };

const esc = (v: string) => v.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
const kes = (n: number) => `KSh ${n.toLocaleString("en-KE")}`;
const strip = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");

/** One answer: parts are plain text (escaped here) or links. */
type Part = string | { href: string; text: string; external?: boolean };
function answer(q: string, ...parts: Part[]): Faq {
  const html = parts
    .map((p) => (typeof p === "string" ? esc(p) : `<a href="${esc(p.href)}"${p.external ? ' target="_blank" rel="noopener noreferrer"' : ""}>${esc(p.text)}</a>`))
    .join("");
  return { q, html, text: strip(html).replace(/\s+/g, " ").trim() };
}

function freqText(s: Settings) {
  const i = s.installments;
  return [i.allowWeekly && "weekly", i.allowMonthly && "monthly"].filter(Boolean).join(" or ") || "regular";
}

function hoursSentence(s: Settings) {
  const h = hoursLines(s);
  return h.length ? ` Opening hours: ${h.join("; ")}.${s.hours.note ? ` ${s.hours.note}` : ""}` : "";
}

/** "Call 0787 769 729 or WhatsApp" / "Call 0787 769 729". */
function callOrWa(s: Settings) {
  return `call ${s.contact.callPhoneDisplay}${s.contact.whatsappE164 ? ` or send a WhatsApp message to ${s.contact.whatsappDisplay}` : ""}`;
}

export function productFaq(p: StoreProduct, s: Settings, catSlug: string): Faq[] {
  const where = `${s.location.area}, ${s.location.city}`;
  const country = s.location.country;
  const out: Faq[] = [];

  out.push(
    p.price !== null
      ? answer(
          `How much is the ${p.name} in ${country}?`,
          `The ${p.name} costs ${kes(p.price)} at ${s.business.name} in ${where}`,
          p.oldPrice !== null && p.oldPrice > p.price ? ` (it was ${kes(p.oldPrice)})` : "",
          `. Delivery is extra and depends on where you are. Prices can change, so ${callOrWa(s)} to confirm before you pay.`,
        )
      : answer(`How much is the ${p.name} in ${country}?`, `Prices for the ${p.name} change with supply, so ${callOrWa(s)} and we'll tell you today's price and availability.`),
  );

  const lead = s.search.orderLeadDays;
  const stock = {
    in: `Yes, the ${p.name} is in stock at our ${s.location.area} showroom.`,
    low: `Yes, but only a few are left at our ${s.location.area} showroom, so ${callOrWa(s)} to reserve one.`,
    out: `It is out of stock right now. Please ${callOrWa(s)} to find out when it will be back, or ask us about a similar machine.`,
    ask: `It is available on order and is usually ready in about ${lead} ${lead === 1 ? "day" : "days"}. Please ${callOrWa(s)} to check the date for your order.`,
  }[p.stock];
  out.push(answer(`Is the ${p.name} in stock?`, stock));

  out.push(
    answer(
      `Do you deliver the ${p.name} to my county?`,
      `Yes. We deliver to any county in ${country}. The cost depends on where you are and the size of the item, and we confirm it with you before you pay. You can also collect it from our showroom in ${where}. `,
      { href: "/delivery", text: "Delivery areas" },
    ),
  );

  const i = s.installments;
  if (i.enabled && (p.price === null || p.price >= i.minOrderKes)) {
    out.push(
      answer(
        `Can I pay for the ${p.name} in instalments?`,
        `Yes, with Lipa Mdogo Mdogo: pay a deposit of at least ${i.minDepositPercent}%`,
        p.price !== null ? ` (${kes(Math.ceil((p.price * i.minDepositPercent) / 100))})` : "",
        `, then the balance in ${freqText(s)} payments over up to ${i.maxMonths} months. The item is released once it is fully paid. `,
        { href: "/services#lipa-mdogo-mdogo", text: "How Lipa Mdogo Mdogo works" },
      ),
    );
  }

  out.push(
    answer(
      `Where can I see the ${p.name} before I buy?`,
      p.stock === "in" || p.stock === "low" ? `At our showroom in ${where} (` : `It is ordered for you, so it may not be on display. Visit our showroom in ${where} (`,
      { href: s.location.mapUrl, text: "map", external: true },
      p.stock === "in" || p.stock === "low"
        ? `). Call ${s.contact.callPhoneDisplay} before you come so we can have it ready.${hoursSentence(s)} More `
        : `) to see similar machines, and call ${s.contact.callPhoneDisplay} first to check what is on display.${hoursSentence(s)} More `,
      { href: `/c/${catSlug}`, text: p.category },
      ".",
    ),
  );
  return out;
}

export function categoryFaq(cat: { name: string; slug: string }, products: StoreProduct[], s: Settings, guides: { slug: string; title: string }[]): Faq[] {
  const lower = cat.name.toLowerCase();
  const where = `${s.location.area}, ${s.location.city}`;
  const country = s.location.country;
  const out: Faq[] = [];

  const priced = products.filter((p) => p.price !== null).map((p) => p.price!);
  if (priced.length) {
    const min = Math.min(...priced);
    const max = Math.max(...priced);
    out.push(
      answer(
        `How much do ${lower} cost in ${country}?`,
        min === max ? `Our ${lower} cost ${kes(min)}` : `Our ${lower} cost from ${kes(min)} to ${kes(max)}`,
        `, depending on the size and model. `,
        priced.length < products.length ? `Some models show "Ask for price": ${callOrWa(s)} for today's price. ` : "",
        `Delivery is extra and depends on where you are.`,
      ),
    );
  }

  out.push(
    guides.length
      ? answer(`Which of your ${lower} is right for me?`, `It depends on what you need it for. Read our buying guide `, { href: `/guides/${guides[0]!.slug}`, text: guides[0]!.title }, `, or ${callOrWa(s)} and we'll help you choose.`)
      : answer(`Which of your ${lower} is right for me?`, `It depends on what you need it for and how much work it will do. Please ${callOrWa(s)}, tell us about your farm or business, and we'll help you choose.`),
  );

  out.push(
    answer(
      "Where can I see them?",
      `At our showroom in ${where} (`,
      { href: s.location.mapUrl, text: "map", external: true },
      `). Call ${s.contact.callPhoneDisplay} before you come so we can have the machine ready.${hoursSentence(s)}`,
    ),
  );
  out.push(
    answer(
      "How do I order?",
      s.contact.whatsappE164 ? `On WhatsApp (${s.contact.whatsappDisplay}) with no account needed, on this website with an account, or by phone.` : "On this website with an account, or by phone.",
      ` You get an order number straight away to track your order.`,
    ),
  );
  out.push(
    answer(
      "Do you deliver?",
      `Yes, to any county in ${country}. The cost depends on where you are and the size of the machine, and we confirm it with you before you pay. You can also collect from the showroom. `,
      { href: "/delivery", text: "Delivery areas" },
    ),
  );
  const i = s.installments;
  if (i.enabled) {
    out.push(
      answer(
        "Can I pay in instalments?",
        `Yes, with Lipa Mdogo Mdogo: pay a deposit of at least ${i.minDepositPercent}%, then the balance in small ${freqText(s)} payments over up to ${i.maxMonths} months, for orders from ${kes(i.minOrderKes)}. `,
        { href: "/services#lipa-mdogo-mdogo", text: "How it works" },
      ),
    );
  }
  if (priced.length < products.length) {
    out.push(answer(`A product says "Ask for price". How do I get the price?`, `Please ${callOrWa(s)}, or open the product and ask for a price or a call back. We'll reply with the current price.`));
  }
  return out;
}

/** Questions on /delivery (no place) and /delivery/<place>. `cheapest`: the first suggested category and its lowest price. */
export function deliveryFaq(s: Settings, place: Place | null, cheapest: { name: string; slug: string; from: number } | null): Faq[] {
  const where = `${s.location.area}, ${s.location.city}`;
  const to = place?.name ?? "my county";
  const out: Faq[] = [];
  if (place?.showroom) {
    out.push(
      answer(`Is there a farm machinery shop in ${place.name}?`, `Yes. ${s.business.name} has its showroom in ${where} (`, { href: s.location.mapUrl, text: "map", external: true }, `). Call ${s.contact.callPhoneDisplay} before you come so we can have the machine ready.${hoursSentence(s)}`),
      answer("Can I collect my order myself?", "Yes. Order first, wait until we tell you it is ready, then bring your order number. If you can't come, we deliver to any county."),
    );
  } else {
    out.push(
      answer(`How much does delivery to ${to} cost?`, `It depends on the size of the machine and exactly where it is going. Please ${callOrWa(s)} with the machine and the nearest town, and we confirm the cost before you pay.`),
      answer(`How long does delivery to ${to} take?`, `Machines marked "Available on order" are usually ready in about ${s.search.orderLeadDays} ${s.search.orderLeadDays === 1 ? "day" : "days"}, and transport comes after that. We confirm the timing for your order before you pay.`),
    );
    if (place)
      out.push(answer(`Do you have a shop in ${place.name}?`, `Our showroom is in ${where}. For ${place.name} we take orders ${s.contact.whatsappE164 ? "on WhatsApp, on this website or by phone" : "on this website or by phone"} and arrange delivery, or you can collect from the showroom. `, { href: "/delivery/mlolongo", text: "Visit the showroom" }));
  }
  if (cheapest && place) out.push(answer(`How much do ${cheapest.name.toLowerCase()} cost in ${place.name}?`, `Our ${cheapest.name.toLowerCase()} start from ${kes(cheapest.from)}. The price is the same wherever you order from${place.showroom ? "" : ", and delivery is extra"}. `, { href: `/c/${cheapest.slug}`, text: `See all ${cheapest.name.toLowerCase()}` }));
  const i = s.installments;
  if (i.enabled) out.push(answer("Can I pay in instalments?", `Yes, with Lipa Mdogo Mdogo: a deposit of at least ${i.minDepositPercent}%, then ${freqText(s)} payments over up to ${i.maxMonths} months, for orders from ${kes(i.minOrderKes)}. We release the machine once it is fully paid. `, { href: "/services#lipa-mdogo-mdogo", text: "How it works" }));
  return out;
}

/** FAQPage structured data for a page's visible questions. */
export function faqLd(url: string, items: Faq[]): object {
  return {
    "@type": "FAQPage",
    "@id": `${url}#faq`,
    mainEntity: items.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.text } })),
  };
}
