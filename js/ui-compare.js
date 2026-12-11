// 선택한 이미지의 원본(왼쪽) ↔ 결과(오른쪽) 비교. 분할선은 input[type=range] 로 키보드 조작도 된다.
import { state, subscribe, getItem } from './state.js';
import { formatBytes } from './format.js';
import { FORMATS } from './codecs.js';
import { canCopyImage, copying } from './clipboard.js';

const wrap = () => document.getElementById('compare');
let shownKey = '';
let split = 50;

export function initCompareUI({ onEdit, onCopy } = {}) {
  const btn = document.getElementById('cmp-edit');
  btn.addEventListener('click', () => {
    if (state.selectedId !== null) onEdit?.(state.selectedId, btn);
  });
  document.getElementById('cmp-copy').addEventListener('click', () => {
    if (state.selectedId !== null) onCopy?.(state.selectedId); // 클릭 처리기 안에서 곧바로 복사
  });
  subscribe((kind) => {
    if (kind === 'items' || kind === 'selection') render();
  });
  render();
}

function render() {
  const el = wrap();
  const item = getItem(state.selectedId);
  const editBtn = document.getElementById('cmp-edit');
  editBtn.hidden = !item;
  const copyBtn = document.getElementById('cmp-copy');
  copyBtn.hidden = !item || !item.result || !canCopyImage();
  const busy = !!item && copying.has(item.id);
  copyBtn.setAttribute('aria-busy', String(busy));
  copyBtn.textContent = busy ? '복사 중…' : '결과 복사';
  if (item) {
    const bad = item.status === 'error' && item.error?.code === 'DECODE_FAILED';
    editBtn.disabled = bad;
    editBtn.title = bad ? item.error.message : '';
  }
  if (!item) {
    if (shownKey !== 'none') {
      el.innerHTML = '<p class="empty">이미지를 선택하면 여기에 원본과 결과가 나란히 나옵니다.</p>';
      shownKey = 'none';
    }
    return;
  }
  const r = item.result;
  const stale = !!r && item.resultEditsKey !== item.editsKey; // 편집 내용이 아직 결과에 반영되지 않음
  const key = `${item.id}|${item.srcWidth}x${item.srcHeight}|${r ? r.url : ''}|${stale}|${item.editedUrl || ''}`;
  if (key === shownKey) return;
  shownKey = key;

  if (!r || stale) {
    el.innerHTML = '';
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = item.status === 'error' ? '변환하지 못했습니다. 목록에서 사유를 확인하세요.' : stale ? '편집 내용을 적용하는 중입니다…' : '변환 중입니다…';
    el.append(p);
    return;
  }

  const edited = !!(item.edits && item.editedUrl);
  const ratio = edited ? r.width / r.height : (item.srcWidth || r.width) / (item.srcHeight || r.height);
  el.innerHTML = `
    <div class="cmp" style="--ratio:${ratio}; --split:${split}%">
      <img class="cmp-a" alt="원본" draggable="false">
      <img class="cmp-b" alt="변환 결과" draggable="false">
      <span class="tag tag-a"></span>
      <span class="tag tag-b"></span>
      <div class="handle"></div>
    </div>
    <input class="cmp-range" type="range" min="0" max="100" step="1" aria-label="원본과 결과 비교 위치">`;
  const box = el.querySelector('.cmp');
  el.querySelector('.cmp-a').src = edited ? item.editedUrl : item.srcUrl;
  el.querySelector('.cmp-b').src = r.url;
  el.querySelector('.tag-a').textContent = edited ? '편집본(압축 전)' : `원본 ${formatBytes(item.srcSize)}`;
  const label = Object.values(FORMATS).find((f) => f.mime === r.mime)?.label || r.ext;
  el.querySelector('.tag-b').textContent = `${label}${r.colors ? ` ${r.colors}색` : ''} ${formatBytes(r.size)}`;
  const range = el.querySelector('.cmp-range');
  range.value = split;
  range.addEventListener('input', () => {
    split = Number(range.value);
    box.style.setProperty('--split', split + '%');
  });
  // 이미지 위를 직접 끌어도 움직인다(마우스·터치·펜).
  const move = (e) => {
    const rect = box.getBoundingClientRect();
    split = Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100));
    range.value = Math.round(split);
    box.style.setProperty('--split', split + '%');
  };
  box.addEventListener('pointerdown', (e) => {
    box.setPointerCapture(e.pointerId);
    move(e);
    const up = () => {
      box.removeEventListener('pointermove', move);
      box.removeEventListener('pointerup', up);
      box.removeEventListener('pointercancel', up);
    };
    box.addEventListener('pointermove', move);
    box.addEventListener('pointerup', up);
    box.addEventListener('pointercancel', up);
  });
}
