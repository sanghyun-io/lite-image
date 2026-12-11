// 설정 패널: state.settings 와 DOM 을 양방향으로 연결한다.
import { state, emit, clamp, subscribe } from './state.js';
import { FORMATS } from './codecs.js';

const $ = (id) => document.getElementById(id);

const EFFORT = {
  webp: { label: '압축 노력 (method, 높을수록 느리고 작음)', min: 0, max: 6 },
  avif: { label: '압축 노력 (높을수록 느리고 작음)', min: 0, max: 10 },
  png: { label: '최적화 수준 (높을수록 느리고 작음)', min: 0, max: 6 },
};

const PNG_NOTE = {
  lossless: 'PNG는 화질을 낮추지 않고 파일 구조만 다듬는 무손실 최적화입니다.',
  palette:
    '색 수를 줄이면 화질이 바뀝니다(손실). 아이콘·그림·화면 캡처에 잘 맞고, 사진은 계단이 보일 수 있습니다. 원래 색이 설정한 수 이하면 그대로 저장합니다.',
  target: 'PNG 목표 용량은 색 수를 줄여 맞춥니다(손실). 색 수는 용량에 맞게 자동으로 정합니다.',
};

export function initSettingsUI() {
  const s = () => state.settings;
  const changed = () => emit('settings');
  // 숫자 입력: 입력 중(input)에도 반영해 디바운스 재처리가 돌게 하고, 빈 값은 change(blur/Enter)에서만 처리한다.
  const onNum = (id, fn) => {
    const el = $(id);
    el.addEventListener('change', fn);
    el.addEventListener('input', (e) => {
      if (e.target.value !== '' && e.target.validity.valid !== false) fn(e);
    });
  };

  document.querySelectorAll('#format-seg button').forEach((b) =>
    b.addEventListener('click', () => {
      s().format = b.dataset.format;
      changed();
    }),
  );
  document.querySelectorAll('input[name=mode]').forEach((r) =>
    r.addEventListener('change', () => {
      if (r.checked) {
        s().mode = r.value;
        changed();
      }
    }),
  );
  // PNG 방식: lossless / palette 는 mode='quality'(reduce 로 구분), target 은 mode='target'
  document.querySelectorAll('input[name=pngmode]').forEach((r) =>
    r.addEventListener('change', () => {
      if (!r.checked) return;
      s().mode = r.value === 'target' ? 'target' : 'quality';
      if (r.value !== 'target') s().png.reduce = r.value === 'palette';
      changed();
    }),
  );
  const setColors = (v) => {
    s().png.colors = clamp(v, 2, 256);
    changed();
  };
  $('png-colors-range').addEventListener('input', (e) => setColors(e.target.value));
  onNum('png-colors-num', (e) => setColors(e.target.value));
  document.querySelectorAll('#png-colors-chips .chip').forEach((b) => b.addEventListener('click', () => setColors(b.dataset.colors)));
  $('png-dither').addEventListener('change', (e) => {
    s().png.dither = e.target.checked;
    changed();
  });
  $('png-dither-range').addEventListener('input', (e) => {
    s().png.ditherStrength = clamp(e.target.value, 0, 100);
    changed();
  });
  const setQuality = (v) => {
    s().quality[s().format] = clamp(v, 0, 100);
    changed();
  };
  $('quality-range').addEventListener('input', (e) => setQuality(e.target.value));
  onNum('quality-num', (e) => setQuality(e.target.value));
  onNum('target-kb', (e) => {
    s().targetKB = clamp(e.target.value, 1, 100000);
    changed();
  });

  document.querySelectorAll('input[name=rmode]').forEach((r) =>
    r.addEventListener('change', () => {
      if (r.checked) {
        s().resize.mode = r.value;
        changed();
      }
    }),
  );
  const setMax = (key) => (e) => {
    s().resize[key] = e.target.value === '' ? null : clamp(e.target.value, 1, 100000);
    changed();
  };
  onNum('max-w', setMax('maxWidth'));
  onNum('max-h', setMax('maxHeight'));
  const setPct = (e) => {
    s().resize.percent = clamp(e.target.value, 1, 100);
    changed();
  };
  $('pct-range').addEventListener('input', setPct);
  onNum('pct-num', setPct);

  $('effort-range').addEventListener('input', (e) => {
    const f = s().format;
    if (!EFFORT[f]) return;
    s().effort[f] = clamp(e.target.value, EFFORT[f].min, EFFORT[f].max);
    changed();
  });
  $('progressive').addEventListener('change', (e) => {
    s().jpegProgressive = e.target.checked;
    changed();
  });
  $('bg-color').addEventListener('change', (e) => {
    s().background = e.target.value;
    changed();
  });

  subscribe((kind) => {
    if (kind === 'settings') render();
  });
  render();
}

// 값이 같을 때는 건드리지 않아 입력 중 커서가 튀지 않게 한다.
function setVal(el, v) {
  const str = v === null || v === undefined ? '' : String(v);
  if (el.value !== str && document.activeElement !== el) el.value = str;
}

export function render() {
  const set = state.settings;
  const f = set.format;
  const fmt = FORMATS[f];

  document.querySelectorAll('#format-seg button').forEach((b) => {
    const on = b.dataset.format === f;
    b.setAttribute('aria-checked', String(on));
    b.classList.toggle('on', on);
  });

  const isPng = f === 'png';
  const pngMode = set.mode === 'target' ? 'target' : set.png.reduce ? 'palette' : 'lossless';
  $('png-block').hidden = !isPng;
  document.querySelectorAll('input[name=pngmode]').forEach((r) => (r.checked = r.value === pngMode));
  $('png-colors-row').hidden = pngMode !== 'palette';
  $('png-dither-row').hidden = pngMode === 'lossless';
  setVal($('png-colors-range'), set.png.colors);
  setVal($('png-colors-num'), set.png.colors);
  document.querySelectorAll('#png-colors-chips .chip').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.colors) === set.png.colors)));
  $('png-dither').checked = set.png.dither;
  $('png-dither-range').disabled = !set.png.dither;
  $('png-dither-range').value = set.png.ditherStrength;
  $('png-dither-out').textContent = set.png.ditherStrength;
  $('png-note').textContent = PNG_NOTE[pngMode];

  $('mode-block').hidden = !fmt.hasQuality && !isPng;
  $('mode-field').hidden = isPng;
  document.querySelectorAll('input[name=mode]').forEach((r) => (r.checked = r.value === set.mode));
  $('quality-row').hidden = isPng || set.mode !== 'quality';
  $('target-row').hidden = set.mode !== 'target';
  setVal($('quality-range'), fmt.hasQuality ? set.quality[f] : 0);
  setVal($('quality-num'), fmt.hasQuality ? set.quality[f] : 0);
  setVal($('target-kb'), set.targetKB);

  document.querySelectorAll('input[name=rmode]').forEach((r) => (r.checked = r.value === set.resize.mode));
  $('max-row').hidden = set.resize.mode !== 'max';
  $('pct-row').hidden = set.resize.mode !== 'percent';
  setVal($('max-w'), set.resize.maxWidth);
  setVal($('max-h'), set.resize.maxHeight);
  setVal($('pct-range'), set.resize.percent);
  setVal($('pct-num'), set.resize.percent);

  const eff = EFFORT[f];
  $('effort-row').hidden = !eff;
  if (eff) {
    $('effort-label').textContent = eff.label;
    const r = $('effort-range');
    r.min = eff.min;
    r.max = eff.max;
    r.value = set.effort[f];
    $('effort-out').textContent = set.effort[f];
  }
  $('progressive-row').hidden = f !== 'jpeg';
  $('progressive').checked = set.jpegProgressive;
  $('bg-row').hidden = f !== 'jpeg';
  $('bg-color').value = set.background;
}
