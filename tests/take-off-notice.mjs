/**
 * The words shown when a CodeAIR program opens whose propellers can start with
 * no warning beep: from this browser, a folder on the computer or a class, in
 * the blocks and the Python view, with either kind of line ending. Before a
 * Run, once each time it opens, with Run still there to press, and nothing in
 * the file changed. (What is judged, and how: take-off.mjs.) The class is a
 * stand-in store, as the browser sees one. Run after `npm run build`.
 */
import fs from 'node:fs'
import { chromium } from 'playwright'
import { preview } from './fixtures/preview.mjs'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const read = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
const EXAMPLES = read('codeair-flying-examples.json')
const STARTERS = read('retired-codeair-starters.json')

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}
const server = (await reachable(BASE)) ? null : await preview({ port: Number(new URL(BASE).port) || 4173 })
const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
context.on('page', (p) => p.on('pageerror', (e) => problems.push(`page error: ${e.message}`)))
await context.addInitScript(() => {
  if (!location.protocol.startsWith('http')) return
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('class-folder', { create: true })
})
let page
const start = async (lang = 'en') => {
  page ??= await context.newPage()
  await page.goto(`${BASE}?lang=${lang}`, { waitUntil: 'load' })
  await page.waitForFunction(() => !!window.openCodeBot?.openFile, null, { polling: 200 })
}
const NOTICE = '.toast-notice[data-kind="warn"]'
const shown = () => page.locator(NOTICE).count()

/** Put the files in a store and open the first; what is shown once Run is let go, what Run sent, and the file after it. */
const open = (kind, view, files) =>
  page.evaluate(async ({ kind, view, files, NOTICE }) => {
    const app = window.openCodeBot
    const store = app.stores[kind]
    for (const [path, text] of Object.entries(files)) await store.write(path, text)
    if (view === 'blocks' && app.workspace.mode === 'text') { // (from an empty file: the last program may be one that stays Python)
      await app.stores.browser.write('none.py', '')
      await app._openRef({ store: 'browser', path: 'none.py' }, { view: 'blocks' })
      document.querySelectorAll('.toast').forEach((x) => x.remove())
    }
    if (app.workspace.mode !== (view === 'python' ? 'text' : 'blocks')) await app._toggleView()
    if (view === 'python') await app.pythonEditor.load()
    const path = Object.keys(files)[0]
    const ok = await app._openRef({ store: kind, path })
    Object.defineProperty(app.device, 'targetId', { configurable: true, get: () => 'codeair' })
    let sent = null
    let before = null
    app.device.run = async (code) => ((sent = code), (before = document.querySelectorAll(NOTICE).length))
    const t = performance.now()
    await app._run()
    const waited = performance.now() - t
    await app._save(false)
    delete app.device.run
    delete app.device.targetId
    return { ok, sent, before, waited, after: document.querySelectorAll(NOTICE).length, file: await store.read(path), runs: !document.getElementById('btn-run').disabled, view: app.workspace.mode }
  }, { kind, view, files, NOTICE })

await start()
await page.evaluate(async () => {
  const app = window.openCodeBot
  await app._pickTarget('codeair')
  await app.stores.folder.pickFolder()
  // A class's files, as the page sees them: a store of its own, for the one who joined.
  const kept = new Map()
  app.stores.class = {
    name: 'Ana',
    list: async (dir) => [...kept.keys()].filter((p) => p.split('/').slice(0, -1).join('/') === dir).map((path) => ({ name: path.split('/').pop(), path, kind: 'file' })),
    read: async (p) => kept.get(p),
    write: async (p, text) => void kept.set(p, text),
    exists: async (p) => kept.has(p),
  }
  app.classroom ??= { flush: async () => {} }
  Object.defineProperty(app.classroom, 'who', { configurable: true, get: () => 'Ana' })
})

// The simulator is in: until it is, there is nothing to run on.
await page.waitForFunction(() => !document.getElementById('btn-run').disabled, null, { polling: 100, timeout: 60000 })

const windows = (text) => text.replace(/\n/g, '\r\n')
const old = EXAMPLES.filter((x) => x.lang === 'en' && x.example !== 'button' && x.from < '2026-12-22')
const today = EXAMPLES.filter((x) => x.lang === 'en' && x.from >= '2026-12-22')
const bare = (python) => python.split('\n').slice(2).join('\n').trim() // without its header
const starters = new Set(STARTERS.map((s) => bare(s.python)))
// Saved before Nov 17, with an import the blocks no longer write: only these stay Python in blocks (typed-stays.mjs), and every other one opens as blocks.
const stays = (python) => /^from colors import \*$/m.test(python)
let n = 0
for (const kind of ['folder', 'class', 'browser']) {
  for (const view of ['blocks', 'python']) {
    // In this browser an untouched starter is replaced instead (retired-starters.mjs), and "First hop" was the starter, word for word.
    const all = [...old.map((x) => [`"${x.example}" of ${x.from}`, x.python]), ...STARTERS.filter((s) => s.lang === 'en').map((s) => [`the starter of ${s.from}`, s.python])]
    const unwarned = all.filter(([, python]) => kind !== 'browser' || !starters.has(bare(python)))
    let right = 0
    for (const [what, python] of unwarned) {
      for (const text of [python, windows(python)]) {
        const r = await open(kind, view, { [`old_${n++}.py`]: text })
        const fine = r.ok && r.before === 1 && r.after === 1 && r.file === text && /take_off/.test(r.sent) && r.runs && r.view === (view === 'python' || stays(python) ? 'text' : 'blocks')
        if (fine) right++
        else check(false, `${what} from ${kind}, in ${view}${text === python ? '' : ', Windows line endings'}: ${JSON.stringify({ ...r, sent: r.sent?.length, file: r.file === text })}`)
      }
    }
    check(right === unwarned.length * 2, `${kind}, ${view}: ${right} of ${unwarned.length * 2} old programs told of before Run, once, sent all the same, and the file as it was`)
    let quiet = 0
    for (const { python } of today) if ((await open(kind, view, { [`new_${n++}.py`]: python })).after === 0) quiet++
    check(quiet === today.length, `${kind}, ${view}: today's ${today.length} flying examples, which beep, are not`)
  }
}

// A program of the student's own that beeps in their safety.py, beside it.
const SAFETY = 'from codeair import *\ndef warn():\n    speaker.beep(660, 100)\n'
const MINE = 'from codeair import *\nfrom flight import *\nfrom safety import warn\n\nwarn()\nfly.take_off(0.4)\nfly.land()\n'
for (const kind of ['folder', 'class', 'browser']) {
  check((await open(kind, 'python', { 'one/mine.py': MINE, 'one/safety.py': SAFETY })).after === 0, `${kind}: a beep in the program's own safety.py counts`)
  check((await open(kind, 'python', { 'two/mine.py': MINE })).after === 1, `${kind}: with no safety.py there, it is told of`)
}

// The flight missions, with the student's own safety.py beside them: they beep, so none is told of.
const codes = read('../../public/learn/packs/FLY.json').missions.flatMap((m) => (m.flow || []).map((s) => s.code || '')).filter((c) => /take_off|motorPowerSet/.test(c) && !/TODO: Imports/.test(c))
const safety = codes.find((c) => c.startsWith('"""Safety Module')) || read('../../public/learn/packs/FLY.json').missions.flatMap((m) => m.flow || []).find((s) => s.code?.startsWith('"""Safety Module'))?.code
if (!codes.length) console.log('  --  no mission here flies: the flight missions are not tried')
for (const view of codes.length ? ['blocks', 'python'] : []) {
  let quiet = 0
  for (const code of codes) for (const text of [code, windows(code)]) if ((await open('folder', view, { [`m${n++}/mission.py`]: text, ...(safety ? { [`m${n - 1}/safety.py`]: safety } : {}) })).after === 0) quiet++
  check(quiet === codes.length * 2, `${view}: ${quiet} of ${codes.length * 2} programs of the flight missions not told of`)
}

// A mission's step still to finish, its imports not written: told of, with what to do, and quiet once safety.py is imported.
const unfinished = read('../../public/learn/packs/FLY.json').missions.flatMap((m) => (m.flow || []).map((s) => s.code || '')).filter((c) => /take_off/.test(c) && /TODO: Imports/.test(c))
for (const code of unfinished) {
  const told = (await open('folder', 'python', { [`u${n}/ceiling.py`]: code, [`u${n}/safety.py`]: safety })).after
  const words = told && (await page.textContent(`${NOTICE} .toast-detail`))
  n++
  const imported = code.replace(/pass +# TODO: Imports/, 'from codeair import *\nfrom flight import *\nfrom safety import button_arm')
  const then = (await open('folder', 'python', { [`u${n}/ceiling.py`]: imported, [`u${n}/safety.py`]: safety })).after
  n++
  check(told === 1 && /safety\.py/.test(words) && imported !== code && then === 0, `a mission's step with its imports still to write: told of, to import safety.py, and not once it does (${told}, ${then})`)
}

// Once each time it opens: closed, it stays closed through edits, saves and Runs, and comes back with the file.
const square = old.find((x) => x.example === 'square').python
await open('browser', 'python', { 'square.py': square })
await page.click(`${NOTICE} button`)
check((await shown()) === 0, 'OK closes it')
await page.locator('.cm-content').focus()
await page.keyboard.type('# mine')
await page.waitForTimeout(1500)
await page.evaluate(async () => {
  const app = window.openCodeBot
  await app._toggleView()
  await app._judgeOpen()
})
check((await shown()) === 0, 'and it does not come back for the same opening')
await open('browser', 'blocks', { 'beeps.py': today[0].python })
check((await open('browser', 'blocks', { 'square.py': square })).after === 1, 'opened again, it is told of again')
await open('browser', 'blocks', { 'beeps.py': today[0].python })
check((await shown()) === 0, 'another program opened, the words of the last one go')

// Left open, and the page opened again, in the student's language.
await open('browser', 'python', { 'square.py': square })
await start('es')
await page.waitForSelector(NOTICE)
check((await page.textContent(`${NOTICE} .toast-emoji`)) === '💛', 'with the emoji of a warning')
check((await page.textContent(`${NOTICE} .toast-title`)).includes('sin un pitido') && (await shown()) === 1, 'the page opened again with it: told of, once, in Spanish')

// A folder is not read after a reload until it is allowed again: what it holds is not guessed at.
const again = async (files) => {
  await start()
  await page.evaluate(async () => {
    await window.openCodeBot._pickTarget('codeair')
    await window.openCodeBot.stores.folder.pickFolder()
  })
  await open('folder', 'python', files)
  await start()
  await page.waitForTimeout(2000)
  const before = await shown()
  const back = await page.evaluate(async () => {
    const app = window.openCodeBot
    const folder = await app._storeFor(app.openFile, true) // as Save, or Allow in the files panel
    await app._opening
    return !!folder
  })
  return [before, back, await shown()].join()
}
let told = await again({ 'three/mine.py': MINE, 'three/safety.py': SAFETY })
check(told === '0,true,0', `folder, the page opened again: its safety.py beeps, so it is not told of, before the folder is allowed or after (${told})`)
told = await again({ 'four/mine.py': MINE })
check(told === '0,true,1', `folder, the page opened again: no safety.py there, told of once the folder is allowed (${told})`)
told = await again({ 'five/square.py': square })
check(told === '1,true,1', `folder, the page opened again: with no file of its own imported, told of at once (${told})`)
await page.evaluate(() => window.openCodeBot._pickTarget('codebot'))
check((await shown()) === 0, 'another board picked, the words go')

// An old starter in a project file, opened while a folder's file is: its new file goes in the folder, where a starter is not replaced, so it is told of.
await start()
await page.evaluate(async () => {
  await window.openCodeBot._pickTarget('codeair')
  await window.openCodeBot.stores.folder.pickFolder()
})
await open('folder', 'blocks', { 'six/beeps.py': today[0].python })
const project = await page.evaluate(async ({ blocks }) => {
  const app = window.openCodeBot
  await app._importFile(new File([JSON.stringify({ device: 'codeair', blocks })], 'old.json'))
  await app._opening
  return app.openFile.store
}, STARTERS[0])
check(project === 'folder' && (await shown()) === 1, `an old starter's project file, opened into a folder: told of (${project})`)

// Under another board it cannot fly: told of once CodeAIR is the board.
await start()
await open('browser', 'blocks', { 'beeps.py': today[0].python })
const under = await page.evaluate(async ({ square, NOTICE }) => {
  const app = window.openCodeBot
  const count = () => document.querySelectorAll(NOTICE).length
  await app._pickTarget('codebot')
  const follow = app._followBoard
  app._followBoard = () => null // what it does with another board on USB
  await app.stores.browser.write('usb.py', square)
  await app._openRef({ store: 'browser', path: 'usb.py' })
  app._followBoard = follow
  await app._opening
  // Saved there, it carries CodeBot's name.
  app.workspace.dirty = true
  await app._save(false)
  const saved = await app.stores.browser.read('usb.py')
  const was = count()
  app._adoptConnectedTarget('codeair')
  await app._opening
  return [was, count(), saved.match(/# Device: .*/)?.[0]]
}, { square, NOTICE })
check(under[0] === 0 && under[1] === 1, `opened and saved under CodeBot, then CodeAIR plugged in: told of then (${under})`)

await browser.close()
server?.close()
if (problems.length) {
  console.log('\nFAILURES:')
  for (const p of problems) console.log(` - ${p}`)
  process.exit(1)
}
console.log('\nAll good.')
