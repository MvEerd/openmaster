import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CREW, Crew } from '../src/colosseum/crew.ts';

/** rnd that always returns `v` (clamped to the range asked for). */
const fixed = (v: number) => (n: number) => Math.min(v, n - 1);

test('crew: a walker comes in, loops, walks out, and the next one follows (FUN_004733a0)', () => {
  const c = new Crew(fixed(0));
  c.start(false);
  assert.equal(c.state, CREW.wait);
  for (let i = 0; i < 20; i++) assert.deepEqual(c.tick(false, false), {}); // 20 + rnd(20) ticks
  c.tick(false, false); // count goes below 0: walker rnd(3) = 0 is picked
  assert.equal(c.state, CREW.start);
  assert.deepEqual(c.tick(false, false), { play: ['cowalkb1'] });
  assert.deepEqual(c.tick(false, false), {}); // still walking in
  assert.deepEqual(c.tick(true, false), { play: ['cowalkb2'] }); // 30 + rnd(100) loops
  for (let i = 0; i < 30; i++) assert.deepEqual(c.tick(true, false), { play: ['cowalkb2'] });
  assert.deepEqual(c.tick(true, false), { play: ['cowalkb3'] });
  assert.deepEqual(c.tick(true, false), { play: [] });
  assert.equal(c.state, CREW.wait); // 100 + rnd(600) ticks until the next walker
});

test('crew: walker 1 holds its last frame and is counted per tick', () => {
  const c = new Crew(fixed(1));
  c.start(false);
  while (c.state !== CREW.start) c.tick(false, false);
  assert.equal(c.who, 1);
  assert.deepEqual(c.tick(false, false), { play: ['cowalkc1'] });
  assert.deepEqual(c.tick(true, false), { hold: true }); // 550 + rnd(800) = 551 ticks
  let n = 0;
  while (c.state === CREW.idle) {
    c.tick(false, false);
    n++;
  }
  assert.equal(n, 552);
});

test('crew: sent off, the walker leaves and the pending Nav state follows (FUN_00473e70)', () => {
  const c = new Crew(fixed(2));
  c.start(false);
  while (c.state !== CREW.start) c.tick(false, false);
  c.tick(false, false); // walking in
  assert.deepEqual(c.sendOff(2), {});
  assert.deepEqual(c.tick(true, false), { play: ['cowalka3'] });
  assert.deepEqual(c.tick(true, false), { play: [], state: 2 });
  assert.equal(c.state, CREW.off);
  assert.deepEqual(c.sendOff(6), { state: 6 }); // nobody about: at once
});

test('crew: the build panel sends the walker off and keeps the crew away', () => {
  const c = new Crew(fixed(0));
  c.start(true);
  assert.equal(c.state, CREW.off); // not while the panel is up
  c.start(false);
  while (c.state !== CREW.start) c.tick(false, false);
  c.tick(false, false);
  assert.deepEqual(c.tick(true, true), { play: ['cowalkb3'] });
  assert.deepEqual(c.tick(true, true), { play: [], state: undefined });
  assert.equal(c.state, CREW.off);
});
