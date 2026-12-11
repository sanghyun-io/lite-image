// 디코드(EXIF 방향 반영). 변환 Worker 와 미리보기 Worker 가 같이 쓴다.
import { CodedError, loadDecoder } from './codecs.js';

export function sniffKind(file) {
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

export async function decode(file) {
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
