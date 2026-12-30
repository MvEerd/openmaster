// Shared pieces of the Colosseum arena (scene 7): the screen interface, the speech players used for
// the referee and the Crusher (both FUN_00452000 objects reading a *.dat list), sprite strips and the
// crowd loop. See docs/colosseum.md.

import type { Game } from '../engine/game';
import type { HitMask } from '../engine/widgets';
import type { Assets } from '../engine/assets';
import type { Config } from '../formats/ini';
import type { ColFont } from './font';
import { parseGame, UserGames } from './data';
import type { GameFile } from './data';
import { Flags } from '../engine/flags';

export const DIR = 'coloseum';

/** "*IColoseum\Flag\b1P.bmp" / "*IVoices\x.wav" -> asset path. */
export function datPath(p: string): string {
  const s = p.replace(/^\*[A-Za-z]/, '').replace(/\\/g, '/');
  return s.toLowerCase().startsWith('coloseum/') ? s : `${DIR}/${s}`;
}

/** "C r, g, b" key from a .dat -> COLORREF, or null for an opaque sprite. */
export function datKey(cfg: Config, section: string): number | null {
  const v = cfg.get(section, 'key');
  if (v === undefined) return null;
  const nums = (Array.isArray(v) ? v : String(v).replace(/^C/i, '').split(',')).map((n) => Number(n));
  return (nums[0] & 0xff) | ((nums[1] & 0xff) << 8) | ((nums[2] & 0xff) << 16);
}

/** Return value of Screen.update: 0 stay, -1 City, -2 Locker room, n > 0 the screen at +0x70c + 4n. */
/**
 * FUN_00436490 (screen vtable slot 19): bump the registry counter Colosseum\<name>EntryCount and
 * return it. The base Update (FUN_00435db0) uses the tutorial Appear (slot 7) while it's below 3,
 * so a screen narrates itself on its first two visits.
 */
export function entryCount(name: string): number {
  const k = `Colosseum.${name}EntryCount`;
  const n = Math.min(30000, Math.max(0, Flags.get(k))) + 1;
  Flags.set(k, n);
  return n;
}

/** SFX.dat lines 6-10 (FUN_0044de10(n) plays line n + 6): the bars' slide sounds. */
export const SLIDE = ['game/slide82', 'game/slide11', 'game/slide72', 'game/slide71', 'game/slide81'];
/** SFX.dat lines 11-14: a button appearing (FUN_0044ddd0 picks one at random). */
export const APPEAR = ['button10', 'button20', 'button25', 'button28'];

export const SCREEN = { flag: 1, high: 2, onePlayer: 3, twoPlayer: 4, select: 5, designSelect: 6, design: 7, highSelect: 8, golden: 9 } as const;

export interface Screen {
  /** The screen's *.msk: ids for buttons (1..), 240 referee, 254 Locker, 215/255 Exit. */
  mask?: HitMask;
  enter(): Promise<void>;
  update(now: number): number;
  draw(g: CanvasRenderingContext2D, now: number): void;
  /** Mask id under the cursor is live (pointer cursor). */
  live(id: number): boolean;
  /** `button`: 0 left, 2 right. */
  mouseDown?(id: number, x: number, y: number, button?: number): void;
  mouseUp?(id: number, x: number, y: number, button?: number): void;
  mouseMove?(x: number, y: number): void;
  keyDown?(e: KeyboardEvent): void;
  keyUp?(e: KeyboardEvent): void;
  /**
   * The referee (mask 240) was clicked; `talking` says a line was playing (the click cuts it). On an
   * idle screen a click on a silent referee replays the screen's tutorial Appear (param_1[4] = 5).
   */
  refereeClick?(talking: boolean): void;
  exit?(): void;
}

/** State shared by the screens (fields of the arena scene object in the original). */
export interface Arena {
  game: Game;
  font: ColFont;
  referee: Voice;
  crusher: Voice;
  crowd: Crowd;
  /** Referee picture: 1 intro movie, 4 still (FUN_0044db00). */
  refIntro(then: () => void): void;
  /** A General\ sound by name, or a path under coloseum\ when it holds a '/' (e.g. SLIDE). */
  sfx(name: string): void;
  /** Game chosen on the select screen (+0x198 file name). */
  choice: { file: string; data: GameFile } | null;
  /** Start the one-player game from Saved.dat (+0x6c). */
  resume: boolean;
  /** A finished one-player score waiting for the high-score table. */
  pending: { file: string; score: number } | null;
  /** Which robot program is on the brick ("1P"/"2P", FUN_00448180). */
  downloaded: string | null;
  /** Games played this visit (the countdown is only given on the first). */
  plays: number;
}

export async function loadGame(a: Assets, file: string): Promise<GameFile> {
  // A game saved by the Design screen overrides the disc copy (data.ts UserGames).
  return parseGame(UserGames.get(file) ?? (await a.bytes(`${DIR}/game/${file}`)));
}

/** A speech list (General\Referee.dat, Play\Crusher.dat) played one line at a time. */
export class Voice {
  line = -1;
  private prio = 0;
  private src?: AudioBufferSourceNode;
  private started = 0;
  private duration = 0;
  private loading = false;
  private token = 0;

  constructor(
    private assets: Assets,
    readonly paths: string[],
  ) {}

  static async load(assets: Assets, dat: string): Promise<Voice> {
    const cfg = await assets.config(dat);
    const info = cfg.section('Info');
    const paths: string[] = [];
    for (let i = 0; i < cfg.num('General', 'numspeeches'); i++) {
      const v = info?.get(`f${String(i).padStart(4, '0')}`);
      paths.push(typeof v === 'string' ? datPath(v) : '');
    }
    return new Voice(assets, paths);
  }

  /** FUN_004523b0(line, priority): a line of lower priority doesn't cut one still playing. */
  async say(n: number, prio = 50): Promise<void> {
    if (!this.done() && prio < this.prio) return;
    this.stop();
    const path = this.paths[n];
    this.line = n;
    this.prio = prio;
    if (!path) return;
    const token = ++this.token;
    this.loading = true;
    const buf = await this.assets.sound(path).catch(() => null);
    if (token !== this.token) return;
    this.loading = false;
    if (!buf) return;
    const src = this.assets.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.assets.out);
    src.start();
    this.src = src;
    this.started = performance.now();
    this.duration = buf.duration * 1000;
  }

  /** The line has finished (or was cut). */
  done(): boolean {
    return !this.loading && performance.now() - this.started >= this.duration;
  }

  /** ms into the current line. */
  elapsed(): number {
    return this.loading ? 0 : performance.now() - this.started;
  }

  stop(): void {
    this.token++;
    this.loading = false;
    this.src?.stop();
    this.src = undefined;
    this.duration = 0;
  }
}

/** Crowd loop (General\Crowd_lp.wav) faded in and out a step at a time (FUN_00436750 / FUN_00436810). */
export class Crowd {
  private gain: GainNode;
  private src?: AudioBufferSourceNode;
  private target = 0.25;

  constructor(private assets: Assets) {
    this.gain = assets.ctx.createGain();
    this.gain.connect(assets.out);
  }

  async start(): Promise<void> {
    const buf = await this.assets.sound(`${DIR}/general/crowd_lp.wav`).catch(() => null);
    if (!buf) return;
    const src = this.assets.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(this.gain);
    src.start();
    this.src = src;
    this.gain.gain.value = this.target;
  }

  /** Louder while a match is on, back to a murmur after it. */
  fade(up: boolean): void {
    const t = this.assets.ctx.currentTime;
    this.gain.gain.cancelScheduledValues(t);
    this.gain.gain.setTargetAtTime(up ? 1 : this.target, t, 0.4);
  }

  stop(): void {
    this.src?.stop();
  }
}

/** A sprite strip from a .dat section (File, Width, Height, X, Y, Frames, Speed). */
export class Strip {
  constructor(
    readonly img: ImageBitmap,
    public x: number,
    public y: number,
    readonly w: number,
    readonly h: number,
    readonly frames: number,
    readonly speed: number,
    readonly vertical: boolean,
  ) {}

  static async load(a: Assets, cfg: Config, section: string, vertical: boolean, file?: string): Promise<Strip> {
    const path = file ?? datPath(cfg.str(section, 'file'));
    const img = await a.image(path, datKey(cfg, section));
    const w = cfg.num(section, 'width', img.width);
    const h = cfg.num(section, 'height', img.height);
    const frames = vertical ? Math.floor(img.height / h) : Math.floor(img.width / w);
    return new Strip(img, cfg.num(section, 'x'), cfg.num(section, 'y'), w, h, frames, cfg.num(section, 'speed', 60), vertical);
  }

  draw(g: CanvasRenderingContext2D, frame: number, x = this.x, y = this.y): void {
    const f = Math.max(0, Math.min(this.frames - 1, frame));
    g.drawImage(this.img, this.vertical ? 0 : f * this.w, this.vertical ? f * this.h : 0, this.w, this.h, x, y, this.w, this.h);
  }

  /** Cell (col, row) of a grid sheet, e.g. cHits.bmp: col = units, row = tens. */
  cell(g: CanvasRenderingContext2D, col: number, row: number, x: number, y: number): void {
    g.drawImage(this.img, col * this.w, row * this.h, this.w, this.h, x, y, this.w, this.h);
  }
}

/** A two-frame (normal / pressed) button strip with a "latched" state (screen vtable +0x44/+0x48). */
export class Button {
  latched = false;
  shown = true;
  constructor(
    readonly id: number,
    readonly strip: Strip,
  ) {}

  draw(g: CanvasRenderingContext2D, pressed: boolean): void {
    if (this.shown) this.strip.draw(g, this.latched || pressed ? 1 : 0);
  }
}
