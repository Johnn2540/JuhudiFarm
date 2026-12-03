/**
 * "Continue with Google" and customer requests, end to end: the real Hono app + Better Auth against Postgres
 * (PGlite). Google's token endpoint is stubbed, so the full OAuth round-trip (start → Google → callback →
 * session) runs without network access.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../src/db/schema.ts";
import type { AnyDb } from "../src/db/types.ts";
import { loadConfig } from "../src/server/config.ts";
import { createStorage } from "../src/server/storage.ts";
import { createAuth, createStaffUser } from "../src/server/auth.ts";
import { createApp } from "../src/server/app.ts";
import { resetRateLimits } from "../src/server/rate-limit.ts";

const BASE = "http://127.0.0.1:8080";
const client = new PGlite({ extensions: { pg_trgm, pgcrypto } });
const db = drizzle(client, { schema }) as unknown as AnyDb;
const cfg = loadConfig({ NODE_ENV: "test", BASE_URL: BASE, STORAGE: "local", GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "test-secret" });
const auth = createAuth(db, cfg);
const app = createApp({ db, auth, cfg, storage: createStorage(cfg) });

/** Cookie-keeping client (does not follow redirects, so we can inspect them). */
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
      const v = kv!.slice(i + 1);
      if (v === "" || /max-age=0/i.test(sc)) jar.delete(kv!.slice(0, i));
      else jar.set(kv!.slice(0, i), v);
    }
    return res;
  };
}
type Agent = ReturnType<typeof agent>;

/* ---------------------------------------------------------------- Google stub */
type Profile = { sub: string; email: string; email_verified: boolean; name: string; picture?: string; [k: string]: unknown };
let nextProfile: Profile | null = null;
const realFetch = globalThis.fetch;
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
before(() => {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      assert.ok(nextProfile, "test forgot to set the Google profile");
      const now = Math.floor(Date.now() / 1000);
      const idToken = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: "https://accounts.google.com", aud: cfg.GOOGLE_CLIENT_ID, iat: now, exp: now + 3600, ...nextProfile })}.sig`;
      return new Response(JSON.stringify({ access_token: "ya29.test", expires_in: 3599, token_type: "Bearer", scope: "openid email profile", id_token: idToken }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return realFetch(input, init);
  }) as typeof fetch;
});

/** Runs "Continue with Google" for `a` as the given Google user; returns the final redirect location. */
async function google(a: Agent, profile: Profile, callbackURL = "/?jx=account") {
  const start = await a("/api/auth/sign-in/social", { method: "POST", json: { provider: "google", callbackURL, errorCallbackURL: "/?jx=account" } });
  assert.equal(start.status, 200, await start.clone().text());
  const { url } = (await start.json()) as { url: string };
  const state = new URL(url).searchParams.get("state")!;
  nextProfile = profile;
  const cb = await a(`/api/auth/callback/google?code=test-code&state=${encodeURIComponent(state)}`);
  nextProfile = null;
  assert.equal(cb.status, 302, await cb.clone().text());
  return new URL(cb.headers.get("location")!, BASE);
}
const me = async (a: Agent) => ((await (await a("/api/me")).json()) as { user: { id: string; email: string; name: string; role: string } | null; auth: { google: boolean } });

async function signIn(email: string, password: string) {
  const a = agent();
  const res = await a("/api/auth/sign-in/email", { method: "POST", json: { email, password } });
  assert.equal(res.status, 200, await res.clone().text());
  return a;
}

before(async () => {
  await migrate(drizzle(client, { schema }), { migrationsFolder: "./drizzle" });
  await createStaffUser(auth, { name: "Admin", email: "boss@gmail.com", password: "admin-password-123", role: "admin" });
});
after(async () => {
  globalThis.fetch = realFetch;
  await client.close();
});

describe("Google sign-in configuration", () => {
  test("needs both the client ID and the secret", () => {
    assert.throws(() => loadConfig({ NODE_ENV: "test", GOOGLE_CLIENT_ID: "x" }), /GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET/);
    assert.throws(() => loadConfig({ NODE_ENV: "test", GOOGLE_CLIENT_SECRET: "x" }), /GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET/);
    assert.equal(loadConfig({ NODE_ENV: "test", GOOGLE_CLIENT_ID: " ", GOOGLE_CLIENT_SECRET: "" }).googleEnabled, false);
    assert.equal(cfg.googleEnabled, true);
  });

  test("/api/me tells the shop whether Google is offered", async () => {
    assert.deepEqual((await me(agent())).auth, { google: true });
    const off = loadConfig({ NODE_ENV: "test", BASE_URL: BASE, STORAGE: "local" });
    const offApp = createApp({ db, auth: createAuth(db, off), cfg: off, storage: createStorage(off) });
    assert.deepEqual(((await (await offApp.request(BASE + "/api/me")).json()) as { auth: unknown }).auth, { google: false });
  });

  test("the Google link goes to Google with our callback address and an account chooser", async () => {
    const res = await agent()("/api/auth/sign-in/social", { method: "POST", json: { provider: "google", callbackURL: "/?jx=account" } });
    const u = new URL(((await res.json()) as { url: string }).url);
    assert.equal(u.origin + u.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
    assert.equal(u.searchParams.get("redirect_uri"), `${BASE}/api/auth/callback/google`);
    assert.equal(u.searchParams.get("client_id"), cfg.GOOGLE_CLIENT_ID);
    assert.equal(u.searchParams.get("prompt"), "select_account");
    assert.match(u.searchParams.get("scope")!, /email/);
    assert.equal(u.searchParams.get("code_challenge_method"), "S256");
  });

  test("redirects to other websites are refused", async () => {
    const res = await agent()("/api/auth/sign-in/social", { method: "POST", json: { provider: "google", callbackURL: "https://evil.example/steal" } });
    assert.equal(res.status, 403);
  });
});

describe("Continue with Google", () => {
  test("a new Google user becomes a signed-in customer, even if the profile claims to be an admin", async () => {
    const a = agent();
    const to = await google(a, { sub: "g-1001", email: "Mary.Njeri@gmail.com", email_verified: true, name: "Mary Njeri", picture: "https://lh3.googleusercontent.com/a/x", role: "admin", banned: false });
    assert.equal(to.pathname + to.search, "/?jx=account");
    const m = await me(a);
    assert.deepEqual([m.user?.email, m.user?.name, m.user?.role], ["mary.njeri@gmail.com", "Mary Njeri", "customer"]);
    const [u] = await db.select().from(schema.user).where(eq(schema.user.email, "mary.njeri@gmail.com"));
    assert.equal(u!.emailVerified, true);
    assert.equal(u!.role, "customer");
    assert.equal((await a("/api/admin/me")).status, 403);
  });

  test("signing in again with the same Google account reuses the account", async () => {
    const a = agent();
    await google(a, { sub: "g-1001", email: "mary.njeri@gmail.com", email_verified: true, name: "Mary Njeri" });
    assert.equal((await me(a)).user?.email, "mary.njeri@gmail.com");
    const rows = await db.select().from(schema.user).where(eq(schema.user.email, "mary.njeri@gmail.com"));
    assert.equal(rows.length, 1);
  });

  test("Google opens an existing password account with the same email (no more 'account not linked')", async () => {
    resetRateLimits();
    const owner = agent();
    assert.equal((await owner("/api/auth/sign-up/email", { method: "POST", json: { email: "wanjiru@gmail.com", password: "wanjiru-pass-1", name: "Wanjiru" } })).status, 200);
    const g = agent();
    const to = await google(g, { sub: "g-2001", email: "wanjiru@gmail.com", email_verified: true, name: "Wanjiru K" });
    assert.equal(to.searchParams.get("error"), null);
    assert.equal(to.pathname + to.search, "/?jx=account");
    assert.equal((await me(g)).user?.email, "wanjiru@gmail.com");
    const rows = await db.select().from(schema.user).where(eq(schema.user.email, "wanjiru@gmail.com"));
    assert.equal(rows.length, 1, "same account, not a second one");
    assert.equal(rows[0]!.emailVerified, true, "Google proved the email");
  });

  test("…and because nobody had proved that email, the old password and its sessions are removed", async () => {
    resetRateLimits();
    const squatter = agent();
    assert.equal((await squatter("/api/auth/sign-up/email", { method: "POST", json: { email: "victim@gmail.com", password: "squatter-pass-1", name: "Squatter" } })).status, 200);
    assert.equal((await me(squatter)).user?.email, "victim@gmail.com");
    const victim = agent();
    await google(victim, { sub: "g-2002", email: "victim@gmail.com", email_verified: true, name: "Real Owner" });
    assert.equal((await me(victim)).user?.email, "victim@gmail.com");
    assert.equal((await me(squatter)).user, null, "the squatter's session is gone");
    const login = await agent()("/api/auth/sign-in/email", { method: "POST", json: { email: "victim@gmail.com", password: "squatter-pass-1" } });
    assert.equal(login.status, 401, "the squatter's password no longer works");
    const [u] = await db.select().from(schema.user).where(eq(schema.user.email, "victim@gmail.com"));
    const accounts = await db.select().from(schema.account).where(eq(schema.account.userId, u!.id));
    assert.deepEqual(accounts.map((x) => x.providerId), ["google"]);
  });

  test("an unverified Google email is not attached to an existing account", async () => {
    resetRateLimits();
    const a = agent();
    await a("/api/auth/sign-up/email", { method: "POST", json: { email: "kamau@company.example", password: "kamau-pass-12", name: "Kamau" } });
    const g = agent();
    const to = await google(g, { sub: "g-2003", email: "kamau@company.example", email_verified: false, name: "Not Kamau" });
    assert.equal(to.searchParams.get("error"), "account_not_linked");
    assert.equal((await me(g)).user, null);
    await signIn("kamau@company.example", "kamau-pass-12");
  });

  test("Google accounts with an unverified email cannot create a shop account", async () => {
    const a = agent();
    const to = await google(a, { sub: "g-3003", email: "someone@company.example", email_verified: false, name: "Unverified" });
    assert.equal(to.searchParams.get("error"), "unable_to_create_user");
    assert.equal((await me(a)).user, null);
    assert.equal((await db.select().from(schema.user).where(eq(schema.user.email, "someone@company.example"))).length, 0);
  });

  test("an admin whose login email is their Gmail can use Google to open the admin panel", async () => {
    const a = agent();
    const to = await google(a, { sub: "g-4004", email: "boss@gmail.com", email_verified: true, name: "The Boss" }, "/admin/");
    assert.equal(to.pathname, "/admin/");
    const r = await a("/api/admin/me");
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as { user: { role: string } }).user.role, "admin");
    // The password still works too.
    await signIn("boss@gmail.com", "admin-password-123");
  });

  test("blocked customers cannot sign in with Google", async () => {
    const [u] = await db.select().from(schema.user).where(eq(schema.user.email, "mary.njeri@gmail.com"));
    await db.update(schema.user).set({ banned: true }).where(eq(schema.user.id, u!.id));
    const a = agent();
    const to = await google(a, { sub: "g-1001", email: "mary.njeri@gmail.com", email_verified: true, name: "Mary Njeri" });
    assert.equal(to.searchParams.get("error"), "unable_to_create_session");
    assert.equal((await me(a)).user, null);
    await db.update(schema.user).set({ banned: false }).where(eq(schema.user.id, u!.id));
  });
});

describe("customer requests", () => {
  let mary: Agent;
  let admin: Agent;
  before(async () => {
    resetRateLimits();
    mary = agent();
    await google(mary, { sub: "g-1001", email: "mary.njeri@gmail.com", email_verified: true, name: "Mary Njeri" });
    admin = await signIn("boss@gmail.com", "admin-password-123");
  });

  test("a signed-in customer's request is linked to their account and listed in My account", async () => {
    const res = await mary("/api/inquiries", { method: "POST", json: { phone: "0712 345 678", message: "Please quote a 10HP posho mill delivered to Machakos." } });
    assert.equal(res.status, 201, await res.clone().text());
    const list = (await (await mary("/api/me/requests")).json()) as { message: string; phone: string; handled: boolean }[];
    assert.equal(list.length, 1);
    assert.equal(list[0]!.message, "Please quote a 10HP posho mill delivered to Machakos.");
    assert.equal(list[0]!.phone, "+254712345678");
    assert.equal(list[0]!.handled, false);
    const [row] = await db.select().from(schema.inquiries);
    assert.equal(row!.name, "Mary Njeri"); // filled in from the account
  });

  test("anonymous call-back requests still work and belong to nobody", async () => {
    const res = await agent()("/api/inquiries", { method: "POST", json: { phone: "0722 000 111", name: "Walk-in" } });
    assert.equal(res.status, 201);
    const rows = await db.select().from(schema.inquiries).where(eq(schema.inquiries.phone, "+254722000111"));
    assert.equal(rows[0]!.userId, null);
  });

  test("customers only see their own requests; signed-out visitors see none", async () => {
    resetRateLimits();
    const other = agent();
    await other("/api/auth/sign-up/email", { method: "POST", json: { email: "otieno@example.test", password: "otieno-pass-1", name: "Otieno" } });
    assert.deepEqual(await (await other("/api/me/requests")).json(), []);
    assert.equal((await agent()("/api/me/requests")).status, 401);
  });

  test("staff see the account email; marking it done shows in the customer's list", async () => {
    const list = (await (await admin("/api/admin/inquiries?handled=false")).json()) as { rows: { id: number; customerEmail: string | null; message: string | null }[] };
    const r = list.rows.find((x) => x.message?.startsWith("Please quote"))!;
    assert.equal(r.customerEmail, "mary.njeri@gmail.com");
    assert.equal(list.rows.find((x) => x.customerEmail === null)?.message ?? null, null);
    assert.equal((await admin(`/api/admin/inquiries/${r.id}`, { method: "PATCH", json: { handled: true } })).status, 200);
    const mine = (await (await mary("/api/me/requests")).json()) as { handled: boolean }[];
    assert.equal(mine[0]!.handled, true);
  });

  test("request validation: long messages and bad phone numbers are refused", async () => {
    resetRateLimits();
    assert.equal((await mary("/api/inquiries", { method: "POST", json: { phone: "0712345678", message: "x".repeat(1001) } })).status, 400);
    assert.equal((await mary("/api/inquiries", { method: "POST", json: { phone: "12345", message: "hi" } })).status, 400);
    const long = await mary("/api/inquiries", { method: "POST", json: { phone: "999 999 999 999", message: "hi" } });
    assert.equal(long.status, 400);
    assert.match(((await long.json()) as { error: string }).error, /valid Kenyan phone/);
  });
});

describe("admin: users and sign-in methods", () => {
  let admin: Agent;
  before(async () => {
    resetRateLimits();
    admin = await signIn("boss@gmail.com", "admin-password-123");
  });

  test("the users list shows how each person signs in", async () => {
    const r = (await (await admin("/api/admin/users?role=customer&q=mary")).json()) as { rows: { email: string; methods: string[] }[] };
    assert.deepEqual(r.rows.map((x) => [x.email, x.methods]), [["mary.njeri@gmail.com", ["google"]]]);
    const a = (await (await admin("/api/admin/users?role=admin")).json()) as { rows: { email: string; methods: string[] }[] };
    assert.deepEqual(a.rows.find((x) => x.email === "boss@gmail.com")!.methods, ["credential", "google"]);
  });

  test("resetting the password of a Google-only customer adds a working password login", async () => {
    const [u] = await db.select().from(schema.user).where(eq(schema.user.email, "mary.njeri@gmail.com"));
    assert.equal((await admin(`/api/admin/users/${u!.id}/password`, { method: "POST", json: { password: "mary-new-pass-1" } })).status, 200);
    await signIn("mary.njeri@gmail.com", "mary-new-pass-1");
    // Google keeps working for her as well.
    const g = agent();
    await google(g, { sub: "g-1001", email: "mary.njeri@gmail.com", email_verified: true, name: "Mary Njeri" });
    assert.equal((await me(g)).user?.email, "mary.njeri@gmail.com");
    // A second reset changes the existing password instead of adding another login.
    assert.equal((await admin(`/api/admin/users/${u!.id}/password`, { method: "POST", json: { password: "mary-newer-pass-2" } })).status, 200);
    await signIn("mary.njeri@gmail.com", "mary-newer-pass-2");
    const creds = (await db.select().from(schema.account).where(eq(schema.account.userId, u!.id))).filter((x) => x.providerId === "credential");
    assert.equal(creds.length, 1);
  });

  test("resetting the password of an unknown user is a clear 404", async () => {
    assert.equal((await admin("/api/admin/users/does-not-exist/password", { method: "POST", json: { password: "whatever-pass-1" } })).status, 404);
  });

  test("customers and signed-out visitors cannot use the admin API", async () => {
    resetRateLimits();
    const cust = await signIn("mary.njeri@gmail.com", "mary-newer-pass-2");
    assert.equal((await cust("/api/admin/users")).status, 403);
    assert.equal((await cust("/api/admin/inquiries")).status, 403);
    assert.equal((await agent()("/api/admin/me")).status, 401);
  });
});

describe("phone number on the account", () => {
  test("a new Google customer has no phone yet and can save one (any common Kenyan format)", async () => {
    resetRateLimits();
    const a = agent();
    await google(a, { sub: "g-5005", email: "achieng@gmail.com", email_verified: true, name: "Achieng Otieno" });
    const m1 = (await me(a)) as unknown as { user: { phone: string | null } };
    assert.equal(m1.user.phone, null);
    const bad = await a("/api/me", { method: "PATCH", json: { phone: "12345" } });
    assert.equal(bad.status, 400);
    const ok = await a("/api/me", { method: "PATCH", json: { phone: "0712 345 678" } });
    assert.equal(ok.status, 200, await ok.clone().text());
    const m2 = (await me(a)) as unknown as { user: { phone: string | null } };
    assert.equal(m2.user.phone, "+254712345678");
    assert.equal((await a("/api/me", { method: "PATCH", json: { phone: "+254 110 000 111" } })).status, 200);
    assert.equal(((await me(a)) as unknown as { user: { phone: string } }).user.phone, "+254110000111");
  });

  test("signed-out visitors cannot change anything; role cannot be changed this way", async () => {
    assert.equal((await agent()("/api/me", { method: "PATCH", json: { phone: "0712345678" } })).status, 401);
    const a = await signIn("wanjiru@gmail.com", "wanjiru-pass-1").catch(() => null);
    const g = agent();
    await google(g, { sub: "g-2001", email: "wanjiru@gmail.com", email_verified: true, name: "Wanjiru K" });
    const r = await g("/api/me", { method: "PATCH", json: { phone: "0712345678", role: "admin" } });
    assert.equal(r.status, 200);
    assert.equal((await me(g)).user?.role, "customer");
    void a;
  });

  test("the first phone used in a request is remembered on the account, and admins see it", async () => {
    resetRateLimits();
    const a = agent();
    await google(a, { sub: "g-6006", email: "mutua@gmail.com", email_verified: true, name: "Mutua" });
    assert.equal((await a("/api/inquiries", { method: "POST", json: { phone: "0733 111 222", message: "Price of a chaff cutter?" } })).status, 201);
    const [u] = await db.select().from(schema.user).where(eq(schema.user.email, "mutua@gmail.com"));
    assert.equal(u!.phone, "+254733111222");
    // A later, different number does not overwrite the one on the account.
    assert.equal((await a("/api/inquiries", { method: "POST", json: { phone: "0744 999 888", message: "And delivery?" } })).status, 201);
    const [u2] = await db.select().from(schema.user).where(eq(schema.user.email, "mutua@gmail.com"));
    assert.equal(u2!.phone, "+254733111222");
    const admin = await signIn("boss@gmail.com", "admin-password-123");
    const list = (await (await admin("/api/admin/users?q=0733111222")).json()) as { rows: { email: string; phone: string }[] };
    assert.deepEqual(list.rows.map((x) => [x.email, x.phone]), [["mutua@gmail.com", "+254733111222"]]);
  });
});

describe("forgot password → admin sends a reset link", () => {
  let admin: Agent;
  let userId: string;
  before(async () => {
    resetRateLimits();
    admin = await signIn("boss@gmail.com", "admin-password-123");
    const a = agent();
    assert.equal((await a("/api/auth/sign-up/email", { method: "POST", json: { email: "njoroge@example.test", password: "njoroge-pass-1", name: "Njoroge Kariuki" } })).status, 200);
    await a("/api/me", { method: "PATCH", json: { phone: "0700 123 456" } });
    userId = (await db.select().from(schema.user).where(eq(schema.user.email, "njoroge@example.test")))[0]!.id;
  });

  test("the request looks the same whether or not the email has an account", async () => {
    const known = await agent()("/api/password-help", { method: "POST", json: { email: "Njoroge@Example.test", phone: "0700 123 456" } });
    const unknown = await agent()("/api/password-help", { method: "POST", json: { email: "nobody@example.test", phone: "0700 999 999" } });
    assert.equal(known.status, 201);
    assert.equal(unknown.status, 201);
    assert.deepEqual(await known.json(), await unknown.json());
    assert.equal((await agent()("/api/password-help", { method: "POST", json: { email: "not-an-email", phone: "0700 123 456" } })).status, 400);
    assert.equal((await agent()("/api/password-help", { method: "POST", json: { email: "a@b.co", phone: "123" } })).status, 400);
  });

  test("admins see it in Requests with the account and its phone; asking twice doesn't duplicate it", async () => {
    await agent()("/api/password-help", { method: "POST", json: { email: "njoroge@example.test", phone: "0700 123 456" } });
    const list = (await (await admin("/api/admin/inquiries?handled=false")).json()) as {
      rows: { id: number; kind: string; email: string | null; userId: string | null; phone: string; accountPhone: string | null; customerEmail: string | null }[];
    };
    const mine = list.rows.filter((x) => x.kind === "password_reset" && x.email === "njoroge@example.test");
    assert.equal(mine.length, 1);
    assert.equal(mine[0]!.userId, userId);
    assert.equal(mine[0]!.phone, "+254700123456");
    assert.equal(mine[0]!.accountPhone, "+254700123456");
    const nobody = list.rows.find((x) => x.email === "nobody@example.test")!;
    assert.equal(nobody.userId, null);
  });

  test("it is not shown as a request in the customer's own list", async () => {
    resetRateLimits();
    const a = await signIn("njoroge@example.test", "njoroge-pass-1");
    const mine = (await (await a("/api/me/requests")).json()) as unknown[];
    assert.equal(mine.length, 0);
  });

  test("only admins can create reset links", async () => {
    resetRateLimits();
    const cust = await signIn("njoroge@example.test", "njoroge-pass-1");
    assert.equal((await cust(`/api/admin/users/${userId}/reset-link`, { method: "POST", json: {} })).status, 403);
    await createStaffUser(auth, { name: "Staff", email: "staff@example.test", password: "staff-password-1", role: "staff" });
    const staff = await signIn("staff@example.test", "staff-password-1");
    assert.equal((await staff(`/api/admin/users/${userId}/reset-link`, { method: "POST", json: {} })).status, 403);
    assert.equal((await admin("/api/admin/users/nope/reset-link", { method: "POST", json: {} })).status, 404);
  });

  test("the link works once, sets the new password and signs the account out everywhere", async () => {
    resetRateLimits();
    const before = await signIn("njoroge@example.test", "njoroge-pass-1");
    const req = (await (await admin("/api/admin/inquiries?handled=false")).json()) as { rows: { id: number; email: string | null }[] };
    const inquiryId = req.rows.find((x) => x.email === "njoroge@example.test")!.id;
    const first = (await (await admin(`/api/admin/users/${userId}/reset-link`, { method: "POST", json: {} })).json()) as { url: string };
    const res = await admin(`/api/admin/users/${userId}/reset-link`, { method: "POST", json: { inquiryId } });
    assert.equal(res.status, 200);
    const link = (await res.json()) as { url: string; phone: string; whatsappText: string; expiresAt: string };
    assert.match(link.url, /^http:\/\/127\.0\.0\.1:8080\/#reset=[A-Za-z0-9_-]{32}$/);
    assert.equal(link.phone, "+254700123456");
    assert.ok(link.whatsappText.includes(link.url) && link.whatsappText.startsWith("Hello Njoroge"));
    const hours = (new Date(link.expiresAt).getTime() - Date.now()) / 3600_000;
    assert.ok(hours > 23.9 && hours <= 24, String(hours));
    // the request is marked handled
    const [inq] = await db.select().from(schema.inquiries).where(eq(schema.inquiries.id, inquiryId));
    assert.equal(inq!.handled, true);

    const tokenOf = (u: string) => u.split("#reset=")[1]!;
    const pub = agent();
    // a newer link replaces the older one
    const old = await pub("/api/auth/reset-password", { method: "POST", json: { token: tokenOf(first.url), newPassword: "brand-new-pass-1" } });
    assert.equal(old.status, 400);
    const short = await pub("/api/auth/reset-password", { method: "POST", json: { token: tokenOf(link.url), newPassword: "short" } });
    assert.equal(short.status, 400);
    const ok = await pub("/api/auth/reset-password", { method: "POST", json: { token: tokenOf(link.url), newPassword: "brand-new-pass-1" } });
    assert.equal(ok.status, 200, await ok.clone().text());
    assert.equal((await me(before)).user, null, "signed out on other devices");
    await signIn("njoroge@example.test", "brand-new-pass-1");
    const oldPw = await agent()("/api/auth/sign-in/email", { method: "POST", json: { email: "njoroge@example.test", password: "njoroge-pass-1" } });
    assert.equal(oldPw.status, 401);
    const again = await pub("/api/auth/reset-password", { method: "POST", json: { token: tokenOf(link.url), newPassword: "another-pass-12" } });
    assert.equal(again.status, 400, "a link works only once");
  });

  test("expired links are refused", async () => {
    resetRateLimits();
    const link = (await (await admin(`/api/admin/users/${userId}/reset-link`, { method: "POST", json: {} })).json()) as { url: string };
    const token = link.url.split("#reset=")[1]!;
    await db.update(schema.verification).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.verification.identifier, `reset-password:${token}`));
    const r = await agent()("/api/auth/reset-password", { method: "POST", json: { token, newPassword: "expired-pass-12" } });
    assert.equal(r.status, 400);
  });

  test("a Google-only customer can get a password through a reset link", async () => {
    resetRateLimits();
    const [u] = await db.select().from(schema.user).where(eq(schema.user.email, "achieng@gmail.com"));
    const link = (await (await admin(`/api/admin/users/${u!.id}/reset-link`, { method: "POST", json: {} })).json()) as { url: string };
    const r = await agent()("/api/auth/reset-password", { method: "POST", json: { token: link.url.split("#reset=")[1], newPassword: "achieng-pass-1" } });
    assert.equal(r.status, 200);
    await signIn("achieng@gmail.com", "achieng-pass-1");
    const methods = (await db.select().from(schema.account).where(eq(schema.account.userId, u!.id))).map((x) => x.providerId).sort();
    assert.deepEqual(methods, ["credential", "google"]);
  });
});
