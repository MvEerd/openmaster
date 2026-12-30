// Screen transitions of the movie player (Cybermas.exe FUN_0040ac70 / FUN_0040aea0, stepped by
// FUN_00409970). They snapshot the screen and cross-fade it to a bitmap (FUN_0040ac70, by file) or to a
// surface (FUN_0040aea0) over a given time. FUN_00409b20 blends every 16-bit pixel channel by channel:
// out = from + table[level][to - from], level = elapsed * 256 / ms, i.e. a linear cross-fade.

export const WIDTH = 640;
export const HEIGHT = 480;

/** FUN_00409970: blend level 0..255 at `elapsed` ms of `ms`, or null once it's over (> 255). */
export function fadeLevel(elapsed: number, ms: number): number | null {
  const level = Math.floor((Math.max(0, elapsed) * 256) / Math.max(1, ms));
  return level > 0xff ? null : level;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A copy of whatever `draw` paints (the screen as it is when the transition starts). */
export function snapshot(draw: (g: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = WIDTH;
  c.height = HEIGHT;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, WIDTH, HEIGHT);
  draw(g);
  return c;
}

/** Cross-fade from `from` (null: black) to `to` inside `rect` (the player's rect; full screen by default). */
export class Crossfade {
  readonly start: number;
  private from: CanvasImageSource | null;
  private to: CanvasImageSource;
  readonly ms: number;
  readonly rect: Rect;

  constructor(from: CanvasImageSource | null, to: CanvasImageSource, ms: number, rect: Rect = { x: 0, y: 0, w: WIDTH, h: HEIGHT }) {
    this.from = from;
    this.to = to;
    this.ms = ms;
    this.rect = rect;
    this.start = performance.now();
  }

  done(now = performance.now()): boolean {
    return fadeLevel(now - this.start, this.ms) === null;
  }

  draw(g: CanvasRenderingContext2D, now = performance.now()): void {
    const { x, y, w, h } = this.rect;
    const level = fadeLevel(now - this.start, this.ms) ?? 0x100;
    if (this.from) g.drawImage(this.from, 0, 0, WIDTH, HEIGHT);
    else {
      g.fillStyle = '#000';
      g.fillRect(x, y, w, h);
    }
    g.globalAlpha = level / 256;
    g.drawImage(this.to, x, y, w, h, x, y, w, h);
    g.globalAlpha = 1;
  }
}
