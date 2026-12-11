// 프리셋 칩, "사용자 지정" 표시, 관리 대화상자. SPEC 16.5.
import { state, emit, subscribe, save } from './state.js';
import {
  BUILTIN_PRESETS,
  MAX_USER,
  NAME_MAX,
  applyPreset,
  presetValues,
  presetKey,
  keyOfValues,
  matchPreset,
  describeValues,
  addUserPreset,
  renameUserPreset,
  deleteUserPreset,
  defaultNewName,
  loadUserPresets,
  saveUserPresets,
} from './presets.js';

const $ = (id) => document.getElementById(id);

export function initPresets({ toast }) {
  state.userPresets = loadUserPresets();
  let renderedSig = '';
  let storageWarned = false;

  const persist = () => {
    if (!saveUserPresets(state.userPresets) && !storageWarned) {
      storageWarned = true;
      toast('브라우저 저장소에 쓸 수 없어 이 창을 닫으면 프리셋이 사라집니다');
    }
  };

  function choose(p) {
    Object.assign(state.settings, applyPreset(state.settings, p.values));
    state.lastPresetId = p.id;
    emit('settings');
  }

  function render() {
    const matched = matchPreset(state.settings, state.userPresets, state.lastPresetId);
    const box = $('preset-chips');
    const sig = JSON.stringify(state.userPresets.map((p) => [p.id, p.name]));
    if (sig !== renderedSig) {
      renderedSig = sig;
      box.replaceChildren();
      const mk = (p) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chip preset-chip';
        b.setAttribute('role', 'radio');
        b.dataset.id = p.id;
        b.textContent = p.name;
        b.title = describeValues(p.values);
        b.addEventListener('click', () => choose(p));
        return b;
      };
      for (const p of BUILTIN_PRESETS) box.append(mk(p));
      if (state.userPresets.length) {
        const sep = document.createElement('span');
        sep.className = 'preset-sep';
        sep.setAttribute('role', 'separator');
        box.append(sep);
        for (const p of state.userPresets) box.append(mk(p));
      }
    }
    const chips = [...box.querySelectorAll('.preset-chip')];
    chips.forEach((b, i) => {
      const on = matched && b.dataset.id === matched.id;
      b.setAttribute('aria-checked', String(!!on));
      b.classList.toggle('on', !!on);
      b.tabIndex = on || (!matched && i === 0) ? 0 : -1;
    });
    $('preset-current').textContent = matched ? `현재: ${matched.name}` : '현재: 사용자 지정';
    $('preset-save-link').hidden = !!matched;
  }

  $('preset-chips').addEventListener('keydown', (e) => {
    const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (!(e.key in keys)) return;
    const chips = [...$('preset-chips').querySelectorAll('.preset-chip')];
    const i = chips.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    const next = chips[(i + keys[e.key] + chips.length) % chips.length];
    next.focus();
    next.click();
  });

  // ---- 관리 대화상자 ----
  const dlg = $('presets-dialog');
  let opener = null;

  function sameValueName() {
    const key = presetKey(state.settings);
    const hit = [...BUILTIN_PRESETS, ...state.userPresets].find((p) => keyOfValues(p.values) === key);
    return hit ? hit.name : null;
  }

  function renderWarn() {
    const dup = sameValueName();
    $('pd-warn').textContent = dup ? `‘${dup}’과 값이 같습니다. 그래도 저장할 수 있습니다.` : '';
    const full = state.userPresets.length >= MAX_USER;
    $('pd-save').disabled = full;
    if (full) $('pd-warn').textContent = `프리셋은 ${MAX_USER}개까지 저장할 수 있습니다. 하나를 지운 뒤 저장하세요.`;
  }

  function renderList() {
    const ul = $('pd-list');
    ul.replaceChildren();
    $('pd-empty').hidden = state.userPresets.length > 0;
    for (const p of state.userPresets) {
      const li = document.createElement('li');
      li.className = 'pd-item';
      li.dataset.id = p.id;
      const info = document.createElement('div');
      info.className = 'pd-info';
      const name = document.createElement('span');
      name.className = 'pd-name';
      name.textContent = p.name;
      const sum = document.createElement('span');
      sum.className = 'pd-sum';
      sum.textContent = describeValues(p.values);
      info.append(name, sum);
      const acts = document.createElement('div');
      acts.className = 'pd-acts';
      const rn = document.createElement('button');
      rn.type = 'button';
      rn.className = 'btn small';
      rn.textContent = '이름 변경';
      rn.setAttribute('aria-label', `${p.name} 이름 변경`);
      rn.addEventListener('click', () => startRename(li, p, name, rn));
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn small ghost';
      del.textContent = '삭제';
      del.setAttribute('aria-label', `${p.name} 삭제`);
      del.addEventListener('click', () => remove(p));
      acts.append(rn, del);
      li.append(info, acts);
      ul.append(li);
    }
  }

  function startRename(li, p, nameEl, btn) {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'pd-rename';
    input.maxLength = NAME_MAX;
    input.value = p.name;
    input.setAttribute('aria-label', '새 이름');
    nameEl.replaceWith(input);
    btn.disabled = true;
    input.focus();
    input.select();
    let done = false;
    const finish = (commit) => {
      if (done) return;
      done = true;
      if (commit && input.value.trim()) {
        state.userPresets = renameUserPreset(state.userPresets, p.id, input.value);
        persist();
        emit('presets');
      }
      renderList();
      dlg.querySelector(`[data-id="${p.id}"] .btn`)?.focus();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(false));
  }

  function remove(p) {
    const idx = state.userPresets.findIndex((x) => x.id === p.id);
    if (idx < 0) return;
    state.userPresets = deleteUserPreset(state.userPresets, p.id);
    persist();
    emit('presets');
    renderList();
    renderWarn();
    ($('pd-list').querySelector('.btn') || $('pd-name')).focus();
    toast(`‘${p.name}’을(를) 삭제했습니다`, {
      label: '되돌리기',
      fn: () => {
        if (state.userPresets.some((x) => x.id === p.id) || state.userPresets.length >= MAX_USER) return;
        const next = [...state.userPresets];
        next.splice(Math.min(idx, next.length), 0, p);
        state.userPresets = next;
        persist();
        emit('presets');
        if (dlg.open) {
          renderList();
          renderWarn();
        }
      },
    });
  }

  function openDialog(from) {
    opener = from;
    $('pd-name').value = defaultNewName(state.userPresets);
    renderList();
    renderWarn();
    dlg.showModal();
    $('pd-name').focus();
    $('pd-name').select();
  }

  $('preset-manage').addEventListener('click', (e) => openDialog(e.currentTarget));
  $('preset-save-link').addEventListener('click', (e) => openDialog(e.currentTarget));
  $('pd-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', () => {
    const back = opener && opener.isConnected && !opener.hidden ? opener : $('preset-manage');
    back.focus();
  });
  $('pd-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('pd-name').value.trim();
    if (!name) {
      $('pd-warn').textContent = '이름을 입력하세요';
      $('pd-name').focus();
      return;
    }
    const next = addUserPreset(state.userPresets, name, presetValues(state.settings));
    if (!next) {
      renderWarn();
      return;
    }
    state.userPresets = next;
    state.lastPresetId = next[next.length - 1].id;
    persist();
    save();
    emit('presets');
    renderList();
    renderWarn();
    $('pd-name').value = defaultNewName(state.userPresets);
    toast(`‘${next[next.length - 1].name}’ 프리셋을 저장했습니다`);
  });

  subscribe((kind) => {
    if (kind === 'settings' || kind === 'presets') render();
    if ((kind === 'settings' || kind === 'presets') && dlg.open) renderWarn();
  });
  render();
}
