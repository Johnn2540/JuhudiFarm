/*
 * "Install the app" on phones and tablets: registers the service worker (sw.js) and shows a small install card.
 * Loaded with `defer` on the shop and every information page (pwaHead in src/server/app.ts). Written by hand, not built.
 *
 * When the card shows:
 *  - Android (Chrome, Edge, Samsung Internet…): when the browser says the app can be installed. "Install" opens
 *    the browser's own install window.
 *  - iPhone/iPad: Apple has no install window, so the card explains "Add to Home Screen".
 *  - Never inside the installed app, never once it is installed, never on computers (they have their own button).
 *  - After "Not now" it waits 3 days, then 7, then 30 each time. Ignored (neither button): it may come back after a day.
 *  - Uninstalled later: it may be offered again.
 */
(function () {
  "use strict";

  if ("serviceWorker" in navigator) {
    var register = function () {
      navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(function () { /* the site works without it */ });
    };
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register);
  }

  var KEY = "jx-pwa";
  var DAY = 24 * 60 * 60 * 1000;
  var WAIT_DAYS = [3, 7, 30];
  /** How long "installed" is trusted without the app being opened, when the browser says it can be installed again. */
  var TRUST_INSTALLED = 30 * DAY;
  var FIRST_LOOK = 6000; // let people see the page first

  /** { installed: time, no: times declined, next: don't ask before } or null when the browser can't remember. */
  function load() {
    try {
      localStorage.setItem(KEY + "-t", "1");
      localStorage.removeItem(KEY + "-t");
    } catch (_e) { return null; }
    try {
      var s = JSON.parse(localStorage.getItem(KEY) || "{}");
      return s && typeof s === "object" ? s : {};
    } catch (_e) { return {}; }
  }
  function save(change) {
    var s = load();
    if (!s) return;
    for (var k in change) s[k] = change[k];
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (_e) { /* storage full */ }
  }
  function markInstalled() { save({ installed: Date.now(), no: 0, next: 0 }); }
  function declined() {
    var s = load() || {};
    var n = Number(s.no) || 0;
    save({ no: n + 1, next: Date.now() + WAIT_DAYS[Math.min(n, WAIT_DAYS.length - 1)] * DAY });
  }

  var media = function (q) { return !!window.matchMedia && window.matchMedia(q).matches; };
  var inApp = navigator.standalone === true || media("(display-mode: standalone)") || media("(display-mode: fullscreen)") || media("(display-mode: minimal-ui)");
  if (inApp) { markInstalled(); return; }
  if (!media("(pointer: coarse)")) return; // computers: leave the browser's own install button alone

  var ua = navigator.userAgent;
  var ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  // Browsers inside other apps (Facebook, Instagram, TikTok…) can't add to the Home Screen.
  var iosCanAdd = ios && /Version\/[\d.]+.*Safari\/|CriOS\/|FxiOS\/|EdgiOS\//.test(ua) && !/FBAN|FBAV|Instagram|musical_ly|TikTok|Line\//i.test(ua);

  var card = null;
  var timer = null;
  var installEvent = null;
  var shown = false;

  window.addEventListener("appinstalled", function () {
    markInstalled();
    installEvent = null;
    hide();
  });

  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault(); // no second banner from the browser: our card decides when to ask
    installEvent = e;
    isInstalled().then(function (yes) { if (!yes) schedule(); });
  });

  if (iosCanAdd) {
    var s0 = load();
    if (s0 && !s0.installed) schedule();
  }

  /** The browser says the app can be installed. Is it really missing from this phone? */
  function isInstalled() {
    var s = load() || {};
    var ask = navigator.getInstalledRelatedApps ? navigator.getInstalledRelatedApps().catch(function () { return []; }) : Promise.resolve([]);
    return ask.then(function (apps) {
      if (apps && apps.length) { markInstalled(); return true; }
      if (s.installed && Date.now() - s.installed < TRUST_INSTALLED) return true;
      if (s.installed) save({ installed: 0 });
      return false;
    });
  }

  function schedule() {
    if (shown || timer) return;
    var s = load();
    if (!s || Number(s.next) > Date.now()) return;
    timer = setTimeout(function tryShow() {
      // Never interrupt: wait while a product, the cart, checkout or the WhatsApp chat is open, or someone is typing.
      if (busy()) { timer = setTimeout(tryShow, 1500); return; }
      timer = null;
      var now = load(); // another tab may have answered meanwhile
      if (!now || Number(now.next) > Date.now() || (ios ? now.installed : !installEvent)) return;
      show();
    }, FIRST_LOOK);
  }

  function busy() {
    var a = document.activeElement;
    return document.hidden || document.body.classList.contains("jx-lock") || !!document.querySelector(".jx-wa.is-open") || !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
  }

  var CSS =
    ".jx-pwa{position:fixed;z-index:940;left:12px;right:12px;bottom:max(12px,env(safe-area-inset-bottom));max-width:440px;margin:0 auto;background:#fff;color:#1f2130;border:1px solid #e6e7ec;border-radius:12px;box-shadow:0 10px 30px rgba(16,24,40,.2);padding:14px;font-size:14px;line-height:1.4;animation:jxPwaUp .25s ease}" +
    "@keyframes jxPwaUp{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}" +
    "body.jx-has-bar .jx-pwa{bottom:calc(80px + env(safe-area-inset-bottom))}" +
    ".jx-pwa-m{display:flex;gap:12px;align-items:center}" +
    ".jx-pwa-m img{width:52px;height:52px;flex:none;border-radius:12px;border:1px solid #e6e7ec}" +
    ".jx-pwa b{display:block;font-size:15px;font-weight:700}" +
    ".jx-pwa p{margin:2px 0 0;color:#5d6170}" +
    ".jx-pwa p svg{display:inline-block;width:17px;height:17px;vertical-align:-3px;color:#1f2263}" +
    ".jx-pwa p strong{color:#1f2130;font-weight:600}" +
    ".jx-pwa-a{display:flex;gap:8px;margin-top:12px}" +
    ".jx-pwa-a .jx-btn{flex:1;min-height:44px;cursor:pointer}" +
    ".jx-pwa-no{background:#fff;border-color:#e6e7ec;color:#1f2130}" +
    ".jx-pwa :focus-visible{outline:3px solid #1f2263;outline-offset:2px}" +
    // The WhatsApp button moves above the card instead of being covered.
    "html.jx-pwa-on .jx-wa:not(.is-open){bottom:calc(var(--jx-pwa-h) + 24px + env(safe-area-inset-bottom))}" +
    "html.jx-pwa-on body.jx-has-bar .jx-wa:not(.is-open){bottom:calc(var(--jx-pwa-h) + 92px + env(safe-area-inset-bottom))}" +
    "html.jx-pwa-on .jx-wa-tease{display:none}" +
    "body:has(.jx-wa.is-open) .jx-pwa,body:has(input:focus,textarea:focus,select:focus) .jx-pwa{display:none}" +
    "@media(min-width:768px){.jx-pwa,body.jx-has-bar .jx-pwa{left:24px;right:auto;bottom:24px;width:400px}html.jx-pwa-on .jx-wa:not(.is-open),html.jx-pwa-on body.jx-has-bar .jx-wa:not(.is-open){bottom:24px}}" +
    "@media(prefers-reduced-motion:reduce){.jx-pwa{animation:none}}" +
    "@media print{.jx-pwa{display:none}}";

  var SHARE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3"/><path d="m8 7 4-4 4 4"/><path d="M8 11H6a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-2"/></svg>';

  function show() {
    shown = true;
    save({ next: Date.now() + DAY });
    if (!document.getElementById("jx-pwa-css")) {
      var st = document.createElement("style");
      st.id = "jx-pwa-css";
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    card = document.createElement("section");
    card.className = "jx-pwa";
    card.setAttribute("aria-label", "Install the app");
    card.innerHTML =
      '<div class="jx-pwa-m"><img src="/icons/icon-192.png" alt="" width="52" height="52"><div><b>Install the Juhudi Farm app</b>' +
      (ios
        ? "<p>Tap <strong>Share</strong> " + SHARE + " (on some iPhones tap <strong>•••</strong> first), then <strong>Add to Home Screen</strong>.</p>"
        : "<p>Open the shop straight from your home screen. Free and takes very little space.</p>") +
      '</div></div><div class="jx-pwa-a"><button type="button" class="jx-btn jx-pwa-no">Not now</button><button type="button" class="jx-btn jx-btn-a jx-pwa-yes">' +
      (ios ? "I've added it" : "Install") +
      "</button></div>";
    card.querySelector(".jx-pwa-no").addEventListener("click", function () { declined(); hide(); });
    card.querySelector(".jx-pwa-yes").addEventListener("click", ios ? function () { markInstalled(); hide(); } : install);
    document.body.appendChild(card);
    measure();
    window.addEventListener("resize", measure);
  }

  function measure() {
    if (!card) return;
    if (card.offsetHeight) document.documentElement.style.setProperty("--jx-pwa-h", card.offsetHeight + "px");
    document.documentElement.classList.add("jx-pwa-on");
  }

  function hide() {
    if (!card) return;
    window.removeEventListener("resize", measure);
    card.remove();
    card = null;
    document.documentElement.classList.remove("jx-pwa-on");
    document.documentElement.style.removeProperty("--jx-pwa-h");
  }

  function install() {
    var e = installEvent;
    installEvent = null; // each event can open the install window once
    hide();
    if (!e) return;
    Promise.resolve(e.prompt())
      .then(function () { return e.userChoice; })
      .then(function (choice) { if (choice && choice.outcome === "dismissed") declined(); })
      .catch(function () { /* asked again after a day */ });
    // Accepted: the browser fires "appinstalled" once the app is really on the phone.
  }
})();
