/**
 * A step's `palette-item:` points at the closest fit (journey/places.js): of
 * the open category's blocks (or Python cards) whose code matches, the one with
 * the least code beyond the match. In CodeBot's Drive, `motors.run(...)` is the
 * one-motor block, not the drive block that runs both motors, and
 * `motors.enable(...)` the enable block, not a block that enables before it
 * runs. On a tie the first in the palette stays. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4238/'

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}
let server = null
if (!(await reachable(BASE))) {
  server = spawn('npx', ['vite', 'preview', '--port', '4238', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable(BASE)); i++) await new Promise((r) => setTimeout(r, 250))
}

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, serviceWorkers: 'block' })
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.addInitScript(() => {
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.device.v1', 'codebot')
})
await page.goto(BASE, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot?.learn?.journey?.places)

// What a place points at, the category opened first: in blocks, the block's
// type and its code; in Python, the card's code.
const at = (category, place) => page.evaluate(async ([category, place]) => {
  const places = window.openCodeBot.learn.journey.places
  places.openPalette(category)
  await new Promise((r) => setTimeout(r, 400))
  const got = places.resolve(place)
  if (!got) return null
  if (got.block) return { type: got.block.type, code: places.pythonOf.get(got.block) }
  return { code: got.el?.textContent ?? '' }
}, [category, place])
const runs = (code) => (code.match(/motors\.run\(/g) ?? []).length

console.log('Blocks')
const run = await at('move', 'palette-item:motors.run(...)')
check(run?.type === 'codebot_motor', `motors.run(...) is the one-motor block (${run?.type})`)
const enable = await at('move', 'palette-item:motors.enable(...)')
check(enable?.type === 'codebot_motors_enable', `motors.enable(...) is the enable block (${enable?.type})`)
const user = await at('lights', 'palette-item:leds.user(...)')
check(user?.type === 'codebot_leds_all', `a tie keeps the first in the palette: leds.user(...) is the all-LEDs block (${user?.type})`)

console.log('Python')
await page.click('#btn-view')
await page.waitForSelector('#python-editor .cm-content')
const pyRun = await at('move', 'palette-item:motors.run(...)')
check(!!pyRun && runs(pyRun.code) === 1, `motors.run(...) is a card with one motors.run (${JSON.stringify(pyRun?.code)})`)
const pyEnable = await at('move', 'palette-item:motors.enable(...)')
check(!!pyEnable && /motors\.enable/.test(pyEnable.code) && runs(pyEnable.code) === 0, `motors.enable(...) is a card that only enables (${JSON.stringify(pyEnable?.code)})`)

// A pattern over several lines (Heartbeat's "drag an if block" on CodeX): the plain if, not the
// if / else, which holds more lines and indents inside its match.
console.log('CodeX, an if over several lines')
await page.evaluate(() => localStorage.setItem('opencodebot.device.v1', 'codex'))
await page.reload({ waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot?.learn?.journey?.places)
await page.waitForTimeout(500)
const python = async () => (await page.getAttribute('#btn-view', 'aria-checked')) === 'true'
for (const mode of ['blocks', 'python']) {
  if ((mode === 'python') !== (await python())) await page.click('#btn-view')
  for (const pattern of ['if ...: ...', 'if ...:\n    ...']) {
    const got = await at('logic', `palette-item:${pattern}`)
    check(!!got && /\bif\b/.test(got.code) && !/\belse\b/.test(got.code), `${mode}: ${JSON.stringify(pattern)} is the plain if (${JSON.stringify(got?.code?.replace(/^(#|from|import).*\n/gm, '').trim())})`)
  }
}

await browser.close()
server?.kill()
if (problems.length) {
  console.log(`\n${problems.length} problem(s):`)
  problems.forEach((p) => console.log(`  - ${p}`))
  process.exit(1)
}
console.log('\nall ok')
