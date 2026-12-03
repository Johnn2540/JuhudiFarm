import { useState } from "react";
import { api, when, type Me, type Paged, type Role } from "../api";
import { useRouter } from "../router";
import { Field, Loading, PageHead, Pager, useAction, useLoad } from "../ui";

type U = { id: string; name: string; email: string; role: Role; banned: boolean; createdAt: string; orders: number };

export function Users({ me }: { me: Me }) {
  const { query, go } = useRouter();
  const role = query.get("role") ?? "staff_admin";
  const page = Number(query.get("page") ?? 1);
  const roleParam = role === "staff_admin" ? "" : role;
  const { data, error, reload } = useLoad(async () => {
    if (role !== "staff_admin") return api.get<Paged<U>>(`/api/admin/users?role=${roleParam}&page=${page}`);
    const [a, s] = await Promise.all([api.get<Paged<U>>(`/api/admin/users?role=admin&pageSize=100`), api.get<Paged<U>>(`/api/admin/users?role=staff&pageSize=100`)]);
    return { rows: [...a.rows, ...s.rows], total: a.total + s.total, page: 1, pageSize: 200 };
  }, [role, page]);
  const { busy, run } = useAction();
  const [nu, setNu] = useState({ name: "", email: "", password: "", role: "staff" as "staff" | "admin" });
  return (
    <>
      <PageHead title="Users" sub="Team: staff manage orders and products; admins also manage users and site settings. Customers: people who created an account on the website to order. If a customer forgets their password, use Reset password and tell them the new one." />
      <div className="toolbar"><div className="chips">
        {[["staff_admin", "Team"], ["customer", "Customers"]].map(([v, l]) => <button key={v} className={`chip${role === v ? " on" : ""}`} onClick={() => go(`/users?role=${v}`)}>{l}</button>)}
      </div></div>
      {!data ? <Loading error={error} /> : (
        <div className="card flush">
          <table className="table">
            <thead><tr><th>Name</th><th>Login</th><th>Role</th><th className="num">Orders</th><th></th></tr></thead>
            <tbody>
              {data.rows.map((u) => (
                <tr key={u.id} className={u.banned ? "dim" : ""}>
                  <td><b>{u.name}</b>{u.id === me.id && <span className="tag">You</span>}{u.banned && <span className="tag gray">Blocked</span>}<div className="muted small">since {when(u.createdAt)}</div></td>
                  <td className="small">{u.email}</td>
                  <td>
                    <select value={u.role} disabled={busy || u.id === me.id} onChange={async (e) => { if (confirm(`Change ${u.name}'s role to ${e.target.value}?`) && (await run(() => api.patch(`/api/admin/users/${u.id}`, { role: e.target.value }), "Role changed"))) reload(); }}>
                      <option value="customer">Customer</option><option value="staff">Staff</option><option value="admin">Admin</option>
                    </select>
                  </td>
                  <td className="num">{u.orders}</td>
                  <td className="row-actions">
                    {u.id !== me.id && <button className="btn small" disabled={busy} onClick={async () => { if (confirm(`${u.banned ? "Unblock" : "Block"} ${u.name}?`) && (await run(() => api.patch(`/api/admin/users/${u.id}`, { banned: !u.banned }), u.banned ? "Unblocked" : "Blocked and signed out"))) reload(); }}>{u.banned ? "Unblock" : "Block"}</button>}
                    {u.id !== me.id && <button className="btn small" disabled={busy} onClick={async () => { const p = prompt(`New password for ${u.name} (${u.email}), at least 10 characters. Share it with them privately; they can sign in with it straight away.`); if (p) await run(() => api.post(`/api/admin/users/${u.id}/password`, { password: p }), "Password changed; they have been signed out"); }}>Reset password</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && role !== "staff_admin" && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => go(`/users?role=${role}&page=${p}`)} />}
      <form className="card form-grid" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.post("/api/admin/users", nu), `Account created for ${nu.email}`)) { setNu({ name: "", email: "", password: "", role: "staff" }); reload(); } }}>
        <h2 className="wide">Add a team member</h2>
        <Field label="Name"><input required minLength={2} value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} /></Field>
        <Field label="Email"><input type="email" required value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} /></Field>
        <Field label="Temporary password" hint="At least 10 characters. Share it privately."><input required minLength={10} value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} /></Field>
        <Field label="Role"><select value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value as "staff" | "admin" })}><option value="staff">Staff</option><option value="admin">Admin</option></select></Field>
        <div className="form-actions wide"><button className="btn primary" disabled={busy}>Create account</button></div>
      </form>
    </>
  );
}
