import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_FORMAT, Joystick, scaleAxis } from '../src/engine/joystick.ts';
import type { PadLike } from '../src/engine/joystick.ts';
import { Driver } from '../src/colosseum/robot.ts';

const COLOSSEUM = { min: -7, max: 7, saturation: 1500, deadZone: 9000 };
const COMMAND = { min: -0x7fff, max: 0x7fff, saturation: 9000, deadZone: 1500 };

test('axis scaling: dead zone 15 %, saturation 90 %, linear in between', () => {
  assert.equal(scaleAxis(0.1, DEFAULT_FORMAT), 0);
  assert.equal(scaleAxis(-0.15, DEFAULT_FORMAT), 0);
  assert.equal(scaleAxis(0.9, DEFAULT_FORMAT), 7);
  assert.equal(scaleAxis(-1, DEFAULT_FORMAT), -7);
  assert.equal(scaleAxis(0.525, DEFAULT_FORMAT), 4); // halfway: 3.5 rounds up
  assert.equal(scaleAxis(1, COMMAND), 0x7fff);
  assert.equal(scaleAxis(-0.95, COMMAND), -0x7fff);
});

test('axis scaling: saturation inside the dead zone reads all or nothing', () => {
  assert.equal(scaleAxis(0.85, COLOSSEUM), 0);
  assert.equal(scaleAxis(0.95, COLOSSEUM), 7);
  assert.equal(scaleAxis(-0.95, COLOSSEUM), -7);
});

function pad(x: number, y: number, ...down: number[]): PadLike {
  return { connected: true, axes: [x, y], buttons: [0, 1, 2].map((i) => ({ pressed: down.includes(i) })) };
}

test('joystick: changes and button edges since the last poll', () => {
  let pads: (PadLike | null)[] = [null];
  const j = new Joystick(DEFAULT_FORMAT, () => pads);
  j.poll();
  assert.deepEqual([j.x, j.y, j.xChanged, j.held(0)], [0, 0, false, false]);

  pads = [null, pad(1, 0, 0)];
  j.poll();
  assert.deepEqual([j.x, j.y, j.xChanged, j.yChanged], [7, 0, true, false]);
  assert.ok(j.pressed(0) && j.held(0) && !j.released(0));

  j.poll();
  assert.ok(!j.xChanged && !j.pressed(0) && j.held(0));

  pads = [pad(0, -1)];
  j.poll();
  assert.deepEqual([j.x, j.y, j.xChanged, j.yChanged], [0, -7, true, true]);
  assert.ok(j.released(0) && !j.held(0));

  pads = [];
  j.poll();
  assert.deepEqual([j.x, j.y, j.yChanged], [0, 0, true]);
});

test('two-player driving: a joystick off centre sets X/Y directly', () => {
  const d = new Driver();
  const none = { up: false, down: false, left: false, right: false };
  assert.deepEqual(d.step({ ...none, up: true }, { x: 7, y: 0 }), [7, -7]);
  assert.deepEqual([d.x, d.y], [7, 0]);
  // Centred again, the arrows take over from where the stick left X/Y.
  d.step(none, { x: 0, y: 0 });
  assert.equal(d.x, 3);
});
