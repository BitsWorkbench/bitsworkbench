/**
 * One Step past a program's end does not start it again (Light Show's review:
 * a student stepping along found the program back at its first line, paused).
 * In the simulator, with CodeX, a two-line program stepped from rest:
 *
 *   - stepped to its end, it is over (Run and Step are back);
 *   - one Step more says it has finished and that Step again restarts it,
 *     and runs nothing;
 *   - that Step again starts it, paused at its first line;
 *   - stepped to its end and then changed, Step starts it at once;
 *   - Run after a stepped end runs it straight away.
 *
 * Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4232'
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

const PROGRAM = "print('first')\nprint('second')\n"
await page.evaluate((code) => { window.openCodeBot.pythonEditor.value = code }, PROGRAM)
const state = () => page.evaluate(() => ({
  state: window.openCodeBot.device.state,
  paused: !!window.openCodeBot.device.sim.paused,
  msg: document.getElementById('status-msg').textContent,
  firsts: (window.openCodeBot.terminal.text().match(/^first$/gm) || []).length,
}))
const stepToEnd = async () => {
  await page.click('#btn-step')
  await page.waitForFunction(() => window.openCodeBot.device.sim.paused, null, { timeout: 20000 })
  for (let i = 0; i < 6 && (await page.evaluate(() => window.openCodeBot.device.state)) === 'running'; i++) {
    await page.click('#btn-step')
    await page.waitForTimeout(400)
  }
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 10000 })
}
await stepToEnd()
let at = await state()
check(at.state === 'ready' && at.firsts === 1, `stepped to its end, it is over (${JSON.stringify(at)})`)
await page.click('#btn-step')
await page.waitForTimeout(1500)
at = await state()
check(at.state === 'ready' && !at.paused && at.firsts === 1, `one Step more runs nothing (${JSON.stringify(at)})`)
check(/Step again to restart/.test(at.msg), `and says Step again restarts it (${at.msg})`)
await page.click('#btn-step')
await page.waitForFunction(() => window.openCodeBot.device.sim.paused, null, { timeout: 20000 }).catch(() => {})
at = await state()
check(at.state === 'running' && at.paused, `Step again starts it, paused at its first line (${JSON.stringify(at)})`)
await page.evaluate(() => window.openCodeBot._stop())
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 10000 })

// Stepped to its end, then changed: Step starts it at once.
await stepToEnd()
await page.evaluate((code) => { window.openCodeBot.pythonEditor.value = code }, PROGRAM.replace('second', 'third'))
await page.click('#btn-step')
await page.waitForFunction(() => window.openCodeBot.device.sim.paused, null, { timeout: 20000 }).catch(() => {})
at = await state()
check(at.state === 'running' && at.paused, `stepped to its end and then changed, Step starts it at once (${JSON.stringify(at)})`)
await page.evaluate(() => window.openCodeBot._stop())
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 10000 })

// Run, after a stepped end: it runs at once.
await stepToEnd()
const before = (await state()).firsts
await page.click('#btn-run')
await page.waitForFunction((n) => (window.openCodeBot.terminal.text().match(/^first$/gm) || []).length > n, before, { timeout: 20000 }).catch(() => {})
at = await state()
check(at.firsts === before + 1, `Run after a stepped end runs it at once (${JSON.stringify(at)})`)

await browser.close()
if (problems.length) {
  console.log(`\nstep-end: ${problems.length} problem(s)`)
  for (const p of problems) console.log(`  - ${p}`)
  process.exit(1)
}
console.log('\nstep-end: all good')
process.exit(0)
