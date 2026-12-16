import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipKey, prettyTitle, toClip, mergeClips, fmt, normalizeRange, moveTick, chunks, parseRoute, buildItems, setStatus, upsertMove, deleteMove, title, esc, renamedFile, renameKey, feedOrder, mergeMeta, uploadName, videoFile, stable, syncMerge, moveEnd, setNote, applyCatalog } from './logic.js';

test('fmt', () => {
  assert.equal(fmt(0), '0:00');
  assert.equal(fmt(65.4), '1:05');
  assert.equal(fmt(42.04, true), '0:42.0');
  assert.equal(fmt(NaN), '0:00');
});

test('normalizeRange keeps moves inside the clip and at least 0.2 s', () => {
  assert.deepEqual(normalizeRange(9, 3, 20), [3, 9]);
  assert.deepEqual(normalizeRange(-1, 30, 20), [0, 20]);
  assert.deepEqual(normalizeRange(5, 5, 20), [5, 5.2]);
  assert.deepEqual(normalizeRange(20, 20, 20), [19.8, 20]);
  assert.deepEqual(normalizeRange(3, 10.06, 10.06), [3, 10]); // never rounds past the clip's end
  assert.deepEqual(normalizeRange(10.06, 10.06, 10.06), [9.8, 10]);
  assert.deepEqual(normalizeRange(0, 1, 0.3), [0, 0.3]);
});

test('moveEnd carries the other end along instead of swapping', () => {
  assert.deepEqual(moveEnd([0, 4], 's', 12, 20), [12, 16]);
  assert.deepEqual(moveEnd([0, 4], 's', 18, 20), [18, 20]);
  assert.deepEqual(moveEnd([0, 4], 's', 2, 20), [2, 4]);
  assert.deepEqual(moveEnd([0, 4], 's', 3.9, 20), [3.9, 4.1]);
  assert.deepEqual(moveEnd([5, 9], 'e', 7, 20), [5, 7]);
  assert.deepEqual(moveEnd([5, 9], 'e', 3, 20), [0, 3]);
  assert.deepEqual(moveEnd([5, 9], 'e', 2, 20), [0, 2]);
  assert.deepEqual(moveEnd([5, 9], 'e', 25, 20), [5, 20]);
  assert.deepEqual(moveEnd([10, 12], 'e', 9, 20), [7, 9]);
});

test('setNote keeps line breaks and drops a blank note', () => {
  const meta = { clips: { a: { status: 'learn', note: 'x' } }, moves: [{ id: 'm', note: 'y' }] };
  setNote(meta, { kind: 'clip', key: 'a' }, 'one\ntwo');
  setNote(meta, { kind: 'clip', key: 'b' }, 'new');
  setNote(meta, { kind: 'move', key: 'm' }, '  ');
  assert.deepEqual(meta, { clips: { a: { status: 'learn', note: 'one\ntwo' }, b: { note: 'new' } }, moves: [{ id: 'm' }] });
});

test('moveTick', () => {
  assert.equal(moveTick(4, 2, 5, true), 'play');
  assert.equal(moveTick(5, 2, 5, true), 'restart');
  assert.equal(moveTick(5.3, 2, 5, false), 'stop');
});

test('chunks cover the file exactly', () => {
  const MiB = 1024 * 1024;
  assert.deepEqual(chunks(20 * MiB), [[0, 8 * MiB - 1], [8 * MiB, 16 * MiB - 1], [16 * MiB, 20 * MiB - 1]]);
  assert.deepEqual(chunks(10), [[0, 9]]);
  assert.throws(() => chunks(10, 1000));
});

test('parseRoute', () => {
  assert.deepEqual(parseRoute(''), { view: 'feed', clipId: null, moveId: null });
  assert.deepEqual(parseRoute('#/play/abc/m1'), { view: 'play', clipId: 'abc', moveId: 'm1' });
});

test('items, status toggling, moves', () => {
  const clips = [
    { id: 'x1', key: 'c1', title: title('Barrel Roll Dip.mp4'), collection: 'Top', createdTime: '2026-04-01' },
    { id: 'x2', key: 'c2', title: 'Tornado 1', collection: 'Inbox', createdTime: '2026-04-02' },
  ];
  let meta = { v: 1, clips: {}, moves: [] };
  meta = upsertMove(meta, { id: 'm1', clipId: 'c1', name: 'Roll', start: 1, end: 3, status: 'learn', createdAt: '2026-05-01' });
  meta = upsertMove(meta, { id: 'gone', clipId: 'deleted', name: 'x', start: 0, end: 1, createdAt: '2026-06-01' });
  let items = buildItems(clips, meta);
  assert.deepEqual(items.map((i) => i.key), ['m1', 'c2', 'c1']);
  assert.equal(items[2].name, 'Barrel Roll Dip');

  meta = setStatus(meta, items[1], 'know');
  assert.equal(meta.clips.c2.status, 'know');
  items = buildItems(clips, meta);
  meta = setStatus(meta, items.find((i) => i.key === 'c2'), 'know');
  assert.equal(meta.clips.c2.status, null);

  meta = upsertMove(meta, { id: 'm1', name: 'Barrel roll' });
  assert.equal(meta.moves.find((m) => m.id === 'm1').name, 'Barrel roll');
  assert.equal(meta.moves.find((m) => m.id === 'm1').start, 1);
  meta = deleteMove(meta, 'm1');
  assert.equal(meta.moves.some((m) => m.id === 'm1'), false);
});

test('esc', () => assert.equal(esc('<a href="x">&\''), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;'));

test('clip keys survive copies and re-encodes; merge keeps the smallest copy', () => {
  assert.equal(clipKey('004 - VlSPKCyGLCA-iphone-small.mp4'), clipKey('004 - VlSPKCyGLCA.MOV'));
  assert.equal(clipKey('Barrel Roll Dip.mp4'), 'barrel roll dip');
  assert.equal(prettyTitle('143 - IMG_0647-iphone.MOV'), 'IMG_0647');
  assert.equal(prettyTitle('Backflip - Crossbow.MP4'), 'Backflip - Crossbow');
  const a = toClip({ id: 'a', name: 'Barrel Roll Dip.mp4', size: '14363578' }, 'Swing Dance');
  const b = toClip({ id: 'b', name: 'Barrel Roll Dip-iphone.mp4', size: '3000000' }, 'App Library');
  const c = toClip({ id: 'c', name: 'Tornado 1.MP4', size: '10' }, 'App Library');
  const merged = mergeClips([a, b, c]);
  assert.equal(merged.length, 2);
  const barrel = merged.find((m) => m.key === 'barrel roll dip');
  assert.equal(barrel.id, 'b');
  assert.equal(barrel.collection, 'Swing Dance');
  assert.deepEqual(parseRoute('#/play/barrel%20roll%20dip/m1'), { view: 'play', clipId: 'barrel roll dip', moveId: 'm1' });
});

test('rename keeps endings and moves follow the new key', () => {
  assert.equal(renamedFile('143 - IMG_0647-iphone-small.mp4', 'Cuddle Switch'), 'Cuddle Switch-iphone-small.mp4');
  assert.equal(renamedFile('IMG_0647.MOV', 'A/B'), 'A-B.MOV');
  assert.equal(clipKey(renamedFile('143 - IMG_0647-iphone.mov', 'Cuddle Switch')), 'cuddle switch');
  const meta = { clips: { 'img_0647': { name: 'Old', status: 'learn' } }, moves: [{ id: 'm', clipId: 'img_0647' }, { id: 'n', clipId: 'other' }] };
  renameKey(meta, 'img_0647', 'cuddle switch');
  assert.deepEqual(meta.clips, { 'cuddle switch': { status: 'learn' } });
  assert.deepEqual(meta.moves.map((m) => m.clipId), ['cuddle switch', 'other']);
  const merged = mergeClips([{ id: 'a', name: 'x.mov', key: 'x', size: 9 }, { id: 'b', name: 'x-iphone.mp4', key: 'x', size: 3 }]);
  assert.deepEqual(merged.map((c) => [c.id, c.copies.map((k) => k.id)]), [['b', ['a', 'b']]]);
});

test('feed order shuffles and sinks recently watched', () => {
  const keys = ['a', 'b', 'c', 'd'];
  const now = 1e12; const o = feedOrder(keys, { a: now - 1000, b: now - 9e7 }, now);
  assert.equal(o.get('a'), 3);
  assert.deepEqual([...o.values()].sort(), [0, 1, 2, 3]);
  const orders = new Set(Array.from({ length: 20 }, () => [...feedOrder(keys, {}).keys()].join()));
  assert.ok(orders.size > 1);
});

test('mergeMeta: each side keeps its own edits, per field and per move', () => {
  const base = { v: 1, extra: 'keep', clips: { a: { status: 'learn', note: 'x' }, gone: { status: 'know' } }, moves: [
    { id: 'm1', clipId: 'a', name: 'One', start: 1, end: 2 }, { id: 'm2', clipId: 'a', name: 'Two' },
    { id: 'm3', clipId: 'a', name: 'Three' }, { id: 'm4', clipId: 'a', name: 'Four' }] };
  const snap = stable(base);
  const local = { v: 1, extra: 'keep', clips: { a: { status: 'know', note: 'x' }, c: { me: true } }, moves: [
    { id: 'm1', clipId: 'a', name: 'Uno', start: 1, end: 2 }, { id: 'm3', clipId: 'a', name: 'Three' },
    { id: 'm4', clipId: 'a', name: 'Four!' }, { id: 'new', clipId: 'c', name: 'Mine' }] };
  const remote = { v: 1, extra: 'keep', later: 1, clips: { a: { status: 'learn', note: 'y' }, gone: { status: 'know' }, b: { name: 'B' } }, moves: [
    { id: 'm1', clipId: 'a', name: 'One', start: 5, end: 6 }, { id: 'm2', clipId: 'a', name: 'Two' },
    { id: 'm3', clipId: 'a', name: 'Three' }, { id: 'theirs', clipId: 'b', name: 'Theirs' }] };
  const out = mergeMeta(base, local, remote);
  assert.deepEqual(out.clips, { a: { status: 'know', note: 'y' }, b: { name: 'B' }, c: { me: true } });
  assert.deepEqual(out.moves, [
    { id: 'm1', clipId: 'a', name: 'Uno', start: 5, end: 6 }, // both edited different fields
    { id: 'm3', clipId: 'a', name: 'Three' }, // untouched
    { id: 'theirs', clipId: 'b', name: 'Theirs' }, // added there
    { id: 'm4', clipId: 'a', name: 'Four!' }, // edited here, deleted there: kept
    { id: 'new', clipId: 'c', name: 'Mine' }, // added here
  ]); // m2 deleted here
  assert.equal(out.extra, 'keep');
  assert.equal(out.later, 1);
  assert.equal(stable(base), snap);
  out.moves[1].name = 'changed';
  assert.equal(base.moves[2].name, 'Three'); // no shared objects
  assert.deepEqual(mergeMeta(undefined, { clips: { a: { me: true } } }, {}), { clips: { a: { me: true } }, moves: [] });
  assert.deepEqual(mergeMeta({}, {}, { v: 1, moves: [{ id: 'x' }] }), { v: 1, clips: {}, moves: [{ id: 'x' }] });
});

test('mergeMeta: a deleted field or note stays deleted; a remote deletion of an untouched move wins', () => {
  const base = { clips: { a: { me: true, note: 'n' } }, moves: [{ id: 'm', name: 'x' }] };
  const local = { clips: { a: { note: 'n' } }, moves: [{ id: 'm', name: 'x' }] };
  const remote = { clips: { a: { me: true, note: 'n', status: 'learn' } }, moves: [] };
  assert.deepEqual(mergeMeta(base, local, remote), { clips: { a: { note: 'n', status: 'learn' } }, moves: [] });
});

test('mergeMeta: a rename here merges with an unrelated edit there', () => {
  const base = { v: 1, clips: { img_0647: { name: 'Old', status: 'learn' } }, moves: [{ id: 'm', clipId: 'img_0647', name: 'Dip' }] };
  const local = renameKey(JSON.parse(JSON.stringify(base)), 'img_0647', 'cuddle switch');
  const remote = { v: 1, clips: { img_0647: { name: 'Old', status: 'learn' }, other: { status: 'know' } }, moves: [...base.moves, { id: 'n', clipId: 'other', name: 'Spin' }] };
  const out = mergeMeta(base, local, remote);
  assert.deepEqual(out.clips, { 'cuddle switch': { status: 'learn' }, other: { status: 'know' } });
  assert.deepEqual(out.moves.map((m) => [m.id, m.clipId]), [['m', 'cuddle switch'], ['n', 'other']]);
  assert.equal(base.moves[0].clipId, 'img_0647'); // renameKey left the original moves alone
});

test('stable ignores key order', () => assert.equal(stable({ a: 1, b: { c: 2, d: [1, { e: 1, f: 2 }] } }), stable({ b: { d: [1, { f: 2, e: 1 }], c: 2 }, a: 1 })));

test('uploadName: same bytes are already there, a different video gets a free name', () => {
  const sizes = new Map([['img_0647', [100, 40]], ['img_0647 (2)', [200]]]);
  assert.deepEqual(uploadName('Spin.MOV', 5, sizes), { name: 'Spin.MOV', exists: false });
  assert.deepEqual(uploadName('IMG_0647.MOV', 100, sizes), { name: 'IMG_0647.MOV', exists: true });
  assert.deepEqual(uploadName('IMG_0647.MOV', 200, sizes), { name: 'IMG_0647 (2).MOV', exists: true });
  assert.deepEqual(uploadName('IMG_0647.MOV', 300, sizes), { name: 'IMG_0647 (3).MOV', exists: false });
  assert.deepEqual(uploadName('img_0647-iphone.mp4', 300, sizes), { name: 'img_0647-iphone (2).mp4', exists: false });
  assert.equal(uploadName('IMG_0647.MOV', '40', sizes).exists, true);
});

test('videoFile trusts the extension when Drive says octet-stream', () => {
  assert.equal(videoFile({ name: 'a.txt', mimeType: 'application/octet-stream' }), null);
  assert.equal(videoFile({ name: 'a.MOV', mimeType: 'application/octet-stream' }).mimeType, 'video/quicktime');
  assert.equal(videoFile({ name: 'a.m4v', mimeType: 'application/octet-stream' }).mimeType, 'video/mp4');
  assert.equal(videoFile({ name: 'a', mimeType: 'video/webm' }).mimeType, 'video/webm');
});

test('syncMerge: a missing or different moves file never wipes what this device has', () => {
  const base = { v: 1, clips: { a: { status: 'know' } }, moves: [{ id: 'm', name: 'Dip' }] };
  const local = JSON.parse(JSON.stringify(base));
  const empty = { v: 1, clips: {}, moves: [] };
  assert.deepEqual(mergeMeta(base, local, empty), empty); // why: same file, so these were deleted there
  assert.deepEqual(syncMerge(base, 'f1', local, empty, null), base); // file gone: keep everything
  const other = { v: 1, clips: { b: { me: true } }, moves: [{ id: 'n' }] };
  assert.deepEqual(syncMerge(base, 'f1', local, other, 'f2'), { v: 1, clips: { a: { status: 'know' }, b: { me: true } }, moves: [{ id: 'n' }, { id: 'm', name: 'Dip' }] });
  assert.deepEqual(syncMerge(base, 'f1', local, empty, 'f1'), empty);
});

test('applyCatalog joins on Drive id or original name and turns moments into playable ranges', () => {
  const cat = { clips: [
    { original_drive_id: 'a', playback_drive_id: 'p', original_name: 'x.mp4', display_title: 'Move · Side Dip', type: 'Move',
      moments: [{ start_seconds: 1, end_seconds: 4, label: 'Entry' }, { start_seconds: 5, end_seconds: 5, label: 'empty' }] },
    { original_drive_id: 'zz', original_name: '003 - IMG_1-iphone.mov', display_title: 'Combo · Wrap', moments: [] },
  ] };
  const clips = [
    { key: 'k1', id: 'other', title: 'k1', copies: [{ id: 'other' }, { id: 'a' }] },
    { key: '003 - img_1', id: 'q', title: 'IMG_1', copies: [{ id: 'q' }] },
    { key: 'k3', id: 'n', title: 'Plain', copies: [{ id: 'n' }] },
  ];
  const [a, b, c] = applyCatalog(clips, cat);
  assert.equal(a.title, 'Move · Side Dip');
  assert.deepEqual(a.moments, [{ id: 'm1', name: 'Entry', start: 1, end: 4, moment: true }]);
  assert.equal(b.title, 'Combo · Wrap');
  assert.equal(c, clips[2]);
  assert.deepEqual(applyCatalog(clips, null), clips);
});
