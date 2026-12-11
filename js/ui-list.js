// 이미지 목록, 합계, 받기/삭제 버튼. 행은 id 로 재사용해 썸네일이 깜빡이지 않게 한다.
import { state, subscribe, itemKey } from './state.js';
import { formatBytes, formatDelta, withExt } from './format.js';
import { FORMATS } from './codecs.js';
import { canCopyImage, copying } from './clipboard.js';

const $ = (id) => document.getElementById(id);
const rows = new Map();

const STAGE_TEXT = {
  decode: '읽는 중',
  resize: '크기 줄이는 중',
  encode: '인코딩 중',
  search: '목표 용량 맞추는 중',
  edit: '편집 적용 중',
  quantize: '색 수 줄이는 중',
};

export function initListUI({ onSelect, onRemove, onRetry, onZip, onClear, onEdit, onMore, onCopy }) {
  $('zip-btn').addEventListener('click', onZip);
  $('clear-btn').addEventListener('click', onClear);
  const list = $('list');
  list.addEventListener('click', (e) => {
    const li = e.target.closest('li.row');
    if (!li) return;
    const id = Number(li.dataset.id);
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'remove') onRemove(id);
    else if (act === 'retry') onRetry(id);
    else if (act === 'copy') onCopy?.(id); // 클릭 처리기 안에서 곧바로(await 없이) 호출해야 한다
    else if (act === 'edit') onEdit(id, e.target.closest('[data-act]'));
    else if (act === 'more') onMore?.(id, e.target.closest('[data-act]'));
    else if (act === 'download') e.stopPropagation();
    else onSelect(id);
  });
  list.addEventListener('keydown', (e) => {
    if ((e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) && e.target.classList.contains('row')) {
      e.preventDefault();
      onMore?.(Number(e.target.dataset.id), e.target.querySelector('[data-act=more]'));
      return;
    }
    if ((e.key === 'e' || e.key === 'E') && !e.ctrlKey && !e.metaKey && !e.altKey && e.target.classList.contains('row')) {
      const btn = e.target.querySelector('[data-act=edit]');
      if (btn && !btn.disabled) {
        e.preventDefault();
        onEdit(Number(e.target.dataset.id), btn);
      }
      return;
    }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('row')) {
      e.preventDefault();
      onSelect(Number(e.target.dataset.id));
    }
  });
  subscribe((kind) => {
    if (kind === 'items' || kind === 'selection' || kind === 'settings') render();
  });
  render();
}

function makeRow(item) {
  const li = document.createElement('li');
  li.className = 'row';
  li.dataset.id = item.id;
  li.tabIndex = 0;
  li.innerHTML = `
    <img class="thumb" alt="" loading="lazy">
    <div class="info">
      <div class="name"><span class="name-text"></span> <span class="badge edited" hidden>편집됨</span></div>
      <div class="meta"></div>
      <div class="status"></div>
    </div>
    <div class="row-actions">
      <a class="btn small" data-act="download" hidden>받기</a>
      <button class="btn small" type="button" data-act="copy" hidden>복사</button>
      <button class="btn small" type="button" data-act="edit">편집</button>
      <button class="btn small" type="button" data-act="retry" hidden>다시 시도</button>
      <button class="btn small" type="button" data-act="more" aria-haspopup="menu" aria-expanded="false" aria-label="더 보기">⋯</button>
      <button class="btn small ghost" type="button" data-act="remove" aria-label="삭제">삭제</button>
    </div>`;
  li.querySelector('.thumb').src = item.srcUrl;
  li.querySelector('.name-text').textContent = item.name;
  li.querySelector('.name').title = item.name;
  return li;
}

function dim(w, h) {
  return w && h ? `${w}×${h}` : '';
}

function updateRow(li, item) {
  const key = itemKey(item);
  li.classList.toggle('selected', item.id === state.selectedId);
  li.dataset.status = item.status;
  const meta = li.querySelector('.meta');
  const status = li.querySelector('.status');
  const dl = li.querySelector('[data-act=download]');
  const retry = li.querySelector('[data-act=retry]');
  const r = item.result;
  const thumb = li.querySelector('.thumb');
  const wantSrc = item.editedUrl || item.srcUrl;
  if (thumb.dataset.src !== wantSrc) {
    thumb.dataset.src = wantSrc;
    thumb.src = wantSrc;
  }
  li.querySelector('.badge.edited').hidden = !item.edits;
  const editBtn = li.querySelector('[data-act=edit]');
  const undecodable = item.status === 'error' && item.error?.code === 'DECODE_FAILED';
  editBtn.disabled = undecodable;
  editBtn.title = undecodable ? item.error.message : '';

  let metaHtml = `${formatBytes(item.srcSize)} ${dim(item.srcWidth, item.srcHeight)}`.trim();
  let statusText = '';
  let warn = false;

  if (r) {
    metaHtml += ` → <b>${formatBytes(r.size)}</b> ${dim(r.width, r.height)}`;
    const delta = formatDelta(item.srcSize, r.size);
    const bigger = r.size > item.srcSize;
    metaHtml += ` <span class="badge ${bigger ? 'bad' : 'good'}">${delta}${bigger ? ' 원본보다 큼' : ''}</span>`;
    const isPalette = r.mime === 'image/png' && r.colors != null;
    if (r.note === 'TARGET_UNREACHABLE') {
      statusText = isPalette
        ? `목표 용량까지 줄이지 못했습니다(${r.colors}색 결과 ${formatBytes(r.size)}). 크기 줄이기를 함께 쓰세요`
        : `목표 용량까지 줄이지 못했습니다(최소 품질 결과 ${formatBytes(r.size)}). 크기 줄이기를 함께 쓰세요`;
      warn = true;
    } else if (isPalette) {
      statusText = r.exact
        ? `원래 ${r.colors}색이라 그대로 저장(무손실)`
        : r.searched
          ? `${r.colors}색으로 맞춤`
          : `${r.colors}색으로 줄임${r.dithered ? '(디더링)' : ''}`;
    } else if (state.settings.mode === 'target' && FORMATS[state.settings.format].hasQuality && item.status === 'done') {
      statusText = `품질 ${r.quality}로 맞춤`;
    }
    if (r.encoder === 'canvas') {
      statusText = (statusText ? statusText + ' · ' : '') + '브라우저 기본 인코더 사용(압축률이 낮을 수 있음)';
      if (r.noPalette) statusText += ' · 색 수를 줄여도 용량이 크게 줄지 않을 수 있습니다';
    }
    dl.hidden = false;
    dl.href = r.url;
    dl.download = withExt(item.name, r.ext);
  } else {
    dl.hidden = true;
    dl.removeAttribute('href');
  }
  const copyBtn = li.querySelector('[data-act=copy]');
  copyBtn.hidden = !r || !canCopyImage();
  const busy = copying.has(item.id);
  copyBtn.setAttribute('aria-busy', String(busy));
  copyBtn.textContent = busy ? '복사 중…' : '복사';

  if (item.status === 'queued') {
    statusText = r ? (item.resultEditsKey !== item.editsKey ? '편집 내용으로 다시 처리 대기 중' : '새 설정으로 다시 처리 대기 중') : '대기 중';
  } else if (item.status === 'working') {
    statusText = STAGE_TEXT[item.stage] || '처리 중';
    if (item.stage === 'search' && item.attempt) {
      statusText += item.tryColors ? ` (${item.attempt}번째, ${item.tryColors}색)` : ` (${item.attempt}번째, 품질 ${item.tryQuality})`;
    }
  } else if (item.status === 'error') {
    statusText = item.error?.message || '변환하지 못했습니다';
    warn = true;
  } else if (item.status === 'done' && item.settingsKey !== key) {
    statusText = item.resultEditsKey !== item.editsKey ? '편집 내용으로 다시 처리 대기 중' : '새 설정으로 다시 처리 대기 중';
  }

  retry.hidden = item.status !== 'error';
  meta.innerHTML = metaHtml;
  status.textContent = statusText;
  status.classList.toggle('warn', warn);
}

export function render() {
  const list = $('list');
  const ids = new Set(state.items.map((i) => i.id));
  for (const [id, li] of rows) {
    if (!ids.has(id)) {
      li.remove();
      rows.delete(id);
    }
  }
  let prev = null;
  for (const item of state.items) {
    let li = rows.get(item.id);
    if (!li) {
      li = makeRow(item);
      rows.set(item.id, li);
    }
    if (li.parentNode !== list || li.previousElementSibling !== prev) list.insertBefore(li, prev ? prev.nextSibling : list.firstChild);
    updateRow(li, item);
    prev = li;
  }

  const n = state.items.length;
  $('empty').hidden = n > 0;
  $('count').textContent = n ? `${n}개` : '';
  const done = state.items.filter((i) => i.result);
  $('zip-btn').disabled = done.length === 0;
  $('zip-btn').textContent = done.length && done.length < n ? `완료된 ${done.length}개 받기(zip)` : '모두 받기(zip)';
  $('clear-btn').disabled = n === 0;

  const sum = $('summary');
  if (done.length) {
    const src = done.reduce((a, i) => a + i.srcSize, 0);
    const out = done.reduce((a, i) => a + i.result.size, 0);
    sum.textContent = `합계 ${formatBytes(src)} → ${formatBytes(out)} (${formatDelta(src, out)})`;
  } else {
    sum.textContent = '';
  }
  document.getElementById('dropzone').classList.toggle('compact', n > 0);
}
