/**
 * Python typed for a board that drives or flies stays as typed, on every way
 * into the editor: Run sends exactly that text, and its file is never written
 * over with the blocks' version of it. A program built from blocks still opens
 * as blocks. The programs are ones whose blocks do something else on the
 * board. Runs its own server on 5312. Run after `npm run build`.
 */
import { deflateSync } from 'node:zlib'
import { chromium } from 'playwright'
import { preview } from './fixtures/preview.mjs'

const BOT = 'from botcore import *\nfrom time import sleep\n'
const AIR = 'from codeair import *\nfrom flight import *\n'
const DRIVE = 'motors.run(LEFT, 50)\nmotors.run(RIGHT, 50)\n'
const PROGRAMS = [
  ['codebot', 'motors enabled only if', `${BOT}ok = False\nif ok:\n    motors.enable(True)\n${DRIVE}sleep(2)\n`],
  ['codebot', 'motors enabled later', `${BOT}${DRIVE}sleep(3)\nmotors.enable(True)\n`],
  ['codebot', 'a counter in text before the stop', `${BOT}motors.enable(True)\n${DRIVE}for i in range(1):\n    print(f"leg {i}")\n    sleep(0.5)\nmotors.enable(False)\n`],
  ['codeair', 'a counter in text in flight', `${AIR}fly.take_off(0.4)\nfor i in range(2):\n    print(f"leg {i}")\n    fly.forward(0.2)\nfly.land()\n`],
  ['codeair', 'not a and b', `${AIR}armed = False\nready = False\nif not armed and ready:\n    fly.take_off(0.4)\n    fly.land()\n`],
  ['codeair', 'a name a function has too', `${AIR}def check():\n    ok = True\n    return ok\nok = False\ncheck()\nif ok:\n    fly.take_off(0.4)\n    fly.land()\n`],
  ['codeair', 'for and else', `${AIR}fly.take_off(0.4)\nfor i in range(2):\n    print("a")\nelse:\n    fly.land()\n`],
  // Blockly unplugs a part of these a moment after their blocks are on show.
  ['codeair', 'a height between two', `${AIR}h = 5\nif 0 < h < 3:\n    fly.take_off(0.4)\n    fly.land()\n`],
  ['codeair', 'a button compared with 0', `${AIR}if buttons.is_pressed(BTN_0) != 0:\n    fly.take_off(0.4)\n    fly.land()\n`],
]
const SAID = 'This program stays in Python for now.'

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

const server = process.env.OCB_URL ? { url: process.env.OCB_URL, close() {} } : await preview({ port: 5312 })
const browser = await chromium.launch()

const ready = (page) => page.waitForFunction(() => !!window.openCodeBot?.openFile)
async function visit({ board = 'generic', lang = 'en', hash = '' } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  await page.addInitScript(([board, lang]) => {
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    if (!localStorage.getItem('opencodebot.device.v1')) localStorage.setItem('opencodebot.device.v1', board)
    localStorage.setItem('opencodebot.lang.v1', lang)
  }, [board, lang])
  await page.goto(`${server.url}?device=loopback${hash}`, { waitUntil: 'load' })
  await ready(page)
  await page.evaluate(() => window.openCodeBot.loadConverter())
  return page
}

/** What is on show, what Run sends to `board`, and what the file holds once saved. */
const look = (page, board) =>
  page.evaluate(async (board) => {
    const app = window.openCodeBot
    let sent = null
    Object.defineProperty(app.device, 'targetId', { configurable: true, get: () => board })
    app.device.run = async (code) => (sent = code)
    await app._run()
    delete app.device.run
    delete app.device.targetId
    await app._save(false)
    const said = [...document.querySelectorAll('.toast-title')].map((x) => x.textContent)
    document.querySelectorAll('.toast').forEach((x) => x.remove())
    return { view: app.view, sent, said, file: await app.stores.browser.read(app.openFile.path), path: app.openFile.path }
  }, board)
const typed = (seen, text, said = SAID) => seen.view === 'python' && seen.sent === text && seen.file === text && (said === null || seen.said.includes(said))
const put = (page, path, text) => page.evaluate(([path, text]) => window.openCodeBot.stores.browser.write(path, text), [path, text])
const open = (page, path, options) => page.evaluate(([path, options]) => window.openCodeBot._openRef({ store: 'browser', path }, options), [path, options])
/** Back to an empty program in blocks, so the next one opens from there. */
const blank = async (page, path) => {
  await put(page, path, '')
  await open(page, path, { view: 'blocks' })
}

let page = await visit()
for (const [n, [board, name, text]] of PROGRAMS.entries()) {
  const label = `${board}, ${name}`
  await blank(page, `none${n}.py`)
  await put(page, `opened${n}.py`, text)
  await open(page, `opened${n}.py`)
  check(typed(await look(page, board), text), `${label}: opened from Files, it stays as typed`)

  await page.click('#btn-view')
  check(typed(await look(page, board), text), `${label}: the Blocks button leaves it as typed`)

  await blank(page, `none${n}.py`)
  await page.setInputFiles('#file-input', { name: `mine${n}.py`, mimeType: 'text/x-python', buffer: Buffer.from(text) })
  await page.waitForFunction((n) => window.openCodeBot.openFile.path === `mine${n}.py` && document.querySelectorAll('.toast').length > 1, n)
  check(typed(await look(page, board), text), `${label}: imported, it stays as typed`)

  // A version that showed it as blocks, as this one does without its rule; then a reload into this version.
  await blank(page, `none${n}.py`)
  await put(page, `before${n}.py`, text)
  const before = await page.evaluate(async (n) => {
    const app = window.openCodeBot
    app._staysTyped = () => false
    await app._openRef({ store: 'browser', path: `before${n}.py` })
    await new Promise((r) => setTimeout(r, 300))
    await app._save(false)
    app.workspace.save()
    const { file, ...older } = JSON.parse(localStorage.getItem('opencodebot.project.v1')) // it kept no word of the text with the program
    app.workspace.save = () => {}
    localStorage.setItem('opencodebot.project.v1', JSON.stringify(older))
    return file && app.view
  }, n)
  await page.reload({ waitUntil: 'load' })
  await ready(page)
  const seen = await look(page, board)
  check(before === 'blocks' && typed(seen, text), `${label}: left as blocks by the version before, it is as typed again after a reload`)
  await page.evaluate(() => window.openCodeBot.loadConverter())
  await blank(page, `none${n}.py`)
  await open(page, `before${n}.py`)
  check(typed(await look(page, board), text), `${label}: and opened again from Files, not from the blocks kept for it`)

  // A mission's own program, new and then in place of what its file held.
  for (const act of ['new', 'replaced']) {
    await blank(page, `none${n}.py`)
    if (act === 'replaced') await open(page, `m${n}/step.py`, { text: '', view: 'blocks' })
    const ok = await page.evaluate(([n, code]) => window.openCodeBot._missionFile({ folder: `m${n}`, file: 'step.py', code, ours: [''] }), [n, text])
    check(ok && typed(await look(page, board), text), `${label}: a mission step's own program, ${act}, stays as typed`)
  }

  // For another board or none, it is blocks as ever, until a board that moves is picked or plugged in.
  for (const [how, first] of [['for no board', ''], ['for a CodeX', 'from codex import *\n']]) {
    const body = first + text.replace(/^from (botcore|codeair) import \*\n/, '')
    for (const act of ['picked', 'plugged in', 'picked after a reload']) {
      const path = `${act}${n}${first ? 'x' : ''}.py`.replaceAll(' ', '_')
      await page.evaluate(() => window.openCodeBot._pickTarget('generic'))
      await blank(page, `none${n}.py`)
      await put(page, path, body)
      await open(page, path)
      const was = await page.evaluate(async () => {
        await new Promise((r) => setTimeout(r, 300)) // Blockly has looked at its blocks
        await window.openCodeBot._save(false)
        window.openCodeBot.workspace.save()
        return window.openCodeBot.view
      })
      check((await page.evaluate((path) => window.openCodeBot.stores.browser.read(path), path)) === body, `${label}: written ${how}, its file is as typed while it is blocks`)
      if (act.endsWith('reload')) {
        await page.reload({ waitUntil: 'load' })
        await ready(page)
      }
      await page.evaluate(([act, board]) => {
        const app = window.openCodeBot
        return act === 'plugged in' ? app._adoptConnectedTarget(board) : app._pickTarget(board)
      }, [act, board])
      check(was === 'blocks' && typed(await look(page, board), body), `${label}: written ${how}, on show as blocks, then the board is ${act}: as typed`)
    }
  }
  await page.evaluate(() => window.openCodeBot.loadConverter())
}
await page.context().close()

for (const [board, name, text] of PROGRAMS) {
  const packed = deflateSync(JSON.stringify({ b: board, m: 'blocks', f: [['shared.py', text]] })).toString('base64url')
  page = await visit({ hash: `#share=1.${packed}.end` })
  await page.click('button[value="choice:open"]')
  await page.waitForFunction(() => window.openCodeBot.openFile.path === 'shared.py')
  await page.waitForFunction(() => !location.hash && document.querySelectorAll('.toast').length > 1)
  check(typed(await look(page, board), text), `${board}, ${name}: from a shared link, it stays as typed`)
  await page.context().close()
}

// Built from blocks: the file, its reload and its copy in Python view all come back as blocks.
page = await visit({ board: 'codebot' })
let seen = await look(page, 'codebot')
check(seen.view === 'blocks' && /motors/.test(seen.sent), 'the CodeBot starter opens as blocks')
const starter = seen
await blank(page, 'none.py')
await open(page, starter.path)
seen = await look(page, 'codebot')
check(seen.view === 'blocks' && seen.sent === starter.sent && !seen.said.includes(SAID), 'a file built from blocks opens again as its blocks')
await page.reload({ waitUntil: 'load' })
await ready(page)
seen = await look(page, 'codebot')
check(seen.view === 'blocks' && seen.sent === starter.sent && !seen.said.includes(SAID), 'and after a reload')
await page.click('#btn-view')
await page.click('#btn-view')
check((await look(page, 'codebot')).view === 'blocks', 'and to Python and back')
// Blocks changed just before a reload, not in the file yet: they are the program.
await page.evaluate(() => {
  const app = window.openCodeBot
  app._holdSaves = 1
  app.workspace.workspace.newBlock('controls_repeat_ext')
  app.workspace.save()
})
await page.reload({ waitUntil: 'load' })
await ready(page)
seen = await look(page, 'codebot')
check(seen.view === 'blocks' && seen.sent !== starter.sent, 'blocks changed just before a reload are kept')
await page.context().close()

// Blocks' own Python with no blocks kept for it (from another computer, say): blocks where they write it again.
page = await visit({ board: 'codebot' })
const made = await page.evaluate(() => window.openCodeBot._blocksPython())
await page.evaluate(() => localStorage.removeItem('opencodebot.layouts.v1'))
await blank(page, 'none.py')
await put(page, 'made.py', made)
await open(page, 'made.py')
seen = await look(page, 'codebot')
check(seen.view === 'blocks' && seen.sent === made && seen.file === made, "a program blocks wrote, with no blocks kept for it, opens as blocks")
const changed = `${made}ok = False\nready = False\nif not ok and ready:\n    motors.enable(True)\n`
await blank(page, 'none.py')
await put(page, 'changed.py', changed)
await open(page, 'changed.py')
check(typed(await look(page, 'codebot'), changed), 'changed by hand into one they would write differently, it stays as typed')
// Renamed while another file is open: its blocks, places and all, go with it.
await blank(page, 'none.py')
await open(page, 'made.py')
const place = () => page.evaluate(() => { const at = window.openCodeBot.workspace.workspace.getTopBlocks(true)[0].getRelativeToSurfaceXY(); return `${Math.round(at.x)},${Math.round(at.y)}` })
await page.evaluate(() => window.openCodeBot.workspace.workspace.getTopBlocks(true)[0].moveBy(123, 45))
await page.evaluate(() => window.openCodeBot._save(false))
const placed = await place()
await blank(page, 'none.py')
await page.evaluate(() => window.openCodeBot._renameEntry('browser', 'made.py', 'renamed.py'))
await open(page, 'renamed.py')
check((await place()) === placed && (await look(page, 'codebot')).view === 'blocks', 'a file renamed while closed keeps its blocks')
// Blocks kept for a text they write differently now: the file is as it was, and they stay kept.
await page.evaluate(([python]) => {
  const app = window.openCodeBot
  const all = app._layouts()
  all['browser::old.py'] = { ...all['browser::renamed.py'], python }
  app._keepLayouts(all)
}, [changed])
await blank(page, 'none.py')
await put(page, 'old.py', changed)
await open(page, 'old.py')
check(typed(await look(page, 'codebot'), changed) && (await page.evaluate(() => window.openCodeBot._layouts()['browser::old.py'].blocks.blocks.blocks.length)) > 0, 'blocks that would now write something else are kept in the browser, and the file opens as Python')
await page.context().close()

// On a board that does not move, too: a block changed just before a reload is kept, and one only looked at changes no file.
page = await visit({ board: 'codex' })
const LEGS = 'from codex import *\n\nfor i in range(3):\n    print(f"leg {i}")\n'
await put(page, 'legs.py', LEGS)
await open(page, 'legs.py')
await page.waitForTimeout(1200)
await page.reload({ waitUntil: 'load' })
await ready(page)
await page.waitForTimeout(1200)
seen = await look(page, 'codex')
check(seen.view === 'blocks' && seen.file === LEGS, 'CodeX: blocks only looked at leave the file as typed, over a reload too')
await page.evaluate(() => {
  const app = window.openCodeBot
  app._holdSaves = 1
  app.workspace.workspace.getAllBlocks(false).find((b) => b.type === 'math_number').setFieldValue(77, 'NUM')
  app.workspace.save()
})
await page.reload({ waitUntil: 'load' })
await ready(page)
seen = await look(page, 'codex')
check(seen.view === 'blocks' && /77/.test(seen.sent) && /77/.test(seen.file), 'CodeX: a block changed just before a reload is kept')
// Two parts of one stack changed over: a change, though it is the same lines.
await put(page, 'order.py', 'from codex import *\n\nx = 1\nprint(x)\nif x == 1:\n    print("a")\n')
await open(page, 'order.py')
await page.evaluate(() => {
  const ws = window.openCodeBot.workspace.workspace
  const set = ws.getAllBlocks(false).find((b) => b.type === 'variables_set')
  const last = ws.getAllBlocks(false).find((b) => b.type === 'controls_if')
  set.unplug(true)
  last.nextConnection.connect(set.previousConnection)
})
seen = await look(page, 'codex')
check(seen.file === seen.sent && seen.file.indexOf('x = 1') > seen.file.indexOf('if x == 1'), 'CodeX: blocks put in another order are saved so')
await open(page, 'legs.py')
// From a version that kept no word of it, and with no blocks kept for the file: nothing says which is newer, so both are kept.
await put(page, 'legs.py', LEGS)
await page.evaluate((text) => {
  const app = window.openCodeBot
  app._holdSaves = 1
  const { file, ...older } = app.workspace.toProject()
  app.workspace.save = () => {}
  localStorage.setItem('opencodebot.project.v1', JSON.stringify(older))
  localStorage.removeItem('opencodebot.layouts.v1')
  localStorage.setItem('opencodebot.openFile.v1', JSON.stringify({ ...app.openFile, saved: text }))
}, LEGS)
await page.reload({ waitUntil: 'load' })
await ready(page)
await page.evaluate(() => window.openCodeBot._fileStarted)
seen = await look(page, 'codex')
const other = await page.evaluate(() => window.openCodeBot.stores.browser.read('legs-recovered.py').catch(() => null))
check(seen.path === 'legs.py' && seen.file === LEGS && /77/.test(other ?? ''), `where nothing says which is newer, the file and the blocks are both kept (${JSON.stringify([seen.path, seen.file === LEGS, !!other])})`)
await page.context().close()

// Nothing in the program yet, and blocks made before any board was picked: neither is typed.
page = await visit({ board: '' })
await page.evaluate(() => window.openCodeBot._save(false))
await page.evaluate(() => window.openCodeBot.workspace.workspace.clear())
await page.evaluate(() => window.openCodeBot._save(false))
await page.evaluate(() => localStorage.setItem('opencodebot.device.v1', 'codebot'))
await page.reload({ waitUntil: 'load' })
await ready(page)
check((await page.evaluate(() => window.openCodeBot.view)) === 'blocks', 'an empty program is not typed Python, once a board is picked')
await page.evaluate(async () => {
  const app = window.openCodeBot
  app.workspace.setTarget(null)
  app.workspace.workspace.clear()
  app.workspace.workspace.newBlock('controls_repeat_ext')
  await app._save(false)
  window.made = app.openFile.path
  app.workspace.setTarget('codebot')
  await app._openRef({ store: 'browser', path: 'other.py' }, { text: '' })
  await app._openRef({ store: 'browser', path: window.made }, { view: 'blocks' })
})
check((await page.evaluate(() => window.openCodeBot.view)) === 'blocks' && !(await look(page, 'codebot')).said.includes(SAID), 'nor are blocks made with no board picked')
await page.context().close()

// A mission's own program that its blocks write again, line for line, is blocks, however the student comes back to it.
const STEP = 'from botcore import *\nimport time\n\nmotors.enable(True)\n\nmotors.run(LEFT, 50)\ntime.sleep(1)\nmotors.run(LEFT, 0)\n'
const same = (seen) => seen.view === 'blocks' && seen.file === STEP && !seen.said.includes(SAID) && seen.sent.split('\n').filter((l) => l && !l.startsWith('#')).join() === STEP.split('\n').filter(Boolean).join()
page = await visit({ board: 'codebot' })
const mission = () => page.evaluate((code) => window.openCodeBot._missionFile({ folder: 'm', file: 'step.py', code, ours: [code] }), STEP)
await mission()
check(same(await look(page, 'codebot')), "a mission's own program that is the same in blocks opens as blocks, its file as the mission wrote it")
await page.click('#btn-view')
await page.click('#btn-view')
check(same(await look(page, 'codebot')), 'and to Python and back')
await page.reload({ waitUntil: 'load' })
await ready(page)
check(same(await look(page, 'codebot')), 'and after a reload')
await page.evaluate(() => window.openCodeBot.loadConverter())
await blank(page, 'none.py')
await open(page, 'm/step.py')
check(same(await look(page, 'codebot')), 'and opened again')
await page.evaluate(() => window.openCodeBot.workspace.workspace.clear())
await page.evaluate(() => window.openCodeBot.workspace.workspace.newBlock('controls_repeat_ext'))
await page.evaluate((code) => window.openCodeBot._loadProgram(code), STEP)
check(same(await look(page, 'codebot')), 'and started over')
await page.evaluate(() => window.openCodeBot._pickTarget('codebot'))
check(same(await look(page, 'codebot')), 'and with its board picked again')
// A block changed, and the page gone before its file was written.
await page.evaluate(() => {
  const app = window.openCodeBot
  app._holdSaves = 1
  app.workspace.workspace.getAllBlocks(false).find((b) => b.type === 'math_number').setFieldValue(77, 'NUM')
  app.workspace.save()
})
await page.reload({ waitUntil: 'load' })
await ready(page)
seen = await look(page, 'codebot')
check(seen.view === 'blocks' && /77/.test(seen.sent) && /77/.test(seen.file), "a block changed in a mission's program just before a reload is kept")
// The next chapter's own file carries on from the blocks on show, a loose one and all.
await page.evaluate(() => {
  const ws = window.openCodeBot.workspace.workspace
  ws.newBlock('controls_repeat_ext').moveBy(300, 400)
})
const onShow = await page.evaluate(() => window.openCodeBot._currentPython())
await page.evaluate(() => window.openCodeBot._missionFile({ folder: 'm', file: 'next.py', carry: true }))
seen = await look(page, 'codebot')
check(seen.path === 'm/next.py' && seen.view === 'blocks' && seen.file === onShow, 'a chapter that carries on from blocks is blocks')
await blank(page, 'none.py')
await put(page, 'mine.py', STEP)
await open(page, 'mine.py')
check(typed(await look(page, 'codebot'), STEP), 'the same program typed by a student stays as typed')
await page.context().close()

page = await visit({ board: 'codeair', lang: 'es' })
await put(page, 'vuelo.py', PROGRAMS[4][2])
await open(page, 'vuelo.py')
check(typed(await look(page, 'codeair'), PROGRAMS[4][2], 'Por ahora, este programa se queda en Python.'), 'and it is said in Spanish')

await browser.close()
server.close()
if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n${problems.join('\n')}`)
  process.exit(1)
}
console.log('\nTyped Python stays as typed.')
