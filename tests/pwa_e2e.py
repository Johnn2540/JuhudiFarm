"""
Browser test of the phone app (PWA): install card, "Not now", installed, offline page, service worker limits.

  1. start a throwaway server:   LOCAL_DB_DIR=.local-db-e2e PORT=8090 BASE_URL=http://127.0.0.1:8090 npm start
  2. run:                        python tests/pwa_e2e.py http://127.0.0.1:8090 [screenshot-dir]

Automated Chrome never offers installation by itself, so "beforeinstallprompt" is simulated; everything else is real.
The page clock is moved forward to test the waiting times.
"""
import re
import sys
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8090"
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
DAY = 86_400_000
ok, bad, logs = [], [], []
IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1"
FACEBOOK = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/500.0]"
OFFER = """(outcome) => { const e = new Event('beforeinstallprompt', {cancelable: true});
  e.prompt = () => { window.__prompted = (window.__prompted || 0) + 1; return Promise.resolve(); };
  e.userChoice = Promise.resolve({outcome}); window.dispatchEvent(e); return e.defaultPrevented; }"""
STATE = "() => JSON.parse(localStorage.getItem('jx-pwa') || '{}')"


def check(name, cond, extra=""):
    (ok if cond else bad).append(name + (f" | {extra}" if extra and not cond else ""))


with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome")

    def phone(ahead=0, state=None, **kw):
        """A phone visit, `ahead` ms in the future, with an earlier visit's saved answers."""
        opts = {"viewport": {"width": 360, "height": 740}, "has_touch": True, "is_mobile": True, "service_workers": "block", **kw}
        ctx = b.new_context(**opts)
        script = f"const d0 = Date.now; Date.now = () => d0() + {ahead};"
        # Short waits in the test; the real card waits 6 s.
        script += "const t0 = window.setTimeout; window.setTimeout = (f, t, ...a) => t0(f, t === 6000 ? 300 : t, ...a);"
        if state:
            import json
            script += f"if (!sessionStorage.getItem('t')) {{ localStorage.setItem('jx-pwa', {json.dumps(json.dumps(state))}); sessionStorage.setItem('t', '1'); }}"
        ctx.add_init_script(script)
        pg = ctx.new_page()
        pg.on("console", lambda m: m.type == "error" and logs.append(m.text[:200]))
        # React #418 on "/" in a new year: the footer's "© <year>" is older than the clock until the shop is rebuilt.
        # The check with the clock set to the build year (below) proves the app tags don't upset React.
        pg.on("pageerror", lambda e: "#418" not in str(e) and logs.append("pageerror: " + str(e)[:200]))
        return ctx, pg

    def go(pg, path="/"):
        pg.goto(BASE + path, wait_until="networkidle")

    card = ".jx-pwa"

    def offered(pg, outcome="dismissed"):
        prevented = pg.evaluate(OFFER, outcome)
        pg.wait_for_timeout(700)
        return prevented

    # ---- Android: first visit, "Not now", then again later
    ctx, pg = phone()
    go(pg)
    pg.wait_for_timeout(600)
    check("no card before the browser offers installing", pg.locator(card).count() == 0)
    check("browser's own banner is held back", offered(pg))
    check("card shows", pg.locator(card).is_visible())
    boxes = pg.evaluate("""() => ['.jx-pwa', '.jx-wa-fab'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.top, r.bottom, r.left, r.right]; })""")
    check("WhatsApp button is not covered", boxes[1][1] <= boxes[0][0], str(boxes))
    check("no sideways scroll", pg.evaluate("document.documentElement.scrollWidth") <= 360)
    if SHOTS: pg.screenshot(path=f"{SHOTS}/pwa_android.png")
    pg.get_by_role("button", name="Not now").click()
    check("Not now closes it", pg.locator(card).count() == 0)
    check("page layout is restored", not pg.evaluate("document.documentElement.classList.contains('jx-pwa-on')"))
    offered(pg)
    check("not asked again on the same page", pg.locator(card).count() == 0)
    go(pg, "/services")
    offered(pg)
    check("not asked again on the next page", pg.locator(card).count() == 0)
    st = pg.evaluate(STATE)
    ctx.close()

    for days, want in ((2.9, 0), (3.1, 1)):
        ctx, pg = phone(ahead=int(days * DAY), state=st)
        go(pg, "/services")
        offered(pg)
        check(f"after {days} days: {'asked again' if want else 'still quiet'}", pg.locator(card).count() == want)
        if want:
            pg.get_by_role("button", name="Not now").click()
            s2 = pg.evaluate(STATE)
            check("second Not now waits 7 days", abs((s2["next"] - pg.evaluate("Date.now()")) / DAY - 7) < 0.01, str(s2))
        ctx.close()

    # ---- Android: install window
    ctx, pg = phone()
    go(pg)
    offered(pg, "dismissed")
    pg.locator(card).get_by_role("button", name="Install").click()
    pg.wait_for_timeout(200)
    check("Install opens the browser's window once", pg.evaluate("window.__prompted") == 1)
    check("cancelled there counts as Not now", pg.evaluate(STATE).get("no") == 1)
    ctx.close()

    ctx, pg = phone()
    go(pg)
    offered(pg, "accepted")
    pg.locator(card).get_by_role("button", name="Install").click()
    pg.evaluate("window.dispatchEvent(new Event('appinstalled'))")
    st = pg.evaluate(STATE)
    check("installed is remembered", st.get("installed", 0) > 0, str(st))
    go(pg)
    offered(pg)
    check("never shown once installed", pg.locator(card).count() == 0)
    ctx.close()
    ctx, pg = phone(ahead=31 * DAY, state=st)
    go(pg)
    offered(pg)
    check("offered again long after it was removed", pg.locator(card).count() == 1)
    ctx.close()

    # ---- The phone itself reports the app as installed (this browser has no record of it)
    ctx, pg = phone()
    ctx.add_init_script("navigator.getInstalledRelatedApps = () => Promise.resolve([{platform: 'webapp'}]);")
    go(pg)
    offered(pg)
    check("not shown when the phone reports it installed", pg.locator(card).count() == 0)
    ctx.close()

    # ---- Inside the installed app
    ctx, pg = phone()
    ctx.add_init_script("const mm = window.matchMedia.bind(window); window.matchMedia = (q) => q === '(display-mode: standalone)' ? { matches: true } : mm(q);")
    go(pg)
    offered(pg)
    check("not shown inside the app", pg.locator(card).count() == 0 and pg.evaluate(STATE).get("installed", 0) > 0)
    ctx.close()

    # ---- Never interrupts shopping; cart bar stays usable
    ctx, pg = phone()
    go(pg)
    pg.locator(".jx-hero-main").click()
    pg.wait_for_selector(".jx-qv")
    offered(pg)
    check("waits while a product is open", pg.locator(card).count() == 0)
    pg.locator(".jx-qv").get_by_role("button", name="Add to cart", exact=True).click()
    pg.keyboard.press("Escape")
    pg.wait_for_selector(card, timeout=5000)
    b2 = pg.evaluate("""() => ['.jx-wa-fab', '.jx-pwa', '.jx-mbar'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.top, r.bottom]; })""")
    check("WhatsApp button, card and cart bar don't overlap", b2[0][1] <= b2[1][0] and b2[1][1] <= b2[2][0], str(b2))
    if SHOTS: pg.screenshot(path=f"{SHOTS}/pwa_cart.png")
    pg.locator(".jx-mbar .jx-btn").click()
    pg.wait_for_timeout(300)
    top = pg.evaluate("() => { const r = document.querySelector('.jx-pwa').getBoundingClientRect(); return !!document.elementFromPoint(r.left + 20, r.top + 20).closest('.jx-pwa'); }")
    check("cart opens above the card", not top)
    ctx.close()

    # ---- iPhone, Facebook's browser, computer
    ctx, pg = phone(user_agent=IPHONE)
    go(pg)
    pg.wait_for_timeout(600)
    check("iPhone shows the steps", pg.locator(card).count() == 1 and "Add to Home Screen" in pg.locator(card).inner_text())
    if SHOTS: pg.screenshot(path=f"{SHOTS}/pwa_iphone.png")
    pg.get_by_role("button", name="I've added it").click()
    st = pg.evaluate(STATE)
    ctx.close()
    ctx, pg = phone(ahead=400 * DAY, state=st, user_agent=IPHONE)
    go(pg)
    pg.wait_for_timeout(600)
    check("iPhone: never again once added", pg.locator(card).count() == 0)
    ctx.close()
    ctx, pg = phone(user_agent=FACEBOOK)
    go(pg)
    pg.wait_for_timeout(600)
    check("quiet inside Facebook's browser", pg.locator(card).count() == 0)
    ctx.close()
    ctx, pg = phone(viewport={"width": 1280, "height": 800}, has_touch=False, is_mobile=False)
    go(pg)
    check("computers: browser behaviour left alone", not offered(pg) and pg.locator(card).count() == 0)
    ctx.close()

    # ---- React accepts the page with the app tags in it
    ctx = b.new_context(service_workers="block")
    pg = ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)[:120]))
    year = re.search(r"© (?:<!-- -->)?(20\d\d)", ctx.request.get(BASE + "/").text()).group(1)
    pg.clock.set_fixed_time(f"{year}-12-30T10:00:00Z")
    go(pg)
    check("homepage starts without React errors", not errs, str(errs))
    ctx.close()

    # ---- Service worker and offline page (real)
    ctx, pg = phone(service_workers="allow")
    go(pg)
    pg.evaluate("navigator.serviceWorker.ready.then(() => 1)")
    pg.wait_for_function("navigator.serviceWorker.controller !== null", timeout=10000)
    cdp = ctx.new_cdp_session(pg)
    man = cdp.send("Page.getAppManifest")
    check("Chrome accepts the manifest", man["url"].endswith("/manifest.webmanifest") and not man["errors"], str(man["errors"]))
    inst = [e["errorId"] for e in cdp.send("Page.getInstallabilityErrors")["installabilityErrors"] if e["errorId"] != "in-incognito"]
    check("Chrome says it can be installed", not inst, str(inst))
    go(pg, "/services")
    check("pages open normally through the service worker", pg.locator("h1").inner_text() == "More than a machinery shop")
    check("only the offline page is stored", pg.evaluate("caches.keys().then(async k => (await Promise.all(k.map(async n => (await (await caches.open(n)).keys()).map(r => new URL(r.url).pathname)))).flat())") == ["/offline"])
    clean = len(logs)
    ctx.set_offline(True)
    pg.goto(BASE + "/delivery", wait_until="load")
    check("offline page shows", "You are offline" in pg.content() and pg.url.endswith("/delivery"))
    if SHOTS: pg.screenshot(path=f"{SHOTS}/pwa_offline.png")
    try:
        pg.goto(BASE + "/admin/", wait_until="load")
        check("admin is left alone", "You are offline" not in pg.content())
    except Exception:
        check("admin is left alone", True)
        pg.wait_for_timeout(500)  # let Chrome's own error page finish loading
    pg.goto(BASE + "/delivery", wait_until="load")
    ctx.set_offline(False)
    try:
        pg.wait_for_selector(".jx-header", timeout=8000)
        check("page comes back by itself when online", True)
    except Exception:
        check("page comes back by itself when online", False)
    ctx.close()
    check("no script errors on any page", not logs[:clean], " / ".join(logs[:clean][:4]))
    b.close()

print(f"{len(ok)} passed, {len(bad)} failed")
for x in bad:
    print("FAIL", x)
sys.exit(1 if bad else 0)
