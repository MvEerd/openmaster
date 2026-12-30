// Garage Command Centre (scene id 9), ported from Cybermas.exe (class vtable 0x491830).
// Live remote control of the brick, recording of 4 behaviour slots per program, a CD of 5 model
// disks with 9 user programs + 1 demo each, and download to the brick. See docs/garage.md.
//
// Exe functions: Activate FUN_00452a50, OnEvent FUN_00454e30 (input, live drive, recording),
// FUN_00457a80 (mouse actions), FUN_00455b40 (per-frame drawing), FUN_0045a950 (opening movies),
// FUN_00459e10 (text), FUN_0045acd0 (download).

import { Game, Scene } from '../engine/game';
import { Movie } from '../engine/media';
import { HitMask } from '../engine/widgets';
import { Flags } from '../engine/flags';
import { KEY_MAGENTA } from '../engine/assets';
import { playTrack } from '../engine/mousetrack';
import { Cmds } from '../brick/protocol';
import { Joystick } from '../engine/joystick';
import { Disk, MODELS, Program, STEP_LIMIT, downloadPlan, loadDisks, mapInputs, saveDisks } from '../garage/programs';

const DIR = 'garage/command';

// Overlay movie players (FUN_0040b470 rects in FUN_00452a50).
const RECT = {
  forward: [25, 235, 576, 216],
  cd: [266, 96, 219, 147],
  pbrick: [170, 208, 312, 192],
  top: [68, 41, 472, 173],
  tower: [417, 215, 113, 215],
  run: [271, 220, 248, 156], // +0x44 runbut
  contact1: [460, 215, 85, 105], // +0x3c no_contact01 / no_contactR01
  contact2: [260, 210, 70, 115], // +0x40 no_contact02 / no_contactR02
} as const;
const OPENING: [keyof typeof RECT, string][] = [
  ['cd', 'cd_open'],
  ['pbrick', 'pbrick'],
  ['tower', 'tower'],
  ['top', 'top'],
  ['forward', 'forward'],
];

// Per-slot art: wiring picture at (157,315) and blinking plug (FUN_004597d0 cases 8-11).
const SLOT_PIC = ['main', 'white', 'red', 'yellow'];
const SLOT_PLUG: [string, number, number][] = [
  ['mbl', 158, 414],
  ['wbl', 176, 315],
  ['rbl', 167, 348],
  ['ybl', 161, 382],
];
// "Slot has a program" highlight from sensorhigh.bmp (cases 0xc-0xf): src x,y,w and dest.
const SLOT_FULL: [number, number, number, number, number][] = [
  [1, 100, 38, 179, 417],
  [16, 1, 36, 194, 318],
  [10, 33, 36, 188, 350],
  [4, 67, 39, 182, 384],
];
// A battery reading below this (mV) plays the low-battery voice ga0452 (FUN_00454e30).
const LOW_BATTERY = 0x1450;

// Memory gauge columns in guages.bmp per slot (FUN_00459520).
const GAUGE_X = [120, 158, 44, 82];
// Font glyph x-offsets (FUN_00459e10): glyph i = char - 0x20; chars >= 0x70 are on the second row.
const FONT_X = [0, 7, 13, 20, 29, 38, 50, 60, 65, 71, 77, 85, 94, 99, 104, 109, 116, 126, 132, 141, 150, 160, 168, 178, 186, 195, 204, 209, 214, 223, 232, 241, 249, 249, 259, 267, 277, 286, 294, 301, 311, 320, 324, 331, 340, 348, 359, 368, 378, 386, 396, 404, 412, 421, 430, 440, 452, 460, 469, 478, 484, 492, 499, 506, 517, 524, 531, 538, 546, 554, 562, 568, 577, 586, 589, 595, 603, 606, 618, 626, 1, 9, 18, 23, 30, 37, 45, 52, 63, 70, 79, 87, 93, 98, 103, 103, 103, 112, 120];

interface Key {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  b1: boolean;
  b2: boolean;
}

export class CommandCentre implements Scene {
  private game!: Game;
  private img: Record<string, ImageBitmap> = {};
  private mask!: HitMask;
  private disks!: Disk[];

  // UI / program state (exe offsets in comments).
  private disk = 0; // +0xe58 CD position
  private listDemo = false; // +0xe60 viewing the demo list instead of user programs
  private index = 0; // +0xe56 selected program
  private slot = 0; // +0xe20 slot being recorded
  private recording = false; // +0xa4
  private editing = false; // +0xac name being typed
  private editName = '';
  private downloading = 0; // +0x6c frame counter while sending
  private opening = 0; // +0xe38 opening movie step
  private rotating = 0; // +0x124c CD noise animation
  private pressed = 0; // mask id under the mouse button (+0x11f8)
  private hover = 0;
  private movies = new Map<string, Movie>();

  // Contact with the brick (FUN_00454e30, FUN_00459b10).
  private contact = true; // +0x120c the brick answers
  private lost = false; // +0x1214 contact lost: no-contact art, ga0451 every minute, reconnect probing
  private lostShown = false; // +0x1254 the no_contact movies have played (the R movies follow on reconnect)
  private voiceAt = 0; // +0xe30 last status voice
  private battery = 0; // +0x1204 mV
  private batteryAt = 0; // +0xe2c
  private probing = false;
  private probeAt = 0;
  private voices = new Map<string, AudioBufferSourceNode | null>(); // sounds still playing (null while loading)

  // Live control (+0xe3c.. current speeds, +0xe48.. last sent, +0xe28 step start time).
  private keys: Key = { up: false, down: false, left: false, right: false, b1: false, b2: false };
  /** FUN_00452a50's joystick: +-0x7fff, saturation 9000, dead zone 1500. Buttons 0 / 1 are inputs 1 / 2. */
  private stick = new Joystick({ min: -0x7fff, max: 0x7fff, saturation: 9000, deadZone: 1500 });
  private stickIn = { x: 0, y: 0, b1: false, b2: false };
  private speeds: [number, number, number] = [0, 0, 0];
  private stepStart = performance.now();

  constructor(private request: (sceneId: number) => void) {}

  async enter(game: Game): Promise<void> {
    this.game = game;
    const a = game.assets;
    const plain = ['clear', 'inactive', 'noconn1', 'noconn2', 'totower', 'textmask', 'guages', 'flashes', 'quiz', 'exit', 'cdchrh', 'cdchlf', 'loop'];
    const magenta = ['arrowdn', 'arrowup', 'main', 'white', 'red', 'yellow', 'mbl', 'wbl', 'rbl', 'ybl', 'sensorhigh', 'noise1', 'noise2', 'noise3', ...MODELS];
    for (const n of plain) this.img[n] = await a.image(`${DIR}/${n}.bmp`, KEY_MAGENTA);
    for (const n of magenta) this.img[n] = await a.image(`${DIR}/${n}.bmp`, KEY_MAGENTA);
    this.img.font = await a.image(`${DIR}/font.bmp`, 0xbab190); // SetColorKey(0xbab190), COLORREF
    this.mask = await HitMask.load(a, `${DIR}/mask.bmp`);
    this.disks = loadDisks();
    // Activate probes the brick (FUN_00452a50): contact, then the battery level.
    this.contact = this.connected;
    this.batteryAt = performance.now();
    if (this.contact) this.readBattery();
    this.disk = Math.max(0, Math.min(4, Flags.get('Build_Model'))); // start on the model chosen in the Garage
    this.loadProgram();
    this.playOpening();
  }

  exit(): void {
    this.tutorial = false;
    for (const v of this.voices.values()) v?.stop();
    this.voices.clear();
    for (const m of this.movies.values()) m.stop();
    this.stopBrick();
    saveDisks(this.disks);
  }

  // ---- helpers ----

  private get program(): Program {
    const d = this.disks[this.disk];
    return this.listDemo ? d.demo[this.index] : d.user[this.index];
  }

  private list(): Program[] {
    const d = this.disks[this.disk];
    return this.listDemo ? d.demo : d.user;
  }

  private loadProgram() {
    this.editName = this.program.name;
  }

  private sound(name: string) {
    this.game.sound.play(`${DIR}/${name}.wav`);
  }

  /** A sound the scene can ask about (FUN_0040bf00 "still playing") and stop (FUN_0040bed0). */
  private voice(name: string) {
    if (this.voices.has(name)) return;
    this.voices.set(name, null);
    this.game.sound.play(`${DIR}/${name}.wav`).then(
      (src) => {
        if (!this.voices.has(name)) return src.stop();
        this.voices.set(name, src);
        src.addEventListener('ended', () => this.voices.get(name) === src && this.voices.delete(name));
      },
      () => this.voices.delete(name),
    );
  }

  private stopVoice(name: string) {
    this.voices.get(name)?.stop();
    this.voices.delete(name);
  }

  /**
   * Plays an overlay movie in one of the players. `hold` keeps the last frame (the opening); otherwise the
   * player is closed when the movie ends (the +0x1234 check in FUN_00455b40).
   */
  private movie(slot: keyof typeof RECT, name: string, hold = true): Movie | undefined {
    const path = this.game.assets.find(`${name}.mov`, DIR);
    if (!path) return undefined;
    const [x, y, w, h] = RECT[slot];
    this.movies.get(slot)?.stop();
    const m = new Movie(this.game.assets, path, x, y, w, h, { muted: false });
    this.movies.set(slot, m);
    m.play().catch(() => this.closeMovie(slot, m));
    if (!hold) m.finished().then(() => this.closeMovie(slot, m), () => this.closeMovie(slot, m));
    return m;
  }

  private closeMovie(slot: string, m?: Movie) {
    const cur = this.movies.get(slot);
    if (!cur || (m && cur !== m)) return;
    cur.stop();
    this.movies.delete(slot);
  }

  private get connected(): boolean {
    return this.game.brick.state !== 'disconnected';
  }

  // ---- opening (FUN_0045a950): five overlay movies in sequence, each keeping its last frame ----

  private async playOpening() {
    this.opening = 1;
    for (const [slot, name] of OPENING) {
      if (!this.opening) return;
      const m = this.movie(slot, name);
      if (m) await m.finished().catch(() => {});
    }
    this.finishOpening();
  }

  private finishOpening() {
    if (!this.opening) return;
    this.opening = 0;
    for (const [slot] of OPENING) {
      this.movies.get(slot)?.stop();
      this.movies.delete(slot);
    }
    // FUN_0045ac90: the first visit plays the help narration.
    if (!Flags.get('Command.FirstRun')) {
      Flags.set('Command.FirstRun', 1);
      this.help();
    }
  }

  /** The help narration is running with its recorded pointer path. */
  private tutorial = false;

  private help() {
    // FUN_0045a840: ga0410.wav with the recorded pointer path ga0410.txt (the .mt format, mousetrack.ts).
    // A click or Space stops it (the track player FUN_0041bf90). FUN_00459d10 reads the track's mark every
    // frame: at 'A' (record 1406, 139.2 s in) runbut.mov plays in player +0x44. The player is closed when
    // the movie ends or the narration stops.
    if (this.tutorial) return;
    this.tutorial = true;
    const mark = (m: number) => {
      if (m === 0x41) this.movie('run', 'runbut', false);
    };
    playTrack(this.game, `${DIR}/ga0410.wav`, `${DIR}/ga0410.txt`, () => !this.tutorial, mark).then(() => {
      this.tutorial = false;
      this.closeMovie('run');
    });
  }

  // ---- contact with the brick (FUN_00454e30 tick, FUN_00459b10 reconnect) ----

  private readBattery() {
    this.game.brick.battery().then((mv) => {
      if (mv === null) this.contact = false; // FUN_0041d390 < 0
      else this.battery = mv;
    });
  }

  /**
   * FUN_00459b10 runs while there's no contact. Its first step raises +0x1214 (no-contact art, voice and
   * movies); then it walks the link checks, one per frame, until the brick answers, which clears +0x1214.
   */
  private probe(now: number) {
    this.lost = true;
    if (this.probing || !this.connected || now - this.probeAt < 500) return;
    this.probing = true;
    this.probeAt = now;
    this.game.brick.alive().then((ok) => {
      this.probing = false;
      if (!ok || this.contact) return;
      this.contact = true;
      this.lost = false;
      this.batteryAt = performance.now();
      this.readBattery();
    });
  }

  private checkContact(now: number) {
    if (!this.contact) this.probe(now);
    // Battery every 240 s while in contact.
    if (this.contact && now - this.batteryAt > 240000) {
      this.batteryAt = now;
      this.readBattery();
    }
    // Status voices. In contact the check runs every frame, so ga0452 (low battery) restarts whenever it
    // ends. Without contact ga0451 ("no contact") plays once a minute. ga0450 is loaded but never played.
    if (!this.lost) this.voiceAt = 0;
    if (now - this.voiceAt > 60000) {
      this.voiceAt = now;
      if (this.lost) this.voice('ga0451');
      else if (this.battery > 0 && this.battery < LOW_BATTERY && this.contact && !this.voices.has('ga0451')) this.voice('ga0452');
      if (!this.lost) this.voiceAt = 0;
    }
    // Connection-state movies over the two antennas (brick and tower): they droop when contact is lost and
    // stand up again (the R movies) when it returns. The drooped noconn art stays in between.
    if (this.lost && !this.lostShown) {
      this.movie('contact1', 'no_contact01', false);
      this.movie('contact2', 'no_contact02', false);
      this.lostShown = true;
    }
    if (this.contact) {
      if (this.lostShown) {
        this.movie('contact1', 'no_contactR01', false);
        this.movie('contact2', 'no_contactR02', false);
        this.lostShown = false;
      }
    } else {
      // No contact: recording stops (+0xa4 = 0) and record.wav is cut.
      this.recording = false;
      this.stopVoice('record');
    }
  }

  /** Clicks that need the brick play ga0451 while contact is lost (FUN_00457a80). */
  private noContactVoice() {
    if (this.lost) this.voice('ga0451');
  }

  // ---- live control (FUN_00454e30) ----

  private updateDrive() {
    const k = this.keys;
    const j = this.stickIn;
    // Held arrows win over the joystick; the exe keeps whichever wrote X / Y last.
    const x = k.left || k.right ? (k.right ? 0x7fff : 0) - (k.left ? 0x7fff : 0) : j.x;
    const y = k.up || k.down ? (k.down ? 0x7fff : 0) - (k.up ? 0x7fff : 0) : j.y;
    const next = mapInputs(this.disks[this.disk], x, y, k.b1 || j.b1, k.b2 || j.b2);
    if (next.every((v, i) => v === this.speeds[i])) return;

    // Recording: each change closes a step [A, B, C, tenths of a second] (unless we were standing still).
    const now = performance.now();
    if (this.recording && this.speeds.some((v) => v !== 0)) {
      const slot = this.program.slots[this.slot];
      slot.push(this.speeds[0], this.speeds[1], this.speeds[2], Math.min(255, Math.round((now - this.stepStart) / 100)));
      if (slot.length > STEP_LIMIT) this.stopRecording();
    }
    this.stepStart = now;
    this.speeds = next;
    this.sendSpeeds();
  }

  private sendSpeeds() {
    if (!this.contact || !this.connected) return;
    const [a, b, c] = this.speeds;
    const brick = this.game.brick;
    // FUN_0041df60: a Drive the brick doesn't acknowledge drops the contact.
    brick.send(Cmds.drive(a, b)).then((r) => r === null && (this.contact = false));
    if (c === 0) brick.send(Cmds.off('2'));
    else {
      brick.send(c > 0 ? Cmds.fwd('2') : Cmds.rwd('2'));
      brick.send(Cmds.on('2'));
      brick.send(Cmds.power('2', 2, Math.abs(c)));
    }
  }

  private stopBrick() {
    if (!this.connected) return;
    const brick = this.game.brick;
    brick.send(Cmds.stopAllTasks());
    brick.send(Cmds.drive(0, 0));
    brick.send(Cmds.off('2'));
  }

  private startRecording(slot: number) {
    // FUN_00457a80 ids 16-19: stop everything, clear the slot, start a new recording.
    this.stopBrick();
    this.slot = slot;
    this.program.slots[slot] = [99, 99, 99, 99];
    this.recording = true;
    this.stepStart = performance.now();
    this.voice('record');
  }

  private stopRecording() {
    this.recording = false;
    saveDisks(this.disks);
    this.download();
  }

  // ---- download (FUN_0045acd0) ----

  private async download() {
    if (this.downloading) return;
    if (!this.contact || !this.connected) return this.noContactVoice();
    this.downloading = 1;
    this.sound('static');
    const brick = this.game.brick;
    let ok = brick.state === 'unlocked' || (await brick.unlock());
    for (const cmd of ok ? downloadPlan(this.program) : []) {
      const r = await brick.send(cmd, 1500);
      if (!r || (cmd.reply === 2 && r[1] !== 0)) {
        ok = false;
        break;
      }
    }
    this.downloading = 0;
    if (!ok) this.contact = false; // FUN_0045acd0 drops +0x120c when the brick doesn't take the download
  }

  // ---- mouse (FUN_00457a80): an action fires when press and release land on the same id ----

  mouseMove(x: number, y: number): void {
    this.hover = this.mask.at(x, y);
    this.game.setCursor(this.hover >= 16 && this.hover <= 29 ? 2 : 1);
  }

  mouseDown(x: number, y: number): void {
    if (this.tutorial) {
      this.tutorial = false;
      return;
    }
    if (this.opening) {
      this.finishOpening(); // a click skips the opening (FUN_0045a950)
      return;
    }
    this.pressed = this.mask.at(x, y);
    if (this.editing && this.pressed !== 25) this.commitName();
  }

  mouseUp(x: number, y: number): void {
    const id = this.mask.at(x, y);
    const p = this.pressed;
    this.pressed = 0;
    if (!id || id !== p || this.downloading) return;
    this.click(id);
  }

  private click(id: number) {
    switch (id) {
      case 16:
      case 17:
      case 18:
      case 19: {
        if (this.listDemo) return this.sound('loop'); // demos are read-only
        if (!this.contact) return this.noContactVoice(); // LAB_0045815a: no recording without the brick
        const slot = id - 16;
        if (this.recording && this.slot === slot) this.stopRecording();
        else this.startRecording(slot);
        return;
      }
      case 20: // download everything
        if (this.recording) this.stopRecording();
        else this.download();
        return;
      case 21:
      case 22: // rotate the CD to the next / previous model disk
        if (this.recording) return;
        this.sound('click');
        saveDisks(this.disks);
        this.disk = (this.disk + (id === 21 ? 1 : 4)) % 5;
        this.index = Math.min(this.index, this.list().length - 1);
        this.loadProgram();
        this.rotating = 1;
        this.movie('cd', id === 21 ? 'cd_rotateb' : 'cd_rotate')
          ?.finished()
          .then(() => (this.rotating = 0));
        return;
      case 23:
      case 24: {
        // Scroll the program list; it wraps from the user programs into the demo and back.
        if (this.recording) return;
        this.sound(id === 23 ? 'clickdown' : 'clickup');
        const d = this.disks[this.disk];
        const n = this.listDemo ? d.demo.length : d.user.length;
        if (id === 23) {
          if (this.index < n - 1) this.index++;
          else {
            this.index = 0;
            this.listDemo = !this.listDemo;
          }
        } else if (this.index > 0) this.index--;
        else {
          this.listDemo = !this.listDemo;
          this.index = (this.listDemo ? d.demo.length : d.user.length) - 1;
        }
        this.loadProgram();
        return;
      }
      case 25: // edit the program name
        if (this.listDemo || this.recording) return this.sound('loop');
        this.sound('click');
        this.editing = true;
        if (/^\d: \.\.\.$/.test(this.editName.trim())) this.editName = this.editName.slice(0, 3);
        return;
      case 26: // loop on/off, then re-send (ignored without contact)
        if (!this.contact) return;
        this.program.loop = !this.program.loop;
        saveDisks(this.disks);
        if (!this.recording) this.download();
        return;
      case 28:
        this.help();
        return;
      case 29: // exit back to the Garage
        this.stopBrick();
        saveDisks(this.disks);
        this.request(10);
        return;
    }
  }

  private commitName() {
    this.editing = false;
    this.program.name = (this.editName.trimEnd() || this.program.name).slice(0, 40);
    saveDisks(this.disks);
  }

  // ---- keyboard: arrows steer, Ctrl / Alt drive motor C, Esc leaves (FUN_00454b90) ----

  keyDown(e: KeyboardEvent): void {
    if (this.tutorial && e.key === ' ') {
      this.tutorial = false;
      return;
    }
    if (this.editing) {
      e.preventDefault();
      if (e.key === 'Enter' || e.key === 'Escape') this.commitName();
      else if (e.key === 'Backspace') this.editName = this.editName.slice(0, -1);
      else if (e.key.length === 1 && this.editName.length < 40) this.editName += e.key;
      return;
    }
    if (e.key === 'Escape') {
      this.stopBrick();
      saveDisks(this.disks);
      this.request(10);
      return;
    }
    if (e.key === ' ' && this.opening) this.finishOpening();
    if (this.setKey(e, true)) e.preventDefault();
  }

  keyUp(e: KeyboardEvent): void {
    this.setKey(e, false);
  }

  private setKey(e: KeyboardEvent, down: boolean): boolean {
    const map: Record<string, keyof Key> = {
      ArrowUp: 'up',
      ArrowDown: 'down',
      ArrowLeft: 'left',
      ArrowRight: 'right',
      Control: 'b1',
      Alt: 'b2',
    };
    const k = map[e.key];
    if (!k || this.opening) return false;
    if (this.keys[k] === down) return true;
    this.keys[k] = down;
    this.updateDrive();
    return true;
  }

  /** FUN_00454e30: a moved stick sets X / Y; a pressed button holds input 1 / 2 until a button comes up. */
  private pollStick() {
    const s = this.stick;
    s.poll();
    if (this.opening || this.editing) return;
    const j = this.stickIn;
    let changed = s.xChanged || s.yChanged;
    j.x = s.x;
    j.y = s.y;
    if (s.pressed(0)) j.b1 = changed = true;
    if (s.pressed(1)) j.b2 = changed = true;
    if ((s.released(0) || s.released(1)) && (j.b1 || j.b2)) {
      j.b1 = j.b2 = false;
      changed = true;
    }
    if (changed) this.updateDrive();
  }

  // ---- per frame ----

  update(): void {
    const now = performance.now();
    this.pollStick();
    if (this.downloading) this.downloading++;
    // FUN_00454e30 returns early during the opening, the help narration and a download.
    if (this.opening || this.tutorial || this.downloading) return;
    this.checkContact(now);
  }

  // ---- drawing (FUN_00455b40) ----

  draw(g: CanvasRenderingContext2D): void {
    const now = performance.now();
    const blink500 = Math.floor(now / 500) % 2 === 1;
    g.drawImage(this.opening ? this.img.clear : this.img.inactive, 0, 0);
    // Drooped antennas while contact is lost, under the movie players (not during the help).
    if (this.lost && !this.opening && !this.tutorial) {
      g.drawImage(this.img.noconn1, 262, 209);
      g.drawImage(this.img.noconn2, 453, 214);
    }
    for (const m of this.movies.values()) m.draw(g);
    if (this.opening) return;

    // Pressed-button art (FUN_004597d0 cases 1-6).
    const held: Record<number, [string, number, number]> = {
      28: ['quiz', 515, 173],
      29: ['exit', 568, 172],
      23: ['arrowdn', 482, 58],
      24: ['arrowup', 459, 58],
      21: ['cdchrh', 382, 135],
      22: ['cdchlf', 317, 137],
    };
    const h = held[this.pressed];
    if (h && this.pressed === this.hover) g.drawImage(this.img[h[0]], h[1], h[2]);

    const p = this.program;
    if (this.recording) {
      g.drawImage(this.img[SLOT_PIC[this.slot]], 157, 315);
      if (blink500) {
        const [n, x, y] = SLOT_PLUG[this.slot];
        g.drawImage(this.img[n], x, y);
      }
    } else if (blink500) {
      p.slots.forEach((s, i) => {
        if (s.length <= 4) return;
        const [sx, sy, w, dx, dy] = SLOT_FULL[i];
        g.drawImage(this.img.sensorhigh, sx, sy, w, 31, dx, dy, w, 31);
      });
    }
    if (this.downloading) {
      g.drawImage(this.img.totower, 334, 366);
      const f = Math.floor(this.downloading / 3) % 9;
      g.drawImage(this.img.flashes, 0, f * 96, 250, 96, 264, 170, 250, 96);
    }
    if (p.loop && Math.floor(now / 1000) % 2 === 1) g.drawImage(this.img.loop, 196, 424);

    // Memory gauges: one column per slot, (ints - 4) * 0.345 rows, drawn upward from y=434.
    let y = 0x1b2;
    [0, 3, 2, 1].forEach((i) => {
      const rows = Math.max(0, Math.floor((p.slots[i].length - 4) * 0.3448276));
      const srcY = y - (this.downloading ? 0x120 : 0x16d);
      if (rows > 0) g.drawImage(this.img.guages, GAUGE_X[i], srcY - rows + 1, 0x1b, rows, 0x14e, y - rows + 1, 0x1b, rows);
      y -= rows;
    });

    // Model picture on the CD (or static while it rotates).
    if (this.rotating) {
      const noise = ['noise1', 'noise2', 'noise3'][Math.floor(now / 80) % 3];
      g.drawImage(this.img[noise], 63, 277);
    } else g.drawImage(this.img[MODELS[this.disk]], 63, 277);

    // Program list: previous / current (editable) / next names.
    const list = this.list();
    const name = (i: number, demo: boolean) => {
      const d = this.disks[this.disk];
      const arr = demo ? d.demo : d.user;
      return arr[i]?.name ?? '';
    };
    const prevIdx = this.index > 0 ? [this.index - 1, this.listDemo] : [(this.listDemo ? this.disks[this.disk].user : this.disks[this.disk].demo).length - 1, !this.listDemo];
    const nextIdx = this.index < list.length - 1 ? [this.index + 1, this.listDemo] : [0, !this.listDemo];
    this.text(g, 0x82, 0x23, name(prevIdx[0] as number, prevIdx[1] as boolean));
    this.text(g, 0x6a, 0x57, this.editing ? this.editName : p.name, this.editing && blink500);
    this.text(g, 0x52, 0x93, name(nextIdx[0] as number, nextIdx[1] as boolean));
    g.drawImage(this.img.textmask, 0x4e, 0x1a);
  }

  /** Bitmap font from font.bmp (FUN_00459e10). */
  private text(g: CanvasRenderingContext2D, x: number, y: number, s: string, cursor = false) {
    for (const ch of s.slice(0, 40)) {
      const c = ch.charCodeAt(0);
      if (c < 0x20 || c - 0x20 + 1 >= FONT_X.length) {
        x += 6;
        continue;
      }
      const i = c - 0x20;
      const x0 = FONT_X[i];
      const x1 = c === 0x6f ? x0 + 7 : FONT_X[i + 1];
      const [y0, y1] = c > 0x6f ? [17, 33] : [0, 16];
      const w = Math.max(0, x1 - x0);
      if (w) g.drawImage(this.img.font, x0, y0, w, y1 - y0, x, y, w, y1 - y0);
      x += w;
    }
    if (cursor) g.drawImage(this.img.font, 0, 17, 1, 15, x, y, 1, 15);
  }
}
