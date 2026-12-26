/**
 * Nothing writes to a student's file until they edit it. A typed program is
 * opened, looked at as blocks, left, reloaded and opened again, each way there
 * is to get to blocks, and the file's text is compared, to the character.
 * Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { chromium } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const reachable = () => fetch(BASE, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false)
let server = null
if (!(await reachable())) {
  server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable()); i++) await new Promise((r) => setTimeout(r, 250))
}

let failed = 0
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}`)
  if (!ok) failed++
}

// Each holds something the blocks once wrote another way, spacing and all.
const PROGRAM = `# mine   (two  spaces)
import   time
x1 = 5; X1 = 1.0
total = [0] * 3

def step(n):
    total = n   # its own
    return total

def wait():
    while True:
        if x1 is None:
            continue
        if 0 < x1 < 10:
            break

for i in range( 3 ):
    print("a" , i)
else:
    print('done')


if not x1 and X1:
    print( total )
if x1 + 1 == "a":
    print(1)
while True:
    if x1 > 3:
        continue
    print("never")
`

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const visit = async () => {
  const context = await browser.newContext()
  await context.addInitScript(() => {
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.packs.v1', 'all')
    localStorage.getItem('opencodebot.device.v1') ?? localStorage.setItem('opencodebot.device.v1', 'generic')
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot?.openFile)
  await page.evaluate(() => window.openCodeBot.loadConverter())
  return { context, page }
}
const read = (page, path) => page.evaluate((path) => window.openCodeBot.stores.browser.read(path), path)
const view = (page) => page.evaluate(() => window.openCodeBot.view)
const settle = (page) => page.waitForTimeout(2500) // past the save that follows a change
const open = (page, path, options = {}) => page.evaluate(([path, options]) => window.openCodeBot._openRef({ store: 'browser', path }, options), [path, options])
const reload = async (page) => {
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot?.openFile)
  await settle(page)
}

/** On show as blocks: left alone, saved, another board picked, away and back, reloaded. */
async function untouched(page, path, text, how) {
  check((await view(page)) === 'blocks', `${how}: it is on show as blocks`)
  await settle(page)
  check((await read(page, path)) === text, `${how}: left alone, the file is as it was`)
  await page.keyboard.press('Control+s')
  await settle(page)
  check((await read(page, path)) === text, `${how}: saved, too`)
  await reload(page)
  check((await read(page, path)) === text, `${how}: and after a reload`)
  await page.evaluate(() => window.openCodeBot.workspace.setTarget('codex'))
  await settle(page)
  check((await read(page, path)) === text, `${how}: with another board picked`)
  await page.evaluate(() => window.openCodeBot.stores.browser.write('other.py', 'print(2)\n'))
  await open(page, 'other.py')
  await open(page, path)
  await settle(page)
  check((await read(page, path)) === text, `${how}: closed and opened again`)
  await page.click('#btn-view')
  check((await page.evaluate(() => window.openCodeBot._currentPython())) === text, `${how}: and its Python is what was typed`)
}

console.log('A file, opened')
{
  const { context, page } = await visit()
  await page.evaluate((text) => window.openCodeBot.stores.browser.write('typed.py', text), PROGRAM)
  await open(page, 'typed.py')
  await untouched(page, 'typed.py', PROGRAM, 'opened')
  await context.close()
}

console.log('Python typed, then the Blocks button')
{
  const { context, page } = await visit()
  await page.evaluate(() => window.openCodeBot.stores.browser.write('typed.py', '# mine\n'))
  await open(page, 'typed.py', {})
  if ((await view(page)) === 'blocks') await page.click('#btn-view')
  await page.waitForSelector('#python-editor .cm-content')
  await page.evaluate((text) => {
    const app = window.openCodeBot
    app.pythonEditor.value = text
    app.workspace.setPythonText(text)
  }, PROGRAM)
  await settle(page)
  check((await read(page, 'typed.py')) === PROGRAM, 'typed: saved as typed')
  await page.click('#btn-view')
  await untouched(page, 'typed.py', PROGRAM, 'the Blocks button')
  await context.close()
}

console.log('A mission’s file')
{
  const { context, page } = await visit()
  const made = await page.evaluate(async (code) => {
    const app = window.openCodeBot
    const ok = await app._missionFile({ folder: 'Missions', file: 'step.py', code })
    return ok && app.openFile.path
  }, PROGRAM)
  check(made === 'Missions/step.py', 'a step’s program is the open file')
  await untouched(page, 'Missions/step.py', PROGRAM, 'a mission step')
  await context.close()
}

if (fs.existsSync('src/share/link.js')) {
  console.log('A shared link')
  const { deflateSync } = await import('node:zlib')
  const { context, page } = await visit()
  await page.evaluate((hash) => { location.hash = hash }, `#share=1.${deflateSync(JSON.stringify({ b: 'codebot', m: 'blocks', f: [['shared.py', PROGRAM]] })).toString('base64url')}.end`)
  await page.waitForFunction(() => document.getElementById('modal').open)
  await page.click('#modal button[value="choice:open"]')
  await page.waitForFunction(() => window.openCodeBot.openFile?.path === 'shared.py')
  await untouched(page, 'shared.py', PROGRAM, 'a shared link')
  await context.close()
}

console.log('Left open by the version before, whose blocks said something else')
for (const place of ['browser', 'folder', 'edited']) {
  const { context, page } = await visit()
  // What that version left: the blocks of another reading of the file, and no word of where they came from.
  await page.evaluate(() => window.openCodeBot.stores.browser.write('typed.py', 'print("read wrong")\nif not (x1 and X1):\n    print(1)\n'))
  await open(page, 'typed.py')
  await settle(page)
  await page.evaluate((text) => window.openCodeBot.stores.browser.write('typed.py', text), PROGRAM)
  await page.goto(`${BASE}learn/packs/index.json`) // (the app's storage, without the app)
  await page.evaluate(([text, place]) => {
    const change = (key, edit) => {
      const value = JSON.parse(localStorage.getItem(key))
      edit(value)
      localStorage.setItem(key, JSON.stringify(value))
    }
    localStorage.removeItem('opencodebot.asTyped.v1')
    localStorage.removeItem('opencodebot.layouts.v1')
    change('opencodebot.project.v1', (project) => delete project.file)
    change('opencodebot.openFile.v1', (file) => Object.assign(file, { saved: text, store: place === 'folder' ? 'folder' : 'browser', folder: place === 'folder' ? 'Mine' : null }))
  }, [PROGRAM, place])
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot?.openFile)
  if (place === 'browser') {
    await settle(page)
    check((await read(page, 'typed.py')) === PROGRAM, 'the first visit since: the file is as it was')
    await untouched(page, 'typed.py', PROGRAM, 'since the update')
  } else {
    // Changed as the page closed, or in a folder not allowed again yet: changes may be in the blocks alone, so they are kept beside it.
    await settle(page)
    const now = await page.evaluate(async () => {
      const app = window.openCodeBot
      const kept = []
      for (const name of ['typed recovered.py', 'typed-recovered.py', 'typed_recovered.py']) if (await app.stores.browser.exists(name)) kept.push(await app.stores.browser.read(name))
      return { file: app.openFile, python: app._currentPython(), kept }
    })
    check(now.file.folder === (place === 'folder' ? 'Mine' : null) && now.file.saved === PROGRAM && now.python === PROGRAM, `${place}: the file’s own program is on show`)
    check(now.kept.length === 1 && now.kept[0].includes('read wrong'), `and the blocks that said something else are kept as a file (${now.kept.length})`)
  }
  await context.close()
}

console.log('A save while another file is on its way')
{
  const { context, page } = await visit()
  await page.evaluate(async (text) => {
    const app = window.openCodeBot
    await app.stores.browser.write('typed.py', text)
    await app.stores.browser.write('other.py', 'print(2)\n')
    await app._openRef({ store: 'browser', path: 'typed.py' })
    const load = app._librariesFor
    app._librariesFor = async (...args) => {
      await app._save(false)
      return load.apply(app, args)
    }
    await app._openRef({ store: 'browser', path: 'other.py' })
  }, PROGRAM)
  check((await read(page, 'typed.py')) === PROGRAM, 'the file being left is as it was')
  check((await read(page, 'other.py')) === 'print(2)\n', 'and so is the other')
  await context.close()
}

console.log('Another flavor of Python picked for the board')
{
  const { context, page } = await visit()
  const TICKS = 'import time\nt=time.ticks_ms() / 1000\nprint( t )\n'
  await page.evaluate((text) => window.openCodeBot.stores.browser.write('typed.py', text), TICKS)
  await open(page, 'typed.py')
  await settle(page)
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'CircuitPython').click())
  await settle(page)
  check((await page.evaluate(() => localStorage.getItem('opencodebot.flavor.v1'))) === 'circuitpython' && (await read(page, 'typed.py')) === TICKS, 'the file is as it was')
  await reload(page)
  await page.keyboard.press('Control+s')
  await settle(page)
  check((await read(page, 'typed.py')) === TICKS, 'and after a reload')
  await context.close()
}

console.log('No room left in the browser’s storage')
for (const [how, leave] of [['none at all', 1], ['too little for the typed text', 20000]]) {
  const { context, page } = await visit()
  const long = `# ${'n'.repeat(30000)}\n${PROGRAM}`
  await page.evaluate(async ([text, long]) => {
    await window.openCodeBot.stores.browser.write('before.py', text)
    await window.openCodeBot.stores.browser.write('typed.py', long)
  }, [PROGRAM, long])
  await open(page, 'before.py')
  await settle(page)
  await page.evaluate((leave) => {
    for (let n = 1 << 20, i = 0; n >= leave;) {
      try { localStorage.setItem(`fill${i++}`, 'x'.repeat(n)) } catch { n >>= 1 }
    }
  }, leave)
  await open(page, 'typed.py')
  await settle(page)
  await reload(page)
  await page.keyboard.press('Control+s')
  await settle(page)
  check((await read(page, 'typed.py')) === long, `${how}: the open file is as it was after a reload`)
  check((await read(page, 'before.py')) === PROGRAM, `${how}: and so is the one before`)
  await context.close()
}
{
  const { context, page } = await visit()
  await context.addInitScript(() => {
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'opencodebot.asTyped.v1') throw new DOMException('full', 'QuotaExceededError')
      return set.call(this, key, value)
    }
  })
  await reload(page)
  await page.evaluate((text) => window.openCodeBot.stores.browser.write('typed.py', text), PROGRAM)
  await open(page, 'typed.py')
  await untouched(page, 'typed.py', PROGRAM, 'its text not kept')
  await context.close()
}

console.log('Undo, with nothing changed')
{
  const { context, page } = await visit()
  await page.evaluate((text) => Promise.all([window.openCodeBot.stores.browser.write('typed.py', text), window.openCodeBot.stores.browser.write('other.py', 'print( 9 )\n')]), PROGRAM)
  await open(page, 'other.py')
  await settle(page)
  await open(page, 'typed.py')
  await page.waitForTimeout(500)
  await page.evaluate(() => { for (let i = 0; i < 6; i++) window.openCodeBot.workspace.workspace.undo(false) })
  await settle(page)
  check((await read(page, 'typed.py')) === PROGRAM && (await view(page)) === 'blocks', 'the file before does not come back into this one')
  await context.close()
}

console.log('And an edit is still saved')
{
  const { context, page } = await visit()
  await page.evaluate(() => window.openCodeBot.stores.browser.write('typed.py', 'print( 1 )\n'))
  await open(page, 'typed.py')
  await page.evaluate(() => {
    const block = window.openCodeBot.workspace.workspace.getAllBlocks(false).find((b) => b.type === 'math_number')
    block.setFieldValue(7, 'NUM')
  })
  await settle(page)
  check((await read(page, 'typed.py')).includes('print(7)'), 'a changed block goes in the file')
  await context.close()
}

await browser.close()
server?.kill()
console.log(failed ? `\n${failed} failed` : '\nAll good.')
process.exit(failed ? 1 : 0)
