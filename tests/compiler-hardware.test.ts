import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Program, REL } from '../src/brick/compiler.ts';
import { Cmds } from '../src/brick/protocol.ts';

test('conditional bytecode matches the first data block captured from the original Spirit.ocx', () => {
  const p = new Program();
  p.loop(2, 0, () => {
    p.op(Cmds.setVar(31, 2, 261).payload);
    p.if(0, 1, REL.ne, 2, 0, () => {
      p.op(Cmds.setVar(30, 2, 0).payload);
      p.if(0, 1, REL.eq, 2, 1, () => p.op(Cmds.setVar(30, 2, 1).payload));
      p.op(Cmds.setVar(1, 2, 0).payload);
    });
  });
  // Captured in-process from the unmodified DLL's WriteFile import, 2026-10-17.
  // Both If calls put the constant in the first (16-bit) operand.
  assert.deepEqual(p.code.slice(0, 20), [
    0x14, 0x1f, 0x02, 0x05, 0x01, 0x95, 0xc2, 0x00, 0x00, 0x00,
    0x01, 0x19, 0x00, 0x14, 0x1e, 0x02, 0x00, 0x00, 0x95, 0x82,
  ]);
});

test('swapping a constant preserves comparison direction and its signed 16-bit value', () => {
  const p = new Program();
  p.if(0, 4, REL.lt, 2, -300, () => p.op([0x51, 1]));
  assert.deepEqual(p.code.slice(0, 6), [0x95, 0x02, 0x00, 0xd4, 0xfe, 0x04]);
});
