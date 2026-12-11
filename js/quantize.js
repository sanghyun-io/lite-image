// PNG 색 수 줄이기(팔레트 축소). 순수 함수, DOM 없음(Worker·Node 공용).
// median-cut(RGBA 5-5-5-4비트 히스토그램) -> k-means 2회 -> (선택) serpentine Floyd-Steinberg.
// 같은 입력·옵션이면 같은 출력(난수 없음). SPEC.md 16.2.2.

const WR = 0.299;
const WG = 0.587;
const WB = 0.114;
const WA = 1;
const BINS = 1 << 19;
const KMEANS_ROUNDS = 2;

function clampColors(c) {
  c = Math.round(Number(c));
  if (!Number.isFinite(c)) return 256;
  return Math.min(256, Math.max(2, c));
}

// 히스토그램 칸(알파 0 제외)을 모은다.
function buildBins(data, n) {
  const cnt = new Uint32Array(BINS);
  const sr = new Float64Array(BINS);
  const sg = new Float64Array(BINS);
  const sb = new Float64Array(BINS);
  const sa = new Float64Array(BINS);
  let trans = 0;
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const a = data[o + 3];
    if (a === 0) {
      trans++;
      continue;
    }
    const r = data[o];
    const g = data[o + 1];
    const b = data[o + 2];
    const k = ((r >> 3) << 14) | ((g >> 3) << 9) | ((b >> 3) << 4) | (a >> 4);
    cnt[k]++;
    sr[k] += r;
    sg[k] += g;
    sb[k] += b;
    sa[k] += a;
  }
  let m = 0;
  for (let k = 0; k < BINS; k++) if (cnt[k]) m++;
  const bins = {
    m,
    trans,
    w: new Float64Array(m),
    c: [new Float32Array(m), new Float32Array(m), new Float32Array(m), new Float32Array(m)], // R,G,B,A 평균
    q: [new Uint8Array(m), new Uint8Array(m), new Uint8Array(m), new Uint8Array(m)], // 칸 좌표
  };
  let j = 0;
  for (let k = 0; k < BINS; k++) {
    const w = cnt[k];
    if (!w) continue;
    bins.w[j] = w;
    bins.c[0][j] = sr[k] / w;
    bins.c[1][j] = sg[k] / w;
    bins.c[2][j] = sb[k] / w;
    bins.c[3][j] = sa[k] / w;
    bins.q[0][j] = k >> 14;
    bins.q[1][j] = (k >> 9) & 31;
    bins.q[2][j] = (k >> 4) & 31;
    bins.q[3][j] = k & 15;
    j++;
  }
  return bins;
}

const AXIS_W = [WR, WG, WB, WA];

function makeBox(bins, idx, lo, hi) {
  let W = 0;
  const mean = [0, 0, 0, 0];
  for (let t = lo; t < hi; t++) {
    const j = idx[t];
    const w = bins.w[j];
    W += w;
    for (let a = 0; a < 4; a++) mean[a] += w * bins.c[a][j];
  }
  for (let a = 0; a < 4; a++) mean[a] /= W;
  const vr = [0, 0, 0, 0];
  for (let t = lo; t < hi; t++) {
    const j = idx[t];
    const w = bins.w[j];
    for (let a = 0; a < 4; a++) {
      const d = bins.c[a][j] - mean[a];
      vr[a] += w * d * d;
    }
  }
  const sse = vr.map((v, a) => v * AXIS_W[a]);
  return { lo, hi, W, mean, sse, score: sse[0] + sse[1] + sse[2] + sse[3] };
}

// box 를 둘로 나눈다. 나눌 수 없으면 null.
function splitBox(bins, idx, box) {
  const order = [0, 1, 2, 3].sort((x, y) => box.sse[y] - box.sse[x] || x - y);
  for (const axis of order) {
    if (box.sse[axis] <= 0) break;
    const qa = bins.q[axis];
    const hist = new Float64Array(32);
    for (let t = box.lo; t < box.hi; t++) hist[qa[idx[t]]] += bins.w[idx[t]];
    let nz = 0;
    let maxQ = -1;
    for (let v = 0; v < 32; v++)
      if (hist[v] > 0) {
        nz++;
        maxQ = v;
      }
    if (nz < 2) continue;
    let acc = 0;
    let thr = 0;
    let prev = -1;
    for (let v = 0; v < 32; v++) {
      if (hist[v] <= 0) continue;
      acc += hist[v];
      thr = v;
      if (acc >= box.W / 2) break;
      prev = v;
    }
    if (thr === maxQ) thr = prev; // 오른쪽이 비지 않게
    if (thr < 0) continue;
    let i = box.lo;
    let j = box.hi - 1;
    while (i <= j) {
      if (qa[idx[i]] <= thr) i++;
      else {
        const tmp = idx[i];
        idx[i] = idx[j];
        idx[j] = tmp;
        j--;
      }
    }
    if (i === box.lo || i === box.hi) continue;
    return [makeBox(bins, idx, box.lo, i), makeBox(bins, idx, i, box.hi)];
  }
  return null;
}

// 팔레트(불투명 쪽) 만들기: Float64 중심 4개 배열을 돌려준다.
function buildPalette(bins, K) {
  const m = bins.m;
  if (m === 0) return [];
  const idx = new Uint32Array(m);
  for (let i = 0; i < m; i++) idx[i] = i;
  let boxes = [makeBox(bins, idx, 0, m)];
  const stuck = new Set();
  while (boxes.length < K) {
    let bi = -1;
    let best = 0;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (stuck.has(b) || b.hi - b.lo < 2) continue;
      if (b.score > best) {
        best = b.score;
        bi = i;
      }
    }
    if (bi < 0) break;
    const parts = splitBox(bins, idx, boxes[bi]);
    if (!parts) {
      stuck.add(boxes[bi]);
      continue;
    }
    boxes.splice(bi, 1, parts[0], parts[1]);
  }
  const P = boxes.length;
  const cen = [new Float64Array(P), new Float64Array(P), new Float64Array(P), new Float64Array(P)];
  boxes.forEach((b, i) => {
    for (let a = 0; a < 4; a++) cen[a][i] = b.mean[a];
  });
  // k-means: 칸(히스토그램) 단위로 2회
  const cr = bins.c[0];
  const cg = bins.c[1];
  const cb = bins.c[2];
  const ca = bins.c[3];
  for (let round = 0; round < KMEANS_ROUNDS && P > 1; round++) {
    const sum = [new Float64Array(P), new Float64Array(P), new Float64Array(P), new Float64Array(P)];
    const wsum = new Float64Array(P);
    for (let j = 0; j < m; j++) {
      const r = cr[j];
      const g = cg[j];
      const b = cb[j];
      const a = ca[j];
      let bk = 0;
      let bd = Infinity;
      for (let k = 0; k < P; k++) {
        const dr = r - cen[0][k];
        const dg = g - cen[1][k];
        const db = b - cen[2][k];
        const da = a - cen[3][k];
        const d = WR * dr * dr + WG * dg * dg + WB * db * db + WA * da * da;
        if (d < bd) {
          bd = d;
          bk = k;
        }
      }
      const w = bins.w[j];
      wsum[bk] += w;
      sum[0][bk] += w * r;
      sum[1][bk] += w * g;
      sum[2][bk] += w * b;
      sum[3][bk] += w * a;
    }
    for (let k = 0; k < P; k++) {
      if (wsum[k] <= 0) continue;
      for (let a = 0; a < 4; a++) cen[a][k] = sum[a][k] / wsum[k];
    }
  }
  const pal = [];
  for (let k = 0; k < P; k++) {
    pal.push([
      Math.round(cen[0][k]),
      Math.round(cen[1][k]),
      Math.round(cen[2][k]),
      Math.max(1, Math.round(cen[3][k])), // 원본 알파 > 0 이면 결과 알파도 > 0
    ]);
  }
  return pal;
}

// pal(Uint8Array RGBA * P) 로 src 를 다시 칠해 out 에 쓴다. out 은 src 와 같아도 된다.
function remap(src, out, n, width, pal, P, dither) {
  const cache = new Int16Array(1 << 22).fill(-1);
  const used = new Uint8Array(P + 1);
  const nearest = (r, g, b, a) => {
    let bk = 0;
    let bd = Infinity;
    for (let k = 0, o = 0; k < P; k++, o += 4) {
      const dr = r - pal[o];
      const dg = g - pal[o + 1];
      const db = b - pal[o + 2];
      const da = a - pal[o + 3];
      const d = 3 * dr * dr + 6 * dg * dg + db * db + 10 * da * da;
      if (d < bd) {
        bd = d;
        bk = k;
      }
    }
    return bk;
  };
  const lookup = (r, g, b, a) => {
    const key = ((r >> 2) << 16) | ((g >> 2) << 10) | ((b >> 2) << 4) | (a >> 4);
    let k = cache[key];
    if (k < 0) {
      k = nearest(r, g, b, a);
      cache[key] = k;
    }
    return k;
  };
  const clear = (o) => {
    out[o] = 0;
    out[o + 1] = 0;
    out[o + 2] = 0;
    out[o + 3] = 0;
    used[P] = 1;
  };

  if (!(dither > 0)) {
    for (let i = 0, o = 0; i < n; i++, o += 4) {
      const a = src[o + 3];
      if (a === 0) {
        clear(o);
        continue;
      }
      const k = lookup(src[o], src[o + 1], src[o + 2], a);
      const p = k * 4;
      out[o] = pal[p];
      out[o + 1] = pal[p + 1];
      out[o + 2] = pal[p + 2];
      out[o + 3] = pal[p + 3];
      used[k] = 1;
    }
  } else {
    const w = width;
    const h = n / w;
    let cur = new Float32Array((w + 2) * 4);
    let next = new Float32Array((w + 2) * 4);
    const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
    for (let y = 0; y < h; y++) {
      const dir = y & 1 ? -1 : 1;
      let x = dir === 1 ? 0 : w - 1;
      for (let c = 0; c < w; c++, x += dir) {
        const o = (y * w + x) * 4;
        const a0 = src[o + 3];
        if (a0 === 0) {
          clear(o);
          continue;
        }
        const e = (x + 1) * 4;
        const r = clamp255(src[o] + cur[e]);
        const g = clamp255(src[o + 1] + cur[e + 1]);
        const b = clamp255(src[o + 2] + cur[e + 2]);
        const a = clamp255(a0 + cur[e + 3]);
        const k = lookup(r, g, b, a);
        const p = k * 4;
        out[o] = pal[p];
        out[o + 1] = pal[p + 1];
        out[o + 2] = pal[p + 2];
        out[o + 3] = pal[p + 3];
        used[k] = 1;
        for (let ch = 0; ch < 4; ch++) {
          const err = ([r, g, b, a][ch] - pal[p + ch]) * dither;
          if (err === 0) continue;
          cur[e + 4 * dir + ch] += (err * 7) / 16;
          next[e - 4 * dir + ch] += (err * 3) / 16;
          next[e + ch] += (err * 5) / 16;
          next[e + 4 * dir + ch] += err / 16;
        }
      }
      const t = cur;
      cur = next;
      next = t;
      next.fill(0);
    }
  }
  let count = 0;
  for (let k = 0; k <= P; k++) count += used[k];
  return count;
}

// 같은 이미지를 색 수·디더링을 바꿔 여러 번 줄일 때(목표 용량 탐색) 히스토그램을 한 번만 만든다.
// img: { data: Uint8ClampedArray(RGBA), width, height }
export function createQuantizer(img) {
  const { data, width, height } = img;
  const n = width * height;

  // 고유 색 세기(257개가 되면 중단)
  const uniq = new Set();
  let over = false;
  let prev = -1;
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const v = ((data[o] << 24) | (data[o + 1] << 16) | (data[o + 2] << 8) | data[o + 3]) >>> 0;
    if (v === prev) continue;
    prev = v;
    if (!uniq.has(v)) {
      uniq.add(v);
      if (uniq.size > 256) {
        over = true;
        break;
      }
    }
  }
  const uniqueCount = over ? Infinity : uniq.size;
  let bins = null;

  return {
    uniqueCount,
    // out 을 주면 거기에 쓴다(img.data 를 넘기면 제자리 수정). 빠른 경로(exact)에서는 img.data 를 그대로 돌려준다.
    run(colors, dither = 0, out = null) {
      colors = clampColors(colors);
      if (uniqueCount <= colors) {
        if (out && out !== data) out.set(data);
        return { data: out || data, paletteSize: uniqueCount, exact: true };
      }
      if (!bins) bins = buildBins(data, n);
      const K = bins.trans > 0 ? colors - 1 : colors;
      const pal = buildPalette(bins, K);
      const P = pal.length;
      const flat = new Uint8Array(P * 4);
      pal.forEach((c, i) => flat.set(c, i * 4));
      const dst = out || new Uint8ClampedArray(n * 4);
      const paletteSize = remap(data, dst, n, width, flat, P, dither);
      return { data: dst, paletteSize, exact: false };
    },
  };
}

// 한 번만 줄일 때: img.data 를 제자리에서 바꾼다.
export function quantize(img, { colors = 256, dither = 0 } = {}) {
  return createQuantizer(img).run(colors, dither, img.data);
}
