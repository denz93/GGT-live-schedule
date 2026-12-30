// Keeps the site itself on the device, so that it opens without a connection. The build fills in the two constants, see
// vite.config.ts. The schedule is not handled here: src/offline.ts saves it after a login and removes it at logout.
const VERSION = '__VERSION__';
const FILES = __FILES__;

// Other sites on the same github.io address share the storage, so ours have a name of their own.
const PREFIX = 'xb-site-';
const CACHE = PREFIX + VERSION;
const PATIENCE_MS = 3000;

addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => skipWaiting()));
});

addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((names) => Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== CACHE).map((n) => caches.delete(n))))
    .then(() => clients.claim()));
});

const saved = async (request) => (await caches.open(CACHE)).match(request);

/** The newest page if it comes soon, otherwise the saved one. */
async function page(request) {
  const live = fetch(request);
  live.catch(() => {});
  const late = new Promise((resolve) => setTimeout(resolve, PATIENCE_MS));
  const first = await Promise.race([live, late]).catch(() => undefined);
  return first?.ok ? first : (await saved('./')) ?? live;
}

addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(registration.scope)) return;
  event.respondWith(request.mode === 'navigate' ? page(request) : saved(request).then((r) => r ?? fetch(request)));
});
