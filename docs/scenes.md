# Intro, Extro, Space Port, LEGO Tower, Area 15 Nav, cursor: reverse-engineering notes

Source: `Cybermas.exe` v1.01. State numbers are the exe's: state 0 is always the movie queue, and objects
1… follow in the order the constructor builds them.

## Flow of a first game
1. **Intro.**
2. **Space Port**, on the SightSeeing tour. The original won't let you skip its movies; OpenMaster does.
3. **City state 14**: the first-visit tour.
4. **City hub.** Esc anywhere goes to the **Extro** (quit).

## Intro (scene 1), `src/scenes/intro.ts`

Constructor `FUN_00471130`.
- **Movies.** `FUN_00471920` plays `logo.mov` and then `intro.mov`.
- **Skipping.** The original won't skip either until Space Port's `FirstRun` is set (`FUN_00471ab0`). OpenMaster always lets a click or key skip.
- **End.** A fade, then scene 3 (`FUN_00471c10`).

## Extro (scene 2), `src/scenes/intro.ts`

Constructor `FUN_0046a310`.
- **Credits.** State 1 (`FUN_0046a7d0`) fades in, one after the other, `logo.bmp` at (172,27), `partners.bmp` at (127,369) and `legal.bmp` at (116,456). Each fade is 64 steps of `FUN_0040b470`. After 5 s it fades out and quits.
- **Quitting early.** Space or a click quits at once.
- **Hidden credits.** Holding **H + C** while clicking opens state 2 (`FUN_0046ae80`), the hidden credits `HC1–3.dat` (640×480 BMPs), one per click.
- **Quit** is state 3 (`FUN_0046b010`). In OpenMaster it goes to the developer scene picker.

## Space Port (scene 3), `src/scenes/spaceport.ts`

Constructor `FUN_00476d10`; the states sit at this+0x7c+4n.

| # | Function | Behaviour |
|---|---|---|
| 0 | `FUN_00477230` / `FUN_00477330` | Movie queue, then state +0x70 or scene +0x74. Skippable (the original not while `SightSeeing` = 1) |
| 1 | `FUN_00477590` | Arrival. The first time: `sp0100p` + `sp0100` (sets `FirstRun`). Later, by the visit counter `Run`: `sp0200`, `sp0302`, then either. Then `spout` + `tunnel` → City |
| 2 | `FUN_00477780` | Already here: `sp0601` → 3 |
| 3 | `FUN_00477830` / `FUN_004779d0` | Hall `sp0601.bmp`, mask `sp0601m.bmp`: 1 the shuttle (`sp0602` → Extro), 2 the taxi (`sp0604` + `spout` → City). Esc → Extro |

- **Activate** (`FUN_00476f60`):
  - `FirstRun` 0 sets `SightSeeing` = 1;
  - with `EnteredSpaceport` set and `SightSeeing` 0 it goes to state 2, else to state 1.
- **Ambience** (`FUN_00476870` / `FUN_00476b50`): `spatmo.wav` loops in the hall. Every 200–499 ticks one of `spefx1–6.wav` plays.

## City state 14: the first-visit tour, `src/scenes/city-tour.ts`

`FUN_00468610` / `FUN_00469400`: a 25-step script built from these helpers.

| Helper | Function | What it does |
|---|---|---|
| narrate | `FUN_00469320` | Plays a narration and waits for it to end |
| fadeToBlack | `FUN_00469150` | Black fades in over the picture |
| jingleMovie | `FUN_00468810` | `Jingle.wav`; 2 s in, the full-screen movie; then its still fades in |
| reveal | `FUN_00468ae0` | Narration over the still; 6 s before its end the scanner slides down over 2 s |
| scannerMovie | `FUN_004689b0` | A flight on the scanner's screen |
| narrateThenFade | `FUN_00468ca0` | Narration; 1 s before its end, a fade to black |
| pointAt | `FUN_00468d90` | Narration with a `.mt` pointer track |
| parkScanner | `FUN_00469060` | The scanner drops to its parked position |

The stops:
- `ss0103` with highlight 3, the Colosseum dome;
- `ss0121` with highlight 4, the Garage;
- `ss0133` with highlight 5, the LEGO Tower.

It closes with `ss0144` and the pointer tours `ss0145`, `ss0147`, `ss0148` and `ss0149`. At the end `SightSeeing` is set to 0. A click, Space or Esc skips it (`FUN_00469240`). The original doesn't allow that on the first tour (`SightSeeing` 1); OpenMaster does.

## Pointer tracks (`*.mt`, `garage\command\ga0410.txt`), `src/engine/mousetrack.ts`

Player `FUN_0041beb0`, load `FUN_0041c1e0`, step `FUN_0041bf90`.
- **Record format**, 16 bytes each: `u32 ms into the narration`, `i32 x`, `i32 y`, `u8 left`, `u8 right`, `u8 middle`, `u8 stop`.
- **Playback.** The player moves the real pointer and sets the button states. OpenMaster draws the cursor at the replayed position instead.
- **Uses.** The City tour, the scanner's first opening (`ss0201`) and the Command Centre help (`ga0410`, 1,622 points over 167 s). None of the disc's tracks press a button.

## Cursor manager, `src/engine/cursor.ts`

Constructor `FUN_0041adb0`, request `FUN_0041b070`, transitions `FUN_0041b330`, frame step `FUN_0041b210`.
- **Art.** `cursors.bmp` holds 26×26 cells, red key, hot spot (5,4). A frame steps every 22 ms (the original runs this on its own thread).
- **Animations.** The table at `0x49d500` has 39 entries. Ids 2/3 are the hotspot/click ripples, 4–16 hand gestures and 16 the long "please wait" hand. Ids 18–38 are transitions: asking for a kind plays the transition from the current animation, e.g. pointer → open hand (0x12).

## LEGO Tower (scene 11), `src/scenes/tower.ts`

Setup `FUN_0045bd90`, frame `FUN_0045c430` (state at +0xd4), position at +0xdc.
- **Panorama.** The tower has 18 positions. `qtNN.mov` turns from position NN-1 to NN: forward to turn right, backward to turn left (`FUN_0045d380` / `FUN_0045d3b0` / `FUN_0045d400`).
- **Masks.** Position 0 uses `mask2` (1 = back to the City), position 9 uses `mask3` (1 = `www.mov`, then the LEGO web site), the rest use `mask`. On every mask, 4 and 5 turn.
- **Products.** At positions with a product, clicking it lowers the screen (`screendn.mov`, `FUN_0045d8c0`). That position's advert then plays at 119,124. Mask id 2 raises the screen; 3 plays / pauses the advert, and the `playdn.bmp` button blinks while it runs.

  | Pos | Ad | Pos | Ad | Pos | Ad |
  |---|---|---|---|---|---|
  | 1 | ad8417 | 7 | truck | 13 | ad8459 |
  | 2 | ad8414 | 8 | space | 14 | ad8456 |
  | 3 | st8299 | 10 | car | 15 | ad8443 |
  | 4 | ad8408 | 11 | ad8479 | 16 | ad8437 |
  | 5 | ad8735 | 12 | ad8462 | 17 | ad8428 |
  | 6 | ad8480 | | | | |

- **Sound and entry.** `ambient.mov` loops as a sound. `ltentry.mov` plays on the first visit, or whenever StepOnIt is off.
- **Web site.** The original closes the tower link and starts the registered browser on `http://www.lego.com/cybermaster/`. OpenMaster opens it in a new tab.

## Area 15 Nav (scene 8), `src/scenes/area15-nav.ts`

Constructor `FUN_0045db10`, Activate `FUN_0045dfb0`: `EnteredArea15` → state 5, else state 1.

| # | Function | Behaviour |
|---|---|---|
| 1, 2 | `FUN_0045eae0`, `FUN_0045ecf0` | Arrival movies (`ar0112`/`ar0110` + `ar0124`/`ar0125`) |
| 3 | `FUN_0045eda0` / `FUN_0045efd0` | Hub `ar0124.bmp`, mask `ar0124m`: 1 City (`ar0143`), 2 the hall, 3 the truck (`intruck.mov` → cockpit, scene 6), 4 replay. Loops `ARAtmo.wav` |
| 5 | `FUN_0045f2f0` | Back from the cockpit: the hall if `AssemblyLine` is set, else the hub |
| 7 / 8 | `FUN_0045f3f0` / `FUN_0045f8e0` | Into / out of the hall (`ALAtmo.wav`, `crane.wav`) |
| 9 | `FUN_0045fa20` / `FUN_00460480` | **Crane hall**, described below |
| 10 / 11 | `FUN_00461690` / `FUN_00461ad0` | `bipan.bmp` drops in over `bipandn.wav`, or goes up over `bipanup.wav` (first time: `arbuild.mov`) |
| 12 | `FUN_00461f80` / `FUN_004625b0` | Bench `arbi.bmp` with the build panel (`arpanel`), mask `arbim` (1 out, 2 the worker). An idle worker plays `arbidle1–5` at 521,255 |
| 13 / 14 | `FUN_00462a40` / `FUN_00462b70` | The worker leaves; `arbuild.mov` → 12 |
| 15 | `FUN_00462bd0` | Hall arrival: `AR0201`/`AR0202`/`AR0203`/`AR0210` → 9 |

**The crane hall (state 9).** The background is `ar0201f.bmp`. The claw `arclaw.bmp` (96×220) rides between five parts at x 30 / 137 / 232 / 307 / 417. The parts are claw, truck, fork, container and blade (`BI_Model` 0–4).

The pendant (`arabuts.bmp`, table `0x4a0630`) has ids on mask `aram`:
- 2 / 3 move the crane, with `crane.wav`;
- 4 grabs: `ar<part>u.mov`, then the looping carry movie `ar<part>c`. Pressed again, it puts the part down (`ar<part>d`);
- 5 builds: it needs a part on the hook, and goes to state 10 with that model;
- 6 troubleshoots: `BI_Model` = 5, the truck's final test;
- 1 leaves the hall;
- 7 is the worker. He stands up (`Aridleup`) and replays the crane explanation (`ar0201`, `ar0202`).

The idle worker in the corner (60×72 at 0,254) plays `aridlel1`, then loops `aridlel2` or `aridlel3`, then `aridlel4` (`FUN_00460320`).
