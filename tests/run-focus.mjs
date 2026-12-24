/**
 * A click on Run, Step or Resume hands the keyboard to the simulated board,
 * so CodeX's A key works at once (Display Games: after Run, A did nothing,
 * the focus being on the button). Pressed from the keyboard, the focus stays
 * on the button. A journey's run step, met while the student is on the board,
 * leaves them there: Next does not take the focus. Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4199'
const URL = process.env.OCB_URL || `http://localhost:${PORT}/`

async function reachable(url) {
  try { return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok } catch { return false }
}
async function ensureServer() {
  if (await reachable(URL)) return null
  // its own process group, so stopping it stops vite and not only npx
  const proc = spawn('npx', ['vite', 'preview', '--port', PORT, '--strictPort'], { stdio: 'ignore', detached: true })
  const server = { kill: () => { try { process.kill(-proc.pid) } catch { /* gone */ } } }
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250))
    if (await reachable(URL)) return server
  }
  server.kill()
  throw new Error(`Nothing is serving ${URL}; run \`npm run build\` first.`)
}

const server = await ensureServer()
process.on('exit', () => server?.kill())

const problems = []
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
page.on('pageerror', (err) => problems.push(`page error: ${err.message}`))
await page.goto(URL)
await page.waitForFunction(() => window.openCodeBot?.learn?.journey, null, { timeout: 30000 })
await page.keyboard.press('Escape')
await page.evaluate(() => { window.openCodeBot._pickTarget('codex') })
await page.waitForFunction(() => window.openCodeBot.device.targetId === 'codex', null, { timeout: 30000 })
await page.click('#btn-view')
await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text', null, { timeout: 15000 })
await page.waitForFunction(() => window.openCodeBot.device.simulating && window.openCodeBot.device.sim.view, null, { timeout: 30000 })

const WAIT_A = 'from codex import *\nimport time\nprint("waiting")\nwhile not buttons.was_pressed(BTN_A):\n    time.sleep(0.02)\nprint("pressed A")\n'
const term = () => page.evaluate(() => window.openCodeBot.terminal.text())
const onBoard = () => page.evaluate(() => document.activeElement === window.openCodeBot.device.sim.view?.focusEl)
const running = () => page.waitForFunction(() => window.openCodeBot.device.state === 'running' && /waiting/.test(window.openCodeBot.terminal.text()), null, { timeout: 20000 })
const stop = async () => {
  await page.evaluate(() => window.openCodeBot._stop())
  await page.waitForFunction(() => window.openCodeBot.device.state !== 'running', null, { timeout: 10000 })
  await page.evaluate(() => window.openCodeBot.terminal.clear())
}
async function pressedA(what) {
  await page.keyboard.press('a')
  try {
    await page.waitForFunction(() => /pressed A/.test(window.openCodeBot.terminal.text()), null, { timeout: 5000 })
    console.log(`run-focus: ${what}, A presses the board's A`)
  } catch {
    problems.push(`${what}, A did not reach the board (focus on ${await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName)}): ${JSON.stringify(await term())}`)
  }
}

await page.evaluate((code) => { window.openCodeBot.pythonEditor.value = code }, WAIT_A)

// Run, clicked.
await page.click('#btn-run')
await running()
await pressedA('Run clicked')
await stop()

// Run from the keyboard: the focus stays on Run's place (Stop, once it runs), not on the board.
await page.focus('#btn-run')
await page.keyboard.press('Enter')
await running()
if (await onBoard()) problems.push('Run pressed from the keyboard took the focus to the board')
else console.log('run-focus: Run from the keyboard leaves the focus with the buttons')
await stop()

// Step at rest, clicked, then Resume, clicked.
await page.click('#btn-step')
// landed: the imports run on, a pause at a time, before Step pauses on the first line of the student's
await page.waitForFunction(() => window.openCodeBot.device.sim.paused && !window.openCodeBot._stepPending, null, { timeout: 20000 })
await page.waitForTimeout(500)
if (!(await onBoard())) problems.push('Step clicked left the focus off the board')
await page.click('#btn-pause')
await running()
await pressedA('Resume clicked')
await stop()

// A journey whose step is met by a run: clicked Run, the student is on the board, and Next leaves them there.
await page.evaluate(async (code) => {
  const item = {
    id: 'runfocus_test', title: 'Run focus test',
    chapters: [{ title: 'Run', code, steps: [
      { id: 'runfocus_run', say: 'Run it, then press A.', do: { runs: true } },
      { id: 'runfocus_next', say: 'Next.' },
    ] }],
  }
  const pack = { id: 'runfocus-test', title: 'Run focus test', board: 'codex', items: [item] }
  await window.openCodeBot.learn.journey.start(pack, item, 'python', { now: true })
}, WAIT_A)
await page.waitForSelector('.journey-bubble:not([hidden]) .journey-say', { timeout: 15000 })
await page.waitForTimeout(500)
await page.click('#btn-run')
await running()
// A ends the run, which meets the step: the student is still on the board, and Next does not take it.
await pressedA('in a journey')
const met = await page.waitForSelector('.journey-bubble [data-journey="next"]', { timeout: 10000 }).then(() => true, () => false)
await page.waitForTimeout(300)
if (!met) problems.push('in a journey, the run step was not met')
else if (!(await onBoard())) {
  problems.push(`a run step met while the student is on the board took the focus (to ${await page.evaluate(() => document.activeElement?.dataset?.journey || document.activeElement?.id || document.activeElement?.tagName)})`)
} else console.log('run-focus: a run step met while the student is on the board leaves them there')

// Not at the board's keys: a drag that turns the camera focuses the board, and the step it meets still hands Next the focus.
await page.evaluate(async () => {
  document.activeElement?.blur()
  const item = {
    id: 'orbitfocus_test', title: 'Orbit focus test',
    chapters: [{ title: 'Look', code: 'from codex import *\n', steps: [
      { id: 'orbitfocus_turn', say: 'Turn the camera.', do: { event: 'orbit' } },
      { id: 'orbitfocus_next', say: 'Next.' },
    ] }],
  }
  const pack = { id: 'orbitfocus-test', title: 'Orbit focus test', board: 'codex', items: [item] }
  await window.openCodeBot.learn.journey.start(pack, item, 'python', { now: true })
})
await page.waitForSelector('.journey-bubble:not([hidden]) .journey-say', { timeout: 15000 })
await page.waitForTimeout(500)
const box = await page.locator('#sim-host canvas').first().boundingBox()
await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.8)
await page.mouse.down()
await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.8, { steps: 12 })
await page.mouse.up()
const turned = await page.waitForSelector('.journey-bubble [data-journey="next"]', { timeout: 10000 }).then(() => true, () => false)
await page.waitForTimeout(300)
const nextHas = await page.evaluate(() => document.activeElement?.dataset?.journey ?? document.activeElement?.tagName)
if (!turned) problems.push('the camera drag did not meet the orbit step')
else if (nextHas !== 'next') problems.push(`a step met by a camera drag left the focus on ${nextHas}, not Next`)
else console.log('run-focus: a step met by a camera drag hands Next the focus')

await browser.close()
if (problems.length) {
  console.error('run-focus: FAILED')
  for (const p of problems) console.error('  ' + p)
  process.exit(1)
}
console.log('run-focus: passed')
process.exit(0)
