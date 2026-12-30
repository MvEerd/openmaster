// QuickTime Animation (RLE) decoder for 8, 16, 24 and 32-bit movies.
// Every frame is a list of changed lines; each line is a run of skip / repeat / literal codes.

import type { FrameDecoder } from './decoder.ts';

export class QtRle implements FrameDecoder {
  private width: number;
  private height: number;
  private depth: number;
  private pic: Uint32Array;
  private lut: Uint32Array | null = null;

  constructor(width: number, height: number, depth: number, palette?: Uint8Array) {
    this.width = width;
    this.height = height;
    this.depth = depth;
    this.pic = new Uint32Array(width * height).fill(0xff000000);
    if (depth <= 8 && palette) this.setPalette(palette);
  }

  /** Later pictures use the new colours; what is already drawn keeps the old ones. */
  setPalette(palette: Uint8Array): void {
    if (!this.lut) this.lut = new Uint32Array(256);
    for (let i = 0; i < 256; i++) this.lut[i] = (0xff000000 | (palette[i * 3 + 2] << 16) | (palette[i * 3 + 1] << 8) | palette[i * 3]) >>> 0;
  }

  static supports(depth: number): boolean {
    return depth === 8 || depth === 16 || depth === 24 || depth === 32;
  }

  decode(d: Uint8Array, out: Uint8ClampedArray): void {
    this.update(d);
    out.set(new Uint8Array(this.pic.buffer));
  }

  private update(d: Uint8Array): void {
    const { width, height, depth, pic, lut } = this;
    if (d.length < 8) return;
    let at = 4;
    const header = (d[at] << 8) | d[at + 1];
    at += 2;
    let start = 0, lines = height;
    if (header & 8) {
      if (d.length < 14) return;
      start = (d[at] << 8) | d[at + 1];
      lines = (d[at + 4] << 8) | d[at + 5];
      at += 8;
      if (lines > height - start) return;
    }
    const n = d.length;
    // 8-bit movies code pixels in groups of four; the deeper formats code single pixels.
    const unit = depth === 8 ? 4 : 1;
    const bytes = depth === 8 ? 1 : depth >> 3;
    const pixel = (): number => {
      if (depth === 8) return lut![d[at++]];
      if (depth === 16) {
        const v = (d[at] << 8) | d[at + 1];
        at += 2;
        const r = (v >> 10) & 31, g = (v >> 5) & 31, b = v & 31;
        return (0xff000000 | (((b << 3) | (b >> 2)) << 16) | (((g << 3) | (g >> 2)) << 8) | (r << 3) | (r >> 2)) >>> 0;
      }
      if (depth === 32) at++; // alpha is not used; overlays are keyed on pure red
      const v = (0xff000000 | (d[at + 2] << 16) | (d[at + 1] << 8) | d[at]) >>> 0;
      at += 3;
      return v;
    };
    const group = new Uint32Array(4);
    for (let y = start; y < start + lines && at < n; y++) {
      const row = y * width, rowEnd = row + width;
      let x = row + (d[at++] - 1) * unit;
      for (;;) {
        if (at >= n) return;
        const code = (d[at++] << 24) >> 24;
        if (code === -1) break;
        if (code === 0) {
          x += (d[at++] - 1) * unit;
        } else if (code < 0) {
          if (at + unit * bytes > n) return;
          for (let k = 0; k < unit; k++) group[k] = pixel();
          for (let r = -code; r > 0; r--) {
            for (let k = 0; k < unit; k++, x++) if (x >= row && x < rowEnd) pic[x] = group[k];
          }
        } else {
          const count = code * unit;
          if (at + count * bytes > n) return;
          for (let k = 0; k < count; k++, x++) {
            const v = pixel();
            if (x >= row && x < rowEnd) pic[x] = v;
          }
        }
      }
    }
  }
}
