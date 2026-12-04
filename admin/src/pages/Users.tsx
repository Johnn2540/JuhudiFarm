import { useState } from "react";
import { api, displayPhone, waLink, when, type Me, type Paged, type Role } from "../api";
import { ResetLinkButton } from "../ResetLink";
import { Link, useRouter } from "../router";
import { Field, Loading, PageHead, Pager, useAction, useLoad } from "../ui";

type U = { id: string; name: string; email: string; role: Role; phone: string | null; banned: boolean; createdAt: string; orders: number; methods: string[] };

const METHOD: Record<string, string> = { credential: "Password", google: "Google" };

export function Users({ me }: { me: Me }) {
  const { query, go } = useRouter();
  const role = query.get("role") ?? "staff_admin";
  const page = Number(query.get("page") ?? 1);
  const q = query.get("q") ?? "";
  const [search, setSearch] = useState(q);
  const qs = (p: Record<string, string | number>) => {
    const u = new URLSearchParams({ role, q, page: "1", ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)])) });
    for (const [k, v] of [...u]) if (!v || (k === "page" && v === "1")) u.delete(k);
    return u.toString();
  };
  const { data, error, reload } = useLoad(async () => {
    const find = q ? `&q=${encodeURIComponent(q)}` : "";
    if (role !== "staff_admin") return api.get<Paged<U>>(`/api/admin/users?role=${role}&page=${page}${find}`);
    const [a, s] = await Promise.all([api.get<Paged<U>>(`/api/admin/users?role=admin&pageSize=100${find}`), api.get<Paged<U>>(`/api/admin/users?role=staff&pageSize=100${find}`)]);
    return { rows: [...a.rows, ...s.rows], total: a.total + s.total, page: 1, pageSize: 200 };
  }, [role, page, q]);
  const { busy, run } = useAction();
  const [nu, setNu] = useState({ name: "", email: "", password: "", role: "staff" as "staff" | "admin" });
  return (
    <>
      <PageHead title="Users" sub="Team: staff manage orders, products and requests; admins also manage users and site settings. Customers: people who made an account on the website (email and password, or Google). If someone forgets their password, use Create reset link and send it to them on WhatsApp: they choose the new password themselves." />
      <div className="toolbar">
        <div className="chips">
          {[["staff_admin", "Team"], ["customer", "Customers"]].map(([v, l]) => <button key={v} className={`chip${role === v ? " on" : ""}`} onClick={() => { setSearch(""); go(`/users?role=${v}`); }}>{l}</button>)}
        </div>
        <form className="search" onSubmit={(e) => { e.preventDefault(); go(`/users?${qs({ q: search.trim() })}`); }}>
          <input placeholder="Search name, email or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
          <button className="btn">Search</button>
        </form>
      </div>
      {!data ? <Loading error={error} /> : data.rows.length === 0 ? <div className="state">{q ? `Nobody matches “${q}”.` : "Nobody here yet."}</div> : (
        <div className="card flush">
          <table className="table">
            <thead><tr><th>Name</th><th>Login &amp; phone</th><th>Signs in with</th><th>Role</th><th className="num">Orders</th><th></th></tr></thead>
            <tbody>
              {data.rows.map((u) => (
                <tr key={u.id} className={u.banned ? "dim" : ""}>
                  <td><b>{u.name}</b>{u.id !== me.id && <>{" "}<button type="button" className="linkbtn" disabled={busy} onClick={async () => {
                    const n = prompt(`New name for ${u.name}:`, u.name);
                    if (n === null || !n.trim() || n.trim() === u.name) return;
                    if (await run(() => api.patch(`/api/admin/users/${u.id}`, { name: n.trim() }), "Name saved")) reload();
                  }}>Rename</button></>}{u.id === me.id && <span className="tag">You</span>}{u.banned && <span className="tag gray">Blocked</span>}<div className="muted small">since {when(u.createdAt)}</div></td>
                  <td className="small">
                    {u.email}{" "}
                    {u.id === me.id ? <Link to="/account" className="linkbtn">Change in My account</Link> : (
                      <button
                        type="button"
                        className="linkbtn"
                        disabled={busy}
                        onClick={async () => {
                          const e = prompt(`New sign-in email for ${u.name}. They will sign in with it from now on (and Google sign-in with this address opens this account), so check it carefully.`, u.email);
                          if (e === null || !e.trim() || e.trim().toLowerCase() === u.email) return;
                          if (!confirm(`Change ${u.name}'s sign-in email from ${u.email} to ${e.trim().toLowerCase()}?`)) return;
                          if (await run(() => api.patch(`/api/admin/users/${u.id}`, { email: e.trim() }), "Email changed")) reload();
                        }}
                      >
                        Change email
                      </button>
                    )}
                    <div>
                      {u.phone ? <><a href={`tel:${u.phone}`}>{displayPhone(u.phone)}</a> · <a href={waLink(u.phone)} target="_blank" rel="noreferrer">WhatsApp</a></> : <span className="muted">No phone</span>}
                      {" "}
                      <button
                        type="button"
                        className="linkbtn"
                        disabled={busy}
                        onClick={async () => {
                          const p = prompt(`Phone number for ${u.name} (Kenyan mobile, e.g. 0712 345 678). Leave empty to remove it.`, u.phone ? displayPhone(u.phone) : "");
                          if (p === null) return;
                          if (await run(() => api.patch(`/api/admin/users/${u.id}`, { phone: p.trim() || null }), "Phone saved")) reload();
                        }}
                      >
                        {u.phone ? "Edit" : "Add"}
                      </button>
                    </div>
                  </td>
                  <td><span className="methods">{u.methods.length ? u.methods.map((m) => <span key={m} className="tag gray">{METHOD[m] ?? m}</span>) : <span className="muted small">—</span>}</span></td>
                  <td>
                    <select value={u.role} disabled={busy || u.id === me.id} onChange={async (e) => { if (confirm(`Change ${u.name}'s role to ${e.target.value}?`) && (await run(() => api.patch(`/api/admin/users/${u.id}`, { role: e.target.value }), "Role changed"))) reload(); else e.target.value = u.role; }}>
                      <option value="customer">Customer</option><option value="staff">Staff</option><option value="admin">Admin</option>
                    </select>
                  </td>
                  <td className="num">{u.orders}</td>
                  <td className="row-actions">
                    {u.id !== me.id && <button className="btn small" disabled={busy} onClick={async () => { if (confirm(`${u.banned ? "Unblock" : "Block"} ${u.name}?`) && (await run(() => api.patch(`/api/admin/users/${u.id}`, { banned: !u.banned }), u.banned ? "Unblocked" : "Blocked and signed out"))) reload(); }}>{u.banned ? "Unblock" : "Block"}</button>}
                    {u.id !== me.id && <ResetLinkButton userId={u.id} name={u.name} onDone={reload} />}
                    {u.id !== me.id && (
                      <button
                        className="btn small"
                        disabled={busy}
                        title={u.methods.includes("credential") ? "Set a new password" : "Adds an email + password login (they can keep using Google)"}
                        onClick={async () => {
                          const p = prompt(`${u.methods.includes("credential") ? "New password" : "Password to add"} for ${u.name} (${u.email}), at least 10 characters. Share it with them privately; they can sign in with it straight away.`);
                          if (p === null) return;
                          if (p.length < 10) return alert("The password must be at least 10 characters.");
                          if (await run(() => api.post(`/api/admin/users/${u.id}/password`, { password: p }), "Password set; they have been signed out everywhere")) reload();
                        }}
                      >
                        {u.methods.includes("credential") ? "Type new password" : "Set password"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && role !== "staff_admin" && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => go(`/users?${qs({ page: p })}`)} />}
      <form className="card form-grid" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.post("/api/admin/users", nu), `Account created for ${nu.email}`)) { setNu({ name: "", email: "", password: "", role: "staff" }); reload(); } }}>
        <h2 className="wide">Add a team member</h2>
        <p className="muted small wide">If their email is a Gmail / Google address, they can also use “Continue with Google” on the admin login.</p>
        <Field label="Name"><input required minLength={2} value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} /></Field>
        <Field label="Email"><input type="email" required value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} /></Field>
        <Field label="Temporary password" hint="At least 10 characters. Share it privately."><input required minLength={10} value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} /></Field>
        <Field label="Role"><select value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value as "staff" | "admin" })}><option value="staff">Staff</option><option value="admin">Admin</option></select></Field>
        <div className="form-actions wide"><button className="btn primary" disabled={busy}>Create account</button></div>
      </form>
    </>
  );
}
