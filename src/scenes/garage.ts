// Garage Nav (scene id 10), ported from Cybermas.exe. Constructor FUN_0046b480 builds 30 state
// objects (this+0x8c ...), driven by FUN_0046c170 exactly like the City. See docs/garage.md.
//
// Rooms: 2 main garage, 9 workshop, 13 selector panel (model carousel), 19 blueprint room,
// 24 build area (hosts the shared building-instructions module), 27 video screen.
// Other states are movie transitions between them. A playlist that ends on a room cross-fades into its
// still in 300 ms (FUN_0046c360 -> FUN_0040ac70, src/engine/transition.ts).

import { Game, Scene } from '../engine/game';
import { Movie } from '../engine/media';
import { HitMask } from '../engine/widgets';
import { ButtonEntry, HotspotSet } from '../engine/hotspots';
import { Flags } from '../engine/flags';
import { KEY_MAGENTA } from '../engine/assets';
import { BuildPanel } from '../build/panel';
import { Crossfade, snapshot } from '../engine/transition';

const NAV = 'garage/nav';
const Z: ButtonEntry = [0, 0, 0, 0, 0, 0, 0, 0];

// Hotspot tables from the exe (0x4a1a78, 0x4a1b58, 0x4a1c38, 0x4a1d38).
const WORKSHOP: ButtonEntry[] = [[0, 0, 43, 0, 43, 35, 519, 6], Z, Z, Z, Z, Z];
const PANEL: ButtonEntry[] = [
  [73, 3, 73, 190, 45, 34, 165, 266],
  [44, 155, 44, 342, 34, 28, 136, 418],
  [110, 155, 110, 342, 34, 28, 202, 418],
  [12, 57, 12, 244, 34, 72, 104, 320],
  [155, 57, 155, 244, 32, 72, 247, 320],
  Z,
  Z,
];
const BLUEPRINT: ButtonEntry[] = [[0, 0, 55, 0, 55, 48, 547, 35], Z, Z, Z, Z, Z, Z, Z];
const VIDEO: ButtonEntry[] = [[0, 0, 58, 0, 54, 49, 522, 281], [0, 50, 58, 50, 58, 66, 522, 338]];

const MODELS = ['3w', '4w', 'b']; // Build_Model 0..2: three-wheeler, four-wheeler, track vehicle
// FUN_0046beb0: BI_Model -> LEGOModule; 3 is the computer link (troubleshooting, plays by itself).
const BI_MODULES = ['8482-0006-0000-0000', '8482-0007-0000-0000', '8482-0005-0000-0000', '8482-0008-0000-0000'];
const IDLE = { x: 0x22a, y: 0x103 }; // GAbidle{i,l,o}.mov, 84x200 (FUN_0046fda0)
const MODEL_WIN = { x: 0x90, y: 0x138, w: 0x5b, h: 0x5b }; // carousel window (FUN_0046dae0)
const VIDEO_RECT = { x: 0x45, y: 0x55, w: 0x1ac, h: 0x140 }; // video screen (FUN_00470af0)
const ROBOT = { x: 0, y: 0xac, w: 0x39, h: 0x63 }; // the carousel's idle robot, jidlein / jidleout (FUN_0046e450)
const WIN_BMP = ['ga3win', 'ga4win', 'gabin']; // the panel with a model driven in (FUN_0046e290)
const FADE_MS = 0x12c; // every room cross-fade
const TICK_MS = 33; // one scene event in the original
const rnd = (n: number) => Math.floor(Math.random() * n);

/** Carousel sub-states (selector object +8, FUN_0046e910). */
const SUB = { idle: 0, spin: 0x14, highlight: 0x1e, driveIn: 0x1f, fadeIn: 0x20, unhighlight: 0x32, driveOut: 0x33, fadeOut: 0x34 } as const;

interface Room {
  bg: ImageBitmap;
  spots: HotspotSet;
}

export class Garage implements Scene {
  private game!: Game;
  private rooms: Record<string, Room> = {};
  private img: Record<string, ImageBitmap> = {};
  private state = -1;
  private mouse = { x: 0, y: 0, clicked: false };

  // Context fields (exe offsets in comments).
  private queue: string[] = []; // +0x54 playlist
  private still?: ImageBitmap; // +0x64 bitmap shown when the playlist ends
  private after = -1; // +0x70 state after the playlist
  private scene = -1; // +0x74 scene after the playlist
  private buildReturn = 13; // +0x108 state to return to from the build area
  private videoReturn = 9; // +0x10c state to return to from the video screen
  private videoClip = ''; // +0x110 clip for the video screen
  private movie?: Movie;
  private lastFrame: HTMLCanvasElement | null = null;
  private winMovie?: Movie; // carousel window / video screen movie
  private note = '';
  private panel!: BuildPanel; // +0x80
  private panelModel = -1; // +0x84
  private idle = { phase: 0, until: 0, loops: 0, movie: undefined as Movie | undefined };
  private xfade?: Crossfade;
  private xfadeNext = -1;
  // The carousel (FUN_0046e910). `selected` (+0x3c) is the model driven in, -1 none; it lasts while
  // the scene does. `then` (+0x40) says what follows a drive in / out; `pending` + `action` (+0x54 /
  // +0x58) is a click waiting for the robot to walk off first.
  private selected = -1;
  private sub: number = SUB.idle;
  private then = 0;
  private pending = false;
  private action = 0;
  private robot = { state: 0, count: 0, at: 0, movie: undefined as Movie | undefined }; // +0x44 / +0x48 / +0x4c

  constructor(private request: (sceneId: number) => void) {}

  async enter(game: Game): Promise<void> {
    this.game = game;
    const a = game.assets;
    const room = async (bg: string, mask: string, entries: ButtonEntry[], art?: string, key?: number): Promise<Room> => ({
      bg: await a.image(`${NAV}/${bg}.bmp`),
      spots: new HotspotSet(await HitMask.load(a, `${NAV}/${mask}.bmp`), entries, art ? await a.image(`${NAV}/${art}.bmp`, key) : undefined),
    });
    const blank = (n: number): ButtonEntry[] => Array.from({ length: n }, () => Z);
    this.rooms.main = await room('ga0115', 'ga0115m', blank(6));
    this.rooms.workshop = await room('ga0501', 'ga0501m', WORKSHOP, 'ga0501b');
    // paneldnb uses magenta as its colour key (FUN_0046e450: SetColorKey(0xff00ff)).
    this.rooms.panel = await room('paneldn', 'paneldnm', PANEL, 'paneldnb', KEY_MAGENTA);
    this.rooms.blueprint = await room('ga0302', 'ga0302m', BLUEPRINT, 'ga0302b');
    this.rooms.video = await room('gavideo', 'gavideom', VIDEO, 'gavideob');
    this.rooms.build = await room('gabuild', 'gabuildm', blank(0));
    for (const n of ['gamodel1', 'gamodel2', 'gamodel3', ...WIN_BMP]) this.img[n] = await a.image(`${NAV}/${n}.bmp`, null);
    this.img.bipan = await a.image('shared/build/bipan.bmp', null);
    this.selected = -1;
    this.panel = new BuildPanel(game, 'gapanel');
    await this.panel.load();

    // Activate (FUN_0046bb30): coming back from the Command Centre -> state 6, otherwise 1.
    this.setState(Flags.get('EnteredGarage') === 1 ? 6 : 1);
  }

  exit(): void {
    this.movie?.stop();
    this.winMovie?.stop();
    this.closePanel();
    this.idle.movie?.stop();
    this.robot.movie?.stop();
  }

  // ---- state machine (FUN_0046c170) ----

  private setState(n: number) {
    this.movie?.stop();
    this.movie = undefined;
    if (this.state === 13 || this.state === 27) {
      this.winMovie?.stop();
      this.winMovie = undefined;
    }
    if (this.state === 13) {
      this.robot.movie?.stop();
      this.robot.movie = undefined;
    }
    this.xfade = undefined;
    for (;;) {
      this.note = '';
      const next = this.enterState(n);
      this.state = n;
      if (next < 0) return;
      n = next;
    }
  }

  private skip(): boolean {
    return Flags.get('StepOnIt') === 1;
  }

  /** Queue a movie for state 0; `still` is shown when it ends (the exe's +0x64). */
  private play(names: string[], after: number, still?: string, scene = -1): number {
    this.queue = names;
    this.after = after;
    this.scene = scene;
    this.still = still ? this.rooms[still]?.bg ?? this.img[still] : undefined;
    return 0;
  }

  private enterState(n: number): number {
    switch (n) {
      case 0:
        return this.nextMovie();
      case 1: {
        // FUN_0046c540: first visit plays ga0115; later a random ga0112/ga0114 (skipped with StepOnIt).
        if (!Flags.get('GarageNav.FirstRun')) {
          Flags.set('GarageNav.FirstRun', 1);
          return this.play(['ga0115'], 2, 'main');
        }
        if (this.skip()) return 2;
        return this.play([Math.random() * 100 < 50 ? 'ga0112' : 'ga0114'], 2, 'main');
      }
      case 2:
      case 9:
      case 19:
        this.game.setCursor(1);
        return -1;
      case 3:
        return this.play(['ga0115'], 2, 'main');
      case 4: // back to the City (FUN_0046cb60)
        if (this.skip()) return this.leaveTo(4);
        return this.play(['ga0702'], -1, undefined, 4);
      case 5: // into the Command Centre (FUN_0046cc20)
        Flags.set('EnteredGarage', 1);
        if (this.skip()) return this.leaveTo(9);
        return this.play(['ga0401'], -1, undefined, 9);
      case 6: // returning from the Command Centre: cross-fade into GA0115 (FUN_0046cd60)
        Flags.set('EnteredGarage', 0);
        this.fadeTo(null, this.rooms.main.bg, 2);
        return -1;
      case 7: // to the workshop (FUN_0046ce70): first visit always plays ga0501
        if (Flags.get('ga0501') && this.skip()) return 9;
        Flags.set('ga0501', 1);
        return this.play(['ga0501'], 9, 'workshop');
      case 8:
        return 2;
      case 10:
        return this.play(['ga0501'], 9, 'workshop');
      case 11: // lower the selector panel (FUN_0046d5e0)
        if (this.skip()) return 13;
        if (!Flags.get('SelectorFirstRun')) {
          Flags.set('SelectorFirstRun', 1);
          return this.play(['ga0201', 'paneldn'], 13, 'panel');
        }
        return this.play(['paneldn'], 13, 'panel');
      case 12: // raise it again (FUN_0046d990)
        if (this.skip()) return 2;
        return this.play(['panelup'], 2, 'main');
      case 13:
        this.enterPanel();
        return -1;
      case 14:
        return this.play(['ga0201'], 13, 'panel');
      case 15: // building instructions / troubleshooting from the panel (FUN_0046f0b0)
        this.buildReturn = 16;
        return 22;
      case 16:
        return 13;
      case 17: // to the blueprint room (FUN_0046f160)
        if (Flags.get('ga0302') && this.skip()) return 19;
        Flags.set('ga0302', 1);
        return this.play(['ga0302'], 19, 'blueprint');
      case 18:
        return 2;
      case 20: // building instructions from the blueprint room (FUN_0046fc10)
        this.buildReturn = 21;
        return 22;
      case 21:
        return 19;
      case 22: // build area: first visit plays gabuild.mov (FUN_0046fd00)
        if (!Flags.get('BuildFirstRun')) {
          Flags.set('BuildFirstRun', 1);
          return 26;
        }
        return 24;
      case 23: // leaving the build area (FUN_0046fd60): keep the step for next time
        this.closePanel();
        Flags.set('TroubleShoot', 0);
        return this.buildReturn;
      case 24:
        this.game.setCursor(1);
        this.idleState(0);
        this.openPanel();
        return -1;
      case 25: {
        // FUN_004708e0: the mechanic is sent off; bipan.bmp fades in over the middle (500 ms) -> 26.
        const from = snapshot((g) => this.draw(g));
        this.fadeTo(from, this.img.bipan, 26, 0x1f4, { x: 0x39, y: 0x62, w: 0x203, h: 0x121 });
        return -1;
      }
      case 26:
        return this.play(['gabuild'], 24, 'build');
      case 27:
        this.startVideo();
        return -1;
      case 28:
        return 27;
      case 29:
        return this.videoReturn;
    }
    return -1;
  }

  private leaveTo(scene: number): number {
    this.request(scene);
    return -1;
  }

  // ---- movies (state 0, FUN_0046c260 / FUN_0046c360) ----

  /** Start a cross-fade, then go to state `next` (FUN_0040ac70 / FUN_0040aea0, 300 ms unless given). */
  private fadeTo(from: CanvasImageSource | null, to: CanvasImageSource, next: number, ms = FADE_MS, rect?: { x: number; y: number; w: number; h: number }) {
    this.xfade = new Crossfade(from, to, ms, rect);
    this.xfadeNext = next;
  }

  /** The movie's current (last) frame, kept before the player lets it go. */
  private movieFrame(): HTMLCanvasElement | null {
    const m = this.movie;
    if (!m || m.video.readyState < 2) return null;
    return snapshot((g) => m.draw(g));
  }

  private nextMovie(): number {
    const name = this.queue.shift();
    if (!name) {
      if (this.scene >= 0) return this.leaveTo(this.scene);
      // FUN_0046c360 state 1: a still to show -> cross-fade from the last frame into it.
      if (this.still) {
        this.fadeTo(this.lastFrame ?? this.movieFrame(), this.still, this.after);
        this.lastFrame = null;
        return -1;
      }
      return this.after;
    }
    const path = this.game.assets.find(`${name}.mov`, 'garage');
    if (!path) {
      console.warn('missing movie', name);
      return this.nextMovie();
    }
    this.game.setCursor('none');
    this.movie = new Movie(this.game.assets, path, 0, 0, 640, 480);
    this.movie.play().catch(() => (this.movie = undefined));
    return -1;
  }

  // ---- per frame ----

  update(): void {
    const next = this.event();
    this.mouse.clicked = false;
    if (next >= 0) this.setState(next);
  }

  private event(): number {
    const { x, y, clicked } = this.mouse;
    if (this.xfade && this.state !== 13) {
      if (!this.xfade.done()) return -1;
      this.xfade = undefined;
      return this.xfadeNext;
    }
    switch (this.state) {
      case 0:
        if (clicked && this.movie && !this.movie.ended) {
          this.queue = [];
          this.lastFrame = this.movieFrame();
          this.movie.stop();
        }
        if (this.movie && !this.movie.ended) return -1;
        this.game.setCursor(1);
        return this.nextMovie();
      case 2:
        return this.click(this.rooms.main, x, y, clicked, { 1: 4, 2: 3, 3: 11, 4: 7, 5: 5, 6: 17 });
      case 9: {
        const id = this.clickId(this.rooms.workshop, x, y, clicked);
        if (id === 1) return 8;
        if (id === 2) return 10;
        const clip = { 3: 'ga0511', 4: 'ga0510', 5: 'ga0512', 6: 'ga0513' }[id];
        if (clip) return this.toVideo(clip, 9);
        return -1;
      }
      case 13:
        return this.eventPanel(x, y, clicked);
      case 19: {
        const id = this.clickId(this.rooms.blueprint, x, y, clicked);
        if (id === 1) return 18;
        if (id >= 2 && id <= 4) {
          // FUN_0046f8e0: blueprint 2/3/4 -> BI_Model 1/2/0, building instructions.
          Flags.set('BI_Model', { 2: 1, 3: 2, 4: 0 }[id]!);
          Flags.set('TroubleShoot', 0);
          return 20;
        }
        if (id >= 5 && id <= 7) {
          this.videoClip = 'ga0306';
          this.videoReturn = 19;
          if (this.skip()) return 28;
          return this.play(['ga0305'], 28, 'video');
        }
        if (id === 8) return this.play(['ga0302'], 19, 'blueprint');
        return -1;
      }
      case 24:
        return this.eventBuild(x, y, clicked);
      case 27:
        return this.eventVideo(x, y, clicked);
    }
    return -1;
  }

  private clickId(room: Room, x: number, y: number, clicked: boolean): number {
    const id = room.spots.update(x, y);
    this.game.setCursor(id ? 2 : 1);
    if (!id || !clicked) return 0;
    this.game.setCursor(3);
    return id;
  }

  private click(room: Room, x: number, y: number, clicked: boolean, map: Record<number, number>): number {
    const id = this.clickId(room, x, y, clicked);
    return id && map[id] !== undefined ? map[id] : -1;
  }

  private toVideo(clip: string, back: number): number {
    this.videoClip = clip;
    this.videoReturn = back;
    return 28;
  }

  // ---- build area (FUN_0046fee0 / FUN_004703a0) ----

  /** FUN_0046beb0: open the module for BI_Model at its saved step (BI<n>_Index). */
  private async openPanel() {
    let m = Flags.get('TroubleShoot') ? 3 : Math.max(0, Math.min(3, Flags.get('BI_Model')));
    if (m < 0 || m > 3) m = 0;
    Flags.set('BI_Model', m);
    if (this.panel.active && this.panelModel === m && m !== 3) return;
    this.closePanel();
    this.panelModel = m;
    const start = m === 3 ? 1 : Math.max(1, Flags.get(`BI${m}_Index`));
    await this.panel.open(BI_MODULES[m], start, m === 3).catch((e) => {
      console.warn(e);
      this.panelModel = -1;
    });
  }

  /** FUN_0046c060: close and remember the step (1 once the model is finished). */
  private closePanel() {
    if (!this.panel?.active) return;
    if (this.panelModel >= 0 && this.panelModel < 3) {
      Flags.set(`BI${this.panelModel}_Index`, this.panel.completed ? 1 : this.panel.step);
    }
    this.panel.close();
    this.panelModel = -1;
  }

  private eventBuild(x: number, y: number, clicked: boolean): number {
    this.panel.update();
    this.updateIdle();
    if (this.panel.ejected || this.panel.finished) return 23;
    const id = this.rooms.build.spots.update(x, y);
    // Mask id 2: the mechanic at the right edge; a click sends him off and plays gabuild.mov again.
    const live = id === 2 || this.panel.hot(x, y);
    this.game.setCursor(live ? 2 : 1);
    if (clicked && id === 2 && this.idle.phase !== 0) {
      this.game.setCursor(3);
      return 25;
    }
    return -1;
  }

  /** FUN_0046fda0: the mechanic peeking in (wait, GAbidlei, wait / GAbidlel, GAbidleo). */
  private idleState(phase: number): void {
    const ticks = (lo: number, span: number) => performance.now() + (lo + Math.floor(Math.random() * span)) * 33;
    const play = (n: string) => {
      this.idle.movie?.stop();
      const path = this.game.assets.find(`${n}.mov`, 'garage');
      this.idle.movie = path ? new Movie(this.game.assets, path, IDLE.x, IDLE.y, 84, 200) : undefined;
      this.idle.movie?.play().catch(() => (this.idle.movie = undefined));
    };
    this.idle.phase = phase;
    if (phase === 0) {
      this.idle.movie?.stop();
      this.idle.movie = undefined;
      this.idle.loops = 0;
      this.idle.until = ticks(100, 400);
    } else if (phase === 1) play('gabidlei');
    else if (phase === 2) {
      if (this.idle.loops > 0 && Math.random() * 100 < 34) return this.idleState(4);
      this.idle.loops++;
      this.idle.until = ticks(200, 500);
    } else if (phase === 3) play('gabidlel');
    else if (phase === 4) play('gabidleo');
  }

  private updateIdle() {
    const i = this.idle;
    const done = !i.movie || i.movie.ended;
    if (i.phase === 0 && performance.now() >= i.until && !this.panel.checking) this.idleState(1);
    else if ((i.phase === 1 || i.phase === 3) && done) this.idleState(2);
    else if (i.phase === 2 && performance.now() >= i.until) this.idleState(3);
    else if (i.phase === 4 && done) this.idleState(0);
  }

  // ---- selector panel: model carousel (FUN_0046e910, FUN_0046dae0, FUN_0046dda0, FUN_0046e050) ----

  private model(): number {
    return Math.max(0, Math.min(2, Flags.get('Build_Model')));
  }

  /** FUN_0046e450: the panel (with the driven-in model, if any), the model spinning, the robot waiting. */
  private enterPanel() {
    this.pending = false;
    this.robotState(0);
    this.step(0, false);
    this.sub = SUB.idle;
  }

  /**
   * FUN_0046dae0: Build_Model (and BI_Model) += d, wrapping 0..2. `still` (the arrows): show the model's
   * picture, driving out a different model that's in first; otherwise the model spins (ga?ws).
   */
  private step(d: number, still: boolean) {
    const m = (this.model() + d + 3) % 3;
    Flags.set('Build_Model', m);
    Flags.set('BI_Model', m);
    if (!still) {
      this.playInWindow(`ga${MODELS[m]}s`);
      this.sub = SUB.spin;
      return;
    }
    this.winMovie?.stop();
    this.winMovie = undefined;
    if (this.selected >= 0 && this.selected !== m) {
      this.then = 1;
      this.deselect();
    }
    if (this.robot.state < 0) this.robotState(0);
  }

  /** FUN_0046dda0(0): highlight the model in the window; it then drives in (GA?Win.mov). */
  private select() {
    this.playInWindow(`ga${MODELS[this.model()]}h`);
    this.sub = SUB.highlight;
  }

  /** FUN_0046e050(0): drive the model out (highlight, GA?Wout.mov) once the robot has gone. */
  private deselect() {
    if (this.selected < 0) return;
    if (this.robot.state > 0) {
      this.pending = true;
      this.action = 3;
      return;
    }
    this.playInWindow(`ga${MODELS[this.selected]}h`);
    this.sub = SUB.unhighlight;
  }

  private playFull(name: string) {
    this.movie?.stop();
    const path = this.game.assets.find(`${name}.mov`, 'garage');
    this.movie = path ? new Movie(this.game.assets, path, 0, 0, 640, 480) : undefined;
    this.movie?.play().catch(() => (this.movie = undefined));
  }

  /** The full-screen movie has ended (or was clicked away); keep its last frame for the fade. */
  private fullDone(clicked: boolean): HTMLCanvasElement | null | false {
    if (this.movie && !this.movie.ended && !clicked) return false;
    const frame = this.movieFrame();
    this.movie?.stop();
    this.movie = undefined;
    return frame;
  }

  private winDone(clicked: boolean): boolean {
    if (this.winMovie && !this.winMovie.ended && !clicked) return false;
    this.winMovie?.stop();
    this.winMovie = undefined;
    return true;
  }

  /** FUN_0046e370: the robot that walks in and out at the left (wait, jidlein, wait, jidleout). */
  private robotState(n: number) {
    const r = this.robot;
    r.state = n;
    if (n === 0 || n === 1 || n === 3) {
      r.movie?.stop();
      r.movie = undefined;
    }
    if (n === 0) r.count = 200 + rnd(400);
    else if (n === 2) r.count = 500 + rnd(700); // jidlein's last frame stays
    else if (n === 1 || n === 3) {
      const path = this.game.assets.find(`${n === 1 ? 'jidlein' : 'jidleout'}.mov`, 'garage');
      r.movie = path ? new Movie(this.game.assets, path, ROBOT.x, ROBOT.y, ROBOT.w, ROBOT.h) : undefined;
      r.movie?.play().catch(() => (r.movie = undefined));
    }
  }

  private robotShown(): boolean {
    return this.robot.state >= 1 && this.robot.state <= 3;
  }

  /** One robot tick; returns a state when a waiting click goes somewhere else (FUN_0046e910, +0x44). */
  private robotTick(): number {
    const r = this.robot;
    const now = performance.now();
    if (now - r.at < TICK_MS) return -1;
    r.at = now;
    const done = !r.movie || r.movie.ended;
    switch (r.state) {
      case 0:
        if (this.pending) r.state = 100;
        else if (--r.count < 0) this.robotState(1);
        break;
      case 1:
        if (done) this.robotState(this.pending ? 3 : 2);
        break;
      case 2:
        if (this.pending || --r.count < 0) this.robotState(3);
        break;
      case 3:
        if (done) {
          if (this.pending) r.state = 100;
          else this.robotState(0);
        }
        break;
    }
    if (r.state !== 100) return -1;
    // The robot is gone: do what was clicked.
    r.movie?.stop();
    r.movie = undefined;
    this.pending = false;
    r.state = -1;
    switch (this.action) {
      case 0:
        this.then = 0;
        this.deselect();
        break;
      case 1:
        this.then = 1;
        this.select();
        break;
      case 2:
        this.then = 0;
        this.select();
        break;
      case 3:
        this.deselect();
        break;
      case 10:
        return 12;
      case -1:
        return 14;
    }
    return -1;
  }

  private wait(action: number) {
    this.pending = true;
    this.action = action;
  }

  private eventPanel(x: number, y: number, clicked: boolean): number {
    if (this.sub === SUB.idle) {
      const n = this.robotTick();
      if (n >= 0) return n;
    }
    if (this.pending) {
      this.game.setCursor('none');
      return -1;
    }
    switch (this.sub) {
      case SUB.spin:
        if (this.winDone(clicked)) {
          this.sub = SUB.idle;
          this.step(0, true);
        }
        return -1;
      case SUB.highlight:
        if (this.winDone(false)) {
          // FUN_0046dda0(1): the model drives in full screen.
          this.selected = this.model();
          this.playFull(`ga${MODELS[this.selected]}in`);
          this.sub = SUB.driveIn;
        }
        return -1;
      case SUB.driveIn: {
        const f = this.fullDone(clicked);
        if (f === false) return -1;
        this.xfade = new Crossfade(f, this.img[WIN_BMP[this.selected]], FADE_MS);
        this.sub = SUB.fadeIn;
        return -1;
      }
      case SUB.fadeIn:
        if (!this.xfade?.done()) return -1;
        this.xfade = undefined;
        if (this.then === 1) return 15;
        this.step(0, false);
        return -1;
      case SUB.unhighlight:
        if (this.winDone(false)) {
          // FUN_0046e050(1): the model drives out (GA3Wout / GA4Wout / GABout).
          this.playFull(['ga3wout', 'ga4wout', 'gabout'][this.selected]);
          this.selected = -1;
          this.sub = SUB.driveOut;
        }
        return -1;
      case SUB.driveOut: {
        const f = this.fullDone(clicked);
        if (f === false) return -1;
        this.xfade = new Crossfade(f, this.rooms.panel.bg, FADE_MS);
        this.sub = SUB.fadeOut;
        return -1;
      }
      case SUB.fadeOut:
        if (!this.xfade?.done()) return -1;
        this.xfade = undefined;
        if (this.then === 0) return 12;
        if (this.then === 2) return 14;
        this.step(0, false);
        return -1;
    }
    let id = this.rooms.panel.spots.update(x, y);
    if (id === 7 && !this.robotShown()) id = 0; // the robot is only clickable while it's there
    this.game.setCursor(id ? 2 : 1);
    if (!id || !clicked) return -1;
    this.game.setCursor(3);
    switch (id) {
      case 1: // raise the panel; a model that's in drives out first
        this.wait(this.selected < 0 ? 10 : 0);
        break;
      case 2: // building instructions: the model drives in first
        Flags.set('TroubleShoot', 0);
        if (this.selected >= 0) return 15;
        this.wait(1);
        break;
      case 3:
        Flags.set('TroubleShoot', 1);
        return 15;
      case 4:
      case 5:
        this.step(id === 4 ? -1 : 1, true);
        break;
      case 6: // select: the model drives in
        if (this.selected < 0) this.wait(2);
        break;
      case 7: // the robot: ga0201 again (a model that's in drives out first)
        if (this.selected < 0) this.wait(-1);
        else {
          this.then = 2;
          this.deselect();
        }
        break;
    }
    return -1;
  }

  private playInWindow(name: string) {
    const path = this.game.assets.find(`${name}.mov`, 'garage');
    this.winMovie?.stop();
    if (!path) return;
    this.winMovie = new Movie(this.game.assets, path, MODEL_WIN.x, MODEL_WIN.y, MODEL_WIN.w, MODEL_WIN.h);
    this.winMovie.play().catch(() => (this.winMovie = undefined));
  }

  // ---- video screen (FUN_00470af0 / FUN_00470f10) ----

  private startVideo() {
    const path = this.game.assets.find(`${this.videoClip}.mov`, 'garage');
    this.winMovie = path ? new Movie(this.game.assets, path, VIDEO_RECT.x, VIDEO_RECT.y, VIDEO_RECT.w, VIDEO_RECT.h) : undefined;
    this.winMovie?.play().catch(() => (this.winMovie = undefined));
  }

  private eventVideo(x: number, y: number, clicked: boolean): number {
    const id = this.clickId(this.rooms.video, x, y, clicked);
    if (id === 1) return 29;
    if (id === 2 && this.winMovie) {
      // Play/pause toggle; restart when finished.
      const v = this.winMovie.video;
      if (this.winMovie.ended) {
        this.winMovie.ended = false;
        v.currentTime = 0;
        v.play();
      } else if (v.paused) v.play();
      else v.pause();
    }
    return -1;
  }

  // ---- input / drawing ----

  mouseMove(x: number, y: number): void {
    this.mouse.x = x;
    this.mouse.y = y;
  }

  mouseDown(x: number, y: number): void {
    if (this.state === 24 && this.panel.mouseDown(x, y)) return;
    this.mouse = { x, y, clicked: true };
  }

  mouseUp(): void {
    if (this.state === 24) this.panel.mouseUp();
  }

  keyDown(e: KeyboardEvent): void {
    if (this.state === 24 && this.panel.keyDown(e)) return;
    if (e.key === 'Escape') this.request(2);
    else if (this.movie) this.mouse.clicked = true;
  }

  keyUp(): void {
    if (this.state === 24) this.panel.keyUp();
  }

  draw(g: CanvasRenderingContext2D): void {
    if (this.xfade && (this.state !== 13 || this.sub === SUB.fadeIn || this.sub === SUB.fadeOut)) {
      this.xfade.draw(g);
      return;
    }
    const full = this.movie && (this.state === 0 || this.state === 13);
    if (full && this.movie!.video.readyState >= 2) {
      this.movie!.draw(g);
      return;
    }
    if (this.state === 0) {
      if (this.still) g.drawImage(this.still, 0, 0);
      return;
    }
    const room = this.currentRoom();
    if (!room) return;
    // The panel shows the model that's driven in (GA3Win / GA4Win / GABin) or none (paneldn).
    g.drawImage(this.state === 13 && this.selected >= 0 ? this.img[WIN_BMP[this.selected]] : room.bg, 0, 0);
    room.spots.draw(g);
    if (this.state === 13) {
      const n = this.model() + 1;
      g.drawImage(this.img[`gamodel${n}`], 0, 0, 0x59, 0x5a, MODEL_WIN.x, MODEL_WIN.y, 0x59, 0x5a);
      if (this.winMovie && !this.winMovie.ended) this.winMovie.draw(g);
      if (this.robotShown()) this.robot.movie?.draw(g);
    }
    if (this.state === 27) this.winMovie?.draw(g);
    if (this.state === 24) {
      this.panel.draw(g);
      if (this.idle.movie && this.idle.movie.video.readyState >= 2 && this.idle.phase !== 0) this.idle.movie.draw(g);
    }
    if (this.note) {
      g.fillStyle = 'rgba(0,0,0,0.7)';
      g.fillRect(60, 200, 520, 60);
      g.fillStyle = '#e0ffff';
      g.font = '14px system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillText(this.note, 320, 235, 500);
    }
  }

  private currentRoom(): Room | undefined {
    switch (this.state) {
      case 2:
      case 6:
        return this.rooms.main;
      case 9:
        return this.rooms.workshop;
      case 13:
        return this.rooms.panel;
      case 19:
        return this.rooms.blueprint;
      case 24:
        return this.rooms.build;
      case 27:
        return this.rooms.video;
    }
    return undefined;
  }
}
