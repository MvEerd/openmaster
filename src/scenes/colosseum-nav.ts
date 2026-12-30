// Colosseum Nav (scene id 5): the locker room outside the arena. Ported from Cybermas.exe;
// constructor FUN_00471cb0 builds 13 state objects (this+0x7c ...). See docs/colosseum.md.
//
//  0  movie queue, then state +0x70 (still bitmap +0x6c = the locker room)
//  1  arrival from the City (FUN_004745e0)          2  back from the build bench (FUN_00474800)
//  3  locker-room hub, mask comask (FUN_004749c0 / FUN_00474b60)
//  4  the instructions panel (bipan.bmp) drops in over bipandn.wav (FUN_00474d70 / FUN_00475000)
//  5/6 first time: co0301 to the bench (FUN_00475290, FUN_00475480)
//  7  the bench: cobi.bmp + the build panel (copanel); robot choice co0380 (FUN_00475600 / FUN_00475d10)
//  8  the panel goes up again over bipanup.wav -> 3 (FUN_004760c0 / FUN_00476330)
//  9  into the arena: co0409 -> scene 7 (FUN_004764c0)
//  10 back from the arena (FUN_00476600)
//  12 a walker was clicked: he walks off, then state 2 (FUN_00476720 / FUN_00476780)
//
// The walking crew (src/colosseum/crew.ts) walks through the hub, the panel drop and the bench.

import { Game, Scene } from '../engine/game';
import { Movie } from '../engine/media';
import { HitMask } from '../engine/widgets';
import { Flags } from '../engine/flags';
import { BuildPanel } from '../build/panel';
import { CREW, Crew, WALKERS } from '../colosseum/crew';
import type { CrewAction } from '../colosseum/crew';

const DIR = 'coloseum/nav';
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
// FUN_00473ed0: BI_Model 0 Crusher, 1 Stinger, 2 troubleshooting = the Crusher's final test (step 121).
const BI_MODULES = ['8482-0001-0000-0000', '8482-0002-0000-0000', '8482-0001-0000-0000'];
const TROUBLE_STEP = 0x79;
const F = (k: string) => `ColosseumNav.${k}`;
const TICK_MS = 33; // one scene event in the original (about 30 a second)
// Occluders drawn over the walkers at the bench (+0x114/+0x118/+0x11c, FUN_00473b70): src w/h, dest.
const FRONT = [
  { file: 'cooffice', key: null, w: 0x19, h: 0x76, x: 0x229, y: 0x9d },
  { file: 'cobalcony', key: 0xff, w: 0x56, h: 0x45, x: 0x1ec, y: 0x5b },
  { file: 'cotunnel', key: 0xff, w: 0x68, h: 0x53, x: 9, y: 0xc1 },
];

export class ColosseumNav implements Scene {
  private game!: Game;
  private bg!: ImageBitmap;
  private bench!: ImageBitmap;
  private mask!: HitMask;
  private state = -1;
  private queue: string[] = [];
  private after = 3;
  private scene = -1;
  private movie?: Movie;
  private mouse = { x: 0, y: 0, clicked: false };
  private atmo?: AudioBufferSourceNode;
  private bipan!: ImageBitmap;
  private choice!: ImageBitmap;
  private benchMask!: HitMask;
  private choiceMask!: HitMask;
  private panel!: BuildPanel; // +0xbc
  private panelModel = -1; // +0xc4
  private choosing = false; // SelectBuild: the robot choice is on the screen
  private slide = { y: -480, t0: 0, ms: 1000, dir: 1 };
  private crew = new Crew();
  private crewAt = 0;
  private walker?: Movie;
  private walkerQueue: string[] = [];
  /** +0x104: the occluders are drawn (the bench). */
  private front = false;
  private frontImg: ImageBitmap[] = [];
  /** State 2's extra first clip after a click on walker 0 (co0220) or 1/2 (co0221). */
  private crewTalk = -1;

  constructor(private request: (sceneId: number) => void) {}

  async enter(game: Game): Promise<void> {
    this.game = game;
    const a = game.assets;
    this.bg = await a.image(`${DIR}/conj.bmp`);
    this.bench = await a.image(`${DIR}/cobi.bmp`);
    this.mask = await HitMask.load(a, `${DIR}/comask.bmp`);
    this.bipan = await a.image('shared/build/bipan.bmp');
    this.choice = await a.image(`${DIR}/co0380.bmp`, null);
    this.benchMask = await HitMask.load(a, `${DIR}/cobimask.bmp`);
    this.choiceMask = await HitMask.load(a, `${DIR}/cocsmask.bmp`);
    this.panel = new BuildPanel(game, 'copanel');
    await this.panel.load();
    this.frontImg = await Promise.all(FRONT.map((f) => a.image(`${DIR}/${f.file}.bmp`, f.key)));
    this.crew = new Crew();
    this.hideWalker();
    // Activate (FUN_004720e0): back from the arena -> 10; otherwise 1 (7 when ShowBuild is set).
    if (Flags.get('EnteredColosseum') === 1) this.setState(10);
    else {
      Flags.set('CoTrouble', 0);
      this.setState(1);
    }
  }

  exit(): void {
    this.movie?.stop();
    this.hideWalker();
    this.atmo?.stop();
    this.closePanel();
  }

  private skip() {
    return Flags.get('StepOnIt') === 1;
  }

  private setState(n: number) {
    this.movie?.stop();
    this.movie = undefined;
    for (;;) {
      const next = this.enterState(n);
      this.state = n;
      if (next < 0) return;
      n = next;
    }
  }

  private play(names: string[], after = 3, scene = -1): number {
    this.queue = names;
    this.after = after;
    this.scene = scene;
    return 0;
  }

  private enterState(n: number): number {
    switch (n) {
      case 0:
        return this.nextMovie();
      case 1: {
        // First visit: co0204 + co0321. Later: co0204 (20%) or co0320_b, then one of co0321/co0307/co0308.
        if (!Flags.get('ColosseumNav.FirstRun')) {
          Flags.set('ColosseumNav.FirstRun', 1);
          return this.play(['co0204', 'co0321']);
        }
        if (this.skip()) return 3;
        return this.play([Math.random() < 0.2 ? 'co0204' : 'co0320_b', pick(['co0321', 'co0307', 'co0308'])]);
      }
      case 2: {
        // FUN_00474800: a walker who was clicked says his piece first (co0220 / co0221).
        const talk = this.crewTalk;
        this.crewTalk = -1;
        this.crew.stop();
        this.hideWalker();
        const first = talk < 0 ? [] : [talk === 0 ? 'co0220' : 'co0221'];
        if (this.skip() && !first.length) return 3;
        return this.play([...first, 'co0320_a', 'co0320_b', pick(['co0321', 'co0307', 'co0308'])]);
      }
      case 3:
        this.game.setCursor(1);
        this.startAtmo();
        // FUN_004749c0: the crew walks the hub without the occluders.
        this.front = false;
        this.crew.start(this.panel.active);
        return -1;
      case 12: {
        // FUN_00476720: the walker is sent off; FUN_00476780 waits for him, then state 2.
        const a = this.crew.sendOff(-1);
        return a.state !== undefined ? 2 : -1;
      }
      case 4: // the panel drops in (bipandn.wav)
        this.atmo?.stop();
        this.atmo = undefined;
        Flags.set(F('SelectBuild'), 1);
        this.startSlide('bipandn', 1);
        return -1;
      case 5:
      case 6: // first time at the bench: co0301 (FUN_00475290 / FUN_00475480)
        return this.play(['co0301'], 7);
      case 7:
        this.game.setCursor(1);
        this.enterBench();
        // FUN_00475600: at the bench the crew walks behind the office, balcony and tunnel.
        this.front = true;
        this.crew.start(this.panel.active);
        return -1;
      case 8: // the panel goes up (bipanup.wav)
        this.closePanel();
        this.startSlide('bipanup', -1);
        return -1;
      case 9: // into the arena (FUN_004764c0)
        Flags.set('EnteredColosseum', 1);
        this.atmo?.stop();
        if (this.skip()) {
          this.request(7);
          return -1;
        }
        return this.play(['co0409'], -1, 7);
      case 10: // back from the arena (FUN_00476600)
        Flags.set('EnteredColosseum', 0);
        if (this.skip()) return 3;
        return this.play(Flags.get('CoTrouble') ? ['co0216', 'co0420'] : ['co0218', 'co0321']);
    }
    return -1;
  }

  private nextMovie(): number {
    const name = this.queue.shift();
    if (!name) {
      this.game.setCursor(1);
      if (this.scene >= 0) {
        this.request(this.scene);
        return -1;
      }
      return this.after;
    }
    const path = this.game.assets.find(`${name}.mov`, 'coloseum');
    if (!path) return this.nextMovie();
    this.game.setCursor('none');
    this.movie = new Movie(this.game.assets, path, 0, 0, 640, 480);
    this.movie.play().catch(() => (this.movie = undefined));
    return -1;
  }

  private async startAtmo() {
    if (this.atmo) return;
    const ctx = this.game.assets.ctx;
    const buf = await this.game.assets.sound(`${DIR}/atmo_locker_room.wav`).catch(() => null);
    if (!buf || this.state !== 3 || this.atmo) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(this.game.assets.out);
    src.start();
    this.atmo = src;
  }

  // ---- the walking crew ----

  private hideWalker() {
    this.walker?.stop();
    this.walker = undefined;
    this.walkerQueue = [];
  }

  private playWalker(clips: string[]) {
    this.hideWalker();
    this.walkerQueue = [...clips];
    this.nextWalkerClip();
  }

  private nextWalkerClip(): void {
    const name = this.walkerQueue.shift();
    const w = WALKERS[this.crew.who];
    if (!name || !w) return;
    const path = this.game.assets.find(`${name}.mov`, 'coloseum');
    if (!path) return this.nextWalkerClip();
    this.walker?.stop();
    this.walker = new Movie(this.game.assets, path, w.x, w.y, w.w, w.h);
    this.walker.play().catch(() => (this.walker = undefined));
  }

  /** The walker's clips have all played (a missing clip counts as played). */
  private walkerDone(): boolean {
    if (this.walker && this.walker.ended && this.walkerQueue.length) this.nextWalkerClip();
    return !this.walker || (this.walker.ended && !this.walkerQueue.length);
  }

  private apply(a: CrewAction): number {
    if (a.play) {
      if (a.play.length) this.playWalker(a.play);
      else this.hideWalker();
    }
    return a.state ?? -1;
  }

  /** One crew tick per scene event, in the hub, under the dropping panel and at the bench. */
  private updateCrew(): number {
    const now = performance.now();
    if (now - this.crewAt < TICK_MS) return -1;
    this.crewAt = now;
    return this.apply(this.crew.tick(this.walkerDone(), this.panel.active));
  }

  /** FUN_004731d0: mask 1 / 2 / 7 over walker 0 / 2 / 1. */
  private crewHit(id: number): boolean {
    const c = this.crew;
    if (c.state === CREW.off || c.leaving) return false;
    return (id === 1 && c.who === 0) || (id === 2 && c.who === 2) || (id === 7 && c.who === 1);
  }

  private clickCrew(id: number): number {
    if (id === 7) return 12;
    // A looping walker stops at once; one walking in or out finishes first (FUN_00473e70).
    if (this.crew.state !== CREW.idle) return this.apply(this.crew.sendOff(2));
    this.crewTalk = this.crew.who;
    return 2;
  }

  update(): void {
    const { x, y, clicked } = this.mouse;
    this.mouse.clicked = false;
    let next = -1;
    if (this.state === 3 || this.state === 4 || this.state === 7 || this.state === 12) next = this.updateCrew();
    if (next >= 0) return this.setState(next);
    if (this.state === 12 && this.crew.state === CREW.off) return this.setState(2);
    if (this.state === 0) {
      if (clicked) {
        this.queue = [];
        this.movie?.stop();
      }
      if (!this.movie || this.movie.ended) next = this.nextMovie();
    } else if (this.state === 3) {
      // FUN_00474b60: ids 1, 2 and 7 are the walking crew, the rest navigate.
      const id = this.mask.at(x, y);
      const crew = this.crewHit(id);
      const live = crew || [3, 4, 5, 6].includes(id);
      this.game.setCursor(live ? 2 : 1);
      if (clicked && live) {
        this.game.setCursor(3);
        if (crew) next = this.clickCrew(id);
        else if (id === 4) next = 9;
        else if (id === 5) {
          this.atmo?.stop();
          this.request(4);
        } else {
          Flags.set('TroubleShoot', id === 6 ? 1 : 0);
          next = 4;
        }
      }
    } else if (this.state === 4 || this.state === 8) {
      next = this.updateSlide();
    } else if (this.state === 7) {
      next = this.updateBench(x, y, clicked);
    }
    if (next >= 0) this.setState(next);
  }

  // ---- bench (states 4-8) ----

  private async startSlide(sound: string, dir: number) {
    this.slide = { y: dir > 0 ? -480 : 0, t0: performance.now(), ms: 1000, dir };
    const buf = await this.game.assets.sound(`shared/build/${sound}.wav`).catch(() => null);
    if (buf) {
      this.slide.ms = buf.duration * 1000;
      this.slide.t0 = performance.now();
      void this.game.sound.play(`shared/build/${sound}.wav`);
    }
  }

  /** FUN_00475000 / FUN_00476330: the panel moves with the sound's progress. */
  private updateSlide(): number {
    const p = Math.min(1, (performance.now() - this.slide.t0) / this.slide.ms);
    this.slide.y = this.slide.dir > 0 ? -480 + 480 * p : -480 * p;
    if (p < 1) return -1;
    if (this.state === 8) {
      Flags.set('TroubleShoot', 0);
      return 3;
    }
    if (!Flags.get('TroubleShoot') && Flags.get('Shared.BuildFirstRun') !== 1) {
      Flags.set('Shared.BuildFirstRun', 1);
      return 6;
    }
    return 7;
  }

  /** FUN_00475600: troubleshooting opens the final test; otherwise the robot choice first. */
  private enterBench() {
    if (Flags.get('TroubleShoot')) {
      Flags.set(F('BI_Model'), 2);
      this.choosing = false;
      this.openPanel();
    } else if (Flags.get(F('SelectBuild'))) {
      this.choosing = true;
      void this.game.sound.play(`${DIR}/co0380.wav`);
    } else {
      this.choosing = false;
      this.openPanel();
    }
  }

  private async openPanel() {
    const m = Math.max(0, Math.min(2, Flags.get(F('BI_Model'))));
    if (this.panel.active && m === this.panelModel && m !== 2) return;
    this.closePanel();
    this.panelModel = m;
    const start = m === 2 ? TROUBLE_STEP : Math.max(1, Flags.get(F(`BI${m}_Index`)));
    await this.panel.open(BI_MODULES[m], start, m === 2).catch((e) => {
      console.warn(e);
      this.panelModel = -1;
    });
  }

  /** FUN_00474070: remember the step (1 once finished). */
  private closePanel() {
    if (!this.panel?.active) return;
    if (this.panelModel >= 0 && this.panelModel < 2) {
      Flags.set(F(`BI${this.panelModel}_Index`), this.panel.completed ? 1 : this.panel.step);
    }
    this.panel.close();
    this.panelModel = -1;
  }

  /** FUN_00475d10 */
  private updateBench(x: number, y: number, clicked: boolean): number {
    if (this.choosing) {
      // cocsmask: 1 Stinger, 2 Crusher, 3 back to the City, 4 eject.
      const id = this.choiceMask.at(x, y);
      this.game.setCursor(id ? 2 : 1);
      if (!clicked || !id) return -1;
      this.game.setCursor(3);
      if (id === 1 || id === 2) {
        Flags.set(F('BI_Model'), id === 1 ? 1 : 0);
        Flags.set(F('SelectBuild'), 0);
        this.choosing = false;
        this.openPanel();
        return -1;
      }
      if (id === 3) {
        this.request(4);
        return -1;
      }
      return 8;
    }
    this.panel.update();
    if (this.panel.ejected || this.panel.finished) return 8;
    // cobimask: 5 the City exit, 1/2/7 the walking crew (only the hub reacts to clicks on them).
    const id = this.benchMask.at(x, y);
    this.game.setCursor(id === 5 || this.panel.hot(x, y) ? 2 : 1);
    if (clicked && id === 5) {
      this.game.setCursor(3);
      this.request(4);
    }
    return -1;
  }

  // ---- input ----

  mouseMove(x: number, y: number): void {
    this.mouse.x = x;
    this.mouse.y = y;
  }

  mouseDown(x: number, y: number): void {
    if (this.state === 7 && !this.choosing && this.panel.mouseDown(x, y)) return;
    this.mouse = { x, y, clicked: true };
  }

  mouseUp(): void {
    if (this.state === 7) this.panel.mouseUp();
  }

  keyDown(e: KeyboardEvent): void {
    if (this.state === 7 && !this.choosing && this.panel.keyDown(e)) return;
    if (e.key === 'Escape') this.request(2);
    else if (this.movie) this.mouse.clicked = true;
  }

  keyUp(): void {
    if (this.state === 7) this.panel.keyUp();
  }

  draw(g: CanvasRenderingContext2D): void {
    if (this.state === 0) {
      if (this.movie && this.movie.video.readyState >= 2) this.movie.draw(g);
      else g.drawImage(this.bg, 0, 0);
      return;
    }
    if (this.state === 4 || this.state === 8) {
      g.drawImage(this.bg, 0, 0);
      this.drawCrew(g);
      g.drawImage(this.bipan, 0, Math.round(this.slide.y));
      return;
    }
    if (this.state === 7) {
      g.drawImage(this.bench, 0, 0);
      this.drawCrew(g);
      if (this.choosing) g.drawImage(this.choice, 0, 0, 0x200, 0x120, 0x3a, 99, 0x200, 0x120);
      else this.panel.draw(g);
      return;
    }
    g.drawImage(this.bg, 0, 0);
    if (this.state === 3 || this.state === 12) this.drawCrew(g);
  }

  /** FUN_00473b70: the walker, then (at the bench) what stands in front of him. */
  private drawCrew(g: CanvasRenderingContext2D) {
    if (this.crew.who < 0 || !this.walker) return;
    this.walker.draw(g);
    if (!this.front) return;
    const i = [0, 1, 2][this.crew.who];
    const f = FRONT[i];
    g.drawImage(this.frontImg[i], 0, 0, f.w, f.h, f.x, f.y, f.w, f.h);
  }
}
