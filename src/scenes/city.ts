// The City hub (scene id 4), ported from Cybermas.exe.
//
// The original is a table of 15 state objects built by FUN_00464870, each with
// Enter() -> next state or -1, Leave(), and OnEvent(dt) -> next state or -1, driven by
// FUN_004653c0 (set state, chaining Enter() results) and FUN_00465170 (per-frame event).
// State numbers and constants below are the exe's. See FINDINGS-CITY.md for the full map.
//
//  0  play queued movies, then go to state ctx.after (0x80) or request scene ctx.scene (0x84)
//  1  pick one of 5 random taxi flights + destination arrival clip   FUN_00465c00
//  2  return ctx.dest (0x8c)                                          FUN_00466650
//  3  load bitmaps; -> 14 if SightSeeing was left mid-story, else 4    FUN_00466680
//  4  main view: scanner slides in, hotspots                          FUN_00466ad0 / FUN_00466c90
//  5..9 set target scene 3 / 10 / 5 / 8 / 11, then -> 0               FUN_00467100..FUN_00467140
//  10 scanner ("SightSeeing"): highlights, flights, Space Port        FUN_00467170 / FUN_00467580
//  11 open scanner (crossfade to ssbg, slide down with sssd.wav)       FUN_00467bf0 / FUN_00467c20
//  12 close scanner (slide up with sssu.wav, crossfade back)           FUN_00467ef0 / FUN_00467f40
//  13 play queued movie inside the scanner screen, -> ctx.after       FUN_004682d0 / FUN_00468460
//  14 first-visit tour after the Space Port (ss01xx clips)          FUN_00468610 / FUN_00469400  (city-tour.ts)

import { Game, Scene } from '../engine/game';
import { Movie } from '../engine/media';
import { HitMask } from '../engine/widgets';
import { Flags } from '../engine/flags';
import { playTrack } from '../engine/mousetrack';
import { CityTour } from './city-tour';

const DIR = 'city';
const SCAN_HIDDEN = -0x1e0; // -480: scanner fully above the screen
const SCAN_PARKED = -0x17e; // -382: only its bottom 98 px (the two top buttons) visible
const SCREEN = { x: 160, y: 116, w: 320, h: 240 }; // scanner's viewing screen

/** The five taxi-flight sequences (FUN_00465c00, picked with rand() % 5). */
const FLIGHTS = [
  ['cu0202_2', 'cu0402_3', 'cu0203_1', 'cu0103'],
  ['cu0202_1', 'cu0102', 'cu0403_1', 'cu0201', 'cu0203_2', 'cu0301', 'cu0302_1', 'cu0302_2'],
  ['cu0302_1', 'cu0402_1', 'cu0102', 'cu0403_2', 'cu0301'],
  ['cu0101', 'cu0402_1', 'cu0103'],
  ['cu0202_2', 'cu0101', 'cu0201', 'cu0402_3', 'cu0203_2', 'cu0103', 'cu0301', 'cu0302_2', 'cu0403_1'],
];
/** Arrival clip(s) per destination state. */
const ARRIVALS: Record<number, string[]> = { 6: ['ctarrga'], 7: ['ctarrco'], 8: ['ar0100', 'ar0109'], 9: ['ctarrlt'] };
/** States 5..9 -> scene id requested. */
const TARGET_SCENE: Record<number, number> = { 5: 3, 6: 10, 7: 5, 8: 8, 9: 11 };
/** Scanner highlight blits from ssparts.bmp (FUN_004679c0): src rect and destination. */
const HIGHLIGHT: Record<number, { sx: number; sy: number; w: number; h: number; dx: number; dy: number }> = {
  3: { sx: 320, sy: 170, w: 107, h: 74, dx: 214, dy: 141 },
  4: { sx: 320, sy: 0, w: 108, h: 170, dx: 372, dy: 186 },
  5: { sx: 320, sy: 244, w: 58, h: 156, dx: 172, dy: 125 },
  6: { sx: 0, sy: 0, w: 320, h: 240, dx: 160, dy: 116 },
};
/** Scanner hotspots 3..5 -> flight clip and SightSeeingState value. */
const SCANNER_FLIGHTS: Record<number, [string, number]> = { 3: ['ss0104', 1], 4: ['ss0122', 2], 5: ['ss0134', 3] };

export type SceneRequest = (sceneId: number) => void;

export class City implements Scene {
  private game!: Game;
  private img: Record<string, ImageBitmap> = {};
  private mainMask!: HitMask;
  private scanMask!: HitMask;
  private state = -1;
  private sub = 0; // per-state phase (the exe's this+8)
  private t0 = 0;
  private mouse = { x: 0, y: 0, clicked: false };

  // Shared context (the exe's City object fields).
  private scanY = SCAN_HIDDEN; // +0xa0
  private queue: string[] = []; // +0x64 movie list
  private after = -1; // +0x80 state after movies
  private scene = -1; // +0x84 scene after movies
  private dest = 4; // +0x8c destination state for the taxi flight
  private music = false; // +0x88 play fly.wav over the flight
  private highlight = -1;
  private bgFade = 0; // 0 = main.bmp, 1 = ssbg.bmp
  private movie?: Movie;
  private flyMusic?: AudioBufferSourceNode;
  private flyGain?: GainNode;
  private tour?: CityTour;
  private stills: Record<string, ImageBitmap> = {};

  constructor(private request: SceneRequest) {}

  async enter(game: Game): Promise<void> {
    this.game = game;
    const a = game.assets;
    for (const n of ['main', 'ssbg', 'ssmove', 'ssbuts', 'ssparts']) this.img[n] = await a.image(`${DIR}/${n}.bmp`);
    this.mainMask = await HitMask.load(a, `${DIR}/mainmask.bmp`);
    this.scanMask = await HitMask.load(a, `${DIR}/ssmask.bmp`);
    // Activate (FUN_00464cd0): clear the per-visit "Entered..." flags, then state 3.
    for (const f of ['EnteredColosseum', 'EnteredArea15', 'AssemblyLine', 'CoTrouble']) Flags.set(f, 0);
    this.setState(3);
  }

  exit(): void {
    this.tour?.cancel();
    this.movie?.stop();
    this.stopMusic();
  }

  // ---- state machine core (FUN_004653c0) ----

  private setState(n: number) {
    this.leave(this.state);
    for (;;) {
      const next = this.enterState(n);
      this.state = n;
      if (next < 0) return;
      n = next;
    }
  }

  private leave(n: number) {
    if (n === 0 || n === 13) {
      this.movie?.stop();
      this.movie = undefined;
      this.after = -1;
    }
    if (n === 0) {
      this.stopMusic();
      this.queue = [];
      this.music = false;
    }
  }

  private enterState(n: number): number {
    this.sub = 0;
    this.t0 = performance.now();
    switch (n) {
      case 0:
        return this.enterMovies();
      case 1:
        return this.enterFlight();
      case 2:
        return this.dest;
      case 3:
        // FUN_00466680: bitmaps are loaded in enter(); scanner starts hidden.
        this.scanY = SCAN_HIDDEN;
        return Flags.get('SightSeeing') ? 14 : 4;
      case 4:
        this.game.setCursor(1);
        this.sub = this.scanY < SCAN_PARKED ? 0 : 1;
        return -1;
      case 5:
      case 6:
      case 7:
      case 8:
      case 9:
        if (n === 9) Flags.set('EnteredTower', 1);
        this.scene = TARGET_SCENE[n];
        return 0;
      case 10:
        return this.enterScanner();
      case 11:
        this.scanButton = 3;
        this.game.setCursor(1);
        return -1;
      case 12:
        this.scanButton = 2;
        this.game.setCursor(1);
        this.game.sound.play(`${DIR}/sssu.wav`);
        return -1;
      case 13:
        return this.enterScreenMovie();
      case 14:
        this.startTour();
        return -1;
    }
    return -1;
  }

  /** State 14: the tour script; at its end (or a skip, FUN_00469240) SightSeeing is cleared -> 4. */
  private async startTour() {
    for (const n of ['ss0103', 'ss0121', 'ss0133']) this.stills[n] ??= await this.game.assets.image(`${DIR}/${n}.bmp`, null);
    const tour = new CityTour(this.game);
    this.tour = tour;
    await tour.run();
    if (this.tour !== tour) return;
    this.tour = undefined;
    Flags.set('SightSeeing', 0);
    this.scanY = SCAN_PARKED;
    this.setState(4);
  }

  private skipTour(): boolean {
    if (this.state !== 14 || !this.tour?.skippable) return false;
    this.tour.cancel();
    return true;
  }

  private scanButton = 2; // ssbuts frame for the scanner button (2 = up, 3 = down)

  // ---- per-frame (FUN_00465170 -> state OnEvent) ----

  update(): void {
    const next = this.event(this.state);
    this.mouse.clicked = false;
    if (next >= 0) this.setState(next);
  }

  private event(n: number): number {
    const now = performance.now();
    switch (n) {
      case 0:
        return this.eventMovies();
      case 4:
        return this.eventMain(now);
      case 10:
        return this.eventScanner();
      case 11: {
        // FUN_00467c20: crossfade to ssbg, then slide the scanner down to y=0 over sssd.wav.
        if (this.sub === 0) {
          this.bgFade = Math.min(1, (now - this.t0) / 500);
          if (this.bgFade >= 1) {
            this.sub = 1;
            this.t0 = now;
            this.game.sound.play(`${DIR}/sssd.wav`);
          }
        } else {
          this.scanY = Math.min(0, SCAN_PARKED + ((now - this.t0) * -SCAN_PARKED) / 1000);
          if (this.scanY === 0) return 10;
        }
        return -1;
      }
      case 12: {
        // FUN_00467f40: slide up over sssu.wav, then crossfade back to main.bmp.
        if (this.sub === 0) {
          this.scanY = Math.max(SCAN_PARKED, -((now - this.t0) * -SCAN_PARKED) / 1000);
          if (this.scanY === SCAN_PARKED) {
            this.sub = 1;
            this.t0 = now;
          }
        } else {
          this.bgFade = Math.max(0, 1 - (now - this.t0) / 500);
          if (this.bgFade <= 0) return 4;
        }
        return -1;
      }
      case 13:
        if (this.movie?.ended || this.mouse.clicked) return this.after >= 0 ? this.after : 10;
        return -1;
    }
    return -1;
  }

  // ---- state 4: main view ----

  private eventMain(now: number): number {
    if (this.sub === 0) {
      // Scanner drops from -480 to its parked position at 98 px / 1.5 s.
      this.scanY = Math.min(SCAN_PARKED, Math.floor(((now - this.t0) * 0x62) / 0x5dc) + SCAN_HIDDEN);
      if (this.scanY === SCAN_PARKED) this.sub = 1;
      return -1;
    }
    const id = this.mainMask.at(this.mouse.x, this.mouse.y);
    const click = this.mouse.clicked;
    if (id === 0) {
      this.game.setCursor(1);
      return -1;
    }
    this.game.setCursor(2);
    if (!click) return -1;
    switch (id) {
      case 1:
        return this.fly(8);
      case 2:
        this.game.setCursor(3);
        return 5; // Space Port: no taxi flight
      case 3:
        return this.fly(9);
      case 4:
        return this.fly(6);
      case 5:
        return this.fly(7);
      case 6:
        this.game.setCursor(3);
        return 11; // open the scanner
      case 7:
        this.toggleStepOnIt();
        return -1;
    }
    return -1;
  }

  private fly(dest: number): number {
    this.game.setCursor(3);
    this.dest = dest;
    return 1;
  }

  /** "Step on it": skip the taxi flights (registry Shared\StepOnIt). */
  private toggleStepOnIt() {
    const on = Flags.get('StepOnIt') ? 0 : 1;
    Flags.set('StepOnIt', on);
    this.game.sound.play(`${DIR}/${on ? 'ss0202' : 'ss0203'}.wav`);
  }

  // ---- state 1: taxi flight ----

  private enterFlight(): number {
    if (Flags.get('StepOnIt')) return this.dest;
    const flight = FLIGHTS[Math.floor(Math.random() * FLIGHTS.length)];
    this.queue = [...flight.map((c) => `${c}.mov`), ...(ARRIVALS[this.dest] ?? []).map((c) => `${c}.mov`)];
    this.arrivalCount = (ARRIVALS[this.dest] ?? []).length;
    this.after = 2;
    this.music = true;
    return 0;
  }

  private arrivalCount = 0;

  // ---- state 0: movie queue ----

  private enterMovies(): number {
    if (!this.queue.length) return this.finishMovies();
    if (this.music) this.startMusic();
    this.game.setCursor('none');
    this.playNext();
    return -1;
  }

  private playNext() {
    const name = this.queue.shift()!;
    const path = this.game.assets.find(name);
    if (!path) {
      console.warn('missing movie', name);
      if (this.queue.length) this.playNext();
      else this.movie = undefined;
      return;
    }
    // Fade the flight music out across the arrival clip(s), like FUN_00465820 case 0.
    if (this.flyGain && this.queue.length < this.arrivalCount) this.fadeMusic(4);
    this.movie = new Movie(this.game.assets, path, 0, 0, 640, 480);
    this.movie.play().catch(() => (this.movie = undefined));
  }

  private eventMovies(): number {
    if (this.mouse.clicked) {
      // A click skips the rest of the sequence (FUN_0040ab40 -> FUN_0040a7b0).
      this.queue = [];
      this.movie?.stop();
      this.movie = undefined;
    }
    if (this.movie && !this.movie.ended) return -1;
    if (this.queue.length) {
      this.playNext();
      return -1;
    }
    return this.finishMovies();
  }

  private finishMovies(): number {
    this.game.setCursor(1);
    if (this.after >= 0) return this.after;
    if (this.scene >= 0) {
      const s = this.scene;
      this.scene = -1;
      this.request(s);
    }
    return -1;
  }

  private async startMusic() {
    const ctx = this.game.assets.ctx;
    const buf = await this.game.assets.sound(`${DIR}/fly.wav`).catch(() => null);
    if (!buf || this.state !== 0) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    this.flyGain = ctx.createGain();
    src.connect(this.flyGain).connect(this.game.assets.out);
    src.start();
    this.flyMusic = src;
  }

  private fadeMusic(seconds: number) {
    const g = this.flyGain!.gain;
    const t = this.game.assets.ctx.currentTime;
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0, t + seconds);
  }

  private stopMusic() {
    this.flyMusic?.stop();
    this.flyMusic = undefined;
    this.flyGain = undefined;
  }

  // ---- state 10: scanner ----

  private enterScanner(): number {
    this.highlight = -1;
    this.game.setCursor(1);
    if (!Flags.get('SightSeeingFirstRun')) {
      Flags.set('SightSeeingFirstRun', 1);
      // ss0201.wav with its recorded mouse path pointing at the scanner's buttons.
      playTrack(this.game, `${DIR}/ss0201.wav`, `${DIR}/ss0201.mt`, () => this.state !== 10);
    }
    return -1;
  }

  private eventScanner(): number {
    const id = this.scanMask.at(this.mouse.x, this.mouse.y);
    this.highlight = HIGHLIGHT[id] ? id : -1;
    this.game.setCursor(id ? 2 : 1);
    if (!this.mouse.clicked || !id) return -1;
    this.game.setCursor(3);
    if (id === 1) return 12; // close the scanner
    if (id === 2) {
      this.toggleStepOnIt();
      return -1;
    }
    const flight = SCANNER_FLIGHTS[id];
    if (flight) {
      Flags.set('SightSeeingState', flight[1]);
      this.queue = [`${flight[0]}.mov`];
      this.after = 10;
      return 13;
    }
    if (id === 6) {
      // Fly to the Space Port; the City resumes the story (state 14) when you come back.
      Flags.set('SightSeeing', 2);
      Flags.set('SightSeeingState', 0);
      this.request(3);
    }
    return -1;
  }

  private enterScreenMovie(): number {
    const name = this.queue.shift();
    const path = name && this.game.assets.find(name);
    if (!path) return this.after >= 0 ? this.after : 10;
    this.movie = new Movie(this.game.assets, path, SCREEN.x, SCREEN.y, SCREEN.w, SCREEN.h);
    this.movie.play().catch(() => (this.movie = undefined));
    return -1;
  }

  // ---- input ----

  mouseMove(x: number, y: number): void {
    this.mouse.x = x;
    this.mouse.y = y;
  }

  mouseDown(x: number, y: number): void {
    if (this.skipTour()) return;
    this.mouse = { x, y, clicked: true };
  }

  keyDown(e: KeyboardEvent): void {
    // FUN_00465360: Escape leaves the game (requests scene 2, the Extro).
    if (this.state === 14) {
      if (e.key === 'Escape' && this.tour?.skippable) this.request(2);
      else if (e.key === ' ') this.skipTour();
      return;
    }
    if (e.key === 'Escape') this.request(2);
    else if (this.state === 0 || this.state === 13) this.mouse.clicked = true;
  }

  // ---- drawing ----

  draw(g: CanvasRenderingContext2D): void {
    if (this.state === 14 && this.tour) return this.drawTour(g);
    if (this.state === 0 && this.movie) {
      this.movie.draw(g);
      return;
    }
    g.drawImage(this.img.main, 0, 0);
    if (this.bgFade > 0) {
      g.globalAlpha = this.bgFade;
      g.drawImage(this.img.ssbg, 0, 0);
      g.globalAlpha = 1;
    }
    if (this.scanY > SCAN_HIDDEN) this.drawScanner(g);
  }

  private drawTour(g: CanvasRenderingContext2D) {
    const v = this.tour!.view;
    const bg = v.bg === 'main' ? this.img.main : v.bg ? this.stills[v.bg] : undefined;
    if (bg) g.drawImage(bg, 0, 0);
    if (v.scanY > SCAN_HIDDEN) {
      const y = v.scanY;
      g.drawImage(this.img.ssmove, 0, y);
      // FUN_0046a110: the plain map (ssparts 0,240) on the screen, then the highlighted building.
      g.drawImage(this.img.ssparts, 0, 240, 320, 240, SCREEN.x, SCREEN.y + y, 320, 240);
      const h = HIGHLIGHT[v.highlight];
      if (h) g.drawImage(this.img.ssparts, h.sx, h.sy, h.w, h.h, h.dx, h.dy + y, h.w, h.h);
      if (v.screenMovie) v.screenMovie.draw(g);
    }
    if (v.movie && v.movie.video.readyState >= 2) v.movie.draw(g);
    if (v.still > 0 && v.stillName) {
      const s = this.stills[v.stillName];
      if (s) {
        g.globalAlpha = v.still;
        g.drawImage(s, 0, 0);
        g.globalAlpha = 1;
      }
    }
    if (v.black > 0) {
      g.fillStyle = `rgba(0,0,0,${v.black})`;
      g.fillRect(0, 0, 640, 480);
    }
  }

  private drawScanner(g: CanvasRenderingContext2D) {
    const y = this.scanY;
    g.drawImage(this.img.ssmove, 0, y);
    // Button strip (ssbuts.bmp, 4 frames of 108x63): StepOnIt lever at x=352 (FUN_004651f0),
    // scanner button at x=176 (FUN_00465290). Both sit on the scanner's bottom edge.
    const lever = Flags.get('StepOnIt') ? 1 : 0;
    g.drawImage(this.img.ssbuts, 0, lever * 63, 108, 63, 352, y + 382, 108, 63);
    if (this.state >= 10 && this.state <= 13) {
      g.drawImage(this.img.ssbuts, 0, this.scanButton * 63, 108, 63, 176, y + 382, 108, 63);
    }
    if (this.state === 13 && this.movie) {
      this.movie.draw(g);
      return;
    }
    const h = HIGHLIGHT[this.highlight];
    if (this.state === 10 && h) g.drawImage(this.img.ssparts, h.sx, h.sy, h.w, h.h, h.dx, h.dy + y, h.w, h.h);
  }
}
