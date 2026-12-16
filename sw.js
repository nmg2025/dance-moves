// Streams Drive videos to <video>: the page asks for stream/<fileId>, this adds the Google sign-in and
// passes the browser's byte-range request through, so clips start playing before they finish downloading.
// Also keeps a copy of the app shell so the home-screen app still opens with no signal.
const CACHE = 'moves-shell';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'logic.js', 'config.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png']
  .map((p) => new URL(p, self.registration.scope).href);

self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE)
  .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'no-cache' })))).catch(() => {}) // offline install still installs
  .then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((keys) => Promise.all(keys.filter((k) => k.startsWith('moves-') && k !== CACHE).map((k) => caches.delete(k))))
  .then(() => self.clients.claim())));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.includes('/stream/')) return e.respondWith(stream(e.request, url));
  // Only pages and shell files: anything else (dev/ clips with their Range headers) goes straight to the browser.
  if (e.request.method === 'GET' && (e.request.mode === 'navigate' || SHELL.includes(url.origin + url.pathname))) e.respondWith(app(e, url));
});

// App files: always ask GitHub if they changed (cheap 304), so updates land on the next open; the cache is only for offline.
async function app(e, url) {
  try {
    const res = await fetch(e.request, { cache: 'no-cache' });
    if (res.status === 200 && res.type === 'basic' && !res.redirected && !url.search && SHELL.includes(url.href)) {
      const copy = res.clone();
      e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy)));
    }
    return res;
  } catch {
    return (await caches.match(e.request, { cacheName: CACHE, ignoreSearch: true }))
      || (e.request.mode === 'navigate' && await caches.match(SHELL[0], { cacheName: CACHE }))
      || Response.error();
  }
}

// First and last byte the server sends for a single "bytes=a-b" / "bytes=a-" / "bytes=-n" range.
function byteRange(range, size) {
  const [, a, b] = /bytes=(\d*)-(\d*)/.exec(range || '') || [];
  if (!a) return [Math.max(0, size - Number(b)), size - 1]; // suffix longer than the file = whole file
  return [Number(a), b ? Math.min(Number(b), size - 1) : size - 1];
}

async function stream(request, url) {
  const id = url.pathname.split('/').pop();
  const headers = { Authorization: `Bearer ${url.searchParams.get('t')}` };
  const range = request.headers.get('range');
  if (range) headers.Range = range;
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media`, { headers });
  // Drive may label videos application/octet-stream; Safari only plays them with the real type.
  const out = new Headers(res.headers);
  const mime = url.searchParams.get('m');
  if (mime) out.set('Content-Type', mime);
  // Google hides Content-Range/Length from scripts (CORS), and <video> won't play a 206 without them.
  const size = Number(url.searchParams.get('s'));
  if (size) {
    out.set('Accept-Ranges', 'bytes');
    if (res.status === 206) {
      const [start, end] = byteRange(range, size);
      out.set('Content-Range', `bytes ${start}-${end}/${size}`);
      out.set('Content-Length', String(end - start + 1));
    } else if (res.ok) out.set('Content-Length', String(size));
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out });
}
