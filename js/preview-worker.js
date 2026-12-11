// 편집기 미리보기 Worker. 결과와 같은 edit-ops.js 를 쓴다. SPEC 15.7, 15.8.
// 메인 -> { type:'open', file, maxPreview } | { type:'render', seq, edits, mode, quality, viewport? } | { type:'thumbs', seq, edits }
// Worker -> opened / rendered / thumbs / error
import { decode } from './decode.js';
import { applyEdits, FILTERS } from './edit-ops.js';
import { resolveCrop, normalizeEdits, makeGeom, defaultEdits } from './edit-geom.js';

let W = 0;
let H = 0;
let fullImg = null; // 원본 해상도 ImageData(작은 이미지일 때만 보관)
let bitmap = null; // 큰 이미지: 100% 보기용 원본 ImageBitmap
let srcFull = null; // 긴 변 P 이하
let srcDraft = null; // 긴 변 800 이하
let busy = false;
let pending = null;

function scaleImage(img, maxLong) {
  const long = Math.max(img.width, img.height);
  if (long <= maxLong) return img;
  const k = maxLong / long;
  const w = Math.max(1, Math.round(img.width * k));
  const h = Math.max(1, Math.round(img.height * k));
  let from;
  if (img instanceof ImageData) {
    from = new OffscreenCanvas(img.width, img.height);
    from.getContext('2d').putImageData(img, 0, 0);
  } else {
    from = img;
  }
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(from, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

function toBitmap(out) {
  return createImageBitmap(new ImageData(out.data, out.width, out.height), { premultiplyAlpha: 'none' });
}

async function open(msg) {
  const img = await decode(msg.file);
  W = img.width;
  H = img.height;
  const P = Math.max(200, msg.maxPreview || 1600);
  if (Math.max(W, H) <= P) {
    fullImg = img;
    srcFull = img;
  } else {
    bitmap = await createImageBitmap(img, { premultiplyAlpha: 'none' });
    srcFull = scaleImage(img, P);
  }
  srcDraft = scaleImage(srcFull, 800);
  self.postMessage({ type: 'opened', width: W, height: H });
}

// 100% 보기: 결과 좌표의 viewport(+2px 여유)만 원본 해상도로 계산한다.
async function renderActual(edits, vp) {
  const e = normalizeEdits(edits);
  const c = resolveCrop(e, W, H);
  const x0 = Math.max(0, Math.floor(vp.x));
  const y0 = Math.max(0, Math.floor(vp.y));
  const x1 = Math.min(c.w, Math.ceil(vp.x + vp.w));
  const y1 = Math.min(c.h, Math.ceil(vp.y + vp.h));
  const view = { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
  const ex0 = Math.max(0, view.x - 2);
  const ey0 = Math.max(0, view.y - 2);
  const ex1 = Math.min(c.w, view.x + view.w + 2);
  const ey1 = Math.min(c.h, view.y + view.h + 2);
  const outRect = { x: ex0, y: ey0, w: ex1 - ex0, h: ey1 - ey0 };

  let src = fullImg;
  if (!src) {
    // 필요한 원본 경계 상자만 읽는다.
    const g = makeGeom(e, W, H);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [px, py] of [
      [c.x0 + outRect.x, c.y0 + outRect.y],
      [c.x0 + outRect.x + outRect.w, c.y0 + outRect.y],
      [c.x0 + outRect.x, c.y0 + outRect.y + outRect.h],
      [c.x0 + outRect.x + outRect.w, c.y0 + outRect.y + outRect.h],
    ]) {
      const [X, Y] = g.map(px, py);
      minX = Math.min(minX, X);
      maxX = Math.max(maxX, X);
      minY = Math.min(minY, Y);
      maxY = Math.max(maxY, Y);
    }
    const bx = Math.max(0, Math.floor(minX) - 2);
    const by = Math.max(0, Math.floor(minY) - 2);
    const bw = Math.min(W, Math.ceil(maxX) + 3) - bx;
    const bh = Math.min(H, Math.ceil(maxY) + 3) - by;
    const cv = new OffscreenCanvas(bw, bh);
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, bx, by, bw, bh, 0, 0, bw, bh);
    const id = ctx.getImageData(0, 0, bw, bh);
    src = { data: id.data, width: bw, height: bh, ox: bx, oy: by, fw: W, fh: H };
  }
  const out = applyEdits(src, e, { outRect });
  // 여유를 잘라낸다.
  const cx = view.x - outRect.x;
  const cy = view.y - outRect.y;
  const res = new Uint8ClampedArray(view.w * view.h * 4);
  for (let j = 0; j < view.h; j++) {
    const s = ((cy + j) * out.width + cx) * 4;
    res.set(out.data.subarray(s, s + view.w * 4), j * view.w * 4);
  }
  return { data: res, width: view.w, height: view.h, view };
}

async function render(msg) {
  const e = msg.edits ? normalizeEdits(msg.edits) : null;
  let out;
  let extra = {};
  if (msg.mode === 'actual') {
    out = await renderActual(e, msg.viewport);
    extra = { view: out.view };
  } else {
    const src = msg.quality === 'draft' ? srcDraft : srcFull;
    out = applyEdits(src, e, { frame: msg.mode === 'frame' });
  }
  const bmp = await toBitmap(out);
  const cropPx = e ? resolveCrop(e, W, H) : { x0: 0, y0: 0, w: W, h: H };
  self.postMessage(
    { type: 'rendered', seq: msg.seq, mode: msg.mode, quality: msg.quality, bitmap: bmp, width: out.width, height: out.height, cropPx, ...extra },
    [bmp],
  );
}

async function thumbs(msg) {
  const base = scaleImage(srcFull, 96);
  const e0 = normalizeEdits(msg.edits);
  const items = [];
  for (const f of FILTERS) {
    const e = { ...defaultEdits(), adjust: e0.adjust, filter: { id: f.id, strength: 100 } };
    const out = applyEdits(base, e);
    items.push({ id: f.id, bitmap: await toBitmap(out) });
  }
  self.postMessage({ type: 'thumbs', seq: msg.seq, items }, items.map((i) => i.bitmap));
}

function classify(err) {
  let code = (err && err.code) || 'ERROR';
  let message = (err && err.message) || String(err);
  if (err instanceof RangeError || /memory|allocation/i.test(message)) {
    code = 'OUT_OF_MEMORY';
    message = '이미지가 너무 커서 미리보기를 만들지 못했습니다';
  }
  return { code, message };
}

async function drain() {
  if (busy) return;
  busy = true;
  try {
    while (pending) {
      const job = pending;
      pending = null;
      try {
        if (job.type === 'render') await render(job);
        else if (job.type === 'thumbs') await thumbs(job);
      } catch (err) {
        self.postMessage({ type: 'error', ...classify(err) });
      }
    }
  } finally {
    busy = false;
  }
}

const latest = { render: null, thumbs: null };
self.onmessage = async (e) => {
  const msg = e.data;
  if (msg.type === 'open') {
    try {
      await open(msg);
    } catch (err) {
      self.postMessage({ type: 'error', ...classify(err), fatal: true });
    }
    return;
  }
  // 처리 중 도착한 요청은 가장 최신 것만 남긴다(latest-wins). render 가 thumbs 보다 우선.
  if (msg.type === 'render') latest.render = msg;
  else if (msg.type === 'thumbs') latest.thumbs = msg;
  else return;
  pending = latest.render || latest.thumbs;
  const taken = pending;
  if (taken === latest.render) latest.render = null;
  else latest.thumbs = null;
  await drain();
  // drain 이 끝난 뒤에도 남은 요청이 있으면 이어서 처리
  while (latest.render || latest.thumbs) {
    pending = latest.render || latest.thumbs;
    if (pending === latest.render) latest.render = null;
    else latest.thumbs = null;
    await drain();
  }
};
