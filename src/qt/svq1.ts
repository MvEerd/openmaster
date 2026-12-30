/*
 * Sorenson Video 1 (SVQ1) decoder.
 *
 * A TypeScript port of FFmpeg's libavcodec/svq1dec.c:
 *   Copyright (c) 2002 The Xine project
 *   Copyright (c) 2002 The FFmpeg project
 *   (SVQ1 decoder by Mike Melanson and others; ported to FFmpeg by Nick Kurshev)
 *
 * This file is free software; you can redistribute it and/or modify it under the terms of the
 * GNU Lesser General Public License as published by the Free Software Foundation; either
 * version 2.1 of the License, or (at your option) any later version.
 *
 * This file is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without
 * even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
 * Lesser General Public License (LICENSES/LGPL-2.1.txt) for more details.
 *
 * The picture is YUV 4:1:0. Each 16x16 block is a tree of vectors (16x16 down to 4x2), each coded as
 * a mean plus up to six codebook entries; inter frames add that to a motion-compensated prediction.
 */

import type { FrameDecoder } from './decoder.ts';
import { BLOCK_TYPE, FRAME_SIZES, INTER_CODEBOOKS, INTER_MEAN, INTER_MULTISTAGE, INTRA_CODEBOOKS, INTRA_MEAN, INTRA_MULTISTAGE, MOTION } from './svq1-tables.ts';

const SKIP = 0, INTER = 1, INTER_4V = 2, INTRA = 3;

/** A prefix-code tree: node n has children at tree[2n] / tree[2n+1]; a negative entry is ~symbol. */
function buildVlc(pairs: number[], from = 0, count = pairs.length / 2): Int32Array {
  const tree: number[] = [0, 0];
  for (let sym = 0; sym < count; sym++) {
    const code = pairs[(from + sym) * 2], len = pairs[(from + sym) * 2 + 1];
    let node = 0;
    for (let b = len - 1; b >= 0; b--) {
      const slot = node * 2 + ((code >> b) & 1);
      if (b === 0) tree[slot] = ~sym;
      else {
        if (!tree[slot]) {
          tree[slot] = tree.length / 2;
          tree.push(0, 0);
        }
        node = tree[slot];
      }
    }
  }
  return Int32Array.from(tree);
}

const decodeBase64 = (s: string) => {
  const bin = atob(s);
  const out = new Int8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

let tables: {
  blockType: Int32Array;
  motion: Int32Array;
  intraStages: Int32Array[];
  interStages: Int32Array[];
  intraMean: Int32Array;
  interMean: Int32Array;
  intraBooks: Int8Array[];
  interBooks: Int8Array[];
} | null = null;

function init() {
  const six = [0, 1, 2, 3, 4, 5];
  return (tables ??= {
    blockType: buildVlc(BLOCK_TYPE),
    motion: buildVlc(MOTION),
    intraStages: six.map((i) => buildVlc(INTRA_MULTISTAGE, i * 8, 8)),
    interStages: six.map((i) => buildVlc(INTER_MULTISTAGE, i * 8, 8)),
    intraMean: buildVlc(INTRA_MEAN),
    interMean: buildVlc(INTER_MEAN),
    intraBooks: INTRA_CODEBOOKS.map(decodeBase64),
    interBooks: INTER_CODEBOOKS.map(decodeBase64),
  });
}

class Bits {
  private d: Uint8Array;
  private pos = 0;
  constructor(d: Uint8Array) {
    this.d = d;
  }
  get left(): number {
    return this.d.length * 8 - this.pos;
  }
  bit(): number {
    const p = this.pos++;
    return ((this.d[p >> 3] ?? 0) >> (7 - (p & 7))) & 1;
  }
  get(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 2 + this.bit();
    return v;
  }
  skip(n: number): void {
    this.pos += n;
  }
  /** Read one symbol; -1 when the bits are not a valid code. */
  vlc(tree: Int32Array): number {
    let node = 0;
    for (let guard = 0; guard < 32; guard++) {
      const next = tree[node * 2 + this.bit()];
      if (next < 0) return ~next;
      if (next === 0) return -1;
      node = next;
    }
    return -1;
  }
}

interface Vec {
  x: number;
  y: number;
}

interface Plane {
  data: Uint8Array;
  stride: number;
  width: number;
  height: number;
}

const clip255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);
const clip = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const median = (a: number, b: number, c: number) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
const sign6 = (v: number) => (v << 26) >> 26;

export class Svq1 implements FrameDecoder {
  private t = init();
  private width: number;
  private height: number;
  /** The reference picture and a spare, three planes each. */
  private prev: Plane[] | null = null;
  private spare: Plane[] | null = null;
  private lastTempRef = 0xff;
  private list = new Int32Array(63);
  private entries = new Int32Array(6);

  /** Planes of the most recently decoded picture (Y, U, V), for tests. */
  planes: Plane[] | null = null;

  private outWidth: number;
  private outHeight: number;

  constructor(outWidth: number, outHeight: number) {
    this.outWidth = outWidth;
    this.outHeight = outHeight;
    this.width = (outWidth + 3) & ~3;
    this.height = (outHeight + 3) & ~3;
  }

  private allocate(): Plane[] {
    const { width, height } = this;
    const align = (v: number) => (v + 15) & ~15;
    const dims = [[align(width), align(height)], [align(width >> 2), align(height >> 2)], [align(width >> 2), align(height >> 2)]];
    return dims.map(([w, h]) => ({ data: new Uint8Array(w * h), stride: w, width: w, height: h }));
  }

  /** Walk one 16x16 block's vector tree; `inter` adds to what is already in the block. */
  private block(bits: Bits, px: Uint8Array, base: number, pitch: number, inter: boolean, buggy: boolean): boolean {
    const { list, entries, t } = this;
    list[0] = base;
    let m = 1, n = 1, level = 5;
    for (let i = 0; i < n; i++) {
      for (; level > 0; i++) {
        if (i === m) {
          m = n;
          if (--level === 0) break;
        }
        if (!bits.bit()) break;
        list[n++] = list[i];
        list[n++] = list[i] + ((level & 1 ? pitch : 1) << ((level >> 1) + 1));
      }
      const dst = list[i];
      const w = 1 << ((4 + level) >> 1);
      const h = 1 << ((3 + level) >> 1);
      const stages = bits.vlc(inter ? t.interStages[level] : t.intraStages[level]) - 1;
      if (stages === -1) {
        if (!inter) for (let y = 0; y < h; y++) px.fill(0, dst + y * pitch, dst + y * pitch + w);
        continue;
      }
      if (stages < -1 || (stages > 0 && level >= 4)) return false;
      let mean: number;
      if (inter) {
        mean = bits.vlc(t.interMean) - 256;
        if (buggy) {
          if (mean === -128) mean = 128;
          else if (mean === 128) mean = -128;
        }
      } else {
        mean = bits.vlc(t.intraMean);
        if (stages === 0) {
          for (let y = 0; y < h; y++) px.fill(mean, dst + y * pitch, dst + y * pitch + w);
          continue;
        }
      }
      const book = stages > 0 ? (inter ? t.interBooks : t.intraBooks)[level] : null;
      if (stages > 0) {
        const cache = bits.get(4 * stages);
        // Each stage picks one of 16 vectors from its own section of the codebook.
        for (let j = 0; j < stages; j++) entries[j] = ((((cache / 2 ** (4 * (stages - j - 1))) & 15) + 16 * j) << (level + 1)) * 4;
      }
      for (let y = 0, k = 0; y < h; y++) {
        const row = dst + y * pitch;
        for (let x = 0; x < w; x++, k++) {
          let v = mean + (inter ? px[row + x] : 0);
          for (let j = 0; j < stages; j++) v += book![entries[j] + k];
          px[row + x] = clip255(v);
        }
      }
    }
    return true;
  }

  private motionVector(bits: Bits, out: Vec, p0: Vec, p1: Vec, p2: Vec): boolean {
    for (let i = 0; i < 2; i++) {
      let diff = bits.vlc(this.t.motion);
      if (diff < 0) return false;
      if (diff && bits.bit()) diff = -diff;
      if (i === 1) out.y = sign6(diff + median(p0.y, p1.y, p2.y));
      else out.x = sign6(diff + median(p0.x, p1.x, p2.x));
    }
    return true;
  }

  /** Copy a size x size block from the reference with half-pixel interpolation. */
  private predict(cur: Uint8Array, dst: number, ref: Uint8Array, src: number, pitch: number, size: number, half: number): void {
    for (let y = 0; y < size; y++, dst += pitch, src += pitch) {
      switch (half) {
        case 0:
          for (let x = 0; x < size; x++) cur[dst + x] = ref[src + x];
          break;
        case 1:
          for (let x = 0; x < size; x++) cur[dst + x] = (ref[src + x] + ref[src + x + 1] + 1) >> 1;
          break;
        case 2:
          for (let x = 0; x < size; x++) cur[dst + x] = (ref[src + x] + ref[src + x + pitch] + 1) >> 1;
          break;
        default:
          for (let x = 0; x < size; x++) cur[dst + x] = (ref[src + x] + ref[src + x + 1] + ref[src + x + pitch] + ref[src + x + pitch + 1] + 2) >> 2;
      }
    }
  }

  private deltaBlock(bits: Bits, cur: Plane, ref: Plane, motion: Vec[], x: number, y: number, buggy: boolean): boolean {
    const pitch = cur.stride;
    const at = y * pitch + x;
    const type = bits.vlc(this.t.blockType);
    const a = motion[(x >> 3) + 2], b = motion[(x >> 3) + 3];
    if (type === SKIP || type === INTRA) motion[0].x = motion[0].y = a.x = a.y = b.x = b.y = 0;
    switch (type) {
      case SKIP:
        for (let r = 0; r < 16; r++) cur.data.set(ref.data.subarray(at + r * pitch, at + r * pitch + 16), at + r * pitch);
        return true;
      case INTER: {
        const mv: Vec = { x: 0, y: 0 };
        const p0 = motion[0];
        const p1 = y === 0 ? p0 : a;
        const p2 = y === 0 ? p0 : motion[(x >> 3) + 4];
        if (!this.motionVector(bits, mv, p0, p1, p2)) return false;
        motion[0].x = a.x = b.x = mv.x;
        motion[0].y = a.y = b.y = mv.y;
        const mx = clip(mv.x, -2 * x, 2 * (cur.width - x - 16));
        const my = clip(mv.y, -2 * y, 2 * (cur.height - y - 16));
        this.predict(cur.data, at, ref.data, x + (mx >> 1) + (y + (my >> 1)) * pitch, pitch, 16, ((my & 1) << 1) | (mx & 1));
        return this.block(bits, cur.data, at, pitch, true, buggy);
      }
      case INTER_4V: {
        const mv: Vec = { x: 0, y: 0 };
        const first = motion[0];
        // Four vectors, each predicted from its neighbours; the order of updates matters.
        if (!this.motionVector(bits, mv, first, y === 0 ? first : a, y === 0 ? first : motion[(x >> 3) + 4])) return false;
        if (!this.motionVector(bits, motion[0], mv, y === 0 ? mv : b, y === 0 ? mv : motion[(x >> 3) + 4])) return false;
        if (!this.motionVector(bits, a, mv, motion[0], motion[(x >> 3) + 1])) return false;
        if (!this.motionVector(bits, b, mv, motion[0], a)) return false;
        const parts = [mv, motion[0], a, b];
        for (let i = 0; i < 4; i++) {
          const mx = clip(parts[i].x + (i & 1) * 16, -2 * x, 2 * (cur.width - x - 8));
          const my = clip(parts[i].y + (i >> 1) * 16, -2 * y, 2 * (cur.height - y - 8));
          const dst = at + (i & 1) * 8 + (i >> 1) * 8 * pitch;
          this.predict(cur.data, dst, ref.data, x + (mx >> 1) + (y + (my >> 1)) * pitch, pitch, 8, ((my & 1) << 1) | (mx & 1));
        }
        return this.block(bits, cur.data, at, pitch, true, buggy);
      }
      case INTRA:
        return this.block(bits, cur.data, at, pitch, false, false);
      default:
        return false;
    }
  }

  /** Decode one sample into planes; false when the data is unusable (the last picture stays). */
  private frame(input: Uint8Array): boolean {
    let data = input;
    let bits = new Bits(data);
    const code = bits.get(22);
    if (code & ~0x70 || !(code & 0x60)) return false;
    if (code !== 0x20) {
      // Some encoder versions scramble 16 header bytes with later ones.
      if (data.length < 36) return false;
      data = Uint8Array.from(input);
      const w = new DataView(data.buffer);
      for (let i = 0; i < 4; i++) {
        const v = w.getUint32(4 + i * 4, true);
        w.setUint32(4 + i * 4, (((v << 16) | (v >>> 16)) ^ w.getUint32(4 + (7 - i) * 4, true)) >>> 0, true);
      }
      bits = new Bits(data);
      bits.skip(22);
    }
    const tempRef = bits.get(8);
    const buggy = tempRef === 0 && this.lastTempRef === 0;
    this.lastTempRef = tempRef;
    const type = bits.get(2);
    if (type === 3) return false;
    const key = type === 0, nonRef = type === 2;
    let { width, height } = this;
    if (key) {
      if (code === 0x50 || code === 0x60) bits.skip(16); // checksum
      if ((code ^ 0x10) >= 0x50) bits.skip(8 * bits.get(8)); // embedded message
      bits.skip(5);
      const size = bits.get(3);
      if (size === 7) {
        width = bits.get(12);
        height = bits.get(12);
        if (!width || !height) return false;
      } else [width, height] = FRAME_SIZES[size];
    }
    if (bits.bit()) {
      bits.skip(2);
      if (bits.get(2) !== 0) return false;
    }
    if (bits.bit()) {
      bits.skip(8);
      while (bits.bit()) bits.skip(8);
    }
    if (bits.left <= 0) return false;
    if (width !== this.width || height !== this.height) {
      this.width = width;
      this.height = height;
      this.prev = this.spare = null;
    }
    if (!key && !this.prev) return false;

    const cur = this.spare ?? this.allocate();
    this.spare = null;
    for (let i = 0; i < 3; i++) {
      const p = cur[i];
      if (key) {
        for (let y = 0; y < p.height; y += 16) {
          for (let x = 0; x < p.width; x += 16) if (!this.block(bits, p.data, y * p.stride + x, p.stride, false, false)) return this.fail(cur);
        }
      } else {
        const motion: Vec[] = Array.from({ length: (p.width >> 3) + 5 }, () => ({ x: 0, y: 0 }));
        for (let y = 0; y < p.height; y += 16) {
          for (let x = 0; x < p.width; x += 16) if (!this.deltaBlock(bits, p, this.prev![i], motion, x, y, buggy)) return this.fail(cur);
          motion[0].x = motion[0].y = 0;
        }
      }
    }
    this.planes = cur;
    if (nonRef) this.spare = cur;
    else {
      this.spare = this.prev;
      this.prev = cur;
    }
    return true;
  }

  private fail(cur: Plane[]): boolean {
    this.spare = cur;
    return false;
  }

  decode(data: Uint8Array, out: Uint8ClampedArray): void {
    if (!this.frame(data) || !this.planes) return;
    const [Y, U, V] = this.planes;
    const w = Math.min(this.outWidth, this.width), h = Math.min(this.outHeight, this.height);
    // Video-range BT.601; each chroma sample covers 4x4 pixels.
    for (let y = 0; y < h; y++) {
      const yr = y * Y.stride, cr = (y >> 2) * U.stride;
      let o = y * this.outWidth * 4;
      for (let x = 0; x < w; x++, o += 4) {
        const l = 1.164 * (Y.data[yr + x] - 16);
        const u = U.data[cr + (x >> 2)] - 128, v = V.data[cr + (x >> 2)] - 128;
        out[o] = l + 1.596 * v;
        out[o + 1] = l - 0.392 * u - 0.813 * v;
        out[o + 2] = l + 2.017 * u;
        out[o + 3] = 255;
      }
    }
  }
}
