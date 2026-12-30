// A QuickTime movie player with the small slice of the HTMLVideoElement interface the engine uses.
// It decodes the original 1998 codecs itself, so a disc can be played without converting anything.
// Draw `canvas` where a <video> would have been drawn.

import { parseMovie } from './mov.ts';
import type { VideoTrack } from './mov.ts';
import { createDecoder } from './decoder.ts';
import type { FrameDecoder } from './decoder.ts';
import { decodeAudioTrack } from './audio.ts';

type Handler = () => void;

interface Layer {
  track: VideoTrack;
  /** Null for still-image tracks, whose pictures are in `stills`. */
  decoder: FrameDecoder | null;
  stills?: (ImageBitmap | null)[];
  /** Index of the sample the decoder last produced, -1 before the first. */
  at: number;
  desc: number;
  rgba: Uint8ClampedArray;
  image: ImageData;
  /** QuickTime Animation overlays use pure red as their transparent colour, like the game's sprites. */
  keyed: boolean;
}

interface Frame {
  time: number;
  layer: number;
  sample: number;
}

const playing = new Set<QtVideo>();
let ticking = false;
function pump(): void {
  for (const v of [...playing]) v.tick();
}
function startTicking(): void {
  if (ticking) return;
  ticking = true;
  const loop = () => {
    pump();
    if (playing.size) requestAnimationFrame(loop);
    else ticking = false;
  };
  requestAnimationFrame(loop);
}
// Animation frames stop in a hidden tab; keep movies (and their 'ended' events) moving regardless.
if (typeof setInterval === 'function') setInterval(() => playing.size && typeof document !== 'undefined' && document.hidden && pump(), 250);

export class QtVideo {
  /** Supplies a movie's bytes; set by the asset layer. */
  static load: (src: string) => Promise<ArrayBuffer> = async (src) => {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`missing movie: ${src}`);
    return res.arrayBuffer();
  };
  /** Where movie sound goes; set by the asset layer. */
  static audio: { ctx: AudioContext; out: AudioNode } | null = null;

  readonly canvas: HTMLCanvasElement = document.createElement('canvas');
  private g = this.canvas.getContext('2d')!;
  readyState = 0;
  paused = true;
  ended = false;
  loop = false;
  preload = 'auto';
  playsInline = true;
  videoWidth = 0;
  videoHeight = 0;
  duration = NaN;
  error: Error | null = null;

  private source = '';
  private generation = 0;
  private listeners = new Map<string, Set<{ fn: Handler; once: boolean }>>();
  private file?: Uint8Array;
  private layers: Layer[] = [];
  private frames: Frame[] = [];
  private shown = -1;
  private time = 0;
  /** performance.now() seconds at which movie time 0 would have been, while playing. */
  private epoch = 0;
  private buffer?: AudioBuffer;
  private audioStart = 0;
  private node?: AudioBufferSourceNode;
  private gain?: GainNode;
  private isMuted = false;
  private wantPlay?: { resolve: () => void; reject: (e: unknown) => void };

  get src(): string {
    return this.source;
  }

  set src(value: string) {
    this.source = value;
    this.unload();
    if (value) void this.open(value, ++this.generation);
  }

  get muted(): boolean {
    return this.isMuted;
  }

  set muted(m: boolean) {
    this.isMuted = m;
    if (this.gain) this.gain.gain.value = m ? 0 : 1;
  }

  get currentTime(): number {
    if (!this.paused) this.time = Math.min(this.limit, performance.now() / 1000 - this.epoch);
    return this.time;
  }

  set currentTime(t: number) {
    this.time = Math.max(0, Math.min(this.limit, Number.isFinite(t) ? t : 0));
    this.ended = false;
    if (this.readyState < 2) return;
    this.present();
    if (!this.paused) {
      this.epoch = performance.now() / 1000 - this.time;
      this.startAudio();
    }
  }

  private get limit(): number {
    return Number.isFinite(this.duration) ? this.duration : 0;
  }

  addEventListener(type: string, fn: Handler, opts?: { once?: boolean }): void {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add({ fn, once: !!opts?.once });
  }

  removeEventListener(type: string, fn: Handler): void {
    const set = this.listeners.get(type);
    if (set) for (const l of set) if (l.fn === fn) set.delete(l);
  }

  private emit(type: string): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const l of [...set]) {
      if (l.once) set.delete(l);
      l.fn();
    }
  }

  /** `video.removeAttribute('src'); video.load()` releases a <video>; the same pair works here. */
  removeAttribute(name: string): void {
    if (name === 'src') this.source = '';
  }

  load(): void {
    this.generation++;
    this.unload();
    if (this.source) void this.open(this.source, this.generation);
  }

  private unload(): void {
    const had = this.readyState > 0 || !!this.file;
    this.stopAudio();
    playing.delete(this);
    this.wantPlay?.reject(new DOMException('The movie was unloaded', 'AbortError'));
    this.wantPlay = undefined;
    this.file = undefined;
    this.layers = [];
    this.frames = [];
    this.buffer = undefined;
    this.shown = -1;
    this.time = 0;
    this.readyState = 0;
    this.paused = true;
    this.ended = false;
    this.duration = NaN;
    this.error = null;
    if (had) this.emit('emptied');
  }

  private async open(src: string, generation: number): Promise<void> {
    try {
      const file = new Uint8Array(await QtVideo.load(src));
      if (generation !== this.generation) return;
      const movie = parseMovie(file);
      this.file = file;
      const main = movie.video;
      this.videoWidth = this.canvas.width = main?.width ?? 0;
      this.videoHeight = this.canvas.height = main?.height ?? 0;
      for (const track of movie.videos) {
        if (track.width !== main!.width || track.height !== main!.height) continue;
        const decoder = createDecoder(track);
        let stills: (ImageBitmap | null)[] | undefined;
        if (!decoder) {
          // Photo-JPEG tracks (a closing still, usually) are left to the browser's own decoder.
          if (track.codec !== 'jpeg' || track.samples.length > 8 || typeof createImageBitmap !== 'function') continue;
          stills = await Promise.all(track.samples.map((s) => createImageBitmap(new Blob([file.slice(s.offset, s.offset + s.size)], { type: 'image/jpeg' })).catch(() => null)));
          if (generation !== this.generation) return;
        }
        const rgba = new Uint8ClampedArray(track.width * track.height * 4);
        const layer = this.layers.length;
        this.layers.push({ track, decoder, stills, at: -1, desc: track.samples[0].desc, rgba, image: new ImageData(rgba, track.width, track.height), keyed: track.codec === 'rle ' });
        for (const e of track.edits) {
          if (e.media < 0) continue;
          track.samples.forEach((s, i) => {
            if (s.time >= e.media - 1e-6 && s.time < e.media + e.duration - 1e-6) this.frames.push({ time: e.at + s.time - e.media, layer, sample: i });
          });
        }
      }
      this.frames.sort((a, b) => a.time - b.time);
      if (movie.audio && QtVideo.audio) {
        const pcm = decodeAudioTrack(file, movie.audio);
        if (pcm && pcm.channels[0].length) {
          this.buffer = QtVideo.audio.ctx.createBuffer(pcm.channels.length, pcm.channels[0].length, pcm.rate);
          pcm.channels.forEach((c, i) => this.buffer!.copyToChannel(c, i));
          this.audioStart = movie.audio.start;
        }
      }
      if (!this.frames.length && !this.buffer) throw new Error(`no playable track in ${src} (${movie.tracks.map((t) => t.codec.trim()).join(', ') || 'empty'})`);
      this.duration = movie.duration;
      this.readyState = 4;
      this.present();
      this.emit('loadedmetadata');
      this.emit('loadeddata');
      this.emit('canplay');
      if (this.wantPlay) {
        const p = this.wantPlay;
        this.wantPlay = undefined;
        this.begin();
        p.resolve();
      }
    } catch (e) {
      if (generation !== this.generation) return;
      this.error = e instanceof Error ? e : new Error(String(e));
      console.warn(this.error.message);
      this.wantPlay?.reject(this.error);
      this.wantPlay = undefined;
      this.emit('error');
    }
  }

  play(): Promise<void> {
    if (this.error) return Promise.reject(this.error);
    if (!this.source) return Promise.reject(new DOMException('No movie loaded', 'NotSupportedError'));
    if (this.readyState >= 2) {
      this.begin();
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      this.wantPlay?.resolve();
      this.wantPlay = { resolve, reject };
    });
  }

  private begin(): void {
    if (this.ended || this.time >= this.limit) {
      this.time = 0;
      this.ended = false;
    }
    if (!this.paused) return;
    this.paused = false;
    this.epoch = performance.now() / 1000 - this.time;
    playing.add(this);
    startTicking();
    this.startAudio();
    this.present();
    this.emit('play');
  }

  pause(): void {
    if (this.wantPlay) {
      this.wantPlay.reject(new DOMException('Interrupted by pause', 'AbortError'));
      this.wantPlay = undefined;
    }
    if (this.paused) return;
    this.time = this.currentTime;
    this.paused = true;
    playing.delete(this);
    this.stopAudio();
    this.emit('pause');
  }

  private startAudio(): void {
    this.stopAudio();
    const a = QtVideo.audio;
    if (!a || !this.buffer) return;
    const offset = this.time - this.audioStart;
    if (offset >= this.buffer.duration) return;
    if (a.ctx.state === 'suspended') void a.ctx.resume().catch(() => {});
    this.gain = a.ctx.createGain();
    this.gain.gain.value = this.isMuted ? 0 : 1;
    this.gain.connect(a.out);
    this.node = a.ctx.createBufferSource();
    this.node.buffer = this.buffer;
    this.node.connect(this.gain);
    this.node.start(a.ctx.currentTime + Math.max(0, -offset), Math.max(0, offset));
  }

  private stopAudio(): void {
    try {
      this.node?.stop();
    } catch {
      /* never started */
    }
    this.node?.disconnect();
    this.gain?.disconnect();
    this.node = this.gain = undefined;
  }

  /** Advance to the wall clock; called for every playing movie on each animation frame. */
  tick(): void {
    if (this.paused) return;
    const t = performance.now() / 1000 - this.epoch;
    if (t >= this.limit) {
      if (this.loop && this.limit > 0) {
        this.time = 0;
        this.epoch = performance.now() / 1000;
        this.startAudio();
        this.present();
        return;
      }
      this.time = this.limit;
      this.present();
      this.paused = true;
      this.ended = true;
      playing.delete(this);
      this.stopAudio();
      this.emit('pause');
      this.emit('ended');
      return;
    }
    this.time = t;
    this.present();
  }

  /** Decode and draw the picture for the current time. */
  private present(): void {
    const frames = this.frames;
    if (!frames.length || !this.file) return;
    // Last frame starting at or before the current time (the first frame stands in before that).
    let lo = 0, hi = frames.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (frames[mid].time <= this.time + 1e-4) lo = mid;
      else hi = mid - 1;
    }
    if (lo === this.shown) return;
    this.shown = lo;
    const f = frames[lo];
    const layer = this.layers[f.layer];
    if (layer.stills || !layer.decoder) {
      const still = layer.stills?.[f.sample];
      if (still) this.g.drawImage(still, 0, 0, this.canvas.width, this.canvas.height);
      return;
    }
    const samples = layer.track.samples;
    let from = layer.at + 1;
    if (f.sample < layer.at) from = 0;
    if (f.sample !== layer.at) {
      // Start from the nearest key frame when that saves work (or when going backwards).
      let key = f.sample;
      while (key > 0 && !samples[key].key) key--;
      if (key >= from || f.sample < layer.at) from = Math.max(from > f.sample ? 0 : from, key);
      for (let i = from; i <= f.sample; i++) {
        const s = samples[i];
        if (s.desc !== layer.desc) {
          layer.desc = s.desc;
          const p = layer.track.palettes?.[s.desc];
          if (p) layer.decoder.setPalette?.(p);
        }
        layer.decoder.decode(this.file.subarray(s.offset, s.offset + s.size), layer.rgba);
      }
      layer.at = f.sample;
      if (layer.keyed) {
        const px = new Uint32Array(layer.rgba.buffer);
        for (let i = 0; i < px.length; i++) if (px[i] === 0xff0000ff) px[i] = 0;
      }
    }
    this.g.putImageData(layer.image, 0, 0);
  }
}
