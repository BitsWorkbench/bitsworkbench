// The simulated CodeAIR's SD card, headless: sdcard.mount() mounts it on
// /sd, what a program writes there (a log, a camera's picture, the flight
// recorder's log) stays on the card for the next program, unmounting takes
// /sd away, and with no card in the slot mount() says False, as on a CodeAIR
// with an empty slot.
//   node tests/sim-sdcard.mjs
import assert from 'node:assert/strict'
import { runHeadless, haveFlight } from '../src/sim/headless.js'
import * as engine from '../src/sim/runtime/engine.js'

// The card's size (an engine without a card has none: its tests then fail on what the program does).
const SD_CAP = engine.SD_CAP ?? 8 * 1024 * 1024

let failed = 0
async function test(name, fn) {
  try { await fn(); console.log('  ok  ', name) } catch (e) { failed++; console.log('  FAIL', name, '\n      ', e.message) }
}
// CodeAIR's library imports its flight library, fetched only for a build with
// CodeAIR flight (sim/tools/flight-library.mjs).
const airTest = haveFlight() ? test : async (name) => console.log('  skip ', name, '(no CodeAIR flight library: SIM_FLIGHT=1 npm run sim:flight)')

const run = async (sd, source) => {
  const r = await runHeadless({ kind: 'codeair', seconds: 5, sd, source })
  assert.equal(r.error, undefined, `the program failed: ${JSON.stringify(r.error)}\n${r.output}`)
  return r.output
}
const text = (bytes) => new TextDecoder().decode(bytes)

await airTest('sdcard.mount() mounts the card on /sd, and a file written there is on the card after', async () => {
  const sd = { in: true, files: {} }
  const out = await run(sd, `from codeair import *
import os
print("mounted", sdcard.mount(), sdcard.is_ready())
with open("/sd/log.txt", "w") as f:
    f.write("hello card\\n")
os.mkdir("/sd/pics")
with open("/sd/pics/a.bin", "wb") as f:
    f.write(bytes([1, 2, 3]))
`)
  assert.match(out, /mounted True True/)
  assert.deepEqual(Object.keys(sd.files).sort(), ['log.txt', 'pics/a.bin'])
  assert.equal(text(sd.files['log.txt']), 'hello card\n')
  assert.deepEqual([...sd.files['pics/a.bin']], [1, 2, 3])
})

await airTest('the card keeps its files for the next program, which sees them once it mounts the card', async () => {
  const sd = { in: true, files: { 'log.txt': new TextEncoder().encode('from before\n') } }
  const out = await run(sd, `from codeair import *
import os
try:
    open("/sd/log.txt")
    print("open before mount")
except OSError:
    print("not mounted yet")
print(sdcard.mount())
print(open("/sd/log.txt").read().strip())
os.remove("/sd/log.txt")
with open("/sd/new.txt", "w") as f:
    f.write("new")
sdcard.umount()
print("sd" in os.listdir("/"))
`)
  assert.match(out, /not mounted yet\nTrue\nfrom before\nFalse/)
  assert.deepEqual(Object.keys(sd.files), ['new.txt'], 'what the program removed is gone, what it wrote is kept')
})

await airTest('a picture saved with img_utils and the flight recorder\'s log land on the card', async () => {
  const sd = { in: true, files: {} }
  await run(sd, `from codeair import *
from displayio import Bitmap
import img_utils
sdcard.mount()
b = Bitmap(8, 6, 65536)
img_utils.save_bitmap_file(b, "/sd/cody_1.bmp")
with recorder as rec:
    rec.log("on the card")
`)
  const bmp = sd.files['cody_1.bmp']
  assert.ok(bmp, 'the picture is on the card')
  assert.equal(text(bmp.slice(0, 2)), 'BM', 'as a BMP')
  assert.equal(bmp.length, 54 + 8 * 6 * 3, 'its size')
  assert.match(text(sd.files['flight_log.txt'] ?? new Uint8Array()), /on the card/, 'the recorder logs to /sd once the card is mounted')
})

await airTest('with no card in the slot, mount() says False and nothing can be saved on /sd', async () => {
  const sd = { in: false, files: { 'kept.txt': new TextEncoder().encode('still here') } }
  const out = await run(sd, `from codeair import *
from displayio import Bitmap
import img_utils
print("mounted", sdcard.mount(), sdcard.is_ready())
try:
    img_utils.save_bitmap_file(Bitmap(2, 2, 65536), "/sd/x.bmp")
    print("saved")
except OSError:
    print("no /sd")
`)
  assert.match(out, /mounted False False\nno \/sd/)
  assert.deepEqual(Object.keys(sd.files), ['kept.txt'], 'a card taken out keeps its files')
})

await airTest('a file that would take the card past its size is not kept', async () => {
  const sd = { in: true, files: {} }
  await run(sd, `from codeair import *
sdcard.mount()
with open("/sd/small.txt", "w") as f:
    f.write("ok")
chunk = bytes(64 * 1024)
with open("/sd/zbig.bin", "wb") as f:
    for i in range(${SD_CAP / (64 * 1024)}):
        f.write(chunk)
`)
  assert.deepEqual(Object.keys(sd.files), ['small.txt'])
})

await airTest('near the card\'s size, a changed file that no longer fits keeps its old copy, and files left alone stay', async () => {
  const big = new Uint8Array(SD_CAP - 100)
  const sd = { in: true, files: { 'a_log.txt': new TextEncoder().encode('first\n'), 'pics/z.bin': big } }
  await run(sd, `from codeair import *
sdcard.mount()
with open("/sd/a_log.txt", "a") as f:
    f.write("x" * 200)
`)
  assert.equal(sd.files['pics/z.bin']?.length, big.length, 'the file the program did not touch is still there')
  assert.equal(text(sd.files['a_log.txt']), 'first\n', 'the log keeps the copy it had')
})

await airTest('a folder made on the card is there for the next program, empty or not', async () => {
  const sd = { in: true, files: {} }
  await run(sd, `from codeair import *
import os
sdcard.mount()
os.mkdir("/sd/pics")
os.chdir("/sd/pics")
`)
  const out = await run(sd, `from codeair import *
import os
sdcard.mount()
with open("/sd/pics/a.txt", "w") as f:
    f.write("in the folder")
print(os.listdir("/sd/pics"))
`)
  assert.match(out, /\['a.txt'\]/)
  assert.deepEqual(Object.keys(sd.files), ['pics/a.txt'])
})

await airTest('a folder\'s last file deleted from the Files panel leaves the folder', async () => {
  const sd = { in: true, files: { 'pics/a.txt': new TextEncoder().encode('a') } }
  const { Engine } = engine
  const e = Object.create(Engine.prototype)
  e.sd = sd
  e._sdFS = null
  assert.equal(e.removeSd('pics/a.txt'), true)
  const out = await run(sd, `from codeair import *
sdcard.mount()
with open("/sd/pics/b.txt", "w") as f:
    f.write("b")
print("saved")
`)
  assert.match(out, /saved/)
  assert.deepEqual(Object.keys(sd.files), ['pics/b.txt'])
})

if (failed) {
  console.log(`\n${failed} failed`)
  process.exit(1)
}
