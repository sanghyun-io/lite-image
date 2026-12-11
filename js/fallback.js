// 코덱을 못 불러왔을 때 쓰는 브라우저 기본 인코더(Canvas). JPEG·WebP·PNG 만 가능.

export async function canvasEncode(imageData, mime, quality) {
  let blob;
  if (typeof OffscreenCanvas !== 'undefined') {
    const c = new OffscreenCanvas(imageData.width, imageData.height);
    c.getContext('2d').putImageData(imageData, 0, 0);
    blob = await c.convertToBlob({ type: mime, quality: quality / 100 });
  } else if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = imageData.width;
    c.height = imageData.height;
    c.getContext('2d').putImageData(imageData, 0, 0);
    blob = await new Promise((res) => c.toBlob(res, mime, quality / 100));
  } else {
    const err = new Error('NO_OFFSCREEN');
    err.code = 'NO_OFFSCREEN';
    throw err;
  }
  if (!blob || blob.type !== mime) {
    const err = new Error('unsupported');
    err.code = 'CANVAS_UNSUPPORTED';
    throw err;
  }
  return blob.arrayBuffer();
}
