// Flag menu (screen 1; FUN_00441c60 Init, FUN_00442010 Appear, FUN_004421a0 first-visit Appear,
// FUN_004425f0 Run). Buttons from Flag\Flag.dat; mask Flag\Screen.msk.

import { HitMask } from '../engine/widgets';
import { APPEAR, Arena, DIR, SCREEN, Screen, datPath, entryCount, loadGame } from './arena';
import { Saved } from './data';

interface Btn {
  id: number;
  img: ImageBitmap;
  x: number;
  y: number;
  w: number;
  h: number;
  shown: boolean;
}

// First-visit narration: referee line 1, buttons appear at these points in it (ms).
const INTRO_CUES = [0x84b, 0xffb, 0x1be2, 0x27cd];

export class FlagScreen implements Screen {
  bg!: ImageBitmap;
  mask!: HitMask;
  private buttons: Btn[] = [];
  private cues: number[] = [];
  private introducing = false;
  private pressed = 0;
  private next = 0;

  constructor(private a: Arena) {}

  async enter(): Promise<void> {
    const as = this.a.game.assets;
    this.bg = await as.image(`${DIR}/flag/screen.bmp`);
    this.mask = await HitMask.load(as, `${DIR}/flag/screen.msk`);
    if (!this.buttons.length) {
      const flag = await as.config(`${DIR}/flag/flag.dat`);
      for (const s of flag.order) {
        const id = flag.num(s, 'id');
        if (!id) continue;
        this.buttons.push({
          id,
          img: await as.image(datPath(flag.str(s, 'file'))),
          x: flag.num(s, 'x'),
          y: flag.num(s, 'y'),
          w: flag.num(s, 'width'),
          h: flag.num(s, 'height'),
          shown: false,
        });
      }
    }
    this.next = 0;
    const saved = !!Saved.get();
    // FUN_00435db0: the first-visit Appear while FLAGEntryCount is below 3.
    if (entryCount('FLAG') < 3) this.intro();
    else {
      this.buttons.forEach((b) => (b.shown = b.id !== 5 || saved));
      this.a.referee.say(saved ? 3 : 2);
    }
  }

  /** FUN_004421a0: the referee comes in and introduces the buttons one by one. */
  private intro() {
    if (this.introducing) return;
    this.introducing = true;
    this.buttons.forEach((b) => (b.shown = false));
    this.cues = [];
    this.a.refIntro(() => {
      this.introducing = false;
      this.a.referee.say(1);
      this.cues = [...INTRO_CUES];
    });
  }

  /**
   * FUN_004425f0: a click on the referee cuts the line; once he's quiet it replays the first-visit
   * Appear (param_1[4] = 5).
   */
  refereeClick(talking: boolean): void {
    if (talking || this.cues.length) this.cut();
    else this.intro();
  }

  live(id: number): boolean {
    return this.buttons.some((b) => b.shown && b.id === id) || id === 240;
  }

  private cut() {
    // A click on the referee or Space ends the line (FUN_0044d9c0); pending buttons appear at once.
    this.a.referee.stop();
    this.cues = [];
    const saved = !!Saved.get();
    this.buttons.forEach((b) => (b.shown = b.id !== 5 || saved));
  }

  update(): number {
    if (this.cues.length && this.a.referee.line === 1 && this.a.referee.elapsed() >= this.cues[0]) {
      const i = INTRO_CUES.length - this.cues.length;
      this.cues.shift();
      const b = this.buttons.find((x) => x.id === i + 1);
      if (b) b.shown = true;
      this.a.sfx(APPEAR[i % 4]);
    }
    const n = this.next;
    this.next = 0;
    return n;
  }

  mouseDown(id: number): void {
    this.pressed = id;
  }

  mouseUp(id: number): void {
    const p = this.pressed;
    this.pressed = 0;
    if (!id || id !== p) return;
    if (id === 240) return; // refereeClick
    const b = this.buttons.find((x) => x.id === id && x.shown);
    if (!b) return;
    this.a.sfx(`punch0${[0, 2, 4][id % 3]}`);
    this.a.referee.stop();
    // FUN_004425f0: 1 -> game select (5), 2 -> two player (4), 3 -> high-score select (8),
    // 4 -> design (6), 5 -> resume the saved one-player game (3).
    if (id === 1) {
      this.a.resume = false;
      this.next = SCREEN.select;
    } else if (id === 2) this.next = SCREEN.twoPlayer;
    else if (id === 3) this.next = SCREEN.highSelect;
    else if (id === 4) this.next = SCREEN.designSelect;
    else if (id === 5) this.resume();
  }

  private async resume() {
    const s = Saved.get();
    if (!s) return;
    try {
      this.a.choice = { file: s.game, data: await loadGame(this.a.game.assets, s.game) };
      this.a.resume = true;
      this.next = SCREEN.onePlayer;
    } catch {
      Saved.clear();
    }
  }

  keyDown(e: KeyboardEvent): void {
    if (e.key === ' ') this.cut();
  }

  draw(g: CanvasRenderingContext2D): void {
    g.drawImage(this.bg, 0, 0);
    for (const b of this.buttons) {
      if (!b.shown) continue;
      g.drawImage(b.img, this.pressed === b.id ? b.w : 0, 0, b.w, b.h, b.x, b.y, b.w, b.h);
    }
  }
}
