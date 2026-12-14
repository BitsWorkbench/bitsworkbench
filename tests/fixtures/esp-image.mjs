/**
 * Stand-in firmware images for the updater's tests, laid out as Firia Labs'
 * ESP32 images are (a partition table at 0x8000, the settings area, the
 * boot choice, CircuitPython's app slot, the drive), filled with bytes the
 * tests can recognize. No real firmware is in this repository.
 */

import { BOARD_LAYOUTS, tableBytes } from '../../src/updater/loopback-flasher.js'

/** The 4 MB layouts the boards ship with (the first CodeX shared CodeBot's). */
export const LAYOUTS = { cb3: BOARD_LAYOUTS.codebot, codex: BOARD_LAYOUTS.codex, codeair: BOARD_LAYOUTS.codeair }
export { tableBytes }

const fill = (out, start, length, seed) => {
  for (let i = 0; i < length; i++) out[start + i] = (seed * 31 + i * 7) & 0xff || 1
}

/**
 * An image for `layout`, `seed` marking its bytes: bootloader, table, the boot choice
 * (blank unless `otadata`), an app `appSize` long, and, with `drive`, a factory drive and
 * a filled settings area, as some CodeX images carry.
 */
export function makeImage(layout, { seed = 1, appSize = 0x30000, otadata = false, drive = false, bootAt = 0x1000 } = {}) {
  const parts = Object.fromEntries(layout.map(([name, , , offset, size]) => [name, { offset, size }]))
  const end = drive ? parts.user_fs.offset + 0x8000 : parts.ota_0.offset + appSize
  const out = new Uint8Array(end).fill(0xff)
  fill(out, bootAt, 0x5000, seed)
  out.set(tableBytes(layout), 0x8000)
  if (otadata) fill(out, parts.otadata.offset, 32, seed + 1)
  fill(out, parts.ota_0.offset, appSize, seed + 2)
  if (drive) {
    fill(out, parts.nvs.offset, 0x100, seed + 3)
    fill(out, parts.user_fs.offset, 0x8000, seed + 4)
  }
  return out
}
