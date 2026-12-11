// 편집기 모달(<dialog>). 미리보기는 preview-worker.js 가 edit-ops.js 로 그린다. SPEC 15.2, 15.3, 15.7.
import {
  ASPECT_LIST,
  ADJUST_KEYS,
  defaultEdits,
  normalizeEdits,
  canonicalEdits,
  aspectRatio,
  makeGeom,
  resolveCrop,
  clampDrag,
  maxRectForAspect,
  rotateEdits,
  flipEdits,
} from './edit-geom.js';
import { snapMove, snapResize, guidesFor } from './edit-snap.js';
import { createHistory } from './edit-history.js';
import { FILTERS } from './edit-ops.js';

const ASPECT_LABEL = { free: '자유', original: '원본', '1:1': '1:1', '4:3': '4:3', '3:2': '3:2', '16:9': '16:9' };
const ADJUST_LABEL = { brightness: '밝기', contrast: '대비', saturation: '채도', temperature: '색온도', sharpen: '선명도' };
const HANDLES = {
  nw: '왼쪽 위 모서리',
  n: '위쪽 변',
  ne: '오른쪽 위 모서리',
  e: '오른쪽 변',
  se: '오른쪽 아래 모서리',
  s: '아래쪽 변',
  sw: '왼쪽 아래 모서리',
  w: '왼쪽 변',
};
const MIN_CSS = 24; // 핸들 간격 최소(CSS px)

const TEMPLATE = `
<div class="ed">
  <header class="ed-top">
    <button class="btn" type="button" data-ed="cancel">취소</button>
    <h2 class="ed-title" id="ed-title"></h2>
    <div class="ed-hist">
      <button class="btn" type="button" data-ed="undo" aria-label="실행 취소 (Ctrl+Z)">↶ 실행 취소</button>
      <button class="btn" type="button" data-ed="redo" aria-label="다시 실행 (Ctrl+Shift+Z)">↷ 다시 실행</button>
    </div>
    <button class="btn primary" type="button" data-ed="apply">적용</button>
  </header>
  <div class="ed-main">
    <section class="ed-left">
      <div class="ed-stage">
        <div class="ed-view">
          <canvas class="ed-canvas" aria-label="편집 미리보기"></canvas>
          <div class="ed-overlay" hidden>
            <div class="ed-crop" tabindex="0" role="button">
              <i class="ed-grid g1"></i><i class="ed-grid g2"></i><i class="ed-grid g3"></i><i class="ed-grid g4"></i>
            </div>
            <i class="ed-guide gv" aria-hidden="true"></i><i class="ed-guide gh" aria-hidden="true"></i>
          </div>
        </div>
        <p class="ed-msg" hidden></p>
      </div>
      <p class="ed-size" aria-live="polite"></p>
      <div class="ed-viewbtns">
        <button class="btn small" type="button" data-ed="hold" aria-pressed="false" title="누르고 있는 동안 편집 전 이미지를 보여 줍니다 (Space)">원본 보기(누르는 동안)</button>
        <button class="btn small" type="button" data-ed="actual" aria-pressed="false">100% 보기</button>
      </div>
    </section>
    <section class="ed-tools">
      <div class="ed-tabs" role="tablist" aria-label="편집 도구">
        <button type="button" role="tab" data-tab="crop" id="edtab-crop" aria-controls="edp-crop">자르기·회전</button>
        <button type="button" role="tab" data-tab="adjust" id="edtab-adjust" aria-controls="edp-adjust">조정</button>
        <button type="button" role="tab" data-tab="filter" id="edtab-filter" aria-controls="edp-filter">필터</button>
      </div>
      <div class="ed-panels">
        <div class="ed-panel" role="tabpanel" id="edp-crop" aria-labelledby="edtab-crop"></div>
        <div class="ed-panel" role="tabpanel" id="edp-adjust" aria-labelledby="edtab-adjust"></div>
        <div class="ed-panel" role="tabpanel" id="edp-filter" aria-labelledby="edtab-filter"></div>
      </div>
      <div class="ed-foot">
        <button class="btn small ghost" type="button" data-ed="reset-all">전체 초기화</button>
        <button class="btn small" type="button" data-ed="copy-edits" title="지금 편집 내용을 복사해 다른 이미지에 붙여넣을 수 있습니다">이 편집 복사</button>
        <button class="btn small" type="button" data-ed="apply-all" title="지금 편집을 적용하고 편집기를 닫은 뒤 다른 모든 이미지에 적용합니다">모든 이미지에 적용…</button>
      </div>
    </section>
  </div>
</div>`;

const STAGE_PAD = 22;

export function initEditor({ onApply, toast, onCopyEdits, onApplyAll }) {
  const dlg = document.getElementById('editor');
  dlg.innerHTML = TEMPLATE;
  const q = (s) => dlg.querySelector(s);
  const qa = (s) => [...dlg.querySelectorAll(s)];
  const dpr = () => window.devicePixelRatio || 1;

  const el = {
    title: q('.ed-title'),
    stage: q('.ed-stage'),
    view: q('.ed-view'),
    canvas: q('.ed-canvas'),
    overlay: q('.ed-overlay'),
    crop: q('.ed-crop'),
    gv: q('.ed-guide.gv'),
    gh: q('.ed-guide.gh'),
    msg: q('.ed-msg'),
    size: q('.ed-size'),
    undo: q('[data-ed=undo]'),
    redo: q('[data-ed=redo]'),
    hold: q('[data-ed=hold]'),
    actual: q('[data-ed=actual]'),
    tools: q('.ed-tools'),
  };
  const ctx = el.canvas.getContext('2d');

  // ---- 세션 상태 ----
  let open = false;
  let item = null; // { id, name }
  let opener = null;
  let worker = null;
  let ready = false;
  let W = 0;
  let H = 0;
  let draft = defaultEdits();
  let initialKey = '';
  let history = null;
  let tab = 'crop';
  let held = false;
  let actualOn = false;
  let actualPos = { x: 0, y: 0 };
  let shown = null; // { mode, w, h }
  let seq = 0;
  let rafId = 0;
  let wantQuality = 'full';
  let fullTimer = 0;
  let thumbTimer = 0;
  let thumbSeq = 0;
  let drag = null;
  let dragRect = null; // 끌기 중의 실수 사각형(px)
  let kbTimer = 0;
  let guides = { v: false, h: false }; // 끌기 중 보이는 중앙 가이드
  let easeTimer = 0;
  const uiOnly = {}; // 컨트롤 참조

  // ---- 편집기 UI 만들기(한 번) ----
  buildCropPanel();
  buildAdjustPanel();
  buildFilterPanel();

  function chip(label, attrs) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn small';
    b.textContent = label;
    for (const [k, v] of Object.entries(attrs || {})) b.setAttribute(k, v);
    return b;
  }

  function group(title, ...children) {
    const f = document.createElement('div');
    f.className = 'field';
    const l = document.createElement('span');
    l.className = 'label';
    l.textContent = title;
    f.append(l, ...children);
    return f;
  }

  function buildCropPanel() {
    const p = q('#edp-crop');
    const chips = document.createElement('div');
    chips.className = 'ed-chips';
    chips.setAttribute('role', 'radiogroup');
    chips.setAttribute('aria-label', '자르기 비율');
    for (const a of ASPECT_LIST) {
      const b = chip(ASPECT_LABEL[a], { role: 'radio', 'data-aspect': a });
      chips.append(b);
    }
    uiOnly.chips = chips;
    uiOnly.portrait = chip('가로/세로 전환', { 'data-ed': 'portrait' });
    p.append(group('비율', chips, uiOnly.portrait));

    const rot = document.createElement('div');
    rot.className = 'ed-row';
    rot.append(chip('↺ 90°', { 'data-ed': 'rot-l', 'aria-label': '왼쪽으로 90도 회전 (Shift+R)' }), chip('↻ 90°', { 'data-ed': 'rot-r', 'aria-label': '오른쪽으로 90도 회전 (R)' }));
    p.append(group('회전', rot));
    const flip = document.createElement('div');
    flip.className = 'ed-row';
    flip.append(chip('좌우 뒤집기', { 'data-ed': 'flip-h' }), chip('상하 뒤집기', { 'data-ed': 'flip-v' }));
    p.append(group('뒤집기', flip));

    const range = document.createElement('input');
    range.type = 'range';
    range.min = '-45';
    range.max = '45';
    range.step = '0.1';
    range.value = '0';
    range.setAttribute('aria-label', '수평 맞추기(도)');
    const num = document.createElement('input');
    num.type = 'number';
    num.min = '-45';
    num.max = '45';
    num.step = '0.1';
    num.value = '0';
    num.setAttribute('aria-label', '수평 맞추기 각도 입력');
    const pair = document.createElement('div');
    pair.className = 'pair';
    const unit = document.createElement('span');
    unit.className = 'unit';
    unit.textContent = '°';
    pair.append(range, num, unit);
    uiOnly.straightenRange = range;
    uiOnly.straightenNum = num;
    p.append(group('수평 맞추기', pair));
    const hint = document.createElement('p');
    hint.className = 'hint small';
    hint.textContent = '기울이면 빈 모서리가 생기지 않도록 자르기 영역이 자동으로 줄어듭니다.';
    p.append(hint);
    p.append(chip('자르기 초기화', { 'data-ed': 'crop-reset' }));

    range.addEventListener('input', () => setStraighten(Number(range.value), false));
    range.addEventListener('change', () => pushHistory());
    num.addEventListener('input', () => {
      if (num.value === '' || Number.isNaN(Number(num.value))) return;
      setStraighten(Number(num.value), false);
    });
    num.addEventListener('change', () => {
      setStraighten(Number(num.value) || 0, false);
      pushHistory();
    });
    resetOnDblclick(range, () => {
      setStraighten(0, false);
      pushHistory();
    });
  }

  function buildAdjustPanel() {
    const p = q('#edp-adjust');
    uiOnly.sliders = {};
    for (const k of ADJUST_KEYS) {
      const id = 'ed-adj-' + k;
      const wrap = document.createElement('div');
      wrap.className = 'field';
      const label = document.createElement('label');
      label.className = 'label';
      label.htmlFor = id;
      label.textContent = ADJUST_LABEL[k];
      const range = document.createElement('input');
      range.type = 'range';
      range.id = id;
      range.min = k === 'sharpen' ? '0' : '-100';
      range.max = '100';
      range.step = '1';
      range.value = '0';
      const out = document.createElement('output');
      out.htmlFor = id;
      out.textContent = '0';
      const pair = document.createElement('div');
      pair.className = 'pair';
      pair.append(range, out);
      wrap.append(label, pair);
      p.append(wrap);
      uiOnly.sliders[k] = { range, out };
      range.addEventListener('input', () => {
        setDraft({ ...draft, adjust: { ...draft.adjust, [k]: Number(range.value) } }, { quality: 'draft' });
      });
      range.addEventListener('change', () => {
        pushHistory();
        requestRender('full');
        requestThumbs();
      });
      const reset = () => {
        setDraft({ ...draft, adjust: { ...draft.adjust, [k]: 0 } }, { quality: 'full', push: true });
        requestThumbs();
      };
      resetOnDblclick(range, reset);
      label.addEventListener('dblclick', reset);
    }
    const note = document.createElement('p');
    note.className = 'hint small';
    note.textContent = '선명도는 100% 보기에서 정확히 보입니다. 슬라이더를 두 번 누르거나 Delete 키로 0으로 되돌립니다.';
    p.append(note);
  }

  function buildFilterPanel() {
    const p = q('#edp-filter');
    const cards = document.createElement('div');
    cards.className = 'ed-cards';
    cards.setAttribute('role', 'radiogroup');
    cards.setAttribute('aria-label', '필터');
    uiOnly.cards = {};
    for (const f of FILTERS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ed-card';
      b.setAttribute('role', 'radio');
      b.dataset.filter = f.id;
      const c = document.createElement('canvas');
      c.width = 96;
      c.height = 64;
      c.setAttribute('aria-hidden', 'true');
      const s = document.createElement('span');
      s.textContent = f.label;
      b.append(c, s);
      cards.append(b);
      uiOnly.cards[f.id] = c;
    }
    p.append(cards);
    const wrap = document.createElement('div');
    wrap.className = 'field';
    const label = document.createElement('label');
    label.className = 'label';
    label.htmlFor = 'ed-strength';
    label.textContent = '강도';
    const range = document.createElement('input');
    range.type = 'range';
    range.id = 'ed-strength';
    range.min = '0';
    range.max = '100';
    range.step = '1';
    range.value = '100';
    const out = document.createElement('output');
    out.htmlFor = 'ed-strength';
    const pair = document.createElement('div');
    pair.className = 'pair';
    pair.append(range, out);
    wrap.append(label, pair);
    p.append(wrap);
    uiOnly.strength = { range, out };
    range.addEventListener('input', () => setDraft({ ...draft, filter: { ...draft.filter, strength: Number(range.value) } }, { quality: 'draft' }));
    range.addEventListener('change', () => {
      pushHistory();
      requestRender('full');
    });
    const reset = () => setDraft({ ...draft, filter: { ...draft.filter, strength: 100 } }, { quality: 'full', push: true });
    resetOnDblclick(range, reset);
    label.addEventListener('dblclick', reset);
    cards.addEventListener('click', (e) => {
      const b = e.target.closest('.ed-card');
      if (!b) return;
      setDraft({ ...draft, filter: { id: b.dataset.filter, strength: draft.filter.id === b.dataset.filter ? draft.filter.strength : 100 } }, { quality: 'full', push: true });
    });
  }

  // 슬라이더 더블클릭·Delete/Backspace 로 기본값
  function resetOnDblclick(range, fn) {
    range.addEventListener('dblclick', fn);
    range.addEventListener('keydown', (e) => {
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        fn();
      }
    });
  }

  // ---- 편집값 변경 ----
  function renderKey(d) {
    if (tab === 'crop') return JSON.stringify([d.rot, d.flipH, d.flipV, d.straighten, d.adjust, d.filter]);
    return JSON.stringify(d);
  }

  function settle(d) {
    if (!d.crop) return d;
    const r = resolveCrop(d, W, H);
    d.crop = { x: r.x0 / r.Wp, y: r.y0 / r.Hp, w: r.w / r.Wp, h: r.h / r.Hp };
    return d;
  }

  function setDraft(next, { push = false, quality = null } = {}) {
    const before = renderKey(draft);
    draft = normalizeEdits(next);
    if (push) history.push(draft);
    syncUI();
    if (quality && renderKey(draft) !== before) requestRender(quality);
  }

  function pushHistory() {
    history.push(draft);
    syncUI();
  }

  function setStraighten(v, push) {
    const d = normalizeEdits({ ...draft, straighten: v });
    settle(d);
    setDraft(d, { quality: 'draft', push });
    clearTimeout(fullTimer);
    fullTimer = setTimeout(() => requestRender('full'), 150);
  }

  function frac(r, g) {
    return { x: r.x / g.Wp, y: r.y / g.Hp, w: r.w / g.Wp, h: r.h / g.Hp };
  }

  // 비율이 고정이면 현재 사각형 중심 기준의 유효 최대 사각형으로 바꾼다.
  // prev: 비율을 바꾸기 전 편집 상태. 중심은 이전 사각형에서 가져온다(새 비율로 먼저 보정하면 영역이 계속 줄어든다).
  function fitAspect(d, prev) {
    const g = makeGeom(d, W, H);
    const a = aspectRatio(d, g.Wp, g.Hp);
    if (!a) return d;
    const cur = resolveCrop(prev || d, W, H);
    let cx = cur.x0 + cur.w / 2;
    let cy = cur.y0 + cur.h / 2;
    // 정수 px 반올림으로 생긴 0.5px 어긋남을 없앤다(최대 영역이 1px 줄어드는 것 방지)
    if (Math.abs(cx - g.cx) <= 0.5) cx = g.cx;
    if (Math.abs(cy - g.cy) <= 0.5) cy = g.cy;
    d.crop = frac(maxRectForAspect(g, cx, cy, a), g);
    return d;
  }

  function doAction(name) {
    if (!ready) return;
    switch (name) {
      case 'rot-r':
        return setDraft(rotateEdits(draft, 1), { quality: 'full', push: true });
      case 'rot-l':
        return setDraft(rotateEdits(draft, -1), { quality: 'full', push: true });
      case 'flip-h':
        return setDraft(flipEdits(draft, 'h'), { quality: 'full', push: true });
      case 'flip-v':
        return setDraft(flipEdits(draft, 'v'), { quality: 'full', push: true });
      case 'portrait': {
        const d = normalizeEdits({ ...draft, portrait: !draft.portrait });
        return setDraft(fitAspect(d, draft), { push: true });
      }
      case 'crop-reset':
        return setDraft({ ...draft, crop: null, aspect: 'free', portrait: false }, { push: true });
      case 'reset-all':
        setDraft(defaultEdits(), { quality: 'full', push: true });
        return requestThumbs();
    }
  }

  function setAspect(a) {
    const d = normalizeEdits({ ...draft, aspect: a, portrait: a === 'free' || a === 'original' || a === '1:1' ? false : draft.portrait });
    if (a !== 'free') fitAspect(d, draft);
    setDraft(d, { push: true });
  }

  function doUndo() {
    if (!ready || !history.canUndo) return;
    draft = normalizeEdits(history.undo());
    afterHistory();
  }
  function doRedo() {
    if (!ready || !history.canRedo) return;
    draft = normalizeEdits(history.redo());
    afterHistory();
  }
  function afterHistory() {
    syncUI();
    requestRender('full');
    requestThumbs();
  }

  // ---- UI 동기화 ----
  function setChecked(group, btn, attr = 'aria-checked') {
    for (const b of group) {
      const on = b === btn;
      b.setAttribute(attr, on ? 'true' : 'false');
      b.classList.toggle('on', on);
      b.tabIndex = on ? 0 : -1;
    }
  }

  function syncUI() {
    if (!ready) return;
    // 비율 칩
    const chipBtns = [...uiOnly.chips.children];
    setChecked(chipBtns, chipBtns.find((b) => b.dataset.aspect === draft.aspect));
    uiOnly.portrait.disabled = !['4:3', '3:2', '16:9'].includes(draft.aspect);
    uiOnly.portrait.setAttribute('aria-pressed', String(draft.portrait));
    // 수평
    uiOnly.straightenRange.value = String(draft.straighten);
    if (document.activeElement !== uiOnly.straightenNum) uiOnly.straightenNum.value = String(draft.straighten);
    // 조정
    for (const k of ADJUST_KEYS) {
      uiOnly.sliders[k].range.value = String(draft.adjust[k]);
      uiOnly.sliders[k].out.textContent = String(draft.adjust[k]);
    }
    // 필터
    const cardBtns = [...q('.ed-cards').children];
    setChecked(cardBtns, cardBtns.find((b) => b.dataset.filter === draft.filter.id));
    uiOnly.strength.range.value = String(draft.filter.strength);
    uiOnly.strength.out.textContent = String(draft.filter.strength);
    uiOnly.strength.range.disabled = draft.filter.id === 'none';
    el.undo.disabled = !history.canUndo;
    el.redo.disabled = !history.canRedo;
    layoutOverlay();
  }

  function setTab(name) {
    tab = name;
    for (const b of qa('[role=tab]')) {
      const on = b.dataset.tab === name;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      b.classList.toggle('on', on);
    }
    for (const p of qa('.ed-panel')) p.hidden = p.id !== 'edp-' + name;
    if (name === 'crop' && actualOn) setActual(false);
    el.actual.disabled = name === 'crop';
    if (ready) {
      requestRender('full');
      layoutOverlay();
    }
  }

  function setActual(on) {
    actualOn = on;
    el.actual.setAttribute('aria-pressed', String(on));
    el.view.classList.toggle('actual', on);
    if (on) {
      const c = resolveCrop(draft, W, H);
      const vw = Math.min(c.w, 1024, Math.floor(el.stage.clientWidth * dpr()));
      const vh = Math.min(c.h, 1024, Math.floor(el.stage.clientHeight * dpr()));
      actualPos = { x: Math.max(0, Math.round((c.w - vw) / 2)), y: Math.max(0, Math.round((c.h - vh) / 2)) };
    }
    if (ready) requestRender('full');
  }

  // ---- 미리보기 요청 ----
  function requestRender(quality) {
    if (!ready || !worker) return;
    if (quality === 'draft') {
      wantQuality = 'draft';
      clearTimeout(fullTimer);
      fullTimer = setTimeout(() => requestRender('full'), 150);
    } else {
      wantQuality = 'full';
      clearTimeout(fullTimer);
    }
    if (!rafId) rafId = requestAnimationFrame(flush);
  }

  function currentMode() {
    if (held) return 'result';
    if (tab === 'crop') return 'frame';
    return actualOn ? 'actual' : 'result';
  }

  function flush() {
    rafId = 0;
    if (!worker || !ready) return;
    let mode = currentMode();
    if (held && tab === 'crop') mode = 'result';
    const msg = { type: 'render', seq: ++seq, edits: held ? null : draft, mode, quality: mode === 'actual' ? 'full' : wantQuality };
    if (mode === 'actual') {
      const c = resolveCrop(draft, W, H);
      const vw = Math.min(c.w, 1024, Math.floor(el.stage.clientWidth * dpr()));
      const vh = Math.min(c.h, 1024, Math.floor(el.stage.clientHeight * dpr()));
      actualPos.x = Math.min(Math.max(0, actualPos.x), Math.max(0, c.w - vw));
      actualPos.y = Math.min(Math.max(0, actualPos.y), Math.max(0, c.h - vh));
      msg.viewport = { x: actualPos.x, y: actualPos.y, w: vw, h: vh };
    }
    worker.postMessage(msg);
  }

  function requestThumbs() {
    clearTimeout(thumbTimer);
    thumbTimer = setTimeout(() => {
      if (worker && ready) worker.postMessage({ type: 'thumbs', seq: ++thumbSeq, edits: draft });
    }, 150);
  }

  function onWorkerMessage(msg) {
    switch (msg.type) {
      case 'opened':
        W = msg.width;
        H = msg.height;
        ready = true;
        el.msg.hidden = true;
        el.tools.hidden = false;
        history = createHistory(draft, 50);
        initialKey = JSON.stringify(canonicalEdits(draft));
        syncUI();
        requestRender('full');
        requestThumbs();
        break;
      case 'rendered': {
        if (msg.seq !== seq) {
          msg.bitmap.close();
          break;
        }
        el.canvas.width = msg.bitmap.width;
        el.canvas.height = msg.bitmap.height;
        ctx.clearRect(0, 0, el.canvas.width, el.canvas.height);
        ctx.drawImage(msg.bitmap, 0, 0);
        msg.bitmap.close();
        shown = { mode: msg.mode, w: msg.width, h: msg.height };
        fitView();
        layoutOverlay();
        break;
      }
      case 'thumbs':
        if (msg.seq !== thumbSeq) {
          for (const i of msg.items) i.bitmap.close();
          break;
        }
        for (const i of msg.items) {
          const c = uiOnly.cards[i.id];
          if (c) {
            c.width = i.bitmap.width;
            c.height = i.bitmap.height;
            c.getContext('2d').drawImage(i.bitmap, 0, 0);
          }
          i.bitmap.close();
        }
        break;
      case 'error':
        showError(msg.fatal ? '이 이미지는 편집할 수 없습니다(이 브라우저에서 읽을 수 없는 형식)' : msg.message);
        break;
    }
  }

  function showError(text) {
    el.msg.hidden = false;
    el.msg.textContent = text;
    if (!ready) {
      el.tools.hidden = true;
      q('[data-ed=apply]').disabled = true;
      el.view.hidden = true;
      q('[data-ed=cancel]').textContent = '닫기';
    }
  }

  // ---- 화면 맞춤 ----
  function fitView() {
    if (!shown) return;
    // 무대 안쪽 여백(핸들이 잘리지 않게)을 뺀 영역
    const sw = el.stage.clientWidth - STAGE_PAD * 2;
    const sh = el.stage.clientHeight - STAGE_PAD * 2;
    if (!sw || !sh) return;
    if (shown.mode === 'actual') {
      el.view.style.width = sw + 'px';
      el.view.style.height = sh + 'px';
      el.canvas.style.width = shown.w / dpr() + 'px';
      el.canvas.style.height = shown.h / dpr() + 'px';
      return;
    }
    const k = Math.min(sw / shown.w, sh / shown.h, 4);
    el.view.style.width = Math.max(1, Math.floor(shown.w * k)) + 'px';
    el.view.style.height = Math.max(1, Math.floor(shown.h * k)) + 'px';
    el.canvas.style.width = '100%';
    el.canvas.style.height = '100%';
  }
  const ro = new ResizeObserver(() => {
    if (open) {
      fitView();
      layoutOverlay();
    }
  });
  ro.observe(el.stage);

  // ---- 자르기 오버레이 ----
  function curRect() {
    if (dragRect) return dragRect;
    const c = resolveCrop(draft, W, H);
    return { x: c.x0, y: c.y0, w: c.w, h: c.h };
  }

  function layoutOverlay() {
    if (!ready) return;
    const c = resolveCrop(draft, W, H);
    el.size.textContent = `${c.w} × ${c.h} px · 원본 ${W}×${H}` + (guides.v || guides.h ? ' · 가운데 맞춤' : '');
    el.gv.classList.toggle('on', guides.v);
    el.gh.classList.toggle('on', guides.h);
    el.gv.style.width = el.gh.style.height = 1 / dpr() + 'px';
    const show = tab === 'crop' && !held && shown && shown.mode === 'frame';
    el.overlay.hidden = !show;
    if (!show) return;
    const r = curRect();
    const st = el.crop.style;
    st.left = (r.x / c.Wp) * 100 + '%';
    st.top = (r.y / c.Hp) * 100 + '%';
    st.width = (r.w / c.Wp) * 100 + '%';
    st.height = (r.h / c.Hp) * 100 + '%';
    el.crop.setAttribute('aria-label', `자르기 영역, ${c.w}×${c.h}, 위치 ${c.x0},${c.y0}`);
  }

  for (const [h, label] of Object.entries(HANDLES)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ed-h h-' + h;
    b.dataset.h = h;
    b.setAttribute('aria-label', label);
    b.innerHTML = '<i></i>';
    el.crop.append(b);
  }

  // 핸들 이동 규칙(비율 고정이면 비율 유지)
  function resizeRect(rect, h, dx, dy, a, minPx) {
    let L = rect.x;
    let T = rect.y;
    let R = rect.x + rect.w;
    let B = rect.y + rect.h;
    const cx = (L + R) / 2;
    const cy = (T + B) / 2;
    if (h.includes('w')) L += dx;
    if (h.includes('e')) R += dx;
    if (h.includes('n')) T += dy;
    if (h.includes('s')) B += dy;
    if (R - L < minPx) {
      if (h.includes('w')) L = R - minPx;
      else R = L + minPx;
    }
    if (B - T < minPx) {
      if (h.includes('n')) T = B - minPx;
      else B = T + minPx;
    }
    if (a) {
      if (h.length === 2) {
        // 한 축만 움직인 경우(키보드)는 움직인 축 기준, 둘 다 움직이면 큰 쪽
        const w = dy === 0 && dx !== 0 ? R - L : dx === 0 && dy !== 0 ? (B - T) * a : Math.max(R - L, (B - T) * a);
        const hh = w / a;
        if (h.includes('w')) L = R - w;
        else R = L + w;
        if (h.includes('n')) T = B - hh;
        else B = T + hh;
      } else if (h === 'n' || h === 's') {
        const w = (B - T) * a;
        L = cx - w / 2;
        R = cx + w / 2;
      } else {
        const hh = (R - L) / a;
        T = cy - hh / 2;
        B = cy + hh / 2;
      }
    }
    return { x: L, y: T, w: R - L, h: B - T };
  }

  function pxPerCss() {
    const c = resolveCrop(draft, W, H);
    return c.Wp / Math.max(1, el.view.clientWidth);
  }

  function updateCrop(cand, geom, last, snap) {
    const next = clampDrag(geom, last, cand);
    dragRect = next;
    const d = normalizeEdits({ ...draft, crop: frac(next, geom) });
    draft = d;
    const prev = guides;
    guides = snap ? guidesFor(next, drag.h, geom, snap) : { v: false, h: false };
    if (snap && ((guides.v && !prev.v) || (guides.h && !prev.h))) {
      try {
        navigator.vibrate?.(8); // 붙는 순간만(지원할 때), 떨어질 때는 없음
      } catch {}
    }
    if ((prev.v && !guides.v) || (prev.h && !guides.h)) {
      // 떨어질 때 영역이 포인터 위치로 부드럽게 돌아오게 짧게 보간
      el.crop.classList.add('ease');
      clearTimeout(easeTimer);
      easeTimer = setTimeout(() => el.crop.classList.remove('ease'), 90);
    }
    layoutOverlay();
    return next;
  }

  el.crop.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const h = e.target.closest('.ed-h')?.dataset.h || 'move';
    const g = makeGeom(draft, W, H);
    const c = resolveCrop(draft, W, H);
    const start = { x: c.x0, y: c.y0, w: c.w, h: c.h };
    drag = { h, sx: e.clientX, sy: e.clientY, start, last: start, geom: g, a: aspectRatio(draft, g.Wp, g.Hp), k: pxPerCss(), target: e.target, snap: { x: false, y: false } };
    guides = { v: false, h: false };
    dragRect = start;
    e.target.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  });
  el.crop.addEventListener('pointermove', (e) => {
    if (!drag) return;
    let dx = (e.clientX - drag.sx) * drag.k;
    let dy = (e.clientY - drag.sy) * drag.k;
    const minPx = Math.max(1, MIN_CSS * drag.k);
    const snapOn = !e.altKey; // Alt(Option)를 누르면 스냅 끔
    let cand;
    if (drag.h === 'move') {
      const s = drag.start;
      const m = snapMove({ x: s.x + dx, y: s.y + dy, w: s.w, h: s.h }, drag.geom, drag.k, drag.snap, snapOn);
      drag.snap = m.state;
      cand = m.rect;
      cand.x = Math.min(Math.max(0, cand.x), drag.geom.Wp - cand.w);
      cand.y = Math.min(Math.max(0, cand.y), drag.geom.Hp - cand.h);
    } else {
      const sr = snapResize({ start: drag.start, h: drag.h, dx, dy, a: drag.a, frame: drag.geom, k: drag.k, state: drag.snap, enabled: snapOn });
      drag.snap = sr.state;
      cand = resizeRect(drag.start, drag.h, sr.dx, sr.dy, drag.a, minPx);
      if (cand.w < minPx - 1e-6 || cand.h < minPx - 1e-6) return;
      // 프레임 밖은 비율을 유지한 채 clampDrag 가 줄인다.
      if (!drag.a) {
        const R = Math.min(drag.geom.Wp, cand.x + cand.w);
        const B = Math.min(drag.geom.Hp, cand.y + cand.h);
        cand.x = Math.max(0, cand.x);
        cand.y = Math.max(0, cand.y);
        cand.w = R - cand.x;
        cand.h = B - cand.y;
      }
    }
    drag.last = updateCrop(cand, drag.geom, drag.last, drag.snap);
  });
  const endDrag = () => {
    if (!drag) return;
    drag = null;
    dragRect = null;
    guides = { v: false, h: false };
    el.crop.classList.remove('ease');
    layoutOverlay();
    settle(draft);
    draft = normalizeEdits(draft);
    pushHistory();
  };
  el.crop.addEventListener('pointerup', endDrag);
  el.crop.addEventListener('pointercancel', endDrag);

  el.crop.addEventListener('keydown', (e) => {
    const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const v = dirs[e.key];
    if (!v) return;
    e.preventDefault();
    e.stopPropagation();
    const unit = e.shiftKey ? 1 : 10;
    const g = makeGeom(draft, W, H);
    const c = resolveCrop(draft, W, H);
    const cur = { x: c.x0, y: c.y0, w: c.w, h: c.h };
    const h = e.target.closest('.ed-h')?.dataset.h;
    let cand;
    if (!h) {
      cand = { ...cur, x: Math.min(Math.max(0, cur.x + v[0] * unit), g.Wp - cur.w), y: Math.min(Math.max(0, cur.y + v[1] * unit), g.Hp - cur.h) };
    } else {
      const dx = h.includes('w') || h.includes('e') ? v[0] * unit : 0;
      const dy = h.includes('n') || h.includes('s') ? v[1] * unit : 0;
      if (!dx && !dy) return;
      cand = resizeRect(cur, h, dx, dy, aspectRatio(draft, g.Wp, g.Hp), 1);
      if (cand.w < 1 || cand.h < 1) return;
      cand.x = Math.max(0, cand.x);
      cand.y = Math.max(0, cand.y);
    }
    const next = clampDrag(g, cur, cand);
    draft = normalizeEdits({ ...draft, crop: frac(next, g) });
    settle(draft);
    layoutOverlay();
    clearTimeout(kbTimer);
    kbTimer = setTimeout(pushHistory, 400);
  });

  // ---- 100% 보기에서 끌어서 이동 ----
  let pan = null;
  el.view.addEventListener('pointerdown', (e) => {
    if (!actualOn || held) return;
    pan = { sx: e.clientX, sy: e.clientY, x: actualPos.x, y: actualPos.y };
    el.view.setPointerCapture(e.pointerId);
  });
  el.view.addEventListener('pointermove', (e) => {
    if (!pan) return;
    actualPos.x = pan.x - (e.clientX - pan.sx) * dpr();
    actualPos.y = pan.y - (e.clientY - pan.sy) * dpr();
    requestRender('full');
  });
  const endPan = () => {
    pan = null;
  };
  el.view.addEventListener('pointerup', endPan);
  el.view.addEventListener('pointercancel', endPan);

  // ---- 원본 보기(누르는 동안) ----
  function setHeld(on) {
    if (held === on) return;
    held = on;
    el.hold.setAttribute('aria-pressed', String(on));
    requestRender('full');
    layoutOverlay();
  }
  el.hold.addEventListener('pointerdown', (e) => {
    el.hold.setPointerCapture?.(e.pointerId);
    setHeld(true);
  });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) el.hold.addEventListener(ev, () => setHeld(false));
  el.hold.addEventListener('keydown', (e) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) setHeld(true);
    }
  });
  el.hold.addEventListener('keyup', (e) => {
    if (e.key === ' ' || e.key === 'Enter') setHeld(false);
  });
  el.hold.addEventListener('blur', () => setHeld(false));
  el.actual.addEventListener('click', () => setActual(!actualOn));

  // ---- 컨트롤 이벤트 ----
  dlg.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ed]');
    if (b) {
      const a = b.dataset.ed;
      if (a === 'cancel') requestClose();
      else if (a === 'apply') close(true);
      else if (a === 'copy-edits' || a === 'apply-all') transferAction(a);
      else if (a === 'undo') doUndo();
      else if (a === 'redo') doRedo();
      else if (['rot-r', 'rot-l', 'flip-h', 'flip-v', 'portrait', 'crop-reset', 'reset-all'].includes(a)) doAction(a);
      return;
    }
    const t = e.target.closest('[role=tab]');
    if (t) {
      setTab(t.dataset.tab);
      return;
    }
    const c = e.target.closest('[data-aspect]');
    if (c) setAspect(c.dataset.aspect);
  });

  // 라디오 그룹·탭의 방향키 이동
  dlg.addEventListener('keydown', (e) => {
    const grp = e.target.closest('[role=radiogroup],[role=tablist]');
    if (grp && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      const items = [...grp.querySelectorAll('[role=radio],[role=tab]')].filter((b) => !b.disabled);
      const i = items.indexOf(e.target);
      if (i >= 0) {
        e.preventDefault();
        const n = items[(i + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? items.length - 1 : 1)) % items.length];
        n.focus();
        n.click();
      }
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const typing = e.target.matches?.('input[type=number],input[type=text],textarea');
    if (mod && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'z' && !typing) {
        e.preventDefault();
        e.shiftKey ? doRedo() : doUndo();
      } else if (k === 'y' && !typing) {
        e.preventDefault();
        doRedo();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        close(true);
      }
      return;
    }
    if (!typing && !e.altKey && (e.key === 'r' || e.key === 'R') && ready) {
      e.preventDefault();
      doAction(e.shiftKey ? 'rot-l' : 'rot-r');
    }
  });

  dlg.addEventListener('cancel', (e) => {
    e.preventDefault();
    requestClose();
  });
  // 드롭 방지(모달 밖 입력은 무시)
  dlg.addEventListener('dragover', (e) => e.preventDefault());

  // ---- 열기·닫기 ----
  function hasChanges() {
    return JSON.stringify(canonicalEdits(draft)) !== initialKey;
  }

  // 지금 초안을 복사하거나, 적용하고 닫은 뒤 모든 이미지에 적용한다(SPEC 16.4.1).
  function transferAction(a) {
    if (!ready) return;
    const edits = canonicalEdits(draft);
    if (!edits) {
      toast('복사할 편집이 없습니다. 먼저 자르기·조정·필터 중 하나를 바꿔 보세요');
      return;
    }
    const src = { id: item.id, name: item.name, edits, W, H };
    if (a === 'copy-edits') {
      onCopyEdits?.(src);
      return;
    }
    close(true);
    onApplyAll?.(src);
  }

  function requestClose() {
    if (ready && hasChanges() && !window.confirm('변경 내용을 버릴까요?')) return;
    close(false);
  }

  function close(apply, message) {
    if (!open) return;
    open = false;
    clearTimeout(fullTimer);
    clearTimeout(thumbTimer);
    clearTimeout(kbTimer);
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    if (worker) worker.terminate();
    worker = null;
    const id = item.id;
    const finalEdits = apply && ready ? canonicalEdits(draft) : undefined;
    const back = opener;
    ready = false;
    shown = null;
    if (dlg.open) dlg.close();
    if (finalEdits !== undefined) onApply(id, finalEdits);
    if (message) toast(message);
    if (back && back.isConnected) back.focus();
    item = null;
  }

  function openEditor(it, openerEl) {
    if (open) return;
    open = true;
    item = { id: it.id, name: it.name };
    opener = openerEl;
    ready = false;
    shown = null;
    held = false;
    actualOn = false;
    drag = null;
    dragRect = null;
    el.hold.setAttribute('aria-pressed', 'false');
    el.actual.setAttribute('aria-pressed', 'false');
    el.view.classList.remove('actual');
    el.view.hidden = false;
    q('[data-ed=apply]').disabled = false;
    q('[data-ed=cancel]').textContent = '취소';
    el.title.textContent = '편집 · ' + it.name;
    draft = normalizeEdits(it.edits || defaultEdits());
    el.msg.hidden = false;
    el.msg.textContent = '이미지를 불러오는 중…';
    el.tools.hidden = true;
    el.overlay.hidden = true;
    ctx.clearRect(0, 0, el.canvas.width, el.canvas.height);
    el.undo.disabled = true;
    el.redo.disabled = true;
    dlg.showModal();
    setTab('crop');
    try {
      worker = new Worker(new URL('./preview-worker.js', import.meta.url), { type: 'module' });
    } catch (_) {
      showError('이 브라우저에서는 편집기를 쓸 수 없습니다');
      return;
    }
    worker.onmessage = (e) => onWorkerMessage(e.data);
    worker.onerror = (e) => {
      e.preventDefault?.();
      showError('미리보기 모듈을 불러오지 못했습니다');
    };
    const P = Math.min(1600, Math.max(400, Math.ceil(Math.max(el.stage.clientWidth, el.stage.clientHeight) * dpr())));
    worker.postMessage({ type: 'open', file: it.file, maxPreview: P });
  }

  return {
    open: openEditor,
    close,
    isOpen: () => open,
    itemId: () => (item ? item.id : null),
  };
}
