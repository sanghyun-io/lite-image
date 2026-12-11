// 목표 용량에 맞는 가장 높은 품질을 이분 탐색한다(순수 로직).
// encode(quality) => ArrayBuffer (Promise 가능). 최대 시도 횟수: 처음 hi 1회 + 탐색 7회.

export async function searchQuality({ encode, targetBytes, hi = 95, lo = 1, maxSteps = 7, onAttempt }) {
  let attempt = 0;
  const run = async (q) => {
    attempt++;
    if (onAttempt) onAttempt(attempt, q);
    const buffer = await encode(q);
    return { quality: q, buffer, size: buffer.byteLength };
  };

  const top = await run(hi);
  if (top.size <= targetBytes) return { ...top, note: null };

  let smallest = top;
  let best = null;
  let left = lo;
  let right = hi - 1;
  for (let i = 0; i < maxSteps && left <= right; i++) {
    const mid = Math.floor((left + right) / 2);
    const r = await run(mid);
    if (r.size < smallest.size) smallest = r;
    if (r.size <= targetBytes) {
      if (!best || r.quality > best.quality) best = r;
      left = mid + 1;
    } else {
      right = mid - 1;
    }
  }
  if (best) return { ...best, note: null };
  return { ...smallest, note: 'TARGET_UNREACHABLE' };
}

// PNG 목표 용량: 색 수 후보 위에서 이분 탐색한다(SPEC 16.2.5). 크기는 색이 많을수록 크다고 본다.
// encode(colors) => ArrayBuffer (Promise 가능). 최대 시도 5회(첫 256 + 이분 탐색 4회).
export const COLOR_CANDIDATES = [256, 192, 128, 96, 64, 48, 32, 24, 16, 12, 8, 4, 2];

export async function searchColors({ encode, targetBytes, candidates = COLOR_CANDIDATES, maxAttempts = 5, onAttempt }) {
  let attempt = 0;
  const run = async (colors) => {
    attempt++;
    if (onAttempt) onAttempt(attempt, colors);
    const buffer = await encode(colors);
    return { colors, buffer, size: buffer.byteLength };
  };

  const top = await run(candidates[0]);
  if (top.size <= targetBytes) return { ...top, note: null };

  let smallest = top;
  let best = null;
  let l = 1;
  let r = candidates.length - 1;
  while (l <= r && attempt < maxAttempts) {
    const mid = (l + r) >> 1;
    const res = await run(candidates[mid]);
    if (res.size < smallest.size) smallest = res;
    if (res.size <= targetBytes) {
      best = res;
      r = mid - 1;
    } else {
      l = mid + 1;
    }
  }
  if (best) return { ...best, note: null };
  return { ...smallest, note: 'TARGET_UNREACHABLE' };
}
