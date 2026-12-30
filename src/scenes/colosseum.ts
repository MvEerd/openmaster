// Colosseum arena (scene id 7). The original (Cybermas.exe, scene vtable 0x491350, ~120 KB of code) is a
// screen framework: every frame the current screen (+0x708) returns 0 to stay, -1 for the City, -2 for
// the Locker room or n for the screen at +0x70c + 4n. The scene owns what the screens share: the referee
// (+0x88, ref_intro/up/down movies and General\Referee.dat lines), the Crusher's voice (+0x8c,
// Play\Crusher.dat), the crowd loop, and the Exit / Locker buttons. See docs/colosseum.md.
//
//   1 Flag menu      src/colosseum/flag.ts      3 / 4 one / two player   src/colosseum/match.ts
//   2 High scores, 5 / 8 game select, 9 golden finish                   src/colosseum/tables.ts
//   6 / 7 Design: pick a game, then the level editor                   src/colosseum/design.ts

import { Game, Scene } from '../engine/game';
import { Movie } from '../engine/media';
import { Arena, Crowd, DIR, SCREEN, Screen, Voice } from '../colosseum/arena';
import { ColFont } from '../colosseum/font';
import { FlagScreen } from '../colosseum/flag';
import { MatchScreen } from '../colosseum/match';
import { GoldenScreen, HighScreen, SelectScreen } from '../colosseum/tables';
import { DesignScreen, DesignSelectScreen } from '../colosseum/design';

const REF = { x: 0xce, y: 0x131, w: 0xeb, h: 0xaf }; // referee movie rect (FUN_0044db00)
const REF_STILL = { x: 0xde, y: 0x18a }; // ref_cut.bmp position (state 4)
const EXIT_IDS = [215, 255];
const LOCKER_ID = 254;

interface AnimBtn {
  img: ImageBitmap;
  x: number;
  y: number;
  w: number;
  h: number;
  frames: number;
  speed: number;
  vertical: boolean;
}

export class Colosseum implements Scene {
  private game!: Game;
  private arena!: Arena;
  private refStill!: ImageBitmap;
  private exitBtn!: AnimBtn;
  private lockerBtn!: AnimBtn;
  private refMovie?: Movie;
  private refState = 0; // 1 intro, 4 still
  private screens = new Map<number, Screen>();
  private screen?: Screen;
  private switching = false;
  private hover = 0;
  private pressed = 0;

  constructor(private request: (sceneId: number) => void) {}

  async enter(game: Game): Promise<void> {
    this.game = game;
    const a = game.assets;
    this.refStill = await a.image(`${DIR}/general/ref_cut.bmp`);
    const general = await a.config(`${DIR}/coloseum.dat`);
    const anim = async (s: string, vertical: boolean): Promise<AnimBtn> => ({
      img: await a.image(`${DIR}/${general.str(s, 'file').replace(/\\/g, '/')}`),
      x: general.num(s, 'x'),
      y: general.num(s, 'y'),
      w: general.num(s, 'width'),
      h: general.num(s, 'height'),
      frames: general.num(s, 'frames', 1),
      speed: general.num(s, 'speed', 60),
      vertical,
    });
    this.exitBtn = await anim('ExitButton', true); // bExit.bmp is a vertical strip
    this.lockerBtn = await anim('LockerButton', false); // bLocker.bmp is horizontal

    this.arena = {
      game,
      font: await ColFont.load(a),
      referee: await Voice.load(a, `${DIR}/general/referee.dat`),
      crusher: await Voice.load(a, `${DIR}/play/crusher.dat`),
      crowd: new Crowd(a),
      refIntro: (then) => this.refIntro(then),
      sfx: (name) => void game.sound.play(name.includes('/') ? `${DIR}/${name}.wav` : `${DIR}/general/${name}.wav`).catch(() => {}),
      choice: null,
      resume: false,
      pending: null,
      downloaded: null,
      plays: 0,
    };
    const ar = this.arena;
    this.screens.set(SCREEN.flag, new FlagScreen(ar));
    this.screens.set(SCREEN.high, new HighScreen(ar));
    this.screens.set(SCREEN.onePlayer, new MatchScreen(ar, 1));
    this.screens.set(SCREEN.twoPlayer, new MatchScreen(ar, 2));
    this.screens.set(SCREEN.select, new SelectScreen(ar, false));
    this.screens.set(SCREEN.highSelect, new SelectScreen(ar, true));
    this.screens.set(SCREEN.golden, new GoldenScreen(ar));
    this.screens.set(SCREEN.designSelect, new DesignSelectScreen(ar));
    this.screens.set(SCREEN.design, new DesignScreen(ar));
    ar.crowd.start();
    this.refState = 4;
    await this.show(SCREEN.flag);
  }

  exit(): void {
    this.screen?.exit?.();
    this.refMovie?.stop();
    this.arena.referee.stop();
    this.arena.crusher.stop();
    this.arena.crowd.stop();
  }

  /** Dev hook: jump straight to a screen (window.openmaster.colosseum(n)). */
  async show(n: number): Promise<void> {
    const s = this.screens.get(n);
    if (!s) return;
    this.switching = true;
    this.screen?.exit?.();
    // FUN_00435520: both voices stop when the screen changes.
    this.arena.referee.stop();
    this.arena.crusher.stop();
    await s.enter();
    this.screen = s;
    this.switching = false;
  }

  private refIntro(then: () => void) {
    this.refState = 1;
    const path = this.game.assets.find('ref_intro.mov', DIR);
    if (!path) {
      this.refState = 4;
      then();
      return;
    }
    this.refMovie = new Movie(this.game.assets, path, REF.x, REF.y, REF.w, REF.h);
    this.refMovie.play().catch(() => {});
    const done = () => {
      this.refState = 4;
      then();
    };
    this.refMovie.finished().then(done, done);
  }

  private leave(scene: number) {
    this.screen?.exit?.();
    this.screen = undefined;
    this.arena.referee.stop();
    this.request(scene);
  }

  update(): void {
    if (!this.screen || this.switching) return;
    const n = this.screen.update(performance.now());
    if (n === -1) this.leave(4);
    else if (n === -2) this.leave(5);
    else if (n > 0) this.show(n);
  }

  private idAt(x: number, y: number): number {
    return this.screen?.mask?.at(x, y) ?? 0;
  }

  mouseMove(x: number, y: number): void {
    const id = this.idAt(x, y);
    this.hover = id;
    const live = EXIT_IDS.includes(id) || id === LOCKER_ID || id === 240 || !!this.screen?.live(id);
    this.game.setCursor(live ? 2 : 1);
    this.screen?.mouseMove?.(x, y);
  }

  mouseDown(x: number, y: number, button = 0): void {
    if (this.switching) return;
    const id = this.idAt(x, y);
    this.pressed = id;
    this.screen?.mouseDown?.(id, x, y, button);
  }

  mouseUp(x: number, y: number, button = 0): void {
    if (this.switching) return;
    const id = this.idAt(x, y);
    const p = this.pressed;
    this.pressed = 0;
    if (id && id === p) {
      if (EXIT_IDS.includes(id)) return this.leave(4); // screen returns -1
      if (id === LOCKER_ID) return this.leave(5); // screen returns -2
      if (id === 240) {
        // A click on the referee cuts the line; on a silent referee some screens replay their tutorial.
        const talking = !this.arena.referee.done();
        this.arena.referee.stop();
        this.screen?.refereeClick?.(talking);
      }
    }
    this.screen?.mouseUp?.(id, x, y, button);
  }

  keyDown(e: KeyboardEvent): void {
    if (e.key === 'Escape') return this.leave(4);
    this.screen?.keyDown?.(e);
  }

  keyUp(e: KeyboardEvent): void {
    this.screen?.keyUp?.(e);
  }

  private drawAnim(g: CanvasRenderingContext2D, b: AnimBtn, active: boolean) {
    const f = active ? Math.floor(performance.now() / b.speed) % b.frames : 0;
    const sx = b.vertical ? 0 : f * b.w;
    const sy = b.vertical ? f * b.h : 0;
    g.drawImage(b.img, sx, sy, b.w, b.h, b.x, b.y, b.w, b.h);
  }

  draw(g: CanvasRenderingContext2D): void {
    if (!this.screen) {
      g.fillStyle = '#000';
      g.fillRect(0, 0, 640, 480);
      return;
    }
    const now = performance.now();
    this.screen.draw(g, now);
    if (this.screen instanceof GoldenScreen) return;
    this.drawAnim(g, this.exitBtn, EXIT_IDS.includes(this.hover));
    this.drawAnim(g, this.lockerBtn, this.hover === LOCKER_ID);
    if (this.refState === 1) this.refMovie?.draw(g);
    else if (this.refState === 4) g.drawImage(this.refStill, REF_STILL.x, REF_STILL.y);
  }
}
