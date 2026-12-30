// Area 15 cockpit (scene 6): Manual Control and Draw'n'Drive. Ported from Cybermas.exe:
//  init FUN_00426520 (configs, palettes, map, counters), frame FUN_00425340, buttons FUN_004236b0
//  (state 2 pressed, 1 held, 3 released), manual drive FUN_00433ac0, Draw'n'Drive src/area15/.
// Data: area15/cfg/{main,movies,button,meter,sounds,pbpoll,dnd*}.cfg.
//
// Manual drive: the arrow keys (or the pad on manumain.bmp) set targets of +-7 for drive and turn;
// every 131 ms each value steps one towards its target. Motor A = turn - drive, B = -(drive + turn),
// clamped to +-7, so forward is both at 7 and a turn alone spins on the spot. Ctrl / Alt run the
// tool motor. A joystick (src/engine/joystick.ts) sets turn (X) and drive (Y) directly, and its
// buttons 0 / 1 work like Ctrl / Alt. The odometers count (|A| + |B|) x ms, one unit per 25000.
//
// Build (button 7) sets AssemblyLine to the current screen and BuildTruck, and goes to the
// assembly hall (scene 8); coming back, the cockpit opens on the screen it left.
// Help (button 6) plays the screen's tutorial: ar0303.wav with a15_mtut.bin on Manual Control,
// ar0304.wav with a15_dtut.bin on Draw'n'Drive, where the recorded pointer really drags things
// (on the scratch map "?", the player's map comes back afterwards).

import { Game, Scene } from '../engine/game';
import { join } from '../engine/assets';
import { Movie } from '../engine/media';
import { Button, HitMask, Meter } from '../engine/widgets';
import { Config } from '../formats/ini';
import { Cmds } from '../brick/protocol';
import { Flags } from '../engine/flags';
import { TrackPoint, parseTrack } from '../engine/mousetrack';
import { DrawDrive } from '../area15/drawdrive';
import { BrickPoller, TOOL_CONNECTED, TOOL_DISCONNECTED } from '../area15/poller';
import type { Tool } from '../area15/dnd';
import { Joystick } from '../engine/joystick';

const BASE = 'area15';
type Mode = 'opening' | 'manual' | 'auto' | 'switching' | 'closing';

// Which buttons each screen shows (ids from button.cfg). 10 MapClear and 13 TachoReset are mask-only.
const AUTO_BUTTONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
const MANUAL_BUTTONS = [5, 6, 7, 11, 13];

// D-pad on manumain.bmp (centre and arm reach measured from the bitmap).
const PAD = { cx: 320, cy: 220, inner: 28, outer: 140 };
/** FUN_00433ac0: drive and turn step one towards their targets this often. */
const RAMP_MS = 0x83;

export class Area15 implements Scene {
  private game!: Game;
  private bg: Record<string, ImageBitmap> = {};
  private buttons: Button[] = [];
  private meters = new Map<string, Meter>();
  private mask!: HitMask;
  private sounds!: Config;
  private digits!: ImageBitmap;
  private panels: { name: string; rect: number[]; fwd: string; back: string }[] = [];
  private movies: Movie[] = [];
  private mode: Mode = 'opening';
  /** Screen to open on: AssemblyLine as Build left it (1 manual, 2 Draw'n'Drive). */
  private startMode: 'manual' | 'auto' = 'manual';
  private pressed?: number;
  private dnd!: DrawDrive;
  private drive = { left: 0, right: 0 };
  private ramp = { drive: 0, turn: 0, t: 0 };
  private toolDir = 0;
  private keys = new Set<string>();
  /** FUN_00425e80's joystick: +-7, saturation 9000, dead zone 1500 (the wrapper's default). */
  private stick = new Joystick();
  private mouseDir: string | null = null;
  private poller!: BrickPoller;
  private pbpoll!: Config;
  /** FUN_004340a0: the tool motor runs for a while after a tool comes off (+0x290 = 0x898 ms). */
  private toolPulse = 0;
  private meterTarget = { mph: 0, rpm: 0 };
  private lastOdo = 0;
  /** Odometers: trip (DAT_004c6274, 0-999, shown XX.X) and total (DAT_004c6278, shown / 10). */
  private trip = 0;
  private total = 0;
  private odo = 0;
  private tutorial?: { points: TrackPoint[]; start: number; i: number; down: boolean; src?: AudioBufferSourceNode; length: number; replaying: boolean };
  private onExit: () => void;

  constructor(onExit: () => void) {
    this.onExit = onExit;
  }

  async enter(game: Game): Promise<void> {
    this.game = game;
    const a = game.assets;
    const main = await a.config(join(BASE, 'cfg/main.cfg'));
    for (const [key, sec] of [['entry', 'StartBitmap'], ['manual', 'ManualBitmap'], ['auto', 'DndBitmap']]) {
      this.bg[key] = await a.image(join(BASE, main.str(sec, 'filename')));
    }
    this.bg.fade = await a.image(join(BASE, 'gfx/manufade.bmp'));
    this.digits = await a.image(join(BASE, 'gfx/0-9.bmp'), null);

    const btn = await a.config(join(BASE, 'cfg/button.cfg'));
    this.mask = await HitMask.load(a, join(BASE, btn.str('ButtonSelectionMask', 'filename')));
    for (const s of btn.order) {
      if (btn.get(s, 'id') === undefined || !btn.str(s, 'filename')) continue;
      this.buttons.push(await Button.fromConfig(a, BASE, btn, s));
    }

    const meter = await a.config(join(BASE, 'cfg/meter.cfg'));
    for (const s of meter.order) this.meters.set(s.toLowerCase(), await Meter.fromConfig(a, BASE, meter, s));

    const mov = await a.config(join(BASE, 'cfg/movies.cfg'));
    for (const s of mov.order) {
      this.panels.push({
        name: s,
        rect: mov.rect(s, 'rect') ?? [0, 0, 0, 0], // l, w, t, h (see NOTE3 in movies.cfg)
        fwd: join(BASE, mov.str(s, 'filenameforward')),
        back: join(BASE, mov.str(s, 'filenamebackward')),
      });
    }
    this.sounds = await a.config(join(BASE, 'cfg/sounds.cfg'));
    this.dnd = new DrawDrive(game);
    await this.dnd.load();

    this.trip = Flags.get('Area15.Trip');
    this.total = Flags.get('Area15.Total');
    // FUN_00426520: AssemblyLine says which screen Build left from; it's cleared on the way in.
    this.startMode = Flags.get('AssemblyLine') === 2 ? 'auto' : 'manual';
    Flags.set('AssemblyLine', 0);

    this.pbpoll = await a.config(join(BASE, 'cfg/pbpoll.cfg'));
    this.poller = new BrickPoller(game);
    await this.poller.load();
    this.poller.onLost = () => this.game.sound.play(join(BASE, this.pbpoll.str('LostContact', 'filename')));
    this.poller.onLowBattery = () => this.lowBattery();
    this.poller.onTool = (t, old) => this.toolChanged(t, old);
    this.dnd.onEngine = (s) => this.poller.setEngine(s);

    void this.openCockpit();
  }

  private lowPlaying = false;

  private lowBattery() {
    if (this.lowPlaying) return;
    this.lowPlaying = true;
    this.game.sound.play(join(BASE, this.pbpoll.str('LowBattery', 'filename'))).then((s) => (s.onended = () => (this.lowPlaying = false)), () => (this.lowPlaying = false));
  }

  /**
   * FUN_00431dc0: the tool sensor changed. During a run the runner deals with it; otherwise the
   * cockpit says which tool came on or off, and after one comes off the tool motor runs 2.2 s.
   */
  private toolChanged(tool: number, old: number) {
    this.dnd.setTool(tool as Tool);
    if (this.dnd.running) return;
    if (tool) this.dnd.cue(TOOL_CONNECTED[tool] ?? -1);
    else if (old) {
      this.dnd.cue(TOOL_DISCONNECTED[old] ?? -1);
      this.toolPulse = 0x898;
    }
  }

  exit(): void {
    this.poller.stopAll();
    this.stopTutorial();
    this.dnd.stopRun();
    this.dnd.restoreCalibrationRoute();
    this.setDrive(0, 0);
    this.saveOdo();
  }

  private saveOdo() {
    Flags.set('Area15.Trip', this.trip);
    Flags.set('Area15.Total', this.total);
  }

  private voice(name: string) {
    const f = this.sounds.str(name, 'filename');
    if (f) this.game.sound.play(join(BASE, f));
  }

  private async playPanels(which: 'fwd' | 'back') {
    this.movies = this.panels.map((p) => {
      const [l, w, t, h] = p.rect;
      return new Movie(this.game.assets, p[which], l, t, w, h, { muted: true });
    });
    await Promise.all(this.movies.map((m) => m.play().then(() => m.finished())));
  }

  private async openCockpit() {
    this.mode = 'opening';
    this.game.sound.play(join(BASE, 'wav/palette.wav'));
    await this.playPanels('fwd').catch((e) => console.warn(e));
    this.movies = [];
    this.mode = this.startMode;
    this.voice(this.startMode);
  }

  private async toggleMode() {
    if (this.dnd.running) this.dnd.stopRun();
    const to = this.mode === 'manual' ? 'auto' : 'manual';
    this.mode = 'switching';
    this.setDrive(0, 0);
    await new Promise((r) => setTimeout(r, 250));
    this.mode = to;
    this.voice(to);
  }

  private async close() {
    this.mode = 'closing';
    this.dnd.stopRun();
    this.setDrive(0, 0);
    this.saveOdo();
    await this.playPanels('back').catch(() => {});
    this.onExit();
  }

  /** FUN_00425340, button 7: off to the assembly hall, coming back to this screen. */
  private build() {
    Flags.set('AssemblyLine', this.mode === 'auto' ? 2 : 1);
    Flags.set('BuildTruck', 1);
    this.close();
  }

  private visibleButtons(): Button[] {
    const ids = this.mode === 'auto' ? AUTO_BUTTONS : this.mode === 'manual' ? MANUAL_BUTTONS : [];
    return this.buttons.filter((b) => ids.includes(b.id));
  }

  /** Control id under the pointer: the mask gives the ids (the mask-only ones too). */
  private buttonAt(x: number, y: number): number {
    if (this.mode !== 'auto' && this.mode !== 'manual') return 0;
    const ids = this.mode === 'auto' ? AUTO_BUTTONS : MANUAL_BUTTONS;
    const id = this.mask.at(x, y);
    if (ids.includes(id)) return id;
    if (this.mode === 'manual') return this.visibleButtons().find((b) => x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h)?.id ?? 0;
    return 0;
  }

  private button(id: number) {
    return this.buttons.find((b) => b.id === id);
  }

  mouseDown(x: number, y: number, button = 0): void {
    if (this.game.externalBrickControl) return;
    if (this.tutorial && !this.tutorial.replaying) {
      this.stopTutorial();
      return;
    }
    this.press(x, y, button);
  }

  mouseUp(x: number, y: number, button = 0): void {
    if (this.game.externalBrickControl) return;
    if (this.tutorial && !this.tutorial.replaying) return;
    this.release(x, y, button);
  }

  mouseMove(x: number, y: number): void {
    if (this.game.externalBrickControl) return;
    if (this.tutorial && !this.tutorial.replaying) return;
    this.moveTo(x, y);
  }

  private press(x: number, y: number, button: number) {
    const id = button === 0 ? this.buttonAt(x, y) : 0;
    if (id) {
      this.pressed = id;
      const b = this.button(id);
      if (b) b.frame = 1;
      this.game.sound.play(join(BASE, 'wav/button.wav'));
      // Acted on when pressed (state 2): palette scrolling, MapClear, TachoReset.
      if (id >= 1 && id <= 4) this.dnd.scroll(id);
      if (id === 10) this.dnd.clearPress();
      if (id === 13) this.trip = 0;
      return;
    }
    if (this.mode === 'auto') {
      this.dnd.mouseDown(x, y, button);
      return;
    }
    if (this.mode === 'manual' && button === 0) {
      this.mouseDir = this.padDirection(x, y);
      this.updateTargets();
    }
  }

  private release(x: number, y: number, button: number) {
    if (this.pressed) {
      const id = this.pressed;
      const b = this.button(id);
      if (b) b.frame = 0;
      this.pressed = undefined;
      if (id === 10) this.dnd.clearRelease();
      if (this.buttonAt(x, y) === id) this.click(id);
      return;
    }
    if (this.mode === 'auto') this.dnd.mouseUp(x, y);
    if (this.mouseDir) {
      this.mouseDir = null;
      this.updateTargets();
    }
    void button;
  }

  private moveTo(x: number, y: number) {
    if (this.mode === 'auto') this.dnd.mouseMove(x, y);
    if (this.mouseDir) {
      this.mouseDir = this.padDirection(x, y);
      this.updateTargets();
    }
  }

  keyDown(e: KeyboardEvent): void {
    if (this.game.externalBrickControl) return;
    if (this.tutorial) {
      if (e.key === ' ' || e.key === 'Escape') this.stopTutorial();
      return;
    }
    if (this.mode === 'auto' && e.key === ' ' && this.dnd.running) {
      // FUN_00429530: Space stops a run.
      this.dnd.stopRun();
      return;
    }
    if (this.mode === 'auto' && this.dnd.keyDown(e)) return;
    if (this.mode !== 'manual') return;
    if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      this.keys.add(e.key);
      this.updateTargets();
    } else if (e.key === 'Control' || e.key === 'Alt') {
      e.preventDefault();
      this.setTool(e.key === 'Control' ? 2 : 1);
    }
  }

  keyUp(e: KeyboardEvent): void {
    if (this.game.externalBrickControl) return;
    this.keys.delete(e.key);
    if (e.key === 'Control' || e.key === 'Alt') this.setTool(0);
    this.updateTargets();
  }

  private padDirection(x: number, y: number): string | null {
    const dx = x - PAD.cx;
    const dy = y - PAD.cy;
    const d = Math.hypot(dx, dy);
    if (d < PAD.inner || d > PAD.outer) return null;
    if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'ArrowRight' : 'ArrowLeft';
    return dy > 0 ? 'ArrowDown' : 'ArrowUp';
  }

  /** Arrow up gives drive -7 (forward), down +7; left -7, right +7 turn. Letting go of a turn key stops the turn at once. */
  private targets() {
    const k = new Set(this.keys);
    if (this.mouseDir) k.add(this.mouseDir);
    const drive = k.has('ArrowUp') ? -7 : k.has('ArrowDown') ? 7 : 0;
    const turn = k.has('ArrowLeft') ? -7 : k.has('ArrowRight') ? 7 : 0;
    return { drive, turn };
  }

  private updateTargets() {
    if (this.targets().turn === 0) this.ramp.turn = 0;
  }

  private stepRamp(dt: number) {
    this.ramp.t += dt * 1000;
    if (this.ramp.t >= RAMP_MS) {
      this.ramp.t = 0;
      const t = this.targets();
      const step = (v: number, to: number) => (v < to ? v + 1 : v > to ? v - 1 : v);
      this.ramp.turn = step(this.ramp.turn, t.turn);
      this.ramp.drive = step(this.ramp.drive, t.drive);
    }
    // A joystick off centre (or just moved) replaces the ramped values: X turns, Y drives.
    const s = this.stick;
    let { turn, drive } = this.ramp;
    if (s.xChanged || s.yChanged || s.x !== 0 || s.y !== 0) {
      turn = s.x;
      drive = s.y;
    }
    const clamp = (v: number) => Math.max(-7, Math.min(7, v));
    this.setDrive(clamp(turn - drive), clamp(-(drive + turn)));
  }

  /** FUN_00433ac0: joystick button 0 runs the tool like Ctrl, button 1 like Alt; letting go stops it. */
  private stickTool() {
    const s = this.stick;
    if (s.pressed(0)) this.setTool(2);
    else if (s.pressed(1)) this.setTool(1);
    if (s.released(0) || s.released(1)) this.setTool(0);
  }

  private setDrive(left: number, right: number) {
    if (left === this.drive.left && right === this.drive.right) return;
    this.drive = { left, right };
    if (this.game.brick.state !== 'disconnected') {
      this.game.brick.send(left === 0 && right === 0 ? Cmds.float('01') : Cmds.drive(left, right));
    }
  }

  /** DAT_0049eefc: 2 with Ctrl, 1 with Alt, 0 off: the tool motor ("2"). */
  private setTool(dir: number) {
    if (dir === this.toolDir) return;
    this.toolDir = dir;
    if (this.game.brick.state === 'disconnected') return;
    const b = this.game.brick;
    if (dir === 0) b.send(Cmds.off('2'));
    else b.send(dir === 1 ? Cmds.fwd('2') : Cmds.rwd('2')).then(() => b.send(Cmds.on('2')));
  }

  private click(id: number) {
    switch (id) {
      case 5:
        this.toggleMode();
        break;
      case 6:
        this.startTutorial();
        break;
      case 7:
        this.build();
        break;
      case 8:
      case 9:
        this.dnd.changeMap(id === 8 ? -1 : 1);
        break;
      case 11:
        this.close();
        break;
      case 12:
        // FUN_00429530: Start runs the route; pressed again it stops it.
        if (this.dnd.running) this.dnd.stopRun();
        else {
          this.poller.setEngine(3);
          this.dnd.start();
        }
        break;
    }
  }

  // ---------- tutorials ----------

  private async startTutorial() {
    if (this.tutorial) return;
    const auto = this.mode === 'auto';
    if (auto) {
      this.dnd.stopRun();
      this.dnd.tutorialMap(true);
    }
    const [wav, mt] = auto ? ['wav/ar0304.wav', 'a15_dtut.bin'] : ['wav/ar0303.wav', 'a15_mtut.bin'];
    const a = this.game.assets;
    const [buf, points] = await Promise.all([a.sound(join(BASE, wav)).catch(() => null), a.bytes(join(BASE, mt)).then(parseTrack, () => [] as TrackPoint[])]);
    const t = { points, start: performance.now(), i: 0, down: false, length: (points[points.length - 1]?.ms ?? 0) + 500, src: undefined as AudioBufferSourceNode | undefined, replaying: false };
    if (buf) {
      const src = a.ctx.createBufferSource();
      src.buffer = buf;
      src.connect(a.out);
      src.start();
      t.src = src;
      t.length = buf.duration * 1000;
    }
    this.tutorial = t;
  }

  /** Each frame: replay every record whose time has passed through the normal input handlers. */
  private stepTutorial() {
    const t = this.tutorial!;
    const now = performance.now() - t.start;
    t.replaying = true;
    while (t.i < t.points.length && t.points[t.i].ms <= now) {
      const p = t.points[t.i++];
      this.game.cursorOverride = { x: p.x, y: p.y };
      this.moveTo(p.x, p.y);
      const down = (p.buttons & 1) !== 0;
      if (down !== t.down) {
        t.down = down;
        if (down) this.press(p.x, p.y, 0);
        else this.release(p.x, p.y, 0);
      }
    }
    t.replaying = false;
    if (now >= t.length) this.stopTutorial();
  }

  private stopTutorial() {
    const t = this.tutorial;
    if (!t) return;
    this.tutorial = undefined;
    t.src?.stop();
    this.game.cursorOverride = null;
    if (t.down) this.release(this.game.mouse.x, this.game.mouse.y, 0);
    if (this.dnd.mapIndex === 5) this.dnd.tutorialMap(false);
  }

  // ---------- frame ----------

  private count(units: number) {
    this.odo += units;
    while (this.odo > 25000) {
      this.odo -= 25000;
      this.trip = (this.trip + 1) % 1000;
      this.total = (this.total + 1) % 100000;
    }
  }

  update(dt: number): void {
    if (this.game.externalBrickControl) return;
    if (this.tutorial) this.stepTutorial();
    this.stick.poll();
    if (this.mode === 'manual') {
      if (!this.tutorial) this.stickTool();
      this.stepRamp(dt);
    }
    this.dnd.update(dt);

    const p = this.poller;
    p.update(dt * 1000);
    const contact = p.contact;
    const mt = this.meterTarget;
    if (this.mode === 'manual') {
      // FUN_00433ac0: meter 2 shows |A| + |B|; meter 1 and the odometer only while the brick answers.
      const level = Math.abs(this.drive.left) + Math.abs(this.drive.right);
      mt.rpm = level;
      mt.mph = contact ? level : 0;
      if (contact) this.count(level * dt * 1000);
      const moving = this.targets().drive !== 0 || this.targets().turn !== 0 || this.stick.x !== 0 || this.stick.y !== 0;
      if (moving && p.engineState !== 1) p.setEngine(1);
      else if (!moving && p.engineState === 1) p.setEngine(2);
      if (this.toolPulse > 0) {
        this.setTool(2);
        this.toolPulse -= dt * 1000;
        if (this.toolPulse <= 0 && this.toolDir === 2 && !this.keys.has('Control') && !this.stick.held(0)) this.setTool(0);
      }
    } else if (this.mode === 'auto') {
      // FUN_004293a0: power x 14 / 3 (14 at speed 3) while moving; meter 2 shows 9 while the tool works.
      const r = this.dnd.runner;
      if (!r) mt.mph = mt.rpm = 0;
      else if (r.activity === 1) mt.mph = mt.rpm = 14;
      else if (r.activity === 2) mt.rpm = 9;
      // One trip unit per 150 tacho counts.
      if (r) {
        if (r.odometer < this.lastOdo) this.lastOdo = 0;
        while (r.odometer - this.lastOdo >= 150) {
          this.lastOdo += 150;
          this.count(25001);
        }
      } else this.lastOdo = 0;
    }
    for (const name of ['mph', 'rpm'] as const) {
      const m = this.meters.get(name);
      if (!m) continue;
      m.value += (mt[name] - m.value) * Math.min(1, dt * 4);
    }
    // FUN_004322d0: battery, radar (1 without contact, 3 with) and the tool icons.
    const bat = this.meters.get('battery');
    if (bat) {
      bat.value = contact ? p.battery : 0;
      p.checkLow(bat.frame());
    }
    const radar = this.meters.get('radar');
    if (radar) radar.value = contact ? 3 : 1;
    for (const [name, id] of [['fork', 5], ['claw', 6], ['blade', 7]] as const) {
      const m = this.meters.get(name);
      if (m) m.value = contact && p.tool === id ? 1 : 0;
    }
    if (contact && p.battery) this.game.status = `battery ${p.battery} mV`;

    // Start lights up while a run is going.
    const start = this.button(12);
    if (start && this.pressed !== 12) start.frame = this.dnd.running ? 2 : 0;
    if (this.mode === 'auto' && !this.tutorial) {
      const k = this.buttonAt(this.game.mouse.x, this.game.mouse.y) ? 2 : this.dnd.cursor();
      this.game.setCursor(k || 1);
    }
    if (this.dnd.status) {
      this.game.status = this.dnd.status;
      this.dnd.status = '';
    }
  }

  /** FUN_004285a0: a counter in 0-9.bmp's 14x14 glyphs (bottom row: 0-9, then the decimal point). */
  private drawCounter(g: CanvasRenderingContext2D, x: number, y: number, chars: number[]) {
    chars.forEach((c, i) => g.drawImage(this.digits, c * 14, 14, 14, 14, x + i * 14, y, 14, 14));
  }

  draw(g: CanvasRenderingContext2D): void {
    const bg = this.mode === 'auto' ? this.bg.auto : this.mode === 'manual' ? this.bg.manual : this.mode === 'switching' ? this.bg.fade : this.bg.entry;
    g.drawImage(bg, 0, 0);
    for (const m of this.movies) m.draw(g);
    if (this.mode !== 'manual' && this.mode !== 'auto') return;
    if (this.mode === 'auto') this.dnd.draw(g);
    for (const b of this.visibleButtons()) b.draw(g);
    for (const m of this.meters.values()) m.draw(g);
    // Total (4 digits of total / 10) and trip (XX.X).
    const tot = Math.floor(this.total / 10);
    this.drawCounter(g, 0x45, 0x6a, [Math.floor(tot / 1000) % 10, Math.floor(tot / 100) % 10, Math.floor(tot / 10) % 10, tot % 10]);
    this.drawCounter(g, 0x203, 0x6a, [Math.floor(this.trip / 100), Math.floor(this.trip / 10) % 10, 10, this.trip % 10]);
  }
}
