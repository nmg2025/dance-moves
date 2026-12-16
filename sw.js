// Streams Drive videos to <video>: the page asks for stream/<fileId>, this adds the Google sign-in and
// passes the browser's byte-range request through, so clips start playing before they finish downloading.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || !url.pathname.includes('/stream/')) return;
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
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out });
}
