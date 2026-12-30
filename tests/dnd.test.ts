import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CENTRE, CUE, EVENTS, POINT, SHOVEL, START, WIGGLE, appendPoint, dropEvent, emptyMap, eventSteps, factors, plan,
  releaseNode, rightClickNode, segmentAt, segments, exportMaps, importMaps,
} from '../src/area15/dnd.ts';
import type { Step } from '../src/area15/dnd.ts';
import { DONE_CODE, Runner, blocks, countdownCue, startCommands, stepCommands, stopCommands, toolWaitCommands } from '../src/area15/program.ts';

const F = factors();
type Move = Extract<Step, { op: 'move' }>;

test('modern route backup round-trips all five maps', () => {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
  };
  const backup = exportMaps();
  assert.equal(importMaps(backup), 5);
  assert.throws(() => importMaps('{"version":1,"maps":[]}'), /invalid OpenMaster route backup/);
  delete (globalThis as any).localStorage;
});

test('conversion factors: 5.95 counts per cm, 55 per 90 degrees, registry TachoTurn / 4', () => {
  assert.equal(F.pix, 5.95);
  assert.equal(F.ang, 55 / 90);
  assert.equal(factors(595, 55, 240).ang, 60 / 90);
});

test('route editing: points, events on nodes and lines, right-click', () => {
  const m = emptyMap();
  assert.deepEqual(m.nodes, [{ type: START, x: CENTRE.x, y: CENTRE.y }]);
  assert.ok(appendPoint(m, 320, 123));
  assert.ok(appendPoint(m, 420, 123));
  assert.ok(!appendPoint(m, 10, 10), 'outside the map');
  assert.ok(dropEvent(m, 10, 421, 124));
  assert.equal(m.nodes[2].type, 10);
  assert.ok(!dropEvent(m, 10, CENTRE.x, CENTRE.y));
  assert.ok(dropEvent(m, 0, 370, 127));
  assert.deepEqual(m.nodes[2], { type: 0, x: 370, y: 123 });
  assert.ok(!dropEvent(m, 0, 370, 160), 'too far from any line');
  rightClickNode(m, 2);
  assert.equal(m.nodes[2].type, POINT);
  rightClickNode(m, 2);
  assert.equal(m.nodes.length, 3);
  assert.ok(!rightClickNode(m, 0), 'the start stays');
});

test('the last node dropped on the start closes a loop; on another node it jumps back', () => {
  const m = emptyMap();
  appendPoint(m, 320, 123);
  appendPoint(m, 420, 123);
  appendPoint(m, 420, 223);
  const last = m.nodes[3];
  last.x = 420;
  last.y = 125;
  releaseNode(m, 3, { x: 420, y: 223 });
  assert.deepEqual([last.x, last.y], [420, 223]);
  last.x = CENTRE.x + 2;
  last.y = CENTRE.y;
  releaseNode(m, 3, { x: 420, y: 223 });
  assert.ok(m.loop);
  assert.equal(m.nodes.length, 3);
  assert.deepEqual(segments(m), [[0, 1], [1, 2], [2, 0]]);
  assert.equal(segmentAt(m, 370, 175)?.seg, 2);
});

test('planner: no turn at the start, then turn and drive per node; events before leaving', () => {
  const m = emptyMap();
  appendPoint(m, CENTRE.x, CENTRE.y - 100);
  appendPoint(m, CENTRE.x + 100, CENTRE.y - 100);
  m.nodes[1].type = 10; // Wait1
  const steps = plan(m, F);
  assert.deepEqual(steps.map((s) => s.op), ['move', 'cue', 'wait', 'move']);
  assert.deepEqual(steps.map((s) => s.at), [0, 1, 1, 1]);
  const [m1, cue, wait, m2] = steps as [Move, Extract<Step, { op: 'cue' }>, Extract<Step, { op: 'wait' }>, Move];
  assert.equal(m1.deg, 0);
  assert.equal(m1.drive, Math.round(100 * 5.95));
  assert.ok(m1.leg);
  assert.equal(cue.cue, CUE.Wait3);
  assert.equal(wait.ms, 3000);
  assert.equal(m2.deg, 90);
  assert.equal(m2.turn, Math.round(90 * F.ang));
});

test('planner: a loop turns back onto the first line on the next lap', () => {
  const m = emptyMap();
  appendPoint(m, CENTRE.x, CENTRE.y - 100);
  appendPoint(m, CENTRE.x + 100, CENTRE.y - 100);
  m.loop = true;
  const lap0 = plan(m, F) as Move[];
  const lap1 = plan(m, F, 1) as Move[];
  assert.equal(lap0.length, 3);
  assert.equal(lap0[0].deg, 0);
  assert.notEqual(lap1[0].deg, 0);
  assert.equal(Math.round(lap0[2].px), Math.round(Math.hypot(100, 100)));
});

test('planner: resuming at a node reruns its event, then the rest of the line without the turn', () => {
  const m = emptyMap();
  appendPoint(m, CENTRE.x, CENTRE.y - 100);
  appendPoint(m, CENTRE.x + 100, CENTRE.y - 100);
  m.nodes[1].type = 22; // Wait2
  const steps = plan(m, F, 0, { node: 1, midLeg: true, done: 100 });
  assert.deepEqual(steps.map((s) => s.op), ['cue', 'wait', 'move']);
  const leg = steps[2] as Move;
  assert.equal(leg.deg, 0);
  assert.equal(leg.drive, Math.round(100 * 5.95) - 100);
  const fresh = plan(m, F, 0, { node: 1, midLeg: false, done: 0 });
  assert.equal((fresh[2] as Move).deg, 90);
});

test('events: decoded sequences', () => {
  const ops = (t: string) => eventSteps(EVENTS.indexOf(t as never), F).map((s) => s.op);
  assert.deepEqual(ops('ClawConnect'), ['connect']);
  assert.deepEqual(ops('ForkDisconnect'), ['disconnect']);
  assert.deepEqual(ops('BladeUp'), ['need', 'cue', 'tool']);
  assert.deepEqual(ops('ClawUp2'), ['need', 'tool', 'cue', 'object', 'cue', 'tool']);
  // Place: swing 50 off the line and in 15 cm, cue, tool down, back 15, swing back.
  const place = (t: string) => eventSteps(EVENTS.indexOf(t as never), F).filter((s): s is Move => s.op === 'move').map((s) => [s.deg, s.px]);
  assert.deepEqual(place('ClawDown2'), [[-50, 15], [0, -15], [50, 0]]);
  assert.deepEqual(place('ForkDown1'), [[-50, 15], [0, -15], [50, 0]]);
  assert.deepEqual(place('ClawDown1'), [[50, 15], [0, -15], [-50, 0]]);
  assert.deepEqual(place('ForkDown3'), [[50, 15], [0, -15], [-50, 0]]);
  const c = eventSteps(EVENTS.indexOf('ForkDown3'), F).find((s) => s.op === 'cue') as Extract<Step, { op: 'cue' }>;
  assert.equal(c.cue, CUE.DropContainer);
  // Shovels: blade down, AutoShovelOn, the moves, AutoShovelOff, blade up.
  const s1 = eventSteps(EVENTS.indexOf('BladeShovel1'), F);
  const s2 = eventSteps(EVENTS.indexOf('BladeShovel2'), F);
  assert.equal(s1.filter((s) => s.op === 'move').length, WIGGLE.length);
  assert.equal(s2.filter((s) => s.op === 'move').length, SHOVEL.length);
  assert.deepEqual(s1.slice(0, 3), [{ op: 'need', tool: 7 }, { op: 'tool', dir: 'down' }, { op: 'cue', cue: CUE.AutoShovelOn }]);
  assert.deepEqual(s1.slice(-2), [{ op: 'cue', cue: CUE.AutoShovelOff }, { op: 'tool', dir: 'up' }]);
});

test('wait countdown skips the cue for its own length', () => {
  assert.equal(countdownCue(12000, 4), CUE.Seconds15);
  assert.equal(countdownCue(9000, 4), CUE.Seconds10);
  assert.equal(countdownCue(9000, 3), -1);
  assert.equal(countdownCue(4500, 2), -1);
  assert.equal(countdownCue(2500, 1), -1);
  assert.equal(countdownCue(2500, 2), CUE.Three);
  assert.equal(countdownCue(500, 1), CUE.One);
  assert.equal(countdownCue(16000, 4), -1);
});

test('brick commands per step, start / stop sequences and the interpreter blocks', () => {
  const move: Step = { op: 'move', deg: 90, px: 100, turn: 55, drive: 595, leg: true, node: 0, to: 1 };
  assert.deepEqual(stepCommands(move).map((c) => c.payload), [
    [0x14, 3, 2, 595 & 0xff, 595 >> 8],
    [0x14, 2, 2, 55, 0],
    [0x14, 1, 2, 1, 0],
  ]);
  assert.deepEqual(stepCommands({ op: 'tool', dir: 'down' }).map((c) => c.payload.slice(1, 4)), [[10, 2, 2], [1, 2, 4]]);
  assert.deepEqual(stepCommands({ op: 'wait', level: 2, ms: 5000 }).map((c) => c.payload[3]), [50, 2]);
  assert.deepEqual(toolWaitCommands(0).map((c) => c.payload.slice(1, 4)), [[7, 2, 0], [1, 2, 3]]);
  assert.equal(startCommands(7).length, 7);
  assert.deepEqual(stopCommands()[1].payload, [0x21, 0x40 | 7]);
  assert.equal(DONE_CODE.move, 1);
  const b = blocks();
  assert.deepEqual(b.map((x) => [x.sub, x.n]), [[false, 0], [false, 1], [true, 0]]);
});

/** A brick that answers var 30 polls with the command just finished and the tool sensor with `tool`. */
function fakeBrick(tool: { v: number }) {
  let last = 0;
  const vars = new Map<number, number>();
  const log: number[][] = [];
  const send = async (c: { payload: number[] }) => {
    const p = c.payload;
    log.push(p);
    if (p[0] === 0x14) {
      const v = p[3] | (p[4] << 8);
      vars.set(p[1], v);
      if (p[1] === 1 && v) {
        if (v === 3) tool.v = vars.get(7)!; // the player takes the tool off
        last = v === 2 ? 0 : v;
      }
      if (p[1] === 30) last = v;
      return [~0x14 & 0xff];
    }
    if (p[0] === 0x12 && p[1] === 0 && p[2] === 30) return [0xed, last & 0xff, last >> 8];
    if (p[0] === 0x12 && p[1] === 10) return [0xed, tool.v, 0];
    return [0];
  };
  return { send, log };
}

test('runner on a brick: connect reads the tool sensor, disconnect waits on command 3', async () => {
  let t = 0;
  const tool = { v: 6 };
  const cues: number[] = [];
  const b = fakeBrick(tool);
  const r = new Runner({ cue: (n) => cues.push(n), brick: b.send, now: () => t, sleep: async (ms) => void (t += ms) });
  const steps = [...eventSteps(EVENTS.indexOf('ClawConnect'), F), ...eventSteps(EVENTS.indexOf('ClawDisconnect'), F)];
  assert.ok(await r.run(steps));
  assert.deepEqual(cues, [CUE.ClawConnected, CUE.DisconnectClaw, CUE.ClawDisconnected]);
  assert.equal(r.tool, 0);
  assert.ok(b.log.some((p) => p[0] === 0x14 && p[1] === 1 && p[3] === 3), 'command 3 sent');
});

test('runner: an event with the wrong tool says WrongTool and stops', async () => {
  let t = 0;
  const cues: number[] = [];
  const b = fakeBrick({ v: 5 });
  const r = new Runner({ cue: (n) => cues.push(n), brick: b.send, now: () => t, sleep: async (ms) => void (t += ms) });
  r.tool = 5;
  assert.ok(!(await r.run(eventSteps(EVENTS.indexOf('ClawUp1'), F))));
  assert.deepEqual(cues, [CUE.WrongTool]);
  assert.equal(r.error, 'wrong tool');
});

test('runner (simulated) walks every step, counts tacho for the odometer, keeps the tool', async () => {
  let t = 0;
  const cues: number[] = [];
  const r = new Runner({ cue: (n) => cues.push(n), now: () => t, sleep: async (ms) => void (t += ms) });
  const m = emptyMap();
  appendPoint(m, CENTRE.x, CENTRE.y - 50);
  m.nodes[1].type = EVENTS.indexOf('BladeConnect');
  assert.ok(await r.run(plan(m, F)));
  assert.equal(r.tool, 7);
  assert.deepEqual(cues, [CUE.ConnectBlade, CUE.BladeConnected]);
  assert.equal(r.odometer, Math.round(50 * 5.95));
});

test('live drive progress never jumps backward on transient zero or older tacho samples', async () => {
  const samples = [40, 0, 80, 70, 0, 120, 160];
  const progress: number[] = [];
  let clock = 0;
  const r = new Runner({
    cue() {}, now: () => clock,
    sleep: async (ms) => { clock += ms; progress.push(r.progress); },
    brick: async (c) => {
      if (c.payload[0] !== 0x12) return [~c.payload[0] & 0xff];
      const v = samples.length ? samples.shift()! << 3 : (200 << 3) | 1;
      return [0xed, v & 0xff, v >> 8];
    },
  });
  const move: Step = { op: 'move', deg: 0, px: 100, turn: 0, drive: 200, leg: true, node: 0, to: 1 };
  assert.equal(await r.run([move]), true);
  assert.deepEqual(progress, [0.2, 0.2, 0.4, 0.4, 0.4, 0.6, 0.8]);
  assert.equal(r.odometer, 160, 'a dip and recovery must not count the same travel twice');
});

test('transient zero does not end a turn, while the real drive counter reset starts a new phase', async () => {
  const samples = [10, 30, 0, 60, 0, 4, 20, 0, 70];
  const phases: string[] = [];
  const progress: number[] = [];
  const r = new Runner({
    cue() {}, now: () => 0,
    sleep: async () => { phases.push(r.phase); progress.push(r.progress); },
    brick: async (c) => {
      if (c.payload[0] !== 0x12) return [~c.payload[0] & 0xff];
      const v = samples.length ? samples.shift()! << 3 : (200 << 3) | 1;
      return [0xed, v & 0xff, v >> 8];
    },
  });
  const move: Step = { op: 'move', deg: 90, px: 100, turn: 60, drive: 200, leg: true, node: 0, to: 1 };
  assert.equal(await r.run([move]), true);
  assert.deepEqual(phases, ['turn', 'turn', 'turn', 'turn', 'turn', 'drive', 'drive', 'drive', 'drive']);
  assert.deepEqual(progress.slice(5), [0.02, 0.1, 0.1, 0.35]);
  assert.equal(r.odometer, 130);
});
