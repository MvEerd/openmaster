// CyberMaster / RCX wire protocol, re-implemented from the spec in FINDINGS.md
// (decoded from Spirit.ocx: framing FUN_1002e430, CyberMaster table FUN_10027dd0).

export const RADIO_HEADER = [0xfe, 0x00, 0x00, 0xff];
export const IR_HEADER = [0x55, 0xff, 0x00];
export const UNLOCK_KEY = 'Do you byte, when I knock?';
export const UNLOCK_REPLY = 'Just a bit off the block!';

/** header ‖ (b, ~b) for each byte of payload + checksum. */
export function frame(payload: number[], header = RADIO_HEADER): Uint8Array {
  const body = [...payload, payload.reduce((a, b) => a + b, 0) & 0xff];
  const out = [...header];
  for (const b of body) out.push(b & 0xff, ~b & 0xff);
  return Uint8Array.from(out);
}

/** Find a reply in received bytes: returns de-complemented payload (without checksum) or null. */
export function parseReply(rx: Uint8Array, opcode: number, replyLen: number): number[] | null {
  const want = ~opcode & 0xff;
  for (let i = 0; i + 1 < rx.length; i++) {
    if (rx[i] !== want || rx[i + 1] !== (~want & 0xff)) continue;
    const need = (replyLen + 1) * 2;
    if (i + need > rx.length) return null;
    const out: number[] = [];
    let ok = true;
    for (let k = 0; k < replyLen + 1; k++) {
      const b = rx[i + 2 * k];
      if (rx[i + 2 * k + 1] !== (~b & 0xff)) ok = false;
      out.push(b);
    }
    const data = out.slice(0, replyLen);
    const sum = data.reduce((a, b) => a + b, 0) & 0xff;
    if (ok && sum === out[replyLen]) return data;
  }
  return null;
}

export const motorMask = (motors: string, shift = 0) =>
  ((motors.includes('0') ? 1 : 0) | (motors.includes('1') ? 2 : 0) | (motors.includes('2') ? 4 : 0)) << shift;

/** Signed speed -> nibble: bit3 = forward, bits0-2 = |speed| (0..7). */
export const speedNibble = (v: number) => (v > 0 ? 8 : 0) | (Math.min(7, Math.abs(Math.round(v))) & 7);

export interface Cmd {
  payload: number[];
  /** Bytes expected back, including the ~opcode byte. */
  reply: number;
}

const c = (payload: number[], reply = 1): Cmd => ({ payload, reply });

export const Cmds = {
  alive: () => c([0x10]),
  battery: () => c([0x30], 3),
  versions: () => c([0x15, 0x01, 0x03, 0x05, 0x07, 0x0b], 9),
  turnOff: () => c([0x60]),
  stopAllTasks: () => c([0x50]),
  sound: (n: number) => c([0x51, n]),
  tone: (hz: number, dur10ms: number) => c([0x23, hz & 0xff, hz >> 8, dur10ms]),
  on: (m: string) => c([0x21, 0x80 | motorMask(m)]),
  off: (m: string) => c([0x21, 0x40 | motorMask(m)]),
  float: (m: string) => c([0x21, motorMask(m)]),
  fwd: (m: string) => c([0xe1, 0x80 | motorMask(m)]),
  rwd: (m: string) => c([0xe1, motorMask(m)]),
  flip: (m: string) => c([0xe1, 0x40 | motorMask(m)]),
  power: (m: string, src: number, n: number) => c([0x13, motorMask(m), src, n]),
  poll: (src: number, n: number) => c([0x12, src, n], 3),
  drive: (left: number, right: number) => c([0x41, speedNibble(left) | (speedNibble(right) << 4)]),
  onWait: (m: string, speed: number, time: number) => c([0xc2, motorMask(m, 4) | speedNibble(speed), time]),
  clearTacho: (m: string) => c([0x11, motorMask(m)]),
  unlock: () => c([0xa5, ...Array.from(UNLOCK_KEY, (ch) => ch.charCodeAt(0))], 0x1a),
  stopTask: (n: number) => c([0x81, n]),
  startTask: (n: number) => c([0x71, n]),
  deleteAllTasks: () => c([0x40]),
  deleteAllSubs: () => c([0x70]),
  /** SetSensorMode(sensor, mode, slope): byte = mode << 5 | slope (Spirit table cmd 0x2b). */
  sensorMode: (n: number, mode: number, slope = 0) => c([0x42, n, (mode << 5) | slope]),
  /** SetVar(var, source, value) (cmd 0x37 -> opcode 0x14). */
  setVar: (v: number, src: number, value: number) => c([0x14, v, src, value & 0xff, (value >> 8) & 0xff]),
  onWaitDifferent: (m: string, s0: number, s1: number, s2: number, time: number) =>
    c([0x53, motorMask(m, 4) | speedNibble(s0), (speedNibble(s1) << 4) | speedNibble(s2), time & 0xff]),
  /** SumVar/SubVar/DivVar/MulVar/AndVar/OrVar(var, source, value): same layout as SetVar. */
  sumVar: (v: number, src: number, value: number) => c([0x24, v, src, value & 0xff, (value >> 8) & 0xff]),
  subVar: (v: number, src: number, value: number) => c([0x34, v, src, value & 0xff, (value >> 8) & 0xff]),
  divVar: (v: number, src: number, value: number) => c([0x44, v, src, value & 0xff, (value >> 8) & 0xff]),
  mulVar: (v: number, src: number, value: number) => c([0x54, v, src, value & 0xff, (value >> 8) & 0xff]),
  andVar: (v: number, src: number, value: number) => c([0x84, v, src, value & 0xff, (value >> 8) & 0xff]),
  orVar: (v: number, src: number, value: number) => c([0x94, v, src, value & 0xff, (value >> 8) & 0xff]),
  clearTimer: (n: number) => c([0xa1, n]),
  clearSensor: (n: number) => c([0xd1, n]),
  goSub: (n: number) => c([0x17, n]),
  /** Wait(source, value): with source 2 the value is in 10 ms ticks. */
  wait: (src: number, value: number) => c([0x43, src, value & 0xff, (value >> 8) & 0xff]),
};

/** Value sources used by SetVar, If, While, Wait, Poll (Spirit.ocx). */
export const SRC = { variable: 0, timer: 1, constant: 2, motorStatus: 3, random: 4, tacho: 5, tachoSpeed: 6, sensor: 9 } as const;

/**
 * Program download (CDownloadThread in Spirit.ocx): a header record, then the bytecode in 20-byte
 * `45` blocks, the last one numbered 0. Each record expects a 2-byte reply [~op, status].
 */
export function programDownload(bytecode: number[], number: number, sub = false): Cmd[] {
  const head = c([sub ? 0x35 : 0x25, 0x00, number, 0x00, bytecode.length & 0xff, bytecode.length >> 8], 2);
  const blocks: Cmd[] = [];
  for (let i = 0; i < Math.max(1, bytecode.length); i += 20) {
    const chunk = bytecode.slice(i, i + 20);
    const last = i + 20 >= bytecode.length;
    const seq = last ? 0 : i / 20 + 1;
    const sum = chunk.reduce((a, b) => a + b, 0) & 0xff;
    blocks.push(c([0x45, seq & 0xff, seq >> 8, chunk.length & 0xff, chunk.length >> 8, ...chunk, sum], 2));
  }
  return [head, ...blocks];
}
