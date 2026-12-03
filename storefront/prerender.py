"""Regenerate agr/index.html from a fresh client-side render of the current bundles.

React keeps stale server attributes/head tags when hydrating, so we serve the app an
(almost) empty document: React then renders <head> and <body> from scratch, and we
serialise the result (with <!-- --> separators between adjacent text nodes so the
saved HTML hydrates cleanly next time).
"""
import re
import sys
from playwright.sync_api import sync_playwright

import os
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public") + os.sep
# A running Juhudi Farm server that serves ../public (npm run dev). Override with STOREFRONT_URL.
URL = os.environ.get("STOREFRONT_URL", "http://127.0.0.1:8080/")
orig = open(ROOT + "index.html", encoding="utf-8").read()
scripts = orig[orig.index('<script class="$tsr"'):orig.rindex("</body>")]
shell = ('<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"></head><body><!--$--><!--/$-->'
         + scripts + "</body></html>")

SER = r"""() => {
  const esc = t => t.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\u00a0/g,'&nbsp;');
  const VOID = new Set(['area','base','br','col','embed','hr','img','input','link','meta','source','track','wbr']);
  function ser(n) {
    if (n.nodeType === 3) return esc(n.data);
    if (n.nodeType === 8) return '<!--' + n.data + '-->';
    if (n.nodeType !== 1) return '';
    const tag = n.tagName.toLowerCase();
    let s = '<' + tag;
    for (const a of n.attributes) s += ' ' + a.name + '="' + a.value.replace(/&/g,'&amp;').replace(/"/g,'&quot;') + '"';
    s += '>';
    if (VOID.has(tag)) return s;
    if (tag === 'textarea') return s + esc(n.value) + '</textarea>';
    let prevText = false;
    for (const c of n.childNodes) {
      if (c.nodeType === 3) { if (c.data === '') continue; if (prevText) s += '<!-- -->'; prevText = true; }
      else prevText = false;
      s += ser(c);
    }
    return s + '</' + tag + '>';
  }
  const app = document.querySelector('.jx-app');
  if (!app) return null;
  const head = [...document.head.children].filter(e => e.tagName !== 'SCRIPT' && !(e.tagName === 'LINK' && /modulepreload|preload/.test(e.rel) && !/font/.test(e.getAttribute('as') || ''))).map(ser).join('');
  return { app: ser(app), head };
}"""

with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome")
    ctx = b.new_context(viewport={"width": 1280, "height": 900})
    pg = ctx.new_page()
    # Never let live API data into the snapshot: it must match the first client render (embedded data).
    pg.route("**/api/**", lambda r: r.abort())
    pg.route(URL, lambda r: r.fulfill(status=200, content_type="text/html; charset=utf-8", body=shell))
    pg.goto(URL, wait_until="networkidle")
    pg.wait_for_timeout(1200)
    r = pg.evaluate(SER)
    b.close()
if not r:
    sys.exit("app not rendered")

head = r["head"].replace('<meta charset="utf-8">', "", 1)
head = re.sub(r"<link[^>]*fonts\.(?:googleapis|gstatic)\.com[^>]*>", "", head)
pre = ('<link rel="preload" as="image" href="/products/chaff-cutter-10hp-diesel-conveyor.webp" imagesrcset="/products/chaff-cutter-10hp-diesel-conveyor-320.webp 320w, /products/chaff-cutter-10hp-diesel-conveyor.webp 640w" imagesizes="(max-width: 899px) 55vw, 330px" fetchpriority="high"/>'
       '<link rel="modulepreload" href="/assets/index-CxagyLRP.js"/><link rel="modulepreload" href="/assets/index-CpYymylC.js"/>')
html = ('<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/>' + head + pre + "</head><body><!--$-->"
        + r["app"] + "<!--/$-->" + scripts + "</body></html>")
open(ROOT + "index.html", "w", encoding="utf-8").write(html)
print("index.html written", len(html), "bytes")
print("head tags:", re.findall(r"<(title|meta|link)[^>]*?(?:name|property|rel)=\"([^\"]+)\"", head)[:20])
