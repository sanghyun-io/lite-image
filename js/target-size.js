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
