// Picks the picture decoder for a movie track.

import type { VideoTrack } from './mov.ts';
import { Cinepak } from './cinepak.ts';
import { QtRle } from './qtrle.ts';
import { Smc } from './smc.ts';
import { Svq1 } from './svq1.ts';

export interface FrameDecoder {
  /** Decode one sample and write the whole current picture as RGBA (width * height * 4 bytes). */
  decode(data: Uint8Array, out: Uint8ClampedArray): void;
  /** Switch colour table (palettised movies may carry one per sample description). */
  setPalette?(palette: Uint8Array): void;
}

export function createDecoder(t: VideoTrack): FrameDecoder | null {
  switch (t.codec) {
    case 'cvid':
      return new Cinepak(t.width, t.height, t.depth === 8 && !t.gray ? t.palette : undefined);
    case 'rle ':
      return QtRle.supports(t.depth) && (t.depth > 8 || t.palette) ? new QtRle(t.width, t.height, t.depth, t.palette) : null;
    case 'smc ':
      return t.palette ? new Smc(t.width, t.height, t.palette) : null;
    case 'SVQ1':
    case 'svq1':
    case 'svqi':
      return new Svq1(t.width, t.height);
    default:
      return null;
  }
}
