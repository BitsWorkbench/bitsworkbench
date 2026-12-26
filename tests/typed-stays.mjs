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
    await app._save(false)
    app.workspace.save()
    return app.view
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
        await window.openCodeBot._save(false)
        window.openCodeBot.workspace.save()
        return window.openCodeBot.view
      })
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
