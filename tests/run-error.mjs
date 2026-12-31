/**
 * A program that stops with an error shows where (Light Show's review: a
 * ValueError reached only a toast, with the terminal folded to its header and
 * no block lit). In the simulated CodeX, a program whose wait is negative:
 *
 *   - in Blocks, the terminal opens on the traceback, its error named, and
 *     the wait's block lights, alone;
 *   - the next run of the same blocks, made right, lights it no longer, and an
 *     error once the run is over (a line typed at the prompt) lights nothing;
 *   - in typed Python, the editor marks the line, without selecting it.
 *
 * Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4204'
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
const check = (ok, label) => {
  if (ok) console.log(`  ok  ${label}`)
  else { console.log(`  FAIL  ${label}`); problems.push(label) }
}

const PROGRAM = 'from codex import *\nimport time\n\npixels.fill(RED)\ntime.sleep(-1)\n'

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
page.on('pageerror', (err) => problems.push(`page error: ${err.message}`))
await page.goto(URL)
await page.waitForFunction(() => window.openCodeBot?.learn, null, { timeout: 30000 })
await page.keyboard.press('Escape')
await page.evaluate(() => { window.openCodeBot._pickTarget('codex') })
await page.waitForFunction(() => window.openCodeBot.device.targetId === 'codex', null, { timeout: 30000 })
// The terminal folded to its header, as a mission leaves it.
await page.evaluate(() => window.openCodeBot._setTermOpen(false))
await page.evaluate(async (program) => {
  const app = window.openCodeBot
  await app.loadConverter()
  app.workspace.replaceBlocks(app.blocksFromPython(program).state)
}, PROGRAM)
await page.waitForTimeout(500)

const terminal = () => page.evaluate(() => {
  const b = window.openCodeBot.terminal.term.buffer.active
  const lines = []
  for (let i = 0; i < b.length; i++) lines.push(b.getLine(i).translateToString(true))
  return lines.join('\n')
})
const lit = () => page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false)
  .filter((b) => b.getSvgRoot()?.classList.contains('blocklyHighlighted')).map((b) => b.type))
// Run, and wait for this run's own end: the state goes to running, then back to ready.
const runToEnd = async () => {
  await page.evaluate(() => {
    window.__ended = false
    let ran = false
    const sim = window.openCodeBot.device
    sim.addEventListener('state', function on(e) {
      if (e.detail.state === 'running') ran = true
      else if (ran && e.detail.state === 'ready') { window.__ended = true; sim.removeEventListener('state', on) }
    })
  })
  await page.click('#btn-run')
  await page.waitForFunction(() => window.__ended, null, { timeout: 30000 })
  await page.waitForTimeout(500)
}

// Blocks.
await runToEnd()
check((await terminal()).includes('ValueError: sleep length must be non-negative'), 'the terminal holds the traceback, its error named')
check(await page.evaluate(() => document.getElementById('side-pane').dataset.term === 'open'), 'the terminal opens on it')
const blocks = await lit()
check(blocks.length === 1 && /sleep|wait/i.test(blocks[0]), `the wait's block lights, alone (${blocks})`)

// The next run lights it no longer: the same blocks, the wait's number made right.
const fixed = await page.evaluate(() => {
  // -1 is a negate block around 1: made absolute, the wait is 1 second.
  const n = window.openCodeBot.workspace.workspace.getAllBlocks(false).find((b) => b.type === 'math_single' && b.getFieldValue('OP') === 'NEG')
  n?.setFieldValue('ABS', 'OP')
  return !!n
})
check(fixed, 'the wait\'s number is set right, in the same blocks')
await page.waitForTimeout(400)
await runToEnd()
check((await lit()).length === 0, `the next run, with no error, lights nothing (${await lit()})`)

// An error once the run is over (a line typed at the prompt, say) is not the program's: nothing lights.
await page.waitForTimeout(1500)
await page.evaluate(() => window.openCodeBot.device.dispatchEvent(new CustomEvent('program-error', { detail: { name: 'NameError', message: "name 'x' isn't defined", line: 5 } })))
await page.waitForTimeout(300)
check((await lit()).length === 0, `an error after the run lights nothing (${await lit()})`)

// Typed Python.
await page.click('#btn-view')
await page.waitForTimeout(600)
// CodeMirror in (the editor starts as a plain box), so its marked line can be read.
await page.waitForFunction(() => window.openCodeBot.pythonEditor.loaded, null, { timeout: 30000 })
await page.evaluate((program) => { window.openCodeBot.pythonEditor.value = program }, PROGRAM)
await page.waitForTimeout(400)
await runToEnd()
const marked = await page.evaluate(() => document.querySelector('.cm-run-line, .cm-runLine, [class*="run-line"]')?.textContent ?? null)
check(marked !== null && marked.includes('time.sleep(-1)'), `the editor marks the failing line (${marked})`)
check(await page.evaluate(() => window.openCodeBot.pythonEditor.view.state.selection.main.empty), 'without selecting it, so typing does not replace it')

await browser.close()
if (problems.length) {
  console.log(`\nrun-error: ${problems.length} problem(s)`)
  for (const p of problems) console.log(`  - ${p}`)
  process.exit(1)
}
console.log('\nrun-error: all good')
process.exit(0)
