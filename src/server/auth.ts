/**
 * Authentication (Better Auth).
 *  - Customers create their own account with email + password, or "Continue with Google" when
 *    GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are set. New accounts are always role "customer".
 *  - Staff and admins are created by an admin (or `npm run admin:create`). They sign in at /admin with their
 *    password, or with Google if their Google address is the same email.
 *  - A Google sign-in is only attached to an existing account whose email is verified (Better Auth's
 *    requireLocalEmailVerified default). Self-made password accounts are not verified (no email service), so
 *    nobody can pre-register someone's Gmail address with a password and later share their Google account.
 *  - Customers can still order on WhatsApp without an account and track orders with order number + phone.
 *  - Banned users cannot start a session.
 */
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";
import * as schema from "../db/schema.ts";
import type { AnyDb } from "../db/types.ts";
import type { Config } from "./config.ts";

export type Role = "customer" | "staff" | "admin";
export type AppUser = { id: string; name: string; email: string; role: Role; banned?: boolean };

const DEV_SECRET = "dev-only-secret-do-not-use-in-production-0123456789";

export function createAuth(db: AnyDb, cfg: Config) {
  return betterAuth({
    appName: "Juhudi Farm",
    baseURL: cfg.BASE_URL,
    basePath: "/api/auth",
    secret: cfg.BETTER_AUTH_SECRET ?? DEV_SECRET,
    trustedOrigins: cfg.trustedOrigins,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user: schema.user, session: schema.session, account: schema.account, verification: schema.verification },
    }),
    // Customers create their own account (always role "customer": role is not an input field).
    // Staff and admins are created by an admin with a longer password (see createStaffUser).
    emailAndPassword: { enabled: true, disableSignUp: false, minPasswordLength: 8, maxPasswordLength: 128, autoSignIn: true },
    socialProviders: cfg.googleEnabled
      ? {
          google: {
            clientId: cfg.GOOGLE_CLIENT_ID!,
            clientSecret: cfg.GOOGLE_CLIENT_SECRET!,
            // Let people pick which Google account to use (shared family phones are common).
            prompt: "select_account",
          },
        }
      : {},
    user: {
      additionalFields: {
        role: { type: "string", input: false, defaultValue: "customer" },
        banned: { type: "boolean", input: false, defaultValue: false },
        banReason: { type: "string", input: false, required: false },
        banExpires: { type: "date", input: false, required: false },
      },
    },
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    rateLimit: {
      enabled: cfg.NODE_ENV === "production",
      window: 60,
      max: 30,
      // Slow down password guessing and mass account creation (per visitor IP).
      customRules: { "/sign-in/email": { window: 60, max: 8 }, "/sign-up/email": { window: 600, max: 5 }, "/sign-in/social": { window: 60, max: 10 } },
    },
    advanced: {
      useSecureCookies: cfg.BASE_URL.startsWith("https://"),
      // Vercel puts the visitor's real IP in x-forwarded-for (and overwrites any value the browser sent),
      // so login limits apply per visitor instead of one shared bucket for everyone.
      ipAddress: { ipAddressHeaders: ["x-forwarded-for", "x-real-ip"] },
    },
    databaseHooks: {
      user: {
        create: {
          // Google can return email_verified=false for a non-Gmail address nobody proved they own. Don't let
          // that create an account (it would hold someone else's email in the shop).
          before: async (u, ctx) => {
            if (ctx?.path?.startsWith("/callback/") && !u.emailVerified) return false;
          },
        },
      },
      session: {
        create: {
          before: async (s) => {
            const u = await db.query.user.findFirst({ where: eq(schema.user.id, s.userId) });
            if (u?.banned && (!u.banExpires || u.banExpires > new Date())) return false;
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

/** Creates a staff/admin user with an email + password login (bypasses the disabled public sign-up). */
export async function createStaffUser(auth: Auth, input: { name: string; email: string; password: string; role: "staff" | "admin" }) {
  const ctx = await auth.$context;
  const email = input.email.trim().toLowerCase();
  if (input.password.length < 10) throw new Error("Password must be at least 10 characters");
  if (await ctx.internalAdapter.findUserByEmail(email)) throw new Error(`A user with email ${email} already exists`);
  const user = await ctx.internalAdapter.createUser({ name: input.name.trim(), email, emailVerified: true, role: input.role }, { method: "admin" });
  await ctx.internalAdapter.linkAccount({ userId: user.id, providerId: "credential", accountId: user.id, password: await ctx.password.hash(input.password) });
  return user as unknown as AppUser;
}

/**
 * Sets a new password for a user. Accounts that only used Google so far get an email + password login
 * added (Better Auth's updatePassword silently does nothing when there is no password login).
 */
export async function setPassword(auth: Auth, userId: string, password: string) {
  if (password.length < 10) throw new Error("Password must be at least 10 characters");
  const ctx = await auth.$context;
  if (!(await ctx.internalAdapter.findUserById(userId))) throw new Error("User not found");
  const hash = await ctx.password.hash(password);
  const credential = (await ctx.internalAdapter.findAccounts(userId)).find((a) => a.providerId === "credential");
  if (credential) await ctx.internalAdapter.updateAccount(credential.id, { password: hash });
  else await ctx.internalAdapter.linkAccount({ userId, providerId: "credential", accountId: userId, password: hash });
}
