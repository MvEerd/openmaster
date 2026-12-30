import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Cmds, frame, parseReply, speedNibble } from '../src/brick/protocol.ts';
import { Config } from '../src/formats/ini.ts';
import { decodeBmp } from '../src/formats/bmp.ts';
import { parseTrack } from '../src/engine/mousetrack.ts';
import { existsSync, readFileSync } from 'node:fs';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

test('IR framing matches public RCX frames', () => {
  assert.equal(hex(frame([0x51, 0x02], [0x55, 0xff, 0x00])), '55ff0051ae02fd53ac');
  assert.equal(hex(frame([0x10], [0x55, 0xff, 0x00])), '55ff0010ef10ef');
});

test('radio framing and CyberMaster drive encoding', () => {
  assert.equal(hex(frame(Cmds.sound(2).payload)), 'fe0000ff51ae02fd53ac');
  assert.deepEqual(Cmds.drive(7, -7).payload, [0x41, 0x7f]);
  assert.equal(speedNibble(3), 0x0b);
  assert.equal(speedNibble(-3), 0x03);
  assert.deepEqual(Cmds.on('02').payload, [0x21, 0x85]);
});

test('reply parser finds complemented reply and checks checksum', () => {
  // battery reply: ~0x30 = 0xcf, then 0x10 0x25 (9488 mV), checksum
  const data = [0xcf, 0x10, 0x25];
  const sum = data.reduce((a, b) => a + b) & 0xff;
  const rx = Uint8Array.from([0xfe, 0x00, 0x00, 0xff, ...[...data, sum].flatMap((b) => [b, ~b & 0xff])]);
  assert.deepEqual(parseReply(rx, 0x30, 3), data);
  rx[rx.length - 1] ^= 1;
  assert.equal(parseReply(rx, 0x30, 3), null);
});

test('CConfig parser: sections, quotes, rects, comments', () => {
  const c = Config.parse('; c\r\n[Map]\r\nRect\t= R169, 302, 72, 301\r\nFile = "a;b.mov" ; x\r\nid = 7\r\n');
  assert.deepEqual(c.rect('map', 'rect'), [169, 302, 72, 301]);
  assert.equal(c.str('MAP', 'file'), 'a;b.mov');
  assert.equal(c.num('Map', 'id'), 7);
  assert.deepEqual(c.order, ['Map']);
});

function bmp8(width: number, height: number, pixelData: number[], rle: boolean): ArrayBuffer {
  const pal = 256 * 4;
  const size = 54 + pal + pixelData.length;
  const b = Buffer.alloc(size);
  b.write('BM', 0);
  b.writeUInt32LE(size, 2);
  b.writeUInt32LE(54 + pal, 10);
  b.writeUInt32LE(40, 14);
  b.writeInt32LE(width, 18);
  b.writeInt32LE(height, 22);
  b.writeUInt16LE(1, 26);
  b.writeUInt16LE(8, 28);
  b.writeUInt32LE(rle ? 1 : 0, 30);
  for (let i = 0; i < 256; i++) b.writeUInt32LE(i * 0x010101, 54 + i * 4);
  Buffer.from(pixelData).copy(b, 54 + pal);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
}

test('BMP RLE8 decode keeps palette indices bottom-up', () => {
  // 4x2: bottom row = 3x idx5 + 1x idx9, top row = absolute run 1,2,3,4
  const data = [3, 5, 1, 9, 0, 0, 0, 4, 1, 2, 3, 4, 0, 1];
  const img = decodeBmp(bmp8(4, 2, data, true));
  assert.deepEqual([...img.indices!], [1, 2, 3, 4, 5, 5, 5, 9]);
});

test('BMP 8-bit uncompressed with row padding', () => {
  const data = [7, 8, 0, 0, 1, 2, 0, 0]; // 2x2, rows padded to 4
  const img = decodeBmp(bmp8(2, 2, data, false));
  assert.deepEqual([...img.indices!], [1, 2, 7, 8]);
  assert.equal(img.rgba[0], 1);
});

import { defaultDisks, downloadPlan, mapInputs } from '../src/garage/programs.ts';

test('Command Centre input routing (FUN_00456380)', () => {
  const [threeWheel, fourWheel, track] = defaultDisks();
  assert.deepEqual(mapInputs(track, 0, -0x7fff, false, false), [7, 7, 0]); // up: both drive motors forward
  assert.deepEqual(mapInputs(track, 0x7fff, 0, false, false), [7, -7, 0]); // right: spin
  assert.deepEqual(mapInputs(threeWheel, -0x7fff, -0x7fff, false, false), [4, 7, 0]); // up+left: B 14 -> 7, A 7 - 3
  assert.deepEqual(mapInputs(fourWheel, -0x7fff, 0, false, false), [0, 0, 3]); // left steers motor C at half scale
  assert.deepEqual(mapInputs(track, 0, 0, true, false), [0, 0, 7]);
});

test('Command Centre download plan: task 0 bytecode and blocks', () => {
  const demo = defaultDisks()[0].demo[0]; // steps (0,7,0,4) (7,0,0,4), loop on
  const plan = downloadPlan(demo);
  const header = plan.find((c) => c.payload[0] === 0x25)!;
  // StartTask(1) + 2 x OnWaitDifferent(4 bytes) + Off(2) + StartTask(0) = 14 bytes
  assert.deepEqual(header.payload, [0x25, 0, 0, 0, 14, 0]);
  const block = plan[plan.indexOf(header) + 1];
  assert.deepEqual(block.payload.slice(0, 5), [0x45, 0, 0, 14, 0]);
  assert.deepEqual(block.payload.slice(5, 19), [0x71, 1, 0x53, 0x70, 0xf0, 4, 0x53, 0x7f, 0x00, 4, 0x21, 0x47, 0x71, 0]);
  // Tasks 1 and 2 follow (sensor watcher and dispatcher).
  const headers = plan.filter((c) => c.payload[0] === 0x25).map((c) => c.payload[2]);
  assert.deepEqual(headers, [0, 1, 2]);
});

import { Program as Bytecode } from '../src/brick/compiler.ts';
import { sensorDispatcher, sensorWatcher } from '../src/garage/programs.ts';

test('compiler: If without Else (FUN_100242d0)', () => {
  const b = new Bytecode();
  b.if(9, 0, 0, 2, 0, () => b.op([0x71, 2]));
  assert.deepEqual(b.code, [0x95, 0x42, 0x09, 0x00, 0x00, 0x00, 0x04, 0x00, 0x71, 0x02]);
});

test('compiler: If / Else / EndIf offsets', () => {
  const b = new Bytecode();
  b.if(9, 0, 0, 2, 0, () => b.op([0x71, 2]), () => b.op([0x81, 1]));
  assert.deepEqual(b.code, [0x95, 0x42, 9, 0, 0, 0, 0x07, 0x00, 0x71, 0x02, 0x72, 0x04, 0x00, 0x81, 0x01]);
});

test('compiler: Loop forever and counted Loop (FUN_10024880)', () => {
  const f = new Bytecode();
  f.loop(2, 0, () => f.op([0x51, 1]));
  assert.deepEqual(f.code, [0x51, 0x01, 0x27, 0x83]);
  const c = new Bytecode();
  c.loop(2, 3, () => c.op([0x51, 1]));
  assert.deepEqual(c.code, [0x82, 0x02, 0x03, 0x92, 0x07, 0x00, 0x51, 0x01, 0x72, 0x86, 0x00]);
});

test('compiler: While (FUN_10024c40)', () => {
  const b = new Bytecode();
  b.while(0, 1, 1, 2, 5, () => b.op([0x51, 1]));
  assert.deepEqual(b.code, [0x95, 0x02, 0x00, 0x05, 0x00, 0x01, 0x07, 0x00, 0x51, 0x01, 0x72, 0x8b, 0x00]);
});

test('Command Centre tasks 1 and 2', () => {
  const p = defaultDisks()[2].user[0];
  p.slots[1] = [99, 99, 99, 99, 7, 7, 0, 5]; // a reaction for sensor 1 only
  const w = sensorWatcher(p);
  // 3 x SetVar, then the forever loop with three sensor checks; only slot 1 gets its inner If.
  assert.deepEqual(w.slice(0, 15), [0x14, 10, 10, 0, 0, 0x14, 11, 10, 1, 0, 0x14, 12, 10, 2, 0]);
  assert.deepEqual(w.slice(15, 23), [0x95, 0x42, 0x09, 0x00, 0x00, 0x00, 17, 0x00]); // if sensor0 > 0, else skip 17
  assert.deepEqual(w.slice(23, 28), [0x14, 21, 0, 10, 0]); // var21 = var10
  assert.deepEqual(w.slice(28, 38), [0x95, 0x82, 0x00, 7, 0, 21, 4, 0, 0x71, 2]); // if var21 == 7: StartTask 2
  assert.deepEqual(w.slice(-2), [0x27, 0x80 | (w.length - 15 - 2 + 1)]); // jump back to the loop start
  const d = sensorDispatcher();
  assert.deepEqual(d.slice(0, 2), [0x81, 0]);
  assert.deepEqual(d.slice(2, 12), [0x95, 0x82, 0x00, 7, 0, 21, 4, 0, 0x17, 1]);
  assert.equal(d.length, 2 + 3 * 10);
});

// Needs a file from the disc, so it only runs where a contributor has put one next to the tests.
const pointerTrack = new URL('./local/ga0410.txt', import.meta.url);
test("pointer track marks: ga0410.txt has one 'A' mark (runbut.mov, FUN_00459d10)", { skip: !existsSync(pointerTrack) }, () => {
  const b = readFileSync(pointerTrack);
  const t = parseTrack(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const marks = t.map((p, i) => [i, p.ms, p.mark]).filter((m) => m[2]);
  assert.deepEqual(marks, [[1406, 139231, 0x41]]);
});

test('room cross-fade level (FUN_00409970): elapsed * 256 / ms, over past 255', async () => {
  const { fadeLevel } = await import('../src/engine/transition.ts');
  assert.equal(fadeLevel(0, 300), 0);
  assert.equal(fadeLevel(150, 300), 128);
  assert.equal(fadeLevel(299, 300), 255);
  assert.equal(fadeLevel(300, 300), null);
});

test('Design game list bars slide a quarter of the way per step (FUN_0043de90)', async () => {
  const { slideStep } = await import('../src/colosseum/slide.ts');
  let p: [number, number] = [640, 300];
  let n = 0;
  for (;;) {
    const [x, y, done] = slideStep(p, [45, 80]);
    p = [x, y];
    n++;
    if (done) break;
  }
  assert.deepEqual(p, [45, 80]);
  assert.ok(n > 5 && n < 40);
  assert.deepEqual(slideStep([640, 300], [45, 80]).slice(0, 2), [640 + ((45 - 640) >> 2), 300 + ((80 - 300) >> 2)]);
});
