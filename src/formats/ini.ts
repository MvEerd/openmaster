// Parser for the game's "CConfig" files (*.cfg, *.dat): INI-like, ';' comments, quoted strings,
// numbers, and rects written as `R a, b, c, d`. The meaning of a rect's four numbers differs between
// files (see area15/cfg/movies.cfg: "CConfig rect is l,r,t,b ... *these* rects are l,w,t,h"), so the
// raw tuple is kept and each scene interprets it.

export type ConfigValue = string | number | number[];

export class Config {
  readonly sections = new Map<string, Map<string, ConfigValue>>();
  /** Section names in file order (original case). */
  readonly order: string[] = [];

  static parse(text: string): Config {
    const cfg = new Config();
    let cur: Map<string, ConfigValue> | null = null;
    for (const raw of text.split(/\r?\n/)) {
      const line = stripComment(raw).trim();
      if (!line) continue;
      const sec = /^\[(.+)\]$/.exec(line);
      if (sec) {
        cur = new Map();
        cfg.sections.set(sec[1].toLowerCase(), cur);
        cfg.order.push(sec[1]);
        continue;
      }
      const eq = line.indexOf('=');
      if (eq < 0 || !cur) continue;
      cur.set(line.slice(0, eq).trim().toLowerCase(), parseValue(line.slice(eq + 1).trim()));
    }
    return cfg;
  }

  section(name: string): Map<string, ConfigValue> | undefined {
    return this.sections.get(name.toLowerCase());
  }

  get(section: string, key: string): ConfigValue | undefined {
    return this.section(section)?.get(key.toLowerCase());
  }

  str(section: string, key: string, def = ''): string {
    const v = this.get(section, key);
    return typeof v === 'string' ? v : v === undefined ? def : String(v);
  }

  num(section: string, key: string, def = 0): number {
    const v = this.get(section, key);
    return typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && !isNaN(+v) ? +v : def;
  }

  rect(section: string, key: string): number[] | undefined {
    const v = this.get(section, key);
    return Array.isArray(v) ? v : undefined;
  }
}

function stripComment(line: string): string {
  let inStr = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') inStr = !inStr;
    else if (line[i] === ';' && !inStr) return line.slice(0, i);
  }
  return line;
}

function parseValue(v: string): ConfigValue {
  if (v.startsWith('"')) return v.slice(1, v.lastIndexOf('"') > 0 ? v.lastIndexOf('"') : undefined);
  const r = /^R\s*(-?\d+(?:\s*,\s*-?\d+)*)$/i.exec(v);
  if (r) return r[1].split(',').map((n) => parseInt(n, 10));
  if (/^-?\d+$/.test(v)) return parseInt(v, 10);
  if (/^-?\d*\.\d+$/.test(v)) return parseFloat(v);
  return v;
}
