import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipKey, prettyTitle, toClip, mergeClips, fmt, normalizeRange, moveTick, chunks, parseRoute, buildItems, setStatus, upsertMove, deleteMove, title, esc, renamedFile, renameKey, feedOrder } from './logic.js';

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
