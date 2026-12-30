// Cinepak (cvid) video decoder, written from the published description of the bitstream.
// Output is RGBA; pictures persist between frames because inter frames only repaint changed blocks.

import type { FrameDecoder } from './decoder.ts';

const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

export class Cinepak implements FrameDecoder {
  private pw: number;
  private ph: number;
  /** Padded picture (width and height rounded up to 4), one little-endian RGBA word per pixel. */
  private pic: Uint32Array;
  /** Per strip: 256 entries of 4 pixels for the detailed (V4) and the smooth (V1) codebook. */
  private v4: Uint32Array[] = [];
  private v1: Uint32Array[] = [];
  private lut: Uint32Array | null = null;
  private width: number;
  private height: number;

  constructor(width: number, height: number, palette?: Uint8Array) {
    this.width = width;
    this.height = height;
    this.pw = (width + 3) & ~3;
    this.ph = (height + 3) & ~3;
    this.pic = new Uint32Array(this.pw * this.ph).fill(0xff000000);
    if (palette) this.setPalette(palette);
  }

  setPalette(palette: Uint8Array): void {
    if (!this.lut) this.lut = new Uint32Array(256);
    for (let i = 0; i < 256; i++) this.lut[i] = (0xff000000 | (palette[i * 3 + 2] << 16) | (palette[i * 3 + 1] << 8) | palette[i * 3]) >>> 0;
  }

  private codebook(book: Uint32Array, id: number, d: Uint8Array, at: number, end: number): void {
    const n = id & 4 ? 4 : 6;
    let flag = 0, mask = 0;
    for (let i = 0; i < 256; i++) {
      if (id & 1) {
        mask >>>= 1;
        if (!mask) {
          if (at + 4 > end) return;
          flag = ((d[at] << 24) | (d[at + 1] << 16) | (d[at + 2] << 8) | d[at + 3]) >>> 0;
          at += 4;
          mask = 0x80000000;
        }
      }
      if (id & 1 && !(flag & mask)) continue;
      if (at + n > end) return;
      const o = i * 4;
      if (this.lut) {
        for (let k = 0; k < 4; k++) book[o + k] = this.lut[d[at + k]];
      } else if (n === 4) {
        for (let k = 0; k < 4; k++) book[o + k] = (0xff000000 | (d[at + k] * 0x010101)) >>> 0;
      } else {
        const u = (d[at + 4] << 24) >> 24, v = (d[at + 5] << 24) >> 24;
        for (let k = 0; k < 4; k++) {
          const y = d[at + k];
          const r = clamp(y + v * 2), g = clamp(y - ((u / 2) | 0) - v), b = clamp(y + u * 2);
          book[o + k] = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
        }
      }
      at += n;
    }
  }

  private vectors(strip: number, id: number, y0: number, y1: number, d: Uint8Array, at: number, end: number): void {
    const { pic, pw } = this;
    const v4 = this.v4[strip], v1 = this.v1[strip];
    let flag = 0, mask = 0;
    const bit = (): number => {
      mask >>>= 1;
      if (!mask) {
        if (at + 4 > end) return -1;
        flag = ((d[at] << 24) | (d[at + 1] << 16) | (d[at + 2] << 8) | d[at + 3]) >>> 0;
        at += 4;
        mask = 0x80000000;
      }
      return flag & mask ? 1 : 0;
    };
    for (let y = y0; y < y1; y += 4) {
      const r0 = y * pw, r1 = r0 + pw, r2 = r1 + pw, r3 = r2 + pw;
      for (let x = 0; x < pw; x += 4) {
        if (id & 1) {
          const coded = bit();
          if (coded < 0) return;
          if (!coded) continue;
        }
        let detailed = 0;
        if (!(id & 2)) {
          detailed = bit();
          if (detailed < 0) return;
        }
        if (!detailed) {
          if (at >= end) return;
          const o = d[at++] * 4;
          const a = v1[o], b = v1[o + 1], c = v1[o + 2], e = v1[o + 3];
          pic[r0 + x] = pic[r0 + x + 1] = pic[r1 + x] = pic[r1 + x + 1] = a;
          pic[r0 + x + 2] = pic[r0 + x + 3] = pic[r1 + x + 2] = pic[r1 + x + 3] = b;
          pic[r2 + x] = pic[r2 + x + 1] = pic[r3 + x] = pic[r3 + x + 1] = c;
          pic[r2 + x + 2] = pic[r2 + x + 3] = pic[r3 + x + 2] = pic[r3 + x + 3] = e;
        } else {
          if (at + 4 > end) return;
          let o = d[at++] * 4;
          pic[r0 + x] = v4[o]; pic[r0 + x + 1] = v4[o + 1]; pic[r1 + x] = v4[o + 2]; pic[r1 + x + 1] = v4[o + 3];
          o = d[at++] * 4;
          pic[r0 + x + 2] = v4[o]; pic[r0 + x + 3] = v4[o + 1]; pic[r1 + x + 2] = v4[o + 2]; pic[r1 + x + 3] = v4[o + 3];
          o = d[at++] * 4;
          pic[r2 + x] = v4[o]; pic[r2 + x + 1] = v4[o + 1]; pic[r3 + x] = v4[o + 2]; pic[r3 + x + 1] = v4[o + 3];
          o = d[at++] * 4;
          pic[r2 + x + 2] = v4[o]; pic[r2 + x + 3] = v4[o + 1]; pic[r3 + x + 2] = v4[o + 2]; pic[r3 + x + 3] = v4[o + 3];
        }
      }
    }
  }

  decode(d: Uint8Array, out: Uint8ClampedArray): void {
    if (d.length >= 10) {
      const flags = d[0];
      const strips = Math.min((d[8] << 8) | d[9], 32);
      let at = 10, y0 = 0;
      for (let i = 0; i < strips && at + 12 <= d.length; i++) {
        if (!this.v4[i]) {
          this.v4[i] = new Uint32Array(1024).fill(0xff000000);
          this.v1[i] = new Uint32Array(1024).fill(0xff000000);
        }
        // Unless the frame says otherwise, a strip starts from the codebooks of the strip above it.
        if (i > 0 && !(flags & 1)) {
          this.v4[i].set(this.v4[i - 1]);
          this.v1[i].set(this.v1[i - 1]);
        }
        const size = (d[at + 1] << 16) | (d[at + 2] << 8) | d[at + 3];
        const y1 = Math.min(this.ph, y0 + ((d[at + 8] << 8) | d[at + 9]));
        const end = Math.min(d.length, at + Math.max(12, size));
        let c = at + 12;
        while (c + 4 <= end) {
          const id = d[c];
          const csize = (d[c + 1] << 16) | (d[c + 2] << 8) | d[c + 3];
          if (csize < 4) break;
          const cend = Math.min(end, c + csize);
          if (id >= 0x20 && id <= 0x27) this.codebook(id & 2 ? this.v1[i] : this.v4[i], id, d, c + 4, cend);
          else if (id >= 0x30 && id <= 0x32) this.vectors(i, id, y0, y1, d, c + 4, cend);
          c += csize;
        }
        at = end;
        y0 = y1;
      }
    }
    const { width, height, pw, pic } = this;
    const bytes = new Uint8Array(pic.buffer);
    if (pw === width) out.set(bytes.subarray(0, width * height * 4));
    else for (let y = 0; y < height; y++) out.set(bytes.subarray(y * pw * 4, (y * pw + width) * 4), y * width * 4);
  }
}
