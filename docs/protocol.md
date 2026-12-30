# Tower and brick protocol

Notes from static analysis of the original driver (`Spirit.ocx`) and from live tests with the original
radio tower. Function addresses (`FUN_<address>`) are Ghidra's names for that build; no decompiled code
is distributed with this project. See also [radio.md](radio.md).

## Disc layout
- InstallShield 5 installer (`SETUP.EXE`, `_INST32I.EX_`, `_sys1.cab`, `_user1.cab`).
- Real program lives inside `data1.cab` (`ISc(` magic) → extracted to `extracted/` (687 files).
- Loose on disc: ~1000 QuickTime `.mov` cutscenes / nav videos per area
  (`area15`, `city`, `coloseum`, `garage`, `spaceprt`, `tower`, `intro`, `extro`), QuickTime 3.01 installer (`qt301/`),
  DirectX 5 (`dx5eng.exe`).
- `Shared_Files/8482-*` = `LEGOModule` text files (building instructions / troubleshooting data).

## Program binaries (`extracted/Program_Files`)
| File | Kind | Ghidra functions | Strings |
|---|---|---|---|
| `Cybermas.exe` | PE32 GUI x86, game shell | 3505 | 1633 |
| `Spirit.ocx` | PE32 DLL x86, MFC ActiveX "LEGO ActiveX Control Module", © LEGO 1997/1998 | 1689 | 666 |
| `mfc42.dll`, `msvcrt.dll` | redistributed Microsoft runtimes | — | — |

### Cybermas.exe
- DirectDraw + DirectInput (`DirectDrawCreate`, `DirectInputCreateA`) + QuickTime for video.
- Hosts `SPIRIT.SpiritCtrl.1` via `CoCreateInstance`; settings under `HKxx\LEGO Software\Products\Cybermaster`
  (values `SpiritSec`, `SpiritBETASec`).
- Scenes: Colosseum ("Crusher"), Garage, Area 15, Space Port, City, Tower.
- `FUN_00403e30` = error-code → message table (codes `0x8065xxxx` app, `0x8066xxxx` DirectDraw, `0x8068xxxx` DirectInput,
  `0x806dxxxx` PBrick/OCX). "This version of Cyber Master has expired" is code `0x80650066` — beta leftover string,
  only the message mapping was observed.

### Spirit.ocx — the brick/tower driver
Exposed methods (from dispatch-name strings): `InitComm`, `ReInitComm`, `TowerAlive`, `TowerAndCableConnected`,
`UnlockPBrick`, `UnlockFirmware`, `DownloadFirmware`, `PBBattery`, `On/Off/Float/SetFwd/SetRwd/AlterDir/SetPower`,
`OnWait`, `OnWaitDifferent`, `SetSensorType`, `SetSensorMode`, `ClearSensorValue`, `ClearTachoCounter`,
`PlaySystemSound`, `BeginOfTask/EndOfTask`, `BeginOfSub/EndOfSub`, `UploadDatalog`; property `ComPortNo`;
event `AsyncronBrickError`.

Internals: `CDownloadThread` (program/firmware compile + `transmitBlocks`), `ProtocolRadioLink`,
`CErrorCorrectionRadioLink` — CyberMaster uses a radio link, not the RCX IR tower.

**Serial port setup** — `FUN_1004e360` (Spirit.ocx):
```c
CreateFileA(port, GENERIC_READ|GENERIC_WRITE, 0, NULL, OPEN_EXISTING, FILE_FLAG_OVERLAPPED, NULL);
dcb.BaudRate = 0x960;   // 2400 baud
dcb.ByteSize = 8;
dcb.Parity   = 1;       // ODDPARITY
dcb.StopBits = 0;       // ONESTOPBIT
SetCommState(h, &dcb);
SetupComm(h, 1024, 1024);
EscapeCommFunction(h, CLRRTS);
EscapeCommFunction(h, SETDTR);
```
→ **2400 8O1**, overlapped I/O, RTS low / DTR high (DTR likely powers the tower).

## Wire protocol (decoded from Spirit.ocx)

### Class layout
| Layer | Classes (RTTI) | Role |
|---|---|---|
| ActiveX | `CSpiritCtrl` (90 dispatch methods) | COM API |
| Mode | `ImmidiateMode` (sic), `DownloadMode`, `CommandMode` (stubs) | direct command vs. program download |
| Brick | `Spirit` → table `FUN_10027dd0`; `Probe` → table `FUN_100272d0` | internal cmd id → payload bytes |
| Link | `Protocol` base + `ProtocolRadioLink`, `ProtocolInfraRed`, `ProtocolCable` | framing |
| Transport | `ComPort` (`FUN_1004e9e0` thread, `FUN_1004e500` WriteFile, `FUN_1004e6a0` ReadFile) | serial I/O |

`Spirit` table contains `Drive`, `OnWait`, `OnWaitDifferent`, which LEGO's SDK lists as CyberMaster-only,
so **Spirit = CyberMaster**, **Probe = RCX** (inference from feature set; naming not stated in the binary).

### Framing — `Protocol::build` (`FUN_1002e430`)
```
frame   = header ‖ interleave(payload ‖ checksum)
checksum = sum(payload) & 0xFF                         (FUN_1002ea10)
interleave(b0,b1,…) = b0, ~b0, b1, ~b1, …               (FUN_1002e120)
header  radio (CyberMaster): FE 00 00 FF               (ProtocolRadioLink, FUN_1002fca0)
        infra-red (RCX):     55 FF 00                  (Protocol base,     FUN_1002e660)
```
- Replies use the same complement pairs; every pair is verified (`FUN_1002f590`). First reply byte = `~opcode`
  (radio expected-prefix builder `FUN_1002ff00` pushes `~frame[4], frame[4]`).
- Each internal command record is `[payload_len, reply_len, opcode, args…]`; `reply_len` = bytes expected back
  (incl. the `~opcode` byte). E.g. battery = 3, versions = 9, MemMap = 0xBD (189), upload-datalog = 3·n+1.
- Timeout per frame: `ms(2·n + 6)` bytes for radio (`FUN_1002ff70`).
- Radio link adds a retransmit/ack layer (`CErrorCorrectionRadioLink`, `ErrCorAck*` methods, echo pattern
  builder `FUN_1002ffb0`) — only partly analysed.
- Correction from live testing, 2026-10-17: command bit 3 **does** alternate in the original radio path.
  Capturing the original Spirit.ocx WriteFile import showed `10`, `38`, `A5`, `58`, `25`, `4D`.
  OpenMaster must distinguish new consecutive commands (`45` / `4D`, `14` / `1C`, `12` / `1A`)
  from retransmissions. Retries keep the identical wire opcode. Without this, the brick acknowledges
  duplicate download blocks without advancing, leaving the download unfinished.

Sanity check: the IR path reproduces publicly documented RCX frames exactly —
`55 FF 00 51 AE 02 FD 53 AC` (PlaySystemSound 2) and `55 FF 00 10 EF 10 EF` (alive).

### CyberMaster command table (`Spirit`, `FUN_10027dd0`)
Motor lists are strings `"0"`,`"1"`,`"2"` → bits `1,2,4`. Signed speeds → 4-bit nibble `bit3 = forward, bits0-2 = |speed|`.

| ActiveX method | cmd id | Opcode | Args | Reply len |
|---|---|---|---|---|
| UnlockPBrick (get versions) | 0x02 | `15` | `01 03 05 07 0B` | 9 |
| MemMap | 0x05 | `20` | — | 0x15 |
| PBPowerdownTime | 0x06 | `B1` | minutes | 1 |
| PBBattery | 0x07 | `30` | — | 3 |
| PBAliveOrNot / TowerAlive | 0x08 | `10` | — | 1 |
| PBTurnOff | 0x09 | `60` | — | 1 |
| BeginOfTask / BeginOfSub | 0x12/0x14 | `35`* | n | 1 |
| ClearPBMessage (inferred†) | 0x15 | `F6` | — | 2 |
| Poll / SetEvent / ClearEvent | 0x16 | `12` | src, n | 3 |
| SelectPrgm | 0x17 | `91` | n | 1 |
| StartTask | 0x18 | `71` | n | 1 |
| StopTask | 0x19 | `81` | n | 1 |
| StopAllTasks | 0x1A | `50` | — | 1 |
| DeleteTask | 0x1B | `61` | n | 1 |
| DeleteAllTasks | 0x1C | `40` | — | 1 |
| DeleteSub | 0x1D | `C1` | n | 1 |
| DeleteAllSubs | 0x1E | `70` | — | 1 |
| On / Off / Float (†) | 0x1F/0x21/0x22 | `21` | mask \| `80` / `40` / `00` | 1 |
| **Drive** (CM only) | 0x20 | `41` | `nib(left) \| nib(right)<<4` | 1 |
| SetFwd / SetRwd / AlterDir (†) | 0x23/0x24/0x25 | `E1` | mask \| `80` / `00` / `40` | 1 |
| SetPower | 0x26 | `13` | mask, src, n | 1 |
| ClearTachoCounter (†, CM) | 0x27 | `11` | mask | 1 |
| PlayTone | 0x28 | `23` | freq lo, freq hi, dur | 1 |
| PlaySystemSound | 0x29 | `51` | n | 1 |
| SetSensorType | 0x2A | `32` | sensor, type | 1 |
| SetSensorMode | 0x2B | `42` | sensor, `slope<<5 \| mode` | 1 |
| ClearSensorValue | 0x2C | `D1` | sensor | 1 |
| ClearTimer | 0x2D | `A1` | n | 1 |
| GoSub | 0x2E | `17` | n | 1 |
| Wait | 0x36 | `43` | src, lo, hi | 1 |
| SetVar/SumVar/SubVar/DivVar/MulVar/SgnVar/AbsVar/AndVar/OrVar | 0x37–0x3F | `14 24 34 44 54 64 74 84 94` | var, src, lo, hi | 1 |
| **OnWait** (CM only) | 0x46 | `C2` | `mask<<4 \| nib(speed)`, time | 1 |
| **OnWaitDifferent** (CM only) | 0x47 | `53` | `mask<<4 \| nib(s0)`, `nib(s1)<<4 \| nib(s2)`, time | 1 |
| UnlockFirmware | 0x4B | `A5` | 26-byte caller key | 0x1A |

† Method→id link inferred from flag semantics/elimination; opcode and byte layout are observed.
\* In the RCX table BeginOfTask = `25`, BeginOfSub = `35`; the CyberMaster table maps both ids to `35` — as observed.

RCX-only (`Probe` table): SetWatch `22`, PBTxPower `31`, SetDatalog `52`, DatalogNext `62`,
UploadDatalog `A4`, SendPBMessage `B2`, `33`/`90`, delete firmware `65 01 03 05 07 0B`,
firmware unlock `A5 4C 45 47 4F AE` ("LEGO®").

### Unlock flow (`FUN_10034970`, `UnlockFirmware(UnlockString)`)
1. Caller (Cybermas.exe) must pass the licence string `"Do you byte, when I knock?"`; anything else →
   "The LEGO Control OCX can not get a valid LEGO PBrick Unlock string!" without touching the port.
2. OCX sends cmd 0x4B: CyberMaster = `A5` + those 26 bytes; RCX = `A5 'L' 'E' 'G' 'O' AE`.
3. Reply must contain `"Just a bit off the block!"` (bytes 1..25 after `~A5`).
4. Success string returned to app: `"This is a LEGO Control OCX communicating with a LEGO PBrick!"`.

### Encoder
`src/brick/protocol.ts` builds these frames; `tests/brick.test.ts` pins the byte sequences, e.g.
`sound 2 -> fe 00 00 ff 51 ae 02 fd 53 ac` and `drive 7 -7 -> fe 00 00 ff 41 be 7f 80 c0 3f`.

## Block downloads (`CDownloadThread`)

The method names come from the exception strings in the catch blocks (`CDownloadThread::downloadFirmware`,
`compileFirmware`, `transmitBlocks`, `compileProgramFromBuffer`). Those strings are only referenced from
undisassembled EH funclets, so I found them by scanning for raw pointers to the strings and taking the function
just before each catch block.

| Function | Role |
|---|---|
| `FUN_1002b140` | downloadFirmware: compile → progress event → transmit → done event |
| `FUN_1002b330` | compileFirmware: load S-records, then chunk into **200-byte** blocks |
| `FUN_100226f0` | "Compiler::CrunchSRecord": parse the S-record file into a flat image |
| `FUN_1002c2c0` | compileProgramFromBuffer: chunk bytecode into **20-byte** blocks (called with `0x14`) |
| `FUN_1004d9e0` | block chunker shared by firmware and programs |
| `FUN_10023230` | prepends firmware delete + start-download records |
| `FUN_100237d0` / `FUN_10023a00` | prepends the begin-of-task / begin-of-sub record |
| `FUN_1002b9e0` / `FUN_1002bd80` | transmitBlocks (two variants, chosen by thread message `0xFF`) |

### Block record (`FUN_1004d9e0`)
```
45  seqLo seqHi  lenLo lenHi  data[len]  sum(data) & 0xFF
```
- `seq` runs 1, 2, 3, … and the **last block always has seq 0** (if the data divides evenly, the last full block
  is re-queued with seq 0).
- Each record expects a 2-byte reply (`~45`, status). The block checksum covers the data bytes only, not
  opcode/seq/len. The whole record is then wrapped in the normal frame with its own frame checksum.

### Firmware download sequence
1. `65 01 03 05 07 0B`: delete firmware (`cmd 0x45` record, inserted at the front of the queue).
2. `75 entryLo entryHi sumLo sumHi 00`: start firmware download (inserted at the front, ahead of the blocks).
3. `45 …` blocks of 200 bytes, the last one with seq 0.
4. The app then calls `UnlockFirmware`: `A5 …` (see the Unlock flow section).

Image building (`CrunchSRecord`): the image is a 16 KB (`0x4000`) buffer pre-filled with `0xFF`. Each `S1` record's
data goes at `addr − first S1 addr`, and data past 16 KB throws. `checksum` (`+0x14`) is the 16-bit sum of all
S1 data bytes. The `S9` record gives the entry address (`+0x16`) and ends parsing. A line shorter than 10
characters throws "Compiler::CrunchSRecord: linelen…". I saw no code that trims the image, so the full 16 KB buffer
appears to be sent (82 blocks).

### Program download sequence
1. `25 00 n 00 lenLo lenHi` (task) or `35 00 n 00 lenLo lenHi` (subroutine), with a 2-byte reply.
   The bytes map to record fields `+0x18` (n), `+0x12` (always 0 here) and `+0x10` (length).
2. `45 …` blocks of 20 bytes, the last one with seq 0.
The bytecode most likely reuses the direct-command opcodes: `DownloadMode` shares the cmd-id → payload tables
above, and appears to buffer the records instead of sending them. I haven't traced that buffering step.

### Download reply status (`transmitBlocks`)
The second byte of each reply is a status, which is mapped to an `AsyncronBrickError`-style event id:

| Status | Variant 0 (`FUN_1002b9e0`) | Variant 1 (`FUN_1002bd80`) |
|---|---|---|
| 0 | ok | ok |
| 1 | event `0x12`, abort | event `0x12`, abort |
| 2 | → `0x1a` | event `0x1d` then `0x1a`† |
| 3 | event `0x13` | event `0x13` |
| 4 | event `0x14` | event `0x14` |
| 5 | → `0x1a` | event `0x1b` |
| 6 | → `0x1a` | event `0x1c` |
| other | event `0x1a` | event `0x1a` |
| no reply | event `0x15` "Unable to communicate with the PBrick from Download Thread", abort | same |

Variant 0 only reports status errors from the third block onward (`if (2 < count)`); variant 1 reports from the
first. † In variant 1, case 2 falls through to the `0x1a` event too, as decompiled.

For comparison, public RCX documentation describes statuses 3, 4 and 6 as block-checksum error,
firmware-checksum error and missing download start. That is outside knowledge, not something the binary states.

## Limits
- Unlock, drive, stop and program download were checked on the original tower; the rest is static analysis.
- Radio retransmit/ack layer (`CErrorCorrectionRadioLink`) and the reply-side radio header not fully decoded.
- What the transmitBlocks variant flag (thread message `0xFF`) means is not identified.
- Event ids `0x12`–`0x1d` are not mapped to user-facing text (that lives in Cybermas.exe or the event handler).
- Whether the full 16 KB firmware image is always sent, or is trimmed somewhere I didn't trace, is unverified.
- Spirit=CyberMaster / Probe=RCX is inferred from the command sets.

