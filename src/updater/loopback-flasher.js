/**
 * A board in update mode with no hardware, for the tests and a demo: a
 * 4 MB flash in memory, laid out as the chosen board's (partition table,
 * settings, old firmware, a drive with its name and a student's file). It
 * answers as flasher.js does, and can be told to fail as a real one might:
 * no answer, the cable pulled partway through, a write that doesn't match.
 * Chosen with `?flasher=loopback` (and `&flashboard=codebot` for a board
 * other than the one chosen), as `?device=loopback` chooses the loopback
 * board.
 */
import { FlashError } from './flasher.js'
import { md5 } from './md5.js'

const SIZE = 0x400000

/** The layouts the boards ship with: [name, type, subtype, offset, size]. */
export const BOARD_LAYOUTS = {
  codebot: [['nvs', 1, 2, 0x9000, 0x5000], ['otadata', 1, 0, 0xe000, 0x2000], ['ota_0', 0, 0x10, 0x10000, 0x160000], ['ota_1', 0, 0x11, 0x170000, 0x160000], ['uf2', 0, 0, 0x2d0000, 0x40000], ['user_fs', 1, 0x81, 0x310000, 0xf0000]],
  codex: [['nvs', 1, 2, 0x9000, 0x5000], ['otadata', 1, 0, 0xe000, 0x2000], ['ota_0', 0, 0x10, 0x10000, 0x170000], ['user_fs', 1, 0x81, 0x180000, 0x280000]],
  codeair: [['nvs', 1, 2, 0x9000, 0x5000], ['otadata', 1, 0, 0xe000, 0x2000], ['ota_0', 0, 0x10, 0x10000, 0x2c0000], ['uf2', 0, 0, 0x2d0000, 0x40000], ['user_fs', 1, 0x81, 0x310000, 0xf0000]],
}
const CHIPS = { codebot: 'ESP32-S2', codex: 'ESP32-S2', codeair: 'ESP32-S3' }
const LABELS = { codebot: 'CODEBOT', codex: 'CODEX', codeair: 'CODEAIR' }

/** A partition table's bytes. */
export function tableBytes(layout) {
  const out = new Uint8Array(0xc00).fill(0xff)
  const view = new DataView(out.buffer)
  layout.forEach(([name, type, subtype, offset, size], i) => {
    const at = i * 32
    view.setUint16(at, 0x50aa, true)
    out[at + 2] = type
    out[at + 3] = subtype
    view.setUint32(at + 4, offset, true)
    view.setUint32(at + 8, size, true)
    out.fill(0, at + 12, at + 28)
    out.set(new TextEncoder().encode(name), at + 12)
  })
  return out
}

/** The start of a FAT16 drive named `label`, holding one file. */
export function driveBytes(label) {
  const out = new Uint8Array(0x4000)
  const view = new DataView(out.buffer)
  out.set([0xeb, 0x3c, 0x90], 0)
  out.set(new TextEncoder().encode('MSDOS5.0'), 3)
  view.setUint16(11, 512, true) // bytes a sector
  out[13] = 1 // sectors a cluster
  view.setUint16(14, 1, true) // reserved sectors
  out[16] = 2 // FATs
  view.setUint16(17, 64, true) // root entries
  view.setUint16(22, 2, true) // sectors a FAT
  out.set(new TextEncoder().encode('NO NAME    '), 43)
  out[510] = 0x55
  out[511] = 0xaa
  const root = (1 + 2 * 2) * 512
  out.set(new TextEncoder().encode(label.padEnd(11, ' ')), root)
  out[root + 11] = 0x08
  out.set(new TextEncoder().encode('MAIN    PY '), root + 32)
  out[root + 43] = 0x20
  return out
}

/** A marker for the bytes a board starts with, so a test can tell they stayed. */
export const SETTINGS_MARK = 'settings: keep me'

/**
 * A board's flash before its update: `board`'s layout, old firmware, settings, its named drive.
 * `layout` and `label` override the board's own; `factoryApp` puts an app in the factory slot.
 */
export function boardFlash(board, { layout = BOARD_LAYOUTS[board], label = LABELS[board], factoryApp = false, blankTable = false } = {}) {
  const flash = new Uint8Array(SIZE).fill(0xff)
  flash.fill(0x11, 0x1000, 0x6000) // the old bootloader
  if (!blankTable) flash.set(tableBytes(layout), 0x8000)
  flash.set(new TextEncoder().encode(SETTINGS_MARK), 0x9000)
  flash.fill(0x22, 0x10000, 0x40000) // the old app
  const fs = layout.find((p) => p[0] === 'user_fs')
  flash.set(driveBytes(label), fs[3])
  flash.fill(0x33, fs[3] + 0x4000, fs[3] + 0x8000) // a student's file
  const uf2 = layout.find((p) => p[0] === 'uf2')
  if (factoryApp && uf2) flash[uf2[3]] = 0xe9
  return flash
}

/**
 * A loopback flasher on `flash`. `chip`: the chip it says it is. `fail`: 'no-sync' (never
 * answers), 'gone' (the cable pulled once `goneAt` of the writing is done), 'mismatch'
 * (the write's MD5 doesn't match). `delay`: ms per step, so a page can show progress.
 */
export function loopbackFlasher(flash, { chip = 'ESP32-S2', fail = null, goneAt = 0.5, delay = 0 } = {}) {
  if (fail === 'no-sync') throw new FlashError('no-sync')
  const wait = () => new Promise((r) => setTimeout(r, delay))
  let open = true
  const log = { reads: [], writes: [] }
  return {
    chip,
    log,
    flash,
    async read(address, size) {
      if (!open) throw new FlashError('gone')
      await wait()
      log.reads.push([address, size])
      return flash.slice(address, address + size)
    },
    async write(regions, onProgress = () => {}) {
      const total = regions.reduce((n, r) => n + r.data.length, 0)
      let done = 0
      for (const r of regions) {
        // As the chip does: every 4 KB sector the area touches is erased first.
        flash.fill(0xff, r.address, r.address + Math.ceil(r.data.length / 0x1000) * 0x1000)
        for (let at = 0; at < r.data.length; at += 0x10000) {
          if (fail === 'gone' && done / total >= goneAt) {
            // Pulled mid-write: what was erased is gone, and the rest of this area with it.
            flash.fill(0xff, r.address + at, r.address + Math.ceil(r.data.length / 0x1000) * 0x1000)
            open = false
            fail = null // once
            throw new FlashError('gone')
          }
          const piece = r.data.subarray(at, at + 0x10000)
          flash.set(piece, r.address + at)
          done += piece.length
          onProgress(done / total)
          await wait()
        }
        log.writes.push([r.address, r.data.length])
        const wrote = flash.subarray(r.address, r.address + r.data.length)
        if (fail === 'mismatch' || md5(wrote) !== md5(r.data)) throw new FlashError('mismatch')
      }
    },
    async restart() {},
    async close() {
      open = false
    },
  }
}

/** A stand-in image for `board`: its layout, a bootloader, the boot choice and an app, marked by `seed`. */
export function demoImage(board, seed = 7) {
  const layout = BOARD_LAYOUTS[board]
  const out = new Uint8Array(0x40000).fill(0xff)
  for (let i = 0x1000; i < 0x6000; i++) out[i] = (seed + i) & 0xff
  out.set(tableBytes(layout), 0x8000)
  if (board === 'codex') out.fill(seed, 0xe000, 0xe020) // the boot choice set, as CodeX images have it
  out[0x10000] = 0xe9
  for (let i = 0x10001; i < 0x40000; i++) out[i] = (seed * 3 + i * 5) & 0xff
  return out
}

/** The date the loopback's stand-in firmware says it was built. */
export const DEMO_DATE = '2026-11-12'

/**
 * The loopback's settings from an address, or null: `flashboard`, the board it really is
 * (else the one chosen); `flashfail`, a failure to show once ('no-sync', 'gone', 'mismatch',
 * 'normal' for a board that starts normally instead of in update mode, 'none' for nothing
 * chosen in Chrome's list); `flashlayout`, a board whose layout it has instead of its own.
 */
export function loopbackFromUrl(search = globalThis.location?.search ?? '') {
  const q = new URLSearchParams(search)
  if (q.get('flasher') !== 'loopback') return null
  const pick = (k) => (CHIPS[q.get(k)] ? q.get(k) : null)
  return { board: pick('flashboard'), layout: pick('flashlayout'), fail: q.get('flashfail') || null }
}

export { CHIPS as LOOPBACK_CHIPS }
