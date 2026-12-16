// Pure helpers, shared by the app and the tests (node --test).

export const title = (name) => name.replace(/\.[^.]+$/, '');

// The same clip can sit in several folders, and Codex re-encodes copies ("-iphone", "-iphone-small"),
// which gives them new Drive file ids. Moves hang off this name-based key so they survive that.
export function clipKey(name) {
  let t = title(name).trim().toLowerCase();
  while (/[-_ ](iphone|small|compressed|optimized)$/.test(t)) t = t.replace(/[-_ ](iphone|small|compressed|optimized)$/, '');
  return t;
}

// "143 - IMG_0647-iphone.mov" -> "IMG_0647"
export const prettyTitle = (name) => title(name).replace(/[-_ ](iphone|small|compressed|optimized)(?=([-_ ](iphone|small|compressed|optimized))*$)/gi, '').replace(/^\d{2,4} - /, '');

export const toClip = (file, collection) => ({ ...file, key: clipKey(file.name), title: prettyTitle(file.name), collection });

// One entry per key: play the smallest copy, keep the collection of the folder listed first.
export function mergeClips(clips) {
  const byKey = new Map();
  for (const c of clips) {
    const had = byKey.get(c.key);
    const copies = [...(had?.copies || []), { id: c.id, name: c.name }];
    if (!had) byKey.set(c.key, { ...c, copies });
    else if (Number(c.size || Infinity) < Number(had.size || Infinity)) byKey.set(c.key, { ...c, collection: had.collection, title: had.title, copies });
    else had.copies = copies;
  }
  return [...byKey.values()];
}

export function fmt(t, precise = false) {
  if (!Number.isFinite(t) || t < 0) t = 0;
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  const ss = precise ? s.toFixed(1).padStart(4, '0') : String(Math.floor(s)).padStart(2, '0');
  return `${m}:${ss}`;
}

const round1 = (x) => Math.round(x * 10) / 10;

// A move is at least 0.2 s long and stays inside the clip.
export function normalizeRange(start, end, duration) {
  let s = Math.max(0, Math.min(start, end));
  let e = Math.max(start, end);
  if (Number.isFinite(duration)) e = Math.min(duration, e);
  if (e - s < 0.2) e = Number.isFinite(duration) ? Math.min(duration, s + 0.2) : s + 0.2;
  if (e - s < 0.2) s = Math.max(0, e - 0.2);
  return [round1(s), round1(e)];
}

// What to do when "just the move" playback reaches t: keep going, jump back, or stop.
export function moveTick(t, start, end, loop) {
  if (t < end) return 'play';
  return loop ? 'restart' : 'stop';
}

// Byte ranges for a resumable upload; every chunk but the last is a multiple of 256 KiB, as Drive requires.
export function chunks(size, chunk = 8 * 1024 * 1024) {
  if (chunk % (256 * 1024)) throw new Error('chunk must be a multiple of 256 KiB');
  const out = [];
  for (let start = 0; start < size; start += chunk) out.push([start, Math.min(size, start + chunk) - 1]);
  return out;
}

export function parseRoute(hash) {
  const [view = 'feed', a, b] = (hash || '').replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  return { view, clipId: a || null, moveId: b || null };
}

// Clips come from Drive; meta is our dance-moves.json. Every clip is also a "move" you can mark.
export function buildItems(clips, meta) {
  const byId = new Map(clips.map((c) => [c.key, c]));
  const items = clips.map((c) => ({
    kind: 'clip', key: c.key, clipId: c.key, name: meta.clips?.[c.key]?.name || c.title, collection: c.collection,
    start: 0, end: null, status: meta.clips?.[c.key]?.status || null, note: meta.clips?.[c.key]?.note || '', at: c.createdTime || '',
  }));
  for (const m of meta.moves || []) {
    const c = byId.get(m.clipId);
    if (!c) continue; // its clip was deleted or moved out of the folder
    items.push({
      kind: 'move', key: m.id, clipId: m.clipId, name: m.name, collection: c.collection,
      start: m.start, end: m.end, status: m.status || null, note: m.note || '', at: m.createdAt || '',
    });
  }
  return items.sort((x, y) => y.at.localeCompare(x.at));
}

// Tapping the status you already have clears it.
export function setStatus(meta, item, status) {
  const next = item.status === status ? null : status;
  if (item.kind === 'move') {
    meta.moves = meta.moves.map((m) => (m.id === item.key ? { ...m, status: next } : m));
  } else {
    meta.clips = { ...meta.clips, [item.key]: { ...(meta.clips?.[item.key] || {}), status: next } };
  }
  return meta;
}

export function upsertMove(meta, move) {
  const moves = meta.moves || [];
  meta.moves = moves.some((m) => m.id === move.id) ? moves.map((m) => (m.id === move.id ? { ...m, ...move } : m)) : [...moves, move];
  return meta;
}

export function deleteMove(meta, id) {
  meta.moves = (meta.moves || []).filter((m) => m.id !== id);
  return meta;
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Renaming a clip renames every Drive copy, keeping each copy's own "-iphone…" ending and file type.
export function renamedFile(oldName, newTitle) {
  const ext = (oldName.match(/\.[^.]+$/) || [''])[0];
  const t = title(oldName);
  const ending = t.slice(clipKey(oldName).length);
  return `${newTitle.replace(/[\/\\]/g, '-').trim()}${ending}${ext}`;
}

// Moves and notes hang off the clip key, so a rename moves them to the new key.
export function renameKey(meta, oldKey, newKey) {
  if (oldKey === newKey) return meta;
  const { [oldKey]: info, ...rest } = meta.clips || {};
  if (info) { const { name, ...keep } = info; if (Object.keys(keep).length) rest[newKey] = keep; }
  meta.clips = rest;
  for (const m of meta.moves) if (m.clipId === oldKey) m.clipId = newKey;
  return meta;
}

// Feed order: shuffled on every open, but anything watched in the last day sinks below the rest.
export function feedOrder(keys, seen = {}, now = Date.now(), rand = Math.random) {
  const day = 24 * 3600 * 1000;
  const ranked = keys.map((k) => [k, (now - (seen[k] || 0) < day ? 1 : 0) + rand()]);
  return new Map(ranked.sort((a, b) => a[1] - b[1]).map(([k], i) => [k, i]));
}
