// The building-instructions panel shared by the Garage, the Colosseum locker room and Area 15,
// ported from Cybermas.exe's build object (constructor FUN_0040e190, open FUN_0040ea90, frame
// FUN_0040ed20, surfaces FUN_0040f320) and its step player (FUN_00410420 ... FUN_00410f70).
//
// The host draws its own background (arbi.bmp, gabi ..., the panel frame is part of it); the panel
// draws the step movie on the 512x288 screen at (58,99), the control strip (arpanel / gapanel /
// copanel.mov, 340x72 at (144,397), 18 frames that morph the playback buttons into the ✓/✗ buttons
// of a check), the buttons from shared\build\bibuttns.bmp (rows: normal / disabled / pressed), the
// step counter (binumbrs.bmp, 32x5 cells of 20x11) and the red circle (shared\trouble\tscircle.bmp)
// over a step's check spot.
//
// Steps come from a LEGOModule 1001 file (see module.ts): intro movie, build movie, turn movie and an
// optional check. Clicking the circle runs the check (a 1002 graph, trouble.ts).

import type { Game } from '../engine/game';
import { parseModule } from './module';
import type { BuildModule, BuildStep, TroubleModule } from './module';
import { BTN, TroubleGraph } from './trouble';
import { QtVideo } from '../qt/video';

const SCREEN = { x: 0x3a, y: 99, w: 512, h: 288 };
const STRIP = { x: 0x90, y: 0x18d, w: 0x154, h: 0x48, frames: 18 };
const STRIP_MS = 0x41; // a strip frame every 65 ms
const FPS = 15;
const HINT_MS = 5000;

interface Btn {
  key: string;
  sx: number;
  w: number;
  h: number;
  x: number;
  y: number;
  /** DIK code in the exe, as a KeyboardEvent.key here. */
  keys: string[];
  trouble?: boolean;
}

// FUN_0040e190: source x in bibuttns.bmp, size, position, key.
const BUTTONS: Btn[] = [
  { key: 'prev', sx: 0x47, w: 0x20, h: 0x18, x: 0xcb, y: 0x198, keys: ['Delete', 'Home'] },
  { key: 'next', sx: 0xcb, w: 0x21, h: 0x18, x: 0x188, y: 0x198, keys: ['PageDown', 'End'] },
  { key: 'play', sx: 0x69, w: 0x3f, h: 0x18, x: 0x11b, y: 0x1b4, keys: [' '] },
  { key: 'back', sx: 0x26, w: 0x21, h: 0x18, x: 0xcb, y: 0x1b4, keys: ['ArrowLeft'] },
  { key: 'fwd', sx: 0xa9, w: 0x21, h: 0x18, x: 0x188, y: 0x1b4, keys: ['ArrowRight'] },
  { key: 'eject', sx: 0, w: 0x26, h: 0x20, x: 0x12b, y: 0x2f, keys: ['Backspace', 'Escape'] },
  { key: 'no', sx: 0x108, w: 0x3f, h: 0x27, x: 0xf4, y: 0x19d, keys: ['ArrowLeft', 'n'], trouble: true },
  { key: 'yes', sx: 0x147, w: 0x40, h: 0x27, x: 0x147, y: 0x19d, keys: ['ArrowRight', 'Enter', 'y'], trouble: true },
  { key: 'replay', sx: 0xed, w: 0x1b, h: 0x27, x: 0xb7, y: 0x19d, keys: [' '], trouble: true },
];
const NUMBER = { x: 0x130, y: 0x19e, w: 0x14, h: 0xb };

/** A step movie on the panel screen: plays forward with the video, backward and frame by frame by seeking. */
class Clip {
  readonly video: QtVideo;
  private reverse = false;
  private ready: Promise<void>;

  constructor(url: string) {
    const v = new QtVideo();
    v.src = url;
    this.video = v;
    this.ready = new Promise((r) => {
      v.addEventListener('loadeddata', () => r(), { once: true });
      v.addEventListener('error', () => r(), { once: true });
    });
  }

  loaded(): Promise<void> {
    return this.ready;
  }

  get duration(): number {
    return Number.isFinite(this.video.duration) ? this.video.duration : 0;
  }

  get atStart(): boolean {
    return this.video.currentTime <= 0.5 / FPS;
  }

  get atEnd(): boolean {
    return this.video.ended || this.video.currentTime >= this.duration - 0.5 / FPS;
  }

  get playing(): boolean {
    return this.reverse || !this.video.paused;
  }

  play(): void {
    this.reverse = false;
    this.video.play().catch(() => {});
  }

  playBackward(): void {
    this.video.pause();
    this.reverse = true;
  }

  pause(): void {
    this.reverse = false;
    this.video.pause();
  }

  seek(t: number): void {
    this.video.currentTime = Math.max(0, Math.min(this.duration, t));
  }

  toStart(): void {
    this.pause();
    this.seek(0);
  }

  toEnd(): void {
    this.pause();
    this.seek(this.duration);
  }

  step(frames: number): void {
    this.pause();
    this.seek(this.video.currentTime + frames / FPS);
  }

  tick(dt: number): void {
    if (!this.reverse) return;
    this.seek(this.video.currentTime - dt / 1000);
    if (this.atStart) this.reverse = false;
  }

  dispose(): void {
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
  }

  draw(g: CanvasRenderingContext2D): void {
    if (this.video.readyState >= 2) g.drawImage(this.video.canvas, SCREEN.x, SCREEN.y, SCREEN.w, SCREEN.h);
  }
}

type Phase = 'intro' | 'build' | 'turn' | 'turnBack';

export class BuildPanel {
  private mod: BuildModule | null = null;
  private modName = '';
  /** 1-based step shown (+0x54 / +0x50 of the step player). */
  step = 1;
  private shownStep = 1;
  private clip: Clip | null = null;
  private phase: Phase = 'build';
  private strip!: QtVideo;
  private stripFrame = 0;
  private stripTarget = 0;
  private stripAt = 0;
  private art: Record<string, ImageBitmap> = {};
  private pressed: string | null = null;
  private pressAt = 0;
  private repeatAt = 0;
  private graph: TroubleGraph | null = null;
  private checkMovie: Clip | null = null;
  private narration?: AudioBufferSourceNode;
  private narrating = false;
  private hints = 0;
  private hintAt = 0;
  private endPlayed = false;
  private last = 0;
  private busy = false;
  /** Set when the eject button is pressed; the host closes the panel. */
  ejected = false;
  /** Autoplay (troubleshooting) mode ran through every step (FUN_0040ed20 returns false). */
  finished = false;
  /** The last step has been reached and played (the step index is saved as 1 then, FUN_0046c060). */
  get completed(): boolean {
    return this.endPlayed;
  }
  /** +0x38 / step player +0x5e: steps play on and checks start by themselves (troubleshooting). */
  private autoplay = false;
  /** True from open() until the panel is closed. */
  active = false;

  constructor(
    private game: Game,
    private stripName: 'arpanel' | 'gapanel' | 'copanel',
  ) {}

  async load(): Promise<void> {
    const a = this.game.assets;
    this.art.buttons = await a.image('shared/build/bibuttns.bmp', null);
    this.art.numbers = await a.image('shared/build/binumbrs.bmp', null);
    this.art.circle = await a.image('shared/trouble/tscircle.bmp', 0xffffff);
    const v = new QtVideo();
    v.src = a.url(`shared/build/${this.stripName}.mov`);
    v.muted = true;
    this.strip = v;
  }

  /** FUN_0040ea90: load a building-instructions module and show `start` (1-based). */
  async open(moduleName: string, start = 1, autoplay = false): Promise<void> {
    const text = await this.game.assets.text(`modules/${moduleName.toLowerCase()}`);
    const m = parseModule(text);
    if (m.kind !== 1001) throw new Error(`${moduleName} is not a building-instructions module`);
    this.mod = m;
    this.modName = moduleName.toLowerCase();
    this.active = true;
    this.ejected = false;
    this.finished = false;
    this.autoplay = autoplay;
    this.endPlayed = false;
    this.stripFrame = this.stripTarget = 0;
    this.showStrip();
    this.last = performance.now();
    await this.enterStep(Math.max(1, Math.min(start, m.steps.length)), 'forward');
  }

  close(): void {
    this.endCheck();
    this.clip?.dispose();
    this.clip = null;
    this.active = false;
    this.mod = null;
  }

  get count(): number {
    return this.mod?.steps.length ?? 0;
  }

  private get cur(): BuildStep | null {
    return this.mod?.steps[this.step - 1] ?? null;
  }

  private sfx(name: string) {
    void this.game.sound.play(`shared/build/${name}.wav`);
  }

  // ---- step player ----

  private async show(path: string, at: 'start' | 'end', then?: 'play' | 'back') {
    if (!path) return false;
    const c = new Clip(this.game.assets.url(path));
    await c.loaded();
    this.clip?.dispose();
    this.clip = c;
    if (at === 'end') c.toEnd();
    else c.toStart();
    if (then === 'play') c.play();
    if (then === 'back') c.playBackward();
    return true;
  }

  /** FUN_00410da0: go to step i; forward plays intro then build, backward shows the build's end. */
  private async enterStep(i: number, dir: 'forward' | 'backward') {
    if (!this.mod) return;
    this.busy = true;
    this.step = this.shownStep = i;
    this.hints = 0;
    this.hintAt = performance.now();
    const s = this.cur!;
    if (dir === 'forward') {
      if (s.intro) {
        this.phase = 'intro';
        await this.show(s.intro, 'start', 'play');
      } else {
        this.phase = 'build';
        await this.show(s.build, 'start', 'play');
      }
    } else {
      this.phase = 'build';
      await this.show(s.build, 'end');
    }
    this.busy = false;
  }

  /** ▶| (FUN_004104c0 / FUN_00410630): turn the model if the step says so, then the next step. */
  private async nextStep() {
    const s = this.cur;
    if (!s || this.busy) return;
    if (this.step >= this.count) {
      this.clip?.toEnd();
      return;
    }
    if (s.turn && this.phase === 'build') {
      this.phase = 'turn';
      this.busy = true;
      await this.show(s.turn, 'start', 'play');
      this.busy = false;
      return;
    }
    await this.enterStep(this.step + 1, 'forward');
  }

  /** |◀ (FUN_00410530): back to the start of this step, or to the end of the previous one. */
  private async prevStep() {
    if (!this.clip || this.busy) return;
    if (!this.clip.atStart || this.phase !== 'build') {
      if (this.phase !== 'build') await this.show(this.cur!.build, 'start');
      this.phase = 'build';
      this.clip?.toStart();
      return;
    }
    if (this.step <= 1) return;
    const prev = this.mod!.steps[this.step - 2];
    if (prev.turn) {
      this.step--;
      this.shownStep = this.step;
      this.phase = 'turnBack';
      this.busy = true;
      await this.show(prev.turn, 'end', 'back');
      this.busy = false;
      return;
    }
    await this.enterStep(this.step - 1, 'backward');
  }

  // ---- checks ----

  private spotRect(): { x: number; y: number; w: number; h: number } | null {
    const s = this.cur;
    if (!s?.spot || !s.check || this.graph) return null;
    // FUN_004108a0: the circle shows once the build movie has stopped.
    if (this.phase !== 'build' || !this.clip || this.clip.playing) return null;
    const { x, y, w, h } = s.spot;
    return { x: SCREEN.x + x - w / 2, y: SCREEN.y + y - h / 2, w, h };
  }

  /** FUN_0040db10: inside the ellipse of the check spot. */
  private inSpot(px: number, py: number): boolean {
    const r = this.spotRect();
    if (!r) return false;
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    return ((px - cx) / (r.w / 2)) ** 2 + ((py - cy) / (r.h / 2)) ** 2 < 1;
  }

  private checkLoading = false;

  private async startCheck() {
    const s = this.cur;
    if (!s?.check || this.checkLoading || this.graph) return;
    this.checkLoading = true;
    this.clip?.pause();
    const media = {
      showMovie: (p: string | null) => {
        this.checkMovie?.dispose();
        this.checkMovie = null;
        if (!p) return;
        const c = new Clip(this.game.assets.url(p));
        c.loaded().then(() => c.play());
        this.checkMovie = c;
      },
      movieEnded: () => !this.checkMovie || this.checkMovie.atEnd,
      playSound: (p: string) => {
        this.narration?.stop();
        this.narrating = true;
        this.game.assets.sound(p).then(
          (buf) => {
            if (!this.narrating) return;
            const src = this.game.assets.ctx.createBufferSource();
            src.buffer = buf;
            src.connect(this.game.assets.out);
            src.onended = () => {
              if (this.narration === src) this.narrating = false;
            };
            src.start();
            this.narration = src;
          },
          () => (this.narrating = false),
        );
      },
      soundPlaying: () => this.narrating,
      stopSound: () => {
        this.narrating = false;
        this.narration?.stop();
        this.narration = undefined;
      },
      now: () => performance.now(),
      loadModule: async (name: string) => {
        const m = parseModule(await this.game.assets.text(`modules/${name.toLowerCase()}`));
        if (m.kind !== 1002) throw new Error(`${name} is not a troubleshooting module`);
        return m as TroubleModule;
      },
    };
    let m: TroubleModule;
    try {
      m = await media.loadModule(s.check);
    } finally {
      this.checkLoading = false;
    }
    if (!this.active) return;
    this.graph = new TroubleGraph(m, media);
    this.graph.start();
    this.stripTarget = STRIP.frames - 1;
  }

  private endCheck() {
    this.graph?.stop();
    this.graph = null;
    this.checkMovie?.dispose();
    this.checkMovie = null;
    this.stripTarget = 0;
  }

  // ---- buttons ----

  private stripMoving(): boolean {
    return this.stripFrame !== this.stripTarget;
  }

  private enabled(b: Btn): boolean {
    if (!this.mod || this.stripMoving()) return false;
    if (b.key === 'eject') return true;
    if (this.graph) {
      if (!b.trouble) return false;
      const flag = b.key === 'yes' ? BTN.yes : b.key === 'no' ? BTN.no : BTN.replay;
      return this.graph.enabled(flag);
    }
    if (b.trouble) return false;
    const c = this.clip;
    const atStart = this.step <= 1 && (!c || c.atStart) && this.phase !== 'turn';
    const atEnd = this.step >= this.count && (!c || c.atEnd);
    if (b.key === 'prev' || b.key === 'back') return !atStart;
    if (b.key === 'next' || b.key === 'fwd') return !atEnd;
    return true;
  }

  private visible(b: Btn): boolean {
    if (this.stripMoving()) return false;
    if (b.key === 'eject') return true;
    return !!b.trouble === !!this.graph;
  }

  private hit(x: number, y: number): Btn | null {
    return BUTTONS.find((b) => this.visible(b) && x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) ?? null;
  }

  /** Returns true when the panel took the click. */
  mouseDown(x: number, y: number): boolean {
    if (!this.active) return false;
    const b = this.hit(x, y);
    if (b) {
      if (!this.enabled(b)) return true;
      this.press(b.key);
      return true;
    }
    if (x >= SCREEN.x && x < SCREEN.x + SCREEN.w && y >= SCREEN.y && y < SCREEN.y + SCREEN.h) {
      if (!this.graph && this.inSpot(x, y)) {
        this.sfx('bibutclk');
        this.startCheck();
      }
      return true;
    }
    return false;
  }

  mouseUp(): void {
    if (this.pressed) this.release();
  }

  /** The mouse is over something the panel reacts to (for the pointer cursor). */
  hot(x: number, y: number): boolean {
    if (!this.active) return false;
    const b = this.hit(x, y);
    return (!!b && this.enabled(b)) || this.inSpot(x, y);
  }

  keyDown(e: KeyboardEvent): boolean {
    if (!this.active) return false;
    const b = BUTTONS.find((x) => x.keys.includes(e.key) && this.visible(x) && this.enabled(x));
    if (!b) return false;
    if (this.pressed !== b.key) this.press(b.key);
    e.preventDefault();
    return true;
  }

  keyUp(): void {
    if (this.pressed) this.release();
  }

  private press(key: string) {
    this.pressed = key;
    this.pressAt = this.repeatAt = performance.now();
    this.sfx('bibutdwn');
    switch (key) {
      case 'play':
        this.togglePlay();
        break;
      case 'back':
        this.clip?.step(-1);
        break;
      case 'fwd':
        this.clip?.step(1);
        break;
      case 'yes':
        this.graph?.yes();
        break;
      case 'no':
        this.graph?.no();
        break;
      case 'replay':
        this.graph?.replay();
        break;
    }
  }

  private release() {
    const key = this.pressed!;
    const held = performance.now() - this.pressAt;
    this.pressed = null;
    this.sfx('bibutup');
    if (key === 'eject') {
      if (this.graph) this.endCheck();
      else this.ejected = true;
    } else if (key === 'next' && held < 1000) this.nextStep();
    else if (key === 'prev' && held < 1000) this.prevStep();
    else if ((key === 'next' || key === 'prev') && this.shownStep !== this.step) this.enterStep(this.shownStep, 'backward');
  }

  /** ▶ (FUN_00410420 / FUN_00410450): play from the start if at the end, else play / pause. */
  private togglePlay() {
    const c = this.clip;
    if (!c) return;
    if (c.playing) c.pause();
    else {
      if (c.atEnd) c.seek(0);
      c.play();
    }
  }

  /** Held buttons (FUN_0040d350, FUN_0040dc70): scrub frames, or run through the steps. */
  private held(now: number) {
    const key = this.pressed;
    if (!key) return;
    const held = now - this.pressAt;
    if ((key === 'back' || key === 'fwd') && held > 300 && now - this.repeatAt > 75) {
      this.repeatAt = now;
      const c = this.clip;
      if (!c) return;
      if (key === 'back') {
        if (c.atStart && held > 500 && !this.busy && this.step > 1) this.prevStep();
        else c.step(-1);
      } else if (c.atEnd && held > 500 && !this.busy && this.step < this.count) this.nextStep();
      else c.step(1);
    }
    if ((key === 'next' || key === 'prev') && held > 1000 && now - this.repeatAt > 250) {
      // Held over a second the counter runs; the step under it loads on release.
      this.repeatAt = now;
      this.shownStep = Math.max(1, Math.min(this.count, this.shownStep + (key === 'next' ? 1 : -1)));
    }
  }

  // ---- frame ----

  update(now = performance.now()): void {
    if (!this.active) return;
    const dt = now - this.last;
    this.last = now;
    this.clip?.tick(dt);
    this.held(now);
    // Strip animation (FUN_0040ed20 state 2): a frame every 65 ms towards its target.
    if (this.stripMoving() && now - this.stripAt >= STRIP_MS) {
      this.stripAt = now;
      this.stripFrame += this.stripTarget > this.stripFrame ? 1 : -1;
      this.showStrip();
    }
    if (this.graph) {
      this.graph.tick();
      if (this.graph.result !== 0) {
        this.endCheck();
        // FUN_00410af0 case 0x20: in autoplay a finished check moves on to the next step.
        if (this.autoplay) {
          if (this.step < this.count) this.nextStep();
          else this.finished = true;
        }
      }
      return;
    }
    const c = this.clip;
    if (c && !this.busy) {
      if (this.phase === 'intro' && c.atEnd) {
        this.phase = 'build';
        this.busy = true;
        this.show(this.cur!.build, 'start', 'play').then(() => (this.busy = false));
      } else if (this.phase === 'turn' && c.atEnd) {
        this.enterStep(this.step + 1, 'forward');
      } else if (this.phase === 'turnBack' && c.atStart) {
        this.phase = 'build';
        this.busy = true;
        this.show(this.cur!.build, 'end').then(() => (this.busy = false));
      }
    }
    // Autoplay (FUN_00410af0 case 0x10): at the end of a build movie start its check, else go on.
    if (this.autoplay && c && !this.busy && !this.checkLoading && this.phase === 'build' && c.atEnd && !this.stripMoving()) {
      if (this.cur?.check && this.cur.spot) this.startCheck();
      else if (this.step < this.count) this.nextStep();
      else this.finished = true;
    }
    // The last step played to its end: buildend.wav once (FUN_0040ed20, +0xc4).
    if (!this.endPlayed && this.step === this.count && this.phase === 'build' && c?.atEnd) {
      this.endPlayed = true;
      this.sfx('buildend');
    }
    // A step with a check: the hint (cp0200, then cp0201) every 5 s, at most twice.
    if (this.spotRect() && this.hints < 2 && now - this.hintAt > HINT_MS) {
      this.hintAt = now;
      void this.game.sound.play(`shared/trouble/${this.hints === 0 ? 'cp0200' : 'cp0201'}.wav`);
      this.hints++;
    }
  }

  private showStrip() {
    if (this.strip) this.strip.currentTime = this.stripFrame / FPS;
  }

  draw(g: CanvasRenderingContext2D): void {
    if (!this.active) return;
    if (this.graph) this.checkMovie?.draw(g);
    else this.clip?.draw(g);
    const r = this.spotRect();
    if (r && this.art.circle) g.drawImage(this.art.circle, r.x, r.y, r.w, r.h);
    if (this.strip?.readyState >= 2) g.drawImage(this.strip.canvas, 0, 0, STRIP.w, STRIP.h, STRIP.x, STRIP.y, STRIP.w, STRIP.h);
    const img = this.art.buttons;
    for (const b of BUTTONS) {
      if (!this.visible(b) || !img) continue;
      const row = !this.enabled(b) ? 1 : this.pressed === b.key ? 2 : 0;
      g.drawImage(img, b.sx, row * b.h, b.w, b.h, b.x, b.y, b.w, b.h);
    }
    if (!this.graph && !this.stripMoving() && this.art.numbers) {
      // FUN_0040de80: cell (n-1) % 32, (n-1) / 32.
      const n = this.shownStep - 1;
      g.drawImage(this.art.numbers, (n & 31) * NUMBER.w, (n >> 5) * NUMBER.h, NUMBER.w, NUMBER.h, NUMBER.x, NUMBER.y, NUMBER.w, NUMBER.h);
    }
  }

  /** A check is running (the host's idle animations wait). */
  get checking(): boolean {
    return !!this.graph || this.checkLoading;
  }

  get moduleName(): string {
    return this.modName;
  }
}
