// 모듈 Worker: 디코드 -> 편집 -> 리사이즈 -> 알파 합성 -> 인코드(-> 목표 용량 탐색).
// 메인 -> Worker: { type:'job', jobId, source, settings, forceCanvas } | { type:'warmup', format }
// Worker -> 메인: progress / decoded / done / error  (모두 jobId 포함)
import { FORMATS, CodedError, loadEncoder, loadResizer } from './codecs.js';
import { decode } from './decode.js';
import { applyEdits } from './edit-ops.js';
import { calcSize } from './resize-calc.js';
import { searchQuality, searchColors } from './target-size.js';
import { createQuantizer } from './quantize.js';
import { canvasEncode } from './fallback.js';

function post(msg, transfer) {
  self.postMessage(msg, transfer || []);
}

async function resizeImage(img, width, height) {
  try {
    const rs = await loadResizer();
    return await rs(img, width, height);
  } catch (err) {
    if (err instanceof RangeError) throw err;
    // 대체: OffscreenCanvas 로 축소
    const src = new OffscreenCanvas(img.width, img.height);
    src.getContext('2d').putImageData(img, 0, 0);
    const dst = new OffscreenCanvas(width, height);
    const ctx = dst.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height);
  }
}

// 편집 직후(리사이즈·압축 전) 이미지를 긴 변 1024px 이하 PNG 로 만든다(비교 뷰·썸네일용).
async function makeEditedPreview(img) {
  try {
    const full = new OffscreenCanvas(img.width, img.height);
    full.getContext('2d').putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
    const k = Math.min(1, 1024 / Math.max(img.width, img.height));
    let c = full;
    if (k < 1) {
      c = new OffscreenCanvas(Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k)));
      const ctx = c.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(full, 0, 0, c.width, c.height);
    }
    const blob = await c.convertToBlob({ type: 'image/png' });
    return { buffer: await blob.arrayBuffer(), width: c.width, height: c.height };
  } catch (_) {
    return null; // 미리보기 실패는 변환을 막지 않는다
  }
}

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  const v = m ? parseInt(m[1], 16) : 0xffffff;
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

// 알파가 있는 픽셀을 배경색과 합성한다(JPEG 출력용).
function flatten(img, bg) {
  const d = img.data;
  const [br, bgc, bb] = hexToRgb(bg);
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a === 255) continue;
    const f = a / 255;
    d[i] = Math.round(d[i] * f + br * (1 - f));
    d[i + 1] = Math.round(d[i + 1] * f + bgc * (1 - f));
    d[i + 2] = Math.round(d[i + 2] * f + bb * (1 - f));
    d[i + 3] = 255;
  }
}

const loadedFormats = new Set();

async function runJob(msg) {
  const { jobId, source, settings: s, forceCanvas } = msg;
  const fmt = FORMATS[s.format];
  const stage = (st, extra) => post({ type: 'progress', jobId, stage: st, ...extra });

  stage('decode');
  let img = await decode(source);
  post({ type: 'decoded', jobId, width: img.width, height: img.height });

  let edited = null;
  if (s.edits) {
    stage('edit');
    try {
      const out = applyEdits(img, s.edits, { inPlace: true });
      img = new ImageData(out.data, out.width, out.height);
    } catch (err) {
      if (err instanceof RangeError || /memory|allocation/i.test((err && err.message) || '')) {
        throw new CodedError('OUT_OF_MEMORY', '편집을 적용하기에 이미지가 너무 큽니다. 자르기로 영역을 줄여 보세요');
      }
      throw err;
    }
    edited = await makeEditedPreview(img);
  }

  const size = calcSize(img.width, img.height, s.resize);
  if (size.scale < 1) {
    stage('resize');
    img = await resizeImage(img, size.width, size.height);
  }
  if (s.format === 'jpeg') flatten(img, s.background);

  // PNG 색 수 줄이기: 리사이즈 뒤(픽셀 수가 줄고, 리사이즈가 새 색을 만들기 때문)
  const pal = s.format === 'png' ? s.palette : null;
  let quantizer = null;
  let palInfo = null; // { colors, exact, dithered }
  if (pal) {
    stage('quantize');
    try {
      quantizer = createQuantizer(img);
      if (pal.colors > 0) {
        const r = quantizer.run(pal.colors, pal.dither, img.data); // 제자리 수정
        palInfo = { colors: r.paletteSize, exact: r.exact, dithered: pal.dither > 0 && !r.exact };
      }
    } catch (err) {
      if (err instanceof RangeError || /memory|allocation/i.test((err && err.message) || '')) {
        throw new CodedError('OUT_OF_MEMORY', '색 수를 줄이기에는 이미지가 너무 큽니다. 리사이즈를 써 보세요');
      }
      throw err;
    }
  }

  stage('encode');
  const useCanvas = !!forceCanvas;
  let rawEncode;
  if (useCanvas) {
    if (s.format === 'avif') {
      throw new CodedError('CODEC_LOAD_FAILED', 'AVIF 인코더를 불러오지 못했습니다. WebP를 쓰세요');
    }
    rawEncode = (q, im = img) => canvasEncode(im, fmt.mime, q);
  } else {
    const enc = await loadEncoder(s.format); // CODEC_LOAD_FAILED 가능
    const params = { progressive: s.progressive, effort: s.effort };
    rawEncode = async (q, im = img, effortOverride) => {
      try {
        const buf = await enc(im, { ...params, ...(effortOverride === undefined ? {} : { effort: effortOverride }), quality: q });
        loadedFormats.add(s.format);
        return buf;
      } catch (err) {
        if (!loadedFormats.has(s.format) && !(err instanceof RangeError)) {
          throw new CodedError('CODEC_LOAD_FAILED', 'wasm 코덱을 실행하지 못했습니다: ' + (err && err.message));
        }
        throw err;
      }
    };
  }

  let result;
  if (pal && pal.colors === 0) {
    // 목표 용량(PNG): 색 수 후보를 이분 탐색한다. 탐색 중에는 OxiPNG level 0 으로 빠르게 인코딩한다.
    const runs = new Map();
    const dimg = (colors) => {
      const r = quantizer.run(colors, pal.dither);
      runs.set(colors, { colors: r.paletteSize, exact: r.exact, dithered: pal.dither > 0 && !r.exact });
      return new ImageData(r.data, img.width, img.height);
    };
    const found = await searchColors({
      encode: (colors) => rawEncode(100, dimg(colors), 0),
      targetBytes: s.targetKB * 1024,
      onAttempt: (attempt, colors) => stage('search', { attempt, colors }),
    });
    let buffer = found.buffer;
    if (!useCanvas && s.effort > 0) {
      // 고른 색 수만 사용자 수준으로 다시 인코딩하고 더 작은 쪽을 쓴다.
      const better = await rawEncode(100, dimg(found.colors), s.effort);
      if (better.byteLength < buffer.byteLength) buffer = better;
    }
    palInfo = { ...runs.get(found.colors), searched: true };
    result = { buffer, quality: 100, note: found.note };
  } else if (s.mode === 'target' && fmt.hasQuality) {
    result = await searchQuality({
      encode: rawEncode,
      targetBytes: s.targetKB * 1024,
      hi: fmt.maxQuality,
      onAttempt: (attempt, quality) => stage('search', { attempt, quality }),
    });
  } else {
    const q = fmt.hasQuality ? s.quality : 100;
    const buffer = await rawEncode(q);
    result = { buffer, quality: q, note: null };
  }

  post(
    {
      type: 'done',
      jobId,
      buffer: result.buffer,
      mime: fmt.mime,
      ext: fmt.ext,
      width: img.width,
      height: img.height,
      quality: result.quality,
      encoder: useCanvas ? 'canvas' : 'wasm',
      note: result.note,
      colors: palInfo ? palInfo.colors : null,
      exact: !!(palInfo && palInfo.exact),
      searched: !!(palInfo && palInfo.searched),
      dithered: !!(palInfo && palInfo.dithered),
      noPalette: !!(palInfo && useCanvas),
      edited,
    },
    edited ? [result.buffer, edited.buffer] : [result.buffer],
  );
}

self.onmessage = async (e) => {
  const msg = e.data;
  if (msg.type === 'warmup') {
    try {
      await loadEncoder(msg.format);
    } catch (_) {
      /* 실제 작업 때 다시 오류로 처리 */
    }
    return;
  }
  if (msg.type !== 'job') return;
  try {
    await runJob(msg);
  } catch (err) {
    let code = err && err.code;
    let message = err && err.message;
    if (!code || !['DECODE_FAILED', 'CODEC_LOAD_FAILED', 'NO_OFFSCREEN', 'OUT_OF_MEMORY'].includes(code)) {
      if (err instanceof RangeError || /memory|allocation/i.test(message || '')) {
        code = 'OUT_OF_MEMORY';
        message = '이미지가 너무 커서 변환하지 못했습니다. 리사이즈를 써 보세요';
      } else if (code === 'CANVAS_UNSUPPORTED') {
        code = 'ENCODE_FAILED';
        message = '이 브라우저는 ' + FORMATS[msg.settings.format].label + ' 저장을 지원하지 않습니다';
      } else {
        code = 'ENCODE_FAILED';
        message = '변환에 실패했습니다: ' + message;
      }
    }
    post({ type: 'error', jobId: msg.jobId, code, message });
  }
};
