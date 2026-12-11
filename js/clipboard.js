// 결과 이미지를 클립보드로 복사한다(SPEC 16.3). UI 모듈이므로 vendor 를 import 하지 않는다.
// 핵심 제약: Safari 는 클릭/키 처리기 안에서 write() 를 동기적으로 불러야 한다(앞에 await 금지).
// 그래서 ClipboardItem 값에 Promise<Blob> 을 넘기고 write() 를 곧바로 호출한다.

// 복사 중인 항목 id(UI 가 aria-busy 표시에 쓴다)
export const copying = new Set();

export class CopyError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // 'UNSUPPORTED' | 'CONVERT_FAILED'
  }
}

export function canCopyImage() {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext === true &&
    !!(navigator.clipboard && navigator.clipboard.write) &&
    typeof ClipboardItem === 'function'
  );
}

// 사양상 반드시 쓸 수 있는 이미지 형식은 image/png 뿐이다. 나머지는 supports() 가 참일 때만 원 형식.
export function clipboardTypeFor(mime) {
  if (mime === 'image/png') return mime;
  try {
    if (typeof ClipboardItem.supports === 'function' && ClipboardItem.supports(mime) === true) return mime;
  } catch (_) {
    /* PNG 로 대체 */
  }
  return 'image/png';
}

// 브라우저가 읽을 수 있는 형식의 Blob 을 PNG 로 바꾼다(vendor 디코더 없이 createImageBitmap 사용).
export async function toPng(blob) {
  let bmp;
  try {
    bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  } catch (_) {
    try {
      bmp = await createImageBitmap(blob);
    } catch (err) {
      throw new CopyError('CONVERT_FAILED', 'decode failed');
    }
  }
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      c.getContext('2d').drawImage(bmp, 0, 0);
      return await c.convertToBlob({ type: 'image/png' });
    }
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    const out = await new Promise((res) => c.toBlob(res, 'image/png'));
    if (!out) throw new Error('toBlob null');
    return out;
  } catch (err) {
    if (err instanceof CopyError) throw err;
    throw new CopyError('CONVERT_FAILED', (err && err.message) || 'convert failed');
  } finally {
    if (bmp && bmp.close) bmp.close();
  }
}

// result: { blob, mime }. 반드시 클릭/키 이벤트 처리기 안에서, 앞에 await 없이 호출한다.
// 성공하면 { converted, type } 로 끝나는 Promise.
export function copyResult(result) {
  if (!canCopyImage()) return Promise.reject(new CopyError('UNSUPPORTED', 'clipboard unsupported'));
  const type = clipboardTypeFor(result.mime);
  const converted = type !== result.mime;
  const blobP = converted ? toPng(result.blob) : Promise.resolve(result.blob);
  const done = () => ({ converted, type });
  let item;
  try {
    item = new ClipboardItem({ [type]: blobP });
  } catch (_) {
    // 값에 Promise 를 못 받는 오래된 브라우저: Blob 을 먼저 만든 뒤 write (Chrome·Firefox 는 활성화가 잠시 유지됨)
    return blobP.then((blob) => navigator.clipboard.write([new ClipboardItem({ [type]: blob })])).then(done);
  }
  return navigator.clipboard.write([item]).then(done);
}
