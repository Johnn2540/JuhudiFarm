"""
Browser test for accounts: "Continue with Google" buttons and returns, customer requests, the staff login link
on the homepage, and admin sign-in edge cases. Runs against a throwaway server with Google switched on using
dummy keys (Google itself is never contacted: the browser's trip to accounts.google.com is intercepted, and the
return from Google is simulated by opening the addresses Google would send the browser back to).

  1. accounts:  LOCAL_DB_DIR=<dir> NODE_ENV=development npm run admin:create -- --email e2e-admin@juhudi.test --name "E2E Admin" --password e2e-admin-password-123
                (and the same with --email e2e-staff@juhudi.test --password e2e-staff-password-123 --role staff)
  2. server:    LOCAL_DB_DIR=<dir> NODE_ENV=development PORT=8091 BASE_URL=http://127.0.0.1:8091 \
                GOOGLE_CLIENT_ID=dummy.apps.googleusercontent.com GOOGLE_CLIENT_SECRET=dummy npm start
  3. run:       python tests/accounts_e2e.py http://127.0.0.1:8091 <screenshot-dir>
"""
import sys
import time
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8091"
SHOTS = sys.argv[2] if len(sys.argv) > 2 else "."
ADMIN = ("e2e-admin@juhudi.test", "e2e-admin-password-123")
STAFF = ("e2e-staff@juhudi.test", "e2e-staff-password-123")
RUN = int(time.time()) % 100000
CUST = (f"kamau{RUN}@example.test", f"kamau-pass-{RUN}")
ok, bad = [], []


def check(name, cond, extra=""):
    (ok if cond else bad).append(name + (f" | {extra}" if extra and not cond else ""))


with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome")
    logs = []

    def watch(page, tag):
        page.on("console", lambda m: m.type == "error" and logs.append(f"{tag}: {m.text[:160]}"))
        page.on("pageerror", lambda e: logs.append(f"{tag} pageerror: {str(e)[:160]}"))

    google_hits = []

    def fake_google(route):
        google_hits.append(route.request.url)
        route.fulfill(status=200, content_type="text/html", body="<html><body>Google (test)</body></html>")

    # ------------------------------------------------------------ homepage
    sctx = b.new_context(viewport={"width": 1280, "height": 900})
    sctx.route("https://accounts.google.com/**", fake_google)
    s = sctx.new_page()
    watch(s, "shop")
    s.goto(BASE + "/", wait_until="networkidle")
    staff_link = s.locator("footer a", has_text="Staff & admin login")
    check("homepage footer has a staff & admin login link", staff_link.count() == 1 and staff_link.get_attribute("href") == "/admin/")
    check("homepage footer has a sign-in link", s.locator("footer a", has_text="Sign in / create account").count() == 1)

    # account panel offers Google
    s.get_by_role("button", name="Sign in", exact=True).click()
    s.wait_for_selector(".jx-acc .jx-auth")
    g = s.locator(".jx-acc .jx-btn-g")
    check("account panel offers Continue with Google", g.count() == 1 and "Continue with Google" in g.text_content())
    check("account panel explains the email alternative", s.locator(".jx-acc .jx-or").count() == 1)
    s.screenshot(path=f"{SHOTS}/acc_signin_google.png")
    g.click()
    s.wait_for_url("https://accounts.google.com/**", timeout=10000)
    q = parse_qs(urlparse(google_hits[-1]).query) if google_hits else {}
    check("Google button goes to Google with our callback", q.get("redirect_uri") == [BASE + "/api/auth/callback/google"], q.get("redirect_uri"))
    check("Google is asked to show the account chooser", q.get("prompt") == ["select_account"])

    # back from Google with an error (what Google/Better Auth sends on failure)
    s.goto(BASE + "/?jx=account&error=access_denied", wait_until="networkidle")
    s.wait_for_selector(".jx-acc .jx-co-err", timeout=8000)
    check("cancelled Google sign-in is explained", "cancelled" in s.locator(".jx-acc .jx-co-err").text_content())
    check("address is tidied after returning from Google", "jx=" not in s.url and "error=" not in s.url, s.url)
    s.keyboard.press("Escape")

    # checkout → website order → Google → back with "account_not_linked" → details and plan restored
    first = s.locator("article.jc", has=s.locator("button", has_text="Add to cart")).first
    pname = first.locator(".jc-name button").text_content()
    first.get_by_role("button", name="Add to cart").click()
    s.get_by_role("button", name="Cart", exact=True).click()
    s.locator("aside.jx-drawer button", has_text="Checkout").click()
    co = s.locator(".jx-co")
    co.locator("input[autocomplete=name]").fill("Kamau Njoroge")
    co.locator("input[type=tel]").fill("0711 222 333")
    co.locator("label.jx-radio", has_text="Pick up").click()
    co.locator("textarea").fill("Please call after 4pm")
    co.get_by_role("button", name="Continue").click()
    co.get_by_role("button", name="Sign in and place order").click()
    co.locator(".jx-auth .jx-btn-g").click()
    s.wait_for_url("https://accounts.google.com/**", timeout=10000)
    s.goto(BASE + "/?jx=checkout&error=account_not_linked", wait_until="networkidle")
    s.wait_for_selector(".jx-co .jx-auth", timeout=8000)
    co = s.locator(".jx-co")
    check("checkout reopens after Google", co.count() == 1)
    check("checkout explains the Google failure and points to the password", "couldn't confirm this email" in co.text_content() and "Forgot your password?" in co.text_content(), co.locator(".jx-co-err").text_content() if co.locator(".jx-co-err").count() else "")
    check("cart kept through the Google trip", pname in s.locator(".jx-app").text_content() or s.locator("button[aria-label=Cart] .jx-badge").count() == 1)
    s.screenshot(path=f"{SHOTS}/acc_checkout_back.png")
    # create the account with email instead, the order then goes through with the restored details
    co.get_by_role("tab", name="Create account").click()
    check("name restored after the Google trip", co.locator(".jx-auth input[autocomplete=name]").input_value() == "Kamau Njoroge")
    co.locator(".jx-auth input[type=email]").fill(CUST[0])
    co.locator(".jx-auth input[autocomplete=new-password]").fill(CUST[1])
    co.get_by_role("button", name="Create account and place order").click()
    s.wait_for_selector(".jx-done-ref", timeout=15000)
    oref = co.locator(".jx-done-ref b").text_content()
    check("order placed with the restored details", oref.startswith("JUH-"), oref)
    co.get_by_role("button", name="Continue shopping").click()

    # simulated successful return from Google: account panel opens, signed in
    s.goto(BASE + "/?jx=account", wait_until="networkidle")
    s.wait_for_selector(".jx-acc .jx-acc-me", timeout=8000)
    check("successful Google return opens My account", CUST[0] in s.locator(".jx-acc-me").text_content())
    check("customers don't see the admin shortcut", s.locator(".jx-acc .jx-staff").count() == 0)

    # customer request
    acc = s.locator(".jx-acc")
    check("My account offers 'Send us a request'", acc.locator("h3", has_text="Send us a request").count() == 1)
    acc.get_by_role("button", name="Send request").click()
    check("empty request explained", "few words" in acc.locator(".jx-co-err").text_content())
    acc.locator("textarea").fill(f"Quote for a 10HP posho mill delivered to Machakos ({RUN})")
    acc.locator("input[autocomplete=tel]").fill("0711 222 333")
    acc.get_by_role("button", name="Send request").click()
    s.wait_for_selector(".jx-acc .jx-cb-ok", timeout=8000)
    s.wait_for_selector(".jx-acc .jx-req-m", timeout=8000)
    check("request listed under My requests", f"({RUN})" in acc.locator(".jx-req-m").first.text_content())
    check("new request shows 'We'll call you'", "We'll call you" in acc.locator(".jx-olist").last.text_content())
    s.screenshot(path=f"{SHOTS}/acc_request_sent.png")

    # a customer opening /admin sees why it doesn't work, and can switch account
    s.goto(BASE + "/admin/", wait_until="networkidle")
    s.wait_for_selector(".notice", timeout=8000)
    check("admin login says a customer account is signed in", CUST[0] in s.locator(".notice").text_content())
    check("admin login offers Google", s.locator(".btn.google").count() == 1)
    s.screenshot(path=f"{SHOTS}/acc_admin_customer.png")
    s.get_by_role("button", name="Sign out and use a staff account").click()
    s.wait_for_timeout(600)
    check("signing out clears the notice", s.locator(".notice").count() == 0)
    # customer password at the admin login: refused and signed out again
    s.fill("input[type=email]", CUST[0])
    s.fill("input[type=password]", CUST[1])
    s.get_by_role("button", name="Sign in", exact=True).click()
    s.wait_for_selector(".error", timeout=8000)
    check("customer credentials refused at the admin login", "not a staff or admin account" in s.locator(".error").text_content())
    me = s.evaluate("fetch('/api/me').then(r=>r.json())")
    check("refused customer is signed out again", me.get("user") is None, me)
    # a failed Google return to the admin is explained, and the address tidied
    s.goto(BASE + "/admin/?error=account_not_linked", wait_until="networkidle")
    s.wait_for_selector(".error", timeout=8000)
    check("admin explains a Google linking failure", "couldn't confirm this email" in s.locator(".error").text_content())
    check("admin address tidied", "error=" not in s.url, s.url)

    # staff signs in on the shop and finds the admin shortcut
    s.goto(BASE + "/", wait_until="networkidle")
    s.get_by_role("button", name="Sign in", exact=True).click()
    s.wait_for_selector(".jx-acc .jx-auth")
    s.get_by_role("tab", name="Sign in").click()
    s.locator(".jx-acc input[type=email]").fill(STAFF[0])
    s.locator(".jx-acc input[autocomplete=current-password]").fill(STAFF[1])
    s.locator(".jx-acc form").get_by_role("button", name="Sign in").click()
    s.wait_for_selector(".jx-acc .jx-staff", timeout=8000)
    check("staff see 'Open admin panel' in My account", s.locator(".jx-acc .jx-staff a", has_text="Open admin panel").count() == 1)
    s.locator(".jx-acc .jx-staff a").click()
    s.wait_for_selector("text=What needs your attention today", timeout=10000)
    check("the shortcut opens the admin dashboard, already signed in", "/admin" in s.url)
    check("staff don't see admin-only pages", s.locator("nav a", has_text="Users").count() == 0)

    # ------------------------------------------------------------- admin
    actx = b.new_context(viewport={"width": 1366, "height": 900})
    a = actx.new_page()
    watch(a, "admin")
    a.goto(BASE + "/admin/", wait_until="networkidle")
    a.fill("input[type=email]", ADMIN[0])
    a.fill("input[type=password]", ADMIN[1])
    a.get_by_role("button", name="Sign in", exact=True).click()
    a.wait_for_selector("text=What needs your attention today", timeout=10000)
    a.get_by_role("link", name="Requests", exact=True).click()
    a.wait_for_selector("h1:has-text('Requests & call-backs')", timeout=8000)
    row = a.locator("tr", has_text=f"({RUN})")
    check("request reaches the admin", row.count() == 1)
    check("admin sees it came from an account, with the email", row.locator(".tag.web").count() == 1 and CUST[0] in row.text_content())
    check("admin can reply on WhatsApp", (row.locator("a", has_text="WhatsApp").get_attribute("href") or "").startswith("https://wa.me/254711222333"))
    a.screenshot(path=f"{SHOTS}/acc_admin_requests.png")
    row.get_by_role("button", name="Mark done").click()
    a.wait_for_timeout(800)
    check("marked done leaves the 'To call' list", a.locator("tr", has_text=f"({RUN})").count() == 0)

    # users: search + sign-in method
    a.get_by_role("link", name="Users").click()
    a.get_by_role("button", name="Customers").click()
    a.fill("input[placeholder='Search name, email or phone']", f"kamau{RUN}")
    a.locator("form.search").get_by_role("button", name="Search").click()
    a.wait_for_timeout(800)
    check("user search finds the customer", a.locator("tbody tr").count() == 1 and CUST[0] in a.locator("tbody").text_content())
    check("users list shows how they sign in", "Password" in a.locator("tbody tr").first.text_content())
    a.screenshot(path=f"{SHOTS}/acc_admin_users.png")

    # settings: featured picker lists every priced product (more than one API page)
    a.get_by_role("link", name="Site settings").click()
    a.wait_for_selector("h2:has-text('Featured machine')", timeout=8000)
    a.wait_for_timeout(1500)
    n = a.locator("form", has=a.locator("h2", has_text="Featured machine")).locator("option").count()
    check("featured picker loads all products, not just the first 100", n > 101, n)

    # activity: no dead SMS/email panel
    a.get_by_role("link", name="Activity").click()
    a.wait_for_selector("h2:has-text('Changes')", timeout=8000)
    check("activity has no dead 'Messages' panel", a.locator("h2", has_text="Messages").count() == 0)

    # the session ends while the admin is open → back to the login screen
    actx.clear_cookies()
    a.get_by_role("link", name="Orders").click()
    a.wait_for_selector(".login-card", timeout=8000)
    check("ended session returns to the login screen", "session ended" in a.locator(".error").text_content())

    # the customer sees the request handled
    c2 = b.new_context(viewport={"width": 390, "height": 844})
    m = c2.new_page()
    watch(m, "phone")
    m.goto(BASE + "/", wait_until="networkidle")
    m.locator("footer a", has_text="Sign in / create account").click()
    m.wait_for_selector(".jx-acc .jx-auth")
    m.get_by_role("tab", name="Sign in").click()
    m.locator(".jx-acc input[type=email]").fill(CUST[0])
    m.locator(".jx-acc input[autocomplete=current-password]").fill(CUST[1])
    m.locator(".jx-acc form").get_by_role("button", name="Sign in").click()
    m.wait_for_selector(".jx-acc .jx-req-m", timeout=8000)
    check("customer sees the request marked Handled", "Handled" in m.locator(".jx-acc .jx-olist").last.text_content())
    w = m.evaluate("document.documentElement.scrollWidth")
    check("account panel fits a phone", w <= 390, w)
    m.screenshot(path=f"{SHOTS}/acc_phone_account.png", full_page=False)

    real = [x for x in logs if "favicon" not in x and "accounts.google.com" not in x and "401" not in x and "403" not in x]
    check("no console errors", not real, real[:5])
    b.close()

print(f"{len(ok)} passed, {len(bad)} failed")
for x in bad:
    print("  FAIL:", x)
sys.exit(1 if bad else 0)
