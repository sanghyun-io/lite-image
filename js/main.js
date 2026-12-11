// 진입점: store, UI, 입력, 큐를 연결한다. vendor(wasm)는 여기서 import 하지 않는다.
import { state, emit, subscribe, load, save, applyTheme, getItem } from './state.js';
import { initSettingsUI } from './ui-settings.js';
import { initListUI } from './ui-list.js';
import { initCompareUI } from './ui-compare.js';
import { bindInput, isImageFile } from './input.js';
import { pump, reprocessAll, retry, cancelItem, cancelCurrent, revokeResult, warmup } from './queue.js';
import { createZip } from './zip.js';
import { withExt, uniqueName, timestamp } from './format.js';

const $ = (id) => document.getElementById(id);
let nextId = 1;

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 5000);
}

function addFiles(files) {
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
});
initCompareUI();
bindInput({
  fileInput: $('file-input'),
  pickButtons: [$('pick-btn')],
  dropTargets: [$('dropzone')],
  onFiles: addFiles,
});
