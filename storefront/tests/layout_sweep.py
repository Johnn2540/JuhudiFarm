import os
import sys
# Checks every screen width from 320px to 1920px for sideways overflow. Needs a running server.
URL = os.environ.get('STOREFRONT_URL', 'http://127.0.0.1:8080/')
from playwright.sync_api import sync_playwright
S=sys.argv[1] if len(sys.argv) > 1 else '.'
W=[320,360,375,390,414,480,600,768,820,1024,1280,1440,1920]
with sync_playwright() as p:
    b=p.chromium.launch(channel="chrome")
    for w in W:
        pg=b.new_page(viewport={'width':w,'height':860}); pg.goto(URL,wait_until='networkidle')
        r=pg.evaluate('''()=>{const W=innerWidth;const off=[];for(const e of document.querySelectorAll('.jx-app *')){const b=e.getBoundingClientRect();if(b.width&&(b.right>W+1||b.left<-1)){let a=e.parentElement,c=false;while(a){const o=getComputedStyle(a).overflowX;if(o!=='visible'){c=true;break}a=a.parentElement}if(!c)off.push(e.className.toString().slice(0,40)||e.tagName)}}
          const g=document.querySelector('.jx-grid');const card=g.querySelector('.jc').getBoundingClientRect();
          const tiny=[...document.querySelectorAll('.jx-app button,.jx-app a')].filter(e=>{const b=e.getBoundingClientRect();return b.width>0&&b.height>0&&(b.height<24)}).length;
          return {doc:document.documentElement.scrollWidth,cols:getComputedStyle(g).gridTemplateColumns.split(' ').length,card:Math.round(card.width),cats:getComputedStyle(document.querySelector('.jx-cat-grid')).gridTemplateColumns.split(' ').length,off:[...new Set(off)].slice(0,5),tiny}}''')
        print(w, r, 'OK' if r['doc']<=w and not r['off'] else 'OVERFLOW')
        if w in (768,1024,320): pg.screenshot(path=f'{S}/sw_{w}.png')
        pg.close()
    # overlays at 320
    pg=b.new_page(viewport={'width':320,'height':640}); pg.goto(URL,wait_until='networkidle')
    def ov(name):
        d=pg.evaluate('document.documentElement.scrollWidth'); print('  320 overlay',name,'docW',d,'OK' if d<=320 else 'OVERFLOW')
    pg.get_by_role('button',name='Menu',exact=True).click(); pg.wait_for_timeout(250); ov('menu'); pg.screenshot(path=f'{S}/o320_menu.png'); pg.keyboard.press('Escape')
    pg.locator('.jx-hero-main').click(); pg.wait_for_timeout(250); ov('quickview'); pg.screenshot(path=f'{S}/o320_qv.png')
    pg.locator('.jx-qv').get_by_role('button',name='Add to cart',exact=True).click(); pg.keyboard.press('Escape')
    pg.get_by_role('button',name='Cart',exact=True).click(); pg.wait_for_timeout(250); ov('cart'); pg.screenshot(path=f'{S}/o320_cart.png')
    pg.locator('aside.jx-drawer button',has_text='Checkout').click(); pg.wait_for_timeout(250); ov('checkout'); pg.screenshot(path=f'{S}/o320_co.png')
    b.close()
