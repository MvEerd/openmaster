// FUN_0043de90: a bar sliding into place on the Design game list. Every 15 ms it moves a quarter of
// the way (arithmetic shift, so the step rounds towards minus infinity) and snaps home once both
// steps come out 0.

export function slideStep(pos: [number, number], target: [number, number]): [number, number, boolean] {
  const dx = (target[0] - pos[0]) >> 2;
  const dy = (target[1] - pos[1]) >> 2;
  if (dx === 0 && dy === 0) return [target[0], target[1], true];
  return [pos[0] + dx, pos[1] + dy, false];
}
