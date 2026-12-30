import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseModule } from '../src/build/module.ts';
import type { TroubleModule } from '../src/build/module.ts';
import { BTN, TroubleGraph } from '../src/build/trouble.ts';
import type { TroubleMedia } from '../src/build/trouble.ts';

const BUILD = `LEGOModule 1001 0102 "Test Building Instruction"
[ "Robot" , "Gladiator" ]
{
	""
	"shared\\build\\crsh001b.mov"
	"shared\\build\\crsh001t.mov"
	""
	,
	"shared\\build\\crsh002i.mov"
	"shared\\build\\crsh002b.mov"
	""
	"8482-0001-0000-0000-0011-0001" 256 162 160 240
}`;

const AXLE = `LEGOModule 1002 0102 "Black Axle"
{
	1  0006 "shared\\trouble\\crsh011c.mov" "shared\\trouble\\cp0101.wav" ,
	2  0006 "shared\\trouble\\cp0102.mov" "shared\\trouble\\cp0102.wav" ,
	3  0004 "shared\\trouble\\cp0111cr.mov" "shared\\trouble\\cp0111.wav" 5 ,
	4  0001 ,
	5  0001
}
[
	l 1 0 2 ,
	l 2 3 0 ,
	l 3 5 4 ,
	s 1 ,
	a 5 ,
	c 4
]`;

test('LEGOModule 1001: tags, steps, check spot', () => {
  const m = parseModule(BUILD);
  assert.equal(m.kind, 1001);
  if (m.kind !== 1001) return;
  assert.deepEqual(m.tags, ['Robot', 'Gladiator']);
  assert.equal(m.steps.length, 2);
  assert.equal(m.steps[0].build, 'shared/build/crsh001b.mov');
  assert.equal(m.steps[0].turn, 'shared/build/crsh001t.mov');
  assert.equal(m.steps[0].spot, null);
  assert.equal(m.steps[1].intro, 'shared/build/crsh002i.mov');
  assert.equal(m.steps[1].check, '8482-0001-0000-0000-0011-0001');
  assert.deepEqual(m.steps[1].spot, { x: 256, y: 162, w: 160, h: 240 });
});

test('LEGOModule 1002: nodes, links, start / accept / cancel', () => {
  const m = parseModule(AXLE) as TroubleModule;
  assert.equal(m.kind, 1002);
  assert.equal(m.nodes.size, 5);
  assert.deepEqual(
    { ...m.nodes.get(3)!, args: m.nodes.get(3)!.args },
    { id: 3, type: 4, args: ['shared/trouble/cp0111cr.mov', 'shared/trouble/cp0111.wav', 5], yes: 5, next: 4 },
  );
  assert.equal(m.nodes.get(1)!.type, 6);
  assert.deepEqual([m.start, m.accept, m.cancel], [1, 5, 4]);
});

function fakeMedia() {
  const state = { t: 0, sound: false, movieEnded: false, movies: [] as (string | null)[], sounds: [] as string[] };
  const media: TroubleMedia = {
    showMovie: (p) => {
      state.movies.push(p);
      state.movieEnded = false;
    },
    movieEnded: () => state.movieEnded,
    playSound: (p) => {
      state.sounds.push(p);
      state.sound = true;
    },
    soundPlaying: () => state.sound,
    stopSound: () => (state.sound = false),
    now: () => state.t,
    loadModule: async () => {
      throw new Error('none');
    },
  };
  return { state, media };
}

test('troubleshooting graph: type 6 runs on, type 4 asks ✓ / ✗', () => {
  const { state, media } = fakeMedia();
  const g = new TroubleGraph(parseModule(AXLE) as TroubleModule, media);
  g.start();
  assert.equal(g.node!.id, 1);
  assert.equal(g.enabled(BTN.yes), false); // node 1 has no ✓ link
  // Type 6 moves on once its movie and narration have both finished.
  state.sound = false;
  g.tick();
  assert.equal(g.node!.id, 1);
  state.movieEnded = true;
  g.tick();
  g.tick();
  assert.equal(g.node!.id, 2);
  assert.equal(g.enabled(BTN.yes), true);
  g.yes();
  g.tick();
  assert.equal(g.node!.id, 3);
  g.tick(); // asks the question
  assert.equal(state.sounds.at(-1), 'shared/trouble/cp0111.wav');
  assert.equal(g.enabled(BTN.no), true);
  g.no();
  g.tick();
  assert.equal(g.node!.id, 4);
  assert.equal(g.result, -1);
});

test('troubleshooting graph: ✓ on the question reaches the accept node', () => {
  const { state, media } = fakeMedia();
  const g = new TroubleGraph(parseModule(AXLE) as TroubleModule, media);
  g.start();
  state.movieEnded = true;
  state.sound = false;
  g.tick();
  g.tick();
  g.yes();
  g.tick();
  g.tick();
  g.yes();
  g.tick();
  assert.equal(g.result, 1);
});
