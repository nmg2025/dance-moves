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
    const copies = [...(had?.copies || []), { id: c.id, name: c.name, size: c.size }];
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

// A move is at least 0.2 s long and stays inside the clip (its end on a tenth at or before the clip's end).
export function normalizeRange(start, end, duration) {
  const max = Number.isFinite(duration) ? Math.floor(duration * 10 + 1e-6) / 10 : Infinity;
  let s = round1(Math.max(0, Math.min(start, end)));
  let e = Math.min(max, round1(Math.max(start, end)));
  if (e - s < 0.2) e = Math.min(max, s + 0.2);
  if (e - s < 0.2) s = Math.max(0, e - 0.2);
  return [round1(s), round1(e)];
}

// Moving one end of a move to t. Pushed past the other end, it carries that end along at the same length.
export function moveEnd([start, end], which, t, duration) {
  const len = Math.max(end - start, 0.2);
  if (which === 's') return t >= end ? normalizeRange(t, t + len, duration) : normalizeRange(t, end, duration);
  return t <= start ? normalizeRange(t - len, t, duration) : normalizeRange(start, t, duration);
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

// Notes keep their line breaks; a blank note removes the field.
export function setNote(meta, item, note) {
  const put = (o) => { const { note: _, ...rest } = o; return note.trim() ? { ...rest, note } : rest; };
  if (item.kind === 'move') meta.moves = (meta.moves || []).map((m) => (m.id === item.key ? put(m) : m));
  else meta.clips = { ...meta.clips, [item.key]: put(meta.clips?.[item.key] || {}) };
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
  meta.moves = (meta.moves || []).map((m) => (m.clipId === oldKey ? { ...m, clipId: newKey } : m));
  return meta;
}

// Drive sometimes labels videos application/octet-stream; trust the file name then.
export function videoFile(f) {
  if (f.mimeType?.startsWith('video/')) return f;
  const ext = f.mimeType === 'application/octet-stream' && /\.(mp4|m4v|mov)$/i.exec(f.name)?.[1].toLowerCase();
  return ext ? { ...f, mimeType: ext === 'mov' ? 'video/quicktime' : 'video/mp4' } : null;
}

// Clips merge by name, so a different video under a taken name gets " (2)", " (3)"…; the same bytes are already there (exists).
// sizes: Map of clip key -> byte sizes of the copies already in Drive.
export function uploadName(name, size, sizes) {
  const ext = (name.match(/\.[^.]+$/) || [''])[0];
  for (let n = 1; ; n++) {
    const next = n === 1 ? name : `${title(name)} (${n})${ext}`;
    const had = sizes.get(clipKey(next));
    if (!had) return { name: next, exists: false };
    if (had.some((s) => Number(s) === Number(size))) return { name: next, exists: true };
  }
}

const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
// JSON with sorted keys, so the same data compares equal whatever order its fields were written in.
export const stable = (x) => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((key) => [key, v[key]])) : v));
const same = (a, b) => stable(a) === stable(b);
const keysOf = (...os) => new Set(os.flatMap((o) => Object.keys(o || {})));

// Per field: what this device changed since base wins, everything else comes from remote.
function fields(b, l, r, skip = []) {
  const out = {};
  for (const k of keysOf(b, l, r)) {
    if (skip.includes(k)) continue;
    const v = same(l?.[k], b?.[k]) ? r?.[k] : l?.[k];
    if (v !== undefined) out[k] = clone(v);
  }
  return out;
}

// The last-seen copy is only an ancestor of the file it came from: against any other file (or none) merge as a union,
// so nothing that file lacks reads as "deleted there".
export const syncMerge = (base, baseId, local, remote, remoteId) => mergeMeta(remoteId === baseId ? base : {}, local, remote);

// Three-way merge of dance-moves.json: base = as last seen on Drive, local = this device, remote = Drive now.
export function mergeMeta(base, local, remote) {
  const out = fields(base, local, remote, ['clips', 'moves']);
  const [bc, lc, rc] = [base, local, remote].map((m) => m?.clips || {});
  out.clips = {};
  for (const k of keysOf(bc, lc, rc)) {
    if (k in bc && !(k in lc)) continue; // deleted (or renamed) here
    const v = same(lc[k], bc[k]) ? rc[k] : fields(bc[k], lc[k], rc[k]);
    if (v !== undefined) out.clips[k] = clone(v);
  }
  const [bm, lm, rm] = [base, local, remote].map((m) => new Map((m?.moves || []).map((x) => [x.id, x])));
  out.moves = [];
  for (const id of new Set([...rm.keys(), ...lm.keys()])) {
    const b = bm.get(id), l = lm.get(id), r = rm.get(id);
    if (b && !l) continue; // deleted here
    if (b && !r && same(l, b)) continue; // deleted there, untouched here
    out.moves.push(clone(!r ? l : !l ? r : fields(b, l, r))); // edited here but deleted there: kept whole
  }
  return out;
}

// Feed order: shuffled on every open, but anything watched in the last day sinks below the rest.
export function feedOrder(keys, seen = {}, now = Date.now(), rand = Math.random) {
  const day = 24 * 3600 * 1000;
  const ranked = keys.map((k) => [k, (now - (seen[k] || 0) < day ? 1 : 0) + rand()]);
  return new Map(ranked.sort((a, b) => a[1] - b[1]).map(([k], i) => [k, i]));
}

// Codex's study catalog (dance-clip-study-catalog.json): a title and tap-to-play moments per clip.
// Its clip_key is its own hash, so join on the Drive file ids it records, falling back to the original file name.
export function applyCatalog(clips, catalog) {
  const byRef = new Map();
  for (const e of catalog?.clips || []) {
    for (const id of [e.original_drive_id, e.playback_drive_id]) if (id) byRef.set(id, e);
    if (e.original_name) byRef.set(`name:${clipKey(e.original_name)}`, e);
  }
  return clips.map((c) => {
    const e = (c.copies || [c]).map((x) => byRef.get(x.id)).find(Boolean) || byRef.get(`name:${c.key}`);
    if (!e) return c;
    const moments = (e.moments || []).filter((m) => m.end_seconds > m.start_seconds)
      .map((m, i) => ({ id: `m${i + 1}`, name: m.label, start: m.start_seconds, end: m.end_seconds, moment: true }));
    return { ...c, title: e.display_title || e.title || c.title, kind: e.type || null, moments };
  });
}
