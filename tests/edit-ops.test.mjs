import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultEdits, normalizeEdits, rotateEdits, flipEdits } from '../js/edit-geom.js';
import { applyEdits } from '../js/edit-ops.js';

const E = (o) => normalizeEdits({ ...defaultEdits(), ...o });
function solid(w, h, rgba) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set(rgba, i * 4);
  return { data, width: w, height: h };
}
function quad(w = 400, h = 300) {
  const img = solid(w, h, [0, 0, 0, 255]);
  const cols = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = cols[(y >= h / 2 ? 2 : 0) + (x >= w / 2 ? 1 : 0)];
    img.data.set([...c, 255], (y * w + x) * 4);
  }
  return img;
}
const px = (img, x, y) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];

test('편집 없음 = 그대로', () => {
  const s = quad();
  const o = applyEdits(s, null);
  assert.deepEqual([...o.data], [...s.data]);
});

test('90도 오른쪽 회전', () => {
  const o = applyEdits(quad(), rotateEdits(defaultEdits(), 1));
  assert.deepEqual([o.width, o.height], [300, 400]);
  assert.deepEqual(px(o, 299, 0), [255, 0, 0, 255]);
  assert.deepEqual(px(o, 0, 0), [0, 0, 255, 255]);
  assert.deepEqual(px(o, 299, 399), [0, 255, 0, 255]);
  assert.deepEqual(px(o, 0, 399), [255, 255, 255, 255]);
});

test('네 번 회전은 무손실, 좌우 뒤집기 픽셀 일치', () => {
  const s = quad();
  let e = defaultEdits();
  for (let i = 0; i < 4; i++) e = rotateEdits(e, 1);
  assert.deepEqual([...applyEdits(s, e).data], [...s.data]);
  const f = applyEdits(s, flipEdits(defaultEdits(), 'h'));
  assert.deepEqual(px(f, 399, 0), [255, 0, 0, 255]);
  assert.deepEqual(px(f, 0, 0), [0, 255, 0, 255]);
  for (const [x, y] of [[0, 0], [10, 20], [399, 299], [123, 250]]) assert.deepEqual(px(f, 399 - x, y), px(s, x, y));
});

test('정규형 두 경로의 결과 일치', () => {
  const s = quad();
  const a = applyEdits(s, rotateEdits(flipEdits(defaultEdits(), 'h'), 1));
  const b = applyEdits(s, flipEdits(rotateEdits(defaultEdits(), 1), 'v'));
  assert.deepEqual([...a.data], [...b.data]);
});

test('수평 맞추기: 빈 모서리(알파<255) 없음', () => {
  const s = solid(400, 300, [10, 200, 30, 255]);
  for (const t of [10, -10, 45, -45, 3.3]) {
    const o = applyEdits(s, E({ straighten: t }));
    for (let i = 3; i < o.data.length; i += 4) assert.equal(o.data[i], 255, `θ=${t}`);
  }
});

test('수평 맞추기: 투명 가장자리 검은 테 없음(알파 가중)', () => {
  const s = solid(64, 64, [200, 100, 50, 255]);
  for (let x = 0; x < 64; x++) s.data.set([0, 0, 0, 0], x * 4); // 첫 행 투명(검정)
  const o = applyEdits(s, E({ straighten: 5 }), { frame: true });
  for (let i = 0; i < o.data.length; i += 4) if (o.data[i + 3] > 0) assert.ok(o.data[i] >= 190, 'dark fringe');
});

test('밝기', () => {
  const g = solid(4, 4, [128, 128, 128, 255]);
  assert.ok(Math.abs(applyEdits(g, E({ adjust: { brightness: 50 } })).data[0] - 157) <= 1);
  assert.ok(Math.abs(applyEdits(g, E({ adjust: { brightness: -50 } })).data[0] - 96) <= 1);
  const bw = solid(2, 1, [0, 0, 0, 255]); bw.data.set([255, 255, 255, 255], 4);
  const o = applyEdits(bw, E({ adjust: { brightness: 80 } }));
  assert.equal(o.data[0], 0); assert.equal(o.data[4], 255);
});

test('대비·채도·색온도', () => {
  assert.ok(Math.abs(applyEdits(solid(2, 2, [100, 100, 100, 255]), E({ adjust: { contrast: 25 } })).data[0] - 86) <= 1);
  assert.ok(Math.abs(applyEdits(solid(2, 2, [128, 128, 128, 255]), E({ adjust: { contrast: 25 } })).data[0] - 128) <= 1);
  const t = applyEdits(solid(2, 2, [128, 128, 128, 255]), E({ adjust: { temperature: 100 } }));
  assert.deepEqual([...t.data.subarray(0, 3)].map((v, i) => Math.abs(v - [147, 128, 109][i]) <= 1), [true, true, true]);
  const c = applyEdits(solid(2, 2, [128, 128, 128, 255]), E({ adjust: { temperature: -100 } }));
  assert.ok(Math.abs(c.data[0] - 109) <= 1 && Math.abs(c.data[2] - 147) <= 1);
  const s = applyEdits(solid(2, 2, [200, 50, 90, 255]), E({ adjust: { saturation: -100 } }));
  assert.equal(Math.max(...s.data.subarray(0, 3)) - Math.min(...s.data.subarray(0, 3)), 0);
});

test('필터: 흑백, 세피아, 강도 0', () => {
  const m = applyEdits(solid(2, 2, [200, 50, 90, 255]), E({ filter: { id: 'mono', strength: 100 } }));
  assert.ok(Math.max(...m.data.subarray(0, 3)) - Math.min(...m.data.subarray(0, 3)) <= 1);
  const sp = applyEdits(solid(2, 2, [128, 128, 128, 255]), E({ filter: { id: 'sepia', strength: 100 } }));
  assert.ok(sp.data[0] > sp.data[1] && sp.data[1] > sp.data[2]);
  const g = solid(2, 2, [128, 128, 128, 255]);
  assert.deepEqual([...applyEdits(g, E({ filter: { id: 'vintage', strength: 0 } })).data], [...g.data]);
});

test('선명도', () => {
  const w = 256;
  const edge = solid(w, 8, [64, 64, 64, 255]);
  for (let y = 0; y < 8; y++) for (let x = 128; x < w; x++) edge.data.set([192, 192, 192, 255], (y * w + x) * 4);
  const o = applyEdits(edge, E({ adjust: { sharpen: 100 } }));
  assert.ok(o.data[(3 * w + 127) * 4] < 64);
  assert.ok(o.data[(3 * w + 128) * 4] > 192);
  const z = applyEdits(edge, E({ adjust: { sharpen: 0 } }));
  assert.deepEqual([...z.data], [...edge.data]);
  const flat = solid(32, 32, [128, 128, 128, 255]);
  assert.deepEqual([...applyEdits(flat, E({ adjust: { sharpen: 100 } })).data], [...flat.data]);
});

test('선명도 띠 경계(512행 이상)에서 이음매 없음', () => {
  const w = 8, h = 1100;
  const img = solid(w, h, [100, 100, 100, 255]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = 50 + ((x * 7 + y * 13) % 150); img.data.set([v, v, v, 255], (y * w + x) * 4); }
  const band = applyEdits(img, E({ adjust: { sharpen: 80 } }));
  // 한 번에(단일 띠) 계산한 기준: 같은 데이터를 행 1100 짜리 조각 없이 비교하기 위해 순수 구현과 대조
  const Y = (x, y) => { const yy = Math.min(h - 1, Math.max(0, y)); const i = (yy * w + x) * 4; return 0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2]; };
  const K = [1, 4, 6, 4, 1];
  for (const y of [510, 511, 512, 513, 1023, 1024]) for (const x of [0, 3, 7]) {
    let b = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) b += K[dy + 2] * K[dx + 2] * Y(Math.min(w - 1, Math.max(0, x + dx)), y + dy);
    b /= 256;
    let d = Y(x, y) - b;
    if (Math.abs(d) < 2) d = 0;
    const exp = Math.max(0, Math.min(255, Math.round(img.data[(y * w + x) * 4] + 0.8 * 1.5 * d)));
    assert.ok(Math.abs(band.data[(y * w + x) * 4] - exp) <= 1, `y=${y} x=${x}`);
  }
});

test('부분 영역(outRect) 결과는 전체 결과의 같은 영역과 같다', () => {
  const s = quad(200, 150);
  for (let i = 0; i < s.data.length; i += 4) s.data[i] = (s.data[i] + (i * 7) % 50) & 255;
  const e = E({ straighten: 7, adjust: { brightness: 20, sharpen: 50 }, crop: { x: 0.1, y: 0.1, w: 0.6, h: 0.6 } });
  const full = applyEdits(s, e);
  const part = applyEdits(s, e, { outRect: { x: 10, y: 5, w: 20, h: 15 } });
  // 선명도는 경계 clamp 가 달라지므로 안쪽(2px 여유)만 비교
  for (let j = 2; j < 13; j++) for (let i = 2; i < 18; i++) {
    assert.deepEqual(px(part, i, j), px(full, 10 + i, 5 + j));
  }
});
