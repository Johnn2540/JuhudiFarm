import { useEffect, useRef, useState } from "react";
import { api, kes, type Category, type Paged, type Product } from "../api";
import { Link, useRouter } from "../router";
import { Field, Loading, PageHead, Pager, useAction, useLoad, useToast } from "../ui";

const STOCK: Record<Product["stockStatus"], string> = { in_stock: "In stock", low: "Low stock", out: "Out of stock", on_request: "Ask for availability" };

export function Products() {
  const { query, go } = useRouter();
  const [q, setQ] = useState(query.get("q") ?? "");
  const cat = query.get("category") ?? "";
  const active = query.get("active") ?? "true";
  const page = Number(query.get("page") ?? 1);
  const cats = useLoad(() => api.get<Category[]>("/api/admin/categories"), []);
  const qs = (p: Record<string, string | number>) => {
    const u = new URLSearchParams({ q: query.get("q") ?? "", category: cat, active, page: "1", ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)])) });
    for (const [k, v] of [...u]) if (!v || (k === "page" && v === "1")) u.delete(k);
    return u.toString();
  };
  const { data, error, reload } = useLoad(() => api.get<Paged<Product>>(`/api/admin/products?${qs({ page })}&pageSize=30`), [query.get("q"), cat, active, page]);
  const fileRef = useRef<HTMLInputElement>(null);
  const { busy, run } = useAction();
  const toast = useToast();


  return (
    <>
      <PageHead
        title="Products"
        sub="Everything in the shop. Archived products are hidden from customers but kept for past orders."
        actions={
          <>
            <a className="btn" href="/api/admin/products/export.csv">Export CSV</a>
            <button className="btn" disabled={busy} onClick={() => fileRef.current?.click()}>Import CSV</button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                const r = await run(async () => api.post<{ updated: number; created: number; errors: { line: number; message: string }[] }>("/api/admin/products/import", await f.text()));
                if (r) {
                  toast(`Import done: ${r.updated} updated, ${r.created} created${r.errors.length ? `, ${r.errors.length} rows skipped` : ""}`, r.errors.length ? "err" : "ok");
                  if (r.errors.length) alert("Rows skipped:\n" + r.errors.map((x) => `Line ${x.line}: ${x.message}`).join("\n"));
                  reload();
                }
              }}
            />
            <Link to="/products/new" className="btn primary">+ Add product</Link>
          </>
        }
      />
      <div className="toolbar">
        <form className="search" onSubmit={(e) => { e.preventDefault(); go(`/products?${qs({ q })}`); }}>
          <input placeholder="Search name, web address or SKU" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="btn">Search</button>
        </form>
        <select value={cat} onChange={(e) => go(`/products?${qs({ category: e.target.value })}`)}>
          <option value="">All categories</option>
          {cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={active} onChange={(e) => go(`/products?${qs({ active: e.target.value })}`)}>
          <option value="true">In the shop</option>
          <option value="false">Archived</option>
          <option value="all">All</option>
        </select>
      </div>
      {!data ? <Loading error={error} /> : data.rows.length === 0 ? <div className="state">No products found.</div> : (
        <div className="card flush">
          <table className="table">
            <thead><tr><th></th><th>Product</th><th>Category</th><th>Stock</th><th className="num">Price</th></tr></thead>
            <tbody>
              {data.rows.map((p) => (
                <tr key={p.id} className={p.isActive ? "" : "dim"}>
                  <td className="thumb-cell">{p.images[0] ? <img className="thumb" src={p.images[0].thumbUrl ?? p.images[0].url} alt="" loading="lazy" /> : <span className="thumb empty">No photo</span>}</td>
                  <td>
                    <Link to={`/products/${p.id}`}><b>{p.name}</b></Link>
                    <div className="muted small">/p/{p.slug}{p.isNew && <span className="tag">New</span>}{p.isFeatured && <span className="tag">Featured</span>}{!p.isActive && <span className="tag gray">Archived</span>}</div>
                  </td>
                  <td>{p.category?.name}</td>
                  <td>{STOCK[p.stockStatus]}</td>
                  <td className="num">{p.priceKes === null ? <span className="muted">On request</span> : kes(p.priceKes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => go(`/products?${qs({ page: p })}`)} />}
    </>
  );
}

type Form = {
  name: string; slug: string; sku: string; description: string; categoryId: string; priceKes: string; compareAtPriceKes: string;
  stockStatus: Product["stockStatus"]; stockQty: string; isNew: boolean; isFeatured: boolean; isActive: boolean; specs: [string, string][];
};
const emptyForm: Form = { name: "", slug: "", sku: "", description: "", categoryId: "", priceKes: "", compareAtPriceKes: "", stockStatus: "on_request", stockQty: "", isNew: false, isFeatured: false, isActive: true, specs: [] };

const toForm = (p: Product): Form => ({
  name: p.name, slug: p.slug, sku: p.sku ?? "", description: p.description ?? "", categoryId: String(p.categoryId),
  priceKes: p.priceKes?.toString() ?? "", compareAtPriceKes: p.compareAtPriceKes?.toString() ?? "", stockStatus: p.stockStatus,
  stockQty: p.stockQty?.toString() ?? "", isNew: p.isNew, isFeatured: p.isFeatured, isActive: p.isActive, specs: Object.entries(p.specs ?? {}),
});

const intOrNull = (s: string) => (s.trim() === "" ? null : Math.round(Number(s.replace(/[,\s]/g, ""))));

export function ProductEdit({ id }: { id?: string }) {
  const { go } = useRouter();
  const cats = useLoad(() => api.get<Category[]>("/api/admin/categories"), []);
  const prod = useLoad(() => (id ? api.get<Product>(`/api/admin/products/${id}`) : Promise.resolve(null)), [id]);
  const [f, setF] = useState<Form>(emptyForm);
  const { busy, run } = useAction();
  useEffect(() => {
    if (prod.data) setF(toForm(prod.data));
  }, [prod.data]);
  if (id && !prod.data) return <Loading error={prod.error} />;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((o) => ({ ...o, [k]: v }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = {
      name: f.name,
      ...(f.slug ? { slug: f.slug } : {}),
      sku: f.sku || null,
      description: f.description || null,
      categoryId: Number(f.categoryId),
      priceKes: intOrNull(f.priceKes),
      compareAtPriceKes: intOrNull(f.compareAtPriceKes),
      stockStatus: f.stockStatus,
      stockQty: intOrNull(f.stockQty),
      isNew: f.isNew,
      isFeatured: f.isFeatured,
      isActive: f.isActive,
      specs: Object.fromEntries(f.specs.filter(([k, v]) => k.trim() && v.trim()).map(([k, v]) => [k.trim(), v.trim()])),
    };
    if (id) {
      if (await run(() => api.patch(`/api/admin/products/${id}`, body), "Product saved")) prod.reload();
    } else {
      const r = await run(() => api.post<{ id: string }>("/api/admin/products", body), "Product created. Now add photos.");
      if (r) go(`/products/${r.id}`);
    }
  };

  return (
    <>
      <PageHead
        title={id ? `Edit: ${prod.data!.name}` : "Add product"}
        sub={id ? <>Shop page: <a href={`/p/${prod.data!.slug}`} target="_blank" rel="noreferrer">/p/{prod.data!.slug} ↗</a></> : "Fill in the details, save, then add photos."}
        actions={<Link to="/products" className="btn">← All products</Link>}
      />
      <form className="card form-grid" onSubmit={save}>
        <Field label="Product name *" wide><input required minLength={2} maxLength={160} value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. 10HP Diesel Chaff Cutter" /></Field>
        <Field label="Category *">
          <select required value={f.categoryId} onChange={(e) => set("categoryId", e.target.value)}>
            <option value="">Choose…</option>
            {cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}{c.isActive ? "" : " (hidden)"}</option>)}
          </select>
        </Field>
        <Field label="Price (KSh)" hint="Leave empty for “price on request” (customers will be asked to call)."><input inputMode="numeric" value={f.priceKes} onChange={(e) => set("priceKes", e.target.value)} placeholder="e.g. 70000" /></Field>
        <Field label="Was price (KSh)" hint="Optional: shows as a crossed-out old price."><input inputMode="numeric" value={f.compareAtPriceKes} onChange={(e) => set("compareAtPriceKes", e.target.value)} /></Field>
        <Field label="Stock">
          <select value={f.stockStatus} onChange={(e) => set("stockStatus", e.target.value as Form["stockStatus"])}>
            {Object.entries(STOCK).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="Quantity in stock" hint="Optional, for your records."><input inputMode="numeric" value={f.stockQty} onChange={(e) => set("stockQty", e.target.value)} /></Field>
        <Field label="SKU / model number"><input value={f.sku} onChange={(e) => set("sku", e.target.value)} maxLength={60} /></Field>
        <Field label="Web address" hint="Created from the name if left empty. Changing it breaks old links."><input value={f.slug} onChange={(e) => set("slug", e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))} placeholder="auto" /></Field>
        <Field label="Description" wide><textarea rows={5} maxLength={5000} value={f.description} onChange={(e) => set("description", e.target.value)} placeholder="Features, what's included, warranty…" /></Field>
        <div className="field wide">
          <span className="field-l">Specifications</span>
          {f.specs.map(([k, v], i) => (
            <div className="spec-row" key={i}>
              <input placeholder="e.g. Engine" value={k} onChange={(e) => set("specs", f.specs.map((s, j) => (j === i ? [e.target.value, s[1]] : s)))} />
              <input placeholder="e.g. 10 HP diesel" value={v} onChange={(e) => set("specs", f.specs.map((s, j) => (j === i ? [s[0], e.target.value] : s)))} />
              <button type="button" className="btn icon" aria-label="Remove" onClick={() => set("specs", f.specs.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
          <button type="button" className="btn small" onClick={() => set("specs", [...f.specs, ["", ""]])}>+ Add specification</button>
        </div>
        <div className="field wide checks">
          <label className="check"><input type="checkbox" checked={f.isActive} onChange={(e) => set("isActive", e.target.checked)} /> Show in the shop</label>
          <label className="check"><input type="checkbox" checked={f.isNew} onChange={(e) => set("isNew", e.target.checked)} /> Mark as “New”</label>
          <label className="check"><input type="checkbox" checked={f.isFeatured} onChange={(e) => set("isFeatured", e.target.checked)} /> Featured</label>
        </div>
        <div className="form-actions wide">
          {id && prod.data!.isActive && (
            <button type="button" className="btn danger" disabled={busy} onClick={async () => { if (confirm("Archive this product? It disappears from the shop but stays in past orders.")) if (await run(() => api.del(`/api/admin/products/${id}`), "Product archived")) prod.reload(); }}>Archive</button>
          )}
          <button className="btn primary" disabled={busy}>{busy ? "Saving…" : id ? "Save changes" : "Create product"}</button>
        </div>
      </form>
      {id && <Images product={prod.data!} onChange={prod.reload} />}
    </>
  );
}

function Images({ product, onChange }: { product: Product; onChange: () => void }) {
  const { busy, run } = useAction();
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const upload = async (files: FileList | File[]) => {
    const list = [...files].filter((x) => x.type.startsWith("image/"));
    if (!list.length) return;
    const form = new FormData();
    for (const file of list.slice(0, 10)) form.append("file", file);
    if (await run(() => api.post(`/api/admin/products/${product.id}/images`, form), `${list.length} photo${list.length > 1 ? "s" : ""} uploaded`)) onChange();
  };
  return (
    <section className="card">
      <h2>Photos</h2>
      <p className="muted small">The first photo is the main one shown in the shop. JPG, PNG or WebP up to 8 MB; photos are optimised automatically.</p>
      <div className="images">
        {product.images.map((img, i) => (
          <figure key={img.id} className={i === 0 ? "main" : ""}>
            <img src={img.thumbUrl ?? img.url} alt={img.alt ?? ""} />
            <figcaption>
              {i === 0 ? <span className="tag">Main photo</span> : <button className="btn small" disabled={busy} onClick={async () => { if (await run(() => api.post(`/api/admin/products/${product.id}/images/${img.id}/primary`), "Main photo changed")) onChange(); }}>Make main</button>}
              <button className="btn small danger" disabled={busy} onClick={async () => { if (confirm("Delete this photo?") && (await run(() => api.del(`/api/admin/products/${product.id}/images/${img.id}`), "Photo deleted"))) onChange(); }}>Delete</button>
            </figcaption>
          </figure>
        ))}
        <button
          type="button"
          className={`dropzone${drag ? " drag" : ""}`}
          disabled={busy}
          onClick={() => input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); void upload(e.dataTransfer.files); }}
        >
          {busy ? "Uploading…" : <>＋<br />Add photos<br /><small>click or drag here</small></>}
        </button>
        <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => { if (e.target.files) void upload(e.target.files); e.target.value = ""; }} />
      </div>
    </section>
  );
}
