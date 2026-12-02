import { useState } from "react";
import { api, type Category } from "../api";
import { Link } from "../router";
import { Field, Loading, PageHead, useAction, useLoad } from "../ui";

export function Categories() {
  const { data, error, reload } = useLoad(() => api.get<Category[]>("/api/admin/categories"), []);
  const { busy, run } = useAction();
  const [edit, setEdit] = useState<Record<number, Partial<Category>>>({});
  const [add, setAdd] = useState({ name: "", icon: "" });
  if (!data) return <Loading error={error} />;
  const val = <K extends keyof Category>(c: Category, k: K) => (edit[c.id]?.[k] ?? c[k]) as Category[K];
  const patch = (c: Category, p: Partial<Category>) => setEdit((e) => ({ ...e, [c.id]: { ...e[c.id], ...p } }));
  return (
    <>
      <PageHead title="Categories" sub="Shown as tiles and filters in the shop, in this order (lower number first)." />
      <div className="card flush">
        <table className="table">
          <thead><tr><th>Icon</th><th>Name</th><th>Order</th><th>Shown</th><th className="num">Products</th><th></th></tr></thead>
          <tbody>
            {data.map((c) => {
              const dirty = Boolean(edit[c.id]);
              return (
                <tr key={c.id} className={val(c, "isActive") ? "" : "dim"}>
                  <td><input className="w-icon" value={val(c, "icon") ?? ""} maxLength={8} onChange={(e) => patch(c, { icon: e.target.value })} /></td>
                  <td><input value={val(c, "name")} onChange={(e) => patch(c, { name: e.target.value })} /><div className="muted small"><Link to={`/products?category=${c.id}`}>View products</Link></div></td>
                  <td><input className="w-num" type="number" value={val(c, "sortOrder")} onChange={(e) => patch(c, { sortOrder: Number(e.target.value) })} /></td>
                  <td><input type="checkbox" checked={val(c, "isActive")} onChange={(e) => patch(c, { isActive: e.target.checked })} aria-label="Shown in shop" /></td>
                  <td className="num">{c.productCount}</td>
                  <td className="row-actions">
                    {dirty && <button className="btn primary small" disabled={busy} onClick={async () => { if (await run(() => api.patch(`/api/admin/categories/${c.id}`, edit[c.id]), "Category saved")) { setEdit(({ [c.id]: _, ...rest }) => rest); reload(); } }}>Save</button>}
                    {!c.productCount && <button className="btn danger small" disabled={busy} onClick={async () => { if (confirm(`Delete category "${c.name}"?`) && (await run(() => api.del(`/api/admin/categories/${c.id}`), "Category deleted"))) reload(); }}>Delete</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <form className="card row" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.post("/api/admin/categories", { name: add.name, icon: add.icon || null, sortOrder: (data.at(-1)?.sortOrder ?? 0) + 10 }), "Category added")) { setAdd({ name: "", icon: "" }); reload(); } }}>
        <Field label="New category name"><input required minLength={2} value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} placeholder="e.g. Greenhouses" /></Field>
        <Field label="Icon (emoji)"><input className="w-icon" value={add.icon} maxLength={8} onChange={(e) => setAdd({ ...add, icon: e.target.value })} placeholder="🌱" /></Field>
        <button className="btn primary" disabled={busy}>Add category</button>
      </form>
    </>
  );
}
