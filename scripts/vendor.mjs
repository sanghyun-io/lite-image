// 개발용: npm 패키지(jSquash 등)에서 필요한 파일만 vendor/ 로 복사한다.
// 사용: npm install && node scripts/vendor.mjs [node_modules 경로]
// 결과(vendor/)는 저장소에 커밋한다. 사이트 배포에는 빌드가 없다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nm = path.resolve(process.argv[2] || path.join(root, 'node_modules'));
const out = path.join(root, 'vendor');

const FILES = {
  jpeg: [
    'index.js', 'encode.js', 'decode.js', 'meta.js', 'utils.js', 'codec/pre.js',
    'codec/enc/mozjpeg_enc.js', 'codec/enc/mozjpeg_enc.wasm',
    'codec/dec/mozjpeg_dec.js', 'codec/dec/mozjpeg_dec.wasm',
  ],
  webp: [
    'index.js', 'encode.js', 'decode.js', 'meta.js', 'utils.js', 'codec/pre.js',
    'codec/enc/webp_enc.js', 'codec/enc/webp_enc.wasm',
    'codec/enc/webp_enc_simd.js', 'codec/enc/webp_enc_simd.wasm',
    'codec/dec/webp_dec.js', 'codec/dec/webp_dec.wasm',
  ],
  avif: [
    'index.js', 'encode.js', 'decode.js', 'meta.js', 'utils.js', 'codec/pre.js',
    'codec/enc/avif_enc.js', 'codec/enc/avif_enc.wasm',
    'codec/dec/avif_dec.js', 'codec/dec/avif_dec.wasm',
  ],
  oxipng: [
    'index.js', 'optimise.js', 'meta.js', 'codec/pre.js',
    'codec/pkg/squoosh_oxipng.js', 'codec/pkg/squoosh_oxipng_bg.wasm',
  ],
  resize: [
    'index.js', 'meta.js', 'util.js',
    'lib/resize/pkg/squoosh_resize.js', 'lib/resize/pkg/squoosh_resize_bg.wasm',
    'lib/hqx/pkg/squooshhqx.js', 'lib/hqx/pkg/squooshhqx_bg.wasm',
    'lib/magic-kernel/pkg/jsquash_magic_kernel.js', 'lib/magic-kernel/pkg/jsquash_magic_kernel_bg.wasm',
  ],
};
const LICENSES = {
  jpeg: ['LICENSE', 'codec/LICENSE.codec.md'],
  webp: ['LICENSE', 'codec/LICENSE.codec.md'],
  avif: ['LICENSE'],
  oxipng: ['LICENSE', 'codec/LICENSE.codec.md'],
  resize: ['LICENSE', 'lib/resize/LICENSE.codec.md', 'lib/hqx/LICENSE.codec.md', 'lib/magic-kernel/LICENSE.codec.md'],
};
const BARE_FIX = ['avif/encode.js', 'webp/encode.js', 'oxipng/optimise.js'];
// GitHub Pages 에서는 COOP/COEP 를 설정할 수 없으므로 멀티스레드 경로를 끈다.
const NO_THREADS = ['avif/encode.js', 'oxipng/optimise.js'];

function fail(msg) { console.error('FAIL: ' + msg); process.exit(1); }
function rmrf(p) { fs.rmSync(p, { recursive: true, force: true }); }
function copy(src, dst) {
  if (!fs.existsSync(src)) fail('missing ' + src + ' (패키지 버전이 바뀌었는지 확인)');
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

rmrf(path.join(out, 'jsquash'));
rmrf(path.join(out, 'wasm-feature-detect'));
rmrf(path.join(out, 'LICENSES'));

for (const [pkg, files] of Object.entries(FILES)) {
  for (const f of files) copy(path.join(nm, '@jsquash', pkg, f), path.join(out, 'jsquash', pkg, f));
  for (const f of LICENSES[pkg]) {
    copy(path.join(nm, '@jsquash', pkg, f), path.join(out, 'LICENSES', `jsquash-${pkg}-${path.basename(f)}`));
  }
}
copy(path.join(nm, 'wasm-feature-detect/dist/esm/index.js'), path.join(out, 'wasm-feature-detect/index.js'));
copy(path.join(nm, 'wasm-feature-detect/LICENSE'), path.join(out, 'LICENSES/wasm-feature-detect-LICENSE'));

// bare import 치환
for (const rel of BARE_FIX) {
  const p = path.join(out, 'jsquash', rel);
  let s = fs.readFileSync(p, 'utf8');
  const re = /from\s+(['"])wasm-feature-detect\1/;
  if (!re.test(s)) fail('bare import not found in ' + rel);
  s = s.replace(re, "from '../../wasm-feature-detect/index.js'");
  if (NO_THREADS.includes(rel)) {
    const before = s;
    s = s.replace(/\(await threads\(\)\)/g, '(false /* threads disabled: no COOP/COEP on GitHub Pages */)');
    if (s === before) fail('threads() call not found in ' + rel);
  }
  fs.writeFileSync(p, s);
}

// 모든 JS 의 import 검사
function walk(d) {
  return fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
}
const importRe = /(?:from\s+|import\s*\(\s*|import\s+)(['"])([^'"]+)\1/g;
for (const f of walk(out).filter(f => f.endsWith('.js'))) {
  const s = fs.readFileSync(f, 'utf8');
  for (const m of s.matchAll(importRe)) {
    const spec = m[2];
    if (/^(https?:|data:|node:)/.test(spec)) continue;
    if (!spec.startsWith('.')) fail(`bare import '${spec}' in ${path.relative(root, f)}`);
    const target = path.resolve(path.dirname(f), spec);
    // 멀티스레드 분기는 위에서 꺼 두었으므로 제외한 파일 참조는 허용한다.
    if (/avif_enc_mt|pkg-parallel/.test(spec)) continue;
    if (!fs.existsSync(target)) fail(`unresolved import '${spec}' in ${path.relative(root, f)}`);
  }
}

let total = 0;
for (const f of walk(out)) {
  const size = fs.statSync(f).size;
  total += size;
  console.log(String(size).padStart(9), path.relative(root, f).replaceAll('\\', '/'));
}
console.log('total', (total / 1048576).toFixed(2), 'MB');
