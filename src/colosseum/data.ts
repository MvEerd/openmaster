// Colosseum data files.
//
// Game file (Coloseum\Game\L0001.DAT = "LEGO GAME", user games U????.DAT), little-endian:
//   +0x00 int header size (0x48)   +0x04 char name[64]   +0x44 int level count
//   then one record per level, each starting with its own size (0x124; old user files 0xe4):
//   +0x00 size  +0x04 time (s)  +0x08 drive power  +0x0c/10/14 hits needed (yellow, black, centre)
//   +0x18/1c/20 points per hit  +0x24 48 ints of moves (see robot.ts levelVars)  +0xe4 char note[64]
// High-score file (Coloseum\High\L0001.DAT): char game[64], then entries of int score + char name[64].
// Saved game (Coloseum\Game\Saved.dat, FUN_0044d190): 0x6c bytes; kept in localStorage here.

export interface Level {
  time: number;
  power: number;
  targets: [number, number, number];
  points: [number, number, number];
  moves: number[];
}

export interface GameFile {
  name: string;
  levels: Level[];
}

function cstr(b: Uint8Array, off: number, len: number): string {
  let s = '';
  for (let i = off; i < off + len && i < b.length && b[i] !== 0; i++) s += String.fromCharCode(b[i]);
  return s;
}

export function parseGame(buf: ArrayBuffer): GameFile {
  const dv = new DataView(buf);
  const b = new Uint8Array(buf);
  const head = dv.getInt32(0, true);
  const count = dv.getInt32(0x44, true);
  const levels: Level[] = [];
  let off = head;
  for (let i = 0; i < count && off + 0x24 <= buf.byteLength; i++) {
    const size = dv.getInt32(off, true) || 0x124;
    const int = (o: number) => (off + o + 4 <= buf.byteLength ? dv.getInt32(off + o, true) : 0);
    const moves: number[] = [];
    for (let k = 0; k < 48; k++) moves.push(int(0x24 + 4 * k) & 0xf);
    levels.push({
      time: int(4),
      power: int(8),
      targets: [int(0xc), int(0x10), int(0x14)],
      points: [int(0x18), int(0x1c), int(0x20)],
      moves,
    });
    off += size;
  }
  return { name: cstr(b, 4, 64), levels };
}

export interface HighEntry {
  score: number;
  name: string;
}

export interface HighTable {
  game: string;
  entries: HighEntry[];
}

export const HIGH_ENTRIES = 5;

export function parseHigh(buf: ArrayBuffer): HighTable {
  const dv = new DataView(buf);
  const b = new Uint8Array(buf);
  const entries: HighEntry[] = [];
  for (let i = 0; i < HIGH_ENTRIES; i++) {
    const o = 0x40 + i * 0x44;
    if (o + 0x44 > buf.byteLength) break;
    entries.push({ score: dv.getInt32(o, true), name: cstr(b, o + 4, 64) });
  }
  return { game: cstr(b, 0, 64), entries };
}

/** Place for `score` in the table (FUN_00446470), or -1 when it doesn't make the list. */
export function highRank(t: HighTable, score: number): number {
  if (score <= 0) return -1;
  for (let i = 0; i < HIGH_ENTRIES; i++) if (i >= t.entries.length || score > t.entries[i].score) return i;
  return -1;
}

/** Insert at `rank` (FUN_00446490), dropping the last entry. */
export function highInsert(t: HighTable, rank: number, e: HighEntry): HighTable {
  const entries = [...t.entries];
  entries.splice(rank, 0, e);
  return { game: t.game, entries: entries.slice(0, HIGH_ENTRIES) };
}

const HIGH_KEY = 'openmaster.colosseum.high.';

/** The table for a game: localStorage first (scores set here), else the file from the disc. */
export async function loadHigh(game: string, fetchFile: () => Promise<ArrayBuffer>): Promise<HighTable> {
  try {
    const s = localStorage.getItem(HIGH_KEY + game);
    if (s) return JSON.parse(s) as HighTable;
  } catch {
    /* fall through */
  }
  try {
    return parseHigh(await fetchFile());
  } catch {
    return { game, entries: [] };
  }
}

export function saveHigh(file: string, t: HighTable): void {
  try {
    localStorage.setItem(HIGH_KEY + file, JSON.stringify(t));
  } catch {
    /* storage unavailable */
  }
}

/** Saved.dat: what the Flag button keeps for Resume. */
export interface SavedGame {
  player: string;
  game: string;
  score: number;
  level: number;
  time: number;
  left: [number, number, number];
}

const SAVED_KEY = 'openmaster.colosseum.saved';

export const Saved = {
  get(): SavedGame | null {
    try {
      const s = localStorage.getItem(SAVED_KEY);
      return s ? (JSON.parse(s) as SavedGame) : null;
    } catch {
      return null;
    }
  },
  /** Only a game with time left and targets still standing is saved (FUN_0044d190). */
  put(g: SavedGame): void {
    try {
      if (g.time > 0 && g.left.some((n) => n > 0)) localStorage.setItem(SAVED_KEY, JSON.stringify(g));
      else localStorage.removeItem(SAVED_KEY);
    } catch {
      /* storage unavailable */
    }
  },
  clear(): void {
    try {
      localStorage.removeItem(SAVED_KEY);
    } catch {
      /* storage unavailable */
    }
  },
};

// ---------- writing games (Design screen, FUN_0043bca0) ----------

export const LEVELS_MAX = 10;
export const GAMES_MAX = 20;

/** An unused level as the editor starts it (FUN_0043bb70): 5 s, nothing to hit, no moves. */
export function emptyLevel(): Level {
  return { time: 5, power: 4, targets: [0, 0, 0], points: [5, 5, 5], moves: new Array(48).fill(0) };
}

/** A level counts as designed once anything differs from emptyLevel() (FUN_0043b580). */
export function levelUsed(l: Level): boolean {
  return l.time !== 5 || l.targets.some((n) => n > 0) || l.moves.some((n) => n !== 0);
}

/**
 * FUN_0043bca0: a 0x48 header (size, name, level count), then 0x124-byte records. The editor writes
 * power 4, 5 points per hit and a note of 63 '*' whatever the level held.
 */
export function serializeGame(name: string, levels: Level[]): ArrayBuffer {
  const buf = new ArrayBuffer(0x48 + levels.length * 0x124);
  const dv = new DataView(buf);
  const b = new Uint8Array(buf);
  dv.setInt32(0, 0x48, true);
  [...name.slice(0, 63)].forEach((c, i) => (b[4 + i] = c.charCodeAt(0) & 0xff));
  dv.setInt32(0x44, levels.length, true);
  levels.forEach((l, i) => {
    const off = 0x48 + i * 0x124;
    const int = (o: number, v: number) => dv.setInt32(off + o, v, true);
    int(0, 0x124);
    int(4, l.time);
    int(8, 4);
    l.targets.forEach((n, k) => int(0xc + 4 * k, n));
    [5, 5, 5].forEach((n, k) => int(0x18 + 4 * k, n));
    l.moves.forEach((n, k) => int(0x24 + 4 * k, n));
    b.fill(0x2a, off + 0xe4, off + 0xe4 + 63);
  });
  return buf;
}

/** Levels the editor saves: the run of used levels from level 1 (FUN_0043a580). */
export function levelsToSave(levels: Level[]): Level[] {
  let n = 0;
  while (n < levels.length && n < LEVELS_MAX && levelUsed(levels[n])) n++;
  return levels.slice(0, n);
}

/**
 * User games U????.DAT. The disc ships U0001.DAT; games made or changed here live in localStorage
 * (`openmaster.colosseum.game.<file>`, the file bytes in base64), and deleting a disc game is remembered
 * in `openmaster.colosseum.deleted`.
 */
const GAME_KEY = 'openmaster.colosseum.game.';
const DELETED_KEY = 'openmaster.colosseum.deleted';

function toB64(buf: ArrayBuffer): string {
  let s = '';
  for (const c of new Uint8Array(buf)) s += String.fromCharCode(c);
  return btoa(s);
}

function fromB64(s: string): ArrayBuffer {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

function deletedList(): string[] {
  try {
    return JSON.parse(localStorage.getItem(DELETED_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
}

export const UserGames = {
  /** The stored file, or null when the game isn't kept locally. */
  get(file: string): ArrayBuffer | null {
    try {
      const s = localStorage.getItem(GAME_KEY + file.toLowerCase());
      return s ? fromB64(s) : null;
    } catch {
      return null;
    }
  },
  put(file: string, buf: ArrayBuffer): void {
    try {
      const f = file.toLowerCase();
      localStorage.setItem(GAME_KEY + f, toB64(buf));
      localStorage.setItem(DELETED_KEY, JSON.stringify(deletedList().filter((d) => d !== f)));
    } catch {
      /* storage unavailable */
    }
  },
  remove(file: string): void {
    try {
      const f = file.toLowerCase();
      localStorage.removeItem(GAME_KEY + f);
      localStorage.setItem(DELETED_KEY, JSON.stringify([...new Set([...deletedList(), f])]));
      localStorage.removeItem(HIGH_KEY + f);
      if (Saved.get()?.game.toLowerCase() === f) Saved.clear();
    } catch {
      /* storage unavailable */
    }
  },
  /** Locally stored game files. */
  stored(): string[] {
    const out: string[] = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) ?? '';
        if (k.startsWith(GAME_KEY)) out.push(k.slice(GAME_KEY.length));
      }
    } catch {
      /* storage unavailable */
    }
    return out;
  },
  deleted(file: string): boolean {
    return deletedList().includes(file.toLowerCase());
  },
};

/** U%04d.DAT for the lowest number not in use (FUN_0043e670, 20 slots). */
export function freeGameFile(used: string[]): string | null {
  const set = new Set(used.map((f) => f.toLowerCase()));
  for (let i = 1; i <= GAMES_MAX; i++) {
    const f = `u${String(i).padStart(4, '0')}.dat`;
    if (!set.has(f)) return f;
  }
  return null;
}
