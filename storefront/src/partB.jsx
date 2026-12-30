/* ===== Juhudi Farm — part B (placed after product data) ===== */

/* ---------- Buy controls: Add to cart / stepper / Ask for price ---------- */
function JBuy({ p, size }) {
  const { add, dec, state } = y();
  const ci = state.cart.find((x) => x.id === p.id);
  const cls = size === "lg" ? " jx-btn-lg" : "";
  if (p.price == null)
    return h(JAsk, { className: "jx-btn jx-btn-wa jc-buy" + cls, msg: "Hello Juhudi Farm, what is the price and availability of: " + p.name + "?", wa: "Ask for price", call: "Call for price" });
  if (ci)
    return h("div", { className: "jx-step jc-buy" + (size === "lg" ? " is-lg" : ""), role: "group", "aria-label": "Quantity of " + p.name + " in cart" },
      h("button", { type: "button", onClick: () => dec(p), "aria-label": ci.qty <= 1 ? "Remove from cart" : "Decrease quantity" }, ci.qty <= 1 ? h(rs, null) : h(We, null)),
      h("span", { "aria-live": "polite" }, ci.qty, h("small", null, " in cart")),
      h("button", { type: "button", onClick: () => add(p), "aria-label": "Increase quantity" }, h(Ye, null)));
  return h("button", { type: "button", className: "jx-btn jx-btn-a jc-buy" + cls, onClick: () => add(p) }, h(V, { "aria-hidden": true }), "Add to cart");
}

/* ---------- Product card ---------- */
/** A plain left click (no Ctrl/Cmd/Shift/Alt): stay in the shop; other clicks open the link's own page. */
const jplain = (ev) => !(ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button);
/** Address of a product's own page (server-rendered for search engines; links to it open the quick view here). */
const jpurl = (p) => (p.slug ? "/p/" + p.slug : "#shop");
function JCard({ p }) {
  const { toggleWish, state } = y();
  const u = jui();
  const w = state.wishlist.includes(p.id);
  return h("article", { className: "jc" },
    h("div", { className: "jc-media" },
      h("a", { href: jpurl(p), className: "jc-imgb", onClick: (ev) => { if (jplain(ev)) { ev.preventDefault(); u.setQuick(p); } }, "aria-label": "Quick view: " + p.name },
        h("img", { src: p.image, srcSet: jsrc(p.image, p.thumb), sizes: "(max-width: 599px) 50vw, (max-width: 839px) 33vw, (max-width: 1023px) 25vw, (max-width: 1199px) 20vw, 200px", alt: p.name, loading: "lazy", decoding: "async", width: 400, height: 400, className: p.image.includes("/logike/") ? "is-contain" : "" })),
      p.isNew && h("span", { className: "jc-tag" }, "New"),
      h("button", { type: "button", className: "jc-wish" + (w ? " is-on" : ""), "aria-label": w ? "Remove " + p.name + " from saved items" : "Save " + p.name, "aria-pressed": w, onClick: () => toggleWish(p) }, h(O, null))),
    h("div", { className: "jc-body" },
      h("span", { className: "jc-cat" }, p.category),
      h("h3", { className: "jc-name" }, h("a", { href: jpurl(p), onClick: (ev) => { if (jplain(ev)) { ev.preventDefault(); u.setQuick(p); } }, title: p.name }, h("span", null, p.name))),
      h("p", { className: "jc-price" + (p.price == null ? " is-ask" : "") }, g(p.price)),
      h(JFrom, { p }),
      h(JBuy, { p })));
}

/** "or KSh 7,000/month" over "with Lipa Mdogo Mdogo" (two tidy lines, no ragged wrap), when the product qualifies. */
function JFrom({ p, big }) {
  jui();
  const f = jlmmFrom(p.price);
  if (!f) return h("p", { className: "jc-from is-empty", "aria-hidden": true }, " ");
  return h("p", { className: "jc-from" + (big ? " is-big" : "") }, "or ", h("b", null, g(f.amount), "/", f.per), " ", h("span", { className: "jc-from-l" }, "with Lipa Mdogo Mdogo"));
}

/* ---------- Shop: filters, sort, search, grid ---------- */
const JPAGE = 12;
const JSORTS = [["rec", "Recommended"], ["low", "Price: low to high"], ["high", "Price: high to low"], ["az", "Name: A to Z"]];
function JShop() {
  const u = jui();
  const { state } = y();
  const [n, setN] = l.useState(JPAGE);
  const chipsRef = l.useRef(null);
  const list = l.useMemo(() => {
    let a = u.q ? jfind(u.q) : jprod();
    if (u.cat === "New") a = a.filter((p) => p.isNew);
    else if (u.cat !== "All") a = a.filter((p) => p.category === u.cat);
    if (u.sort !== "rec") {
      a = [...a];
      const pv = (p, hi) => (p.price == null ? (hi ? -1 : Infinity) : p.price);
      if (u.sort === "low") a.sort((x, z2) => pv(x) - pv(z2));
      else if (u.sort === "high") a.sort((x, z2) => pv(z2, 1) - pv(x, 1));
      else a.sort((x, z2) => x.name.localeCompare(z2.name));
    }
    return a;
  }, [u.q, u.cat, u.sort, u.ver]);
  l.useEffect(() => { setN(JPAGE); }, [u.q, u.cat, u.sort]);
  l.useEffect(() => {
    const el = chipsRef.current && chipsRef.current.querySelector(".is-on");
    if (el && chipsRef.current.scrollWidth > chipsRef.current.clientWidth) chipsRef.current.scrollTo({ left: el.offsetLeft - 16, behavior: "smooth" });
  }, [u.cat]);
  const chips = ["All", "New", ...jcats().map((c) => c.name)];
  const title = u.q ? "Search results" : u.cat === "All" ? "All products" : u.cat === "New" ? "New arrivals" : u.cat;
  return h("section", { className: "jx-sec jx-shop", id: "shop" },
    h("div", { className: "jx-wrap" },
      h("div", { className: "jx-shop-h" },
        h("div", null, h("h2", null, title), h("p", { className: "jx-count", "aria-live": "polite" }, list.length, list.length === 1 ? " product" : " products", u.q ? h(F, null, " for “", h("b", null, u.q), "”") : null)),
        h("label", { className: "jx-sort" }, h("span", null, "Sort by"),
          h("select", { value: u.sort, onChange: (ev) => u.setSort(ev.target.value) }, JSORTS.map(([v, t]) => h("option", { key: v, value: v }, t))))),
      u.q && h("div", { className: "jx-qbar" }, h("span", null, "Showing results for “", h("b", null, u.q), "”"), h("button", { type: "button", onClick: () => u.search("") }, h(S, { "aria-hidden": true }), "Clear search")),
      h("div", { className: "jx-chips", ref: chipsRef, role: "toolbar", "aria-label": "Filter by category" },
        chips.map((c) => h("button", { type: "button", key: c, className: "jx-chip-b" + (u.cat === c ? " is-on" : ""), "aria-pressed": u.cat === c, onClick: () => u.setCat(c, true) }, c === "New" ? "New arrivals" : c))),
      list.length
        ? h("div", { className: "jx-grid" }, list.slice(0, n).map((p) => h(JCard, { key: p.id, p })))
        : h("div", { className: "jx-empty" },
            h(L, { "aria-hidden": true }),
            h("h3", null, "No products found"),
            h("p", null, "Try a different word or category, or ask us. We may have it in stock."),
            h("div", { className: "jx-empty-a" },
              h("button", { type: "button", className: "jx-btn jx-btn-p", onClick: () => { u.search(""); u.setCat("All", true); } }, "Show all products"),
              h(JAsk, { className: "jx-btn jx-btn-wa", msg: "Hello Juhudi Farm, do you have: " + (u.q || u.cat) + "?", wa: "Ask on WhatsApp", call: ["Call ", JPHONE] }))),
      list.length > n && h("div", { className: "jx-more" },
        h("p", null, "Showing ", Math.min(n, list.length), " of ", list.length),
        h("div", { className: "jx-more-bar" }, h("span", { style: { width: (Math.min(n, list.length) / list.length) * 100 + "%" } })),
        h("button", { type: "button", className: "jx-btn jx-btn-ol", onClick: () => setN((x) => x + JPAGE) }, "Show more products"))));
}

/* ---------- New arrivals carousel ---------- */
function JNew() {
  const u = jui();
  const ref = l.useRef(null);
  const all = jprod().filter((p) => p.isNew);
  const items = all.slice(0, 8);
  const step = (d) => { const el = ref.current; if (el) el.scrollBy({ left: d * el.clientWidth * 0.8, behavior: "smooth" }); };
  return h("section", { className: "jx-sec jx-new", id: "new", "aria-label": "New arrivals" },
    h("div", { className: "jx-wrap" },
      h("div", { className: "jx-row-h" },
        h("div", null, h("span", { className: "jx-tagline" }, "Just in"), h("h2", null, "New arrivals")),
        h("div", { className: "jx-row-a" },
          h("button", { type: "button", className: "jx-arrow", "aria-label": "Scroll left", onClick: () => step(-1) }, h(he, null)),
          h("button", { type: "button", className: "jx-arrow", "aria-label": "Scroll right", onClick: () => step(1) }, h(ue, null)),
          h("a", { href: "#shop", className: "jx-link", onClick: (ev) => { ev.preventDefault(); u.setCat("New"); setTimeout(() => jgo("shop"), 0); } }, "View all ", all.length, h(ue, { "aria-hidden": true })))),
      h("div", { className: "jx-rail", ref }, items.map((p) => h("div", { key: p.id, className: "jx-rail-i" }, h(JCard, { p }))))));
}

/* ---------- Featured product ---------- */
const JFEAT = ["18 HP engine", "Built for ploughing & tilling", "Suited to small and medium farms", "Confirm stock & attachments with us"];
function JFeatured() {
  const u = jui();
  const p = (JFEATURED && jprod().find((x) => x.slug === JFEATURED)) || jprod().find((x) => x.isFeatured && x.price != null) || jprod().find((x) => x.id === "j-new-07");
  if (!p) return null;
  const feats = p.specs && Object.keys(p.specs).length ? Object.entries(p.specs).slice(0, 4).map(([k, v]) => k + ": " + v) : p.id === "j-new-07" ? JFEAT : [];
  return h("section", { className: "jx-sec jx-feat-s", "aria-label": "Featured product" },
    h("div", { className: "jx-wrap" },
      h("div", { className: "jx-feat" },
        h("div", { className: "jx-feat-txt" },
          h("span", { className: "jx-tagline is-light" }, "Featured machine"),
          h("h2", null, p.name),
          feats.length > 0 && h("ul", null, feats.map((t) => h("li", { key: t }, h(P, { "aria-hidden": true }), t))),
          h("p", { className: "jx-feat-price" }, g(p.price)),
          h("div", { className: "jx-feat-a" },
            h("div", { className: "jx-feat-buy" }, h(JBuy, { p, size: "lg" })),
            h(JAsk, { className: "jx-btn jx-btn-ghost jx-btn-lg", msg: "Hello Juhudi Farm, I'm interested in the " + p.name + ". Is it available, and which attachments come with it?", wa: "Ask about it", call: "Call about it" }))),
        h("button", { type: "button", className: "jx-feat-img", onClick: () => u.setQuick(p), title: "Quick view" },
          h("img", { src: p.image, alt: p.name, loading: "lazy", decoding: "async", width: 800, height: 687 })))));
}

/* ---------- How to order ---------- */
const jsteps = () => [
  [V, "Add to cart", "Browse the shop and add the machines you need, or ask us for a price."],
  [V, "Place your order", JHASWA ? "Send it on WhatsApp (no account needed) or order on the website with your email account. You get an order number straight away." : "Order on the website with your email account. You get an order number straight away."],
  [z, "We confirm", JINST.enabled ? "We confirm availability, delivery cost and your payment: in full or Lipa Mdogo Mdogo." : "We confirm availability, delivery cost and payment details with you."],
  [G, "Delivery or pickup", "We arrange delivery to you, or collect from our " + JADDR1 + " showroom."],
];
function JHow() {
  jui();
  return h("section", { className: "jx-sec jx-how", id: "how" },
    h("div", { className: "jx-wrap" },
      h("div", { className: "jx-sec-h" }, h("h2", null, "How to order"), h("p", null, "Simple, safe ordering. You only pay after we confirm your order.")),
      h("ol", { className: "jx-steps" },
        jsteps().map(([Ic, t, s], i) => h("li", { key: t, className: "jx-stepc" },
          h("span", { className: "jx-stepc-n" }, i + 1),
          h("span", { className: "jx-stepc-i" }, h(Ic, { "aria-hidden": true })),
          h("h3", null, t), h("p", null, s))))));
}

/* ---------- Why Juhudi ---------- */
function JWhy() {
  jui();
  const items = [
    [ze, "Wide range", Math.floor(jprod().length / 10) * 10 + "+ machines and equipment: tractors, pumps, generators, solar and more."],
    [hs, "Honest advice", "Tell us about your farm and we'll recommend the right machine for the job."],
    [U, "Real showroom", "See the equipment before you buy at our showroom in " + JADDR1 + ", " + JCITY + "."],
    [JHASWA ? Ie : z, "Easy ordering", JHASWA ? "Order online, on WhatsApp or by phone, whichever suits you." : "Order online or by phone, whichever suits you."],
  ];
  return h("section", { className: "jx-sec jx-why", id: "about" },
    h("div", { className: "jx-wrap" },
      h("div", { className: "jx-sec-h" }, h("h2", null, "Why farmers choose Juhudi"), h("p", null, JBIZ, " supplies farm machinery and equipment from ", JADDR1, ", ", JCITY)),
      h("div", { className: "jx-why-g" },
        items.map(([Ic, t, s]) => h("div", { key: t, className: "jx-why-c" },
          h("span", { className: "jx-why-i" }, h(Ic, { "aria-hidden": true })),
          h("h3", null, t), h("p", null, s))))));
}

/* ---------- Testimonials: real customers' words from Admin → Site settings (hidden while there are none) ---------- */
const jinitials = (n) => n.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
function JTesti() {
  jui();
  const items = JTESTI.filter((t) => t && t.name && t.quote);
  if (!items.length) return null;
  return h("section", { className: "jx-sec jx-testi", id: "testimonials", "aria-labelledby": "jx-testi-h" },
    h("div", { className: "jx-wrap" },
      h("div", { className: "jx-sec-h" },
        h("span", { className: "jx-tagline" }, "Testimonials"),
        h("h2", { id: "jx-testi-h" }, "What our customers say"),
        h("p", null, "Farmers who bought their machines from ", JBIZ)),
      h("ul", { className: "jx-testi-g" }, items.map((t, i) => h("li", { key: i, className: "jx-testi-c" },
        h("figure", null,
          h("blockquote", null, h("p", null, t.quote)),
          h("figcaption", null,
            h("span", { className: "jx-testi-av", "aria-hidden": true }, jinitials(t.name)),
            h("span", null, h("b", null, t.name), (t.place || t.machine) ? h("small", null, [t.place, t.machine].filter(Boolean).join(" · ")) : null))))))));
}

/* ---------- Contact ---------- */
function JContact() {
  jui();
  return h("section", { className: "jx-sec jx-contact", id: "contact" },
    h("div", { className: "jx-wrap jx-contact-in" },
      h("div", { className: "jx-contact-txt" },
        h("span", { className: "jx-tagline is-light" }, "Visit or contact us"),
        h("h2", null, "Talk to us before you buy"),
        h("p", null, JHASWA ? "Not sure which machine you need? Call, WhatsApp or visit our showroom and we'll help you choose." : "Not sure which machine you need? Call us or visit our showroom and we'll help you choose."),
        h("ul", { className: "jx-contact-l" },
          h("li", null, h(Fe, { "aria-hidden": true }), h("a", { href: JMAP, target: "_blank", rel: "noopener noreferrer" }, JADDR1, h("br", null), JADDR2)),
          h("li", null, h(z, { "aria-hidden": true }), h("a", { href: JTEL }, JPHONE)),
          JHASWA && h("li", null, h(Ie, { "aria-hidden": true }), h("a", { href: jwa(), target: "_blank", rel: "noopener noreferrer" }, "WhatsApp ", JWAPHONE))),
        h("div", { className: "jx-contact-a" },
          h("a", { href: JTEL, className: "jx-btn jx-btn-a jx-btn-lg" }, h(z, { "aria-hidden": true }), "Call now"),
          JHASWA && h("a", { href: jwa("Hello Juhudi Farm, I have a question."), target: "_blank", rel: "noopener noreferrer", className: "jx-btn jx-btn-wa jx-btn-lg" }, h(Ie, { "aria-hidden": true }), "WhatsApp"),
          h("a", { href: JMAP, target: "_blank", rel: "noopener noreferrer", className: "jx-btn jx-btn-ghost jx-btn-lg" }, h(Fe, { "aria-hidden": true }), "Directions"))),
      h("div", { className: "jx-map" },
        h("iframe", { title: "Map: " + JBIZ + ", " + JADDR1 + ", " + JCITY, src: "https://www.google.com/maps?q=" + encodeURIComponent(JADDR1 + ", " + JADDR2) + "&output=embed", loading: "lazy", referrerPolicy: "no-referrer-when-downgrade", allowFullScreen: true }))));
}

/* ---------- Footer ---------- */
function JFooter() {
  const u = jui();
  const goCat = (c) => (ev) => { if (!jplain(ev)) return; ev.preventDefault(); u.setCat(c); setTimeout(() => jgo("shop"), 0); };
  const goId = (id) => (ev) => { ev.preventDefault(); jgo(id); };
  const top = ["Tractors", "Chaff Cutters", "Water Pumps", "Generators", "Solar & Power", "Engines & Motors", "Dairy Equipment", "Irrigation"];
  return h("footer", { className: "jx-foot" },
    h("div", { className: "jx-wrap jx-foot-in" },
      h("div", { className: "jx-foot-b" },
        h("span", { className: "jx-brand" }, h("span", { className: "jx-logo-bg" }, h(JLogo, { w: 83, hh: 44 })), h(JBrand, { dark: true })),
        h("p", null, "Farm machinery and equipment for Kenyan farmers: tractors, chaff cutters, pumps, generators, solar and more."),
        h(JAsk, { className: "jx-btn jx-btn-wa", wa: "Chat on WhatsApp", call: ["Call ", JPHONE] })),
      h("div", { className: "jx-foot-col" }, h("h3", null, "Shop"), h("ul", null, top.map((c) => h("li", { key: c }, h("a", { href: jcurl(c), onClick: goCat(c) }, c))))),
      h("div", { className: "jx-foot-col" }, h("h3", null, "Help"), h("ul", null,
        h("li", null, h("a", { href: "/services" }, "Our services")),
        h("li", null, h("a", { href: "/guides" }, "Buying guides")),
        h("li", null, h("a", { href: "/delivery" }, "Delivery areas")),
        h("li", null, h("a", { href: "#how", onClick: goId("how") }, "How to order")),
        h("li", null, h("a", { href: "#about", onClick: goId("about") }, "Why Juhudi")),
        h("li", null, h("a", { href: "#contact", onClick: goId("contact") }, "Contact us")),
        h("li", null, h("a", { href: "#track", onClick: (ev) => { ev.preventDefault(); u.setAccount("track"); } }, "Track your order")),
        h("li", null, h("a", { href: "#new", onClick: (ev) => { ev.preventDefault(); u.setCat("New"); setTimeout(() => jgo("shop"), 0); } }, "New arrivals")),
        h("li", null, h("a", { href: "#account", onClick: (ev) => { ev.preventDefault(); u.setAccount("home"); } }, u.me ? "My account & requests" : "Sign in / create account")),
        h("li", null, h("a", { href: "/admin/", className: "jx-staff-l" }, "Staff & admin login")))),
      h("div", { className: "jx-foot-con" }, h("h3", null, "Contact"), h("ul", { className: "jx-foot-c" },
        h("li", null, h(Fe, { "aria-hidden": true }), h("a", { href: JMAP, target: "_blank", rel: "noopener noreferrer" }, JADDR1, ", ", JADDR2)),
        h("li", null, h(z, { "aria-hidden": true }), h("a", { href: JTEL }, JPHONE)),
        JHASWA && h("li", null, h(Ie, { "aria-hidden": true }), h("a", { href: jwa(), target: "_blank", rel: "noopener noreferrer" }, "WhatsApp ", JWAPHONE)),
        jhours().length > 0 && h("li", { className: "jx-foot-hrs" },
          h("svg", { xmlns: "http://www.w3.org/2000/svg", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true }, h("circle", { cx: 12, cy: 12, r: 10 }), h("path", { d: "M12 6v6l4 2" })),
          h("span", null, jhours().map((x) => h(l.Fragment, { key: x }, x, h("br", null))), JHOURS.note ? h("small", null, JHOURS.note) : null))))),
    h("div", { className: "jx-foot-bot" },
      h("div", { className: "jx-wrap jx-foot-bot-in" },
        h("p", null, "© ", new Date().getFullYear(), " ", JBIZ, ". All rights reserved."),
        h("p", { className: "jx-foot-legal" }, h("a", { href: "/terms" }, "Terms of service"), h("a", { href: "/privacy" }, "Privacy policy")),
        h("p", null, "Designed by ", h("a", { href: "https://www.neurowextech.co.ke/", target: "_blank", rel: "noopener noreferrer" }, "NeurowexTech")))));
}

/* ---------- Drawer shell ---------- */
function JDrawer({ open, onClose, title, children, foot }) {
  if (!open) return null;
  return h("div", { className: "jx-overlay", onClick: onClose },
    h("aside", { className: "jx-sheet jx-drawer", role: "dialog", "aria-modal": "true", "aria-label": title, onClick: (ev) => ev.stopPropagation() },
      h("div", { className: "jx-sheet-h" }, h("h2", null, title), h("button", { type: "button", className: "jx-x", "aria-label": "Close", onClick: onClose, autoFocus: true }, h(S, null))),
      h("div", { className: "jx-sheet-b" }, children),
      foot && h("div", { className: "jx-sheet-f" }, foot)));
}

/* ---------- Cart ---------- */
function JCart() {
  const { cartOpen, setCartOpen, state, setQty, remove, subtotal, cartCount, setCheckoutOpen } = y();
  const close = () => setCartOpen(false);
  const items = state.cart;
  return h(JDrawer, {
    open: cartOpen, onClose: close, title: "Cart (" + cartCount + ")",
    foot: items.length > 0 && h(F, null,
      h("div", { className: "jx-tot" }, h("span", null, "Subtotal"), h("b", null, g(subtotal))),
      h("p", { className: "jx-note" }, "Delivery cost is confirmed with you before you pay."),
      h("button", { type: "button", className: "jx-btn jx-btn-a jx-btn-lg jx-btn-full", onClick: () => { close(); setCheckoutOpen(true); } }, "Checkout (", g(subtotal), ")"),
      h("button", { type: "button", className: "jx-btn jx-btn-link jx-btn-full", onClick: close }, "Continue shopping")),
  },
    items.length === 0
      ? h("div", { className: "jx-empty is-sm" }, h(Qe, { "aria-hidden": true }), h("h3", null, "Your cart is empty"), h("p", null, "Browse our machines and add what you need."),
          h("button", { type: "button", className: "jx-btn jx-btn-a", onClick: () => { close(); setTimeout(() => jgo("shop"), 0); } }, "Start shopping"))
      : h("ul", { className: "jx-lines" }, items.map((d) => h("li", { key: d.id, className: "jx-line" },
          h("img", { src: d.image, alt: "", width: 72, height: 72, className: d.image.includes("/logike/") ? "is-contain" : "" }),
          h("div", { className: "jx-line-m" },
            h("p", { className: "jx-line-n" }, d.name),
            h("p", { className: "jx-line-u" }, g(d.price), " each"),
            h("div", { className: "jx-line-r" },
              h("div", { className: "jx-qty", role: "group", "aria-label": "Quantity of " + d.name },
                h("button", { type: "button", onClick: () => setQty(d.id, d.qty - 1), disabled: d.qty <= 1, "aria-label": "Decrease quantity" }, h(We, null)),
                h("span", { "aria-live": "polite" }, d.qty),
                h("button", { type: "button", onClick: () => setQty(d.id, d.qty + 1), "aria-label": "Increase quantity" }, h(Ye, null))),
              h("b", null, g(d.price * d.qty)))),
          h("button", { type: "button", className: "jx-line-x", onClick: () => remove(d.id), "aria-label": "Remove " + d.name }, h(rs, null))))));
}

/* ---------- Saved items (wishlist) ---------- */
function JWish() {
  const u = jui();
  const { state, toggleWish } = y();
  const items = _.filter((p) => state.wishlist.includes(p.id));
  const close = () => u.setWishOpen(false);
  return h(JDrawer, { open: u.wishOpen, onClose: close, title: "Saved items (" + items.length + ")" },
    items.length === 0
      ? h("div", { className: "jx-empty is-sm" }, h(O, { "aria-hidden": true }), h("h3", null, "No saved items yet"), h("p", null, "Tap the ♡ on any product to save it for later."),
          h("button", { type: "button", className: "jx-btn jx-btn-a", onClick: () => { close(); setTimeout(() => jgo("shop"), 0); } }, "Browse products"))
      : h("ul", { className: "jx-lines" }, items.map((p) => h("li", { key: p.id, className: "jx-line" },
          h("img", { src: p.image, alt: "", width: 72, height: 72, className: p.image.includes("/logike/") ? "is-contain" : "" }),
          h("div", { className: "jx-line-m" },
            h("p", { className: "jx-line-n" }, p.name),
            h("p", { className: "jx-line-u" }, g(p.price)),
            h("div", { className: "jx-line-buy" }, h(JBuy, { p }))),
          h("button", { type: "button", className: "jx-line-x", onClick: () => toggleWish(p), "aria-label": "Remove " + p.name + " from saved items" }, h(rs, null))))));
}

/* ---------- Quick view ---------- */
function JQuick() {
  const u = jui();
  const { toggleWish, state } = y();
  const p = u.quick;
  if (!p) return null;
  const w = state.wishlist.includes(p.id);
  const close = () => u.setQuick(null);
  return h("div", { className: "jx-overlay is-center", onClick: close },
    h("div", { className: "jx-modal jx-qv", role: "dialog", "aria-modal": "true", "aria-label": p.name, onClick: (ev) => ev.stopPropagation() },
      h("button", { type: "button", className: "jx-x jx-modal-x", "aria-label": "Close", onClick: close, autoFocus: true }, h(S, null)),
      h("div", { className: "jx-qv-img" }, h("img", { src: p.image, alt: p.name, className: p.image.includes("/logike/") ? "is-contain" : "" })),
      h("div", { className: "jx-qv-txt" },
        h("span", { className: "jc-cat" }, p.category),
        h("h2", null, p.name),
        h("p", { className: "jx-qv-price" }, g(p.price)),
        jlmmFrom(p.price) && h("div", { className: "jx-lmm-box" },
          h("b", null, "Lipa Mdogo Mdogo available"),
          h("p", null, "Pay a ", JINST.minDepositPercent, "% deposit (", g(Math.ceil((p.price * JINST.minDepositPercent) / 100)), "), then from ", g(jlmmFrom(p.price).amount), " a ", jlmmFrom(p.price).per, ". Choose your plan at checkout.")),
        p.description && h("p", { className: "jx-qv-desc" }, p.description),
        p.specs && Object.keys(p.specs).length > 0 && h("dl", { className: "jx-qv-specs" }, Object.entries(p.specs).map(([k, v]) => h(F, { key: k }, h("dt", null, k), h("dd", null, v)))),
        h("p", { className: "jx-note" }, h(Se, { "aria-hidden": true }), "Availability and delivery cost are confirmed when you order."),
        h("div", { className: "jx-qv-a" },
          h(JBuy, { p, size: "lg" }),
          h("button", { type: "button", className: "jx-btn jx-btn-ol jx-btn-lg" + (w ? " is-on" : ""), "aria-pressed": w, onClick: () => toggleWish(p) }, h(O, { "aria-hidden": true }), w ? "Saved" : "Save")),
        h(JCallback, { p }),
        h(JAsk, { className: "jx-qv-wa" + (JHASWA ? "" : " is-call"), msg: "Hello Juhudi Farm, I'm interested in: " + p.name + (p.price != null ? " (" + g(p.price) + ")" : "") + ". Is it available?", wa: "Ask about this product on WhatsApp", call: ["Questions? Call ", JPHONE] }))));
}

/* ---------- Checkout: order on WhatsApp (no account) or on the website (email account) ---------- */
const JCOUNTIES = ["Baringo", "Bomet", "Bungoma", "Busia", "Elgeyo-Marakwet", "Embu", "Garissa", "Homa Bay", "Isiolo", "Kajiado", "Kakamega", "Kericho", "Kiambu", "Kilifi", "Kirinyaga", "Kisii", "Kisumu", "Kitui", "Kwale", "Laikipia", "Lamu", "Machakos", "Makueni", "Mandera", "Marsabit", "Meru", "Migori", "Mombasa", "Murang'a", "Nairobi", "Nakuru", "Nandi", "Narok", "Nyamira", "Nyandarua", "Nyeri", "Samburu", "Siaya", "Taita-Taveta", "Tana River", "Tharaka-Nithi", "Trans Nzoia", "Turkana", "Uasin Gishu", "Vihiga", "Wajir", "West Pokot"];
const jphoneOk = (v) => /^(?:\+?254|0)?[17]\d{8}$/.test(v.replace(/[\s-]/g, ""));
function JField({ label, error, children, full, hint }) {
  return h("label", { className: "jx-field" + (full ? " is-full" : "") + (error ? " has-err" : "") },
    h("span", { className: "jx-field-l" }, label),
    children,
    error ? h("span", { className: "jx-field-e", role: "alert" }, error) : hint ? h("span", { className: "jx-field-h" }, hint) : null);
}
/* ---------- Email sign-in / create account (website orders and My account) ---------- */
const jemailOk = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || "").trim());
/** Turns a Better Auth error response into a plain message. */
function jauthMsg(r, mode) {
  const code = (r.data && r.data.code) || "";
  if (r.status === 429) return "Too many attempts. Please wait a minute and try again.";
  if (code === "INVALID_EMAIL_OR_PASSWORD") return "That email and password don't match. Check them and try again.";
  if (/USER_ALREADY_EXISTS/.test(code)) return "An account with this email already exists. Sign in with your password instead.";
  if (code === "PASSWORD_TOO_SHORT") return "Use a password of at least 8 characters.";
  if (code === "PASSWORD_TOO_LONG") return "That password is too long. Use up to 128 characters.";
  if (code === "INVALID_EMAIL") return "Enter a valid email address.";
  if (r.status === 403 || code === "BANNED_USER") return "This account can't sign in. Please call us on " + JPHONE + ".";
  return (mode === "up" ? "We couldn't create your account." : "We couldn't sign you in.") + " Please try again or call " + JPHONE + ".";
}
const jhadAccount = () => { try { return localStorage.getItem("jx-has-account") === "1"; } catch (_e) { return false; } };

/* ---------- Continue with Google (shown when the shop has Google sign-in set up) ---------- */
function JGoogleG(props) {
  return h("svg", { viewBox: "0 0 48 48", width: 20, height: 20, focusable: "false", "aria-hidden": true, ...props },
    h("path", { fill: "#EA4335", d: "M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" }),
    h("path", { fill: "#4285F4", d: "M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" }),
    h("path", { fill: "#FBBC05", d: "M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" }),
    h("path", { fill: "#34A853", d: "M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" }));
}
/** Plain message for the error code Better Auth puts in the address after a failed Google sign-in. */
function jgoogleMsg(code) {
  if (!code) return "";
  if (code === "account_not_linked") return "Google couldn't confirm this email address, so it can't open the shop account that uses it. Sign in with your email and password below, or tap “Forgot your password?”.";
  if (code === "unable_to_create_session") return "This account can't sign in. Please call us on " + JPHONE + ".";
  if (code === "unable_to_create_user") return "Google didn't confirm this email address. Use another Google account, or create an account with your email and password.";
  if (code === "access_denied") return "Google sign-in was cancelled. You can try again, or use your email and password.";
  return "We couldn't sign you in with Google. Please try again, or use your email and password.";
}
/** Starts "Continue with Google"; Google sends the customer back to "/?jx=<returnTo>". Returns an error message, or "" while leaving. */
async function jgoogleStart(returnTo) {
  const back = "/?jx=" + returnTo;
  const r = await jpost("/api/auth/sign-in/social", { provider: "google", callbackURL: back, errorCallbackURL: back });
  if (r.ok && r.data && r.data.url) { window.location.assign(r.data.url); return ""; }
  return r.status === 429 ? "Too many attempts. Please wait a minute and try again." : "We couldn't start Google sign-in. Please try again, or use your email and password.";
}

/** "0712345678"-style display of a +254 number. */
const jdispPhone = (e) => (/^\+254\d{9}$/.test(e || "") ? "0" + e.slice(4, 7) + " " + e.slice(7, 10) + " " + e.slice(10) : e || "");

function JAuth({ name, onDone, labels, intro, returnTo, beforeGoogle }) {
  const u = jui();
  const [mode, setMode] = l.useState(jhadAccount() ? "in" : "up");
  const [f, setF] = l.useState(() => ({ name: name || "", email: "", password: "", phone: jloadDetails().phone, website: "" }));
  const [show, setShow] = l.useState(false);
  const [err, setErr] = l.useState({});
  const [msg, setMsg] = l.useState("");
  const [sent, setSent] = l.useState("");
  const [busy, setBusy] = l.useState(false);
  const set = (k) => (ev) => { const v = ev.target.value; setF((o) => ({ ...o, [k]: v })); setErr((e) => (e[k] ? { ...e, [k]: undefined } : e)); };
  const swap = (m) => { setMode(m); setMsg(""); setErr({}); setSent(""); };
  const submit = async (ev) => {
    ev.preventDefault();
    if (busy) return;
    const e2 = {};
    if (mode === "up" && f.name.trim().length < 2) e2.name = "Please enter your full name.";
    if (!jemailOk(f.email)) e2.email = "Enter a valid email address, e.g. jane@gmail.com.";
    if ((mode === "up" || mode === "forgot") && !jtoE164(f.phone)) e2.phone = "Enter a valid Kenyan mobile number, e.g. 0712 345 678.";
    if (mode === "up" && f.password.length < 8) e2.password = "Use at least 8 characters.";
    if (mode === "in" && !f.password) e2.password = "Enter your password.";
    setErr(e2);
    setMsg("");
    if (Object.keys(e2).length) return;
    setBusy(true);
    try {
      const email = f.email.trim().toLowerCase();
      if (mode === "forgot") {
        const r = await jpost("/api/password-help", { email, phone: f.phone.trim(), website: f.website });
        if (r.ok) setSent(jdispPhone(jtoE164(f.phone)));
        else setMsg(r.status === 429 ? "You've asked several times just now. Please wait a few minutes, or call " + JPHONE + "." : (r.data && r.data.error) || "We couldn't send your request. Please try again or call " + JPHONE + ".");
        return;
      }
      const r = mode === "up"
        ? await jpost("/api/auth/sign-up/email", { name: f.name.trim(), email, password: f.password })
        : await jpost("/api/auth/sign-in/email", { email, password: f.password });
      if (!r.ok) {
        setMsg(jauthMsg(r, mode));
        if (r.data && /USER_ALREADY_EXISTS/.test(r.data.code || "")) setMode("in");
        return;
      }
      try { localStorage.setItem("jx-has-account", "1"); } catch (_e) { /* private mode */ }
      if (mode === "up") await jpost("/api/me", { phone: f.phone.trim() }, "PATCH").catch(() => null);
      const me = await u.refreshMe();
      if (onDone) await onDone(me);
    } catch (_e) {
      setMsg("We couldn't reach the shop. Check your internet connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  const lb = labels || {};
  const google = async () => {
    if (busy) return;
    setBusy(true);
    setMsg("");
    try {
      if (beforeGoogle) beforeGoogle();
      const m = await jgoogleStart(returnTo || "account");
      if (m) { setMsg(m); setBusy(false); } // otherwise the page is going to Google: stay busy
    } catch (_e) {
      setMsg("We couldn't reach the shop. Check your internet connection and try again.");
      setBusy(false);
    }
  };
  const gbtn = u.google && h(F, null,
    h("button", { type: "button", className: "jx-btn jx-btn-g jx-btn-lg jx-btn-full", disabled: busy, onClick: google }, h(JGoogleG, null), "Continue with Google"),
    h("p", { className: "jx-or" }, h("span", null, mode === "forgot" ? "or ask for a reset link" : "or use your email")));
  const emailField = h(JField, { label: "Email address", full: true, error: err.email },
    h("input", { type: "email", inputMode: "email", value: f.email, onChange: set("email"), autoComplete: "email", autoCapitalize: "none", spellCheck: false, placeholder: "you@example.com", "aria-invalid": !!err.email }));
  const phoneField = (label, hint) => h(JField, { label, full: true, error: err.phone, hint },
    h("input", { type: "tel", inputMode: "tel", value: f.phone, onChange: set("phone"), autoComplete: "tel", placeholder: "0712 345 678", "aria-invalid": !!err.phone }));

  if (mode === "forgot") {
    return h("div", { className: "jx-auth" },
      h("button", { type: "button", className: "jx-linkbtn jx-auth-back", onClick: () => swap("in") }, "‹ Back to sign in"),
      h("h3", { className: "jx-acc-h" }, "Forgot your password?"),
      sent
        ? h("div", { className: "jx-auth-sent", role: "status" },
            h("p", { className: "jx-cb-ok" }, h(P, { "aria-hidden": true }), "Request received."),
            h("p", null, "If ", h("b", null, f.email.trim()), " has a shop account, we'll send a reset link to WhatsApp ", h("b", null, sent), ". The link works once, for 24 hours."),
            h("p", { className: "jx-note jx-note-b" }, "Need it sooner? Call ", h("a", { href: JTEL }, JPHONE),
              JHASWA && h(F, null, " or ", h("a", { href: jwa("Hello " + JBIZ + ", I asked for a password reset link for " + f.email.trim() + "."), target: "_blank", rel: "noopener noreferrer" }, "WhatsApp us")), "."),
            h("button", { type: "button", className: "jx-btn jx-btn-ol jx-btn-lg jx-btn-full", onClick: () => swap("in") }, "Back to sign in"))
        : h(F, null,
            h("p", { className: "jx-note" }, "Tell us your account email and a phone number with WhatsApp. We'll check it's you and send a link to choose a new password."),
            u.google && h("p", { className: "jx-note jx-note-b" }, "Signed up with a Gmail address? ", h("b", null, "Continue with Google"), " opens your account without a password."),
            gbtn,
            msg && h("p", { className: "jx-co-err", role: "alert" }, msg),
            h("form", { className: "jx-form jx-acc-f", onSubmit: submit, noValidate: true },
              emailField,
              phoneField("WhatsApp number", "We send the reset link here."),
              h("input", { type: "text", name: "website", value: f.website, onChange: set("website"), tabIndex: -1, autoComplete: "off", "aria-hidden": true, className: "jx-hp" }),
              h("button", { className: "jx-btn jx-btn-p jx-btn-lg is-full", disabled: busy }, busy ? "Sending…" : "Send me a reset link"))));
  }
  return h("div", { className: "jx-auth" },
    intro && h("p", { className: "jx-note jx-auth-i" }, intro),
    gbtn,
    h("div", { className: "jx-tabs", role: "tablist", "aria-label": "Sign in or create an account" },
      h("button", { type: "button", role: "tab", "aria-selected": mode === "in", className: mode === "in" ? "is-on" : "", onClick: () => swap("in") }, "Sign in"),
      h("button", { type: "button", role: "tab", "aria-selected": mode === "up", className: mode === "up" ? "is-on" : "", onClick: () => swap("up") }, "Create account")),
    msg && h("p", { className: "jx-co-err", role: "alert" }, msg),
    h("form", { className: "jx-form jx-acc-f", onSubmit: submit, noValidate: true },
      mode === "up" && h(JField, { label: "Full name", full: true, error: err.name }, h("input", { value: f.name, onChange: set("name"), autoComplete: "name", placeholder: "e.g. Jane Wanjiku", "aria-invalid": !!err.name })),
      emailField,
      mode === "up" && phoneField("Phone number (WhatsApp)", "So we can reach you about your orders."),
      h(JField, { label: "Password", full: true, error: err.password, hint: mode === "up" ? "At least 8 characters." : null },
        h("span", { className: "jx-pw" },
          h("input", { type: show ? "text" : "password", value: f.password, onChange: set("password"), autoComplete: mode === "up" ? "new-password" : "current-password", "aria-invalid": !!err.password }),
          h("button", { type: "button", className: "jx-pw-t", onClick: () => setShow(!show), "aria-pressed": show, "aria-label": show ? "Hide password" : "Show password" }, show ? "Hide" : "Show"))),
      h("button", { className: "jx-btn jx-btn-p jx-btn-lg is-full", disabled: busy },
        busy ? (mode === "up" ? "Creating your account…" : "Signing in…") : mode === "up" ? lb.up || "Create account" : lb.in || "Sign in"),
      mode === "in"
        ? h("p", { className: "jx-note is-full" }, h("button", { type: "button", className: "jx-linkbtn", onClick: () => swap("forgot") }, "Forgot your password?"))
        : h("p", { className: "jx-note is-full" }, "We use your email and phone only for your account and orders.")));
}

/** Phone number on the account: asked for when missing (Google shares only name and email), editable later. */
function JPhone({ me }) {
  const u = jui();
  const [edit, setEdit] = l.useState(false);
  const [v, setV] = l.useState(() => (me.phone ? jdispPhone(me.phone) : jloadDetails().phone));
  const [err, setErr] = l.useState("");
  const [busy, setBusy] = l.useState(false);
  const [ok, setOk] = l.useState(false);
  const save = async (ev) => {
    ev.preventDefault();
    if (busy) return;
    if (!jtoE164(v)) return setErr("Enter a valid Kenyan mobile number, e.g. 0712 345 678.");
    setBusy(true);
    setErr("");
    try {
      const r = await jpost("/api/me", { phone: v.trim() }, "PATCH");
      if (!r.ok) return setErr((r.data && r.data.error) || "We couldn't save your number. Please try again.");
      await u.refreshMe();
      setEdit(false);
      setOk(true);
    } catch (_e) {
      setErr("We couldn't reach the shop. Check your internet connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  const form = (label) => h("form", { className: "jx-form jx-acc-f jx-phone-f", onSubmit: save, noValidate: true },
    h(JField, { label, full: true, error: err },
      h("input", { type: "tel", inputMode: "tel", value: v, onChange: (ev) => { setV(ev.target.value); setErr(""); }, autoComplete: "tel", placeholder: "0712 345 678", "aria-invalid": !!err })),
    h("button", { className: "jx-btn jx-btn-p jx-btn-lg is-full", disabled: busy }, busy ? "Saving…" : "Save phone number"));
  if (!me.phone) {
    return h("section", { className: "jx-phone-ask", "aria-labelledby": "jx-phone-t" },
      h("h3", { id: "jx-phone-t" }, "Add your phone number"),
      h("p", null, "So we can call or WhatsApp you about your orders and requests. We only use it for that."),
      form("Phone number (WhatsApp)"));
  }
  return h("div", { className: "jx-phone-row" },
    edit
      ? h(F, null, form("New phone number"), h("button", { type: "button", className: "jx-linkbtn", onClick: () => { setEdit(false); setErr(""); } }, "Cancel"))
      : h("p", null, "Phone: ", h("b", null, jdispPhone(me.phone)), " ",
          h("button", { type: "button", className: "jx-linkbtn", onClick: () => { setEdit(true); setOk(false); setV(jdispPhone(me.phone)); } }, "Change"),
          ok && h("span", { className: "jx-cb-ok", role: "status" }, h(P, { "aria-hidden": true }), "Saved")));
}

/** Opened from a reset link (/#reset=<token>) that the shop sent on WhatsApp: choose a new password. */
function JReset() {
  const u = jui();
  const token = u.resetToken;
  const [pw, setPw] = l.useState("");
  const [pw2, setPw2] = l.useState("");
  const [show, setShow] = l.useState(false);
  const [err, setErr] = l.useState({});
  const [msg, setMsg] = l.useState("");
  const [dead, setDead] = l.useState(false);
  const [busy, setBusy] = l.useState(false);
  if (!token) return null;
  const close = () => u.setResetToken(null);
  const submit = async (ev) => {
    ev.preventDefault();
    if (busy) return;
    const e2 = {};
    if (pw.length < 8) e2.pw = "Use at least 8 characters.";
    else if (pw.length > 128) e2.pw = "Use up to 128 characters.";
    else if (pw !== pw2) e2.pw2 = "The two passwords don't match.";
    setErr(e2);
    setMsg("");
    if (Object.keys(e2).length) return;
    setBusy(true);
    try {
      const r = await jpost("/api/auth/reset-password", { token, newPassword: pw });
      if (r.ok) {
        try { localStorage.setItem("jx-has-account", "1"); } catch (_e) { /* private mode */ }
        u.setResetToken(null);
        u.setMe(null);
        u.setAccount("home", { notice: "Password changed. Sign in with your email and your new password." });
        return;
      }
      if (r.data && /INVALID_TOKEN|USER_NOT_FOUND/.test(r.data.code || "")) setDead(true);
      else setMsg(r.status === 429 ? "Too many attempts. Please wait a minute and try again." : "We couldn't change your password. Please try again or call " + JPHONE + ".");
    } catch (_e) {
      setMsg("We couldn't reach the shop. Check your internet connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  return h("div", { className: "jx-overlay is-center", onClick: close },
    h("div", { className: "jx-modal jx-acc", role: "dialog", "aria-modal": "true", "aria-labelledby": "jx-reset-t", onClick: (ev) => ev.stopPropagation() },
      h("div", { className: "jx-co-h" }, h("h2", { id: "jx-reset-t" }, dead ? "Link no longer works" : "Choose a new password"), h("button", { type: "button", className: "jx-x", "aria-label": "Close", onClick: close }, h(S, null))),
      h("div", { className: "jx-co-b" },
        dead
          ? h(F, null,
              h("p", null, "This reset link has expired or was already used. Links work once, for 24 hours."),
              h("p", { className: "jx-note jx-note-b" }, "Ask us for a new one: call ", h("a", { href: JTEL }, JPHONE),
                JHASWA && h(F, null, " or ", h("a", { href: jwa("Hello " + JBIZ + ", my password reset link has expired. Please send a new one."), target: "_blank", rel: "noopener noreferrer" }, "WhatsApp us")), "."),
              h("button", { type: "button", className: "jx-btn jx-btn-p jx-btn-lg jx-btn-full", onClick: () => { close(); u.setAccount("home"); } }, "Go to sign in"))
          : h(F, null,
              msg && h("p", { className: "jx-co-err", role: "alert" }, msg),
              h("form", { className: "jx-form jx-acc-f", onSubmit: submit, noValidate: true },
                h("p", { className: "jx-note is-full" }, "After this you'll be signed out on other phones and computers."),
                h(JField, { label: "New password", full: true, error: err.pw, hint: "At least 8 characters." },
                  h("span", { className: "jx-pw" },
                    h("input", { type: show ? "text" : "password", value: pw, onChange: (ev) => { setPw(ev.target.value); setErr({}); }, autoComplete: "new-password", autoFocus: true, "aria-invalid": !!err.pw }),
                    h("button", { type: "button", className: "jx-pw-t", onClick: () => setShow(!show), "aria-pressed": show, "aria-label": show ? "Hide password" : "Show password" }, show ? "Hide" : "Show"))),
                h(JField, { label: "Type it again", full: true, error: err.pw2 },
                  h("input", { type: show ? "text" : "password", value: pw2, onChange: (ev) => { setPw2(ev.target.value); setErr({}); }, autoComplete: "new-password", "aria-invalid": !!err.pw2 })),
                h("button", { className: "jx-btn jx-btn-p jx-btn-lg is-full", disabled: busy }, busy ? "Saving…" : "Save new password"))))));
}

const JDETAILS = "jx-details";
function jloadDetails() {
  const d = { name: "", phone: "", county: "Nairobi", town: "", method: "deliver", notes: "" };
  try {
    const s = JSON.parse(localStorage.getItem(JDETAILS) || "null");
    if (s && typeof s === "object") for (const k of ["name", "phone", "county", "town", "method"]) if (typeof s[k] === "string") d[k] = s[k];
  } catch (_e) { /* ignore */ }
  if (!JCOUNTIES.includes(d.county)) d.county = "Nairobi";
  if (d.method !== "deliver" && d.method !== "pickup") d.method = "deliver";
  return d;
}
/**
 * Checkout in progress while the customer is away signing in with Google (this tab only, 30 minutes).
 * On return the checkout reopens at "Send order" with the same details and payment choice.
 */
const JRESUME = "jx-co-resume";
function jsaveResume(f, pay) {
  try { sessionStorage.setItem(JRESUME, JSON.stringify({ f, pay, at: Date.now() })); } catch (_e) { /* private mode */ }
}
function jtakeResume() {
  let s = null;
  try { s = JSON.parse(sessionStorage.getItem(JRESUME) || "null"); sessionStorage.removeItem(JRESUME); } catch (_e) { return null; }
  if (!s || typeof s !== "object" || !s.f || !s.pay || !(Date.now() - s.at < 30 * 60_000)) return null;
  const f = jloadDetails();
  for (const k of ["name", "phone", "county", "town", "method", "notes"]) if (typeof s.f[k] === "string") f[k] = s.f[k].slice(0, 500);
  if (!JCOUNTIES.includes(f.county)) f.county = "Nairobi";
  if (f.method !== "deliver" && f.method !== "pickup") f.method = "deliver";
  const p = s.pay;
  const pay = {
    type: p.type === "installments" ? "installments" : "full",
    depositPercent: Number.isFinite(p.depositPercent) ? p.depositPercent : JINST.minDepositPercent,
    frequency: p.frequency === "weekly" || p.frequency === "monthly" ? p.frequency : JINST.allowMonthly ? "monthly" : "weekly",
    count: Number.isInteger(p.count) && p.count > 0 ? p.count : 1,
  };
  return { f, pay };
}
const jnewRef = () => {
  const d = new Date();
  return "JUH-" + String(d.getFullYear()).slice(2) + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0") + "-" + Math.random().toString(36).slice(2, 6).toUpperCase();
};
function JCheckout() {
  const { checkoutOpen, setCheckoutOpen, state, subtotal, clear, toast } = y();
  const u = jui();
  const [step, setStep] = l.useState(1);
  const [f, setF] = l.useState(jloadDetails);
  const [err, setErr] = l.useState({});
  const [ref, setRef] = l.useState("");
  const [busy, setBusy] = l.useState("");
  const [problem, setProblem] = l.useState("");
  const [offline, setOffline] = l.useState(false);
  const [needAuth, setNeedAuth] = l.useState(false);
  const [placed, setPlaced] = l.useState(null);
  const defFreq = JINST.allowMonthly ? "monthly" : "weekly";
  const [pay, setPay] = l.useState({ type: "full", depositPercent: JINST.minDepositPercent, frequency: defFreq, count: Math.min(3, jlmmMax(defFreq)) });
  l.useEffect(() => {
    if (!checkoutOpen) { setStep(1); setErr({}); setProblem(""); setOffline(false); setNeedAuth(false); setPlaced(null); setBusy(""); return; }
    // Back from Google sign-in: continue where the customer left off (they still press "Place order" themselves).
    const back = u.authReturn && u.authReturn.to === "checkout" ? u.authReturn : null;
    const rs = back ? jtakeResume() : null;
    if (back) u.clearAuthReturn();
    if (rs) {
      setF(rs.f);
      setPay(rs.pay);
      setRef(jnewRef());
      setStep(2);
      if (back.error || !u.me) { setNeedAuth(true); setProblem(jgoogleMsg(back.error) || "Please sign in to place your order on the website."); }
      return;
    }
    if (u.me) setF((o) => ({ ...o, name: o.name || u.me.name || "", phone: o.phone || (u.me.phone ? jdispPhone(u.me.phone) : "") }));
  }, [checkoutOpen]);
  if (!checkoutOpen) return null;
  const close = () => setCheckoutOpen(false);
  const set = (k) => (ev) => { const v = ev.target.value; setF((o) => ({ ...o, [k]: v })); setErr((e) => (e[k] ? { ...e, [k]: undefined } : e)); };
  const items = state.cart;
  const lmm = jlmmOk(subtotal);
  const plan = pay.type === "installments" && lmm ? { depositPercent: pay.depositPercent, frequency: pay.frequency, count: Math.min(pay.count, jlmmMax(pay.frequency)) } : null;
  const preview = plan ? jschedule(subtotal, plan) : null;
  const setPlan = (patchObj) => setPay((o) => {
    const n = { ...o, ...patchObj };
    n.count = Math.min(n.count, jlmmMax(n.frequency));
    return n;
  });
  const validate = () => {
    const e2 = {};
    if (f.name.trim().length < 2) e2.name = "Please enter your full name.";
    if (!jphoneOk(f.phone)) e2.phone = "Enter a valid Kenyan phone number, e.g. 0712 345 678.";
    if (f.method === "deliver" && f.town.trim().length < 2) e2.town = "Please enter your town or area for delivery.";
    setErr(e2);
    return !Object.keys(e2).length;
  };
  const next = (ev) => {
    ev.preventDefault();
    if (!validate()) return;
    // Remember the details on this device so the next order is quicker.
    try { localStorage.setItem(JDETAILS, JSON.stringify({ name: f.name.trim(), phone: f.phone.trim(), county: f.county, town: f.town.trim(), method: f.method })); } catch (_e) { /* private mode */ }
    setRef(jnewRef());
    setProblem("");
    setNeedAuth(false);
    setStep(2);
  };
  const unreachable = "We couldn't reach our ordering system. Check your internet connection and try again" + (JHASWA ? ", order on WhatsApp" : "") + ", or call " + JPHONE + ".";
  /**
   * Saves the order on the server.
   *  - "whatsapp": then opens WhatsApp with the order text, addressed to the shop's number.
   *  - "app": needs a signed-in account (asks the customer to sign in first). `signedIn` skips that check
   *    right after signing in, before the new session has reached this component.
   */
  const place = async (channel, signedIn) => {
    if (busy) return;
    if (channel === "app" && !u.me && !signedIn) { setProblem(""); setNeedAuth(true); return; }
    setBusy(channel);
    setProblem("");
    // Open the WhatsApp tab during the tap (pop-up blockers allow that), point it at the order once saved.
    const win = channel === "whatsapp" ? window.open("", "_blank") : null;
    try {
      const r = await jpost("/api/orders", {
        items: items.map((x) => ({ id: x.id, qty: x.qty })),
        customer: { name: f.name.trim(), phone: f.phone.trim() },
        fulfilment: f.method === "deliver" ? "delivery" : "pickup",
        county: f.method === "deliver" ? f.county : undefined,
        town: f.method === "deliver" ? f.town.trim() : undefined,
        notes: f.notes.trim() || undefined,
        channel,
        paymentPlan: plan ? { type: "installments", ...plan } : { type: "full" },
      });
      if (r.ok && r.data && r.data.ref) {
        const done = { ref: r.data.ref, phone: f.phone.trim(), plan: r.data.plan, channel, email: u.me ? u.me.email : null };
        if (channel === "whatsapp") {
          done.waUrl = "https://wa.me/" + (r.data.whatsappTo || JWA) + "?text=" + encodeURIComponent(r.data.whatsappText || msg(r.data.ref, r.data.plan));
          done.opened = false;
          if (win && !win.closed) { try { win.location.href = done.waUrl; done.opened = true; } catch (_e) { /* the button below still works */ } }
        }
        setPlaced(done);
        clear();
        setNeedAuth(false);
        setStep(3);
        return;
      }
      if (win) win.close();
      if (r.status === 401 && channel === "app") { await u.refreshMe(); setNeedAuth(true); return; }
      if (r.status === 400 && r.data && r.data.issues) {
        const e2 = {};
        for (const i of r.data.issues) e2[i.path === "customer.name" ? "name" : i.path === "customer.phone" ? "phone" : i.path] = i.message;
        setErr(e2);
        setNeedAuth(false);
        setStep(1);
        return;
      }
      if (!r.data) { if (channel === "whatsapp") setOffline(true); else setProblem(unreachable); return; }
      setProblem(r.data.error || "We couldn't place your order. Please try again or call " + JPHONE + ".");
    } catch (_e) {
      if (win) win.close();
      if (channel === "whatsapp") setOffline(true);
      else setProblem(unreachable);
    } finally {
      setBusy("");
    }
  };
  const pickupText = "Collection: pickup at your " + JADDR1 + " showroom";
  /** Order text built in the browser: only used if the server can't be reached (the server's template is the normal source). */
  const msg = (theRef, srvPlan) => [
    "Hello " + JBIZ + ", I would like to place this order.",
    "",
    "*Order ref: " + (theRef || ref) + "*",
    "",
    ...items.map((x, i) => i + 1 + ". " + x.name + "\n    " + x.qty + " × " + g(x.price) + " = " + g(x.price * x.qty)),
    "",
    "*Subtotal: " + g(subtotal) + "*",
    f.method === "deliver" ? "Delivery to: " + f.town.trim() + ", " + f.county + " County (please confirm the delivery cost)" : pickupText,
    plan ? "Payment: Lipa Mdogo Mdogo, " + plan.depositPercent + "% deposit then " + plan.count + " " + plan.frequency + " payments" : "Payment: in full, once you confirm the order",
    ...((srvPlan && srvPlan.schedule) || preview || []).map((r) => "  • " + (r.seq === 0 ? "Deposit" : "Payment " + r.seq) + ": " + g(r.amountKes) + " by " + jday(r.dueDate)),
    "",
    "*My details*",
    "Name: " + f.name.trim(),
    "Phone: " + f.phone.trim(),
    f.notes.trim() ? "Notes: " + f.notes.trim() : "",
    "",
    "Please confirm availability and the next steps. Thank you.",
  ].filter((x, i, a) => !(x === "" && a[i - 1] === "")).join("\n").trim();
  const copy = () => {
    const t = msg();
    const ok = () => toast("Order details copied", "info");
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(t).then(ok, () => window.prompt("Copy your order details:", t));
    else window.prompt("Copy your order details:", t);
  };
  const steps = ["Your details", "Send order", "Done"];
  const review = h(F, null,
    h("ul", { className: "jx-rev-l" }, items.map((x) => h("li", { key: x.id }, h("span", null, x.name, h("small", null, " × ", x.qty)), h("b", null, g(x.price * x.qty))))),
    h("div", { className: "jx-tot" }, h("span", null, "Subtotal"), h("b", null, g(subtotal))),
    h("div", { className: "jx-rev-row" }, h("span", null, f.method === "deliver" ? "Delivery" : "Pickup"), h("span", null, f.method === "deliver" ? f.town.trim() + ", " + f.county + " · cost confirmed with you" : JADDR1 + " showroom · free")),
    h("div", { className: "jx-rev-row" }, h("span", null, "Contact"), h("span", null, f.name.trim(), " · ", f.phone.trim())),
    h("div", { className: "jx-rev-row" }, h("span", null, "Payment"), h("span", null, plan && preview
      ? "Lipa Mdogo Mdogo · " + g(preview[0].seq === 0 ? preview[0].amountKes : 0) + " deposit, then " + plan.count + " " + plan.frequency + " payment" + (plan.count > 1 ? "s" : "") + " from " + g(preview[preview.length - 1].seq === 0 ? 0 : Math.min(...preview.filter((r) => r.seq > 0).map((r) => r.amountKes)))
      : "Pay in full after we confirm")));
  let body, foot;
  if (step === 3 && placed && placed.channel === "whatsapp") {
    body = h("div", { className: "jx-done" },
      h("span", { className: "jx-done-i" }, h(Ie, { "aria-hidden": true })),
      h("h3", null, placed.opened ? "Last step: press Send in WhatsApp" : "Last step: send your order on WhatsApp"),
      h("p", { className: "jx-done-ref" }, "Order number ", h("b", null, placed.ref)),
      h("p", null, "Your order is saved. ", placed.opened ? "WhatsApp has opened with your order addressed to " : "Tap the button below to open WhatsApp with your order addressed to ", h("b", null, JWAPHONE), ". Press Send and we'll reply to confirm availability, delivery cost and payment. You pay only after we confirm."),
      h("a", { className: "jx-btn jx-btn-wa jx-btn-lg", href: placed.waUrl, target: "_blank", rel: "noopener noreferrer" }, h(Ie, { "aria-hidden": true }), placed.opened ? "Open WhatsApp again" : "Open WhatsApp"),
      placed.plan && h(JSchedule, { rows: placed.plan.schedule, note: "Your Lipa Mdogo Mdogo plan. We release the machine once it is fully paid." }),
      h("p", { className: "jx-note" }, "Can't use WhatsApp? Call ", h("a", { href: JTEL }, JPHONE), " and quote your order number."));
    foot = h(F, null,
      h("button", { type: "button", className: "jx-btn jx-btn-link", onClick: () => { close(); u.setAccount("track", { ref: placed.ref, phone: placed.phone }); } }, "Track this order"),
      h("button", { type: "button", className: "jx-btn jx-btn-a jx-btn-lg", onClick: close }, "Continue shopping"));
  } else if (step === 3 && placed) {
    body = h("div", { className: "jx-done" },
      h("span", { className: "jx-done-i" }, h(P, { "aria-hidden": true })),
      h("h3", null, "Thank you! Your order is placed"),
      h("p", { className: "jx-done-ref" }, "Order number ", h("b", null, placed.ref)),
      h("p", null, "Our team has your order. We'll call you on ", h("b", null, placed.phone), " to confirm availability, delivery cost and payment. You pay only after we confirm."),
      placed.plan && h(JSchedule, { rows: placed.plan.schedule, note: "Your Lipa Mdogo Mdogo plan. We release the machine once it is fully paid." }),
      h("p", { className: "jx-note" }, "Follow your order any time in My account", placed.email ? h(F, null, " (", placed.email, ")") : null, ". Questions? Call ", h("a", { href: JTEL }, JPHONE), "."));
    foot = h(F, null,
      h("button", { type: "button", className: "jx-btn jx-btn-link", onClick: () => { close(); u.setAccount("home"); } }, "View my orders"),
      h("button", { type: "button", className: "jx-btn jx-btn-a jx-btn-lg", onClick: close }, "Continue shopping"));
  } else if (items.length === 0 && step < 3) {
    body = h("div", { className: "jx-empty is-sm" }, h(Qe, { "aria-hidden": true }), h("h3", null, "Your cart is empty"), h("p", null, "Add products before checking out."));
    foot = h("button", { type: "button", className: "jx-btn jx-btn-a", onClick: () => { close(); setTimeout(() => jgo("shop"), 0); } }, "Start shopping");
  } else if (step === 1) {
    body = h("form", { id: "jx-co-form", className: "jx-form", onSubmit: next, noValidate: true },
      h(JField, { label: "Full name *", error: err.name }, h("input", { value: f.name, onChange: set("name"), autoComplete: "name", placeholder: "e.g. Jane Wanjiku", "aria-invalid": !!err.name })),
      h(JField, { label: "Phone number *", error: err.phone, hint: "We call this number to confirm your order." }, h("input", { type: "tel", inputMode: "tel", value: f.phone, onChange: set("phone"), autoComplete: "tel", placeholder: "0712 345 678", "aria-invalid": !!err.phone })),
      h("fieldset", { className: "jx-field is-full jx-radios" },
        h("legend", { className: "jx-field-l" }, "How do you want to receive your order?"),
        h("label", { className: "jx-radio" + (f.method === "deliver" ? " is-on" : "") }, h("input", { type: "radio", name: "method", value: "deliver", checked: f.method === "deliver", onChange: set("method") }), h(G, { "aria-hidden": true }), h("span", null, h("b", null, "Deliver to me"), h("small", null, "Delivery cost confirmed before you pay"))),
        h("label", { className: "jx-radio" + (f.method === "pickup" ? " is-on" : "") }, h("input", { type: "radio", name: "method", value: "pickup", checked: f.method === "pickup", onChange: set("method") }), h(U, { "aria-hidden": true }), h("span", null, h("b", null, "Pick up in ", JADDR1), h("small", null, "Free · our showroom in ", JADDR1, ", ", JCITY)))),
      f.method === "deliver" && h(F, null,
        h(JField, { label: "County *", error: err.county }, h("select", { value: f.county, onChange: set("county") }, JCOUNTIES.map((c) => h("option", { key: c, value: c }, c)))),
        h(JField, { label: "Town / area *", error: err.town }, h("input", { value: f.town, onChange: set("town"), autoComplete: "address-level2", placeholder: "e.g. Mlolongo", "aria-invalid": !!err.town }))),
      h("fieldset", { className: "jx-field is-full jx-radios" },
        h("legend", { className: "jx-field-l" }, "How would you like to pay?"),
        h("label", { className: "jx-radio" + (!plan ? " is-on" : "") }, h("input", { type: "radio", name: "pay", checked: !plan, onChange: () => setPlan({ type: "full" }) }), h(P, { "aria-hidden": true }), h("span", null, h("b", null, "Pay in full"), h("small", null, g(subtotal), " after we confirm your order"))),
        h("label", { className: "jx-radio" + (plan ? " is-on" : "") + (!lmm ? " is-off" : "") }, h("input", { type: "radio", name: "pay", checked: !!plan, disabled: !lmm, onChange: () => setPlan({ type: "installments" }) }), h(T, { "aria-hidden": true }), h("span", null, h("b", null, "Lipa Mdogo Mdogo"), h("small", null, lmm ? "Deposit now, the rest in small payments" : JINST.enabled ? "Available on orders from " + g(JINST.minOrderKes) : "Not available right now")))),
      plan && h("div", { className: "jx-lmm is-full" },
        h("div", { className: "jx-lmm-opts" },
          h(JField, { label: "Deposit" }, h("select", { value: pay.depositPercent, onChange: (ev) => setPlan({ depositPercent: Number(ev.target.value) }) },
            [0, 10, 20, 30, 40, 50, 60, 70, 80, 90].filter((p) => p >= JINST.minDepositPercent).map((p) => h("option", { key: p, value: p }, p + "% · " + g(Math.ceil((subtotal * p) / 100)))))),
          (JINST.allowWeekly && JINST.allowMonthly) && h(JField, { label: "Pay" }, h("div", { className: "jx-seg", role: "group", "aria-label": "Payment frequency" },
            ["weekly", "monthly"].map((fq) => h("button", { type: "button", key: fq, className: pay.frequency === fq ? "is-on" : "", "aria-pressed": pay.frequency === fq, onClick: () => setPlan({ frequency: fq }) }, fq === "weekly" ? "Weekly" : "Monthly")))),
          h(JField, { label: "Number of payments" }, h("select", { value: Math.min(pay.count, jlmmMax(pay.frequency)), onChange: (ev) => setPlan({ count: Number(ev.target.value) }) },
            Array.from({ length: jlmmMax(pay.frequency) }, (_x, i) => i + 1).map((n) => h("option", { key: n, value: n }, n + " " + (pay.frequency === "weekly" ? "week" : "month") + (n > 1 ? "s" : "")))))),
        h(JSchedule, { rows: preview, compact: true }),
        h("p", { className: "jx-note" }, h(Se, { "aria-hidden": true }), JINST.terms)),
      h(JField, { label: "Notes (optional)", full: true, hint: "e.g. preferred delivery day, landmark, questions" }, h("textarea", { value: f.notes, onChange: set("notes"), rows: 2, maxLength: 500 })));
    foot = h(F, null,
      h("button", { type: "button", className: "jx-btn jx-btn-link", onClick: close }, "Cancel"),
      h("button", { type: "submit", form: "jx-co-form", className: "jx-btn jx-btn-p jx-btn-lg" }, "Continue", h(ue, { "aria-hidden": true })));
  } else if (step === 2 && needAuth) {
    body = h("div", { className: "jx-review" },
      h("div", { className: "jx-info" }, h(Se, { "aria-hidden": true }), h("p", null, "To order on the website, sign in or create a free account with your email. You can then follow this order in ", h("b", null, "My account"), ". Your cart and details are kept.")),
      problem && h("p", { className: "jx-co-err", role: "alert" }, problem),
      h(JAuth, { name: f.name.trim(), labels: { in: "Sign in and place order", up: "Create account and place order" }, onDone: () => place("app", true), returnTo: "checkout", beforeGoogle: () => jsaveResume(f, pay) }));
    foot = h(F, null,
      h("button", { type: "button", className: "jx-btn jx-btn-link", onClick: () => { setNeedAuth(false); setProblem(""); } }, h(he, { "aria-hidden": true }), "Back"),
      JHASWA && h("button", { type: "button", className: "jx-btn jx-btn-link jx-wa-alt", disabled: !!busy, onClick: () => place("whatsapp") }, h(Ie, { "aria-hidden": true }), busy === "whatsapp" ? "Opening WhatsApp…" : "Use WhatsApp instead (no account)"));
  } else if (step === 2 && !offline) {
    body = h("div", { className: "jx-review" },
      review,
      problem && h("p", { className: "jx-co-err", role: "alert" }, problem),
      h("h3", { className: "jx-ways-h" }, "How would you like to send your order?"),
      h("div", { className: "jx-ways" },
        JHASWA && h("div", { className: "jx-way is-wa" },
          h("div", { className: "jx-way-h" }, h(Ie, { "aria-hidden": true }), h("b", null, "Order on WhatsApp")),
          h("span", { className: "jx-way-tag" }, "No account needed"),
          h("p", null, "We save your order, then WhatsApp opens with everything filled in for ", h("b", null, JWAPHONE), ". Just press Send."),
          h("button", { type: "button", className: "jx-btn jx-btn-wa jx-btn-lg jx-btn-full", disabled: !!busy, onClick: () => place("whatsapp") }, h(Ie, { "aria-hidden": true }), busy === "whatsapp" ? "Opening WhatsApp…" : "Continue to WhatsApp")),
        h("div", { className: "jx-way" },
          h("div", { className: "jx-way-h" }, h(V, { "aria-hidden": true }), h("b", null, "Order on the website")),
          h("span", { className: "jx-way-tag" }, u.me ? "Signed in" : "Email account"),
          u.me
            ? h("p", null, "Signed in as ", h("b", null, u.me.email), ". Follow this order any time in My account.")
            : h("p", null, "Sign in or create a free account with your email, then follow your order any time in My account."),
          h("button", { type: "button", className: "jx-btn jx-btn-a jx-btn-lg jx-btn-full", disabled: !!busy, onClick: () => place("app") }, busy === "app" ? "Placing order…" : u.me ? "Place order" : "Sign in and place order"))),
      h("p", { className: "jx-note" }, h(Se, { "aria-hidden": true }), h("span", null, "Either way, we call you on ", h("b", null, f.phone.trim()), " to confirm availability, delivery cost and payment. You pay only after we confirm.")));
    foot = h("button", { type: "button", className: "jx-btn jx-btn-link", onClick: () => { setStep(1); setProblem(""); } }, h(he, { "aria-hidden": true }), "Edit details");
  } else if (step === 2) {
    body = h("div", { className: "jx-review" },
      review,
      h("p", { className: "jx-co-err", role: "alert" }, "We couldn't reach our ordering system. You can still send this order ", JHASWA ? "on WhatsApp or " : "", "by phone:"),
      h("div", { className: "jx-info" }, h(Se, { "aria-hidden": true }), (JHASWA ? h("p", null, "Tapping ", h("b", null, "Send order on WhatsApp"), " opens WhatsApp with your order filled in for ", JWAPHONE, ". Press Send there. We'll confirm availability, delivery cost and payment before you pay anything.") : h("p", null, "Call us on ", h("b", null, JPHONE), " to place this order and quote reference ", h("b", null, ref), ". We'll confirm availability, delivery cost and payment before you pay anything."))));
    foot = h(F, null,
      h("button", { type: "button", className: "jx-btn jx-btn-link", onClick: () => { setOffline(false); setStep(1); } }, h(he, { "aria-hidden": true }), "Edit details"),
      JHASWA
        ? h("a", { className: "jx-btn jx-btn-wa jx-btn-lg", href: jwa(msg()), target: "_blank", rel: "noopener noreferrer", onClick: () => setTimeout(() => setStep(4), 300) }, h(Ie, { "aria-hidden": true }), "Send order on WhatsApp")
        : h("span", { className: "jx-co-acts" },
            h("button", { type: "button", className: "jx-btn jx-btn-ol jx-btn-lg", onClick: copy }, "Copy order details"),
            h("a", { className: "jx-btn jx-btn-p jx-btn-lg", href: JTEL, onClick: () => setTimeout(() => setStep(4), 300) }, h(z, { "aria-hidden": true }), "Call to place order")));
  } else {
    body = h("div", { className: "jx-done" },
      h("span", { className: "jx-done-i" }, h(P, { "aria-hidden": true })),
      h("h3", null, JHASWA ? "Almost done: send the message in WhatsApp" : "Almost done: call us to place your order"),
      JHASWA ? h("p", null, "Your order ", h("b", null, ref), " is ready in WhatsApp. Once you press Send, we'll reply to confirm availability, delivery and payment.") : h("p", null, "Call ", h("a", { href: JTEL }, JPHONE), " and quote order reference ", h("b", null, ref), ". We'll confirm availability, delivery and payment with you."),
      JHASWA ? h("p", { className: "jx-note" }, "WhatsApp didn't open? ", h("a", { href: jwa(msg()), target: "_blank", rel: "noopener noreferrer" }, "Open it again"), " or call ", h("a", { href: JTEL }, JPHONE), ".") : h("p", { className: "jx-note" }, "Need your order details during the call? ", h("button", { type: "button", className: "jx-linkbtn", onClick: copy }, "Copy them"), "."));
    foot = h(F, null,
      h("button", { type: "button", className: "jx-btn jx-btn-link", onClick: close }, "Keep my cart"),
      h("button", { type: "button", className: "jx-btn jx-btn-a jx-btn-lg", onClick: () => { clear(); close(); } }, JHASWA ? "I've sent it, clear cart" : "Done, clear cart"));
  }
  const stepNo = Math.min(step, 3);
  return h("div", { className: "jx-overlay is-center", onClick: close },
    h("div", { className: "jx-modal jx-co", role: "dialog", "aria-modal": "true", "aria-label": "Checkout", onClick: (ev) => ev.stopPropagation() },
      h("div", { className: "jx-co-h" },
        h("h2", null, "Checkout"),
        h("button", { type: "button", className: "jx-x", "aria-label": "Close checkout", onClick: close }, h(S, null))),
      h("ol", { className: "jx-co-steps" }, steps.map((t, i) => h("li", { key: t, className: stepNo === i + 1 ? "is-on" : stepNo > i + 1 ? "is-done" : "" }, h("span", null, stepNo > i + 1 ? "✓" : i + 1), t))),
      h("div", { className: "jx-co-b" }, body),
      h("div", { className: "jx-co-f" }, foot)));
}

/* ---------- Lipa Mdogo Mdogo schedule ---------- */
function JSchedule({ rows, note, compact }) {
  if (!rows || !rows.length) return null;
  return h("div", { className: "jx-sched" + (compact ? " is-compact" : "") },
    h("ol", null, rows.map((r) => h("li", { key: r.seq }, h("span", null, r.seq === 0 ? "Deposit" : "Payment " + r.seq), h("span", { className: "jx-sched-d" }, r.seq === 0 ? "now" : jday(r.dueDate)), h("b", null, g(r.amountKes))))),
    note && h("p", { className: "jx-note" }, note));
}

/* ---------- Call-back request (quick view) ---------- */
function JCallback({ p }) {
  const u = jui();
  const [open, setOpen] = l.useState(false);
  const [name, setName] = l.useState("");
  const [phone, setPhone] = l.useState("");
  const [busy, setBusy] = l.useState(false);
  const [done, setDone] = l.useState(false);
  const [error, setError] = l.useState("");
  l.useEffect(() => { setOpen(false); setDone(false); setError(""); }, [p.id]);
  if (!JAPI) return null;
  if (done) return h("p", { className: "jx-cb-ok" }, h(P, { "aria-hidden": true }), "Thanks! We'll call you soon about this product.");
  if (!open)
    return h("button", { type: "button", className: "jx-linkbtn jx-cb-open", onClick: () => setOpen(true) }, h(z, { "aria-hidden": true }), "Request a call back about this product");
  const send = async (ev) => {
    ev.preventDefault();
    if (!jtoE164(phone)) return setError("Enter a valid Kenyan phone number, e.g. 0712 345 678.");
    setBusy(true);
    setError("");
    try {
      const r = await jpost("/api/inquiries", { productId: p.id, name: name.trim() || undefined, phone });
      if (r.ok) setDone(true);
      else setError((r.data && r.data.error) || "Something went wrong. Please call us on " + JPHONE + ".");
    } catch (_e) {
      setError("Something went wrong. Please call us on " + JPHONE + ".");
    } finally {
      setBusy(false);
    }
  };
  return h("form", { className: "jx-cb", onSubmit: send, noValidate: true },
    h("p", { className: "jx-cb-t" }, "Leave your number and we'll call you back."),
    h("div", { className: "jx-cb-f" },
      h("input", { value: name, onChange: (ev) => setName(ev.target.value), placeholder: "Your name (optional)", autoComplete: "name", "aria-label": "Your name" }),
      h("input", { type: "tel", inputMode: "tel", value: phone, onChange: (ev) => setPhone(ev.target.value), placeholder: "Phone, e.g. 0712 345 678", autoComplete: "tel", "aria-label": "Phone number", required: true }),
      h("button", { className: "jx-btn jx-btn-p", disabled: busy }, busy ? "Sending…" : "Call me back")),
    error && h("p", { className: "jx-field-e", role: "alert" }, error));
}

/* ---------- Account: email sign-in, my orders, track an order ---------- */
function JOrderCard({ o }) {
  return h("li", { className: "jx-ocard" },
    h("div", { className: "jx-ocard-h" }, h("b", null, o.ref), h("span", { className: "jx-ost is-" + o.status }, o.statusLabel)),
    h("p", { className: "jx-ocard-d" }, new Date(o.createdAt).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" }), " · ", o.channel === "whatsapp" ? "Ordered on WhatsApp" : "Ordered on the website", " · ", o.fulfilment === "pickup" ? "Pickup" : "Delivery"),
    h("p", { className: "jx-ocard-d" }, o.items.map((i) => i.qty + "× " + i.name).join(", ")),
    h("div", { className: "jx-rev-row" }, h("span", null, "Total"), h("b", null, g(o.totalKes), o.fulfilment === "delivery" && o.deliveryFeeKes === null ? " + delivery" : "")),
    o.plan && h("div", { className: "jx-plan-prog" },
      h("div", { className: "jx-rev-row" }, h("span", null, "Lipa Mdogo Mdogo"), h("b", null, g(o.plan.paidKes), " paid of ", g(o.totalKes))),
      h("div", { className: "jx-prog", role: "progressbar", "aria-valuemin": 0, "aria-valuemax": o.totalKes, "aria-valuenow": o.plan.paidKes }, h("span", { style: { width: Math.min(100, (o.plan.paidKes / Math.max(1, o.totalKes)) * 100) + "%" } })),
      o.plan.next && h("p", { className: "jx-note" }, "Next payment: ", h("b", null, g(o.plan.next.amountKes)), " by ", jday(o.plan.next.dueDate), ". Call ", h("a", { href: JTEL }, JPHONE), " for payment details.")),
    o.status === "new" && h("p", { className: "jx-note" }, "We'll call you to confirm availability, delivery cost and payment."));
}

/** Signed-in customers: send a request (quote, question, call back) and see the ones already sent. */
function JRequests() {
  const u = jui();
  const [list, setList] = l.useState(null);
  const [text, setText] = l.useState("");
  const [phone, setPhone] = l.useState(() => (u.me && u.me.phone ? jdispPhone(u.me.phone) : jloadDetails().phone));
  const [busy, setBusy] = l.useState(false);
  const [error, setError] = l.useState("");
  const [sent, setSent] = l.useState(false);
  const load = () => fetch("/api/me/requests", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : [])).then(setList, () => setList([]));
  l.useEffect(() => { load(); }, [u.me && u.me.id]);
  l.useEffect(() => { if (u.me && u.me.phone) setPhone((v) => v || jdispPhone(u.me.phone)); }, [u.me && u.me.phone]);
  const send = async (ev) => {
    ev.preventDefault();
    if (busy) return;
    if (text.trim().length < 5) return setError("Tell us what you need in a few words.");
    if (!jtoE164(phone)) return setError("Enter a valid Kenyan phone number we can call, e.g. 0712 345 678.");
    setBusy(true);
    setError("");
    try {
      const r = await jpost("/api/inquiries", { message: text.trim(), phone: phone.trim() });
      if (r.ok) { setText(""); setSent(true); load(); }
      else setError(r.status === 429 ? "You've sent several requests just now. Please wait a few minutes, or call " + JPHONE + "." : (r.data && r.data.error) || "We couldn't send your request. Please try again or call " + JPHONE + ".");
    } catch (_e) {
      setError("We couldn't reach the shop. Check your internet connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  return h(F, null,
    h("h3", { className: "jx-acc-h" }, "Send us a request"),
    h("p", { className: "jx-note" }, "Ask for a price quote, a machine you can't find, delivery to your area or anything else. We'll call you back."),
    sent && h("p", { className: "jx-cb-ok", role: "status" }, h(P, { "aria-hidden": true }), "Request sent. We'll call you soon."),
    error && h("p", { className: "jx-co-err", role: "alert" }, error),
    h("form", { className: "jx-form jx-acc-f", onSubmit: send, noValidate: true },
      h(JField, { label: "Your request", full: true },
        h("textarea", { value: text, onChange: (ev) => { setText(ev.target.value); setSent(false); }, rows: 3, maxLength: 1000, placeholder: "e.g. Price of a 10HP posho mill delivered to Machakos" })),
      h(JField, { label: "Phone number we can call", full: true },
        h("input", { type: "tel", inputMode: "tel", value: phone, onChange: (ev) => setPhone(ev.target.value), autoComplete: "tel", placeholder: "0712 345 678" })),
      h("button", { className: "jx-btn jx-btn-p jx-btn-lg is-full", disabled: busy }, busy ? "Sending…" : "Send request")),
    list && list.length > 0 && h(F, null,
      h("h3", { className: "jx-acc-h" }, "My requests"),
      h("ul", { className: "jx-olist" }, list.map((r) => h("li", { key: r.id, className: "jx-ocard" },
        h("div", { className: "jx-ocard-h" },
          h("span", { className: "jx-ocard-d" }, new Date(r.createdAt).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" })),
          h("span", { className: "jx-ost " + (r.handled ? "is-paid" : "is-new") }, r.handled ? "Handled" : "We'll call you")),
        r.productName && h("p", { className: "jx-ocard-d" }, "About: ", r.productName),
        r.message && h("p", { className: "jx-req-m" }, r.message))))));
}

function JAccount() {
  const u = jui();
  const view = u.account;
  const [tab, setTab] = l.useState("account");
  const [busy, setBusy] = l.useState(false);
  const [error, setError] = l.useState("");
  const [orders, setOrders] = l.useState(null);
  const [tref, setTref] = l.useState("");
  const [tphone, setTphone] = l.useState("");
  const [found, setFound] = l.useState(null);
  const [notice, setNotice] = l.useState("");
  l.useEffect(() => { if (u.me) setNotice(""); }, [u.me && u.me.id]);
  l.useEffect(() => {
    if (!view) return;
    setError("");
    setFound(null);
    if (view === "track") {
      setTab("track");
      if (u.accountArgs) { setTref(u.accountArgs.ref || ""); setTphone(u.accountArgs.phone || ""); }
    } else setTab("account");
    if (u.accountArgs && u.accountArgs.authError) setError(jgoogleMsg(u.accountArgs.authError));
    setNotice((u.accountArgs && u.accountArgs.notice) || "");
  }, [view]);
  l.useEffect(() => {
    if (!view || !u.me) return;
    setOrders(null);
    fetch("/api/me/orders", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : [])).then(setOrders, () => setOrders([]));
  }, [view, u.me && u.me.id]);
  if (!view) return null;
  const close = () => u.setAccount(null);
  const run = async (fn) => {
    setBusy(true);
    setError("");
    try { await fn(); } catch (_e) { setError("Something went wrong. Please try again or call " + JPHONE + "."); } finally { setBusy(false); }
  };
  const track = (ev) => {
    ev.preventDefault();
    if (!tref.trim() || !jphoneOk(tphone)) return setError("Enter your order number and the phone number you ordered with.");
    run(async () => {
      const r = await fetch("/api/orders/lookup?ref=" + encodeURIComponent(tref.trim()) + "&phone=" + encodeURIComponent(tphone.trim()), { credentials: "same-origin" });
      const d = await r.json().catch(() => null);
      if (r.ok && d) setFound(d);
      else { setFound(null); setError((d && d.error) || "No order found."); }
    });
  };
  const trackForm = h(F, null,
    h("form", { className: "jx-form jx-acc-f", onSubmit: track, noValidate: true },
      h("p", { className: "jx-note is-full" }, "No account? Use the order number you received and the phone number you ordered with."),
      h(JField, { label: "Order number" }, h("input", { value: tref, onChange: (ev) => setTref(ev.target.value.toUpperCase()), placeholder: "JUH-261202-AB12", autoCapitalize: "characters", spellCheck: false })),
      h(JField, { label: "Phone used for the order" }, h("input", { type: "tel", inputMode: "tel", value: tphone, onChange: (ev) => setTphone(ev.target.value), placeholder: "0712 345 678" })),
      h("button", { className: "jx-btn jx-btn-p jx-btn-lg is-full", disabled: busy }, busy ? "Looking up…" : "Track order")),
    found && h("ul", { className: "jx-olist" }, h(JOrderCard, { o: found })));
  let body;
  if (!JAPI) {
    body = h("div", { className: "jx-empty is-sm" }, h(xs, { "aria-hidden": true }), h("h3", null, "Accounts are not available right now"), h("p", null, "To check an order, call us on ", h("a", { href: JTEL }, JPHONE), "."));
  } else if (u.me) {
    const me = u.me;
    body = h(F, null,
      h("div", { className: "jx-acc-me" }, h("span", null, "Signed in as ", h("b", null, me.name), h("br", null), h("small", null, me.email)),
        h("button", { type: "button", className: "jx-linkbtn", disabled: busy, onClick: () => run(async () => { await jpost("/api/auth/sign-out", {}); u.setMe(null); setOrders(null); }) }, "Sign out")),
      h(JPhone, { me, key: me.id }),
      (me.role === "admin" || me.role === "staff") && h("div", { className: "jx-info jx-staff" },
        h("p", null, "You are signed in as ", h("b", null, me.role === "admin" ? "an admin" : "staff"), ". Manage orders, products and requests in the admin panel."),
        h("a", { href: "/admin/", className: "jx-btn jx-btn-p" }, "Open admin panel")),
      h("h3", { className: "jx-acc-h" }, "My orders"),
      orders === null ? h("p", { className: "jx-note" }, "Loading your orders…") :
      orders.length === 0 ? h("p", { className: "jx-note" }, "No orders yet. Orders you place while signed in appear here.") :
      h("ul", { className: "jx-olist" }, orders.map((o) => h(JOrderCard, { key: o.ref, o }))),
      h(JRequests, null),
      h("details", { className: "jx-acc-more" }, h("summary", null, "Track an order placed without signing in"), trackForm));
  } else {
    body = h(F, null,
      h("div", { className: "jx-tabs", role: "tablist" },
        h("button", { type: "button", role: "tab", "aria-selected": tab === "account", className: tab === "account" ? "is-on" : "", onClick: () => { setTab("account"); setError(""); } }, "My account"),
        h("button", { type: "button", role: "tab", "aria-selected": tab === "track", className: tab === "track" ? "is-on" : "", onClick: () => { setTab("track"); setError(""); } }, "Track an order")),
      tab === "account"
        ? h(JAuth, { intro: "Sign in to see your orders and send us requests, or create a free account to order on the website." })
        : trackForm);
  }
  return h("div", { className: "jx-overlay is-center", onClick: close },
    h("div", { className: "jx-modal jx-acc", role: "dialog", "aria-modal": "true", "aria-label": "Account", onClick: (ev) => ev.stopPropagation() },
      h("div", { className: "jx-co-h" }, h("h2", null, u.me ? "My account" : "Account"), h("button", { type: "button", className: "jx-x", "aria-label": "Close", onClick: close }, h(S, null))),
      h("div", { className: "jx-co-b" },
        notice && h("p", { className: "jx-cb-ok jx-acc-notice", role: "status" }, h(P, { "aria-hidden": true }), notice),
        error && h("p", { className: "jx-co-err", role: "alert" }, error), body)));
}

/* ---------- Floating WhatsApp chat ---------- */
/** The WhatsApp glyph (Simple Icons, CC0), so the button is recognisable at a glance. */
function JWaGlyph(props) {
  return h("svg", { viewBox: "0 0 24 24", width: 28, height: 28, fill: "currentColor", focusable: "false", ...props },
    h("path", { d: "M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" }));
}
function JWaFab() {
  const u = jui();
  const { state, cartOpen, checkoutOpen } = y();
  const [open, setOpen] = l.useState(false);
  const [teaser, setTeaser] = l.useState(false);
  const btn = l.useRef(null);
  // A short invitation, once per visit, after the visitor has had time to look around.
  l.useEffect(() => {
    let seen = false;
    try { seen = sessionStorage.getItem("jx-wa-teaser") === "1"; } catch (_e) { /* private mode */ }
    if (seen) return;
    const t = setTimeout(() => { setTeaser(true); try { sessionStorage.setItem("jx-wa-teaser", "1"); } catch (_e) { /* ignore */ } }, 9000);
    return () => clearTimeout(t);
  }, []);
  l.useEffect(() => {
    if (!open) return;
    const k = (ev) => { if (ev.key === "Escape") { setOpen(false); if (btn.current) btn.current.focus(); } };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open]);
  // Out of the way while the cart, checkout, a product or the account panel is open.
  const busy = !!(u.quick || u.wishOpen || u.account || u.resetToken || cartOpen || checkoutOpen);
  if (!JHASWA || busy) return null;
  const cart = state.cart;
  const hi = "Hello " + JBIZ + ", ";
  const cartTxt = cart.length ? " (" + cart.map((x) => x.qty + "× " + x.name).join(", ") + ")" : "";
  const topics = [
    ["Price & availability", hi + "I'd like to check the price and availability of" + (cart.length ? " these items" + cartTxt + "." : ": ")],
    ["Delivery to my area", hi + "do you deliver to my area? I'm in: "],
    ["Lipa Mdogo Mdogo", hi + "I'd like to buy on Lipa Mdogo Mdogo (deposit, then small payments)" + (cart.length ? " for" + cartTxt : "") + ". How does it work?"],
    ["Help me choose a machine", hi + "I need help choosing the right machine for my farm. This is what I need it for: "],
  ];
  const start = hi + (cart.length ? "I have a question about the items in my cart" + cartTxt + "." : "I have a question.");
  const go = () => { setOpen(false); setTeaser(false); };
  return h("div", { className: "jx-wa" + (open ? " is-open" : "") },
    open && h("div", { className: "jx-wa-card", role: "dialog", "aria-modal": "false", "aria-labelledby": "jx-wa-t", id: "jx-wa-card" },
      h("div", { className: "jx-wa-h" },
        h("span", { className: "jx-wa-av", "aria-hidden": true }, h(JWaGlyph, { width: 22, height: 22 })),
        h("span", { className: "jx-wa-ht" }, h("b", { id: "jx-wa-t" }, JBIZ), h("small", null, "WhatsApp · ", JWAPHONE)),
        h("button", { type: "button", className: "jx-wa-x", "aria-label": "Close WhatsApp chat", onClick: () => { setOpen(false); if (btn.current) btn.current.focus(); } }, h(S, null))),
      h("div", { className: "jx-wa-b" },
        h("p", { className: "jx-wa-msg" }, "Hello! 👋 Welcome to ", JBIZ, ". Ask us about any machine, prices, delivery or Lipa Mdogo Mdogo and we'll reply on WhatsApp."),
        h("p", { className: "jx-wa-l" }, "Choose a topic or start a chat:"),
        h("div", { className: "jx-wa-topics" }, topics.map(([t, m]) => h("a", { key: t, href: jwa(m), target: "_blank", rel: "noopener noreferrer", onClick: go }, t))),
        h("a", { className: "jx-btn jx-btn-wa jx-btn-lg jx-btn-full", href: jwa(start), target: "_blank", rel: "noopener noreferrer", onClick: go }, h(JWaGlyph, { width: 20, height: 20, "aria-hidden": true }), "Start chat"),
        h("p", { className: "jx-wa-f" }, "Opens WhatsApp. Prefer to talk? Call ", h("a", { href: JTEL }, JPHONE), "."))),
    !open && teaser && h("div", { className: "jx-wa-tease", role: "status" },
      h("button", { type: "button", className: "jx-wa-tease-b", onClick: () => { setTeaser(false); setOpen(true); } }, h("b", null, "Need help choosing?"), " Chat with us on WhatsApp"),
      h("button", { type: "button", className: "jx-wa-tease-x", "aria-label": "Dismiss", onClick: () => setTeaser(false) }, h(S, null))),
    h("button", { type: "button", ref: btn, className: "jx-wa-fab", "aria-label": open ? "Close WhatsApp chat" : "Chat with " + JBIZ + " on WhatsApp", "aria-expanded": open, "aria-controls": "jx-wa-card", title: "Chat on WhatsApp", onClick: () => { setTeaser(false); setOpen(!open); } },
      open ? h(S, { "aria-hidden": true }) : h(JWaGlyph, { "aria-hidden": true })));
}

/* ---------- Toasts ---------- */
function JToasts() {
  const { toasts } = y();
  return h("div", { className: "jx-toasts", role: "status", "aria-live": "polite" },
    toasts.map((t) => h("div", { key: t.id, className: "jx-toast is-" + (t.tone || "success") },
      h("span", { className: "jx-toast-i" }, t.tone === "info" ? h(Se, null) : h(P, null)),
      h("p", null, t.message))));
}

/* ---------- Mobile cart bar ---------- */
function JBar() {
  const { cartCount, subtotal, setCartOpen } = y();
  l.useEffect(() => { document.body.classList.toggle("jx-has-bar", cartCount > 0); }, [cartCount]);
  if (!cartCount) return null;
  return h("div", { className: "jx-mbar" },
    h("button", { type: "button", className: "jx-btn jx-btn-a jx-btn-full", onClick: () => setCartOpen(true) },
      h("span", null, h(V, { "aria-hidden": true }), "View cart (", cartCount, ")"), h("b", null, g(subtotal))));
}

/* ---------- UI state provider + root ---------- */
function JProvider({ children }) {
  const store = y();
  const [cat, setCatS] = l.useState("All");
  const [q, setQ] = l.useState("");
  const [sort, setSort] = l.useState("rec");
  const [wishOpen, setWishOpen] = l.useState(false);
  const [quick, setQuickS] = l.useState(null);
  const [ver, setVer] = l.useState(0);
  const [me, setMe] = l.useState(null);
  const [account, setAccountS] = l.useState(null);
  const [accountArgs, setAccountArgs] = l.useState(null);
  /** Whether "Continue with Google" is offered (the server says so in /api/me). */
  const [google, setGoogle] = l.useState(false);
  /** Set once after coming back from Google: { to: "account" | "checkout", error: code | null }. */
  const [authReturn, setAuthReturn] = l.useState(null);
  /** Token from a password reset link (/#reset=<token>), taken out of the address bar straight away. */
  const [resetToken, setResetToken] = l.useState(null);
  const setCat = (c, keepQuery) => { setCatS(c); if (!keepQuery) setQ(""); };
  const search = (s) => { setQ(s); setCatS("All"); if (s) setTimeout(() => jgo("shop"), 0); };
  const setAccount = (v, args) => { setAccountArgs(args || null); setAccountS(v); };
  /** Opening a product puts its shareable address (/p/slug) in the address bar. */
  const setQuick = (p) => {
    setQuickS(p);
    try {
      // Keep the router on "/" (it only knows that route); the product goes in ?p= so the link is shareable.
      if (p && p.slug) history.replaceState(history.state, "", "/?p=" + encodeURIComponent(p.slug));
      else if (!p && /[?&]p=/.test(location.search)) history.replaceState(history.state, "", "/");
      // Tab title follows the open product (and goes back to the shop title when closed).
      if (p) {
        if (!window.__JUHUDI_TITLE) window.__JUHUDI_TITLE = document.title;
        document.title = p.name + " | " + JBIZ;
      } else if (window.__JUHUDI_TITLE) document.title = window.__JUHUDI_TITLE;
    } catch (_e) { /* ignore */ }
  };
  /** Reloads the signed-in customer (or null) and returns it. */
  const refreshMe = async () => {
    try {
      const r = await fetch("/api/me", { credentials: "same-origin" });
      if (!r.ok) return null;
      const d = await r.json();
      const user = d.user || null;
      setGoogle(!!(d.auth && d.auth.google));
      setMe(user);
      return user;
    } catch (_e) { return null; /* offline */ }
  };
  // Live catalogue + settings from the server; the embedded copy stays if the server is unreachable.
  l.useEffect(() => {
    let live = true;
    fetch("/api/catalog", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!live || !d || !Array.isArray(d.products)) return;
        japply(d);
        setVer((v) => v + 1);
        // Category links from the other pages (/?cat=<name>): open the shop on that category.
        const cat = new URLSearchParams(location.search).get("cat");
        if (cat) {
          if (jcats().some((c) => c.name === cat)) { setCatS(cat); setTimeout(() => jgo("shop"), 50); }
          const sp2 = new URLSearchParams(location.search);
          sp2.delete("cat");
          try { history.replaceState(history.state, "", "/" + (sp2.toString() ? "?" + sp2 : "") + location.hash); } catch (_e) { /* ignore */ }
        }
        // Product links (/p/<slug>): the server hands over the slug (it reset the address to "/" for the router).
        const slug = window.__JUHUDI_SLUG || new URLSearchParams(location.search).get("p");
        if (slug) {
          const p = jprod().find((x) => x.slug === slug);
          if (p) setQuick(p);
        }
      })
      .catch(() => {});
    // Password reset link from the shop (/#reset=<token>): keep the token in memory only.
    const rm = /^#reset=([A-Za-z0-9_-]{16,200})$/.exec(location.hash);
    if (rm) {
      setResetToken(rm[1]);
      try { history.replaceState(history.state, "", location.pathname + location.search); } catch (_e) { /* ignore */ }
    }
    // Back from "Continue with Google": Google returns to "/?jx=account|checkout" (plus "&error=<code>" on failure).
    // Tidy the address, then reopen the account panel or the checkout once we know who is signed in.
    const sp = new URLSearchParams(location.search);
    const jx = sp.get("jx");
    if (jx === "account" || jx === "checkout") {
      const error = sp.get("error");
      for (const k of ["jx", "error", "error_description"]) sp.delete(k);
      try { history.replaceState(history.state, "", "/" + (sp.toString() ? "?" + sp : "")); } catch (_e) { /* ignore */ }
      refreshMe().then((user) => {
        if (!live) return;
        if (user) { try { localStorage.setItem("jx-has-account", "1"); } catch (_e) { /* private mode */ } }
        setAuthReturn({ to: jx, error: user ? null : error || "unknown" });
        if (jx === "checkout") store.setCheckoutOpen(true);
        else setAccount("home", { authError: user ? null : error || "unknown" });
      });
    } else refreshMe();
    return () => { live = false; };
  }, []);
  const anyOpen = !!(quick || wishOpen || account || resetToken || store.cartOpen || store.checkoutOpen);
  l.useEffect(() => {
    const k = (ev) => {
      if (ev.key !== "Escape") return;
      if (resetToken) setResetToken(null);
      else if (quick) setQuick(null);
      else if (account) setAccount(null);
      else if (store.checkoutOpen) store.setCheckoutOpen(false);
      else if (store.cartOpen) store.setCartOpen(false);
      else if (wishOpen) setWishOpen(false);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [quick, wishOpen, account, resetToken, store.cartOpen, store.checkoutOpen]);
  l.useEffect(() => {
    document.body.classList.toggle("jx-lock", anyOpen);
  }, [anyOpen]);
  const v = { cat, setCat, q, search, sort, setSort, wishOpen, setWishOpen, quick, setQuick, ver, me, setMe, refreshMe, account, accountArgs, setAccount, google, authReturn, clearAuthReturn: () => setAuthReturn(null), resetToken, setResetToken };
  return h(JUI.Provider, { value: v }, children);
}
function Xs() {
  return h(Z, null,
    h(JProvider, null,
      h("div", { className: "jx-app" },
        h("a", { href: "#main", className: "jx-skip" }, "Skip to content"),
        h(JTop, null),
        h(JHeader, null),
        h("main", { id: "main" },
          h(JHero, null), h(JValues, null), h(JCats, null), h(JShop, null), h(JNew, null), h(JFeatured, null), h(JHow, null), h(JWhy, null), h(JTesti, null), h(JContact, null)),
        h(JFooter, null),
        h(JCart, null), h(JWish, null), h(JQuick, null), h(JCheckout, null), h(JAccount, null), h(JReset, null), h(JToasts, null), h(JBar, null), h(JWaFab, null))));
}
export { Xs as component };
