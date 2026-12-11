// 픽셀 연산(순수 함수, DOM·ImageData 생성자 의존 없음). 미리보기와 최종 결과가 같은 코드를 쓴다. SPEC 15.5, 15.6.
// 입출력 이미지: { data: Uint8ClampedArray(RGBA, 비곱셈 알파), width, height }
// 부분 원본(100% 보기용): { data, width, height, ox, oy, fw, fh } = 전체 fw×fh 중 (ox, oy) 에서 시작하는 일부.
import { normalizeEdits, makeGeom, resolveCrop, ADJUST_KEYS } from './edit-geom.js';

export const FILTERS = [
  { id: 'none', label: '없음' },
  {
    id: 'mono',
    label: '흑백',
    adjust: { contrast: 10 },
    matrix: [0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722],
  },
  {
    id: 'sepia',
    label: '세피아',
    matrix: [0.393, 0.769, 0.189, 0.349, 0.686, 0.168, 0.272, 0.534, 0.131],
  },
  { id: 'warm', label: '따뜻하게', adjust: { temperature: 35, saturation: 10 } },
  { id: 'cool', label: '차갑게', adjust: { temperature: -35, saturation: -5 } },
  { id: 'vivid', label: '선명하게', adjust: { contrast: 20, saturation: 30, sharpen: 30 } },
  {
    id: 'vintage',
    label: '빈티지',
    adjust: { temperature: 15, saturation: -30, contrast: -10 },
    // 0.7·I + 0.3·세피아
    matrix: [
      0.7 + 0.3 * 0.393, 0.3 * 0.769, 0.3 * 0.189,
      0.3 * 0.349, 0.7 + 0.3 * 0.686, 0.3 * 0.168,
      0.3 * 0.272, 0.3 * 0.534, 0.7 + 0.3 * 0.131,
    ],
    fade: 1,
  },
];

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// 사용자 값 + 필터 조정값 × 강도
export function effectiveAdjust(n) {
  const out = { ...n.adjust };
  const f = FILTERS.find((x) => x.id === n.filter.id);
  if (f && f.adjust) {
    const m = n.filter.strength / 100;
    for (const k of ADJUST_KEYS) {
      if (f.adjust[k]) out[k] = Math.min(100, Math.max(k === 'sharpen' ? 0 : -100, out[k] + f.adjust[k] * m));
    }
  }
  return out;
}

function copyBytes(d) {
  return new Uint8ClampedArray(d);
}

// ---- 1. 기하 ----
function resample(src, g, rect, allowOutside) {
  const sw = src.width;
  const sh = src.height;
  const ox = src.ox || 0;
  const oy = src.oy || 0;
  const fw = src.fw || sw;
  const fh = src.fh || sh;
  const sd = src.data;
  const out = new Uint8ClampedArray(rect.w * rect.h * 4);
  const map = g.map;
  const o = map(rect.x + 0.5, rect.y + 0.5);
  const pa = map(rect.x + 1.5, rect.y + 0.5);
  const pb = map(rect.x + 0.5, rect.y + 1.5);
  const ax = pa[0] - o[0];
  const ay = pa[1] - o[1];
  const bx = pb[0] - o[0];
  const by = pb[1] - o[1];

  if (g.theta === 0) {
    // 정수 좌표: 보간 없이 그대로 복사(무손실)
    const s32 = new Uint32Array(sd.buffer, sd.byteOffset, sd.byteLength >> 2);
    const d32 = new Uint32Array(out.buffer);
    let p = 0;
    for (let j = 0; j < rect.h; j++) {
      for (let i = 0; i < rect.w; i++, p++) {
        let X = Math.floor(o[0] + ax * i + bx * j);
        let Y = Math.floor(o[1] + ay * i + by * j);
        if (X < 0 || Y < 0 || X >= fw || Y >= fh) {
          if (allowOutside) continue;
          X = X < 0 ? 0 : X >= fw ? fw - 1 : X;
          Y = Y < 0 ? 0 : Y >= fh ? fh - 1 : Y;
        }
        d32[p] = s32[(Y - oy) * sw + (X - ox)];
      }
    }
    return out;
  }

  let p = 0;
  for (let j = 0; j < rect.h; j++) {
    for (let i = 0; i < rect.w; i++, p += 4) {
      const X = o[0] + ax * i + bx * j;
      const Y = o[1] + ay * i + by * j;
      if (allowOutside && (X < 0 || Y < 0 || X > fw || Y > fh)) continue;
      const fx = X - 0.5;
      const fy = Y - 0.5;
      const xf = Math.floor(fx);
      const yf = Math.floor(fy);
      const tx = fx - xf;
      const ty = fy - yf;
      let xa = xf < 0 ? 0 : xf > fw - 1 ? fw - 1 : xf;
      let xb = xf + 1 < 0 ? 0 : xf + 1 > fw - 1 ? fw - 1 : xf + 1;
      let ya = yf < 0 ? 0 : yf > fh - 1 ? fh - 1 : yf;
      let yb = yf + 1 < 0 ? 0 : yf + 1 > fh - 1 ? fh - 1 : yf + 1;
      xa -= ox; xb -= ox; ya -= oy; yb -= oy;
      const i00 = (ya * sw + xa) * 4;
      const i10 = (ya * sw + xb) * 4;
      const i01 = (yb * sw + xa) * 4;
      const i11 = (yb * sw + xb) * 4;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;
      const a00 = sd[i00 + 3];
      const a10 = sd[i10 + 3];
      const a01 = sd[i01 + 3];
      const a11 = sd[i11 + 3];
      if (a00 === 255 && a10 === 255 && a01 === 255 && a11 === 255) {
        out[p] = sd[i00] * w00 + sd[i10] * w10 + sd[i01] * w01 + sd[i11] * w11;
        out[p + 1] = sd[i00 + 1] * w00 + sd[i10 + 1] * w10 + sd[i01 + 1] * w01 + sd[i11 + 1] * w11;
        out[p + 2] = sd[i00 + 2] * w00 + sd[i10 + 2] * w10 + sd[i01 + 2] * w01 + sd[i11 + 2] * w11;
        out[p + 3] = 255;
      } else {
        const k00 = w00 * a00;
        const k10 = w10 * a10;
        const k01 = w01 * a01;
        const k11 = w11 * a11;
        const A = k00 + k10 + k01 + k11;
        if (A <= 0) continue;
        out[p] = (sd[i00] * k00 + sd[i10] * k10 + sd[i01] * k01 + sd[i11] * k11) / A;
        out[p + 1] = (sd[i00 + 1] * k00 + sd[i10 + 1] * k10 + sd[i01 + 1] * k01 + sd[i11 + 1] * k11) / A;
        out[p + 2] = (sd[i00 + 2] * k00 + sd[i10 + 2] * k10 + sd[i01 + 2] * k01 + sd[i11 + 2] * k11) / A;
        out[p + 3] = A;
      }
    }
  }
  return out;
}

// ---- 2~4. 색 ----
function buildLut(adj) {
  const t = adj.temperature / 100;
  const gamma = Math.pow(2, -adj.brightness / 100);
  const k = adj.contrast;
  const f = k >= 0 ? 1 + k / 50 : 1 + k / 100;
  const lut = [new Float32Array(256), new Float32Array(256), new Float32Array(256)];
  for (let c = 0; c < 256; c++) {
    for (let ch = 0; ch < 3; ch++) {
      let v = c / 255;
      if (adj.temperature) {
        if (ch === 0) v = clamp01(v * (1 + 0.15 * t));
        else if (ch === 2) v = clamp01(v * (1 - 0.15 * t));
      }
      if (adj.brightness) v = clamp01(Math.pow(v, gamma));
      if (adj.contrast) v = clamp01((v - 0.5) * f + 0.5);
      lut[ch][c] = v;
    }
  }
  return lut;
}

function colorStage(d, adj, filter) {
  const hasTone = adj.temperature || adj.brightness || adj.contrast;
  const hasSat = adj.saturation !== 0;
  const sat = 1 + adj.saturation / 100;
  const fdef = FILTERS.find((x) => x.id === filter.id);
  const m = filter.strength / 100;
  const mat = fdef && fdef.matrix && m > 0 ? fdef.matrix : null;
  const fade = fdef && fdef.fade && m > 0 ? fdef.fade * m : 0;
  if (!hasTone && !hasSat && !mat && !fade) return;
  const lut = buildLut(adj);
  const lr = lut[0];
  const lg = lut[1];
  const lb = lut[2];
  for (let i = 0; i < d.length; i += 4) {
    let r;
    let g;
    let b;
    if (hasTone) {
      r = lr[d[i]];
      g = lg[d[i + 1]];
      b = lb[d[i + 2]];
    } else {
      r = d[i] / 255;
      g = d[i + 1] / 255;
      b = d[i + 2] / 255;
    }
    if (hasSat) {
      const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = clamp01(L + (r - L) * sat);
      g = clamp01(L + (g - L) * sat);
      b = clamp01(L + (b - L) * sat);
    }
    if (mat) {
      const nr = mat[0] * r + mat[1] * g + mat[2] * b;
      const ng = mat[3] * r + mat[4] * g + mat[5] * b;
      const nb = mat[6] * r + mat[7] * g + mat[8] * b;
      r = clamp01(r + (nr - r) * m);
      g = clamp01(g + (ng - g) * m);
      b = clamp01(b + (nb - b) * m);
    }
    if (fade) {
      const s = 1 - 0.25 * fade;
      const o = 0.1 * fade;
      r = r * s + o;
      g = g * s + o;
      b = b * s + o;
    }
    d[i] = r * 255;
    d[i + 1] = g * 255;
    d[i + 2] = b * 255;
  }
}

// ---- 5. 선명도(휘도 언샤프 마스크, 512행 띠) ----
export function sharpen(d, w, h, amount100) {
  const k = (amount100 / 100) * 1.5;
  const BAND = 512;
  let carry = null;
  for (let y0 = 0; y0 < h; y0 += BAND) {
    const y1 = Math.min(h, y0 + BAND);
    const bh = y1 - y0;
    const ext = bh + 4;
    const Y = new Float32Array(ext * w);
    for (let r = 0; r < ext; r++) {
      const yy = y0 - 2 + r;
      const row = r * w;
      if (yy < y0 && y0 > 0 && carry) {
        Y.set(carry.subarray((yy - (y0 - 2)) * w, (yy - (y0 - 2) + 1) * w), row);
      } else {
        const yc = yy < 0 ? 0 : yy > h - 1 ? h - 1 : yy;
        let p = yc * w * 4;
        for (let x = 0; x < w; x++, p += 4) Y[row + x] = 0.2126 * d[p] + 0.7152 * d[p + 1] + 0.0722 * d[p + 2];
      }
    }
    // 가로 흐림
    const T = new Float32Array(ext * w);
    for (let r = 0; r < ext; r++) {
      const row = r * w;
      for (let x = 0; x < w; x++) {
        const xm2 = x < 2 ? 0 : x - 2;
        const xm1 = x < 1 ? 0 : x - 1;
        const xp1 = x + 1 > w - 1 ? w - 1 : x + 1;
        const xp2 = x + 2 > w - 1 ? w - 1 : x + 2;
        T[row + x] = (Y[row + xm2] + 4 * Y[row + xm1] + 6 * Y[row + x] + 4 * Y[row + xp1] + Y[row + xp2]) / 16;
      }
    }
    // 다음 띠를 위해 원래 휘도의 마지막 두 행을 보관
    if (y1 < h) carry = Y.slice(bh * w, (bh + 2) * w);
    for (let y = y0; y < y1; y++) {
      const r = y - y0 + 2;
      let p = y * w * 4;
      for (let x = 0; x < w; x++, p += 4) {
        const blur = (T[(r - 2) * w + x] + 4 * T[(r - 1) * w + x] + 6 * T[r * w + x] + 4 * T[(r + 1) * w + x] + T[(r + 2) * w + x]) / 16;
        const diff = Y[r * w + x] - blur;
        if (diff > -2 && diff < 2) continue;
        const add = k * diff;
        d[p] += add;
        d[p + 1] += add;
        d[p + 2] += add;
      }
    }
  }
}

// edits 를 src 에 적용한다.
// opts: { frame, outRect:{x,y,w,h}(결과 좌표), inPlace }
//  - frame: 자르기 없이 수평 맞춤 캔버스 전체(이미지 밖은 알파 0)
//  - outRect: 결과 이미지의 일부 영역만 계산(100% 보기). 결과 픽셀은 전체 결과의 같은 영역과 같다.
//  - inPlace: src.data 를 바꿔도 됨(기하가 없을 때 버퍼 복사를 피한다)
export function applyEdits(src, editsIn, opts = {}) {
  if (!editsIn) return { data: opts.inPlace ? src.data : copyBytes(src.data), width: src.width, height: src.height };
  const e = normalizeEdits(editsIn);
  const W = src.fw || src.width;
  const H = src.fh || src.height;
  const g = makeGeom(e, W, H);
  let rect;
  let allowOutside = false;
  if (opts.frame) {
    rect = { x: 0, y: 0, w: g.Wp, h: g.Hp };
    allowOutside = true;
  } else {
    const c = resolveCrop(e, W, H);
    rect = { x: c.x0, y: c.y0, w: c.w, h: c.h };
    if (opts.outRect) {
      rect = { x: c.x0 + opts.outRect.x, y: c.y0 + opts.outRect.y, w: opts.outRect.w, h: opts.outRect.h };
    }
  }
  const identityGeom =
    e.rot === 0 && !e.flipH && !e.flipV && e.straighten === 0 && !src.ox && !src.oy && src.width === W && src.height === H &&
    rect.x === 0 && rect.y === 0 && rect.w === W && rect.h === H;
  const out = { width: rect.w, height: rect.h, data: null };
  out.data = identityGeom ? (opts.inPlace ? src.data : copyBytes(src.data)) : resample(src, g, rect, allowOutside);

  const adj = effectiveAdjust(e);
  colorStage(out.data, adj, e.filter);
  if (adj.sharpen > 0) sharpen(out.data, out.width, out.height, adj.sharpen);
  return out;
}
