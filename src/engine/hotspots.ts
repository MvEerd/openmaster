// Mask-driven hotspot buttons, as built by Cybermas.exe FUN_0046b080 (class vtable 0x491d98).
// Each table entry is 8 ints: normal-frame src x,y; hover-frame src x,y; width, height; dest x,y.
// An all-zero entry is a hotspot with no art (only the mask id matters).

import { HitMask } from './widgets';

export type ButtonEntry = [number, number, number, number, number, number, number, number];

export class HotspotSet {
  hover = 0;
  constructor(
    public mask: HitMask,
    /** entries[i] belongs to mask id i + 1 */
    public entries: ButtonEntry[],
    public art?: ImageBitmap,
  ) {}

  /** Update hover from the mouse; returns the id under it (0 = none). */
  update(x: number, y: number): number {
    const id = this.mask.at(x, y);
    this.hover = id > 0 && id <= this.entries.length ? id : 0;
    return this.hover;
  }

  draw(g: CanvasRenderingContext2D, pressed = 0): void {
    if (!this.art) return;
    this.entries.forEach((e, i) => {
      const [nx, ny, hx, hy, w, h, dx, dy] = e;
      if (!w || !h) return;
      const lit = this.hover === i + 1 || pressed === i + 1;
      g.drawImage(this.art!, lit ? hx : nx, lit ? hy : ny, w, h, dx, dy, w, h);
    });
  }
}
