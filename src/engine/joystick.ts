// Joystick input over the browser Gamepad API, standing in for the exe's DirectInput joystick
// wrapper (created by FUN_004082a0, set up by FUN_00408d10, polled by FUN_00408b50):
//  - FUN_00408d10 sets DIPROP_RANGE (min, max), DIPROP_SATURATION and DIPROP_DEADZONE (0-10000);
//  - FUN_00408dd0 / FUN_00408de0 read lX / lY, FUN_00408df0 / FUN_00408e10 say they changed
//    since the last poll;
//  - FUN_00408e30 / FUN_00408e60 say button n went down / up since the last poll.
// The first connected pad is used: axes 0 and 1 are X and Y (down positive, as in DirectInput),
// button n is DirectInput button n.

export interface AxisFormat {
  min: number;
  max: number;
  /** Fraction of the throw, in 1/10000, from which the axis reads min / max. */
  saturation: number;
  /** Fraction of the throw, in 1/10000, that reads as centre. */
  deadZone: number;
}

/** FUN_004082a0's default (Area 15 keeps it): +-7, saturation 9000, dead zone 1500. */
export const DEFAULT_FORMAT: AxisFormat = { min: -7, max: 7, saturation: 9000, deadZone: 1500 };

/**
 * DirectInput's axis mapping: inside the dead zone the axis is centred, from the saturation on it
 * is at the end of the range, linear in between. When the saturation isn't beyond the dead zone
 * (the Colosseum asks for 1500 / 9000) anything outside the dead zone is at the end.
 */
export function scaleAxis(v: number, f: AxisFormat): number {
  const a = Math.min(1, Math.abs(v));
  const dz = f.deadZone / 10000;
  const sat = f.saturation / 10000;
  const mid = Math.round((f.min + f.max) / 2);
  if (a <= dz) return mid;
  const t = a >= sat || sat <= dz ? 1 : (a - dz) / (sat - dz);
  return Math.round(mid + Math.sign(v) * t * ((f.max - f.min) / 2));
}

/** What the Gamepad API hands back, as much of it as is used here. */
export interface PadLike {
  connected: boolean;
  axes: readonly number[];
  buttons: readonly { pressed: boolean }[];
}
export type PadSource = () => ArrayLike<PadLike | null>;

const browserPads: PadSource = () =>
  typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];

export class Joystick {
  x = 0;
  y = 0;
  private lastX = 0;
  private lastY = 0;
  private down: boolean[] = [];
  private wasDown: boolean[] = [];
  private format: AxisFormat;
  private source: PadSource;

  constructor(format: AxisFormat = DEFAULT_FORMAT, source: PadSource = browserPads) {
    this.format = format;
    this.source = source;
  }

  /** Read the pad once a frame (the exe polls every frame); without one everything is centred. */
  poll(): void {
    this.lastX = this.x;
    this.lastY = this.y;
    this.wasDown = this.down;
    const pads = this.source();
    let pad: PadLike | undefined;
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (p && p.connected) {
        pad = p;
        break;
      }
    }
    this.x = pad ? scaleAxis(pad.axes[0] ?? 0, this.format) : 0;
    this.y = pad ? scaleAxis(pad.axes[1] ?? 0, this.format) : 0;
    this.down = pad ? pad.buttons.map((b) => b.pressed) : [];
  }

  /** FUN_00408df0. */
  get xChanged(): boolean {
    return this.x !== this.lastX;
  }

  /** FUN_00408e10. */
  get yChanged(): boolean {
    return this.y !== this.lastY;
  }

  held(n: number): boolean {
    return !!this.down[n];
  }

  /** FUN_00408e30: button n went down since the last poll. */
  pressed(n: number): boolean {
    return !!this.down[n] && !this.wasDown[n];
  }

  /** FUN_00408e60: button n came up since the last poll. */
  released(n: number): boolean {
    return !this.down[n] && !!this.wasDown[n];
  }
}
