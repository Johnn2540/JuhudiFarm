/**
 * Authentication (Better Auth).
 *  - Customers create their own account with email + password, or "Continue with Google" when
 *    GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are set. New accounts are always role "customer".
 *  - Staff and admins are created by an admin (or `npm run admin:create`). They sign in at /admin with their
 *    password, or with Google if their Google address is the same email.
 *  - "Continue with Google" with an email that already has a shop account signs in to that account, as long
 *    as Google has verified the email. Self-made password accounts are not verified (the shop sends no email),
 *    so someone could have pre-registered another person's Gmail address with a password: when Google proves
 *    the real owner, that old password and every open session are removed (see account.create.before). The
 *    owner keeps Google and can set a new password with a reset link.
 *  - Forgot password: the customer asks (POST /api/password-help); an admin creates a one-time reset link
 *    (createResetLink, valid 24 hours) and sends it on WhatsApp. The shop page at /#reset=<token> sets the new
 *    password through Better Auth's /reset-password, which also signs the account out everywhere.
 *  - Customers can still order on WhatsApp without an account and track orders with order number + phone.
 *  - Banned users cannot start a session.
 */
import { randomBytes } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { and, eq, like, ne, sql } from "drizzle-orm";
import * as schema from "../db/schema.ts";
import type { AnyDb } from "../db/types.ts";
import type { Config } from "./config.ts";

export type Role = "customer" | "staff" | "admin";
export type AppUser = { id: string; name: string; email: string; role: Role; phone?: string | null; banned?: boolean };

/** How long an admin-made password reset link works. */
export const RESET_LINK_HOURS = 24;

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
    emailAndPassword: {
      enabled: true,
      disableSignUp: false,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      autoSignIn: true,
      // A new password from a reset link signs the account out on every device.
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: RESET_LINK_HOURS * 3600,
    },
    account: {
      // Google sign-in also opens an existing account with the same (Google-verified) email. Better Auth refuses
      // that by default when the shop never verified the email itself; the account hook below makes it safe.
      accountLinking: { enabled: true, requireLocalEmailVerified: false },
    },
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
        phone: { type: "string", input: false, required: false },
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
      account: {
        create: {
          // Google is being attached to an account whose email the shop never verified (a self-made password
          // account). Google has just proved who owns the email, so whoever set that password may not be the
          // owner: remove the password login and sign out every session before the owner gets in.
          before: async (a, ctx) => {
            if (a.providerId !== "google" || !ctx) return;
            const ia = ctx.context.internalAdapter;
            const u = await ia.findUserById(a.userId);
            if (!u || u.emailVerified) return;
            for (const old of await ia.findAccounts(a.userId)) if (old.providerId === "credential") await ia.deleteAccount(old.id);
            await ia.deleteUserSessions(a.userId);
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

/**
 * Creates a one-time password reset link for a user (staff send it to the customer on WhatsApp). Any older
 * link for the same user stops working. Opening it lets the customer choose a new password, which also adds a
 * password login to Google-only accounts.
 */
export async function createResetLink(auth: Auth, db: AnyDb, baseUrl: string, userId: string) {
  const ctx = await auth.$context;
  if (!(await ctx.internalAdapter.findUserById(userId))) throw new Error("User not found");
  await db.delete(schema.verification).where(and(eq(schema.verification.value, userId), like(schema.verification.identifier, "reset-password:%")));
  const token = randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + RESET_LINK_HOURS * 3600_000);
  await ctx.internalAdapter.createVerificationValue({ identifier: `reset-password:${token}`, value: userId, expiresAt });
  // The token sits after "#", so it never reaches server logs or link previews.
  return { url: `${baseUrl.replace(/\/$/, "")}/#reset=${token}`, expiresAt };
}

/** Checks a user's current password: true/false, or null when the account has no password login (Google only). */
export async function checkPassword(auth: Auth, userId: string, password: string): Promise<boolean | null> {
  const ctx = await auth.$context;
  const credential = (await ctx.internalAdapter.findAccounts(userId)).find((a) => a.providerId === "credential");
  if (!credential?.password) return null;
  return ctx.password.verify({ hash: credential.password, password });
}

/**
 * Changes a user's sign-in email (lower-cased; refused if another account uses it). Google sign-in with the
 * new address will open this account, so staff and admin addresses count as verified (an admin or the
 * password holder chose them, as with createStaffUser); a customer's does not, so the real owner signing in
 * with Google later replaces whatever password was set (see the account hook above).
 */
export async function changeEmail(db: AnyDb, userId: string, email: string): Promise<string> {
  const next = email.trim().toLowerCase();
  const [u] = await db.select({ email: schema.user.email, role: schema.user.role }).from(schema.user).where(eq(schema.user.id, userId));
  if (!u) throw new Error("User not found");
  if (u.email === next) return next;
  const [taken] = await db.select({ id: schema.user.id }).from(schema.user).where(and(sql`lower(${schema.user.email}) = ${next}`, ne(schema.user.id, userId)));
  if (taken) throw new Error(`Another account already uses ${next}`);
  await db.update(schema.user).set({ email: next, emailVerified: u.role !== "customer", updatedAt: new Date() }).where(eq(schema.user.id, userId));
  return next;
}
