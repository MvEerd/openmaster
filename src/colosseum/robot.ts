// The Colosseum's brick programs and match commands, rebuilt from Cybermas.exe.
//
// One-player (FUN_0044b030, downloaded a step per frame while the bars slide in):
//   task 0  the Crusher's route: three (turn, drive) moves from vars 1-4, packed as nibbles
//   task 1  the hit watcher: a hit on a sensor bumps var 0 (+1 yellow, +0x10 black, +0x100 centre)
//           and restarts task 0 on that sensor's escape route (vars 9-12 / 13-16 / 17-20)
//   task 2  one swing of the arms (motor C)
//   sub 0   one move: nibble bit 3 = reverse, bits 0-2 x var 28 tacho counts
//   sub 1   bump detector: sets var 0 bit 0x4000 when the motors slow down
// Two-player (FUN_00450930): task 0 only counts hits, task 1 swings the arms; a player drives.
// Per-level variables come from the game file (FUN_0044b8c0); see data.ts.

import { Cmds, SRC, programDownload } from '../brick/protocol.ts';
import type { Cmd } from '../brick/protocol.ts';
import { Program, REL } from '../brick/compiler.ts';
import { Flags } from '../engine/flags.ts';
import type { Level } from './data.ts';

const { variable: V, timer: T, constant: C, motorStatus: MS, random: R, tacho: TC, tachoSpeed: TS, sensor: S } = SRC;

/** Which sensor input each target is wired to, and which way the arms swing (registry LockerRoom\*). */
export interface Wiring {
  yellow: number;
  black: number;
  centre: number;
  /** +1 when LockerRoom\Arms is 1, else -1 (scene field +0x5f8). */
  arms: number;
}

export function wiring(): Wiring {
  const n = (k: string, d: number) => Flags.getOr(`LockerRoom.${k}`, d);
  return { yellow: n('Yellow', 0), black: n('Black', 2), centre: n('Center', 1), arms: n('Arms', 0) === 1 ? 1 : -1 };
}

/** Var 0 as polled during a match: hit counters per target and the bump flag. */
export function decodeHits(v: number): { yellow: number; black: number; centre: number; bump: boolean } {
  return { yellow: v & 0xf, black: (v >> 4) & 0xf, centre: (v >> 8) & 0x3f, bump: (v & 0x4000) !== 0 };
}

function hitWatcher(p: Program, w: Wiring, restartRoute: boolean) {
  const targets: [number, number, number][] = [
    [w.yellow, 0x1, 9],
    [w.black, 0x10, 13],
    [w.centre, 0x100, 17],
  ];
  for (const [sensor, bit, route] of targets) {
    p.if(S, sensor, REL.eq, C, 1, () => {
      p.op(Cmds.sumVar(0, C, bit).payload).op(Cmds.clearSensor(sensor).payload);
      if (restartRoute) {
        p.op(Cmds.stopTask(0).payload);
        for (let i = 0; i < 4; i++) p.op(Cmds.setVar(1 + i, V, route + i).payload);
        p.op(Cmds.startTask(0).payload);
      }
    });
  }
}

function armSwing(): number[] {
  return new Program().op(Cmds.on('2').payload).op(Cmds.wait(C, 20).payload).op(Cmds.off('2').payload).code;
}

export interface Block {
  sub: boolean;
  n: number;
  code: number[];
}

/**
 * One-player blocks. `bump` false gives the Design screen's test run (FUN_004399b0): the same route,
 * hit watcher and arm swing, but task 1 doesn't call the bump detector and sub 1 isn't sent.
 */
export function onePlayerBlocks(w: Wiring, bump = true): Block[] {
  const t0 = new Program();
  t0.loop(C, 0, () => {
    t0.op(Cmds.setVar(27, C, 0x100).payload);
    t0.loop(C, 3, () => {
      t0.op(Cmds.setVar(30, V, 1).payload).op(Cmds.setVar(29, V, 3).payload).op(Cmds.setVar(28, R, 1).payload);
      t0.if(V, 28, REL.eq, C, 1, () => {
        t0.op(Cmds.setVar(30, V, 2).payload).op(Cmds.setVar(29, V, 4).payload);
      });
      // Turn on the spot, then drive.
      t0.op(Cmds.rwd('1').payload).op(Cmds.fwd('0').payload).op(Cmds.setVar(28, C, 6).payload).op(Cmds.goSub(0).payload);
      t0.op(Cmds.setVar(30, V, 29).payload).op(Cmds.rwd('01').payload).op(Cmds.setVar(28, C, 40).payload);
      t0.op(Cmds.goSub(0).payload).op(Cmds.divVar(27, C, 16).payload);
    });
    for (let i = 0; i < 4; i++) t0.op(Cmds.setVar(1 + i, V, 5 + i).payload);
  });

  const t1 = new Program();
  t1.loop(C, 0, () => {
    hitWatcher(t1, w, true);
    if (bump) t1.op(Cmds.goSub(1).payload);
  });

  const s1 = new Program();
  s1.op(Cmds.setVar(23, MS, 0).payload).op(Cmds.setVar(24, MS, 1).payload).op(Cmds.mulVar(23, V, 24).payload);
  s1.if(V, 23, REL.ne, V, 21, () => s1.op(Cmds.setVar(22, C, 0).payload));
  s1.op(Cmds.setVar(21, V, 23).payload);
  s1.if(T, 0, REL.gt, C, 2, () => {
    s1.op(Cmds.clearTimer(0).payload).op(Cmds.setVar(23, TS, 0).payload).op(Cmds.setVar(24, TS, 1).payload);
    s1.op(Cmds.sumVar(23, V, 24).payload).op(Cmds.sumVar(22, V, 23).payload).op(Cmds.divVar(22, C, 2).payload);
    s1.op(Cmds.subVar(23, V, 22).payload);
    s1.if(V, 23, REL.lt, C, 0xffff, () => s1.op(Cmds.orVar(0, C, 0x4000).payload));
  });

  const s0 = moveSub();

  const blocks: Block[] = [
    { sub: false, n: 0, code: t0.code },
    { sub: false, n: 1, code: t1.code },
    { sub: false, n: 2, code: armSwing() },
    { sub: true, n: 1, code: s1.code },
    { sub: true, n: 0, code: s0.code },
  ];
  return bump ? blocks : blocks.filter((b) => !(b.sub && b.n === 1));
}

/** Sub 0, one move: nibble (var 30 / var 27) & 0xf; bit 3 reverses, the rest x var 28 tacho counts. */
function moveSub(): Program {
  const s0 = new Program();
  s0.op(Cmds.float('01').payload).op(Cmds.divVar(30, V, 27).payload).op(Cmds.andVar(30, C, 0xf).payload);
  s0.if(V, 30, REL.gt, C, 7, () => s0.op(Cmds.flip('01').payload).op(Cmds.subVar(30, C, 8).payload));
  s0.if(V, 30, REL.ne, C, 0, () => {
    s0.op(Cmds.on('01').payload).op(Cmds.mulVar(30, V, 28).payload).op(Cmds.clearTacho('01').payload);
    s0.while(TC, 0, REL.lt, V, 30, () => {});
  });
  return s0;
}

/**
 * The Design zone screens' Run (FUN_00440890): one pass of a single route, no hit watcher.
 * `route` is the zone's 12 ints, three moves of [turnA, driveA, turnB, driveB] (FUN_00440630 per radar).
 * Task 0: var 27 = 0x100, three times pick A or B at random, turn on the spot, drive, var 27 /= 16;
 * then Off "012". Sub 0 is the match's move sub. The caller starts task 0 once both are on the brick.
 */
export function zoneRouteBlocks(route: number[]): Block[] {
  const m = [...route];
  for (let k = 0; k < 3; k++) fillPair(m, 4 * k, 4 * k + 2);
  const pack = (o: number) => ((m[o] << 8) | (m[4 + o] << 4) | m[8 + o]) & 0xffff;
  const t0 = new Program();
  t0.op(Cmds.setVar(27, C, 0x100).payload);
  t0.loop(C, 3, () => {
    t0.op(Cmds.setVar(30, C, pack(0)).payload).op(Cmds.setVar(29, C, pack(1)).payload).op(Cmds.setVar(28, R, 1).payload);
    t0.if(V, 28, REL.eq, C, 1, () => {
      t0.op(Cmds.setVar(30, C, pack(2)).payload).op(Cmds.setVar(29, C, pack(3)).payload);
    });
    t0.op(Cmds.rwd('1').payload).op(Cmds.fwd('0').payload).op(Cmds.setVar(28, C, 6).payload).op(Cmds.goSub(0).payload);
    t0.op(Cmds.setVar(30, V, 29).payload).op(Cmds.rwd('01').payload).op(Cmds.setVar(28, C, 40).payload);
    t0.op(Cmds.goSub(0).payload).op(Cmds.divVar(27, C, 16).payload);
  });
  t0.op(Cmds.off('012').payload);
  return [
    { sub: false, n: 0, code: t0.code },
    { sub: true, n: 0, code: moveSub().code },
  ];
}

/** Prelude of the zone Run download (FUN_00440890 state 0, after StopAllTasks + Off "012"). */
export function zoneRoutePrelude(): Cmd[] {
  return [Cmds.deleteAllTasks(), Cmds.deleteAllSubs(), Cmds.power('01', C, 4), Cmds.power('2', C, 7)];
}

export function twoPlayerBlocks(w: Wiring): Block[] {
  const t0 = new Program();
  t0.loop(C, 0, () => hitWatcher(t0, w, false));
  return [
    { sub: false, n: 0, code: t0.code },
    { sub: false, n: 1, code: armSwing() },
  ];
}

/** Contact check done before every download and match start (FUN_00447e40, after the battery test). */
export function prepare(): Cmd[] {
  return [0, 1, 2].map((n) => Cmds.sensorMode(n, 3, 0)).concat([Cmds.power('2', C, 7)]);
}

/** Whole download: clear the brick, then each block (FUN_0044b030 states 0-5 / FUN_00450930 0-2). */
export function downloadPlan(blocks: Block[]): Cmd[] {
  const cmds: Cmd[] = [Cmds.stopAllTasks(), Cmds.deleteAllTasks(), Cmds.deleteAllSubs()];
  cmds.push(Cmds.setVar(22, C, 0), Cmds.setVar(21, C, 0), Cmds.clearTimer(0));
  for (const b of blocks) cmds.push(...programDownload(b.code, b.n, b.sub));
  return cmds;
}

/** If a route's first or second choice is empty, use the other one (FUN_0044b8c0). */
function fillPair(m: number[], a: number, b: number) {
  if (m[a] === 0 && m[a + 1] === 0) {
    m[a] = m[b];
    m[a + 1] = m[b + 1];
  } else if (m[b] === 0 && m[b + 1] === 0) {
    m[b] = m[a];
    m[b + 1] = m[a + 1];
  }
}

/**
 * Level variables (FUN_0044b8c0). `moves` is the record's 48 ints from +0x24: four routes (normal,
 * after a yellow / black / centre hit) of three moves of [turnA, driveA, turnB, driveB]. Each route
 * fills four vars: turns of choice A, turns of choice B, drives of A, drives of B, one nibble per move.
 */
export function levelVars(level: Level): number[][] {
  const m = [...level.moves];
  const vars: number[][] = [];
  for (let r = 0; r < 4; r++) {
    const g = r * 12;
    for (let k = 0; k < 3; k++) fillPair(m, g + 4 * k, g + 4 * k + 2);
    const pack = (o: number) => ((m[g + o] << 8) | (m[g + 4 + o] << 4) | m[g + 8 + o]) & 0xffff;
    vars.push([5 + 4 * r, pack(0)], [6 + 4 * r, pack(2)], [7 + 4 * r, pack(1)], [8 + 4 * r, pack(3)]);
  }
  return vars;
}

export function levelCmds(level: Level): Cmd[] {
  const cmds = levelVars(level).map(([v, n]) => Cmds.setVar(v, C, n));
  cmds.push(Cmds.setVar(3, V, 7), Cmds.setVar(4, V, 8), Cmds.setVar(1, V, 5), Cmds.setVar(2, V, 6));
  cmds.push(Cmds.power('2', C, 7), Cmds.power('01', C, level.power));
  return cmds;
}

/** Arms direction for a swing (scene +0x5f8 < 1 -> SetRwd, else SetFwd), reversed when the arms open. */
const armsDir = (w: Wiring, open: boolean) => ((w.arms < 1) !== open ? Cmds.rwd('2') : Cmds.fwd('2'));

/** One-player match start (FUN_0044d430). */
export function startOnePlayer(w: Wiring): Cmd[] {
  const cmds = [0, 0x15, 0x16, 1, 2, 3, 4].map((v) => Cmds.setVar(v, C, 0));
  cmds.push(Cmds.clearSensor(0), Cmds.clearSensor(1), Cmds.clearSensor(2), armsDir(w, false));
  cmds.push(Cmds.startTask(0), Cmds.startTask(1), Cmds.startTask(2), Cmds.sound(1));
  return cmds;
}

/** Two-player match start (FUN_00451f30). */
export function startTwoPlayer(w: Wiring): Cmd[] {
  return [
    Cmds.setVar(0, C, 0),
    Cmds.clearSensor(0),
    Cmds.clearSensor(1),
    Cmds.clearSensor(2),
    armsDir(w, false),
    Cmds.startTask(0),
    Cmds.startTask(1),
    Cmds.sound(1),
  ];
}

/** Yellow and black both cleared: swing the arms the other way to free the centre target. */
export function openArms(w: Wiring, twoPlayer: boolean): Cmd[] {
  return [armsDir(w, true), Cmds.startTask(twoPlayer ? 1 : 2)];
}

/** The Crusher bumped into something: stop its route and back off (FUN_00449450 state 4). */
export function bumpCmds(): Cmd[] {
  return [Cmds.stopTask(0), Cmds.drive(7, 7)];
}

/** 1500 ms after a bump: clear the flag and resume the route. */
export function bumpRecoverCmds(): Cmd[] {
  return [Cmds.andVar(0, C, 0x3fff), Cmds.startTask(0)];
}

/** Resume after Pause (FUN_0044a890). */
export function resumeCmds(twoPlayer: boolean): Cmd[] {
  const cmds = [Cmds.clearSensor(0), Cmds.clearSensor(1), Cmds.clearSensor(2), Cmds.startTask(0)];
  if (!twoPlayer) cmds.push(Cmds.startTask(1));
  return cmds;
}

/** Stop everything (FUN_004480e0). */
export function stopCmds(): Cmd[] {
  return [Cmds.stopAllTasks(), Cmds.off('012')];
}

export const WIN_SOUNDS = [4, 2, 2, 4];
export const LOSE_SOUNDS = [1, 5, 5, 1];

/**
 * Two-player driving (FUN_00451b00 / FUN_00451e90): arrows push X/Y towards +-7 by 1.5 per step
 * and decay by 4 when released; the motors get (Y+X, Y-X). Down and Right are positive.
 * A joystick off centre sets X/Y directly (+-7) and the arrows are skipped that step.
 */
export class Driver {
  x = 0;
  y = 0;
  static readonly ACCEL = 1.5;
  static readonly MAX = 7;
  static readonly DECAY = 4;

  step(keys: { up: boolean; down: boolean; left: boolean; right: boolean }, stick?: { x: number; y: number }): [number, number] {
    if (stick && (stick.x !== 0 || stick.y !== 0)) {
      this.x = stick.x;
      this.y = stick.y;
    } else {
      this.x = Driver.axis(this.x, keys.right, keys.left);
      this.y = Driver.axis(this.y, keys.down, keys.up);
    }
    const clamp = (v: number) => Math.max(-7, Math.min(7, Math.trunc(v)));
    return [clamp(this.y + this.x), clamp(this.y - this.x)];
  }

  private static axis(v: number, plus: boolean, minus: boolean): number {
    if (plus) v = Math.min(Driver.MAX, v + Driver.ACCEL);
    else if (v > 0) v = Math.max(0, v - Driver.DECAY);
    if (minus) v = Math.max(-Driver.MAX, v - Driver.ACCEL);
    else if (v < 0) v = Math.min(0, v + Driver.DECAY);
    return v;
  }
}
