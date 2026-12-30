// Draw'n'Drive model: the route drawn on the Area 15 cockpit map, the environment objects placed
// around it, and the planner that turns both into truck manoeuvres. Ported from Cybermas.exe:
//
//  map controller   ctor FUN_00428b40, frame FUN_0042a080, conversion factors FUN_00428910
//  maps             a15_maps.bin load FUN_00428f20 / save FUN_00428d30, switch FUN_0042d280 / FUN_0042d5e0
//  route editing    click FUN_004296c0 (new point), drop FUN_0042a380 (event onto a node or a line),
//                   right-click FUN_00429ab0 (event -> point -> gone), release FUN_00429e30 (close loop)
//  env objects      FUN_0042fa80 (sprite), FUN_0042fc90 (rotate on click), FUN_00429bb0 (right-click deletes)
//  planner          FUN_0042b710, one route node per call; runner FUN_0042ab50 (see program.ts)
//
// Coordinates are screen pixels; the map is 1 px = 1 cm (the grid squares are 30 cm).

/** Event types, the order of the table at 0x49ecb8. The palette shows type r in column 0, r+12 in column 1. */
export const EVENTS = [
  'ClawConnect', 'ClawUp2', 'ClawDown2', 'ClawDown3', 'ForkDisconnect', 'ForkDown3',
  'ForkUp1', 'BladeConnect', 'BladeUp', 'BladeShovel1', 'Wait1', 'Wait3',
  'ClawDisconnect', 'ClawDown1', 'ClawUp1', 'ForkConnect', 'ForkUp2', 'ForkDown1',
  'ForkDown2', 'BladeDisconnect', 'BladeDown', 'BladeShovel2', 'Wait2', 'Wait4',
] as const;

/** Node types besides the events. */
export const START = 0x18;
export const POINT = 0x19;

/** FUN_004331d0: frame of dndeve16.bmp (16x16) for each event type on the map. */
export const MAP_FRAME = [0xe, 0x14, 0x12, 0x10, 0x16, 0xd, 0x1a, 8, 0xb, 0xc, 0, 2, 0xf, 0x11, 0x13, 0x15, 0x1b, 0x19, 0x17, 9, 10, 0xc, 1, 3];

/** Environment objects, the order of the table at 0x49e988 (icon n of envobj.bmp). dndgfx.cfg has `<name>_<rot>`. */
export const ENV_OBJECTS = [
  'oildrums', 'concrete', 'tyrepile', 'chemistr', 'planks', 'gasoline', 'dirtpile', 'pond', 'steelpip', 'claw',
  'manhole', 'box', 'carw', 'workshed', 'motorcyc', 'cont', 'tree', 'fence2', 'fence1', 'fenc',
  'rskates', 'schoolba', 'books', 'chai', 'lamp', 'desk', 'litterbo', 'table', 'gblaster', 'tely',
  'spk', 'cd', 'bed', 'plant3', 'plant2', 'plant1', 'trashcan', 'radi', 'comp', 'fishbowl',
  'techman', 'tire', 'jimshirt', 'cybersui', 'legobrik', 'jimcap', 'blade', 'lifter', 'claw2', 'con2',
] as const;

/** Map area (dndarea.cfg DndAreaRect, l r t b). */
export const AREA = { x0: 170, y0: 73, x1: 470, y1: 373 };
export const CENTRE = { x: (AREA.x0 + AREA.x1) >> 1, y: (AREA.y0 + AREA.y1) >> 1 };
/** Five maps on the 1-5 buttons; map 5 is the scratch map the tutorial draws on ("?"). */
export const MAPS = 5;
export const TUTORIAL_MAP = 5;

/** Tools as the planner numbers them (+0x204, DAT_004c7124 holds the connected one). */
export const TOOL = { none: 0, fork: 5, claw: 6, blade: 7 } as const;
export type Tool = (typeof TOOL)[keyof typeof TOOL];

/** Voice cues, the order of the table at 0x49e538 (sections of sounds.cfg). */
export const CUES = [
  'ConnectClaw', 'DisconnectClaw', 'InsertObjectClaw', 'PlaceObject', 'ConnectFork', 'DisconnectFork',
  'PlaceContainer', 'DropContainer', 'ConnectBlade', 'DisconnectBlade', 'LiftBlade', 'DropBlade',
  'AutoShovelOn', 'AutoShovelOff', 'SpeedMin', 'SpeedMax', 'SpeedMed', 'TruckContinue', 'TruckPause',
  'ClawDisconnected', 'RaiseClaw', 'DropClaw', 'ObjectDetected', 'ForkConnected', 'ForkDisconnected',
  'LiftContainer', 'RaiseFork', 'DropFork', 'BladeConnected', 'BladeDisconnected', 'Wait3', 'Wait5',
  'Wait10', 'Wait20', 'Pause3', 'Pause5', 'Pause10', 'Pause20', 'Seconds15', 'Seconds10', 'Five', 'Four',
  'Three', 'Two', 'One', 'ContinuePath', 'Turning', 'WrongTool', 'PrepareTool', 'ToolChanged', 'Forward',
  'Backward', 'Wait30', 'ClawConnected', 'MapClear',
] as const;
export const CUE = Object.fromEntries(CUES.map((n, i) => [n, i])) as Record<(typeof CUES)[number], number>;

export interface PathNode {
  /** Event type 0-23, START or POINT. */
  type: number;
  x: number;
  y: number;
}

export interface EnvObject {
  obj: number;
  /** Index into the object's rotations (_0, _90, _180, _270 that exist in dndgfx.cfg). */
  rot: number;
  x: number;
  y: number;
}

export interface DndMap {
  /** nodes[0] is the start, where the truck stands. */
  nodes: PathNode[];
  /** The last node joins back to the start: the run repeats until stopped. */
  loop: boolean;
  objects: EnvObject[];
}

export function emptyMap(): DndMap {
  return { nodes: [{ type: START, x: CENTRE.x, y: CENTRE.y }], loop: false, objects: [] };
}

export const inArea = (x: number, y: number) => x >= AREA.x0 && x < AREA.x1 && y >= AREA.y0 && y < AREA.y1;
export const clampToArea = (x: number, y: number): [number, number] => [
  Math.max(AREA.x0, Math.min(AREA.x1 - 1, Math.round(x))),
  Math.max(AREA.y0, Math.min(AREA.y1 - 1, Math.round(y))),
];

/** Hit size of a node sprite: events are 16x16 (dndeve16), points and the start 6x6 (dndpoint). */
const nodeHalf = (n: PathNode) => (n.type < 24 ? 8 : 5);

export function nodeAt(map: DndMap, x: number, y: number): number {
  for (let i = map.nodes.length - 1; i >= 0; i--) {
    const n = map.nodes[i];
    const h = nodeHalf(n);
    if (Math.abs(x - n.x) <= h && Math.abs(y - n.y) <= h) return i;
  }
  return -1;
}

/** Segments of the route: [from, to] node indices, including the closing one of a loop. */
export function segments(map: DndMap): [number, number][] {
  const s: [number, number][] = [];
  for (let i = 0; i + 1 < map.nodes.length; i++) s.push([i, i + 1]);
  if (map.loop && map.nodes.length > 2) s.push([map.nodes.length - 1, 0]);
  return s;
}

/** FUN_0042e9f0(mouse, 9): the line within `tol` px of the point, with the nearest point on it. */
export function segmentAt(map: DndMap, x: number, y: number, tol = 9): { seg: number; x: number; y: number } | null {
  let best: { seg: number; x: number; y: number; d: number } | null = null;
  segments(map).forEach(([a, b], seg) => {
    const p = map.nodes[a], q = map.nodes[b];
    const dx = q.x - p.x, dy = q.y - p.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((x - p.x) * dx + (y - p.y) * dy) / len2)) : 0;
    const px = p.x + t * dx, py = p.y + t * dy;
    const d = Math.hypot(x - px, y - py);
    if (d <= tol && (!best || d < best.d)) best = { seg, x: Math.round(px), y: Math.round(py), d };
  });
  if (!best) return null;
  const { seg, x: bx, y: by } = best;
  return { seg, x: bx, y: by };
}

/** FUN_004296c0: a click on empty map adds a point after the last node. */
export function appendPoint(map: DndMap, x: number, y: number): boolean {
  if (map.loop || !inArea(x, y)) return false;
  map.nodes.push({ type: POINT, x: Math.round(x), y: Math.round(y) });
  return true;
}

/**
 * FUN_0042a380: an event dropped from the palette. On a node (not the start) it replaces it; on a
 * line it's inserted there. Anywhere else it's refused and goes back to the palette.
 */
export function dropEvent(map: DndMap, type: number, x: number, y: number): boolean {
  const i = nodeAt(map, x, y);
  if (i > 0) {
    map.nodes[i].type = type;
    return true;
  }
  if (i === 0) return false;
  const s = segmentAt(map, x, y);
  if (!s) return false;
  const [, b] = segments(map)[s.seg];
  const at = b === 0 ? map.nodes.length : b;
  map.nodes.splice(at, 0, { type, x: s.x, y: s.y });
  return true;
}

/** FUN_00429ab0: right-click on a node: an event turns back into a point, a point is removed. */
export function rightClickNode(map: DndMap, i: number): boolean {
  if (i <= 0 || i >= map.nodes.length) return false;
  if (map.nodes[i].type < 24) map.nodes[i].type = POINT;
  else {
    map.nodes.splice(i, 1);
    if (map.nodes.length < 3) map.loop = false;
  }
  return true;
}

/**
 * FUN_00429e30: a dragged node let go. The last node dropped on the start closes the loop (it needs
 * at least two other nodes); dropped on any other node it jumps back to where the drag began.
 */
export function releaseNode(map: DndMap, i: number, from: { x: number; y: number }): void {
  const n = map.nodes[i];
  const others = map.nodes.map((m, j) => (j !== i && Math.abs(n.x - m.x) <= nodeHalf(m) && Math.abs(n.y - m.y) <= nodeHalf(m) ? j : -1)).filter((j) => j >= 0);
  if (!others.length) return;
  if (others.includes(0) && i === map.nodes.length - 1 && !map.loop && map.nodes.length > 3) {
    map.nodes.pop();
    map.loop = true;
    return;
  }
  n.x = from.x;
  n.y = from.y;
}

// ---------------------------------------------------------------------------------------------
// Planner

/** Conversion factors (FUN_00428910): tacho counts per pixel and per degree. */
export interface Factors {
  pix: number;
  ang: number;
}

/** dndarea.cfg: PixelToTacho counts per metre, AngleToTacho counts per 90 degrees; the registry can override the angle. */
export function factors(pixelToTacho = 595, angleToTacho = 55, tachoTurn?: number): Factors {
  return { pix: pixelToTacho * 0.01, ang: tachoTurn ? tachoTurn / 4 / 90 : angleToTacho / 90 };
}

/** Every step remembers the route node it belongs to (+0x240), so a stopped run can resume there. */
export type Step = (
  /**
   * Turn on the spot by `deg` (positive = clockwise on the map), then drive `px` (negative = back).
   * `leg` marks the drive along a route line (node -> to); the rest are manoeuvres at a node.
   */
  | { op: 'move'; deg: number; px: number; turn: number; drive: number; leg: boolean; node: number; to: number }
  | { op: 'cue'; cue: number }
  /** Wait level 1-4: 3, 5, 10, 20 s, counted down aloud (FUN_0042a9f0). */
  | { op: 'wait'; level: number; ms: number }
  /** Tool motor ("2") up or down until it stalls (var 10 = 1 / 2, var 1 = 4). */
  | { op: 'tool'; dir: 'up' | 'down' }
  /** The event works this tool: anything else connected (DAT_004c7124) is WrongTool and the run stops. */
  | { op: 'need'; tool: Tool }
  /**
   * Fit a tool (runner states 0xb-0x11): if the tool sensor already reads it, `cue` at once; else the
   * tool motor goes down, `prompt` repeats every 10 s, and the sensor is polled until it reads the tool.
   */
  | { op: 'connect'; tool: Tool; prompt: number; cue: number }
  /** Remove a tool (states 0x12/0x13, command 3 with var 7 = 0): the wrong tool stops the run. */
  | { op: 'disconnect'; tool: Tool; prompt: number; cue: number }
  /** Wait for an object in the claw / a container on the fork (touch sensor, var 1 = 5). */
  | { op: 'object' }
) & { at?: number };

export const WAIT_TENTHS = [0, 30, 50, 100, 200];

/** BladeShovel2 (event 21, e4 states 1-17 at 0x42c92c): (degrees, cm) per move. */
export const SHOVEL: [number, number][] = [
  [-60, 40], [100, 40], [0, -40], [-100, -20], [80, 30], [0, -30], [-80, -20], [60, 40], [0, -40],
  [60, 40], [-100, 40], [0, -40], [100, -20], [-80, 30], [0, -30], [80, -20], [-60, 0],
];

/** BladeShovel1 (event 9, e4 states at 0x42c8ec): a short wiggle. */
export const WIGGLE: [number, number][] = [
  [-30, 8], [30, 10], [0, -10], [-30, -8], [30, 12], [0, -12], [30, 8], [-30, 10], [0, -10], [30, -8], [-30, 0],
];

const TOOL_NAME: Record<number, 'Claw' | 'Fork' | 'Blade'> = { 5: 'Fork', 6: 'Claw', 7: 'Blade' };

/** What each event needs and does. */
interface EventSpec {
  tool: Tool;
  kind: 'connect' | 'disconnect' | 'raise' | 'drop' | 'place' | 'pick' | 'shovel' | 'wait';
  level?: number;
}

export const EVENT_SPEC: EventSpec[] = [
  { tool: 6, kind: 'connect' }, { tool: 6, kind: 'pick' }, { tool: 6, kind: 'place' }, { tool: 6, kind: 'drop' },
  { tool: 5, kind: 'disconnect' }, { tool: 5, kind: 'place' }, { tool: 5, kind: 'raise' }, { tool: 7, kind: 'connect' },
  { tool: 7, kind: 'raise' }, { tool: 7, kind: 'shovel' }, { tool: 0, kind: 'wait', level: 1 }, { tool: 0, kind: 'wait', level: 3 },
  { tool: 6, kind: 'disconnect' }, { tool: 6, kind: 'place' }, { tool: 6, kind: 'raise' }, { tool: 5, kind: 'connect' },
  { tool: 5, kind: 'pick' }, { tool: 5, kind: 'place' }, { tool: 5, kind: 'drop' }, { tool: 7, kind: 'disconnect' },
  { tool: 7, kind: 'drop' }, { tool: 7, kind: 'shovel' }, { tool: 0, kind: 'wait', level: 2 }, { tool: 0, kind: 'wait', level: 4 },
];

/** The planner's steps for the event at a node (FUN_0042b710's switch on the node type). */
export function eventSteps(type: number, f: Factors): Step[] {
  const spec = EVENT_SPEC[type];
  const name = TOOL_NAME[spec.tool];
  const c = (n: string) => CUE[n as keyof typeof CUE];
  const move = (deg: number, px: number): Step => ({
    op: 'move', deg, px, turn: Math.round(deg * f.ang), drive: Math.round(px * f.pix), leg: false, node: -1, to: -1,
  });
  const need: Step = { op: 'need', tool: spec.tool };
  switch (spec.kind) {
    case 'wait': {
      const lv = spec.level!;
      return [{ op: 'cue', cue: CUE.Wait3 + lv - 1 }, { op: 'wait', level: lv, ms: WAIT_TENTHS[lv] * 100 }];
    }
    case 'connect':
      return [{ op: 'connect', tool: spec.tool, prompt: c(`Connect${name}`), cue: c(`${name}Connected`) }];
    case 'disconnect':
      return [{ op: 'disconnect', tool: spec.tool, prompt: c(`Disconnect${name}`), cue: c(`${name}Disconnected`) }];
    case 'raise': // cue 0x1a / 0x14 / 10, runner state 0x14
      return [need, { op: 'cue', cue: ({ 5: CUE.RaiseFork, 6: CUE.RaiseClaw, 7: CUE.LiftBlade } as Record<number, number>)[spec.tool] }, { op: 'tool', dir: 'up' }];
    case 'drop': // cue 0x1b / 0x15 / 0xb, runner state 0x16
      return [need, { op: 'cue', cue: ({ 5: CUE.DropFork, 6: CUE.DropClaw, 7: CUE.DropBlade } as Record<number, number>)[spec.tool] }, { op: 'tool', dir: 'down' }];
    case 'place': {
      // 0x42bec3: swing 50 degrees off the line (left for ClawDown2 / ForkDown1, right for ClawDown1 /
      // ForkDown3) and in 15 cm, PlaceObject / DropContainer, tool down (state 0x1d), back 15 cm, swing back.
      const s = type === 2 || type === 17 ? -1 : 1;
      return [
        need, move(50 * s, 15), { op: 'cue', cue: spec.tool === 5 ? CUE.DropContainer : CUE.PlaceObject }, { op: 'tool', dir: 'down' },
        move(0, -15), move(-50 * s, 0),
      ];
    }
    case 'pick': // 0x42bdd9: tool down (state 0x18), prompt, touch sensor (0x1a), detected cue, tool up (0x1b)
      return [
        need, { op: 'tool', dir: 'down' },
        { op: 'cue', cue: spec.tool === 5 ? CUE.PlaceContainer : CUE.InsertObjectClaw }, { op: 'object' },
        { op: 'cue', cue: spec.tool === 5 ? CUE.LiftContainer : CUE.ObjectDetected }, { op: 'tool', dir: 'up' },
      ];
    case 'shovel': // blade down (0x33), AutoShovelOn, the moves, AutoShovelOff and blade up (0x35)
      return [
        need, { op: 'tool', dir: 'down' }, { op: 'cue', cue: CUE.AutoShovelOn },
        ...(type === 9 ? WIGGLE : SHOVEL).map(([d, p]) => move(d, p)),
        { op: 'cue', cue: CUE.AutoShovelOff }, { op: 'tool', dir: 'up' },
      ];
  }
}

const norm = (deg: number) => {
  let d = deg % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
};
export const heading = (a: { x: number; y: number }, b: { x: number; y: number }) => (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;

/** Where a stopped run picks up again (FUN_0042a5c0): the node, and tacho counts already done on its line. */
export interface Resume {
  node: number;
  /** +0x48: the line's drive had begun; it continues without the turn, `done` counts shorter (+0x44). */
  midLeg: boolean;
  done: number;
}

/**
 * One pass over the route (FUN_0042b710 per node): each node's event, then the turn onto the next
 * line and the drive along it. The truck is placed facing the first line, so the start doesn't
 * turn. A loop goes back through the start to the first line; the caller repeats it. With
 * `resume` the pass begins at that node: its event runs again, then the rest of its line.
 */
export function plan(map: DndMap, f: Factors, lap = 0, resume?: Resume): Step[] {
  const steps: Step[] = [];
  const n = map.nodes;
  const segs = segments(map);
  const push = (s: Step, at: number) => steps.push({ ...s, at });
  let k0 = 0;
  if (resume) {
    k0 = segs.findIndex(([a]) => a === resume.node);
    if (k0 < 0) k0 = segs.length; // the last node of an open route: only its event is left
  }
  for (let k = k0; k < segs.length; k++) {
    const [a, b] = segs[k];
    if (a !== 0 && n[a].type < 24) for (const s of eventSteps(n[a].type, f)) push(s, a);
    const h = heading(n[a], n[b]);
    let deg = 0;
    if (k > 0 || lap > 0) {
      const [pa, pb] = k > 0 ? segs[k - 1] : segs[segs.length - 1];
      deg = norm(h - heading(n[pa], n[pb]));
    }
    let px = Math.hypot(n[b].x - n[a].x, n[b].y - n[a].y);
    let drive = Math.round(px * f.pix);
    if (resume && k === k0 && resume.midLeg) {
      deg = 0;
      drive = Math.max(0, drive - resume.done);
      px = drive / f.pix;
    }
    push({ op: 'move', deg, px, turn: Math.round(deg * f.ang), drive, leg: true, node: a, to: b }, a);
  }
  // The last node's event (an open route ends there).
  const last = n.length - 1;
  if (!map.loop && last > 0 && n[last].type < 24) for (const s of eventSteps(n[last].type, f)) push(s, last);
  return steps;
}

// ---------------------------------------------------------------------------------------------
// Storage. The original writes a15_maps.bin: per map a run of 32-byte records
// { kind, frame, x, y, obj, rot, flag, next } (kind 1 event / 2 point / 3 start, 4 env object).
// Here each map is kept as JSON in localStorage.

const KEY = 'openmaster.area15.map.';

export function loadMap(i: number): DndMap {
  try {
    const s = localStorage.getItem(KEY + i);
    if (s) {
      const m = JSON.parse(s) as DndMap;
      if (Array.isArray(m.nodes) && m.nodes[0]?.type === START && Array.isArray(m.objects)) return m;
    }
  } catch {
    /* fall through */
  }
  return emptyMap();
}

export function saveMap(i: number, m: DndMap): void {
  try {
    localStorage.setItem(KEY + i, JSON.stringify(m));
  } catch {
    /* storage unavailable */
  }
}

/** Modern-mode backup: keep route data portable without exposing imported game assets. */
export function exportMaps(): string {
  return JSON.stringify({ version: 1, maps: Array.from({ length: MAPS }, (_, i) => loadMap(i)) }, null, 2);
}

export function importMaps(raw: string): number {
  const value = JSON.parse(raw) as { version?: number; maps?: unknown };
  if (value.version !== 1 || !Array.isArray(value.maps) || value.maps.length !== MAPS) throw new Error('invalid OpenMaster route backup');
  for (const m of value.maps) {
    if (!m || typeof m !== 'object' || !Array.isArray((m as DndMap).nodes) || !(m as DndMap).nodes[0] || (m as DndMap).nodes[0].type !== START || !Array.isArray((m as DndMap).objects)) {
      throw new Error('invalid route map');
    }
  }
  value.maps.forEach((m, i) => saveMap(i, m as DndMap));
  return MAPS;
}
