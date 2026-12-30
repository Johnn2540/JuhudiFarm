import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { api, type Me } from "./api";
import { Link, Router, match, useRouter } from "./router";
import { ToastProvider, useAction } from "./ui";
import { Dashboard } from "./pages/Dashboard";
import { OrderPage, Orders } from "./pages/Orders";
import { NewOrder } from "./pages/NewOrder";
import { ProductEdit, Products } from "./pages/Products";
import { Categories } from "./pages/Categories";
import { Inquiries } from "./pages/Inquiries";
import { Users } from "./pages/Users";
import { Settings } from "./pages/Settings";
import { Activity } from "./pages/Activity";

function Login({ onDone }: { onDone: (u: Me) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { busy, run } = useAction();
  const [err, setErr] = useState("");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    const ok = await run(() => api.post("/api/auth/sign-in/email", { email, password }));
    if (!ok) return setErr("Wrong email or password.");
    const me = await run(() => api.get<{ user: Me }>("/api/admin/me"));
    if (me) onDone(me.user);
    else setErr("This account cannot use the admin panel.");
  };
  return (
    <div className="login">
      <form className="card login-card" onSubmit={submit}>
        <img src="/juhudi-agro-logo.webp" alt="" className="login-logo" />
        <h1>Juhudi Farm Admin</h1>
        <label className="field"><span className="field-l">Email</span><input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label className="field"><span className="field-l">Password</span><input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {err && <p className="error">{err}</p>}
        <button className="btn primary block" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
    </div>
  );
}

const NAV: { to: string; label: string; icon: string; admin?: boolean }[] = [
  { to: "/", label: "Dashboard", icon: "◧" },
  { to: "/orders", label: "Orders", icon: "🧾" },
  { to: "/products", label: "Products", icon: "🚜" },
  { to: "/categories", label: "Categories", icon: "🗂" },
  { to: "/inquiries", label: "Call-backs", icon: "📞" },
  { to: "/users", label: "Users", icon: "👥", admin: true },
  { to: "/settings", label: "Site settings", icon: "⚙" },
  { to: "/activity", label: "Activity", icon: "🕘", admin: true },
];

function Shell({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const { path } = useRouter();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  const isAdmin = me.role === "admin";
  const routes: [string, (p: Record<string, string>) => React.ReactNode][] = [
    ["/", () => <Dashboard />],
    ["/orders", () => <Orders />],
    ["/orders/new", () => <NewOrder />],
    ["/orders/:id", (p) => <OrderPage id={p.id!} />],
    ["/products", () => <Products />],
    ["/products/new", () => <ProductEdit />],
    ["/products/:id", (p) => <ProductEdit id={p.id!} />],
    ["/categories", () => <Categories />],
    ["/inquiries", () => <Inquiries />],
    ["/users", () => (isAdmin ? <Users me={me} /> : <NoAccess />)],
    ["/settings", () => <Settings canEdit={isAdmin} />],
    ["/activity", () => (isAdmin ? <Activity /> : <NoAccess />)],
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
      <aside className={`side${open ? " open" : ""}`}>
        <div className="brand"><img src="/juhudi-agro-logo.webp" alt="" /><span><b>JUHUDI</b><small>Admin</small></span></div>
        <nav>
          {NAV.filter((n) => !n.admin || isAdmin).map((n) => (
            <Link key={n.to} to={n.to} className={active(n.to) ? "on" : ""}><span aria-hidden>{n.icon}</span>{n.label}</Link>
          ))}
        </nav>
        <div className="side-foot">
          <a href="/" target="_blank" rel="noreferrer">View shop ↗</a>
          <div className="me"><b>{me.name}</b><small>{me.email} · {me.role}</small></div>
          <button className="btn block" onClick={onLogout}>Sign out</button>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <button className="btn icon" aria-label="Menu" onClick={() => setOpen((o) => !o)}>☰</button>
          <b>Juhudi Farm Admin</b>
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

function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  useEffect(() => {
    api.get<{ user: Me }>("/api/admin/me").then((r) => setMe(r.user), () => setMe(null));
  }, []);
  if (me === undefined) return <div className="state">Loading…</div>;
  if (!me) return <Login onDone={setMe} />;
  return (
    <Router>
      <Shell
        me={me}
        onLogout={async () => {
          await api.post("/api/auth/sign-out", {}).catch(() => {});
          setMe(null);
        }}
      />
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
