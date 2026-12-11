import test from 'node:test';
import assert from 'node:assert/strict';
import { createHistory } from '../js/edit-history.js';

test('undo/redo/중복/꼬리/한도', () => {
  const h = createHistory({ v: 0 }, 5);
  assert.equal(h.push({ v: 0 }), false);
  h.push({ v: 1 }); h.push({ v: 2 }); h.push({ v: 3 });
  assert.deepEqual(h.undo(), { v: 2 });
  assert.deepEqual(h.undo(), { v: 1 });
  assert.deepEqual(h.undo(), { v: 0 });
  assert.equal(h.canUndo, false);
  assert.deepEqual(h.redo(), { v: 1 });
  h.push({ v: 9 });
  assert.equal(h.canRedo, false);
  for (let i = 10; i < 30; i++) h.push({ v: i });
  assert.equal(h.size, 5);
  assert.deepEqual(h.current, { v: 29 });
});
