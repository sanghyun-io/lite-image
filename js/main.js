// 진입점: store, UI, 입력, 큐를 연결한다. vendor(wasm)는 여기서 import 하지 않는다.
import { state, emit, subscribe, load, save, applyTheme, getItem } from './state.js';
import { initSettingsUI } from './ui-settings.js';
import { initListUI } from './ui-list.js';
import { initCompareUI } from './ui-compare.js';
import { bindInput, isImageFile } from './input.js';
import { pump, reprocessAll, retry, cancelItem, cancelCurrent, revokeResult, warmup, setEdits, setEditsMany } from './queue.js';
import { initEditor } from './ui-editor.js';
import { createZip } from './zip.js';
import { withExt, uniqueName, timestamp } from './format.js';
import { canCopyImage, copyResult, copying } from './clipboard.js';
import { makeClip, transferEdits } from './edit-transfer.js';
import { initMenu, openMenu } from './ui-menu.js';
import { pasteEditsDialog } from './ui-paste-edits.js';
import { initPresets } from './ui-presets.js';

const $ = (id) => document.getElementById(id);
let nextId = 1;

// action: { label, fn } 이면 토스트에 버튼 1개를 둔다.
function toast(msg, action) {
  const t = $('toast');
  // 모달 대화상자가 열려 있으면 바깥 요소는 inert라 토스트가 가려지고 클릭도 막힌다. 열린 대화상자 안으로 옮긴다.
  const host = document.querySelector('dialog[open]') || document.body;
  if (t.parentElement !== host) host.append(t);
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
  toast.timer = setTimeout(() => t.classList.remove('show'), action ? 8000 : 5000);
}

// 대화상자가 닫히면 토스트를 본문으로 되돌려 남은 시간 동안 계속 보이게 한다.
document.addEventListener(
  'close',
  (e) => {
    const t = $('toast');
    if (e.target.tagName === 'DIALOG' && t && e.target.contains(t)) document.body.append(t);
  },
  true,
);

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


// ---- 편집 복사·붙여넣기·모든 이미지에 적용(SPEC 16.4) ----
let editClipboard = null; // { edits, Wp, Hp, name } 메모리에만 둔다(새로고침하면 사라짐)

// 대상의 기준 프레임(EXIF 반영) 크기. 아직 디코드 전이면 크기만 읽는다. 실패하면 null.
async function readFrameSize(item) {
  if (item.srcWidth && item.srcHeight) return [item.srcWidth, item.srcHeight];
  try {
    const bmp = await createImageBitmap(item.file, { imageOrientation: 'from-image' });
    const size = [bmp.width, bmp.height];
    bmp.close();
    return size;
  } catch (_) {
    return null;
  }
}

function storeClip(src) {
  editClipboard = makeClip(src.edits, src.W, src.H, src.name);
  toast('편집을 복사했습니다(자르기·조정·필터 등). 다른 이미지의 [⋯] 메뉴에서 붙여넣을 수 있습니다');
}

async function copyEditsOf(id) {
  const item = getItem(id);
  if (!item || !item.edits) return;
  const size = await readFrameSize(item);
  if (!size) {
    toast('이미지를 읽을 수 없어 편집을 복사하지 못했습니다');
    return;
  }
  storeClip({ edits: item.edits, W: size[0], H: size[1], name: item.name });
}

const isUndecodable = (i) => i.status === 'error' && i.error?.code === 'DECODE_FAILED';
const othersOf = (id) => state.items.filter((i) => i.id !== id && !isUndecodable(i));

async function runPaste(ids, opener, title) {
  if (!editClipboard) return;
  const groups = await pasteEditsDialog({ clip: editClipboard, title, opener });
  if (!groups) return;
  const clip = editClipboard;
  const pairs = [];
  const before = [];
  let skipped = 0;
  for (const id of ids) {
    const item = getItem(id);
    if (!item) continue;
    const size = await readFrameSize(item);
    if (!size || !getItem(id)) {
      skipped++;
      continue;
    }
    before.push([id, item.edits]);
    pairs.push([id, transferEdits(clip, item.edits, size[0], size[1], groups)]);
  }
  const changed = setEditsMany(pairs);
  const tail = skipped ? ` (${skipped}개는 읽을 수 없어 건너뛰었습니다)` : '';
  if (!changed) {
    toast('이미 같은 편집이라 바꿀 것이 없습니다' + tail);
    return;
  }
  toast(`편집을 ${changed}개 이미지에 적용했습니다${tail}`, {
    label: '되돌리기',
    fn: () => setEditsMany(before),
  });
}

const rowMenuButton = (id) => document.querySelector(`li.row[data-id="${id}"] [data-act=more]`);

function openRowMenu(id, btn) {
  const item = getItem(id);
  if (!item || !btn) return;
  const others = othersOf(id).length;
  openMenu(
    btn,
    [
      { action: 'copy-edits', label: '편집 복사', disabled: !item.edits, title: item.edits ? '' : '편집한 이미지에서만 쓸 수 있습니다' },
      {
        action: 'paste-edits',
        label: '편집 붙여넣기…',
        disabled: !editClipboard || isUndecodable(item),
        title: editClipboard ? '' : '먼저 다른 이미지에서 편집을 복사하세요',
      },
      {
        action: 'apply-all',
        label: '이 편집을 모든 이미지에 적용…',
        disabled: !item.edits || !others,
        title: !item.edits ? '편집한 이미지에서만 쓸 수 있습니다' : !others ? '다른 이미지가 없습니다' : '',
      },
      { action: 'reset-edits', label: '편집 초기화', disabled: !item.edits },
    ],
    async (action, back) => {
      if (action === 'copy-edits') copyEditsOf(id);
      else if (action === 'paste-edits') runPaste([id], back, `편집 붙여넣기 · ${item.name}`);
      else if (action === 'apply-all') {
        await copyEditsOf(id);
        const ids = othersOf(id).map((i) => i.id);
        if (editClipboard && ids.length) runPaste(ids, back, `편집을 ${ids.length}개 이미지에 적용`);
      } else if (action === 'reset-edits') resetEdits(id);
    },
  );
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
  else if (t.closest('#compare') || t.closest('#cmp-copy')) id = state.selectedId;
  if (id === null) return;
  const item = getItem(id);
  if (!item || !item.result) return;
  e.preventDefault();
  copyItem(id);
});

const editor = initEditor({
  onApply: setEdits,
  toast,
  onCopyEdits: storeClip,
  onApplyAll: (src) => {
    editClipboard = makeClip(src.edits, src.W, src.H, src.name);
    const ids = othersOf(src.id).map((i) => i.id);
    if (!ids.length) {
      toast('편집을 적용할 다른 이미지가 없습니다');
      return;
    }
    runPaste(ids, rowMenuButton(src.id), `편집을 ${ids.length}개 이미지에 적용`);
  },
});

load();
renderTheme();
lastFormat = state.settings.format;
initSettingsUI();
initPresets({ toast });
initMenu();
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
  onMore: openRowMenu,
  onCopy: copyItem,
});
initCompareUI({ onEdit: openEdit, onCopy: copyItem });
bindInput({
  fileInput: $('file-input'),
  pickButtons: [$('pick-btn')],
  dropTargets: [$('dropzone')],
  onFiles: addFiles,
});
