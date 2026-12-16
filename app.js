import { CLIENT_ID, FOLDERS } from './config.js';
import * as L from './logic.js';

const API = 'https://www.googleapis.com';
const SCOPE = 'https://www.googleapis.com/auth/drive';
const META = 'dance-moves.json';
const CATALOG = 'dance-clip-study-catalog.json';
const FAKE = new URLSearchParams(location.search).has('fake'); // local preview with sample clips in dev/
const $ = (s, r = document) => r.querySelector(s);
const enc = encodeURIComponent;
const view = $('#view');

const EMPTY = () => ({ v: 1, clips: {}, moves: [] });
const clone = (x) => JSON.parse(JSON.stringify(x));
const state = {
  clips: [], meta: EMPTY(), base: EMPTY(), metaId: null, inboxId: null,
  loaded: false, error: null, uploads: [], collection: 'All', setTab: 'learn', query: '',
  loop: true, mirror: false, rate: Number(localStorage.getItem('rate') || 1), whole: false,
};

const ICON = {
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>',
  mark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16l13-8z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>',
  loop: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4"/></svg>',
  mirror: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M9 6 3 18h6zM15 6l6 12h-6z"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  back5: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5"/><path d="M4 3.5v5h5"/><text x="12" y="15.5" text-anchor="middle" font-size="7.5" font-weight="700" fill="currentColor" stroke="none">5</text></svg>',
  fwd5: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.4-5.7L20 8.5"/><path d="M20 3.5v5h-5"/><text x="12" y="15.5" text-anchor="middle" font-size="7.5" font-weight="700" fill="currentColor" stroke="none">5</text></svg>',
  expand: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
  shrink: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>',
  me: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="7" r="3.5"/><path d="M5 21a7 7 0 0 1 14 0"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
};

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 2600);
}

// ---------- Google sign-in (OAuth implicit flow: a redirect, which works inside a home-screen web app)
const tokExp = () => JSON.parse(localStorage.getItem('tok') || 'null')?.exp || 0;
function token() {
  const t = JSON.parse(localStorage.getItem('tok') || 'null');
  return t && t.exp > Date.now() + 60_000 ? t.v : null;
}
let uploading = 0;
// Returns false when it won't leave: offline (a home-screen app would be stranded), mid-upload (it would die),
// or a quiet renewal already failed this session (it would loop).
function signIn(prompt) {
  if (navigator.onLine === false || (prompt && (uploading || sessionStorage.getItem('authError')))) return false;
  const p = new URLSearchParams({
    client_id: CLIENT_ID, redirect_uri: location.origin + location.pathname, response_type: 'token',
    scope: SCOPE, include_granted_scopes: 'true', state: location.hash.startsWith('#/') ? location.hash : '#/',
  });
  if (prompt) p.set('prompt', prompt);
  if (localStorage.getItem('acct')) p.set('login_hint', localStorage.getItem('acct')); // quiet sign-in fails with several Google accounts otherwise
  if (trim && $('#nm') && L.parseRoute(location.hash).view === 'trim') {
    sessionStorage.setItem('draft', JSON.stringify({ hash: location.hash, name: $('#nm').value, note: $('#nt').value, start: trim.start, end: trim.end, status: trim.status }));
  }
  location.href = `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
  return true;
}
function takeTokenFromUrl() {
  if (!/access_token=|error=/.test(location.hash)) return;
  const p = new URLSearchParams(location.hash.slice(1));
  if (p.get('access_token')) {
    localStorage.setItem('tok', JSON.stringify({ v: p.get('access_token'), exp: Date.now() + Number(p.get('expires_in') || 3600) * 1000 }));
    localStorage.setItem('signedIn', '1');
    sessionStorage.removeItem('triedSilent');
    sessionStorage.removeItem('authError');
  } else sessionStorage.setItem('authError', p.get('error'));
  history.replaceState(null, '', location.pathname + location.search + (p.get('state') || '#/'));
}

async function api(path, opts = {}) {
  const t = token();
  const signinError = () => new Error(signIn('none') ? 'signin' : 'Not signed in to Google');
  if (!t) throw signinError();
  const r = await fetch(path.startsWith('http') ? path : API + path, { ...opts, headers: { Authorization: `Bearer ${t}`, ...(opts.headers || {}) } });
  if (r.status === 401) { localStorage.removeItem('tok'); throw signinError(); }
  if (!r.ok) throw Object.assign(new Error(`Google Drive said ${r.status}: ${(await r.text()).slice(0, 160)}`), { status: r.status });
  return r;
}

// ---------- Library: every video under the Drive folder; subfolders become collections
async function listChildren(id) {
  const out = [];
  let pageToken = '';
  do {
    const q = encodeURIComponent(`'${id}' in parents and trashed=false`);
    const fields = 'nextPageToken,files(id,name,mimeType,createdTime,size,thumbnailLink,videoMediaMetadata(durationMillis))';
    const r = await (await api(`/drive/v3/files?q=${q}&pageSize=1000&fields=${fields}${pageToken ? `&pageToken=${pageToken}` : ''}`)).json();
    out.push(...r.files);
    pageToken = r.nextPageToken;
  } while (pageToken);
  return out;
}

async function loadClips() {
  if (FAKE) {
    const files = await (await fetch('dev/clips.json')).json();
    const cat = await fetch('dev/catalog.json').then((r) => r.json(), () => null).catch(() => null);
    return { clips: L.applyCatalog(L.mergeClips(files.map((f) => L.toClip(f, f.collection))), cat), inboxId: null };
  }
  let inboxId = null;
  const walk = async (id, collection, depth, first) => {
    const kids = await listChildren(id);
    const found = await Promise.all(kids.map(async (f) => {
      if (f.mimeType === 'application/vnd.google-apps.folder') {
        if (first && depth === 0 && f.name === 'Inbox') inboxId = f.id;
        return depth < 3 ? walk(f.id, `${collection} › ${f.name}`, depth + 1, first) : [];
      }
      const v = L.videoFile(f);
      return v ? [L.toClip(v, collection)] : [];
    }));
    return found.flat();
  };
  // An extra folder that's gone or no longer shared counts as empty; anything else fails the whole load.
  const perFolder = await Promise.all(FOLDERS.map(([id, label], i) => walk(id, label, 0, i === 0).catch((e) => {
    if (i && [403, 404].includes(e.status)) return [];
    throw e;
  })));
  return { clips: L.applyCatalog(L.mergeClips(perFolder.flat()), await readCatalog()), inboxId };
}

// Codex's study catalog: titles and study moments. Optional, so any failure just means no catalog.
async function readCatalog() {
  try {
    const q = enc(`name='${CATALOG}' and trashed=false and 'me' in owners`);
    const id = (await (await api(`/drive/v3/files?q=${q}&fields=files(id)&orderBy=modifiedTime desc`)).json()).files[0]?.id;
    return id ? await (await api(`/drive/v3/files/${id}?alt=media`)).json() : null;
  } catch { return null; }
}

// The moves file as it is on Drive now. A failed or unreadable read throws, so nothing gets overwritten.
async function readRemote() {
  if (FAKE) return { metaId: 'fake', meta: JSON.parse(localStorage.getItem('fakeMeta') || 'null') || EMPTY() };
  // Found by name anywhere in My Drive, so reorganising folders never loses it. Search can lag behind a new file.
  const q = enc(`name='${META}' and trashed=false and 'me' in owners`);
  let metaId = (await (await api(`/drive/v3/files?q=${q}&fields=files(id)&orderBy=modifiedTime desc`)).json()).files[0]?.id;
  if (!metaId && state.metaId) { // never write into a trashed file: trashed or gone = no file
    const f = await api(`/drive/v3/files/${state.metaId}?fields=trashed`).then((r) => r.json(), (e) => { if (e.status === 404) return { trashed: true }; throw e; });
    if (!f.trashed) metaId = state.metaId;
  }
  if (!metaId) return { metaId: null, meta: EMPTY() };
  const r = await api(`/drive/v3/files/${metaId}?alt=media`, { cache: 'no-store' }).catch((e) => { if (e.status === 404) return null; throw e; });
  if (!r) return { metaId: null, meta: EMPTY() };
  const meta = await r.json();
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) throw new Error(`${META} isn’t readable`);
  return { metaId, meta: { ...EMPTY(), ...meta } };
}

// Local copy of the library and any unsaved edits, so the app opens instantly and edits survive reloads and sign-in redirects.
const CACHE = FAKE ? 'lib-fake' : 'lib';
function persist() {
  const { clips, meta, base, metaId, inboxId } = state;
  try { localStorage.setItem(CACHE, JSON.stringify({ clips, meta, base, metaId, inboxId })); } catch {
    try { localStorage.setItem(CACHE, JSON.stringify({ meta, base, metaId })); } catch { /* storage full: Drive still has the last save */ }
  }
}
const dirty = () => L.stable(state.meta) !== L.stable(state.base);
// Drive reads and writes of the moves file take turns, so a merge never works from a stale base.
let chain = Promise.resolve();
function locked(fn) {
  const p = chain.then(fn);
  chain = p.catch(() => {});
  return p;
}

function shuffleFeed() {
  state.order = L.feedOrder(items().map((i) => i.key), JSON.parse(localStorage.getItem('seen') || '{}'));
}
// What a list screen shows; thumbnail links change on every load.
const look = () => L.stable([state.clips.map(({ thumbnailLink, ...c }) => c), state.meta, [...(state.order || [])]]);
let refreshed = false;
// Background by default: never redraws a playing clip or the trimmer, nor a list that looks the same. force = the user asked.
async function refresh(reshuffle = false, force = false) {
  const was = state.loaded;
  const before = look();
  try {
    const { clips, inboxId } = await loadClips();
    await locked(async () => {
      const { metaId, meta } = await readRemote();
      Object.assign(state, { clips, inboxId, meta: L.syncMerge(state.base, state.metaId, state.meta, meta, metaId), metaId, base: meta, loaded: true, error: null });
      persist();
    });
    if (dirty()) saveMeta();
    if (reshuffle || !state.order) shuffleFeed();
    if (!FAKE && !localStorage.getItem('acct')) {
      api('/drive/v3/about?fields=user(emailAddress)').then((r) => r.json())
        .then((j) => j.user?.emailAddress && localStorage.setItem('acct', j.user.emailAddress)).catch(() => {});
    }
  } catch (e) {
    if (was) { if (e.message !== 'signin') toast('Couldn’t reach Drive'); return; }
    if (e.message !== 'signin') state.error = e.message;
    return render();
  }
  const first = !refreshed; // cached thumbnail links may have expired
  refreshed = true;
  if (force || !was) return render();
  if (['play', 'trim'].includes(L.parseRoute(location.hash).view)) return;
  if (document.activeElement?.id === 'q') { $('#setlist').innerHTML = setList(); return; } // don't take the search field away mid-word
  if (first || look() !== before) render();
}

// ---------- Saving moves and notes: merged into the one JSON file, so the phone and laptop don't undo each other
let saveTimer, failing = false;
function saveMeta() {
  persist();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 600);
}
function flush() {
  clearTimeout(saveTimer);
  saveTimer = null;
  return locked(writeMeta);
}
async function writeMeta() {
  if (!dirty()) return;
  try {
    const local = clone(state.meta);
    const remote = await readRemote();
    const merged = L.syncMerge(state.base, state.metaId, local, remote.meta, remote.metaId);
    let id = remote.metaId; // state.metaId and state.base change together, only once Drive has the file
    const body = JSON.stringify(merged, null, 1);
    if (FAKE) localStorage.setItem('fakeMeta', body);
    else if (id) {
      await api(`/upload/drive/v3/files/${id}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body });
    } else {
      const b = `moves${Math.random().toString(36).slice(2)}`;
      const head = JSON.stringify({ name: META, mimeType: 'application/json' }); // My Drive root
      const multipart = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${head}\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${b}--`;
      const r = await (await api('/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body: multipart })).json();
      id = r.id;
    }
    // Edits made while this was on its way stay on top, still unsaved.
    state.meta = L.mergeMeta(local, state.meta, merged);
    state.base = merged;
    state.metaId = id;
    failing = false;
    persist();
    if (dirty()) saveMeta();
  } catch (e) {
    if (!failing && e.message !== 'signin') toast('Couldn’t save to Drive. Retrying…'); // keep the change: try again until it lands
    failing = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 5000);
  }
}
const flushIfDirty = () => { if (dirty()) flush(); };
window.addEventListener('pagehide', flushIfDirty);
window.addEventListener('online', flushIfDirty);

// ---------- Uploading from the phone (Photos or the Files app's Google Drive) into the Inbox subfolder
// Re-sends the same range to the same session on a network error, 429 or 5xx: 5 tries, 1-2-4-8 s apart.
async function putChunk(session, file, s, e) {
  for (let i = 0; ; i++) {
    const res = await fetch(session, { method: 'PUT', headers: { 'Content-Range': `bytes ${s}-${e}/${file.size}` }, body: file.slice(s, e + 1) }).catch(() => null);
    if (res && (res.ok || res.status === 308)) return;
    if ((res && res.status !== 429 && res.status < 500) || i === 4) throw new Error(res ? `upload stopped (${res.status})` : 'upload stopped (no connection)');
    await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
  }
}
async function upload(files, me = false) {
  uploading++;
  let added = 0;
  try {
    for (const file of files) {
      const sizes = new Map();
      const add = (key, size) => sizes.set(key, [...(sizes.get(key) || []), size]);
      state.clips.forEach((c) => (c.copies || [c]).forEach((k) => add(c.key, k.size)));
      state.uploads.forEach((u) => { if (!u.error) add(u.key, u.size); });
      const { name, exists } = L.uploadName(file.name, file.size, sizes);
      if (exists) { toast('Already in your clips'); if (me) setMe(L.clipKey(name), true); continue; }
      const u = { name, key: L.clipKey(name), size: file.size, pct: 0, file, me };
      state.uploads.push(u);
      renderUploads();
      try {
        if (!token()) throw new Error('signin'); // no redirect: it would kill the uploads still running
        const r = await api('/upload/drive/v3/files?uploadType=resumable&fields=id', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': file.type || 'video/mp4', 'X-Upload-Content-Length': String(file.size) },
          body: JSON.stringify({ name, parents: [state.inboxId || FOLDERS[0][0]] }),
        });
        const session = r.headers.get('Location');
        for (const [s, e] of L.chunks(file.size)) {
          await putChunk(session, file, s, e);
          u.pct = Math.round(((e + 1) / file.size) * 100);
          renderUploads();
        }
        u.done = true;
        delete u.file;
        added++;
        if (me) setMe(u.key, true);
      } catch (e) {
        u.error = ['signin', 'Not signed in to Google'].includes(e.message) ? 'sign in again' : e.message;
      }
      renderUploads();
    }
  } finally { uploading--; }
  await refresh();
  if (added) toast(added === 1 ? 'Added to Drive' : `${added} videos added to Drive`);
}

// ---------- Playback source
// Ready at once, so the tap that opened the clip still counts as the gesture that lets it play; else null.
function streamSrc(clip) {
  if (FAKE) return `dev/${clip.name}`;
  if (navigator.serviceWorker?.controller) {
    return `stream/${clip.id}?m=${encodeURIComponent(clip.mimeType)}&s=${clip.size || ''}&t=${encodeURIComponent(token() || '')}`;
  }
  return null;
}
async function videoSrc(clip) {
  // No service worker yet: download the whole clip first (they're small) and play it from memory.
  const blob = await (await api(`/drive/v3/files/${clip.id}?alt=media`)).blob();
  return URL.createObjectURL(new Blob([blob], { type: clip.mimeType }));
}

// ---------- Views
const items = () => L.buildItems(state.clips, state.meta);
const clipOf = (key) => state.clips.find((c) => c.key === key);
const ME = 'Me dancing';
const isMe = (key) => !!state.meta.clips?.[key]?.me;
function setMe(key, on) {
  const info = { ...(state.meta.clips?.[key] || {}) };
  if (on) info.me = true; else delete info.me;
  state.meta.clips = { ...state.meta.clips, [key]: info };
  saveMeta();
}
const nameOf = (c) => state.meta.clips?.[c.key]?.name || c.title;
const href = (it) => (it.kind === 'move' ? `#/play/${enc(it.clipId)}/${enc(it.key)}` : `#/play/${enc(it.clipId)}`);

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const firstLine = (s) => (s || '').split('\n').find((x) => x.trim())?.trim() || '';
function thumb(clip, cls = 'thumb', extra = '', size = 600) {
  const img = clip?.thumbnailLink ? `<img src="${L.esc(clip.thumbnailLink.replace(/=s\d+$/, `=s${size}`))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : '';
  return `<span class="${cls}"><span class="initial" aria-hidden="true">${L.esc((clip?.title || '?')[0])}</span>${img}${extra}</span>`;
}

function statusButtons(it) {
  return `<div class="row status">
    <button class="${it.status === 'know' ? 'filled' : 'glass'}" style="${it.status === 'know' ? 'color: var(--on-tint)' : ''}" data-act="status" data-key="${L.esc(it.key)}" data-s="know" aria-pressed="${it.status === 'know'}">${ICON.check}I know it</button>
    <button class="${it.status === 'learn' ? 'filled' : 'glass'}" style="${it.status === 'learn' ? 'color: var(--on-tint)' : ''}" data-act="status" data-key="${L.esc(it.key)}" data-s="learn" aria-pressed="${it.status === 'learn'}">${ICON.mark}Want to learn</button>
  </div>`;
}

function feedView() {
  const all = items();
  const cols = ['All', ME, ...new Set(state.clips.map((c) => c.collection))];
  const rank = (i) => state.order?.get(i.key) ?? -1; // not shuffled yet = new: on top
  const shown = all.slice().sort((a, b) => rank(a) - rank(b)).filter((i) => state.collection === 'All' || (state.collection === ME ? isMe(i.clipId) : i.collection === state.collection));
  const learn = all.filter((i) => i.status === 'learn').length;
  return `<header class="top"><h1>Feed</h1><a class="circle glass" href="#/clips" aria-label="Add clips">${ICON.plus}</a></header>
  <div class="chips">${cols.map((c) => `<button class="pill small ${c === state.collection ? 'on' : 'glass'}" data-act="col" data-c="${L.esc(c)}">${L.esc(c)}</button>`).join('')}</div>
  ${learn ? `<a class="box" href="#/set" style="flex-direction: row; align-items: center; color: var(--label)"><span class="circle filled" style="width: 36px; height: 36px; border-radius: 10px">${ICON.mark}</span><span style="flex: 1"><span class="name" style="display: block">${learn} move${learn === 1 ? '' : 's'} to learn</span><span class="sub">Open your Move Set</span></span><span style="color: var(--tint); font-weight: 600">Go</span></a>` : ''}
  ${!shown.length && state.collection === ME ? '<div class="center muted">No clips of you yet. Open a clip and tap Me, or use Add me dancing in Clips.</div>' : ''}
  ${shown.length ? shown.map((it) => {
    const c = clipOf(it.clipId);
    const badge = it.kind === 'move' ? `Move · ${L.fmt(it.start)}–${L.fmt(it.end)}` : L.esc(it.collection);
    return `<article class="card">
      <a href="${href(it)}" aria-label="Play ${L.esc(it.name)}">${thumb(c, 'thumb', `<span class="badge">${badge}</span><span class="play">${ICON.play}</span>`)}</a>
      <div class="body"><div><div class="name">${L.esc(it.name)}</div><div class="sub">${it.kind === 'move' ? `From ${L.esc(nameOf(c))}` : `${L.esc(it.collection)} · ${plural(movesIn(it.clipId).length, 'marked move')}${c.moments?.length ? ` · ${plural(c.moments.length, 'study moment')}` : ''}`}</div></div>${statusButtons(it)}</div>
    </article>`;
  }).join('') : state.collection === ME ? '' : '<div class="center muted">No clips yet. Add some from the Clips tab.</div>'}`;
}

const movesIn = (clipId) => (state.meta.moves || []).filter((m) => m.clipId === clipId).sort((a, b) => a.start - b.start);

// Just the results, so typing in search doesn't rebuild (and unfocus) the search field.
function setList() {
  const q = state.query.toLowerCase();
  const list = items().filter((i) => i.status === state.setTab && (!q || i.name.toLowerCase().includes(q)));
  const groups = {};
  list.forEach((i) => (groups[i.collection] ||= []).push(i));
  return Object.keys(groups).length ? Object.entries(groups).map(([g, its]) => `<div class="group-title"><span>${L.esc(g)}</span><span>${its.length}</span></div>
    <div class="list">${its.map((it) => `<a class="item" href="${href(it)}">${thumb(clipOf(it.clipId), 'mini', '', 160)}
      <span class="grow"><span class="name" style="display: block; font-weight: 400">${L.esc(it.name)}</span><span class="sub" style="display: block">${it.kind === 'move' ? `${L.fmt(it.start)}–${L.fmt(it.end)} · ${L.esc(firstLine(it.note) || nameOf(clipOf(it.clipId)))}` : L.esc(firstLine(it.note)) || 'Whole clip'}</span></span>
      <span class="circle glass" style="width: 34px; height: 34px" aria-hidden="true"><svg viewBox="0 0 24 24" style="width: 14px; height: 14px; fill: currentColor; stroke: none"><path d="M7 4v16l13-8z"/></svg></span></a>`).join('')}</div>`).join('')
    : `<div class="center muted">${state.setTab === 'know' ? 'Tap “I know it” on a clip or move and it lands here.' : 'Tap “Want to learn” on a clip or move and it lands here.'}</div>`;
}
function setView() {
  const all = items();
  const n = (s) => all.filter((i) => i.status === s).length;
  return `<header class="top"><h1>Move Set</h1></header>
  <div class="seg glass" role="group" aria-label="Which moves">
    <button data-act="settab" data-t="know" aria-pressed="${state.setTab === 'know'}">I know · ${n('know')}</button>
    <button data-act="settab" data-t="learn" aria-pressed="${state.setTab === 'learn'}">Want to learn · ${n('learn')}</button>
  </div>
  <label class="search glass">${ICON.search}<input id="q" type="search" placeholder="Search" value="${L.esc(state.query)}" aria-label="Search moves"></label>
  <div id="setlist">${setList()}</div>`;
}

function clipsView() {
  const groups = {};
  const mine = state.clips.filter((c) => isMe(c.key));
  if (mine.length) groups[ME] = mine;
  state.clips.forEach((c) => (groups[c.collection] ||= []).push(c));
  return `<header class="top"><h1>Clips</h1><button class="circle glass" data-act="refresh" aria-label="Check Drive for new clips">${ICON.refresh}</button></header>
  <label class="pill filled" style="width: 100%; color: var(--on-tint)">${ICON.plus}Add videos<input id="file" type="file" accept="video/*" multiple hidden></label>
  <label class="pill glass" style="width: 100%; margin-top: 10px">${ICON.me}Add me dancing<input id="fileme" type="file" accept="video/*" multiple hidden></label>
  <div id="uploads"></div>
  <div class="box"><p><b>From iPhone Photos:</b> tap Add videos, then Photo Library.</p><p><b>From Google Drive:</b> tap Add videos, then Browse › Google Drive. Or put the video anywhere inside Drive’s Swing Dance folder.</p><p><b>From Instagram or TikTok:</b> send the link to Grok Bot. It lands in Inbox and shows up here.</p></div>
  ${Object.entries(groups).map(([g, cs]) => `<div class="group-title"><span>${L.esc(g)}</span><span>${cs.length}</span></div>
    <div class="grid">${cs.map((c) => `<a class="tile" href="#/play/${enc(c.key)}">${thumb(c, 'thumb', movesIn(c.key).length ? `<span class="badge">${plural(movesIn(c.key).length, 'move')}</span>` : '', 400)}<span style="font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">${L.esc(nameOf(c))}</span></a>`).join('')}</div>`).join('')}`;
}

function renderUploads() {
  const box = $('#uploads');
  if (!box) return;
  box.innerHTML = state.uploads.map((u, i) => (u.done && !u.error ? '' : `<div class="box"><div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 15px"><span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap">${L.esc(u.name)}</span><span class="muted">${u.error ? L.esc(u.error) : `${u.pct}%`}</span>${u.error && u.file ? `<button class="pill small glass" data-act="retryup" data-i="${i}">Try again</button>` : ''}</div><div class="bar"><div style="width: ${u.pct}%"></div></div></div>`)).join('');
}

// Controls drawn on the video itself, like any video site: tap to show, double-tap a side to skip 5 s.
const overlay = () => `<div class="ov show" id="ov">
    <div class="mid"><button class="oc" data-act="skip" data-d="-5" aria-label="Back 5 seconds">${ICON.back5}</button><button class="oc ocbig" id="pp" aria-label="Play">${ICON.play}</button><button class="oc" data-act="skip" data-d="5" aria-label="Forward 5 seconds">${ICON.fwd5}</button></div>
    <div class="bot"><span id="cur">0:00</span><div class="scrub"><div class="marks" id="marks"></div><input id="seek" type="range" min="0" max="1" step="0.05" value="0" aria-label="Position"></div><span id="dur"></span>
      <button class="oc sm" data-act="cyclerate" id="rt" aria-label="Speed">${state.rate}×</button><button class="oc sm" data-act="fs" id="fsb" aria-label="Full screen">${ICON.expand}</button></div>
  </div>`;

const speeds = () => `<div class="seg glass" role="group" aria-label="Speed">${[0.25, 0.5, 0.75, 1].map((r) => `<button data-act="rate" data-r="${r}" aria-pressed="${state.rate === r}">${r}×</button>`).join('')}</div>`;

function playerView(clip, move) {
  const ms = movesIn(clip.key);
  const it = move ? items().find((i) => i.key === move.id) : items().find((i) => i.key === clip.key);
  const ck = enc(clip.key);
  return `<div class="stage"><video id="v" playsinline preload="auto"></video>${poster(clip)}${overlay()}
    <div class="nav"><a class="circle glass" href="${L.esc(listHash)}" data-nav="back" aria-label="Back">${ICON.back}</a><a class="pill glass" href="#/trim/${ck}${move ? `/${enc(move.id)}` : ''}">${move?.moment ? 'Save as my move' : move ? 'Edit move' : 'Mark a move'}</a></div></div>
  <div class="panel">
    <div><h2>${L.esc(move ? move.name : nameOf(clip))}</h2><div class="sub">${move ? `From ${L.esc(nameOf(clip))} · ${L.fmt(move.start)}–${L.fmt(move.end)}` : `${L.esc(clip.collection)} · <button class="tap" data-act="rename" style="color: var(--tint); font-size: 13px">Rename</button>`}</div></div>
    ${move ? `<div class="seg glass" role="group" aria-label="What to play"><button data-act="whole" data-w="1" aria-pressed="${state.whole}">Whole clip</button><button data-act="whole" data-w="0" aria-pressed="${!state.whole}">Just the move · ${Math.round(move.end - move.start)}s</button></div>` : ''}
    <div class="transport">
      <div class="side"><button class="round ${state.loop ? 'on' : 'glass'}" data-act="loop" aria-pressed="${state.loop}" aria-label="Loop">${ICON.loop}</button>Loop</div>
      <div class="side"><button class="round ${state.mirror ? 'on' : 'glass'}" data-act="mirror" aria-pressed="${state.mirror}" aria-label="Mirror">${ICON.mirror}</button>Mirror</div>
      <div class="side"><button class="round ${isMe(clip.key) ? 'on' : 'glass'}" data-act="me" aria-pressed="${isMe(clip.key)}" aria-label="Me dancing">${ICON.me}</button>Me</div>
    </div>
    ${speeds()}
    <div class="label">Moves in this clip</div>
    <div class="wrap">
      <a class="pill small ${move ? 'glass' : 'on'}" href="#/play/${ck}" data-nav="replace">Whole clip</a>
      ${ms.map((m) => `<a class="pill small ${move?.id === m.id ? 'on' : 'glass'}" href="#/play/${ck}/${enc(m.id)}" data-nav="replace"><svg viewBox="0 0 24 24" style="width: 11px; height: 11px; fill: currentColor; stroke: none" aria-hidden="true"><path d="M7 4v16l13-8z"/></svg>${L.esc(m.name)}</a>`).join('')}
      <a class="pill small" style="border: 1px dashed var(--secondary); color: var(--tint)" href="#/trim/${ck}">+ Mark a move</a>
    </div>
    ${clip.moments?.length ? `<div class="label">Study moments</div>
    <div class="wrap">${clip.moments.map((m) => `<a class="pill small ${move?.id === m.id ? 'on' : 'glass'}" href="#/play/${ck}/${enc(m.id)}" data-nav="replace"><svg viewBox="0 0 24 24" style="width: 11px; height: 11px; fill: currentColor; stroke: none" aria-hidden="true"><path d="M7 4v16l13-8z"/></svg>${L.fmt(m.start)} ${L.esc(m.name)}</a>`).join('')}</div>` : ''}
    ${it ? `<div class="form"><label class="note">Note<textarea id="pn" rows="2" data-kind="${it.kind}" data-key="${L.esc(it.key)}" placeholder="Counts, cues, what to watch">${L.esc(it.note)}</textarea></label></div>
    ${statusButtons(it)}` : ''}
  </div>`;
}
// The thumbnail until the first frame shows, so the player isn't a black box (an <img> keeps referrerpolicy).
const poster = (clip) => (clip.thumbnailLink ? `<img class="poster" id="poster" src="${L.esc(clip.thumbnailLink.replace(/=s\d+$/, '=s800'))}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : '');
const grow = (t) => { if (t) { t.style.height = 'auto'; t.style.height = `${t.scrollHeight}px`; } };

// Full screen, as in Photos: the video fills the screen; strip, ends and transport float over its foot.
function trimView(clip, move) {
  const ck = enc(clip.key);
  const end = (e, k) => `<div class="end"><button data-act="nudge" data-e="${e}" data-d="-0.1" aria-label="${k} earlier">−</button><button data-act="setend" data-e="${e}"><small>Set ${k.toLowerCase()}</small><span id="${e}v"></span></button><button data-act="nudge" data-e="${e}" data-d="0.1" aria-label="${k} later">+</button></div>`;
  const title = move ? 'Edit move' : 'New move';
  return `<div class="stage trim"><video id="v" playsinline preload="auto"></video>${poster(clip)}
    <div class="ov show" id="ov"><div class="tp">
      <div class="strip" id="strip"><i class="sel" id="sel"></i><i class="ph" id="ph"></i>
        <span class="hd" id="hs" data-e="s" role="slider" tabindex="0" aria-label="Move start" aria-valuemin="0"></span>
        <span class="hd" id="he" data-e="e" role="slider" tabindex="0" aria-label="Move end" aria-valuemin="0"></span><b class="bub" id="bub" aria-hidden="true"></b></div>
      <div class="ctl">${end('s', 'Start')}${end('e', 'End')}
        <div class="tools"><button data-act="cyclerate" id="rt" aria-label="Speed">${state.rate}×</button><span id="cur">0:00</span><button id="pp" aria-label="Play">${ICON.play}</button><button data-act="preview" id="lm" aria-pressed="false">Loop move</button><button data-act="details">Details</button></div></div>
    </div></div>
    <div class="nav"><a class="pill glass" href="#/play/${ck}${move ? `/${enc(move.id)}` : ''}" data-nav="cancel">Cancel</a><button class="pill filled" style="color: var(--on-tint)" data-act="${move ? 'save' : 'details'}">Save</button></div>
    <div class="scrim" id="scrim" data-act="close" hidden></div>
    <div class="sheet" id="sheet" role="dialog" aria-label="${title}" tabindex="-1" inert>
      <div class="grab" id="grab"><h2>${title}</h2></div>
      <div class="form">
        <label>Name<input id="nm" value="${L.esc(move?.name || '')}" placeholder="Name this move" autocomplete="off"></label>
        <div class="field"><div class="seg glass" role="group" aria-label="Status"><button data-act="tstat" data-s="know" aria-pressed="${move?.status === 'know'}">I know it</button><button data-act="tstat" data-s="learn" aria-pressed="${!move || move.status === 'learn'}">Want to learn</button></div></div>
        <label class="note">Note<textarea id="nt" rows="2" placeholder="Counts, cues, what to watch">${L.esc(move?.note || '')}</textarea></label>
      </div>
      <button class="pill filled" style="color: var(--on-tint)" data-act="save">Save move</button>
      ${move ? '<button class="danger" data-act="delete">Delete move</button>' : ''}
    </div></div>`;
}

// ---------- Player wiring (shared by player and trimmer)
let playing = null; // { v, start, end, bounded() }
let dragged = 0; // when a trim-strip drag ended: the click that follows it isn't a tap on the video
// loops: whether "just the move" starts over at its end. auto: controls show and hide by themselves (the trimmer's stay put).
async function wireVideo(clip, { start = 0, end = null, bounded = () => false, autoplay = false, loops = () => state.loop, auto = true }) {
  const v = $('#v');
  const seek = $('#seek');
  const pp = $('#pp');
  const cur = $('#cur'), dur = $('#dur'), ph = $('#ph');
  playing = { v, start, end, bounded };
  v.defaultPlaybackRate = v.playbackRate = state.rate; // a new src resets the rate to the default
  v.style.transform = state.mirror ? 'scaleX(-1)' : '';
  const lo = () => (playing.bounded() ? playing.start : 0);
  const hi = () => (playing.bounded() ? playing.end : v.duration || 0);
  const text = (el, t) => { if (el && el.textContent !== t) el.textContent = t; };
  let shownPaused = null;
  // Runs every frame: only touch the DOM on a change, else the Play button is rebuilt under his finger and taps drop.
  const sync = () => {
    if (seek) { seek.min = lo(); seek.max = hi(); seek.value = v.currentTime; }
    text(cur, L.fmt(v.currentTime, playing.bounded()));
    text(dur, L.fmt(hi(), playing.bounded()));
    if (ph && v.duration) ph.style.left = `${(v.currentTime / v.duration) * 100}%`;
    if (v.paused === shownPaused) return;
    shownPaused = v.paused;
    pp.innerHTML = v.paused ? ICON.play : ICON.pause;
    pp.setAttribute('aria-label', v.paused ? 'Play' : 'Pause');
  };
  playing.sync = sync;
  const tick = () => {
    if (playing?.v !== v) return;
    if (!v.paused && playing.bounded()) {
      const act = L.moveTick(v.currentTime, playing.start, playing.end, loops());
      if (act === 'restart') v.currentTime = playing.start;
      if (act === 'stop') { v.pause(); v.currentTime = playing.end; }
    }
    sync();
    requestAnimationFrame(tick);
  };
  v.addEventListener('loadedmetadata', () => {
    if (playing.end == null) playing.end = v.duration;
    if (playing.bounded() || start) v.currentTime = start;
    drawMarks();
    sync();
  });
  // A move that ends at the clip's end gets here instead of moveTick's restart.
  v.addEventListener('ended', () => { if (loops()) { v.currentTime = lo(); v.play().catch(() => {}); } });
  // One seek in flight at a time; the latest wanted position follows, so dragging doesn't stutter on iPhone.
  let seeking = false, want = null;
  playing.seekTo = (t) => {
    want = t;
    if (seeking || !v.readyState) return;
    seeking = true;
    v.currentTime = want;
    want = null;
  };
  v.addEventListener('seeked', () => { seeking = false; if (want != null) playing.seekTo(want); $('#poster')?.remove(); });
  v.addEventListener('playing', () => $('#poster')?.remove());
  v.addEventListener('error', () => {
    if (playing?.v !== v || !v.getAttribute('src')) return; // render() took the src away
    if (!FAKE && tokExp() - Date.now() < 60_000 && signIn('none')) return; // Drive refused an expired sign-in: renew, come back here
    toast('Couldn’t play this clip');
  });
  const ov = $('#ov');
  let hideT, lastTap = 0;
  const show = (stay) => {
    ov.classList.add('show');
    clearTimeout(hideT);
    if (auto && !stay && !v.paused) hideT = setTimeout(() => ov.classList.remove('show'), 2500);
  };
  playing.skip = (d) => { v.currentTime = Math.min(Math.max(v.currentTime + d, lo()), Math.max(lo(), hi() - 0.05)); if (auto) show(); };
  v.addEventListener('play', () => {
    if (auto) show();
    const seen = JSON.parse(localStorage.getItem('seen') || '{}');
    seen[clip.key] = Date.now();
    localStorage.setItem('seen', JSON.stringify(seen));
  });
  v.addEventListener('pause', () => auto && show(true));
  ov.addEventListener('pointerdown', (e) => { if (e.target.closest('button, input')) show(); });
  ov.addEventListener('click', (e) => {
    if (e.target !== ov && !e.target.classList.contains('mid')) return; // a control handles itself
    const now = Date.now();
    if (now - dragged < 400) return;
    if (now - lastTap < 300) {
      lastTap = 0;
      if (!auto) ov.classList.toggle('show'); // the first tap of the two toggled them: put them back
      const r = ov.getBoundingClientRect();
      return playing.skip(e.clientX < r.left + r.width / 2 ? -5 : 5);
    }
    lastTap = now;
    if (ov.classList.contains('show')) { clearTimeout(hideT); ov.classList.remove('show'); } else show();
  });
  pp.addEventListener('click', () => {
    if (playing.bounded() && v.currentTime >= playing.end - 0.05) v.currentTime = playing.start;
    if (v.paused) v.play().catch(() => {}); else v.pause();
  });
  seek?.addEventListener('input', () => { v.currentTime = Number(seek.value); });
  requestAnimationFrame(tick);
  const use = (src) => { v.src = src; if (autoplay) v.play().catch(() => {}); }; // blocked: the Play button stays
  const now = streamSrc(clip);
  if (now) return use(now); // no await before this: it must run inside the tap
  try {
    use(await videoSrc(clip));
  } catch (e) {
    if (e.message !== 'signin') toast('Couldn’t load this clip from Drive');
  }
}

function drawMarks() {
  const box = $('#marks');
  const v = playing?.v;
  if (!box || !v?.duration) return;
  const d = v.duration;
  const route = L.parseRoute(location.hash);
  const pct = (x) => `${(x / d) * 100}%`;
  if (playing.bounded()) { box.innerHTML = ''; return; } // the slider already spans just the move
  box.innerHTML = movesIn(route.clipId).map((m) => `<i class="${m.id === route.moveId ? 'cur' : ''}" style="left: ${pct(m.start)}; width: ${pct(m.end - m.start)}"></i>`).join('');
}

// Trimmer state lives here while the trim view is open.
let trim = null;
function showTrim() {
  $('#sv').textContent = L.fmt(trim.start, true);
  $('#ev').textContent = L.fmt(trim.end, true);
  playing.start = trim.start;
  playing.end = trim.end;
  const d = playing.v.duration;
  if (d) {
    const pct = (x) => `${(x / d) * 100}%`;
    Object.assign($('#sel').style, { left: pct(trim.start), width: pct(trim.end - trim.start) });
    for (const [h, x] of [[$('#hs'), trim.start], [$('#he'), trim.end]]) {
      h.style.left = pct(x);
      h.setAttribute('aria-valuemax', d.toFixed(1));
      h.setAttribute('aria-valuenow', x);
      h.setAttribute('aria-valuetext', L.fmt(x, true));
    }
  }
}
// Move one end ("s" or "e") to t, carrying the other end along if it passes it, and show that frame.
function setEnd(which, t) {
  [trim.start, trim.end] = L.moveEnd([trim.start, trim.end], which, t, playing.v.duration);
  playing.seekTo(which === 's' ? trim.start : trim.end);
  showTrim();
}
const nudge = (d) => setEnd(d.e, (d.e === 's' ? trim.start : trim.end) + Number(d.d));
// The trim strip: drag a handle to move that end, press or drag the track to scrub, arrow keys nudge a focused handle.
function wireStrip() {
  const strip = $('#strip');
  const stage = strip.closest('.stage');
  const bub = $('#bub');
  const v = playing.v;
  const at = (x) => {
    const r = strip.getBoundingClientRect();
    return Math.min(1, Math.max(0, (x - r.left) / r.width)) * (v.duration || 0);
  };
  // The dragged end's time, above its handle but never off the screen.
  const bubble = () => {
    const t = drag === 's' ? trim.start : trim.end;
    bub.textContent = L.fmt(t, true);
    const r = strip.getBoundingClientRect(), w = bub.offsetWidth / 2;
    bub.style.left = `${Math.min(innerWidth - w - 8, Math.max(w + 8, r.left + (t / v.duration) * r.width)) - r.left}px`;
  };
  let drag = null, off = 0;
  strip.addEventListener('pointerdown', (e) => {
    if (!v.duration) return;
    e.preventDefault();
    const h = e.target.closest('.hd');
    drag = h ? h.dataset.e : 'seek';
    strip.setPointerCapture(e.pointerId);
    trim.setPreview(false);
    v.pause();
    if (!h) return playing.seekTo(at(e.clientX));
    const end = drag === 's' ? trim.start : trim.end;
    off = at(e.clientX) - end; // keep the grab point: the end doesn't jump to the finger
    stage.classList.add('drag');
    bubble();
    playing.seekTo(end);
  });
  strip.addEventListener('pointermove', (e) => {
    if (drag === 'seek') playing.seekTo(at(e.clientX));
    else if (drag) { setEnd(drag, at(e.clientX) - off); bubble(); }
  });
  const stop = () => {
    if (drag) dragged = Date.now();
    drag = null;
    stage.classList.remove('drag');
  };
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((t) => strip.addEventListener(t, stop));
  strip.addEventListener('keydown', (e) => {
    const h = e.target.closest('.hd');
    const d = { ArrowLeft: -0.1, ArrowDown: -0.1, ArrowRight: 0.1, ArrowUp: 0.1 }[e.key];
    if (!h || !d) return;
    e.preventDefault();
    nudge({ e: h.dataset.e, d });
  });
}

// The iPhone keyboard covers the bottom of the screen instead of shrinking it: keep the open details sheet above it.
let lift = null;
function sheetLift(s) {
  const vv = window.visualViewport;
  if (lift) { vv.removeEventListener('resize', lift); vv.removeEventListener('scroll', lift); lift = null; }
  if (!s || !vv) return;
  lift = () => {
    const kb = Math.max(0, innerHeight - vv.height - vv.offsetTop);
    Object.assign(s.style, { bottom: kb ? `${kb}px` : '', maxHeight: kb ? `${vv.height - 8}px` : '', paddingBottom: kb ? '12px' : '' });
    if (!kb) window.scrollTo(0, 0); // Safari leaves the page scrolled once the keyboard goes
  };
  vv.addEventListener('resize', lift);
  vv.addEventListener('scroll', lift);
}

// ---------- Render + events
let listHash = '#/';
let lastHash = null;
const scrolls = {};
let wantPlay = false; // set by a tap on a clip or move link: only then does the player start by itself
let markAt = 0; // where he was watching when he tapped "Mark a move"
function render() {
  const route = L.parseRoute(location.hash);
  const autoplay = wantPlay;
  wantPlay = false;
  if (lastHash != null && !document.body.classList.contains('full')) scrolls[lastHash] = window.scrollY;
  const prevHash = lastHash;
  lastHash = location.hash || '#/';
  if (!['play', 'trim'].includes(route.view)) listHash = lastHash;
  if (document.body.classList.contains('fs')) setFull(false);
  $('#bartitle').textContent = { set: 'Move Set', clips: 'Clips' }[route.view] || 'Feed';
  if (playing && playing.v) { playing.v.pause(); playing.v.removeAttribute('src'); playing.v.load(); }
  playing = null;
  trim = null;
  sheetLift(null);
  const full = route.view === 'play' || route.view === 'trim';
  document.body.classList.toggle('full', full && state.loaded);
  $('#tabs').hidden = !state.loaded;
  document.querySelectorAll('#tabs a').forEach((a) => a.setAttribute('aria-current', a.dataset.tab === (route.view === 'feed' ? 'feed' : route.view) ? 'page' : 'false'));

  if (!FAKE && !CLIENT_ID) { view.innerHTML = '<div class="center"><h2>Almost ready</h2><p class="muted">Add the Google sign-in client ID to config.js.</p></div>'; return; }
  if (!FAKE && !token() && !(state.loaded && navigator.onLine === false)) { // offline: show the saved library instead
    view.innerHTML = `<div class="center"><h1>Moves</h1><p class="muted">Your dance clips, from Google Drive.</p><button class="pill filled" style="color: var(--on-tint)" data-act="signin">Sign in with Google</button>${sessionStorage.getItem('authError') ? '<p class="muted">Sign-in didn’t finish. Try again.</p>' : ''}</div>`;
    return;
  }
  if (state.error) { view.innerHTML = `<div class="center"><h2>Couldn’t reach Drive</h2><p class="muted">${L.esc(state.error)}</p><button class="pill glass" data-act="refresh">Try again</button></div>`; return; }
  if (!state.loaded) { view.innerHTML = '<div class="center muted">Loading your clips…</div>'; return; }

  const clip = route.clipId && clipOf(route.clipId);
  const move = clip && route.moveId ? [...movesIn(clip.key), ...(clip.moments || [])].find((m) => m.id === route.moveId) : null;
  if (route.view === 'play' && clip) {
    state.whole = false; // a move always opens as just the move
    view.innerHTML = playerView(clip, move);
    grow($('#pn'));
    wireVideo(clip, { start: move?.start || 0, end: move?.end ?? null, bounded: () => !!move && !state.whole, autoplay });
  } else if (route.view === 'trim' && clip) {
    const at = markAt;
    markAt = 0;
    const own = move?.moment ? null : move; // a study moment opens as a new move of your own, prefilled
    trim = { start: move?.start ?? at, end: move?.end ?? at + 4, status: own?.status || 'learn', clip, move: own };
    view.innerHTML = trimView(clip, own);
    if (move?.moment) $('#nm').value = move.name;
    const draft = JSON.parse(sessionStorage.getItem('draft') || 'null'); // stashed by a sign-in redirect
    if (draft?.hash === location.hash) {
      sessionStorage.removeItem('draft');
      Object.assign(trim, { start: draft.start, end: draft.end, status: draft.status });
      $('#nm').value = draft.name;
      $('#nt').value = draft.note;
      document.querySelectorAll('[data-act=tstat]').forEach((x) => x.setAttribute('aria-pressed', x.dataset.s === trim.status));
    }
    let preview = false; // "Loop move": just the move, over and over, whatever Loop is set to in the player
    wireVideo(clip, { start: trim.start, end: trim.end, bounded: () => preview, loops: () => preview, auto: false });
    const v = playing.v, lm = $('#lm'), s = $('#sheet');
    const setPreview = trim.setPreview = (on) => { preview = on; lm.setAttribute('aria-pressed', on); };
    // A real pause ends the preview; the one just before 'ended' doesn't, so a move at the clip's end loops on.
    v.addEventListener('pause', () => { if (!v.ended) setPreview(false); });
    // A tall video sits at the top in portrait, so the spare space ends up under the controls, not over the feet.
    const top = (el, w, h) => el.classList.toggle('top', h / w > 1.5);
    const p = $('#poster'), ptop = () => top(p, p.naturalWidth, p.naturalHeight);
    if (p?.complete) ptop(); else p?.addEventListener('load', ptop);
    v.addEventListener('loadedmetadata', () => {
      top(v, v.videoWidth, v.videoHeight);
      if (trim) [trim.start, trim.end] = L.normalizeRange(trim.start, trim.end, v.duration);
      if (trim) showTrim();
    });
    // − and + repeat while held: a tap (or a key) is the click alone, a hold swallows the click it ends with.
    let hold;
    const ctl = $('.ctl'), stopHold = () => clearTimeout(hold); // clears the interval too
    ctl.addEventListener('pointerdown', (e) => {
      const b = e.target.closest('[data-act=nudge]');
      trim.held = false;
      stopHold();
      if (b) {
        hold = setTimeout(() => {
          if (!b.isConnected) return;
          trim.held = true;
          nudge(b.dataset);
          hold = setInterval(() => (b.isConnected ? nudge(b.dataset) : stopHold()), 100);
        }, 400);
      }
    });
    ['pointerup', 'pointercancel', 'pointerout'].forEach((t) => ctl.addEventListener(t, stopHold));
    // Details sheet: over the video, which plays on; closes by Escape, a tap beside it or a drag down. Typing is kept.
    let opener = null;
    trim.sheet = (on) => {
      if (on === s.classList.contains('open')) return;
      s.classList.toggle('open', on);
      s.inert = !on;
      $('#scrim').hidden = !on;
      sheetLift(on && s);
      if (on) {
        opener = document.activeElement;
        s.style.translate = '';
        return s.focus({ preventScroll: true });
      }
      if (s.contains(document.activeElement)) document.activeElement.blur();
      Object.assign(s.style, { bottom: '', maxHeight: '', paddingBottom: '' });
      window.scrollTo(0, 0);
      opener?.focus({ preventScroll: true });
    };
    s.addEventListener('keydown', (e) => { if (e.key === 'Escape') trim.sheet(false); });
    const grab = $('#grab');
    let y0 = null;
    grab.addEventListener('pointerdown', (e) => { y0 = e.clientY; grab.setPointerCapture(e.pointerId); s.style.transition = 'none'; });
    grab.addEventListener('pointermove', (e) => { if (y0 != null) s.style.translate = `0 ${Math.max(0, e.clientY - y0)}px`; });
    const drop = (e) => {
      if (y0 == null) return;
      const far = e.type === 'pointerup' && e.clientY - y0 > 60;
      y0 = null;
      s.style.transition = '';
      if (far) trim.sheet(false); else s.style.translate = ''; // closing slides on down from where he let go
    };
    grab.addEventListener('pointerup', drop);
    grab.addEventListener('pointercancel', drop);
    wireStrip();
  } else if (route.view === 'set') view.innerHTML = setView();
  else if (route.view === 'clips') { view.innerHTML = clipsView(); renderUploads(); }
  else view.innerHTML = feedView();
  if (!full) window.scrollTo(0, scrolls[lastHash] || 0);
  else if (prevHash !== lastHash) window.scrollTo(0, 0); // player and trimmer open at the top; a re-render of the same one stays put
}

// Rename = rename the clip's files in Drive (every copy), then move its moves and notes to the new name.
async function renameClip(c) {
  const name = prompt('Name this clip', nameOf(c))?.trim();
  if (!name || name === nameOf(c)) return;
  const files = c.copies || [{ id: c.id, name: c.name }];
  const newKey = L.clipKey(L.renamedFile(c.name, name));
  if (newKey !== c.key && clipOf(newKey)) return toast('Another clip already has that name');
  const setName = (f, n) => api(`/drive/v3/files/${f.id}?supportsAllDrives=true&fields=id`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: n }),
  });
  const done = FAKE ? [] : await Promise.allSettled(files.map((f) => setName(f, L.renamedFile(f.name, name))));
  const failed = done.filter((r) => r.status === 'rejected');
  if (failed.length) {
    // Half-renamed would split the clip in two: put the renamed copies back.
    await Promise.allSettled(files.map((f, i) => done[i].status === 'fulfilled' && setName(f, f.name)));
    toast(failed.some((r) => ['signin', 'Not signed in to Google'].includes(r.reason?.message)) ? 'Sign in again, then rename' : 'Drive didn’t rename every copy. Try again.');
    return refresh();
  }
  const oldKey = c.key;
  const cur = clipOf(oldKey) || c; // a refresh may have replaced the clip list meanwhile
  L.renameKey(state.meta, oldKey, newKey);
  Object.assign(cur, { key: newKey, title: name, name: L.renamedFile(c.name, name), copies: files.map((f) => ({ ...f, name: L.renamedFile(f.name, name) })) });
  saveMeta();
  toast('Renamed in Google Drive');
  const r = L.parseRoute(location.hash);
  if (r.clipId === oldKey) {
    history.replaceState(history.state, '', `#/${r.view}/${enc(newKey)}${r.moveId ? `/${enc(r.moveId)}` : ''}`);
    render();
  } else if (!['play', 'trim'].includes(r.view)) render(); // he has moved on to another clip: leave its screen alone
}

const RATES = [1, 0.75, 0.5, 0.25];
function setRate(r) {
  state.rate = r;
  localStorage.setItem('rate', String(r));
  if (playing?.v) playing.v.defaultPlaybackRate = playing.v.playbackRate = r;
  document.querySelectorAll('[data-act=rate]').forEach((x) => x.setAttribute('aria-pressed', Number(x.dataset.r) === r));
  const rt = $('#rt');
  if (rt) rt.textContent = `${r}×`;
}

// Full screen: the real thing where the browser allows it (desktop, iPad); on iPhone the video fills the screen.
function setFull(on) {
  document.body.classList.toggle('fs', on);
  const b = $('#fsb');
  if (b) { b.innerHTML = on ? ICON.shrink : ICON.expand; b.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen'); }
  const el = document.documentElement;
  if (on && el.requestFullscreen && !document.fullscreenElement) el.requestFullscreen().catch(() => {});
  if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('fs')) setFull(false); });

view.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#"]');
  if (a && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
    const h = a.getAttribute('href');
    const nav = a.dataset.nav;
    if (h.startsWith('#/play/') && nav !== 'cancel') wantPlay = true;
    if (h.startsWith('#/trim/')) markAt = playing?.v?.currentTime || 0;
    if (!nav) return;
    e.preventDefault();
    if (nav === 'replace') replaceTo(h);
    else back(h, nav === 'cancel' ? h : null);
    return;
  }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const d = b.dataset;
  const v = playing?.v;
  switch (d.act) {
    case 'signin': sessionStorage.removeItem('authError'); if (!signIn()) toast('You’re offline'); break;
    case 'refresh': state.error = null; refresh(false, true); toast('Checking Drive…'); break;
    case 'retryup': {
      const u = state.uploads[d.i];
      if (!u?.file) break;
      state.uploads.splice(d.i, 1);
      renderUploads();
      upload([u.file], u.me);
      break;
    }
    case 'col': {
      const x = $('.chips').scrollLeft;
      state.collection = d.c;
      render();
      $('.chips').scrollLeft = x;
      break;
    }
    case 'settab': state.setTab = d.t; render(); break;
    case 'status': {
      const it = items().find((i) => i.key === d.key);
      L.setStatus(state.meta, it, d.s);
      saveMeta();
      const now = items().find((i) => i.key === d.key);
      b.closest('.status').outerHTML = statusButtons(now);
      toast(now.status === 'know' ? 'Added to moves you know' : now.status === 'learn' ? 'Added to moves to learn' : 'Removed from your Move Set');
      break;
    }
    case 'rate': setRate(Number(d.r)); break;
    case 'cyclerate': setRate(RATES[(RATES.indexOf(state.rate) + 1) % RATES.length]); break;
    case 'skip': playing?.skip(Number(d.d)); break;
    case 'me': {
      const key = L.parseRoute(location.hash).clipId;
      const on = !isMe(key);
      setMe(key, on);
      b.classList.toggle('on', on); b.classList.toggle('glass', !on); b.setAttribute('aria-pressed', on);
      toast(on ? 'Saved to Me dancing' : 'Removed from Me dancing');
      break;
    }
    case 'fs': setFull(!document.body.classList.contains('fs')); break;
    case 'loop':
      state.loop = !state.loop;
      b.classList.toggle('on', state.loop); b.classList.toggle('glass', !state.loop); b.setAttribute('aria-pressed', state.loop);
      break;
    case 'mirror':
      state.mirror = !state.mirror;
      if (v) v.style.transform = state.mirror ? 'scaleX(-1)' : '';
      b.classList.toggle('on', state.mirror); b.classList.toggle('glass', !state.mirror); b.setAttribute('aria-pressed', state.mirror);
      break;
    case 'whole':
      state.whole = d.w === '1';
      b.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b));
      if (!state.whole && v) v.currentTime = playing.start;
      drawMarks(); playing.sync();
      break;
    case 'setend': setEnd(d.e, v.currentTime); break;
    case 'nudge': if (trim.held && e.detail) trim.held = false; else nudge(d); break;
    case 'preview':
      if (b.getAttribute('aria-pressed') === 'true') { trim.setPreview(false); v.pause(); break; }
      trim.setPreview(true);
      v.currentTime = trim.start;
      v.play().catch(() => trim?.setPreview(false));
      break;
    case 'details': trim.sheet(true); break;
    case 'close': trim.sheet(false); break;
    case 'rename': renameClip(clipOf(L.parseRoute(location.hash).clipId)); break;
    case 'tstat':
      trim.status = d.s;
      b.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b));
      break;
    case 'save': {
      const [s, en] = L.normalizeRange(trim.start, trim.end, v?.duration);
      const id = trim.move?.id || (crypto.randomUUID?.() || String(Date.now()));
      L.upsertMove(state.meta, {
        id, clipId: trim.clip.key, name: $('#nm').value.trim() || `Move at ${L.fmt(s)}`, start: s, end: en,
        status: trim.status, createdAt: trim.move?.createdAt || new Date().toISOString(),
      });
      L.setNote(state.meta, { kind: 'move', key: id }, $('#nt').value);
      saveMeta();
      toast('Move saved');
      back(null, `#/play/${enc(trim.clip.key)}/${enc(id)}`); // the trimmer leaves history
      break;
    }
    case 'delete':
      if (!confirm(`Delete “${trim.move.name}”? The clip stays in Drive.`)) break;
      L.deleteMove(state.meta, trim.move.id);
      saveMeta();
      back(null, `#/play/${enc(trim.clip.key)}`);
      break;
  }
});
view.addEventListener('input', (e) => {
  if (e.target.id === 'q') {
    state.query = e.target.value;
    $('#setlist').innerHTML = setList();
  }
  if (e.target.id === 'pn') {
    L.setNote(state.meta, e.target.dataset, e.target.value);
    saveMeta();
    grow(e.target);
  }
});
view.addEventListener('change', (e) => {
  if (['file', 'fileme'].includes(e.target.id) && e.target.files.length) upload([...e.target.files], e.target.id === 'fileme');
});
// ---------- Navigation, as in iOS: history holds the lists and the clip he opened, not every move he
// switched to or the trimmer he saved from. Each entry is stamped with its index; 0 = nothing of ours behind it.
const depth = (r) => (r.view === 'trim' ? 2 : r.view === 'play' ? 1 : 0);
let lastDepth = depth(L.parseRoute(location.hash));
let navIndex = 0;
let pendingHash = null; // where to land once history.back() has stepped over the trimmer
let uaSwipe = false; // iOS already animated this swipe-back
function stamp() {
  if (history.state?.i == null) history.replaceState({ i: navIndex + 1 }, '');
  navIndex = history.state.i;
}
function replaceTo(hash) {
  history.replaceState(history.state, '', hash);
  navigated();
}
// Step back to the entry behind (landing on target, if given) when it's ours; else swap this entry for target or fallback.
function back(fallback, target = null) {
  if (navIndex > 0) { pendingHash = target; history.back(); } else replaceTo(target || fallback);
}
function landed() {
  stamp();
  if (pendingHash && location.hash !== pendingHash) history.replaceState(history.state, '', pendingHash);
  pendingHash = null;
  navigated();
}
function navigated() {
  // Renew the sign-in early (or just after it ran out), between screens, rather than mid-save.
  if (!FAKE && localStorage.getItem('signedIn') && tokExp() - Date.now() < 600_000 && signIn('none')) return;
  const d = depth(L.parseRoute(location.hash));
  const dir = d > lastDepth ? 'push' : d < lastDepth ? 'pop' : null;
  lastDepth = d;
  const swiped = uaSwipe;
  uaSwipe = false;
  if (!dir || swiped || !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return render();
  document.documentElement.dataset.nav = dir;
  document.startViewTransition(render);
}
window.addEventListener('popstate', (e) => {
  uaSwipe = !!e.hasUAVisualTransition;
  if (pendingHash && (location.hash || '#/') === lastHash) landed(); // same hash behind us: no hashchange will come
});
window.addEventListener('hashchange', landed);
// Compact title bar once the large title scrolls away.
window.addEventListener('scroll', () => document.body.classList.toggle('scrolled', window.scrollY > 40), { passive: true });
// Home-screen app: swipe in from the left edge to go back, as in iOS apps.
let edge = null;
const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
window.addEventListener('touchstart', (e) => {
  const t = e.touches[0];
  // Not in the trimmer: the start handle lives near that edge, and going back would throw the edit away.
  edge = standalone && t.clientX < 24 && document.body.classList.contains('full') && !document.body.classList.contains('fs') && !$('.stage.trim') ? { x: t.clientX, y: t.clientY } : null;
}, { passive: true });
window.addEventListener('touchend', (e) => {
  const t = e.changedTouches[0];
  if (edge && t.clientX - edge.x > 70 && Math.abs(t.clientY - edge.y) < 60) $('.stage .nav a')?.click();
  edge = null;
}, { passive: true });
// Save on the way out; pick up clips added elsewhere (Drive app, Grok Bot) on the way back.
// Reshuffle only after a real break, so checking a text doesn't lose his place in the feed.
let hiddenAt = Date.now();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return flushIfDirty(); }
  if (state.loaded) refresh(Date.now() - hiddenAt > 600_000);
});

// ---------- Start
(async function boot() {
  takeTokenFromUrl();
  if (history.state?.i == null) history.replaceState({ i: 0 }, '');
  navIndex = history.state.i;
  if ('serviceWorker' in navigator && !FAKE) {
    try {
      await navigator.serviceWorker.register('sw.js');
      await navigator.serviceWorker.ready;
    } catch { /* falls back to downloading each clip */ }
  }
  if (!FAKE && CLIENT_ID && !token() && localStorage.getItem('signedIn') && !sessionStorage.getItem('triedSilent')) {
    sessionStorage.setItem('triedSilent', '1');
    if (signIn('none')) return; // signed in before: renew quietly
  }
  try {
    const c = JSON.parse(localStorage.getItem(CACHE) || 'null');
    if (c?.meta) Object.assign(state, { meta: c.meta, base: c.base || c.meta, metaId: c.metaId || null, inboxId: c.inboxId || null });
    if (c?.clips?.length) { Object.assign(state, { clips: c.clips, loaded: true }); shuffleFeed(); }
  } catch { /* no usable cache: load from Drive */ }
  render();
  if (FAKE || token()) refresh();
})();
