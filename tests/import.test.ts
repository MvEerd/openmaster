// Disc reading and media decoding, exercised with hand-built inputs (no game data in the repo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Iso } from '../src/import/iso9660.ts';
import { Cabinet } from '../src/import/ishield.ts';
import { bytesSource } from '../src/import/source.ts';
import { decodeWav } from '../src/formats/wav.ts';
import { decodeIma4, decodeImaWav } from '../src/qt/adpcm.ts';
import { Cinepak } from '../src/qt/cinepak.ts';
import { QtRle } from '../src/qt/qtrle.ts';
import { Smc } from '../src/qt/smc.ts';

/** One ISO 9660 directory record. */
function record(name: string, lba: number, size: number, dir: boolean): Uint8Array {
  const len = 33 + name.length + ((33 + name.length) & 1);
  const r = new Uint8Array(len);
  const dv = new DataView(r.buffer);
  r[0] = len;
  dv.setUint32(2, lba, true);
  dv.setUint32(10, size, true);
  r[25] = dir ? 2 : 0;
  r[32] = name.length;
  for (let i = 0; i < name.length; i++) r[33 + i] = name.charCodeAt(i);
  return r;
}

function directory(...records: Uint8Array[]): Uint8Array {
  const d = new Uint8Array(2048);
  let o = 0;
  for (const r of records) {
    d.set(r, o);
    o += r.length;
  }
  return d;
}

function tinyIso(): Uint8Array {
  const img = new Uint8Array(22 * 2048);
  const pvd = img.subarray(16 * 2048);
  pvd[0] = 1;
  pvd.set(new TextEncoder().encode('CD001'), 1);
  pvd.set(new TextEncoder().encode('TESTDISC'.padEnd(32)), 40);
  pvd.set(record('\0', 18, 2048, true), 156);
  img.set(directory(record('\0', 18, 2048, true), record('\x01', 18, 2048, true), record('README.TXT;1', 20, 5, false), record('CITY', 19, 2048, true)), 18 * 2048);
  img.set(directory(record('\0', 19, 2048, true), record('\x01', 18, 2048, true), record('MAIN.BMP;1', 21, 3, false)), 19 * 2048);
  img.set(new TextEncoder().encode('hello'), 20 * 2048);
  img.set([1, 2, 3], 21 * 2048);
  return img;
}

test('ISO 9660: lists nested files with lower-case paths and reads them', async () => {
  const iso = await Iso.open(bytesSource(tinyIso()));
  assert.equal(iso.volume, 'TESTDISC');
  assert.deepEqual(iso.files.map((f) => f.path).sort(), ['city/main.bmp', 'readme.txt']);
  assert.equal(new TextDecoder().decode(await iso.read(iso.find('README.TXT')!)), 'hello');
  assert.deepEqual([...(await iso.read(iso.find('city/main.bmp')!))], [1, 2, 3]);
});

test('ISO 9660: raw 2352-byte sector images are read too', async () => {
  const cooked = tinyIso();
  const raw = new Uint8Array((cooked.length / 2048) * 2352);
  for (let s = 0; s < cooked.length / 2048; s++) raw.set(cooked.subarray(s * 2048, (s + 1) * 2048), s * 2352 + 16);
  const iso = await Iso.open(bytesSource(raw));
  assert.equal(new TextDecoder().decode(await iso.read(iso.find('readme.txt')!)), 'hello');
});

test('ISO 9660 and InstallShield readers reject other files', async () => {
  await assert.rejects(Iso.open(bytesSource(new Uint8Array(40 * 2048))), /ISO 9660/);
  assert.throws(() => new Cabinet(new Uint8Array(1024)), /InstallShield/);
});

test('WAV: 16-bit PCM', () => {
  const b = new Uint8Array(44 + 4);
  const dv = new DataView(b.buffer);
  b.set(new TextEncoder().encode('RIFF'), 0);
  b.set(new TextEncoder().encode('WAVEfmt '), 8);
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, 22050, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  b.set(new TextEncoder().encode('data'), 36);
  dv.setUint32(40, 4, true);
  dv.setInt16(44, 16384, true);
  dv.setInt16(46, -32768, true);
  const pcm = decodeWav(b)!;
  assert.equal(pcm.rate, 22050);
  assert.deepEqual([...pcm.channels[0]], [0.5, -1]);
});

test('IMA ADPCM: block and packet state, and the first steps', () => {
  // WAV block: predictor 1000, step index 0, then nibbles 0x7 (+11) and 0xF (-13 at step 8... index moved by +8).
  const block = new Uint8Array(8);
  new DataView(block.buffer).setInt16(0, 1000, true);
  block[4] = 0xf7;
  const out = decodeImaWav(block, 1, 8)[0];
  assert.equal(out.length, 9);
  assert.equal(Math.round(out[0] * 32768), 1000);
  assert.equal(Math.round(out[1] * 32768), 1011); // step 7: 0 + 7 + 3 + 1
  assert.equal(Math.round(out[2] * 32768), 1011 - 30); // index 8 -> step 16: 2 + 16 + 8 + 4
  // QuickTime packet: the top 9 bits are the predictor, the low 7 the step index.
  const packet = new Uint8Array(34);
  packet[0] = 0x10;
  packet[1] = 0x00;
  const q = decodeIma4(packet, 1)[0];
  assert.equal(q.length, 64);
  assert.equal(Math.round(q[0] * 32768), 0x1000); // nibble 0 adds step >> 3 = 0
});

test('QuickTime Animation: skip, repeat and literal runs (24-bit)', () => {
  const dec = new QtRle(4, 2, 24);
  const frame = [
    0, 0, 0, 0, // chunk size (unused)
    0, 0, // header: whole picture
    1, 0xfe, 10, 20, 30, 2, 1, 2, 3, 4, 5, 6, 0xff, // line 0: two of (10,20,30), then two literals
    2, 1, 9, 9, 9, 0xff, // line 1: skip one pixel, one literal
  ];
  const out = new Uint8ClampedArray(4 * 2 * 4);
  dec.decode(Uint8Array.from(frame), out);
  assert.deepEqual([...out.slice(0, 16)], [10, 20, 30, 255, 10, 20, 30, 255, 1, 2, 3, 255, 4, 5, 6, 255]);
  assert.deepEqual([...out.slice(16, 24)], [0, 0, 0, 255, 9, 9, 9, 255]);
});

test('Cinepak: a greyscale intra frame from one smooth-codebook entry', () => {
  const dec = new Cinepak(4, 4);
  const frame = [
    0, 0, 0, 35, 0, 4, 0, 4, 0, 1, // frame: flags, length, 4x4, one strip
    0x10, 0, 0, 25, 0, 0, 0, 0, 0, 4, 0, 4, // strip: intra, size, rectangle
    0x26, 0, 0, 8, 10, 20, 30, 40, // smooth codebook, greyscale: entry 0
    0x32, 0, 0, 5, 0, // every block uses the smooth codebook: block 0 -> entry 0
  ];
  const out = new Uint8ClampedArray(64);
  dec.decode(Uint8Array.from(frame), out);
  const grey = (x: number, y: number) => out[(y * 4 + x) * 4];
  assert.deepEqual([grey(0, 0), grey(1, 1), grey(2, 0), grey(3, 1), grey(0, 2), grey(1, 3), grey(2, 2), grey(3, 3)], [10, 10, 20, 20, 30, 30, 40, 40]);
  assert.equal(out[3], 255);
});

test('Apple Graphics: one-colour fill, then a repeat of the previous block', () => {
  const palette = new Uint8Array(768);
  palette.set([200, 100, 50], 5 * 3);
  const dec = new Smc(8, 4, palette);
  const out = new Uint8ClampedArray(8 * 4 * 4);
  dec.decode(Uint8Array.from([0, 0, 0, 7, 0x60, 5, 0x20]), out);
  assert.deepEqual([...out.slice(0, 4)], [200, 100, 50, 255]);
  assert.deepEqual([...out.slice(out.length - 4)], [200, 100, 50, 255]);
});

test('Sorenson Video 1: junk input is ignored without throwing', async () => {
  const { Svq1 } = await import('../src/qt/svq1.ts');
  const dec = new Svq1(32, 32);
  const out = new Uint8ClampedArray(32 * 32 * 4);
  dec.decode(new Uint8Array(64).fill(0xff), out);
  dec.decode(Uint8Array.from([0, 0x80, 0, 0, 0, 0]), out);
  assert.equal(dec.planes, null);
});
