import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGame, parseHigh, highRank, highInsert } from '../src/colosseum/data.ts';
import type { Level } from '../src/colosseum/data.ts';
import {
  Driver,
  decodeHits,
  downloadPlan,
  levelCmds,
  levelVars,
  onePlayerBlocks,
  startOnePlayer,
  twoPlayerBlocks,
} from '../src/colosseum/robot.ts';

const WIRING = { yellow: 0, black: 2, centre: 1, arms: -1 };

/** A game file laid out like Coloseum\Game\L0001.DAT. */
function gameFile(name: string, levels: number[][]): ArrayBuffer {
  const buf = new ArrayBuffer(0x48 + levels.length * 0x124);
  const dv = new DataView(buf);
  dv.setInt32(0, 0x48, true);
  [...name].forEach((c, i) => dv.setUint8(4 + i, c.charCodeAt(0)));
  dv.setInt32(0x44, levels.length, true);
  levels.forEach((ints, l) => {
    const off = 0x48 + l * 0x124;
    dv.setInt32(off, 0x124, true);
    ints.forEach((v, i) => dv.setInt32(off + 4 + 4 * i, v, true));
  });
  return buf;
}

// Level 1 of the LEGO game: 25 s, power 4, hits 1/1/2, 5 points each, then the first route.
const LEVEL1 = [25, 4, 1, 1, 2, 5, 5, 5, 4, 7, 4, 7, 12, 7, 12, 7, 0, 0, 0, 0];

test('game file: header, level records and moves', () => {
  const g = parseGame(gameFile('LEGO GAME', [LEVEL1, [30, 4, 3, 3, 4]]));
  assert.equal(g.name, 'LEGO GAME');
  assert.equal(g.levels.length, 2);
  const l = g.levels[0];
  assert.equal(l.time, 25);
  assert.equal(l.power, 4);
  assert.deepEqual(l.targets, [1, 1, 2]);
  assert.deepEqual(l.points, [5, 5, 5]);
  assert.deepEqual(l.moves.slice(0, 8), [4, 7, 4, 7, 12, 7, 12, 7]);
  assert.equal(g.levels[1].time, 30);
});

test('level variables pack (turn, drive) nibbles per route (FUN_0044b8c0)', () => {
  const l = parseGame(gameFile('X', [LEVEL1])).levels[0];
  const vars = Object.fromEntries(levelVars(l));
  assert.equal(vars[5], 0x4c0); // turns, choice A
  assert.equal(vars[6], 0x4c0); // turns, choice B
  assert.equal(vars[7], 0x770); // drives, choice A
  assert.equal(vars[8], 0x770);
  // An empty choice copies the other one.
  const moves = new Array(48).fill(0);
  moves.splice(0, 4, 0, 0, 3, 5);
  const v2 = Object.fromEntries(levelVars({ ...l, moves } as Level));
  assert.equal(v2[5], 0x300);
  assert.equal(v2[7], 0x500);
  const cmds = levelCmds(l);
  assert.equal(cmds.length, 16 + 4 + 2);
  assert.deepEqual(cmds[0].payload, [0x14, 5, 2, 0xc0, 0x04]);
  assert.deepEqual(cmds[cmds.length - 1].payload, [0x13, 0x03, 2, 4]); // SetPower("01", const, 4)
});

test('one-player programs: arm swing, route loop and download order', () => {
  const blocks = onePlayerBlocks(WIRING);
  assert.deepEqual(
    blocks.map((b) => [b.sub, b.n]),
    [[false, 0], [false, 1], [false, 2], [true, 1], [true, 0]],
  );
  // Task 2: On("2"), Wait(const, 20), Off("2").
  assert.deepEqual(blocks[2].code, [0x21, 0x84, 0x43, 2, 20, 0, 0x21, 0x44]);
  // Task 0 opens with SetVar(27, const, 0x100) inside an endless loop.
  assert.deepEqual(blocks[0].code.slice(0, 5), [0x14, 27, 2, 0x00, 0x01]);
  // Task 1 watches sensor 0 (yellow) first: If(sensor 0 == 1).
  assert.deepEqual(blocks[1].code.slice(0, 6), [0x95, (2 << 6) | 2, 9, 1, 0, 0]);
  // Sub 0 ends with the empty While(tacho 0 < var 30) jumping back to its own test.
  const s0 = blocks[4].code;
  assert.equal(s0[s0.length - 3], 0x72);
  const plan = downloadPlan(blocks);
  assert.deepEqual(plan.slice(0, 3).map((c) => c.payload[0]), [0x50, 0x40, 0x70]);
  const heads = plan.filter((c) => c.payload[0] === 0x25 || c.payload[0] === 0x35).map((c) => [c.payload[0], c.payload[2]]);
  assert.deepEqual(heads, [[0x25, 0], [0x25, 1], [0x25, 2], [0x35, 1], [0x35, 0]]);
});

test('two-player programs and match start', () => {
  const [t0, t1] = twoPlayerBlocks(WIRING);
  assert.equal(t0.code.filter((b) => b === 0x95).length, 3);
  assert.deepEqual(t1.code, [0x21, 0x84, 0x43, 2, 20, 0, 0x21, 0x44]);
  const start = startOnePlayer(WIRING).map((c) => c.payload);
  assert.deepEqual(start.slice(-4), [[0x71, 0], [0x71, 1], [0x71, 2], [0x51, 1]]);
  assert.deepEqual(start[10], [0xe1, 0x04]); // arms -1: SetRwd("2")
});

test('polled var 0 decodes hit counters and the bump flag', () => {
  assert.deepEqual(decodeHits(0x4213), { yellow: 3, black: 1, centre: 2, bump: true });
});

test('two-player driving: arrows ramp to 7 and decay when released', () => {
  const d = new Driver();
  const right = { up: false, down: false, left: false, right: true };
  let out: [number, number] = [0, 0];
  for (let i = 0; i < 5; i++) out = d.step(right);
  assert.deepEqual(out, [7, -7]);
  d.step({ up: false, down: false, left: false, right: false });
  assert.equal(d.x, 3);
});

test('high-score table: parse, rank and insert', () => {
  const buf = new ArrayBuffer(0x40 + 6 * 0x44);
  const dv = new DataView(buf);
  [...'LEGO GAME'].forEach((c, i) => dv.setUint8(i, c.charCodeAt(0)));
  [1475, 1265, 935, 540, 425].forEach((s, i) => dv.setInt32(0x40 + i * 0x44, s, true));
  const t = parseHigh(buf);
  assert.equal(t.game, 'LEGO GAME');
  assert.equal(t.entries.length, 5);
  assert.equal(highRank(t, 1000), 2);
  assert.equal(highRank(t, 100), -1);
  const t2 = highInsert(t, 2, { score: 1000, name: 'ME' });
  assert.deepEqual(t2.entries.map((e) => e.score), [1475, 1265, 1000, 935, 540]);
});
