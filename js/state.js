// 단일 store(간단한 pub/sub). settings 와 theme 만 localStorage 에 저장한다.
import { FORMATS } from './codecs.js';

const STORAGE_KEY = 'lite-image:v1';

export function defaultSettings() {
  return {
    format: 'webp',
    mode: 'quality', // 'quality' | 'target'
    quality: { jpeg: 75, webp: 75, avif: 50 },
    targetKB: 200,
    resize: { mode: 'none', maxWidth: null, maxHeight: null, percent: 100 },
    effort: { webp: 4, avif: 4, png: 2 },
    png: { reduce: false, colors: 256, dither: true, ditherStrength: 100 },
    jpegProgressive: true,
    background: '#ffffff',
  };
}

export const state = {
  settings: defaultSettings(),
  items: [],
  selectedId: null,
  theme: 'auto',
  lastPresetId: null, // 마지막으로 고른 프리셋(같은 값의 프리셋이 여럿일 때 우선)
  userPresets: [], // lite-image:presets:v1 에서 읽은 사용자 프리셋
};

const listeners = new Set();
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
// kind: 'settings' | 'items' | 'selection' | 'theme'
export function emit(kind) {
  for (const fn of listeners) fn(kind);
}

export function clamp(v, lo, hi) {
  v = Number(v);
  if (!Number.isFinite(v)) return lo;
  return Math.min(hi, Math.max(lo, Math.round(v)));
}

function optInt(v, lo, hi) {
  if (v === null || v === undefined || v === '') return null;
  return clamp(v, lo, hi);
}

// 저장값/입력값을 범위 안으로 정리한다.
export function sanitizeSettings(raw) {
  const d = defaultSettings();
  const s = { ...d, ...(raw || {}) };
  if (!FORMATS[s.format]) s.format = d.format;
  if (s.mode !== 'quality' && s.mode !== 'target') s.mode = 'quality';
  // 1·2단계에서는 PNG 일 때 mode 가 무시됐다. 옛 저장값의 PNG 가 갑자기 손실 압축이 되지 않게 한다.
  if (!(raw && raw.png) && s.format === 'png' && s.mode === 'target') s.mode = 'quality';
  const p = s.png && typeof s.png === 'object' ? s.png : d.png;
  s.png = {
    reduce: p.reduce === true,
    colors: clamp(p.colors ?? d.png.colors, 2, 256),
    dither: p.dither !== false,
    ditherStrength: clamp(p.ditherStrength ?? d.png.ditherStrength, 0, 100),
  };
  s.quality = {
    jpeg: clamp(s.quality?.jpeg ?? d.quality.jpeg, 0, 100),
    webp: clamp(s.quality?.webp ?? d.quality.webp, 0, 100),
    avif: clamp(s.quality?.avif ?? d.quality.avif, 0, 100),
  };
  s.targetKB = clamp(s.targetKB ?? d.targetKB, 1, 100000);
  const r = s.resize || d.resize;
  s.resize = {
    mode: ['none', 'max', 'percent'].includes(r.mode) ? r.mode : 'none',
    maxWidth: optInt(r.maxWidth, 1, 100000),
    maxHeight: optInt(r.maxHeight, 1, 100000),
    percent: clamp(r.percent ?? 100, 1, 100),
  };
  s.effort = {
    webp: clamp(s.effort?.webp ?? 4, 0, 6),
    avif: clamp(s.effort?.avif ?? 4, 0, 10),
    png: clamp(s.effort?.png ?? 2, 0, 6),
  };
  s.jpegProgressive = s.jpegProgressive !== false;
  s.background = /^#[0-9a-f]{6}$/i.test(s.background) ? s.background : '#ffffff';
  return s;
}

export function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (raw) {
      state.settings = sanitizeSettings(raw.settings);
      if (['auto', 'light', 'dark'].includes(raw.theme)) state.theme = raw.theme;
      if (typeof raw.lastPresetId === 'string') state.lastPresetId = raw.lastPresetId;
    }
  } catch (_) {
    /* 저장소 접근 불가/손상: 기본값 */
  }
}

export function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ settings: state.settings, theme: state.theme, lastPresetId: state.lastPresetId }));
  } catch (_) {
    /* 무시 */
  }
}

// 현재 형식에 실제로 영향을 주는 설정만 담은 사본(Worker 로 보내고 settingsKey 로도 쓴다).
export function normalizedSettings(s = state.settings) {
  const f = s.format;
  const hasQ = FORMATS[f].hasQuality;
  const hasT = hasQ || FORMATS[f].hasTarget;
  const n = {
    format: f,
    mode: hasT ? s.mode : 'quality',
    quality: hasQ ? s.quality[f] : 100,
    targetKB: s.targetKB,
    resize: { ...s.resize },
    effort: f === 'jpeg' ? 0 : s.effort[f],
    progressive: s.jpegProgressive,
    background: s.background,
  };
  // PNG 색 수 줄이기·목표 용량일 때만 palette 를 붙인다(그 밖은 1·2단계와 같은 키).
  if (f === 'png') {
    const dither = s.png.dither ? s.png.ditherStrength / 100 : 0;
    if (s.mode === 'target') n.palette = { colors: 0, dither };
    else if (s.png.reduce) n.palette = { colors: s.png.colors, dither };
  }
  return n;
}

export function settingsKey(s = state.settings) {
  const n = normalizedSettings(s);
  if (n.mode === 'quality') n.targetKB = 0;
  else n.quality = 0;
  if (n.format !== 'jpeg') {
    n.progressive = true;
    n.background = '';
  }
  return JSON.stringify(n);
}

// 항목별 재처리 판단 키: 공통 설정 + 그 항목의 편집값. 편집이 없으면 settingsKey() + '|'.
export function itemKey(item) {
  return settingsKey() + '|' + (item.editsKey || '');
}

export function applyTheme() {
  const el = document.documentElement;
  if (state.theme === 'auto') el.removeAttribute('data-theme');
  else el.setAttribute('data-theme', state.theme);
}

export function getItem(id) {
  return state.items.find((i) => i.id === id);
}
