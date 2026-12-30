// Developer scene picker (reached with Esc from the City, standing in for the Extro).
// Also holds the full-screen movie scene.

import { Game, Scene, WIDTH } from '../engine/game';
import { Movie } from '../engine/media';

export interface MenuEntry {
  label: string;
  available: boolean;
  start: () => void;
}

export class Menu implements Scene {
  private game!: Game;
  private hover = -1;
  constructor(private entries: MenuEntry[]) {}

  async enter(game: Game): Promise<void> {
    this.game = game;
  }

  private rowAt(y: number) {
    const i = Math.floor((y - 150) / 44);
    return i >= 0 && i < this.entries.length ? i : -1;
  }

  mouseMove(_x: number, y: number): void {
    this.hover = this.rowAt(y);
  }

  mouseUp(_x: number, y: number): void {
    const e = this.entries[this.rowAt(y)];
    if (e?.available) e.start();
  }

  draw(g: CanvasRenderingContext2D): void {
    g.fillStyle = '#062a2a';
    g.fillRect(0, 0, WIDTH, 480);
    g.fillStyle = '#7fffd4';
    g.font = 'bold 28px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText('OpenMaster', WIDTH / 2, 80);
    g.font = '14px system-ui, sans-serif';
    g.fillStyle = '#9cc';
    g.fillText('Developer scene picker', WIDTH / 2, 110);
    this.entries.forEach((e, i) => {
      const y = 150 + i * 44;
      g.fillStyle = i === this.hover && e.available ? '#0d4d4d' : '#083838';
      g.fillRect(170, y, 300, 36);
      g.fillStyle = e.available ? '#e0ffff' : '#577';
      g.font = '18px system-ui, sans-serif';
      g.fillText(e.label + (e.available ? '' : ' (not yet)'), WIDTH / 2, y + 24);
    });
    if (this.game.status) {
      g.fillStyle = '#9cc';
      g.font = '12px system-ui, sans-serif';
      g.fillText(this.game.status, WIDTH / 2, 465);
    }
  }
}

/** Full-screen movie, click or Esc to skip. */
export class MovieScene implements Scene {
  private movie!: Movie;
  constructor(private path: string, private then: () => void) {}

  async enter(game: Game): Promise<void> {
    this.movie = new Movie(game.assets, this.path, 0, 0, 640, 480);
    this.movie.finished().then(() => this.then(), () => this.then());
    await this.movie.play().catch(() => this.then());
  }

  exit(): void {
    this.movie.stop();
  }

  mouseUp(): void {
    this.then();
  }

  keyDown(e: KeyboardEvent): void {
    if (e.key === 'Escape' || e.key === ' ') this.then();
  }

  draw(g: CanvasRenderingContext2D): void {
    this.movie.draw(g);
  }
}
