/** Server configuration from environment variables, validated once at start-up. */
import "dotenv/config";
import path from "node:path";
import { z } from "zod";

const bool = z
  .string()
  .optional()
  .transform((v) => v === "1" || v === "true");
const list = z
  .string()
  .optional()
  .transform((v) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : []));

const Env = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().default(8080),
  /** Public URL of the site, e.g. https://juhudifarm.co.ke (used for auth cookies, callbacks, sitemap). */
  BASE_URL: z.string().url().default("http://127.0.0.1:8080"),
  DATABASE_URL: z.string().min(1).optional(),
  BETTER_AUTH_SECRET: z.string().min(32).optional(),

  SITE_DIR: z.string().default("./public"),
  ADMIN_DIR: z.string().default("./admin/dist"),

  /** Image storage: "cloudinary" (production) or "local" (UPLOAD_DIR, served at /uploads). Auto: cloudinary when its keys are set. */
  STORAGE: z.enum(["local", "cloudinary"]).optional(),
  UPLOAD_DIR: z.string().default("./uploads"),
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  /** Folder inside your Cloudinary media library. */
  CLOUDINARY_FOLDER: z.string().default("juhudi-farm/products"),

  /** SMS via Africa's Talking. When unset, SMS are logged to the console instead of sent. */
  AT_USERNAME: z.string().optional(),
  AT_API_KEY: z.string().optional(),
  AT_SENDER_ID: z.string().optional(),
  /** Email via Resend. When unset, emails are logged. */
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default("Juhudi Farm <orders@juhudifarm.co.ke>"),
  /** Who is alerted about new orders / inquiries. */
  ORDER_ALERT_PHONES: list,
  ORDER_ALERT_EMAILS: list,

  /** M-Pesa Daraja (STK Push). Disabled unless MPESA_ENABLED=true and all keys are set. */
  MPESA_ENABLED: bool,
  MPESA_ENV: z.enum(["sandbox", "production"]).default("sandbox"),
  MPESA_CONSUMER_KEY: z.string().optional(),
  MPESA_CONSUMER_SECRET: z.string().optional(),
  MPESA_SHORTCODE: z.string().optional(),
  MPESA_PASSKEY: z.string().optional(),
  /** "CustomerPayBillOnline" (Paybill) or "CustomerBuyGoodsOnline" (Till). */
  MPESA_TRANSACTION_TYPE: z.enum(["CustomerPayBillOnline", "CustomerBuyGoodsOnline"]).default("CustomerPayBillOnline"),
  /** For Till numbers, the store number that receives the money (PartyB). Defaults to the shortcode. */
  MPESA_PARTY_B: z.string().optional(),
  /** Secret path segment that Safaricom must call back on (keeps the callback URL unguessable). */
  MPESA_CALLBACK_SECRET: z.string().optional(),
});

export type Config = Omit<z.infer<typeof Env>, "STORAGE"> & { STORAGE: "local" | "cloudinary"; siteDir: string; adminDir: string; uploadDir: string };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Empty values in .env (unfilled placeholders) count as "not set".
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v.trim() !== ""));
  const parsed = Env.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const c = parsed.data;
  if (c.NODE_ENV === "production") {
    const missing = (["DATABASE_URL", "BETTER_AUTH_SECRET"] as const).filter((k) => !c[k]);
    if (missing.length) throw new Error(`Missing required production settings: ${missing.join(", ")}`);
  }
  const cloudinaryReady = Boolean(c.CLOUDINARY_CLOUD_NAME && c.CLOUDINARY_API_KEY && c.CLOUDINARY_API_SECRET);
  const storage = c.STORAGE ?? (cloudinaryReady ? "cloudinary" : "local");
  if (storage === "cloudinary" && !cloudinaryReady) throw new Error("STORAGE=cloudinary needs CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET");
  if (c.NODE_ENV === "production" && storage === "local") console.warn("[config] Images are stored on local disk. Set the CLOUDINARY_* settings for production.");
  return {
    ...c,
    STORAGE: storage,
    siteDir: path.resolve(c.SITE_DIR),
    adminDir: path.resolve(c.ADMIN_DIR),
    uploadDir: path.resolve(c.UPLOAD_DIR),
  };
}
