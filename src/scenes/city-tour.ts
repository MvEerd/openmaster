// The City's first-visit tour (City state 14, FUN_00468610 Enter / FUN_00469400 OnEvent), played
// when you arrive from the Space Port on the SightSeeing tour. A fixed script of 0x19 steps, each
// built from a few helpers the exe keeps as sub-states 0x5a-0x6d:
//
//   narrate(wav)            FUN_00469320 -> 0x5b   play, wait for the end
//   fadeToBlack()           FUN_00469150 -> 0x69   black fades in over the picture
//   jingleMovie(name)       FUN_00468810 -> 0x62   Jingle.wav; 2 s in, name.mov full screen; at its end
//                                                  name.bmp fades in; then wait for the jingle (0x65)
//   reveal(name, 4000)      FUN_00468ae0 -> 0x5d   name.wav over name.bmp; 4+2 s before the end the
//                                                  scanner slides down over 2 s (0x6a), then wait (0x5e)
//   scannerMovie(name)      FUN_004689b0 -> 0x67   name.mov on the scanner screen (160,116 320x240)
//   narrateThenFade(name)   FUN_00468ca0 -> 0x5f   name.wav; 1 s before the end fade to black (0x60)
//   pointAt(name)           FUN_00468d90 -> 0x66   name.wav with name.mt replaying the mouse
//   wait(ms)                FUN_00468f00 -> 0x5a
//   parkScanner(wav)        FUN_00469060 -> 0x5c   wav, scanner drops from -480 to -382 over 1.5 s
// Scanner highlights (FUN_0046a110): 3 the Colosseum dome, 4 the Garage, 5 the LEGO Tower.
//
// A click, Space or the cursor track's own skip ends it (FUN_00469240) and Esc goes to the Extro. The
// original locks all of that during the first tour (SightSeeing 1); OpenMaster doesn't.

import type { Game } from '../engine/game';
import { Movie } from '../engine/media';
import { playTrack } from '../engine/mousetrack';

const DIR = 'city';
const SCAN_HIDDEN = -0x1e0;
const SCAN_PARKED = -0x17e;
const FADE_MS = 0x34 * 16; // FUN_0040b470 fade length 0x34

export interface TourView {
  /** Full-screen picture: 'main' or a story still (ss0103 ...), or null for black. */
  bg: string | null;
  scanY: number;
  highlight: number;
  /** Black over everything, 0..1. */
  black: number;
  /** Full-screen movie, or a movie on the scanner's screen. */
  movie?: Movie;
  screenMovie?: Movie;
  /** Full-screen still (`stillName`) fading in over the movie at jingleMovie's end, 0..1. */
  still: number;
  stillName?: string;
}

class Cancelled extends Error {}

export class CityTour {
  readonly view: TourView = { bg: 'main', scanY: SCAN_HIDDEN, highlight: -1, black: 0, still: 0 };
  private cancelled = false;
  private sounds: AudioBufferSourceNode[] = [];

  constructor(private game: Game) {}

  /** The original locks the first tour (SightSeeing 1); OpenMaster always lets it be skipped. */
  get skippable(): boolean {
    return true;
  }

  /** Stop at once (skip, or leaving the scene). */
  cancel(): void {
    this.cancelled = true;
    this.sounds.forEach((s) => s.stop());
    this.view.movie?.stop();
    this.view.screenMovie?.stop();
    this.game.cursorOverride = null;
  }

  private check() {
    if (this.cancelled) throw new Cancelled();
  }

  private frame(): Promise<void> {
    return new Promise((r) => setTimeout(r, 15));
  }

  private async until(f: () => boolean) {
    while (!f()) {
      this.check();
      await this.frame();
    }
    this.check();
  }

  private async sound(name: string): Promise<{ started: number; length: number }> {
    const buf = await this.game.assets.sound(`${DIR}/${name}`).catch(() => null);
    this.check();
    const started = performance.now();
    if (!buf) return { started, length: 0 };
    const src = this.game.assets.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.game.assets.out);
    src.start();
    this.sounds.push(src);
    return { started, length: buf.duration * 1000 };
  }

  private remaining(s: { started: number; length: number }) {
    return s.length - (performance.now() - s.started);
  }

  private async narrate(wav: string) {
    const s = await this.sound(wav);
    await this.until(() => this.remaining(s) <= 0);
  }

  private async wait(ms: number) {
    const end = performance.now() + ms;
    await this.until(() => performance.now() >= end);
  }

  private async fade(set: (v: number) => void, ms = FADE_MS) {
    const t0 = performance.now();
    await this.until(() => {
      const v = Math.min(1, (performance.now() - t0) / ms);
      set(v);
      return v >= 1;
    });
  }

  private async fadeToBlack() {
    await this.fade((v) => (this.view.black = v));
  }

  private movie(name: string, screen: boolean): Movie | undefined {
    const path = this.game.assets.find(`${name}.mov`, DIR);
    if (!path) return undefined;
    const m = screen ? new Movie(this.game.assets, path, 160, 116, 320, 240) : new Movie(this.game.assets, path, 0, 0, 640, 480);
    m.play().catch(() => {});
    return m;
  }

  private async jingleMovie(name: string) {
    const v = this.view;
    v.still = 0;
    v.stillName = name;
    const jingle = await this.sound('jingle.wav');
    await this.until(() => performance.now() - jingle.started > 2000);
    v.movie = this.movie(name, false);
    v.black = 0;
    if (v.movie) await this.until(() => !!v.movie?.ended);
    await this.fade((x) => (v.still = x));
    v.movie?.stop();
    v.movie = undefined;
    v.bg = name;
    v.still = 0;
    await this.until(() => this.remaining(jingle) <= 0);
  }

  private async reveal(name: string, before: number) {
    const v = this.view;
    v.bg = name;
    v.scanY = SCAN_HIDDEN;
    const s = await this.sound(`${name}.wav`);
    await this.until(() => this.remaining(s) <= before + 2000);
    const t0 = performance.now();
    await this.until(() => {
      v.scanY = Math.min(0, ((performance.now() - t0) * 0x1e0) / 2000 + SCAN_HIDDEN);
      return v.scanY >= 0 || this.remaining(s) <= 0;
    });
    v.scanY = 0;
    await this.until(() => this.remaining(s) <= 0);
  }

  private async scannerMovie(name: string) {
    const v = this.view;
    v.screenMovie = this.movie(name, true);
    if (v.screenMovie) await this.until(() => !!v.screenMovie?.ended);
    v.screenMovie?.stop();
    v.screenMovie = undefined;
  }

  private async narrateThenFade(name: string) {
    const v = this.view;
    v.black = 0;
    const s = await this.sound(`${name}.wav`);
    await this.until(() => this.remaining(s) < 1000);
    await this.fadeToBlack();
    await this.until(() => this.remaining(s) <= 0);
  }

  private async pointAt(name: string) {
    await playTrack(this.game, `${DIR}/${name}.wav`, `${DIR}/${name}.mt`, () => this.cancelled);
    this.check();
  }

  private async parkScanner(wav: string) {
    const v = this.view;
    v.scanY = SCAN_HIDDEN;
    const s = await this.sound(wav);
    const t0 = performance.now();
    await this.until(() => {
      v.scanY = Math.min(SCAN_PARKED, Math.floor(((performance.now() - t0) * 0x62) / 0x5dc) + SCAN_HIDDEN);
      return v.scanY === SCAN_PARKED && this.remaining(s) <= 0;
    });
  }

  /** The script (FUN_00469400 cases 0-0x18). Resolves true when it ran to the end. */
  async run(): Promise<boolean> {
    const v = this.view;
    try {
      this.game.setCursor('none');
      v.bg = 'main';
      v.scanY = SCAN_HIDDEN;
      await this.narrate('ss0101.wav'); // 0
      await this.fadeToBlack(); // 1
      const stops: [string, number, string, string][] = [
        ['ss0103', 3, 'ss0104', 'ss0119'], // 2-5 the Colosseum
        ['ss0121', 4, 'ss0122', 'ss0131'], // 6-9 the Garage
        ['ss0133', 5, 'ss0134', ''], // 10-12 the LEGO Tower
      ];
      for (const [still, part, flight, outro] of stops) {
        await this.jingleMovie(still);
        v.black = 0;
        v.highlight = part;
        await this.reveal(still, 4000);
        await this.scannerMovie(flight);
        if (outro) await this.narrateThenFade(outro);
      }
      // 0xd: back to the City view, scanner up, the pointer appears.
      v.bg = 'main';
      v.black = 0;
      v.highlight = -1;
      v.scanY = SCAN_HIDDEN;
      this.game.setCursor(1);
      await this.narrate('ss0144.wav');
      await this.wait(1000); // 0xe
      await this.pointAt('ss0145'); // 0xf
      await this.wait(1000); // 0x10
      await this.parkScanner('ss0146.wav'); // 0x11
      for (const n of ['ss0147', 'ss0148', 'ss0149']) {
        await this.wait(1000);
        await this.pointAt(n);
      }
      return true; // 0x18
    } catch (e) {
      if (e instanceof Cancelled) return false;
      throw e;
    } finally {
      this.game.cursorOverride = null;
    }
  }
}
