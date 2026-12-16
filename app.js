import { CLIENT_ID, FOLDERS } from './config.js';
import * as L from './logic.js';

const API = 'https://www.googleapis.com';
const SCOPE = 'https://www.googleapis.com/auth/drive';
const META = 'dance-moves.json';
const FAKE = new URLSearchParams(location.search).has('fake'); // local preview with sample clips in dev/
const $ = (s, r = document) => r.querySelector(s);
const enc = encodeURIComponent;
const view = $('#view');

const state = {
  clips: [], meta: { v: 1, clips: {}, moves: [] }, metaId: null, inboxId: null,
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
function token() {
  const t = JSON.parse(localStorage.getItem('tok') || 'null');
  return t && t.exp > Date.now() + 60_000 ? t.v : null;
}
function signIn(prompt) {
  const p = new URLSearchParams({
    client_id: CLIENT_ID, redirect_uri: location.origin + location.pathname, response_type: 'token',
    scope: SCOPE, include_granted_scopes: 'true', state: location.hash.startsWith('#/') ? location.hash : '#/',
  });
  if (prompt) p.set('prompt', prompt);
  location.href = `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}
function takeTokenFromUrl() {
  if (!/access_token=|error=/.test(location.hash)) return;
  const p = new URLSearchParams(location.hash.slice(1));
  if (p.get('access_token')) {
    localStorage.setItem('tok', JSON.stringify({ v: p.get('access_token'), exp: Date.now() + Number(p.get('expires_in') || 3600) * 1000 }));
    localStorage.setItem('signedIn', '1');
    sessionStorage.removeItem('triedSilent');
  } else sessionStorage.setItem('authError', p.get('error'));
  history.replaceState(null, '', location.pathname + location.search + (p.get('state') || '#/'));
}

async function api(path, opts = {}) {
  const t = token();
  if (!t) { signIn('none'); throw new Error('signin'); }
  const r = await fetch(path.startsWith('http') ? path : API + path, { ...opts, headers: { Authorization: `Bearer ${t}`, ...(opts.headers || {}) } });
  if (r.status === 401) { localStorage.removeItem('tok'); signIn('none'); throw new Error('signin'); }
  if (!r.ok) throw new Error(`Google Drive said ${r.status}: ${(await r.text()).slice(0, 160)}`);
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

async function loadLibrary() {
  if (FAKE) {
    const files = await (await fetch('dev/clips.json')).json();
    const clips = L.mergeClips(files.map((f) => L.toClip(f, f.collection)));
    return { clips, meta: JSON.parse(localStorage.getItem('fakeMeta') || '{"v":1,"clips":{},"moves":[]}'), metaId: 'fake', inboxId: null };
  }
  let inboxId = null;
  const walk = async (id, collection, depth, first) => {
    const kids = await listChildren(id);
    const found = await Promise.all(kids.map(async (f) => {
      if (f.mimeType === 'application/vnd.google-apps.folder') {
        if (first && depth === 0 && f.name === 'Inbox') inboxId = f.id;
        return depth < 3 ? walk(f.id, `${collection} › ${f.name}`, depth + 1, first) : [];
      }
      return f.mimeType.startsWith('video/') ? [L.toClip(f, collection)] : [];
    }));
    return found.flat();
  };
  const perFolder = await Promise.all(FOLDERS.map(([id, label], i) => walk(id, label, 0, i === 0)));
  const clips = L.mergeClips(perFolder.flat());
  // The moves file is found by name anywhere in My Drive, so reorganising folders never loses it.
  const q = enc(`name='${META}' and trashed=false and 'me' in owners`);
  const metaId = (await (await api(`/drive/v3/files?q=${q}&fields=files(id)&orderBy=modifiedTime desc`)).json()).files[0]?.id || null;
  let meta = { v: 1, clips: {}, moves: [] };
  if (metaId) meta = { ...meta, ...(await (await api(`/drive/v3/files/${metaId}?alt=media`)).json()) };
  return { clips, meta, metaId, inboxId };
}

function shuffleFeed() {
  state.order = L.feedOrder(items().map((i) => i.key), JSON.parse(localStorage.getItem('seen') || '{}'));
}
async function refresh(reshuffle = false) {
  try {
    Object.assign(state, await loadLibrary(), { loaded: true, error: null });
    if (reshuffle || !state.order) shuffleFeed();
  } catch (e) {
    if (e.message !== 'signin') state.error = e.message;
  }
  render();
}

// ---------- Saving moves and notes: one JSON file in the same Drive folder
let saveTimer;
function saveMeta() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeMeta, 600);
}
async function writeMeta() {
  if (FAKE) return localStorage.setItem('fakeMeta', JSON.stringify(state.meta));
  const body = JSON.stringify(state.meta, null, 1);
  try {
    if (state.metaId) {
      await api(`/upload/drive/v3/files/${state.metaId}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body });
    } else {
      const b = `moves${Math.random().toString(36).slice(2)}`;
      const head = JSON.stringify({ name: META, mimeType: 'application/json' }); // My Drive root
      const multipart = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${head}\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${b}--`;
      const r = await (await api('/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body: multipart })).json();
      state.metaId = r.id;
    }
  } catch (e) {
    if (e.message === 'signin') return;
    toast('Couldn’t save to Drive. Retrying…'); // keep the change: try again until it lands
    saveTimer = setTimeout(writeMeta, 5000);
  }
}
window.addEventListener('pagehide', () => { if (saveTimer) writeMeta(); });

// ---------- Uploading from the phone (Photos or the Files app's Google Drive) into the Inbox subfolder
async function upload(files, me = false) {
  for (const file of files) {
    const u = { name: file.name, pct: 0 };
    state.uploads.push(u);
    renderUploads();
    try {
      const r = await api('/upload/drive/v3/files?uploadType=resumable&fields=id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': file.type || 'video/mp4', 'X-Upload-Content-Length': String(file.size) },
        body: JSON.stringify({ name: file.name, parents: [state.inboxId || FOLDERS[0][0]] }),
      });
      const session = r.headers.get('Location');
      for (const [s, e] of L.chunks(file.size)) {
        const res = await fetch(session, { method: 'PUT', headers: { 'Content-Range': `bytes ${s}-${e}/${file.size}` }, body: file.slice(s, e + 1) });
        if (!res.ok && res.status !== 308) throw new Error(`upload stopped (${res.status})`);
        u.pct = Math.round(((e + 1) / file.size) * 100);
        renderUploads();
      }
      u.done = true;
      if (me) setMe(L.clipKey(file.name), true);
    } catch (e) {
      u.error = e.message === 'signin' ? 'sign in again' : e.message;
    }
    renderUploads();
  }
  await refresh();
  toast('Added to Drive');
}

// ---------- Playback source
async function videoSrc(clip) {
  if (FAKE) return `dev/${clip.name}`;
  if (navigator.serviceWorker?.controller) {
    return `stream/${clip.id}?m=${encodeURIComponent(clip.mimeType)}&s=${clip.size || ''}&t=${encodeURIComponent(token() || '')}`;
  }
  // No service worker yet: download the whole clip first (they're small) and play it from memory.
  return URL.createObjectURL(await (await api(`/drive/v3/files/${clip.id}?alt=media`)).blob());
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
const href = (it) => (it.kind === 'move' ? `#/play/${enc(it.clipId)}/${it.key}` : `#/play/${enc(it.clipId)}`);

function thumb(clip, cls = 'thumb', extra = '') {
  const img = clip?.thumbnailLink ? `<img src="${L.esc(clip.thumbnailLink.replace(/=s\d+$/, '=s600'))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : '';
  return `<span class="${cls}"><span class="initial" aria-hidden="true">${L.esc((clip?.title || '?')[0])}</span>${img}${extra}</span>`;
}

function statusButtons(it) {
  return `<div class="row status">
    <button class="${it.status === 'know' ? 'filled' : 'glass'}" style="${it.status === 'know' ? 'color: var(--on-tint)' : ''}" data-act="status" data-key="${it.key}" data-s="know" aria-pressed="${it.status === 'know'}">${ICON.check}I know it</button>
    <button class="${it.status === 'learn' ? 'filled' : 'glass'}" style="${it.status === 'learn' ? 'color: var(--on-tint)' : ''}" data-act="status" data-key="${it.key}" data-s="learn" aria-pressed="${it.status === 'learn'}">${ICON.mark}Want to learn</button>
  </div>`;
}

function feedView() {
  const all = items();
  const cols = ['All', ME, ...new Set(state.clips.map((c) => c.collection))];
  const rank = (i) => state.order?.get(i.key) ?? 1e9;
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
      <div class="body"><div><div class="name">${L.esc(it.name)}</div><div class="sub">${it.kind === 'move' ? `From ${L.esc(nameOf(c))}` : `${L.esc(it.collection)} · ${movesIn(it.clipId).length} marked moves`}</div></div>${statusButtons(it)}</div>
    </article>`;
  }).join('') : state.collection === ME ? '' : '<div class="center muted">No clips yet. Add some from the Clips tab.</div>'}`;
}

const movesIn = (clipId) => (state.meta.moves || []).filter((m) => m.clipId === clipId).sort((a, b) => a.start - b.start);

function setView() {
  const all = items();
  const q = state.query.toLowerCase();
  const know = all.filter((i) => i.status === 'know');
  const learn = all.filter((i) => i.status === 'learn');
  const list = (state.setTab === 'know' ? know : learn).filter((i) => !q || i.name.toLowerCase().includes(q));
  const groups = {};
  list.forEach((i) => (groups[i.collection] ||= []).push(i));
  return `<header class="top"><h1>Move Set</h1></header>
  <div class="seg glass" role="group" aria-label="Which moves">
    <button data-act="settab" data-t="know" aria-pressed="${state.setTab === 'know'}">I know · ${know.length}</button>
    <button data-act="settab" data-t="learn" aria-pressed="${state.setTab === 'learn'}">Want to learn · ${learn.length}</button>
  </div>
  <label class="search glass">${ICON.search}<input id="q" type="search" placeholder="Search" value="${L.esc(state.query)}" aria-label="Search moves"></label>
  ${Object.keys(groups).length ? Object.entries(groups).map(([g, its]) => `<div class="group-title"><span>${L.esc(g)}</span><span>${its.length}</span></div>
    <div class="list">${its.map((it) => `<a class="item" href="${href(it)}">${thumb(clipOf(it.clipId), 'mini')}
      <span class="grow"><span class="name" style="display: block; font-weight: 400">${L.esc(it.name)}</span><span class="sub" style="display: block">${it.kind === 'move' ? `${L.fmt(it.start)}–${L.fmt(it.end)} · ${L.esc(nameOf(clipOf(it.clipId)))}` : 'Whole clip'}</span></span>
      <span class="circle glass" style="width: 34px; height: 34px" aria-hidden="true"><svg viewBox="0 0 24 24" style="width: 14px; height: 14px; fill: currentColor; stroke: none"><path d="M7 4v16l13-8z"/></svg></span></a>`).join('')}</div>`).join('')
    : `<div class="center muted">${state.setTab === 'know' ? 'Tap “I know it” on a clip or move and it lands here.' : 'Tap “Want to learn” on a clip or move and it lands here.'}</div>`}`;
}

function clipsView() {
  const groups = {};
  const mine = state.clips.filter((c) => isMe(c.key));
  if (mine.length) groups[ME] = mine;
  state.clips.forEach((c) => (groups[c.collection] ||= []).push(c));
  return `<header class="top"><h1>Clips</h1><button class="circle glass" data-act="refresh" aria-label="Check Drive for new clips">${ICON.refresh}</button></header>
  <label class="pill filled" style="width: 100%; color: var(--on-tint)">${ICON.plus}Add videos<input id="file" type="file" accept="video/*" multiple hidden></label>
  <label class="pill glass" style="width: 100%">${ICON.me}Add me dancing<input id="fileme" type="file" accept="video/*" multiple hidden></label>
  <div id="uploads"></div>
  <div class="box"><p><b>From iPhone Photos:</b> tap Add videos, then Photo Library.</p><p><b>From Google Drive:</b> tap Add videos, then Browse › Google Drive. Or put the video anywhere inside Drive’s Swing Dance folder.</p><p><b>From Instagram or TikTok:</b> send the link to Grok Bot. It lands in Inbox and shows up here.</p></div>
  ${Object.entries(groups).map(([g, cs]) => `<div class="group-title"><span>${L.esc(g)}</span><span>${cs.length}</span></div>
    <div class="grid">${cs.map((c) => `<a class="tile" href="#/play/${enc(c.key)}">${thumb(c, 'thumb', movesIn(c.key).length ? `<span class="badge">${movesIn(c.key).length} moves</span>` : '')}<span style="font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">${L.esc(nameOf(c))}</span></a>`).join('')}</div>`).join('')}`;
}

function renderUploads() {
  const box = $('#uploads');
  if (!box) return;
  box.innerHTML = state.uploads.filter((u) => !u.done || u.error).map((u) => `<div class="box"><div style="display: flex; justify-content: space-between; gap: 8px; font-size: 15px"><span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap">${L.esc(u.name)}</span><span class="muted">${u.error ? L.esc(u.error) : `${u.pct}%`}</span></div><div class="bar"><div style="width: ${u.pct}%"></div></div></div>`).join('');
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
  return `<div class="stage"><video id="v" playsinline preload="auto"></video>${overlay()}
    <div class="nav"><a class="circle glass" href="${listHash}" aria-label="Back">${ICON.back}</a><a class="pill glass" href="#/trim/${ck}${move ? `/${move.id}` : ''}">${move ? 'Edit move' : 'Mark a move'}</a></div></div>
  <div class="panel">
    <div><h2>${L.esc(move ? move.name : nameOf(clip))}</h2><div class="sub">${move ? `From ${L.esc(nameOf(clip))} · ${L.fmt(move.start)}–${L.fmt(move.end)}` : `${L.esc(clip.collection)} · <button data-act="rename" style="color: var(--tint); font-size: 13px">Rename</button>`}</div></div>
    ${move ? `<div class="seg glass" role="group" aria-label="What to play"><button data-act="whole" data-w="1" aria-pressed="${state.whole}">Whole clip</button><button data-act="whole" data-w="0" aria-pressed="${!state.whole}">Just the move · ${Math.round(move.end - move.start)}s</button></div>` : ''}
    <div class="transport">
      <div class="side"><button class="round ${state.loop ? 'on' : 'glass'}" data-act="loop" aria-pressed="${state.loop}" aria-label="Loop">${ICON.loop}</button>Loop</div>
      <div class="side"><button class="round ${state.mirror ? 'on' : 'glass'}" data-act="mirror" aria-pressed="${state.mirror}" aria-label="Mirror">${ICON.mirror}</button>Mirror</div>
      <div class="side"><button class="round ${isMe(clip.key) ? 'on' : 'glass'}" data-act="me" aria-pressed="${isMe(clip.key)}" aria-label="Me dancing">${ICON.me}</button>Me</div>
    </div>
    ${speeds()}
    <div class="label">Moves in this clip</div>
    <div class="wrap">
      <a class="pill small ${move ? 'glass' : 'on'}" href="#/play/${ck}">Whole clip</a>
      ${ms.map((m) => `<a class="pill small ${move?.id === m.id ? 'on' : 'glass'}" href="#/play/${ck}/${m.id}"><svg viewBox="0 0 24 24" style="width: 11px; height: 11px; fill: currentColor; stroke: none" aria-hidden="true"><path d="M7 4v16l13-8z"/></svg>${L.esc(m.name)}</a>`).join('')}
      <a class="pill small" style="border: 1px dashed var(--secondary); color: var(--tint)" href="#/trim/${ck}">+ Mark a move</a>
    </div>
    ${it ? statusButtons(it) : ''}
  </div>`;
}

function trimView(clip, move) {
  const ck = enc(clip.key);
  return `<div class="stage"><video id="v" playsinline preload="auto"></video>${overlay()}
    <div class="nav"><a class="pill glass" href="#/play/${ck}${move ? `/${move.id}` : ''}">Cancel</a><button class="pill filled" style="color: var(--on-tint)" data-act="save">Save</button></div></div>
  <div class="panel">
    <div><h2>${move ? 'Edit move' : 'New move'}</h2><div class="sub">From ${L.esc(nameOf(clip))} · the full clip stays as it is</div></div>
    <div class="ends">
      <div class="end"><div class="k">Start</div><div class="v" id="sv"></div><div class="row"><button class="glass" data-act="nudge" data-e="s" data-d="-0.1" aria-label="Start earlier">−</button><button class="glass" data-act="setend" data-e="s">Here</button><button class="glass" data-act="nudge" data-e="s" data-d="0.1" aria-label="Start later">+</button></div></div>
      <div class="end"><div class="k">End</div><div class="v" id="ev"></div><div class="row"><button class="glass" data-act="nudge" data-e="e" data-d="-0.1" aria-label="End earlier">−</button><button class="glass" data-act="setend" data-e="e">Here</button><button class="glass" data-act="nudge" data-e="e" data-d="0.1" aria-label="End later">+</button></div></div>
    </div>
    <div class="transport">
      <div class="side"><button class="round ${state.loop ? 'on' : 'glass'}" data-act="loop" aria-pressed="${state.loop}" aria-label="Loop">${ICON.loop}</button>Loop</div>
      <div class="side"><button class="round glass" data-act="preview" aria-label="Play just the move">${ICON.play}</button>Preview</div>
    </div>
    ${speeds()}
    <div class="form">
      <label>Name<input id="nm" value="${L.esc(move?.name || '')}" placeholder="Name this move" autocomplete="off"></label>
      <div class="field"><div class="seg glass" role="group" aria-label="Status"><button data-act="tstat" data-s="know" aria-pressed="${move?.status === 'know'}">I know it</button><button data-act="tstat" data-s="learn" aria-pressed="${!move || move.status === 'learn'}">Want to learn</button></div></div>
      <label style="align-items: flex-start">Note<textarea id="nt" rows="3" placeholder="Counts, cues, what to watch">${L.esc(move?.note || '')}</textarea></label>
    </div>
    ${move ? '<button class="danger" data-act="delete">Delete move</button>' : ''}
  </div>`;
}

// ---------- Player wiring (shared by player and trimmer)
let playing = null; // { v, start, end, bounded() }
async function wireVideo(clip, { start = 0, end = null, bounded = () => false }) {
  const v = $('#v');
  const seek = $('#seek');
  const pp = $('#pp');
  playing = { v, start, end, bounded };
  v.playbackRate = state.rate;
  v.style.transform = state.mirror ? 'scaleX(-1)' : '';
  const lo = () => (playing.bounded() ? playing.start : 0);
  const hi = () => (playing.bounded() ? playing.end : v.duration || 0);
  const sync = () => {
    seek.min = lo(); seek.max = hi(); seek.value = v.currentTime;
    $('#cur').textContent = L.fmt(v.currentTime, playing.bounded());
    $('#dur').textContent = L.fmt(hi(), playing.bounded());
    pp.innerHTML = v.paused ? ICON.play : ICON.pause;
    pp.setAttribute('aria-label', v.paused ? 'Play' : 'Pause');
  };
  playing.sync = sync;
  const tick = () => {
    if (playing?.v !== v) return;
    if (!v.paused && playing.bounded()) {
      const act = L.moveTick(v.currentTime, playing.start, playing.end, state.loop);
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
  v.addEventListener('ended', () => { if (state.loop && !playing.bounded()) v.play(); });
  const ov = $('#ov');
  let hideT, lastTap = 0;
  const show = (stay) => {
    ov.classList.add('show');
    clearTimeout(hideT);
    if (!stay && !v.paused) hideT = setTimeout(() => ov.classList.remove('show'), 2500);
  };
  playing.skip = (d) => { v.currentTime = Math.min(Math.max(v.currentTime + d, lo()), Math.max(lo(), hi() - 0.05)); show(); };
  v.addEventListener('play', () => {
    show();
    const seen = JSON.parse(localStorage.getItem('seen') || '{}');
    seen[clip.key] = Date.now();
    localStorage.setItem('seen', JSON.stringify(seen));
  });
  v.addEventListener('pause', () => show(true));
  ov.addEventListener('pointerdown', (e) => { if (e.target.closest('button, input')) show(); });
  ov.addEventListener('click', (e) => {
    if (e.target !== ov && !e.target.classList.contains('mid')) return; // a control handles itself
    const now = Date.now();
    if (now - lastTap < 300) {
      lastTap = 0;
      const r = ov.getBoundingClientRect();
      return playing.skip(e.clientX < r.left + r.width / 2 ? -5 : 5);
    }
    lastTap = now;
    if (ov.classList.contains('show') && !v.paused) { clearTimeout(hideT); ov.classList.remove('show'); } else show();
  });
  pp.addEventListener('click', () => {
    if (playing.bounded() && v.currentTime >= playing.end - 0.05) v.currentTime = playing.start;
    v.paused ? v.play() : v.pause();
  });
  seek.addEventListener('input', () => { v.currentTime = Number(seek.value); });
  requestAnimationFrame(tick);
  try {
    v.src = await videoSrc(clip);
  } catch (e) {
    if (e.message !== 'signin') toast('Couldn’t load this clip from Drive');
  }
}

function drawMarks(selected = playing) {
  const box = $('#marks');
  const v = playing?.v;
  if (!box || !v?.duration) return;
  const d = v.duration;
  const route = L.parseRoute(location.hash);
  const pct = (x) => `${(x / d) * 100}%`;
  if (route.view === 'trim') {
    box.innerHTML = `<i class="cur" style="left: ${pct(selected.start)}; width: ${pct(selected.end - selected.start)}"></i>`;
    return;
  }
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
  drawMarks(trim);
}

// ---------- Render + events
let listHash = '#/';
let lastHash = null;
const scrolls = {};
function render() {
  const route = L.parseRoute(location.hash);
  if (lastHash != null && !document.body.classList.contains('full')) scrolls[lastHash] = window.scrollY;
  lastHash = location.hash || '#/';
  if (!['play', 'trim'].includes(route.view)) listHash = lastHash;
  if (document.body.classList.contains('fs')) setFull(false);
  $('#bartitle').textContent = { set: 'Move Set', clips: 'Clips' }[route.view] || 'Feed';
  if (playing && playing.v) { playing.v.pause(); playing.v.removeAttribute('src'); playing.v.load(); }
  playing = null;
  trim = null;
  const full = route.view === 'play' || route.view === 'trim';
  document.body.classList.toggle('full', full && state.loaded);
  $('#tabs').hidden = !state.loaded;
  document.querySelectorAll('#tabs a').forEach((a) => a.setAttribute('aria-current', a.dataset.tab === (route.view === 'feed' ? 'feed' : route.view) ? 'page' : 'false'));

  if (!FAKE && !CLIENT_ID) { view.innerHTML = '<div class="center"><h2>Almost ready</h2><p class="muted">Add the Google sign-in client ID to config.js.</p></div>'; return; }
  if (!FAKE && !token()) {
    view.innerHTML = `<div class="center"><h1>Moves</h1><p class="muted">Your dance clips, from Google Drive.</p><button class="pill filled" style="color: var(--on-tint)" data-act="signin">Sign in with Google</button>${sessionStorage.getItem('authError') ? '<p class="muted">Sign-in didn’t finish. Try again.</p>' : ''}</div>`;
    return;
  }
  if (state.error) { view.innerHTML = `<div class="center"><h2>Couldn’t reach Drive</h2><p class="muted">${L.esc(state.error)}</p><button class="pill glass" data-act="refresh">Try again</button></div>`; return; }
  if (!state.loaded) { view.innerHTML = '<div class="center muted">Loading your clips…</div>'; return; }

  const clip = route.clipId && clipOf(route.clipId);
  const move = clip && route.moveId ? movesIn(clip.key).find((m) => m.id === route.moveId) : null;
  if (route.view === 'play' && clip) {
    if (!move) state.whole = false;
    view.innerHTML = playerView(clip, move);
    wireVideo(clip, { start: move?.start || 0, end: move?.end ?? null, bounded: () => !!move && !state.whole });
  } else if (route.view === 'trim' && clip) {
    trim = { start: move?.start ?? 0, end: move?.end ?? null, status: move?.status || 'learn', clip, move };
    view.innerHTML = trimView(clip, move);
    let preview = false;
    wireVideo(clip, { start: trim.start, end: trim.end, bounded: () => preview });
    trim.setPreview = (on) => { preview = on; };
    playing.v.addEventListener('loadedmetadata', () => {
      if (trim.end == null) [trim.start, trim.end] = L.normalizeRange(0, Math.min(4, playing.v.duration), playing.v.duration);
      showTrim();
    });
  } else if (route.view === 'set') view.innerHTML = setView();
  else if (route.view === 'clips') { view.innerHTML = clipsView(); renderUploads(); }
  else view.innerHTML = feedView();
  if (!full) window.scrollTo(0, scrolls[lastHash] || 0);
}

// Rename = rename the clip's files in Drive (every copy), then move its moves and notes to the new name.
async function renameClip(c) {
  const name = prompt('Name this clip', nameOf(c))?.trim();
  if (!name || name === nameOf(c)) return;
  const files = c.copies || [{ id: c.id, name: c.name }];
  const newKey = L.clipKey(L.renamedFile(c.name, name));
  if (newKey !== c.key && clipOf(newKey)) return toast('Another clip already has that name');
  try {
    if (!FAKE) {
      await Promise.all(files.map((f) => api(`/drive/v3/files/${f.id}?supportsAllDrives=true&fields=id`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: L.renamedFile(f.name, name) }),
      })));
    }
  } catch (e) {
    toast(e.message === 'signin' ? 'Sign in again, then rename' : 'Drive didn’t rename every copy. Try again.');
    return refresh();
  }
  L.renameKey(state.meta, c.key, newKey);
  Object.assign(c, { key: newKey, title: name, name: L.renamedFile(c.name, name), copies: files.map((f) => ({ ...f, name: L.renamedFile(f.name, name) })) });
  saveMeta();
  toast('Renamed in Google Drive');
  const r = L.parseRoute(location.hash);
  history.replaceState(null, '', `#/${r.view}/${enc(newKey)}${r.moveId ? `/${r.moveId}` : ''}`);
  render();
}

const RATES = [1, 0.75, 0.5, 0.25];
function setRate(r) {
  state.rate = r;
  localStorage.setItem('rate', String(r));
  if (playing?.v) playing.v.playbackRate = r;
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
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const d = b.dataset;
  const v = playing?.v;
  switch (d.act) {
    case 'signin': sessionStorage.removeItem('authError'); signIn(); break;
    case 'refresh': state.error = null; refresh(); toast('Checking Drive…'); break;
    case 'col': state.collection = d.c; render(); break;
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
    case 'setend': case 'nudge': {
      const t = d.act === 'setend' ? v.currentTime : (d.e === 's' ? trim.start : trim.end) + Number(d.d);
      const [s, en] = L.normalizeRange(d.e === 's' ? t : trim.start, d.e === 'e' ? t : trim.end, v.duration);
      Object.assign(trim, { start: s, end: en });
      v.currentTime = d.e === 's' ? s : en;
      showTrim();
      break;
    }
    case 'preview':
      trim.setPreview(true);
      v.currentTime = trim.start;
      v.play();
      v.addEventListener('pause', () => trim?.setPreview(false), { once: true });
      break;
    case 'rename': renameClip(clipOf(L.parseRoute(location.hash).clipId)); break;
    case 'tstat':
      trim.status = d.s;
      b.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b));
      break;
    case 'save': {
      const [s, en] = L.normalizeRange(trim.start, trim.end ?? 4, v?.duration);
      const id = trim.move?.id || (crypto.randomUUID?.() || String(Date.now()));
      L.upsertMove(state.meta, {
        id, clipId: trim.clip.key, name: $('#nm').value.trim() || `Move at ${L.fmt(s)}`, start: s, end: en,
        status: trim.status, note: $('#nt').value.trim(), createdAt: trim.move?.createdAt || new Date().toISOString(),
      });
      saveMeta();
      toast('Move saved');
      location.hash = `#/play/${enc(trim.clip.key)}/${id}`;
      break;
    }
    case 'delete':
      if (!confirm(`Delete “${trim.move.name}”? The clip stays in Drive.`)) break;
      L.deleteMove(state.meta, trim.move.id);
      saveMeta();
      location.hash = `#/play/${enc(trim.clip.key)}`;
      break;
  }
});
view.addEventListener('input', (e) => {
  if (e.target.id === 'q') {
    state.query = e.target.value;
    const pos = e.target.selectionStart;
    render();
    const q = $('#q');
    q.focus();
    q.setSelectionRange(pos, pos);
  }
});
view.addEventListener('change', (e) => {
  if (['file', 'fileme'].includes(e.target.id) && e.target.files.length) upload([...e.target.files], e.target.id === 'fileme');
});
const depth = (r) => (r.view === 'trim' ? 2 : r.view === 'play' ? 1 : 0);
let lastDepth = depth(L.parseRoute(location.hash));
window.addEventListener('hashchange', () => {
  const d = depth(L.parseRoute(location.hash));
  const dir = d > lastDepth ? 'push' : d < lastDepth ? 'pop' : null;
  lastDepth = d;
  if (!dir || !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return render();
  document.documentElement.dataset.nav = dir;
  document.startViewTransition(render);
});
// Compact title bar once the large title scrolls away.
window.addEventListener('scroll', () => document.body.classList.toggle('scrolled', window.scrollY > 40), { passive: true });
// Home-screen app: swipe in from the left edge to go back, as in iOS apps.
let edge = null;
const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
window.addEventListener('touchstart', (e) => {
  const t = e.touches[0];
  edge = standalone && t.clientX < 24 && document.body.classList.contains('full') && !document.body.classList.contains('fs') ? { x: t.clientX, y: t.clientY } : null;
}, { passive: true });
window.addEventListener('touchend', (e) => {
  const t = e.changedTouches[0];
  if (edge && t.clientX - edge.x > 70 && Math.abs(t.clientY - edge.y) < 60) $('.stage .nav a')?.click();
  edge = null;
}, { passive: true });
// Pick up clips added elsewhere (Drive app, Grok Bot) whenever the app comes back to the front.
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.loaded && !playing) refresh(true); });

// ---------- Start
(async function boot() {
  takeTokenFromUrl();
  if ('serviceWorker' in navigator && !FAKE) {
    try {
      await navigator.serviceWorker.register('sw.js');
      await navigator.serviceWorker.ready;
    } catch { /* falls back to downloading each clip */ }
  }
  if (!FAKE && CLIENT_ID && !token() && localStorage.getItem('signedIn') && !sessionStorage.getItem('triedSilent')) {
    sessionStorage.setItem('triedSilent', '1');
    return signIn('none'); // signed in before: renew quietly
  }
  render();
  if (FAKE || token()) refresh();
})();
