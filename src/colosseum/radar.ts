// Design screen radars (FUN_0043fd10 drag, FUN_00440630 arrow -> move, FUN_00440440 move -> arrow).
// An arrow is the tip of a mini Crusher dragged out from the radar centre. Its heading snaps to 16
// directions of 22.5 deg (0 = straight ahead, clockwise) and its length (max 36 px) / 5 is the drive.
// Heading h = 15 - angle / 22.5 is also the aCrusher.bmp frame, and maps to the turn nibble through TURN
// (bit 3 = turn the other way). Straight back (h = 7) is turn 0 with drive + 8. Lengths go through
// FUN_004403a0, the CRT's ceil (it reports errors as op code 0xC), and coordinates are truncated.

export interface Arrow {
  /** Tip offset from the radar centre, in pixels (y down). */
  x: number;
  y: number;
  /** Heading index 0-15 (15 = straight ahead), also the frame of aCrusher.bmp. */
  h: number;
}

const TURN = [9, 10, 11, 12, 13, 14, 15, 0, 7, 6, 5, 4, 3, 2, 1, 0];
export const RADIUS = 36;
const DEG = Math.PI / 180;

/** FUN_004403c0: snap to the nearest 22.5 deg; 349 and over is 0. */
export function snapAngle(a: number): number {
  let s = Math.round(a / 22.5) * 22.5;
  if (s > 349) s = 0;
  return s;
}

const headingOf = (a: number) => Math.trunc(15 - a / 22.5);

/** Drop an arrow at (x, y): snap its direction, keep its length (FUN_0043fd10 release). */
export function snapArrow(x: number, y: number): Arrow {
  let d = Math.sqrt(x * x + y * y);
  let a = Math.atan2(x, -y) / DEG;
  if (a < 0) a += 360;
  a = snapAngle(a);
  d = Math.ceil(Math.min(d, RADIUS));
  return { x: Math.trunc(Math.sin(a * DEG) * d), y: -Math.trunc(Math.cos(a * DEG) * d), h: headingOf(a) };
}

/** FUN_00440630: arrow -> (turn, drive) nibbles. */
export function moveFromArrow(a: Arrow): [number, number] {
  const drive = Math.trunc(Math.ceil(Math.sqrt(a.x * a.x + a.y * a.y)) * 0.2);
  return [TURN[a.h], drive + (a.h === 7 ? 8 : 0)];
}

/** FUN_00440440: (turn, drive) -> arrow. */
export function arrowFromMove(turn: number, drive: number): Arrow {
  let a = turn * 22.5;
  let d = drive;
  if (turn === 0 && drive > 8) {
    d = drive - 8;
    a = 180;
  }
  a = snapAngle(a);
  const r = Math.ceil(d * 5);
  if (a > 180) a = 360 - (a - 180);
  return { x: Math.trunc(Math.sin(a * DEG) * r), y: -Math.trunc(Math.cos(a * DEG) * r), h: headingOf(a) };
}
