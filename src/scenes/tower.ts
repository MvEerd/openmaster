// LEGO Tower (scene id 11), ported from Cybermas.exe. Setup FUN_0045bd90, frame FUN_0045c430 (a state
// machine at this+0xd4). The tower is a panorama of 18 positions (this+0xdc): qtNN.mov turns from
// position NN-1 to NN, played forward to turn right and backward to turn left (FUN_0045d380 /
// FUN_0045d3b0 / FUN_0045d400). Most positions show a product; clicking it lowers a screen
// (screendn.mov) that plays its advert (FUN_0045d8c0, FUN_0045d560).
//
//  0  first visit or StepOnIt off: ltentry.mov (FUN_0045d0e0) -> 1 -> 3; ambient.mov loops as sound
//  3  the panorama. Masks: position 0 tower\mask2 (1 back to the City), 9 tower\mask3 (1 the LEGO web
//     site), else tower\mask (1 the product). 4 / 5 turn left / right everywhere.
//  4  waiting for a turn to finish
//  5  back to the City (scene 4)
//  6  screendn.mov, then 7
//  7  the advert on the lowered screen (400x200 at 119,124); mask 2 back up, 3 play / pause with the
//     playdn.bmp button at (422,334) blinking while it plays
//  8-10 www.mov, then the original opens http://www.lego.com/cybermaster/ in the browser
//  11 back from the browser

import { Game, Scene } from '../engine/game';
import { Movie } from '../engine/media';
import { HitMask } from '../engine/widgets';
import { Flags } from '../engine/flags';
import { QtVideo } from '../qt/video';

const DIR = 'tower';
const POSITIONS = 18;
const FPS = 15;
const SITE = 'http://www.lego.com/cybermaster/';
/** FUN_0045d560: advert per position (0 and 9 have none). */
const ADS: Record<number, string> = {
  1: 'ad8417', 2: 'ad8414', 3: 'st8299', 4: 'ad8408', 5: 'ad8735', 6: 'ad8480', 7: 'truck', 8: 'space',
  10: 'car', 11: 'ad8479', 12: 'ad8462', 13: 'ad8459', 14: 'ad8456', 15: 'ad8443', 16: 'ad8437', 17: 'ad8428',
};
const AD_RECT = { x: 0x77, y: 0x7c, w: 0x18c, h: 0xc5 };
const PLAY_BTN = { x: 0x1a6, y: 0x14e, w: 0x42, h: 0x24 };

export class Tower implements Scene {
  private game!: Game;
  private masks: Record<string, HitMask> = {};
  private playBtn!: ImageBitmap;
  private state = -1;
  private pos = 0; // +0xdc
  private view?: QtVideo; // +0x20: the panorama / lowered screen
  private turn = 0; // direction of the turn in progress
  private full?: Movie; // +0x24: full-screen movies
  private ad?: Movie; // +0x28
  private ambient?: AudioBufferSourceNode;
  private mouse = { x: 0, y: 0, clicked: false };
  private blink = 0;
  private blinkOn = false;
  private last = 0;

  constructor(private request: (sceneId: number) => void) {}

  async enter(game: Game): Promise<void> {
    this.game = game;
    for (const m of ['mask', 'mask2', 'mask3']) this.masks[m] = await HitMask.load(game.assets, `${DIR}/${m}.bmp`);
    this.playBtn = await game.assets.image(`${DIR}/playdn.bmp`, null);
    this.last = performance.now();
    // State 0: ltentry.mov on the first visit or without StepOnIt.
    if (!Flags.get('Tower.FirstRun') || !Flags.get('StepOnIt')) {
      Flags.set('Tower.FirstRun', 1);
      this.playFull('ltentry');
      this.state = 1;
    } else this.toPanorama();
  }

  exit(): void {
    this.full?.stop();
    this.ad?.stop();
    this.ambient?.stop();
    this.disposeView();
  }

  private playFull(name: string) {
    this.full?.stop();
    const path = this.game.assets.find(`${name}.mov`, DIR);
    this.full = path ? new Movie(this.game.assets, path, 0, 0, 640, 480) : undefined;
    this.full?.play().catch(() => (this.full = undefined));
    this.game.setCursor('none');
  }

  private async startAmbient() {
    if (this.ambient) return;
    // ambient.mov is loaded as a sound (FUN_0040c280) and looped.
    const buf = await this.game.assets.sound(`${DIR}/ambient.mov`).catch(() => null);
    if (!buf || this.ambient) return;
    const src = this.game.assets.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(this.game.assets.out);
    src.start();
    this.ambient = src;
  }

  private disposeView() {
    if (!this.view) return;
    this.view.pause();
    this.view.removeAttribute('src');
    this.view.load();
    this.view = undefined;
  }

  /** Load a full-screen clip into the panorama player, at its start or end. */
  private loadView(name: string, atEnd: boolean): Promise<QtVideo> {
    this.disposeView();
    const v = new QtVideo();
    v.src = this.game.assets.url(`${DIR}/${name}.mov`);
    v.muted = true;
    this.view = v;
    return new Promise((resolve) => {
      v.addEventListener(
        'loadeddata',
        () => {
          if (atEnd) v.currentTime = Math.max(0, v.duration - 0.5 / FPS);
          resolve(v);
        },
        { once: true },
      );
      v.addEventListener('error', () => resolve(v), { once: true });
    });
  }

  private qt(i: number) {
    return `qt${String(i + 1).padStart(2, '0')}`;
  }

  /** State 3 at the current position: the first frame of its qt clip. */
  private async toPanorama() {
    this.full?.stop();
    this.full = undefined;
    this.ad?.stop();
    this.ad = undefined;
    this.state = 3;
    this.game.setCursor(1);
    this.startAmbient();
    await this.loadView(this.qt(this.pos), false);
  }

  /** FUN_0045d380 / FUN_0045d3b0: turn one position right (+1) or left (-1). */
  private async startTurn(dir: number) {
    this.state = 4;
    this.turn = dir;
    if (dir > 0) {
      const v = this.view ?? (await this.loadView(this.qt(this.pos), false));
      v.currentTime = 0;
      v.play().catch(() => {});
    } else {
      this.pos = (this.pos + POSITIONS - 1) % POSITIONS;
      await this.loadView(this.qt(this.pos), true);
    }
  }

  private async finishTurn() {
    if (this.turn > 0) this.pos = (this.pos + 1) % POSITIONS;
    this.turn = 0;
    await this.toPanorama();
  }

  /** FUN_0045d8c0: lower the screen (screendn.mov unless StepOnIt), then the advert. */
  private async lowerScreen() {
    if (!Flags.get('StepOnIt')) {
      this.playFull('screendn');
      this.state = 6;
    } else {
      await this.loadView('screendn', true);
      this.startAd();
    }
  }

  private async startAd() {
    this.full?.stop();
    this.full = undefined;
    if (this.state === 6) await this.loadView('screendn', true);
    this.state = 7;
    this.game.setCursor(1);
    const name = ADS[this.pos];
    const path = name && this.game.assets.find(`${name}.mov`, DIR);
    this.ad = path ? new Movie(this.game.assets, path, AD_RECT.x, AD_RECT.y, AD_RECT.w, AD_RECT.h) : undefined;
    this.ad?.play().catch(() => (this.ad = undefined));
    this.blink = 0;
    this.blinkOn = false;
  }

  private openSite() {
    // State 10: the original closes the tower link and starts the default browser on the LEGO site.
    this.ambient?.stop();
    this.ambient = undefined;
    window.open(SITE, '_blank', 'noopener');
    this.toPanorama();
  }

  update(): void {
    const now = performance.now();
    const dt = now - this.last;
    this.last = now;
    const { x, y, clicked } = this.mouse;
    this.mouse.clicked = false;
    switch (this.state) {
      case 1: // ltentry
      case 6: // screendn
      case 9: // www
        if (!this.full || this.full.ended || (clicked && this.state !== 6)) {
          if (this.state === 1) this.toPanorama();
          else if (this.state === 6) this.startAd();
          else this.openSite();
        }
        return;
      case 3: {
        const mask = this.pos === 0 ? this.masks.mask2 : this.pos === 9 ? this.masks.mask3 : this.masks.mask;
        const id = mask.at(x, y);
        // Cursor kinds from FUN_0045c430: 11 / 12 point left / right at the edges, 2 over a hotspot.
        this.game.setCursor(id === 4 ? 0xb : id === 5 ? 0xc : id === 1 ? 2 : 1);
        if (!clicked) return;
        if (id === 4) this.startTurn(-1);
        else if (id === 5) this.startTurn(1);
        else if (id === 1) {
          if (this.pos === 0) {
            this.state = 5;
            this.request(4);
          } else if (this.pos === 9) {
            if (Flags.get('StepOnIt')) this.openSite();
            else {
              this.playFull('www');
              this.state = 9;
            }
          } else this.lowerScreen();
        }
        return;
      }
      case 4: {
        const v = this.view;
        if (!v) return;
        if (this.turn > 0) {
          if (v.ended || v.currentTime >= v.duration - 0.5 / FPS) this.finishTurn();
        } else {
          v.currentTime = Math.max(0, v.currentTime - dt / 1000);
          if (v.currentTime <= 0.5 / FPS) this.finishTurn();
        }
        return;
      }
      case 7: {
        const id = this.masks.mask.at(x, y);
        this.game.setCursor(id === 2 || id === 3 ? 2 : 1);
        // The play button blinks every 10 frames while the advert runs.
        if (this.ad && !this.ad.video.paused && !this.ad.ended) {
          if (++this.blink > 10) {
            this.blink = 0;
            this.blinkOn = !this.blinkOn;
          }
        } else this.blinkOn = true;
        if (!clicked) return;
        if (id === 2) this.toPanorama();
        else if (id === 3 && this.ad) {
          const v = this.ad.video;
          if (this.ad.ended) {
            this.ad.ended = false;
            v.currentTime = 0;
            v.play();
          } else if (v.paused) v.play();
          else v.pause();
        }
        return;
      }
    }
  }

  mouseMove(x: number, y: number): void {
    this.mouse.x = x;
    this.mouse.y = y;
  }

  mouseDown(x: number, y: number): void {
    this.mouse = { x, y, clicked: true };
  }

  keyDown(e: KeyboardEvent): void {
    if (e.key === 'Escape') this.request(2);
    else if (this.full) this.mouse.clicked = true;
  }

  draw(g: CanvasRenderingContext2D): void {
    if (this.full && this.full.video.readyState >= 2) {
      this.full.draw(g);
      return;
    }
    if (this.view && this.view.readyState >= 2) g.drawImage(this.view.canvas, 0, 0, 640, 480);
    if (this.state === 7) {
      this.ad?.draw(g);
      g.drawImage(this.playBtn, 0, this.blinkOn ? 0 : PLAY_BTN.h, PLAY_BTN.w, PLAY_BTN.h, PLAY_BTN.x, PLAY_BTN.y, PLAY_BTN.w, PLAY_BTN.h);
    }
  }
}
