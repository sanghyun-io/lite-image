// 출력 크기 계산(순수 함수). 확대하지 않는다.

export function calcSize(width, height, resize) {
  let scale = 1;
  if (resize && resize.mode === 'max') {
    const mw = resize.maxWidth > 0 ? resize.maxWidth : Infinity;
    const mh = resize.maxHeight > 0 ? resize.maxHeight : Infinity;
    scale = Math.min(1, mw / width, mh / height);
  } else if (resize && resize.mode === 'percent') {
    scale = Math.min(1, Math.max(1, Math.min(100, resize.percent || 100)) / 100);
  }
  if (scale >= 1) return { width, height, scale: 1 };
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  };
}
