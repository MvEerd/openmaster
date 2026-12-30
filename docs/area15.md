# Area 15 cockpit (scene 6): Manual Control and Draw'n'Drive

These are reverse-engineering notes from `Cybermas.exe` v1.01. The code is in `src/scenes/area15.ts` (the scene) and `src/area15/`:
- `dnd.ts`: the map model and the planner;
- `program.ts`: the brick interpreter and the runner;
- `drawdrive.ts`: the Draw'n'Drive screen.

The cockpit code spans 0x422000–0x434270 in the executable.

## Cockpit object (init `FUN_00426520`, frame `FUN_00425340`)

| Field | Object | Functions |
|---|---|---|
| +0x10c | map / route controller | ctor `FUN_00428b40`, frame `FUN_0042a080`, factors `FUN_00428910`, maps `FUN_00428f20` |
| +0x110 | event palette | ctor `FUN_0042d9e0`, load `FUN_0042ddd0`, frame `FUN_0042e080` |
| +0x12c | environment palette | ctor `FUN_004303d0`, objects `FUN_00430050`, load `FUN_00430750`, frame `FUN_00430930` |
| +0x118 | manual drive | ctor `FUN_00433a00`, frame `FUN_00433ac0` |
| +0x128 | brick poller | ctor `FUN_00431000`, load `FUN_00431140`, frame `FUN_004322d0`, tools `FUN_00431dc0`, engine sound `FUN_00431f90` |
| +0x78 | odometer font `gfx\0-9.bmp` | counters `FUN_00428450` / `FUN_004284d0` / `FUN_004285a0` |
| +0x1c | tutorial track player | `FUN_004256e0` |

Buttons are read with `FUN_004236b0`: state 2 = just pressed, 1 = held, 3 = released over the button. The ids come from `button.cfg`, hit-tested on `gfx\mask.bmp`:

| Id | Button | When it acts |
|---|---|---|
| 1, 2 | Event palette up / down | on press |
| 3, 4 | Object palette up / down | on press |
| 5 | Manual / Draw'n'Drive | on release |
| 6 | Help | on release |
| 7 | Build | on release |
| 8, 9 | Map − / + | on release |
| 10 | MapClear (mask only) | on press, then while held |
| 11 | Exit | on release |
| 12 | Start | on release |
| 13 | TachoReset (mask only) | on press |

- **Build.** Sets `AssemblyLine` to the current screen (1 manual, 2 Draw'n'Drive) and `BuildTruck` = 1, then goes to the assembly hall (scene 8). On the way back in, the cockpit opens on that screen and clears `AssemblyLine`.
- **Odometers.**
  - Trip (`DAT_004c6274`, 0–999) is drawn as `XX.X` at (515,106).
  - Total (`DAT_004c6278`) is drawn as total / 10 in four digits at (69,106).
  - Both use the 14×14 glyphs on the bottom row of `0-9.bmp`: 0–9, then the decimal point.
  - TachoReset clears the trip.

## Manual Control (`FUN_00433ac0`)

**Targets.**
- Arrow up gives drive −7 and arrow down +7.
- Arrow left gives turn −7 and arrow right +7.
- Letting go of left or right zeroes the turn at once.

**Ramping.** Every 131 ms (0x83), drive and turn each step one towards their target.

**Motor powers.** Motor A = turn − drive and motor B = −(drive + turn), each clamped to ±7. These are sent with `Drive(A, B)`. Forward is 7/7. A turn on its own spins on the spot; a turn while driving pivots on one track.

**Tool motor.** Ctrl runs motor "2" one way, Alt the other, and releasing either turns it off (`DAT_0049eefc` = 2 / 1 / 0).

**Joystick.** Activate (`FUN_00425e80`) keeps the wrapper's default: range ±7, saturation 9000, dead zone 1500.
- While X or Y isn't 0, or either just changed, they replace the ramped values: X is the turn, Y the drive.
- Button 0 works like Ctrl and button 1 like Alt; either coming up turns the tool off.
- A stick off centre counts as moving for the engine sound.
- Before driving starts (`FUN_00431db0` false), a push past ±6 or a button calls `FUN_00431450` like an arrow,
  Ctrl or Alt does. OpenMaster doesn't port that step for either.
  OpenMaster reads the first Gamepad API pad (`src/engine/joystick.ts`).

**Meters.** Meter 2 shows |A| + |B|; meter 1 shows it too, but only while the brick answers.

**Odometer.** While the brick answers, (|A| + |B|) × ms accumulates. Every 25000 adds one to the trip and the total.

**Engine sound.** Holding a direction (or the stick off centre) sets the poller's engine state to 1, letting go sets 2 (see below).

## Brick poller (`FUN_004322d0`)

**Checks.** One per frame, in turn:
- alive every 7 s;
- the tool sensor every 2 s: `Poll(10, 1)` reads 0 none, 5 fork, 6 claw, 7 blade (`DAT_004c7124`);
- the battery every 300 s and when contact begins;
- LowBattery (`pbpoll.cfg`) while the battery meter is below frame 2.

**Meters.**
- Without contact: battery 0, radar frame 1, tool icons off.
- With contact: the battery reading, radar frame 3, and the icon of the connected tool (meters 5 fork, 6 claw, 7 blade).

**Lost contact.** When the brick stops answering, `LostContact` (ar0308) plays.

**Tool changes outside a run** (`FUN_00431dc0`):
- a tool coming on says `<Tool>Connected`;
- one coming off says `<Tool>Disconnected`, and the tool motor then runs 2.2 s (`FUN_004340a0(2)`, +0x290 = 0x898).

**Engine sound** (`FUN_00431f90` / `FUN_004321b0`). Only while the brick answers:
- at contact, `t_on` plays once, then `t_idle` loops;
- state 1 (driving): `t_accel`, then, 250 ms before its end, `t_drive` loops and the idle stops;
- state 2 (slowing): `t_decel`; 250 ms in, the drive loop stops; 250 ms before its end, back to rest;
- state 3 (Start pressed): the drive loop stops and idle loops.

Runs set state 1 when a move starts and 2 when it finishes.

**Random ambience.** The cockpit has six random-sound slots (+0x3c…+0x50, played with probability 0.0005 per frame), but the original never loads them, so they stay silent.

## Draw'n'Drive

### Palettes

**Event palette.**
- The rect is R8,76,136,316.
- It has 2 columns × 5 rows of 32×32 icons from `dndevent.bmp`, at x 8 / 45 and y 136 + 37n.
- Column 0 shows type `(first + row) % 12` and column 1 shows that + 12.
- Up and down step `first` by one; it starts from `EventPaletteFirstVisible`.
- The icon under the pointer plays its `dndevent.cfg` animation:
  - frames `FirstFrame…Frames-1` at 80 ms each;
  - the `DelayFrame` for 1000 ms;
  - otherwise the `StaticFrame`.
  - Frame numbers are relative to `Bank` (one 32-pixel row per frame).
- When an icon is dragged out, a fresh copy appears in its place.

**Event types** (table `0x49ecb8`; the map sprite is the `dndeve16.bmp` frame from `FUN_004331d0`):

| # | Type | # | Type | # | Type | # | Type |
|---|---|---|---|---|---|---|---|
| 0 | ClawConnect | 6 | ForkUp1 | 12 | ClawDisconnect | 18 | ForkDown2 |
| 1 | ClawUp2 | 7 | BladeConnect | 13 | ClawDown1 | 19 | BladeDisconnect |
| 2 | ClawDown2 | 8 | BladeUp | 14 | ClawUp1 | 20 | BladeDown |
| 3 | ClawDown3 | 9 | BladeShovel1 | 15 | ForkConnect | 21 | BladeShovel2 |
| 4 | ForkDisconnect | 10 | Wait1 (3 s) | 16 | ForkUp2 | 22 | Wait2 (5 s) |
| 5 | ForkDown3 | 11 | Wait3 (10 s) | 17 | ForkDown1 | 23 | Wait4 (20 s) |

`dndevent.cfg` also has ClawUp3, ForkUp3, Speed1–3 and Wait5, but the palette never shows them.

**Environment palette.**
- It has 2 × 5 icons from `envobj.bmp` at x 563 / 600 (rect 563,136–632,316).
- The icon is `first + column × 5 + row`. Up and down step `first` by 10 (0–40); it starts from `EnvPaletteFirstVisible`.
- There are 50 objects (table `0x49e988`), from `oildrums` to `con2`.
- Each object has up to four pictures in `dndgfx.cfg` (`<name>_0/_90/_180/_270`), loaded until one is missing; `default` marks the one placed first.
- The colour key is magenta.

### The map (`dndarea.cfg`)

- **Area.** R169,471,72,374 (l r t b); the controller keeps 170,73–470,373. 1 px = 1 cm, and the grid squares are 30 cm.
- **Factors.** pix2tacho = `PixelToTacho` (595) × 0.01 = 5.95 counts per pixel. ang2tacho = `AngleToTacho` (55) / 90 per degree; the registry value `Area15Nav\TachoTurn` / 4 overrides it.
- **Route.** The route is a linked list of sprites: the start (dndpoint frame 1), then points (dndpoint frame 0) and events (dndeve16).
  - Lines are drawn centre to centre with a white 2-px pen (`FUN_0042eb00`).
  - The truck icon (`truckico.bmp`, pointing up = 270°) sits on the start, turned to face the first line (`FUN_00432e40`).
- **Editing:**
  - A click on empty map adds a point after the last node (`FUN_004296c0`).
  - Points, events and the start can be dragged; sprites stay wholly inside the map (`FUN_0042f350`).
  - Letting go of a node over another node puts it back where it was. The last node let go over the start closes a **loop**, which needs at least two other nodes (`FUN_00429e30`).
  - An event dropped on a node replaces it. Dropped within 9 px of a line, it's inserted there. Anywhere else it's refused (`FUN_0042a380`).
  - Right-click: an event becomes a point again, and a point is removed (`FUN_00429ab0`).
  - Environment objects: drop one from the palette over the map to place it. Dragging moves it, a click turns it to its next picture (`FUN_0042fc90`), and right-click deletes it (`FUN_00429bb0`).
  - MapClear held for 3.5 s (0xdac ms) clears the route and the objects. Pressing it plays cue 0x36 (`FUN_00429c10`).
- **Maps.** There are five, chosen with Map − / + (`FUN_00429d70`). The number is drawn from `1-5.bmp` (frames 1–5, blank, "?") at (298,396).
  - The original saves them to `a15_maps.bin`. Each map is a run of 32-byte records `{kind, frame, x, y, obj, rot, flag, next}`: kind 1 event, 2 point, 3 start, 4 object.
  - A sixth map is the tutorial's scratch map.
  - OpenMaster keeps the maps in localStorage.

### Planner (`FUN_0042b710`)

**One node per call.**
- The node's event runs first.
- Then the truck turns by the angle between the incoming and outgoing lines and drives the outgoing line. Turn = degrees × ang2tacho and drive = pixels × pix2tacho.
- At the start there's no turn: the player stands the truck facing the first line.
- A loop goes through the start and turns back onto the first line.

**Tools.** The required tool is held at +0x204: 5 fork, 6 claw, 7 blade. Tool events check it against the sensor reading (`DAT_004c7124`) when they run.

**Event behaviour.** Cue numbers index the table `0x49e538`, the sections of `sounds.cfg`. "Tool down / up" is var 10 = 2 / 1 with command 4.

| Events | What happens |
|---|---|
| Connect | read the tool sensor; if it's already that tool, `<Tool>Connected` at once. Otherwise tool down, then `Connect<Tool>` every 10 s (`FUN_0042d670`) while the sensor is polled; a different tool on the truck is waited off with command 3 (var 7 = 0). Then `<Tool>Connected` |
| Disconnect | read the sensor; anything but that tool is `WrongTool` and the run stops. Otherwise `Disconnect<Tool>` (repeated every 10 s) and command 3 with var 7 = 0 until it's off, then `<Tool>Disconnected` |
| ClawUp1, ForkUp1, BladeUp | `RaiseClaw` / `RaiseFork` / `LiftBlade`, tool up |
| ClawDown3, ForkDown2, BladeDown | `DropClaw` / `DropFork` / `DropBlade`, tool down |
| ClawDown2, ForkDown1 | turn −50° and drive 15 cm; `PlaceObject` / `DropContainer`; tool down; back 15 cm; turn +50° |
| ClawDown1, ForkDown3 | the same, swinging +50° first |
| ClawUp2, ForkUp2 | tool down; `InsertObjectClaw` / `PlaceContainer`; wait for the touch sensor (command 5); `ObjectDetected` / `LiftContainer`; tool up |
| BladeShovel1 | blade down, `AutoShovelOn`, 11 small moves, `AutoShovelOff`, blade up |
| BladeShovel2 | blade down, `AutoShovelOn`, 17 moves, `AutoShovelOff`, blade up |
| Wait1–4 | `Wait3/5/10/20`, var 6 = 30 / 50 / 100 / 200 and var 1 = 2, then the PC counts down (`FUN_0042a9f0`) |
| any tool event with the wrong tool | `WrongTool` (0x2f); the run stops (`FUN_0042a7e0`) |

**Shovel moves**, as (degrees, cm), from the constants at `0x49119c`:
- BladeShovel1 (e4 machine at `0x42c8ec`): (−30,8) (30,10) (0,−10) (−30,−8) (30,12) (0,−12) (30,8) (−30,10) (0,−10) (30,−8) (−30,0)
- BladeShovel2 (e4 machine at `0x42c92c`): (−60,40) (100,40) (0,−40) (−100,−20) (80,30) (0,−30) (−80,−20) (60,40) (0,−40) (60,40) (−100,40) (0,−40) (100,−20) (−80,30) (0,−30) (80,−20) (−60,0)

**Wait countdown.** By time left:
- under 15 s, `Seconds15`; under 10 s, `Seconds10`;
- then `Five`, `Four`, `Three`, `Two`, `One`, one per second;
- the cue for the wait's own length is skipped (it was just said);
- under 1 s the truck moves on, and `TruckContinue` plays when the time is up.

**Stop and resume** (`FUN_0042a7e0`, `FUN_0042a5c0`):
- Start pressed during a run, or Space, stops it with `TruckPause` (unless the truck is still on the start).
- The node (+0x240) is kept. If the line's drive had begun (+0x48), the tacho counts done are added to +0x44.
- The next Start carries on from that node: it runs the node's event again, then the rest of the line, without the turn, and says `TruckContinue`.
- A wrong tool or lost contact also keeps the node, so Start retries it.
- At the route's end, or after any change to the map, the next run starts from the beginning.

**Meters and trip during a run** (`FUN_004293a0`):
- moving (+0x84 = 1): meters 1 and 2 both show power × 14 / 3 (14 at speed 3);
- working the tool (+0x84 = 2): meter 2 shows 9;
- the trip goes up one unit per 150 tacho counts.

### On the brick (`FUN_0042c9a0`, runner `FUN_0042ab50`)

The runner downloads one interpreter, then feeds it one command at a time. Its step machine (+0xe8) writes one variable per frame and polls var 30.

**Starting and stopping.**
- Each Start runs states 0x21–0x27: `StopTask(0)`, var 30 / 1 / 10 = 0, `StartTask(0)`, var 5 = power, var 17 = 0.
- A stop runs states 0x29–0x2f: var 17 = 1, poll var 30 (the tacho for +0x44), `StopTask(0)`, `Off("012")`, var 10 / 30 / 1 / 4 = 0, `StartTask(0)`.

**Commands.**
- A move is var 3 = drive, var 2 = turn, var 1 = 1.
- The runner polls var 30 until its low 3 bits name the command, then writes var 30 = 0 (+0xf6).
- It reads the tool sensor with `Poll(10, 1)` (states 3, 0xb, 0xe, 0x12).

**Task 0, the command loop.** Var 1 is the command, and the task clears it when the command is done.

| Var 1 | Command |
|---|---|
| 1 | `SetPower("01", var 5)`. Turn on the spot by var 2: motor 0 forward / motor 1 back for positive, the other way for negative. Then drive var 3 (negative = back) with var 9 = 1 |
| 2 | no branch: a wait's var 1 = 2 is just cleared (the PC does the timing) |
| 3 | `While(source 10[1] != var 7)`: wait until the tool sensor reads var 7 |
| 4 | `OnWaitDifferent("2", …, ±7, 25)`: tool up (var 10 = 1) or down (var 10 = 2) until it stalls, then `Off("2")` |
| 5 | wait for touch sensor 1 |

When a command finishes, the task sets var 30 to its number.

**Task 1.** Var 30 = (var 30 & 7) | (tacho 0 & 0xfff) × 8, which reports progress. Var 16 = 1 runs the tool motor.

**Sub 0, one leg.**
- Clear the tachos and run until tacho 0 reaches var 4.
- When driving straight (var 9 = 1), the side that's ahead floats until the other catches up.
- Var 17 = 1 holds the motors (pause).

**Runner settings.** The speed level (+0x1fc) is 3, which gives power 2 / 4 / **7** for levels 1–3. `Area15Nav\Lever` = 1 flips the tool motor's direction.

### Start, Help

- **Start.** Start runs the route; pressed again, or with Space, it stops (see Stop and resume). At the route's end the truck icon goes back to the start.
- **Help.** Help plays the screen's tutorial:
  - Manual Control: `ar0303.wav` with `a15_mtut.bin` (1,622 records, 91 s).
  - Draw'n'Drive: `ar0304.wav` with `a15_dtut.bin` (2,078 records, 133 s), on the scratch map with both palettes at 0 (`FUN_0042a1c0`).
  - The recorded button states are replayed through the real input handlers. In Draw'n'Drive the tutorial clicks four points, moves two of them, drags ClawConnect, ClawUp2 and ClawDown1 onto the lines, scrolls the object palette a full turn and places two objects.
  - A click, Space or Esc ends the tutorial early. The player's map then comes back.

## Differences in OpenMaster

### Hardware verification (2026-10-17)

Tested with the CyberMaster RF tower on COM8 through a Prolific PL2303HXA using driver 3.3.11.152.
The full Draw'n'Drive interpreter downloaded and completed a zero-movement command through the actual
`Brick.send` implementation, using a native serial transport for the hardware test. The completion
poll returned `var30 & 7 == 1`; tasks were then stopped and all motors switched off. This did not test
a physical route or tool movement.

Two hardware-confirmed corrections:

- Alternate command bit 3 for consecutive new commands; retries preserve the same frame. Otherwise
  data blocks are acknowledged as duplicates and the download remains incomplete. Original Spirit.ocx
  reports status 5 as `Already in DL when recieving Begin`. A final block (`seq=0`, zero data bytes)
  ended the interrupted transfer during diagnosis; tasks were cleared before the next download.
- Normalize comparison constants into the first, 16-bit operand, swapping greater/less relations
  when operands move. A captured original OCX block and a hardware conditional-program test confirm
  this ordering. The prior second-operand immediate prevented the interpreter from recognizing
  command 1, even when its program had downloaded successfully.

Web Serial also needs to release a reader after a recoverable parity error and acquire the replacement
readable stream. Opening a COM port alone is not proof that the brick is answering.

**Without a brick.** The original won't start a run without one. OpenMaster simulates it on the map instead, at about 25 cm/s and 120°/s, with the same cues:
- tool moves take 1.5 s and the touch sensor 3 s;
- fitting or removing a tool takes 4 s after the prompt;
- the tool is remembered between runs.
