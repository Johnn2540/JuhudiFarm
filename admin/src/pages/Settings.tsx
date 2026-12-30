import { useEffect, useState } from "react";
import { api, type Paged, type Product } from "../api";
import { Field, Loading, PageHead, useAction, useLoad } from "../ui";

type Settings = {
  business: { name: string; tagline: string };
  contact: { callPhoneDisplay: string; callPhoneE164: string; whatsappDisplay: string | null; whatsappE164: string | null; email: string | null };
  location: { street: string; area: string; city: string; country: string; mapUrl: string; lat: number | null; lng: number | null; profiles: string[] };
  hours: { days: (Day | null)[]; note: string };
  hero: { title: string; subtitle: string };
  search: { googleVerification: string; bingVerification: string; orderLeadDays: number };
  featured: { productSlug: string | null };
  testimonials: { items: Testimonial[] };
  installments: { enabled: boolean; minDepositPercent: number; maxMonths: number; minOrderKes: number; allowWeekly: boolean; allowMonthly: boolean; terms: string };
};

type Day = { opens: string; closes: string };
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** "-1.3912, 36.9358" (as Google Maps copies it) → [lat, lng]; "" → null; anything else → undefined. */
const parseCoords = (s: string): [number, number] | null | undefined => {
  if (!s.trim()) return null;
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(s);
  if (!m) return undefined;
  const lat = Number(m[1]), lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lat, lng] : undefined;
};

type Testimonial = { name: string; place: string; machine: string; quote: string };
const MAX_TESTIMONIALS = 12;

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
  const [coords, setCoords] = useState("");
  const { busy, run } = useAction();
  useEffect(() => {
    if (!data) return;
    setS(data);
    setCoords(data.location.lat !== null && data.location.lng !== null ? `${data.location.lat}, ${data.location.lng}` : "");
  }, [data]);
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
      <form className="card form-grid" onSubmit={(e) => { e.preventDefault(); const c = parseCoords(coords); if (c === undefined) return alert("Enter the coordinates as latitude, longitude, e.g. -1.3912, 36.9358, or leave them empty"); void save("location", { ...s.location, profiles: s.location.profiles.map((x) => x.trim()).filter(Boolean), lat: c ? c[0] : null, lng: c ? c[1] : null }); }}>
        <h2 className="wide">Location</h2>
        <Field label="Street, building or landmark" wide hint="Helps customers and Google find you, e.g. the road, the building and the shop number. Write it exactly as on your Google Business Profile."><input disabled={!canEdit} maxLength={120} value={s.location.street} onChange={(e) => setS({ ...s, location: { ...s.location, street: e.target.value } })} /></Field>
        <Field label="Area"><input disabled={!canEdit} required value={s.location.area} onChange={(e) => setS({ ...s, location: { ...s.location, area: e.target.value } })} /></Field>
        <Field label="City"><input disabled={!canEdit} required value={s.location.city} onChange={(e) => setS({ ...s, location: { ...s.location, city: e.target.value } })} /></Field>
        <Field label="Google Maps link" wide hint="Open your shop in Google Maps, tap Share, copy the link."><input disabled={!canEdit} type="url" required value={s.location.mapUrl} onChange={(e) => setS({ ...s, location: { ...s.location, mapUrl: e.target.value } })} /></Field>
        <Field label="Map coordinates (optional)" wide hint="Helps Google show the showroom on the map. In Google Maps, right-click (or long-press) the showroom and tap the numbers at the top to copy them, e.g. -1.3912, 36.9358."><input disabled={!canEdit} inputMode="decimal" value={coords} onChange={(e) => setCoords(e.target.value)} placeholder="latitude, longitude" /></Field>
        <Field label="Your pages elsewhere (optional)" wide hint="One link per line: your Google Business Profile, Facebook, YouTube, TikTok or Instagram page. Tells Google and AI assistants that they belong to this shop."><textarea disabled={!canEdit} rows={3} value={s.location.profiles.join("\n")} onChange={(e) => setS({ ...s, location: { ...s.location, profiles: e.target.value.split("\n") } })} placeholder="https://www.facebook.com/…" /></Field>
        <div className="form-actions wide"><button className="btn primary" disabled={dis}>Save location</button></div>
      </form>
      <form className="card form-grid" onSubmit={(e) => { e.preventDefault(); void save("hours", { ...s.hours, note: s.hours.note.trim() }); }}>
        <h2 className="wide">Opening hours</h2>
        <p className="muted small wide">When customers can visit or call the showroom. Shown on the website and to Google. Leave every day closed to hide opening hours. For a day open 24 hours, use 00:00 to 23:59. <button type="button" className="btn small" disabled={!canEdit} onClick={() => setS({ ...s, hours: { ...s.hours, days: Array(7).fill({ opens: "00:00", closes: "23:59" }) } })}>Set 24/7</button></p>
        {WEEKDAYS.map((name, i) => {
          const d = s.hours.days[i] ?? null;
          const setDay = (v: Day | null) => setS({ ...s, hours: { ...s.hours, days: s.hours.days.map((x, j) => (j === i ? v : x)) } });
          return (
            <div key={name} className="row wide hours-row">
              <label className="check hours-day"><input type="checkbox" disabled={!canEdit} checked={!!d} onChange={(e) => setDay(e.target.checked ? (s.hours.days.slice(0, i).reverse().find(Boolean) ?? { opens: "08:00", closes: "17:00" }) : null)} /> {name}</label>
              {d ? (
                <>
                  <Field label="Opens"><input type="time" disabled={!canEdit} required value={d.opens} onChange={(e) => setDay({ ...d, opens: e.target.value })} /></Field>
                  <Field label="Closes"><input type="time" disabled={!canEdit} required min={d.opens} value={d.closes} onChange={(e) => setDay({ ...d, closes: e.target.value })} /></Field>
                </>
              ) : <span className="muted small hours-closed">Closed</span>}
            </div>
          );
        })}
        <Field label="Note (optional)" wide hint="e.g. Closed on public holidays"><input disabled={!canEdit} maxLength={120} value={s.hours.note} onChange={(e) => setS({ ...s, hours: { ...s.hours, note: e.target.value } })} /></Field>
        <div className="form-actions wide"><button className="btn primary" disabled={dis}>Save opening hours</button></div>
      </form>
      <form className="card form-grid" onSubmit={(e) => { e.preventDefault(); void (async () => { await save("business", s.business); await save("hero", s.hero); })(); }}>
        <h2 className="wide">Business & homepage</h2>
        <Field label="Business name"><input disabled={!canEdit} required value={s.business.name} onChange={(e) => setS({ ...s, business: { ...s.business, name: e.target.value } })} /></Field>
        <Field label="Tagline"><input disabled={!canEdit} required value={s.business.tagline} onChange={(e) => setS({ ...s, business: { ...s.business, tagline: e.target.value } })} /></Field>
        <Field label="Homepage headline" wide><input disabled={!canEdit} required value={s.hero.title} onChange={(e) => setS({ ...s, hero: { ...s.hero, title: e.target.value } })} /></Field>
        <Field label="Homepage text" wide><textarea disabled={!canEdit} rows={3} required value={s.hero.subtitle} onChange={(e) => setS({ ...s, hero: { ...s.hero, subtitle: e.target.value } })} /></Field>
        <div className="form-actions wide"><button className="btn primary" disabled={dis}>Save</button></div>
      </form>
      <form className="card form-grid" onSubmit={(e) => { e.preventDefault(); void save("search", s.search); }}>
        <h2 className="wide">Google &amp; Bing search</h2>
        <p className="muted small wide">
          Proves to Google and Bing that this website is yours, so you can see how people find it and ask them to list your pages.
          In <a href="https://search.google.com/search-console" target="_blank" rel="noreferrer">Google Search Console ↗</a>, add a <b>URL prefix</b> property for <b>{location.origin}</b>, choose <b>HTML tag</b>, copy the tag, paste it below and save, then click <b>Verify</b> in Google. Afterwards, under <b>Sitemaps</b>, submit <b>sitemap.xml</b>.
        </p>
        <Field label="Google Search Console code" hint="Paste the whole meta tag or just the code inside content=&quot;…&quot;."><input disabled={!canEdit} maxLength={300} placeholder='<meta name="google-site-verification" …>' value={s.search.googleVerification} onChange={(e) => setS({ ...s, search: { ...s.search, googleVerification: e.target.value } })} /></Field>
        <Field label="Bing Webmaster Tools code (optional)" hint={<>Bing also powers ChatGPT and Copilot search. In <a href="https://www.bing.com/webmasters" target="_blank" rel="noreferrer">Bing Webmaster Tools ↗</a> you can simply import your site from Google Search Console instead.</>}><input disabled={!canEdit} maxLength={300} placeholder='<meta name="msvalidate.01" …>' value={s.search.bingVerification} onChange={(e) => setS({ ...s, search: { ...s.search, bingVerification: e.target.value } })} /></Field>
        <h3 className="wide">Google Shopping (free product listings)</h3>
        <p className="muted small wide">
          Lets your priced products appear in Google's <b>Shopping</b> tab with their photo and price. In <a href="https://merchants.google.com" target="_blank" rel="noreferrer">Google Merchant Center ↗</a>, add your website, set up shipping for Kenya, then under <b>Products → Add products → Add from a file → Enter a link</b>, paste this address and choose a daily fetch:
          <br /><code className="feed-url">{location.origin}/merchant-feed.xml</code>
          <br />It lists every product that shows a price and has a photo, and updates itself when you change prices or stock. “Ask for price” products are left out.
        </p>
        <Field label="Days to get an “Available on order” product ready" hint="Google shows “Available on order” products as back-order, ready this many days after ordering, and their product pages say “usually ready in about this many days”. Mark machines you have in the showroom as “In stock” in Products."><input disabled={!canEdit} type="number" min={1} max={60} required value={s.search.orderLeadDays} onChange={(e) => setS({ ...s, search: { ...s.search, orderLeadDays: Number(e.target.value) } })} /></Field>
        <div className="form-actions wide"><button className="btn primary" disabled={dis}>Save search settings</button></div>
        <h3 className="wide">Bing, ChatGPT search and Copilot (IndexNow)</h3>
        <p className="muted small wide">
          When you save or remove a product or buying guide, the website tells Bing and other search engines straight away, so the change shows in Bing, ChatGPT search and Copilot within days instead of weeks. After a big change, such as updating many prices, tell them about every page at once:
        </p>
        <div className="form-actions wide">
          <button type="button" className="btn" disabled={dis} onClick={async () => {
            const r = await run(() => api.post<{ sent: number; status: number | null; skipped?: string }>("/api/admin/seo/indexnow", {}));
            if (r) alert(r.skipped ?? (r.sent ? `Sent ${r.sent} pages to Bing and other search engines.` : `The search engines did not accept the list (code ${r.status}). Try again later.`));
          }}>Send every page to search engines</button>
        </div>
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
      <Testimonials canEdit={canEdit} busy={busy} items={s.testimonials.items}
        onChange={(items) => setS({ ...s, testimonials: { items } })}
        onSave={() => void save("testimonials", s.testimonials)} />
    </>
  );
}

/** Homepage testimonials: real customers' words, shown in "What our customers say" (hidden while the list is empty). */
function Testimonials({ items, canEdit, busy, onChange, onSave }: { items: Testimonial[]; canEdit: boolean; busy: boolean; onChange: (items: Testimonial[]) => void; onSave: () => void }) {
  const set = (i: number, patch: Partial<Testimonial>) => onChange(items.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const move = (i: number, d: -1 | 1) => { const a = [...items]; [a[i], a[i + d]] = [a[i + d]!, a[i]!]; onChange(a); };
  return (
    <form className="card form-grid" onSubmit={(e) => { e.preventDefault(); onSave(); }}>
      <h2 className="wide">Customer testimonials</h2>
      <p className="muted small wide" style={{ margin: 0 }}>
        Shown on the homepage under “What our customers say”. Only use real customers’ own words, with their permission. The section is hidden while this list is empty.
      </p>
      {items.length === 0 && <p className="wide muted">No testimonials yet.</p>}
      {items.map((t, i) => (
        <fieldset key={i} className="testi-row wide" disabled={!canEdit}>
          <legend>Testimonial {i + 1}</legend>
          <div className="form-grid">
            <Field label="Customer name"><input required minLength={2} maxLength={60} value={t.name} onChange={(e) => set(i, { name: e.target.value })} /></Field>
            <Field label="Town or county" hint="Optional, e.g. Machakos"><input maxLength={60} value={t.place} onChange={(e) => set(i, { place: e.target.value })} /></Field>
            <Field label="Machine bought" hint="Optional, e.g. 7.5 HP chaff cutter"><input maxLength={80} value={t.machine} onChange={(e) => set(i, { machine: e.target.value })} /></Field>
            <Field label="What they said" wide hint={`${t.quote.trim().length}/400 characters`}><textarea rows={3} required minLength={10} maxLength={400} value={t.quote} onChange={(e) => set(i, { quote: e.target.value })} /></Field>
          </div>
          <div className="row-actions">
            <button type="button" className="btn small" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move testimonial ${i + 1} up`}>↑ Up</button>
            <button type="button" className="btn small" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label={`Move testimonial ${i + 1} down`}>↓ Down</button>
            <button type="button" className="btn small danger" onClick={() => onChange(items.filter((_, j) => j !== i))}>Remove</button>
          </div>
        </fieldset>
      ))}
      <div className="form-actions wide">
        <button type="button" className="btn" disabled={!canEdit || items.length >= MAX_TESTIMONIALS} onClick={() => onChange([...items, { name: "", place: "", machine: "", quote: "" }])}>+ Add testimonial</button>
        <button className="btn primary" disabled={!canEdit || busy}>Save testimonials</button>
      </div>
    </form>
  );
}
