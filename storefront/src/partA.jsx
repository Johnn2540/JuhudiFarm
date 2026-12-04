/* ===== Juhudi Farm — shared helpers (part A: placed before product data) ===== */
function h(t, p, ...c) {
  p = p || {};
  const { key, ...r } = p;
  if (c.length) r.children = c.length === 1 ? c[0] : c;
  return (c.length > 1 ? e.jsxs : e.jsx)(t, r, key);
}
const F = e.Fragment;
// Contact details, location, homepage text and the catalogue. The values below are the built-in
// defaults (used for the first paint and if the server is unreachable); japply() replaces them with
// what the admin saved, as soon as /api/catalog answers. If the admin clears the WhatsApp number, WhatsApp is hidden.
let JWA = "254787769729";
let JWAPHONE = "0787 769 729";
let JHASWA = true;
let JPHONE = "0787 769 729";
let JTEL = "tel:+254787769729";
let JADDR1 = "Mlolongo";
let JCITY = "Nairobi";
let JADDR2 = "Nairobi, Kenya";
let JMAP = "https://www.google.com/maps/search/?api=1&query=Mlolongo%2C+Nairobi%2C+Kenya";
let JBIZ = "Juhudi Farm";
let JHERO = { title: "Farm machinery that works as hard as you do", subtitle: "Tractors, chaff cutters, water pumps, generators, solar kits and more, with honest advice to help you choose the right machine for your farm." };
let JFEATURED = null;
/** Homepage testimonials (Admin → Site settings). Real customers only; the section is hidden while empty. */
let JTESTI = [];
let JMPESA = false;
/** Lipa Mdogo Mdogo rules (admin-editable; defaults mirror the server's). */
let JINST = { enabled: true, minDepositPercent: 30, maxMonths: 6, minOrderKes: 10000, allowWeekly: true, allowMonthly: true, terms: "Pay a deposit to reserve your machine, then pay the balance in small amounts. We release the machine once it is fully paid. Missed payments may extend the plan; talk to us if you need more time." };
/** True once the backend has answered (accounts, saved orders and call-backs need it). */
let JAPI = false;
let JPROD = null;
let JCATS = null;
/** Showroom opening hours from Admin → Site settings (null until the server answers; hidden while not set). */
let JHOURS = null;
/** "Mon – Fri: 8:00 am – 6:00 pm" lines, days with the same hours grouped (same as the server's hoursLines). */
function jhours() {
  const d = JHOURS && JHOURS.days;
  if (!Array.isArray(d) || d.length !== 7 || d.every((x) => !x)) return [];
  const all = (x) => !!x && x.opens === "00:00" && x.closes === "23:59";
  if (d.every(all)) return ["Open 24 hours, 7 days a week"];
  const N = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const ck = (t) => { const [hh, mm] = t.split(":").map(Number); return (hh % 12 || 12) + ":" + String(mm).padStart(2, "0") + (hh < 12 ? " am" : " pm"); };
  const k = (i) => (d[i] ? d[i].opens + "-" + d[i].closes : "x");
  const out = [];
  for (let i = 0; i < 7; ) {
    let j = i;
    while (j + 1 < 7 && k(j + 1) === k(i)) j++;
    out.push((i === j ? N[i] : N[i] + " – " + N[j]) + ": " + (all(d[i]) ? "Open 24 hours" : d[i] ? ck(d[i].opens) + " – " + ck(d[i].closes) : "Closed"));
    i = j + 1;
  }
  return out;
}
const jprod = () => JPROD || _;
const jcats = () => JCATS || I;
/** Address of a category's own page (/c/<slug>); in the shop, links to it filter the product list instead. */
const jcurl = (name) => { const c = jcats().find((x) => x.name === name); return c && c.slug ? "/c/" + c.slug : "#shop"; };
function japply(d) {
  const s = d.settings || {};
  if (s.contact) {
    JPHONE = s.contact.callPhoneDisplay;
    JTEL = "tel:" + s.contact.callPhoneE164;
    JWA = s.contact.whatsappE164 ? s.contact.whatsappE164.replace(/^\+/, "") : "";
    JWAPHONE = s.contact.whatsappDisplay || "";
    JHASWA = !!JWA;
  }
  if (s.location) { JADDR1 = s.location.area; JCITY = s.location.city; JADDR2 = s.location.city + ", " + s.location.country; JMAP = s.location.mapUrl; }
  if (s.business) JBIZ = s.business.name;
  if (s.hero) JHERO = s.hero;
  if (s.featured) JFEATURED = s.featured.productSlug;
  if (s.testimonials && Array.isArray(s.testimonials.items)) JTESTI = s.testimonials.items;
  if (s.installments) JINST = s.installments;
  if (s.hours) JHOURS = s.hours;
  if (Array.isArray(d.products)) JPROD = d.products;
  if (Array.isArray(d.categories)) JCATS = d.categories.map((c) => ({ name: c.name, icon: c.icon || "", slug: c.slug }));
  JMPESA = !!d.mpesa;
  JAPI = true;
}
/* ---- Lipa Mdogo Mdogo: same schedule maths as the server (server stays the source of truth) ---- */
const jlmmOk = (total) => JINST.enabled && total >= JINST.minOrderKes && (JINST.allowMonthly || JINST.allowWeekly);
const jlmmMax = (freq) => (freq === "weekly" ? JINST.maxMonths * 4 : JINST.maxMonths);
/** Smallest regular payment for a price (longest plan, minimum deposit), for "from KSh X/month" hints. */
function jlmmFrom(price) {
  if (price == null || !jlmmOk(price)) return null;
  const freq = JINST.allowMonthly ? "monthly" : "weekly";
  const balance = price - Math.ceil((price * JINST.minDepositPercent) / 100);
  return { amount: Math.ceil(balance / jlmmMax(freq)), per: freq === "monthly" ? "month" : "week" };
}
function jaddPeriod(iso, freq, n) {
  const [y, m, d] = iso.split("-").map(Number);
  if (freq === "weekly") return new Date(Date.UTC(y, m - 1, d + 7 * n)).toISOString().slice(0, 10);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}
function jschedule(total, plan) {
  const start = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
  const deposit = Math.ceil((total * plan.depositPercent) / 100);
  const balance = total - deposit;
  const each = Math.floor(balance / plan.count);
  const rows = [];
  if (deposit > 0) rows.push({ seq: 0, dueDate: start, amountKes: deposit });
  for (let i = 1; i <= plan.count; i++) rows.push({ seq: i, dueDate: jaddPeriod(start, plan.frequency, i), amountKes: i === plan.count ? balance - each * (plan.count - 1) : each });
  return rows.filter((r) => r.amountKes > 0);
}
const jday = (iso) => new Date(iso + "T00:00:00").toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" });

/** "0712 345 678" / "+254 712..." -> "+254712345678" (or null). */
const jtoE164 = (v) => {
  const m = /^(?:\+?254|0)?([17]\d{8})$/.exec(String(v || "").replace(/[\s\-().]/g, ""));
  return m ? "+254" + m[1] : null;
};
async function jpost(url, body, method) {
  const res = await fetch(url, { method: method || "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  let data = null;
  try { data = await res.json(); } catch (_e) { data = null; }
  return { ok: res.ok, status: res.status, data };
}
const jwa = (t) => "https://wa.me/" + JWA + (t ? "?text=" + encodeURIComponent(t) : "");
const jgo = (id) => {
  const el = document.getElementById(id);
  if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
};
const jsrc = (src, thumb) => (thumb ? thumb + " 320w, " + src + " 800w" : src && src.endsWith(".webp") && !src.includes("/logike/") && !src.startsWith("/uploads/") ? src.replace(/\.webp$/, "-320.webp") + " 320w, " + src + " 640w" : undefined);
/* A product photo that fails to load (e.g. a supplier removed it) becomes a neutral "Photo coming soon" tile instead
   of an empty box. One capturing listener covers every image, including ones that failed before the app hydrated. */
const JNOIMG = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="#f1f3f6"/><g fill="none" stroke="#9aa3b2" stroke-width="10" stroke-linejoin="round" stroke-linecap="round"><rect x="130" y="120" width="140" height="110" rx="12"/><circle cx="170" cy="157" r="12"/><path d="M135 220l45-42 35 30 25-20 30 26"/></g><text x="200" y="285" text-anchor="middle" font-family="Roboto,Arial,sans-serif" font-size="26" fill="#4b5563">Photo coming soon</text></svg>');
const jnoimg = (i) => { if (!i || i.tagName !== "IMG" || i.src === JNOIMG) return; i.removeAttribute("srcset"); i.classList.remove("is-contain"); i.src = JNOIMG; };
if (typeof document !== "undefined") {
  document.addEventListener("error", (ev) => jnoimg(ev.target), true);
  const jscan = () => document.querySelectorAll("img").forEach((i) => { if (i.complete && i.naturalWidth === 0 && (i.currentSrc || i.src)) jnoimg(i); });
  if (document.readyState === "complete") setTimeout(jscan, 0); else window.addEventListener("load", jscan);
}
/* Contact button: WhatsApp when a WhatsApp number is set, otherwise a phone call. */
function JAsk({ msg, wa, call, className, onClick }) {
  if (JHASWA) return h("a", { href: jwa(msg), target: "_blank", rel: "noopener noreferrer", className, onClick }, h(Ie, { "aria-hidden": true }), wa);
  return h("a", { href: JTEL, className: (className || "").replace("jx-btn-wa", "jx-btn-p"), onClick }, h(z, { "aria-hidden": true }), call);
}
const JUI = l.createContext(null);
const jui = () => l.useContext(JUI);
const jnorm = (s) => s.toLowerCase().replace(/[^a-z0-9.]+/g, " ");
function jfind(q) {
  const toks = jnorm(q).split(" ").filter(Boolean).map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));
  if (!toks.length) return [];
  return jprod().filter((p) => {
    const hay = jnorm(p.name + " " + p.category);
    return toks.every((w) => hay.includes(w));
  });
}
function JLogo({ w = 94, hh = 50 }) {
  return h("span", { "aria-hidden": true, className: "jx-logo", style: { width: w, height: hh } });
}
function JBrand({ dark }) {
  return h("span", { className: "jx-brand-t" + (dark ? " is-dark" : "") }, h("b", null, "JUHUDI"), h("small", null, "Farm"));
}

/* ---------- Top bar ---------- */
function JTop() {
  jui();
  return h("div", { className: "jx-top" },
    h("div", { className: "jx-wrap jx-top-in" },
      h("span", { className: "jx-top-l" }, h(Fe, { "aria-hidden": true }), "Showroom: ", JADDR1, ", ", JCITY),
      h("span", { className: "jx-top-r" },
        h("a", { href: JTEL }, h(z, { "aria-hidden": true }), "Call ", JPHONE),
        JHASWA && h("a", { href: jwa(), target: "_blank", rel: "noopener noreferrer" }, h(Ie, { "aria-hidden": true }), "WhatsApp ", JWAPHONE),
        h("a", { href: "/admin/", className: "jx-top-admin" }, h(xs, { "aria-hidden": true }), "Admin login"))));
}

/* ---------- Search (desktop bar + mobile row) ---------- */
function JSearch({ autoFocus, onDone, idp }) {
  const u = jui();
  const [t, setT] = l.useState("");
  const [open, setOpen] = l.useState(false);
  const [hi, setHi] = l.useState(-1);
  const res = l.useMemo(() => (t.trim().length >= 2 ? jfind(t).slice(0, 6) : []), [t]);
  const done = () => { setOpen(false); setHi(-1); onDone && onDone(); };
  const submit = (ev) => {
    ev.preventDefault();
    if (hi >= 0 && res[hi]) { u.setQuick(res[hi]); done(); return; }
    const q = t.trim();
    if (!q) return;
    u.search(q);
    done();
  };
  const show = open && t.trim().length >= 2;
  return h("form", { role: "search", className: "jx-search", onSubmit: submit },
    h(L, { className: "jx-search-i", "aria-hidden": true }),
    h("input", {
      id: idp + "-q", type: "search", value: t, autoFocus, autoComplete: "off", enterKeyHint: "search",
      placeholder: "Search tractors, pumps, generators…", "aria-label": "Search products",
      "aria-expanded": show, "aria-controls": idp + "-list", role: "combobox", "aria-autocomplete": "list",
      onChange: (ev) => { setT(ev.target.value); setOpen(true); setHi(-1); },
      onFocus: () => setOpen(true),
      onBlur: () => setTimeout(() => setOpen(false), 150),
      onKeyDown: (ev) => {
        if (ev.key === "ArrowDown") { ev.preventDefault(); setOpen(true); setHi((x) => Math.min(x + 1, res.length - 1)); }
        else if (ev.key === "ArrowUp") { ev.preventDefault(); setHi((x) => Math.max(x - 1, -1)); }
        else if (ev.key === "Escape") { setOpen(false); }
      },
    }),
    h("button", { type: "submit", className: "jx-search-b" }, "Search"),
    show && h("div", { className: "jx-sugg", id: idp + "-list", role: "listbox" },
      res.length
        ? res.map((p, i) => h("button", {
            key: p.id, type: "button", role: "option", "aria-selected": i === hi,
            className: "jx-sugg-i" + (i === hi ? " is-hi" : ""),
            onMouseDown: (ev) => ev.preventDefault(),
            onClick: () => { u.setQuick(p); done(); },
          },
            h("img", { src: p.image, alt: "", width: 40, height: 40, loading: "lazy" }),
            h("span", { className: "jx-sugg-n" }, p.name, h("small", null, p.category)),
            h("b", null, g(p.price))))
        : h("p", { className: "jx-sugg-e" }, "No products match “", t.trim(), "”. Try another word or call us on ", JPHONE, "."),
      res.length > 0 && h("button", { type: "submit", className: "jx-sugg-all", onMouseDown: (ev) => ev.preventDefault(), onClick: () => setHi(-1) }, "See all results for “", t.trim(), "”")));
}

/* ---------- Header ---------- */
/** Main menu: "#id" entries scroll the homepage; "/path" entries are separate pages. */
const JNAV = [["Shop", "shop"], ["Categories", "categories"], ["New arrivals", "new"], ["Services", "/services"], ["How to order", "how"], ["Why Juhudi", "about"], ["Contact", "contact"]];
const jnavHref = (id) => (id[0] === "/" ? id : "#" + id);
function JHeader() {
  const { setCartOpen, cartCount, state } = y();
  const u = jui();
  const [menu, setMenu] = l.useState(false);
  const [sOpen, setSOpen] = l.useState(false);
  const [scrolled, setScrolled] = l.useState(false);
  l.useEffect(() => {
    const f = () => setScrolled(window.scrollY > 8);
    f();
    window.addEventListener("scroll", f, { passive: true });
    return () => window.removeEventListener("scroll", f);
  }, []);
  l.useEffect(() => {
    if (!menu) return;
    const k = (ev) => ev.key === "Escape" && setMenu(false);
    window.addEventListener("keydown", k);
    document.body.classList.add("jx-lock");
    return () => { window.removeEventListener("keydown", k); document.body.classList.remove("jx-lock"); };
  }, [menu]);
  const navTo = (ev, id) => {
    ev.preventDefault();
    setMenu(false);
    if (id === "new") { u.setCat("New"); id = "shop"; }
    setTimeout(() => jgo(id), 0);
  };
  const wl = state.wishlist.length;
  return h(F, null,
    h("header", { className: "jx-header" + (scrolled ? " is-scrolled" : "") },
      h("div", { className: "jx-wrap jx-head" },
        h("a", { href: "#top", className: "jx-brand", title: "Back to top", onClick: (ev) => { ev.preventDefault(); window.scrollTo({ top: 0, behavior: "smooth" }); } },
          h(JLogo, null), h(JBrand, null)),
        h("div", { className: "jx-search-d" }, h(JSearch, { idp: "sd" })),
        h("div", { className: "jx-icons" },
          h("button", { type: "button", className: "jx-ib jx-only-m", "aria-label": "Search", "aria-expanded": sOpen, onClick: () => setSOpen((o) => !o) }, sOpen ? h(S, null) : h(L, null)),
          h("button", { type: "button", className: "jx-ib jx-acc-b", "aria-label": u.me ? "My account" : "Sign in", onClick: () => u.setAccount("home") },
            h(xs, null), h("span", { className: "jx-ib-t" }, u.me ? "Account" : "Sign in")),
          h("button", { type: "button", className: "jx-ib", "aria-label": "Saved items", onClick: () => u.setWishOpen(true) },
            h(O, null), wl > 0 && h("span", { className: "jx-badge is-red" }, wl), h("span", { className: "jx-ib-t" }, "Saved")),
          h("button", { type: "button", className: "jx-ib", "aria-label": "Cart", onClick: () => setCartOpen(true) },
            h(V, null), cartCount > 0 && h("span", { className: "jx-badge" }, cartCount), h("span", { className: "jx-ib-t" }, "Cart")),
          h("button", { type: "button", className: "jx-ib jx-menu-b", "aria-label": "Menu", onClick: () => setMenu(true) }, h(Le, null)))),
      sOpen && h("div", { className: "jx-wrap jx-search-m" }, h(JSearch, { idp: "sm", autoFocus: true, onDone: () => setSOpen(false) }))),
    h("nav", { className: "jx-navbar", "aria-label": "Main" },
      h("div", { className: "jx-wrap jx-navbar-in" },
        JNAV.map(([t, id]) => h("a", { key: id, href: jnavHref(id), onClick: id[0] === "/" ? undefined : (ev) => navTo(ev, id) }, t)),
        h(JAsk, { className: "jx-navbar-wa" + (JHASWA ? "" : " is-call"), wa: ["Order on WhatsApp: ", JWAPHONE], call: ["Call to order: ", JPHONE] }))),
    menu && h("div", { className: "jx-overlay", onClick: () => setMenu(false) },
      h("aside", { className: "jx-sheet", role: "dialog", "aria-modal": "true", "aria-label": "Menu", onClick: (ev) => ev.stopPropagation() },
        h("div", { className: "jx-sheet-h" },
          h("span", { className: "jx-brand" }, h(JLogo, { w: 70, hh: 37 }), h(JBrand, null)),
          h("button", { type: "button", className: "jx-x", "aria-label": "Close menu", onClick: () => setMenu(false), autoFocus: true }, h(S, null))),
        h("div", { className: "jx-sheet-b" },
          h("div", { className: "jx-maccts" },
            h("button", { type: "button", className: "jx-btn jx-btn-ol", onClick: () => { setMenu(false); u.setAccount("home"); } }, h(xs, { "aria-hidden": true }), u.me ? "My account" : "Sign in"),
            h("a", { href: "/admin/", className: "jx-btn jx-btn-ol jx-madmin" }, h(xs, { "aria-hidden": true }), "Admin login")),
          h("nav", { className: "jx-mnav", "aria-label": "Mobile" }, JNAV.map(([t, id]) => h("a", { key: id, href: jnavHref(id), onClick: id[0] === "/" ? undefined : (ev) => navTo(ev, id) }, t, h(ue, { "aria-hidden": true })))),
          h("p", { className: "jx-mlabel" }, "Categories"),
          h("div", { className: "jx-mcats" }, jcats().map((c) => ({ ...c, ...jcatPic(c.name) })).filter((c) => c.n > 0).map((c) => h("button", { type: "button", key: c.name, onClick: () => { setMenu(false); u.setCat(c.name); setTimeout(() => jgo("shop"), 0); } },
            h("span", { className: "jx-mcat-i", "aria-hidden": true }, c.img ? h("img", { src: c.img, srcSet: jsrc(c.img, c.thumb), sizes: "32px", alt: "", width: 32, height: 32, loading: "lazy", decoding: "async" }) : c.icon), c.name))),
          h("div", { className: "jx-mcontact" },
            h("a", { href: JTEL, className: "jx-btn jx-btn-p" }, h(z, { "aria-hidden": true }), "Call ", JPHONE),
            JHASWA && h("a", { href: jwa(), target: "_blank", rel: "noopener noreferrer", className: "jx-btn jx-btn-wa" }, h(Ie, { "aria-hidden": true }), "WhatsApp us"),
            h("a", { href: JMAP, target: "_blank", rel: "noopener noreferrer", className: "jx-mapl" }, h(Fe, { "aria-hidden": true }), JADDR1, ", ", JCITY))))));
}

/* ---------- Hero ---------- */
function JHero() {
  const u = jui();
  const pick = (id) => jprod().find((p) => p.id === id);
  const art = [
    ["j-chaff", "/products/chaff-cutter.webp", "jx-hero-main", 640, 640],
    ["j-new-05", "/products/image-8.webp", "jx-hero-s1", 574, 534],
    ["j-engines", "/products/diesel-engine.webp", "jx-hero-s2", 551, 603],
  ].map(([id, src, cls, w, hh]) => ({ p: pick(id), src, cls, w, hh })).filter((a) => a.p);
  return h("section", { className: "jx-hero", id: "top" },
    h("div", { className: "jx-wrap jx-hero-in" },
      h("div", { className: "jx-hero-txt" },
        h("span", { className: "jx-pill" }, h(Fe, { "aria-hidden": true }), "Farm machinery dealer · ", JADDR1, ", ", JCITY),
        h("h1", null, JHERO.title),
        h("p", { className: "jx-hero-sub" }, JHERO.subtitle),
        h("div", { className: "jx-hero-cta" },
          h("a", { href: "#shop", className: "jx-btn jx-btn-a jx-btn-lg", onClick: (ev) => { ev.preventDefault(); jgo("shop"); } }, "Shop all products", h(ue, { "aria-hidden": true })),
          h(JAsk, { msg: "Hello Juhudi Farm, I would like help choosing a machine for my farm.", className: "jx-btn jx-btn-ol jx-btn-lg", wa: "Ask on WhatsApp", call: ["Call ", JPHONE] })),
        h("ul", { className: "jx-hero-facts" },
          h("li", null, h(P, { "aria-hidden": true }), Math.floor(jprod().length / 10) * 10, "+ products"),
          h("li", null, h(P, { "aria-hidden": true }), JINST.enabled ? "Lipa Mdogo Mdogo" : "Expert advice"),
          h("li", null, h(P, { "aria-hidden": true }), "Showroom in ", JADDR1))),
      h("div", { className: "jx-hero-art" },
        art.map((a, i) => h("button", { type: "button", key: a.p.id, className: "jx-hero-card " + a.cls, onClick: () => u.setQuick(a.p) },
          h("img", { src: a.src, srcSet: jsrc(a.src), sizes: i === 0 ? "(max-width: 899px) 55vw, 330px" : "(max-width: 899px) 40vw, 240px", alt: "", width: a.w, height: a.hh, fetchPriority: i === 0 ? "high" : "auto", loading: i === 0 ? "eager" : "lazy", decoding: "async" }),
          h("span", { className: "jx-chip" }, h("span", null, a.p.name), h("b", null, g(a.p.price))))))));
}

/* ---------- Value strip ---------- */
const jvalues = () => [
  [U, "Visit our showroom", JADDR1 + ", " + JCITY],
  [z, "Order your way", JHASWA ? "Online, WhatsApp or phone" : "Online or by phone"],
  [G, "Delivery arranged", "To your farm or pick up"],
  JINST.enabled ? [T, "Lipa Mdogo Mdogo", "Deposit, then pay " + (JINST.allowMonthly ? "monthly" : "weekly")] : [hs, "Expert advice", "Help choosing the right machine"],
];
function JValues() {
  jui();
  return h("section", { className: "jx-values", "aria-label": "Why order from us" },
    h("div", { className: "jx-wrap jx-values-in" },
      jvalues().map(([Ic, t, s]) => h("div", { key: t, className: "jx-value" },
        h("span", { className: "jx-value-i" }, h(Ic, { "aria-hidden": true })),
        h("span", null, h("b", null, t), h("small", null, s))))));
}

/* ---------- Categories ---------- */
/* Product count and first real photo (not a supplier logo tile) of a category: used by the category tiles and the menu. */
function jcatPic(name) {
  const items = jprod().filter((p) => p.category === name);
  const withImg = items.filter((p) => p.image);
  const pick = withImg.find((p) => !p.image.includes("/logike/")) || withImg[0] || {};
  return { n: items.length, img: pick.image, thumb: pick.thumb };
}
function JCats() {
  const u = jui();
  const cats = l.useMemo(() => jcats().map((c) => ({ ...c, ...jcatPic(c.name) })).filter((c) => c.n > 0), [u.ver]);
  return h("section", { className: "jx-sec jx-cats", id: "categories" },
    h("div", { className: "jx-wrap" },
      h("div", { className: "jx-sec-h" }, h("h2", null, "Shop by category"), h("p", null, "Find the right equipment for every job on the farm")),
      h("div", { className: "jx-cat-grid" },
        cats.map((c) => h("a", { key: c.name, href: jcurl(c.name), className: "jx-cat", onClick: (ev) => { if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button) return; ev.preventDefault(); u.setCat(c.name); setTimeout(() => jgo("shop"), 0); } },
          h("span", { className: "jx-cat-img" }, c.img ? h("img", { src: c.img, srcSet: jsrc(c.img, c.thumb), sizes: "(max-width: 519px) 30vw, (max-width: 899px) 24vw, 150px", alt: "", loading: "lazy", decoding: "async", width: 120, height: 120 }) : h("span", { "aria-hidden": true }, c.icon)),
          h("span", { className: "jx-cat-n" }, c.name),
          h("small", null, c.n, c.n === 1 ? " product" : " products"))))));
}
