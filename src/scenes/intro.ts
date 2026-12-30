// Intro (scene id 1) and Extro (scene id 2), ported from Cybermas.exe.
//
// Intro, constructor FUN_00471130 (states at this+0x80): logo.mov then intro.mov (FUN_00471920). The
// original won't skip them until Space Port's FirstRun is set (FUN_00471ab0); OpenMaster always lets a
// click or key skip.
// Then a fade to black and the Space Port (scene 3, FUN_00471c10).
//
// Extro, constructor FUN_0046a310 (states at this+0x58), the goodbye screen when leaving by shuttle:
//   state 1 (FUN_0046a7d0) on black, each fading in with FUN_0040b470 (64 steps):
//     logo.bmp at (172,27), partners.bmp at (127,369), legal.bmp at (116,456); 5 s; fade out; quit
//     Space or a click quits at once. Holding H and C while clicking opens state 2.
//   state 2 (FUN_0046ae80) the hidden credits HC1-3.dat (640x480 BMPs), a click for each, then quit.
//   state 3 (FUN_0046b010) quits the program; here it goes back to the start.

import { Game, Scene } from '../engine/game';
import { Movie } from '../engine/media';

const FADE_MS = 1000; // FUN_0040b470 with 64 steps

export class Intro implements Scene {
  private game!: Game;
  private movie?: Movie;
  private queue = ['logo', 'intro'];
  private fadeAt = 0;

  constructor(private request: (sceneId: number) => void) {}

  async enter(game: Game): Promise<void> {
    this.game = game;
    game.setCursor('none');
    this.next();
  }

  exit(): void {
    this.movie?.stop();
    this.game.setCursor(1);
  }

  private next(): void {
    const name = this.queue.shift();
    this.movie?.stop();
    this.movie = undefined;
    if (!name) {
      this.fadeAt = performance.now();
      return;
    }
    const path = this.game.assets.find(`${name}.mov`, 'intro');
    if (!path) return this.next();
    this.movie = new Movie(this.game.assets, path, 0, 0, 640, 480);
    this.movie.play().catch(() => this.next());
  }

  private skip() {
    if (this.movie) this.next();
  }

  update(): void {
    if (this.movie?.ended) this.next();
    if (this.fadeAt && performance.now() - this.fadeAt >= FADE_MS / 2) {
      this.fadeAt = 0;
      this.request(3);
    }
  }

  mouseDown(): void {
    this.skip();
  }

  keyDown(): void {
    this.skip();
  }

  draw(g: CanvasRenderingContext2D): void {
    g.fillStyle = '#000';
    g.fillRect(0, 0, 640, 480);
    if (this.movie && this.movie.video.readyState >= 2) this.movie.draw(g);
  }
}

interface Fader {
  img: ImageBitmap;
  x: number;
  y: number;
  start: number;
}

export class Extro implements Scene {
  private pics: Record<string, ImageBitmap> = {};
  private shown: Fader[] = [];
  private step = 0;
  private stepAt = 0;
  private fadeOut = 0;
  private credits = -1;
  private keys = new Set<string>();

  constructor(private quit: () => void) {}

  async enter(game: Game): Promise<void> {
    for (const n of ['logo.bmp', 'partners.bmp', 'legal.bmp', 'hc1.dat', 'hc2.dat', 'hc3.dat']) {
      this.pics[n] = await game.assets.image(`extro/${n}`, null).catch(() => undefined as unknown as ImageBitmap);
    }
    game.setCursor(1);
    this.stepAt = performance.now();
  }

  private show(name: string, x: number, y: number, now: number) {
    if (this.pics[name]) this.shown.push({ img: this.pics[name], x, y, start: now });
  }

  update(): void {
    const now = performance.now();
    if (this.credits >= 0) return;
    const since = now - this.stepAt;
    // Logo, partners and legal fade in one after the other, then 5 s, then everything fades out.
    const steps: [number, () => void][] = [
      [0, () => this.show('logo.bmp', 0xac, 0x1b, now)],
      [FADE_MS, () => this.show('partners.bmp', 0x7f, 0x171, now)],
      [FADE_MS, () => this.show('legal.bmp', 0x74, 0x1c8, now)],
      [FADE_MS + 5000, () => (this.fadeOut = now)],
      [FADE_MS, () => this.quit()],
    ];
    if (this.step < steps.length && since >= steps[this.step][0]) {
      this.stepAt = now;
      steps[this.step++][1]();
    }
  }

  mouseDown(): void {
    if (this.credits >= 0) {
      if (++this.credits > 2) this.quit();
      return;
    }
    if (this.keys.has('h') && this.keys.has('c')) this.credits = 0;
    else this.quit();
  }

  keyDown(e: KeyboardEvent): void {
    this.keys.add(e.key.toLowerCase());
    if (e.key === ' ' || e.key === 'Escape') {
      if (this.credits >= 0 && ++this.credits <= 2) return;
      this.quit();
    }
  }

  keyUp(e: KeyboardEvent): void {
    this.keys.delete(e.key.toLowerCase());
  }

  draw(g: CanvasRenderingContext2D): void {
    const now = performance.now();
    g.fillStyle = '#000';
    g.fillRect(0, 0, 640, 480);
    if (this.credits >= 0) {
      const p = this.pics[`hc${this.credits + 1}.dat`];
      if (p) g.drawImage(p, 0, 0);
      return;
    }
    const out = this.fadeOut ? Math.max(0, 1 - (now - this.fadeOut) / FADE_MS) : 1;
    for (const f of this.shown) {
      g.globalAlpha = Math.min(1, (now - f.start) / FADE_MS) * out;
      g.drawImage(f.img, f.x, f.y);
    }
    g.globalAlpha = 1;
  }
}
