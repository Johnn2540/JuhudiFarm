/*
 * Service worker for the installed app. Deliberately small: every page, price, photo, order and sign-in always
 * comes from the network, so nobody ever sees an old price or an old version of the shop. Its only job is to
 * show a helpful page (with the shop's phone number) when a page can't be opened because there is no internet.
 *
 * To switch it off everywhere, never just delete this file (phones would keep the old copy): replace its contents with
 *   self.addEventListener("install", () => self.skipWaiting());
 *   self.addEventListener("activate", (e) => e.waitUntil(self.registration.unregister()));
 */
const CACHE = "juhudi-offline-v1";
const OFFLINE = "/offline";
const SAVED_AT = "x-saved-at";
const DAY = 24 * 60 * 60 * 1000;
/** Never touched: API and Google sign-in, admin panel, uploaded files, private invoices. */
const PRIVATE = /^\/(api|admin|uploads|i)(\/|$)/;

async function saveOfflinePage() {
  const res = await fetch(OFFLINE, { cache: "no-store", credentials: "omit" });
  if (!res.ok) throw new Error("Offline page: " + res.status);
  const copy = new Response(await res.text(), { headers: { "Content-Type": "text/html; charset=utf-8", [SAVED_AT]: String(Date.now()) } });
  await (await caches.open(CACHE)).put(OFFLINE, copy);
}

/** Once a day, so a phone number changed in Admin → Site settings reaches the offline page too. */
async function refreshOfflinePage() {
  const saved = await caches.match(OFFLINE);
  if (!saved || Date.now() - Number(saved.headers.get(SAVED_AT)) > DAY) await saveOfflinePage();
}

self.addEventListener("install", (event) => {
  event.waitUntil(saveOfflinePage().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith("juhudi-") && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.mode !== "navigate" || req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || PRIVATE.test(url.pathname)) return;
  const page = fetch(req);
  event.respondWith(page.catch(async () => (await caches.match(OFFLINE)) || Response.error()));
  event.waitUntil(page.then(refreshOfflinePage).catch(() => {}));
});
