/** Server configuration from environment variables, validated once at start-up. */
import "dotenv/config";
import path from "node:path";
import { z } from "zod";

const Env = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().default(8080),
  /** Public URL of the site, e.g. https://juhudifarm.co.ke (used for login cookies, links and the sitemap). */
  BASE_URL: z.string().url().default("http://127.0.0.1:8080"),
  /** Neon Postgres (pooled connection string). Empty in development = local database in ./.local-db. */
  DATABASE_URL: z.string().min(1).optional(),
  /** Neon direct (unpooled) connection string, used by migrations and seeding. Falls back to DATABASE_URL. */
  DATABASE_URL_UNPOOLED: z.string().min(1).optional(),
  BETTER_AUTH_SECRET: z.string().min(32).optional(),
  /**
   * "Continue with Google" (optional). Google Cloud console → APIs & Services → Credentials → OAuth client ID
   * (Web application). Authorised redirect URI: <BASE_URL>/api/auth/callback/google. Both set = Google shown.
   */
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),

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
});

export type Config = Omit<z.infer<typeof Env>, "STORAGE"> & {
  STORAGE: "local" | "cloudinary";
  siteDir: string;
  adminDir: string;
  uploadDir: string;
  trustedOrigins: string[];
  /** True when "Continue with Google" is configured. */
  googleEnabled: boolean;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Empty values in .env (unfilled placeholders) count as "not set".
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v.trim() !== ""));
  if (!cleaned.BASE_URL && env.VERCEL_URL) cleaned.BASE_URL = `https://${env.VERCEL_URL}`;
  const parsed = Env.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const c = parsed.data;
  if (c.DATABASE_URL && !/^postgres(ql)?:\/\//.test(c.DATABASE_URL)) throw new Error("DATABASE_URL must be a Neon connection string starting with postgresql://");
  if (c.NODE_ENV === "production") {
    const missing = (["DATABASE_URL", "BETTER_AUTH_SECRET"] as const).filter((k) => !c[k]);
    if (missing.length) throw new Error(`Missing required production settings: ${missing.join(", ")}`);
  }
  if (Boolean(c.GOOGLE_CLIENT_ID) !== Boolean(c.GOOGLE_CLIENT_SECRET))
    throw new Error("Google sign-in needs both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (or neither, to turn it off)");
  const cloudinaryReady =Boolean(c.CLOUDINARY_CLOUD_NAME && c.CLOUDINARY_API_KEY && c.CLOUDINARY_API_SECRET);
  const storage = c.STORAGE ?? (cloudinaryReady ? "cloudinary" : "local");
  if (storage === "cloudinary" && !cloudinaryReady) throw new Error("STORAGE=cloudinary needs CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET");
  if (c.NODE_ENV === "production" && env.VERCEL === "1" && storage !== "cloudinary")
    throw new Error("Vercel storage is ephemeral. Set STORAGE=cloudinary and configure all CLOUDINARY_* keys before deploying.");
  if (c.NODE_ENV === "production" && storage === "local") console.warn("[config] Images are stored on local disk. Set the CLOUDINARY_* settings for production.");
  const origins = [c.BASE_URL, env.VERCEL_URL, env.VERCEL_BRANCH_URL, env.VERCEL_PROJECT_PRODUCTION_URL]
    .filter((value): value is string => Boolean(value))
    .map((value) => {
      try {
        return new URL(value.includes("://") ? value : `https://${value}`).origin;
      } catch {
        return null;
      }
    })
    .filter((value): value is string => value !== null);
  return {
    ...c,
    STORAGE: storage,
    siteDir: path.resolve(c.SITE_DIR),
    adminDir: path.resolve(c.ADMIN_DIR),
    uploadDir: path.resolve(c.UPLOAD_DIR),
    trustedOrigins: [...new Set(origins)],
    googleEnabled: Boolean(c.GOOGLE_CLIENT_ID && c.GOOGLE_CLIENT_SECRET),
  };
}
