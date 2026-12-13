/**
 * Library files: a Python file whose first line is `# library` is copied to
 * the board under its own name, not run. "New library file" (in the Files
 * panel's On the board section) makes one beside the open file and opens it
 * in Python; over it a note says what it is and how to make it a program
 * again; the Run button reads "Copy to the simulator", with no ▶ and no Step;
 * the switch to blocks is off. Copy puts it, and what it imports from its
 * folder, on the drive, and a program in another folder can import it.
 * Copy refuses a name a program could not import, a board's own name, a
 * name on the board in other capitals, a board running a program, and a
 * MicroPython board (loopback). On a CodeBot (loopback) it writes the file
 * under its own name, never main.py, and runs nothing. Opened from blocks,
 * a library is Python, and the next file opens as blocks again. Without
 * the line, the file is a program again. Run after `npm run build`.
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
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await context.addInitScript(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))
let page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))

const names = () => page.$$eval('.files-board [data-name]', (els) => els.map((e) => e.dataset.name))
const toasts = () => page.$$eval('.toast', (ts) => ts.map((t) => t.innerText))
const clearToasts = () => page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()))
const runText = () => page.evaluate(() => document.querySelector('#btn-run .btn-text').textContent)
const open = (path) => page.evaluate((path) => window.openCodeBot._openRef({ store: 'browser', path }), path)

console.log('In the simulator')
await page.goto(`${BASE}?device=sim&board=codex`, { waitUntil: 'networkidle' })
await page.waitForFunction(() => window.openCodeBot?.device.simulating && window.openCodeBot.device.state === 'ready', null, { timeout: 30000 })
await page.evaluate(async () => {
  const app = window.openCodeBot
  await app.stores.browser.write('proj/main.py', 'from codex import *\nprint("main")\n')
  await app.stores.browser.write('proj/shout.py', 'def loud(s):\n    return s.upper()\n')
  await app._openRef({ store: 'browser', path: 'proj/main.py' })
  window.__out = ''
  app.device.addEventListener('data', (e) => (window.__out += new TextDecoder().decode(e.detail)))
})
check((await runText()) === 'Run', 'a program has the Run button')

// New library file, from the On the board section.
await page.click('#btn-files')
await page.click('.files-board-toggle')
await page.waitForSelector('.files-board [data-act="new-library"]')
await page.click('.files-board [data-act="new-library"]')
await page.waitForFunction(() => window.openCodeBot.openFile?.path === 'proj/my_library.py', null, { timeout: 5000 }).catch(() => {})
check((await page.evaluate(() => window.openCodeBot.openFile?.path)) === 'proj/my_library.py', 'New library file makes my_library.py beside the open file, and opens it')
const made = await page.evaluate(() => window.openCodeBot.stores.browser.read('proj/my_library.py'))
check(made.startsWith('# library\n') && /import my_library/.test(made) && /def hello/.test(made), 'it starts with the library line, says what it is for, and has a function')
check(await page.evaluate(() => window.openCodeBot.workspace.mode === 'text'), 'it opens in Python')
check(await page.isVisible('#library-note') && /your own functions for any program on the simulator/.test(await page.textContent('#library-note')) && /import my_library/.test(await page.textContent('#library-note')) && /Delete the first line/.test(await page.textContent('#library-note')), `a note over it says what a library is, how to use it, and how to make it a program again (${await page.textContent('#library-note')})`)
check((await runText()) === 'Copy to the simulator', `the Run button reads Copy to the simulator (${await runText()})`)
check(await page.evaluate(() => document.querySelector('#btn-run .btn-emoji').hidden), 'with no ▶')
check(/copied to the simulator, not run/.test(await page.getAttribute('#btn-run', 'title')), 'its tooltip says the file is copied, not run, and how to run it')
check(await page.evaluate(() => document.getElementById('btn-step').hidden), 'no Step: nothing runs')
check(await page.evaluate(() => document.getElementById('btn-view').disabled) && /stays in Python/.test(await page.getAttribute('#btn-view', 'title')), 'the switch to blocks is off, saying why')
await page.evaluate(() => window.openCodeBot._toggleView())
await page.waitForTimeout(500)
check(await page.evaluate(() => window.openCodeBot.workspace.mode === 'text'), 'and switching by other means (a mission step) leaves it in Python')

// Copy: the library and what it imports go on the drive; nothing runs.
await page.evaluate(() => {
  const app = window.openCodeBot
  // A line that prints when the file runs: Copy must not run it.
  app.pythonEditor.value = '# library\nfrom shout import loud\nprint("RAN AS A PROGRAM")\n\ndef hello():\n    print(loud("hello from my library"))\n'
})
await page.evaluate(() => (window.__out = ''))
await page.click('#btn-run')
await page.waitForFunction(() => document.getElementById('status-msg').textContent.includes('import my_library'), null, { timeout: 10000 }).catch(() => {})
check(/my_library\.py is on the simulator\. Use it in a program with: import my_library/.test(await page.textContent('#status-msg')), `the status line says it is on the board and how to use it (${await page.textContent('#status-msg')})`)
await page.waitForTimeout(1500)
check(!/RAN AS A PROGRAM/.test(await page.evaluate(() => window.__out)), 'nothing ran')
await page.waitForFunction(() => [...document.querySelectorAll('.files-board [data-name]')].some((e) => e.dataset.name === 'my_library.py'), null, { timeout: 10000 }).catch(() => {})
const listed = await names()
check(listed.includes('my_library.py') && listed.includes('shout.py'), `the drive has the library and the file it imports (${listed})`)

// A program in another folder imports it from the board.
await page.evaluate(async () => {
  const app = window.openCodeBot
  await app.stores.browser.write('elsewhere/use.py', 'from codex import *\nimport my_library\nmy_library.hello()\nprint("done")\n')
  await app._openRef({ store: 'browser', path: 'elsewhere/use.py' })
  if (app.workspace.mode !== 'text') app._toText()
})
check((await runText()) === 'Run', 'a program open again: the Run button is Run')
check(await page.evaluate(() => document.getElementById('library-note').hidden), 'and the note is gone')
await page.evaluate(() => (window.__out = ''))
await page.evaluate(() => window.openCodeBot._run())
const ran = await page.waitForFunction(() => /done/.test(window.__out), null, { timeout: 20000 }).then(() => true, () => false)
check(ran && /HELLO FROM MY LIBRARY/.test(await page.evaluate(() => window.__out)), 'a program in another folder imports the library from the board')

// While a program runs, Copy (Ctrl+Enter reaches it with the button hidden) does nothing but say so.
await page.evaluate(async () => {
  const app = window.openCodeBot
  app.pythonEditor.value = 'from codex import *\nimport time\nwhile True:\n    time.sleep(0.1)\n'
  await app._run()
})
await page.waitForFunction(() => window.openCodeBot.device.state === 'running')
await open('proj/my_library.py')
await clearToasts()
await page.evaluate(() => window.openCodeBot._run())
await page.waitForTimeout(800)
check((await toasts()).some((t) => /was not copied/.test(t) && /Stop the program first/.test(t)), 'Copy while a program runs is refused, saying to stop it first')
check(await page.evaluate(() => window.openCodeBot.device.state === 'running'), 'and the program runs on')
await page.evaluate(() => window.openCodeBot.device.stop())
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready')

// Opened while in blocks, a library opens in Python.
await page.evaluate(async () => {
  const app = window.openCodeBot
  await app.stores.browser.write('blocky.py', 'from codex import *\nprint("blocks")\n')
  await app._openRef({ store: 'browser', path: 'blocky.py' })
  if (app.workspace.mode === 'text') app._toggleView()
})
await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'blocks', null, { timeout: 10000 }).catch(() => {})
await open('proj/my_library.py')
check(await page.evaluate(() => window.openCodeBot.workspace.mode === 'text' && window.openCodeBot.workspace.pythonText.startsWith('# library')), 'opened from blocks, a library opens in Python, its line kept')
await open('blocky.py')
await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'blocks', null, { timeout: 10000 }).catch(() => {})
check(await page.evaluate(() => window.openCodeBot.workspace.mode === 'blocks'), 'and the next program opens as blocks again')

// Names Copy refuses.
await clearToasts()
await page.evaluate(async () => {
  const app = window.openCodeBot
  await app.stores.browser.write('proj/my-lib.py', '# library\nX = 1\n')
  await app._openRef({ store: 'browser', path: 'proj/my-lib.py' })
})
await page.click('#btn-run')
await page.waitForTimeout(800)
check((await toasts()).some((t) => /my-lib\.py was not copied/.test(t) && /letters, numbers and _/.test(t)), 'a name a program could not import is refused, saying why')
await clearToasts()
await page.evaluate(async () => {
  const app = window.openCodeBot
  await app.stores.browser.write('proj/codex.py', '# library\nX = 1\n')
  await app._openRef({ store: 'browser', path: 'proj/codex.py' })
})
await page.click('#btn-run')
await page.waitForTimeout(800)
check((await toasts()).some((t) => /codex\.py was not copied/.test(t) && /needs for itself/.test(t)), "the board's own names are refused")
await clearToasts()
await page.evaluate(async () => {
  const app = window.openCodeBot
  await app.stores.browser.write('other/My_Library.py', '# library\nX = 2\n')
  await app._openRef({ store: 'browser', path: 'other/My_Library.py' })
})
await page.click('#btn-run')
await page.waitForTimeout(800)
check((await toasts()).some((t) => /already has a file named my_library\.py/.test(t)), 'a name on the board in other capitals is refused, naming the file there')

// Without the line, a program again.
await page.evaluate(() => {
  window.openCodeBot.pythonEditor.value = 'X = 2\nprint("a program")\n'
})
await page.waitForFunction(() => document.querySelector('#btn-run .btn-text').textContent === 'Run', null, { timeout: 3000 }).catch(() => {})
check((await runText()) === 'Run' && !(await page.evaluate(() => document.getElementById('btn-view').disabled)), 'the first line deleted: Run is Run, and the switch to blocks is on')

console.log('On a CodeBot (loopback)')
await page.close()
page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.goto(`${BASE}?device=loopback&board=codebot`, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.click('#btn-conn')
await page.click('#btn-connect')
await page.waitForFunction(() => window.openCodeBot.device.isConnected)
await page.evaluate(async () => {
  const app = window.openCodeBot
  await app.stores.browser.write('proj/my_library.py', '# library\nprint("RAN")\n')
  await app._openRef({ store: 'browser', path: 'proj/my_library.py' })
  if (app.workspace.mode !== 'text') app._toText()
})
check((await runText()) === 'Copy to CodeBot', `the button reads Copy to CodeBot (${await runText()})`)
await page.click('#btn-run')
await page.waitForFunction(() => 'my_library.py' in window.openCodeBot.device.board.files, null, { timeout: 5000 }).catch(() => {})
const board = await page.evaluate(() => ({ files: Object.keys(window.openCodeBot.device.board.files), runs: window.openCodeBot.device.board.runs.length }))
check(board.files.includes('my_library.py') && !board.files.includes('main.py') && board.runs === 0, `the board gets my_library.py, not main.py, and runs nothing (${JSON.stringify(board)})`)

console.log('On a MicroPython board (loopback)')
await page.close()
page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.goto(`${BASE}?device=loopback&board=generic`, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.click('#btn-conn')
await page.click('#btn-connect')
await page.waitForFunction(() => window.openCodeBot.device.isConnected)
await page.evaluate(async () => {
  const app = window.openCodeBot
  await app.stores.browser.write('proj/my_library.py', '# library\nX = 1\n')
  await app._openRef({ store: 'browser', path: 'proj/my_library.py' })
  if (app.workspace.mode !== 'text') app._toText()
})
await page.click('#btn-run')
await page.waitForTimeout(800)
check((await toasts()).some((t) => /was not copied/.test(t) && /keeps its own files/.test(t)), 'a MicroPython board keeps its own files: Copy refuses, saying so')
check(!(await page.evaluate(() => 'my_library.py' in window.openCodeBot.device.board.files)), 'and nothing is written')
await page.click('#btn-files')
await page.click('.files-board-toggle')
await page.waitForTimeout(500)
check(!(await page.$('.files-board [data-act="new-library"]')), 'nor is New library file offered there')

await browser.close()
server?.kill()
if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('\nAll good.')
