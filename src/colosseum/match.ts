// One- and two-player matches (screens 3 and 4).
//   One player  FUN_00448270: Init FUN_00448390, Appear FUN_004488a0, Run FUN_00449450, buttons FUN_0044a890
//   Two player  FUN_0044de40: Init FUN_0044dfa0, Appear FUN_0044e680, Run FUN_0044efd0, buttons FUN_00450050
// Layout from Play\OnePlay.dat / TwoPlay.dat, masks Play\Screen.msk / TwoPlay.msk.
//
// One player: the brick runs the Crusher's route itself and the player hits its three targets
// (yellow left shoulder, black right shoulder, then the centre once both arms are open) before the
// level's time runs out. Ten levels in L0001.DAT; points per hit plus 10 per second left.
// Two player: one player drives the Crusher with the arrow keys or a joystick, the other has 120 s to hit it.
//
// Without a brick the match runs as practice: keys 1, 2, 3 (or clicking a target on the robot)
// stand in for hits on yellow, black and centre.

import { HitMask } from '../engine/widgets';
import { Cmds } from '../brick/protocol';
import type { Cmd } from '../brick/protocol';
import { APPEAR, Arena, DIR, SCREEN, SLIDE, Screen, Strip, Button, entryCount } from './arena';
import { Saved } from './data';
import type { Level } from './data';
import { afterGame } from './tables';
import * as robot from './robot';
import { Joystick } from '../engine/joystick';

type Triple = [number, number, number];

// FUN_0044d650: referee callouts for the seconds left.
const CALLOUT: Record<number, number> = { 60: 0x19, 30: 0x1a, 20: 0x1b, 11: 0x1c, 9: 0x1d, 8: 0x1e, 7: 0x1f, 6: 0x20, 5: 0x21, 4: 0x22, 3: 0x23, 2: 0x24, 1: 0x25 };
const rnd = (n: number) => Math.floor(Math.random() * n);

/**
 * The tutorial Appear (screen vtable slot 7): FUN_00448cb0 (one player, referee line 4) and FUN_0044e990
 * (two player, line 0x42). The parts of the screen come in at fixed points of the line (ms).
 */
const TUT1 = { slideLR: 10000, black: 0x2b52, yellow: 0x2dcb, flashEnd: 0x3044, bottom: 0x5446, time: 0x7f16, score: 0xa040, run: 1000, pause: 0xf3c, flag: 0x350 };
const TUT2 = { bars: 0x5d7e, time: 0x7f16, blink: 0xba0e };

interface Tutorial {
  step: number;
  at: number;
  bars: number[]; // left, right, bottom frame (-1 not shown yet)
  time: number; // time / score bar frames (-1 not shown yet)
  score: number;
  counters: boolean[];
  buttons: boolean[]; // pause, run, flag
  eyes: boolean; // may open
  flash: number; // 1P: 1 black shoulder, 2 yellow shoulder flashing; 2P: start of the blinking
  blank: boolean; // two player: the counters and the clock blink
}

// Match states (screen field +0x158 / +0x114), named after the original's numbers.
const S = {
  idle: 0,
  ready: 1,
  countdown: 2,
  levelIn: 3,
  running: 4,
  paused: 5,
  won: 6,
  nextLevel: 7,
  lost: 8,
  lostWait: 10,
  golden: 0xb,
  error: 0xe,
  errorWait: 0xf,
  download: 0x10,
  resumeIdle: 0x11,
} as const;

export class MatchScreen implements Screen {
  mask!: HitMask;
  private bg!: ImageBitmap;
  private loaded = false;
  private pause!: Button;
  private run!: Button;
  private flag!: Button;
  private bars: Strip[] = []; // left, right, bottom
  private scoreBar!: Strip;
  private timeBar!: Strip;
  private eyes: Strip[] = [];
  private hits!: Strip;
  private hitPos: [number, number][] = [];
  private shoulders: Strip[] = [];
  private levelIn?: Strip;
  private levelImg?: Strip;
  private levelImgs: ImageBitmap[] = [];

  private state: number = S.idle;
  private appear = 0; // bar frame while sliding in (Appear)
  private appearAt = 0;
  // Eyes (object +0x44, FUN_00440fa0): frame 0 shut .. 4 wide open.
  private eyeFrame = [0, 0];
  private eyeAt = 0;
  private blinkAt = 0;
  private blink = { on: false, both: true, closing: true };
  private pressed = 0;
  private next = 0;
  private now = 0;

  private levels: Level[] = [];
  private level = 1;
  private left: Triple = [0, 0, 0];
  private points: Triple = [0, 0, 0];
  private prev: Triple = [0, 0, 0];
  private time = 0;
  private timeTotal = 0;
  private tickAt = 0;
  private score = 0;
  private armsOpen = false;
  private shoulderShown = [false, false];
  private countdown = 0;
  private countAt = 0;
  private levelAnim = { phase: 0, frame: 0, at: 0, shown: 0 };
  private errorKind = 0;
  private afterError: number = S.idle;
  private afterDownload: number = S.idle;

  // brick link
  private polling = false;
  private pollAt = 0;
  private var0 = 0;
  private bumpAt = 0;
  private bumping = false;
  private failures = 0;
  private practice = false;
  private keys = { up: false, down: false, left: false, right: false };
  private driver = new robot.Driver();
  /**
   * The driver's joystick (FUN_00434430): +-7 with saturation 1500 and dead zone 9000, so only a
   * stick pushed nearly all the way reads, and then at +-7.
   */
  private tut?: Tutorial;
  private stick = new Joystick({ min: -7, max: 7, saturation: 1500, deadZone: 9000 });
  private driveAt = 0;
  private lastDrive: [number, number] = [0, 0];
  // Crusher taunts (FUN_0044a5c0)
  private tauntAt = 0;
  private hitCount = 0;
  private firstHit = -1;
  private hitAcc = 0;

  constructor(
    private a: Arena,
    readonly players: 1 | 2,
  ) {}

  private get two() {
    return this.players === 2;
  }

  async enter(): Promise<void> {
    const as = this.a.game.assets;
    if (!this.loaded) {
      const cfg = await as.config(`${DIR}/play/${this.two ? 'twoplay' : 'oneplay'}.dat`);
      this.bg = await as.image(`${DIR}/play/screen.bmp`, null);
      this.mask = await HitMask.load(as, `${DIR}/play/${this.two ? 'twoplay' : 'screen'}.msk`);
      const btn = async (id: number, s: string) => new Button(id, await Strip.load(as, cfg, s, false));
      this.pause = await btn(1, 'PauseButton');
      this.run = await btn(2, 'RunButton');
      this.flag = await btn(3, 'FlagButton');
      for (const s of ['LeftBar', 'RightBar', 'BottomBar']) this.bars.push(await Strip.load(as, cfg, s, true));
      this.scoreBar = await Strip.load(as, cfg, 'ScoreBar', true);
      this.timeBar = await Strip.load(as, cfg, 'TimeBar', true);
      for (const s of ['LeftEye', 'RightEye']) this.eyes.push(await Strip.load(as, cfg, s, false));
      this.hits = await Strip.load(as, cfg, 'HitCounters', false);
      this.hitPos = ['HitLeft', 'HitRight', 'HitBottom'].map((s) => [cfg.num(s, 'x'), cfg.num(s, 'y')]);
      for (const s of ['YellowShoulder', 'BlackShoulder']) this.shoulders.push(await Strip.load(as, cfg, s, false));
      if (!this.two) {
        // LevelImage gives the box; aLevelIn.bmp and aLnn.bmp are 6-frame vertical strips in it.
        this.levelIn = await Strip.load(as, cfg, 'LevelImage', true, `${DIR}/play/alevelin.bmp`);
        this.levelImg = this.levelIn;
      }
      this.loaded = true;
    }
    this.next = 0;
    this.pressed = 0;
    this.appear = 0;
    this.eyeFrame = [0, 0];
    this.blink.on = false;
    this.appearAt = performance.now();
    this.pause.latched = this.run.latched = false;
    this.shoulderShown = [false, false];
    this.levelAnim = { phase: 0, frame: 0, at: 0, shown: 0 };
    this.practice = this.a.game.brick.state === 'disconnected';
    this.a.plays++;

    if (this.two) {
      this.reset2P();
    } else {
      this.levels = this.a.choice?.data.levels ?? [];
      const saved = this.a.resume ? Saved.get() : null;
      this.level = saved ? Math.min(saved.level, this.levels.length) || 1 : 1;
      this.loadLevel();
      this.score = saved ? saved.score : 0;
      if (saved) {
        this.left = [...saved.left];
        this.time = saved.time;
        this.shoulderShown = [this.left[0] < 1, this.left[1] < 1];
      }
    }
    this.setState(this.a.resume && !this.two ? S.resumeIdle : S.idle);
    // The program goes down while the bars slide in (FUN_0044b030 called from Appear).
    this.ensureProgram();
    // FUN_00435db0: ONEPEntryCount / TWOPEntryCount below 3 -> the tutorial Appear.
    this.tut = undefined;
    if (entryCount(this.two ? 'TWOP' : 'ONEP') < 3) this.startTutorial();
  }

  /** A click on the referee while idle replays the tutorial (FUN_0044a890 / FUN_00450050: param_1[4] = 5). */
  refereeClick(): void {
    if (this.state === S.idle && !this.tut) this.startTutorial();
  }

  private startTutorial() {
    this.tut = {
      step: 0,
      at: performance.now(),
      bars: [-1, -1, -1],
      time: -1,
      score: -1,
      counters: [false, false, false],
      buttons: [false, false, false],
      eyes: false,
      flash: 0,
      blank: false,
    };
    this.eyeFrame = [0, 0];
    this.blink.on = false;
    this.pause.latched = this.run.latched = false;
    if (this.two) this.reset2P();
    this.a.referee.say(this.two ? 0x42 : 4, 0x14);
  }

  /** ms into referee line `n`, Infinity once it was cut or has ended, -1 while another line plays. */
  private into(n: number): number {
    const r = this.a.referee;
    if (r.line !== n) return -1;
    return r.done() ? Infinity : r.elapsed();
  }

  private updateTutorial(now: number) {
    const t = this.tut!;
    // The bars' strips step a frame every 60 ms.
    const tick = now - t.at >= 60;
    if (tick) t.at = now;
    if (this.two) this.tutorial2(t, now, tick);
    else this.tutorial1(t, tick);
  }

  /** FUN_00448cb0, one player. */
  private tutorial1(t: Tutorial, tick: boolean) {
    const ms = this.into(4);
    const appear = (b: number) => {
      t.buttons[b] = true;
      this.a.sfx(APPEAR[rnd(4)]);
    };
    switch (t.step) {
      case 0:
        t.eyes = true; // FUN_00441a90: the eyes open
        if (ms >= TUT1.slideLR) {
          t.bars[0] = t.bars[1] = 0;
          this.a.sfx(SLIDE[3]);
          t.step = 1;
        }
        break;
      case 1:
        if (tick) t.bars[0] = t.bars[1] = Math.min(8, t.bars[0] + 1);
        if (t.bars[0] >= 8) {
          t.counters[0] = t.counters[1] = true;
          t.step = 2;
        }
        break;
      case 2:
        if (ms >= TUT1.black) t.step = 3;
        break;
      case 3: // FUN_0044a720: the black shoulder flashes
        t.flash = 1;
        if (ms >= TUT1.yellow) t.step = 4;
        break;
      case 4: // FUN_0044a690: then the yellow one
        t.flash = 2;
        if (ms >= TUT1.flashEnd) {
          t.flash = 0;
          t.step = 5;
        }
        break;
      case 5:
        if (ms >= TUT1.bottom) {
          t.bars[2] = 0;
          this.a.sfx(SLIDE[3]);
          t.step = 6;
        }
        break;
      case 6:
        if (tick) t.bars[2] = Math.min(8, t.bars[2] + 1);
        if (t.bars[2] >= 8) {
          t.counters[2] = true;
          t.step = 7;
        }
        break;
      case 7:
        if (ms >= TUT1.time) {
          t.time = 0;
          this.a.sfx(SLIDE[2]);
          t.step = 8;
        }
        break;
      case 8:
        if (tick) t.time = Math.min(7, t.time + 1);
        if (t.time >= 7) t.step = 9;
        break;
      case 9:
        if (ms >= TUT1.score) {
          t.score = 0;
          this.a.sfx(SLIDE[2]);
          t.step = 10;
        }
        break;
      case 10:
        if (tick) t.score = Math.min(7, t.score + 1);
        if (t.score >= 7) t.step = 11;
        break;
      case 11:
        if (ms === Infinity) {
          this.a.referee.say(0x15, 0x14);
          t.step = 12;
        }
        break;
      case 12: // line 0x15: Run, then Pause
        if (this.into(0x15) >= TUT1.run) {
          appear(1);
          t.step = 13;
        }
        break;
      case 13:
        if (this.into(0x15) >= TUT1.pause) {
          appear(0);
          t.step = 14;
        }
        break;
      case 14:
        if (this.into(0x15) === Infinity) {
          this.a.referee.say(0x12, 0x14);
          t.step = 15;
        }
        break;
      case 15: // line 0x12: the Flag
        if (this.into(0x12) >= TUT1.flag) {
          appear(2);
          t.step = 16;
        }
        break;
      case 16:
        if (this.into(0x12) === Infinity) this.endTutorial();
        break;
    }
  }

  /** FUN_0044e990, two player. */
  private tutorial2(t: Tutorial, now: number, tick: boolean) {
    const ms = this.into(0x42);
    switch (t.step) {
      case 0:
        if (ms >= TUT2.bars) {
          t.bars = [0, 0, 0];
          this.a.sfx(SLIDE[4]);
          t.step = 1;
        }
        break;
      case 1:
        if (tick) t.bars = t.bars.map((f) => Math.min(8, f + 1));
        if (t.bars.every((f) => f >= 8)) {
          t.counters = [true, true, true];
          t.step = 2;
        }
        break;
      case 2:
        if (ms >= TUT2.time) {
          if (t.time < 0) {
            this.a.sfx(SLIDE[3]);
            t.time = 0;
          } else if (tick) t.time = Math.min(7, t.time + 1);
          if (t.time >= 7) t.step = 3;
        }
        break;
      case 3: // the eyes open
        t.eyes = true;
        if (this.eyeFrame[0] >= 4) t.step = 4;
        break;
      case 4:
        if (ms >= TUT2.blink) {
          t.step = 5;
          t.flash = now;
        }
        break;
      case 5: // 4 s of the counters and the clock blinking at 300 ms
        t.blank = Math.floor((now - t.flash) / 300) % 2 === 0;
        if (now - t.flash >= 4000) this.endTutorial();
        break;
    }
  }

  /** The last step: the buttons are in (2P: all three at once with an appear sound), back to idle. */
  private endTutorial() {
    if (this.two && this.tut && !this.tut.buttons.every(Boolean)) this.a.sfx(APPEAR[rnd(4)]);
    this.tut = undefined;
    this.appear = 8;
  }

  exit(): void {
    this.leave();
  }

  private setState(s: number) {
    this.state = s;
  }

  // ---------- level data ----------

  /** FUN_0044af00: time, targets and points for `level`. */
  private loadLevel() {
    const l = this.levels[this.level - 1];
    if (!l) return;
    this.time = this.timeTotal = l.time;
    this.left = [...l.targets];
    this.points = [...l.points];
    this.armsOpen = false;
    this.shoulderShown = [false, false];
  }

  /** FUN_00450890: two-player defaults. */
  private reset2P() {
    this.time = this.timeTotal = 120;
    this.left = [1, 1, 1];
    this.points = [0, 0, 0];
    this.armsOpen = false;
    this.shoulderShown = [false, false];
  }

  // ---------- brick ----------

  private async send(cmds: Cmd[]): Promise<boolean> {
    if (this.practice) return true;
    const brick = this.a.game.brick;
    for (const c of cmds) {
      const r = await brick.send(c, 1500);
      if (!r || (c.reply === 2 && r[1] !== 0)) {
        this.failures++;
        return false;
      }
    }
    this.failures = 0;
    return true;
  }

  private downloading?: Promise<boolean>;

  /** FUN_0044b030 / FUN_00450930: put the match program on the brick unless it's already there. */
  private ensureProgram(): Promise<boolean> {
    const kind = this.two ? '2P' : '1P';
    if (this.practice || this.a.downloaded === kind) return Promise.resolve(true);
    if (this.downloading) return this.downloading;
    const w = robot.wiring();
    const blocks = this.two ? robot.twoPlayerBlocks(w) : robot.onePlayerBlocks(w);
    this.downloading = (async () => {
      const brick = this.a.game.brick;
      const ok = (brick.state === 'unlocked' || (await brick.unlock())) && (await this.send([...robot.prepare(), ...robot.downloadPlan(blocks)]));
      this.a.downloaded = ok ? kind : null;
      this.downloading = undefined;
      return ok;
    })();
    return this.downloading;
  }

  private poll() {
    if (this.practice || this.polling) return;
    this.polling = true;
    this.a.game.brick.send(Cmds.poll(0, 0)).then((r) => {
      this.polling = false;
      if (r) {
        this.var0 = r[1] | (r[2] << 8);
        this.failures = 0;
      } else this.failures++;
    });
  }

  // ---------- input ----------

  live(id: number): boolean {
    if (this.tut && id >= 1 && id <= 3 && !this.tut.buttons[id === 1 ? 0 : id === 2 ? 1 : 2]) return false;
    if (id === 1) return this.state === S.running || this.state === S.paused;
    if (id === 2) return [S.idle, S.resumeIdle, S.paused].includes(this.state as never);
    if (id === 3) return true;
    if (this.practice && id >= 7 && id <= 9 && !this.two) return this.state === S.running;
    if (this.practice && this.two && id >= 4 && id <= 6) return this.state === S.running;
    return false;
  }

  mouseDown(id: number): void {
    this.pressed = id;
  }

  mouseUp(id: number): void {
    const p = this.pressed;
    this.pressed = 0;
    if (!id || id !== p || !this.live(id)) return;
    if (this.tut && id <= 3) this.endTutorial(); // a button that's in can be used before the narration ends
    if (id === 1) this.onPause();
    else if (id === 2) this.onRun();
    else if (id === 3) {
      this.a.sfx('punch00');
      this.leave();
      this.next = SCREEN.flag;
    } else if (this.practice && this.state === S.running) {
      // Practice hits: the robot's targets (1P mask 7/8/9) or the hit counters (2P mask 4/5/6).
      const t = this.two ? id - 4 : id - 7;
      if (t >= 0 && t <= 2) this.fakeHit(t);
    }
  }

  keyDown(e: KeyboardEvent): void {
    const k = e.key;
    if (k === 'ArrowUp') this.keys.up = true;
    else if (k === 'ArrowDown') this.keys.down = true;
    else if (k === 'ArrowLeft') this.keys.left = true;
    else if (k === 'ArrowRight') this.keys.right = true;
    else if (this.practice && this.state === S.running && '123'.includes(k)) this.fakeHit(Number(k) - 1);
    else if (k === ' ') this.a.referee.stop();
    else return;
    e.preventDefault();
  }

  keyUp(e: KeyboardEvent): void {
    const k = e.key;
    if (k === 'ArrowUp') this.keys.up = false;
    else if (k === 'ArrowDown') this.keys.down = false;
    else if (k === 'ArrowLeft') this.keys.left = false;
    else if (k === 'ArrowRight') this.keys.right = false;
  }

  private fakeHit(t: number) {
    const shift = [0, 4, 8][t];
    const n = ((this.var0 >> shift) & (t === 2 ? 0x3f : 0xf)) + 1;
    this.var0 = (this.var0 & ~((t === 2 ? 0x3f : 0xf) << shift)) | ((n & (t === 2 ? 0x3f : 0xf)) << shift);
  }

  /** Pause button (FUN_0044a890 id 1). */
  private onPause() {
    if (this.state === S.running) {
      this.a.referee.say(0x46, 100);
      this.send(robot.stopCmds());
      this.pause.latched = true;
      this.run.latched = false;
      this.setState(S.paused);
    } else if (this.state === S.paused) this.resume();
  }

  /** Run button (id 2): start a game, or carry on after Pause. */
  private onRun() {
    if (this.state === S.paused) return this.resume();
    if (this.state !== S.idle && this.state !== S.resumeIdle) return;
    this.pause.latched = false;
    this.run.latched = true;
    this.a.sfx('punch02');
    const first = this.a.plays < 2 && this.state === S.idle;
    this.afterDownload = first ? S.countdown : S.ready;
    if (!this.practice && this.a.downloaded !== (this.two ? '2P' : '1P')) {
      this.setState(S.download);
      return;
    }
    this.begin(this.afterDownload);
  }

  private begin(s: number) {
    if (s === S.countdown) {
      this.a.referee.say(0x14, 0x28);
      this.countdown = 0;
    }
    this.setState(s);
  }

  private async resume() {
    this.pause.latched = false;
    this.run.latched = true;
    this.a.referee.say(0x47, 100);
    this.a.referee.say(0x43, 100);
    const ok = await this.send(robot.resumeCmds(this.two));
    if (!ok) return this.fail(4);
    this.tickAt = this.now;
    this.setState(S.running);
  }

  /** Flag / Exit / Locker: the one-player game is kept for Resume (FUN_0044d190). */
  leave(): void {
    const midGame = [S.ready, S.countdown, S.levelIn, S.running, S.paused, S.won, S.nextLevel, S.error, S.errorWait, S.resumeIdle].includes(this.state as never);
    if (!this.two && midGame) {
      Saved.put({ player: '', game: this.a.choice?.file ?? 'l0001.dat', score: this.score, level: this.level, time: this.time, left: [...this.left] });
    }
    if (this.state === S.running || this.state === S.paused) this.send(robot.stopCmds());
    this.a.resume = false;
    this.pause.latched = this.run.latched = false;
    this.a.crowd.fade(false);
    this.setState(-1);
  }

  private fail(kind: number) {
    // FUN_0044d820 / FUN_0044d830: the referee says the robot can't be reached / its battery is low.
    this.errorKind = kind;
    this.afterError = kind === 4 ? S.paused : S.idle;
    this.setState(S.error);
  }

  // ---------- frame ----------

  update(now: number): number {
    this.now = now;
    this.updateAppear(now);
    switch (this.state) {
      case S.download:
        this.ensureProgram().then((ok) => {
          if (this.state !== S.download) return;
          if (ok) this.begin(this.afterDownload);
          else this.fail(0);
        });
        this.setState(-1); // waiting on the download
        break;
      case S.countdown:
        this.updateCountdown(now);
        break;
      case S.ready:
        this.updateReady();
        break;
      case S.levelIn:
        this.updateLevelIn(now);
        break;
      case S.running:
        this.updateRunning(now);
        break;
      case S.won:
        if (this.a.referee.done()) {
          this.send(robot.WIN_SOUNDS.map((n) => Cmds.sound(n)));
          this.a.crusher.say(rnd(6) + 0x1c, 0x19); // FUN_00436a50: the Crusher lost
          if (this.two) this.setState(S.nextLevel);
          else {
            this.score += this.time * 10;
            if (this.level >= this.levels.length) {
              this.a.referee.say(0xf, 0x50);
              this.setState(S.golden);
            } else this.setState(S.nextLevel);
          }
        }
        break;
      case S.nextLevel:
        if (this.a.crusher.done()) {
          if (this.two) {
            this.reset2P();
            this.run.latched = false;
            this.setState(S.idle);
          } else {
            this.level++;
            this.levelAnim.phase = 0;
            this.setState(S.ready);
          }
        }
        break;
      case S.lost:
        if (this.a.referee.done()) {
          this.send(robot.LOSE_SOUNDS.map((n) => Cmds.sound(n)));
          this.a.crusher.say(rnd(10) + 0xe, 0x19); // FUN_004369f0: the Crusher won
          this.setState(S.lostWait);
        }
        break;
      case S.lostWait:
        if (this.a.crusher.done()) {
          if (this.two) {
            this.reset2P();
            this.run.latched = false;
            this.setState(S.idle);
          } else {
            Saved.clear();
            this.setState(-1);
            afterGame(this.a, this.score).then((n) => (this.next = n));
          }
        }
        break;
      case S.golden:
        if (this.a.referee.done()) {
          Saved.clear();
          this.a.pending = { file: this.a.choice?.file ?? 'l0001.dat', score: this.score };
          this.setState(-1);
          this.next = SCREEN.golden;
        }
        break;
      case S.error:
        this.a.referee.say(this.errorKind === 2 ? 0x39 : 0x3a, 200);
        this.setState(S.errorWait);
        break;
      case S.errorWait:
        if (this.a.referee.done()) {
          this.pause.latched = this.afterError === S.paused;
          this.run.latched = false;
          this.setState(this.afterError);
        }
        break;
    }
    const n = this.next;
    this.next = 0;
    return n;
  }

  private updateAppear(now: number) {
    if (this.tut) {
      this.updateTutorial(now);
      if (this.tut?.eyes) this.updateEyes(now);
      return;
    }
    if (this.appear < 8) {
      if (now - this.appearAt >= 60) {
        this.appearAt = now;
        this.appear++;
      }
      return;
    }
    this.updateEyes(now);
  }

  /**
   * Eyes: they open once the bars are in (Appear, FUN_00441a90 until both reach frame 4) and stay open.
   * While idle or paused (FUN_00441ab0) every 5 s there's a 3-in-8 chance of a blink of both eyes or
   * a wink of the left one.
   */
  private updateEyes(now: number) {
    const speed = this.eyes[0]?.speed ?? 45;
    if (now - this.eyeAt < speed) return;
    this.eyeAt = now;
    const b = this.blink;
    if (!b.on) {
      for (let i = 0; i < 2; i++) this.eyeFrame[i] = Math.min(4, this.eyeFrame[i] + 1);
      const idle = this.state === S.idle || this.state === S.resumeIdle || this.state === S.paused;
      if (idle && this.eyeFrame[0] === 4 && now - this.blinkAt >= 5000) {
        this.blinkAt = now;
        if (rnd(8) > 4) Object.assign(b, { on: true, both: rnd(16) <= 8, closing: true });
      }
      return;
    }
    const eyes = b.both ? [0, 1] : [0];
    for (const i of eyes) this.eyeFrame[i] += b.closing ? -1 : 1;
    if (this.eyeFrame[0] <= 0) b.closing = false;
    else if (this.eyeFrame[0] >= 4) b.on = false;
  }

  /** FUN_0044a810: "5, 4, 3, 2, 1" after the referee's line 0x14. */
  private updateCountdown(now: number) {
    if (!this.a.referee.done()) return;
    if (this.countdown === 0) {
      this.countdown = 5;
      this.countAt = now;
      this.a.referee.say(CALLOUT[5], 0x32);
    } else if (now - this.countAt >= 1000) {
      this.countdown--;
      this.countAt = now;
      if (this.countdown === 0) this.setState(S.ready);
      else this.a.referee.say(CALLOUT[this.countdown], 0x32);
    }
  }

  /** State 1: the referee gets the players ready, then the level goes to the brick (FUN_0044b8c0). */
  private readyAsked = false;
  private updateReady() {
    if (this.two) {
      this.a.referee.say(rnd(3) + 0x16, 0x32); // FUN_0044d890
      this.startLevelIn();
      return;
    }
    if (!this.readyAsked) {
      this.readyAsked = true;
      this.a.referee.say(rnd(3) + 0x16, 0x32); // FUN_0044d840
      return;
    }
    if (!this.a.referee.done()) return;
    this.readyAsked = false;
    const resumed = this.a.resume;
    if (!resumed) this.loadLevel();
    this.a.resume = false;
    const l = this.levels[this.level - 1];
    this.setState(-1);
    this.send(l ? robot.levelCmds(l) : []).then((ok) => {
      if (!ok) return this.fail(1);
      this.a.referee.say(this.level - 1 + 0x2e, 0x32); // FUN_0044d8e0: "Level n"
      if (this.left.every((n) => n < 1)) {
        this.win();
        return;
      }
      this.startLevelIn();
    });
  }

  private startLevelIn() {
    this.levelAnim = { phase: this.two ? 2 : 0, frame: 0, at: this.now, shown: this.levelAnim.shown };
    this.setState(S.levelIn);
  }

  /** State 3: crowd up, "LEVEL" banner (aLevelIn.bmp), the level number (aLnn.bmp), then go. */
  private updateLevelIn(now: number) {
    this.a.crowd.fade(true);
    const la = this.levelAnim;
    if (la.phase === 0) {
      if (now - la.at >= 50) {
        la.at = now;
        if (++la.frame > 5) {
          la.phase = 1;
          la.frame = 0;
          this.loadLevelImage();
        }
      }
      return;
    }
    if (la.phase === 1) {
      if (now - la.at >= 60) {
        la.at = now;
        if (la.frame < 3) la.frame++;
        else {
          la.phase = 2;
          la.shown = this.level;
        }
      }
      return;
    }
    this.start();
  }

  private async loadLevelImage() {
    const as = this.a.game.assets;
    const n = this.level;
    if (!this.levelImgs[n]) this.levelImgs[n] = await as.image(`${DIR}/play/al${String(n).padStart(2, '0')}.bmp`, null);
  }

  /** Start the round: the Crusher's opening taunt and the match program (FUN_0044d430 / FUN_00451f30). */
  private start() {
    this.setState(-1);
    this.prev = [0, 0, 0];
    this.var0 = 0;
    this.hitCount = 0;
    this.firstHit = -1;
    this.hitAcc = 0;
    this.armsOpen = false;
    this.bumping = false;
    this.driver = new robot.Driver();
    const w = robot.wiring();
    this.send(this.two ? robot.startTwoPlayer(w) : robot.startOnePlayer(w)).then((ok) => {
      if (!ok) return this.fail(3);
      this.a.crusher.say(rnd(4), 0x14); // FUN_00436960
      this.tickAt = this.tauntAt = this.pollAt = this.driveAt = this.now;
      this.setState(S.running);
    });
  }

  private updateRunning(now: number) {
    // Clock (FUN_00444cb0) and the referee's callouts of the seconds left.
    while (now - this.tickAt >= 1000 && this.time > 0) {
      this.tickAt += 1000;
      this.time = Math.max(0, this.time - 1);
      const line = CALLOUT[this.time];
      if (line) this.a.referee.say(line, 0x32);
    }
    this.taunt(now);
    if (this.failures > 2) return this.fail(4);

    if (this.two) {
      // The driver's keys go to the motors in 33 ms steps (FUN_00451b00 / FUN_00451e90); the original
      // fits them between polls, here the link's queue keeps them in order.
      const steps = Math.min(10, Math.floor((now - this.driveAt) / 33));
      if (steps > 0) {
        this.driveAt += steps * 33;
        this.stick.poll();
        let d = this.lastDrive;
        for (let i = 0; i < steps; i++) d = this.driver.step(this.keys, this.stick);
        if (d[0] !== this.lastDrive[0] || d[1] !== this.lastDrive[1]) {
          this.lastDrive = d;
          this.send(d[0] === 0 && d[1] === 0 ? [Cmds.float('01')] : [Cmds.drive(d[0], d[1])]);
        }
      }
    }
    if (now - this.pollAt >= (this.two ? 80 : 50)) {
      this.pollAt = now;
      this.poll();
    }

    if (!this.two) {
      // Bump: back off for 1.5 s, then clear the flag and resume the route.
      if (this.bumping && now - this.bumpAt > 1500) {
        this.bumping = false;
        this.send(robot.bumpRecoverCmds());
      }
      if (this.var0 & 0x4000 && !this.bumping) {
        this.bumping = true;
        this.bumpAt = now;
        this.send(robot.bumpCmds());
      }
    }

    const h = robot.decodeHits(this.var0 & 0x3fff);
    const cur: Triple = [h.yellow, h.black, h.centre];
    const d = cur.map((v, i) => v - this.prev[i]);
    for (const t of [0, 1]) {
      if (d[t] > 0 && this.left[t] > 0) {
        this.left[t] = Math.max(0, this.left[t] - d[t]);
        this.hit(d[t] * this.points[t]);
        if (this.left[t] === 0) {
          this.a.referee.say(t === 0 ? 0x27 : 0x26, 0x14); // yellow / black done
          this.shoulderShown[t] = true;
        }
      }
    }
    if (this.left[0] < 1 && this.left[1] < 1) {
      if (!this.armsOpen) {
        this.armsOpen = true;
        this.send(robot.openArms(robot.wiring(), this.two));
        this.a.referee.say(0x40, 0x32); // the centre is open
      } else if (d[2] > 0 && this.left[2] > 0) {
        this.left[2] = Math.max(0, this.left[2] - d[2]);
        this.hit(d[2] * this.points[2]);
      }
    }
    this.prev = cur;

    if (this.left.every((n) => n < 1)) return this.win();
    if (this.time === 0) {
      this.send(robot.stopCmds());
      this.a.referee.say(this.two ? rnd(3) + 0x2b : rnd(2) + 0x2b, 100); // time up
      this.a.crowd.fade(false);
      this.setState(S.lost);
    }
  }

  private hit(points: number) {
    this.a.crusher.say(rnd(10) + 0x29, 0xf); // FUN_00436a80: ouch
    if (this.score < 100000) this.score += points;
    // FUN_0044a590
    if (this.firstHit < 0) this.firstHit = this.now;
    this.hitAcc += (this.now - this.firstHit) / 2;
    this.hitCount++;
  }

  private win() {
    this.send(robot.stopCmds());
    this.a.referee.say(rnd(3) + 0x28, 100); // FUN_0044d7c0
    this.a.crowd.fade(false);
    this.setState(S.won);
  }

  /** FUN_0044a5c0: every 7 s the Crusher comments on how it's going. */
  private taunt(now: number) {
    if (now - this.tauntAt < 7000) return;
    this.tauntAt = now;
    const total = this.left[0] + this.left[1] + this.left[2] || 1;
    if (rnd(8) < 5 && this.hitCount > 0) {
      if (this.time < this.timeTotal - (this.timeTotal >> 2)) {
        if ((this.time * 1000) / total < this.hitAcc) this.a.crusher.say(rnd(4) + 10, 10);
        else this.a.crusher.say(rnd(4) + 0x18, 10);
      }
    } else this.a.crusher.say(rnd(6) + 4, 0xf);
  }

  // ---------- drawing ----------

  draw(g: CanvasRenderingContext2D): void {
    g.drawImage(this.bg, 0, 0);
    const f = this.appear;
    const t = this.tut;
    const bars = t ? t.bars : [f, f, f];
    const timeF = t ? t.time : Math.min(f, 7);
    const scoreF = t ? t.score : Math.min(f, 7);
    this.bars.forEach((b, i) => bars[i] >= 0 && b.draw(g, bars[i]));
    // The two-player screen has no score bar (FUN_0044e680 only slides the time bar in).
    if (scoreF >= 0 && !this.two) this.scoreBar.draw(g, scoreF);
    if (timeF >= 0) this.timeBar.draw(g, timeF);
    // The tutorial's shoulder flash (FUN_0044a720 / FUN_0044a690): drawn on one frame in two.
    if (t && t.flash && !this.two && Math.floor(performance.now() / 75) % 2 === 0) this.shoulders[t.flash === 1 ? 1 : 0].draw(g, 0);
    if (f >= 8 || t) {
      if (!t) for (let i = 0; i < 2; i++) if (this.shoulderShown[i]) this.shoulders[i].draw(g, 0);
      for (let i = 0; i < 3; i++) {
        if (t && (!t.counters[i] || t.blank)) continue;
        const n = Math.max(0, Math.min(19, this.left[i]));
        this.hits.cell(g, n % 10, Math.floor(n / 10), this.hitPos[i][0], this.hitPos[i][1]);
      }
      const mm = String(Math.floor(this.time / 60)).padStart(2, '0');
      const ss = String(this.time % 60).padStart(2, '0');
      if (timeF >= 7 && !(t && t.blank)) this.a.font.draw(g, `${mm}:${ss}`, this.timeBar.x + 30, this.timeBar.y + 20);
      if (!this.two && scoreF >= 7) this.a.font.draw(g, String(this.score).padStart(5, '0'), this.scoreBar.x + 16, this.scoreBar.y + 20);
      this.eyes.forEach((e, i) => e.draw(g, this.eyeFrame[i]));
      if (!t) this.drawLevel(g);
    }
    if (!t || t.buttons[0]) this.pause.draw(g, this.pressed === 1);
    if (!t || t.buttons[1]) this.run.draw(g, this.pressed === 2);
    if (!t || t.buttons[2]) this.flag.draw(g, this.pressed === 3);
    if (this.practice && f >= 8) {
      g.fillStyle = 'rgba(0,0,0,0.6)';
      g.fillRect(140, 372, 360, 18);
      g.fillStyle = '#e0ffff';
      g.font = '11px system-ui, sans-serif';
      g.textAlign = 'center';
      const help = this.two ? 'Practice (no brick): arrows drive, keys 1 2 3 or click the counters to hit' : 'Practice (no brick): keys 1 2 3 or click the targets to hit';
      g.fillText(help, 320, 385);
    }
  }

  private drawLevel(g: CanvasRenderingContext2D) {
    if (this.two || !this.levelImg || !this.levelIn) return;
    const la = this.levelAnim;
    if (this.state === S.levelIn && la.phase === 0) this.levelIn.draw(g, la.frame, this.levelImg.x, this.levelImg.y);
    else {
      const n = la.phase === 1 ? this.level : la.shown;
      const img = this.levelImgs[n];
      if (!img) return;
      const fr = la.phase === 1 ? la.frame : 3;
      const s = this.levelImg;
      g.drawImage(img, 0, fr * s.h, s.w, s.h, s.x, s.y, s.w, s.h);
    }
  }
}
