import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Brick } from '../src/brick/brick.ts';
import { frame, programDownload } from '../src/brick/protocol.ts';

test('receiving resumes after Web Serial replaces a stream following a parity error', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let replacement!: ReadableStreamDefaultController<Uint8Array>;
  const recovered = new ReadableStream<Uint8Array>({ start(c) { replacement = c; } });
  let fail!: ReadableStreamDefaultController<Uint8Array>;
  let readable = new ReadableStream<Uint8Array>({ start(c) { fail = c; } });
  const first = readable;
  let closed = false;
  const port = {
    async open() {}, async setSignals() {},
    get readable() { return readable; },
    writable: new WritableStream<Uint8Array>({
      write() { replacement.enqueue(frame([0xef])); },
    }),
    async close() {
      assert.equal(first.locked, false);
      assert.equal(recovered.locked, false);
      closed = true;
    },
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, value: { serial: { async requestPort() { return port; } } },
  });
  const brick = new Brick();
  const logs: string[] = [];
  brick.log = (m) => logs.push(m);
  try {
    await brick.connect();
    readable = recovered;
    fail.error(new Error('ParityError'));
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(await brick.alive(), true);
    assert.ok(logs.some((m) => m.includes('ParityError')));
    await brick.disconnect();
    assert.equal(closed, true);
    assert.equal(brick.state, 'disconnected');
  } finally {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});

test('new commands alternate repeated wire opcodes without mutating download payloads', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let rx!: ReadableStreamDefaultController<Uint8Array>;
  const opcodes: number[] = [];
  const port = {
    async open() {}, async setSignals() {}, async close() {},
    readable: new ReadableStream<Uint8Array>({ start(c) { rx = c; } }),
    writable: new WritableStream<Uint8Array>({
      write(bytes) {
        const op = bytes[4];
        opcodes.push(op);
        rx.enqueue(frame([op ^ 0xff, 0], [0xff]));
      },
    }),
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, value: { serial: { async requestPort() { return port; } } },
  });
  const brick = new Brick();
  const plan = programDownload(new Array(60).fill(0), 0);
  const before = JSON.stringify(plan);
  try {
    await brick.connect();
    const results = await Promise.all(plan.map((c) => brick.send(c)));
    assert.deepEqual(opcodes, [0x25, 0x45, 0x4d, 0x45]);
    assert.ok(results.every((r) => r?.[1] === 0));
    assert.equal(JSON.stringify(plan), before);
  } finally {
    await brick.disconnect();
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});

test('a valid packet carrying download rejection status is not treated as success', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let rx!: ReadableStreamDefaultController<Uint8Array>;
  const port = {
    async open() {}, async setSignals() {}, async close() {},
    readable: new ReadableStream<Uint8Array>({ start(c) { rx = c; } }),
    writable: new WritableStream<Uint8Array>({
      write(bytes) { rx.enqueue(frame([bytes[4] ^ 0xff, 5], [0xff])); },
    }),
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, value: { serial: { async requestPort() { return port; } } },
  });
  const brick = new Brick();
  try {
    await brick.connect();
    for (const sub of [false, true]) {
      const [header, block] = programDownload([0x21, 0x47], 0, sub);
      for (const command of [header, block]) {
        assert.equal(await brick.send(command), null);
        assert.match(brick.lastError, /program download rejected: opcode 0x(25|35|45), status 5/);
      }
    }
  } finally {
    await brick.disconnect();
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});

test('lost acknowledgements retry identical bytes before advancing the command bit', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let rx!: ReadableStreamDefaultController<Uint8Array>;
  const writes: number[][] = [];
  const port = {
    async open() {}, async setSignals() {}, async close() {},
    readable: new ReadableStream<Uint8Array>({ start(c) { rx = c; } }),
    writable: new WritableStream<Uint8Array>({
      write(bytes) {
        writes.push([...bytes]);
        if (writes.length > 1) rx.enqueue(frame([bytes[4] ^ 0xff], [0xff]));
      },
    }),
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, value: { serial: { async requestPort() { return port; } } },
  });
  const brick = new Brick();
  try {
    await brick.connect();
    assert.deepEqual(await brick.send({ payload: [0x10], reply: 1 }, 0), [0xef]);
    assert.deepEqual(writes[0], writes[1]);
    assert.deepEqual(await brick.send({ payload: [0x10], reply: 1 }, 0), [0xe7]);
    assert.equal(writes[2][4], 0x18);
  } finally {
    await brick.disconnect();
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});
