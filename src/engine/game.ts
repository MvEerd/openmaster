// Game shell: a fixed 640x480 frame (the original DirectDraw mode) scaled to the window,
// a scene stack, and input routed in game coordinates.

import { Assets } from './assets';
import { Sound } from './media';
import { Brick } from '../brick/brick';
import { CELL, CursorManager, HOT } from './cursor';

export const WIDTH = 640;
export const HEIGHT = 480;

export interface Scene {
  enter(game: Game): Promise<void>;
  exit?(): void;
  update?(dt: number): void;
  draw(g: CanvasRenderingContext2D): void;
  /** `button` is MouseEvent.button: 0 left, 2 right (the Colosseum editor uses right-click). */
  mouseDown?(x: number, y: number, button?: number): void;
  mouseUp?(x: number, y: number, button?: number): void;
  mouseMove?(x: number, y: number): void;
  keyDown?(e: KeyboardEvent): void;
  keyUp?(e: KeyboardEvent): void;
}

export class Game {
  readonly canvas: HTMLCanvasElement;
  readonly g: CanvasRenderingContext2D;
  readonly assets = new Assets();
  readonly sound = new Sound(this.assets);
  readonly brick = new Brick();
  private scene?: Scene;
  private last = performance.now();
  status = '';
  /** A non-scene controller temporarily owns brick commands (for example calibration). */
  externalBrickControl = false;
  /** The original's animated hand (cursors.bmp); the system pointer is hidden once it's loaded. */
  readonly cursor = new CursorManager();
  private cursorArt?: ImageBitmap;
  /** Mouse position in game coordinates, and whether it's over the canvas. */
  readonly mouse = { x: 0, y: 0, inside: false };
  /** Where to draw the cursor instead of the mouse, e.g. a tutorial replaying recorded moves. */
  cursorOverride: { x: number; y: number } | null = null;

  constructor(parent: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    parent.appendChild(this.canvas);
    this.g = this.canvas.getContext('2d')!;
    this.g.imageSmoothingEnabled = false;

    const pos = (e: MouseEvent): [number, number] => {
      const r = this.canvas.getBoundingClientRect();
      return [((e.clientX - r.left) * WIDTH) / r.width, ((e.clientY - r.top) * HEIGHT) / r.height];
    };
    this.canvas.addEventListener('mousedown', (e) => this.scene?.mouseDown?.(...pos(e), e.button));
    window.addEventListener('mouseup', (e) => this.scene?.mouseUp?.(...pos(e), e.button));
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('mousemove', (e) => {
      const [x, y] = pos(e);
      Object.assign(this.mouse, { x, y, inside: true });
      this.scene?.mouseMove?.(x, y);
    });
    this.canvas.addEventListener('mouseleave', () => (this.mouse.inside = false));
    window.addEventListener('keydown', (e) => this.scene?.keyDown?.(e));
    window.addEventListener('keyup', (e) => this.scene?.keyUp?.(e));
  }

  async start(first: Scene): Promise<void> {
    await this.assets.init();
    this.cursorArt = await this.assets.image('cursors.bmp').catch(() => undefined);
    if (this.cursorArt) this.canvas.style.cursor = 'none';
    this.cursor.set(1);
    await this.go(first);
    const loop = (t: number) => {
      const dt = (t - this.last) / 1000;
      this.last = t;
      this.scene?.update?.(dt);
      this.g.fillStyle = '#000';
      this.g.fillRect(0, 0, WIDTH, HEIGHT);
      this.scene?.draw(this.g);
      this.cursor.tick(dt * 1000);
      this.drawCursor();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  private drawCursor() {
    const p = this.cursorOverride ?? (this.mouse.inside ? this.mouse : null);
    if (!this.cursorArt || !p || !this.cursor.visible) return;
    const [c, r] = this.cursor.cell;
    this.g.drawImage(this.cursorArt, c * CELL, r * CELL, CELL, CELL, Math.round(p.x) - HOT.x, Math.round(p.y) - HOT.y, CELL, CELL);
  }

  /**
   * Ask the cursor manager for a kind (FUN_0041b070): 1 = normal, 2 = over a hotspot, 3 = click,
   * 4-16 the other hand animations (see cursor.ts), 'none' = hidden. `after` follows once it has played.
   */
  setCursor(kind: number | 'none', after = -1): void {
    if (!this.cursorArt) {
      this.canvas.style.cursor = kind === 'none' || kind === 0 ? 'none' : kind === 2 ? 'pointer' : kind === 3 ? 'wait' : 'default';
      return;
    }
    this.cursor.request(kind === 'none' ? 0 : kind, after);
  }

  async go(next: Scene): Promise<void> {
    this.setCursor(1);
    this.scene?.exit?.();
    this.sound.stopAll();
    this.scene = undefined;
    await next.enter(this);
    this.scene = next;
  }
}
