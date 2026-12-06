"""
Full-stack browser test: admin panel + storefront + API on a running server.

  1. start a throwaway server:   LOCAL_DB_DIR=.local-db-e2e PORT=8090 BASE_URL=http://127.0.0.1:8090 npm start
  2. create its admin:           LOCAL_DB_DIR=.local-db-e2e npm run admin:create -- --email e2e-admin@juhudi.test ...
  3. run:                        python tests/fullstack_e2e.py http://127.0.0.1:8090 <screenshot-dir>
"""
import re
import sys
import time
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8090"
SHOTS = sys.argv[2] if len(sys.argv) > 2 else "."
ADMIN = ("e2e-admin@juhudi.test", "e2e-admin-password-123")
RUN = int(time.time()) % 100000
PRODUCT = f"E2E Solar Pump {RUN}"
ok, bad = [], []


def check(name, cond, extra=""):
    (ok if cond else bad).append(name + (f" | {extra}" if extra and not cond else ""))


def png(path):
    # a real photo-sized test image
    from PIL import Image
    Image.new("RGB", (900, 700), (30, 120, 70)).save(path, "PNG")
    return path


def big_png(path):
    # bigger than the hosting's ~4.5 MB request limit, so the admin must shrink it before upload
    import os
    from PIL import Image
    Image.frombytes("RGB", (1800, 1200), os.urandom(1800 * 1200 * 3)).save(path, "PNG")
    return path


with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome")
    logs = []

    def watch(page, tag):
        page.on("console", lambda m: m.type == "error" and logs.append(f"{tag}: {m.text[:160]}"))
        page.on("pageerror", lambda e: logs.append(f"{tag} pageerror: {str(e)[:160]}"))

    # ------------------------------------------------------------- admin
    actx = b.new_context(viewport={"width": 1366, "height": 900})
    a = actx.new_page()
    watch(a, "admin")
    a.goto(BASE + "/admin/", wait_until="networkidle")
    check("admin shows sign-in", a.get_by_role("button", name="Sign in").count() == 1)
    a.fill("input[type=email]", ADMIN[0])
    a.fill("input[type=password]", "wrong-password-xx")
    a.get_by_role("button", name="Sign in").click()
    a.wait_for_selector(".error", timeout=10000)
    check("wrong password rejected", a.locator(".error").count() == 1)
    a.fill("input[type=password]", ADMIN[1])
    a.get_by_role("button", name="Sign in").click()
    a.wait_for_selector("text=What needs your attention today", timeout=10000)
    check("admin signed in → dashboard", a.locator(".stat").count() >= 6)
    a.screenshot(path=f"{SHOTS}/fs_admin_dashboard.png")

    # add a product with a photo
    a.get_by_role("link", name="Products").first.click()
    a.wait_for_selector("table tbody tr", timeout=10000)
    check("products list shows catalogue", a.locator("table tbody tr").count() >= 20)
    a.get_by_role("link", name="Add product").click()
    a.wait_for_selector("text=Fill in the details")
    big = big_png(f"{SHOTS}/e2e-photo-big.png")
    import os
    check("big test photo is over 4.5 MB", os.path.getsize(big) > 4_700_000, str(os.path.getsize(big)))
    a.fill("input[placeholder='e.g. 10HP Diesel Chaff Cutter']", PRODUCT)
    a.locator("select").first.select_option(label="Water Pumps")
    a.fill("input[placeholder='e.g. 70000']", "45,500")
    a.locator("select").nth(1).select_option("in_stock")
    a.get_by_role("button", name="+ Add specification").click()
    a.fill("input[placeholder='e.g. Engine']", "Power")
    a.fill("input[placeholder='e.g. 10 HP diesel']", "2 HP solar")
    a.get_by_label("Mark as “New”").check()
    # photos chosen on the Add product form, before the product exists
    with a.expect_file_chooser() as fc:
        a.locator(".dropzone").click()
    # Playwright can't see multipart blob bodies, so record each uploaded file's size inside the page
    a.evaluate("""() => { const f = window.fetch; window.__up = []; window.fetch = (u, o) => {
      if (o && o.body instanceof FormData) for (const v of o.body.getAll('file')) window.__up.push(v.size);
      return f(u, o); }; }""")
    fc.value.set_files([big, png(f"{SHOTS}/e2e-photo.png")])
    a.wait_for_selector(".images figure:nth-child(2)", timeout=5000)
    check("add form previews 2 chosen photos", a.locator(".images figure img").count() == 2)
    a.locator(".images figure").nth(1).get_by_role("button", name="Make main").click()
    check("add form: make main reorders", a.locator(".images figure").first.locator("img").get_attribute("alt") == "e2e-photo.png")
    a.locator(".images").scroll_into_view_if_needed()
    a.screenshot(path=f"{SHOTS}/fs_admin_add_with_photos.png")
    a.get_by_role("button", name="Create product with 2 photos").click()
    a.wait_for_url(re.compile(r"/admin/products/[0-9a-f-]{36}$"), timeout=30000)  # not /products/new
    a.wait_for_selector("text=Edit: " + PRODUCT, timeout=10000)
    a.wait_for_selector(".images figure:nth-child(2) img[src*='/']", timeout=30000)
    check("product created → editor with photos", "/admin/products/" in a.url)
    check("both photos uploaded with the product", a.locator(".images figure img").count() == 2)
    check("no upload error shown", a.locator("text=didn't upload").count() == 0)
    uploads = a.evaluate("() => window.__up.slice()")
    check("one photo per upload request, each under 4.5 MB (big one shrunk)", len(uploads) == 2 and max(uploads) < 4_500_000, str(uploads))
    check("editor shows the uploaded photos, not previews", a.locator(".images img[src^='blob:']").count() == 0)
    a.screenshot(path=f"{SHOTS}/fs_admin_product.png")

    # ---------------------------------------------------------- storefront
    sctx = b.new_context(viewport={"width": 1366, "height": 900})
    s = sctx.new_page()
    watch(s, "shop")
    s.goto(BASE + "/", wait_until="networkidle")
    s.wait_for_timeout(800)
    q = s.locator(".jx-search-d input")
    q.fill(PRODUCT)
    q.press("Enter")
    s.wait_for_timeout(900)
    card = s.locator("#shop .jc", has_text=PRODUCT)
    check("new product appears in the shop", card.count() == 1)
    check("shop shows admin price", "KSh 45,500" in (card.locator(".jc-price").text_content() or ""))
    card.locator("img").scroll_into_view_if_needed()
    try:
        card.locator("img").evaluate("i => i.complete && i.naturalWidth > 0 || new Promise((ok, no) => { i.onload = ok; i.onerror = no; setTimeout(no, 8000); })")
        img_ok = True
    except Exception as e:
        img_ok = False
    check("shop shows uploaded photo", img_ok, str(card.locator("img").evaluate("i => [i.src, i.complete, i.naturalWidth]")))

    # the card links to the product's own page; a plain click opens the quick view instead
    slug = re.sub(r"[^a-z0-9]+", "-", PRODUCT.lower()).strip("-")
    check("card links to the product page", card.locator(".jc-name a").get_attribute("href") == "/p/" + slug)
    card.locator(".jc-name a").click()
    s.wait_for_selector(".jx-qv", timeout=8000)
    check("clicking a card opens the quick view (stays in the shop)", PRODUCT in s.locator(".jx-qv h2").text_content() and "/p/" not in s.url, s.url)
    s.keyboard.press("Escape")
    # product page (server-rendered for search engines), then "Order online" opens it in the shop
    s.goto(BASE + "/p/" + slug, wait_until="networkidle")
    check("/p/slug is the product's own page", PRODUCT in s.locator("main h1").text_content())
    check("/p/slug page title", PRODUCT in s.title())
    check("/p/slug shows the admin price", "KSh 45,500" in s.locator(".jx-pp-price").text_content())
    s.get_by_role("link", name="Order online").click()
    s.wait_for_selector(".jx-qv", timeout=8000)
    check("Order online opens the product in the shop", PRODUCT in s.locator(".jx-qv h2").text_content())
    check("shop stays on screen while a product is open (no router 404)", s.locator(".jx-app").count() == 1 and "Page not found" not in s.content())
    check("open product has a shareable address", "?p=" + slug in s.url, s.url)
    # call-back request
    s.get_by_role("button", name="Request a call back about this product").click()
    s.fill(".jx-cb input[type=tel]", "0722 111 222")
    s.fill(".jx-cb input[autocomplete=name]", "Peter Callback")
    s.get_by_role("button", name="Call me back").click()
    s.wait_for_selector(".jx-cb-ok", timeout=8000)
    check("call-back request sent", s.locator(".jx-cb-ok").count() == 1)
    s.locator(".jx-qv").get_by_role("button", name="Add to cart", exact=True).click()
    s.keyboard.press("Escape")
    s.wait_for_timeout(300)
    check("closing quick view restores the address", not s.url.rstrip("/").endswith(slug))

    # checkout → real order
    s.get_by_role("button", name="Cart", exact=True).click()
    s.locator("aside.jx-drawer button", has_text="Checkout").click()
    co = s.locator(".jx-co")
    co.locator("input[autocomplete=name]").fill("Jane Wanjiku")
    co.locator("input[type=tel]").fill("0712 345 678")
    co.locator("select").select_option("Machakos")
    co.locator("input[autocomplete=address-level2]").fill("Mlolongo")
    # Lipa Mdogo Mdogo: 40% deposit, 4 weekly payments
    co.locator("label.jx-radio", has_text="Lipa Mdogo Mdogo").click()
    co.locator(".jx-lmm select").first.select_option("40")
    co.locator(".jx-seg button", has_text="Weekly").click()
    co.locator(".jx-lmm select").nth(1).select_option("4")
    rows = co.locator(".jx-sched li")
    check("checkout shows the instalment schedule", rows.count() == 5, rows.count())
    check("deposit is 40% of 45,500", "KSh 18,200" in rows.first.text_content(), rows.first.text_content())
    co.get_by_role("button", name="Continue").click()
    check("review shows the plan", "Lipa Mdogo Mdogo · KSh 18,200 deposit, then 4 weekly payments from KSh 6,825" in co.text_content(), co.locator(".jx-rev-row", has_text="Payment").text_content())
    box = co.get_by_role("button", name="Continue to WhatsApp").bounding_box()
    check("both order buttons visible without scrolling (laptop)", box is not None and box["y"] + box["height"] < 900, box)
    check("no online payment button", co.get_by_text("M-Pesa", exact=False).count() == 0)
    check("both ways to order are offered", co.locator(".jx-way").count() == 2, co.locator(".jx-way").count())
    s.screenshot(path=f"{SHOTS}/fs_shop_ways.png")
    # website order: needs an email account (created right here in checkout)
    co.get_by_role("button", name="Sign in and place order").click()
    co.locator(".jx-auth").wait_for(timeout=8000)
    check("asks to sign in or create an account", co.get_by_role("tab", name="Create account").count() == 1)
    check("name carried over from the order form", co.locator(".jx-auth input[autocomplete=name]").input_value() == "Jane Wanjiku")
    co.locator(".jx-auth input[type=email]").fill(f"jane{RUN}@example.test")
    co.locator(".jx-auth input[autocomplete=new-password]").fill("short")
    co.get_by_role("button", name="Create account and place order").click()
    check("short password explained", "at least 8 characters" in co.locator(".jx-auth").text_content())
    co.locator(".jx-auth input[autocomplete=new-password]").fill(f"jane-pass-{RUN}")
    check("error clears while typing", "at least 8 characters." not in (co.locator(".jx-auth .jx-field-e").all_text_contents() or [""])[0] if co.locator(".jx-auth .jx-field-e").count() else True)
    s.screenshot(path=f"{SHOTS}/fs_shop_auth.png")
    co.get_by_role("button", name="Create account and place order").click()
    s.wait_for_selector(".jx-done-ref", timeout=15000)
    ref = co.locator(".jx-done-ref b").text_content()
    check("order placed with server reference", bool(re.match(r"^JUH-\d{6}-[A-Z2-9]{4}$", ref or "")), ref)
    check("success screen shows the plan", co.locator(".jx-done .jx-sched li").count() == 5)
    check("cart emptied after order", s.evaluate("(()=>{const b=document.querySelector('button[aria-label=Cart] .jx-badge');return b?+b.textContent:0})()") == 0)
    s.screenshot(path=f"{SHOTS}/fs_shop_done.png")

    # ---------------------------------------------- admin processes the order
    a.get_by_role("link", name="Orders").first.click()
    a.wait_for_selector("text=Website orders")
    a.wait_for_selector(f"table tbody tr:has-text('{ref}')", timeout=10000)
    row = a.locator("table tbody tr", has_text=ref)
    check("order visible in admin", row.count() == 1)
    row.get_by_role("link").first.click()
    a.wait_for_selector(f"text=Order {ref}")
    check("order shows customer + item", "Jane Wanjiku" in a.content() and PRODUCT in a.content())
    check("admin sees the customer's account email", f"jane{RUN}@example.test" in a.content())
    check("admin sees it was ordered on the website", a.locator(".kv", has_text="Ordered via").locator(".tag.web").count() == 1)
    wa_btn = a.locator(".o-customer").get_by_role("link", name="WhatsApp", exact=True)
    check("admin can message the customer on WhatsApp", wa_btn.count() == 1 and (wa_btn.get_attribute("href") or "").startswith("https://wa.me/254712345678?text="), wa_btn.get_attribute("href") if wa_btn.count() else "")
    check("no SMS option left in the admin", "SMS" not in a.locator("main").text_content())
    check("admin sees the Lipa Mdogo Mdogo plan", a.locator("h2", has_text="Lipa Mdogo Mdogo plan").count() == 1)
    check("no M-Pesa prompt button", a.get_by_role("button", name=re.compile("M-Pesa payment prompt")).count() == 0)
    a.get_by_role("button", name="Mark Confirmed").click()
    a.wait_for_selector("text=Mark Awaiting payment", timeout=8000)
    a.fill("input[placeholder*='1500']", "1500")
    a.get_by_role("button", name="Save fee").click()
    a.wait_for_timeout(800)
    total = a.locator("tfoot .total td.num").text_content()
    check("delivery fee added to total", total == "KSh 47,000", total)
    # deposit first (schedule rebuilt to include the delivery fee: 40% of 47,000)
    a.locator("select").filter(has_text="M-Pesa").select_option("mpesa")
    a.fill("form.row input[type=number]", "18800")
    a.fill("input[placeholder='e.g. SL21ABC123']", f"DEP{RUN}")
    a.get_by_role("button", name="Record payment").click()
    a.wait_for_timeout(900)
    check("deposit recorded on the schedule", a.locator(".pill.p-paid").count() == 1)
    check("order not yet Paid after deposit", a.locator(".badge.st-paid").count() == 0)
    a.fill("form.row input[type=number]", "28200")
    a.fill("input[placeholder='e.g. SL21ABC123']", f"BAL{RUN}")
    a.get_by_role("button", name="Record payment").click()
    a.wait_for_selector(".badge.st-paid", timeout=8000)
    check("full payment marks order Paid", a.locator(".badge.st-paid").count() >= 1)
    a.screenshot(path=f"{SHOTS}/fs_admin_order.png")

    # customer tracks the order
    s.get_by_role("button", name="View my orders").click()
    s.wait_for_selector(".jx-acc .jx-ocard", timeout=8000)
    check("signed-in customer sees the order in My account", ref in s.locator(".jx-acc .jx-olist").first.text_content())
    check("My account shows the email", f"jane{RUN}@example.test" in s.locator(".jx-acc-me").text_content())
    s.screenshot(path=f"{SHOTS}/fs_shop_account.png")
    s.get_by_role("button", name="Sign out").click()
    s.wait_for_selector(".jx-acc .jx-auth", timeout=8000)
    s.get_by_role("tab", name="Track an order").click()
    s.locator(".jx-acc input").first.fill(ref)
    s.locator(".jx-acc input[type=tel]").fill("0712345678")
    s.get_by_role("button", name="Track order").click()
    s.wait_for_selector(".jx-ocard", timeout=8000)
    check("customer tracks order → Paid", "Paid" in s.locator(".jx-ocard .jx-ost").text_content())
    s.keyboard.press("Escape")

    # customer signs back in with email + password
    s.get_by_role("button", name="Sign in", exact=True).click()
    s.wait_for_selector(".jx-acc .jx-auth")
    s.get_by_role("tab", name="Sign in").click()
    s.locator(".jx-acc input[type=email]").fill(f"jane{RUN}@example.test")
    s.locator(".jx-acc input[autocomplete=current-password]").fill("wrong-password")
    s.locator(".jx-acc form").get_by_role("button", name="Sign in").click()
    s.wait_for_selector(".jx-acc .jx-co-err", timeout=8000)
    check("wrong customer password explained", "don't match" in s.locator(".jx-acc .jx-co-err").text_content())
    s.locator(".jx-acc input[autocomplete=current-password]").fill(f"jane-pass-{RUN}")
    s.locator(".jx-acc form").get_by_role("button", name="Sign in").click()
    s.wait_for_selector("text=My orders", timeout=8000)
    s.wait_for_selector(".jx-ocard", timeout=8000)
    check("customer signs in again and sees their order", ref in s.locator(".jx-olist").first.text_content())
    s.keyboard.press("Escape")

    # admin sets a WhatsApp number → WhatsApp buttons appear in the shop
    a.get_by_role("link", name="Site settings").click()
    a.wait_for_selector("text=Contact details")
    a.fill("input[placeholder='e.g. 0712 345 678']", "0711 000 222")
    a.get_by_role("button", name="Save contact details").click()
    a.wait_for_timeout(800)
    s2 = sctx.new_page()
    watch(s2, "shop2")
    first = s2.goto(BASE + "/", wait_until="load")
    # the HTML the server sends (what the first paint shows), not the DOM after the app may already have updated it
    check("WhatsApp shown from the first paint (built-in shop number)", 'href="https://wa.me/254787769729' in first.text())
    s2.wait_for_selector('a[href^="https://wa.me/254711000222"]', timeout=10000)
    check("WhatsApp number follows the admin setting", s2.locator('a[href^="https://wa.me/254711000222"]').count() > 0)
    # order via WhatsApp: saved for the admin first, then WhatsApp opens with the reference
    sctx.route("https://wa.me/**", lambda r: r.fulfill(status=200, content_type="text/html", body="<p>wa</p>"))
    s2.locator("#shop .jc").first.get_by_role("button", name="Add to cart", exact=True).click()
    s2.get_by_role("button", name="Cart", exact=True).click()
    s2.locator("aside.jx-drawer button", has_text="Checkout").click()
    co2 = s2.locator(".jx-co")
    co2.locator("input[autocomplete=name]").fill("Wanjiru WhatsApp")
    co2.locator("input[type=tel]").fill("0733 222 111")
    co2.locator("label.jx-radio", has_text="Pick up").click()
    co2.get_by_role("button", name="Continue").click()
    s2.wait_for_timeout(400)
    print("review buttons:", [x.strip() for x in co2.locator(".jx-co-f button").all_text_contents()], co2.locator(".jx-field-e, .jx-co-err").all_text_contents())
    s2.screenshot(path=f"{SHOTS}/fs_wa_review.png")
    with sctx.expect_page() as wa_page:
        co2.get_by_role("button", name="Continue to WhatsApp").click()
    wa = wa_page.value
    wa.wait_for_load_state()
    s2.wait_for_selector(".jx-done-ref", timeout=10000)
    wref = co2.locator(".jx-done-ref b").text_content()
    from urllib.parse import unquote
    check("WhatsApp opens with the saved order reference", "wa.me/254711000222" in wa.url and (wref or "x") in unquote(wa.url), wa.url[:120])
    check("WhatsApp message has items, total and customer", all(t in unquote(wa.url) for t in ["Subtotal", "Name: Wanjiru WhatsApp", "Phone: 0733 222 111", "pickup"]), unquote(wa.url)[:300])
    check("WhatsApp step tells the customer to press Send", "press Send" in co2.text_content())
    s2.screenshot(path=f"{SHOTS}/fs_wa_done.png")
    wa.close()
    a.get_by_role("link", name="Orders").first.click()
    a.wait_for_selector(f"tr:has-text('{wref}')", timeout=10000)
    check("WhatsApp order is in the admin, tagged", a.locator("tr", has_text=wref).locator(".tag.wa").count() == 1)
    a.get_by_role("link", name="Site settings").click()
    a.wait_for_selector("text=Contact details")
    a.fill("input[placeholder='e.g. 0712 345 678']", "0787 769 729")
    a.get_by_role("button", name="Save contact details").click()
    a.wait_for_timeout(500)

    # admin sees the call-back request
    a.get_by_role("link", name="Requests", exact=True).click()
    a.wait_for_selector("tr:has-text('Peter Callback')", timeout=10000)
    check("call-back request reaches admin", a.locator("tr", has_text="Peter Callback").count() >= 1)

    # archive the product → gone from shop
    a.get_by_role("link", name="Products").first.click()
    a.fill("input[placeholder='Search name, web address or SKU']", PRODUCT)
    a.get_by_role("button", name="Search").click()
    a.wait_for_timeout(600)
    a.locator("table tbody tr a", has_text=PRODUCT).click()
    a.wait_for_selector("text=Photos")
    a.once("dialog", lambda d: d.accept())
    a.get_by_role("button", name="Archive").click()
    a.wait_for_timeout(800)
    cat = s2.evaluate("fetch('/api/catalog').then(r=>r.json())")
    check("archived product removed from shop", not any(x["name"] == PRODUCT for x in cat["products"]))

    # admin on a phone: no horizontal overflow
    m = b.new_page(viewport={"width": 375, "height": 800})
    m.context.add_cookies(actx.cookies())
    for path in ["/admin/", "/admin/orders", "/admin/products", "/admin/settings"]:
        m.goto(BASE + path, wait_until="networkidle")
        m.wait_for_timeout(300)
        w = m.evaluate("document.documentElement.scrollWidth")
        check(f"admin {path} fits a phone", w <= 375, w)
    m.screenshot(path=f"{SHOTS}/fs_admin_mobile.png")

    real = [l for l in logs if "maps" not in l and "ERR_ABORTED" not in l and "401" not in l]
    check("no console errors (admin + shop)", not real, real[:5])
    b.close()

sys.stdout.reconfigure(encoding="utf-8")
print("PASSED", len(ok))
for x in ok:
    print("  ✔", x)
print("FAILED", len(bad))
for x in bad:
    print("  ✘", x)
sys.exit(1 if bad else 0)
