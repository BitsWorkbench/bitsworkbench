/**
 * The board's files in the Files panel ("On the board"), in the simulator
 * and on a MicroPython board (loopback): the section lists main.py and the
 * student's own files, what a program writes stays on the simulated drive
 * and what it removes goes; a file is copied off under a name a program can
 * still import, and opened; a rename refuses a name a program cannot import,
 * the board's own names and a name already there in other capitals; a
 * delete asks first, and Run then copies the file the program imports
 * again; nothing can be read while a program runs; and a MicroPython
 * board's files can only be copied.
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

const HELPERS = 'def hi():\n    print("hi from helpers")\n'
const MAIN = 'from codex import *\nimport helpers\nhelpers.hi()\nf = open("log.txt", "w")\nf.write("ran\\n")\nf.close()\nprint("done")\n'

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await context.addInitScript(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))
let page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))

const names = () => page.$$eval('.files-board [data-name]', (els) => els.map((e) => e.dataset.name))
const shown = (list) => page.waitForFunction((list) => {
  const now = [...document.querySelectorAll('.files-board [data-name]')].map((e) => e.dataset.name)
  return JSON.stringify(now) === JSON.stringify(list)
}, list, { timeout: 15000 }).then(() => true, () => false)
const toasts = () => page.$$eval('.toast', (ts) => ts.map((t) => t.innerText))
const clearToasts = () => page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()))
const rowAct = (name, act) => page.evaluate(([name, act]) => {
  const row = [...document.querySelectorAll('.files-board [data-name]')].find((e) => e.dataset.name === name).closest('.files-row')
  ;(act === 'item' ? row.querySelector('.files-item') : row.querySelector(`[data-act="${act}"]`)).click()
}, [name, act])
const ended = () => page.waitForFunction(() => /done/.test(window.__out) && window.openCodeBot.device.state === 'ready', null, { timeout: 20000 })
const runNow = async () => {
  await page.evaluate(() => (window.__out = ''))
  await page.evaluate(() => window.openCodeBot._run())
}

console.log('In the simulator')
await page.goto(`${BASE}?device=sim&board=codex`, { waitUntil: 'networkidle' })
await page.waitForFunction(() => window.openCodeBot?.device.simulating && window.openCodeBot.device.state === 'ready', null, { timeout: 30000 })
await page.evaluate(async ([main, helpers]) => {
  const app = window.openCodeBot
  await app.stores.browser.write('proj/main.py', main)
  await app.stores.browser.write('proj/helpers.py', helpers)
  await app._openRef({ store: 'browser', path: 'proj/main.py' })
  if (app.workspace.mode !== 'text') app._toText()
  window.__out = ''
  app.device.addEventListener('data', (e) => (window.__out += new TextDecoder().decode(e.detail)))
}, [MAIN, HELPERS])
await page.waitForFunction(() => window.openCodeBot.openFile?.path === 'proj/main.py')

await page.click('#btn-files')
// The panel draws its sections a moment after it opens.
check(await page.waitForSelector('.files-board-toggle', { state: 'visible', timeout: 10000 }).then(() => true, () => false), 'the Files panel has an On the board section while the simulator is on')
check((await page.textContent('.files-board-toggle')).includes('On the board: simulated CodeX'), 'named for the simulated board')
check(await page.evaluate(() => document.querySelector('.files-board-body').hidden), 'folded until the student opens it')
await page.click('.files-board-toggle')
check(await shown([]), 'unfolded before any run: nothing on the drive yet')
check(await page.isVisible('text=These files last until you close the simulator'), 'it says the simulated files last until the simulator closes')

await runNow()
await ended()
check(/hi from helpers/.test(await page.evaluate(() => window.__out)), 'Run copies helpers.py, which the program imports')
check(await shown(['main.py', 'helpers.py', 'log.txt']), `after the run: main.py, the copied helpers.py and the log.txt the program wrote (${await names()})`)
check((await page.textContent('.files-board')).includes('main.py: the program Run puts here'), 'main.py is named as the program Run puts there')
check(!(await page.$('.files-board li:first-child [data-act="delete"]')) && !(await page.$('.files-board li:first-child [data-act="rename"]')), 'main.py cannot be renamed or deleted')

// Rename: the names refused, then one taken.
await rowAct('log.txt', 'rename')
const renameTo = async (name) => {
  await page.fill('.files-board .files-name', name)
  await page.press('.files-board .files-name', 'Enter')
  await page.waitForTimeout(300)
  return page.evaluate(() => document.querySelector('.files-board .files-error')?.textContent ?? '')
}
check(/already has a file named helpers\.py/.test(await renameTo('Helpers.py')), 'a name already on the board in other capitals is refused, naming the file there')
check(/letters, numbers and _/.test(await renameTo('my-helpers.py')), 'a Python name a program could not import is refused, saying why')
check(/needs for itself/.test(await renameTo('boot.py')), "the board's own names are refused")
await renameTo('runs.txt')
check(await shown(['main.py', 'helpers.py', 'runs.txt']), `a good name renames it on the drive (${await names()})`)

// A program that removes a file: it goes from the drive.
await page.evaluate(() => {
  const app = window.openCodeBot
  app.pythonEditor.value = 'from codex import *\nimport os\nos.remove("runs.txt")\nprint("done")\n'
})
await runNow()
await ended()
check(await shown(['main.py', 'helpers.py']), `a file the program removed is gone from the drive (${await names()})`)

// Copy off the board: under a name a program can still import, into the open
// file's folder. The folder's own helpers.py and main.py are changed first:
// a copy the same as one already there is not made again (below).
await page.evaluate(async ([main, helpers]) => {
  const app = window.openCodeBot
  await app.stores.browser.write('proj/other.py', 'print("other")\n')
  await app._openRef({ store: 'browser', path: 'proj/other.py' })
  await app.stores.browser.write('proj/main.py', main + '# mine\n')
  await app.stores.browser.write('proj/helpers.py', helpers + '# mine\n')
}, [MAIN, HELPERS])
await page.waitForFunction(() => window.openCodeBot.openFile?.path === 'proj/other.py')
await clearToasts()
await rowAct('helpers.py', 'copy')
await page.waitForFunction(() => document.querySelector('.toast')?.innerText.includes('helpers_codex.py'), null, { timeout: 5000 }).catch(() => {})
const copied = await page.evaluate(() => window.openCodeBot.stores.browser.read('proj/helpers_codex.py').catch(() => null))
check(copied === HELPERS, 'Copy puts helpers.py in the open file\'s folder as helpers_codex.py, its name being taken there')
check((await toasts()).some((t) => /helpers_codex\.py/.test(t)), 'and says where the copy is')
await rowAct('main.py', 'item')
await page.waitForFunction(() => window.openCodeBot.openFile?.path === 'proj/main_codex.py', null, { timeout: 5000 }).catch(() => {})
check((await page.evaluate(() => window.openCodeBot.openFile?.path)) === 'proj/main_codex.py', 'opening main.py copies it beside the open file and opens the copy')

// Again (Kathy, Dec 15: six clicks made six copies, none opened): the copy
// made before, unchanged, is the one opened or kept; no other is made.
const proj = () => page.evaluate(async () => (await window.openCodeBot.stores.browser.list('proj')).map((e) => e.name).sort())
const projHas = async (name) => {
  for (let i = 0; i < 50; i++) {
    if ((await proj()).includes(name)) return true
    await page.waitForTimeout(100)
  }
  return false
}
await page.evaluate(() => window.openCodeBot._openRef({ store: 'browser', path: 'proj/other.py' }))
await page.waitForFunction(() => window.openCodeBot.openFile?.path === 'proj/other.py', null, { timeout: 5000 }).catch(() => {})
await rowAct('main.py', 'item')
await page.waitForFunction(() => window.openCodeBot.openFile?.path === 'proj/main_codex.py', null, { timeout: 5000 }).catch(() => {})
check((await page.evaluate(() => window.openCodeBot.openFile?.path)) === 'proj/main_codex.py', 'opening main.py again opens the copy made before')
await clearToasts()
await rowAct('helpers.py', 'copy')
await page.waitForFunction(() => document.querySelector('.toast')?.innerText.includes('here already'), null, { timeout: 5000 }).catch(() => {})
check((await toasts()).some((t) => /helpers_codex\.py is here already/.test(t)), 'copying helpers.py again says its copy is here already')
check(!(await proj()).some((n) => /_codex2/.test(n)), `and no second copy is made (${await proj()})`)

// A file that is not a program (a log the program wrote) is shown as it is.
await page.evaluate(async (main) => {
  const app = window.openCodeBot
  await app.stores.browser.write('proj/main.py', main)
  await app._openRef({ store: 'browser', path: 'proj/main.py' })
  app.pythonEditor.value = 'f = open("notes.txt", "w")\nf.write("ran 1\\nran 2\\n")\nf.close()\nprint("done")\n'
}, MAIN)
await runNow()
await ended()
check(await shown(['main.py', 'helpers.py', 'notes.txt']), `the program wrote notes.txt (${await names()})`)
const modal = () => page.evaluate(() => {
  const d = document.getElementById('modal')
  return d?.open ? { title: d.querySelector('h2')?.textContent, text: d.querySelector('.file-view')?.textContent ?? '', ok: d.querySelector('button[value="ok"]')?.textContent } : null
})
await rowAct('notes.txt', 'item')
await page.waitForFunction(() => document.getElementById('modal')?.open, null, { timeout: 5000 }).catch(() => {})
let shownFile = await modal()
check(shownFile?.title === 'notes.txt' && shownFile.text === 'ran 1\nran 2\n', `clicking notes.txt shows what is in it (${JSON.stringify(shownFile)})`)
check(!(await proj()).includes('notes.txt'), 'and copies nothing by itself')
check(/^Copy to /.test(shownFile?.ok || ''), `with a button to copy it (${shownFile?.ok})`)
await page.click('#modal button[value="ok"]')
check(await projHas('notes.txt'), `that button copies it (${await proj()})`)
await rowAct('notes.txt', 'item')
await page.waitForFunction(() => document.getElementById('modal')?.open, null, { timeout: 5000 }).catch(() => {})
await clearToasts()
await page.click('#modal button[value="ok"]')
await page.waitForFunction(() => document.querySelector('.toast')?.innerText.includes('here already'), null, { timeout: 5000 }).catch(() => {})
check(!(await proj()).some((n) => /^notes_/.test(n)), `copying it again makes no second copy (${await proj()})`)
// The copy, in this browser's files: shown too, not a dead row.
// (Not awaited: it resolves when the dialog closes.)
await page.evaluate(() => {
  window.openCodeBot._viewEntry({ store: 'browser', path: 'proj/notes.txt' })
})
await page.waitForFunction(() => document.getElementById('modal')?.open, null, { timeout: 5000 }).catch(() => {})
shownFile = await modal()
check(shownFile?.text === 'ran 1\nran 2\n' && shownFile.ok === 'Close', `the copy in this browser shows the same, with only Close (${JSON.stringify(shownFile)})`)
await page.click('#modal button[value="ok"]')
// Off the drive again, for what follows (from other.py: main.py keeps its program).
await page.evaluate(async () => {
  const app = window.openCodeBot
  await app._openRef({ store: 'browser', path: 'proj/other.py' })
  app.pythonEditor.value = 'import os\nos.remove("notes.txt")\nprint("done")\n'
})
await runNow()
await ended()
await shown(['main.py', 'helpers.py'])

// Delete: asked first; Run then copies helpers.py again.
await page.evaluate(async (main) => {
  const app = window.openCodeBot
  await app.stores.browser.write('proj/main.py', main)
  await app._openRef({ store: 'browser', path: 'proj/main.py' })
}, MAIN)
await rowAct('helpers.py', 'delete')
await page.waitForSelector('dialog[open]', { timeout: 3000 }).catch(() => {})
const asked = await page.evaluate(() => document.querySelector('dialog[open]')?.innerText ?? '')
check(/Delete helpers\.py from your CodeX\?/.test(asked) && /import helpers/.test(asked), `delete asks first, saying programs that import it will stop working (${JSON.stringify(asked.slice(0, 120))})`)
await page.evaluate(() => [...document.querySelectorAll('dialog[open] button')].find((b) => /^Delete$/.test(b.textContent.trim())).click())
check(await shown(['main.py']), `then it is gone from the drive (${await names()})`)
await runNow()
await ended()
check(/hi from helpers/.test(await page.evaluate(() => window.__out)), 'Run copies the deleted helpers.py again, so the program still runs')

// While a program runs, the board cannot be read.
await page.evaluate(() => {
  window.openCodeBot.pythonEditor.value = 'from codex import *\nimport time\nwhile True:\n    time.sleep(0.1)\n'
})
await runNow()
await page.waitForFunction(() => window.openCodeBot.device.state === 'running')
await page.waitForTimeout(300)
check(await page.isVisible('text=Stop the program to see the board\'s files.'), 'while a program runs, it says to stop it to see the files')
check(await page.evaluate(() => window.openCodeBot.device.listFiles().then((l) => l === null)), 'and the simulator lists nothing then')

// Run again while it runs, helpers.py changed: the new run has the new helpers.py.
await page.evaluate(async ([main, helpers]) => {
  const app = window.openCodeBot
  await app.stores.browser.write('proj/helpers.py', helpers.replace('hi from helpers', 'hi again'))
  app.pythonEditor.value = main
}, [MAIN, HELPERS])
await runNow()
await ended()
check(/hi again/.test(await page.evaluate(() => window.__out)), `Run while a program still runs: the new run imports the changed helpers.py, not the old (${JSON.stringify((await page.evaluate(() => window.__out)).slice(-120))})`)
await page.evaluate(() => window.openCodeBot.stores.browser.write('proj/helpers.py', 'def hi():\n    print("hi from helpers")\n'))

// A file past the drive's room is not kept; the rest stay.
await page.evaluate(() => {
  window.openCodeBot.pythonEditor.value = 'from codex import *\nf = open("huge.txt", "w")\nfor i in range(1200):\n    f.write("x" * 1000)\nf.close()\nprint("done")\n'
})
await runNow()
await ended()
check(await shown(['main.py', 'helpers.py', 'log.txt']), `a file that would fill the simulated drive is not kept, and the others stay (${await names()})`)

console.log('On a MicroPython board (loopback)')
await page.close()
page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.goto(`${BASE}?device=loopback&board=generic`, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.click('#btn-conn')
await page.click('#btn-connect')
await page.waitForFunction(() => window.openCodeBot.device.isConnected)
await page.evaluate(() => {
  const files = window.openCodeBot.device.board.files
  Object.assign(files, { 'main.py': 'print(1)\n', 'boot.py': 'x\n', 'boot_out.txt': 'x\n', '._mine.py': 'x\n', 'mine.py': 'y = 2\n' })
})
await page.click('#btn-files')
await page.click('.files-board-toggle')
check(await shown(['main.py', 'mine.py']), `only main.py and the student's own files show: no startup, system or hidden files (${await names()})`)
check(await page.isVisible("text=This board's files are its own"), "it says a MicroPython board's files are its own")
check(!(await page.$('.files-board [data-act="rename"], .files-board [data-act="delete"]')), 'none can be renamed or deleted there, only copied')
check(await page.evaluate(() => window.openCodeBot.device.deleteFile('mine.py').then((ok) => ok === false && 'mine.py' in window.openCodeBot.device.board.files)), 'and the board refuses a delete')

await browser.close()
server?.kill()
if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('\nAll good.')
