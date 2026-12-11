// "적용할 항목" 대화상자. SPEC 16.4.1. 선택한 그룹({ crop, rotate, ... })을 돌려주고, 취소하면 null.
import { GROUPS, groupsInUse, describeGroups } from './edit-transfer.js';

let lastChoice = null; // 세션 동안만 기억한다(저장하지 않음)
let busy = false;

export function pasteEditsDialog({ clip, title, opener }) {
  if (busy) return Promise.resolve(null);
  busy = true;
  const dlg = document.getElementById('paste-edits');
  const inUse = groupsInUse(clip.edits);
  const text = describeGroups(clip.edits);
  const checked = {};
  for (const g of GROUPS) checked[g.id] = lastChoice ? !!lastChoice[g.id] : inUse[g.id];
  // 기본값: 복사한 편집에서 기본값이 아닌 그룹만 체크(마지막 선택이 있으면 그것을 따른다)
  dlg.innerHTML = `
    <form method="dialog" class="pe">
      <h2 class="pe-title"></h2>
      <div class="pe-list"></div>
      <p class="pe-note">체크하지 않은 항목은 대상 이미지의 기존 편집을 유지합니다. 기본값인 항목을 체크하면 대상의 그 항목을 기본값으로 되돌립니다.</p>
      <div class="pe-actions">
        <button class="btn" type="button" data-pe="cancel">취소</button>
        <button class="btn primary" type="button" data-pe="ok">붙여넣기</button>
      </div>
    </form>`;
  dlg.setAttribute('aria-labelledby', 'pe-title');
  const h = dlg.querySelector('.pe-title');
  h.id = 'pe-title';
  h.textContent = title;
  const list = dlg.querySelector('.pe-list');
  for (const g of GROUPS) {
    const label = document.createElement('label');
    label.className = 'pe-row';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.name = g.id;
    cb.checked = checked[g.id];
    const name = document.createElement('span');
    name.className = 'pe-name';
    name.textContent = g.label;
    const sum = document.createElement('span');
    sum.className = 'pe-sum';
    sum.textContent = text[g.id];
    label.append(cb, name, sum);
    list.append(label);
  }
  const ok = dlg.querySelector('[data-pe=ok]');
  const boxes = [...dlg.querySelectorAll('input[type=checkbox]')];
  const sync = () => (ok.disabled = !boxes.some((b) => b.checked));

  return new Promise((resolve) => {
    let result = null;
    const finish = (value) => {
      result = value;
      if (dlg.open) dlg.close();
    };
    const pick = () => {
      if (ok.disabled) return;
      const out = {};
      for (const b of boxes) out[b.name] = b.checked;
      lastChoice = out;
      finish(out);
    };
    sync();
    const ac = new AbortController(); // 대화상자 요소는 재사용되므로 닫을 때 이번 호출의 리스너를 모두 뗀다
    const opt = { signal: ac.signal };
    dlg.addEventListener('change', sync, opt);
    dlg.querySelector('[data-pe=cancel]').addEventListener('click', () => finish(null));
    ok.addEventListener('click', pick);
    dlg.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Enter' && !e.target.closest('button')) {
          e.preventDefault();
          pick();
        }
      },
      opt,
    );
    dlg.addEventListener(
      'close',
      () => {
        ac.abort();
        busy = false;
        if (opener && opener.isConnected) opener.focus();
        resolve(result);
      },
      { once: true },
    );
    dlg.showModal();
    boxes[0]?.focus();
  });
}
