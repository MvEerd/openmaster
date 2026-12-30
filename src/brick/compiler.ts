// Program bytecode builder with structured control flow, reproducing Spirit.ocx's compiler
// (FUN_100242d0 If/Else/EndIf, FUN_10024880 Loop/EndLoop, FUN_10024c40 While/EndWhile).
//
// All branch offsets are counted from the position of the offset field itself.
//   If     95 [relop<<6 | src1] [src2] [n1 lo] [n1 hi] [n2] [off lo] [off hi]   (forward to else/end)
//   Else   72 [off & 7f] [off >> 7]                                             (forward to end)
//   While  95 ... (as If) body 72 [back | 80] [back >> 7]                        (back to the 95)
//   Loop   82 [src] [n]  92 [off lo] [off hi]  body  72 [back | 80] [back >> 7]  (counted)
//   Loop(2, 0) is "forever": body then 27 [back | 80] (or 72 long form when back >= 0x80)
// Relational operators: 0 '>', 1 '<', 2 '==', 3 '!='. Sources: 0 variable, 2 constant, 9 sensor value, ...

export const REL = { gt: 0, lt: 1, eq: 2, ne: 3 } as const;

export class Program {
  readonly code: number[] = [];

  /** Append a plain command payload (opcode + arguments), e.g. from Cmds.*().payload. */
  op(payload: number[]): this {
    this.code.push(...payload);
    return this;
  }

  private u16(pos: number, v: number) {
    this.code[pos] = v & 0xff;
    this.code[pos + 1] = (v >> 8) & 0xff;
  }

  private chkl(src1: number, n1: number, rel: number, src2: number, n2: number): number {
    // Spirit normalizes constants into the 16-bit first operand. The brick does
    // not evaluate an immediate constant correctly in the second operand slot.
    if (src2 === 2 && src1 !== 2) {
      [src1, n1, src2, n2] = [src2, n2, src1, n1];
      if (rel === REL.gt) rel = REL.lt;
      else if (rel === REL.lt) rel = REL.gt;
    }
    this.code.push(0x95, ((rel & 3) << 6) | (src1 & 0x3f), src2 & 0xff, n1 & 0xff, (n1 >> 8) & 0xff, n2 & 0xff);
    const field = this.code.length;
    this.code.push(0, 0);
    return field;
  }

  if(src1: number, n1: number, rel: number, src2: number, n2: number, then: () => void, otherwise?: () => void): this {
    const p = this.chkl(src1, n1, rel, src2, n2);
    then();
    let j = p; // field the EndIf patches
    if (otherwise) {
      // Else: the If skips to just past the 3-byte jump.
      this.u16(p, this.code.length - p + 3);
      this.code.push(0x72);
      j = this.code.length;
      this.code.push(0, 0);
      otherwise();
    }
    const v = this.code.length - j;
    // FUN_100242d0 checks the byte before the field: a jump (72) gets the 7-bit split, a chkl gets LE16.
    // (Without an Else that byte is n2, so n2 == 0x72 takes the jump form, as in the original.)
    if (this.code[j - 1] === 0x72) {
      this.code[j] = v & 0x7f;
      this.code[j + 1] = (v >> 7) & 0xff;
    } else this.u16(j, v);
    return this;
  }

  while(src1: number, n1: number, rel: number, src2: number, n2: number, body: () => void): this {
    const p = this.chkl(src1, n1, rel, src2, n2);
    body();
    this.code.push(0x72);
    const s = this.code.length - p;
    this.code.push(((s + 6) & 0x7f) | 0x80, ((s + 6) >> 7) & 0xff);
    this.u16(p, s + 2);
    return this;
  }

  loop(src: number, n: number, body: () => void): this {
    if (src === 2 && n === 0) {
      const l = this.code.length;
      body();
      const u = this.code.length - l + 1;
      if (u < 0x80) this.code.push(0x27, u | 0x80);
      else this.code.push(0x72, (u & 0x7f) | 0x80, (u >> 7) & 0xff);
      return this;
    }
    this.code.push(0x82, src & 0xff, n & 0xff);
    const l = this.code.length;
    this.code.push(0x92, 0, 0);
    body();
    this.code.push(0x72);
    const u = this.code.length - l;
    this.code.push((u & 0x7f) | 0x80, (u >> 7) & 0xff);
    // Forward exit offset of the 92, counted from its field at l + 1.
    this.u16(l + 1, this.code.length - l - 1);
    return this;
  }
}
