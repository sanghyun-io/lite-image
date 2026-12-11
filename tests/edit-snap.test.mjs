import test from 'node:test';
import assert from 'node:assert/strict';
import { snapAxis, snapMove, snapResize, guidesFor, SNAP_IN, SNAP_OUT } from '../js/edit-snap.js';
import { defaultEdits, normalizeEdits, resolveCrop, makeGeom } from '../js/edit-geom.js';

const frame = { Wp: 1000, Hp: 800 };

test('snapAxis: 8px 안이면 붙고 밖이면 안 붙는다', () => {
  assert.deepEqual(snapAxis(505, 500, 1, false), { value: 500, snapped: true });
  assert.equal(snapAxis(500 + SNAP_IN, 500, 1, false).snapped, true);
  assert.deepEqual(snapAxis(509, 500, 1, false), { value: 509, snapped: false });
});

test('snapAxis: 히스테리시스 - 붙은 뒤 14px 까지 유지, 넘으면 raw 로 복귀', () => {
  assert.equal(snapAxis(510, 500, 1, true).snapped, true);
  assert.equal(snapAxis(500 + SNAP_OUT, 500, 1, true).snapped, true);
  assert.deepEqual(snapAxis(515, 500, 1, true), { value: 515, snapped: false });
  assert.equal(snapAxis(510, 500, 1, false).snapped, false);
});

test('snapAxis: 화면 px 변환 - k 가 크면(축소 표시) 프레임 거리가 더 멀어도 붙는다', () => {
  // k=4: 프레임 32px = 화면 8px
  assert.equal(snapAxis(532, 500, 4, false).snapped, true);
  assert.equal(snapAxis(533, 500, 4, false).snapped, false);
  // k=0.5(확대): 프레임 4px = 화면 8px
  assert.equal(snapAxis(504, 500, 0.5, false).snapped, true);
  assert.equal(snapAxis(505, 500, 0.5, false).snapped, false);
});

test('snapAxis: Alt(enabled=false)면 끔', () => {
  assert.deepEqual(snapAxis(501, 500, 1, true, false), { value: 501, snapped: false });
});

test('snapMove: 중심이 가까우면 정확히 중앙, 가로·세로 독립(십자)', () => {
  const r = snapMove({ x: 303, y: 253, w: 400, h: 300 }, frame, 1, { x: false, y: false });
  assert.deepEqual(r.state, { x: true, y: true });
  assert.equal(r.rect.x + r.rect.w / 2, 500);
  assert.equal(r.rect.y + r.rect.h / 2, 400);
  const r2 = snapMove({ x: 303, y: 100, w: 400, h: 300 }, frame, 1, { x: false, y: false });
  assert.deepEqual(r2.state, { x: true, y: false });
  assert.equal(r2.rect.y, 100);
});

test('snapMove: 붙은 상태 유지, 14px 넘으면 포인터 기준 위치로 복귀', () => {
  let st = { x: false, y: false };
  let r = snapMove({ x: 305, y: 0, w: 400, h: 100 }, frame, 1, st);
  st = r.state;
  assert.equal(st.x, true);
  r = snapMove({ x: 312, y: 0, w: 400, h: 100 }, frame, 1, st); // 중심 512: 12px
  assert.equal(r.state.x, true);
  assert.equal(r.rect.x, 300);
  r = snapMove({ x: 316, y: 0, w: 400, h: 100 }, frame, 1, r.state); // 16px
  assert.equal(r.state.x, false);
  assert.equal(r.rect.x, 316);
});

test('snapMove: enabled=false 면 raw 그대로', () => {
  const raw = { x: 301, y: 251, w: 400, h: 300 };
  const r = snapMove(raw, frame, 1, { x: true, y: true }, false);
  assert.deepEqual(r.rect, raw);
  assert.deepEqual(r.state, { x: false, y: false });
});

test('snapResize: 자유 비율에서 움직이는 변이 중앙선에 붙는다', () => {
  const start = { x: 100, y: 100, w: 300, h: 300 }; // 오른쪽 변 400
  const r = snapResize({ start, h: 'e', dx: 96, dy: 0, a: null, frame, k: 1, state: { x: false, y: false } });
  assert.equal(r.state.x, true);
  assert.equal(start.x + start.w + r.dx, 500);
  assert.equal(r.state.y, false);
  const r2 = snapResize({ start, h: 'se', dx: 96, dy: 3, a: null, frame, k: 1, state: { x: false, y: false } });
  assert.deepEqual(r2.state, { x: true, y: true });
  assert.ok(Math.abs(start.y + start.h + r2.dy - 400) < 1e-6);
});

test('snapResize: 비율 고정 모서리는 주축 한 축만 스냅', () => {
  const start = { x: 100, y: 100, w: 300, h: 300 };
  // 가로가 주축(dx 가 커서) -> x 만
  const r = snapResize({ start, h: 'se', dx: 96, dy: 10, a: 1, frame, k: 1, state: { x: false, y: false } });
  assert.equal(r.state.x, true);
  assert.equal(r.state.y, false);
  // 다른 축 변위는 스냅된 크기에 맞춰 고쳐진다(비율 1:1 이므로 dy === dx)
  assert.equal(start.x + start.w + r.dx, 500);
  assert.ok(Math.abs(r.dy - r.dx) < 1e-6);
});

test('snapResize: 비율 고정 모서리는 중앙 양쪽에서 같은 규칙(max(w,h*a) 에 안 밀림)', () => {
  const start = { x: 100, y: 100, w: 300, h: 300 };
  // resizeRect 의 비율 고정 모서리 규칙(SE): w = max(w, h*a)
  const sizeW = (dx, dy, a) => Math.max(start.w + dx, (start.h + dy) * a);
  for (const t of [-7, -4, 0, 4, 7]) {
    // 포인터가 대각선으로 이동. 목표 오른쪽 변 = 500 + t
    const r = snapResize({ start, h: 'se', dx: 100 + t, dy: 100 + t, a: 1, frame, k: 1, state: { x: false, y: false } });
    assert.equal(r.state.x, true, 't=' + t);
    assert.ok(Math.abs(sizeW(r.dx, r.dy, 1) - 400) < 1e-6, 't=' + t);
  }
  // y 주축(a=0.5: 폭이 높이의 절반)
  const s2 = { x: 100, y: 100, w: 150, h: 300 };
  const r = snapResize({ start: s2, h: 'se', dx: 2, dy: 6, a: 0.5, frame, k: 1, state: { x: false, y: false } });
  assert.equal(r.state.y, true);
  assert.ok(Math.abs(s2.y + s2.h + r.dy - 400) < 1e-6);
  assert.ok(Math.abs(Math.max(s2.w + r.dx, (s2.h + r.dy) * 0.5) - 150) < 1e-6);
});

test('snapResize: 비율 고정 변 핸들은 자기 축만, Alt 면 변위 그대로', () => {
  const start = { x: 100, y: 100, w: 300, h: 200 };
  const r = snapResize({ start, h: 's', dx: 0, dy: 96, a: 1, frame, k: 1, state: { x: false, y: false } });
  assert.equal(r.state.y, true);
  assert.equal(start.y + start.h + r.dy, 400);
  const off = snapResize({ start, h: 's', dx: 0, dy: 96, a: 1, frame, k: 1, state: { x: false, y: true }, enabled: false });
  assert.equal(off.dy, 96);
  assert.deepEqual(off.state, { x: false, y: false });
});

test('guidesFor: 최종 사각형이 실제로 중앙일 때만 가이드', () => {
  const rect = { x: 300, y: 250, w: 400, h: 300 };
  assert.deepEqual(guidesFor(rect, 'move', frame, { x: true, y: true }), { v: true, h: true });
  // clamp 로 밀려났으면 표시하지 않는다
  assert.deepEqual(guidesFor({ ...rect, x: 290 }, 'move', frame, { x: true, y: false }), { v: false, h: false });
  assert.deepEqual(guidesFor({ x: 100, y: 100, w: 400, h: 300 }, 'e', frame, { x: true, y: false }), { v: true, h: false });
});

test('결과 픽셀: 중앙에 붙으면 좌우·상하 여백 차이가 1px 이하(crop 비율 변환 포함)', () => {
  const W = 4001;
  const H = 3000;
  const e0 = normalizeEdits({ ...defaultEdits(), aspect: 'free', crop: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 } });
  const c = resolveCrop(e0, W, H);
  const g = makeGeom(e0, W, H);
  // 화면 폭 800px 로 표시했다고 가정 -> k = W/800
  const k = g.Wp / 800;
  const raw = { x: c.x0 + 3 * k, y: c.y0 + 2 * k, w: c.w, h: c.h };
  // 목표 중앙에서 8px 안이 되도록 raw 를 중앙 근처로 옮긴다
  raw.x = g.Wp / 2 - c.w / 2 + 4 * k;
  raw.y = g.Hp / 2 - c.h / 2 - 5 * k;
  const m = snapMove(raw, g, k, { x: false, y: false });
  const e1 = normalizeEdits({ ...e0, crop: { x: m.rect.x / g.Wp, y: m.rect.y / g.Hp, w: m.rect.w / g.Wp, h: m.rect.h / g.Hp } });
  const r = resolveCrop(e1, W, H);
  assert.ok(Math.abs(r.x0 - (r.Wp - r.w - r.x0)) <= 1, `x 여백 ${r.x0} / ${r.Wp - r.w - r.x0}`);
  assert.ok(Math.abs(r.y0 - (r.Hp - r.h - r.y0)) <= 1, `y 여백 ${r.y0} / ${r.Hp - r.h - r.y0}`);
});
