import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { ANIMS, CursorManager, FRAME_MS } from '../src/engine/cursor.ts';

test('cursor animations match the exe table at 0x49d500', { skip: !existsSync('tests/local/cursor_anims.txt') }, () => {
  const lines = readFileSync('tests/local/cursor_anims.txt', 'utf8').trim().split(/\r?\n/);
  assert.equal(ANIMS.length, lines.length);
  lines.forEach((l, i) => {
    const cells = [...l.matchAll(/\((\d+), (\d+)\)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    assert.deepEqual(ANIMS[i], cells, `animation ${i}`);
  });
});

test('cursor: pointer -> hotspot ripple loops, gesture goes through the open-hand transition', () => {
  const c = new CursorManager();
  c.set(1);
  c.request(2);
  assert.equal(c.cur, 2);
  c.tick(FRAME_MS * ANIMS[2].length);
  assert.equal(c.cur, 2); // loops while still asked for
  c.request(1);
  c.tick(FRAME_MS * ANIMS[2].length);
  assert.equal(c.cur, 1);
  c.request(4);
  assert.equal(c.cur, 0x12); // open the hand first
  c.tick(FRAME_MS * ANIMS[0x12].length);
  assert.equal(c.cur, 4);
  c.request(0);
  c.tick(FRAME_MS * 40);
  // 4 -> 0x15 (close the hand) -> pointer -> hidden, the target staying 0 throughout.
  assert.equal(c.visible, false);
});
