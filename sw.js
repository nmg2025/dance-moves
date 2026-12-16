// Streams Drive videos to <video>: the page asks for stream/<fileId>, this adds the Google sign-in and
// passes the browser's byte-range request through, so clips start playing before they finish downloading.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  // App files: always ask GitHub if they changed (cheap 304), so updates land on the next open, not 10 minutes later.
  if (!url.pathname.includes('/stream/')) return e.request.method === 'GET' && e.respondWith(fetch(e.request, { cache: 'no-cache' }).catch(() => caches.match(e.request)));
  e.respondWith(stream(e.request, url));
});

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
      const [, a, b] = /bytes=(\d*)-(\d*)/.exec(range || '') || [];
      const start = a ? Number(a) : size - Number(b);
      const end = a && b ? Math.min(Number(b), size - 1) : size - 1;
      out.set('Content-Range', `bytes ${start}-${end}/${size}`);
      out.set('Content-Length', String(end - start + 1));
    } else if (res.ok) out.set('Content-Length', String(size));
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out });
}
