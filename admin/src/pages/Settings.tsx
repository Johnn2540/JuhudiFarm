import { useEffect, useState } from "react";
import { api, type Paged, type Product } from "../api";
import { Field, Loading, PageHead, useAction, useLoad } from "../ui";

type Settings = {
  business: { name: string; tagline: string };
  contact: { callPhoneDisplay: string; callPhoneE164: string; whatsappDisplay: string | null; whatsappE164: string | null; email: string | null };
  location: { area: string; city: string; country: string; mapUrl: string };
  hero: { title: string; subtitle: string };
  featured: { productSlug: string | null };
  installments: { enabled: boolean; minDepositPercent: number; maxMonths: number; minOrderKes: number; allowWeekly: boolean; allowMonthly: boolean; terms: string };
};

const toE164 = (s: string) => {
  const d = s.replace(/[\s\-().]/g, "");
  const m = /^(?:\+?254|0)?([17]\d{8})$/.exec(d);
  return m ? `+254${m[1]}` : null;
};

export function Settings({ canEdit }: { canEdit: boolean }) {
  const { data, error, reload } = useLoad(() => api.get<Settings>("/api/admin/settings"), []);
  // Every product in the shop (the API returns at most 100 per page).
  const featured = useLoad(async () => {
    const rows: Product[] = [];
    for (let page = 1; ; page++) {
      const r = await api.get<Paged<Product>>(`/api/admin/products?active=true&pageSize=100&page=${page}`);
      rows.push(...r.rows);
      if (rows.length >= r.total || r.rows.length === 0) return { rows };
    }
  }, []);
  const [s, setS] = useState<Settings | null>(null);
  const { busy, run } = useAction();
  useEffect(() => { if (data) setS(data); }, [data]);
  if (!s) return <Loading error={error} />;
  const save = async <K extends keyof Settings>(key: K, value: Settings[K]) => {
    if (await run(() => api.put(`/api/admin/settings/${key}`, value), "Saved. The shop shows the change on the next page load.")) reload();
  };
  const dis = !canEdit || busy;
  return (
    <>
      <PageHead title="Site settings" sub={canEdit ? "Changes appear on the website the next time a page is opened." : "Only admins can change these settings."} />
      <form className="card form-grid" onSubmit={(e) => { e.preventDefault(); const call = toE164(s.contact.callPhoneDisplay); const wa = s.contact.whatsappDisplay ? toE164(s.contact.whatsappDisplay) : null; if (!call) return alert("Enter a valid call number, e.g. 0787 769 729"); if (s.contact.whatsappDisplay && !wa) return alert("Enter a valid WhatsApp number, or leave it empty"); void save("contact", { ...s.contact, callPhoneE164: call, whatsappE164: wa, whatsappDisplay: s.contact.whatsappDisplay || null, email: s.contact.email || null }); }}>
        <h2 className="wide">Contact details</h2>
        <Field label="Phone for calls"><input disabled={!canEdit} required value={s.contact.callPhoneDisplay} onChange={(e) => setS({ ...s, contact: { ...s.contact, callPhoneDisplay: e.target.value } })} /></Field>
        <Field label="WhatsApp number for orders" hint="Customers can send their order here. Leave empty to hide all WhatsApp buttons on the site."><input disabled={!canEdit} value={s.contact.whatsappDisplay ?? ""} onChange={(e) => setS({ ...s, contact: { ...s.contact, whatsappDisplay: e.target.value } })} placeholder="e.g. 0712 345 678" /></Field>
        <Field label="Email (optional)"><input disabled={!canEdit} type="email" value={s.contact.email ?? ""} onChange={(e) => setS({ ...s, contact: { ...s.contact, email: e.target.value } })} /></Field>
        <div className="form-actions wide"><button className="btn primary" disabled={dis}>Save contact details</button></div>
      </form>
      <form className="card form-grid" onSubmit={(e) => { e.preventDefault(); void save("location", s.location); }}>
        <h2 className="wide">Location</h2>
        <Field label="Area"><input disabled={!canEdit} required value={s.location.area} onChange={(e) => setS({ ...s, location: { ...s.location, area: e.target.value } })} /></Field>
        <Field label="City"><input disabled={!canEdit} required value={s.location.city} onChange={(e) => setS({ ...s, location: { ...s.location, city: e.target.value } })} /></Field>
        <Field label="Google Maps link" wide hint="Open your shop in Google Maps, tap Share, copy the link."><input disabled={!canEdit} type="url" required value={s.location.mapUrl} onChange={(e) => setS({ ...s, location: { ...s.location, mapUrl: e.target.value } })} /></Field>
        <div className="form-actions wide"><button className="btn primary" disabled={dis}>Save location</button></div>
      </form>
      <form className="card form-grid" onSubmit={(e) => { e.preventDefault(); void (async () => { await save("business", s.business); await save("hero", s.hero); })(); }}>
        <h2 className="wide">Business & homepage</h2>
        <Field label="Business name"><input disabled={!canEdit} required value={s.business.name} onChange={(e) => setS({ ...s, business: { ...s.business, name: e.target.value } })} /></Field>
        <Field label="Tagline"><input disabled={!canEdit} required value={s.business.tagline} onChange={(e) => setS({ ...s, business: { ...s.business, tagline: e.target.value } })} /></Field>
        <Field label="Homepage headline" wide><input disabled={!canEdit} required value={s.hero.title} onChange={(e) => setS({ ...s, hero: { ...s.hero, title: e.target.value } })} /></Field>
        <Field label="Homepage text" wide><textarea disabled={!canEdit} rows={3} required value={s.hero.subtitle} onChange={(e) => setS({ ...s, hero: { ...s.hero, subtitle: e.target.value } })} /></Field>
        <div className="form-actions wide"><button className="btn primary" disabled={dis}>Save</button></div>
      </form>
      <form className="card form-grid" onSubmit={(e) => { e.preventDefault(); void save("installments", s.installments); }}>
        <h2 className="wide">Lipa Mdogo Mdogo (pay in small amounts)</h2>
        <p className="muted small wide">Customers pay a deposit, then the balance weekly or monthly. You release the machine once it is fully paid. Example with these settings: a KSh 100,000 machine needs a deposit of {`KSh ${Math.ceil(100000 * s.installments.minDepositPercent / 100).toLocaleString("en-KE")}`}, then about {`KSh ${Math.ceil((100000 - Math.ceil(100000 * s.installments.minDepositPercent / 100)) / s.installments.maxMonths).toLocaleString("en-KE")}`} a month for {s.installments.maxMonths} months.</p>
        <label className="check wide"><input type="checkbox" disabled={!canEdit} checked={s.installments.enabled} onChange={(e) => setS({ ...s, installments: { ...s.installments, enabled: e.target.checked } })} /> Offer Lipa Mdogo Mdogo in the shop</label>
        <Field label="Minimum deposit (%)"><input disabled={!canEdit} type="number" min={0} max={90} required value={s.installments.minDepositPercent} onChange={(e) => setS({ ...s, installments: { ...s.installments, minDepositPercent: Number(e.target.value) } })} /></Field>
        <Field label="Longest plan (months)"><input disabled={!canEdit} type="number" min={1} max={24} required value={s.installments.maxMonths} onChange={(e) => setS({ ...s, installments: { ...s.installments, maxMonths: Number(e.target.value) } })} /></Field>
        <Field label="Minimum order (KSh)" hint="Smaller orders must be paid in full."><input disabled={!canEdit} type="number" min={0} step={500} required value={s.installments.minOrderKes} onChange={(e) => setS({ ...s, installments: { ...s.installments, minOrderKes: Number(e.target.value) } })} /></Field>
        <div className="field checks">
          <span className="field-l">Payment frequency</span>
          <label className="check"><input type="checkbox" disabled={!canEdit} checked={s.installments.allowWeekly} onChange={(e) => setS({ ...s, installments: { ...s.installments, allowWeekly: e.target.checked } })} /> Weekly</label>
          <label className="check"><input type="checkbox" disabled={!canEdit} checked={s.installments.allowMonthly} onChange={(e) => setS({ ...s, installments: { ...s.installments, allowMonthly: e.target.checked } })} /> Monthly</label>
        </div>
        <Field label="Terms shown to customers" wide><textarea disabled={!canEdit} rows={3} minLength={10} maxLength={600} required value={s.installments.terms} onChange={(e) => setS({ ...s, installments: { ...s.installments, terms: e.target.value } })} /></Field>
        <div className="form-actions wide"><button className="btn primary" disabled={dis}>Save Lipa Mdogo Mdogo settings</button></div>
      </form>
      <form className="card form-grid" onSubmit={(e) => { e.preventDefault(); void save("featured", s.featured); }}>
        <h2 className="wide">Featured machine</h2>
        <Field label="Product shown in the “Featured machine” section" wide>
          <select disabled={!canEdit} value={s.featured.productSlug ?? ""} onChange={(e) => setS({ ...s, featured: { productSlug: e.target.value || null } })}>
            <option value="">None</option>
            {s.featured.productSlug && !featured.data?.rows.some((p) => p.slug === s.featured.productSlug) && <option value={s.featured.productSlug}>{s.featured.productSlug}</option>}
            {featured.data?.rows.filter((p) => p.priceKes !== null).map((p) => <option key={p.id} value={p.slug}>{p.name}</option>)}
          </select>
        </Field>
        <div className="form-actions wide"><button className="btn primary" disabled={dis}>Save</button></div>
      </form>
    </>
  );
}
