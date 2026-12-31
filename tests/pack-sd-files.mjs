/**
 * A mission's files on the simulated SD card (docs/mission-packs.md, format
 * 7): a CodeAIR pack carries a trained model in its `assets`, and as its
 * mission begins in the simulator the model is on the card, where the
 * mission's program loads it with tflite_detect and runs it on a camera
 * frame, as a student's drone reads the file they copied onto its card.
 * Run after `npm run build` (with CodeAIR flight: SIM_FLIGHT=1).
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { haveFlight } from '../src/sim/headless.js'

if (!haveFlight()) {
  console.log('  skip  files on the SD card (no CodeAIR flight library: SIM_FLIGHT=1 npm run sim:flight)')
  process.exit(0)
}

const BASE = process.env.OCB_URL || 'http://localhost:4247/'

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}
let server = null
if (!(await reachable(BASE))) {
  server = spawn('npx', ['vite', 'preview', '--port', '4247', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable(BASE)); i++) await new Promise((r) => setTimeout(r, 250))
}

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

// the simulator's test model (fixtures/tflite/make.py)
const MODEL = readFileSync(new URL('./fixtures/tflite/tiny.tflite', import.meta.url))
const CODE = 'from codeair import *\nimport tflite_detect\n'
const PROGRAM = `from codeair import *
import tflite_detect
print("mounted", sdcard.mount())
model = tflite_detect.load_tflite_model('/sd/models/tiny.tflite', 64)
print("input", model.input_width, model.input_height, model.input_channels)
scores = model.infer(camera.take())[7]
print("scores", len(scores), round(sum(scores[0:3]), 1))
print("done")
`
const PACK = {
  format: 7,
  id: 'CARD',
  title: 'Card pack',
  brief: 'For the tests',
  board: 'codeair',
  runs: 'sim',
  assets: { 'tiny.tflite': 'data:application/octet-stream;base64,' + MODEL.toString('base64') },
  missions: [{
    id: 'CARD_M',
    title: 'A model on the card',
    brief: 'Ask the network',
    flow: [{
      type: 'journey',
      id: 'CARD_J',
      title: 'Ask the network',
      promise: 'Run a trained model on what the camera sees.',
      sim: { sd: { files: { 'models/tiny.tflite': 'tiny.tflite' } } },
      chapters: [
        { id: 'CARD_C1', title: 'Load it', code: CODE, steps: [{ id: 'CARD_1', say: 'The model is on the card.' }] },
      ],
      complete: 'Done.',
    }],
  }],
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, serviceWorkers: 'block' })
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.addInitScript(() => {
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.packs.v1', 'all')
  localStorage.setItem('opencodebot.device.v1', 'codeair')
})
await page.goto(BASE, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.click('#btn-conn')
await page.click('#btn-sim')
await page.waitForFunction(() => window.openCodeBot.device.sim?.view && window.openCodeBot.device.targetId === 'codeair', null, { timeout: 60000 })

// Before the pack: the card holds nothing of it.
const before = await page.evaluate(() => window.openCodeBot.device.sim.listSd())
check(before?.in && !before.files.some((f) => f.name === 'models/tiny.tflite'), `the card is in, without the model (${JSON.stringify(before)})`)

await page.setInputFiles('#pack-input', { name: 'card.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(PACK)) })
await page.click('#learn-drawer .pack-card.is-fresh')
await page.waitForFunction(() => !document.getElementById('learn-pane').hidden)
await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()))
// Into the journey however the pack opens: its mission, the drawer's Next and journey button, the opening card.
const into = async () => {
  for (let i = 0; i < 20; i++) {
    if (await page.locator('.journey-bubble').isVisible().catch(() => false)) return true
    for (const sel of ['.journey-centre [data-journey="begin"]', '#learn-pane [data-learn="journey"]', '#learn-pane [data-learn="next"]', '#learn-pane [data-mission="0"]']) {
      const el = page.locator(sel).first()
      if (await el.isVisible().catch(() => false)) {
        await el.click({ timeout: 2000 }).catch(() => {})
        break
      }
    }
    await page.waitForTimeout(400)
  }
  return false
}
check(await into(), 'the mission begins in the simulator')

// The model is on the card as the mission begins, byte for byte.
const after = await page.waitForFunction(async () => {
  const sd = await window.openCodeBot.device.sim.listSd()
  return sd?.files.some((f) => f.name === 'models/tiny.tflite') ? sd : null
}, null, { timeout: 15000 }).then((h) => h.jsonValue(), () => null)
check(!!after, `the mission's model is on the card (${JSON.stringify(after)})`)
const bytes = await page.evaluate(async () => Array.from((await window.openCodeBot.device.sim.readSd('models/tiny.tflite')) ?? []))
check(bytes.length === MODEL.length && Buffer.from(bytes).equals(MODEL), `byte for byte as the pack carries it (${bytes.length} bytes, the pack's ${MODEL.length})`)

// The mission's program loads it from the card and runs it on a frame.
await page.evaluate(() => {
  window.__out = ''
  window.openCodeBot.device.addEventListener('data', (e) => (window.__out += new TextDecoder().decode(e.detail)))
})
await page.evaluate((source) => window.openCodeBot.device.run(source), PROGRAM)
const ran = await page.waitForFunction(() => /done|Error/.test(window.__out), null, { timeout: 60000 }).then(() => true, () => false)
const out = await page.evaluate(() => window.__out)
check(ran && /mounted True/.test(out), `the program mounts the card (${JSON.stringify(out.slice(0, 400))})`)
check(/input 32 24 3/.test(out), 'it loads the model from the card: its input is 32 x 24, in color')
check(/scores 144 1\.0/.test(out), 'and runs it on a camera frame: 144 scores, each cell\'s adding up to 1')

await browser.close()
server?.kill()
if (problems.length) {
  console.log(`\n${problems.length} problem(s):\n  ${problems.join('\n  ')}`)
  process.exit(1)
}
console.log('\nall passed')
