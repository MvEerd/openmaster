// Area 15 Nav (scene id 8): the base outside the cockpit, its crane hall and build bench. Ported from
// Cybermas.exe; constructor FUN_0045db10 builds 16 state objects (this+0x98 ...), Activate FUN_0045dfb0
// (state 5 when EnteredArea15 is set, else 1). See docs/area15.md.
//
//  0  movie queue, then state +0x70 (still +0x64) or scene +0x74
//  1  arrival (FUN_0045eae0): first time ar0112 + ar0124, later ar0110/ar0112 + ar0125 (StepOnIt skips)
//  2  ar0124 again (FUN_0045ecf0)
//  3  hub ar0124.bmp, mask ar0124m (FUN_0045eda0 / FUN_0045efd0): 1 City, 2 hall, 3 truck, 4 replay
//  4  into the truck: intruck.mov -> Area 15 cockpit (scene 6) (FUN_0045f100)
//  5  back from the cockpit (FUN_0045f2f0): the hall if AssemblyLine is set, else the hub
//  6  to the City: ar0143 -> scene 4 (FUN_0045f330)
//  7  into the hall: the bench straight away when ShowBuild is set, else 15 (FUN_0045f3f0)
//  8  out of the hall (FUN_0045f8e0): back to the cockpit on an AssemblyLine job, else the hub
//  9  crane (FUN_0045fa20 / FUN_00460480): the claw over five parts; grab, carry, build or troubleshoot
//  10 the instructions panel drops in (bipandn.wav); first time arbuild.mov (FUN_00461690 / FUN_00461870)
//  11 the panel goes up again -> 9 (FUN_00461ad0 / FUN_00461d00)
//  12 bench arbi.bmp + build panel (arpanel) + the worker (FUN_00461f80 / FUN_004625b0)
//  13/14 the worker leaves, arbuild.mov -> 12 (FUN_00462a40, FUN_00462b70)
//  15 hall arrival movies -> 9 (FUN_00462bd0)

import { Game, Scene } from '../engine/game';
import { Movie } from '../engine/media';
import { HitMask } from '../engine/widgets';
import { Flags } from '../engine/flags';
import { BuildPanel } from '../build/panel';

const DIR = 'area15/nav';
const F = (k: string) => `Area15Nav.${k}`;
// FUN_0045e2e0: BI_Model -> module; 5 = troubleshooting, the truck's final test (step 82, plays by itself).
const BI_MODULES = ['8482-0003-0003-0000', '8482-0003-0001-0000', '8482-0003-0004-0000', '8482-0004-0000-0000', '8482-0003-0002-0000', '8482-0003-0001-0000'];
const TROUBLE_STEP = 0x52;
/** Crane x for each part (0x4a0710): claw, truck, fork, container, blade. */
const CRANE_X = [30, 137, 232, 307, 417];
const PART = ['grab', 'truck', 'fork', 'cont', 'blade'];
/** Pendant buttons (0x4a0630): normal src, pressed src, size, position; index = aram id - 1. */
const PENDANT: [number, number, number, number, number, number, number, number][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 36, 25, 18, 539, 208],
  [0, 18, 0, 54, 25, 18, 567, 208],
  [27, 0, 27, 36, 31, 26, 573, 258],
  [60, 0, 60, 36, 30, 26, 553, 283],
  [92, 0, 92, 36, 29, 26, 534, 307],
  [0, 0, 0, 0, 0, 0, 0, 0],
];

type Mode = 'idle' | 'carry' | 'grabbing' | 'dropping' | 'moving' | 'intro';

interface Worker {
  phase: number;
  until: number;
  loops: number;
  movie?: Movie;
}

export class Area15Nav implements Scene {
  private game!: Game;
  private img: Record<string, ImageBitmap> = {};
  private hubMask!: HitMask;
  private hallMask!: HitMask;
  private benchMask!: HitMask;
  private state = -1;
  private queue: string[] = [];
  private after = -1;
  private scene = -1;
  private still?: ImageBitmap;
  private movie?: Movie;
  private mouse = { x: 0, y: 0, clicked: false, down: 0 };
  private atmo?: AudioBufferSourceNode;
  private panel!: BuildPanel; // +0x90
  private panelModel = -1; // +0x94
  private prevState = -1; // +0xd8
  // crane (state 9)
  private model = 2; // +0x54 BI_Model
  private craneX = CRANE_X[2];
  private mode: Mode = 'idle';
  private target = -1; // +0x58 part to carry next
  private dir = 0;
  private craneSound?: AudioBufferSourceNode;
  private craneT0 = 0;
  private craneMs = 1000;
  private hallMovie?: Movie;
  private pressed = 0;
  private hallWorker: Worker = { phase: 0, until: 0, loops: 0 };
  private benchWorker: Worker = { phase: 0, until: 0, loops: 0 };
  private slide = { y: -480, t0: 0, ms: 1000, dir: 1 };

  constructor(private request: (sceneId: number) => void) {}

  async enter(game: Game): Promise<void> {
    this.game = game;
    const a = game.assets;
    for (const n of ['ar0124', 'ar0201', 'ar0201f', 'arnj', 'arbi']) this.img[n] = await a.image(`${DIR}/${n}.bmp`, null);
    this.img.claw = await a.image(`${DIR}/arclaw.bmp`);
    this.img.buttons = await a.image(`${DIR}/arabuts.bmp`);
    this.img.bipan = await a.image('shared/build/bipan.bmp');
    this.hubMask = await HitMask.load(a, `${DIR}/ar0124m.bmp`);
    this.hallMask = await HitMask.load(a, `${DIR}/aram.bmp`);
    this.benchMask = await HitMask.load(a, `${DIR}/arbim.bmp`);
    this.panel = new BuildPanel(game, 'arpanel');
    await this.panel.load();
    this.setState(Flags.get('EnteredArea15') === 1 ? 5 : 1);
  }

  exit(): void {
    this.movie?.stop();
    this.hallMovie?.stop();
    this.atmo?.stop();
    this.craneSound?.stop();
    this.hallWorker.movie?.stop();
    this.benchWorker.movie?.stop();
    this.closePanel();
  }

  private skip() {
    return Flags.get('StepOnIt') === 1;
  }

  // ---- state machine ----

  private setState(n: number) {
    this.movie?.stop();
    this.movie = undefined;
    for (;;) {
      const next = this.enterState(n);
      this.prevState = this.state;
      this.state = n;
      if (next < 0) return;
      n = next;
    }
  }

  private play(names: string[], after: number, still?: string, scene = -1): number {
    this.queue = names;
    this.after = after;
    this.scene = scene;
    this.still = still ? this.img[still] : undefined;
    return 0;
  }

  private enterState(n: number): number {
    switch (n) {
      case 0:
        return this.nextMovie();
      case 1: {
        const first = !Flags.get(F('FirstRun'));
        Flags.set(F('FirstRun'), 1);
        if (first) return this.play(['ar0112', 'ar0124'], 3, 'ar0124');
        if (this.skip()) return 3;
        return this.play([Math.random() * 100 < 50 ? 'ar0110' : 'ar0112', 'ar0125'], 3, 'ar0124');
      }
      case 2:
        return this.play(['ar0124'], 3, 'ar0124');
      case 3:
        this.game.setCursor(1);
        this.loopAtmo('aratmo');
        return -1;
      case 4:
        Flags.set('EnteredArea15', 1);
        this.stopAtmo();
        if (this.skip()) {
          this.request(6);
          return -1;
        }
        return this.play(['intruck'], -1, undefined, 6);
      case 5:
        Flags.set('EnteredArea15', 0);
        return Flags.get('AssemblyLine') ? 7 : 3;
      case 6:
        this.stopAtmo();
        if (this.skip()) {
          this.request(4);
          return -1;
        }
        return this.play(['ar0143'], -1, undefined, 4);
      case 7:
        this.loopAtmo('alatmo');
        return !Flags.get('AssemblyLine') && Flags.get(F('ShowBuild')) === 1 ? 12 : 15;
      case 8:
        this.closePanel();
        this.stopAtmo();
        if (Flags.get('AssemblyLine')) {
          Flags.set('EnteredArea15', 1);
          this.request(6);
          return -1;
        }
        return 3;
      case 9:
        this.enterCrane();
        return -1;
      case 10:
        Flags.set(F('ShowBuild'), 1);
        this.startSlide('bipandn', 1);
        return -1;
      case 11:
        Flags.set(F('ShowBuild'), 0);
        this.closePanel();
        this.startSlide('bipanup', -1);
        return -1;
      case 12:
        this.game.setCursor(1);
        this.workerState(this.benchWorker, 0, 'bench');
        this.openPanel();
        return -1;
      case 13:
      case 14:
        return this.play(['arbuild'], 12, 'arbi');
      case 15:
        return this.hallArrival();
    }
    return -1;
  }

  /** FUN_00462bd0: the hall's arrival movies, then the crane. */
  private hallArrival(): number {
    Flags.set(F('BI_Model'), 2);
    if (Flags.get('AssemblyLine')) return this.play([Flags.get('BuildTruck') ? 'ar0203' : 'ar0210'], 9, 'ar0201');
    if (Flags.get(F('AFirstRun')) !== 1) {
      Flags.set(F('AFirstRun'), 1);
      return this.play(['ar0201', 'ar0202'], 9, 'ar0201');
    }
    if (Math.random() < 0.5 && !this.skip()) return this.play(['ar0201', 'ar0203'], 9, 'ar0201');
    return 9;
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
    const path = this.game.assets.find(`${name}.mov`, 'area15');
    if (!path) return this.nextMovie();
    this.game.setCursor('none');
    this.movie = new Movie(this.game.assets, path, 0, 0, 640, 480);
    this.movie.play().catch(() => (this.movie = undefined));
    return -1;
  }

  private async loopAtmo(name: string) {
    this.stopAtmo();
    const buf = await this.game.assets.sound(`${DIR}/${name}.wav`).catch(() => null);
    if (!buf || this.atmo) return;
    const src = this.game.assets.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(this.game.assets.out);
    src.start();
    this.atmo = src;
  }

  private stopAtmo() {
    this.atmo?.stop();
    this.atmo = undefined;
  }

  // ---- crane (state 9) ----

  private enterCrane() {
    this.game.setCursor(1);
    let m = Flags.get(F('BI_Model'));
    if (m === 5) m = 2;
    this.model = Math.max(0, Math.min(4, m));
    Flags.set(F('BI_Model'), this.model);
    this.craneX = CRANE_X[this.model];
    // Back from the bench (state 11) the part is still on the hook.
    this.mode = this.prevState === 11 ? 'carry' : 'idle';
    if (this.mode === 'carry') this.showCarry();
    this.workerState(this.hallWorker, 0, 'hall');
  }

  private hallFull(name: string, loop = false): Movie | undefined {
    this.hallMovie?.stop();
    const path = this.game.assets.find(`${name}.mov`, 'area15');
    this.hallMovie = path ? new Movie(this.game.assets, path, 0, 0, 640, 480, { loop }) : undefined;
    this.hallMovie?.play().catch(() => (this.hallMovie = undefined));
    return this.hallMovie;
  }

  private showCarry() {
    this.hallFull(`ar${PART[this.model]}c`, true);
  }

  /** Pendant buttons live? (FUN_0041a570 on the button objects.) */
  private live(id: number): boolean {
    if (this.mode === 'grabbing' || this.mode === 'dropping' || this.mode === 'moving' || this.mode === 'intro') return false;
    const carrying = this.mode === 'carry';
    switch (id) {
      case 1:
      case 7:
        return !carrying;
      case 2:
        return this.model > 0;
      case 3:
        return this.model < 4;
      case 4:
        return true;
      case 5:
        return carrying; // build: only with a part on the hook
      case 6:
        return !carrying; // troubleshoot
    }
    return false;
  }

  private moveCrane(dir: number) {
    this.dir = dir;
    this.mode = 'moving';
    this.craneT0 = performance.now();
    this.game.assets.sound(`${DIR}/crane.wav`).then((buf) => {
      this.craneMs = buf.duration * 1000;
      this.craneT0 = performance.now();
      const src = this.game.assets.ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.game.assets.out);
      src.start();
      this.craneSound = src;
    }, () => (this.craneMs = 1000));
  }

  private updateCrane(x: number, y: number, clicked: boolean): number {
    this.updateWorker(this.hallWorker, 'hall');
    const done = !this.hallMovie || this.hallMovie.ended;
    switch (this.mode) {
      case 'grabbing': // ar*u done -> carry (state 2 -> 3)
        if (done || clicked) {
          this.mode = 'carry';
          this.showCarry();
        }
        return -1;
      case 'dropping': // ar*d done -> claw back, maybe move on (states 5 -> 6)
        if (done || clicked) {
          this.hallMovie?.stop();
          this.hallMovie = undefined;
          this.mode = 'idle';
          if (this.target >= 0) {
            this.moveCrane(this.target - this.model);
            this.target = -1;
          }
        }
        return -1;
      case 'moving': {
        // States 7 / 8: the claw slides to the next part with crane.wav.
        const p = Math.min(1, (performance.now() - this.craneT0) / this.craneMs);
        const from = CRANE_X[this.model];
        const to = CRANE_X[this.model + this.dir] ?? from;
        this.craneX = from + (to - from) * p;
        if (p >= 1) {
          this.model += this.dir;
          Flags.set(F('BI_Model'), this.model);
          this.craneX = CRANE_X[this.model];
          this.mode = 'idle';
        }
        return -1;
      }
      case 'intro':
        if (done) {
          this.hallMovie?.stop();
          this.hallMovie = undefined;
          this.mode = 'idle';
        }
        return -1;
    }
    const id = this.hallMask.at(x, y);
    this.game.setCursor(this.live(id) ? 2 : 1);
    if (!clicked || !this.live(id)) return -1;
    this.game.setCursor(3);
    const carrying = this.mode === 'carry';
    switch (id) {
      case 1:
        return 8;
      case 2:
      case 3: {
        const d = id === 2 ? -1 : 1;
        if (carrying) {
          this.target = this.model + d;
          this.hallFull(`ar${PART[this.model]}d`);
          this.mode = 'dropping';
        } else this.moveCrane(d);
        return -1;
      }
      case 4:
        if (carrying) {
          this.target = -1;
          this.hallFull(`ar${PART[this.model]}d`);
          this.mode = 'dropping';
        } else {
          this.hallFull(`ar${PART[this.model]}u`);
          this.mode = 'grabbing';
        }
        return -1;
      case 5:
        return 10;
      case 6:
        Flags.set(F('BI_Model'), 5);
        return 10;
      case 7:
        // The worker: he stands up and explains the crane again (ar0201 + ar0202).
        this.hallFull('aridleup');
        this.hallMovie?.finished().then(() => {
          if (this.state !== 9) return;
          this.model = 2;
          this.craneX = CRANE_X[2];
          Flags.set(F('BI_Model'), 2);
          this.hallFull('ar0201');
          this.hallMovie?.finished().then(() => this.state === 9 && this.hallFull('ar0202'));
        });
        this.mode = 'intro';
        return -1;
    }
    return -1;
  }

  // ---- workers ----

  private workerState(w: Worker, phase: number, where: 'hall' | 'bench'): void {
    const ticks = (lo: number, span: number) => performance.now() + (lo + Math.floor(Math.random() * span)) * 33;
    const rect = where === 'hall' ? [0, 0xfe, 60, 72] : [0x209, 0xff, 0x77, 0xe0];
    const play = (n: string) => {
      w.movie?.stop();
      const path = this.game.assets.find(`${n}.mov`, 'area15');
      w.movie = path ? new Movie(this.game.assets, path, rect[0], rect[1], rect[2], rect[3]) : undefined;
      w.movie?.play().catch(() => (w.movie = undefined));
    };
    const clip = (i: number) => (where === 'hall' ? `aridlel${i}` : `arbidle${i}`);
    w.phase = phase;
    if (phase === 0) {
      w.loops = 0;
      w.until = ticks(200, 500);
    } else if (phase === 1) play(clip(1));
    else if (phase === 2) {
      // FUN_00460320: after three loops a 21% chance to leave; else loop clip 2 (70%) or 3.
      if (w.loops > 2 && Math.random() * 100 < 21) return this.workerState(w, 3, where);
      w.loops++;
      play(where === 'hall' ? clip(Math.random() * 100 < 70 ? 2 : 3) : clip(2 + Math.floor(Math.random() * 3)));
    } else if (phase === 3) play(where === 'hall' ? clip(4) : clip(5));
  }

  private updateWorker(w: Worker, where: 'hall' | 'bench') {
    const done = !w.movie || w.movie.ended;
    if (w.phase === 0 && performance.now() >= w.until) this.workerState(w, 1, where);
    else if ((w.phase === 1 || w.phase === 2) && done) this.workerState(w, 2, where);
    else if (w.phase === 3 && done) {
      w.movie?.stop();
      w.movie = undefined;
      this.workerState(w, 0, where);
    }
  }

  // ---- panel (states 10-12) ----

  private async startSlide(sound: string, dir: number) {
    this.slide = { y: dir > 0 ? -480 : 0, t0: performance.now(), ms: 1000, dir };
    const buf = await this.game.assets.sound(`shared/build/${sound}.wav`).catch(() => null);
    if (buf) {
      this.slide.ms = buf.duration * 1000;
      this.slide.t0 = performance.now();
      void this.game.sound.play(`shared/build/${sound}.wav`);
    }
  }

  private updateSlide(): number {
    const p = Math.min(1, (performance.now() - this.slide.t0) / this.slide.ms);
    this.slide.y = this.slide.dir > 0 ? -480 + 480 * p : -480 * p;
    if (p < 1) return -1;
    if (this.state === 11) return 9;
    // FUN_00461870: troubleshooting or a repeat visit go straight to the bench, the first time via arbuild.
    if (Flags.get(F('BI_Model')) === 5 || Flags.get('Shared.BuildFirstRun') === 1) return 12;
    Flags.set('Shared.BuildFirstRun', 1);
    return 14;
  }

  private async openPanel() {
    const m = Math.max(0, Math.min(5, Flags.get(F('BI_Model'))));
    if (this.panel.active && m === this.panelModel && m !== 5) return;
    this.closePanel();
    this.panelModel = m;
    const start = m === 5 ? TROUBLE_STEP : Math.max(1, Flags.get(F(`BI${m}_Index`)));
    await this.panel.open(BI_MODULES[m], start, m === 5).catch((e) => {
      console.warn(e);
      this.panelModel = -1;
    });
  }

  /** FUN_0045e4a0: remember the step (1 once finished). */
  private closePanel() {
    if (!this.panel?.active) return;
    if (this.panelModel >= 0 && this.panelModel < 5) {
      Flags.set(F(`BI${this.panelModel}_Index`), this.panel.completed ? 1 : this.panel.step);
    }
    this.panel.close();
    this.panelModel = -1;
  }

  /** FUN_004625b0: the bench; arbim 1 leaves the hall, 2 the worker. */
  private updateBench(x: number, y: number, clicked: boolean): number {
    this.panel.update();
    this.updateWorker(this.benchWorker, 'bench');
    if (this.panel.ejected || this.panel.finished) return 11;
    const id = this.benchMask.at(x, y);
    this.game.setCursor(id === 1 || (id === 2 && this.benchWorker.phase !== 0) || this.panel.hot(x, y) ? 2 : 1);
    if (!clicked) return -1;
    if (id === 1) {
      this.game.setCursor(3);
      return 8;
    }
    if (id === 2 && this.benchWorker.phase !== 0 && !this.panel.checking) {
      this.game.setCursor(3);
      this.benchWorker.movie?.stop();
      this.benchWorker.movie = undefined;
      return 13;
    }
    return -1;
  }

  // ---- frame / input ----

  update(): void {
    const { x, y, clicked } = this.mouse;
    this.mouse.clicked = false;
    let next = -1;
    switch (this.state) {
      case 0:
        if (clicked) {
          this.queue = [];
          this.movie?.stop();
        }
        if (!this.movie || this.movie.ended) next = this.nextMovie();
        break;
      case 3: {
        // FUN_0045efd0: 1 City, 2 the hall, 3 the truck, 4 the arrival again.
        const id = this.hubMask.at(x, y);
        this.game.setCursor(id ? 2 : 1);
        if (clicked && id) {
          this.game.setCursor(3);
          next = { 1: 6, 2: 7, 3: 4, 4: 2 }[id] ?? -1;
        }
        break;
      }
      case 9:
        next = this.updateCrane(x, y, clicked);
        break;
      case 10:
      case 11:
        next = this.updateSlide();
        break;
      case 12:
        next = this.updateBench(x, y, clicked);
        break;
    }
    if (next >= 0) {
      if (this.state === 9) {
        this.hallMovie?.stop();
        this.hallMovie = undefined;
        this.hallWorker.movie?.stop();
        this.hallWorker.movie = undefined;
      }
      if (this.state === 12) {
        this.benchWorker.movie?.stop();
        this.benchWorker.movie = undefined;
      }
      this.setState(next);
    }
  }

  mouseMove(x: number, y: number): void {
    this.mouse.x = x;
    this.mouse.y = y;
  }

  mouseDown(x: number, y: number): void {
    if (this.state === 12 && this.panel.mouseDown(x, y)) return;
    if (this.state === 9) this.pressed = this.hallMask.at(x, y);
    this.mouse = { x, y, clicked: true, down: 1 };
  }

  mouseUp(): void {
    this.pressed = 0;
    if (this.state === 12) this.panel.mouseUp();
  }

  keyDown(e: KeyboardEvent): void {
    if (this.state === 12 && this.panel.keyDown(e)) return;
    if (e.key === 'Escape') this.request(2);
    else if (this.movie || this.hallMovie) this.mouse.clicked = true;
  }

  keyUp(): void {
    if (this.state === 12) this.panel.keyUp();
  }

  draw(g: CanvasRenderingContext2D): void {
    switch (this.state) {
      case 0:
        if (this.movie && this.movie.video.readyState >= 2) this.movie.draw(g);
        else if (this.still) g.drawImage(this.still, 0, 0);
        return;
      case 3:
        g.drawImage(this.img.ar0124, 0, 0);
        return;
      case 9:
        this.drawCrane(g);
        return;
      case 10:
      case 11:
        g.drawImage(this.img.arnj, 0, 0);
        g.drawImage(this.img.bipan, 0, Math.round(this.slide.y));
        return;
      case 12:
        g.drawImage(this.img.arbi, 0, 0);
        this.panel.draw(g);
        if (this.benchWorker.movie && this.benchWorker.phase !== 0 && this.benchWorker.movie.video.readyState >= 2) this.benchWorker.movie.draw(g);
        return;
    }
  }

  private drawCrane(g: CanvasRenderingContext2D) {
    const full = this.hallMovie && this.hallMovie.video.readyState >= 2;
    if (full) this.hallMovie!.draw(g);
    else {
      g.drawImage(this.img.ar0201f, 0, 0);
      g.drawImage(this.img.claw, 0, 0, 0x60, 0xdc, Math.round(this.craneX), 0, 0x60, 0xdc);
    }
    // Carrying: the pendant (arabuts 0,0x49 118x215) over the movie (FUN_00460480 mode 1).
    if (this.mode === 'carry') g.drawImage(this.img.buttons, 0, 0x49, 0x76, 0xd7, 0x20a, 0xa0, 0x76, 0xd7);
    for (let i = 0; i < PENDANT.length; i++) {
      const [sx, sy, px, py, w, h, x, y] = PENDANT[i];
      if (!w) continue;
      const id = i + 1;
      const down = this.pressed === id && this.live(id);
      g.drawImage(this.img.buttons, down ? px : sx, down ? py : sy, w, h, x, y, w, h);
    }
    const w = this.hallWorker;
    if (!full && w.movie && w.phase !== 0 && w.movie.video.readyState >= 2) w.movie.draw(g);
  }
}
