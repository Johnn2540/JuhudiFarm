import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { SIGNED_OUT, api, type ApiError, type Me, type Role } from "./api";
import { Link, Router, match, useRouter } from "./router";
import { ToastProvider } from "./ui";
import { Dashboard } from "./pages/Dashboard";
import { OrderPage, Orders } from "./pages/Orders";
import { NewOrder } from "./pages/NewOrder";
import { ProductEdit, Products } from "./pages/Products";
import { Categories } from "./pages/Categories";
import { Inquiries } from "./pages/Inquiries";
import { Users } from "./pages/Users";
import { Settings } from "./pages/Settings";
import { Account } from "./pages/Account";
import { GuideEdit, Guides } from "./pages/Guides";
import { Activity } from "./pages/Activity";
import juhudiFarmLogo from "../../public/juhudi-agro-logo.webp";
import { Icon, type IconName } from "./icons";

/** Plain message for the error code Better Auth adds to the address after a failed Google sign-in. */
function googleError(code: string | null): string {
  if (!code) return "";
  if (code === "account_not_linked") return "Google couldn't confirm this email address, so it can't open this account. Sign in with your email and password instead.";
  if (code === "unable_to_create_session") return "This account is blocked. Ask an admin to unblock it.";
  if (code === "unable_to_create_user") return "Google didn't confirm this email address. Use another Google account.";
  if (code === "access_denied") return "Google sign-in was cancelled.";
  return "Google sign-in didn't work. Please try again or use your email and password.";
}

/** Reads "?error=<code>" (set by a failed Google sign-in) once and removes it from the address bar. */
function takeAuthError(): string {
  const sp = new URLSearchParams(location.search);
  const code = sp.get("error");
  if (!code) return "";
  sp.delete("error");
  sp.delete("error_description");
  history.replaceState(null, "", location.pathname + (sp.toString() ? `?${sp}` : ""));
  return googleError(code);
}

type SignedInElsewhere = { name: string; email: string; role: Role };

function Login({ onDone, google, wrongAccount, notice, onSignOut }: { onDone: (u: Me) => void; google: boolean; wrongAccount: SignedInElsewhere | null; notice?: string; onSignOut: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(() => takeAuthError() || notice || "");
  const finish = async () => {
    try {
      onDone((await api.get<{ user: Me }>("/api/admin/me")).user);
    } catch (e) {
      const status = (e as ApiError).status;
      setErr(status === 403 ? "This account is not a staff or admin account, so it cannot use the admin panel." : (e as Error).message);
      if (status === 403) await api.post("/api/auth/sign-out", {}).catch(() => {});
    }
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErr("");
    setBusy(true);
    try {
      await api.post("/api/auth/sign-in/email", { email: email.trim().toLowerCase(), password });
      await finish();
    } catch (e) {
      const status = (e as ApiError).status;
      setErr(status === 401 ? "Wrong email or password." : status === 403 ? "This account is blocked. Ask an admin to unblock it." : status === 429 ? "Too many attempts. Wait a minute and try again." : "Could not sign in. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  const withGoogle = async () => {
    setErr("");
    setBusy(true);
    try {
      const r = await api.post<{ url: string }>("/api/auth/sign-in/social", { provider: "google", callbackURL: "/admin/", errorCallbackURL: "/admin/" });
      location.assign(r.url); // stays "busy" while the browser goes to Google
    } catch (e) {
      setErr((e as ApiError).status === 429 ? "Too many attempts. Wait a minute and try again." : "Could not start Google sign-in. Please try again.");
      setBusy(false);
    }
  };
  return (
    <div className="login">
      <form className="card login-card" onSubmit={submit}>
        <div className="center"><Brand size="lg" /></div>
        <h1>Admin sign in</h1>
        <p className="muted small center">For Juhudi Farm staff and admins.</p>
        {wrongAccount && (
          <div className="notice">
            <span>You are signed in as <b>{wrongAccount.email}</b>, a customer account. It cannot open the admin panel.</span>
            <button type="button" className="btn small" onClick={onSignOut}>Sign out and use a staff account</button>
          </div>
        )}
        {google && (
          <>
            <button type="button" className="btn block google" disabled={busy} onClick={withGoogle}><GoogleG /> Continue with Google</button>
            <p className="or"><span>or sign in with email</span></p>
          </>
        )}
        <label className="field"><span className="field-l">Email</span><input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label className="field"><span className="field-l">Password</span><input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {err && <p className="error" role="alert">{err}</p>}
        <button className="btn primary block" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        <p className="muted small center">Forgot your password? Ask an admin to reset it in Users. <a href="/">Back to the shop</a></p>
      </form>
    </div>
  );
}

function GoogleG() {
  return (
    <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true" focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

const NAV: { group: string; items: { to: string; label: string; icon: IconName; admin?: boolean }[] }[] = [
  { group: "Overview", items: [{ to: "/", label: "Dashboard", icon: "dashboard" }] },
  {
    group: "Sales",
    items: [
      { to: "/orders", label: "Orders", icon: "orders" },
      { to: "/inquiries", label: "Requests", icon: "requests" },
    ],
  },
  {
    group: "Catalogue",
    items: [
      { to: "/products", label: "Products", icon: "products" },
      { to: "/categories", label: "Categories", icon: "categories" },
      { to: "/guides", label: "Buying guides", icon: "book" },
    ],
  },
  {
    group: "Administration",
    items: [
      { to: "/users", label: "Users", icon: "users", admin: true },
      { to: "/settings", label: "Site settings", icon: "settings" },
      { to: "/activity", label: "Activity log", icon: "activity", admin: true },
      { to: "/account", label: "My account", icon: "user" },
    ],
  },
];

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

/** The shop's logo: the emblem cropped from the logo file plus the "JUHUDI / FARM" wordmark (same as the shop header and footer). */
function Brand({ dark, size }: { dark?: boolean; size?: "lg" }) {
  return (
    <span className={`jbrand${dark ? " dark" : ""}${size === "lg" ? " lg" : ""}`} role="img" aria-label="Juhudi Farm">
      <span className="jbrand-logo" style={{ backgroundImage: `url(${juhudiFarmLogo})` }} />
      <span className="jbrand-t"><b>JUHUDI</b><small>Farm</small></span>
    </span>
  );
}

function Shell({ me, onLogout, onMe }: { me: Me; onLogout: () => void; onMe: (me: Me) => void }) {
  const { path } = useRouter();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const isAdmin = me.role === "admin";
  const routes: [string, (p: Record<string, string>) => React.ReactNode][] = [
    ["/", () => <Dashboard />],
    ["/orders", () => <Orders />],
    ["/orders/new", () => <NewOrder isAdmin={isAdmin} />],
    ["/orders/:id", (p) => <OrderPage id={p.id!} isAdmin={isAdmin} />],
    ["/products", () => <Products />],
    ["/products/new", () => <ProductEdit />],
    ["/products/:id", (p) => <ProductEdit id={p.id!} />],
    ["/categories", () => <Categories />],
    ["/guides", () => <Guides />],
    ["/guides/new", () => <GuideEdit />],
    ["/guides/:slug", (p) => <GuideEdit slug={p.slug!} />],
    ["/inquiries", () => <Inquiries me={me} />],
    ["/users", () => (isAdmin ? <Users me={me} /> : <NoAccess />)],
    ["/settings", () => <Settings canEdit={isAdmin} />],
    ["/activity", () => (isAdmin ? <Activity /> : <NoAccess />)],
    ["/account", () => <Account onSaved={onMe} />],
  ];
  let page: React.ReactNode = <div className="state">Page not found. <Link to="/">Go to the dashboard</Link></div>;
  for (const [pattern, render] of routes) {
    const m = match(pattern, path);
    if (m) {
      page = render(m);
      break;
    }
  }
  const active = (to: string) => (to === "/" ? path === "/" : path === to || path.startsWith(to + "/"));
  return (
    <div className="shell">
      <aside id="admin-nav" className={`side${open ? " open" : ""}`} aria-label="Admin menu">
        <div className="brand">
          <Brand dark />
          <span className="brand-tag">Admin</span>
          <button className="side-x" aria-label="Close menu" onClick={() => setOpen(false)}><Icon name="close" /></button>
        </div>
        <nav>
          {NAV.map((g) => {
            const items = g.items.filter((n) => !n.admin || isAdmin);
            if (!items.length) return null;
            return (
              <div className="nav-g" key={g.group}>
                <span className="nav-l">{g.group}</span>
                {items.map((n) => (
                  <Link key={n.to} to={n.to} className={active(n.to) ? "on" : ""}><Icon name={n.icon} />{n.label}</Link>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="side-foot">
          <Link to="/account" className="me">
            <span className="avatar" aria-hidden="true">{initials(me.name)}</span>
            <span className="me-t"><b>{me.name}</b><small>{me.email}</small></span>
          </Link>
          <button className="btn block ghost-dark" onClick={onLogout}><Icon name="logout" size={16} />Sign out</button>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <button className="btn icon menu-b" aria-label="Menu" aria-controls="admin-nav" aria-expanded={open} onClick={() => setOpen((o) => !o)}><Icon name="menu" /></button>
          <span className="topbar-brand"><Brand /></span>
          <span className="topbar-sp" />
          <a className="btn small" href="/" target="_blank" rel="noreferrer"><Icon name="external" size={15} /><span className="hide-s">View shop</span></a>
          <span className="role-chip" title={me.email}><span className="avatar sm" aria-hidden="true">{initials(me.name)}</span><span className="hide-s">{me.role === "admin" ? "Admin" : "Staff"}</span></span>
        </header>
        {open && <div className="scrim" onClick={() => setOpen(false)} />}
        <main className="content">{page}</main>
      </div>
    </div>
  );
}

function NoAccess() {
  return <div className="state">Only admins can open this page.</div>;
}

type Session = { me: Me | null; google: boolean; other: SignedInElsewhere | null; error?: string };

async function loadSession(): Promise<Session> {
  const pub = await api.get<{ user: SignedInElsewhere | null; auth?: { google?: boolean } }>("/api/me");
  const google = Boolean(pub.auth?.google);
  if (!pub.user) return { me: null, google, other: null };
  try {
    return { me: (await api.get<{ user: Me }>("/api/admin/me")).user, google, other: null };
  } catch (e) {
    if ((e as ApiError).status === 403) return { me: null, google, other: pub.user };
    throw e;
  }
}

function App() {
  const [s, setS] = useState<Session | undefined>(undefined);
  const [failed, setFailed] = useState("");
  const load = () => {
    setFailed("");
    loadSession().then(setS, (e: Error) => setFailed(e.message || "The server did not answer."));
  };
  useEffect(load, []);
  useEffect(() => {
    const ended = () => setS((x) => (x?.me ? { me: null, google: x.google, other: null, error: "Your session ended. Please sign in again." } : x));
    addEventListener(SIGNED_OUT, ended);
    return () => removeEventListener(SIGNED_OUT, ended);
  }, []);
  const signOut = async () => {
    await api.post("/api/auth/sign-out", {}).catch(() => {});
    setS((x) => ({ me: null, google: x?.google ?? false, other: null }));
  };
  if (failed) return <div className="state err">Could not reach the server: {failed} <button className="btn small" onClick={load}>Try again</button></div>;
  if (s === undefined) return <div className="state">Loading…</div>;
  const me = s.me;
  if (!me) return <Login google={s.google} wrongAccount={s.other} notice={s.error} onSignOut={signOut} onDone={(u) => setS({ me: u, google: s.google, other: null })} />;
  return (
    <Router>
      <Shell me={me} onLogout={signOut} onMe={(u) => setS((x) => (x ? { ...x, me: { ...x.me!, ...u } } : x))} />
    </Router>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ToastProvider>
      <App />
    </ToastProvider>
  </StrictMode>,
);
