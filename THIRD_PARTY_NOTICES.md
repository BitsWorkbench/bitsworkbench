# Third-party notices

BitsWorkbench's own code is under the MIT licence ([LICENSE](LICENSE)), and its artwork
and 3D models under CC BY-NC 4.0 (`sim/assets/LICENSE`), as are its mission packs
(`public/learn/packs/LICENSE`). This file lists what the
repository and the built site carry from others, under their own terms. The built site
serves this file at `licenses/`, and the GPL's text with it when the build includes
CodeAIR flight.

## Committed in this repository

### MicroPython, as WebAssembly

- **Files:** `src/sim/runtime/mp/micropython.wasm` and `micropython.mjs`, and
  `src/sim/runtime/mp-asyncify/micropython-asyncify.wasm` and `.mjs`, the simulator's
  Python (two builds of one source).
- **Built from:** MicroPython's webassembly port at commit `412a7e6`, with this
  repository's patches (`sim/runtime/port.patch`, `py.patch`) applied by
  `sim/runtime/build.sh`.
- **Emscripten:** built with Emscripten 7.0.0, whose runtime and C library are in the
  loader and the wasm; their notices follow MicroPython's.
- **Licence:** MIT.

```
The MIT License (MIT)

Copyright (c) 2013-2026 Damien P. George

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### Emscripten's runtime and C library, in the MicroPython build

- **Files:** in the loaders and wasm in `src/sim/runtime/mp/` and
  `src/sim/runtime/mp-asyncify/`.
- **Built with:** Emscripten 7.0.0.
- **Licence:** Emscripten is under the MIT licence and the University of Illinois/NCSA
  Open Source License; its licence file, as Emscripten ships it:

```
Emscripten is available under 2 licenses, the MIT license and the
University of Illinois/NCSA Open Source License.

Both are permissive open source licenses, with little if any
practical difference between them.

The reason for offering both is that (1) the MIT license is
well-known, while (2) the University of Illinois/NCSA Open Source
License allows Emscripten's code to be integrated upstream into
LLVM, which uses that license, should the opportunity arise.

The full text of both licenses follows.

==============================================================================

Copyright (c) 2010-2014 Emscripten authors, see AUTHORS file.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

==============================================================================

Copyright (c) 2010-2014 Emscripten authors, see AUTHORS file.
All rights reserved.

Permission is hereby granted, free of charge, to any person obtaining a
copy of this software and associated documentation files (the
"Software"), to deal with the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

    Redistributions of source code must retain the above copyright
    notice, this list of conditions and the following disclaimers.

    Redistributions in binary form must reproduce the above
    copyright notice, this list of conditions and the following disclaimers
    in the documentation and/or other materials provided with the
    distribution.

    Neither the names of Mozilla,
    nor the names of its contributors may be used to endorse
    or promote products derived from this Software without specific prior
    written permission. 

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE CONTRIBUTORS OR COPYRIGHT HOLDERS BE LIABLE FOR
ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS WITH THE SOFTWARE.

==============================================================================

This program uses portions of Node.js source code located in src/library_path.js,
in accordance with the terms of the MIT license. Node's license follows:

    """
        Copyright Joyent, Inc. and other Node contributors. All rights reserved.
        Permission is hereby granted, free of charge, to any person obtaining a copy
        of this software and associated documentation files (the "Software"), to
        deal in the Software without restriction, including without limitation the
        rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
        sell copies of the Software, and to permit persons to whom the Software is
        furnished to do so, subject to the following conditions:

        The above copyright notice and this permission notice shall be included in
        all copies or substantial portions of the Software.

        THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
        IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
        FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
        AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
        LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
        FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
        IN THE SOFTWARE.
    """

The musl libc project is bundled in this repo, and it has the MIT license, see
system/lib/libc/musl/COPYRIGHT

The third_party/ subdirectory contains code with other licenses. None of it is
used by default, but certain options use it (e.g., the optional closure compiler
flag will run closure compiler from third_party/).
```

- **musl libc**, Emscripten's C library, linked into the wasm: MIT.

```
musl as a whole is licensed under the following standard MIT license:

----------------------------------------------------------------------
Copyright © 2005-2020 Rich Felker, et al.

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
----------------------------------------------------------------------
```

### CodeX's 6x8 font

- **Files:** `src/sim/world/fonts/codex6x8.js`, read from CodeX's firmware image by
  `sim/tools/extract-codex-font.mjs`.
- **Origin:** CodeX's firmware carries Adafruit GFX's classic 5x7 font (`glcdfont.c`),
  its 94 printable glyphs from space to `}` unchanged (`~` is a degree sign, and 0x7F a
  solid block).
- **Licence:** BSD, from the Adafruit GFX Library
  (<https://github.com/adafruit/Adafruit-GFX-Library>).

```
Software License Agreement (BSD License)

Copyright (c) 2012 Adafruit Industries.  All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

- Redistributions of source code must retain the above copyright notice,
  this list of conditions and the following disclaimer.
- Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE
LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
POSSIBILITY OF SUCH DAMAGE.
```

### Material Icons, three of them

- **Files:** `src/sim/sim-panel.js` (the path data of `filter_hdr`, `videocam` and
  `center_focus_strong`, for the simulator bar's room menu, camera menu and Center button).
- **Origin:** Google's Material Icons (<https://github.com/google/material-design-icons>).
- **Licence:** Apache License 2.0, copyright Google LLC
  (<https://www.apache.org/licenses/LICENSE-2.0>).

### TensorFlow Lite's and gemmlowp's 8-bit arithmetic

- **Files:** `src/sim/tflite.js` (its fixed-point steps and kernels: the rounding
  multiply, the quantized convolution, depthwise convolution, add and pad, and the
  softmax with its exponential and reciprocal, written in JavaScript from TensorFlow
  Lite's reference kernels and gemmlowp's fixed-point functions, with their constants).
- **Origin:** TensorFlow (<https://github.com/tensorflow/tensorflow>, `tensorflow/lite/kernels/internal/`)
  and gemmlowp (<https://github.com/google/gemmlowp>, `fixedpoint/fixedpoint.h`).
- **Licence:** Apache License 2.0, copyright The TensorFlow Authors and Google Inc.
  (<https://www.apache.org/licenses/LICENSE-2.0>).

### The showroom's sky: "Chinese Garden"

- **Files:** `sim/assets/showroom/sky.jpg`, and the copy the build serves at
  `sim-assets/env/showroom/sky.jpg` (the sky over CodeX in the simulator).
- **Origin:** "Chinese Garden" by Andreas Mischok, from Poly Haven
  (<https://polyhaven.com/a/chinese_garden>), its tone-mapped panorama scaled to
  4096 x 2048.
- **Licence:** CC0 1.0 Universal, public domain dedication
  (<https://creativecommons.org/publicdomain/zero/1.0/>). Credited with thanks, though
  CC0 asks for none.

### CodeBot, CodeX and CodeAIR's own Python

- **Files:** `src/sim/python/`.
- **Copyright:** Firia Labs. These are the modules the boards carry in their firmware
  (`botcore`, `codex`, `codeair`, `flight` and their helpers), included so that
  programs run in the simulator as they do on a board.

<!-- flight -->
## Fetched at build time, in a build with CodeAIR flight

### The Crazyflie Python library (cflib), part of it

- **Not in this repository.** A build with CodeAIR flight (`SIM_FLIGHT=1`) fetches it
  from the repository and commit that `sim/flight-library.json` names, and bundles it
  into the built site. A build without it carries none of it.
- **Files:** `cflib/` (`commander.py`, `crtpstack.py`, `high_level_commander.py`,
  `motion_commander.py`, `position_hl_commander.py`), as CodeAIR's firmware carries them.
- **Copyright:** Bitcraze AB, with modifications by Firia, Inc., as each file's header
  says.
- **Why:** CodeAIR's own firmware carries these modules. The simulator runs them
  unchanged, so a student's flight program behaves as it does on the drone.
- **Licence:** GNU General Public License, version 2 or (at your option) any later
  version; the site serves its text at `licenses/GPL-2.0.txt`. These files stay under
  the GPL: the MIT licence does not cover them.
- **Source:** the repository and commit named in `sim/flight-library.json`{flight-source}.
  Bitcraze's originals are at <https://github.com/bitcraze/crazyflie-lib-python>.
<!-- /flight -->

## In a CodeAIR firmware image, when the updater lists one

A CodeAIR image the updater lists in `public/firmware/firmware.json` is a whole-flash image
Firia Labs built for CodeAIR, the same one Firia Labs' CodeSpace serves. The MIT licence does
not cover it: each part inside it is under its own terms, below. While one is listed, the site
serves it in `firmware/` in every build, and with it the GPL texts at `licenses/`.

### CircuitPython, as CodeAIR runs it

- **Copyright:** Damien P. George and the MicroPython contributors, Adafruit Industries and the
  CircuitPython contributors, with Firia Labs' changes and modules for CodeAIR.
- **Licence:** MIT. Its upstream source is <https://github.com/adafruit/circuitpython>. Firia
  Labs' module that talks to the flight controller (`mod_crtp.c`) includes code from Bitcraze's
  crazyflie-firmware (its Syslink framing), under the GNU General Public License, version 3.
- **Source:** the complete source of the image, CircuitPython for CodeAIR with every part below
  that is built into it, is at
  <https://github.com/firialabs/codeair-circuitpython/tree/CodeAIR-12092026>, tag
  `CodeAIR-12092026` for the Dec 9, 2026 image. Its `CODEAIR.md` names the image the tag builds
  and how to build it.

### Firia Labs' own modules for CodeAIR

- **Files:** CodeAIR's frozen `codeair`, `flight`, `flightdb`, `xfly`, `selftest` and the rest
  of its own modules, and its C modules (`codeair_drivers`, `radio`, `crtp`, `img_utils`,
  `haar_detect`, `tflite_detect` and `stm_fw`).
- **Copyright:** Firia Labs.
- **Licence:** MIT, the same terms as BitsWorkbench's own code ([LICENSE](LICENSE)), except the C
  module `mod_crtp.c`, which is GPL-3.0 as above.

### TinyUSB, CircuitPython's USB stack

- **Copyright:** 2018 hathach (tinyusb.org), with Firia Labs' changes to its vendor class.
- **Licence:** MIT. Its source is <https://github.com/hathach/tinyusb>; the version with Firia
  Labs' changes is in the CodeAIR source above, at `lib/tinyusb`.

### ulab, CircuitPython's `ulab` (`numpy`-like arrays)

- **Copyright:** 2019 Zoltán Vörös.
- **Licence:** MIT. Its source is <https://github.com/v923z/micropython-ulab>.

### TLSF, CircuitPython's memory allocator

- **Copyright:** 2006-2016 Matthew Conte.
- **Licence:** BSD-3-Clause, as follows.
- **Source:** <https://github.com/mattconte/tlsf>, as CircuitPython carries it at
  <https://github.com/adafruit/tlsf>.

```
Copyright (c) 2006-2016, Matt Conte
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:
    * Redistributions of source code must retain the above copyright
      notice, this list of conditions and the following disclaimer.
    * Redistributions in binary form must reproduce the above copyright
      notice, this list of conditions and the following disclaimer in the
      documentation and/or other materials provided with the distribution.
    * Neither the name of the copyright holder nor the
      names of its contributors may be used to endorse or promote products
      derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL MATT CONTE BE LIABLE FOR ANY
DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### quirc, CircuitPython's QR code reader

- **Copyright:** 2010-2012 Daniel Beer.
- **Licence:** ISC, as follows.
- **Source:** <https://github.com/dlbeer/quirc>, as CircuitPython carries it at
  <https://github.com/adafruit/quirc>.

```
quirc -- QR-code recognition library
Copyright (C) 2010-2012 Daniel Beer <dlbeer@gmail.com>

Permission to use, copy, modify, and/or distribute this software for
any purpose with or without fee is hereby granted, provided that the
above copyright notice and this permission notice appear in all
copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL
WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE
AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL
DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR
PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.
```

### AnimatedGIF, behind CircuitPython's `gifio`

- **Copyright:** 2020 BitBank Software, Inc. (Larry Bank).
- **Licence:** Apache-2.0 (<https://www.apache.org/licenses/LICENSE-2.0>). Its source is
  <https://github.com/bitbank2/AnimatedGIF>, as CircuitPython carries it in `lib/AnimatedGIF`.

### Adafruit's NeoPixel driver, in CodeAIR's image

- **Files:** `neopixel`.
- **Copyright:** 2016 Damien P. George, 2017 Scott Shawcroft for Adafruit Industries, 2019 Carter
  Nelson, 2019 Rose Hooper.
- **Licence:** MIT. Its source is <https://github.com/adafruit/Adafruit_CircuitPython_NeoPixel>.

### CodeAIR's flight library, frozen into CircuitPython

- **Files:** the `cflib` modules the image carries (`commander`, `crtpstack`,
  `high_level_commander`, `motion_commander`, `position_hl_commander`).
- **Copyright:** Bitcraze AB (crazyflie-lib-python), with Firia Labs' port for CodeAIR.
- **Licence:** GNU General Public License, version 2 or (at your option) any later version; the
  site serves its text at `licenses/GPL-2.0.txt`. The MIT licence does not cover it.
- **Source:** <https://github.com/firialabs/crazyflie-lib-python>.

### Espressif's ESP-IDF and the libraries it builds in

- **Copyright:** Espressif Systems and the authors of each component, among them Mbed TLS and
  TensorFlow Lite Micro (as Espressif's `esp-tflite-micro`).
- **Licence:** Apache-2.0, with each component's own notices in its source. The Wi-Fi and
  coexistence libraries come from Espressif as binaries, under Apache-2.0.
- **Source:** <https://github.com/espressif/esp-idf>, <https://github.com/espressif/esp32-wifi-lib>,
  <https://github.com/espressif/esp-tflite-micro>.

### lwIP, the network stack ESP-IDF builds in

- **Copyright:** Swedish Institute of Computer Science, with Espressif's changes (`esp-lwip`).
- **Licence:** BSD-3-Clause, as follows. CodeBot's and CodeX's images carry it under the same
  notice.
- **Source:** <https://github.com/lwip-tcpip/lwip>, <https://github.com/espressif/esp-lwip>.

```
Copyright (c) 2001, 2002 Swedish Institute of Computer Science.
All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice,
   this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.
3. The name of the author may not be used to endorse or promote products
   derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE AUTHOR ``AS IS'' AND ANY EXPRESS OR IMPLIED
WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT
SHALL THE AUTHOR BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT
OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING
IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY
OF SUCH DAMAGE.
```

### CodeAIR's flight firmware

- **Files:** the flight controller's firmware, which the drone writes to its STM32 chip as it
  starts.
- **Copyright:** Bitcraze AB (crazyflie-firmware), with Firia Labs' changes for CodeAIR.
- **Licence:** GNU General Public License, version 3; the site serves its text at
  `licenses/GPL-3.0.txt`. The MIT licence does not cover it. It
  includes parts under their own licences, among them Zephyr's NVS library (Apache-2.0),
  FreeRTOS, CMSIS and ST's drivers, each named in the source repository.
- **Source:** <https://github.com/firialabs/codeair-flight-firmware>, tagged per release
  (`CodeAIR-1.1.1`, `CodeAIR-1.1`), with how to build each and compare it with an image.

## In a CodeBot or CodeX firmware image, when the updater lists one

A CodeBot or CodeX image the updater lists in `public/firmware/firmware.json` is a whole-flash
image Firia Labs built for that board, as Firia Labs' CodeSpace serves it: CodeBot's Oct 20,
2021 build and CodeX's May 21, 2024 build. CodeX's ends where its app slot ends (0x180000),
leaving out the factory drive CodeSpace's copy goes on to carry, which the updater never writes.
Neither carries GPL code. The MIT licence in LICENSE covers Firia Labs' own modules in them;
every other part is under its own terms, below. While one is listed, the site serves the RPSL's
text and Firia Labs' change to the MP3 decoder at `licenses/`.

### CircuitPython, as CodeBot and CodeX run it

- **Copyright:** Damien P. George and the MicroPython contributors, Adafruit Industries and the
  CircuitPython contributors, with Firia Labs' changes for each board.
- **Licence:** MIT. Its upstream source is <https://github.com/adafruit/circuitpython>.

### Firia Labs' own modules, frozen into CircuitPython

- **Files:** CodeBot's `botcore`, `botservices`, `cb3pins`, `kxtj3`, `pca9557` and `selftest`;
  CodeX's `codex`, `songplayer`, `soundlib`, `trackplayer`, `sprite`, `tile_grid`, `widgets` and
  the rest of its own modules.
- **Copyright:** Firia Labs.
- **Licence:** MIT, the same terms as BitsWorkbench's own code ([LICENSE](LICENSE)).

### micropython-lib's `functools`, in CodeBot's image

- **Copyright:** the micropython-lib contributors.
- **Licence:** MIT. Its source is <https://github.com/micropython/micropython-lib>.

### Adafruit's NeoPixel driver, in CodeX's image

- **Files:** `neopixel`.
- **Copyright:** 2016 Damien P. George, 2017 Scott Shawcroft for Adafruit Industries, 2019 Carter
  Nelson, 2019 Rose Hooper.
- **Licence:** MIT. Its source is <https://github.com/adafruit/Adafruit_CircuitPython_NeoPixel>.

### The Helix MP3 decoder, in CircuitPython's `audiomp3`

Helix DNA Client technology included. Copyright (c) RealNetworks, Inc., 1995-2002. All rights
reserved.

- **Copyright:** Portions Copyright (c) 1995-2002 RealNetworks, Inc. All Rights Reserved.
  Adapted for CircuitPython by Adafruit Industries (Adafruit_MP3).
- **Licence:** RealNetworks Public Source License, version 1.0 (RPSL), or the RealNetworks
  Community Source License, version 1.0, as the source's licence block offers; the site serves
  the RPSL's text at `licenses/RPSL-1.0.txt`. The MIT licence does not cover it.
- **Source:** <https://github.com/adafruit/Adafruit_MP3>, at commit `bc58a654`, with Firia Labs'
  change, which turns off one compile-time warning and one compile-time error so it builds for
  ESP32 and changes nothing the decoder does. The change, exactly, is
  [`licenses/helix-mp3-firia.patch`](licenses/helix-mp3-firia.patch), served at
  `licenses/helix-mp3-firia.patch`:

```diff
diff --git a/src/assembly.h b/src/assembly.h
index f12b24a..8ec1e1b 100644
--- a/src/assembly.h
+++ b/src/assembly.h
@@ -511,7 +511,8 @@ __attribute__((__always_inline__)) static __inline Word64 SAR64(Word64 x, int n)
 
 #include <stdint.h>
 
-#warning "Using generic implementation of intrinsics"
+// Firia: ESP32 works fine with generic intrinsics. Trust the compiler!
+//#warning "Using generic implementation of intrinsics"
 
 typedef int64_t Word64;
 
diff --git a/src/mp3dec.h b/src/mp3dec.h
index 99104d5..906f6de 100644
--- a/src/mp3dec.h
+++ b/src/mp3dec.h
@@ -75,7 +75,8 @@
 #elif defined(__MK66FX1M0__) || defined(__MK64FX512__) || defined(__MK20DX256__)	/* teensy 3.6, 3.5, or 3.1/2 */
 #
 #else
-#error No platform defined. See valid options in mp3dec.h
+// Firia: ESP32 works fine without platform-specific defines 
+//#error No platform defined. See valid options in mp3dec.h
 #endif
 
 #ifdef __cplusplus
```

### Espressif's ESP-IDF and the libraries it builds in

- **Copyright:** Espressif Systems and the authors of each component, among them Mbed TLS.
- **Licence:** Apache-2.0, with each component's own notices in its source. The Wi-Fi and
  coexistence libraries come from Espressif as binaries, under Apache-2.0.
- **Source:** <https://github.com/espressif/esp-idf> (CodeBot's image: v4.2-48-gebe778425,
  a commit after v4.2; CodeX's: v4.2.4), <https://github.com/espressif/esp32-wifi-lib>.

### lwIP, the network stack ESP-IDF builds in

- **Licence:** BSD-3-Clause, under the notice given in full for CodeAIR's image above.

## Bundled into the built site from npm

| Package | Licence |
| --- | --- |
| Blockly, `@blockly/block-plus-minus`, `@blockly/field-multilineinput` | Apache-2.0 |
| Three.js | MIT |
| xterm.js, `@xterm/addon-fit` | MIT |
| CodeMirror 6 (`@codemirror/*`), Lezer (`@lezer/*`), and their helpers `style-mod`, `w3c-keyname`, `crelt` | MIT |
| Fredoka and Nunito fonts (`@fontsource-variable`) | SIL Open Font License 1.1 |
| markdown-it, and its helpers `mdurl`, `uc.micro`, `linkify-it`, `punycode.js` | MIT |
| `entities` (markdown-it's) | BSD-2-Clause |
| esptool-js (Espressif's, the firmware updater's), loaded only when an update starts | Apache-2.0 |
| pako (esptool-js's, and pdf-lib's) | MIT and Zlib |
| pdf-lib, and its `@pdf-lib/fontkit`, `@pdf-lib/standard-fonts`, `@pdf-lib/upng`, loaded only when a student saves code as PDF | MIT |
| tslib (pdf-lib's) | 0BSD |
| regenerator-runtime (for `@pdf-lib/fontkit`'s shaping), and bidi-js, loaded only when a student saves code as PDF | MIT |
| Noto Sans Mono, Noto Sans Hebrew, Arabic, Devanagari, SC, JP and KR, and Noto Emoji fonts (`@fontsource`), loaded only when a student saves code as PDF, and embedded in the PDF | SIL Open Font License 1.1 |
| atob-lite (esptool-js's) | MIT |

Each package's licence text is in its folder under `node_modules/` after `npm ci`.
