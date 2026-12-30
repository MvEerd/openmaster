// LEGOModule files (Shared_Files\8482-*, no extension), parsed by Cybermas.exe's FUN_0040fc70
// (type 1001) and FUN_00411820 (type 1002) with the tokenizer FUN_0041c420 / FUN_0041c4c0 / FUN_0041c4a0.
//
//   LEGOModule <type> <version> "<title>"
//   1001 building instructions:
//     [ "tag" , ... ]                       (optional)
//     { step , step , ... }                 step = "intro.mov" "build.mov" "turn.mov" "check-module" [x y w h]
//       intro plays before the build movie, turn after it (both optional); a check module is a 1002 file
//       launched by clicking the circle at (x, y) size w x h on the 512x288 video.
//   1002 troubleshooting graph:
//     { id TTTT args... , ... }             TTTT = node type (decimal, 4 digits), args = strings / numbers
//     [ l id yes next , ... , s start , a accept , c cancel ]
//       l: after ✓ go to `yes`; when the node finishes on its own go to `next` (0 = none)

export interface BuildStep {
  intro: string;
  build: string;
  turn: string;
  check: string;
  /** Check circle on the video (centre x, y and size), or null. */
  spot: { x: number; y: number; w: number; h: number } | null;
}

export interface BuildModule {
  kind: 1001;
  title: string;
  tags: string[];
  steps: BuildStep[];
}

export type Arg = string | number;

export interface TroubleNode {
  id: number;
  type: number;
  args: Arg[];
  yes: number;
  next: number;
}

export interface TroubleModule {
  kind: 1002;
  title: string;
  nodes: Map<number, TroubleNode>;
  start: number;
  accept: number;
  cancel: number;
}

export type LegoModule = BuildModule | TroubleModule;

type Tok = { t: 'str'; v: string } | { t: 'num'; v: number; raw: string } | { t: 'id'; v: string } | { t: 'p'; v: string };

export function tokenize(text: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (/\s/.test(c)) {
      i++;
    } else if (c === '"') {
      const j = text.indexOf('"', i + 1);
      const end = j < 0 ? text.length : j;
      out.push({ t: 'str', v: text.slice(i + 1, end) });
      i = end + 1;
    } else if ('{}[],'.includes(c)) {
      out.push({ t: 'p', v: c });
      i++;
    } else {
      let j = i;
      while (j < text.length && !/[\s"{}[\],]/.test(text[j])) j++;
      const w = text.slice(i, j);
      out.push(/^-?\d+$/.test(w) ? { t: 'num', v: parseInt(w, 10), raw: w } : { t: 'id', v: w });
      i = j;
    }
  }
  return out;
}

/** "shared\build\crsh001b.mov" -> "shared/build/crsh001b.mov" (lower case, like the imported files). */
export const assetPath = (p: string) => p.replace(/\\/g, '/').toLowerCase();

export function parseModule(text: string): LegoModule {
  const toks = tokenize(text);
  let k = 0;
  const peek = () => toks[k];
  const next = () => toks[k++];
  const isP = (v: string) => peek()?.t === 'p' && peek()!.v === v;
  const expectP = (v: string) => {
    const t = next();
    if (t?.t !== 'p' || t.v !== v) throw new Error(`LEGOModule: expected '${v}' at token ${k - 1}`);
  };
  const head = next();
  if (head?.t !== 'id' || head.v !== 'LEGOModule') throw new Error('not a LEGOModule file');
  const type = next();
  next(); // version
  const titleTok = next();
  const title = titleTok?.t === 'str' ? titleTok.v : '';
  const kind = type?.t === 'num' ? type.v : 0;

  if (kind === 1001) {
    const tags: string[] = [];
    if (isP('[')) {
      next();
      while (!isP(']')) {
        const t = next();
        if (t.t === 'str') tags.push(t.v);
      }
      next();
    }
    expectP('{');
    const steps: BuildStep[] = [];
    while (peek() && !isP('}')) {
      const strs: string[] = [];
      const nums: number[] = [];
      while (peek() && !isP(',') && !isP('}')) {
        const t = next();
        if (t.t === 'str') strs.push(t.v);
        else if (t.t === 'num') nums.push(t.v);
      }
      if (isP(',')) next();
      const [intro = '', build = '', turn = '', check = ''] = strs.map(assetPath);
      steps.push({
        intro,
        build,
        turn,
        check,
        spot: nums.length >= 4 ? { x: nums[0], y: nums[1], w: nums[2], h: nums[3] } : null,
      });
    }
    return { kind: 1001, title, tags, steps };
  }

  if (kind === 1002) {
    expectP('{');
    const nodes = new Map<number, TroubleNode>();
    while (peek() && !isP('}')) {
      const id = next();
      const ty = next();
      const args: Arg[] = [];
      while (peek() && !isP(',') && !isP('}')) {
        const t = next();
        if (t.t === 'str') args.push(assetPath(t.v));
        else if (t.t === 'num') args.push(t.v);
      }
      if (isP(',')) next();
      if (id?.t === 'num' && ty?.t === 'num') nodes.set(id.v, { id: id.v, type: parseInt(ty.raw, 10), args, yes: 0, next: 0 });
    }
    expectP('}');
    let start = 0;
    let accept = 0;
    let cancel = 0;
    if (isP('[')) {
      next();
      while (peek() && !isP(']')) {
        const cmd = next();
        const nums: number[] = [];
        while (peek() && !isP(',') && !isP(']')) {
          const t = next();
          if (t.t === 'num') nums.push(t.v);
        }
        if (isP(',')) next();
        if (cmd.t !== 'id') continue;
        if (cmd.v === 'l') {
          const n = nodes.get(nums[0]);
          if (n) {
            n.yes = nums[1] ?? 0;
            n.next = nums[2] ?? 0;
          }
        } else if (cmd.v === 's') start = nums[0] ?? 0;
        else if (cmd.v === 'a') accept = nums[0] ?? 0;
        else if (cmd.v === 'c') cancel = nums[0] ?? 0;
      }
    }
    return { kind: 1002, title, nodes, start, accept, cancel };
  }
  throw new Error(`LEGOModule: unknown type ${kind}`);
}
