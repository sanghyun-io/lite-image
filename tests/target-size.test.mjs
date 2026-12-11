import test from 'node:test';
import assert from 'node:assert/strict';
import { searchColors, searchQuality } from '../js/target-size.js';

const fake = (log) => (c) => {
  log.push(c);
  return new ArrayBuffer(c * 1000);
};

test('searchColors: 64,500바이트 -> 64색, 5회 이하', async () => {
  const log = [];
  const r = await searchColors({ encode: fake(log), targetBytes: 64500 });
  assert.equal(r.colors, 64);
  assert.equal(r.note, null);
  assert.ok(log.length <= 5, String(log));
});

test('searchColors: 256색이 이미 목표 이하면 1회', async () => {
  const log = [];
  const r = await searchColors({ encode: fake(log), targetBytes: 1e9 });
  assert.equal(r.colors, 256);
  assert.equal(log.length, 1);
});

test('searchColors: 도달 불가 -> 2색 + TARGET_UNREACHABLE', async () => {
  const log = [];
  const r = await searchColors({ encode: fake(log), targetBytes: 1000 });
  assert.equal(r.colors, 2);
  assert.equal(r.note, 'TARGET_UNREACHABLE');
  assert.ok(log.length <= 5);
});

test('searchColors: 모든 목표에서 정답(가장 많은 색)을 고른다', async () => {
  const cands = [256, 192, 128, 96, 64, 48, 32, 24, 16, 12, 8, 4, 2];
  for (let t = 1; t <= 260; t += 7) {
    const log = [];
    const r = await searchColors({ encode: fake(log), targetBytes: t * 1000 });
    const want = cands.find((c) => c <= t);
    if (want === undefined) assert.equal(r.note, 'TARGET_UNREACHABLE');
    else assert.equal(r.colors, want, 'target ' + t);
    assert.ok(log.length <= 5);
  }
});

test('searchQuality 는 그대로 동작', async () => {
  const r = await searchQuality({ encode: (q) => new ArrayBuffer(q * 100), targetBytes: 5050 });
  assert.equal(r.quality, 50);
});
