/**
 * The file browser: every program is a Python file, kept in this browser or
 * in a folder on the computer. Use a folder (copying the open program into
 * it), open its files, have work save itself, make files and folders, rename
 * and delete them, find it all again after a reload (and say loudly when the
 * folder must be allowed again). With no folder access (Firefox, Safari) the
 * browser's own files do it all. A file made in blocks opens as it was left,
 * and a file for another board switches to that board.
 *
 * The folder picker cannot be answered in a headless browser, so it hands
 * over a folder in the browser's own private file system, which is the same
 * kind of handle a picked folder is. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const URL_ = `${BASE}?device=loopback&board=codebot`

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}

let server = null
if (!(await reachable(BASE))) {
  // On the port OCB_URL names: other checkouts on this machine may be using 4173.
  server = spawn('npx', ['vite', 'preview', '--port', new URL(BASE).port || '4173', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable(BASE)); i++) await new Promise((r) => setTimeout(r, 250))
}

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
await context.addInitScript(() => {
  window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('class-folder', { create: true })
})
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))

/** A fresh start: no saved program, no browser files, and (for `page`) a folder with a program, a folder in it, a text file and a hidden file. */
async function fresh(p, folder) {
  await p.goto(URL_, { waitUntil: 'networkidle' })
  await p.evaluate(async (folder) => {
    localStorage.clear()
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.packs.v1', 'all') // every pack opens (src/learn/open-packs.js)
    localStorage.setItem('opencodebot.device.v1', 'codebot')
    await new Promise((r) => { const q = indexedDB.deleteDatabase('opencodebot-browser-files'); q.onsuccess = q.onerror = q.onblocked = r })
    await new Promise((r) => { const q = indexedDB.deleteDatabase('opencodebot-files'); q.onsuccess = q.onerror = q.onblocked = r })
    if (!folder) return
    const root = await navigator.storage.getDirectory()
    await root.removeEntry('class-folder', { recursive: true }).catch(() => {})
    const dir = await root.getDirectoryHandle('class-folder', { create: true })
    const put = async (d, name, text) => {
      const w = await (await d.getFileHandle(name, { create: true })).createWritable()
      await w.write(text)
      await w.close()
    }
    await put(dir, 'main.py', 'from botcore import *\nleds.user(0xFF)\n')
    await put(dir, 'my_program.py', 'print("theirs")\n')
    await put(dir, 'notes.txt', 'not Python')
    await put(dir, '.secret', 'hidden')
    await put(await dir.getDirectoryHandle('lib', { create: true }), 'helpers.py', 'def helper():\n    return 1\n')
  }, folder)
  await p.reload({ waitUntil: 'networkidle' })
  await p.waitForFunction(() => !!window.openCodeBot?.openFile)
}
await fresh(page, true)

const text = () => page.evaluate(() => window.openCodeBot.pythonEditor.value)
/** A file's text in the folder, once the app's file work in progress has settled (null if it is not there). */
const readFile = (path) =>
  page.evaluate(async (path) => {
    await window.openCodeBot?._fileQueue
    try {
      let d = await (await navigator.storage.getDirectory()).getDirectoryHandle('class-folder')
      const parts = path.split('/')
      const name = parts.pop()
      for (const p of parts) d = await d.getDirectoryHandle(p)
      return (await (await d.getFileHandle(name)).getFile()).text()
    } catch {
      return null
    }
  }, path)
const items = (store) => page.$$eval(`#files-panel .files-section[data-store="${store}"] .files-item`, (b) => b.map((x) => x.textContent.trim()))
const dirty = () => page.evaluate(() => !document.getElementById('file-dirty').hidden)
const fileName = () => page.textContent('#file-name')
/** Wait (up to 5 s) for something the app does without waiting: reading a folder, saving a file. */
const until = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 5000 }).catch(() => {})
const row = (store, path) => `#files-panel .files-row:has(.files-item[data-store="${store}"][data-path="${path}"])`
const nameIt = async (name) => {
  await page.fill('#files-name', name)
  await page.press('#files-name', 'Enter')
}

// ------------------------------------------------------------ the bar, before a folder
// main.py is the board's name for the program Run sends, never the student's file.
check((await fileName()) === 'my_program.py', 'the bar names the program\'s file, my_program.py, from the start')
await page.click('#btn-files')
await until(() => document.querySelector('#files-panel [data-act="attach"]'))
check(await page.isVisible('#files-panel [data-act="attach"]'), 'with no folder yet, the browser offers to use one')
check(JSON.stringify(await items('browser')) === JSON.stringify(['🐍 my_program.py']), `and lists this browser's files (${(await items('browser')).join(', ')})`)
check(await page.isVisible('.files-item.is-current:has-text("my_program.py")'), 'with the open file marked')

// ------------------------------------------------------------ a folder: copy the program in
await page.click('#files-panel [data-act="attach"]')
await until(() => document.getElementById('modal')?.open)
check(await page.evaluate(() => document.getElementById('modal')?.open), 'using a folder offers to copy the program into it')
await page.click('#modal button[value="ok"]')
await until(() => window.openCodeBot.openFile?.store === 'folder')
check((await fileName()) === 'my_program-2.py' && (await readFile('my_program-2.py')) !== null, 'copied in as my_program-2.py (my_program.py was taken), and that is the open file now')
check((await readFile('my_program.py')) === 'print("theirs")\n', 'the file that had the name is untouched')
await page.waitForSelector('#files-panel .files-section[data-store="folder"] .files-item')
check(JSON.stringify(await items('folder')) === JSON.stringify(['📁 lib', '🐍 main.py', '🐍 my_program-2.py', '🐍 my_program.py', '📄 notes.txt']), `the folder's files show, folders first, hidden files left out (${(await items('folder')).join(', ')})`)
await until(() => document.querySelector('#files-panel .files-section[data-store="browser"] .files-item'))
check((await items('browser')).includes('🐍 my_program.py'), 'and this browser\'s files stay listed below it')
await page.click('.files-item.is-other:has-text("notes.txt")')
await until(() => document.getElementById('modal')?.open)
check(
  await page.evaluate(() => document.querySelector('#modal h2')?.textContent === 'notes.txt' && !!document.querySelector('#modal .file-view') && window.openCodeBot.openFile?.path === 'my_program-2.py'),
  'a file that is not Python is shown as it is, not opened in the editor',
)
await page.click('#modal button[value="ok"]')
await page.click('.files-item:has-text("lib")')
await page.waitForSelector('.files-item:has-text("helpers.py")')
check(await page.isVisible('.files-item:has-text("helpers.py")'), 'a folder opens to show what is in it')

// ------------------------------------------------------------ open in Python, edit, saved by itself
await page.click('#btn-view')
await page.click(`${row('folder', 'main.py')} .files-item`)
await until(() => document.getElementById('file-name').textContent === 'main.py')
check((await text()) === 'from botcore import *\nleds.user(0xFF)\n', 'opening main.py in the Python view puts it in the editor')
check((await fileName()) === 'main.py' && !(await dirty()), 'the bar shows main.py, saved')
await page.click('#python-editor .cm-content')
await page.keyboard.press('Control+End')
await page.keyboard.type('print("changed")\n')
await until(() => !document.getElementById('file-dirty').hidden)
check(await dirty(), 'a change shows the dot while it waits')
await until(() => document.getElementById('file-dirty').hidden)
check((await readFile('main.py'))?.includes('print("changed")') && !(await dirty()), 'and saves itself into main.py, with nothing pressed')

// ------------------------------------------------------------ another file: nothing asks, nothing is lost
await page.keyboard.type('x = 1\n')
await page.click('.files-item:has-text("helpers.py")')
await until(() => document.getElementById('file-name').textContent === 'helpers.py')
check(!(await page.evaluate(() => document.getElementById('modal')?.open)), 'opening another file does not ask')
check((await readFile('main.py'))?.includes('x = 1'), 'the last change was saved first')
check((await text()).startsWith('def helper():'), 'lib/helpers.py opens')

// In blocks, a file opens as its blocks; untouched, its Python is kept as typed.
await page.click('#btn-view')
await until(() => window.openCodeBot.workspace.mode === 'blocks')
await page.click(`${row('folder', 'main.py')} .files-item`)
await until(() => document.getElementById('file-name').textContent === 'main.py')
const asBlocks = await page.evaluate(() => ({ mode: window.openCodeBot.workspace.mode, n: window.openCodeBot.workspace.workspace.getAllBlocks(false).length }))
check(asBlocks.mode === 'blocks' && asBlocks.n > 0, `in blocks, main.py opens as blocks (${asBlocks.n})`)
await page.waitForTimeout(1200)
check((await readFile('main.py')) === 'from botcore import *\nleds.user(0xFF)\nprint("changed")\nx = 1\n', 'only looked at, the file is not rewritten')

// ------------------------------------------------------------ new files and folders
await page.click('#files-panel .files-section[data-store="folder"] .files-head [data-act="new-file"]')
await nameIt('a/b')
check((await page.textContent('#files-panel .files-error')).length > 0, 'a name with a slash is refused')
await nameIt('main')
await until(() => document.querySelector('#files-panel .files-error').textContent.includes('main.py'))
check((await page.textContent('#files-panel .files-error')).includes('main.py'), 'a name already there is refused')
await nameIt('dance')
await until(() => document.getElementById('file-name').textContent === 'dance.py')
check((await readFile('dance.py')) === '' && (await fileName()) === 'dance.py', 'New file makes an empty dance.py, and opens it')
check(await page.evaluate(() => window.openCodeBot.workspace.hasNoBlocks), 'with nothing on the canvas')
await page.click('#files-panel .files-section[data-store="folder"] .files-head [data-act="new-dir"]')
await nameIt('songs')
await page.waitForSelector('.files-item:has-text("songs")')
check(await page.isVisible('.files-item[data-kind="dir"]:has-text("songs")'), 'New folder makes the folder songs')
await page.hover(row('folder', 'songs'))
await page.click(`${row('folder', 'songs')} [data-act="new-file"]`)
await nameIt('tune')
await until(() => document.getElementById('file-name').textContent === 'tune.py')
check((await readFile('songs/tune.py')) === '' && (await page.evaluate(() => window.openCodeBot.openFile.path)) === 'songs/tune.py', 'a new file in a folder goes in it')

// ------------------------------------------------------------ download, and open from the computer
await page.hover(row('folder', 'my_program.py'))
const [download] = await Promise.all([
  page.waitForEvent('download', { timeout: 5000 }).catch(() => null),
  page.click(`${row('folder', 'my_program.py')} [data-act="download"]`),
])
check(download?.suggestedFilename() === 'my_program.py', `a file's Download saves it to the computer under its name (${download?.suggestedFilename()})`)
check(await page.isVisible('#files-panel .files-section[data-store="browser"] .files-head [data-act="import"]'), 'and this browser\'s files offer to open one from the computer')

// ------------------------------------------------------------ rename and delete
await page.click(`${row('folder', 'dance.py')} .files-item`)
await until(() => document.getElementById('file-name').textContent === 'dance.py')
await page.click(`${row('folder', 'dance.py')} [data-act="rename"]`)
check((await page.inputValue('#files-name')) === 'dance.py', 'rename starts from the name')
await nameIt('jig')
await until(() => document.getElementById('file-name').textContent === 'jig.py')
check((await readFile('jig.py')) === '' && (await readFile('dance.py')) === null, 'renaming the open file renames it in the folder')
check((await fileName()) === 'jig.py', 'and the bar follows')
await page.hover(row('folder', 'songs/tune.py'))
await page.click(`${row('folder', 'songs/tune.py')} [data-act="delete"]`)
await until(() => document.getElementById('modal')?.open)
check(await page.evaluate(() => document.getElementById('modal')?.open), 'delete asks first')
await page.click('#modal button[value="ok"]')
await until(() => !document.querySelector('.files-item[data-path="songs/tune.py"]'))
check((await readFile('songs/tune.py')) === null, 'and then deletes the file')
await page.click(`${row('folder', 'jig.py')} [data-act="delete"]`)
await until(() => document.getElementById('modal')?.open)
await page.click('#modal button[value="ok"]')
// The bar is empty for a moment between the delete and the next file opening: wait for that file.
await until(() => /^(?!jig\.py$).+\.py$/.test(document.getElementById('file-name').textContent))
check((await readFile('jig.py')) === null && /\.py$/.test(await fileName()), `deleting the open file opens another (${await fileName()})`)

// ------------------------------------------------------------ after a reload: allow the folder again
await page.click(`${row('folder', 'main.py')} .files-item`)
await until(() => document.getElementById('file-name').textContent === 'main.py')
await page.waitForTimeout(1200)
await page.reload({ waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
check((await fileName()) === 'main.py', 'after a reload the bar still names the open file')
await page.evaluate(() => window.openCodeBot.workspace.workspace.newBlock('ocb_print').initSvg())
await until(() => !document.getElementById('btn-save-again').hidden)
check(await page.isVisible('#btn-save-again'), 'a save that needs the folder allowed again says so in the bar')
check(await page.evaluate(() => document.getElementById('editor-bar').classList.contains('is-failed')), 'loudly')
// Opening another file now would lose that change: it asks, and Stay stays.
// (The student says no when the browser asks to allow the folder again.)
await page.evaluate(() => {
  const folder = window.openCodeBot.stores.folder
  folder.reopen = async () => null
})
const changed = await page.evaluate(() => window.openCodeBot._currentPython())
await page.click('#btn-files')
await page.click('#files-panel .files-item[data-store="browser"][data-path="my_program.py"]')
await until(() => document.getElementById('modal')?.open)
check(await page.evaluate(() => document.getElementById('modal')?.open), 'opening another file while the open one cannot be saved asks first')
if (await page.evaluate(() => document.getElementById('modal')?.open)) await page.click('#modal button[value="cancel"]')
await page.waitForTimeout(300)
const stayed = await page.evaluate(() => ({ f: window.openCodeBot.openFile, py: window.openCodeBot._currentPython(), saved: JSON.parse(localStorage.getItem('opencodebot.project.v1')) }))
check(stayed.f.store === 'folder' && stayed.f.path === 'main.py' && stayed.py === changed, 'Stay keeps the file open, with the change')
check(await page.isVisible('#btn-save-again'), 'and the bar still says it is not saved')
await page.evaluate(() => { delete window.openCodeBot.stores.folder.reopen }) // now the student allows it
if (await page.isVisible('#files-panel')) await page.click('#btn-files')
if (await page.isVisible('#btn-save-again')) await page.click('#btn-save-again')
await until(() => document.getElementById('btn-save-again').hidden)
check(!(await page.isVisible('#btn-save-again')) && (await readFile('main.py'))?.includes('print('), 'one click allows it, and the program is saved')

// "Lose the changes": the student chooses to leave a file that cannot be saved.
await page.evaluate(() => {
  const folder = window.openCodeBot.stores.folder
  folder.write = async () => { throw new Error('the disk is full') }
  window.openCodeBot.workspace.workspace.newBlock('ocb_seconds_since_start').initSvg()
})
await until(() => !document.getElementById('btn-save-again').hidden)
await page.click('#btn-files')
await page.click('#files-panel .files-item[data-store="browser"][data-path="my_program.py"]')
await until(() => document.getElementById('modal')?.open)
if (await page.evaluate(() => document.getElementById('modal')?.open)) await page.click('#modal button[value="ok"]')
await until(() => window.openCodeBot.openFile?.store === 'browser')
const lost = await page.evaluate(() => ({ f: window.openCodeBot.openFile, failed: !document.getElementById('btn-save-again').hidden }))
await page.evaluate(() => { delete window.openCodeBot.stores.folder.write })
check(lost.f.store === 'browser' && lost.f.path === 'my_program.py' && !lost.failed, '"Lose the changes" opens the other file, and the bar is calm again')
check(!(await readFile('main.py'))?.includes('time.monotonic'), 'and the folder\'s main.py was left as it was last saved')
await page.click('#btn-files')

// ------------------------------------------------------------ a whole project into a folder
{
  const own = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  await own.addInitScript(() => {
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('mine', { create: true })
  })
  const p = await own.newPage()
  p.on('pageerror', (e) => problems.push(`page error (a whole project): ${e.message}`))
  await fresh(p, false)
  const put = (all, open) => p.evaluate(async ([all, open]) => {
    const app = window.openCodeBot
    for (const [path, text] of Object.entries(all)) await app.stores.browser.write(path, text)
    await app._openRef({ store: 'browser', path: open }, { view: 'python' })
  }, [all, open])
  const onDisk = () => p.evaluate(async () => {
    const all = {}
    const walk = async (dir, at) => { for await (const [n, e] of dir.entries()) e.kind === 'directory' ? await walk(e, `${at}${n}/`) : (all[at + n] = await (await e.getFile()).text()) }
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('mine', { create: true }), '')
    return all
  })
  const attach = async (answer) => {
    await p.evaluate(() => { window.__attached = false; window.openCodeBot._attachFolder(false).then(() => (window.__attached = true)) })
    await p.waitForFunction(() => document.getElementById('modal').open)
    const words = await p.evaluate(() => document.getElementById('modal').innerText)
    await p.click(`#modal button[value="${answer}"]`)
    await p.waitForFunction(() => window.__attached)
    return words
  }
  const now = () => p.evaluate(() => `${window.openCodeBot.openFile.store}:${window.openCodeBot.openFile.path}`)
  const MAIN = 'import helpers\nhelpers.go()\n'
  await put({ 'robot.py': MAIN, 'helpers.py': 'import more\ndef go():\n    print(more.x)\n', 'more.py': 'x = 1\n', 'other.py': 'print("not of it")\n' }, 'robot.py')
  let words = await attach('cancel')
  check(words.includes('helpers.py') && words.includes('more.py') && !words.includes('other.py'), 'a program that imports files: the question names those that go with it')
  check((await now()) === 'browser:robot.py' && !Object.keys(await onDisk()).length, 'left in the browser: nothing is copied')
  await attach('ok')
  let disk = await onDisk()
  check((await now()) === 'folder:robot/robot.py' && disk['robot/robot.py'] === MAIN && disk['robot/more.py'] === 'x = 1\n' && Object.keys(disk).sort().join() === 'robot/helpers.py,robot/more.py,robot/robot.py', `copied: it is in a folder with the files it imports, and no other (${Object.keys(disk)})`)
  await put({ 'maze/maze.py': 'import walls\n', 'maze/walls.py': 'w = 1\n', 'maze/unused.py': 'u = 1\n', 'maze/old/first.py': 'f = 1\n' }, 'maze/walls.py')
  words = await attach('ok')
  disk = await onDisk()
  check(words.includes('Everything in maze') && (await now()) === 'folder:maze/walls.py' && ['maze', 'walls', 'unused', 'old/first'].every((n) => disk[`maze/${n}.py`]), `a file in a folder: everything in the folder goes (${Object.keys(disk)})`)
  await put({ 'maze/walls.py': 'w = 2\n' }, 'maze/walls.py')
  await attach('ok')
  disk = await onDisk()
  check((await now()) === 'folder:maze-2/walls.py' && disk['maze/walls.py'] === 'w = 1\n' && disk['maze-2/walls.py'] === 'w = 2\n', 'copied again: beside the one that is there, which is as it was')
  // What Run would not copy goes too, with what it imports, and a folder it imports from.
  await put({ 'art.py': 'import colors\nfrom parts import wheel\n', 'colors.py': 'import palette\n', 'palette.py': 'p = 1\n', 'parts/wheel.py': 'r = 1\n' }, 'art.py')
  await attach('ok')
  disk = await onDisk()
  check((await now()) === 'folder:art/art.py' && ['colors', 'palette', 'parts/wheel'].every((n) => disk[`art/${n}.py`]), `a file Run refuses, what that imports, and a folder go too (${Object.keys(disk).filter((n) => n.startsWith('art/'))})`)
  // Names differing only in case: one file on many computers.
  await put({ 'pair/Walls.py': 'BIG = 1\n', 'pair/walls.py': 'small = 1\n', 'pair/walls-2.py': 'two = 1\n' }, 'pair/walls.py')
  await attach('ok')
  disk = await onDisk()
  check((await now()) === 'folder:pair/walls.py' && disk['pair/walls.py'] === 'small = 1\n' && disk['pair/Walls-3.py'] === 'BIG = 1\n' && disk['pair/walls-2.py'] === 'two = 1\n' && !disk['pair/Walls.py'], `two names differing only in case: the open file keeps its name, the other gets one of its own (${Object.keys(disk).filter((n) => n.startsWith('pair/'))})`)
  check(await p.evaluate(() => [...document.querySelectorAll('.toast')].some((x) => x.innerText.includes('Walls-3.py'))), 'and a message says so')
  await p.setViewportSize({ width: 360, height: 740 })
  await put({}, 'robot.py')
  await p.evaluate(() => { window.__attached = false; window.openCodeBot._attachFolder(false).then(() => (window.__attached = true)) })
  await p.waitForFunction(() => document.getElementById('modal').open)
  check(await p.evaluate(() => { const m = document.getElementById('modal').getBoundingClientRect(); return [...document.querySelectorAll('#modal button')].every((b) => { const r = b.getBoundingClientRect(); return r.left >= m.left && r.right <= m.right }) }), 'on a small phone, both answers are inside the question')
  await p.click('#modal button[value="cancel"]')
  await p.waitForFunction(() => window.__attached)
  await p.setViewportSize({ width: 1280, height: 800 })
  // The browser's files cannot be read: the program on show can still be saved.
  await p.evaluate(() => { const b = window.openCodeBot.stores.browser; b.list = async () => { throw new Error('broken') } })
  words = await attach('ok')
  await p.evaluate(() => { delete window.openCodeBot.stores.browser.list })
  disk = await onDisk()
  check(words.includes('only this one') && (await now()) === 'folder:robot.py' && disk['robot.py'] === MAIN, 'the other files cannot be read: the question says so, and the open one is copied')
  // The program is still on its way to the screen.
  await put({}, 'robot.py')
  await p.evaluate(() => { window.openCodeBot._holdSaves = 1; setTimeout(() => (window.openCodeBot._holdSaves = 0), 1000) })
  await attach('cancel')
  check((await p.evaluate(() => window.openCodeBot._holdSaves)) === 0, 'a program still opening: the question waits for it')
  // Another file opens while the question is up: what was asked about is not on show to be copied.
  const before = await onDisk()
  await p.evaluate(() => { window.__attached = false; window.openCodeBot._attachFolder(false).then(() => (window.__attached = true)) })
  await p.waitForFunction(() => document.getElementById('modal').open)
  await put({}, 'other.py')
  await p.click('#modal button[value="ok"]')
  await p.waitForFunction(() => window.__attached)
  check((await now()) === 'browser:other.py' && Object.keys(await onDisk()).length === Object.keys(before).length, 'another file opened meanwhile: nothing is copied')
  check(await p.evaluate(() => [...document.querySelectorAll('.toast')].some((x) => x.innerText.includes('robot.py was not copied'))), 'and a message says so')
  // Another file, on its way since before the answer, opens while the copy is being written.
  await put({}, 'robot.py')
  await p.evaluate(() => {
    const { folder } = window.openCodeBot.stores
    folder.write = async function (path, text) {
      delete folder.write
      await window.openCodeBot._openRef({ store: 'browser', path: 'other.py' }, { left: true, view: 'python', text: 'print("not of it")\n' })
      return folder.write(path, text)
    }
  })
  await attach('ok')
  check((await now()) === 'browser:other.py' && Object.keys(await onDisk()).length === Object.keys(before).length, 'another file opened during the copy: it stays the open one, and nothing half made stays')
  // Another file opens while the program is still on its way: the question is about the one on show.
  await put({}, 'robot.py')
  await p.evaluate(() => {
    const app = window.openCodeBot
    const warn = app._warnUnread
    app._warnUnread = function () { delete app._warnUnread; window.__chosen = true; return warn.call(this) } // the folder is chosen
    app._holdSaves = 1
    window.__attached = window.__chosen = false
    app._attachFolder(false).then(() => (window.__attached = true))
  })
  await p.waitForFunction(() => window.__chosen)
  await p.evaluate(async () => {
    await window.openCodeBot._openRef({ store: 'browser', path: 'other.py' }, { left: true, view: 'python' })
    window.openCodeBot._holdSaves = 0
  })
  await p.waitForFunction(() => document.getElementById('modal').open)
  check(await p.evaluate(() => { const m = document.getElementById('modal').innerText; return m.includes('other.py') && !m.includes('robot.py') }), 'opened before the question: it asks about the file on show')
  await p.click('#modal button[value="cancel"]')
  await p.waitForFunction(() => window.__attached)
  await put({}, 'robot.py')
  disk = await onDisk()
  await p.evaluate(() => { window.openCodeBot.stores.folder.write = async function (path, text) { if (path.endsWith('more.py')) throw new Error('disk full'); return Object.getPrototypeOf(this).write.call(this, path, text) } })
  await attach('ok')
  const after = await onDisk()
  check((await now()) === 'browser:robot.py' && Object.keys(after).length === Object.keys(disk).length && after['robot/robot.py'] === MAIN, 'one that cannot be written whole: nothing half made stays, and work goes on in the browser')
  await own.close()
}

// ------------------------------------------------------------ a browser with no folders
const plain = await browser.newContext({ viewport: { width: 1280, height: 800 } })
await plain.addInitScript(() => {
  delete window.showDirectoryPicker
})
const p2 = await plain.newPage()
p2.on('pageerror', (e) => problems.push(`page error (no folders): ${e.message}`))
await fresh(p2, false)
check((await p2.textContent('#file-name')) === 'my_program.py', 'with no folder access, the program is still my_program.py')
await p2.click('#btn-files')
await p2.waitForSelector('#files-panel .files-section[data-store="browser"]')
check(!(await p2.isVisible('#files-panel [data-act="attach"]')), 'and no folder is offered')
await p2.click('#files-panel .files-head [data-act="new-file"]')
await p2.fill('#files-name', 'robot')
await p2.press('#files-name', 'Enter')
await p2.waitForFunction(() => window.openCodeBot.openFile?.path === 'robot.py')
check(true, 'a new file is made in this browser')

// A file made in blocks opens again as it was left.
await p2.evaluate(() => {
  const ws = window.openCodeBot.workspace.workspace
  const b = ws.newBlock('ocb_print')
  b.initSvg()
  b.render()
  b.moveBy(333, 222)
})
await p2.waitForTimeout(1200)
const where = () => p2.evaluate(() => window.openCodeBot.workspace.workspace.getTopBlocks(false).map((b) => `${b.type}@${Math.round(b.getRelativeToSurfaceXY().x)},${Math.round(b.getRelativeToSurfaceXY().y)}`).join())
const left = await where()
await p2.click('.files-item:has-text("my_program.py")')
await p2.waitForFunction(() => window.openCodeBot.openFile?.path === 'my_program.py')
await p2.click('.files-item:has-text("robot.py")')
await p2.waitForFunction(() => window.openCodeBot.openFile?.path === 'robot.py')
check((await where()) === left, `a blocks file opens as it was left (${left})`)

// A file for another board switches to that board.
await p2.evaluate(() => window.openCodeBot.stores.browser.write('screen.py', 'from codex import *\ndisplay.show("hi")\n'))
await p2.evaluate(() => window.openCodeBot._renderFiles())
await p2.click('.files-item:has-text("screen.py")')
await p2.waitForFunction(() => window.openCodeBot.openFile?.path === 'screen.py')
check((await p2.evaluate(() => window.openCodeBot.workspace.targetId)) === 'codex', 'a CodeX program switches the board to CodeX')

// ------------------------------------------------------------ saves never land in the wrong place
const read2 = (path) => p2.evaluate(async (p) => {
  await window.openCodeBot._fileQueue
  return window.openCodeBot.stores.browser.read(p).catch(() => null)
}, path)
// The app never reads a file half written: a read waits for the save in progress.
const whole = await p2.evaluate(async () => {
  const app = window.openCodeBot
  if (!app._inTurn) return false // no queue to read in turn with
  const big = `# ${'x'.repeat(200000)}\n`
  const f = app.openFile
  app._setOpenFile({ ...f, saved: undefined })
  app.workspace.setMode('text', big)
  const saving = app._save(true)
  const read = await app._inTurn(() => app.stores.browser.read(f.path))
  await saving
  app.workspace.setMode('blocks')
  await app._save(true)
  return read.length === big.length
})
check(whole, 'a file being saved is read whole, after the save, never half written')
const change = () => p2.evaluate(() => window.openCodeBot.workspace.workspace.newBlock('ocb_seconds_since_start').initSvg())
// A new file from blocks (an example, an old project) while a save waits: the
// waiting change goes to the file it was made in, the example to its own.
await p2.click('.files-item:has-text("robot.py")')
await p2.waitForFunction(() => window.openCodeBot.openFile?.path === 'robot.py')
// A slow computer opens the races: the store's `method` waits 1.5 s, longer
// than an autosave's delay, so a save can come due in the middle.
const slow = (method) => p2.evaluate((m) => {
  const store = window.openCodeBot.stores.browser
  const real = store[m].bind(store)
  store[m] = async (...a) => { await new Promise((r) => setTimeout(r, 1500)); return real(...a) }
}, method)
const fast = (method) => p2.evaluate((m) => { delete window.openCodeBot.stores.browser[m] }, method)
// While the example's file name is worked out, the change's autosave comes
// due: it must go to robot.py, and the example only to its own file.
await change()
await slow('exists')
const robotNow = await p2.evaluate(async () => {
  const app = window.openCodeBot
  const py = app._currentPython()
  const project = { device: 'codex', blocks: { blocks: { languageVersion: 0, blocks: [{ type: 'ocb_on_start', x: 40, y: 40 }] } } }
  await app._openAsNewFile(project, 'example.py')
  return py
})
await fast('exists')
await p2.waitForTimeout(1500)
check((await read2('robot.py')) === robotNow, 'an autosave due while an example opens goes to the file it was made in, not the example over it')
check(!(await read2('example.py'))?.includes('monotonic') && (await p2.evaluate(() => window.openCodeBot.openFile.path)) === 'example.py', 'and the example is in its own new file')
// An autosave still writing when its file is deleted does not bring it back.
await slow('write')
await change()
await p2.waitForTimeout(1100) // the autosave has started, and is writing
await p2.hover('.files-row:has(.files-item[data-path="example.py"])')
await p2.click('.files-row:has(.files-item[data-path="example.py"]) [data-act="delete"]')
await p2.click('#modal button[value="ok"]')
await p2.waitForTimeout(3000)
await fast('write')
check((await read2('example.py')) === null, 'an autosave writing when its file is deleted does not write it back')
// A change made while its file is being renamed: its autosave, due mid-rename,
// lands in the new name only, never bringing back the old one.
await p2.click('.files-item:has-text("robot.py")')
await p2.waitForFunction(() => window.openCodeBot.openFile?.path === 'robot.py')
await slow('write')
await slow('rename')
await p2.click('.files-row:has(.files-item[data-path="robot.py"]) [data-act="rename"]')
await p2.fill('#files-name', 'rover')
await p2.press('#files-name', 'Enter')
await change()
const robotLast = await p2.evaluate(() => window.openCodeBot._currentPython())
await p2.waitForFunction(() => window.openCodeBot.openFile?.path === 'rover.py', null, { timeout: 8000 }).catch(() => {})
await p2.waitForTimeout(4000)
await fast('write')
await fast('rename')
check((await read2('robot.py')) === null && (await read2('rover.py')) === robotLast, 'an autosave writing when its file is renamed lands in the new name, with the change')
// Names in any language.
await p2.click('#files-panel .files-head [data-act="new-file"]')
await p2.fill('#files-name', 'música')
await p2.press('#files-name', 'Enter')
await p2.waitForFunction(() => window.openCodeBot.openFile?.path === 'música.py').catch(() => {})
check((await p2.evaluate(() => window.openCodeBot.openFile.path)) === 'música.py', 'a name with an accent is fine (música.py)')

// ------------------------------------------------------------ a folder that ignores case
// Many computers' folders do: main.py and Main.py are one file. Renaming
// main.py to Main.py there must not delete it, nor a folder Projects to projects.
const caseResult = await page.evaluate(async () => {
  // A pretend folder that ignores case in names, as Windows and macOS folders do.
  const file = (name, text = '') => ({ kind: 'file', name, text, async getFile() { return new Blob([this.text]) }, async createWritable() { const f = this; let out = ''; return { async write(d) { out += typeof d === 'string' ? d : await d.text() }, async close() { f.text = out } } } })
  const dir = (name) => {
    const kids = new Map() // lower-case name -> entry
    const find = (n) => kids.get(n.toLowerCase())
    return {
      kind: 'directory', name, kids,
      async *entries() { for (const e of kids.values()) yield [e.name, e] },
      async getDirectoryHandle(n, o = {}) { let e = find(n); if (!e && o.create) kids.set(n.toLowerCase(), (e = dir(n))); if (!e || e.kind !== 'directory') throw new DOMException('no', 'NotFoundError'); return e },
      async getFileHandle(n, o = {}) { let e = find(n); if (!e && o.create) kids.set(n.toLowerCase(), (e = file(n))); if (!e || e.kind !== 'file') throw new DOMException('no', 'NotFoundError'); return e },
      async removeEntry(n) { if (!find(n)) throw new DOMException('no', 'NotFoundError'); kids.delete(n.toLowerCase()) },
    }
  }
  window.__mockDir = dir
  const root = dir('Mock')
  ;(await root.getFileHandle('main.py', { create: true })).text = 'print("keep me")\n'
  const projects = await root.getDirectoryHandle('Projects', { create: true })
  ;(await projects.getFileHandle('a.py', { create: true })).text = 'print("a")\n'
  const store = new window.openCodeBot.stores.folder.constructor()
  store.root = root
  store.name = 'Mock'
  await store.rename('main.py', 'Main.py')
  await store.rename('Projects', 'projects')
  let clash = null
  ;(await root.getFileHandle('other.py', { create: true })).text = 'x\n'
  try { await store.rename('other.py', 'MAIN.py') } catch (e) { clash = e.message }
  return {
    names: [...root.kids.values()].map((e) => e.name).sort().join(),
    main: await store.read('Main.py').catch(() => null),
    a: await store.read('projects/a.py').catch(() => null),
    clash,
    taken: await store.exists('MAIN.PY'),
  }
})
check(caseResult.main === 'print("keep me")\n', `renaming main.py to Main.py keeps it, in a folder that ignores case (${JSON.stringify(caseResult)})`)
check(caseResult.a === 'print("a")\n' && caseResult.names.includes('projects'), 'and renaming the folder Projects to projects keeps what is in it')
check(!!caseResult.clash && caseResult.taken, 'a name taken in another case counts as taken')
// The new name cannot be written (the disk is full): the file is put back as it was.
// And a rename cut short earlier leaves a hidden copy, restored when the folder opens.
const rollback = await page.evaluate(async () => {
  const root = window.__mockDir('Mock')
  ;(await root.getFileHandle('main.py', { create: true })).text = 'print("keep me")\n'
  const create = root.getFileHandle.bind(root)
  root.getFileHandle = async (n, o = {}) => {
    if (n === 'Main.py' && o.create) throw new DOMException('the disk is full', 'QuotaExceededError')
    return create(n, o)
  }
  const store = new window.openCodeBot.stores.folder.constructor()
  store.root = root
  store.name = 'Mock'
  let error = null
  try { await store.rename('main.py', 'Main.py') } catch (e) { error = e }
  root.getFileHandle = create
  const after = { names: [...root.kids.values()].map((e) => e.name).join(), main: await store.read('main.py').catch(() => null), error: error?.message, taken: !!error?.taken }
  // Left over from a rename cut short: lesson.py's only copy, and a copy of a file still there.
  const left = window.__mockDir('Left')
  ;(await left.getFileHandle('.renaming-1-lesson.py', { create: true })).text = 'print("lesson")\n'
  ;(await left.getFileHandle('.renaming-2-main.py', { create: true })).text = 'print("older")\n'
  ;(await left.getFileHandle('main.py', { create: true })).text = 'print("main")\n'
  const again = new window.openCodeBot.stores.folder.constructor()
  await again._use(left)
  const listed = (await again.list('')).map((e) => e.name).join()
  return { after, listed, lesson: await again.read('lesson.py').catch(() => null), recovered: await again.read('main-recovered.py').catch(() => null), main: await again.read('main.py').catch(() => null) }
})
check(rollback.after.main === 'print("keep me")\n' && rollback.after.names === 'main.py', `a case-only rename that cannot write the new name puts the file back (${JSON.stringify(rollback.after)})`)
check(!!rollback.after.error && !rollback.after.taken, 'and says what went wrong, not that the name is taken')
check(rollback.lesson === 'print("lesson")\n' && rollback.listed.includes('lesson.py'), `a copy left by a rename cut short is restored when the folder opens (${rollback.listed})`)
check(rollback.recovered === 'print("older")\n' && rollback.main === 'print("main")\n', 'beside the file of that name if it is there (main-recovered.py), never over it')

// ------------------------------------------------- Windows line endings, in the Python view
await p2.evaluate(async () => {
  const app = window.openCodeBot
  if (app.workspace.mode !== 'text') await app._toggleView()
  await app.pythonEditor.load()
})
const mine = '# mine\r\nprint("one")\r\nprint("two")\r\nprint("three")\r\n'
await p2.setInputFiles('#file-input', { name: 'from_windows.py', mimeType: 'text/x-python', buffer: Buffer.from(mine) })
await p2.waitForFunction(() => window.openCodeBot.openFile?.path === 'from_windows.py')
await p2.waitForTimeout(1200)
const shown = await p2.evaluate(() => window.openCodeBot.pythonEditor.value)
check(shown === mine.replace(/\r\n/g, '\n'), `a file with Windows line endings opens in the Python view (${JSON.stringify(shown.slice(0, 60))})`)
check((await read2('from_windows.py')) === mine, 'and only opened, it is not written')
const marked = await p2.evaluate(async () => {
  const app = window.openCodeBot
  const { showLine } = app.pythonEditor
  const lines = []
  app.pythonEditor.showLine = (line) => lines.push(line)
  app.device.run = async () => {}
  await app._run()
  app._showLine(3)
  delete app.device.run
  app.pythonEditor.showLine = showLine
  return lines.at(-1)
})
check(marked === 3, `a program paused at a line of it has the line marked (${marked})`)
await p2.locator('.cm-content').focus()
await p2.keyboard.type('x = 4')
let typed = null
for (let i = 0; i < 50 && !typed?.includes('x = 4'); i++) {
  await p2.waitForTimeout(200)
  typed = await read2('from_windows.py')
}
check(typed === `${mine.replace(/\r\n/g, '\n')}x = 4`, `and what is typed goes at the end of it, the rest kept (${JSON.stringify(typed)})`)

// ------------------------------------------------------------ two tabs
const p3 = await plain.newPage()
p3.on('pageerror', (e) => problems.push(`page error (second tab): ${e.message}`))
await p3.goto(URL_, { waitUntil: 'networkidle' })
await p3.waitForFunction(() => !!window.openCodeBot)
await p3.waitForSelector('#tab-elsewhere:not([hidden])', { timeout: 5000 }).catch(() => {})
check(await p3.isVisible('#tab-elsewhere'), 'a second tab of the same browser only shows the program, and says why')
const savedBefore = await p2.evaluate(() => localStorage.getItem('opencodebot.project.v1'))
await p3.evaluate(() => window.openCodeBot.workspace.workspace.newBlock('ocb_seconds_since_start').initSvg())
await p3.waitForTimeout(1200)
check((await p2.evaluate(() => localStorage.getItem('opencodebot.project.v1'))) === savedBefore, 'and saves nothing over the first tab\'s work')
await p3.setInputFiles('#file-input', { name: 'imported.py', mimeType: 'text/x-python', buffer: Buffer.from('print("from the computer")\n') })
await p3.waitForTimeout(800)
check((await read2('imported.py')) === null, 'nor a file opened from the computer')
if (await p3.isVisible('#btn-use-tab')) await p3.click('#btn-use-tab')
await p3.waitForFunction(() => !!window.openCodeBot && document.getElementById('tab-elsewhere').hidden, null, { timeout: 10000 }).catch(() => {})
await p2.waitForSelector('#tab-elsewhere:not([hidden])', { timeout: 5000 }).catch(() => {})
check(!(await p3.isVisible('#tab-elsewhere')) && (await p2.isVisible('#tab-elsewhere')), '"Use this tab instead" moves the editing there, and the first tab only shows')
check((await p3.textContent('#file-name')) === (await p2.textContent('#file-name')), 'with the same file open')

await browser.close()
server?.kill()
if (problems.length) {
  console.log('\nFAILURES:')
  for (const p of problems) console.log(` - ${p}`)
  process.exit(1)
}
console.log('\nAll good.')
