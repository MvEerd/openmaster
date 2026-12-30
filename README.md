# OpenMaster

**Drive a 1998 CyberMaster robot from your browser — and play the original CD-ROM from your own disc.**

OpenMaster is an open, unofficial re-implementation of the software that came with the CyberMaster
set (8482): the game engine on the CD-ROM and the protocol of the radio tower. It is a static web app.
There is nothing to install, no emulator and no plug-in.

- **Workshop** — no disc needed. Connect the tower over Web Serial, unlock the brick, drive with the
  keyboard or a gamepad, draw and record routes, calibrate for your own build.
- **Play** — drop in an image of your own CD-ROM. The page reads the disc, unpacks the installer archive
  and plays the original movies and sounds directly. Import takes well under a minute.

> OpenMaster contains **no LEGO software, artwork, video or sound**. The game only runs from a disc you
> supply, and that data stays in your browser. See [Legal](#legal).

## Use it

Open the published site (or run it locally, below) in **Chrome or Edge on a desktop computer**.

| | Chrome / Edge | Firefox | Safari |
|---|---|---|---|
| Play the game from a disc image | yes | yes | no (cannot store the game) |
| Talk to the tower (Web Serial) | yes | no | no |

**To play:** on the home page, drop your disc image (`.iso`, or a raw `.bin`) on the drop zone — or
choose the folder of a mounted disc. The game is unpacked into the browser's private storage for this
site (about 680 MB). "Remove" on the home page deletes it again.

**To drive:** the tower is a serial device (2400 baud, 8 data bits, odd parity, 1 stop bit). Plug it
into a serial port or a USB-serial adapter, press *Connect tower*, pick the port, then *Unlock brick*.
Web Serial only works on `https://` pages and on `localhost`.

## Run it locally

Requires Node 24 or newer.

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (no game data needed)
npm run build      # static site in dist/
```

The build uses relative URLs, so `dist/` can be served from any path. Pushing to `main` deploys it to
GitHub Pages through `.github/workflows/pages.yml` (enable *Settings → Pages → Source: GitHub Actions*
once).

### Working with your own disc

Two optional aids for contributors; neither puts disc data in the repository.

- `.env.local` with `OPENMASTER_DISC=<path to your image>` makes the dev server expose the image, and
  `http://localhost:5173/?disc=/__disc` imports it without the file picker.
- `npm run verify-disc -- <path to your image>` decodes the first frames of every movie on the disc and
  compares them with ffmpeg (which must be on `PATH`). On the English 1998 disc all 976 Cinepak,
  Animation, Graphics and Sorenson movies match exactly.

## How it works

```
your disc image ──► src/import   ISO 9660 reader, InstallShield 5 cabinet reader
                         │        → one pack file + index in the browser's private file system (OPFS)
                         ▼
                    src/engine    640×480 frame, scenes, widgets, asset access
                    src/formats   BMP (RLE8, 8/16/24-bit), INI-style configs, WAV (PCM, IMA ADPCM)
                    src/qt        QuickTime: demuxer, Cinepak / Animation (RLE) / Graphics (SMC) / Sorenson 1 video,
                                  IMA ADPCM sound, and a small <video>-like player
                         │
                    src/scenes, src/area15, src/colosseum, src/garage, src/build   the game itself
                         │
                    src/brick     wire protocol, program compiler, Web Serial link to the tower
```

Nothing is converted during import: files are stored as they are on the disc and decoded when used.

### What works

| Area | State |
|---|---|
| Disc import (ISO 9660, raw 2352-byte images, mounted folder; InstallShield cabinet) | done; cabinet extraction is byte-identical to `unshield` on the test disc |
| Movies: Cinepak, Animation (RLE 8/16/24/32-bit), Graphics (SMC), Sorenson Video 1, multi-track clips with edit lists | done, bit-exact against ffmpeg |
| Sound: PCM and IMA ADPCM WAV, QuickTime `ima4` and MS-IMA tracks | done |
| Brick protocol: framing, direct commands, unlock, battery, program download | unit-tested; verified on the original tower (see [docs/radio.md](docs/radio.md)) |
| Workshop: link, diagnostics, manual drive, gamepad, routes, recording, calibration | working |
| Intro, Space Port, City, Garage and Command Centre, Colosseum, Area 15 and Draw'n'Drive, Tower, building instructions, troubleshooting | working; details per scene in [docs/](docs) |
| Troubleshooting hardware tests | shown as yes / no questions; the automatic checks are not implemented |

Only the English 1998 disc has been tested. Other language editions use the same layout as far as
anyone has checked, but expect rough edges and please report them.

### Documentation

- [docs/protocol.md](docs/protocol.md) — serial settings, framing, command table, downloads, unlock
- [docs/radio.md](docs/radio.md) — the 27 MHz radio link as captured off the air
- [docs/city.md](docs/city.md), [garage.md](docs/garage.md), [colosseum.md](docs/colosseum.md),
  [area15.md](docs/area15.md), [build.md](docs/build.md), [scenes.md](docs/scenes.md) — how each part
  of the original behaves, as reference for the re-implementation

## Contributing

Issues and pull requests are welcome. Two rules keep the project distributable:

1. **Never commit anything from the disc** — no images, sounds, movies, text, data files, firmware,
   screenshots of the game, or disassembly / decompiler output. `.gitignore` blocks the usual suspects.
2. Tests must run without game data. Build inputs by hand (see `tests/import.test.ts`), or keep
   disc-dependent checks optional, like `scripts/verify-disc.mjs`.

## Legal

OpenMaster is an independent project written for interoperability: to keep hardware people own working
on current computers. It is not affiliated with, sponsored, authorised or endorsed by the LEGO Group.
LEGO®, Technic® and CyberMaster® are trademarks of the LEGO Group, used here only to describe what the
software works with.

The repository and the published site contain none of the original program, its data or its media.
Use the game mode only with a disc you own, and do not redistribute what you import.

The code is released under the [MIT License](LICENSE), with one exception: the Sorenson Video 1 decoder
(`src/qt/svq1.ts`, `src/qt/svq1-tables.ts`) is a port of FFmpeg's and is under the
[GNU LGPL 2.1 or later](LICENSES/LGPL-2.1.txt). The source of those files is in this repository, which is
what the LGPL asks of anyone who redistributes the built site.
