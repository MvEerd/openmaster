// The original keeps progress flags in the registry under LEGO Software\Products\Cybermaster
// (FUN_0041f5b0 read / FUN_0041f650 + FUN_0041f7d0 write). Here they live in localStorage.

const PREFIX = 'openmaster.flag.';

export const Flags = {
  get(name: string): number {
    try {
      return Number(localStorage.getItem(PREFIX + name) ?? 0) || 0;
    } catch {
      return 0;
    }
  },
  /** Like get, but `def` when the flag was never written. */
  getOr(name: string, def: number): number {
    try {
      const v = localStorage.getItem(PREFIX + name);
      return v === null ? def : Number(v) || 0;
    } catch {
      return def;
    }
  },
  set(name: string, value: number): void {
    try {
      localStorage.setItem(PREFIX + name, String(value));
    } catch {
      /* storage unavailable: flags reset next run */
    }
  },
};
