// Apple Graphics (SMC) decoder: 8-bit palettised, 4x4 blocks, with small caches of recent colour sets.

import type { FrameDecoder } from './decoder.ts';

export class Smc implements FrameDecoder {
  private width: number;
  private height: number;
  private bw: number;
  private bh: number;
  /** Palette indices for the padded picture. */
  private idx: Uint8Array;
  private pair = new Uint8Array(256 * 2);
  private quad = new Uint8Array(256 * 4);
  private octet = new Uint8Array(256 * 8);
  private lut = new Uint32Array(256);
  private rgba: Uint32Array;

  constructor(width: number, height: number, palette: Uint8Array) {
    this.width = width;
    this.height = height;
    this.bw = (width + 3) >> 2;
    this.bh = (height + 3) >> 2;
    this.idx = new Uint8Array(this.bw * 4 * this.bh * 4);
    this.rgba = new Uint32Array(width * height);
    this.setPalette(palette);
  }

  setPalette(palette: Uint8Array): void {
    for (let i = 0; i < 256; i++) this.lut[i] = (0xff000000 | (palette[i * 3 + 2] << 16) | (palette[i * 3 + 1] << 8) | palette[i * 3]) >>> 0;
  }

  decode(d: Uint8Array, out: Uint8ClampedArray): void {
    this.update(d);
    const { width, height, idx, lut, rgba } = this;
    const stride = this.bw * 4;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba[y * width + x] = lut[idx[y * stride + x]];
    out.set(new Uint8Array(rgba.buffer));
  }

  private update(d: Uint8Array): void {
    const { idx, bw, pair, quad, octet } = this;
    const stride = bw * 4;
    const total = bw * this.bh;
    const n = d.length;
    let at = 4, block = 0;
    let pairAt = 0, quadAt = 0, octetAt = 0;
    const origin = (b: number) => Math.floor(b / bw) * 4 * stride + (b % bw) * 4;
    const copyBlock = (from: number, to: number) => {
      const s = origin(from), t = origin(to);
      for (let r = 0; r < 4; r++) idx.copyWithin(t + r * stride, s + r * stride, s + r * stride + 4);
    };
    while (block < total && at < n) {
      const op = d[at++];
      const low = op & 15;
      let count: number;
      switch (op & 0xf0) {
        case 0x00:
        case 0x10: // skip
          block += op & 0x10 ? d[at++] + 1 : low + 1;
          break;
        case 0x20:
        case 0x30: // repeat the previous block
          count = op & 0x10 ? d[at++] + 1 : low + 1;
          if (block < 1) return;
          for (; count > 0 && block < total; count--, block++) copyBlock(block - 1, block);
          break;
        case 0x40:
        case 0x50: // repeat the previous pair of blocks
          count = (op & 0x10 ? d[at++] + 1 : low + 1) * 2;
          if (block < 2) return;
          for (; count > 0 && block < total; count--, block++) copyBlock(block - 2, block);
          break;
        case 0x60:
        case 0x70: { // one colour
          count = op & 0x10 ? d[at++] + 1 : low + 1;
          const c = d[at++];
          for (; count > 0 && block < total; count--, block++) {
            const t = origin(block);
            for (let r = 0; r < 4; r++) idx.fill(c, t + r * stride, t + r * stride + 4);
          }
          break;
        }
        case 0x80:
        case 0x90: { // two colours, one bit per pixel
          count = low + 1;
          let base: number;
          if (op & 0x10) base = d[at++] * 2;
          else {
            base = pairAt * 2;
            pair[base] = d[at++];
            pair[base + 1] = d[at++];
            pairAt = (pairAt + 1) & 255;
          }
          for (; count > 0 && block < total && at + 2 <= n; count--, block++) {
            let flags = (d[at] << 8) | d[at + 1];
            at += 2;
            const t = origin(block);
            for (let r = 0; r < 4; r++) for (let x = 0; x < 4; x++, flags <<= 1) idx[t + r * stride + x] = pair[base + ((flags >> 15) & 1)];
          }
          break;
        }
        case 0xa0:
        case 0xb0: { // four colours, two bits per pixel
          count = low + 1;
          let base: number;
          if (op & 0x10) base = d[at++] * 4;
          else {
            base = quadAt * 4;
            for (let k = 0; k < 4; k++) quad[base + k] = d[at++];
            quadAt = (quadAt + 1) & 255;
          }
          for (; count > 0 && block < total && at + 4 <= n; count--, block++) {
            const t = origin(block);
            for (let r = 0; r < 4; r++) {
              const flags = d[at++];
              for (let x = 0; x < 4; x++) idx[t + r * stride + x] = quad[base + ((flags >> (6 - x * 2)) & 3)];
            }
          }
          break;
        }
        case 0xc0:
        case 0xd0: { // eight colours, three bits per pixel in an interleaved 48-bit layout
          count = low + 1;
          let base: number;
          if (op & 0x10) base = d[at++] * 8;
          else {
            base = octetAt * 8;
            for (let k = 0; k < 8; k++) octet[base + k] = d[at++];
            octetAt = (octetAt + 1) & 255;
          }
          for (; count > 0 && block < total && at + 6 <= n; count--, block++) {
            const v1 = (d[at] << 8) | d[at + 1], v2 = (d[at + 2] << 8) | d[at + 3], v3 = (d[at + 4] << 8) | d[at + 5];
            at += 6;
            const a = ((v1 & 0xfff0) << 8) | (v2 >> 4);
            const b = ((v3 & 0xfff0) << 8) | ((v1 & 0x0f) << 8) | ((v2 & 0x0f) << 4) | (v3 & 0x0f);
            const t = origin(block);
            for (let r = 0; r < 4; r++) {
              const flags = r < 2 ? a : b;
              const shift = r & 1 ? 9 : 21;
              for (let x = 0; x < 4; x++) idx[t + r * stride + x] = octet[base + ((flags >> (shift - x * 3)) & 7)];
            }
          }
          break;
        }
        case 0xe0: // sixteen literal pixels
          count = low + 1;
          for (; count > 0 && block < total && at + 16 <= n; count--, block++) {
            const t = origin(block);
            for (let r = 0; r < 4; r++) for (let x = 0; x < 4; x++) idx[t + r * stride + x] = d[at++];
          }
          break;
        default:
          return;
      }
    }
  }
}
