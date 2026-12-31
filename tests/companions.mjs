/**
 * The .py files beside a program that it imports (and those they import) go
 * on the board before it runs, so it can import them: the loopback board
 * shows what was written, and the simulator that `import safety` then works.
 * Connecting copies nothing, and a file it does not import is neither copied
 * nor named. Never a name the board needs itself
 * (main.py, boot.py, a library module), never a file from another folder,
 * and a file already there as it is is not written again.
 * Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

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
// One context: the simulator's tab below sees the same files in this browser.
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await context.addInitScript(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))

const MAIN = 'from codex import *\nimport safety\nsafety.hello()\n'
// safety.py imports util.py: it comes along too.
const SAFETY = 'from util import WHO\ndef hello():\n    print("hello from " + WHO)\n'
const UTIL = 'WHO = "safety"\n'
// On the board, the program also imports every name it may not have, to see each refused by name.
const BOARD_MAIN = `${MAIN}import colors, boot, Code, COLORS, Main\nimport widgets, motion_commander as mc\nfrom codex_drivers import x\nimport random, helper\n`

/** A folder of files in this browser, its main.py open in Python. */
async function project(files) {
  await page.evaluate(async (files) => {
    const app = window.openCodeBot
    for (const [path, text] of Object.entries(files)) await app.stores.browser.write(path, text)
    await app._openRef({ store: 'browser', path: 'proj/main.py' })
    if (app.workspace.mode !== 'text') app._toText()
  }, files)
  await page.waitForFunction(() => window.openCodeBot.openFile?.path === 'proj/main.py')
}

// Run, as the button does (the loopback's program never ends, so Stop stands in its place).
const run = () => page.evaluate(() => window.openCodeBot._run())
const toasts = () => page.$$eval('.toast', (ts) => ts.map((t) => t.innerText))
const clearToasts = () => page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()))

console.log('On a board (loopback)')
await page.goto(`${BASE}?device=loopback&board=codex`, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.click('#btn-conn')
await page.click('#btn-connect')
await page.waitForFunction(() => window.openCodeBot.device.isConnected)
await page.waitForTimeout(500)
check(await page.evaluate(() => Object.keys(window.openCodeBot.device.board.files || {}).length === 0), 'connecting copies nothing to the board')
// Every file the board is sent, in order.
await page.evaluate(() => {
  const board = window.openCodeBot.device.board
  window.__written = []
  const write = board.writeFile.bind(board)
  board.writeFile = (name, text) => (window.__written.push(name), write(name, text))
})
await project({
  'proj/main.py': BOARD_MAIN,
  'proj/safety.py': SAFETY,
  'proj/util.py': UTIL,
  // Files it does not import (an example opened beside it, a module of the student's): left alone, unmentioned.
  'proj/fly-a-square.py': 'print("an example")\n',
  'proj/unused.py': 'x = 3\n',
  'proj/colors.py': 'RED = 1\n',
  'proj/boot.py': 'print("boot")\n',
  // The drive is FAT: these would be code.py, colors.py, main.py there.
  'proj/Code.py': 'print("would take over the board")\n',
  'proj/COLORS.PY': 'RED = 1\n',
  'proj/Main.py': 'x = 1\n',
  // Modules the boards ship that the simulator does not carry, and a package.
  'proj/widgets.py': 'x = 1\n',
  'proj/motion_commander.py': 'x = 1\n',
  'proj/codex_drivers.py': 'x = 1\n',
  'proj/random.py': 'x = 1\n',
  // Two files the drive would hold as one.
  'proj/helper.py': 'x = 1\n',
  'proj/Helper.py': 'x = 2\n',
  'proj/notes.txt': 'not Python\n',
  'proj/sub/deep.py': 'x = 1\n',
  'other.py': 'y = 2\n',
})
await run()
await page.waitForFunction(() => window.__written.includes('main.py'))
const first = await page.evaluate(() => [...window.__written])
check(first.includes('safety.py') && first.indexOf('safety.py') < first.indexOf('main.py'), `the .py file the program imports goes on the board before it runs (${first.join(', ')})`)
check(first.includes('util.py') && first.indexOf('util.py') < first.indexOf('main.py'), 'and the one that file imports')
check(!first.some((n) => /fly-a-square|unused/.test(n)), `a file the program does not import is not copied (${first.join(', ')})`)
check(!(await toasts()).some((t) => /fly-a-square|unused/.test(t)), 'nor named')
check(!first.includes('colors.py') && !first.includes('boot.py'), 'never a name the board needs itself (a library module, boot.py)')
check(!first.some((n) => /^(code|colors|main|widgets|motion_commander|codex_drivers|random|helper)\.py$/i.test(n) && n !== 'main.py'), `in any case, nor a module the board ships, nor two names the drive holds as one (${first.join(', ')})`)
check(!first.some((n) => /notes|deep|other/.test(n)), 'only .py files, only from its own folder')
check((await page.evaluate(() => window.openCodeBot.device.board.files['safety.py'])) === SAFETY, 'as it is in the folder')
const said = await toasts()
check(said.some((t) => /colors\.py/.test(t) && /boot\.py/.test(t)), 'and it says which files it would not copy, by name')
check(said.some((t) => /COLORS\.PY/.test(t) && /Code\.py/.test(t) && /Helper\.py/.test(t)), 'those too, none left out unsaid')
// The terminal draws what it is told a moment later (xterm writes asynchronously): wait for it.
const told = await page.waitForFunction(() => document.getElementById('terminal-host').textContent.includes('safety.py'), null, { timeout: 10000 }).then(() => true, () => false)
check(told, 'and which it copied')

await clearToasts()
await page.evaluate(() => (window.__written.length = 0))
await run()
await page.waitForFunction(() => window.__written.includes('main.py'))
check(!(await page.evaluate(() => window.__written.includes('safety.py'))), 'run again, an unchanged file is not written again')

await page.evaluate((t) => window.openCodeBot.stores.browser.write('proj/safety.py', t), SAFETY.replace('hello from', 'hi from'))
await page.evaluate(() => (window.__written.length = 0))
await run()
await page.waitForFunction(() => window.__written.includes('main.py'))
check(await page.evaluate(() => window.__written.includes('safety.py')), 'changed, it is written again')

// A folder that cannot be read: the program runs, and the student is told.
await clearToasts()
await page.evaluate(() => {
  const store = window.openCodeBot.stores.browser
  store.__list = store.list
  store.list = async () => { throw new Error('no permission') }
})
await page.evaluate(() => (window.__written.length = 0))
await run()
await page.waitForFunction(() => window.__written.includes('main.py'))
check((await toasts()).some((t) => /not copied/i.test(t)), 'a folder it cannot read: the program runs, and it says the other files were not copied')
await page.evaluate(() => {
  const store = window.openCodeBot.stores.browser
  store.list = store.__list
})

console.log('In the simulator')
// A page opened in the simulator, in this browser: the same files.
await page.close()
const sim = await context.newPage()
sim.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await sim.goto(`${BASE}?device=sim&board=codex`, { waitUntil: 'networkidle' })
await sim.waitForFunction(() => window.openCodeBot?.device.simulating && window.openCodeBot.device.state === 'ready', null, { timeout: 30000 })
await sim.evaluate(async (main) => {
  const app = window.openCodeBot
  // Only what the simulator can run: the board's program also imported names it does not have.
  // (This page opened proj/main.py as the last file open: away from it, then back.)
  await app._openRef({ store: 'browser', path: 'other.py' })
  await app.stores.browser.write('proj/main.py', main)
  await app._openRef({ store: 'browser', path: 'proj/main.py' })
  if (app.workspace.mode !== 'text') app._toText()
  window.__out = ''
  app.device.addEventListener('data', (e) => (window.__out += new TextDecoder().decode(e.detail)))
}, MAIN)
await sim.evaluate(() => window.openCodeBot._run())
const heard = await sim.waitForFunction(() => /hi from safety/.test(window.__out), null, { timeout: 20000 }).then(() => true, () => false)
check(heard, `import safety finds the folder's safety.py on the simulator's drive (${JSON.stringify((await sim.evaluate(() => window.__out)).slice(-200))})`)

// Typed at the prompt, then run with safety.py changed: the app's line saying it was copied
// comes before the program's output, though the prompt's line was still open. An app line
// waits a long while here for an open line to end, so only drawing it at once puts it first.
await sim.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 20000 })
await sim.evaluate(() => { window.openCodeBot.terminal.lines.wait = 60000; window.__out = ''; window.openCodeBot.device.sendRaw('1+1\r') })
await sim.waitForFunction(() => /\b2\b/.test(window.__out), null, { timeout: 10000 })
await sim.evaluate((t) => window.openCodeBot.stores.browser.write('proj/safety.py', t), SAFETY.replace('hello from', 'hey from'))
await sim.evaluate(() => { window.__out = ''; return window.openCodeBot._run() })
await sim.waitForFunction(() => /hey from safety/.test(window.__out), null, { timeout: 20000 })
const screen = await sim.evaluate(() => window.openCodeBot.terminal.text())
const copiedAt = screen.lastIndexOf('safety.py')
check(copiedAt >= 0 && copiedAt < screen.lastIndexOf('hey from safety'), `after typing at the prompt, the line that safety.py was copied comes before the program's output (${JSON.stringify(screen.slice(-300))})`)
// Run from the keyboard while the simulator is still starting, before it can take a program or the file one imports.
await sim.close()
const late = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
await late.addInitScript(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))
let slow = false
await late.route(/sim-assets|\.wasm/, async (r) => {
  if (slow) await new Promise((done) => setTimeout(done, 1500))
  await r.continue().catch(() => {})
})
const again = await late.newPage()
again.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
const up = () => again.waitForFunction(() => window.openCodeBot?.device.simulating && window.openCodeBot.device.state === 'ready', null, { timeout: 60000 })
await again.goto(`${BASE}?device=sim&board=codex`, { waitUntil: 'load' })
await up()
await again.evaluate(() => window.openCodeBot.stores.browser.write('other.py', 'y = 2\n'))
for (const [what, main] of [['that imports a file', 'import safety\nsafety.hello()\n'], ['that imports none', 'print("hi" + " again")\n']]) {
  slow = false
  await again.evaluate(async ([main, safety]) => {
    const app = window.openCodeBot
    await app._openRef({ store: 'browser', path: 'other.py' })
    await app.stores.browser.write('proj/safety.py', safety)
    await app.stores.browser.write('proj/main.py', main)
    await app._openRef({ store: 'browser', path: 'proj/main.py' })
    if (app.workspace.mode !== 'text') app._toText()
  }, [main, 'def hello():\n    print("hi again")\n'])
  await again.waitForTimeout(1000)
  slow = true
  await again.reload({ waitUntil: 'load' })
  await again.waitForFunction(() => window.openCodeBot?.device.sim.worker && window.openCodeBot.openFile, null, { timeout: 60000, polling: 20 })
  const pressedAt = await again.evaluate(() => {
    window.__out = ''
    window.openCodeBot.device.addEventListener('data', (e) => (window.__out += new TextDecoder().decode(e.detail)))
    return window.openCodeBot.device.state
  })
  await again.keyboard.press('Control+Enter')
  await again.waitForTimeout(300)
  await again.keyboard.press('Control+Enter')
  await up()
  const times = async (n) => {
    await again.waitForFunction((n) => (window.__out.match(/hi again/g) ?? []).length >= n, n, { timeout: 15000 }).catch(() => {})
    await again.waitForTimeout(1500)
    return again.evaluate(() => (window.__out.match(/hi again/g) ?? []).length)
  }
  const once = await times(1)
  await again.click('#btn-run', { timeout: 10000 })
  const twice = await times(2)
  check(pressedAt === 'connecting' && once === 1 && twice === 2, `Run pressed twice while the simulator starts (${pressedAt}), a program ${what}: it runs once the simulator is up, one time (${once}), and Run works after (${twice})`)
}
await again.evaluate(async () => {
  const app = window.openCodeBot
  await app.stores.browser.write('proj/main.py', 'import safety\n')
  await app._openRef({ store: 'browser', path: 'other.py' })
  await app._openRef({ store: 'browser', path: 'proj/main.py' })
})
// A file being saved as the simulator closes: the save ends, not saved, and Run is there for the next one.
const ended = await again.evaluate(async () => {
  const app = window.openCodeBot
  await app._stop()
  const sim = app.device.sim
  app.copiedFiles.forget(`${app.device.kind}:${app.device.targetId}`)
  sim.worker.postMessage = () => {} // it takes the file and never answers
  const run = app._run()
  while (!sim._saved?.size) await new Promise((r) => setTimeout(r, 10))
  await sim.disconnect()
  return Promise.race([run.then(() => (app._readying ? 'still getting ready' : 'ended')), new Promise((r) => setTimeout(r, 5000, 'never ended'))])
})
check(ended === 'ended', `the simulator closed while a file is copied to it: the Run ends (${ended})`)
// The board's model never loads: a program runs all the same, asked for before the simulator could take it.
slow = false
await again.evaluate(async () => {
  const app = window.openCodeBot
  await app.stores.browser.write('hi.py', 'print("no" + " picture")\n')
  await app._openRef({ store: 'browser', path: 'hi.py' })
})
await late.route(/sim-assets\/models\//, () => {})
// Its worker's own file is held too, so that it is still starting when Run is pressed.
let letWorker
const workerHeld = new Promise((r) => (letWorker = r))
await late.route(/assets\/worker-[^/]*\.js/, (r) => workerHeld.then(() => r.continue()).catch(() => {}))
await again.reload({ waitUntil: 'load' })
await again.waitForFunction(() => window.openCodeBot?.device.sim.worker && window.openCodeBot.openFile?.path === 'hi.py', null, { timeout: 60000, polling: 20 })
await again.evaluate(() => {
  window.__out = ''
  window.openCodeBot.device.addEventListener('data', (e) => (window.__out += new TextDecoder().decode(e.detail)))
})
await again.keyboard.press('Control+Enter')
const at = await again.evaluate(() => ({ state: window.openCodeBot.device.state, up: !!window.openCodeBot.device.sim.vm }))
letWorker()
const blind = await again.waitForFunction(() => /no picture/.test(window.__out), null, { timeout: 15000 }).then(() => true, () => false)
check(at.state === 'connecting' && !at.up && blind, `the board's model never loading, Run from the keyboard while the simulator starts (${at.state}, its worker ${at.up ? 'up' : 'not up yet'}) runs the program (${blind})`)

await browser.close()
server?.kill()
if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('\nAll good.')
