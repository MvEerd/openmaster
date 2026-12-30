// Command Centre program store: the exe's pbrec.pbd (FUN_00456570 writes the defaults,
// FUN_00457760 / FUN_00457220 / FUN_00456ef0 read and write it). Kept in localStorage as JSON
// with the same structure: 5 "disks" (one per model), each with a control routing table and
// 9 user programs plus 1 demo program. A program has a loop flag and 4 slots of up to 200 ints:
// slot 0 is the main program, slots 1-3 react to sensors 1-3. A slot starts with four 99 markers,
// then 4-int steps [motor A, motor B, motor C (-7..7), duration in 100 ms].

import { Cmds, programDownload } from '../brick/protocol.ts';
import type { Cmd } from '../brick/protocol.ts';
import { Program as Bytecode, REL } from '../brick/compiler.ts';

export const MODELS = ['3wheel', '4wheel', 'track', 'truck', 'crusher']; // disk i -> picture i
export const SLOT_INTS = 200;
export const STEP_LIMIT = 0xc3; // recording stops once a slot holds more than this many ints

export interface Program {
  name: string; // 40 chars in the original
  loop: boolean;
  slots: number[][]; // 4 x up to 200 ints
}

export interface Disk {
  /** Routing byte per input (-X, +X, -Y, +Y, button 1, button 2): bits 5-4 motor A, 3-2 B, 1-0 C; 01 add, 11 subtract. */
  routing: number[];
  /** Divisors per motor (A, B, C): raw input 0x7fff / divisor -> speed. */
  scale: number[];
  user: Program[];
  demo: Program[];
}

const HEADER = [99, 99, 99, 99];

function slots(main: number[] = []): number[][] {
  return [main.length ? [...HEADER, ...main] : [], [], [], []];
}

/** Defaults written by FUN_00456570 (routing, scale, demo steps and loop flags per disk). */
export function defaultDisks(): Disk[] {
  const demos: { routing: number[]; scaleC: number; loop: boolean; steps: number[] }[] = [
    { routing: [0x04, 0x10, 0x14, 0x3c, 0x01, 0x03], scaleC: 0x1130, loop: true, steps: [0, 7, 0, 4, 7, 0, 0, 4] },
    {
      routing: [0x01, 0x03, 0x14, 0x3c, 0x00, 0x00],
      scaleC: 0x2260,
      loop: true,
      steps: [4, 4, 7, 2, 4, 4, -7, 4, 4, 4, 7, 2, 7, 7, 0, 4, 4, 4, -7, 2, 7, 7, 0, 12, 4, 4, 7, 2],
    },
    {
      routing: [0x34, 0x1c, 0x14, 0x3c, 0x01, 0x03],
      scaleC: 0x1130,
      loop: false,
      steps: [7, 7, 0, 20, 7, -7, 0, 10, 7, 7, 0, 20, 7, -7, 0, 10, 7, 7, 0, 20, 7, -7, 0, 10],
    },
    {
      routing: [0x34, 0x1c, 0x14, 0x3c, 0x01, 0x03],
      scaleC: 0x1130,
      loop: false,
      steps: [7, 7, 0, 20, 7, -7, 0, 7, 7, 7, 0, 20, 7, -7, 0, 7, 7, 7, 0, 20, 7, -7, 0, 7, 7, 7, 0, 20, 7, -7, 0, 7],
    },
    { routing: [0x34, 0x1c, 0x3c, 0x14, 0x01, 0x03], scaleC: 0x1130, loop: true, steps: [-7, 7, 0, 8, -7, -7, 0, 20] },
  ];
  return demos.map((d) => ({
    routing: d.routing,
    scale: [0x1130, 0x1130, d.scaleC],
    user: Array.from({ length: 9 }, (_, i) => ({ name: `${i + 1}: ...`, loop: false, slots: slots() })),
    demo: [{ name: 'DEMO', loop: d.loop, slots: slots(d.steps) }],
  }));
}

const KEY = 'openmaster.pbrec';

export function loadDisks(): Disk[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const d = JSON.parse(raw) as Disk[];
      if (Array.isArray(d) && d.length === 5) return d;
    }
  } catch {
    /* fall through to defaults */
  }
  return defaultDisks();
}

export function saveDisks(disks: Disk[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(disks));
  } catch {
    /* storage unavailable: changes last for this session only */
  }
}

/** Ints used in a slot (FUN_00457a10 / the loader's scan): header + steps. */
export function slotLength(slot: number[]): number {
  return slot.length;
}

export function steps(slot: number[]): number[][] {
  const out: number[][] = [];
  for (let i = 4; i + 3 < slot.length; i += 4) out.push(slot.slice(i, i + 4));
  return out;
}

// ---- live control (FUN_00456380 / FUN_004579a0) ----

/** Combine the six inputs into motor speeds A, B, C (-7..7) through the disk's routing table. */
export function mapInputs(disk: Disk, x: number, y: number, b1: boolean, b2: boolean): [number, number, number] {
  const acc = [0, 0, 0];
  const route = (value: number, r: number) => {
    const v = Math.abs(value);
    if ((r & 0x30) === 0x10) acc[0] += v;
    if ((r & 0x30) === 0x30) acc[0] -= v;
    if ((r & 0x0c) === 0x04) acc[1] += v;
    if ((r & 0x0c) === 0x0c) acc[1] -= v;
    if ((r & 0x03) === 0x01) acc[2] += v;
    if ((r & 0x03) === 0x03) acc[2] -= v;
  };
  if (x < 0) route(x, disk.routing[0]);
  if (x > 0) route(x, disk.routing[1]);
  if (y < 0) route(y, disk.routing[2]);
  if (y > 0) route(y, disk.routing[3]);
  route(b1 ? 0x7fff : 0, disk.routing[4]);
  route(b2 ? 0x7fff : 0, disk.routing[5]);
  let a = Math.trunc(acc[0] / disk.scale[0]);
  let b = Math.trunc(acc[1] / disk.scale[1]);
  let cc = Math.trunc(acc[2] / disk.scale[2]);
  // Excess over 7 on one side is halved and taken off the other side, so turning still works at full speed.
  if (a > 7) {
    b -= Math.trunc((a - 7) / 2);
    a = 7;
  }
  if (b > 7) {
    a -= Math.trunc((b - 7) / 2);
    b = 7;
  }
  if (cc > 7) cc = 7;
  if (a < -7) {
    b -= Math.trunc((a + 7) / 2);
    a = -7;
  }
  if (b < -7) {
    a -= Math.trunc((b + 7) / 2);
    b = -7;
  }
  if (cc < -7) cc = -7;
  return [a, b, cc];
}

// ---- download to the brick (FUN_0045acd0 and the per-task builders FUN_0045b0d0 ...) ----

function stepBytes(slot: number[]): number[] {
  const out: number[] = [];
  for (const [a, b, cMotor, t] of steps(slot)) out.push(...Cmds.onWaitDifferent('012', a, b, cMotor, t).payload);
  return out;
}

/** Source numbers used by the Command Centre's programs (CyberMaster firmware). */
const SRC = { variable: 0, constant: 2, sensor: 9, sensorSetup: 10 } as const;

/** Task 1, the sensor watcher (FUN_0045b1f0): when sensor n fires, var 21 = 7/6/5 and task 2 runs. */
export function sensorWatcher(p: Program): number[] {
  const b = new Bytecode();
  for (let n = 0; n < 3; n++) b.op(Cmds.setVar(10 + n, SRC.sensorSetup, n).payload);
  b.loop(SRC.constant, 0, () => {
    for (let n = 0; n < 3; n++) {
      b.if(SRC.sensor, n, REL.gt, SRC.constant, 0, () => {
        b.op(Cmds.setVar(21, SRC.variable, 10 + n).payload);
        [7, 6, 5].forEach((code, i) => {
          if (p.slots[i + 1].length > 4) b.if(SRC.variable, 21, REL.eq, SRC.constant, code, () => b.op(Cmds.startTask(2).payload));
        });
      });
    }
  });
  return b.code;
}

/** Task 2 (FUN_0045b820): stop the main task and run the reaction for the sensor that fired. */
export function sensorDispatcher(): number[] {
  const b = new Bytecode();
  b.op(Cmds.stopTask(0).payload);
  [7, 6, 5].forEach((code, i) => b.if(SRC.variable, 21, REL.eq, SRC.constant, code, () => b.op([0x17, i + 1])));
  return b.code;
}

/**
 * Everything the Command Centre sends for "download all" ('c'), in the exe's order
 * (FUN_0045acd0, then FUN_0045af60 steps 0, 1, 3, 4, 5, 6).
 */
export function downloadPlan(p: Program): Cmd[] {
  const cmds: Cmd[] = [Cmds.deleteAllTasks(), Cmds.deleteAllSubs()];
  for (let n = 0; n < 3; n++) cmds.push(Cmds.sensorMode(n, 1, 0));
  for (const v of [10, 11, 12, 31]) cmds.push(Cmds.setVar(v, SRC.constant, 0));
  cmds.push(Cmds.stopAllTasks(), Cmds.drive(0, 0), Cmds.off('2'));

  // Task 0 (FUN_0045b0d0): start the sensor watcher, play the main slot, Off("012"), restart if Loop.
  const main = p.slots[0];
  const task0 = [...Cmds.startTask(1).payload, ...stepBytes(main), ...Cmds.off('012').payload];
  if (p.loop && main.length > 4) task0.push(...Cmds.startTask(0).payload);
  cmds.push(...programDownload(task0, 0));

  // Task 1 (FUN_0045b1f0): sensor watcher.
  cmds.push(...programDownload(sensorWatcher(p), 1));

  // Subs 1-3 (FUN_0045b540 / b630 / b720): the sensor reactions.
  for (let s = 1; s <= 3; s++) {
    const slot = p.slots[s];
    if (slot.length <= 4) continue;
    const code = [...stepBytes(slot), ...Cmds.off('012').payload];
    if (p.loop) code.push(...Cmds.startTask(0).payload);
    cmds.push(...programDownload(code, s, true));
  }

  // Task 2 (FUN_0045b820): reaction dispatcher.
  cmds.push(...programDownload(sensorDispatcher(), 2));
  cmds.push(Cmds.setVar(31, SRC.constant, 0));
  return cmds;
}
