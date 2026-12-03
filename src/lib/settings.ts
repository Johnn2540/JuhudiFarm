/**
 * Admin-editable site settings. Each key in the `site_settings` table holds one JSON value
 * validated by the matching zod schema below (the admin panel will reuse these schemas).
 */
import { z } from "zod";

const phoneE164 = z.string().regex(/^\+2547\d{8}$|^\+2541\d{8}$/, "Kenyan number in +2547XXXXXXXX format");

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
    area: z.string().min(2),
    city: z.string().min(2),
    country: z.string().min(2),
    mapUrl: z.string().url(),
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
    area: "Mlolongo",
    city: "Nairobi",
    country: "Kenya",
    mapUrl: "https://www.google.com/maps/search/?api=1&query=Mlolongo%2C+Nairobi%2C+Kenya",
  },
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
