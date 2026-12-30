// The Colosseum's bitmap font, Coloseum\General\Font.bmp (Font.dat: 33 px rows). Row 0 holds A-Z,
// row 1 ':' and 0-9 then accented capitals, row 2 punctuation. Glyph boxes are found by scanning for
// columns that hold anything but the red background (Font.dat only lists the extra local glyphs).

import type { Assets } from '../engine/assets';

const ROW_H = 33;
const ROWS = ['ABCDEFGHIJKLMNOPQRSTUVWXYZ', ':0123456789', '!"#$%&\'()*+,-./{|}'];

interface Glyph {
  x: number;
  y: number;
  w: number;
}

export class ColFont {
  private glyphs = new Map<string, Glyph>();
  readonly height = ROW_H;

  private constructor(private img: ImageBitmap) {}

  static async load(assets: Assets): Promise<ColFont> {
    const bmp = await assets.bitmap('coloseum/general/font.bmp');
    const rgba = new Uint8ClampedArray(bmp.rgba);
    // The background is two palette reds (239,0,33 / 239,0,41); everything else is ink or its fringe.
    const bg = (i: number) => rgba[i] >= 230 && rgba[i + 1] === 0;
    for (let i = 0; i < rgba.length; i += 4) if (bg(i)) rgba[i + 3] = 0;
    const font = new ColFont(await createImageBitmap(new ImageData(rgba, bmp.width, bmp.height)));
    ROWS.forEach((chars, row) => {
      const runs: Glyph[] = [];
      let start = -1;
      for (let x = 0; x <= bmp.width; x++) {
        let ink = false;
        if (x < bmp.width) {
          // Ink is the white of the letters (green channel up); the pink fringe doesn't split or join glyphs.
          for (let y = row * ROW_H; y < (row + 1) * ROW_H && !ink; y++) ink = bmp.rgba[(y * bmp.width + x) * 4 + 1] > 60;
        }
        if (ink && start < 0) start = x;
        if (!ink && start >= 0) {
          runs.push({ x: start - 1, y: row * ROW_H, w: x - start + 2 });
          start = -1;
        }
      }
      // '"' is two strokes: join them.
      if (row === 2 && runs.length > 2) runs.splice(1, 2, { x: runs[1].x, y: runs[1].y, w: runs[2].x + runs[2].w - runs[1].x });
      [...chars].forEach((ch, i) => runs[i] && font.glyphs.set(ch, runs[i]));
    });
    return font;
  }

  width(text: string): number {
    let w = 0;
    for (const ch of text.toUpperCase()) w += (this.glyphs.get(ch)?.w ?? 12);
    return w;
  }

  draw(g: CanvasRenderingContext2D, text: string, x: number, y: number): void {
    for (const ch of text.toUpperCase()) {
      const gl = this.glyphs.get(ch);
      if (gl) g.drawImage(this.img, gl.x, gl.y, gl.w, ROW_H, x, y, gl.w, ROW_H);
      x += gl?.w ?? 12;
    }
  }
}
