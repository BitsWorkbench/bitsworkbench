/**
 * Whole updates against the loopback board (src/updater/update.js,
 * loopback-flasher.js): the firmware areas end up as the image's, byte for
 * byte, while the settings area and the student's drive stay as they were.
 * The wrong board, an older layout, an app in the factory slot and a board
 * with no name are refused before anything is written. A cable pulled
 * partway, at any point, is put right by trying again.
 */
import { runUpdate, UpdateStop } from '../src/updater/update.js'
import { FlashError } from '../src/updater/flasher.js'
import { boardFlash, loopbackFlasher, BOARD_LAYOUTS, SETTINGS_MARK } from '../src/updater/loopback-flasher.js'
import { readPartitions } from '../src/updater/image.js'
import { makeImage } from './fixtures/esp-image.mjs'
import { inUpdateMode, onlyUpdateMode, targetIdForPort } from '../src/device/targets.js'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${name} ${ok ? '' : detail}`)
  if (!ok) failures++
}
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])
const driveAt = (board) => BOARD_LAYOUTS[board].find((p) => p[0] === 'user_fs')
const settings = (flash) => new TextDecoder().decode(flash.subarray(0x9000, 0x9000 + SETTINGS_MARK.length))
const imageFor = (board, opts) => makeImage(BOARD_LAYOUTS[board], { seed: 5, otadata: board === 'codex', ...opts })

/** The update's outcome: 'done', or the stop's or failure's code (with the board it named). */
async function attempt(board, flash, image, flasherOpts = {}) {
  const f = loopbackFlasher(flash, { chip: board === 'codeair' ? 'ESP32-S3' : 'ESP32-S2', ...flasherOpts })
  const steps = []
  try {
    await runUpdate({ boardId: board, flasher: f, image, onStep: (s) => steps.push(s) })
    return { result: 'done', steps, f }
  } catch (err) {
    if (err instanceof UpdateStop || err instanceof FlashError) return { result: err.code, board: err.board, steps, f }
    throw err
  }
}

for (const board of ['codebot', 'codex', 'codeair']) {
  console.log(`Updating a ${board}`)
  const flash = boardFlash(board)
  const [, , , fsAt, fsSize] = driveAt(board)
  const driveBefore = flash.slice(fsAt, fsAt + fsSize)
  const image = imageFor(board)
  const { result, steps, f } = await attempt(board, flash, image)
  check('it finishes', result === 'done', result)
  check('checking, writing, done', steps.join() === 'checking,writing,done', steps.join())
  check('the app is the image\'s, byte for byte', same(flash.subarray(0x10000, 0x40000), image.subarray(0x10000, 0x40000)))
  check('so are the bootloader and the table', same(flash.subarray(0, 0x8c00), image.subarray(0, 0x8c00)))
  check('the settings are untouched', settings(flash) === SETTINGS_MARK)
  check('the drive is untouched, byte for byte', same(flash.subarray(fsAt, fsAt + fsSize), driveBefore))
  check('the bootloader and table are written last', f.log.writes.at(-1)?.[0] === 0, JSON.stringify(f.log.writes))
}

// The images the list names, as they are: each updates its board, and leaves its settings and drive alone.
const list = JSON.parse(readFileSync('public/firmware/firmware.json', 'utf8')).boards
for (const [board, e] of Object.entries(list)) {
  console.log(`The listed ${board} image, ${e.file}`)
  const image = new Uint8Array(readFileSync(`public/firmware/${e.file}`))
  check('is the size and SHA-256 listed', image.length === e.size && createHash('sha256').update(image).digest('hex') === e.sha256)
  const flash = boardFlash(board)
  const [, , , fsAt, fsSize] = driveAt(board)
  const driveBefore = flash.slice(fsAt, fsAt + fsSize)
  const { result } = await attempt(board, flash, image)
  check('it finishes', result === 'done', result)
  const app = readPartitions(image).find((p) => p.name === 'ota_0')
  const end = Math.min(image.length, app.offset + app.size)
  check('the app is the image\'s, byte for byte', same(flash.subarray(app.offset, end), image.subarray(app.offset, end)))
  check('so are the bootloader and the table', same(flash.subarray(0, 0x9000), image.subarray(0, 0x9000)))
  check('the settings are untouched', settings(flash) === SETTINGS_MARK)
  check('the drive is untouched, byte for byte', same(flash.subarray(fsAt, fsAt + fsSize), driveBefore))
}

console.log('An image that carries a factory drive and settings')
{
  const flash = boardFlash('codex')
  const [, , , fsAt] = driveAt('codex')
  const before = flash.slice(fsAt, fsAt + 0x8000)
  const { result } = await attempt('codex', flash, imageFor('codex', { drive: true }))
  check('updates', result === 'done', result)
  check('and the student\'s drive is still theirs', same(flash.subarray(fsAt, fsAt + 0x8000), before) && settings(flash) === SETTINGS_MARK)
}

console.log('Refused before writing anything')
const refused = async (label, board, flash, image, code, opts, named) => {
  const before = flash.slice()
  const r = await attempt(board, flash, image, opts)
  check(label, r.result === code && (named === undefined || r.board === named), `${r.result} ${r.board ?? ''}`)
  check('  and nothing was written', same(flash, before) && r.f.log.writes.length === 0)
}
await refused('a CodeBot chosen as a CodeX (the same chip): its drive names it', 'codex', boardFlash('codebot', { layout: BOARD_LAYOUTS.codex }), imageFor('codex'), 'wrong-board', {}, 'codebot')
await refused('a CodeAIR chosen as a CodeX: its chip names it', 'codex', boardFlash('codex'), imageFor('codex'), 'wrong-board', { chip: 'ESP32-S3' }, 'codeair')
await refused('a CodeBot or CodeX chosen as a CodeAIR: its chip says so', 'codeair', boardFlash('codeair'), imageFor('codeair'), 'wrong-board', { chip: 'ESP32-S2' }, 'codebot-or-codex')
await refused('a chip that says nothing, or another chip: none of ours', 'codex', boardFlash('codex'), imageFor('codex'), 'unknown-board', { chip: '' })
await refused('a CodeX on an older layout (its drive at 0x310000)', 'codex', boardFlash('codex', { layout: BOARD_LAYOUTS.codebot }), imageFor('codex'), 'old-layout')
await refused('an app in the factory slot, with a blank boot choice', 'codebot', boardFlash('codebot', { factoryApp: true }), imageFor('codebot'), 'factory-app')
await refused('a blank table and no board name on the drive', 'codex', boardFlash('codex', { blankTable: true, label: 'CIRCUITPY' }), imageFor('codex'), 'unknown-board')
await refused('a CodeX with an older layout chosen as a CodeBot, its drive renamed: nothing names it', 'codebot', boardFlash('codex', { layout: BOARD_LAYOUTS.codebot, label: 'CIRCUITPY' }), imageFor('codebot'), 'unknown-board')
{
  const r = await attempt('codex', boardFlash('codex', { label: 'MYCODEX' }), imageFor('codex'))
  check('a CodeX with its drive renamed, where no other board keeps one: updated', r.result === 'done', r.result)
}
for (const [label, bad] of [['an area off a 4 KB boundary', [['nvs', 1, 2, 0x9000, 0x5000], ['ota_0', 0, 0x10, 0x10800, 0x170000]]], ['two areas overlapping', [['nvs', 1, 2, 0x9000, 0x5000], ['ota_0', 0, 0x10, 0x10000, 0x170000], ['ota_1', 0, 0x11, 0x100000, 0x170000]]], ['an area over the table', [['nvs', 1, 2, 0x8000, 0x5000], ['ota_0', 0, 0x10, 0x10000, 0x170000]]]]) {
  const r = await attempt('codex', boardFlash('codex'), makeImage(bad, { seed: 5 }))
  check(`an image with ${label}`, r.result === 'bad-image', r.result)
}
{
  const r = await attempt('codex', boardFlash('codex'), new Uint8Array(0x20000).fill(0xff))
  check('an image with no table', r.result === 'bad-image', r.result)
}

console.log('Cut short, then tried again')
for (const [label, goneAt] of [['partway through the app', 0.4], ['during the bootloader and table, the last part', 0.84]]) {
  const flash = boardFlash('codex')
  const image = imageFor('codex')
  const [, , , fsAt, fsSize] = driveAt('codex')
  const driveBefore = flash.slice(fsAt, fsAt + fsSize)
  const first = await attempt('codex', flash, image, { fail: 'gone', goneAt })
  check(`the cable pulled ${label}`, first.result === 'gone', first.result)
  if (goneAt > 0.82) check('  which leaves the table blank', readPartitions(flash) === null)
  const again = await attempt('codex', flash, image)
  check('  trying again finishes it', again.result === 'done', again.result)
  check('  with the firmware whole, the settings and the drive kept', same(flash.subarray(0, 0x40000).filter((_, i) => i < 0x9000 || i >= 0x10000), image.subarray(0, 0x40000).filter((_, i) => i < 0x9000 || i >= 0x10000)) && settings(flash) === SETTINGS_MARK)
  check('  and the drive, at 0x180000, byte for byte', same(flash.subarray(fsAt, fsAt + fsSize), driveBefore))
}

console.log('A write that doesn\'t match')
check('is a mismatch', (await attempt('codex', boardFlash('codex'), imageFor('codex'), { fail: 'mismatch' })).result === 'mismatch')

console.log('Ports in update mode')
{
  const port = (usbVendorId, usbProductId) => ({ getInfo: () => ({ usbVendorId, usbProductId }) })
  check('a CodeBot or CodeX in update mode is one', inUpdateMode(port(0x303a, 0x0002)) && inUpdateMode(port(0x303a, 0x1001)))
  check('a board as itself is not, and is still its board', !inUpdateMode(port(0x544d, 0xc0de)) && targetIdForPort(port(0x544d, 0xc0de)) === 'codex')
  check('and a board in update mode is no board to run programs on', targetIdForPort(port(0x303a, 0x0002)) === null)
  check('the any-board choice skips only the S2 bootloader: 303A:1001 is how other S3 boards run', onlyUpdateMode(port(0x303a, 0x0002)) && !onlyUpdateMode(port(0x303a, 0x1001)))
}

console.log(failures ? `\n${failures} failure(s)` : '\nAll good.')
process.exit(failures ? 1 : 0)
