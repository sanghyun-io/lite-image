// 형식 메타 + 코덱 lazy 로더. vendor 는 동적 import 로만 불러온다(첫 화면에 wasm 을 받지 않기 위해).

export const FORMATS = {
  jpeg: { label: 'JPEG', mime: 'image/jpeg', ext: 'jpg', defaultQuality: 75, maxQuality: 95, hasQuality: true },
  webp: { label: 'WebP', mime: 'image/webp', ext: 'webp', defaultQuality: 75, maxQuality: 95, hasQuality: true },
  avif: { label: 'AVIF', mime: 'image/avif', ext: 'avif', defaultQuality: 50, maxQuality: 90, hasQuality: true },
  png: { label: 'PNG', mime: 'image/png', ext: 'png', defaultQuality: 100, maxQuality: 100, hasQuality: false, hasTarget: true },
};

export class CodedError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const cache = new Map();
function lazy(key, loader) {
  if (!cache.has(key)) {
    const p = loader().catch((err) => {
      cache.delete(key); // 실패는 캐시하지 않는다
      throw err;
    });
    cache.set(key, p);
  }
  return cache.get(key);
}

// 인코더: (imageData, params) => ArrayBuffer
export function loadEncoder(format) {
  return lazy('enc:' + format, async () => {
    try {
      switch (format) {
        case 'jpeg': {
          const m = await import('../vendor/jsquash/jpeg/encode.js');
          return (img, p) => m.default(img, { quality: p.quality, progressive: p.progressive });
        }
        case 'webp': {
          const m = await import('../vendor/jsquash/webp/encode.js');
          return (img, p) => m.default(img, { quality: p.quality, method: p.effort });
        }
        case 'avif': {
          const m = await import('../vendor/jsquash/avif/encode.js');
          return (img, p) => m.default(img, { quality: p.quality, speed: 10 - p.effort });
        }
        case 'png': {
          const m = await import('../vendor/jsquash/oxipng/optimise.js');
          await m.init();
          return (img, p) => m.default(img, { level: p.effort, interlace: false, optimiseAlpha: false });
        }
        default:
          throw new Error('unknown format ' + format);
      }
    } catch (err) {
      throw new CodedError('CODEC_LOAD_FAILED', '코덱을 불러오지 못했습니다: ' + (err && err.message));
    }
  });
}

// 디코더: (ArrayBuffer) => ImageData. 브라우저가 못 읽을 때만 쓴다.
export function loadDecoder(kind) {
  return lazy('dec:' + kind, async () => {
    const path = { avif: 'avif', webp: 'webp', jpeg: 'jpeg' }[kind];
    if (!path) return null;
    const m = await import(`../vendor/jsquash/${path}/decode.js`);
    return (buf) => m.default(buf);
  });
}

export function loadResizer() {
  return lazy('resize', async () => {
    const m = await import('../vendor/jsquash/resize/index.js');
    return (img, width, height) =>
      m.default(img, { width, height, method: 'lanczos3', fitMethod: 'stretch', premultiply: true, linearRGB: true });
  });
}
