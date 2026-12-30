// Recorded mouse paths (*.mt) replayed over narration, ported from Cybermas.exe (player object
// FUN_0041beb0: load FUN_0041c1e0, step FUN_0041bf90). The City tour uses them to point at things.
//
// File: 16-byte records { u32 ms into the sound, i32 x, i32 y, u8 left, u8 right, u8 middle, u8 mark }.
// Each frame the player moves the real pointer to every record whose time has passed and sets the
// button states from it; here the cursor is drawn at the replayed position instead (Game.cursorOverride).
// A non-zero mark byte is reported once when its record is reached (player +0x28, read by the scene
// through vtable +0x14); the Command Centre's help narration has an 'A' mark that starts runbut.mov.

import type { Game } from './game';

export interface TrackPoint {
  ms: number;
  x: number;
  y: number;
  buttons: number;
  mark: number;
}

export function parseTrack(buf: ArrayBuffer): TrackPoint[] {
  const dv = new DataView(buf);
  const out: TrackPoint[] = [];
  for (let o = 0; o + 16 <= buf.byteLength; o += 16) {
    out.push({
      ms: dv.getUint32(o, true),
      x: dv.getInt32(o + 4, true),
      y: dv.getInt32(o + 8, true),
      buttons: dv.getUint8(o + 12) | (dv.getUint8(o + 13) << 1) | (dv.getUint8(o + 14) << 2),
      mark: dv.getUint8(o + 15),
    });
  }
  return out;
}

/** Position at `ms`: the last record whose time has passed (the original jumps, it doesn't glide). */
export function trackAt(points: TrackPoint[], ms: number): TrackPoint | null {
  let p: TrackPoint | null = null;
  for (const q of points) {
    if (q.ms > ms) break;
    p = q;
  }
  return p ?? points[0] ?? null;
}

/** Plays a sound and drives the drawn cursor along a track until the sound ends. */
export async function playTrack(game: Game, wav: string, mt: string, cancelled: () => boolean, onMark?: (mark: number) => void): Promise<void> {
  const [buf, track] = await Promise.all([
    game.assets.sound(wav).catch(() => null),
    game.assets.bytes(mt).then(parseTrack, () => [] as TrackPoint[]),
  ]);
  if (cancelled()) return;
  const ctx = game.assets.ctx;
  let src: AudioBufferSourceNode | undefined;
  let length = (track[track.length - 1]?.ms ?? 0) + 500;
  if (buf) {
    src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(game.assets.out);
    src.start();
    length = buf.duration * 1000;
  }
  const start = performance.now();
  let next = 0; // first record not reached yet
  game.setCursor(1);
  await new Promise<void>((resolve) => {
    const step = () => {
      const t = performance.now() - start;
      if (cancelled() || t >= length) {
        src?.stop();
        game.cursorOverride = null;
        resolve();
        return;
      }
      for (; next < track.length && track[next].ms <= t; next++) if (track[next].mark) onMark?.(track[next].mark);
      const p = trackAt(track, t);
      if (p) game.cursorOverride = { x: p.x, y: p.y };
      setTimeout(step, 15);
    };
    step();
  });
}
