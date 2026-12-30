/**
 * Reads the order text customers send from the shop on WhatsApp (templates/whatsapp/order.hbs, or the
 * storefront's own copy of it when the server could not be reached) back into order fields.
 * Customers can edit the text before sending, so everything here is a suggestion for staff to check.
 */
export type ParsedOrder = {
  ref: string | null;
  name: string;
  phone: string;
  fulfilment: "delivery" | "pickup" | null;
  county: string;
  town: string;
  notes: string;
  plan: { depositPercent: number; frequency: "weekly" | "monthly"; count: number } | null;
  items: { name: string; qty: number; unitPriceKes: number }[];
};

export const ORDER_REF = /^JUH-\d{6}-[0-9A-Z]{2,8}$/;

export function parseWhatsAppOrder(raw: string): ParsedOrder {
  const text = raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "") // direction marks WhatsApp adds when copying
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/[‘’]/g, "'")
    .replace(/^[ \t]*\*(.*)\*[ \t]*$/gm, "$1"); // *bold* lines
  // Notes are free text (possibly several lines) near the end, so nothing in them is read as another field.
  const notesAt = /^[ \t]*Notes:[ \t]*/m.exec(text);
  const head = notesAt ? text.slice(0, notesAt.index) : text;
  const notes = notesAt ? text.slice(notesAt.index + notesAt[0].length).replace(/\s*^Please confirm availability and the next steps[\s\S]*$/m, "") : "";
  const field = (label: string) => new RegExp(`^[ \\t]*${label}:[ \\t]*(.+)$`, "m").exec(head)?.[1]?.trim() ?? "";
  const kes = (s: string) => Number(s.replace(/,/g, ""));

  // "1. Name" on one line, "2 × KSh 500 = KSh 1,000" on the next.
  const items = [...head.matchAll(/^[ \t]*\d+\.[ \t]+(.+)\n[ \t]*(\d{1,4})[ \t]*[×x][ \t]*KSh[ \t]*([\d,]+)[ \t]*=/gim)].map((m) => ({ name: m[1]!.trim(), qty: Number(m[2]), unitPriceKes: kes(m[3]!) }));
  const delivery = /^[ \t]*Delivery to:[ \t]*(.+),[ \t]*(.+?)[ \t]+County\b/im.exec(head);
  const plan = /(\d{1,2})% deposit then (\d{1,3}) (weekly|monthly) payment/i.exec(head);
  return {
    ref: /\bJUH-\d{6}-[0-9A-Z]{2,8}\b/i.exec(head)?.[0].toUpperCase() ?? null,
    name: field("Name"),
    phone: field("Phone"),
    fulfilment: delivery ? "delivery" : /^[ \t]*Collection:/im.test(head) ? "pickup" : null,
    county: delivery?.[2]?.trim() ?? "",
    town: delivery?.[1]?.trim() ?? "",
    notes: notes.trim().slice(0, 500),
    plan: plan ? { depositPercent: Number(plan[1]), count: Number(plan[2]), frequency: plan[3]!.toLowerCase() as "weekly" | "monthly" } : null,
    items,
  };
}
