// List screens of the arena, all drawn with General\Font.bmp on bars:
//   Game select (screen 5 for play, FUN_00442c20; screen 8 for high scores, FUN_004464e0): Game\Select.dat
//   High scores (screen 2, FUN_00445250): High\High.dat, tables in High\<game file>
//   Golden finish (screen 9, FUN_00442960): Play\Golden.bmp + Golden.wav, then the high-score check.

import { HitMask } from '../engine/widgets';
import { Arena, DIR, SCREEN, Screen, Strip, loadGame } from './arena';
import { GAMES_MAX, HIGH_ENTRIES, HighTable, UserGames, highInsert, highRank, loadHigh, saveHigh } from './data';
import type { Config } from '../formats/ini';

/** User games U????.DAT: the disc's, minus deleted ones, plus those saved by the Design screen. */
export function userGameFiles(a: Arena): string[] {
  const files = new Set<string>();
  for (let i = 1; i <= GAMES_MAX; i++) {
    const f = `u${String(i).padStart(4, '0')}.dat`;
    if (a.game.assets.has(`${DIR}/game/${f}`) && !UserGames.deleted(f)) files.add(f);
  }
  for (const f of UserGames.stored()) files.add(f);
  return [...files].sort();
}

/** Game files the select screen lists: the LEGO game, then the user games. */
export async function gameFiles(a: Arena): Promise<string[]> {
  return ['l0001.dat', ...userGameFiles(a)];
}

function highFile(a: Arena, file: string) {
  return () => a.game.assets.bytes(`${DIR}/high/${file}`);
}

/** Where a game's high scores go next (FUN_00446470): screen 2 with a pending entry, else the Flag. */
export async function afterGame(a: Arena, score: number): Promise<number> {
  const file = a.choice?.file ?? 'l0001.dat';
  const t = await loadHigh(file, highFile(a, file));
  if (highRank(t, score) >= 0) {
    a.pending = { file, score };
    return SCREEN.high;
  }
  return SCREEN.flag;
}

async function buttons(a: Arena, cfg: Config, names: string[]): Promise<Strip[]> {
  return Promise.all(names.map((n) => Strip.load(a.game.assets, cfg, n, false)));
}

function centred(a: Arena, g: CanvasRenderingContext2D, text: string, x: number, y: number, w: number, h: number) {
  const t = text.toUpperCase();
  a.font.draw(g, t, x + Math.max(4, (w - a.font.width(t)) / 2), y + (h - a.font.height) / 2);
}

export class SelectScreen implements Screen {
  private bg!: ImageBitmap;
  mask!: HitMask;
  private cfg!: Config;
  private bars!: ImageBitmap;
  private btn: Strip[] = [];
  private files: string[] = [];
  private names: string[] = [];
  private page = 0;
  private pressed = 0;
  private next = 0;

  constructor(
    private a: Arena,
    private forHigh: boolean,
  ) {}

  async enter(): Promise<void> {
    const as = this.a.game.assets;
    this.cfg = await as.config(`${DIR}/game/select.dat`);
    this.bg = await as.image(`${DIR}/${this.forHigh ? 'high' : 'game'}/screen.bmp`);
    this.mask = await HitMask.load(as, `${DIR}/game/screen.msk`);
    this.bars = await as.image(`${DIR}/game/bbar.bmp`, null);
    this.btn = await buttons(this.a, this.cfg, ['FlagButton', 'PrevButton', 'NextButton']);
    this.files = await gameFiles(this.a);
    this.names = await Promise.all(this.files.map((f) => loadGame(as, f).then((g) => g.name, () => f)));
    this.page = 0;
    this.next = 0;
  }

  live(id: number): boolean {
    if (id >= 5 && id <= 9) return this.page * 5 + id - 5 < this.files.length;
    return id >= 1 && id <= 3;
  }

  mouseDown(id: number): void {
    this.pressed = id;
  }

  mouseUp(id: number): void {
    const p = this.pressed;
    this.pressed = 0;
    if (id !== p || !id) return;
    // Mask: 1 Flag, 2 Prev, 3 Next, 5-9 the bars.
    if (id === 1) this.next = SCREEN.flag;
    else if (id === 2 && this.page > 0) this.page--;
    else if (id === 3 && (this.page + 1) * 5 < this.files.length) this.page++;
    else if (id >= 5 && id <= 9) this.pick(this.page * 5 + id - 5);
    if (id <= 3) this.a.sfx('punch00');
  }

  private async pick(i: number) {
    const file = this.files[i];
    if (!file) return;
    this.a.sfx('punch02');
    this.a.referee.stop();
    if (this.forHigh) {
      this.a.choice = { file, data: { name: this.names[i], levels: [] } };
      this.a.pending = null;
      this.next = SCREEN.high;
      return;
    }
    this.a.choice = { file, data: await loadGame(this.a.game.assets, file) };
    this.next = SCREEN.onePlayer;
  }

  update(): number {
    const n = this.next;
    this.next = 0;
    return n;
  }

  draw(g: CanvasRenderingContext2D): void {
    g.drawImage(this.bg, 0, 0);
    const [flag, prev, next] = this.btn;
    flag.draw(g, this.pressed === 1 ? 1 : 0);
    prev.draw(g, this.pressed === 2 ? 1 : 0);
    next.draw(g, this.pressed === 3 ? 1 : 0);
    const bw = this.cfg.num('Bars', 'width', 333);
    const bh = this.cfg.num('Bars', 'height', 53);
    centred(this.a, g, this.forHigh ? 'High scores' : 'Games', this.cfg.num('Title', 'x'), this.cfg.num('Title', 'y') - 4, 380, 50);
    for (let i = 0; i < 5; i++) {
      const name = this.names[this.page * 5 + i];
      if (name === undefined) continue;
      const x = this.cfg.num(`Bar${i + 1}`, 'x');
      const y = this.cfg.num(`Bar${i + 1}`, 'y');
      g.drawImage(this.bars, 0, i * bh, bw, bh, x, y, bw, bh);
      centred(this.a, g, name, x, y, bw - 10, bh - 6);
    }
  }
}

export class HighScreen implements Screen {
  private bg!: ImageBitmap;
  mask!: HitMask;
  private cfg!: Config;
  private bars!: ImageBitmap;
  private labels!: ImageBitmap;
  private btn: Strip[] = [];
  private files: string[] = [];
  private index = 0;
  private table: HighTable = { game: '', entries: [] };
  private editing = -1;
  private pressed = 0;
  private next = 0;

  constructor(private a: Arena) {}

  async enter(): Promise<void> {
    const as = this.a.game.assets;
    this.cfg = await as.config(`${DIR}/high/high.dat`);
    this.bg = await as.image(`${DIR}/high/screen.bmp`);
    this.mask = await HitMask.load(as, `${DIR}/high/screen.msk`);
    this.bars = await as.image(`${DIR}/high/bbar.bmp`, null);
    this.labels = await as.image(`${DIR}/high/blabel.bmp`, null);
    this.btn = await buttons(this.a, this.cfg, ['PreviousButton', 'NextButton', 'FlagButton']);
    this.files = await gameFiles(this.a);
    this.next = 0;
    this.editing = -1;
    const file = this.a.pending?.file ?? this.a.choice?.file ?? 'l0001.dat';
    this.index = Math.max(0, this.files.indexOf(file));
    await this.load();
    const p = this.a.pending;
    if (p) {
      // New score: open its slot for the player's name (FUN_00446490).
      const rank = highRank(this.table, p.score);
      if (rank >= 0) {
        this.table = highInsert(this.table, rank, { score: p.score, name: '' });
        this.editing = rank;
      }
    }
  }

  private async load() {
    const file = this.files[this.index] ?? 'l0001.dat';
    this.table = await loadHigh(file, highFile(this.a, file));
    if (!this.table.game) this.table.game = file;
  }

  live(id: number): boolean {
    return id >= 1 && id <= 3;
  }

  private finish() {
    if (this.editing < 0) return;
    const e = this.table.entries[this.editing];
    if (!e.name.trim()) e.name = 'PLAYER';
    saveHigh(this.files[this.index], this.table);
    this.editing = -1;
    this.a.pending = null;
  }

  mouseDown(id: number): void {
    this.pressed = id;
  }

  mouseUp(id: number): void {
    const p = this.pressed;
    this.pressed = 0;
    if (id !== p || !id) return;
    // Mask: 1 Prev, 2 Next, 3 Flag.
    if (id === 3) {
      this.finish();
      this.next = SCREEN.flag;
    } else if ((id === 1 || id === 2) && this.editing < 0 && this.files.length > 1) {
      this.index = (this.index + (id === 1 ? this.files.length - 1 : 1)) % this.files.length;
      this.load();
    }
    if (id <= 3) this.a.sfx('punch00');
  }

  keyDown(e: KeyboardEvent): void {
    if (this.editing < 0) return;
    const entry = this.table.entries[this.editing];
    if (e.key === 'Enter') this.finish();
    else if (e.key === 'Backspace') entry.name = entry.name.slice(0, -1);
    else if (e.key.length === 1 && /[a-z0-9 !\-.]/i.test(e.key) && entry.name.length < 10) entry.name += e.key.toUpperCase();
    e.preventDefault();
  }

  update(): number {
    const n = this.next;
    this.next = 0;
    return n;
  }

  draw(g: CanvasRenderingContext2D, now: number): void {
    g.drawImage(this.bg, 0, 0);
    const [prev, next, flag] = this.btn;
    prev.draw(g, this.pressed === 1 ? 1 : 0);
    next.draw(g, this.pressed === 2 ? 1 : 0);
    flag.draw(g, this.pressed === 3 ? 1 : 0);
    const bw = this.cfg.num('Bars', 'width', 333);
    const bh = this.cfg.num('Bars', 'height', 53);
    const lw = this.cfg.num('Labels', 'width', 51);
    centred(this.a, g, this.table.game || 'High scores', this.cfg.num('Title', 'x'), this.cfg.num('Title', 'y') - 4, 380, 50);
    for (let i = 0; i < HIGH_ENTRIES; i++) {
      const lx = this.cfg.num(`Label${i + 1}`, 'x');
      const ly = this.cfg.num(`Label${i + 1}`, 'y');
      g.drawImage(this.labels, i * lw, 0, lw, lw, lx, ly, lw, lw);
      const x = this.cfg.num(`Bar${i + 1}`, 'x');
      const y = this.cfg.num(`Bar${i + 1}`, 'y');
      g.drawImage(this.bars, 0, i * bh, bw, bh, x, y, bw, bh);
      const e = this.table.entries[i];
      if (!e) continue;
      const caret = i === this.editing && Math.floor(now / 400) % 2 ? '-' : '';
      const ty = y + (bh - 6 - this.a.font.height) / 2;
      this.a.font.draw(g, e.name + caret, x + 16, ty);
      const s = String(e.score);
      this.a.font.draw(g, s, x + bw - 24 - this.a.font.width(s), ty);
    }
  }
}

export class GoldenScreen implements Screen {
  private img!: ImageBitmap;
  private src?: AudioBufferSourceNode;
  private ends = 0;
  private skip = false;
  private going = false;
  private next = 0;

  constructor(private a: Arena) {}

  async enter(): Promise<void> {
    const as = this.a.game.assets;
    this.img = await as.image(`${DIR}/play/golden.bmp`, null);
    this.next = 0;
    this.skip = false;
    this.going = false;
    this.ends = performance.now() + 6000;
    const buf = await as.sound(`${DIR}/play/golden.wav`).catch(() => null);
    if (buf) {
      this.src = as.ctx.createBufferSource();
      this.src.buffer = buf;
      this.src.connect(as.out);
      this.src.start();
      this.ends = performance.now() + buf.duration * 1000;
    }
  }

  exit(): void {
    this.src?.stop();
  }

  live(): boolean {
    return true;
  }

  mouseUp(): void {
    this.skip = true;
  }

  keyDown(): void {
    this.skip = true;
  }

  update(now: number): number {
    if (!this.going && (this.skip || now >= this.ends)) {
      this.going = true;
      this.src?.stop();
      afterGame(this.a, this.a.pending?.score ?? 0).then((n) => (this.next = n));
    }
    const n = this.next;
    this.next = 0;
    return n;
  }

  draw(g: CanvasRenderingContext2D): void {
    g.drawImage(this.img, 0, 0);
  }
}
