/**
 * A step can ask for a run in which a particular button of the simulated
 * board was pressed (`{ "runs": true, "pressed": 1 }`): Coding with Robots'
 * "Test BTN 1" passed on a press of BTN 0. In a copy of the CodeBot mission in
 * tests/fixtures/square-dance.json, its program waiting three seconds:
 *
 *   - a run with BTN 0 pressed, by its chip under the simulator, does not
 *     meet the step;
 *   - a run with BTN 1 pressed does.
 *
 * Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4198'
const BASE = process.env.OCB_URL || `http://localhost:${PORT}/`

async function reachable(url) {
  try { return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok } catch { return false }
}
async function ensureServer() {
  if (await reachable(BASE)) return null
  // its own process group, so stopping it stops vite and not only npx
  const proc = spawn('npx', ['vite', 'preview', '--port', PORT, '--strictPort'], { stdio: 'ignore', detached: true })
  const server = { kill: () => { try { process.kill(-proc.pid) } catch { /* gone */ } } }
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250))
    if (await reachable(BASE)) return server
  }
  server.kill()
  throw new Error(`Nothing is serving ${BASE}; run \`npm run build\` first.`)
}
const server = await ensureServer()
process.on('exit', () => server?.kill())

const problems = []
function check(ok, label) {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

const pack = JSON.parse(readFileSync(new URL('./fixtures/square-dance.json', import.meta.url), 'utf8'))
pack.id = 'PRESSED'
pack.title = 'Which button'
const journey = pack.missions[0].flow.find((f) => f.type === 'journey')
journey.chapters = [{
  ...journey.chapters[0],
  code: 'from botcore import *\nimport time\n\ntime.sleep(3)\n',
  steps: [
    { id: 'P_btn1', goal: 'Test BTN 1', say: 'Press **▶ Run**, and while it runs, press **BTN 1**.', point: 'run', do: { runs: true, pressed: 1 } },
    { id: 'P_after', goal: 'Read on', say: 'That was BTN 1.', point: 'program' },
  ],
}]
const text = JSON.stringify(pack)

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, serviceWorkers: 'block' })
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.addInitScript(([board, id]) => {
  if (sessionStorage.getItem('pressed')) return
  sessionStorage.setItem('pressed', '1')
  localStorage.clear()
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.packs.v1', 'all')
  localStorage.setItem('opencodebot.device.v1', board)
  localStorage.setItem('opencodebot.learn.runOn.v1', JSON.stringify({ [id]: 'sim' }))
}, [pack.board, pack.id])
await page.goto(BASE, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.evaluate(() => window.openCodeBot.loadConverter())
const choose = async () => {
  const asked = await page.$('#modal[open] button[value="choice:replace"], #modal[open] button[value="choice:sim"]')
  if (asked) await asked.click()
}
await page.evaluate(async (text) => {
  const learn = window.openCodeBot.learn
  await learn.library.add(text)
  await learn.open(JSON.parse(text).id)
  await learn._beginMission(0)
}, text)
await page.waitForSelector('.journey-centre [data-journey="begin"], .journey-bubble:not([hidden])', { timeout: 60000 })
if (await page.$('.journey-centre:not([hidden]) [data-journey="begin"]')) await page.click('.journey-centre [data-journey="begin"]')
await page.waitForTimeout(500)
await choose()
await page.waitForFunction(() => window.openCodeBot.learn.journey.steps?.[window.openCodeBot.learn.journey.index]?.id === 'P_btn1', null, { timeout: 30000 })
await choose()

const met = () => page.evaluate(() => window.openCodeBot.learn.journey.done.has('P_btn1'))
/** Run the program, press button n by its chip while it runs, and wait for it to end. */
async function runPressing(n) {
  await page.waitForSelector('#btn-run:not([disabled])', { timeout: 60000 })
  await page.click('#btn-run')
  await page.waitForFunction(() => window.openCodeBot.device.state === 'running' || document.querySelector('#btn-run')?.hidden, null, { timeout: 30000 }).catch(() => {})
  await page.waitForTimeout(600)
  await page.click(`.sim-board-btn[data-n="${n}"]`)
  // the program sleeps three seconds, then ends
  await page.waitForSelector('#btn-run:not([hidden]):not([disabled])', { timeout: 30000 })
  await page.waitForTimeout(800)
}

await runPressing(0)
check(!(await met()), 'a run with BTN 0 pressed does not meet "a run with BTN 1 pressed"')
await runPressing(1)
check(await met(), 'a run with BTN 1 pressed meets it')

await browser.close()
if (problems.length) {
  console.log(`\njourney-pressed: ${problems.length} problem(s)`)
  for (const p of problems) console.log(`  - ${p}`)
  process.exit(1)
}
console.log('\njourney-pressed: all good')
// Its preview server is a child of this process: exiting stops it (the 'exit' handler above).
process.exit(0)
