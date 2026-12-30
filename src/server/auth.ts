/**
 * Authentication (Better Auth).
 *  - Staff / admins: email + password. Public sign-up is disabled; admins create staff accounts.
 *  - Customers: phone number + one-time SMS code (account created on first verification).
 *  - Banned users cannot start a session.
 */
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { phoneNumber } from "better-auth/plugins/phone-number";
import { eq } from "drizzle-orm";
import * as schema from "../db/schema.ts";
import type { AnyDb } from "../db/types.ts";
import { normalizeKenyanPhone } from "../lib/phone.ts";
import type { Config } from "./config.ts";
import type { Notifier } from "./notify.ts";
import { render } from "./templates.ts";
import { getSettings } from "./services/settings.ts";

export type Role = "customer" | "staff" | "admin";
export type AppUser = { id: string; name: string; email: string; role: Role; phoneNumber?: string | null; phoneNumberVerified?: boolean; banned?: boolean };

const DEV_SECRET = "dev-only-secret-do-not-use-in-production-0123456789";

export function createAuth(db: AnyDb, cfg: Config, notifier: Notifier) {
  return betterAuth({
    appName: "Juhudi Farm",
    baseURL: cfg.BASE_URL,
    basePath: "/api/auth",
    secret: cfg.BETTER_AUTH_SECRET ?? DEV_SECRET,
    trustedOrigins: [cfg.BASE_URL],
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user: schema.user, session: schema.session, account: schema.account, verification: schema.verification },
    }),
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 10 },
    user: {
      additionalFields: {
        role: { type: "string", input: false, defaultValue: "customer" },
        banned: { type: "boolean", input: false, defaultValue: false },
        banReason: { type: "string", input: false, required: false },
        banExpires: { type: "date", input: false, required: false },
      },
    },
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    rateLimit: { enabled: cfg.NODE_ENV === "production", window: 60, max: 30 },
    advanced: { useSecureCookies: cfg.BASE_URL.startsWith("https://") },
    plugins: [
      phoneNumber({
        otpLength: 6,
        expiresIn: 300,
        allowedAttempts: 3,
        phoneNumberValidator: (p) => normalizeKenyanPhone(p) === p,
        sendOTP: async ({ phoneNumber: to, code }) => {
          await notifier.sms([to], render("sms/otp", { business: (await getSettings(db)).business.name, code }));
        },
        signUpOnVerification: {
          getTempEmail: (p) => `${p.replace(/^\+/, "")}@customers.juhudifarm.invalid`,
          getTempName: (p) => p,
        },
      }),
    ],
    databaseHooks: {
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

/** Sets a new password for an existing email/password user. */
export async function setPassword(auth: Auth, userId: string, password: string) {
  if (password.length < 10) throw new Error("Password must be at least 10 characters");
  const ctx = await auth.$context;
  await ctx.internalAdapter.updatePassword(userId, await ctx.password.hash(password));
}
