/**
 * Admin-editable site settings. Each key in the `site_settings` table holds one JSON value
 * validated by the matching zod schema below (the admin panel will reuse these schemas).
 */
import { z } from "zod";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Time as HH:MM, e.g. 08:00");

/** Days in the order of the opening-hours setting. */
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

/**
 * Showroom position until the admin sets an exact one: Google's pin for "Mlolongo" (the place the site's
 * embedded map searches for). Applies to saved locations from before coordinates existed.
 */
export const DEFAULT_COORDS = { lat: -1.3887197, lng: 36.9384886 } as const;

const phoneE164 = z.string().regex(/^\+2547\d{8}$|^\+2541\d{8}$/, "Kenyan number in +2547XXXXXXXX format");

/**
 * A search engine's site-ownership code. Accepts the bare code or the whole tag the engine shows
 * (<meta name="google-site-verification" content="CODE" />) and keeps only the code.
 */
const verificationCode = z
  .string()
  .trim()
  .max(300)
  .transform((v) => v.match(/content\s*=\s*["']([^"']*)["']/i)?.[1]?.trim() ?? v)
  .pipe(z.string().regex(/^[A-Za-z0-9_\-]*$/, "Paste the code (or the whole meta tag) exactly as the search engine shows it").max(120));

export const settingSchemas = {
  business: z.object({
    name: z.string().min(2),
    tagline: z.string().min(2),
  }),
  contact: z.object({
    /** Number for phone calls (shown on the site). */
    callPhoneDisplay: z.string().min(7),
    callPhoneE164: phoneE164,
    /** WhatsApp is hidden on the site while these are null. */
    whatsappDisplay: z.string().min(7).nullable(),
    whatsappE164: phoneE164.nullable(),
    email: z.string().email().nullable(),
  }),
  location: z.object({
    /** Road, building or landmark, e.g. "Mombasa Road, next to …" ("" = not shown). */
    street: z.string().trim().max(120).default(""),
    area: z.string().min(2),
    city: z.string().min(2),
    country: z.string().min(2),
    mapUrl: z.string().url(),
    /** Showroom position (decimal degrees) for Google Maps and search results; null = not set. */
    lat: z.number().min(-90).max(90).nullable().default(DEFAULT_COORDS.lat),
    lng: z.number().min(-180).max(180).nullable().default(DEFAULT_COORDS.lng),
    /** The shop's own pages elsewhere (Google Business Profile, Facebook, YouTube …): tells search engines they are the same business. */
    profiles: z.array(z.string().trim().url().max(300).regex(/^https:\/\//i, "Links must start with https://")).max(10, "At most 10 links").default([]),
  }).refine((v) => (v.lat === null) === (v.lng === null), "Give both latitude and longitude, or neither"),
  /** Showroom opening hours, Monday to Sunday (null = closed). Not shown anywhere while every day is null. */
  hours: z.object({
    days: z
      .array(z.object({ opens: time, closes: time }).refine((d) => d.opens < d.closes, "Closing time must be after opening time").nullable())
      .length(7),
    /** Shown under the hours, e.g. "Closed on public holidays". */
    note: z.string().trim().max(120).default(""),
  }),
  /** Ownership codes for Google Search Console and Bing Webmaster Tools; added to every page's <head> while set. */
  search: z.object({
    googleVerification: verificationCode.default(""),
    bingVerification: verificationCode.default(""),
    /**
     * Google Shopping feed: products marked "Available on order" are listed as back-order, ready this many
     * days after ordering (Google needs a date for that).
     */
    orderLeadDays: z.number().int().min(1).max(60).default(7),
  }),
  hero: z.object({
    title: z.string().min(5),
    subtitle: z.string().min(5),
  }),
  /** Lipa Mdogo Mdogo: pay a deposit, then the balance in small weekly/monthly payments. */
  installments: z
    .object({
      enabled: z.boolean(),
      /** Smallest deposit customers may choose (percent of the order). */
      minDepositPercent: z.number().int().min(0).max(90),
      /** Longest plan, in months (weekly plans may have up to 4 payments per month). */
      maxMonths: z.number().int().min(1).max(24),
      /** Orders below this amount must be paid in full. */
      minOrderKes: z.number().int().min(0),
      allowWeekly: z.boolean(),
      allowMonthly: z.boolean(),
      /** Shown to customers at checkout. */
      terms: z.string().min(10).max(600),
    })
    .refine((v) => !v.enabled || v.allowWeekly || v.allowMonthly, "Allow weekly or monthly payments (or both)"),
  featured: z.object({
    /** Slug of the product shown in the "Featured machine" section. */
    productSlug: z.string().min(1).nullable(),
  }),
  /** "What our customers say" on the homepage: real customers' words only. The section is hidden while empty. */
  testimonials: z.object({
    items: z
      .array(
        z.object({
          name: z.string().trim().min(2, "Customer name is too short").max(60),
          /** Town or county, e.g. "Machakos". */
          place: z.string().trim().max(60),
          /** What they bought, e.g. "7.5 HP chaff cutter". */
          machine: z.string().trim().max(80),
          quote: z.string().trim().min(10, "Testimonial is too short").max(400),
        }),
      )
      .max(12, "At most 12 testimonials"),
  }),
} as const;

export type SettingKey = keyof typeof settingSchemas;
export type SettingValue<K extends SettingKey> = z.infer<(typeof settingSchemas)[K]>;

export const defaultSettings: { [K in SettingKey]: SettingValue<K> } = {
  business: { name: "Juhudi Farm", tagline: "Farm machinery that works as hard as you do" },
  contact: {
    callPhoneDisplay: "0787 769 729",
    callPhoneE164: "+254787769729",
    // The same number takes calls and WhatsApp messages (orders "via WhatsApp" are sent here).
    whatsappDisplay: "0787 769 729",
    whatsappE164: "+254787769729",
    email: null,
  },
  location: {
    street: "",
    area: "Mlolongo",
    city: "Nairobi",
    country: "Kenya",
    mapUrl: "https://www.google.com/maps/search/?api=1&query=Mlolongo%2C+Nairobi%2C+Kenya",
    ...DEFAULT_COORDS,
    profiles: [],
  },
  // Open 24 hours, 7 days a week (schema.org writes a full day as 00:00–23:59).
  hours: { days: Array.from({ length: 7 }, () => ({ opens: "00:00", closes: "23:59" })), note: "" },
  search: { googleVerification: "", bingVerification: "", orderLeadDays: 7 },
  hero: {
    title: "Farm machinery that works as hard as you do",
    subtitle:
      "Tractors, chaff cutters, water pumps, generators, solar kits and more, with honest advice to help you choose the right machine for your farm.",
  },
  featured: { productSlug: null },
  testimonials: { items: [] },
  installments: {
    enabled: true,
    minDepositPercent: 30,
    maxMonths: 6,
    minOrderKes: 10000,
    allowWeekly: true,
    allowMonthly: true,
    terms: "Pay a deposit to reserve your machine, then pay the balance in small amounts. We release the machine once it is fully paid. Missed payments may extend the plan; talk to us if you need more time.",
  },
};
