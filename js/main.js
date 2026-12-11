// 진입점: store, UI, 입력, 큐를 연결한다. vendor(wasm)는 여기서 import 하지 않는다.
import { state, emit, subscribe, load, save, applyTheme, getItem } from './state.js';
import { initSettingsUI } from './ui-settings.js';
import { initListUI } from './ui-list.js';
import { initCompareUI } from './ui-compare.js';
import { bindInput, isImageFile } from './input.js';
import { pump, reprocessAll, retry, cancelItem, cancelCurrent, revokeResult, warmup, setEdits } from './queue.js';
import { initEditor } from './ui-editor.js';
import { createZip } from './zip.js';
import { withExt, uniqueName, timestamp } from './format.js';
import { canCopyImage, copyResult, copying } from './clipboard.js';

const $ = (id) => document.getElementById(id);
let nextId = 1;

// action: { label, fn } 이면 토스트에 버튼 1개를 둔다.
function toast(msg, action) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.toggle('has-action', !!action);
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toast-btn';
    b.textContent = action.label;
    b.addEventListener('click', () => {
      t.classList.remove('show');
      action.fn();
    });
    t.append(' ', b);
  }
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 5000);
}

function addFiles(files) {
  if (editor.isOpen()) return; // 편집기가 열려 있는 동안 붙여넣기·드롭은 무시
  const skipped = [];
  let added = 0;
  for (const file of files) {
    if (!isImageFile(file)) {
      skipped.push(file.name);
      continue;
    }
    state.items.push({
      id: nextId++,
      file,
      name: file.name,
      srcType: file.type,
      srcSize: file.size,
      srcWidth: 0,
      srcHeight: 0,
      srcUrl: URL.createObjectURL(file),
      status: 'queued',
      stage: null,
      result: null,
      error: null,
      settingsKey: null,
      edits: null,
      editsKey: '',
      resultEditsKey: '',
      editedUrl: null,
    });
    added++;
  }
  if (skipped.length) toast('이미지 파일이 아니어서 건너뛰었습니다: ' + skipped.join(', '));
  if (added) {
    if (state.selectedId === null || !getItem(state.selectedId)) state.selectedId = state.items[state.items.length - added].id;
    emit('items');
    emit('selection');
    pump();
  }
}

function removeItem(id) {
  if (editor.isOpen() && editor.itemId() === id) editor.close(false, '편집하던 이미지가 목록에서 사라져 편집을 닫았습니다');
  const i = state.items.findIndex((x) => x.id === id);
  if (i < 0) return;
  cancelItem(id);
  const [item] = state.items.splice(i, 1);
  URL.revokeObjectURL(item.srcUrl);
  revokeResult(item);
  if (state.selectedId === id) state.selectedId = (state.items[i] || state.items[i - 1] || {}).id ?? null;
  emit('items');
  emit('selection');
  pump();
}

function clearAll() {
  if (editor.isOpen()) editor.close(false, '편집하던 이미지가 목록에서 사라져 편집을 닫았습니다');
  cancelCurrent();
  for (const item of state.items) {
    URL.revokeObjectURL(item.srcUrl);
    revokeResult(item);
  }
  state.items = [];
  state.selectedId = null;
  emit('items');
  emit('selection');
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

async function downloadZip() {
  const done = state.items.filter((i) => i.result);
  if (!done.length) return;
  const used = new Set();
  const entries = done.map((i) => ({ name: uniqueName(withExt(i.name, i.result.ext), used), blob: i.result.blob }));
  try {
    download(await createZip(entries), `lite-image-${timestamp()}.zip`);
  } catch (err) {
    toast(err.message === 'ZIP_TOO_LARGE' ? '합계가 4GB를 넘어 zip으로 묶을 수 없습니다. 나눠서 받아 주세요' : 'zip을 만들지 못했습니다');
  }
}

// 설정 변경: 저장하고 400ms 뒤 전체를 다시 처리한다.
let debounce = null;
let lastFormat = null;
subscribe((kind) => {
  if (kind !== 'settings') return;
  save();
  if (state.settings.format !== lastFormat) {
    lastFormat = state.settings.format;
    warmup(lastFormat);
  }
  clearTimeout(debounce);
  debounce = setTimeout(reprocessAll, 400);
});

const THEME_TEXT = { auto: '테마: 자동', light: '테마: 밝게', dark: '테마: 어둡게' };
function renderTheme() {
  applyTheme();
  $('theme-btn').textContent = THEME_TEXT[state.theme];
}
$('theme-btn').addEventListener('click', () => {
  state.theme = { auto: 'light', light: 'dark', dark: 'auto' }[state.theme];
  save();
  renderTheme();
});

function openEdit(id, opener) {
  const item = getItem(id);
  if (item) editor.open(item, opener);
}
function resetEdits(id) {
  const item = getItem(id);
  if (!item || !item.edits) return;
  const prev = item.edits;
  setEdits(id, null);
  toast('편집을 초기화했습니다', {
    label: '되돌리기',
    fn: () => {
      if (getItem(id)) setEdits(id, prev);
    },
  });
}

// 결과 복사(SPEC 16.3). 클릭/키 처리기에서 곧바로 불리므로 copyResult 앞에 await 를 두지 않는다(Safari).
const FORMAT_LABEL = { 'image/jpeg': 'JPEG', 'image/webp': 'WebP', 'image/avif': 'AVIF', 'image/png': 'PNG' };
function copyItem(id) {
  const item = getItem(id);
  if (!item || !item.result) return;
  if (!canCopyImage()) {
    toast('이 브라우저에서는 이미지 복사를 쓸 수 없습니다. [받기]로 저장하세요');
    return;
  }
  if (copying.has(id)) return; // 복사 중 재요청 무시
  const result = item.result;
  let p;
  try {
    p = copyResult(result);
  } catch (err) {
    p = Promise.reject(err);
  }
  copying.add(id);
  emit('items');
  p.then(({ converted, type }) => {
    const label = FORMAT_LABEL[result.mime] || result.ext.toUpperCase();
    if (converted) {
      toast(
        `복사했습니다. 이 브라우저는 ${label}를 클립보드에 그대로 넣을 수 없어, 붙여넣으면 PNG로 들어갑니다(화질은 같고 용량은 큼). 파일 그대로가 필요하면 [받기]를 쓰세요`,
      );
    } else if (type === 'image/png') {
      toast('결과 이미지를 복사했습니다');
    } else {
      toast(`결과 이미지를 ${label} 그대로 복사했습니다`);
    }
  })
    .catch((err) => {
      if (err && err.code === 'CONVERT_FAILED') toast('이 결과는 복사할 수 없습니다. [받기]로 저장하세요');
      else if (err && err.code === 'UNSUPPORTED') toast('이 브라우저에서는 이미지 복사를 쓸 수 없습니다. [받기]로 저장하세요');
      else toast('클립보드에 쓰지 못했습니다. 페이지를 한 번 누른 뒤 다시 시도하거나 브라우저의 클립보드 권한을 확인하세요');
    })
    .finally(() => {
      copying.delete(id);
      emit('items');
    });
}

// Ctrl/⌘+C: 목록 행 또는 비교 영역에 포커스가 있고 선택 텍스트·텍스트 입력이 없을 때만 결과 이미지를 복사한다.
document.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'c' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.defaultPrevented) return;
  if (editor.isOpen()) return;
  const t = e.target;
  if (!(t instanceof Element)) return;
  if (t.isContentEditable || t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button'].includes(t.type))) return;
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed) return;
  let id = null;
  const row = t.closest('li.row');
  if (row) id = Number(row.dataset.id);
  else if (t.closest('#compare')) id = state.selectedId;
  if (id === null) return;
  const item = getItem(id);
  if (!item || !item.result) return;
  e.preventDefault();
  copyItem(id);
});

const editor = initEditor({ onApply: setEdits, toast });

load();
renderTheme();
lastFormat = state.settings.format;
initSettingsUI();
initListUI({
  onSelect: (id) => {
    state.selectedId = id;
    emit('selection');
    pump();
  },
  onRemove: removeItem,
  onRetry: retry,
  onZip: downloadZip,
  onClear: clearAll,
  onEdit: openEdit,
  onResetEdits: resetEdits,
  onCopy: copyItem,
});
initCompareUI({ onEdit: openEdit, onCopy: copyItem });
bindInput({
  fileInput: $('file-input'),
  pickButtons: [$('pick-btn')],
  dropTargets: [$('dropzone')],
  onFiles: addFiles,
});
