// Keeps the app's own files on this device, so it opens at once, also without internet. Other origins (the database) are not touched.
// Each time the app is opened, the web host is asked in the background for a newer version. It takes the old one's place once all its files are here.
// Phase 2: shows phone notifications sent by the push Edge Function, and opens the right screen when one is tapped.
const CACHE = 'budget-shell-v4'; // only what starts with "budget-shell-" is the app's: the Lab Notebook keeps its files at the same address
const PAGE = self.registration.scope;
const kept = file => caches.open(CACHE).then(c => c.match(file));
const filesOf = page => [...page.matchAll(/"\.\/(assets\/[^"]+)"/g)].map(([, file]) => PAGE + file);

// → true when a newer version than the kept one has arrived
async function update() {
  const cache = await caches.open(CACHE);
  const old = await (await cache.match(PAGE))?.text();
  const res = await fetch(PAGE, { cache: 'no-store' }); // not 'no-cache': after an unanswered request, Chrome would let this one wait 20 s
  if (!res.ok) throw new Error(`The web host answered ${res.status}`);
  const page = await res.clone().text();
  const files = filesOf(page);
  if (page === old) { // the page that is opening now is the newest, so nobody needs the files of the version before it any more
    for (const request of await cache.keys()) if (request.url.includes('/assets/') && !files.includes(request.url)) await cache.delete(request);
    return false;
  }
  await cache.addAll([...files, `${PAGE}manifest.webmanifest`]); // all of them or none
  await cache.put(PAGE, res);
  return old !== undefined;
}

self.addEventListener('install', e => {
  self.skipWaiting();
  // When the app starts from cold, Chrome asks the web host for the full address without waiting for this file.
  // This rule makes it wait, so the fetch handler below can keep private text out of that request.
  e.addRoutes?.({ condition: { urlPattern: new URLPattern({}) }, source: 'fetch-event' });
  e.waitUntil(update());
});
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('budget-shell-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const file = url.origin + url.pathname; // without the "#" part: in a sign-in link it holds the key
  // Text after a "?" can be private: a phone that still shows the old Share option puts the shop, amount and card digits there.
  // It must not reach the web host or stay on the phone, so open the plain page instead. The app only uses what follows a "#".
  if (url.search) { e.respondWith(Response.redirect(file)); return; }
  if (e.request.mode === 'navigate') {
    e.respondWith(kept(PAGE).then(page => page || fetch(PAGE)));
    e.waitUntil(update().then(async newer => { if (newer) for (const w of await self.clients.matchAll()) w.postMessage('new version'); }).catch(() => {})); // no internet: next time
  } else if (url.pathname.includes('/assets/')) {
    e.respondWith(kept(file).then(res => res || fetch(e.request))); // their names change with what is in them
  } else {
    e.respondWith(fetch(e.request).then(res => {
      const copy = res.clone();
      if (res.ok) caches.open(CACHE).then(c => c.put(file, copy));
      return res;
    }).catch(() => kept(file)));
  }
});

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Budget', {
    body: d.body || '', tag: d.tag, data: { url: d.url || './#home' }, icon: './icons/icon-192.png', badge: './icons/icon-192.png',
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './#home', self.registration.scope).href;
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => c.url.startsWith(self.registration.scope));
    if (open) return (open.navigate ? open.navigate(url).catch(() => {}) : Promise.resolve()).then(() => open.focus());
    return clients.openWindow(url);
  }));
});
