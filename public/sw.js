/* myClinic service worker — offline app shell.
   Clinical data is never cached: Supabase/auth traffic always goes to the network. */
/* The cache namespace is stamped by the build (vite.config.js → myclinic:sw-version), so every release
   gets a new SW body, a new cache name, and an "update available" prompt that can actually fire.

   It used to be a hand-typed constant ('1.2.1') that nobody bumped. That made this file byte-identical
   across releases, which means the browser's update check found nothing new, `updatefound` never fired,
   and a tab left open — the front desk leaves one open all day — kept running the bundle it loaded. Then
   a screen can show a two-release-old sentence while the database is at the current schema, which reads
   as a lie about what the app refuses. A raw checkout (dev, no build) keeps a 'dev' namespace. */
const BUILD_ID = '__BUILD_ID__';
const VERSION = BUILD_ID.startsWith('__') ? 'dev' : BUILD_ID;
const SHELL_CACHE = `myclinic-shell-v${VERSION}`;
const ASSET_CACHE = `myclinic-assets-v${VERSION}`;

// Relative to the SW scope so the app works from /, /repo/ and a custom domain.
const scope = new URL(self.registration.scope);
const shell = ['./', './index.html', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png']
  .map((p) => new URL(p, scope).href);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(shell).catch(() => {}))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== SHELL_CACHE && k !== ASSET_CACHE).map((k) => caches.delete(k)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Only same-origin app files. Supabase REST/auth calls must hit the network.
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/rest/v1/') || url.pathname.includes('/auth/v1/')) return;

  // Navigations (hash routes included): network first, cached shell offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(SHELL_CACHE).then((c) => c.put(shell[1], copy)).catch(() => {});
          return response;
        })
        .catch(async () => (await caches.match(shell[1])) ?? (await caches.match(shell[0])) ?? Response.error()),
    );
    return;
  }

  // Hashed build assets + icons: cache first, refresh in the background.
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(ASSET_CACHE).then((c) => c.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(() => cached ?? Response.error());
      return cached ?? network;
    }),
  );
});

/* ------------------------------------------------------------------------------------------------
   The ping (1.86.0, schema 50).

   Two listeners, and they are the whole of a notification's life: one arrives from the push service
   while this tab may be closed, the other is the patient tapping it.

   Nothing is cached here and nothing is fetched: the payload the function sends *is* the message —
   a token number, a clinic slug, the kind — and it was built in `supabase/functions/waiting-push`.
   The server names the card, so a change of wording does not need a new service worker, and a change
   of the service worker cannot change what a lock screen says.

   `applicationServerKeyJwk`-less on purpose: the payload is plaintext JSON, which every push service
   in use delivers. There is no patient data in it to encrypt beyond that — a token number and a slug
   are what the wall in the waiting room already prints.
   ------------------------------------------------------------------------------------------------ */

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const token = typeof data.token === 'string' ? data.token : '';
  const slug = typeof data.slug === 'string' ? data.slug : '';
  const title = typeof data.title === 'string' && data.title ? data.title : 'Your turn';
  const body = typeof data.body === 'string' && data.body ? data.body : 'Please go to the counter.';

  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: new URL('./icon-192.png', self.registration.scope).href,
    badge: new URL('./icon-192.png', self.registration.scope).href,
    // The tag is the token: a phone that was offline while the desk pressed the button twice shows
    // one card, and the newer one replaces the older instead of stacking.
    tag: typeof data.tag === 'string' && data.tag ? data.tag : `myclinic-token-${token}`,
    renotify: true,
    requireInteraction: false,
    data: { slug, token, kind: data.kind ?? 'called', url: waitingUrl(slug) },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const slug = event.notification.data?.slug ?? '';
  const target = event.notification.data?.url ?? waitingUrl(slug);

  event.waitUntil((async () => {
    // A tab that already has the app open is brought forward rather than duplicated: the patient may
    // well be looking at their card when the number is called, and a second tab of the same card is
    // a worse answer than the one in front of them.
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (!client.url.startsWith(self.registration.scope)) continue;
      if ('navigate' in client) { try { await client.navigate(target); } catch { /* focus is still better than nothing */ } }
      if ('focus' in client) return client.focus();
    }
    return self.clients.openWindow(target);
  })());
});

/** The waiting room's address, from the scope, so `/`, `/repo/` and a custom domain all work. */
function waitingUrl(slug) {
  const base = new URL('./', self.registration.scope);
  const path = slug ? `#/book/${encodeURIComponent(slug)}/waiting` : '#/';
  return new URL(path, base).href;
}
