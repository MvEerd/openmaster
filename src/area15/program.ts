// Draw'n'Drive on the brick, rebuilt from Cybermas.exe. The cockpit downloads one interpreter
// (FUN_0042c9a0) and then feeds it one manoeuvre at a time through variables (runner FUN_0042ab50,
// a step machine at +0xe8 that writes one variable per frame and polls var 30):
//
//   task 0  command loop. var 1 = command: 1 turn var 2 then drive var 3 at power var 5,
//           3 wait until the tool sensor (source 10[1]: 0, 5 fork, 6 claw, 7 blade) reads var 7, 4 tool motor (var 10: 1 up / 2 down) until it stalls,
//           5 wait for the touch sensor. var 30 low bits = the command just finished.
//   task 1  progress: var 30 bits 3+ = tacho 0 (12 bits); var 16 runs the tool motor by hand.
//   sub 0   one leg: clear the tachos, run until tacho 0 reaches var 4; when driving straight
//           (var 9 = 1) the faster side floats until the other catches up; var 17 = 1 pauses.

import { Cmds, SRC, programDownload } from '../brick/protocol.ts';
import type { Cmd } from '../brick/protocol.ts';
import { Program, REL } from '../brick/compiler.ts';
import { CUE, TOOL, WAIT_TENTHS } from './dnd.ts';
import type { Step, Tool } from './dnd.ts';

const { variable: V, constant: C, tacho: TC, sensor: S } = SRC;
/** Source 10, compared against var 7 by command 3 (the tool sensor). */
const TOOL_SRC = 10;

export interface Block {
  sub: boolean;
  n: number;
  code: number[];
}

/** `lever`: motor 2 direction that raises the tool (registry Area15Nav\Lever, +200 = 7 / +0xcc = -7). */
export function blocks(lever = 7): Block[] {
  const up = lever, down = -lever;
  const t0 = new Program();
  t0.loop(C, 0, () => {
    t0.op(Cmds.setVar(31, C, 0x105).payload);
    t0.if(V, 1, REL.ne, C, 0, () => {
      t0.op(Cmds.setVar(30, C, 0).payload);
      t0.if(V, 1, REL.eq, C, 1, () => {
        t0.op(Cmds.power('01', V, 5).payload);
        t0.if(V, 2, REL.ne, C, 0, () => {
          t0.op(Cmds.setVar(4, V, 2).payload);
          t0.if(
            V, 2, REL.lt, C, 0,
            () => t0.op(Cmds.mulVar(4, C, -1).payload).op(Cmds.rwd('0').payload).op(Cmds.fwd('1').payload),
            () => t0.op(Cmds.rwd('1').payload).op(Cmds.fwd('0').payload),
          );
          t0.op(Cmds.goSub(0).payload);
        });
        t0.if(V, 3, REL.ne, C, 0, () => {
          t0.op(Cmds.setVar(9, C, 1).payload);
          t0.if(
            V, 3, REL.lt, C, 0,
            () => t0.op(Cmds.rwd('01').payload).op(Cmds.mulVar(3, C, -1).payload),
            () => t0.op(Cmds.fwd('01').payload),
          );
          t0.op(Cmds.setVar(4, V, 3).payload).op(Cmds.goSub(0).payload).op(Cmds.setVar(9, C, 0).payload);
        });
        t0.op(Cmds.setVar(30, C, 1).payload);
      });
      t0.if(V, 1, REL.eq, C, 3, () => {
        t0.while(TOOL_SRC, 1, REL.ne, V, 7, () => {});
        t0.op(Cmds.setVar(30, C, 3).payload);
      });
      t0.if(V, 1, REL.eq, C, 4, () => {
        t0.if(V, 10, REL.eq, C, 1, () => t0.op(Cmds.onWaitDifferent('2', 0, 0, up, 25).payload));
        t0.if(V, 10, REL.eq, C, 2, () => t0.op(Cmds.onWaitDifferent('2', 0, 0, down, 25).payload));
        t0.op(Cmds.off('2').payload).op(Cmds.setVar(10, C, 0).payload).op(Cmds.setVar(30, C, 4).payload);
      });
      t0.if(V, 1, REL.eq, C, 5, () => {
        t0.while(S, 1, REL.ne, C, 1, () => {});
        t0.op(Cmds.setVar(30, C, 5).payload);
      });
      t0.op(Cmds.setVar(1, C, 0).payload);
    });
  });

  const t1 = new Program();
  t1.loop(C, 0, () => {
    t1.op(Cmds.setVar(15, TC, 0).payload).op(Cmds.andVar(15, C, 0xfff).payload).op(Cmds.mulVar(15, C, 8).payload);
    t1.op(Cmds.andVar(30, C, 7).payload).op(Cmds.orVar(30, V, 15).payload);
    t1.if(
      V, 16, REL.eq, C, 0,
      () => t1.if(V, 10, REL.eq, C, 0, () => t1.op(Cmds.off('2').payload)),
      () => t1.if(V, 16, REL.eq, C, 1, () => t1.op((lever > 0 ? Cmds.fwd('2') : Cmds.rwd('2')).payload).op(Cmds.on('2').payload)),
    );
  });

  const s0 = new Program();
  s0.op(Cmds.clearTacho('01').payload).op(Cmds.on('01').payload);
  s0.while(TC, 0, REL.lt, V, 4, () => {
    s0.if(
      V, 17, REL.eq, C, 1,
      () => s0.op(Cmds.off('01').payload),
      () =>
        s0.if(V, 9, REL.eq, C, 1, () => {
          s0.op(Cmds.setVar(29, TC, 0).payload).op(Cmds.setVar(8, TC, 1).payload).op(Cmds.subVar(8, V, 29).payload);
          s0.if(
            V, 8, REL.eq, C, 0,
            () => s0.op(Cmds.on('01').payload),
            () =>
              s0.if(
                V, 8, REL.lt, C, 0,
                () => s0.op(Cmds.float('0').payload).op(Cmds.on('1').payload),
                () => s0.op(Cmds.float('1').payload).op(Cmds.on('0').payload),
              ),
          );
        }),
    );
  });
  s0.op(Cmds.off('01').payload);

  return [
    { sub: false, n: 0, code: t0.code },
    { sub: false, n: 1, code: t1.code },
    { sub: true, n: 0, code: s0.code },
  ];
}

/** Clear the brick, download the interpreter and start both tasks. */
export function downloadPlan(lever = 7): Cmd[] {
  const cmds: Cmd[] = [Cmds.stopAllTasks(), Cmds.deleteAllTasks(), Cmds.deleteAllSubs()];
  for (const v of [1, 2, 3, 10, 16, 17, 30]) cmds.push(Cmds.setVar(v, C, 0));
  for (const b of blocks(lever)) cmds.push(...programDownload(b.code, b.n, b.sub));
  cmds.push(Cmds.startTask(0), Cmds.startTask(1));
  return cmds;
}

/** Runner speed level (+0x1fc, 3 at start) -> var 5 motor power. */
export const SPEED_POWER = [0, 2, 4, 7];

const set = (v: number, n: number) => Cmds.setVar(v, C, n);

/** Each Start (runner states 0x21-0x27): restart task 0 with clean variables, power, no pause. */
export function startCommands(power = 7): Cmd[] {
  return [Cmds.stopTask(0), set(30, 0), set(1, 0), set(10, 0), Cmds.startTask(0), set(5, power), set(17, 0)];
}

/** Stop (states 0x2a-0x2f, after var 17 = 1 and the var 30 poll): all motors off, task 0 restarted. */
export function stopCommands(): Cmd[] {
  return [Cmds.stopTask(0), Cmds.off('012'), set(10, 0), set(30, 0), set(1, 0), set(4, 0), Cmds.startTask(0)];
}

/** The tool sensor (FUN_0041d530(..., 10, 1)): 0 none, 5 fork, 6 claw, 7 blade. */
export const pollTool = (): Cmd => Cmds.poll(TOOL_SRC, 1);

/** Commands for one step (runner states 5-0x1f). Empty for steps the brick doesn't run. */
export function stepCommands(step: Step): Cmd[] {
  switch (step.op) {
    case 'move': // states 5, 6, 7
      return [set(3, step.drive), set(2, step.turn), set(1, 1)];
    case 'tool': // 0x14/0x15 up, 0x16/0x17 down
      return [set(10, step.dir === 'up' ? 1 : 2), set(1, 4)];
    case 'object': // 0x1a
      return [set(1, 5)];
    case 'wait': // 9, 10: var 6 = tenths, var 1 = 2 (the PC does the timing)
      return [set(6, WAIT_TENTHS[step.level]), set(1, 2)];
    default:
      return [];
  }
}

/** Command 3: wait until the tool sensor reads `tool` (states 0x10/0x11 use 0, "removed"). */
export const toolWaitCommands = (tool: number): Cmd[] => [set(7, tool), set(1, 3)];

/** Var 30 value that ends a step. */
export const DONE_CODE: Partial<Record<Step['op'], number>> = { move: 1, tool: 4, object: 5 };

/**
 * FUN_0042a9f0: the countdown spoken during a wait, by time left (ms). The cue matching the wait's
 * own length is skipped (it was just said); below 1 s the truck moves on and TruckContinue follows at 0.
 */
export function countdownCue(left: number, level: number): number {
  if (left < 1000) return CUE.One;
  if (left < 2000) return CUE.Two;
  if (left < 3000) return level === 1 ? -1 : CUE.Three;
  if (left < 4000) return CUE.Four;
  if (left < 5000) return level === 2 ? -1 : CUE.Five;
  if (left < 10000) return level === 3 ? -1 : CUE.Seconds10;
  if (left < 15000) return CUE.Seconds15;
  return -1;
}

// ---------------------------------------------------------------------------------------------

export interface RunnerHost {
  cue(n: number): void;
  /** Send to the brick; null = no reply. Undefined host.brick = simulate. */
  brick?: (cmd: Cmd) => Promise<number[] | null>;
  now(): number;
  sleep(ms: number): Promise<void>;
  /** Engine-sound state for the poller (FUN_00431f80): 1 driving, 2 slowing down. */
  engine?(state: number): void;
}

/** Simulated truck (OpenMaster only; the original needs the brick): cm/s at full power, degrees/s, tool travel. */
const SIM = { pxPerSec: 25, degPerSec: 120, toolMs: 1500, handMs: 4000, objectMs: 3000 };
/** FUN_0042d670: the connect / disconnect prompt repeats every 10 s while waiting. */
const PROMPT_MS = 10000;

/**
 * Walks the planned steps. `phase` / `progress` tell the map where the truck is during a move;
 * `counts` is tacho 0 in the current phase (what var 30 reports), used for resuming and the trip.
 */
export class Runner {
  step?: Step;
  phase: 'turn' | 'drive' | 'other' = 'other';
  progress = 0;
  counts = 0;
  /** Tacho counts driven in total, for the odometer (FUN_004293a0: one unit per 150). */
  odometer = 0;
  /** +0x84: 1 moving, 2 working the tool, 0 idle (meters 1 / 2). */
  activity = 0;
  /** +0x48: the current line's drive has begun. */
  legStarted = false;
  tool: Tool = TOOL.none;
  stopped = false;
  error = '';
  host: RunnerHost;
  private lastCounts = 0;

  constructor(host: RunnerHost) {
    this.host = host;
  }

  /** FUN_0042a7e0 with the stop states 0x29-0x2f. Returns tacho 0 at the stop (+0x44 grows by it on a line). */
  async halt(): Promise<number> {
    this.stopped = true;
    const send = this.host.brick;
    if (!send) return this.counts;
    await send(set(17, 1));
    const r = await send(Cmds.poll(V, 30));
    for (const c of stopCommands()) await send(c);
    return r ? (r[1] | (r[2] << 8)) >> 3 : this.counts;
  }

  async run(steps: Step[]): Promise<boolean> {
    for (const s of steps) {
      if (this.stopped) return false;
      this.step = s;
      this.phase = 'other';
      this.progress = 0;
      this.counts = 0;
      this.lastCounts = 0;
      this.legStarted = false;
      const ok = await this.exec(s);
      this.activity = 0;
      if (!ok || this.stopped) return false;
    }
    this.step = undefined;
    return true;
  }

  private async exec(s: Step): Promise<boolean> {
    const h = this.host;
    switch (s.op) {
      case 'cue':
        h.cue(s.cue);
        return true;
      case 'need':
        if (this.tool === s.tool) return true;
        return this.wrongTool();
      case 'wait':
        return this.wait(s.level, s.ms);
      case 'connect':
        return this.connect(s.tool, s.prompt, s.cue);
      case 'disconnect':
        return this.disconnect(s.tool, s.prompt, s.cue);
      case 'move': {
        this.activity = 1;
        if (s.leg) this.legStarted = true;
        h.engine?.(1);
        const ok = h.brick ? await this.onBrick(s) : await this.simMove(s);
        h.engine?.(2);
        return ok;
      }
      case 'tool':
        this.activity = 2;
        return h.brick ? this.onBrick(s) : this.waitMs(SIM.toolMs);
      case 'object':
        return h.brick ? this.onBrick(s) : this.waitMs(SIM.objectMs);
    }
  }

  private wrongTool(): boolean {
    this.host.cue(CUE.WrongTool);
    this.error = 'wrong tool';
    return false;
  }

  private async waitMs(ms: number): Promise<boolean> {
    const end = this.host.now() + ms;
    while (this.host.now() < end) {
      if (this.stopped) return false;
      await this.host.sleep(Math.min(50, end - this.host.now()));
    }
    return !this.stopped;
  }

  /** Runner states 9-10 and the countdown (FUN_0042a9f0). */
  private async wait(level: number, ms: number): Promise<boolean> {
    const h = this.host;
    if (h.brick) for (const c of stepCommands({ op: 'wait', level, ms })) await h.brick(c);
    const end = h.now() + ms;
    let said = -1;
    for (;;) {
      // The original counts the frame's time off before it looks, so a 10 s wait never says "15".
      await h.sleep(50);
      if (this.stopped) return false;
      const left = end - h.now();
      const cue = countdownCue(left, level);
      if (cue >= 0 && cue !== said) {
        said = cue;
        h.cue(cue);
      }
      if (left < 1000) break;
    }
    // TruckContinue once the time is really up, while the truck is already on its way.
    const left = Math.max(0, end - h.now());
    h.sleep(left).then(() => {
      if (!this.stopped) h.cue(CUE.TruckContinue);
    });
    return true;
  }

  private async readTool(): Promise<number | null> {
    const r = await this.host.brick!(pollTool());
    if (!r) return null;
    this.tool = (r[1] | (r[2] << 8)) as Tool;
    return this.tool;
  }

  /** Runner states 0xb-0x11 with FUN_0042d670's repeated prompt. */
  private async connect(tool: Tool, prompt: number, cue: number): Promise<boolean> {
    const h = this.host;
    if (!h.brick) {
      if (this.tool !== tool) {
        if (!(await this.waitMs(SIM.toolMs))) return false;
        h.cue(prompt);
        if (!(await this.waitMs(SIM.handMs))) return false;
        this.tool = tool;
      }
      h.cue(cue);
      return true;
    }
    const t = await this.readTool();
    if (t === null) return this.lost();
    if (t !== tool) {
      this.activity = 2;
      if (!(await this.onBrick({ op: 'tool', dir: 'down' }))) return false;
      this.activity = 0;
      let lastPrompt = -Infinity;
      for (;;) {
        if (this.stopped) return false;
        if (h.now() - lastPrompt > PROMPT_MS) {
          h.cue(prompt);
          lastPrompt = h.now();
        }
        const now = await this.readTool();
        if (now === null) return this.lost();
        if (now === tool) break;
        if (now !== TOOL.none) {
          // Another tool is on: command 3 waits for it to come off (var 7 = 0).
          for (const c of toolWaitCommands(0)) await h.brick(c);
          if (!(await this.waitCode(3, () => {
            if (h.now() - lastPrompt > PROMPT_MS) {
              h.cue(prompt);
              lastPrompt = h.now();
            }
          }))) return false;
          continue;
        }
        await h.sleep(300);
      }
    }
    h.cue(cue);
    return true;
  }

  /** Runner states 0x12/0x13 then 0x10/0x11: the tool must be the one named; command 3 waits until it's off. */
  private async disconnect(tool: Tool, prompt: number, cue: number): Promise<boolean> {
    const h = this.host;
    if (!h.brick) {
      if (this.tool !== tool) return this.wrongTool();
      h.cue(prompt);
      if (!(await this.waitMs(SIM.handMs))) return false;
      this.tool = TOOL.none;
      h.cue(cue);
      return true;
    }
    const t = await this.readTool();
    if (t === null) return this.lost();
    if (t !== tool) return this.wrongTool();
    h.cue(prompt);
    let lastPrompt = h.now();
    for (const c of toolWaitCommands(0)) await h.brick(c);
    const ok = await this.waitCode(3, () => {
      if (h.now() - lastPrompt > PROMPT_MS) {
        h.cue(prompt);
        lastPrompt = h.now();
      }
    });
    if (!ok) return false;
    this.tool = TOOL.none;
    h.cue(cue);
    return true;
  }

  private advance(counts: number) {
    this.counts = counts;
    if (counts > this.lastCounts) this.odometer += counts - this.lastCounts;
    this.lastCounts = counts;
  }

  private async simMove(s: Extract<Step, { op: 'move' }>): Promise<boolean> {
    const speed = SIM.pxPerSec * (this.power / 7);
    for (const [phase, total, rate, counts] of [
      ['turn', Math.abs(s.deg), SIM.degPerSec, Math.abs(s.turn)],
      ['drive', Math.abs(s.px), speed, Math.abs(s.drive)],
    ] as const) {
      if (!total) continue;
      this.phase = phase;
      this.lastCounts = 0;
      const start = this.host.now();
      const dur = (total / rate) * 1000;
      while (this.host.now() - start < dur) {
        if (this.stopped) return false;
        this.progress = (this.host.now() - start) / dur;
        this.advance(Math.round(this.progress * counts));
        await this.host.sleep(20);
      }
      this.progress = 1;
      this.advance(counts);
    }
    return true;
  }

  power = 7;

  /** Poll var 30 until its low bits say `code` (state 1/2), then clear it (+0xf6: var 30 = 0). */
  private async waitCode(code: number, tick?: (v: number) => void): Promise<boolean> {
    const send = this.host.brick!;
    let misses = 0;
    for (;;) {
      if (this.stopped) return false;
      const r = await send(Cmds.poll(V, 30));
      if (!r) {
        if (++misses > 2) return this.lost();
        continue;
      }
      misses = 0;
      const v = r[1] | (r[2] << 8);
      if ((v & 7) === code) {
        await send(set(30, 0));
        return true;
      }
      tick?.(v);
      await this.host.sleep(100);
    }
  }

  private async onBrick(s: Step): Promise<boolean> {
    const send = this.host.brick!;
    for (const c of stepCommands(s)) if ((await send(c)) === null && (await send(c)) === null) return this.lost();
    let turned = s.op !== 'move' || s.turn === 0;
    let peak = 0;
    return this.waitCode(DONE_CODE[s.op]!, (v) => {
      if (s.op !== 'move') return;
      // Bits 3+ are tacho 0, cleared at the start of each leg: turn first, then the drive.
      const t = v >> 3;
      // Task 1 clears the packed tacho bits before OR-ing the next reading.
      // A poll between those instructions sees zero, not a real reversal/reset.
      if (t === 0 && peak > 0) return;
      if (!turned && t + 4 < peak) {
        turned = true;
        this.lastCounts = 0;
        this.counts = 0;
        this.progress = 0;
      }
      peak = Math.max(peak, t);
      this.phase = turned ? 'drive' : 'turn';
      this.advance(Math.max(this.counts, t));
      this.progress = Math.max(this.progress, Math.min(1, t / Math.max(1, Math.abs(turned ? s.drive : s.turn))));
    });
  }

  private lost(): boolean {
    this.error = 'lost contact';
    return false;
  }
}
