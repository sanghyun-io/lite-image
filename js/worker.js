// 모듈 Worker: 디코드 -> 리사이즈 -> 알파 합성 -> 인코드(-> 목표 용량 탐색).
// 메인 -> Worker: { type:'job', jobId, source, settings, forceCanvas } | { type:'warmup', format }
// Worker -> 메인: progress / decoded / done / error  (모두 jobId 포함)
import { FORMATS, CodedError, loadEncoder, loadDecoder, loadResizer } from './codecs.js';
import { calcSize } from './resize-calc.js';
import { searchQuality } from './target-size.js';
import { canvasEncode } from './fallback.js';

function post(msg, transfer) {
  self.postMessage(msg, transfer || []);
}

function sniffKind(file) {
  const t = (file.type || '').toLowerCase();
  if (t.includes('avif')) return 'avif';
  if (t.includes('webp')) return 'webp';
  if (t.includes('jpeg') || t.includes('jpg')) return 'jpeg';
  const n = (file.name || '').toLowerCase();
  if (n.endsWith('.avif')) return 'avif';
  if (n.endsWith('.webp')) return 'webp';
  if (/\.jpe?g$/.test(n)) return 'jpeg';
  return null;
}

async function decode(file) {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') {
    throw new CodedError('NO_OFFSCREEN', '이 브라우저는 백그라운드 이미지 처리를 지원하지 않습니다');
  }
  try {
    const bmp = await createImageBitmap(file, {
      imageOrientation: 'from-image',
      premultiplyAlpha: 'none',
      colorSpaceConversion: 'default',
    });
    try {
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0);
      return ctx.getImageData(0, 0, bmp.width, bmp.height);
    } finally {
      bmp.close();
    }
  } catch (err) {
    if (err instanceof RangeError) throw err;
    const kind = sniffKind(file);
    if (kind) {
      try {
        const dec = await loadDecoder(kind);
        if (dec) return await dec(await file.arrayBuffer());
      } catch (_) {
        /* 아래 오류로 처리 */
      }
    }
    throw new CodedError('DECODE_FAILED', '이 브라우저에서 읽을 수 없는 형식입니다');
  }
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

  const size = calcSize(img.width, img.height, s.resize);
  if (size.scale < 1) {
    stage('resize');
    img = await resizeImage(img, size.width, size.height);
  }
  if (s.format === 'jpeg') flatten(img, s.background);

  stage('encode');
  const useCanvas = !!forceCanvas;
  let rawEncode;
  if (useCanvas) {
    if (s.format === 'avif') {
      throw new CodedError('CODEC_LOAD_FAILED', 'AVIF 인코더를 불러오지 못했습니다. WebP를 쓰세요');
    }
    rawEncode = (q) => canvasEncode(img, fmt.mime, q);
  } else {
    const enc = await loadEncoder(s.format); // CODEC_LOAD_FAILED 가능
    const params = { progressive: s.progressive, effort: s.effort };
    rawEncode = async (q) => {
      try {
        const buf = await enc(img, { ...params, quality: q });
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
  if (s.mode === 'target' && fmt.hasQuality) {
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
    },
    [result.buffer],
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
    if (!code || !['DECODE_FAILED', 'CODEC_LOAD_FAILED', 'NO_OFFSCREEN'].includes(code)) {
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
