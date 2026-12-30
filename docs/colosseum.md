# Colosseum: reverse-engineering notes

Source: `Cybermas.exe` v1.01 (addresses are Ghidra's `FUN_<address>` for that build). Data lives in `coloseum\` (spelled that way on the disc).

## Colosseum Nav (scene 5): implemented in `src/scenes/colosseum-nav.ts`

The constructor `FUN_00471cb0` (scene vtable `0x492270`, name `"Coloseum Nav "`) builds 13 state objects at
`this+0x7c … +0xac`, driven like the City and Garage (Enter / Leave / OnEvent; see `city.md`).

Activate (`FUN_004720e0`):
- If `EnteredColosseum` is `"1"`, you're coming back from the arena: state 10.
- Otherwise it clears `CoTrouble` and goes to state 7 if `ShowBuild == 1`, else state 1.

| # | Enter / OnEvent | Behaviour |
|---|---|---|
| 0 | own class | movie queue (+0x54); still bitmap +0x6c (the locker room); then state +0x70, or scene +0x74 |
| 1 | `FUN_004745e0` | first visit (`FirstRun`): `co0204`, `co0321`. Later: `co0204` (20%) or `co0320_b`, then one of `co0321`/`co0307`/`co0308`. Skipped with StepOnIt |
| 2 | `FUN_00474800` | back from the bench: optional `co0220`/`co0221`, then `co0320_a`, `co0320_b`, random `co0321`/`co0307`/`co0308` |
| 3 | `FUN_004749c0` / `FUN_00474b60` | **locker-room hub** `conj.bmp`, mask `comask.bmp` |
| 4 | `FUN_00474d70` / `FUN_00475000` | `bipan.bmp` drops in with `bipandn.wav` (its position follows the sound) |
| 5, 6 | `FUN_00475290`, `FUN_00475480` | first time: `co0301` to the bench |
| 7 | `FUN_00475600` / `FUN_00475d10` | **bench** `cobi.bmp` + build panel (`copanel`). `SelectBuild`: `co0380.bmp` on the screen with `co0380.wav`, mask `cocsmask` 1 Stinger / 2 Crusher / 3 City / 4 eject. `cobimask` 5 = City. Troubleshooting opens the Crusher at step 121 (final test) in autoplay — see [build.md](build.md) |
| 8 | `FUN_004760c0` / `FUN_00476330` | the panel goes up with `bipanup.wav` → 3 |
| 9 | `FUN_004764c0` | `EnteredColosseum`="1", stop the ambience, `co0409` (unless StepOnIt) → **scene 7** (still `coloseum\flag\screen.bmp`) |
| 10 | `FUN_00476600` | `EnteredColosseum`="0"; `co0216` + `co0420` if `CoTrouble`, else `co0218` + `co0321` → 3 |
| 11 | `FUN_0045f2e0` | bench close |
| 12 | `FUN_00476720` / `FUN_00476780` | walker 1 was clicked: he's sent off; once the crew is gone → 2 (from the hub) |

**Hub mask** (`comask.bmp`):

| id | Box | Action |
|---|---|---|
| 1 | 554,207–628,274 | walker 0 (see below) |
| 2 | 11,168–84,280 | walker 2 |
| 3 | 391,346–471,389 | building instructions (`TroubleShoot`=0) → 4 |
| 4 | 24,121–118,156 | the arena door → 9 |
| 5 | 542,433–640,470 | back to the City (scene 4) |
| 6 | 114,335–187,380 | troubleshooting (`TroubleShoot`=1) → 4 |
| 7 | 548,59–625,150 | walker 1 |

Ambience: `atmo_locker_room.wav` loops while you're in the hub.

### The walking crew (`src/colosseum/crew.ts`)
`FUN_004733a0` is one tick (one scene event, ~33 ms), `FUN_00473e00` starts the crew, `FUN_00473e70` sends the
walker off and `FUN_004731d0` handles clicks. It runs in the hub (3), under the dropping panel (4) and at the
bench (7). The movies and their rects come from Activate (`FUN_004720e0`):

| Walker (+0xf6) | Rect | In / idle / out | Idle |
|---|---|---|---|
| 0 | 555,191 69×80 | `cowalkb1` / `b2` / `b3` | `b2` loops 30–129 times |
| 1 | 539,64 73×79 | `cowalkc1` / – / `c3` | `c1`'s last frame is held for 550–1349 ticks; sent off, he plays `c2` before `c3` |
| 2 | 9,194 104×77 | `cowalka1` / `a2` / `a3` | `a2` loops 10–29 times |

- **States** (+0xf4): 0 off → 5 wait (20–39 ticks the first time, then 100–699) → 1 a random walker → 2 walks
  in → 3 idles → 4 walks out → 5.
- **Leaving** (+0x100): set when he's sent off or while the build panel is up (`FUN_0040ece0`). The walker goes
  out at once, and when he's gone the crew stops (state 0) and the pending Nav state (+0x108, 2 or 6) follows.
- **Clicks in the hub**: mask 1 on walker 0 or mask 2 on walker 2 → state 2 (`FUN_00474800`), which then begins
  with his line (`co0220` for walker 0, `co0221` otherwise); a walker who isn't idling walks out first and
  the line is skipped. Mask 7 on walker 1 → state 12.
- **Occluders** (+0x104, at the bench and under the panel): after the walker `FUN_00473b70` draws what stands in
  front of him: `cooffice.bmp` (opaque) at 553,157, `cobalcony.bmp` at 492,91, `cotunnel.bmp` at 9,193 (red key).

**Differences in OpenMaster:**
- Entry state 7 (`ShowBuild`) isn't used.

## Colosseum arena (scene 7): implemented in `src/scenes/colosseum.ts` and `src/colosseum/`

Scene vtable `0x491350`: `[dtor 0x434320, OnEvent 0x435520, Activate 0x434430, Deactivate 0x435250, Tick 0x4355e0]`.
The arena code spans about 120 KB (362 functions, `0x434270`–`0x4528a0`).

### Screen framework
- `FUN_00435520` asks the current screen (+0x708) to `Update` (vtable +4) every frame. The answer is:
  - 0 → stay;
  - −2 → request scene 5 (Locker);
  - −1 → request scene 4 (City);
  - n → switch to the screen at `+0x70c + 4n`.
- Activate (`FUN_00434430`) builds the screens and fills the table at `+0x70c` (index n → `+0x70c + 4n`):

| Index | Field | Constructor | Screen | Data | OpenMaster |
|---|---|---|---|---|---|
| 1 | +0x734 | `FUN_00441c10` (vt `0x491560`) | Flag menu | `Flag\Flag.dat`, `Flag\Screen.bmp/.msk` | `flag.ts` |
| 2 | +0x744 | `FUN_00445250` (vt `0x491668`) | High scores | `High\High.dat`, `High\<game file>` | `tables.ts` |
| 3 | +0x738 | `FUN_00448270` (vt `0x491740`) | One-player match | `Play\OnePlay.dat`, `Play\Screen.*` | `match.ts` |
| 4 | +0x73c | `FUN_0044de40` (vt `0x4917c8`) | Two-player match | `Play\TwoPlay.dat/.msk` | `match.ts` |
| 5 | +0x748 | `FUN_00442c20` | Game select (to play) | `Game\Select.dat`, `Game\Screen.*`, `L0001.DAT`, `U????.DAT` | `tables.ts` |
| 6 | +0x74c | `FUN_0043bf80` | Design: pick a game | `Design\Select.dat`, `Design\Screen.bmp`, `Game\Screen.msk` | `design.ts` |
| 7 | +0x750 | `FUN_00436b20` (vt `0x491408`) | Design (level editor) | `Design\Design.dat`, `Design\Tutor.dat`, `s*.msk` | `design.ts`, `radar.ts` |
| 8 | +0x740 | `FUN_004464e0` (vt `0x4916c0`) | Game select (high scores) | `Game\Select.dat`, `High\Screen.bmp` | `tables.ts` |
| 9 | +0x754 | `FUN_00442960` | Golden finish | `Play\Golden.bmp/.wav` | `tables.ts` |

- **Screen vtable**: [0] dtor, [1] Update (`FUN_00435db0` base), [2] Init/load, [3] Appear, [4] Run, [6] Unload, [7] tutorial Appear.
  Shared base slots 10–13 are `0x436480`, `0x435f40`, `0x436180`, `0x4361c0`; +0x2c is "load button from section".
- **Tutorials**: each Init calls slot 19 (`FUN_00436490`) with its name (`FLAG`, `DSEL`, `DESIGN`, `GSEL`, `HIGH`,
  `HSEL`, `ONEP`, `TWOP`), which bumps the registry value `Colosseum\<name>EntryCount`. The base Update then
  takes the tutorial Appear (slot 7, update state 5) while the count is below 3, so a screen narrates itself
  on its first two visits; after that it uses the normal Appear (state 1). Clicking the referee on an idle
  screen sets the update state to 5 again (`param_1[4] = 5`) and replays it. OpenMaster keeps the counts in
  `openmaster.flag.Colosseum.<name>EntryCount` (`entryCount` in `arena.ts`).
- **Sounds**: `FUN_0044de10(n)` plays `SFX.dat` line n + 6 (the slides `Slide82/11/72/71/81`) and `FUN_0044ddd0`
  a random "appear" sound (lines 11–14, `Button10/20/25/28`).
- **Referee** (+0x88):
  - `FUN_0044db00(state)` sets the picture: 1 `ref_intro.mov`, 2 `ref_up`, 3 `ref_down`, each at (206,305) 235×175.
    State 4 is the still `ref_cut.bmp` at (222,394).
  - `FUN_004523b0(line, priority)` plays a line from `General\Referee.dat` (`F0000…`, 78 lines; `*I` / `*C`
    prefixes mean the Colosseum folder).
  - `FUN_0044d9c0(line, ms)` waits until that line has played ms milliseconds. A click or Space (DIK 0x39) cuts it.
- **Sounds**: `General\SFX.dat` holds punches, slides and button-appear sounds; `Play\Crusher.dat` holds 59 Crusher lines.

### Flag menu (`FUN_00441c60` Init, `FUN_00442010` Appear, `FUN_004421a0` first-visit Appear, `FUN_004425f0` Run)
- `Flag.dat` has 5 buttons, each a 2-frame horizontal strip (normal / pressed):

  | Id | Button | Position |
  |---|---|---|
  | 1 | One player | (284,127) |
  | 2 | Two player | (285,220) |
  | 3 | High scores | (104,332) |
  | 4 | Design | (444,332) |
  | 5 | Resume | (275,332), only when a game is saved |

- `Coloseum.dat` gives Exit (`bExit.bmp`, vertical strip, at 560,450) and Locker (`bLocker.bmp`, horizontal, at
  0,443); both have 8 frames at 60 ms.
- **Mask** `Flag\Screen.msk`: 1–5 the buttons, 240 the referee (cuts the speech), 254 Locker, 255 Exit.
- **First visits** (`FUN_004421a0`, the tutorial Appear while `FLAGEntryCount` < 3): referee intro, then line 1,
  with buttons 1–4 appearing at 0x84b / 0xffb / 0x1be2 / 0x27cd ms into it. Then lines 0x11, 0x10 and 0x13 walk
  through the Exit and Locker buttons. A click on the referee once he's quiet replays it; while he talks it cuts
  the line.
- **Normal visit** (`FUN_00442010`): all buttons shown, line 2; line 3 offers Resume when a game is saved.
- **Run** (`FUN_004425f0`) returns the next screen index:

  | Click | Next screen |
  |---|---|
  | 1 (sets +0x6c=0, +0x70=1) | 5 (game select) |
  | 2 | 4 (two player) |
  | 3 | 8 (high-score select) |
  | 4 | 6 (design) |
  | 5 (+0x6c=1) | 3 (one player, from Saved.dat) |
  | Exit | −1 |
  | Locker | −2 |

**Differences in OpenMaster:**
- The first-visit walkthrough of the Exit and Locker buttons (lines 0x11, 0x10, 0x13) isn't played.
- The button "appear" animations are a sound only.


### Data files

**Game file** (`Game\L0001.DAT` "LEGO GAME", installed from `User_Files\userdata`; user games `Game\U????.DAT`):

| Offset | Field |
|---|---|
| +0x00 | header size (0x48) |
| +0x04 | name, char[64] |
| +0x44 | level count (10) |
| +0x48 | level records, each starting with its own size (0x124; the old `U0001.DAT` uses 0xe4) |

Level record (`FUN_0044af00` copies time/targets/points; `FUN_0044b8c0` sends the rest):

| Offset | Field |
|---|---|
| +0x04 | time in seconds |
| +0x08 | drive power for motors "01" |
| +0x0c / 10 / 14 | hits needed on yellow, black, centre |
| +0x18 / 1c / 20 | points per hit |
| +0x24 … +0xe0 | 4 routes × 3 moves × [turn A, drive A, turn B, drive B]: the normal route, then the escape after a yellow / black / centre hit |
| +0xe4 | char[64] (`****…` in the LEGO game) |

The LEGO game's ten levels: 25–40 s, 1–7 hits per target, 5 points per hit.

**High scores** (`High\L0001.DAT`): game name char[64], then entries of int score + char[64] name.
`FUN_00446470` finds the rank, `FUN_00446490` inserts. OpenMaster shows the top five and keeps new
tables in localStorage (`openmaster.colosseum.high.<file>`).

**Saved game** (`Game\Saved.dat`, `FUN_0044d190`, 0x6c bytes): player char[16], game file char[64], score,
level, time left, hits left per target. Written by the Flag/Exit/Locker buttons mid-game, only while time
and targets remain. Kept in localStorage (`openmaster.colosseum.saved`).

**Wiring** (registry `LockerRoom\Yellow`, `Black`, `Center`, `Arms`; scene fields +0x5ec…+0x5f8): which
sensor input each target uses (defaults 0, 2, 1) and the arms' direction (+1 when `Arms` = 1, else −1).
These flags are set by the locker-room troubleshooting bench, which isn't ported yet, so OpenMaster uses
the defaults unless `openmaster.flag.LockerRoom.*` is set.

### Robot programs (`src/colosseum/robot.ts`)

OCX wrapper addresses map to Spirit methods through `FUN_0041d260(this, index)`;
The control is called through small wrapper functions, one per method (`SetVar`, `If`, …).

**One player** (`FUN_0044b030`, one block per frame while the bars slide in): StopAllTasks,
DeleteAllTasks, DeleteAllSubs, vars 22 and 21 = 0, ClearTimer 0, then:

- **Task 0, the route.** Forever: var 27 = 0x100, then three times:
  - pick choice A (vars 1, 3) or B (vars 2, 4) at random (`SetVar(28, random, 1)`);
  - turn on the spot (SetRwd "1", SetFwd "0", var 28 = 6, GoSub 0);
  - drive (SetRwd "01", var 28 = 40, GoSub 0);
  - var 27 /= 16.

  Afterwards vars 1–4 go back to the normal route (vars 5–8).
- **Task 1, the hit watcher.** Forever: for each target, `If(sensor == 1)`:
  - var 0 += 1 / 0x10 / 0x100 and ClearSensorValue;
  - StopTask 0, load that target's escape route into vars 1–4, StartTask 0.

  Then GoSub 1.
- **Task 2.** On "2", Wait 200 ms, Off "2": one swing of the arms.
- **Sub 0, one move.** Float "01":
  - the nibble is (var 30 / var 27) & 0xf;
  - if it is > 7, AlterDir "01" and subtract 8;
  - if it is non-zero, On "01" and wait while tacho 0 < nibble × var 28.
- **Sub 1, bump detector.**
  - If the motor-status product changed, reset var 22.
  - Every 30 ms (timer 0 > 2), fold the summed tacho speeds into a running average (var 22).
  - When the speed falls more than 1 below that average, OR var 0 with 0x4000.

**Level** (`FUN_0044b8c0`):
- vars 5–20: each holds three moves packed as nibbles `m1 << 8 | m2 << 4 | m3`. If a move's choice A is empty, it copies B, and the other way round.
- vars 1–4 are set from vars 5–8.
- SetPower "2" = 7; SetPower "01" = the level's power.

**Start** (`FUN_0044d430`):
- vars 0, 21, 22 and 1–4 = 0;
- clear sensors 0–2;
- arms direction: SetRwd "2" if `Arms` < 1, else SetFwd;
- StartTask 0, 1, 2;
- PlaySystemSound 1.

The contact check before each step (`FUN_00447e40`) does the following:
- unlocks the firmware;
- fails below 6000 mV;
- sets SetSensorMode(0–2, 3, 0) and SetPower "2" = 7.

**Two player** (`FUN_00450930`):
- **Task 0** only counts hits into var 0.
- **Task 1** swings the arms.
- **Start** (`FUN_00451f30`) is as above, with tasks 0 and 1.

### Match (`FUN_00449450` one player, `FUN_0044efd0` two player)

**Appear** (`FUN_004488a0`):
- The bars (`aBarLeft/Rght/Bot`, 9 frames) and the score/time bars (8 frames) slide in at 60 ms per frame.
- The hit counters (`cHits.bmp`, column = units, row = tens) are drawn at HitLeft / HitRight / HitBottom for yellow / black / centre.
- Time is drawn as `%02d:%02d` with the font at TimeBar + (30, 20). Score is drawn as `%05d` at ScoreBar + (16, 20).

**Buttons** (`FUN_0044a890`). Mask ids: 1 Pause, 2 Run, 3 Flag, 7/8/9 the robot's targets, 215 Exit, 254 Locker, 240 the referee. A latched button stays drawn pressed.
- **Run**:
  - downloads the program first if the brick doesn't hold it ("1P"/"2P" marker);
  - on the first game it gives the countdown: line 0x14, then 5…1 (lines 0x21…0x25 a second apart).
- **Pause**: line 0x46 and stop. Run or Pause resumes it (lines 0x47, 0x43).
- **Flag**: saves the game and goes to screen 1.

**States** (screen field +0x158). Lines are referee lines unless they are marked as Crusher lines.

| # | What happens |
|---|---|
| 0 / 0x11 | Idle; 0x11 is the same, used when resuming a saved game |
| 0x10 | Waiting for the download |
| 2 | Countdown |
| 1 | Ready (lines 0x16–0x18), then the level is sent and "Level n" plays (line 0x2e + n − 1) |
| 3 | The crowd gets louder; `aLevelIn.bmp` plays, then `aLnn.bmp` frames 0–3. Then the start: Crusher lines 0–3 and the match program |
| 4 | Running, described below |
| 5 | Paused |
| 6 | Won: line 0x28–0x2a; brick sounds 4, 2, 2, 4; Crusher lines 0x1c–0x21; score += seconds left × 10. If this was the last level, golden line 0xf → screen 9 |
| 7 | The next level → state 1 |
| 8 | Time up: line 0x2b/0x2c; sounds 1, 5, 5, 1; Crusher lines 0x0e–0x17 |
| 10 | The score goes to the high-score table: screen 2 if it ranks, else screen 1 |
| 0xe / 0xf | Error: line 0x3a (robot not found) or 0x39 (battery), then back to idle, or to paused if contact was lost mid-game |

**State 4, running:**
- **Clock.** The clock ticks once a second. The referee calls out 60, 30, 20, 11 and 9…1 seconds left (lines 0x19…0x25).
- **Polling.** Var 0 is polled every 50 ms (80 ms in the two-player match).
  - Each new yellow / black hit lowers that counter and adds its points.
  - It also plays a Crusher "ouch" (lines 0x29–0x32).
  - A target at 0 gets its shoulder overlay and a line (0x27 yellow, 0x26 black).
  - Once both are done, the arms swing the other way (opposite direction, StartTask 2) and line 0x40 says the centre is open; centre hits only count after that.
- **Bump** (0x4000, one player only): StopTask 0 and Drive(7, 7). 1.5 s later: AndVar(0, 0x3fff) and StartTask 0.
- **Taunts** (`FUN_0044a590` / `FUN_0044a5c0`). Every 7 s the Crusher comments:
  - lines 4–9 when the player is idle;
  - once a quarter of the time is gone, lines 10–13 or 0x18–0x1b, depending on whether the player is keeping pace.

**Two player:**
- 120 s and one hit per target; no levels and no score.
- Win (state 6) and lose (state 8) both return to idle with the defaults reset (`FUN_00450890`).
- Driving (`FUN_00451b00` / `FUN_00451e90`):
  - the arrow keys (DIK 0xc8/0xd0/0xcb/0xcd) push X/Y by 1.5 towards ±7, or a joystick sets them directly:
    whenever its X or Y isn't 0 the arrows are skipped. Activate sets it to ±7 with saturation 1500 and dead
    zone 9000 (the reverse of the usual 9000 / 1500), so it reads ±7 only when pushed past 90 %;
  - released keys decay by 4;
  - the motors get Drive(Y+X, Y−X), or Float "01" when both are 0;
  - Down and Right are positive.

**Eyes** (object +0x44, `FUN_00440fa0`; `aLeftEye/aRghtEye`, frame 0 shut … 4 wide open, 45 ms): they open
as the bars finish (`FUN_00441a90`, Appear waits for frame 4 via `FUN_00441890`) and stay open. While idle
or paused (`FUN_00441ab0`) every 5 s there's a 3-in-8 chance of a blink of both eyes or a wink of the left.

### Golden finish and high scores
- **Golden finish** (screen 9): `Golden.bmp` with `Golden.wav`, then the high-score check.
- **High scores** (screen 2): `High\bBar.bmp` (5 rows) and `bLabel.bmp` (5 columns) at Bar1–5 / Label1–5, with the names and scores in the Colosseum font. A new score opens its row for typing; Enter or the Flag button saves it. Prev/Next step through the game files.
- **Game select** (screens 5 and 8): `Game\bBar.bmp` bars at Bar1–5 list L0001 and the U????.DAT games. Mask ids: 5–9 the bars, 1 Flag, 2 Prev, 3 Next.

### Font
`General\Font.bmp` holds three 33 px rows:
- row 0: A–Z;
- row 1: `:` 0–9, then accented capitals (the extra glyphs that `Font.dat` lists as `cs`/`vs` rects);
- row 2: punctuation.

The background is two palette reds. OpenMaster finds each glyph's box by scanning for white ink.

**Differences in OpenMaster (matches):**
- Without a connected brick the match runs as **practice**: keys 1, 2, 3 or clicking a target count as hits.
- None of this has been run against a real CyberMaster yet.
- The joystick is the first Gamepad API pad. DirectInput's handling of a saturation below the dead zone is a
  guess: OpenMaster reads anything past the dead zone as ±7.
- No player name is stored in the saved game.
- During the two-player tutorial the eyes may already blink (the idle blink runs as soon as they're open).

**Tutorial Appear** (slot 7: the first two visits, or a click on the referee while idle). The parts come in at
fixed points of the referee's narration:

| One player (`FUN_00448cb0`), line 4 (`co0901`) | ms |
|---|---|
| left and right bars slide in (slide sound 3), then their hit counters | 10000 |
| the black shoulder flashes every 150 ms (`FUN_0044a720`) | 0x2b52 |
| then the yellow one (`FUN_0044a690`) | 0x2dcb – 0x3044 |
| bottom bar (slide 3) and the centre counter | 0x5446 |
| time bar (slide 2), then the clock | 0x7f16 |
| score bar (slide 2), then the score | 0xa040 |
| line 0x15: Run, then Pause appear (appear sounds) | 1000, 0xf3c |
| line 0x12: the Flag appears | 0x350 |

| Two player (`FUN_0044e990`), line 0x42 (`co1001`) | ms |
|---|---|
| all three bars (slide 4), then the counters | 0x5d7e |
| time bar (slide 3), then the clock; the eyes open | 0x7f16 |
| counters and clock blink at 300 ms for 4 s; then all buttons appear at once | 0xba0e |

The two-player screen has no score bar. A click on a button that's already in ends the tutorial.

### Design: pick a game (screen 6, `FUN_0043bf80`, vt `0x491460`)
- **Layout:**
  - Init (`FUN_0043c010`) reads `Game\Select.dat`, the game select's own layout: Prev/Next/Flag, the `Bars`
    (`Game\bBar.bmp`), `MoveBar`, Bar1–5 and the title "GAMES". `Design\Select.dat` isn't read.
  - The background is `Design\Screen.bmp` and the mask is `Game\Screen.msk` (1 Flag, 2 Prev, 3 Next, 5–9 bars).
  - Names are drawn at bar + (14, 6).
- **Appear** (`FUN_0043c6b0`): the Flag, then one bar per listed game (at most five) slides in from the right edge
  with a slide sound. All start at x = 640 and one random y (`FUN_0043d710`); every 15 ms a bar moves a quarter of
  the way (arithmetic shift) and snaps home when both steps are 0 (`FUN_0043de90`). Its name appears as it lands.
  Then line 0x4b (or 0x49 and a name prompt with no games); with more than four games, line 0x4d and the Next
  button follow.
- **List** (`FUN_0043e090` finds `Game\U????.DAT`): up to 20 games, sorted by name (`FUN_0043e290`), five per page.
- **Editing names** (`FUN_0043e2f0`):
  - The first empty bar holds a blinking cursor for a new name.
  - A character is accepted while the name fits in 298 px.
  - Enter gives the new game `U%04d.DAT`, the lowest of 20 free numbers (`FUN_0043e670`), and opens the editor.
- **Clicks:**
  - Left click on a game opens it (scene +0x94 = name, +0x198 = file).
  - Right click renames it.
- **Delete** (`FUN_0043d4b0`): hold a bar 6.8 s. Line 0x4a warns at 0.5 s. Deleting removes the game, its high-score table and the saved game if it was this one.
- **Lines:** the referee says 0x4b when games are listed, then 0x49 ("type a name").

### Design: the level editor (screen 7, `FUN_00436b20`, vt `0x491408`)
The editor works on a buffer of 10 empty levels, then loads whatever the file holds (`FUN_0043bb70`, `FUN_0043bbc0`). An empty level is 5 s, no targets and no moves.

**Main view.** The robot picture is `Play\Screen.bmp` with mask `Design\sMain.msk`; the buttons and bars come from `Design\Design.dat` (`Main*`).

| Id | Part | Click |
|---|---|---|
| 1 / 2 | Pause / Run | test the level on the robot |
| 240 | the referee | replays the tutorial (below) |
| 3 | Flag | back to screen 1 |
| 4 | Erase | hold 6.8 s to clear the level (`FUN_0043b9c0`) |
| 8 / 9 / 10 | hit counters | yellow / black / centre: left +1, right −1 (0–15) |
| 11 | time bar | left +5 s, right −5 s (5–5990) |
| 12 | level badge | left: next level, only once this one is used; right: previous |
| 14 / 5 / 6 / 7 | brain / yellow / black / centre | open that route's zone screen |

**Zone screens** (`FUN_0043e890` objects, sections `BrainScreen`, `YellowScreen`, `BlackScreen`, `CentreScreen`):
- Each has a background `s*.bmp` and a mask `s*.msk`. Mask ids: 1 Run, 2 Erase (hold 6.8 s clears the radars), 3 back to the robot, 7 that target's hit counter.
- **Run** (`FUN_0043f030` → `FUN_00440890`, `zoneRouteBlocks` in `robot.ts`) drives just this route once, without
  counting hits:
  - contact check (`FUN_00447e40`: unlock, battery ≥ 6000 mV); otherwise the referee says 0x3a (no robot) or 0x39
    (battery);
  - StopAllTasks + Off "012" (`FUN_004480e0`), DeleteAllTasks, DeleteAllSubs, SetPower "01" 4, SetPower "2" 7;
  - task 0: var 27 = 0x100, `Loop(3)` { var 30 / 29 = the packed turns / drives of choice A, var 28 = random(1),
    `If var28 == 1` choice B; turn on the spot (SetRwd "1", SetFwd "0", var 28 = 6, GoSub 0); drive (var 30 = var 29,
    SetRwd "01", var 28 = 40, GoSub 0); var 27 /= 16 }, then Off "012";
  - sub 0, the match's move sub; then StartTask 0. An empty choice copies the other, as in a level.
  - The program marker becomes ".." (`FUN_004481d0`), so a match downloads its program again.
- Three radars at Radar1–3 edit the route's three moves.
- On each radar two mini Crushers (`aCrusher.bmp`, 16 headings) are dragged out from the centre: choice A and choice B. A white line joins A, the centre and B (`FUN_0043fb90`).

**Radar maths** (`src/colosseum/radar.ts`):
- **Dragging** (`FUN_0043fd10`): the arrow follows the cursor, up to 36 px out.
- **Release:** the heading snaps to 22.5° (`FUN_004403c0`, 349° and over is 0°).
- **Arrow → move** (`FUN_00440630`):
  - Heading index h = 15 − angle / 22.5.
  - turn = `[9,10,11,12,13,14,15,0,7,6,5,4,3,2,1,0][h]`;
  - drive = ⌈length⌉ × 0.2, truncated, plus 8 when h = 7 (straight back).
- **Move → arrow** (`FUN_00440440`) is the inverse: radius = drive × 5.
- `FUN_004403a0` is the CRT `ceil` (FP op code 0xC). Arrow coordinates are truncated with `__ftol`.

**Saving** (`FUN_0043a580` → `FUN_0043bca0`):
- The editor saves when it is left. It writes the run of used levels from level 1 (`FUN_0043b580`).
- Each record is written with power 4, 5 points per hit and a note of 63 `*`. An empty game isn't written.

**Tutorial** (`FUN_00438110`, run by `FUN_00438280`): the tutorial Appear (`FUN_00437d30`, `DESIGNEntryCount` < 3)
ends by starting it, and a click on the referee starts it again.
- The game is saved (`FUN_0043bca0`) and the editor switches to ten empty levels at level 1.
- `Voices\Co1210.wav` (293 s) plays while `Design\Tutor.dat` (1807 records of the `*.mt` format, see
  [scenes.md](scenes.md)) moves the pointer and sets the buttons. The presses, right clicks and radar drags go
  through the editor's normal input handlers.
- When the sound ends, the game is read back from its file (`FUN_0043bb70` + `FUN_0043bbc0`) and the level
  that was open is restored.

**Test run** (`FUN_00438750` / `FUN_004399b0`):
- It downloads the one-player program without the bump detector (no sub 1, and task 1 has no GoSub). The prelude is DeleteAllTasks, DeleteAllSubs, SetPower "01" 4, SetPower "2" 7 and ClearTimer.
- It sends the level variables and starts like a match.
- Hits count down until the time is up or every target is hit. Then the robot stops and the counters go back to their designed values (`FUN_00439520`).

**Differences in OpenMaster (Design):**
- **Storage:** user games are kept in localStorage (`openmaster.colosseum.game.<file>`, base64 of the U????.DAT bytes). They override the disc's `U0001.DAT`, and deleting a disc game is remembered in `openmaster.colosseum.deleted`.
- **Arrows:** the original rewrites every arrow when a zone closes, and pixel truncation can shorten a diagonal move by one drive step (turn 1 drive 3 → 2). OpenMaster only writes back the arrows that were moved or erased.
- **Tutorial:** a real click ends it early (the original always plays it to the end). Leaving mid-tutorial
  puts the game back first, so nothing from the tutorial is saved.
- **Game list:** a bar slides in as `MoveBar` (`General\bBar.bmp`, blue key) and lands as its row of
  `Game\bBar.bmp`; the original keeps drawing `MoveBar` at rest.
- **Zone Run** isn't tried on hardware yet; without a brick it only gives the "no robot" line.
- **Practice:** without a brick the test run works like a practice match (keys 1, 2, 3).
