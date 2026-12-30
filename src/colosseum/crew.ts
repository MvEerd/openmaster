// The walking crew in the Colosseum locker room (scene 5), from Cybermas.exe FUN_004733a0 (one tick),
// FUN_00473e00 (start), FUN_00473e70 (send them off) and FUN_004731d0 (clicks). Three walkers take
// turns: one walks in, idles a while and walks out; after a pause a random one comes next.
//
// Walker (exe +0xf6)  movie rect (FUN_004720e0)  clips (in, loop, out)   idle
//   0                 555,191  69x80             cowalkb1/b2/b3          b2 looped 30-129 times
//   1                 539,64   73x79             cowalkc1, -, c3         c1's last frame held 550-1349 ticks;
//                                                                         c2 first when sent off
//   2                 9,194    104x77            cowalka1/a2/a3          a2 looped 10-29 times
// A tick is one scene event (about 33 ms). The walkers leave as soon as the build panel is up.

export const WALKERS = [
  { x: 0x22b, y: 0xbf, w: 0x45, h: 0x50, clips: ['cowalkb1', 'cowalkb2', 'cowalkb3'] },
  { x: 0x21b, y: 0x40, w: 0x49, h: 0x4f, clips: ['cowalkc1', 'cowalkc2', 'cowalkc3'] },
  { x: 9, y: 0xc2, w: 0x68, h: 0x4d, clips: ['cowalka1', 'cowalka2', 'cowalka3'] },
];

/** Crew states (exe +0xf4). */
export const CREW = { off: 0, start: 1, walkIn: 2, idle: 3, walkOut: 4, wait: 5 } as const;

/** What the scene should do after a tick. */
export interface CrewAction {
  /** Play these clips of walker `who` one after another (empty: stop and hide the walker). */
  play?: string[];
  /** Hold the current clip's last frame (walker 1 idling). */
  hold?: boolean;
  /** Go to this Colosseum Nav state now (a crew click that waited for the walker to leave). */
  state?: number;
}

export class Crew {
  state: number = CREW.off;
  /** The walker on screen (exe +0xf6), -1 none. */
  who = -1;
  private count = 0; // +0xf8
  /** Sent off (+0x100): the walker leaves and no new one comes until the crew is restarted. */
  leaving = false;
  private pending = -1; // +0x108 Nav state to go to once the walker is gone

  private rnd: (n: number) => number;

  constructor(rnd: (n: number) => number = (n) => Math.floor(Math.random() * n)) {
    this.rnd = rnd;
  }

  /** FUN_00473e00: from off, a short wait (20-39 ticks) before walker 0... or whoever comes. */
  start(busy: boolean): void {
    if (this.state !== CREW.off || busy) return;
    this.state = CREW.wait;
    this.who = -1;
    this.leaving = false;
    this.count = 20 + this.rnd(20);
  }

  /** FUN_00473e70: send the walker off, then go to Nav state `state` (now, if nobody is about). */
  sendOff(state: number): CrewAction {
    if (this.state === CREW.off) return { state };
    this.leaving = true;
    this.pending = state;
    return {};
  }

  /** FUN_004733a0. `clipDone`: the walker's clip has ended; `busy`: the build panel is up. */
  tick(clipDone: boolean, busy: boolean): CrewAction {
    const away = this.leaving || busy;
    const clips = this.who >= 0 ? WALKERS[this.who].clips : [];
    switch (this.state) {
      case CREW.start:
        if (away) return this.gone();
        this.state = CREW.walkIn;
        return { play: [clips[0]] };
      case CREW.walkIn:
        if (!clipDone) return {};
        if (away) {
          this.leaving = true;
          this.state = CREW.walkOut;
          return { play: [clips[2]] };
        }
        this.state = CREW.idle;
        if (this.who === 1) {
          this.count = 550 + this.rnd(800);
          return { hold: true };
        }
        this.count = this.who === 0 ? 30 + this.rnd(100) : 10 + this.rnd(20);
        return { play: [clips[1]] };
      case CREW.idle: {
        if (away) this.leaving = true;
        if (!clipDone && this.who !== 1) return {};
        let out = this.leaving;
        if (--this.count < 0) {
          this.count = -1;
          if (!busy) out = true;
        }
        if (!out) return this.who === 1 ? {} : { play: [clips[1]] };
        this.state = CREW.walkOut;
        return { play: this.who === 1 && this.leaving ? [clips[1], clips[2]] : [clips[2]] };
      }
      case CREW.walkOut:
        if (!clipDone) return {};
        if (away) return this.gone();
        this.state = CREW.wait;
        this.who = -1;
        this.count = 100 + this.rnd(600);
        return { play: [] };
      case CREW.wait: {
        this.who = -1;
        if (away) {
          this.state = CREW.off;
          this.leaving = false;
          const state = this.pending === 2 || this.pending === 6 ? this.pending : undefined;
          this.pending = -1;
          return { play: [], state };
        }
        if (--this.count >= 0 || busy) return {};
        this.count = -1;
        this.state = CREW.start;
        this.who = this.rnd(3);
        return {};
      }
    }
    return {};
  }

  /** Nobody may come now: straight to the wait state, which ends the crew (FUN_004733a0's fall-through). */
  private gone(): CrewAction {
    this.leaving = true;
    this.state = CREW.wait;
    const a = this.tick(false, true);
    return { ...a, play: [] };
  }

  /** FUN_00474800 / a click on a looping walker: the crew stops where it is. */
  stop(): void {
    this.state = CREW.off;
    this.who = -1;
    this.leaving = false;
    this.pending = -1;
  }
}
