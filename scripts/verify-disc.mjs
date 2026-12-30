#!/usr/bin/env node
// Contributor check, run against YOUR OWN disc image (nothing from it is stored in the repository):
//
//   node scripts/verify-disc.mjs <disc.iso> [--frames 40] [--only cvid]
//
// Reads the image with the same code the browser uses, then decodes the first frames of every
// movie and compares them with ffmpeg's output (ffmpeg must be on PATH). Reports any difference.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Iso } from '../src/import/iso9660.ts';
import { Cabinet } from '../src/import/ishield.ts';
import { parseMovie } from '../src/qt/mov.ts';
import { createDecoder } from '../src/qt/decoder.ts';

const [image, ...rest] = process.argv.slice(2);
if (!image) {
  console.error('usage: node scripts/verify-disc.mjs <disc.iso> [--frames n] [--only codec]');
  process.exit(2);
}
const opt = (name, fallback) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : fallback);
const frames = Number(opt('--frames', 40));
const only = opt('--only', '');

const fd = fs.openSync(image, 'r');
const iso = await Iso.open({
  size: fs.fstatSync(fd).size,
  read: async (offset, length) => {
    const b = Buffer.alloc(length);
    fs.readSync(fd, b, 0, length, offset);
    return new Uint8Array(b.buffer, b.byteOffset, length);
  },
});
console.log(`disc "${iso.volume}": ${iso.files.length} files`);
const movies = [];
for (const f of iso.files) if (f.path.endsWith('.mov') && !f.path.startsWith('qt301')) movies.push([f.path, () => iso.read(f)]);
const cabFile = iso.find('data1.cab');
if (cabFile) {
  const cab = new Cabinet(await iso.read(cabFile));
  console.log(`data1.cab: ${cab.files.length} files`);
  for (const f of cab.files) if (f.path.endsWith('.mov')) movies.push([`cab:${f.path}`, async () => cab.read(f)]);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'openmaster-'));
const stats = {};
let bad = 0;
for (const [name, read] of movies) {
  const bytes = await read();
  let movie;
  try {
    movie = parseMovie(bytes);
  } catch (e) {
    console.log(`PARSE  ${name}: ${e.message}`);
    bad++;
    continue;
  }
  const all = movie.tracks.filter((t) => t.kind === 'video');
  for (let ti = 0; ti < all.length; ti++) {
    const t = all[ti];
    const key = `${t.codec.trim()}/${t.depth}`;
    const s = (stats[key] ||= { movies: 0, exact: 0, unsupported: 0, differ: 0 });
    if (only && t.codec.trim() !== only) continue;
    s.movies++;
    const dec = createDecoder(t);
    if (!dec) {
      s.unsupported++;
      continue;
    }
    const n = Math.min(frames, t.samples.length);
    const src = path.join(tmp, 'in.mov');
    const ref = path.join(tmp, 'ref.raw');
    fs.writeFileSync(src, bytes);
    try {
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-ignore_editlist', '1', '-i', src, '-map', `0:v:${ti}`, '-fps_mode', 'passthrough', '-frames:v', String(n), '-f', 'rawvideo', '-pix_fmt', 'rgba', ref]);
    } catch {
      continue;
    }
    if (dec.planes !== undefined) {
      // Sorenson: compare the decoder's own YUV planes, so colour conversion doesn't enter into it.
      const w = (t.width + 3) & ~3, h = (t.height + 3) & ~3, cw = w >> 2, ch = h >> 2;
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-ignore_editlist', '1', '-i', src, '-map', `0:v:${ti}`, '-fps_mode', 'passthrough', '-frames:v', String(n), '-f', 'rawvideo', '-pix_fmt', 'yuv410p', ref]);
      const want = fs.readFileSync(ref);
      const out = new Uint8ClampedArray(t.width * t.height * 4);
      let o = 0, worst = 0;
      for (let i = 0; i < n && o + w * h + 2 * cw * ch <= want.length; i++) {
        const smp = t.samples[i];
        dec.decode(bytes.subarray(smp.offset, smp.offset + smp.size), out);
        for (const [p, pw, ph] of [[dec.planes[0], w, h], [dec.planes[1], cw, ch], [dec.planes[2], cw, ch]]) {
          for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) worst = Math.max(worst, Math.abs(p.data[y * p.stride + x] - want[o++]));
        }
      }
      if (worst) {
        s.differ++;
        bad++;
        console.log(`DIFFER ${name} track ${ti} (${key}): max ${worst}`);
      } else s.exact++;
      continue;
    }
    const want = fs.readFileSync(ref);
    const size = t.width * t.height * 4;
    const out = new Uint8ClampedArray(size);
    let desc = t.samples[0].desc, worst = 0, first = -1;
    for (let i = 0; i < n && (i + 1) * size <= want.length; i++) {
      const smp = t.samples[i];
      if (smp.desc !== desc) {
        desc = smp.desc;
        if (t.palettes?.[desc]) dec.setPalette?.(t.palettes[desc]);
      }
      dec.decode(bytes.subarray(smp.offset, smp.offset + smp.size), out);
      // ffmpeg applies a movie's last palette to every frame; this decoder follows each sample's own
      // description, as QuickTime did. Only compare frames where the two agree on the palette.
      if (t.palettes && t.palettes.length > 1 && desc !== t.palettes.length - 1) continue;
      for (let k = 0; k < size; k++) {
        if ((k & 3) === 3) continue;
        const d = Math.abs(out[k] - want[i * size + k]);
        if (d > worst) {
          worst = d;
          if (first < 0) first = i;
        }
      }
    }
    if (worst) {
      s.differ++;
      bad++;
      console.log(`DIFFER ${name} track ${ti} (${key}): max ${worst} from frame ${first}`);
    } else s.exact++;
  }
}
fs.rmSync(tmp, { recursive: true, force: true });
console.table(stats);
process.exit(bad ? 1 : 0);
