# Garage: reverse-engineering notes

Source: `Cybermas.exe` v1.01. Addresses are Ghidra's `FUN_<address>` for that build.

## Garage Nav (scene 10): implemented in `src/scenes/garage.ts`

Constructor `FUN_0046b480` (vtable `0x492078`, name `"Garage Nav "`). It builds 30 state objects at
`this+0x8c … +0x100` (state = (field − 0x8c)/4). They're driven by `FUN_0046c170`, the same
Enter/Leave/OnEvent protocol as the City (see `city.md`).

Activate (`FUN_0046bb30`): if the registry value `EnteredGarage` is `"1"` (set when you leave for the
Command Centre), go to state 6 (fade in); otherwise go to state 1.

Context: +0x54/+0x58 playlist, +0x64 still bitmap after the playlist, +0x70 state after it, +0x74 scene after it,
+0x108 return state for the build area, +0x10c return state for the video screen, +0x110 video clip.

| # | Enter / OnEvent | Behaviour |
|---|---|---|
| 0 | `FUN_0046c260` / `FUN_0046c360` | play the playlist (click skips), then +0x70 or scene +0x74 |
| 1 | `FUN_0046c540` | first visit (`FirstRun`): `ga0115`; later a random 50/50 `ga0112` / `ga0114` (none with StepOnIt), then 2 |
| 2 | `FUN_0046c760` / `FUN_0046c920` | **main garage** `GA0115.bmp`, mask `GA0115m` |
| 3 | `FUN_0046cab0` | replay `ga0115` → 2 |
| 4 | `FUN_0046cb60` | `ga0702` (unless StepOnIt) → scene 4 City |
| 5 | `FUN_0046cc20` | `EnteredGarage`="1", `ga0401` (unless StepOnIt), still `garage\command\clear.bmp` → scene 9 |
| 6 | `FUN_0046cd60` / `FUN_0046ce30` | `EnteredGarage`="0"; 300 ms cross-fade from the screen (black) to `GA0115` → 2 |
| 7 | `FUN_0046ce70` | `ga0501` (always the first time, flag `ga0501`; later skipped with StepOnIt) → 9 |
| 8 | `FUN_0046cf80` | → 2 |
| 9 | `FUN_0046cfa0` / `FUN_0046d2f0` | **workshop** `GA0501.bmp`, mask `GA0501m`, buttons from table `0x4a1a78`, art `ga0501b` |
| 10 | `FUN_0046d530` | replay `ga0501` → 9 |
| 11 | `FUN_0046d5e0` | lower the selector panel (`paneldn`; `GA0201` on the first visit, `SelectorFirstRun`) → 13 |
| 12 | `FUN_0046d990` | `panelup` → 2 |
| 13 | `FUN_0046e450` / `FUN_0046e910` | **selector panel** `paneldn.bmp`, mask `paneldnm`, table `0x4a1b58`, art `paneldnb` (colour key magenta) |
| 14 | `FUN_0046f000` | `ga0201` → 13 |
| 15 / 16 | `FUN_0046f0b0` / `FUN_0046f150` | build area from the panel (return 16 → 13) |
| 17 / 18 | `FUN_0046f160` / `FUN_0046f4e0` | `ga0302` → 19 / → 2 |
| 19 | `FUN_0046f570` / `FUN_0046f8e0` | **blueprint room** `GA0302.bmp`, mask `GA0302m`, table `0x4a1c38`, art `ga0302b` |
| 20 / 21 | `FUN_0046fc10` / `FUN_0046fc30` | build area from the blueprints (return 21 → 19) |
| 22 | `FUN_0046fc40` / `FUN_0046fd00` | `BuildFirstRun` → 26 (`gabuild` movie) else 24 |
| 23 | `FUN_0046fd60` | return +0x108 |
| 24 | `FUN_0046fee0` / `FUN_004703a0` | **build area**: `gabuild.bmp`, the mechanic peeking in (`GAbidle{i,l,o}`, 84×200 at 554,259), the build panel (`gapanel.mov`). Mask `gabuildm`: 248–255 the panel, 2 the mechanic (→ 26, `gabuild.mov` again). `BI_Model` 0/1/2 = `8482-0006/0007/0005`, troubleshooting = `8482-0008` (computer link) in autoplay — see [build.md](build.md) |
| 25 | `FUN_004708e0` | the mechanic is sent off: `bipan.bmp` cross-fades in over 57,98 515×289 in 500 ms → 26 |
| 26 | `FUN_00470a30` | `gabuild` movie → 24 |
| 27 | `FUN_00470af0` / `FUN_00470f10` | **video screen** `gavideo.bmp`: clip +0x110 at (69,85) 428×320; buttons from `0x4a1d38` (1 back, 2 play/pause; the icon blinks every 500 ms while playing) |
| 28 / 29 | `FUN_004710f0` / `FUN_00471110` | → 27 / return +0x10c |

### Hotspot buttons (`FUN_0046b080`, class vtable `0x491d98`)
Each table entry is 8 ints: normal src (x,y), hover src (x,y), w, h, dest (x,y). A zero entry is a hotspot with no art.
```
workshop  0x4a1a78: [0,0,43,0,43,35,519,6] + 5 bare hotspots
panel     0x4a1b58: [73,3,73,190,45,34,165,266] [44,155,44,342,34,28,136,418] [110,155,110,342,34,28,202,418]
                    [12,57,12,244,34,72,104,320] [155,57,155,244,32,72,247,320] + 2 bare
blueprint 0x4a1c38: [0,0,55,0,55,48,547,35] + 7 bare
video     0x4a1d38: [0,0,58,0,54,49,522,281] [0,50,58,50,58,66,522,338]
```

### Room actions
- **Main** (mask id → state): 1 → 4 City, 2 → 3 replay, 3 → 11 panel, 4 → 7 workshop, 5 → 5 Command Centre, 6 → 17 blueprints.
- **Workshop**: 1 back (8); 2 replay (10); 3/4/5/6 play `GA0511`/`GA0510`/`GA0512`/`GA0513` on the video screen.
- **Blueprints**: 1 back (18); 2/3/4 set `BI_Model` to 1/2/0 with `TroubleShoot`=0 and go to the build area;
  5–7 play `GA0306` on the video screen (via `ga0305` unless StepOnIt); 8 replays `ga0302`.
- **Selector panel** (`FUN_0046e910`): a model carousel over `Build_Model` 0..2 (three-wheeler, four-wheeler, bulldozer).
  The selector object keeps the model that's driven in (+0x3c, −1 none) for as long as the scene lives; the
  panel then shows `GA3Win.bmp` / `GA4Win.bmp` / `GABin.bmp` instead of `paneldn.bmp` (`FUN_0046e290`).
  - **Entering** (`FUN_0046e450`): the model spins (`ga3ws` / `ga4ws` / `gabws`) in the 91×91 window at (144,312)
    and the robot starts waiting.
  - **4 / 5** (`FUN_0046dae0` with "still"): `Build_Model` and `BI_Model` step (wrapping) and `gamodelN.bmp` is drawn
    in the window. If a different model is driven in, it drives out first, and the new one spins afterwards.
  - **6** selects (`FUN_0046dda0`): `ga?wh` in the window, the full-screen `GA3Win` / `GA4Win` / `GABin` movie, then
    a 300 ms cross-fade into its bitmap, then the spin.
  - **Deselect** (`FUN_0046e050`): `ga?wh` in the window, the full-screen `GA3Wout` / `GA4Wout` / `GABout`, then a
    300 ms cross-fade into `paneldn.bmp`. What follows (+0x40): 0 raise the panel (12), 1 the spin, 2 `ga0201` (14).
  - **2** Building instructions (`TroubleShoot`=0): with a model in → 15; otherwise it drives in first, then 15.
    **3** Troubleshooting (=1) → 15. **1** raises the panel (a model that's in drives out first).
    **7** is the robot (clickable only while he's there): `ga0201` again (14), after a model that's in drives out.
  - **The robot** (`FUN_0046e370`, movie at 0,172 57×99, ticks of ~33 ms): wait 200–599 ticks, `jidlein`, hold
    its last frame for 500–1199 ticks, `jidleout`, again. A click on 1, 2, 6 or 7 (+0x54/+0x58) waits until he
    has walked out (at once if he isn't there); the robot then stays away until a model step brings him back.
- **Transitions** (`FUN_0040ac70` to a bitmap file, `FUN_0040aea0` to a surface; stepped by `FUN_00409970`): the
  player snapshots the screen and cross-fades it into the target. `FUN_00409b20` blends each 16-bit pixel per
  channel, `from + table[level][to − from]` with level = elapsed × 256 / ms (`src/engine/transition.ts`). When a
  playlist ends on a room (+0x64 set), state 0 (`FUN_0046c360`) cross-fades the last frame into the room's still
  in 300 ms; a playlist that leaves the scene ends on a cut.

### Surface colour keys
`Surface::SetColorKey` (vtable +0x18) takes a COLORREF: `0xff` red (most sprites), `0xff00ff` magenta
(`paneldnb`, most Command Centre art), `0xbab190` (one Command Centre surface).

### Differences in OpenMaster
- The cross-fades blend with canvas alpha instead of the exe's 5-bit channel table (same linear ramp).
- A click that skips a movie keeps the frame it was on for the cross-fade, as the exe does.

## Garage Command Centre (scene 9): implemented in `src/scenes/command.ts` + `src/garage/programs.ts`

Scene class vtable `0x491830`: `[dtor 0x452970, OnEvent 0x454e30, Activate 0x452a50, Deactivate 0x454640,
Tick 0x454b90]`. It's a single monolithic class (code spans `0x4528a0`–`0x45bcd0`, 47 functions).

### Screen
- **Backgrounds**: `clear.bmp` (dome closed, during the opening) and `inactive.bmp` (console open).
- **Opening** (`FUN_0045a950`): five overlay movies in sequence, each holding its last frame.
  - `cd_open` (266,96 219×147), `pbrick` (170,208 312×192), `tower` (417,215 113×215), `top` (68,41 472×173),
    `forward` (25,235 576×216). A click skips.
  - The first visit (`FirstRun`) then plays the help narration `ga0410.wav` (`FUN_0045a840`, also id 28) with its
    recorded pointer path `ga0410.txt`. A click or Space stops it.
  - **`runbut.mov`** (`FUN_00459d10`, called each tick while the help runs, +0x1228): the track player
    (+0x64) reports a record's mark byte (offset 15) once when the record is reached. `ga0410.txt` has one mark,
    `'A'` at record 1406 (139 231 ms), where the narration explains the Run button. It starts `runbut.mov` in
    player +0x44 (271,220 248×156). The player is closed when the movie ends (+0x1234) or the narration stops.
- **Mask** (`mask.bmp`, palette index = id). An action fires when the press and release land on the same id
  (`FUN_00457a80`, +0x11f8 / +0x11f7).

| id | Action |
|---|---|
| 16–19 | record toggle for slots 0–3 (0 main, 1–3 sensor reactions). Start: StopAllTasks, Drive 0, Off "2", clear the slot to `99,99,99,99`, start recording. Stop: download |
| 20 | download everything (`FUN_0045acd0(…,'c')`) |
| 21 / 22 | rotate the CD to the next / previous model disk (`cd_rotateB` / `cd_rotate`, static noise on the model screen) |
| 23 / 24 | scroll the program list (it wraps between the 9 user programs and the demo) |
| 25 | edit the program name (typed with the game's font; Enter ends) |
| 26 | Loop on/off, then re-download |
| 28 | help |
| 29 | stop the brick, request scene 10 (Garage Nav); Esc does the same |

- **Surfaces and colour keys** (Activate `FUN_00452a50`; COLORREF keys): font `0xbab190`; most art is keyed `0xff00ff`.
- **Drawing** (`FUN_00455b40`, positions in OpenMaster):
  - pressed buttons: `quiz` (515,173), `exit` (568,172), `arrowdn` (482,58), `arrowup` (459,58), `cdchrh` (382,135), `cdchlf` (317,137);
  - while recording: the slot's wiring picture `main` / `white` / `red` / `yellow` at (157,315), plus the blinking plug `mbl` (158,414) / `wbl` (176,315) / `rbl` (167,348) / `ybl` (161,382);
  - slots that hold a program blink a `sensorhigh.bmp` crop;
  - memory gauges come from `guages.bmp` at x=334, (ints − 4) × 0.345 rows per slot;
  - during a download: `totower` (334,366) plus the `flashes` 250×96 frames at (264,170);
  - when Loop is on, `loop` blinks every second at (196,424);
  - the model picture (`3wheel`, `4wheel`, `track`, `truck`, `crusher` for disks 0–4) at (63,277);
  - "no connection" art `noconn1` (262,209) and `noconn2` (453,214);
  - program names at (130,35) / (106,87) / (82,147), then `textmask` at (78,26).
- **Font** (`FUN_00459e10`): `font.bmp` glyph x-offsets per char − 0x20; chars ≥ 0x70 use the second row (y 17–33).

### Live control (`FUN_00454e30`, `FUN_00456380`, `FUN_004579a0`)
- **Inputs**: arrows give ±0x7fff on X/Y; Ctrl and Alt are buttons 1 and 2.
- **Joystick** (set up in `FUN_00452a50`: range ±0x7fff, saturation 9000, dead zone 1500): a moved stick sets X/Y;
  joystick buttons 0 and 1 set buttons 1 and 2, and either coming up clears both. OpenMaster reads it with the
  Gamepad API (`src/engine/joystick.ts`); held arrows win over the stick, where the original keeps whichever wrote last.
- **Routing**: each of −X, +X, −Y, +Y, b1, b2 has a routing byte per disk. Bits 5–4 → motor A, 3–2 → B,
  1–0 → C; `01` adds |input| and `11` subtracts it.
- **Scaling**: sums are divided by the disk's scale (0x1130 → ±7; 0x2260 for the four-wheeler's steering motor).
  Any excess over ±7 is halved and taken off the other drive motor.
- **Sending** on change: `Drive(A, B)`; motor C uses `SetFwd`/`SetRwd` "2" + `On` "2" + `SetPower("2", 2, |C|)`, or `Off` "2".
- **Recording**: each change closes the previous step `[A, B, C, tenths of a second]`. Nothing is recorded while
  standing still. A slot stops after 0xc3 ints.

### Program store (`pbrec.pbd` → localStorage `openmaster.pbrec`)
There are 5 disks (defaults from `FUN_00456570`). Each has 6 routing bytes, 3 scale words, 9 user programs
named `"N: ..."` and one `DEMO`. A program has a loop flag and 4 slots × 200 ints.

| Disk | Model | Routing (−X, +X, −Y, +Y, b1, b2) | Demo (main slot) | Loop |
|---|---|---|---|---|
| 0 | three-wheeler | 04 10 14 3c 01 03 | (0,7,0,4) (7,0,0,4) | yes |
| 1 | four-wheeler (C scale 0x2260) | 01 03 14 3c 00 00 | seven steering/drive steps | yes |
| 2 | track | 34 1c 14 3c 01 03 | square: (7,7,0,20) (7,−7,0,10) ×3 | no |
| 3 | truck | 34 1c 14 3c 01 03 | (7,7,0,20) (7,−7,0,7) ×4 | no |
| 4 | crusher | 34 1c 3c 14 01 03 | (−7,7,0,8) (−7,−7,0,20) | yes |

The original file format: a disk directory, then per disk the routing (6 bytes), 3 scale words, user and demo
counts, 40-byte names, per-program offsets, and per program a loop byte plus 800 ints. A running checksum
`·0xcad + 0xe` sits in the header. OpenMaster stores the same data as JSON instead.

### Download (`FUN_0045acd0` → `FUN_0045af60` steps)
OCX calls are made by method index (`FUN_0041d260`); the method order follows the control's dispatch table. For "all":
1. `UnlockFirmware("Do you byte, when I knock?")`, `DeleteAllTasks`, `DeleteAllSubs`.
2. `SetSensorMode(0..2, 1, 0)`; `SetVar(10/11/12/31, const, 0)`; `StopAllTasks`, `Drive(0,0)`, `Off("2")`.
3. **Task 0** (`FUN_0045b0d0`): `BeginOfTask(0)`, `StartTask(1)`, one `OnWaitDifferent("012", A, B, C, t)`
   per step, `Off("012")`, `StartTask(0)` if Loop, `EndOfTask`.
4. **Task 1** (`FUN_0045b1f0`, sensor watcher): `SetVar(10..12, sensor 0..2)`, then `Loop(forever)` with three
   `If sensorN …`; each sets var 21 = 10/11/12 and starts task 2 when that sensor's slot holds a program.
5. **Subs 1–3** (`FUN_0045b540` / `b630` / `b720`): same as task 0 for slots 1–3.
6. **Task 2** (`FUN_0045b820`): `StopTask(0)`; `If var21==7 GoSub 1`; `If ==6 GoSub 2`; `If ==5 GoSub 3`; `EndOfTask`.
7. Finish: `SetVar(31, const, 0)`. The user starts the program with the Run button on the brick.

OpenMaster sends all of it in this order (`src/garage/programs.ts`, `downloadPlan`). Tasks 1 and 2 are built
with the ported control-flow compiler below.

### Control-flow compiler (Spirit.ocx), ported in `src/brick/compiler.ts`
DownloadMode records control flow as commands (`If` 0x33, `Else` 0x34, `EndIf` 0x35, `Loop` 0x2f, `EndLoop` 0x30,
`While` 0x31, `EndWhile` 0x32). The compiler pass (`FUN_10024110` walking the records) turns them into bytecode.
Every branch offset is counted from the position of the offset field itself.

| Construct | Emitter | Bytes |
|---|---|---|
| `If(src1, n1, rel, src2, n2)` | `FUN_100242d0` | `95 [rel<<6 \| src1] [src2] [n1 lo] [n1 hi] [n2] [off lo] [off hi]` |
| `Else` | same | the If's offset becomes (pos of `72` − field) + 3, then `72 [lo7] [hi]`, forward to EndIf |
| `EndIf` | same | patches the last field with end − field: 7-bit split if the byte before it is `72`, else LE16 |
| `While(...)` / `EndWhile` | `FUN_10024c40` | `95 …` body `72 [(s+6) \| 80] [(s+6) >> 7]`; the 95's offset = s + 2 |
| `Loop(2, 0)` (forever) | `FUN_10024880` | body, then `27 [u \| 80]` if u < 0x80, else `72 [u \| 80] [u >> 7]` |
| `Loop(src, n)` | same | `82 src n`, `92 [off]`, body, `72 [back \| 80] [back >> 7]`; the 92's offset = end − field |

Relational operators: 0 `>`, 1 `<`, 2 `==`, 3 `!=`. `If` record fields: +3 src1, +4 src2, +0x10 n1, +0x14 n2,
+0x1d relop. `Loop` record fields: +1 src, +8 n. The exe passes OCX arguments through `DISPPARAMS` in reverse
(`+0x188` is the last argument), which gives `SetVar(var, src, n)`, `If(src1, n1, rel, src2, n2)` and `Loop(src, n)`.

**Task 1** (sensor watcher, exact call sequence of `FUN_0045b1f0`):
```
SetVar(10,10,0) SetVar(11,10,1) SetVar(12,10,2)
Loop(2,0)                                  ; forever
  If(9,s,>,2,0)  for s = 0,1,2             ; sensor s fired
    SetVar(21,0,10+s)                       ; var21 = var(10+s)
    If(0,21,==,2,7) StartTask(2) EndIf      ; only if slot 1 holds a program
    If(0,21,==,2,6) StartTask(2) EndIf      ; slot 2
    If(0,21,==,2,5) StartTask(2) EndIf      ; slot 3
  EndIf
EndLoop
```
**Task 2** (`FUN_0045b820`): `StopTask(0)`; `If(0,21,==,2,7) GoSub(1)`; the same with 6 → `GoSub(2)` and 5 → `GoSub(3)`.
Task 0 begins with `StartTask(1)`, so the watcher runs alongside the main program.

Source 10 (in `SetVar(10+n, 10, n)`) is read as the brick's own per-sensor value. Its exact meaning in the
CyberMaster firmware isn't confirmed, so OpenMaster sends the numbers unchanged.

### Contact with the brick (`FUN_00454e30` tick, `FUN_00459b10` reconnect)
The tick returns early during the opening (+0x1238), the help (+0x1228) and a download (+0x6c), so none of this
runs then.

- **Fields**: +0x120c contact, +0x1214 contact lost, +0x1254 the no-contact movies have played, +0x1204 battery (mV),
  +0xe2c last battery read, +0xe30 last status voice.
- **Losing contact**: Activate probes the brick (5 tries) and reads the battery. Contact drops when a battery read
  fails, a `Drive` isn't acknowledged (`FUN_0041df60`), or a download can't start (`FUN_0045acd0`).
- **Reconnecting**: while +0x120c is 0, `FUN_00459b10` runs a step every few ms. Its first step sets +0x1214. Then it
  walks the link checks until the brick answers, which clears +0x1214 and sets +0x120c.
- **Battery** is re-read every 240 s while in contact.
- **Voices** (sounds +0x140/+0x144/+0x148):
  - In contact, +0xe30 is reset every tick, so the check runs every frame: if 0 < battery < 0x1450, `ga0452`
    (low battery) plays whenever neither it nor `ga0451` is playing. It repeats for as long as the battery is low.
  - With +0x1214 set, `ga0451` ("no contact") plays at once and then every 60 s.
  - `ga0451` also plays on the record buttons (16–19, `LAB_0045815a`) and on download (20) while contact is lost.
    Without contact the record buttons don't record and Loop (26) does nothing.
  - `ga0450` is loaded and freed but never played.
- **Movies**: the first tick with +0x1214 set (and +0x1254 clear) plays `no_contact01` in player +0x3c
  (460,215 85×105) and `no_contact02` in +0x40 (260,210 70×115). These are the brick's and the tower's antennas
  drooping. When contact returns with +0x1254 set, `no_contactR01` / `R02` stand them up again. The players close
  when the movies end.
  - While +0x1214 is set (and not during the opening or the help), `FUN_00455b40` draws the drooped `noconn1`
    (262,209) and `noconn2` (453,214) under the players.
- **Recording**: without contact, recording stops (+0xa4 = 0) and `record.wav` (+0x160) is cut.

OpenMaster probes with `alive()` every 500 ms while the tower port is open. With no tower, the no-contact state starts
as soon as the opening and help are over, as it does in the original without a tower.
