// Reusable UI pieces driven by the game's config files.

import { Assets, join } from './assets';
import { Bitmap } from '../formats/bmp';
import { Config } from '../formats/ini';

export interface Drawable {
  draw(g: CanvasRenderingContext2D): void;
}

/**
 * Button from a [Section] with Filename/id/Frames/x/y/width/height (area15/cfg/button.cfg).
 * The bitmap is a horizontal strip of `Frames` cells: 0 = normal, 1 = pressed, 2 = disabled/alt.
 */
export class Button implements Drawable {
  frame = 0;
  visible = true;
  constructor(
    public name: string,
    public id: number,
    public x: number,
    public y: number,
    public w: number,
    public h: number,
    public frames: number,
    public image?: ImageBitmap,
  ) {}

  static async fromConfig(assets: Assets, base: string, cfg: Config, section: string): Promise<Button> {
    const file = cfg.str(section, 'filename');
    const b = new Button(
      section,
      cfg.num(section, 'id'),
      cfg.num(section, 'x'),
      cfg.num(section, 'y'),
      cfg.num(section, 'width'),
      cfg.num(section, 'height'),
      cfg.num(section, 'frames', 1),
    );
    if (file) b.image = await assets.image(join(base, file));
    return b;
  }

  draw(g: CanvasRenderingContext2D): void {
    if (!this.visible || !this.image) return;
    const f = Math.min(this.frame, this.frames - 1);
    g.drawImage(this.image, f * this.w, 0, this.w, this.h, this.x, this.y, this.w, this.h);
  }
}

/** Hit mask: 8-bit bitmap whose palette index at a pixel is the id of the control there (0 = none). */
export class HitMask {
  constructor(private bmp: Bitmap) {}
  static async load(assets: Assets, path: string): Promise<HitMask> {
    return new HitMask(await assets.bitmap(path));
  }
  at(x: number, y: number): number {
    const { width, height, indices } = this.bmp;
    if (!indices || x < 0 || y < 0 || x >= width || y >= height) return 0;
    return indices[(y | 0) * width + (x | 0)];
  }
}

/**
 * Cockpit meter from area15/cfg/meter.cfg. Format 1 = frames stacked vertically ("bank"),
 * Format 0 = frames side by side. Value in [MinVal, MaxVal] maps linearly to [MinFrame, MaxFrame].
 */
export class Meter implements Drawable {
  value = 0;
  constructor(
    public name: string,
    public image: ImageBitmap,
    public x: number,
    public y: number,
    public w: number,
    public h: number,
    public vertical: boolean,
    public minFrame: number,
    public maxFrame: number,
    public minVal: number,
    public maxVal: number,
  ) {
    this.value = minVal;
  }

  static async fromConfig(assets: Assets, base: string, cfg: Config, s: string): Promise<Meter> {
    return new Meter(
      s,
      await assets.image(join(base, cfg.str(s, 'filename'))),
      cfg.num(s, 'x'),
      cfg.num(s, 'y'),
      cfg.num(s, 'width'),
      cfg.num(s, 'height'),
      cfg.num(s, 'format') === 1,
      cfg.num(s, 'minframe'),
      cfg.num(s, 'maxframe'),
      cfg.num(s, 'minval'),
      cfg.num(s, 'maxval', 1),
    );
  }

  /** Set to show a fixed frame instead of mapping `value` (used for animated displays like Radar). */
  frameOverride?: number;

  frame(): number {
    if (this.frameOverride !== undefined) return this.frameOverride;
    const t = (this.value - this.minVal) / (this.maxVal - this.minVal || 1);
    const f = Math.round(this.minFrame + Math.max(0, Math.min(1, t)) * (this.maxFrame - this.minFrame));
    return f;
  }

  draw(g: CanvasRenderingContext2D): void {
    const f = this.frame();
    const sx = this.vertical ? 0 : f * this.w;
    const sy = this.vertical ? f * this.h : 0;
    g.drawImage(this.image, sx, sy, this.w, this.h, this.x, this.y, this.w, this.h);
  }
}
