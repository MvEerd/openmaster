// Space Port (scene id 3), ported from Cybermas.exe. Constructor FUN_00476d10 (scene vtable 0x492300)
// builds four state objects at this+0x7c + 4n, driven like the City (Enter / Leave / OnEvent):
//
//  0  movie queue (FUN_00477230 / FUN_00477330): then state +0x70, or request scene +0x74.
//     A click skips a movie. (The original doesn't allow it during the SightSeeing tour.)
//  1  arrival (FUN_00477590): first time sp0100p + sp0100; later sp0200, sp0302, then either at random
//     (registry "Run" counts visits). Then spout + tunnel -> the City (scene 4).
//  2  coming back while already here (FUN_00477780): sp0601 -> the departure hall, state 3
//  3  departure hall sp0601.bmp, mask sp0601m.bmp (FUN_00477830 / FUN_004779d0):
//       id 1 the shuttle -> sp0602 -> Extro (scene 2, leaving the game)
//       id 2 back -> sp0604 + spout -> City
//       Esc -> Extro
// Activate (FUN_00476f60): state 2 if EnteredSpaceport is set and not on the SightSeeing tour, else 1.
// Ambience object +0x90 (FUN_00476870 / FUN_00476b50): spatmo.wav loops in the hall, and every
// 200-499 ticks one of spefx1-6.wav plays.

import { Game, Scene } from '../engine/game';
import { Movie } from '../engine/media';
import { HitMask } from '../engine/widgets';
import { Flags } from '../engine/flags';

const DIR = 'spaceprt';
const TICK_MS = 33; // the ambience counts scene events; the app runs them about 30 times a second

export class SpacePort implements Scene {
  private game!: Game;
  private hall!: ImageBitmap;
  private mask!: HitMask;
  private state = -1;
  private queue: string[] = [];
  private nextState = -1; // +0x70
  private nextScene = -1; // +0x74
  private movie?: Movie;
  private clicked = false;
  private mouse = { x: 0, y: 0 };
  private atmo?: AudioBufferSourceNode;
  private efxAt = 0;
  private efx?: AudioBufferSourceNode;

  constructor(private request: (sceneId: number) => void) {}

  async enter(game: Game): Promise<void> {
    this.game = game;
    this.hall = await game.assets.image(`${DIR}/sp0601.bmp`, null);
    this.mask = await HitMask.load(game.assets, `${DIR}/sp0601m.bmp`);
    if (!Flags.get('Spaceport.FirstRun')) Flags.set('SightSeeing', 1);
    if (Flags.get('EnteredSpaceport') === 1 && Flags.get('SightSeeing') === 0) this.setState(2);
    else {
      Flags.set('EnteredSpaceport', 1);
      this.setState(1);
    }
  }

  exit(): void {
    this.movie?.stop();
    this.atmo?.stop();
    this.efx?.stop();
  }

  private setState(n: number) {
    for (;;) {
      const next = this.enterState(n);
      this.state = n;
      if (next < 0) return;
      n = next;
    }
  }

  private play(names: string[], state: number, scene: number): number {
    this.queue = names;
    this.nextState = state;
    this.nextScene = scene;
    return 0;
  }

  private enterState(n: number): number {
    switch (n) {
      case 0:
        return this.nextMovie();
      case 1: {
        let pick = 0;
        if (Flags.get('Spaceport.FirstRun') === 1 && Flags.get('SightSeeing') === 0) {
          const run = Flags.get('Spaceport.Run');
          pick = run === 0 ? 1 : run === 1 ? 2 : 1 + Math.floor(Math.random() * 2);
          Flags.set('Spaceport.Run', Math.min(run + 1, 2));
        } else Flags.set('Spaceport.FirstRun', 1);
        const arrival = pick === 1 ? ['sp0200'] : pick === 2 ? ['sp0302'] : ['sp0100p', 'sp0100'];
        return this.play([...arrival, 'spout', 'tunnel'], -1, 4);
      }
      case 2:
        return this.play(['sp0601'], 3, -1);
      case 3:
        this.ambience(true);
        this.game.setCursor(1);
        return -1;
    }
    return -1;
  }

  private nextMovie(): number {
    const name = this.queue.shift();
    if (!name) {
      this.movie = undefined;
      this.game.setCursor(1);
      if (this.nextState >= 0) return this.nextState;
      // Leaving after a movie: the tour ends here unless it's going to the Extro (FUN_00477330).
      this.request(this.nextScene);
      return -1;
    }
    const path = this.game.assets.find(`${name}.mov`, DIR);
    if (!path) return this.nextMovie();
    this.game.setCursor('none');
    this.movie?.stop();
    this.movie = new Movie(this.game.assets, path, 0, 0, 640, 480);
    this.movie.play().catch(() => (this.movie = undefined));
    return -1;
  }

  private async ambience(on: boolean) {
    if (!on) {
      this.atmo?.stop();
      this.atmo = undefined;
      return;
    }
    this.efxAt = performance.now() + (200 + Math.floor(Math.random() * 300)) * TICK_MS;
    if (this.atmo) return;
    const buf = await this.game.assets.sound(`${DIR}/spatmo.wav`).catch(() => null);
    if (!buf || this.state !== 3 || this.atmo) return;
    const src = this.game.assets.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(this.game.assets.out);
    src.start();
    this.atmo = src;
  }

  private async randomEfx() {
    const n = 1 + Math.floor(Math.random() * 6);
    this.efx = await this.game.sound.play(`${DIR}/spefx${n}.wav`);
  }

  private leaveHall(names: string[], scene: number) {
    this.ambience(false);
    this.setState(this.play(names, -1, scene));
  }

  update(): void {
    const clicked = this.clicked;
    this.clicked = false;
    if (this.state === 0) {
      // The original won't skip movies while the SightSeeing tour is on; OpenMaster always lets a
      // click skip (the tour itself still follows in the City).
      if (clicked) {
        if (Flags.get('SightSeeing') > 1) Flags.set('SightSeeing', 0);
        this.movie?.stop();
        this.movie = undefined;
      }
      if (!this.movie || this.movie.ended) {
        const next = this.nextMovie();
        if (next >= 0) this.setState(next);
      }
      return;
    }
    if (this.state !== 3) return;
    const now = performance.now();
    if (now >= this.efxAt) {
      this.efxAt = now + (200 + Math.floor(Math.random() * 300)) * TICK_MS;
      this.randomEfx();
    }
    const id = this.mask.at(this.mouse.x, this.mouse.y);
    this.game.setCursor(id === 1 || id === 2 ? 2 : 1);
    if (!clicked) return;
    if (id === 1) this.leaveHall(['sp0602'], 2);
    else if (id === 2) this.leaveHall(['sp0604', 'spout'], 4);
  }

  mouseMove(x: number, y: number): void {
    this.mouse = { x, y };
  }

  mouseDown(x: number, y: number): void {
    this.mouse = { x, y };
    this.clicked = true;
  }

  keyDown(e: KeyboardEvent): void {
    if (e.key !== 'Escape') {
      if (this.state === 0) this.clicked = true;
      return;
    }
    if (this.state === 3) {
      this.ambience(false);
      this.request(2);
    } else this.clicked = true;
  }

  draw(g: CanvasRenderingContext2D): void {
    if (this.state === 0 && this.movie && this.movie.video.readyState >= 2) this.movie.draw(g);
    else if (this.state === 3) g.drawImage(this.hall, 0, 0);
    else {
      g.fillStyle = '#000';
      g.fillRect(0, 0, 640, 480);
    }
  }
}
