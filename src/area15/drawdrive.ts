// Draw'n'Drive screen of the Area 15 cockpit: the event palette on the left, the environment-object
// palette on the right, the map in the middle, and the run. Ported from Cybermas.exe:
//
//  event palette  ctor FUN_0042d9e0, load FUN_0042ddd0, frame FUN_0042e080: 2 columns x 5 rows of 32x32
//                 icons at x 8 / 45, y 136 + 37n. Column 0 shows type (first + row) % 12, column 1 that
//                 + 12; EventPaletteUp / Down step `first` by one. The icon under the pointer plays its
//                 animation (dndevent.cfg). Dragging one out leaves a fresh copy behind.
//  env palette    ctor FUN_004303d0, objects FUN_00430050 (dndgfx.cfg), load FUN_00430750, frame
//                 FUN_00430930: 2 x 5 icons of envobj.bmp at x 563 / 600; icon first + column * 5 + row,
//                 ObjectPaletteUp / Down step `first` by 10 (0..40).
//  map            see dnd.ts; map number FUN_00429f40 (1-5.bmp at 298,396), MapClear held 3.5 s
//                 FUN_00429c10, map buttons FUN_00429d70, route lines FUN_0042eb00 (white, 2 px).

import type { Game } from '../engine/game';
import { join, KEY_MAGENTA } from '../engine/assets';
import { Config } from '../formats/ini';
import { Cmds } from '../brick/protocol';
import {
  AREA, CUE, CUES, DndMap, Resume, ENV_OBJECTS, EVENTS, EnvObject, MAP_FRAME, POINT, START, Step, TOOL, Tool, TUTORIAL_MAP,
  appendPoint, clampToArea, dropEvent, emptyMap, factors, heading, inArea, loadMap, nodeAt, plan, releaseNode,
  rightClickNode, saveMap, segments,
} from './dnd';
import { Runner, SPEED_POWER, downloadPlan, pollTool, startCommands } from './program';
import { Flags } from '../engine/flags';
import { modernFeatures } from '../engine/features';

const BASE = 'area15';
const EV_X = [8, 45];
const ENV_X = [563, 600];
const ROW_Y = (r: number) => 136 + 37 * r;
const ICON = 32;
/** MapClear: held this long clears the map (FUN_00429c10, 0xdac ms). */
const CLEAR_MS = 3500;

interface Anim {
  bank: number;
  frames: number;
  stat: number;
  first: number;
  delay: number;
}

interface EnvArt {
  /** One image per available rotation, and the default rotation index. */
  images: ImageBitmap[];
  def: number;
}

type Drag =
  | { kind: 'event'; type: number; x: number; y: number }
  | { kind: 'newEnv'; obj: EnvObject }
  | { kind: 'env'; obj: EnvObject; from: { x: number; y: number }; moved: boolean; dx: number; dy: number }
  | { kind: 'node'; index: number; from: { x: number; y: number } };

export class DrawDrive {
  private game: Game;
  private evArt!: ImageBitmap;
  private ev16!: ImageBitmap;
  private truck!: ImageBitmap;
  private point!: ImageBitmap;
  private envIcons!: ImageBitmap;
  private mapNums!: ImageBitmap;
  private anims: Anim[] = [];
  private animMs = 80;
  private delayMs = 1000;
  private env: EnvArt[] = [];
  private sounds!: Config;
  private area!: Config;

  map: DndMap = emptyMap();
  mapIndex = 0;
  /** Map shown before the tutorial took over (FUN_0042a1c0). */
  private savedMap = 0;
  evFirst = 0;
  envFirst = 0;
  private drag?: Drag;
  private mouse = { x: 0, y: 0 };
  private hoverT = 0;
  private hoverKey = '';
  private clearHeld = 0;
  /** Connected tool (DAT_004c7124), kept between visits. */
  tool: Tool = TOOL.none;

  runner?: Runner;
  running = false;
  /** Where a stopped run carries on (+0x240 / +0x48 / +0x44). */
  resume?: Resume & { lap: number };
  private runLap = 0;
  private f = factors();
  /** Engine-sound state changes for the scene's brick poller (FUN_00431f80). */
  onEngine?: (state: number) => void;
  private truckPos = { x: 0, y: 0, deg: 0 };
  private displayedStep?: Step;
  private displayedPhase?: Runner['phase'];
  private displayedProgress = 0;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private pendingBefore?: string;
  private downloaded = false;
  private cancelled = false;
  private calibrationMapBackup?: { map: DndMap; mapIndex: number; resume?: DrawDrive['resume'] };
  status = '';

  constructor(game: Game) {
    this.game = game;
  }

  /** Install a disposable calibration route without touching any of the five saved maps. */
  prepareCalibrationRoute(kind: 'distance' | 'angle'): void {
    if (this.running) this.stopRun();
    this.calibrationMapBackup ??= { map: structuredClone(this.map), mapIndex: this.mapIndex, resume: this.resume };
    this.map = emptyMap();
    this.resume = undefined;
    if (kind === 'distance') {
      appendPoint(this.map, this.map.nodes[0].x + 100, this.map.nodes[0].y);
    } else {
      const { x, y } = this.map.nodes[0];
      appendPoint(this.map, x + 30, y);
      appendPoint(this.map, x + 30, y - 30);
    }
    this.placeTruck();
  }

  restoreCalibrationRoute(): void {
    const saved = this.calibrationMapBackup;
    if (!saved) return;
    this.map = saved.map;
    this.mapIndex = saved.mapIndex;
    this.resume = saved.resume;
    this.calibrationMapBackup = undefined;
    this.placeTruck();
  }

  async load(): Promise<void> {
    const a = this.game.assets;
    const ev = await a.config(join(BASE, 'cfg/dndevent.cfg'));
    const img = (s: string) => a.image(join(BASE, ev.str(s, 'filename')), KEY_MAGENTA);
    [this.evArt, this.ev16, this.truck, this.point] = await Promise.all(['PaletteSprite', 'DndAreaSprite', 'StartSprite', 'PointSprite'].map(img));
    this.animMs = ev.num('AnimFrameDelay', 'millisec', 80);
    this.delayMs = ev.num('DelayFrameDelay', 'millisec', 1000);
    this.anims = EVENTS.map((n) => ({
      bank: ev.num(n, 'bank'),
      frames: ev.num(n, 'frames', 1),
      stat: ev.num(n, 'staticframe'),
      first: ev.num(n, 'firstframe'),
      delay: ev.num(n, 'delayframe', -1),
    }));
    this.area = await a.config(join(BASE, 'cfg/dndarea.cfg'));
    this.mapNums = await a.image(join(BASE, this.area.str('MapNumber', 'filename', 'gfx\\1-5.bmp')), KEY_MAGENTA);
    this.sounds = await a.config(join(BASE, 'cfg/sounds.cfg'));

    const gfx = await a.config(join(BASE, 'cfg/dndgfx.cfg'));
    this.envIcons = await a.image(join(BASE, gfx.str('envobj', 'filename')), KEY_MAGENTA);
    this.env = await Promise.all(
      ENV_OBJECTS.map(async (name) => {
        const images: ImageBitmap[] = [];
        let def = 0;
        // FUN_00430050: rotations _0, _90, _180, _270 until one is missing; `default` marks the default.
        for (let r = 0; r < 360; r += 90) {
          const sec = `${name}_${r}`;
          const f = gfx.str(sec, 'filename');
          if (!f) break;
          if (gfx.get(sec, 'default') !== undefined) def = images.length;
          images.push(await a.image(join(BASE, f), KEY_MAGENTA));
        }
        return { images, def };
      }),
    );

    this.evFirst = Math.max(0, Math.min(11, Flags.getOr('Area15.EventPaletteFirstVisible', 0)));
    const ef = Flags.getOr('Area15.EnvPaletteFirstVisible', 0);
    this.envFirst = ef % 10 === 0 && ef >= 0 && ef <= 40 ? ef : 0;
    this.mapIndex = Math.max(0, Math.min(4, Flags.getOr('Area15.MapNumber', 0)));
    this.tool = Flags.getOr('Area15.Tool', 0) as Tool;
    this.map = loadMap(this.mapIndex);
    this.placeTruck();
  }

  save(): void {
    if (!this.calibrationMapBackup) saveMap(this.mapIndex, this.map);
    Flags.set('Area15.MapNumber', this.mapIndex === TUTORIAL_MAP ? this.savedMap : this.mapIndex);
    Flags.set('Area15.EventPaletteFirstVisible', this.evFirst);
    Flags.set('Area15.EnvPaletteFirstVisible', this.envFirst);
    Flags.set('Area15.Tool', this.tool);
  }

  cue(n: number): void {
    if (n < 0 || n >= CUES.length) return;
    const f = this.sounds.str(CUES[n], 'filename');
    if (f) this.game.sound.play(join(BASE, f));
  }

  // ---------- palettes ----------

  /** Type of the event icon at (col, row). */
  eventAt(col: number, row: number): number {
    return ((this.evFirst + row) % 12) + 12 * col;
  }

  envAt(col: number, row: number): number {
    return this.envFirst + col * 5 + row;
  }

  private cell(xs: number[], x: number, y: number): [number, number] | null {
    for (let c = 0; c < 2; c++)
      for (let r = 0; r < 5; r++) if (x >= xs[c] && x < xs[c] + ICON && y >= ROW_Y(r) && y < ROW_Y(r) + ICON) return [c, r];
    return null;
  }

  /** Buttons 1-4: scroll the palettes. */
  scroll(id: number): void {
    if (id === 2) this.evFirst = (this.evFirst + 1) % 12;
    if (id === 1) this.evFirst = (this.evFirst + 11) % 12;
    if (id === 4) this.envFirst = this.envFirst + 10 > 40 ? 0 : this.envFirst + 10;
    if (id === 3) this.envFirst = this.envFirst - 10 < 0 ? 40 : this.envFirst - 10;
    this.game.sound.play(join(BASE, 'wav/palette.wav'));
  }

  // ---------- maps ----------

  /** FUN_00429d70: MapDecrease / MapIncrease, maps 1-5. */
  changeMap(step: number): void {
    if (this.running) return;
    this.save();
    this.resume = undefined;
    this.mapIndex = (this.mapIndex + step + 5) % 5;
    this.map = loadMap(this.mapIndex);
    this.placeTruck();
    this.save();
  }

  /** FUN_0042a1c0: the tutorial draws on a cleared scratch map, then the player's map comes back. */
  tutorialMap(on: boolean): void {
    this.resume = undefined;
    if (on) {
      this.save();
      this.savedMap = this.mapIndex;
      this.mapIndex = TUTORIAL_MAP;
      this.map = emptyMap();
      this.evFirst = 0;
      this.envFirst = 0;
    } else {
      this.mapIndex = this.savedMap;
      this.map = loadMap(this.mapIndex);
    }
    this.placeTruck();
  }

  /** MapClear pressed (cue 0x36) / held / released. */
  clearPress(): void {
    if (this.running) return;
    if (modernFeatures && !this.pendingBefore) this.pendingBefore = JSON.stringify(this.map);
    this.cue(54);
    this.clearHeld = 1;
  }

  clearRelease(): void {
    this.clearHeld = 0;
  }

  private placeTruck() {
    const n = this.map.nodes;
    const s = n[0];
    this.truckPos = { x: s.x, y: s.y, deg: n.length > 1 ? heading(s, n[1]) : 270 };
  }

  // ---------- input ----------

  /** Cursor kind for FUN_00429f80 / palettes: 5 dragging an object, 9 a node, 8 over a node, 4 over something to drag. */
  cursor(): number {
    if (this.drag) return this.drag.kind === 'node' ? 9 : 5;
    const { x, y } = this.mouse;
    if (this.running) return 0;
    if (inArea(x, y) && nodeAt(this.map, x, y) >= 0) return 8;
    if (this.cell(EV_X, x, y) || this.cell(ENV_X, x, y) || (inArea(x, y) && this.envObjectAt(x, y) >= 0)) return 4;
    return 0;
  }

  private envObjectAt(x: number, y: number): number {
    for (let i = this.map.objects.length - 1; i >= 0; i--) {
      const o = this.map.objects[i];
      const im = this.env[o.obj]?.images[o.rot];
      if (im && Math.abs(x - o.x) <= im.width / 2 && Math.abs(y - o.y) <= im.height / 2) return i;
    }
    return -1;
  }

  /** Centre an env object so the whole picture stays on the map (FUN_0042f350 with the map as bounds). */
  private clampObj(o: EnvObject) {
    const im = this.env[o.obj]?.images[o.rot];
    const hw = im ? im.width / 2 : 0, hh = im ? im.height / 2 : 0;
    o.x = Math.round(Math.max(AREA.x0 + hw, Math.min(AREA.x1 - hw, o.x)));
    o.y = Math.round(Math.max(AREA.y0 + hh, Math.min(AREA.y1 - hh, o.y)));
  }

  /** Returns true when the press was used. */
  mouseDown(x: number, y: number, button = 0): boolean {
    this.mouse = { x, y };
    if (this.running) return false;
    if (modernFeatures) this.pendingBefore = JSON.stringify(this.map);
    if (button === 2) {
      if (!inArea(x, y)) return false;
      const i = nodeAt(this.map, x, y);
      if (i > 0) rightClickNode(this.map, i);
      else {
        const o = this.envObjectAt(x, y);
        if (o < 0) return false;
        this.map.objects.splice(o, 1);
      }
      this.edited();
      return true;
    }
    const ev = this.cell(EV_X, x, y);
    if (ev) {
      this.drag = { kind: 'event', type: this.eventAt(ev[0], ev[1]), x, y };
      return true;
    }
    const en = this.cell(ENV_X, x, y);
    if (en) {
      const obj = this.envAt(en[0], en[1]);
      if (!this.env[obj]?.images.length) return true;
      this.drag = { kind: 'newEnv', obj: { obj, rot: this.env[obj].def, x, y } };
      return true;
    }
    if (!inArea(x, y)) return false;
    const i = nodeAt(this.map, x, y);
    if (i >= 0) {
      const n = this.map.nodes[i];
      this.drag = { kind: 'node', index: i, from: { x: n.x, y: n.y } };
      return true;
    }
    const o = this.envObjectAt(x, y);
    if (o >= 0) {
      const obj = this.map.objects[o];
      // Picked up objects go on top.
      this.map.objects.splice(o, 1);
      this.map.objects.push(obj);
      this.drag = { kind: 'env', obj, from: { x: obj.x, y: obj.y }, moved: false, dx: obj.x - x, dy: obj.y - y };
      return true;
    }
    if (appendPoint(this.map, x, y)) {
      this.edited();
      this.placeTruck();
    }
    return true;
  }

  mouseMove(x: number, y: number): void {
    this.mouse = { x, y };
    const d = this.drag;
    if (!d) return;
    if (d.kind === 'event') Object.assign(d, { x, y });
    else if (d.kind === 'newEnv') Object.assign(d.obj, { x, y });
    else if (d.kind === 'env') {
      d.obj.x = x + d.dx;
      d.obj.y = y + d.dy;
      this.clampObj(d.obj);
      if (Math.abs(d.obj.x - d.from.x) + Math.abs(d.obj.y - d.from.y) > 2) d.moved = true;
    } else {
      const n = this.map.nodes[d.index];
      [n.x, n.y] = clampToArea(x, y);
      if (d.index <= 1) this.placeTruck();
    }
  }

  mouseUp(x: number, y: number): void {
    this.mouseMove(x, y);
    const d = this.drag;
    this.drag = undefined;
    if (!d) return;
    if (d.kind === 'event') {
      if (inArea(x, y) && dropEvent(this.map, d.type, x, y)) this.edited();
    } else if (d.kind === 'newEnv') {
      // FUN_0042a330: kept only when let go over the map.
      if (inArea(x, y)) {
        this.clampObj(d.obj);
        this.map.objects.push(d.obj);
        this.edited();
      }
    } else if (d.kind === 'env') {
      if (!d.moved) {
        // FUN_0042fc90: a click turns it to its next rotation.
        const art = this.env[d.obj.obj];
        d.obj.rot = (d.obj.rot + 1) % art.images.length;
        this.clampObj(d.obj);
      }
      this.edited();
    } else {
      releaseNode(this.map, d.index, d.from);
      this.placeTruck();
      this.edited();
    }
  }

  /** Any change to the map sends a stopped run back to the start (+0x240 = 0, +0x48 = 0). */
  private edited() {
    if (modernFeatures && this.pendingBefore && this.pendingBefore !== JSON.stringify(this.map)) {
      this.undoStack.push(this.pendingBefore);
      if (this.undoStack.length > 50) this.undoStack.shift();
      this.redoStack = [];
    }
    this.pendingBefore = undefined;
    saveMap(this.mapIndex, this.map);
    this.resume = undefined;
    if (!this.running) this.placeTruck();
  }

  private restore(raw: string) {
    this.map = JSON.parse(raw) as DndMap;
    saveMap(this.mapIndex, this.map);
    this.resume = undefined;
    this.placeTruck();
  }

  undo(): void {
    if (!modernFeatures || this.running) return;
    const raw = this.undoStack.pop();
    if (!raw) return;
    this.redoStack.push(JSON.stringify(this.map));
    this.restore(raw);
  }

  redo(): void {
    if (!modernFeatures || this.running) return;
    const raw = this.redoStack.pop();
    if (!raw) return;
    this.undoStack.push(JSON.stringify(this.map));
    this.restore(raw);
  }

  keyDown(e: KeyboardEvent): boolean {
    if (!modernFeatures || this.running || !e.ctrlKey) return false;
    if (e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) this.redo(); else this.undo();
      return true;
    }
    if (e.key.toLowerCase() === 'y') {
      e.preventDefault();
      this.redo();
      return true;
    }
    return false;
  }

  // ---------- run ----------

  get ready(): boolean {
    return this.map.nodes.length > 1;
  }

  /** Tool the poller last read (DAT_004c7124); with no brick, the simulated one. */
  setTool(t: Tool): void {
    this.tool = t;
    if (this.runner) this.runner.tool = t;
  }

  /**
   * Start (FUN_0042a5c0): put the interpreter on the brick if needed, run the start states
   * 0x21-0x27, and walk the route from the start or from where the last run was stopped.
   */
  async start(): Promise<void> {
    if (this.running || !this.ready) return;
    this.cancelled = false;
    this.running = true;
    this.status = '';
    const modernPixel = modernFeatures ? Flags.getOr('OpenMaster.Calibration.PixelToTacho', 0) : 0;
    const modernAngle = modernFeatures ? Flags.getOr('OpenMaster.Calibration.AngleToTacho', 0) : 0;
    const modernTurn = modernFeatures ? Flags.getOr('OpenMaster.Calibration.TachoTurn', 0) : 0;
    const pixel = modernPixel > 0 ? modernPixel : this.area.num('PixelToTacho', 'const', 595);
    const angle = modernAngle > 0 ? modernAngle : this.area.num('AngleToTacho', 'const', 55);
    const turn = modernTurn > 0 ? modernTurn : Flags.get('Area15Nav.TachoTurn');
    const f = (this.f = factors(pixel, angle, turn || undefined));
    const lever = (modernFeatures ? Flags.getOr('OpenMaster.Calibration.Lever', Flags.getOr('Area15Nav.Lever', 0)) : Flags.getOr('Area15Nav.Lever', 0)) === 1 ? -7 : 7;
    const brick = this.game.brick;
    const live = brick.state !== 'disconnected';
    const lost = () => this.game.sound.play(join(BASE, this.sounds.str('lostcontact', 'filename')));
    if (live) {
      this.game.setCursor(0x10);
      const unlocked = brick.state === 'unlocked' || (await brick.unlock());
      if (this.cancelled) { this.running = false; return; }
      const downloaded = unlocked && (this.downloaded || (await this.sendAll(downloadPlan(lever))));
      if (this.cancelled) { this.running = false; return; }
      const ok = downloaded && (await this.sendAll(startCommands(SPEED_POWER[3])));
      if (this.cancelled) {
        this.running = false;
        return;
      }
      this.downloaded = ok;
      // The run checks tools against the sensor reading (DAT_004c7124).
      const r = ok ? await brick.send(pollTool()) : null;
      if (r) this.tool = (r[1] | (r[2] << 8)) as Tool;
      if (!ok) {
        this.status = brick.lastError || 'Draw’n’Drive could not initialize the brick; check the connection log';
        lost();
        this.running = false;
        return;
      }
    }
    const runner = new Runner({
      cue: (n) => this.cue(n),
      brick: live ? (c) => brick.send(c) : undefined,
      now: () => performance.now(),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      engine: (s) => this.onEngine?.(s),
    });
    runner.power = SPEED_POWER[3];
    runner.tool = this.tool;
    this.runner = runner;
    let resume = this.resume;
    this.resume = undefined;
    // Picking up in the middle of a line says TruckContinue.
    if (resume?.midLeg) this.cue(CUE.TruckContinue);
    let lap = resume?.lap ?? 0;
    for (;;) {
      this.runLap = lap;
      const ok = await runner.run(plan(this.map, f, lap, resume));
      resume = undefined;
      if (!ok || !this.map.loop) break;
      lap++;
    }
    this.tool = runner.tool;
    if (runner.error === 'lost contact') lost();
    this.status = runner.error;
    const stoppedByUser = runner.stopped && !runner.error;
    if (!stoppedByUser) this.finish(runner);
  }

  /**
   * The run ended by itself. At the route's end the truck goes back to the start (+0x240 = 0); after
   * a wrong tool or lost contact (FUN_0042a7e0 with the node kept) the next Start retries that node.
   */
  private finish(r: Runner) {
    this.runner = undefined;
    this.running = false;
    this.resume = undefined;
    const at = r.step?.at;
    if (r.error && at !== undefined) this.resume = { node: at, midLeg: false, done: 0, lap: this.runLap };
    else this.placeTruck();
    this.save();
  }

  /**
   * FUN_0042a7e0: Start pressed again, or Space. TruckPause unless the truck is still on the start;
   * the brick stops (states 0x29-0x2f) and the next Start carries on from this node.
   */
  async stopRun(): Promise<void> {
    const r = this.runner;
    if (!r) {
      if (!this.running) return;
      this.cancelled = true;
      this.running = false;
      if (this.game.brick.state !== 'disconnected') {
        await this.game.brick.send(Cmds.stopAllTasks());
        await this.game.brick.send(Cmds.off('012'));
      }
      return;
    }
    this.runner = undefined;
    this.running = false;
    const s = r.step;
    const atStart = !s || (s.at === 0 && s.op === 'move' && r.counts === 0);
    if (!atStart) this.cue(CUE.TruckPause);
    const counts = await r.halt();
    if (s && s.at !== undefined) {
      const midLeg = s.op === 'move' && s.leg && r.legStarted;
      // +0x44: counts already done on this line, including any earlier stop on it.
      let done = 0;
      if (midLeg && s.op === 'move') {
        const a = this.map.nodes[s.node], b = this.map.nodes[s.to];
        done = Math.round(Math.hypot(b.x - a.x, b.y - a.y) * this.f.pix) - s.drive + counts;
      }
      this.resume = { node: s.at, midLeg, done, lap: this.runLap };
    }
    this.save();
  }

  private async sendAll(cmds: ReturnType<typeof Cmds.alive>[]): Promise<boolean> {
    for (const c of cmds) {
      if (this.cancelled) return false;
      if ((await this.game.brick.send(c)) === null && (await this.game.brick.send(c)) === null) return false;
    }
    return true;
  }

  /** Where the truck icon is during a run (the runner's progress through the current line). */
  private updateTruck(dt: number) {
    const r = this.runner;
    const s: Step | undefined = r?.step;
    if (!r || !s || s.op !== 'move' || !s.leg) return;
    const a = this.map.nodes[s.node], b = this.map.nodes[s.to];
    if (!a || !b) return;
    if (!modernFeatures) {
      // Legacy mode renders the original sampled position directly.
      this.displayedStep = s;
      this.displayedPhase = r.phase;
      this.displayedProgress = r.progress;
    } else if (this.displayedStep !== s || this.displayedPhase !== r.phase) {
      this.displayedStep = s;
      this.displayedPhase = r.phase;
      this.displayedProgress = 0;
    }
    // Serial polls arrive a few times a second; animate toward each sample at
    // frame rate and never move backward within the same phase of a leg.
    if (modernFeatures) {
      // Modern mode interpolates asynchronous serial samples at frame rate.
      this.displayedProgress += Math.max(0, r.progress - this.displayedProgress) * (1 - Math.exp(-12 * dt));
    }
    const progress = this.displayedProgress;
    const h = heading(a, b);
    const full = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const t = (full - s.px + s.px * progress) / full;
    if (r.phase === 'turn') this.truckPos = { x: a.x, y: a.y, deg: h - s.deg * (1 - progress) };
    else if (r.phase === 'drive') this.truckPos = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, deg: h };
  }

  update(dt: number): void {
    this.hoverT += dt * 1000;
    if (this.clearHeld) {
      this.clearHeld += dt * 1000;
      if (this.clearHeld > CLEAR_MS) {
        this.clearHeld = 0;
        this.map = emptyMap();
        this.placeTruck();
        this.edited();
      }
    }
    if (this.running) this.updateTruck(dt);
  }

  // ---------- drawing ----------

  /** Palette frame of an event icon: the static frame, or its animation while the pointer is over it. */
  private evFrame(type: number, animate: boolean): number {
    const a = this.anims[type];
    if (!animate || a.frames <= 1) return a.bank + a.stat;
    const run = a.frames - a.first;
    const cycle = run * this.animMs + (a.delay >= 0 ? this.delayMs : 0);
    const t = this.hoverT % cycle;
    const f = Math.min(a.frames - 1, a.first + Math.floor(t / this.animMs));
    return a.bank + f;
  }

  private drawEvIcon(g: CanvasRenderingContext2D, type: number, x: number, y: number, animate: boolean) {
    g.drawImage(this.evArt, 0, this.evFrame(type, animate) * ICON, ICON, ICON, x, y, ICON, ICON);
  }

  draw(g: CanvasRenderingContext2D, showMapNumber = true): void {
    const { x: mx, y: my } = this.mouse;
    // Palettes.
    const hov = this.drag ? null : this.cell(EV_X, mx, my);
    const key = hov ? `${hov}` : '';
    if (key !== this.hoverKey) {
      this.hoverKey = key;
      this.hoverT = 0;
    }
    for (let c = 0; c < 2; c++)
      for (let r = 0; r < 5; r++) {
        this.drawEvIcon(g, this.eventAt(c, r), EV_X[c], ROW_Y(r), !!hov && hov[0] === c && hov[1] === r);
        g.drawImage(this.envIcons, 0, this.envAt(c, r) * ICON, ICON, ICON, ENV_X[c], ROW_Y(r), ICON, ICON);
      }

    // Map: objects, route, nodes, truck; clipped to the map area.
    g.save();
    g.beginPath();
    g.rect(AREA.x0, AREA.y0, AREA.x1 - AREA.x0, AREA.y1 - AREA.y0);
    g.clip();
    for (const o of this.map.objects) {
      const im = this.env[o.obj]?.images[o.rot];
      if (im) g.drawImage(im, Math.round(o.x - im.width / 2), Math.round(o.y - im.height / 2));
    }
    g.strokeStyle = '#fff';
    g.lineWidth = 2;
    g.beginPath();
    for (const [a, b] of segments(this.map)) {
      const p = this.map.nodes[a], q = this.map.nodes[b];
      g.moveTo(p.x, p.y);
      g.lineTo(q.x, q.y);
    }
    g.stroke();
    this.map.nodes.forEach((n, i) => {
      if (n.type < 24) g.drawImage(this.ev16, 0, MAP_FRAME[n.type] * 16, 16, 16, n.x - 8, n.y - 8, 16, 16);
      else if (i > 0 && n.type === POINT) g.drawImage(this.point, 0, 0, 6, 6, n.x - 3, n.y - 3, 6, 6);
      else if (n.type === START) g.drawImage(this.point, 6, 0, 6, 6, n.x - 3, n.y - 3, 6, 6);
    });
    // truckico.bmp points up (startangle 270); FUN_00432e40 rotates it to the heading.
    const t = this.truckPos;
    g.translate(t.x, t.y);
    g.rotate(((t.deg - 270) * Math.PI) / 180);
    g.drawImage(this.truck, -16, -16);
    g.restore();

    // Map number (1-5.bmp: 1..5, blank, "?").
    if (showMapNumber) {
      const f = this.mapIndex === TUTORIAL_MAP ? 6 : this.mapIndex;
      g.drawImage(this.mapNums, f * 44, 0, 44, 24, 298, 396, 44, 24);
    }

    // What's being dragged.
    const d = this.drag;
    if (d?.kind === 'event') this.drawEvIcon(g, d.type, d.x - ICON / 2, d.y - ICON / 2, false);
    else if (d?.kind === 'newEnv') {
      const im = this.env[d.obj.obj].images[d.obj.rot];
      g.drawImage(im, Math.round(d.obj.x - im.width / 2), Math.round(d.obj.y - im.height / 2));
    }
  }
}
