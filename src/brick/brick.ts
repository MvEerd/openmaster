// Tower link over Web Serial (Chrome/Edge). Serial settings from Spirit.ocx FUN_1004e360:
// 2400 baud, 8 data bits, odd parity, 1 stop bit, RTS cleared, DTR set.

import { Cmds, frame, parseReply } from './protocol.ts';
import type { Cmd } from './protocol.ts';

// Minimal Web Serial typings (not in the default DOM lib).
interface SerialPortLike {
  open(o: { baudRate: number; dataBits: number; parity: string; stopBits: number }): Promise<void>;
  setSignals(s: { dataTerminalReady?: boolean; requestToSend?: boolean }): Promise<void>;
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  close(): Promise<void>;
  getInfo?(): { usbVendorId?: number; usbProductId?: number };
}
interface SerialApiLike {
  requestPort(): Promise<SerialPortLike>;
  getPorts(): Promise<SerialPortLike[]>;
}

export type BrickState = 'disconnected' | 'connected' | 'unlocked';

export class Brick {
  state: BrickState = 'disconnected';
  lastError = '';
  log: (msg: string) => void = () => {};
  onStateChange: () => void = () => {};
  private port?: SerialPortLike;
  private portInfo?: { usbVendorId?: number; usbProductId?: number };
  private writer?: WritableStreamDefaultWriter<Uint8Array>;
  private reader?: ReadableStreamDefaultReader<Uint8Array>;
  private reading?: Promise<void>;
  private rx: number[] = [];
  private busy: Promise<unknown> = Promise.resolve();
  private lastOpcode = -1;

  get supported(): boolean {
    return 'serial' in navigator;
  }

  private get serial(): SerialApiLike {
    return (navigator as unknown as { serial: SerialApiLike }).serial;
  }

  async connect(): Promise<void> {
    const port = await this.serial.requestPort();
    await this.openPort(port);
  }

  /** Reopen the previously granted port after a transient USB/tower disconnect. */
  async reconnect(): Promise<boolean> {
    if (!this.supported) return false;
    const ports = await this.serial.getPorts();
    const port = (this.port && ports.find((p) => p === this.port)) ??
      (this.portInfo && ports.find((p) => {
        const i = p.getInfo?.();
        return i?.usbVendorId === this.portInfo?.usbVendorId && i?.usbProductId === this.portInfo?.usbProductId;
      })) ?? (ports.length === 1 ? ports[0] : undefined);
    if (!port) {
      this.lastError = 'No previously authorized tower port. Use Connect to choose it again.';
      this.log(this.lastError);
      return false;
    }
    if (this.state === 'disconnected' && this.port) {
      await this.reader?.cancel().catch(() => {});
      await this.reading;
      this.writer?.releaseLock();
      this.writer = undefined;
      await this.port.close().catch(() => {});
    }
    await this.openPort(port);
    return true;
  }

  private async openPort(port: SerialPortLike): Promise<void> {
    this.port = port;
    this.portInfo = port.getInfo?.() ?? this.portInfo;
    await port.open({ baudRate: 2400, dataBits: 8, parity: 'odd', stopBits: 1 });
    await port.setSignals({ requestToSend: false, dataTerminalReady: true });
    this.writer = port.writable.getWriter();
    this.lastOpcode = -1;
    this.reading = this.readLoop().catch((e) => this.transportLost(`serial receive failed: ${String(e)}`));
    this.state = 'connected';
    this.log('tower port open (2400 8O1)');
    this.onStateChange();
  }

  private transportLost(message: string) {
    if (this.state === 'disconnected') return;
    this.state = 'disconnected';
    this.writer?.releaseLock();
    this.writer = undefined;
    this.log(`${message}; use Reconnect to try the same tower port`);
    this.onStateChange();
  }

  handlePortDisconnect(port: unknown): void {
    if (this.port === port) this.transportLost('tower USB connection dropped');
  }

  private async readLoop() {
    while (this.port?.readable) {
      const stream = this.port.readable;
      const reader = (this.reader = stream.getReader());
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) {
            this.transportLost('serial receive stream closed');
            return;
          }
          if (value) this.rx.push(...value);
          if (this.rx.length > 4096) this.rx.splice(0, this.rx.length - 4096);
        }
      } catch (e) {
        this.log(`serial receive error: ${String(e)}`);
        // Web Serial replaces readable after recoverable parity/framing errors.
        // Do not keep using the failed reader, or spin on a permanently failed stream.
        if (this.port?.readable === stream) throw e;
      } finally {
        reader.releaseLock();
        this.reader = undefined;
      }
    }
    this.transportLost('serial receive stream closed');
  }

  /** Send one command; resolves with reply payload (first byte = ~opcode) or null on timeout. */
  send(cmd: Cmd, timeoutMs = 600): Promise<number[] | null> {
    const run = async () => {
      if (!this.writer) return null;
      this.lastError = '';
      // The brick suppresses repeated opcodes as retransmissions. Alternate bit 3
      // for consecutive commands so each new download block / variable update executes.
      // Copy the payload: downloaded bytecode must retain its original opcodes.
      const payload = [...cmd.payload];
      if (payload[0] === this.lastOpcode) payload[0] ^= 8;
      this.lastOpcode = payload[0];
      const f = frame(payload);
      // A lost acknowledgement must retry the identical frame (including bit 3),
      // so the brick can return its cached reply without executing the block twice.
      for (let attempt = 0; attempt < 2; attempt++) {
        this.rx = [];
        try {
          await this.writer.write(f);
        } catch (e) {
          this.transportLost(`serial write failed: ${String(e)}`);
          return null;
        }
        // 2400 8O1 uses 11 bits per byte; include transmission time and radio latency.
        const deadline = performance.now() + timeoutMs + f.length * 5;
        while (performance.now() < deadline) {
          await new Promise((r) => setTimeout(r, 20));
          const r = parseReply(Uint8Array.from(this.rx), payload[0], cmd.reply);
          if (r) {
            const op = cmd.payload[0] & 0xf7;
            if ([0x25, 0x35, 0x45].includes(op) && r[1] !== 0) {
              this.lastError = `program download rejected: opcode 0x${op.toString(16)}, status ${r[1]}`;
              this.log(this.lastError);
              return null;
            }
            return r;
          }
        }
      }
      this.log(this.rx.length ? `no valid reply to 0x${cmd.payload[0].toString(16)}; RX: ${this.rx.slice(0, 160).map((b) => b.toString(16).padStart(2, '0')).join(' ')}` : `no bytes received for 0x${cmd.payload[0].toString(16)}`);
      return null;
    };
    const p = this.busy.then(run, run);
    this.busy = p;
    return p;
  }

  async unlock(): Promise<boolean> {
    const r = await this.send(Cmds.unlock(), 1500);
    const text = r ? String.fromCharCode(...r.slice(1)) : '';
    const ok = text.startsWith('Just a bit off the block');
    if (ok) {
      this.state = 'unlocked';
      this.onStateChange();
    }
    this.log(ok ? 'brick unlocked' : 'unlock: no valid reply');
    return ok;
  }

  /** Battery in mV, or null. */
  async battery(): Promise<number | null> {
    const r = await this.send(Cmds.battery());
    return r ? r[1] | (r[2] << 8) : null;
  }

  async alive(): Promise<boolean> {
    return (await this.send(Cmds.alive())) !== null;
  }

  async disconnect(): Promise<void> {
    this.state = 'disconnected';
    await this.reader?.cancel().catch(() => {});
    await this.reading;
    this.writer?.releaseLock();
    this.writer = undefined;
    await this.port?.close().catch(() => {});
    this.onStateChange();
  }
}
