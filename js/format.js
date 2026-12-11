// 표시용 문자열과 파일명 처리.

export function formatBytes(n) {
  if (!Number.isFinite(n)) return '-';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
  return (n / 1048576).toFixed(2) + ' MB';
}

// 감소율: 줄면 "−68%", 늘면 "+12%".
export function formatDelta(src, out) {
  if (!src) return '';
  const pct = Math.round(((out - src) / src) * 100);
  if (pct === 0) return '0%';
  return (pct < 0 ? '−' : '+') + Math.abs(pct) + '%';
}

export function stripExt(name) {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(0, i) : name;
}

export function withExt(name, ext) {
  return stripExt(name) + '.' + ext;
}

// 이미 쓴 이름이면 "name (2).ext" 식으로 번호를 붙인다. used 는 소문자 Set.
export function uniqueName(name, used) {
  let candidate = name;
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let n = 2;
  while (used.has(candidate.toLowerCase())) candidate = `${base} (${n++})${ext}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

export function timestamp(d = new Date()) {
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
