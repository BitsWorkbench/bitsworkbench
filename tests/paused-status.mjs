/**
 * A paused program is shown as paused (Light Show's review: paused, the
 * status bar still said "Running", and the board's screen-reader description
 * did not follow it). In the simulator, with CodeX:
 *
 *   - a program that loops: running, the chip says Running; paused, Paused;
 *     resumed, Running again; stopped, Ready;
 *   - a program stepped a line at a time, faster than the description looks
 *     (once a second): paused after the last step, the description says what
 *     the board shows now.
 *
 * Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4221'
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
function check(ok, label) {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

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

const LOOP = 'from codex import *\nimport time\nprint("looping")\nwhile True:\n    time.sleep(0.05)\n'
await page.evaluate((code) => { window.openCodeBot.pythonEditor.value = code }, LOOP)
const chip = () => page.evaluate(() => {
  const c = document.getElementById('status-chip')
  return { text: c.textContent.trim(), state: c.dataset.state }
})
/** Wait for the chip to say `text`; what it says then. */
const chipSays = async (text) => {
  await page.waitForFunction((text) => document.getElementById('status-chip').textContent.trim() === text, text, { timeout: 10000 }).catch(() => {})
  return chip()
}

await page.click('#btn-run')
await page.waitForFunction(() => window.openCodeBot.device.state === 'running' && /looping/.test(window.openCodeBot.terminal.text()), null, { timeout: 20000 })
let at = await chipSays('Running')
check(at.text === 'Running' && at.state === 'running', `running, the chip says Running (${JSON.stringify(at)})`)

await page.evaluate(() => window.openCodeBot.device.sim.pause())
await page.waitForFunction(() => window.openCodeBot.device.sim.paused, null, { timeout: 10000 })
at = await chipSays('Paused')
check(at.text === 'Paused' && at.state === 'paused', `paused, the chip says Paused (${JSON.stringify(at)})`)

await page.evaluate(() => window.openCodeBot.device.sim.resume())
await page.waitForFunction(() => !window.openCodeBot.device.sim.paused, null, { timeout: 10000 })
at = await chipSays('Running')
check(at.text === 'Running' && at.state === 'running', `resumed, it says Running again (${JSON.stringify(at)})`)

await page.evaluate(() => window.openCodeBot._stop())
await page.waitForFunction(() => window.openCodeBot.device.state !== 'running', null, { timeout: 10000 })
at = await chipSays('Ready')
check(at.text === 'Ready', `stopped, it says Ready (${JSON.stringify(at)})`)

// Stepped a line at a time, faster than the description looks (once a second): paused after the last
// step, it describes the board as it is, not as it was a step or two before.
const LIGHTS = 'from codex import *\npixels.set(0, RED)\npixels.set(1, RED)\npixels.set(2, RED)\npixels.set(3, RED)\nprint("lit")\n'
await page.evaluate((code) => { window.openCodeBot.pythonEditor.value = code }, LIGHTS)
await page.evaluate(() => window.openCodeBot._step())
await page.waitForFunction(() => window.openCodeBot.device.sim.paused, null, { timeout: 20000 })
const lit = () => page.evaluate(() => (window.openCodeBot.device.sim.lastFrame?.devices?.[0]?.pixels ?? []).filter(([r, g, b]) => r + g + b > 0).length)
for (let i = 0; i < 8; i++) {
  if ((await lit()) === 4) break
  await page.evaluate(() => window.openCodeBot._step())
  await page.waitForTimeout(250)
}
await page.waitForTimeout(1600)
const told = await page.evaluate(() => ({
  paused: window.openCodeBot.device.sim.paused,
  desc: document.getElementById(window.openCodeBot.device.sim.view.focusEl.getAttribute('aria-describedby'))?.textContent ?? '',
}))
told.lit = await lit()
check(told.paused && told.lit === 4, `stepped to the last light, paused (${JSON.stringify({ paused: told.paused, lit: told.lit })})`)
check(/\b4 of 4 NeoPixels lit/.test(told.desc), `the board's description says what it shows now (${told.desc})`)

// Paused, then another board picked: a new run there starts as running, never shown paused.
await page.evaluate((code) => { window.openCodeBot.pythonEditor.value = code }, LOOP)
await page.evaluate(() => window.openCodeBot._stop?.())
await page.waitForFunction(() => window.openCodeBot.device.state !== 'running', null, { timeout: 10000 })
await page.click('#btn-run')
await page.waitForFunction(() => window.openCodeBot.device.state === 'running', null, { timeout: 20000 })
await page.evaluate(() => window.openCodeBot.device.sim.pause())
await page.waitForFunction(() => window.openCodeBot.device.sim.paused, null, { timeout: 10000 })
await page.evaluate(() => window.openCodeBot._pickTarget('codebot'))
await page.waitForFunction(() => window.openCodeBot.device.targetId === 'codebot' && window.openCodeBot.device.state === 'ready', null, { timeout: 30000 })
await page.evaluate(() => {
  window.openCodeBot.pythonEditor.value = 'import time\nprint("again")\nwhile True:\n    time.sleep(0.05)\n'
  // Every word the chip shows from here on.
  const chip = document.getElementById('status-chip')
  window.__said = []
  new MutationObserver(() => window.__said.push(chip.textContent.trim())).observe(chip, { childList: true, characterData: true, subtree: true })
})
await page.click('#btn-run')
await page.waitForFunction(() => /again/.test(window.openCodeBot.terminal.text()), null, { timeout: 30000 })
const said = await page.evaluate(() => window.__said)
check(said.includes('Running') && !said.includes('Paused'), `paused, another board picked, a new run there is never shown paused (${said.join(', ')})`)

await browser.close()
if (problems.length) {
  console.log(`\npaused-status: ${problems.length} problem(s)`)
  for (const p of problems) console.log(`  - ${p}`)
  process.exit(1)
}
console.log('\npaused-status: all good')
// Its preview server is a child of this process: exiting stops it (its 'exit' handler).
process.exit(0)
