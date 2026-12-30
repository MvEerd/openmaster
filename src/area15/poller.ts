// The cockpit's brick poller (ctor FUN_00431000, load FUN_00431140 with pbpoll.cfg, frame FUN_004322d0).
// One check per frame, in turn: alive every 7 s, the tool sensor every 2 s (Poll(10, 1): 0 none,
// 5 fork, 6 claw, 7 blade), the battery every 300 s and at connection, then the low-battery check.
// It drives meters 3 (battery), 4 (radar: 1 without contact, 3 with) and 5-7 (the fork / claw / blade
// icons), plays LostContact when the brick stops answering, and says <Tool>Connected / Disconnected
// when the tool changes outside a run (FUN_00431dc0 -> FUN_00428650 / FUN_00428610).
//
// Engine sounds (FUN_00431f90 / FUN_004321b0), only while the brick answers: t_on.mov once at
// contact, then t_idle.wav looping. State 1 (driving): t_accel.mov, and 250 ms before its end
// t_drive.wav loops and the idle stops. State 2 (slowing): t_decel.mov; 250 ms in, the drive loop
// stops; 250 ms before its end, back to rest. State 3 (Start): the drive loop stops, idle loops.

import type { Game } from '../engine/game';
import { join } from '../engine/assets';
import { Cmds } from '../brick/protocol';
import { CUE } from './dnd';
import { pollTool } from './program';

const BASE = 'area15';
const ALIVE_MS = 7000;
const TOOL_MS = 2000;
const BATTERY_MS = 300000;
const TAIL_MS = 250;

/** <Tool>Connected / Disconnected, by tool number. */
export const TOOL_CONNECTED: Record<number, number> = { 5: CUE.ForkConnected, 6: CUE.ClawConnected, 7: CUE.BladeConnected };
export const TOOL_DISCONNECTED: Record<number, number> = { 5: CUE.ForkDisconnected, 6: CUE.ClawDisconnected, 7: CUE.BladeDisconnected };

interface Track {
  buf?: AudioBuffer;
  src?: AudioBufferSourceNode;
  started: number;
}

export class BrickPoller {
  private game: Game;
  /** +0x23f: the brick answers. */
  contact = false;
  battery = 0;
  tool = 0;
  private step = 0;
  private tAlive = ALIVE_MS;
  private tTool = 0;
  private tBattery = BATTERY_MS;
  private busy = false;
  private lowCheck = false;
  /** Called with (new tool, old tool) when the sensor reading changes. */
  onTool?: (tool: number, old: number) => void;
  onLost?: () => void;
  onLowBattery?: () => void;
  private tracks: Record<string, Track> = {};
  private engine = 0;
  private flags = { accelTail: false, decelIn: false };

  constructor(game: Game) {
    this.game = game;
  }

  async load(): Promise<void> {
    const a = this.game.assets;
    for (const n of ['t_on', 't_idle', 't_accel', 't_drive', 't_decel']) {
      const ext = n === 't_idle' || n === 't_drive' ? 'wav' : 'mov';
      this.tracks[n] = { buf: await a.sound(join(BASE, `wav/${n}.${ext}`)).catch(() => undefined), started: 0 };
    }
  }

  private play(n: string, loop = false) {
    const t = this.tracks[n];
    if (!t?.buf) return;
    this.stop(n);
    const ctx = this.game.assets.ctx;
    const src = ctx.createBufferSource();
    src.buffer = t.buf;
    src.loop = loop;
    src.connect(this.game.assets.out);
    src.start();
    src.onended = () => {
      if (t.src === src) t.src = undefined;
    };
    t.src = src;
    t.started = performance.now();
  }

  private stop(n: string) {
    const t = this.tracks[n];
    if (!t?.src) return;
    try {
      t.src.stop();
    } catch {
      /* already stopped */
    }
    t.src = undefined;
  }

  private playing = (n: string) => !!this.tracks[n]?.src;
  private elapsed = (n: string) => performance.now() - (this.tracks[n]?.started ?? 0);
  private left = (n: string) => (this.tracks[n]?.buf?.duration ?? 0) * 1000 - this.elapsed(n);

  /** FUN_00431f80. */
  setEngine(state: number): void {
    if (state === this.engine) return;
    this.engine = state;
    this.flags = { accelTail: false, decelIn: false };
    if (!this.contact) return;
    if (state === 1) {
      this.stop('t_decel');
      this.play('t_accel');
    } else if (state === 2) {
      this.stop('t_accel');
      this.play('t_decel');
    } else if (state === 3) {
      this.stop('t_drive');
      if (!this.playing('t_idle')) this.play('t_idle', true);
    }
  }

  get engineState(): number {
    return this.engine;
  }

  private engineTick() {
    if (!this.contact) return;
    if (this.engine === 1 && this.playing('t_accel') && !this.flags.accelTail && this.left('t_accel') < TAIL_MS) {
      this.flags.accelTail = true;
      this.play('t_drive', true);
      this.stop('t_idle');
    }
    if (this.engine === 1 && !this.playing('t_accel') && !this.playing('t_drive')) this.play('t_drive', true);
    if (this.engine === 2) {
      if (!this.flags.decelIn && this.elapsed('t_decel') > TAIL_MS) {
        this.flags.decelIn = true;
        this.stop('t_drive');
      }
      if (!this.playing('t_decel') || this.left('t_decel') < TAIL_MS) {
        this.engine = 0;
        if (!this.playing('t_idle')) this.play('t_idle', true);
      }
    }
    // FUN_004321b0: once t_on is nearly over, the idle loop takes over.
    if (this.playing('t_on') && this.left('t_on') < TAIL_MS && !this.playing('t_idle')) this.play('t_idle', true);
  }

  private setContact(on: boolean) {
    if (on === this.contact) return;
    this.contact = on;
    if (on) {
      this.play('t_on');
      this.tBattery = BATTERY_MS; // read the battery straight away
    } else {
      for (const n of Object.keys(this.tracks)) this.stop(n);
      this.engine = 0;
      const old = this.tool;
      this.tool = 0;
      if (old) this.onTool?.(0, old);
      this.onLost?.();
    }
  }

  stopAll(): void {
    for (const n of Object.keys(this.tracks)) this.stop(n);
  }

  /** FUN_004322d0, once per frame. */
  update(dtMs: number): void {
    const b = this.game.brick;
    this.tAlive += dtMs;
    this.tTool += dtMs;
    this.tBattery += dtMs;
    this.engineTick();
    if (b.state === 'disconnected') {
      this.setContact(false);
      return;
    }
    if (this.busy) return;
    this.step = (this.step % 4) + 1;
    const run = (p: Promise<void>) => {
      this.busy = true;
      p.finally(() => (this.busy = false));
    };
    switch (this.step) {
      case 1:
        if (this.tAlive > ALIVE_MS || !this.contact) {
          this.tAlive = 0;
          run(b.alive().then((ok) => this.setContact(ok)));
        }
        break;
      case 2:
        if (this.contact && this.tTool > TOOL_MS) {
          this.tTool = 0;
          run(
            b.send(pollTool()).then((r) => {
              if (!r) return;
              const t = r[1] | (r[2] << 8);
              if (t !== this.tool) {
                const old = this.tool;
                this.tool = t;
                this.onTool?.(t, old);
              }
            }),
          );
        }
        break;
      case 3:
        if (this.contact && this.tBattery > BATTERY_MS) {
          this.tBattery = 0;
          run(
            b.send(Cmds.battery()).then((r) => {
              if (r) this.battery = r[1] | (r[2] << 8);
            }),
          );
        }
        break;
      case 4:
        this.lowCheck = true;
        break;
    }
  }

  /** Case 4: LowBattery while the battery meter shows less than frame 2 (FUN_00422a90(3) < 2). */
  checkLow(frame: number): void {
    if (!this.lowCheck) return;
    this.lowCheck = false;
    if (this.contact && frame < 2) this.onLowBattery?.();
  }
}
