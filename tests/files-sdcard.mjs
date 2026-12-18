/**
 * The simulated CodeAIR's SD card in the Files panel ("On the board"): what a
 * program writes to /sd is listed under "SD card" once it ends; a text file
 * opens as text and a picture as a picture; a file can be deleted; a mission
 * that starts with the slot empty (`sim.sd`: false) has the section say so
 * and mount() say False; and the next mission has the card back, its files
 * still on it.
 * Run after `npm run build` (with CodeAIR flight: SIM_FLIGHT=1).
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'
import { haveFlight } from '../src/sim/headless.js'

if (!haveFlight()) {
  console.log('  skip  the SD card (no CodeAIR flight library: SIM_FLIGHT=1 npm run sim:flight)')
  process.exit(0)
}

const BASE = process.env.OCB_URL || 'http://localhost:4173/'

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}

let server = null
if (!(await reachable(BASE))) {
  server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable(BASE)); i++) await new Promise((r) => setTimeout(r, 250))
}

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

// A log and a 16 by 12 picture, all red, written to the card. Red is
// 0xF800 in RGB565, filled byte-swapped (0x00F8): img_utils reads a bitmap
// as the camera fills one, each pixel's high byte first.
const MAIN = `from codeair import *
from displayio import Bitmap
import img_utils
print("mounted", sdcard.mount())
with open("/sd/log.txt", "w") as f:
    f.write("hello card\\n")
b = Bitmap(16, 12, 65536)
b.fill(0x00F8)
img_utils.save_bitmap_file(b, "/sd/cody_1.bmp")
print("done")
`
const MOUNT = 'from codeair import *\nprint("mounted", sdcard.mount())\nprint("done")\n'

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await context.addInitScript(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))

const sdNames = (list) => page.waitForFunction((list) => {
  const now = [...document.querySelectorAll('.files-board [data-sd]')].map((e) => e.dataset.sd)
  return JSON.stringify(now) === JSON.stringify(list)
}, list, { timeout: 15000 }).then(() => true, () => false)
const sdAct = (name, act) => page.evaluate(([name, act]) => {
  const row = [...document.querySelectorAll('.files-board [data-sd]')].find((e) => e.dataset.sd === name).closest('.files-row')
  row.querySelector(`[data-act="${act}"]`).click()
}, [name, act])
const modal = () => page.waitForSelector('#modal[open]', { timeout: 10000 }).then(() => true, () => false)
const closeModal = async (value = 'ok') => {
  await page.click(`#modal button[value="${value}"]`)
  await page.waitForFunction(() => !document.querySelector('#modal[open]'))
}
const runProgram = async (source) => {
  await page.evaluate(async (source) => {
    const app = window.openCodeBot
    await app.stores.browser.write('card/main.py', source)
    await app._openRef({ store: 'browser', path: 'card/main.py' })
    if (app.workspace.mode !== 'text') app._toText()
  }, source)
  await page.waitForFunction((source) => window.openCodeBot.openFile?.path === 'card/main.py' && window.openCodeBot._currentPython().includes(source.split('\n')[1]), source)
  await page.evaluate(() => (window.__out = ''))
  await page.evaluate(() => window.openCodeBot._run())
  return page.waitForFunction(() => /done/.test(window.__out) && window.openCodeBot.device.state === 'ready', null, { timeout: 30000 }).then(() => true, () => false)
}

await page.goto(`${BASE}?device=sim`, { waitUntil: 'networkidle' })
await page.waitForFunction(() => window.openCodeBot?.device.simulating && window.openCodeBot.device.state === 'ready', null, { timeout: 60000 })
await page.evaluate(() => window.openCodeBot._pickTarget('codeair'))
await page.waitForFunction(() => window.openCodeBot?.device.simulating && window.openCodeBot.device.state === 'ready' && window.openCodeBot.device.targetId === 'codeair', null, { timeout: 60000 })
await page.evaluate(() => {
  window.__out = ''
  window.openCodeBot.device.addEventListener('data', (e) => (window.__out += new TextDecoder().decode(e.detail)))
})

check(await runProgram(MAIN), 'a program that mounts the card and writes to it runs to its end')
check(/mounted True/.test(await page.evaluate(() => window.__out)), 'sdcard.mount() says True in the simulator')

await page.click('#btn-files')
await page.waitForSelector('.files-board-toggle', { state: 'visible', timeout: 10000 })
await page.click('.files-board-toggle')
check(await sdNames(['cody_1.bmp', 'log.txt']), 'the Files panel lists what the program wrote to the SD card')
check((await page.textContent('.files-board')).includes('SD card'), 'under an SD card heading')

await sdAct('log.txt', 'sd-view')
check(await modal(), 'log.txt opens')
check((await page.textContent('#modal .file-view'))?.includes('hello card'), 'as the text the program wrote')
check((await page.textContent('#modal h2')) === '/sd/log.txt', 'named by its path on the board')
await closeModal('cancel')

await sdAct('cody_1.bmp', 'sd-view')
check(await modal(), 'the picture opens')
const drawn = await page.waitForFunction(() => {
  const img = document.querySelector('#modal img.file-picture')
  return img?.complete && img.naturalWidth === 16 && img.naturalHeight === 12
}, null, { timeout: 10000 }).then(() => true, () => false)
check(drawn, 'as a picture, 16 by 12')
const red = await page.evaluate(() => {
  const img = document.querySelector('#modal img.file-picture')
  const c = document.createElement('canvas')
  c.width = img.naturalWidth
  c.height = img.naturalHeight
  const g = c.getContext('2d')
  g.drawImage(img, 0, 0)
  const [r, gr, b] = g.getImageData(8, 6, 1, 1).data
  return r > 200 && gr < 40 && b < 40
})
check(red, 'with the colour the program drew')
check(await page.$('#modal a[download="cody_1.bmp"]').then((a) => !!a), 'with a way to download it')
await closeModal()

await sdAct('log.txt', 'sd-delete')
check(await modal(), 'a delete asks first')
await closeModal()
check(await sdNames(['cody_1.bmp']), 'and the file is gone from the card')

// Written at the terminal, not by a program: listed, and still on the card after a program runs.
await page.evaluate(() => {
  window.__out = ''
  window.openCodeBot.device.sendRaw('from codeair import *; sdcard.mount(); f = open("/sd/repl.txt", "w"); f.write("typed"); f.close(); print("re" + "pl ok")\r')
})
check(await page.waitForFunction(() => /repl ok/.test(window.__out), null, { timeout: 20000 }).then(() => true, () => false), 'a file written to the card at the terminal')
await page.click('.files-board [data-act="refresh"]')
check(await sdNames(['cody_1.bmp', 'repl.txt']), 'is listed')
check(await runProgram(MOUNT), 'a program runs after it')
await page.click('.files-board [data-act="refresh"]')
check(await sdNames(['cody_1.bmp', 'repl.txt']), 'and the file is still on the card')

// as a mission with `"sim": { "sd": false }` begins (src/ui/app.js startSim)
await page.evaluate(() => window.openCodeBot.learn.startSim({ sd: false }))
const out = await page.waitForFunction(() => /No SD card is in the slot/.test(document.querySelector('.files-board').textContent), null, { timeout: 10000 }).then(() => true, () => false)
check(out, 'a mission with sim.sd false starts with the slot empty, and the open section says so at once')
check(await runProgram(MOUNT), 'a program runs with the slot empty')
check(/mounted False/.test(await page.evaluate(() => window.__out)), 'and sdcard.mount() says False')

// as a mission with no `sim` begins
await page.evaluate(() => window.openCodeBot.learn.startSim(null))
check(await sdNames(['cody_1.bmp', 'repl.txt']), 'the next mission has the card back, its files still on it')

await browser.close()
server?.kill()
if (problems.length) {
  console.log(`\n${problems.length} problem(s):\n  ${problems.join('\n  ')}`)
  process.exit(1)
}
console.log('\nThe SD card checks passed.')
