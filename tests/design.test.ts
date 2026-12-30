import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyLevel, freeGameFile, levelUsed, levelsToSave, parseGame, serializeGame } from '../src/colosseum/data.ts';
import type { Level } from '../src/colosseum/data.ts';
import { arrowFromMove, moveFromArrow, snapArrow } from '../src/colosseum/radar.ts';
import { onePlayerBlocks } from '../src/colosseum/robot.ts';

function level(time: number, targets: [number, number, number], moves: number[]): Level {
  const m = new Array(48).fill(0);
  moves.forEach((v, i) => (m[i] = v));
  return { time, power: 4, targets, points: [5, 5, 5], moves: m };
}

test('U????.DAT writer round-trips through parseGame (FUN_0043bca0)', () => {
  const levels = [level(25, [1, 2, 3], [4, 7, 12, 3, 0, 0, 9, 2]), level(40, [0, 0, 1], [0, 13])];
  const buf = serializeGame('MY GAME', levels);
  assert.equal(buf.byteLength, 0x48 + 2 * 0x124);
  const dv = new DataView(buf);
  assert.equal(dv.getInt32(0, true), 0x48);
  assert.equal(dv.getInt32(0x44, true), 2);
  assert.equal(dv.getInt32(0x48, true), 0x124);
  assert.equal(new Uint8Array(buf)[0x48 + 0xe4], 0x2a); // note: '*' x 63
  assert.equal(new Uint8Array(buf)[0x48 + 0xe4 + 63], 0);
  const g = parseGame(buf);
  assert.equal(g.name, 'MY GAME');
  assert.deepEqual(g.levels, levels);
});

test('the editor always writes power 4 and 5 points per hit', () => {
  const l = { ...level(30, [1, 1, 1], []), power: 7, points: [1, 2, 3] as [number, number, number] };
  const g = parseGame(serializeGame('X', [l]));
  assert.equal(g.levels[0].power, 4);
  assert.deepEqual(g.levels[0].points, [5, 5, 5]);
});

test('only the run of used levels from level 1 is saved (FUN_0043b580)', () => {
  assert.equal(levelUsed(emptyLevel()), false);
  assert.equal(levelUsed({ ...emptyLevel(), time: 10 }), true);
  const ls = [level(20, [1, 0, 0], []), emptyLevel(), level(30, [2, 2, 2], [])];
  assert.equal(levelsToSave(ls).length, 1);
  assert.equal(levelsToSave([emptyLevel()]).length, 0);
});

test('new games take the lowest free U%04d.DAT (FUN_0043e670)', () => {
  assert.equal(freeGameFile([]), 'u0001.dat');
  assert.equal(freeGameFile(['U0001.DAT', 'u0002.dat', 'u0004.dat']), 'u0003.dat');
  assert.equal(freeGameFile(Array.from({ length: 20 }, (_, i) => `u${String(i + 1).padStart(4, '0')}.dat`)), null);
});

test('radar: a move shown as an arrow reads back with the same turn (FUN_00440440 / FUN_00440630)', () => {
  for (const turn of [0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15]) {
    for (let drive = 1; drive <= 7; drive++) {
      const [t, d] = moveFromArrow(arrowFromMove(turn, drive));
      assert.equal(t, turn, `turn ${turn} drive ${drive}`);
      // Arrow tips are truncated to whole pixels, so diagonals can lose one drive step, as in the exe.
      assert.ok(d === drive || d === drive - 1, `turn ${turn} drive ${drive} -> ${d}`);
    }
  }
  assert.deepEqual(moveFromArrow(arrowFromMove(4, 5)), [4, 5]); // 90 deg: exact
  assert.deepEqual(moveFromArrow(arrowFromMove(1, 3)), [1, 2]); // 22.5 deg: one step short
  // Straight back is turn 0 with the drive's reverse bit.
  assert.deepEqual(moveFromArrow(arrowFromMove(0, 8 + 4)), [0, 12]);
});

test('radar: dropping an arrow snaps it to 22.5 deg and caps it at 36 px', () => {
  const a = snapArrow(3, -30); // nearly straight ahead
  assert.equal(a.h, 15);
  assert.deepEqual(moveFromArrow(a), [0, 6]);
  const right = snapArrow(60, 0); // far to the right: 90 deg, clamped
  assert.equal(right.h, 11);
  assert.deepEqual(moveFromArrow(right), [4, 7]);
  const left = snapArrow(-20, 0); // 270 deg: turn 4 the other way
  assert.deepEqual(moveFromArrow(left), [12, 4]);
});

test('design test run: no bump detector (FUN_004399b0)', () => {
  const w = { yellow: 0, black: 2, centre: 1, arms: -1 };
  const blocks = onePlayerBlocks(w, false);
  assert.deepEqual(blocks.map((b) => [b.sub, b.n]), [[false, 0], [false, 1], [false, 2], [true, 0]]);
  assert.ok(!blocks[1].code.includes(0x17)); // task 1 has no GoSub
});

test('zone Run sends one pass of the route with empty choices filled (FUN_00440890)', async () => {
  const { zoneRouteBlocks } = await import('../src/colosseum/robot.ts');
  const { Cmds } = await import('../src/brick/protocol.ts');
  // Radar 1: A = turn 1 drive 3, B empty (copies A). Radar 2: A empty, B = turn 9 drive 2. Radar 3 empty.
  const blocks = zoneRouteBlocks([1, 3, 0, 0, 0, 0, 9, 2, 0, 0, 0, 0]);
  assert.deepEqual(blocks.map((b) => [b.sub, b.n]), [[false, 0], [true, 0]]);
  const has = (code: number[], bytes: number[]) => code.some((_, i) => bytes.every((b, k) => code[i + k] === b));
  const t0 = blocks[0].code;
  assert.ok(has(t0, Cmds.setVar(30, 2, 0x190).payload)); // turns A: 1, 9, 0
  assert.ok(has(t0, Cmds.setVar(29, 2, 0x320).payload)); // drives A: 3, 2, 0
  // Choice B came out the same after the fill, so A and B load identical values.
  const count = (bytes: number[]) => t0.filter((_, i) => bytes.every((b, k) => t0[i + k] === b)).length;
  assert.equal(count(Cmds.setVar(30, 2, 0x190).payload), 2);
  assert.equal(count(Cmds.setVar(29, 2, 0x320).payload), 2);
  assert.ok(has(t0, Cmds.off('012').payload));
  assert.ok(!has(t0, Cmds.startTask(0).payload));
});
