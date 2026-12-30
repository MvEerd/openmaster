// Design screens: the Colosseum's level editor for user games U????.DAT.
//
//   Screen 6, FUN_0043bf80 (vt 0x491460): pick the game to edit. Game\Select.dat (the same layout as the
//     game select; Design\Select.dat isn't read), Design\Screen.bmp and Game\Screen.msk. On Appear
//     (FUN_0043c6b0) the bars slide in one by one from the right edge (FUN_0043de90). Up to 20 games (FUN_0043e090 lists Game\U????.DAT), five per page, sorted by name.
//     Left click on a game edits it; a click on an empty bar or typing names a new one (U%04d.DAT, the lowest
//     free number, FUN_0043e670); right click renames; holding a bar 6.8 s deletes the game (warning at 0.5 s).
//   Screen 7, FUN_00436b20 (vt 0x491408): the editor. Design\Design.dat; the robot picture (Play\Screen.bmp,
//     mask Design\sMain.msk) is the main view. Click a part to edit it:
//       counters (8/9/10)   hits needed on yellow / black / centre, left +1 right -1 (0-15)
//       time bar (11)       left +5 s, right -5 s (5-5990)
//       level badge (12)    left: next level (only once this one is used), right: previous
//       brain (14), yellow shoulder (5), black shoulder (6), centre (7)
//                           a zone screen (sBrain/sYellow/sBlack/sCentre, FUN_0043e890 objects) with three
//                           radars, one per move of that route; each radar has two Crusher arrows, choice A
//                           and choice B (the robot picks one at random as it drives)
//       Erase (4)           hold 6.8 s to clear the level      Run (2) / Pause (1)  test the level
//     Leaving saves the run of used levels from level 1 (FUN_0043a580 -> FUN_0043bca0).
//
// Radar arrows (FUN_0043fd10 drag, FUN_00440630 arrow -> move, FUN_00440440 move -> arrow): the heading is
// snapped to 16 directions of 22.5 deg (0 = straight ahead, clockwise) and the length (max 36 px) gives
// the drive, length / 5. Heading h = 15 - angle / 22.5 maps to the turn nibble through
// [9,10,11,12,13,14,15,0,7,6,5,4,3,2,1,0] (bit 3 = turn the other way); straight back (h = 7) is turn 0
// with drive + 8 (bit 3 of the drive nibble reverses it).

import { HitMask } from '../engine/widgets';
import { Cmds, programDownload } from '../brick/protocol';
import type { Cmd } from '../brick/protocol';
import type { Config } from '../formats/ini';
import { Arena, Button, DIR, SCREEN, SLIDE, Screen, Strip, datPath, datKey, entryCount, loadGame } from './arena';
import { GAMES_MAX, Level, LEVELS_MAX, UserGames, emptyLevel, freeGameFile, levelUsed, levelsToSave, serializeGame } from './data';
import { userGameFiles } from './tables';
import * as robot from './robot';
import { Arrow, RADIUS, arrowFromMove, moveFromArrow, snapArrow } from './radar';
import { slideStep } from './slide';
import { parseTrack } from '../engine/mousetrack';
import type { TrackPoint } from '../engine/mousetrack';

// ---------- screen 6: pick a game ----------

interface Slot {
  name: string;
  file: string;
}

const HOLD_DELETE = 0x1a90; // ms a bar (or Erase) is held to delete
const HOLD_WARN = 500;

export class DesignSelectScreen implements Screen {
  mask!: HitMask;
  private bg!: ImageBitmap;
  private cfg!: Config;
  private bars!: ImageBitmap;
  private btn: Strip[] = [];
  private slots: Slot[] = [];
  private page = 0;
  private pressed = 0;
  private pressAt = 0;
  private warned = false;
  private editing = -1; // slot index being named
  private renaming = false;
  private text = '';
  private next = 0;
  private moveBar!: Strip;
  /**
   * Appear (FUN_0043c6b0): bar `bar` is sliding in at `pos`; bars before it have arrived. -1 when the
   * screen is up. `nextAt` is set while the referee finishes 0x4b before 0x4d shows the Next button.
   */
  private appear = { bar: -1, pos: [0, 0] as [number, number], at: 0, nextWait: false };
  private nextShown = false;

  constructor(private a: Arena) {}

  async enter(): Promise<void> {
    const as = this.a.game.assets;
    this.cfg = await as.config(`${DIR}/game/select.dat`);
    this.bg = await as.image(`${DIR}/design/screen.bmp`, null);
    this.mask = await HitMask.load(as, `${DIR}/game/screen.msk`);
    this.bars = await as.image(`${DIR}/game/bbar.bmp`, null);
    this.btn = await Promise.all(['FlagButton', 'PrevButton', 'NextButton'].map((s) => Strip.load(as, this.cfg, s, false)));
    this.moveBar = await Strip.load(as, this.cfg, 'MoveBar', false);
    this.next = 0;
    this.page = 0;
    this.editing = -1;
    this.nextShown = false;
    await this.list();
    entryCount('DSEL');
    // FUN_0043d710: every bar starts at the right edge at one random height.
    this.appear = { bar: -1, pos: [0x280, Math.floor(Math.random() * 0x1e0)], at: performance.now(), nextWait: false };
    if (this.slots.length) this.startBar(0);
    else this.appeared();
  }

  private barPos(k: number): [number, number] {
    return [this.cfg.num(`Bar${k + 1}`, 'x'), this.cfg.num(`Bar${k + 1}`, 'y')];
  }

  /** The next bar slides in with a slide sound (FUN_0044de10(2)). */
  private startBar(k: number) {
    this.appear.bar = k;
    this.appear.pos = [0x280, this.appear.pos[1]];
    this.a.sfx(SLIDE[2]);
  }

  /** FUN_0043c6b0 state 6: with games listed the referee says 0x4b, else 0x49 invites a new name. */
  private appeared() {
    this.appear.bar = -1;
    if (this.slots.length) {
      this.a.referee.say(0x4b, 0x32);
      // State 7: more than a page of games: 0x4d (after 0x4b) points at the Next button.
      if (this.slots.length > 4) this.appear.nextWait = true;
    } else this.a.referee.say(0x49, 0x15);
    this.startNew();
  }

  private stepAppear(now: number) {
    const ap = this.appear;
    if (ap.nextWait && this.a.referee.done()) {
      ap.nextWait = false;
      this.a.referee.say(0x4d, 100);
      this.nextShown = true;
    }
    if (ap.bar < 0 || now - ap.at <= 0xe) return;
    ap.at = now;
    const [x, y, done] = slideStep(ap.pos, this.barPos(ap.bar));
    ap.pos = [x, y];
    if (!done) return;
    const k = ap.bar + 1;
    if (k < Math.min(5, this.slots.length)) this.startBar(k);
    else this.appeared();
  }

  /** Bars still to arrive (or sliding) aren't drawn in their rows yet. */
  private arrived(r: number): boolean {
    return this.appear.bar < 0 || r < this.appear.bar;
  }

  private async list() {
    const files = userGameFiles(this.a);
    const names = await Promise.all(files.map((f) => loadGame(this.a.game.assets, f).then((g) => g.name, () => f)));
    // FUN_0043e290: sorted by name.
    this.slots = files.map((file, i) => ({ file, name: names[i] || file })).sort((x, y) => x.name.localeCompare(y.name));
  }

  /** Blinking cursor in the first empty bar (FUN_0043e580). */
  private startNew() {
    if (this.slots.length >= GAMES_MAX) return;
    this.editing = this.slots.length;
    this.renaming = false;
    this.text = '';
    this.page = Math.min(Math.floor(this.editing / 5), 3);
  }

  live(id: number): boolean {
    if (this.appear.bar >= 0) return false;
    if (id >= 5 && id <= 9) return this.page * 5 + id - 5 <= this.slots.length;
    if (id === 3) return this.canNext();
    return id >= 1 && id <= 2;
  }

  private canNext(): boolean {
    return (this.nextShown || this.page > 0) && this.page < 3 && (this.page + 1) * 5 <= this.slots.length;
  }

  mouseDown(id: number): void {
    if (this.appear.bar >= 0) return;
    this.pressed = id;
    this.pressAt = performance.now();
    this.warned = false;
  }

  mouseUp(id: number, _x: number, _y: number, button = 0): void {
    const p = this.pressed;
    const held = performance.now() - this.pressAt;
    this.pressed = 0;
    if (this.warned) this.a.referee.stop();
    if (!id || id !== p || held >= HOLD_DELETE) return;
    if (id === 1) {
      this.next = SCREEN.flag;
      this.a.sfx('punch00');
    } else if (id === 2 && this.page > 0) this.page--;
    else if (id === 3 && this.canNext()) this.page++;
    else if (id >= 5 && id <= 9) {
      const i = this.page * 5 + id - 5;
      const s = this.slots[i];
      if (s && button === 2) {
        // Right click: rename (FUN_0043ca70, +0x924 = 1).
        this.editing = i;
        this.renaming = true;
        this.text = s.name;
        this.a.referee.say(0x49, 0x15);
      } else if (s) this.open(s.file, s.name);
      else this.startNew();
    }
  }

  private async open(file: string, name: string) {
    this.a.sfx('punch02');
    this.a.referee.stop();
    const data = await loadGame(this.a.game.assets, file).catch(() => ({ name, levels: [] }));
    this.a.choice = { file, data: { ...data, name } };
    this.next = SCREEN.design;
  }

  keyDown(e: KeyboardEvent): void {
    if (this.editing < 0) return;
    if (e.key === 'Enter') this.commit();
    else if (e.key === 'Backspace' || e.key === 'Delete') this.text = this.text.slice(0, -1);
    else if (e.key.length === 1 && /[a-z0-9 !\-.,'&]/i.test(e.key)) {
      // FUN_0043e2f0: a character is taken while the name still fits the bar (298 px).
      const t = this.text + e.key.toUpperCase();
      if (this.a.font.width(t) < 0x12a) this.text = t;
    } else return;
    e.preventDefault();
  }

  /** Enter: name a new game (and open it) or rename one (FUN_0043e2f0). */
  private commit() {
    const name = this.text.trim();
    if (this.renaming) {
      const s = this.slots[this.editing];
      if (s && name) {
        s.name = name;
        loadGame(this.a.game.assets, s.file).then(
          (g) => UserGames.put(s.file, serializeGame(name, g.levels)),
          () => UserGames.put(s.file, serializeGame(name, [])),
        );
      }
      this.startNew();
      return;
    }
    if (!name) return;
    const file = freeGameFile(this.slots.map((s) => s.file));
    if (!file) return;
    this.a.sfx('punch02');
    this.a.referee.stop();
    this.a.choice = { file, data: { name, levels: [] } };
    this.next = SCREEN.design;
  }

  private remove(i: number) {
    const s = this.slots[i];
    if (!s) return;
    UserGames.remove(s.file);
    this.slots.splice(i, 1);
    this.startNew();
  }

  update(now: number): number {
    this.stepAppear(now);
    // Holding a game's bar: warn after 0.5 s (line 0x4a), delete at 6.8 s (FUN_0043d4b0).
    const p = this.pressed;
    if (p >= 5 && p <= 9 && this.slots[this.page * 5 + p - 5]) {
      const held = now - this.pressAt;
      if (!this.warned && held > HOLD_WARN) {
        this.warned = true;
        this.a.referee.say(0x4a, 100);
      }
      if (held > HOLD_DELETE) {
        this.pressed = 0;
        this.a.referee.stop();
        this.remove(this.page * 5 + p - 5);
      }
    }
    const n = this.next;
    this.next = 0;
    return n;
  }

  draw(g: CanvasRenderingContext2D, now: number): void {
    g.drawImage(this.bg, 0, 0);
    const [flag, prev, next] = this.btn;
    flag.draw(g, this.pressed === 1 ? 1 : 0);
    if (this.page > 0) prev.draw(g, this.pressed === 2 ? 1 : 0);
    if (this.canNext()) next.draw(g, this.pressed === 3 ? 1 : 0);
    const bw = this.cfg.num('Bars', 'width', 333);
    const bh = this.cfg.num('Bars', 'height', 53);
    const font = this.a.font;
    const title = 'Games';
    font.draw(g, title, this.cfg.num('Title', 'x') + Math.max(4, (380 - font.width(title.toUpperCase())) / 2), this.cfg.num('Title', 'y') + 4);
    for (let r = 0; r < 5; r++) {
      const i = this.page * 5 + r;
      const editing = i === this.editing;
      const s = this.slots[i];
      if ((!s && !editing) || !this.arrived(r)) continue;
      const x = this.cfg.num(`Bar${r + 1}`, 'x');
      const y = this.cfg.num(`Bar${r + 1}`, 'y');
      g.drawImage(this.bars, 0, r * bh, bw, bh, x, y, bw, bh);
      // FUN_0043dda0: names at bar + (14, 6).
      const caret = editing && Math.floor(now / 200) % 2 ? '-' : '';
      font.draw(g, (editing ? this.text : s.name) + caret, x + 14, y + 6);
    }
    // The bar on its way in (MoveBar, GeneralBar.bmp, blue key).
    if (this.appear.bar >= 0) this.moveBar.draw(g, 0, this.appear.pos[0], this.appear.pos[1]);
  }
}

// ---------- screen 7: the editor ----------

type Zone = 'brain' | 'yellow' | 'black' | 'centre';
const ZONES: Zone[] = ['brain', 'yellow', 'black', 'centre']; // route order in the record
const ZONE_SECTION: Record<Zone, string> = { brain: 'BrainScreen', yellow: 'YellowScreen', black: 'BlackScreen', centre: 'CentreScreen' };
const MAIN_ZONE: Record<number, Zone> = { 14: 'brain', 5: 'yellow', 6: 'black', 7: 'centre' };

interface ZoneView {
  bg: ImageBitmap;
  mask: HitMask;
  run: Button;
  erase: Button;
  radars: [number, number][];
  hit: [number, number] | null;
}

/** The two arrows of one radar: choice A and choice B. */
type RadarPair = [Arrow, Arrow];

export class DesignScreen implements Screen {
  mask!: HitMask;
  private mainMask!: HitMask;
  private bg!: ImageBitmap;
  private loaded = false;
  private pause!: Button;
  private run!: Button;
  private flag!: Button;
  private erase!: Button;
  private bars: Strip[] = [];
  private topBar!: Strip;
  private scoreBar!: Strip;
  private timeBar!: Strip;
  private eyes: Strip[] = [];
  private hits!: Strip;
  private hitPos: [number, number][] = [];
  private levelBox = { x: 500, y: 310, w: 102, h: 57 };
  private levelImgs: ImageBitmap[] = [];
  private crusher!: Strip;
  private zones = new Map<Zone, ZoneView>();

  private name = '';
  private file = '';
  private levels: Level[] = [];
  private level = 1;
  private zone: Zone | null = null;
  private radars: RadarPair[] = [];
  /** Arrows moved since the zone opened; only these are written back (see closeZone). */
  private touched: boolean[][] = [];
  private drag: { radar: number; which: number; dx: number; dy: number } | null = null;
  private appear = 0;
  private appearAt = 0;
  private pressed = 0;
  private pressAt = 0;
  private warned = false;
  private next = 0;

  // test run (FUN_00438750 states 1-4)
  private testing = false;
  private practice = false;
  private before: Level | null = null;
  private left: [number, number, number] = [0, 0, 0];
  private time = 0;
  private tickAt = 0;
  private pollAt = 0;
  private polling = false;
  private var0 = 0;
  private prev: [number, number, number] = [0, 0, 0];
  private armsOpen = false;

  // zone Run (FUN_00440890): the route is being sent
  private zoneBusy = false;

  // tutorial (FUN_00438110): Co1210.wav with the Design\Tutor.dat pointer recording
  private tutorialDue = false;
  private tutorial?: {
    points: TrackPoint[];
    i: number;
    start: number;
    length: number;
    buttons: number;
    src?: AudioBufferSourceNode;
    levels: Level[];
    level: number;
  };
  private replaying = false;

  constructor(private a: Arena) {}

  private get cur(): Level {
    return this.levels[this.level - 1];
  }

  async enter(): Promise<void> {
    const as = this.a.game.assets;
    if (!this.loaded) {
      const cfg = await as.config(`${DIR}/design/design.dat`);
      this.bg = await as.image(datPath(cfg.str('MainScreen', 'screen')), null);
      this.mainMask = await HitMask.load(as, `${DIR}/design/smain.msk`);
      const btn = async (id: number, s: string) => new Button(id, await Strip.load(as, cfg, s, false));
      this.pause = await btn(1, 'MainPauseButton');
      this.run = await btn(2, 'MainRunButton');
      this.flag = await btn(3, 'MainFlagButton');
      this.erase = await btn(4, 'MainEraseButton');
      for (const s of ['MainLeftBar', 'MainRightBar', 'MainBottomBar']) this.bars.push(await Strip.load(as, cfg, s, true));
      this.topBar = await Strip.load(as, cfg, 'MainTopBar', true);
      this.scoreBar = await Strip.load(as, cfg, 'ScoreBar', true);
      this.timeBar = await Strip.load(as, cfg, 'TimeBar', true);
      for (const s of ['LeftEye', 'RightEye']) this.eyes.push(await Strip.load(as, cfg, s, false));
      this.hits = await Strip.load(as, cfg, 'HitCounters', false);
      this.hitPos = ['L', 'R', 'B'].map((k) => [cfg.num('HitCounters', `Main${k}X`), cfg.num('HitCounters', `Main${k}Y`)]);
      this.levelBox = { x: cfg.num('Levels', 'levelx', 500), y: cfg.num('Levels', 'levely', 310), w: cfg.num('Levels', 'levelwidth', 102), h: cfg.num('Levels', 'levelheight', 57) };
      const ck = await as.image(datPath(cfg.str('MiniCrush', 'file')), datKey(cfg, 'MiniCrush'));
      const cw = cfg.num('MiniCrush', 'width', 30);
      this.crusher = new Strip(ck, 0, 0, cw, cfg.num('MiniCrush', 'height', 30), Math.floor(ck.height / cw), 0, true);
      for (const z of ZONES) this.zones.set(z, await this.loadZone(cfg, ZONE_SECTION[z]));
      this.loaded = true;
    }
    const choice = this.a.choice;
    this.file = choice?.file ?? 'u0001.dat';
    this.name = choice?.data.name ?? 'USER GAME';
    // FUN_0043bb70 + FUN_0043bbc0: ten empty levels, then whatever the file holds.
    this.levels = Array.from({ length: LEVELS_MAX }, (_, i) => {
      const l = choice?.data.levels[i];
      return l ? { ...l, targets: [...l.targets] as Level['targets'], moves: [...l.moves] } : emptyLevel();
    });
    this.level = 1;
    this.zone = null;
    this.mask = this.mainMask;
    this.appear = 0;
    this.appearAt = performance.now();
    this.next = 0;
    this.testing = false;
    this.pause.latched = this.run.latched = false;
    this.zoneBusy = false;
    // The base Update (FUN_00435db0) takes the tutorial Appear (FUN_00437d30) while DESIGNEntryCount < 3.
    this.tutorialDue = entryCount('DESIGN') < 3;
  }

  private async loadZone(cfg: Config, sec: string): Promise<ZoneView> {
    const as = this.a.game.assets;
    const strip = async (k: string) => {
      const img = await as.image(datPath(cfg.str(sec, `${k}file`)), null);
      const w = cfg.num(sec, `${k}width`);
      return new Strip(img, cfg.num(sec, `${k}x`), cfg.num(sec, `${k}y`), w, cfg.num(sec, `${k}height`), Math.floor(img.width / w), 0, false);
    };
    const hx = cfg.num(sec, 'hitx', -1);
    return {
      bg: await as.image(datPath(cfg.str(sec, 'screen')), null),
      mask: await HitMask.load(as, `${DIR}/${cfg.str(sec, 'mask').replace(/\\/g, '/')}`),
      run: new Button(1, await strip('Run')),
      erase: new Button(2, await strip('Erase')),
      radars: [1, 2, 3].map((n) => [cfg.num(sec, `radar${n}x`), cfg.num(sec, `radar${n}y`)] as [number, number]),
      hit: hx >= 0 ? [hx, cfg.num(sec, 'hity')] : null,
    };
  }

  /** Save the run of used levels (FUN_0043a580 / FUN_0043bca0). Nothing is written for an empty game. */
  private save() {
    const levels = levelsToSave(this.levels);
    if (!levels.length) return;
    UserGames.put(this.file, serializeGame(this.name, levels));
  }

  exit(): void {
    this.stopTutorial();
    if (this.testing) this.stopTest();
    if (this.zone) this.closeZone();
    this.save();
  }

  // ---------- zone screens ----------

  private openZone(z: Zone) {
    this.zone = z;
    this.mask = this.zones.get(z)!.mask;
    const r = ZONES.indexOf(z) * 12;
    const m = this.cur.moves;
    // FUN_00440440 for each of the route's three moves.
    this.radars = [0, 1, 2].map((k) => {
      const o = r + 4 * k;
      return [arrowFromMove(m[o], m[o + 1]), arrowFromMove(m[o + 2], m[o + 3])] as RadarPair;
    });
    this.touched = [0, 1, 2].map(() => [false, false]);
  }

  private closeZone() {
    if (!this.zone) return;
    const r = ZONES.indexOf(this.zone) * 12;
    const m = this.cur.moves;
    // FUN_0043b230 -> FUN_00440630.
    // The original writes all six arrows back; arrow positions are truncated to whole pixels, so a
    // diagonal move can come back one drive step shorter (e.g. turn 1 drive 3 -> 2). OpenMaster only
    // writes the arrows that were moved or erased.
    this.radars.forEach(([A, B], k) => {
      const o = r + 4 * k;
      if (this.touched[k][0]) [m[o], m[o + 1]] = moveFromArrow(A);
      if (this.touched[k][1]) [m[o + 2], m[o + 3]] = moveFromArrow(B);
    });
    this.zone = null;
    this.mask = this.mainMask;
  }

  private clearZone() {
    // FUN_0043fa80: every arrow back to the centre, pointing ahead.
    this.radars = [0, 1, 2].map(() => [{ x: 0, y: 0, h: 15 }, { x: 0, y: 0, h: 15 }] as RadarPair);
    this.touched = [0, 1, 2].map(() => [true, true]);
  }

  // ---------- input ----------

  live(id: number): boolean {
    if (this.testing) return id === 1 || id === 2 || id === 3;
    if (this.zone) return id === 1 || id === 2 || id === 3 || (id === 7 && this.zone !== 'brain');
    return [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 2].includes(id);
  }

  mouseMove(x: number, y: number): void {
    if (this.tutorial && !this.replaying) return;
    if (!this.drag || !this.zone) return;
    const [rx, ry] = this.zones.get(this.zone)!.radars[this.drag.radar];
    // While dragging the arrow follows the cursor, clamped to the radar (36 px).
    let ax = x - this.drag.dx - (rx + 53);
    let ay = y - this.drag.dy - (ry + 53);
    const d = Math.sqrt(ax * ax + ay * ay);
    if (d > RADIUS) {
      ax = (ax * RADIUS) / d;
      ay = (ay * RADIUS) / d;
    }
    const arrow = this.radars[this.drag.radar][this.drag.which];
    arrow.x = Math.trunc(ax);
    arrow.y = Math.trunc(ay);
    arrow.h = snapArrow(ax, ay).h;
  }

  mouseDown(id: number, x: number, y: number): void {
    // A real click ends the tutorial (the original plays it to the end).
    if (this.tutorial && !this.replaying) return this.stopTutorial();
    this.pressed = id;
    this.pressAt = performance.now();
    this.warned = false;
    if (!this.zone || this.testing) return;
    // Pick up a Crusher arrow: B first (drawn on top), then A (FUN_0043fd10 case 2).
    const view = this.zones.get(this.zone)!;
    for (let r = 0; r < 3; r++) {
      const [rx, ry] = view.radars[r];
      for (const which of [1, 0]) {
        const a = this.radars[r][which];
        const cx = rx + 53 + a.x;
        const cy = ry + 53 + a.y;
        if (Math.abs(x - cx) <= 15 && Math.abs(y - cy) <= 15) {
          this.drag = { radar: r, which, dx: x - cx, dy: y - cy };
          return;
        }
      }
    }
  }

  mouseUp(id: number, _x: number, _y: number, button = 0): void {
    if (this.tutorial && !this.replaying) return;
    const p = this.pressed;
    const held = performance.now() - this.pressAt;
    this.pressed = 0;
    if (this.warned) this.a.referee.stop();
    if (this.drag) {
      const arrow = this.radars[this.drag.radar][this.drag.which];
      Object.assign(arrow, snapArrow(arrow.x, arrow.y));
      this.touched[this.drag.radar][this.drag.which] = true;
      this.drag = null;
      return;
    }
    if (!id || id !== p || held >= HOLD_DELETE) return;
    const right = button === 2;
    if (this.testing) {
      if (id === 1 || id === 2) this.stopTest();
      if (id === 3) this.leaveToFlag();
      return;
    }
    if (this.zone) {
      if (id === 3) this.closeZone();
      else if (id === 1) this.zoneRun();
      else if (id === 7 && this.zone !== 'brain') this.bumpTarget(ZONES.indexOf(this.zone) - 1, right ? -1 : 1);
      return;
    }
    const l = this.cur;
    if (MAIN_ZONE[id]) this.openZone(MAIN_ZONE[id]);
    else if (id >= 8 && id <= 10) this.bumpTarget(id - 8, right ? -1 : 1);
    else if (id === 11) l.time = right ? (l.time > 5 ? l.time - 5 : l.time) : l.time < 0x1767 ? l.time + 5 : l.time;
    else if (id === 12) {
      // FUN_00438e90: left steps on only from a used level, right steps back.
      if (right && this.level > 1) this.level--;
      else if (!right && this.level < LEVELS_MAX && levelUsed(l)) this.level++;
    } else if (id === 3) this.leaveToFlag();
    else if (id === 2) this.startTest();
    if (id !== 3) this.a.sfx('punch00');
  }

  private bumpTarget(t: number, d: number) {
    const v = this.cur.targets[t] + d;
    if (v >= 0 && v <= 15) this.cur.targets[t] = v;
  }

  private leaveToFlag() {
    this.a.sfx('punch00');
    this.next = SCREEN.flag;
  }

  // ---------- test run ----------

  private async send(cmds: Cmd[]): Promise<boolean> {
    if (this.practice) return true;
    for (const c of cmds) {
      const r = await this.a.game.brick.send(c, 1500);
      if (!r || (c.reply === 2 && r[1] !== 0)) return false;
    }
    return true;
  }

  /** Run (FUN_00438750 states 1-2): send the level and start it; hits count down until time runs out. */
  private async startTest() {
    const l = this.cur;
    if (l.targets.every((n) => n < 1) || l.time < 5) return;
    this.practice = this.a.game.brick.state === 'disconnected';
    this.before = { ...l, targets: [...l.targets] as Level['targets'], moves: [...l.moves] };
    this.run.latched = true;
    this.testing = true;
    const w = robot.wiring();
    const brick = this.a.game.brick;
    const prelude = [Cmds.deleteAllTasks(), Cmds.deleteAllSubs(), Cmds.power('01', 2, 4), Cmds.power('2', 2, 7), Cmds.clearTimer(0)];
    const ok =
      this.practice ||
      ((brick.state === 'unlocked' || (await brick.unlock())) &&
        (await this.send([...robot.prepare(), ...prelude, ...robot.onePlayerBlocks(w, false).flatMap((b) => programDownload(b.code, b.n, b.sub)), ...robot.levelCmds(l), ...robot.startOnePlayer(w)])));
    this.a.downloaded = null; // the match program is no longer on the brick
    if (!ok) {
      this.a.referee.say(0x3a, 200);
      this.testing = false;
      this.run.latched = false;
      return;
    }
    this.a.crusher.say(Math.floor(Math.random() * 4), 0x14);
    this.left = [...l.targets];
    this.time = l.time;
    this.tickAt = this.pollAt = performance.now();
    this.var0 = 0;
    this.prev = [0, 0, 0];
    this.armsOpen = false;
  }

  /** FUN_00438750 state 4 / FUN_00439520: stop the robot and put the counters back. */
  private stopTest() {
    this.send(robot.stopCmds());
    this.testing = false;
    this.run.latched = false;
    if (this.before) this.levels[this.level - 1] = this.before;
    this.before = null;
  }

  // ---------- zone Run (FUN_00440890) ----------

  /** The open zone's route as the radars show it now: FUN_00440630 for all three radars. */
  private zoneRoute(): number[] {
    return this.radars.flatMap(([A, B]) => [...moveFromArrow(A), ...moveFromArrow(B)]);
  }

  /**
   * Run on a zone screen drives just that route once: contact check (FUN_00447e40), StopAllTasks +
   * Off "012" (FUN_004480e0), DeleteAllTasks/Subs, SetPower "01" 4 / "2" 7, task 0 and sub 0, then
   * StartTask 0 (FUN_0043f030). No hits are counted. Without a robot the referee says 0x3a (no robot)
   * or 0x39 (battery).
   */
  private async zoneRun() {
    if (this.zoneBusy || !this.zone) return;
    const view = this.zones.get(this.zone)!;
    const brick = this.a.game.brick;
    if (brick.state === 'disconnected') {
      this.a.referee.say(0x3a, 200);
      return;
    }
    this.zoneBusy = true;
    view.run.latched = true;
    const route = this.zoneRoute();
    let error = 0;
    try {
      if (brick.state !== 'unlocked' && !(await brick.unlock())) error = 0x3a;
      else {
        const mv = await brick.battery();
        if (mv !== null && mv < 6000) error = 0x39;
      }
      if (!error) {
        const blocks = robot.zoneRouteBlocks(route).flatMap((b) => programDownload(b.code, b.n, b.sub));
        const ok = await this.send([...robot.prepare(), ...robot.stopCmds(), ...robot.zoneRoutePrelude(), ...blocks, Cmds.startTask(0)]);
        if (!ok) error = 0x3a;
      }
    } finally {
      this.a.downloaded = null; // FUN_004481d0(".."): the match program is gone
      this.zoneBusy = false;
      view.run.latched = false;
    }
    if (error) this.a.referee.say(error, 200);
  }

  // ---------- tutorial (FUN_00438110, run in FUN_00438280) ----------

  /** A click on the referee replays the tutorial (FUN_00438280, mask 240). */
  refereeClick(): void {
    if (!this.testing && !this.tutorial && this.appear >= 8) this.startTutorial();
  }

  /**
   * The current game is saved, the editor starts on ten empty levels at level 1, and Co1210.wav plays
   * while Design\Tutor.dat (the *.mt record format) moves the pointer and presses the buttons through
   * the editor's own input handlers.
   */
  private async startTutorial() {
    if (this.tutorial) return;
    const as = this.a.game.assets;
    const [buf, points] = await Promise.all([
      as.sound(`${DIR}/voices/co1210.wav`).catch(() => null),
      as.bytes(`${DIR}/design/tutor.dat`).then(parseTrack, () => null),
    ]);
    if (!buf || !points || this.tutorial || this.testing) return;
    if (this.zone) this.closeZone();
    this.save();
    const t = { points, i: 0, start: performance.now(), length: buf.duration * 1000, buttons: 0, levels: this.levels, level: this.level };
    this.levels = Array.from({ length: LEVELS_MAX }, () => emptyLevel());
    this.level = 1;
    const src = as.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(as.out);
    src.start();
    this.tutorial = { ...t, src };
  }

  private stepTutorial(now: number) {
    const t = this.tutorial!;
    const ms = now - t.start;
    this.replaying = true;
    try {
      while (t.i < t.points.length && t.points[t.i].ms <= ms) {
        const p = t.points[t.i++];
        this.a.game.cursorOverride = { x: p.x, y: p.y };
        this.mouseMove(p.x, p.y);
        for (const [bit, button] of [[1, 0], [2, 2]]) {
          if ((p.buttons & bit) === (t.buttons & bit)) continue;
          const id = this.mask.at(p.x, p.y);
          if (p.buttons & bit) this.mouseDown(id, p.x, p.y);
          else this.mouseUp(id, p.x, p.y, button);
        }
        t.buttons = p.buttons;
      }
    } finally {
      this.replaying = false;
    }
    if (ms >= t.length) this.stopTutorial();
  }

  /** Sound over: the game comes back as it was saved (FUN_0043bb70 + FUN_0043bbc0) at its level. */
  private stopTutorial() {
    const t = this.tutorial;
    if (!t) return;
    this.tutorial = undefined;
    t.src?.stop();
    this.a.game.cursorOverride = null;
    if (this.testing) this.stopTest();
    this.drag = null;
    this.pressed = 0;
    this.zone = null;
    this.mask = this.mainMask;
    this.levels = t.levels;
    this.level = t.level;
  }

  keyDown(e: KeyboardEvent): void {
    if (this.testing && this.practice && '123'.includes(e.key)) {
      const t = Number(e.key) - 1;
      const shift = [0, 4, 8][t];
      const mask = t === 2 ? 0x3f : 0xf;
      const n = (((this.var0 >> shift) & mask) + 1) & mask;
      this.var0 = (this.var0 & ~(mask << shift)) | (n << shift);
    } else if (e.key === ' ') this.a.referee.stop();
  }

  /** FUN_00439660: the clock and the hit counters during a test. */
  private updateTest(now: number) {
    while (now - this.tickAt >= 1000 && this.time > 0) {
      this.tickAt += 1000;
      this.time--;
    }
    if (!this.practice && !this.polling && now - this.pollAt >= 50) {
      this.pollAt = now;
      this.polling = true;
      this.a.game.brick.send(Cmds.poll(0, 0)).then((r) => {
        this.polling = false;
        if (r) this.var0 = r[1] | (r[2] << 8);
      });
    }
    const h = robot.decodeHits(this.var0);
    const cur: [number, number, number] = [h.yellow, h.black, h.centre];
    for (const t of [0, 1]) {
      const d = cur[t] - this.prev[t];
      if (d > 0 && this.left[t] > 0) {
        this.a.crusher.say(Math.floor(Math.random() * 10) + 0x29, 0xf);
        this.left[t] = Math.max(0, this.left[t] - d);
      }
    }
    if (this.left[0] < 1 && this.left[1] < 1) {
      if (!this.armsOpen) {
        this.armsOpen = true;
        this.send(robot.openArms(robot.wiring(), false));
      } else if (cur[2] - this.prev[2] > 0 && this.left[2] > 0) {
        this.a.crusher.say(Math.floor(Math.random() * 10) + 0x29, 0xf);
        this.left[2] = Math.max(0, this.left[2] - (cur[2] - this.prev[2]));
      }
    }
    this.prev = cur;
    if (this.time === 0 || this.left.every((n) => n < 1)) this.stopTest();
  }

  update(now: number): number {
    if (this.appear < 8 && now - this.appearAt >= 60) {
      this.appearAt = now;
      this.appear++;
    }
    // FUN_00437d30 default case: once everything is drawn the tutorial starts.
    if (this.appear >= 8 && this.tutorialDue) {
      this.tutorialDue = false;
      this.startTutorial();
    }
    if (this.tutorial) this.stepTutorial(now);
    if (this.testing) this.updateTest(now);
    // Holding Erase (main view: the level; a zone: its radars) for 6.8 s clears it; warning line 0x4a.
    const holdId = this.zone ? 2 : 4;
    if (this.pressed === holdId && !this.testing) {
      const held = now - this.pressAt;
      if (!this.warned && held > HOLD_WARN) {
        this.warned = true;
        this.a.referee.say(0x4a, 0x32);
      }
      if (held > HOLD_DELETE) {
        this.pressed = 0;
        this.a.referee.stop();
        if (this.zone) this.clearZone();
        else this.levels[this.level - 1] = emptyLevel(); // FUN_0043b9c0
      }
    }
    const n = this.next;
    this.next = 0;
    return n;
  }

  // ---------- drawing ----------

  draw(g: CanvasRenderingContext2D, now: number): void {
    if (this.zone) return this.drawZone(g);
    g.drawImage(this.bg, 0, 0);
    const f = this.appear;
    for (const b of this.bars) b.draw(g, f);
    this.topBar.draw(g, Math.min(f, this.topBar.frames - 1));
    this.scoreBar.draw(g, Math.min(f, 7));
    this.timeBar.draw(g, Math.min(f, 7));
    if (f >= 8) {
      const counts = this.testing ? this.left : this.cur.targets;
      for (let t = 0; t < 3; t++) {
        const n = Math.max(0, Math.min(19, counts[t]));
        this.hits.cell(g, n % 10, Math.floor(n / 10), this.hitPos[t][0], this.hitPos[t][1]);
      }
      const secs = this.testing ? this.time : this.cur.time;
      const mm = String(Math.floor(secs / 60)).padStart(2, '0');
      const ss = String(secs % 60).padStart(2, '0');
      this.a.font.draw(g, `${mm}:${ss}`, this.timeBar.x + 30, this.timeBar.y + 20);
      this.drawLevel(g);
      if (this.testing) {
        const ef = Math.floor(now / this.eyes[0].speed) % this.eyes[0].frames;
        for (const e of this.eyes) e.draw(g, ef);
      }
    }
    this.pause.draw(g, this.pressed === 1);
    this.run.draw(g, this.pressed === 2);
    this.flag.draw(g, this.pressed === 3);
    this.erase.draw(g, this.pressed === 4);
    if (this.testing && this.practice) {
      g.fillStyle = 'rgba(0,0,0,0.6)';
      g.fillRect(140, 372, 360, 18);
      g.fillStyle = '#e0ffff';
      g.font = '11px system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillText('Test run, practice (no brick): keys 1 2 3 hit yellow, black, centre', 320, 385);
    }
  }

  private drawLevel(g: CanvasRenderingContext2D) {
    const n = this.level;
    const img = this.levelImgs[n];
    if (!img) {
      if (!(n in this.levelImgs)) {
        this.levelImgs[n] = undefined as unknown as ImageBitmap;
        this.a.game.assets.image(`${DIR}/play/al${String(n).padStart(2, '0')}.bmp`, null).then((i) => (this.levelImgs[n] = i));
      }
      return;
    }
    const b = this.levelBox;
    g.drawImage(img, 0, 3 * b.h, b.w, b.h, b.x, b.y, b.w, b.h);
  }

  private drawZone(g: CanvasRenderingContext2D) {
    const view = this.zones.get(this.zone!)!;
    g.drawImage(view.bg, 0, 0);
    view.run.draw(g, this.pressed === 1);
    view.erase.draw(g, this.pressed === 2);
    if (view.hit) {
      const n = Math.max(0, Math.min(19, this.cur.targets[ZONES.indexOf(this.zone!) - 1]));
      this.hits.cell(g, n % 10, Math.floor(n / 10), view.hit[0], view.hit[1]);
    }
    // FUN_0043fb90: a white line from arrow A through the centre to arrow B, then the two Crushers.
    this.radars.forEach(([A, B], r) => {
      const [rx, ry] = view.radars[r];
      const cx = rx + 53;
      const cy = ry + 53;
      g.strokeStyle = '#fff';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(cx + A.x, cy + A.y);
      g.lineTo(cx, cy);
      g.lineTo(cx + B.x, cy + B.y);
      g.stroke();
      for (const a of [A, B]) this.crusher.draw(g, a.h, cx - 15 + a.x, cy - 15 + a.y);
    });
  }
}
