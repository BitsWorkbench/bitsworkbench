/**
 * A board picked in Learn is the board the simulator runs: a new visitor on
 * CodeBot picks another board under Your board, opens its first quick start,
 * and the simulator loads that board, the device menu names it, and Run runs
 * the example to its end. (examples.mjs checks every example with a stand-in
 * device; this one runs the real simulator.)
 * Run after `npm run build` (SIM_FLIGHT=1 for CodeAIR; without it CodeAIR is skipped).
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'
import { haveFlight } from '../src/sim/headless.js'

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

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))

// A new visitor: no welcome, CodeBot in the simulator.
await page.goto(BASE, { waitUntil: 'networkidle' })
await page.evaluate(() => {
  localStorage.clear()
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.device.v1', 'codebot')
})
await page.reload({ waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.waitForFunction(() => window.openCodeBot.device.simulating && window.openCodeBot.device.state === 'ready', null, { timeout: 30000 })
check((await page.evaluate(() => window.openCodeBot.device.targetId)) === 'codebot', 'a new visitor starts on CodeBot in the simulator')

// Away from CodeBot and back to it, so each board is picked from another.
const boards = ['codex', ...(haveFlight() ? ['codeair'] : []), 'codebot']
if (!haveFlight()) console.log('  skip  codeair (no CodeAIR flight library: SIM_FLIGHT=1 npm run sim:flight)')

for (const board of boards) {
  if ((await page.getAttribute('#learn-drawer', 'data-open')) !== 'true') await page.click('#btn-learn')
  await page.waitForSelector('#learn-drawer[data-open="true"] .ex-boards')
  await page.click(`#learn-drawer [data-ex-device="${board}"]`)
  const first = await page.$eval('#learn-drawer .ex-item[data-example]', (b) => ({ id: b.dataset.example, title: b.querySelector('.ex-title').textContent }))
  const label = `${board} "${first.title}"`
  await page.click(`#learn-drawer [data-example="${first.id}"]`)

  const loaded = await page
    .waitForFunction(
      (board) => {
        const app = window.openCodeBot
        return app.device.simulating && app.device.state === 'ready' && app.device.targetId === board && app.workspace.targetId === board
      },
      board,
      { timeout: 30000 },
    )
    .then(() => true, () => false)
  const state = await page.evaluate(() => ({ sim: window.openCodeBot.device.targetId, ws: window.openCodeBot.workspace.targetId, picked: window.openCodeBot.pickedTarget }))
  check(loaded, `${label}: the simulator loads ${board} (simulator ${state.sim}, program ${state.ws})`)
  check(state.picked === board, `${label}: ${board} is the board picked (${state.picked})`)
  if (!loaded) continue

  await page.evaluate(() => {
    window.openCodeBot.device.sim.setSpeed(4)
    // This run's own start and end: the status line may still say how the last program ended.
    window.__run = { started: false, ended: false }
    window.openCodeBot.device.addEventListener('state', (e) => {
      if (e.detail.state === 'running') window.__run.started = true
      else if (window.__run.started) window.__run.ended = true
    })
  })
  await page.click('#btn-run')
  const ended = await page
    .waitForFunction(() => window.__run.ended && /Program finished|stopped with an error/.test(document.getElementById('status-msg').textContent), null, { timeout: 60000 })
    .then(() => true, () => false)
  const status = await page.locator('#status-msg').textContent()
  check(ended && /Program finished/.test(status), `${label}: Run runs it to its end (${status.trim()})`)
}

await browser.close()
server?.kill()

if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('\nAll good.')
