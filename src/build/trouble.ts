// Troubleshooting graphs (LEGOModule type 1002), the runtime of Cybermas.exe's graph object
// (vtable 0x490788: start FUN_00412f40, result FUN_00412f80, enabled FUN_00412fd0, ✓ FUN_00413010,
// ✗ FUN_00413020, replay FUN_00413030, tick FUN_00413060, goto FUN_004130b0).
//
// Node vtable: [dtor, enter, leave, isDone, enabled(buttons), yes, no, replay, click, tick].
// Each node has a ✓ target (`yes`) and a "next" target taken when it finishes by itself; the graph ends
// on reaching the accept node (result 1) or the cancel node (result -1).
//
// Node types ported from the exe:
//   1    end                                                        FUN_004133c0 (base)
//   2    movie + narration; ✓ if linked; next when the narration ends       FUN_00413430
//   3    movie for N seconds; next after that                                         FUN_00413790
//   4    question: movie + narration repeated every N s; ✓ -> yes, ✗ -> next           FUN_00413840
//   5    sub-module: runs another graph; accept -> yes, cancel -> next                FUN_004139d0
//   6    movie + narration; ✓ if linked; next when both have finished                 FUN_00413ba0
// Types 101-113 (brick tests) and 201-223 (tower / link tests) talk to the hardware; until they're
// ported they run as type-4 questions on their first movie and narration (✓ pass, ✗ fail).

import type { Arg, TroubleModule, TroubleNode } from './module';

export const BTN = { click: 0x40, eject: 0x80, no: 0x100, yes: 0x200, replay: 0x400 } as const;

/** What a node needs from the panel: a looping movie on the video area and one-shot sounds. */
export interface TroubleMedia {
  showMovie(path: string | null, loop: boolean): void;
  movieEnded(): boolean;
  playSound(path: string): void;
  soundPlaying(): boolean;
  stopSound(): void;
  now(): number;
  loadModule(name: string): Promise<TroubleModule>;
}

const strs = (a: Arg[]) => a.filter((x): x is string => typeof x === 'string');
const nums = (a: Arg[]) => a.filter((x): x is number => typeof x === 'number');
const movieOf = (a: Arg[]) => strs(a).find((s) => s.endsWith('.mov')) ?? null;
const wavOf = (a: Arg[]) => strs(a).find((s) => s.endsWith('.wav')) ?? null;

export const PORTED_TYPES = [1, 2, 3, 4, 5, 6];

export class TroubleGraph {
  private cur: TroubleNode | null = null;
  private pending: number | null = null;
  private t0 = 0;
  private soundStarted = false;
  private sub: TroubleGraph | null = null;
  private subLoading = false;
  private ready = false; // type 4: buttons live once the question has been asked

  readonly mod: TroubleModule;
  private media: TroubleMedia;

  constructor(mod: TroubleModule, media: TroubleMedia) {
    this.mod = mod;
    this.media = media;
  }

  /** FUN_00412f40 */
  start(): void {
    this.enter(this.mod.start);
  }

  stop(): void {
    this.sub?.stop();
    this.media.stopSound();
    this.media.showMovie(null, false);
    this.cur = null;
  }

  /** FUN_00412f80: 0 running, 1 accepted, -1 cancelled. */
  get result(): number {
    if (!this.cur) return -1;
    if (this.cur.id !== this.mod.accept && this.cur.id !== this.mod.cancel) return 0;
    return this.cur.id === this.mod.accept ? 1 : -1;
  }

  get node(): TroubleNode | null {
    return this.cur;
  }

  private kind(n: TroubleNode): number {
    return PORTED_TYPES.includes(n.type) ? n.type : 4;
  }

  private goto(id: number) {
    if (id) this.pending = id;
  }

  private enter(id: number) {
    this.media.stopSound();
    this.sub?.stop();
    this.sub = null;
    const n = this.mod.nodes.get(id) ?? null;
    this.cur = n;
    this.t0 = this.media.now();
    this.soundStarted = false;
    this.ready = false;
    if (!n) return;
    const k = this.kind(n);
    if (k === 1) {
      this.media.showMovie(null, false);
      return;
    }
    if (k === 5) {
      const name = strs(n.args)[0];
      this.subLoading = true;
      this.media.loadModule(name).then(
        (m) => {
          if (this.cur !== n) return;
          this.subLoading = false;
          this.sub = new TroubleGraph(m, this.media);
          this.sub.start();
        },
        () => {
          this.subLoading = false;
          if (this.cur === n) this.goto(n.next || n.yes);
        },
      );
      return;
    }
    this.media.showMovie(movieOf(n.args), false);
    // Types 2, 3 and 6 start straight away; type 4 asks on its first tick (FUN_00413930).
    if (k !== 4) this.startSound();
  }

  private startSound() {
    const w = this.cur && wavOf(this.cur.args);
    if (w) this.media.playSound(w);
    this.soundStarted = true;
  }

  /** Buttons the current node takes (FUN_00412fd0; eject and replay are always live). */
  enabled(button: number): boolean {
    if (button & (BTN.eject | BTN.replay)) return true;
    const n = this.cur;
    if (!n) return false;
    if (this.sub) return this.sub.enabled(button);
    const k = this.kind(n);
    if (button === BTN.yes) return k !== 1 && k !== 5 && !!n.yes && (k !== 4 || this.ready);
    if (button === BTN.no) return k === 4 && this.ready && !!n.next;
    return false;
  }

  yes(): void {
    if (this.sub) return this.sub.yes();
    if (this.enabled(BTN.yes)) this.goto(this.cur!.yes);
  }

  no(): void {
    if (this.sub) return this.sub.no();
    if (this.enabled(BTN.no)) this.goto(this.cur!.next);
  }

  /** Play button while a check runs: say it again. */
  replay(): void {
    if (this.sub) return this.sub.replay();
    if (this.cur && wavOf(this.cur.args)) {
      this.media.stopSound();
      this.startSound();
      this.t0 = this.media.now();
    }
  }

  /** FUN_00413060 */
  tick(): void {
    if (this.pending !== null) {
      const id = this.pending;
      this.pending = null;
      this.enter(id);
    }
    const n = this.cur;
    if (!n || this.result !== 0) return;
    const k = this.kind(n);
    const now = this.media.now();
    switch (k) {
      case 2:
        // FUN_004136b0: done once the narration has played.
        if (this.soundStarted && !this.media.soundPlaying()) this.goto(n.next);
        break;
      case 3: {
        const secs = nums(n.args)[0] ?? 0;
        if (now - this.t0 >= secs * 1000) this.goto(n.next);
        break;
      }
      case 4: {
        if (!this.soundStarted) this.startSound();
        this.ready = true;
        const every = (nums(n.args)[0] ?? 0) * 1000;
        if (this.media.soundPlaying()) this.t0 = now;
        else if (every && now - this.t0 > every) {
          this.t0 = now;
          this.startSound();
        }
        break;
      }
      case 5:
        if (this.subLoading || !this.sub) break;
        this.sub.tick();
        if (this.sub.result === 1) this.goto(n.yes || n.next);
        else if (this.sub.result === -1) this.goto(n.next || n.yes);
        break;
      case 6:
        // FUN_00413c10: the movie has reached its end and the narration is over.
        if (this.soundStarted && !this.media.soundPlaying() && this.media.movieEnded()) this.goto(n.next);
        break;
    }
  }
}
