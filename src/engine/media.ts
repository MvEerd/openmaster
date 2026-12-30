// Sound effects and QuickTime-derived movies.

import { Assets } from './assets';
import { QtVideo } from '../qt/video';

export class Sound {
  private loops = new Map<string, AudioBufferSourceNode>();
  constructor(private assets: Assets) {}

  async play(path: string, opts: { loop?: boolean; volume?: number } = {}): Promise<AudioBufferSourceNode> {
    const ctx = this.assets.ctx;
    if (ctx.state === 'suspended') await ctx.resume();
    const buf = await this.assets.sound(path);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = !!opts.loop;
    const gain = ctx.createGain();
    gain.gain.value = opts.volume ?? 1;
    src.connect(gain).connect(this.assets.out);
    src.start();
    if (opts.loop) {
      this.stop(path);
      this.loops.set(path, src);
    }
    return src;
  }

  /** Play and resolve when finished. */
  async playAndWait(path: string): Promise<void> {
    const src = await this.play(path);
    await new Promise<void>((r) => (src.onended = () => r()));
  }

  stop(path: string): void {
    this.loops.get(path)?.stop();
    this.loops.delete(path);
  }

  stopAll(): void {
    for (const k of [...this.loops.keys()]) this.stop(k);
  }
}

/** A movie drawn into the 640x480 frame at a rect; the last frame stays visible after it ends. */
export class Movie {
  readonly video: QtVideo;
  ended = false;
  private done: Promise<void>;

  constructor(
    assets: Assets,
    path: string,
    public x = 0,
    public y = 0,
    public w?: number,
    public h?: number,
    opts: { loop?: boolean; muted?: boolean } = {},
  ) {
    const v = new QtVideo();
    v.src = assets.url(path);
    v.loop = !!opts.loop;
    // Movie sound goes through the master output too; `muted` here is only for silent clips.
    const silent = !!opts.muted;
    v.muted = silent || assets.muted;
    const off = assets.onMute((m) => (v.muted = silent || m));
    v.addEventListener('emptied', off);
    this.video = v;
    this.done = new Promise((resolve, reject) => {
      v.addEventListener('ended', () => {
        this.ended = true;
        resolve();
      });
      v.addEventListener('error', () => reject(new Error(`movie failed: ${path}`)));
    });
  }

  async play(): Promise<void> {
    await this.video.play();
  }

  finished(): Promise<void> {
    return this.done;
  }

  stop(): void {
    this.video.pause();
    this.ended = true;
    this.video.removeAttribute('src');
    this.video.load(); // releases the decoder and fires 'emptied' (drops the mute listener)
  }

  draw(g: CanvasRenderingContext2D): void {
    const v = this.video;
    if (v.readyState < 2) return;
    g.drawImage(v.canvas, this.x, this.y, this.w ?? v.videoWidth, this.h ?? v.videoHeight);
  }
}
