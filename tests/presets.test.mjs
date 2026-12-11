import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings, settingsKey } from '../js/state.js';
import {
  BUILTIN_PRESETS,
  applyPreset,
  presetValues,
  presetKey,
  matchPreset,
  describeValues,
  addUserPreset,
  renameUserPreset,
  deleteUserPreset,
  loadUserPresets,
  saveUserPresets,
  uniqueName,
  USER_KEY,
  MAX_USER,
} from '../js/presets.js';

const get = (id) => BUILTIN_PRESETS.find((p) => p.id === id);
const memStore = (init = {}) => {
  const m = { ...init };
  return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => (m[k] = String(v)), m };
};

test('기본 프리셋은 6개이고 값이 서로 다르다', () => {
  assert.equal(BUILTIN_PRESETS.length, 6);
  const keys = BUILTIN_PRESETS.map((p) => presetKey(applyPreset(defaultSettings(), p.values)));
  assert.equal(new Set(keys).size, 6);
});

test('프리셋 적용 값', () => {
  const sns = applyPreset(defaultSettings(), get('sns').values);
  assert.equal(sns.format, 'jpeg');
  assert.equal(sns.quality.jpeg, 82);
  assert.equal(sns.resize.maxWidth, 1080);
  assert.equal(sns.resize.maxHeight, null);
  const blog = applyPreset(defaultSettings(), get('blog').values);
  assert.equal(blog.mode, 'target');
  assert.equal(blog.targetKB, 950);
  assert.ok(950 * 1024 < 1000000);
  const p256 = applyPreset(defaultSettings(), get('png-256').values);
  assert.deepEqual([p256.format, p256.png.reduce, p256.png.colors, p256.png.dither], ['png', true, 256, false]);
});

test('다른 형식의 마지막 값은 유지한다', () => {
  const s = defaultSettings();
  s.quality.jpeg = 33;
  const next = applyPreset(s, get('thumb').values);
  assert.equal(next.quality.jpeg, 33);
  assert.equal(next.quality.webp, 75);
});

test('선택 상태는 값 비교로 정해진다(바꾸면 사용자 지정, 되돌리면 다시 선택)', () => {
  let s = applyPreset(defaultSettings(), get('web').values);
  assert.equal(matchPreset(s)?.id, 'web');
  s.quality.webp = 81;
  assert.equal(matchPreset(s), null);
  s.quality.webp = 80;
  assert.equal(matchPreset(s)?.id, 'web');
  // 쓰지 않는 값(max 모드의 percent)은 일치 판정에 영향 없음
  s.resize.percent = 40;
  assert.equal(matchPreset(s)?.id, 'web');
  // 다른 형식의 값도 영향 없음
  s.quality.jpeg = 10;
  assert.equal(matchPreset(s)?.id, 'web');
});

test('같은 값이 여럿이면 마지막 선택 우선', () => {
  const s = applyPreset(defaultSettings(), get('web').values);
  const users = addUserPreset([], '복제', presetValues(s), 1);
  assert.equal(matchPreset(s, users)?.id, 'web');
  assert.equal(matchPreset(s, users, users[0].id)?.id, users[0].id);
});

test('presetKey 는 settingsKey 와 쓰지 않는 리사이즈 값만 다르다', () => {
  const s = defaultSettings();
  assert.equal(settingsKey(s), presetKey(s));
  s.resize = { mode: 'percent', maxWidth: 100, maxHeight: 100, percent: 50 };
  const a = presetKey(s);
  s.resize.maxWidth = 5;
  assert.equal(presetKey(s), a);
});

test('요약 문구', () => {
  assert.equal(describeValues(get('sns').values), 'JPEG · 품질 82 · 가로 최대 1080px');
  assert.equal(describeValues(get('png-256').values), 'PNG · 256색');
  assert.equal(describeValues(get('blog').values), 'JPEG · 목표 950KB 이하 · 1920×1920px 이내');
});

test('사용자 프리셋: 저장·이름 중복·변경·삭제', () => {
  const s = applyPreset(defaultSettings(), get('thumb').values);
  let items = addUserPreset([], '  내 설정  ', presetValues(s), 1000);
  assert.equal(items[0].name, '내 설정');
  items = addUserPreset(items, '내 설정', presetValues(s), 2000);
  assert.equal(items[1].name, '내 설정 (2)');
  assert.equal(uniqueName('썸네일 400px', items), '썸네일 400px (2)'); // 기본 프리셋 이름과도 겹치지 않게
  items = renameUserPreset(items, items[1].id, '새 이름');
  assert.equal(items[1].name, '새 이름');
  items = renameUserPreset(items, items[1].id, '내 설정');
  assert.equal(items[1].name, '내 설정 (2)');
  items = deleteUserPreset(items, items[0].id);
  assert.equal(items.length, 1);
});

test('이름은 30자까지, 개수는 20개까지', () => {
  const v = presetValues(defaultSettings());
  let items = [];
  for (let i = 0; i < MAX_USER; i++) items = addUserPreset(items, 'x'.repeat(50) + i, v, i);
  assert.ok(items.every((p) => p.name.length <= 30));
  assert.equal(addUserPreset(items, 'more', v, 99999), null);
});

test('localStorage 직렬화: 왕복, 손상 항목 버림, 쓰기 실패', () => {
  const st = memStore();
  const s = applyPreset(defaultSettings(), get('blog').values);
  const items = addUserPreset([], '블로그용', presetValues(s), 5);
  assert.equal(saveUserPresets(items, st), true);
  const back = loadUserPresets(st);
  assert.deepEqual(back, items);
  assert.equal(presetKey(applyPreset(defaultSettings(), back[0].values)), presetKey(s));

  const bad = memStore({
    [USER_KEY]: JSON.stringify({ v: 1, items: [null, { id: 1 }, { id: 'a', name: '', values: {} }, { id: 'b', name: 'ok', values: { format: 'bogus', quality: 9999 } }] }),
  });
  const got = loadUserPresets(bad);
  assert.equal(got.length, 1);
  assert.equal(got[0].values.format, 'webp'); // 알 수 없는 형식은 기본값으로 정리
  assert.equal(loadUserPresets(memStore({ [USER_KEY]: '{oops' })).length, 0);
  assert.equal(loadUserPresets(memStore({ [USER_KEY]: JSON.stringify({ v: 2, items: [] }) })).length, 0);
  assert.equal(saveUserPresets(items, { setItem() { throw new Error('quota'); } }), false);
});
