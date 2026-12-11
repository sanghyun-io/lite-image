// 작업 큐: Worker 1개를 만들고 항목을 하나씩 보낸다. 취소는 Worker terminate.
import { state, emit, getItem, normalizedSettings, itemKey } from './state.js';
import { canonicalEdits, editsKey } from './edit-geom.js';

const IDLE_MS = 10000;

let worker = null;
let idleTimer = null;
let jobCounter = 0;
let current = null; // { jobId, itemId, key, retriedCanvas }
const canvasFormats = new Set(); // 코덱 로드에 실패해 Canvas 로 대신하는 형식(이번 세션)

function ensureWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => onWorkerMessage(e.data);
  worker.onerror = (e) => {
    e.preventDefault?.();
    const failed = current;
    killWorker();
    if (failed) fail(failed, 'CODEC_LOAD_FAILED', '변환 모듈을 불러오지 못했습니다');
  };
  return worker;
}

function killWorker() {
  if (worker) worker.terminate();
  worker = null;
}

function armIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!current) killWorker();
  }, IDLE_MS);
}

export function revokeEdited(item) {
  if (item.editedUrl) URL.revokeObjectURL(item.editedUrl);
  item.editedUrl = null;
}

export function revokeResult(item) {
  revokeEdited(item);
  if (item.result) URL.revokeObjectURL(item.result.url);
  item.result = null;
}

function fail(job, code, message) {
  const item = getItem(job.itemId);
  current = null;
  if (item) {
    // 코덱 로드 실패: AVIF 를 뺀 형식은 Canvas 로 한 번 더 시도한다.
    const fmt = job.format;
    if (code === 'CODEC_LOAD_FAILED' && fmt !== 'avif' && !canvasFormats.has(fmt)) {
      canvasFormats.add(fmt);
      item.status = 'queued';
      item.stage = null;
    } else {
      // 이전 설정의 결과가 남아 있으면 [받기]로 엉뚱한 파일이 내려가므로 지운다.
      revokeResult(item);
      item.status = 'error';
      item.stage = null;
      item.error = {
        code,
        message:
          code === 'CODEC_LOAD_FAILED' && fmt === 'avif'
            ? 'AVIF 인코더를 불러오지 못했습니다. WebP를 쓰세요'
            : message,
      };
    }
  }
  emit('items');
  pump();
}

function onWorkerMessage(msg) {
  if (!current || msg.jobId !== current.jobId) return; // 오래된 응답은 버린다
  const item = getItem(current.itemId);
  if (!item) return;
  switch (msg.type) {
    case 'progress':
      item.stage = msg.stage;
      item.attempt = msg.attempt || null;
      item.tryQuality = msg.quality ?? null;
      item.tryColors = msg.colors ?? null;
      emit('items');
      break;
    case 'decoded':
      item.srcWidth = msg.width;
      item.srcHeight = msg.height;
      emit('items');
      break;
    case 'done': {
      const job = current;
      current = null;
      const blob = new Blob([msg.buffer], { type: msg.mime });
      revokeResult(item);
      item.result = {
        blob,
        url: URL.createObjectURL(blob),
        size: blob.size,
        width: msg.width,
        height: msg.height,
        mime: msg.mime,
        ext: msg.ext,
        quality: msg.quality,
        encoder: msg.encoder,
        note: msg.note,
        colors: msg.colors ?? null, // PNG 색 수 줄이기·목표 용량일 때 실제 팔레트 크기
        exact: !!msg.exact, // 원래 색 수가 목표 이하라 그대로 저장
        searched: !!msg.searched,
        dithered: !!msg.dithered,
        noPalette: !!msg.noPalette, // Canvas 대체라 인덱스 PNG 를 못 만듦
      };
      item.status = 'done';
      item.stage = null;
      item.error = null;
      item.settingsKey = job.key;
      item.resultEditsKey = job.editsKey;
      revokeEdited(item);
      if (msg.edited) {
        item.editedUrl = URL.createObjectURL(new Blob([msg.edited.buffer], { type: 'image/png' }));
      }
      emit('items');
      pump();
      break;
    }
    case 'error':
      fail(current, msg.code, msg.message);
      break;
  }
}

function nextItem() {
  const want = (i) => i.status === 'queued' || (i.status === 'done' && i.settingsKey !== itemKey(i));
  const sel = getItem(state.selectedId);
  if (sel && want(sel)) return sel;
  return state.items.find(want);
}

export function pump() {
  if (current) return;
  const item = nextItem();
  if (!item) {
    armIdle();
    return;
  }
  clearTimeout(idleTimer);
  const settings = { ...normalizedSettings(), edits: item.edits };
  const key = itemKey(item);
  const jobId = ++jobCounter;
  current = { jobId, itemId: item.id, key, editsKey: item.editsKey, format: settings.format };
  item.status = 'working';
  item.stage = 'decode';
  item.error = null;
  emit('items');
  try {
    ensureWorker().postMessage({
      type: 'job',
      jobId,
      source: item.file,
      settings,
      forceCanvas: canvasFormats.has(settings.format),
    });
  } catch (err) {
    fail(current, 'CODEC_LOAD_FAILED', '변환 모듈을 시작하지 못했습니다');
  }
}

// 설정이 바뀌었을 때: 다른 설정으로 돌던 작업을 취소하고 모든 항목을 다시 처리 대상으로 만든다.
export function reprocessAll() {
  const cur = current && getItem(current.itemId);
  if (current && (!cur || current.key !== itemKey(cur))) cancelCurrent();
  for (const i of state.items) {
    if (i.status === 'error' || (i.status === 'done' && i.settingsKey !== itemKey(i))) {
      i.status = 'queued';
      i.stage = null;
    }
  }
  emit('items');
  pump();
}

export function retry(id) {
  const item = getItem(id);
  if (!item) return;
  item.status = 'queued';
  item.error = null;
  emit('items');
  pump();
}

export function cancelCurrent() {
  if (!current) return;
  const item = getItem(current.itemId);
  current = null;
  killWorker();
  if (item && item.status === 'working') {
    item.status = 'queued';
    item.stage = null;
  }
}

// 항목 삭제 전에 호출: 그 항목이 처리 중이면 취소한다.
export function cancelItem(id) {
  if (current && current.itemId === id) {
    current = null;
    killWorker();
  }
}

export function warmup(format) {
  if (canvasFormats.has(format)) return;
  try {
    ensureWorker().postMessage({ type: 'warmup', format });
    if (!current) armIdle();
  } catch (_) {
    /* 실제 작업에서 오류 처리 */
  }
}

export function usedCanvas(format) {
  return canvasFormats.has(format);
}

// 편집 적용·초기화. 키가 달라지면 그 항목만 다시 처리한다.
export function setEdits(id, edits) {
  setEditsMany([[id, edits]], { select: true });
}

// 여러 항목의 편집을 한 번에 바꾼다(emit·pump 는 마지막에 한 번). 키가 같은 항목은 건드리지 않는다.
// 바뀐 항목 수를 돌려준다. select 면 마지막으로 바뀐 항목을 선택한다.
export function setEditsMany(pairs, { select = false } = {}) {
  let changed = 0;
  let last = null;
  for (const [id, edits] of pairs) {
    const item = getItem(id);
    if (!item) continue;
    const next = canonicalEdits(edits);
    const nextKey = editsKey(next);
    if (nextKey === item.editsKey) continue;
    item.edits = next;
    item.editsKey = nextKey;
    revokeEdited(item); // 이전 편집본 미리보기는 더 이상 맞지 않는다
    if (current && current.itemId === id) cancelCurrent();
    item.status = 'queued';
    item.stage = null;
    item.error = null;
    changed++;
    last = id;
  }
  if (!changed) return 0;
  if (select) state.selectedId = last;
  emit('items');
  if (select) emit('selection');
  pump();
  return changed;
}
