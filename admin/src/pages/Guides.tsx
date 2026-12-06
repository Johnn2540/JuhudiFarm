/** Buying guides: articles on the website (/guides) that answer what customers search before they buy. */
import { useEffect, useState } from "react";
import { api, type Category } from "../api";
import { Link, useRouter } from "../router";
import { Field, Loading, PageHead, useAction, useLoad } from "../ui";

export type Guide = { slug: string; title: string; description: string; body: string; categories: string[]; published: boolean; updated: string };

const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);

export function Guides() {
  const { data, error, reload } = useLoad(() => api.get<Guide[]>("/api/admin/guides"), []);
  const { busy, run } = useAction();
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead
        title="Buying guides"
        sub={<>Articles on the website at <a href="/guides" target="_blank" rel="noreferrer">/guides ↗</a>. They answer what customers search on Google before they buy, and link to your products.</>}
        actions={<Link to="/guides/new" className="btn primary">+ New guide</Link>}
      />
      <div className="card flush">
        <table className="table">
          <thead><tr><th>Guide</th><th>Status</th><th>Updated</th><th></th></tr></thead>
          <tbody>
            {data.map((g) => (
              <tr key={g.slug} className={g.published ? "" : "dim"}>
                <td><Link to={`/guides/${g.slug}`}><b>{g.title}</b></Link><div className="muted small">/guides/{g.slug}</div></td>
                <td>{g.published ? <span className="tag">On the website</span> : <span className="tag gray">Draft</span>}</td>
                <td className="small">{g.updated}</td>
                <td className="row-actions">
                  {g.published && <a className="btn small" href={`/guides/${g.slug}`} target="_blank" rel="noreferrer">View ↗</a>}
                  <Link to={`/guides/${g.slug}`} className="btn small">Edit</Link>
                  <button className="btn small danger" disabled={busy} onClick={async () => { if (confirm(`Delete the guide "${g.title}"? This cannot be undone.`) && (await run(() => api.del(`/api/admin/guides/${g.slug}`), "Guide deleted"))) reload(); }}>Delete</button>
                </td>
              </tr>
            ))}
            {!data.length && <tr><td colSpan={4} className="muted">No guides yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <section className="card">
        <h2>Ideas for new guides</h2>
        <p className="muted small">Write about questions customers ask you on the phone. Each guide can rank on Google for those searches. For example: "How to choose an egg incubator", "Solar water pumps: what size do I need?", "Which tractor for a 10-acre farm?", "How to start a tuk-tuk business", "Caring for your diesel engine".</p>
      </section>
    </>
  );
}

const empty: Guide = { slug: "", title: "", description: "", body: "", categories: [], published: true, updated: "" };

export function GuideEdit({ slug }: { slug?: string }) {
  const { go } = useRouter();
  const list = useLoad(() => api.get<Guide[]>("/api/admin/guides"), [slug]);
  const cats = useLoad(() => api.get<Category[]>("/api/admin/categories"), []);
  const { busy, run } = useAction();
  const [g, setG] = useState<Guide>(empty);
  const [autoSlug, setAutoSlug] = useState(!slug);
  const [preview, setPreview] = useState<string | null>(null);
  const found = slug ? list.data?.find((x) => x.slug === slug) : undefined;
  useEffect(() => {
    if (found) setG(found);
  }, [found]);
  if (!list.data) return <Loading error={list.error} />;
  if (slug && !found) return <div className="state">Guide not found. <Link to="/guides">All guides</Link></div>;
  const set = <K extends keyof Guide>(k: K, v: Guide[K]) => setG((o) => ({ ...o, [k]: v }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const { updated: _, ...body } = g;
    const saved = await run(() => api.put<Guide>(`/api/admin/guides/${slug ?? g.slug}`, body), g.published ? "Saved. It's on the website." : "Saved as a draft");
    if (saved) {
      list.reload();
      if (saved.slug !== slug) go(`/guides/${saved.slug}`);
    }
  };
  const showPreview = async () => {
    const r = await run(() => api.post<{ html: string }>("/api/admin/guides/preview", { body: g.body }));
    if (r) setPreview(r.html);
  };

  return (
    <>
      <PageHead
        title={slug ? `Edit guide: ${found!.title}` : "New buying guide"}
        sub={slug && found!.published ? <>On the website: <a href={`/guides/${slug}`} target="_blank" rel="noreferrer">/guides/{slug} ↗</a></> : "Write it, preview it, then save."}
        actions={<Link to="/guides" className="btn">← All guides</Link>}
      />
      <form className="card form-grid" onSubmit={save}>
        <Field label="Title *" wide hint="Use the words customers type into Google, e.g. “How to choose a chaff cutter for your dairy farm”.">
          <input required minLength={5} maxLength={120} value={g.title} onChange={(e) => { setG((o) => ({ ...o, title: e.target.value, ...(autoSlug ? { slug: slugify(e.target.value) } : {}) })); }} />
        </Field>
        <Field label="Web address *" hint={slug ? "Changing it breaks links people have already shared." : "Made from the title. Small letters, numbers and dashes."}>
          <input required minLength={3} maxLength={80} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={g.slug} onChange={(e) => { setAutoSlug(false); set("slug", e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-")); }} />
        </Field>
        <Field label="Status">
          <select value={g.published ? "yes" : "no"} onChange={(e) => set("published", e.target.value === "yes")}>
            <option value="yes">On the website</option>
            <option value="no">Draft (hidden)</option>
          </select>
        </Field>
        <Field label="Summary *" wide hint={`Shown under the title in Google results. 50–200 characters (now ${g.description.trim().length}).`}>
          <textarea required rows={2} minLength={50} maxLength={200} value={g.description} onChange={(e) => set("description", e.target.value)} />
        </Field>
        <div className="field wide">
          <span className="field-l">Products shown with the guide</span>
          <div className="cat-checks">
            {cats.data?.filter((c) => c.isActive).map((c) => (
              <label key={c.id} className="check">
                <input type="checkbox" checked={g.categories.includes(c.slug)} disabled={!g.categories.includes(c.slug) && g.categories.length >= 6}
                  onChange={(e) => set("categories", e.target.checked ? [...g.categories, c.slug] : g.categories.filter((x) => x !== c.slug))} />
                {c.name}
              </label>
            ))}
          </div>
          <span className="field-h">Up to 6. The guide shows machines from these categories, and their category and product pages link to the guide.</span>
        </div>
        <Field label="The guide *" wide hint={<>Simple formatting: start a line with <code>## </code> for a heading, <code>- </code> for a list item; <code>**bold**</code>; links like <code>[chaff cutters](/c/chaff-cutters)</code>. Leave an empty line between paragraphs.</>}>
          <textarea required rows={22} minLength={100} maxLength={30000} className="mono" value={g.body} onChange={(e) => { set("body", e.target.value); setPreview(null); }} />
        </Field>
        <div className="form-actions wide">
          <button type="button" className="btn" disabled={busy || g.body.trim().length < 1} onClick={() => void showPreview()}>Preview</button>
          <button className="btn primary" disabled={busy}>{busy ? "Saving…" : slug ? "Save changes" : g.published ? "Publish guide" : "Save draft"}</button>
        </div>
      </form>
      {preview !== null && (
        <section className="card">
          <h2>Preview</h2>
          <h1 className="guide-prev-h">{g.title}</h1>
          <div className="guide-prev" dangerouslySetInnerHTML={{ __html: preview }} />
        </section>
      )}
    </>
  );
}
