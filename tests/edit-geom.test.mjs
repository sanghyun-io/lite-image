import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultEdits, normalizeEdits, canonicalEdits, editsKey, resolveCrop, makeGeom, validRect, rotateEdits, flipEdits } from '../js/edit-geom.js';

const E = (o) => normalizeEdits({ ...defaultEdits(), ...o });

test('canonicalEdits: 기본값은 null', () => {
  assert.equal(canonicalEdits(defaultEdits()), null);
  assert.equal(canonicalEdits(null), null);
  assert.equal(editsKey(null), '');
  assert.equal(canonicalEdits(E({ filter: { id: 'sepia', strength: 0 } })), null);
  assert.equal(canonicalEdits(E({ crop: { x: 0, y: 0, w: 1, h: 1 } })), null);
  assert.notEqual(canonicalEdits(E({ adjust: { brightness: 1 } })), null);
});

test('범위 고정과 NaN', () => {
  const n = normalizeEdits({ straighten: 99, adjust: { brightness: 500, sharpen: -4 }, rot: 450 });
  assert.equal(n.straighten, 45);
  assert.equal(n.adjust.brightness, 100);
  assert.equal(n.adjust.sharpen, 0);
  assert.equal(n.rot, 90);
  assert.equal(normalizeEdits({ straighten: NaN }).straighten, 0);
  assert.equal(normalizeEdits({ straighten: 10.04 }).straighten, 10);
});

test('90도 네 번 = 항등', () => {
  let e = defaultEdits();
  for (let i = 0; i < 4; i++) e = rotateEdits(e, 1);
  assert.equal(canonicalEdits(e), null);
});

test('정규형: 좌우 뒤집기 후 90도 == 90도 후 상하 뒤집기', () => {
  const a = rotateEdits(flipEdits(defaultEdits(), 'h'), 1);
  const b = flipEdits(rotateEdits(defaultEdits(), 1), 'v');
  assert.equal(editsKey(a), editsKey(b));
});

test('자르기: 4000x3000 비율', () => {
  const c11 = resolveCrop(E({ aspect: '1:1', crop: { x: 0.125, y: 0, w: 0.75, h: 1 } }), 4000, 3000);
  assert.deepEqual([c11.x0, c11.y0, c11.w, c11.h], [500, 0, 3000, 3000]);
  const c169 = resolveCrop(E({ aspect: '16:9', crop: { x: 0, y: 0.125, w: 1, h: 0.75 } }), 4000, 3000);
  assert.deepEqual([c169.w, c169.h], [4000, 2250]);
  const p = resolveCrop(E({ aspect: '16:9', portrait: true, crop: { x: 0.2891, y: 0, w: 0.4219, h: 1 } }), 4000, 3000);
  assert.deepEqual([p.w, p.h], [1688, 3000]);
  const r = resolveCrop(E({ rot: 90, aspect: '4:3', portrait: true }), 4000, 3000);
  assert.equal(r.Wp, 3000);
  assert.ok(Math.abs(r.w / r.h - 0.75) < 0.001);
});

test('수평 10도: 자동 최대 사각형 3288x2466, 꼭짓점이 이미지 안', () => {
  const e = E({ straighten: 10 });
  const c = resolveCrop(e, 4000, 3000);
  assert.ok(Math.abs(c.w - 3288) <= 1 && Math.abs(c.h - 2466) <= 1, `${c.w}x${c.h}`);
  assert.ok(validRect(makeGeom(e, 4000, 3000), c.x0, c.y0, c.w, c.h));
});

test('수평 ±45 끝값에서도 유효, 기존 자르기는 줄어든다', () => {
  for (const s of [45, -45, 0.1, -17.3]) {
    const e = E({ straighten: s });
    const c = resolveCrop(e, 1000, 600);
    assert.ok(validRect(makeGeom(e, 1000, 600), c.x0, c.y0, c.w, c.h), String(s));
    const e2 = E({ straighten: s, crop: { x: 0, y: 0, w: 1, h: 1 }, aspect: 'free' });
    const c2 = resolveCrop(e2, 1000, 600);
    assert.ok(validRect(makeGeom(e2, 1000, 600), c2.x0, c2.y0, c2.w, c2.h), 'crop ' + s);
  }
  const big = resolveCrop(E({ straighten: 20, crop: { x: 0, y: 0, w: 0.9999, h: 0.9999 } }), 1000, 600);
  assert.ok(big.w < 1000 && big.h < 600);
});

test('1px 미만 자르기는 1x1', () => {
  const c = resolveCrop(E({ crop: { x: 0.5, y: 0.5, w: 0.0001, h: 0.0001 } }), 100, 100);
  assert.deepEqual([c.w, c.h], [1, 1]);
});
