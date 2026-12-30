# Building instructions and troubleshooting: reverse-engineering notes

Source: `Cybermas.exe` v1.01. Implemented in `src/build/` (`module.ts`, `panel.ts`, `trouble.ts`) and used by
the Garage build area, the Colosseum locker-room bench and the Area 15 bench.

## LEGOModule files

The installer copies 45 extension-less files (`Shared_Files\8482-…`) to the Windows directory. The importer
puts them in `public/game/modules/` (`--modules <extract>\Shared_Files`). Parsers: `FUN_0040fc70` (type 1001)
and `FUN_00411820` (type 1002), tokenizer `FUN_0041c420` / `FUN_0041c4c0` / `FUN_0041c4a0`.

```
LEGOModule <type> <version> "<title>"
```

**1001, building instructions:**
- `[ "tag" , … ]`, optional, e.g. `"Robot" , "Gladiator"`.
- `{ step , step , … }`. A step is four strings: intro movie, build movie, turn movie and check module. An optional `x y w h` gives the check circle on the 512×288 video.

**1002, troubleshooting graph:**
- `{ id TTTT args… , … }`: a node, where `TTTT` is the type in decimal.
- `[ l id yes next , … , s start , a accept , c cancel ]`:
  - `l`: ✓ goes to `yes`; when the node finishes by itself it goes to `next` (0 = none);
  - `s` is the start node, `a` the accept node, `c` the cancel node.

| Module | Title | Steps / nodes | Used by |
|---|---|---|---|
| `8482-0001-0000-0000` | Crusher | 122 steps, 11 checks | Colosseum `BI_Model` 0; 2 = step 121 (final test), autoplay |
| `8482-0002-0000-0000` | Stinger | 40 steps | Colosseum `BI_Model` 1 |
| `8482-0003-0001-0000` | Truck body | 83 steps, 7 checks | Area 15 1; 5 = step 82 (final test), autoplay |
| `8482-0003-0002/3/4-0000` | Truck blade / claw / fork | 21 / 24 / 20 | Area 15 4 / 0 / 2 |
| `8482-0004-0000-0000` | Container | 3 | Area 15 3 |
| `8482-0005-0000-0000` | Track vehicle | 22 | Garage 2 |
| `8482-0006-0000-0000` | Three-wheeler | 17 | Garage 0 |
| `8482-0007-0000-0000` | Four-wheeler | 29 | Garage 1 |
| `8482-0008-0000-0000` | Computer link | 2, 1 check | Garage 3 (troubleshooting), autoplay |
| `…-00NN-000M` | checks | 2–36 nodes | the steps above |

The step reached is kept per model as `BI<n>_Index`; it is reset to 1 once the model is finished.
`FUN_0046beb0` / `FUN_00473ed0` / `FUN_0045e2e0` open it and `FUN_0046c060` / `FUN_00474070` / `FUN_0045e4a0` save it.

## The panel (`FUN_0040e190`, frame `FUN_0040ed20`)

| Element | Where | Source |
|---|---|---|
| Step movie | 512×288 at (58,99), 15 fps | the module's `NNb/i/t.mov` |
| Control strip | 340×72 at (144,397), 18 frames, one every 65 ms | `arpanel` / `gapanel` / `copanel.mov`. It morphs between the playback buttons and the ✓/✗ buttons of a check |
| Buttons | positions below | `bibuttns.bmp`: one row per state (normal, disabled, pressed), each row button-height tall |
| Step counter | 20×11 at (304,414) | `binumbrs.bmp`: 32×5 cells, cell `(n-1)%32, (n-1)/32` |
| Check circle | over the step's spot, stretched to w×h | `shared\trouble\tscircle.bmp` (white key); shown once the build movie has stopped |

| Button | Source x, size | Position | Key | Action |
|---|---|---|---|---|
| \|◀ | 71, 32×24 | 203,408 | Delete | back to the step's start, or the previous step's end (its turn movie runs backwards). Held for more than 1 s, the counter runs back |
| ▶\| | 203, 33×24 | 392,408 | PgDn | the turn movie, then the next step (intro, then build). Held for more than 1 s, the counter runs forward |
| ▶ | 105, 63×24 | 283,436 | Space | play / pause; plays from the start if at the end. During a check it says the narration again |
| ◀◀ / ▶▶ | 38 / 169, 33×24 | 203,436 / 392,436 | ← / → | one frame. Held, they scrub; past the end for 0.5 s they move to the next step |
| eject | 0, 38×32 | 299,47 | Backspace | leaves (cancels a running check first) |
| ✗ / ✓ / replay | 264 / 327 / 237, ×39 | 244,413 / 327,413 / 183,413 | | check answers |

- Sounds: `bibutdwn` / `bibutup` / `bibutclk` for the buttons, and `buildend.wav` once the last step has played.
- A step with a check repeats the hint `cp0200`, then `cp0201`, every 5 s (twice at most).
- The hosts' masks (`gabuildm`, `cobimask`, `arbim`) give the panel buttons ids 248–255.
- **Autoplay** (troubleshooting, +0x38): steps play on, each check starts by itself, and the panel reports "finished" after the last step (`FUN_00410af0`).

## Troubleshooting graphs (`trouble.ts`)

The graph object (vtable `0x490788`) has these methods:
- start `FUN_00412f40`;
- result `FUN_00412f80`: 1 = accept node reached, -1 = cancel node reached;
- enabled buttons `FUN_00412fd0`: eject and replay are always live, ✓ / ✗ / click are asked of the node;
- ✓ `FUN_00413010`, ✗ `FUN_00413020`, replay `FUN_00413030`, tick `FUN_00413060`.

Node vtable: `[dtor, enter, leave, isDone, enabled, yes, no, replay, click, tick]`.

| Type | Class | Behaviour |
|---|---|---|
| 1 | `FUN_004133c0` | end node |
| 2 | `FUN_00413430` | movie + narration. ✓ if linked; next once the narration has played |
| 3 | `FUN_00413790` | movie for N seconds, then next |
| 4 | `FUN_00413840` | question: movie + narration repeated every N s. ✓ → yes, ✗ → next |
| 5 | `FUN_004139d0` | sub-module (another 1002 file): accept → yes, cancel → next |
| 6 | `FUN_00413ba0` | movie + narration. ✓ if linked; next once both have finished |
| 101–113 | `FUN_00413c90` … `FUN_004180b0` | brick tests: motors, sensors, the "3rd motor", final tests |
| 201–223 | `FUN_004186d0` … | tower / link / alive checks (Computer Link module) |

The node movies play once.

**Differences in OpenMaster:**
- Types 101–113 and 201–223 aren't reversed yet. They run as type-4 questions on their first movie and narration: ✓ = it passed, ✗ = it failed. Neither the brick nor the tower is queried.
- The walking / idle characters around the hosts are simplified versions of their sub-state machines (`FUN_0046fda0`, `FUN_00460320`).
