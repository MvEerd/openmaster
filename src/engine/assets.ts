// Asset access over the imported game (see src/import). Paths are case-insensitive and use '\' like
// the original, e.g. "area15\gfx\mask.bmp". The files are the disc's own: BMP, WAV and QuickTime
// movies are decoded here in the browser.

import { Bitmap, decodeBmp } from '../formats/bmp';
import { Config } from '../formats/ini';
import { decodeWav } from '../formats/wav';
import { GameStore } from '../import/store';
import { parseMovie } from '../qt/mov';
import { decodeAudioTrack } from '../qt/audio';
import { QtVideo } from '../qt/video';

/** Thrown by Assets.init when no disc has been imported in this browser yet. */
export class NoGameError extends Error {
  constructor() {
    super('No game data: import your CyberMaster disc first.');
  }
}

/** Colour keys as the exe passes them to Surface::SetColorKey (vtable +0x18): COLORREF 0x00BBGGRR. */
export const KEY_RED = 0x0000ff;
export const KEY_MAGENTA = 0xff00ff;

/** Make pixels of the key colour transparent. Most of the game's sprites and overlays use pure red. */
export function applyKey(rgba: Uint8ClampedArray, key: number | null = KEY_RED): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba);
  if (key === null) return out;
  const r = key & 0xff, g = (key >> 8) & 0xff, b = (key >> 16) & 0xff;
  for (let i = 0; i < out.length; i += 4) {
    if (out[i] === r && out[i + 1] === g && out[i + 2] === b) out[i + 3] = 0;
  }
  return out;
}

export function norm(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.?\//, '').toLowerCase();
}

export function join(...parts: string[]): string {
  return norm(parts.filter(Boolean).join('/')).replace(/\/+/g, '/');
}

export class Assets {
  private files = new Set<string>();
  private store!: GameStore;
  private bitmaps = new Map<string, Promise<Bitmap>>();
  private images = new Map<string, Promise<ImageBitmap>>();
  private audio = new Map<string, Promise<AudioBuffer>>();
  readonly ctx = new AudioContext();
  /** Master output for all game audio (sound effects, music); movies follow `muted` too. */
  readonly out: GainNode;
  muted = false;
  private muteListeners: ((muted: boolean) => void)[] = [];

  constructor() {
    this.out = this.ctx.createGain();
    this.out.connect(this.ctx.destination);
    QtVideo.audio = { ctx: this.ctx, out: this.out };
    QtVideo.load = (src) => this.bytes(src);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.out.gain.value = muted ? 0 : 1;
    for (const f of this.muteListeners) f(muted);
  }

  onMute(f: (muted: boolean) => void): () => void {
    this.muteListeners.push(f);
    return () => (this.muteListeners = this.muteListeners.filter((g) => g !== f));
  }

  async init(): Promise<void> {
    const store = await GameStore.open();
    if (!store) throw new NoGameError();
    this.store = store;
    this.files = new Set(store.paths);
  }

  /** Locate a file by bare name (the exe often builds paths from a per-scene directory). */
  find(name: string, under = ''): string | undefined {
    const want = '/' + norm(name);
    const prefix = norm(under);
    for (const f of this.files) if (f.startsWith(prefix) && ('/' + f).endsWith(want)) return f;
    return undefined;
  }

  has(path: string): boolean {
    return this.files.has(norm(path));
  }

  /** The name a movie player loads; resolved through bytes(). */
  url(path: string): string {
    return norm(path);
  }

  bytes(path: string): Promise<ArrayBuffer> {
    return this.store.read(norm(path));
  }

  async text(path: string): Promise<string> {
    return new TextDecoder('latin1').decode(await this.bytes(path));
  }

  async config(path: string): Promise<Config> {
    return Config.parse(await this.text(path));
  }

  bitmap(path: string): Promise<Bitmap> {
    const p = norm(path);
    let b = this.bitmaps.get(p);
    if (!b) {
      b = this.bytes(p).then(decodeBmp);
      this.bitmaps.set(p, b);
    }
    return b;
  }

  image(path: string, key: number | null = KEY_RED): Promise<ImageBitmap> {
    const p = norm(path);
    const cacheKey = `${p}#${key}`;
    let i = this.images.get(cacheKey);
    if (!i) {
      i = this.bitmap(p).then((b) => createImageBitmap(new ImageData(applyKey(b.rgba, key), b.width, b.height)));
      this.images.set(cacheKey, i);
    }
    return i;
  }

  sound(path: string): Promise<AudioBuffer> {
    const p = norm(path);
    let a = this.audio.get(p);
    if (!a) {
      a = this.bytes(p).then((buf) => this.decodeSound(p, buf));
      this.audio.set(p, a);
    }
    return a;
  }

  /** WAV (PCM or IMA ADPCM) or the sound track of a QuickTime movie; a few ".wav" files are movies. */
  private async decodeSound(path: string, buf: ArrayBuffer): Promise<AudioBuffer> {
    const bytes = new Uint8Array(buf);
    let pcm = decodeWav(bytes);
    if (!pcm) {
      try {
        const movie = parseMovie(bytes);
        if (movie.audio) pcm = decodeAudioTrack(bytes, movie.audio);
      } catch {
        /* not a movie either */
      }
    }
    if (!pcm || !pcm.channels[0]?.length) return this.ctx.decodeAudioData(buf).catch(() => Promise.reject(new Error(`unsupported sound: ${path}`)));
    const out = this.ctx.createBuffer(pcm.channels.length, pcm.channels[0].length, pcm.rate);
    pcm.channels.forEach((c, i) => out.copyToChannel(c, i));
    return out;
  }
}
