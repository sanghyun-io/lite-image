// 편집 상태·좌표 계산(순수 함수, DOM 없음). SPEC 15.3, 15.4.
// 좌표계: 원본 프레임(W×H) -> 회전·뒤집기 -> 기준 프레임(W'×H') -> 수평 맞춤 캔버스(같은 크기) -> 자르기 사각형.

export const ASPECTS = { '1:1': [1, 1], '4:3': [4, 3], '3:2': [3, 2], '16:9': [16, 9] };
export const ASPECT_LIST = ['free', 'original', '1:1', '4:3', '3:2', '16:9'];
export const ADJUST_KEYS = ['brightness', 'contrast', 'saturation', 'temperature', 'sharpen'];
export const FILTER_IDS = ['none', 'mono', 'sepia', 'warm', 'cool', 'vivid', 'vintage'];
const EPS = 1e-6;

function num(v, lo, hi, def = 0) {
  v = Number(v);
  if (!Number.isFinite(v)) return def;
  return Math.min(hi, Math.max(lo, v));
}
const r1 = (v) => Math.round(v * 10) / 10;
const r4 = (v) => Math.round(v * 10000) / 10000;

export function defaultEdits() {
  return {
    rot: 0,
    flipH: false,
    flipV: false,
    straighten: 0,
    crop: null,
    aspect: 'free',
    portrait: false,
    adjust: { brightness: 0, contrast: 0, saturation: 0, temperature: 0, sharpen: 0 },
    filter: { id: 'none', strength: 100 },
  };
}

// 값 범위를 고정한 전체 형태(세션 안에서 쓰는 형태). 키 순서도 고정한다.
export function normalizeEdits(e) {
  const d = defaultEdits();
  if (!e) return d;
  const rot = (((Math.round((Number(e.rot) || 0) / 90) * 90) % 360) + 360) % 360;
  const adjust = {};
  for (const k of ADJUST_KEYS) {
    adjust[k] = Math.round(num(e.adjust && e.adjust[k], k === 'sharpen' ? 0 : -100, 100, 0));
  }
  const fid = e.filter && FILTER_IDS.includes(e.filter.id) ? e.filter.id : 'none';
  const strength = Math.round(num(e.filter && e.filter.strength, 0, 100, 100));
  let crop = null;
  if (e.crop && typeof e.crop === 'object') {
    const w = num(e.crop.w, 0, 1, 1);
    const h = num(e.crop.h, 0, 1, 1);
    const x = num(e.crop.x, 0, 1, 0);
    const y = num(e.crop.y, 0, 1, 0);
    crop = { x: r4(x), y: r4(y), w: Math.max(0.0001, r4(Math.min(w, 1 - x))), h: Math.max(0.0001, r4(Math.min(h, 1 - y))) };
  }
  return {
    rot,
    flipH: !!e.flipH,
    flipV: !!e.flipV,
    straighten: r1(num(e.straighten, -45, 45, 0)),
    crop,
    aspect: ASPECT_LIST.includes(e.aspect) ? e.aspect : 'free',
    portrait: !!e.portrait,
    adjust,
    filter: { id: fid, strength },
  };
}

export function isIdentity(n) {
  return (
    n.rot === 0 &&
    !n.flipH &&
    !n.flipV &&
    n.straighten === 0 &&
    n.crop === null &&
    ADJUST_KEYS.every((k) => n.adjust[k] === 0) &&
    (n.filter.id === 'none' || n.filter.strength === 0)
  );
}

// 저장·전달용 정규형. 편집이 없으면 null.
export function canonicalEdits(e) {
  if (!e) return null;
  const n = normalizeEdits(e);
  if (n.flipH && n.flipV) {
    // 좌우+상하 뒤집기 = 180° 회전(자르기 비율 좌표는 같다)
    n.flipH = false;
    n.flipV = false;
    n.rot = (n.rot + 180) % 360;
  }
  if (n.crop && n.crop.x <= 0 && n.crop.y <= 0 && n.crop.w >= 1 && n.crop.h >= 1) n.crop = null;
  if (n.crop === null) {
    n.aspect = 'free';
    n.portrait = false;
  }
  if (n.filter.id === 'none' || n.filter.strength === 0) n.filter = { id: 'none', strength: 100 };
  return isIdentity(n) ? null : n;
}

export function editsKey(e) {
  const c = canonicalEdits(e);
  return c ? JSON.stringify(c) : '';
}

export function frameSize(rot, W, H) {
  return rot === 90 || rot === 270 ? [H, W] : [W, H];
}

// 고정 비율(폭/높이). 자유면 null.
export function aspectRatio(e, Wp, Hp) {
  if (e.aspect === 'free') return null;
  if (e.aspect === 'original') return Wp / Hp;
  const p = ASPECTS[e.aspect];
  if (!p) return null;
  return e.portrait ? p[1] / p[0] : p[0] / p[1];
}

// 기하 변환 정보. map(px, py): 수평 맞춤 캔버스의 연속 좌표 -> 원본 연속 좌표.
export function makeGeom(e, W, H) {
  const [Wp, Hp] = frameSize(e.rot, W, H);
  const th = (e.straighten * Math.PI) / 180;
  const cos = Math.cos(th);
  const sin = e.straighten === 0 ? 0 : Math.sin(th);
  const cx = Wp / 2;
  const cy = Hp / 2;
  const { flipH, flipV, rot } = e;
  function map(px, py) {
    const dx = px - cx;
    const dy = py - cy;
    let u = cx + cos * dx + sin * dy;
    let v = cy - sin * dx + cos * dy;
    if (flipH) u = Wp - u;
    if (flipV) v = Hp - v;
    switch (rot) {
      case 90:
        return [v, H - u];
      case 180:
        return [W - u, H - v];
      case 270:
        return [W - v, u];
      default:
        return [u, v];
    }
  }
  return { W, H, Wp, Hp, cos, sin, cx, cy, theta: e.straighten, map };
}

// 사각형(수평 맞춤 캔버스 좌표)의 네 꼭짓점이 원본 이미지 안에 있는가
export function validRect(g, x, y, w, h) {
  const pts = [
    [x, y],
    [x + w, y],
    [x, y + h],
    [x + w, y + h],
  ];
  for (const [px, py] of pts) {
    const dx = px - g.cx;
    const dy = py - g.cy;
    const qx = g.cx + g.cos * dx + g.sin * dy;
    const qy = g.cy - g.sin * dx + g.cos * dy;
    if (qx < -EPS || qy < -EPS || qx > g.Wp + EPS || qy > g.Hp + EPS) return false;
  }
  return true;
}

export function autoRect(g, a) {
  const ratio = a || g.Wp / g.Hp;
  const ac = Math.abs(g.cos);
  const as = Math.abs(g.sin);
  let h = Math.floor(Math.min(g.Wp / (ratio * ac + as), g.Hp / (ratio * as + ac)) + 1e-9);
  h = Math.max(1, Math.min(h, g.Hp));
  for (let n = 0; n < 200 && h >= 1; n++, h--) {
    const w = Math.max(1, Math.min(g.Wp, Math.round(ratio * h)));
    const x = Math.round((g.Wp - w) / 2);
    const y = Math.round((g.Hp - h) / 2);
    if (validRect(g, x, y, w, h)) return { x, y, w, h };
  }
  return { x: 0, y: 0, w: 1, h: 1 };
}

function fixAspect(w, h, a) {
  if (w / a <= h) return [w, Math.max(1, Math.round(w / a))];
  return [Math.max(1, Math.round(h * a)), h];
}

// 유효하지 않은 사각형을 중심·비율을 유지한 채 줄인다(실수 좌표).
export function shrinkToValid(g, x, y, w, h) {
  if (validRect(g, x, y, w, h)) return { x, y, w, h };
  let cx = x + w / 2;
  let cy = y + h / 2;
  if (!validRect(g, cx, cy, 0, 0)) {
    let lo = 0;
    let hi = 1;
    const ox = cx;
    const oy = cy;
    for (let i = 0; i < 24; i++) {
      const t = (lo + hi) / 2;
      if (validRect(g, g.cx + (ox - g.cx) * t, g.cy + (oy - g.cy) * t, 0, 0)) lo = t;
      else hi = t;
    }
    cx = g.cx + (ox - g.cx) * lo;
    cy = g.cy + (oy - g.cy) * lo;
  }
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const s = (lo + hi) / 2;
    if (validRect(g, cx - (w * s) / 2, cy - (h * s) / 2, w * s, h * s)) lo = s;
    else hi = s;
  }
  return { x: cx - (w * lo) / 2, y: cy - (h * lo) / 2, w: w * lo, h: h * lo };
}

// 끌기: 직전 유효 사각형과 후보 사이에서 가장 멀리 간 유효 사각형.
export function clampDrag(g, prev, cand) {
  if (validRect(g, cand.x, cand.y, cand.w, cand.h)) return cand;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 16; i++) {
    const t = (lo + hi) / 2;
    const r = lerpRect(prev, cand, t);
    if (validRect(g, r.x, r.y, r.w, r.h)) lo = t;
    else hi = t;
  }
  return lerpRect(prev, cand, lo);
}
function lerpRect(a, b, t) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t };
}

// 중심 (cx, cy) 기준 비율 a 의 유효 최대 사각형(실수 좌표).
export function maxRectForAspect(g, cx, cy, a) {
  if (!validRect(g, cx, cy, 0, 0)) {
    const r = shrinkToValid(g, cx, cy, 0, 0);
    cx = r.x;
    cy = r.y;
  }
  let lo = 0;
  let hi = Math.max(g.Wp, g.Hp);
  for (let i = 0; i < 40; i++) {
    const h = (lo + hi) / 2;
    if (validRect(g, cx - (a * h) / 2, cy - h / 2, a * h, h)) lo = h;
    else hi = h;
  }
  return { x: cx - (a * lo) / 2, y: cy - lo / 2, w: a * lo, h: lo };
}

// 자르기 사각형 -> 정수 px. 미리보기 표시와 Worker 가 같은 함수를 쓴다.
// 반환: { x0, y0, w, h, Wp, Hp } (수평 맞춤 캔버스 좌표, 결과 크기 w×h)
export function resolveCrop(edits, W, H) {
  const e = normalizeEdits(edits);
  const g = makeGeom(e, W, H);
  const { Wp, Hp } = g;
  const a = aspectRatio(e, Wp, Hp);
  if (!e.crop) {
    const r = autoRect(g, a);
    return { x0: r.x, y0: r.y, w: r.w, h: r.h, Wp, Hp };
  }
  let w = Math.min(Wp, Math.max(1, Math.round(e.crop.w * Wp)));
  let h = Math.min(Hp, Math.max(1, Math.round(e.crop.h * Hp)));
  let x = Math.round(e.crop.x * Wp);
  let y = Math.round(e.crop.y * Hp);
  if (a) [w, h] = fixAspect(w, h, a);
  w = Math.min(w, Wp);
  h = Math.min(h, Hp);
  x = Math.min(Math.max(0, x), Wp - w);
  y = Math.min(Math.max(0, y), Hp - h);
  if (!validRect(g, x, y, w, h)) {
    const s = shrinkToValid(g, x, y, w, h);
    const cx = s.x + s.w / 2;
    const cy = s.y + s.h / 2;
    w = Math.max(1, Math.round(s.w));
    h = Math.max(1, Math.round(s.h));
    if (a) [w, h] = fixAspect(w, h, a);
    for (let n = 0; n < 60; n++) {
      x = Math.round(cx - w / 2);
      y = Math.round(cy - h / 2);
      x = Math.min(Math.max(0, x), Math.max(0, Wp - w));
      y = Math.min(Math.max(0, y), Math.max(0, Hp - h));
      if (validRect(g, x, y, w, h) || (w <= 1 && h <= 1)) break;
      if (a) {
        h = Math.max(1, h - 1);
        w = Math.max(1, Math.round(h * a));
      } else {
        w = Math.max(1, w - 1);
        h = Math.max(1, h - 1);
      }
    }
  }
  return { x0: x, y0: y, w, h, Wp, Hp };
}

// ---- 회전·뒤집기 편집(정규형 유지) ----

export function rotateEdits(e, dir) {
  const n = normalizeEdits(e);
  n.rot = (n.rot + (dir > 0 ? 90 : 270)) % 360;
  const t = n.flipH;
  n.flipH = n.flipV;
  n.flipV = t;
  n.portrait = !n.portrait;
  if (n.crop) {
    const { x, y, w, h } = n.crop;
    n.crop = dir > 0 ? { x: 1 - (y + h), y: x, w: h, h: w } : { x: y, y: 1 - (x + w), w: h, h: w };
  }
  return normalizeEdits(n);
}

export function flipEdits(e, axis) {
  const n = normalizeEdits(e);
  if (axis === 'h') {
    n.flipH = !n.flipH;
    if (n.crop) n.crop = { ...n.crop, x: 1 - n.crop.x - n.crop.w };
  } else {
    n.flipV = !n.flipV;
    if (n.crop) n.crop = { ...n.crop, y: 1 - n.crop.y - n.crop.h };
  }
  n.straighten = -n.straighten;
  return normalizeEdits(n);
}
