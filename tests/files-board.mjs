/**
 * A file for another board, opened from Files, is run on that board: a new
 * visitor on CodeBot opens a CodeX program (then a CodeAIR one, then a
 * CodeBot one) from the files panel; the simulator loads that board, the
 * device menu names it, the file keeps its program, and Run runs it to its end.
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

const FILES = {
  codex: ['codex_hello.py', 'from codex import *\n\ndisplay.show("Hello")\nprint("codex here")\n'],
  codeair: ['codeair_hello.py', 'from codeair import *\n\nprint("codeair here")\n'],
  codebot: ['codebot_hello.py', 'from botcore import *\n\nprint("codebot here")\n'],
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))

// A new visitor: no welcome, CodeBot in the simulator, a file for each board in this browser.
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
await page.evaluate(async (files) => {
  for (const [path, text] of Object.values(files)) await window.openCodeBot.stores.browser.write(path, text)
}, FILES)

// Away from CodeBot and back to it, so each board is opened from another.
const boards = ['codex', ...(haveFlight() ? ['codeair'] : []), 'codebot']
if (!haveFlight()) console.log('  skip  codeair (no CodeAIR flight library: SIM_FLIGHT=1 npm run sim:flight)')

for (const board of boards) {
  const [path, text] = FILES[board]
  if ((await page.getAttribute('#btn-files', 'aria-expanded')) !== 'true') await page.click('#btn-files')
  await page.click(`.files-item[data-path="${path}"]`)
  await page.waitForFunction((path) => window.openCodeBot.openFile?.path === path, path, { timeout: 10000 })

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
  check(loaded, `${path}: the simulator loads ${board} (simulator ${state.sim}, program ${state.ws})`)
  check(state.picked === board, `${path}: ${board} is the board picked (${state.picked})`)

  // The switch never touches the student's program: the file and what is on show are the same as before.
  const kept = await page.evaluate(async (path) => ({ stored: await window.openCodeBot.stores.browser.read(path), shown: window.openCodeBot._currentPython() }), path)
  const lines = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean)
  // (The blocks write their own imports, so an import line is the file's alone.)
  const missing = lines(text).filter((l) => !lines(kept.stored).includes(l) || (!/^(from|import) /.test(l) && !lines(kept.shown).includes(l)))
  check(missing.length === 0, `${path}: the file keeps its program ${missing.join(' | ')}`)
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
  check(ended && /Program finished/.test(status), `${path}: Run runs it to its end (${status.trim()})`)
}

// A file with no blocks (its imports alone), opened in blocks on another board:
// the simulator follows, and nothing is put on the canvas or written to the file.
{
  const path = 'codex_imports.py'
  const text = 'from codex import *\n'
  await page.evaluate(async ([path, text]) => window.openCodeBot.stores.browser.write(path, text), [path, text])
  await page.evaluate(async () => { // (from blocks: the program before it may have stayed Python)
    await window.openCodeBot.stores.browser.write('none.py', '')
    await window.openCodeBot._openRef({ store: 'browser', path: 'none.py' }, { view: 'blocks' })
  })
  check((await page.evaluate(() => window.openCodeBot.view)) !== 'python', `${path}: opened in blocks`)
  if ((await page.getAttribute('#btn-files', 'aria-expanded')) !== 'true') await page.click('#btn-files')
  await page.evaluate(() => window.openCodeBot._renderFiles())
  await page.click(`.files-item[data-path="${path}"]`)
  await page.waitForFunction((path) => window.openCodeBot.openFile?.path === path, path, { timeout: 10000 })
  const loaded = await page
    .waitForFunction(() => window.openCodeBot.device.simulating && window.openCodeBot.device.state === 'ready' && window.openCodeBot.device.targetId === 'codex', null, { timeout: 30000 })
    .then(() => true, () => false)
  check(loaded, `${path}: the simulator loads codex`)
  // Past the save that follows an edit (750 ms), so a starter put on the canvas would have been written.
  await page.waitForTimeout(2500)
  const after = await page.evaluate(async (path) => ({ stored: await window.openCodeBot.stores.browser.read(path), blocks: window.openCodeBot.workspace.workspace.getAllBlocks(false).length }), path)
  check(after.stored === text, `${path}: the file is as it was (${JSON.stringify(after.stored)})`)
  check(after.blocks === 0, `${path}: no blocks put on the canvas (${after.blocks})`)
}

await browser.close()
server?.kill()

if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('\nAll good.')
