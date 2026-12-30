// The animated hand cursor, ported from Cybermas.exe's cursor manager (constructor FUN_0041adb0,
// request FUN_0041b070, set FUN_0041b020, transitions FUN_0041b330, frame step FUN_0041b210).
//
// Art: cursors.bmp, 26x26 cells, red key. Animations are lists of (column, row) cells from the table
// at 0x49d500 (39 entries). The manager runs on its own thread in the original and steps a frame
// every 22 ms. Asking for a cursor kind doesn't jump to it: the current animation finishes and a
// transition animation (ids 18-38) plays between, e.g. pointer -> open hand.
//
// Kinds the scenes ask for: 0 hidden, 1 pointer, 2 pointer with a ripple (over a hotspot),
// 3 click ripple, 4-7 hand gestures, 8-10, 11, 12, 13-15, 16 (the long "please wait" hand).

export const CELL = 26;
export const FRAME_MS = 22;
/** Cursor hot spot inside a cell (FUN_0041aee0 draws at mouse - (5, 4)). */
export const HOT = { x: 5, y: 4 };

type Cell = [number, number];
const r = (row: number, from: number, to: number, twice = false): Cell[] => {
  const out: Cell[] = [];
  const step = from <= to ? 1 : -1;
  for (let c = from; c !== to + step; c += step) out.push(...(twice ? [[c, row], [c, row]] : [[c, row]]) as Cell[]);
  return out;
};

/** Table 0x49d500 (see reports/cursor_anims.txt). */
export const ANIMS: Cell[][] = [
  [[0, 0]],
  [[0, 0]],
  r(0, 1, 9, true),
  r(0, 10, 16, true),
  [[5, 1], [5, 1], [4, 1], [4, 1], [3, 1], [3, 1], [3, 1], [3, 1], [4, 1], [4, 1], [5, 1], [5, 1]],
  [[7, 1]],
  [...r(1, 8, 23), ...r(2, 0, 7)],
  [...r(1, 8, 16), ...r(1, 16, 8)],
  [[20, 0], [20, 0], [21, 0], [21, 0], [22, 0], [22, 0], [22, 0], [22, 0], [21, 0], [21, 0], [20, 0], [20, 0]],
  [[22, 0]],
  r(0, 22, 17),
  [...r(2, 16, 21, true), [21, 2], [21, 2], ...r(2, 20, 16, true)],
  [...r(3, 8, 13, true), [13, 3], [13, 3], ...r(3, 12, 8, true)],
  r(7, 8, 19),
  r(7, 19, 8),
  r(4, 0, 11, true),
  [...r(5, 0, 23), ...r(6, 0, 3)],
  [[0, 0]],
  r(1, 0, 5),
  [[6, 1]],
  r(1, 6, 0),
  r(1, 4, 0),
  [[6, 1]],
  r(0, 17, 22),
  r(0, 22, 17),
  [[22, 0]],
  [[22, 0]],
  r(0, 22, 17),
  r(2, 8, 15),
  r(2, 15, 8),
  r(3, 0, 7),
  r(3, 7, 0),
  r(4, 17, 12),
  r(4, 12, 17),
  r(7, 7, 0),
  r(7, 0, 7),
  r(6, 4, 11),
  r(6, 12, 19),
  r(3, 14, 21),
];

export class CursorManager {
  /** Animation playing (+0x34), the kind asked for (+0x38), frame (+0x40), kind to ask for next (+0x3c). */
  cur = 0;
  target = 0;
  frame = 0;
  after = -1;
  private acc = 0;

  /** FUN_0041b070: ask for a kind; `after` is asked for once it has played through. */
  request(kind: number, after = -1): void {
    this.transition(kind);
    this.after = after;
  }

  /** FUN_0041b020: switch at once, no transition. */
  set(kind: number): void {
    this.cur = kind;
    this.frame = 0;
    this.target = kind;
    this.after = -1;
  }

  get visible(): boolean {
    return this.cur !== 0;
  }

  get cell(): Cell {
    const a = ANIMS[this.cur] ?? ANIMS[1];
    return a[Math.min(this.frame, a.length - 1)];
  }

  private go(anim: number) {
    this.cur = anim;
    this.frame = 0;
  }

  private get done(): boolean {
    return this.frame === (ANIMS[this.cur]?.length ?? 1);
  }

  /** FUN_0041b330: pick the next animation on the way from `cur` to `k`. */
  transition(k: number): void {
    if (k === this.cur) return;
    this.target = k;
    let cur = this.cur;
    if (cur === 0) {
      this.go(1);
      if (k === 1) return;
      cur = 1;
    }
    const after4to7 = (): void => {
      // Shared by 5, 7, 0x13, 0x22.
      if (k === 4) this.go(0x16);
      else if (k === 5 || k === 6 || k === 7 || k === 16) this.go(k);
      else this.go(0x14);
    };
    switch (cur) {
      case 1:
        if (k === 0) return this.go(0);
        if (k === 2 || k === 3) return this.go(k);
        if (k >= 4 && k <= 7) return this.go(0x12);
        if (k >= 8 && k <= 10) return this.go(0x17);
        if (k === 11) return this.go(0x1c);
        if (k === 12) return this.go(0x1e);
        if (k === 14 || k === 15) return this.go(0x20);
        if (k === 16) return this.go(0x22);
        return;
      case 2:
      case 0x15:
      case 3:
      case 10:
      case 6:
      case 0x14:
      case 0x18:
      case 0x1d:
      case 0x1b:
      case 0x1f:
      case 0x21:
      case 0x23:
      case 0x24:
      case 0x25:
      case 0x26:
        if (this.done) this.go(1);
        return;
      case 4:
        if (!this.done) return;
        return this.go((k > 4 && k < 8) || k === 16 ? 0x13 : 0x15);
      case 5:
      case 7:
      case 0x13:
      case 0x22:
        if (!this.done) return;
        if (cur === 5 && k === 5) return;
        if (cur === 7 && k === 7) return;
        return after4to7();
      case 8:
        if (!this.done) return;
        return this.go(k === 9 || k === 10 ? 0x19 : 0x18);
      case 9:
        if (!this.done) return;
        return this.go(k === 8 ? 0x1a : k === 10 ? 10 : 0x1b);
      case 0xb:
        if (this.done) this.go(0x1d);
        return;
      case 0xc:
        if (this.done) this.go(0x1f);
        return;
      case 0xd:
        if (this.done) this.go(k === 0xf ? 0xf : 0x21);
        return;
      case 0xe:
        if (!this.done) return;
        this.set(0xd);
        this.target = 0xf;
        return;
      case 0xf:
        if (this.done) this.go(k === 0xe ? 0xe : 0x21);
        return;
      case 0x10:
        // The long wait animation can be left at a few points part-way through.
        if (this.done) this.go(k === 5 || k === 6 || k === 7 ? k : 0x23);
        if (this.frame === 0xb) this.go(0x24);
        if (this.frame === 0x13) this.go(0x25);
        if (this.frame === 0x17 && !(k >= 4 && k <= 7)) this.go(0x26);
        return;
      case 0x12:
      case 0x16:
        if (!this.done) return;
        if (k === 4) return this.go(4);
        return this.go(k === 5 || k === 6 || k === 7 || k === 16 ? 0x13 : 0x15);
      case 0x17:
        if (this.done) this.go(k !== 8 ? 0x18 : 8);
        return;
      case 0x19:
        if (!this.done) return;
        return this.go(k === 8 ? 0x1a : k === 9 ? 9 : k === 10 ? 10 : 0x1b);
      case 0x1a:
        if (!this.done) return;
        return this.go(k === 8 ? 8 : k === 9 || k === 10 ? 0x19 : 0x18);
      case 0x1c:
        if (this.done) this.go(k === 0xb ? 0xb : 0x1d);
        return;
      case 0x1e:
        if (this.done) this.go(k === 0xc ? 0xc : 0x1f);
        return;
      case 0x20:
        if (this.done) this.go(k === 0xe ? 0xe : k === 0xf ? 0xf : 0x21);
        return;
    }
  }

  /** FUN_0041b210, one 22 ms step. */
  private step(): void {
    const cur = this.cur;
    if (cur === 0 || cur === 0x11) return;
    const len = ANIMS[cur]?.length ?? 1;
    this.frame++;
    if (cur === this.target) {
      if (this.frame < len) return;
      if (this.after >= 0) return this.request(this.after);
      if ([1, 2, 3, 4, 5, 8, 9, 11, 12, 15, 16].includes(cur)) this.frame = 0;
      else if (cur === 6 || cur === 10) this.set(1);
      else if (cur === 7) this.set(5);
      else if (cur === 13) this.set(15);
      else if (cur === 14) {
        this.set(13);
        this.target = 15;
      }
    } else if (this.frame >= len) this.transition(this.target);
  }

  /** Advance by `ms` of real time. */
  tick(ms: number): void {
    this.acc += ms;
    let n = 0;
    while (this.acc >= FRAME_MS && n++ < 50) {
      this.acc -= FRAME_MS;
      this.step();
    }
  }
}
