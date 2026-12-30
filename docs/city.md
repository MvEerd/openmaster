# City hub: reverse-engineering notes

Source: `Cybermas.exe` (v1.01). Function names are Ghidra's default `FUN_<address>`, so they can be
looked up in your own disassembly of the same build. No decompiled code is distributed with this project.
Implementation: `src/scenes/city.ts`.

## Object layout

The City is scene id **4**, constructed by `FUN_00464870` (vtable `0x491c90`, name `"City "`).
`FUN_00464870` also allocates 15 state objects into `this+0xac … this+0xe4`.

Each state object has a 5-slot vtable:

| Slot | Meaning |
|---|---|
| +0 | destructor |
| +4 | `Enter()`: returns the next state, or −1 to stay. `FUN_004653c0` keeps chaining while the result is ≥ 0 |
| +8 | `Leave()` |
| +0xc | `OnEvent(dt)`: called every frame through `FUN_00465170`; returns the next state or −1 |
| +0x10 | `Tick(…)`: a no-op for every City state |

Defaults: `FUN_00466620` is an empty `Leave`; `FUN_00466630` returns 4 (go back to the main view).

Shared context fields (`ctx = state->+4`):

| Offset | Use |
|---|---|
| +0x34 | cursor manager. `FUN_0041b070(kind)`: 1 normal, 2 hotspot, 3 busy |
| +0x38 | registry (`LEGO Software\Products\Cybermaster`): `FUN_0041f5b0` read, `FUN_0041f650` / `FUN_0041f7d0` write |
| +0x54 / +0x58 | `ss0202.wav` / `ss0203.wav` (Step on it on / off) |
| +0x5c / +0x60 | `sssu.wav` / `sssd.wav` (scanner up / down) |
| +0x64 / +0x68 | movie playlist and its count |
| +0x80 | state to enter after the playlist |
| +0x84 | scene id to request after the playlist (`FUN_00401b90(app, scene, id)`) |
| +0x88 | play `fly.wav` over the playlist |
| +0x8c | destination state for the taxi flight |
| +0x90 / 94 / 98 / 9c | surfaces: `main.bmp`, `ssmove.BMP`, `ssbuts.BMP`, `ssbg.bmp` |
| +0xa0 | scanner y offset: −480 hidden, −382 parked (its bottom 98 px visible), 0 fully down |

## States

| # | Vtable | Enter / OnEvent | Behaviour |
|---|---|---|---|
| 0 | `0x491ca8` | `FUN_004654c0` / `FUN_00465820` | Play the playlist. A click skips it. `fly.wav` fades out across the arrival clip. Then state +0x80, or request scene +0x84 |
| 1 | `0x491c78` | `FUN_00465c00` | If `StepOnIt` is set, go straight to +0x8c. Otherwise pick `rand()%5` flight sequence, append the arrival clip, set +0x80 = 2, go to state 0 |
| 2 | `0x491c60` | `FUN_00466650` | return +0x8c |
| 3 | `0x491c48` | `FUN_00466680` | Load surfaces; scanner y = −480. Go to 14 if `SightSeeing` is set, else 4 |
| 4 | `0x491c30` | `FUN_00466ad0` / `FUN_00466c90` | Main view. Scanner drops 98 px over 1.5 s (`y = t·98/1500 − 480`). Clicks are ignored until it's parked. `mainmask.bmp` drives the hotspots |
| 5–9 | `0x491c18`…`0x491bb8` | `FUN_00467100`…`FUN_00467140` | Set scene +0x84 to 3 / 10 / 5 / 8 / 11, then go to 0. State 9 also sets `EnteredTower` |
| 10 | `0x491ba0` | `FUN_00467170` / `FUN_00467580` | Scanner. `ssmask.bmp` hotspots. The first visit plays a tutorial (`ss0201.wav` + recorded cursor path `ss0201.mt`) |
| 11 | `0x491b88` | `FUN_00467bf0` / `FUN_00467c20` | Open the scanner: transition to `ssbg`, play `sssd`, slide y −382 → 0 over the sound's length, go to 10 |
| 12 | `0x491b70` | `FUN_00467ef0` / `FUN_00467f40` | Close the scanner: play `sssu`, slide 0 → −382, transition back to `main`, go to 4 |
| 13 | `0x491cf0` | `FUN_004682d0` / `FUN_00468460` | Play the playlist inside the scanner screen (160,116, 320×240), then go to +0x80 |
| 14 | `0x491b58` | `FUN_00468610` / `FUN_00469400` | The first-visit tour after the Space Port (`ss0101`–`ss0149`), `src/scenes/city-tour.ts` — see [scenes.md](scenes.md) |

### Main-view hotspots (`mainmask.bmp` palette index)
| Id | Bounding box | Action |
|---|---|---|
| 1 | 440,215–640,468 | taxi flight, then state 8 → scene 8 (Area 15 Nav) with arrival `ar0100` + `ar0109` |
| 2 | 0,314–267,480 | state 5 → scene 3 (Space Port), no flight |
| 3 | 413,26–516,238 | taxi flight, then state 9 → scene 11 (LEGO Tower), arrival `ctarrlt` |
| 4 | 24,46–142,324 | taxi flight, then state 6 → scene 10 (Garage Nav), arrival `ctarrga` |
| 5 | 118,65–319,189 | taxi flight, then state 7 → scene 5 (Colosseum Nav), arrival `ctarrco` |
| 6 | 180,2–280,60 | open the scanner (state 11) |
| 7 | 361,2–458,60 | toggle `Shared\StepOnIt` (skip flights), play `ss0202` / `ss0203` |

### Scanner hotspots (`ssmask.bmp`)
| Id | Action | Hover highlight (src in `ssparts.bmp` → dest) |
|---|---|---|
| 1 | close the scanner (state 12) | — |
| 2 | toggle StepOnIt | — |
| 3 | flight `SS0104`, `SightSeeingState`=1 | (320,170)–(427,244) → (214,141) |
| 4 | flight `SS0122`, `SightSeeingState`=2 | (320,0)–(428,170) → (372,186) |
| 5 | flight `SS0134`, `SightSeeingState`=3 | (320,244)–(378,400) → (172,125) |
| 6 | `SightSeeing`=2, request scene 3 (Space Port) | whole alt screen (0,0)–(320,240) → (160,116) |

Before drawing each highlight, the screen area is restored from `ssmove` (src 160,116–480,356).

### Taxi flights (`FUN_00465c00`, chosen with `rand() % 5`)
```
0: cu0202_2 cu0402_3 cu0203_1 cu0103
1: cu0202_1 cu0102 cu0403_1 cu0201 cu0203_2 cu0301 cu0302_1 cu0302_2
2: cu0302_1 cu0402_1 cu0102 cu0403_2 cu0301
3: cu0101 cu0402_1 cu0103
4: cu0202_2 cu0101 cu0201 cu0402_3 cu0203_2 cu0103 cu0301 cu0302_2 cu0403_1
```

### Button art (`ssbuts.bmp`, 4 frames of 108×63)
Frames 0/1 are the StepOnIt lever (off/on), blitted onto the scanner surface at (352, 382) by `FUN_004651f0`.
Frames 2/3 are the scanner button (up/down), blitted at (176, 382) by `FUN_00465290`.

### Other
- `FUN_00465360`: Esc anywhere in the City requests scene 2 (Extro).
- On activation (`FUN_00464cd0`) the City clears `EnteredColosseum`, `EnteredArea15`, `AssemblyLine` and `CoTrouble`.
- The app-level loop `FUN_0045c430` (first-run `tower\ltentry.mov`, `tower\www.mov`, opening
  `http://www.lego.com/cybermaster/`) belongs to the LEGO Tower, not the City.

## Scene ids (app registration, `FUN_00…` constructors near line 96740 of the dump)
1 Intro (`FUN_00471130`), 2 Extro (`FUN_0046a310`), 3 Space Port (`FUN_00476d10`), 4 City (`FUN_00464870`),
5 Colosseum Nav (`FUN_00471cb0`), 6 Area 15 cockpit (`FUN_00423920`), 7 Colosseum (`FUN_00434270`),
8 Area 15 Nav (`FUN_0045db10`), 9 Garage command (`FUN_004528a0`), 10 Garage Nav (`FUN_0046b480`).
11 (LEGO Tower) isn't in that table; the app loop handles it.

## Differences in OpenMaster
- The `main` ↔ `ssbg` transition (`FUN_0040aea0`, effect not yet identified) is a 0.5 s crossfade.
- The scanner tutorial plays its narration, but not the recorded cursor path (`.mt` playback isn't written yet).
- State 14 (post-Space-Port story) clears the flag and returns to the main view.
- Cursors use CSS (default / pointer / wait) rather than `cursors.bmp`.
  Scene 8 (Area 15 Nav) goes straight to the Area 15 cockpit.
