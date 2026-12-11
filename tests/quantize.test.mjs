import test from 'node:test';
import assert from 'node:assert/strict';
import { quantize, createQuantizer } from '../js/quantize.js';

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomImage(w, h, seed, withAlpha = true) {
  const r = rng(seed);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = Math.floor(r() * 256);
    data[i * 4 + 1] = Math.floor(r() * 256);
    data[i * 4 + 2] = Math.floor(r() * 256);
    const t = r();
    data[i * 4 + 3] = !withAlpha ? 255 : t < 0.15 ? 0 : t < 0.3 ? Math.floor(r() * 255) + 1 : 255;
  }
  return { data, width: w, height: h };
}

function uniqueColors(data) {
  const s = new Set();
  for (let i = 0; i < data.length; i += 4) s.add(((data[i] << 24) | (data[i + 1] << 16) | (data[i + 2] << 8) | data[i + 3]) >>> 0);
  return s.size;
}

for (const dither of [0, 1]) {
  for (const N of [2, 16, 64, 256]) {
    test(`고유 색 <= ${N}, 알파 규칙, dither=${dither}`, () => {
      const src = randomImage(256, 256, 7 + N);
      const orig = new Uint8ClampedArray(src.data);
      const img = { data: new Uint8ClampedArray(orig), width: 256, height: 256 };
      const res = quantize(img, { colors: N, dither });
      assert.ok(uniqueColors(img.data) <= N, 'unique ' + uniqueColors(img.data));
      assert.ok(res.paletteSize <= N);
      assert.equal(res.exact, false);
      for (let i = 0; i < orig.length; i += 4) {
        if (orig[i + 3] === 0) {
          assert.deepEqual([img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]], [0, 0, 0, 0]);
        } else {
          assert.ok(img.data[i + 3] > 0, 'alpha>0 preserved');
        }
      }
      // 결정적
      const again = { data: new Uint8ClampedArray(orig), width: 256, height: 256 };
      quantize(again, { colors: N, dither });
      assert.deepEqual(again.data, img.data);
    });
  }
}

test('정확히 37색 이미지는 빠른 경로(픽셀 차이 0)', () => {
  const w = 64;
  const h = 64;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const c = i % 37;
    data.set([c * 6, 255 - c * 5, (c * 11) % 256, c === 0 ? 0 : 255], i * 4);
  }
  const orig = new Uint8ClampedArray(data);
  assert.equal(uniqueColors(orig), 37);
  const res = quantize({ data, width: w, height: h }, { colors: 256, dither: 1 });
  assert.equal(res.exact, true);
  assert.equal(res.paletteSize, 37);
  assert.deepEqual(data, orig);
});

test('디더링 강도 0은 끄기와 같다', () => {
  const src = randomImage(64, 64, 3, false);
  const a = { data: new Uint8ClampedArray(src.data), width: 64, height: 64 };
  const b = { data: new Uint8ClampedArray(src.data), width: 64, height: 64 };
  quantize(a, { colors: 16, dither: 0 });
  quantize(b, { colors: 16 });
  assert.deepEqual(a.data, b.data);
});

test('createQuantizer: 원본을 바꾸지 않고 여러 번 실행', () => {
  const src = randomImage(64, 64, 11);
  const orig = new Uint8ClampedArray(src.data);
  const q = createQuantizer(src);
  const r1 = q.run(8, 0);
  const r2 = q.run(32, 1);
  assert.deepEqual(src.data, orig);
  assert.ok(uniqueColors(r1.data) <= 8);
  assert.ok(uniqueColors(r2.data) <= 32);
});

test('4000x3000 그라데이션+잡음 256색 PSNR >= 28dB', () => {
  const w = 4000;
  const h = 3000;
  const r = rng(99);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const n = (r() - 0.5) * 12;
      data[o] = (x / w) * 255 + n;
      data[o + 1] = (y / h) * 255 + n;
      data[o + 2] = ((x + y) / (w + h)) * 255 + n;
      data[o + 3] = 255;
    }
  }
  const orig = new Uint8ClampedArray(data);
  const t0 = performance.now();
  quantize({ data, width: w, height: h }, { colors: 256, dither: 0 });
  const ms = performance.now() - t0;
  let se = 0;
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const d = data[i + c] - orig[i + c];
      se += d * d;
    }
  }
  const psnr = 10 * Math.log10((255 * 255) / (se / (w * h * 3)));
  console.log(`quantize 4000x3000 256색: ${Math.round(ms)}ms, PSNR ${psnr.toFixed(2)}dB`);
  assert.ok(psnr >= 28, 'psnr ' + psnr);
});
