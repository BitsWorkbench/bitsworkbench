# The firmware updater

BitsWorkbench can put new firmware on a CodeBot CB3, CodeX or CodeAIR over
Web Serial, from the connection menu ("Update my CodeX"). It is offered for a board listed in
`public/firmware/firmware.json` and not marked `trial` there, in a browser that has Web Serial.

To turn it off on the site, set the repository variable `UPDATER` to `0` and run
the Deploy workflow again: the build is made with `VITE_UPDATER=0` and offers the
updater only with the loopback board below, and the site's `firmware.json` is
empty. The empty list is what reaches a returning visitor first: their browser
may open the page it kept for offline use once more, and that page asks the site
for the list. Deleting the variable and running it once more turns the updater
back on. A page already open keeps what it loaded until it is reloaded.

## What it writes, and what it never does

Firia Labs' images are whole-flash images: the chip's second-stage bootloader,
the partition table at 0x8000, the settings area (NVS), the boot choice
(otadata), CircuitPython's app slot and, in some CodeX images, a factory drive.
The updater (`src/updater/image.js`) reads the image as a map of those areas and
writes only:

- everything before the first area (the bootloader and the partition table),
  last of all, so an update cut short leaves the board's table for Try again;
- the boot choice, as the image has it;
- the app slots the image fills.

It never writes the settings area (the board's own, `microcontroller.nvm`
among them) or the drive (the student's files), whatever the image holds there,
and it never erases the whole flash. The chip's first-stage bootloader is in
read-only memory, so a board left half-updated can always be updated again.

Before writing anything (`src/updater/update.js`) it checks:

| Check | Why | If it fails |
|---|---|---|
| The chip (ESP32-S2 or S3) | CodeAIR is the only S3 | "That's a CodeAIR, not a CodeX" |
| The drive's name (CODEBOT, CODEX, CODEAIR) | CodeBot and CodeX are alike in update mode (303A:0002) | "That's a CodeBot, not a CodeX" |
| A drive with none of those names (renamed, or still CIRCUITPY) only where no other board with that chip ever kept its drive in the same place (`drives` in `src/updater/firmware.js`) | There only the name tells a CodeBot from an older CodeX | Update it in CodeSpace |
| The image's table: areas on whole 4 KB sectors, apart, after the table | A write erases whole sectors, so one area's write must never reach another | Nothing written |
| The board's partition table is the image's | CodeX's layout moved twice (its drive at 0x310000, 0x170000, then 0x180000); writing a new layout over an old one would land the app on the student's files | Copy the files off, update once in CodeSpace |
| The factory slot holds no app, when the boot choice is blank | A blank choice starts the factory slot if it holds one | Update it in CodeSpace |
| The image's SHA-256 is the list's | Only the image listed is written | Nothing written |

After writing, each area is checked by MD5 against the image.

## Update mode

| Board | Buttons | Chrome lists it as | USB ids |
|---|---|---|---|
| CodeBot CB3 | Power switch to USB; hold BTN-0, press and let go of REBOOT, let go of BTN-0 | ESP32-S2 | 303A:0002 |
| CodeX | Hold U, press and let go of RESET, let go of U | ESP32-S2 | 303A:0002 |
| CodeAIR | Hold B0, press and let go of RST, let go of B0 | USB JTAG/serial debug unit | 303A:1001 |

A school that allows serial devices by id ("Automatically grant permission to
sites to connect to USB serial devices") must list these two ids as well as
the boards' everyday ones for updating to work. While the updater has a board,
the serial link opens no port by itself (`SerialLink.paused`), and it never
opens a CodeBot or CodeX in update mode (303A:0002). The any-board choice still
opens 303A:1001, since some other ESP32-S3 boards run CircuitPython as that.

## The firmware list

`public/firmware/firmware.json`:

```json
{ "boards": { "codex": { "file": "codex-2026-11-12.bin", "date": "2026-11-12", "size": 2162688, "sha256": "…" } } }
```

Builds are compared by date: the boards' version strings can't be put in order.
A connected board whose startup message gives an older date sees "Newer
firmware is available" under the menu item. A CodeAIR image must update the
flight controller as the drone starts, since the
updater leaves the drive, and the factory `main.py` on it, alone.

A CodeAIR image also carries the flight controller's firmware (the STM32 build
the drone writes at startup), which is GPLv3. Its source is public at
[firialabs/codeair-flight-firmware](https://github.com/firialabs/codeair-flight-firmware),
one tag per release (`CodeAIR-1.1.1` is in the Dec 9, 2026 image). An image goes
in the list only once the release it carries is tagged there; that repository's
README shows how to build a release and compare it with an image, which matches
apart from the commit id in its version stamp. The image's own source, CircuitPython for
CodeAIR with its frozen flight library, is public at
[firialabs/codeair-circuitpython](https://github.com/firialabs/codeair-circuitpython), one tag
per image (`CodeAIR-12092026` for the Dec 9, 2026 image), whose `CODEAIR.md` names the image the
tag builds, its SHA-256 and how to rebuild it. A CodeAIR image goes in the list only once its
source is tagged there, and the licenses page links that tag. While the
list names a CodeAIR image, every build serves the GPL's version 3 text at `licenses/GPL-3.0.txt`, and its version 2
text at `licenses/GPL-2.0.txt` for the flight library frozen into CircuitPython (both from
`licenses/` in this repository), and links them from the licenses page. THIRD_PARTY_NOTICES.md
says what else the image carries, and under which terms. The offline app keeps neither the list
nor the images: the list is fetched afresh, so it always names what the site serves.

CodeBot and CodeX are marked `trial` in the list: they are offered only on pull request previews
(`VITE_UPDATER=1`, set in `.github/workflows/ci.yml`), so testers can try the updater on real ones.
The site's own copy of the list leaves them out.
The mark comes off a board once this updater has put its image on a real one, and the board started
as itself with its files kept.

The list names CodeAIR's Dec 9, 2026 image, CodeBot's Oct 20, 2021 image and CodeX's May 21,
2024 image, the latest builds CodeSpace serves for each. CodeAIR's is byte for byte CodeSpace's;
it ends inside its app slot, so it carries no drive. It leaves the boot choice blank, so the
updater refuses a CodeAIR whose factory slot (`uf2`, at 0x2d0000) holds an app. A real CodeAIR has
been updated with it. CodeBot's is byte for byte CodeSpace's.
CodeX's is the start of CodeSpace's, up to the end of its app slot (0x180000):
CodeSpace's copy goes on to carry a factory drive, which the updater never
writes, so it is left out. CodeBot's leaves the boot choice blank, so the updater refuses a CodeBot whose
factory slot holds an app. CodeX's sets it. Neither carries GPL code, but both
carry CircuitPython's MP3 decoder, under RPSL 1.0: while either is listed, every
build serves the RPSL's text at `licenses/RPSL-1.0.txt` and Firia Labs' change to
the decoder at `licenses/helix-mp3-firia.patch`, and the licenses page links
both. THIRD_PARTY_NOTICES.md says what each image carries, and under which terms.

## Writing, and the loopback board

`src/updater/flasher.js` wraps Espressif's
[esptool-js](https://github.com/espressif/esptool-js) (Apache-2.0), loaded only
when an update starts. `src/updater/loopback-flasher.js` stands in a board with
a 4 MB flash in memory, laid out as the chosen board's, with settings and a
named drive:

- `?flasher=loopback` uses it, for the board chosen in the device picker;
- `&flashboard=codebot` makes it another board, `&flashlayout=codebot` gives it
  another board's layout;
- `&flashfail=` makes it fail once: `no-sync`, `gone` (the cable pulled
  partway), `mismatch`, `none` (nothing chosen in Chrome's list) or `normal`
  (the board started normally, not in update mode).

Tests: `tests/updater-image.mjs` (the areas), `tests/updater-run.mjs` (whole
updates, byte for byte, and every refusal), `tests/updater.mjs` (the dialog).
