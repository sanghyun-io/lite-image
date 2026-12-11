import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings, settingsKey, normalizedSettings, sanitizeSettings } from '../js/state.js';

const RESIZE = '"resize":{"mode":"none","maxWidth":null,"maxHeight":null,"percent":100}';
// 1·2단계에서 만든 settingsKey() 값(바이트까지 같아야 한다)
const GOLDEN = {
  jpeg: `{"format":"jpeg","mode":"quality","quality":75,"targetKB":0,${RESIZE},"effort":0,"progressive":true,"background":"#ffffff"}`,
  webp: `{"format":"webp","mode":"quality","quality":75,"targetKB":0,${RESIZE},"effort":4,"progressive":true,"background":""}`,
  avif: `{"format":"avif","mode":"quality","quality":50,"targetKB":0,${RESIZE},"effort":4,"progressive":true,"background":""}`,
  png: `{"format":"png","mode":"quality","quality":100,"targetKB":0,${RESIZE},"effort":2,"progressive":true,"background":""}`,
};

function withFormat(f, patch) {
  const s = defaultSettings();
  s.format = f;
  Object.assign(s, patch);
  return s;
}

test('JPEG·WebP·AVIF·PNG 무손실의 settingsKey 는 1·2단계와 같다', () => {
  for (const f of Object.keys(GOLDEN)) assert.equal(settingsKey(withFormat(f)), GOLDEN[f], f);
});

test('다른 형식에서는 palette·png 설정이 키에 영향을 주지 않는다', () => {
  const s = withFormat('webp');
  s.png = { reduce: true, colors: 16, dither: false, ditherStrength: 0 };
  assert.equal(settingsKey(s), GOLDEN.webp);
  const j = withFormat('jpeg');
  j.png.reduce = true;
  assert.equal(settingsKey(j), GOLDEN.jpeg);
});

test('PNG 무손실에서는 reduce=false 면 palette 없음, png 값이 바뀌어도 키 같음', () => {
  const s = withFormat('png');
  s.png.colors = 32;
  s.png.dither = false;
  assert.equal(settingsKey(s), GOLDEN.png);
  assert.equal('palette' in normalizedSettings(s), false);
});

test('PNG 색 수 줄이기·목표 용량만 palette 를 포함한다', () => {
  const s = withFormat('png');
  s.png.reduce = true;
  s.png.colors = 64;
  s.png.ditherStrength = 50;
  const k = settingsKey(s);
  assert.ok(k.includes('"palette":{"colors":64,"dither":0.5}'), k);
  s.png.dither = false;
  assert.ok(settingsKey(s).includes('"palette":{"colors":64,"dither":0}'));
  const t = withFormat('png', { mode: 'target' });
  const kt = settingsKey(t);
  assert.ok(kt.includes('"palette":{"colors":0,"dither":1}'), kt);
  assert.ok(kt.includes('"mode":"target"'));
  assert.ok(kt.includes('"quality":0'));
});

test('sanitizeSettings: png 범위 정리, 옛 저장값(PNG+target)은 quality 로', () => {
  const s = sanitizeSettings({ format: 'webp', png: { reduce: 'x', colors: 9999, dither: 0, ditherStrength: -5 } });
  assert.deepEqual(s.png, { reduce: false, colors: 256, dither: true, ditherStrength: 0 });
  assert.equal(sanitizeSettings({ png: { colors: 1 } }).png.colors, 2);
  assert.equal(sanitizeSettings({ format: 'png', mode: 'target' }).mode, 'quality');
  assert.equal(sanitizeSettings({ format: 'png', mode: 'target', png: { reduce: false } }).mode, 'target');
  assert.equal(sanitizeSettings({ format: 'webp', mode: 'target' }).mode, 'target');
});
