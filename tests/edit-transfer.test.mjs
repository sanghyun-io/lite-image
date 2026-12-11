import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultEdits, resolveCrop, rotateEdits, flipEdits, canonicalEdits } from '../js/edit-geom.js';
import { transferEdits, makeClip, groupsInUse, describeGroups } from '../js/edit-transfer.js';

const ALL = { crop: true, rotate: true, straighten: true, adjust: true, filter: true };
const NONE = { crop: false, rotate: false, straighten: false, adjust: false, filter: false };
const only = (k) => ({ ...NONE, [k]: true });
const e = (o) => ({ ...defaultEdits(), ...o });
const size = (edits, W, H) => {
  const c = resolveCrop(edits, W, H);
  return [c.w, c.h, c.x0, c.y0];
};

test('1:1 자르기는 이미지마다 가운데 최대 정사각형으로 다시 계산한다', () => {
  const clip = makeClip(e({ crop: { x: 0.1, y: 0, w: 0.75, h: 1 }, aspect: '1:1' }), 4000, 3000);
  assert.deepEqual(size(transferEdits(clip, null, 4000, 3000, ALL), 4000, 3000).slice(0, 2), [3000, 3000]);
  assert.deepEqual(size(transferEdits(clip, null, 3000, 4000, ALL), 3000, 4000).slice(0, 2), [3000, 3000]);
  const r = transferEdits(clip, null, 1920, 1080, ALL);
  assert.deepEqual(size(r, 1920, 1080), [1080, 1080, 420, 0]);
});

test('자유 비율 자르기는 상대 좌표를 그대로 쓴다', () => {
  const clip = makeClip(e({ crop: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } }), 4000, 3000);
  assert.deepEqual(size(transferEdits(clip, null, 4000, 3000, only('crop')), 4000, 3000), [2000, 1500, 400, 300]);
  assert.deepEqual(size(transferEdits(clip, null, 1920, 1080, only('crop')), 1920, 1080), [960, 540, 192, 108]);
});

test('같은 비율이면 전체 프레임이라 자르기가 없어진다', () => {
  const clip = makeClip(e({ crop: { x: 0, y: 0.1, w: 1, h: 0.8 }, aspect: '4:3' }), 4000, 3000);
  assert.equal(transferEdits(clip, null, 4000, 3000, only('crop')), null);
});

test('고정 비율의 가로/세로 방향은 원본과의 관계를 따른다', () => {
  const land = makeClip(e({ crop: { x: 0, y: 0, w: 1, h: 0.8 }, aspect: '3:2' }), 4000, 3000);
  const [w1, h1] = size(transferEdits(land, null, 3000, 4000, only('crop')), 3000, 4000);
  assert.ok(h1 > w1 && h1 === 4000 && Math.abs(w1 - 2667) <= 1);
  // 가로 사진에서 일부러 세로(3:2 세로)로 자른 경우: 세로 사진에는 가로로
  const odd = makeClip(e({ crop: { x: 0.3, y: 0, w: 0.4, h: 1 }, aspect: '3:2', portrait: true }), 4000, 3000);
  const [w2, h2] = size(transferEdits(odd, null, 3000, 4000, only('crop')), 3000, 4000);
  assert.ok(w2 > h2);
});

test('원본에 자르기가 없으면 대상의 자르기를 지운다', () => {
  const clip = makeClip(defaultEdits(), 4000, 3000);
  const target = e({ crop: { x: 0.2, y: 0.2, w: 0.5, h: 0.5 } });
  assert.equal(transferEdits(clip, target, 4000, 3000, only('crop')), null);
});

test('체크하지 않은 그룹은 대상의 기존 편집을 유지한다', () => {
  const clip = makeClip(e({ adjust: { brightness: 20, contrast: 0, saturation: 10, temperature: 0, sharpen: 0 } }), 4000, 3000);
  const target = e({ filter: { id: 'sepia', strength: 60 }, straighten: 3 });
  const r = transferEdits(clip, target, 4000, 3000, only('adjust'));
  assert.equal(r.adjust.brightness, 20);
  assert.equal(r.adjust.saturation, 10);
  assert.deepEqual(r.filter, { id: 'sepia', strength: 60 });
  assert.equal(r.straighten, 3);
});

test('회전·뒤집기를 원본 상태로 맞춘다', () => {
  let src = rotateEdits(defaultEdits(), 1);
  src = flipEdits(src, 'h');
  const clip = makeClip(src, 4000, 3000);
  const r = transferEdits(clip, null, 1000, 500, only('rotate'));
  const want = canonicalEdits(src);
  // flipV 단독 = flipH + 180° 회전(같은 방향 상태)
  const norm = (x) => (x.flipV ? { rot: (x.rot + 180) % 360, flipH: !x.flipH } : { rot: x.rot, flipH: x.flipH });
  assert.deepEqual(norm(r), norm(want));
  // 이미 회전된 대상을 회전 없음으로
  const back = transferEdits(makeClip(defaultEdits(), 4000, 3000), rotateEdits(defaultEdits(), 1), 1000, 500, only('rotate'));
  assert.equal(back, null);
});

test('수평 맞춤을 붙이면 자르기가 유효 범위로 줄어든다', () => {
  const clip = makeClip(e({ straighten: 10 }), 4000, 3000);
  const target = e({ crop: { x: 0, y: 0, w: 1, h: 1 }, aspect: 'free' });
  const r = transferEdits(clip, e({ crop: { x: 0, y: 0, w: 0.99, h: 0.99 } }), 4000, 3000, only('straighten'));
  assert.equal(r.straighten, 10);
  assert.ok(r.crop && r.crop.w < 0.99);
  assert.equal(transferEdits(clip, target, 4000, 3000, only('straighten')).straighten, 10);
});

test('그룹 사용 여부와 요약 문구', () => {
  const ed = e({ rot: 90, filter: { id: 'warm', strength: 80 } });
  const u = groupsInUse(ed);
  assert.deepEqual(u, { crop: false, rotate: true, straighten: false, adjust: false, filter: true });
  const d = describeGroups(ed);
  assert.equal(d.rotate, '오른쪽 90°');
  assert.equal(d.filter, '따뜻하게 80%');
});
