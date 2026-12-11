// 용도별 프리셋(순수 함수 + 주입 가능한 저장소). SPEC 16.5. DOM 의존 없음.
import { defaultSettings, sanitizeSettings, settingsKey } from './state.js';

export const USER_KEY = 'lite-image:presets:v1';
export const MAX_USER = 20;
export const NAME_MAX = 30;

const RESIZE_NONE = { mode: 'none' };
const png = (reduce, colors, dither) => ({ reduce, colors, dither, ditherStrength: 100 });

// 값 형태: { format, mode, quality(그 형식 값 | null), targetKB, resize, effort(그 형식 값 | null), jpegProgressive, background, png }
export const BUILTIN_PRESETS = [
  {
    id: 'sns',
    name: 'SNS 게시물 1080px',
    values: { format: 'jpeg', mode: 'quality', quality: 82, resize: { mode: 'max', maxWidth: 1080, maxHeight: null }, jpegProgressive: true, background: '#ffffff' },
  },
  {
    id: 'blog',
    name: '블로그 1MB 이하',
    // 950KB = 972,800바이트라 10진 1MB(1,000,000바이트) 기준에도 맞는다.
    values: { format: 'jpeg', mode: 'target', targetKB: 950, resize: { mode: 'max', maxWidth: 1920, maxHeight: 1920 }, jpegProgressive: true, background: '#ffffff' },
  },
  {
    id: 'thumb',
    name: '썸네일 400px',
    values: { format: 'webp', mode: 'quality', quality: 75, effort: 4, resize: { mode: 'max', maxWidth: 400, maxHeight: 400 } },
  },
  {
    id: 'web',
    name: '웹용 WebP 1920px',
    values: { format: 'webp', mode: 'quality', quality: 80, effort: 4, resize: { mode: 'max', maxWidth: 1920, maxHeight: 1920 } },
  },
  {
    id: 'png-min',
    name: '무손실 PNG 최소화',
    values: { format: 'png', mode: 'quality', effort: 3, resize: RESIZE_NONE, png: png(false, 256, true) },
  },
  {
    id: 'png-256',
    name: '화면 캡처 PNG 256색',
    values: { format: 'png', mode: 'quality', effort: 2, resize: RESIZE_NONE, png: png(true, 256, false) },
  },
];

// 현재 설정에서 "그 형식에 영향을 주는 값"만 뽑는다.
export function presetValues(s) {
  const f = s.format;
  return {
    format: f,
    mode: s.mode,
    quality: f in s.quality ? s.quality[f] : null,
    targetKB: s.targetKB,
    resize: { ...s.resize },
    effort: f in s.effort ? s.effort[f] : null,
    jpegProgressive: s.jpegProgressive,
    background: s.background,
    png: { ...s.png },
  };
}

// 설정 s 에 프리셋 값을 덮어쓴 새 설정(다른 형식의 마지막 값은 유지). 값은 범위 안으로 정리한다.
export function applyPreset(s, values) {
  const v = values || {};
  const next = JSON.parse(JSON.stringify(s));
  if (v.format) next.format = v.format;
  if (v.mode) next.mode = v.mode;
  if (v.quality != null) next.quality[next.format] = v.quality;
  if (v.targetKB != null) next.targetKB = v.targetKB;
  if (v.resize) next.resize = { mode: 'none', maxWidth: null, maxHeight: null, percent: 100, ...v.resize };
  if (v.effort != null) next.effort[next.format] = v.effort;
  if (v.jpegProgressive != null) next.jpegProgressive = v.jpegProgressive;
  if (v.background) next.background = v.background;
  if (v.png) next.png = { ...next.png, ...v.png };
  return sanitizeSettings(next);
}

// 쓰지 않는 리사이즈 값을 지운 settingsKey. 같으면 같은 프리셋 값이다.
export function presetKey(s) {
  const r = s.resize;
  const resize =
    r.mode === 'max' ? { ...r, percent: 100 } : r.mode === 'percent' ? { ...r, maxWidth: null, maxHeight: null } : { mode: 'none', maxWidth: null, maxHeight: null, percent: 100 };
  return settingsKey({ ...s, resize });
}

// 프리셋 하나의 키(현재 설정과 무관하게 기본 설정 위에서 계산)
export function keyOfValues(values) {
  return presetKey(applyPreset(defaultSettings(), values));
}

// 현재 설정과 값이 같은 프리셋. 같은 값이 여럿이면 lastId 우선, 없으면 목록 순서 첫째.
export function matchPreset(s, userItems = [], lastId = null) {
  const key = presetKey(s);
  const all = [...BUILTIN_PRESETS, ...userItems];
  const hits = all.filter((p) => keyOfValues(p.values) === key);
  if (!hits.length) return null;
  return hits.find((p) => p.id === lastId) || hits[0];
}

// 칩 title 용 요약
export function describeValues(values) {
  const s = applyPreset(defaultSettings(), values);
  const f = s.format;
  const parts = [{ jpeg: 'JPEG', webp: 'WebP', avif: 'AVIF', png: 'PNG' }[f]];
  if (f === 'png') {
    if (s.mode === 'target') parts.push(`목표 ${s.targetKB}KB 이하(색 수 자동)`);
    else if (s.png.reduce) parts.push(`${s.png.colors}색${s.png.dither ? '·디더링' : ''}`);
    else parts.push('무손실');
  } else if (s.mode === 'target') parts.push(`목표 ${s.targetKB}KB 이하`);
  else parts.push(`품질 ${s.quality[f]}`);
  const r = s.resize;
  if (r.mode === 'percent') parts.push(`${r.percent}%`);
  else if (r.mode === 'max') {
    if (r.maxWidth && r.maxHeight) parts.push(`${r.maxWidth}×${r.maxHeight}px 이내`);
    else if (r.maxWidth) parts.push(`가로 최대 ${r.maxWidth}px`);
    else if (r.maxHeight) parts.push(`세로 최대 ${r.maxHeight}px`);
  }
  return parts.join(' · ');
}

// ---- 사용자 프리셋 ----

export function cleanName(name) {
  return String(name ?? '').trim().slice(0, NAME_MAX);
}

// 같은 이름이 있으면 " (2)", " (3)"… 을 붙인다(excludeId 는 이름 변경 중인 자기 자신).
export function uniqueName(name, items, excludeId = null) {
  const base = cleanName(name) || '내 프리셋';
  const used = new Set([...BUILTIN_PRESETS, ...items].filter((p) => p.id !== excludeId).map((p) => p.name));
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const cand = base.slice(0, NAME_MAX - suffix.length) + suffix;
    if (!used.has(cand)) return cand;
  }
}

export function defaultNewName(items) {
  for (let n = 1; ; n++) {
    const name = `내 프리셋 ${n}`;
    if (!items.some((p) => p.name === name)) return name;
  }
}

export function addUserPreset(items, name, values, now = Date.now()) {
  if (items.length >= MAX_USER) return null;
  let id = 'u-' + now.toString(36);
  while (items.some((p) => p.id === id)) id += 'x';
  const clean = presetValues(applyPreset(defaultSettings(), values));
  return [...items, { id, name: uniqueName(name, items), values: clean }];
}

export function renameUserPreset(items, id, name) {
  return items.map((p) => (p.id === id ? { ...p, name: uniqueName(name, items, id) } : p));
}

export function deleteUserPreset(items, id) {
  return items.filter((p) => p.id !== id);
}

export function loadUserPresets(storage = globalThis.localStorage) {
  try {
    const raw = JSON.parse(storage.getItem(USER_KEY) || 'null');
    if (!raw || raw.v !== 1 || !Array.isArray(raw.items)) return [];
    const out = [];
    for (const p of raw.items) {
      if (out.length >= MAX_USER) break;
      if (!p || typeof p.id !== 'string' || typeof p.name !== 'string' || !p.values || typeof p.values !== 'object') continue;
      const name = cleanName(p.name);
      if (!name) continue;
      try {
        out.push({ id: p.id, name, values: presetValues(applyPreset(defaultSettings(), p.values)) });
      } catch (_) {
        /* 손상된 항목만 버린다 */
      }
    }
    return out;
  } catch (_) {
    return [];
  }
}

// 성공 여부를 돌려준다(용량·사생활 모드로 실패하면 false).
export function saveUserPresets(items, storage = globalThis.localStorage) {
  try {
    storage.setItem(USER_KEY, JSON.stringify({ v: 1, items }));
    return true;
  } catch (_) {
    return false;
  }
}
