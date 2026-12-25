/**
 * CodeAIR's retired starter programs: the ones that flew as soon as they ran,
 * and the one that waited for button 0 but gave no beeps before the
 * propellers turned. Every one there ever was, as each version wrote it in
 * each language (fixtures/retired-codeair-starters.json), is replaced by
 * today's when it opens, whatever language it opens in. What Run then sends is
 * run in the simulator: three beeps after the press, then the propellers, and
 * never without them. In a second tab too, which only shows the program, and
 * when Run comes the moment the page is there. And when it was opened under
 * another board, or comes in a project file. (Not among them: a step inside
 * one pull request, Dec 13, with the button and no words, never published.)
 * Run after `npm run build`.
 */
import fs from 'node:fs'
import { chromium } from 'playwright'
import en from '../src/i18n/en.js'
import es from '../src/i18n/es.js'
import { preview } from './fixtures/preview.mjs'
import { runHeadless, haveFlight } from '../src/sim/headless.js'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const RETIRED = JSON.parse(fs.readFileSync(new URL('./fixtures/retired-codeair-starters.json', import.meta.url), 'utf8'))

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
await context.addInitScript(() => location.protocol.startsWith('http') && localStorage.setItem('opencodebot.welcome.v1', 'off')) // (a new page is about:blank first)

let page = await context.newPage()
const openIn = async (lang) => {
  // Not `networkidle`: the simulator, on by itself, may still be fetching the board.
  await page.goto(`${BASE}?lang=${lang}`, { waitUntil: 'load' })
  await page.waitForFunction(() => !!window.openCodeBot?.openFile)
}
/** What pressing Run sends to the board. */
const sent = () =>
  page.evaluate(async () => {
    const app = window.openCodeBot
    let code = null
    Object.defineProperty(app.device, 'targetId', { configurable: true, get: () => 'codeair' })
    app.device.run = async (source) => (code = source)
    await app._run()
    delete app.device.run
    delete app.device.targetId
    return code
  })

const program = (python) => python.split('\n').slice(2).join('\n') // without its header
const programs = [...new Map(RETIRED.map((r) => [program(r.python), r])).values()]
check(RETIRED.length === 16 && programs.length === 5, `${RETIRED.length} retired starters, ${programs.length} different programs`)
const toRun = new Set()
// The names a file's `# Device:` line can have: each one there is now must be among those it knows.
const known = fs.readFileSync(new URL('../src/workspace/workspace.js', import.meta.url), 'utf8').match(/const BOARD_NAMES = \[[^\]]*\]/)?.[0] ?? ''
const names = [en, es].flatMap((words) => Object.entries(words).filter(([key]) => key.endsWith('.fullName')).map(([, name]) => name))
check(names.length > 8 && names.every((name) => known.includes(`'${name}'`)), `all ${names.length} names of boards are known on a program`)

// Left open by an earlier visit, in blocks or as Python, then the page opened again.
for (const to of ['en', 'es']) {
  for (const old of programs) {
    for (const text of [false, true]) {
      await openIn(old.lang)
      await page.evaluate(async ({ old, text }) => {
        const app = window.openCodeBot
        app.workspace.setTarget('codeair')
        app.workspace.setMode('blocks')
        app.workspace.loadProject({ device: 'codeair', blocks: old.blocks })
        if (text) app.workspace.setMode('text', old.python)
        await app._save(true)
        app.workspace.save()
        await app.stores.browser.write(app.openFile.path, old.python) // as that version wrote it
      }, { old, text })
      await openIn(to)
      const code = await sent()
      const label = `the starter of ${old.from} (${old.lang}), left open ${text ? 'as Python' : 'in blocks'}, opened in ${to}`
      check(/is_pressed[^]*speaker\.beep[^]*take_off/.test(code), `${label}: Run sends today's`)
      toRun.add(code)
    }
  }

  // A file opened from Files with no blocks kept for it: its Python alone, under every header.
  // Shown in blocks and as Python, whichever view is on; and as another program may have left its line endings.
  const files = RETIRED.flatMap((old) => ['blocks', 'text'].map((view) => ({ old, view, python: old.python })))
  for (const old of programs) {
    for (const view of ['blocks', 'text']) {
      files.push({ old, view, python: old.python.replace(/\n/g, '\r\n'), ends: ', with Windows line endings' })
      files.push({ old, view, python: old.python.trimEnd(), ends: ', without its last newline' })
    }
  }
  for (const [i, { old, view, python, ends = '' }] of files.entries()) {
    const file = await page.evaluate(async ({ old, path, view }) => {
      const app = window.openCodeBot
      app.workspace.setMode(view, view === 'text' ? '' : undefined)
      if (view === 'text') await app.pythonEditor.load() // the text box before it takes a file its own way
      await app.stores.browser.write(path, old.python)
      await app._openRef({ store: 'browser', path })
      await app._save(false)
      document.querySelectorAll('.toast button').forEach((b) => b.click())
      return app.stores.browser.read(path)
    }, { old: { python }, path: `old-${to}-${i}.py`, view })
    const code = await sent()
    check(file === code && /is_pressed[^]*speaker\.beep[^]*take_off/.test(code), `the file of ${old.from} (${old.lang})${ends}, opened in ${to} ${view === 'text' ? 'as Python' : 'in blocks'}: Run sends today's, and the file holds it`)
    toRun.add(code)
  }
}

// A second tab, which only shows what the first has saved: the first tab's program is put back as it was.
for (const old of programs) {
  await openIn('en')
  await page.evaluate(async (old) => {
    const app = window.openCodeBot
    await app._opening
    app.workspace.setTarget('codeair')
    app.workspace.setMode('blocks')
    app.workspace.loadProject({ device: 'codeair', blocks: old.blocks })
    await app._save(true)
    app.workspace.save()
    await app.stores.browser.write(app.openFile.path, old.python)
  }, old)
  const first = page
  page = await context.newPage()
  await openIn('en')
  const code = await sent()
  const shows = await page.evaluate(() => window.openCodeBot._readOnly)
  const file = await first.evaluate(() => window.openCodeBot.stores.browser.read(window.openCodeBot.openFile.path))
  check(shows && /is_pressed[^]*speaker\.beep[^]*take_off/.test(code) && file === old.python, `the starter of ${old.from} (${old.lang}) in a second tab, only shown: Run sends today's, and the file is not written`)
  toRun.add(code)
  await page.close()
  page = first
}

// Opened while another board is on USB, so not judged for CodeAIR: it gives way when CodeAIR is the board, plugged in or picked.
await openIn('en')
for (const old of programs) {
  for (const how of ['plugged in', 'picked']) {
    const waiting = await page.evaluate(async ({ old, path }) => {
      const app = window.openCodeBot
      app.workspace.setMode('blocks')
      await app._pickTarget('codebot')
      const follow = app._followBoard
      app._followBoard = () => null // what it does with another board on USB
      await app.stores.browser.write(path, old.python)
      await app._openRef({ store: 'browser', path })
      app._followBoard = follow
      return app.workspace.targetId === 'codebot' && /take_off/.test(app._currentPython()) && !/is_pressed/.test(app._currentPython())
    }, { old, path: `usb-${old.lang}-${old.from}-${how}.py`.replace(/[^\w.-]/g, '_') })
    const code = await page.evaluate(async (how) => {
      const app = window.openCodeBot
      const picked = how === 'picked' ? app._pickTarget('codeair') : app._adoptConnectedTarget('codeair')
      await picked
    }, how).then(sent)
    check(waiting && /is_pressed[^]*speaker\.beep[^]*take_off/.test(code), `the starter of ${old.from} (${old.lang}), opened under CodeBot, then CodeAIR ${how}: Run sends today's`)
    toRun.add(code)
  }
}

// The board really swapped, as USB does it. Nobody edits the program, so its file stays as it was on the way; and the
// same with a file an earlier version saved under the other board, which wrote that board's name on it.
await page.close()
page = await context.newPage()
const plugIn = (board, wait) =>
  page.evaluate(async ({ board, wait }) => {
    const app = window.openCodeBot
    if (app.device.isConnected) await app.device.disconnect()
    app.device.board.board = board
    await app.device.connect()
    await new Promise((resolve) => setTimeout(resolve, wait))
    await app._save(false)
  }, { board, wait })
for (const [i, { old, name }] of programs.flatMap((old) => ['', 'CodeBot CB3', 'CodeX handheld'].map((name) => ({ old, name }))).entries()) {
  const python = name ? old.python.replace(/^# Device: .*$/m, `# Device: ${name}`) : old.python
  for (const way of ['codebot, codex', 'codebot, then the page opened again']) {
    const load = async (board) => {
      await page.goto(`${BASE}?lang=en&device=loopback&board=${board}`, { waitUntil: 'load' })
      await page.waitForFunction(() => !!window.openCodeBot?.openFile, null, { polling: 200 })
    }
    await load('codebot')
    await plugIn('codebot', 100)
    const path = `swap-${i}-${way.length}.py`
    await page.evaluate(async ({ python, path }) => {
      const app = window.openCodeBot
      if (app.workspace.mode === 'text') await app._toggleView()
      await app.stores.browser.write(path, python)
      await app._openRef({ store: 'browser', path })
    }, { python, path })
    await page.waitForTimeout(1200)
    if (way === 'codebot, codex') await plugIn('codex', 1200)
    else await load('codebot')
    await page.waitForTimeout(1200) // time for a save, had there been one
    const under = await page.evaluate((path) => window.openCodeBot.stores.browser.read(path), path)
    await plugIn('codeair', 0)
    const code = await sent()
    const label = `the starter of ${old.from} (${old.lang})${name && `, saved under ${name}`}, on USB ${way}, then CodeAIR`
    check(under === python, `${label}: its file was not written on the way`)
    check(/is_pressed[^]*speaker\.beep[^]*take_off/.test(code), `${label}: Run sends today's`)
    toRun.add(code)
  }
}
await page.close()
page = await context.newPage()
await openIn('en')

// A project file from before files were Python, with Run at once, while its new file is still being written.
for (const old of programs) {
  const imported = await page.evaluate(async (old) => {
    const app = window.openCodeBot
    const store = app.stores.browser
    const write = store.write.bind(store)
    let writing
    const began = new Promise((resolve) => (writing = resolve))
    store.write = async (...a) => {
      writing()
      await new Promise((resolve) => setTimeout(resolve, 300))
      return write(...a)
    }
    window.importing = app._importFile(new File([JSON.stringify({ device: 'codeair', blocks: old.blocks })], 'old.json')).finally(() => delete store.write)
    await began
    return !!app.openFile
  }, old)
  const code = await sent()
  await page.evaluate(() => window.importing)
  check(imported && /is_pressed[^]*speaker\.beep[^]*take_off/.test(code), `the starter of ${old.from} (${old.lang}) in a project file, Run while it opens: Run sends today's`)
  toRun.add(code)
}

// CodeAIR already on USB, and an old starter opened that is saved for another board, or opened while the
// page was on another board's program: judged for the one it will run on.
await page.close()
page = await context.newPage()
await page.goto(`${BASE}?lang=en&device=loopback&board=codeair`, { waitUntil: 'load' })
await page.waitForFunction(() => !!window.openCodeBot?.openFile, null, { polling: 200 })
await plugIn('codeair', 300)
for (const old of programs) {
  for (const device of ['codebot', 'codex', 'generic']) {
    for (const typed of [false, true]) {
      await page.evaluate(({ old, device, typed }) => window.openCodeBot._importFile(new File([JSON.stringify({ device, blocks: old.blocks, ...(typed ? { mode: 'text', python: old.python } : {}) })], 'old.json')), { old, device, typed })
      const code = await sent()
      check(/is_pressed[^]*speaker\.beep[^]*take_off/.test(code), `the starter of ${old.from} (${old.lang}) in a project file for ${device}, ${typed ? 'as Python' : 'in blocks'}, CodeAIR on USB: Run sends today's`)
    }
  }
  await page.evaluate(async (old) => {
    const app = window.openCodeBot
    app.workspace.setTarget('codebot') // as an example for CodeBot leaves it
    await app.stores.browser.write('beside.py', old.python)
    await app._openRef({ store: 'browser', path: 'beside.py' })
  }, old)
  const code = await sent()
  check(/is_pressed[^]*speaker\.beep[^]*take_off/.test(code), `the starter of ${old.from} (${old.lang}) as a file, after a program for CodeBot, CodeAIR on USB: Run sends today's`)
}
// A board on USB that the editor has no blocks for is not followed.
{
  const other = await context.newPage()
  await other.goto(`${BASE}?lang=en&device=loopback&board=codebot_cb2`, { waitUntil: 'load' })
  await other.waitForFunction(() => !!window.openCodeBot?.openFile, null, { polling: 200 })
  const [on, board] = await other.evaluate(async () => {
    const app = window.openCodeBot
    app.workspace.setTarget('codebot')
    await app.device.connect()
    app._followBoard('print(1)\n')
    return [app.device.targetId, app.workspace.targetId]
  })
  check(on === 'codebot_cb2' && board === 'codebot', `a board on USB with no blocks here (${on}): the page stays on ${board}`)
  await other.close()
}
// A file that names no board is for the one on USB too; and blocks of another board are named, when their project is.
{
  const [board, words] = await page.evaluate(async () => {
    const app = window.openCodeBot
    app.workspace.setTarget('codebot')
    await app.stores.browser.write('plain.py', 'from flight import *\nfly.take_off(0.4)\nfly.land()\n')
    await app._openRef({ store: 'browser', path: 'plain.py' })
    const board = app.workspace.targetId
    document.querySelectorAll('.toast').forEach((x) => x.remove())
    if (app.workspace.mode === 'text') await app._toggleView()
    const blocks = { blocks: { languageVersion: 0, blocks: [{ type: 'ocb_on_start', x: 60, y: 60, inputs: { DO: { block: { type: 'codebot_leds_all', fields: { ON: '0xFF' } } } } }] } }
    await app._importFile(new File([JSON.stringify({ device: 'codebot', blocks })], 'leds.json'))
    return [board, [...document.querySelectorAll('.toast')].map((x) => x.textContent).join(' | ')]
  })
  check(board === 'codeair', `a file that names no board, after a program for CodeBot, CodeAIR on USB: for ${board}`)
  check(/CodeBot/.test(words), `a CodeBot project with CodeAIR on USB: its blocks are named (${words.replace(/\s+/g, ' ')})`)
}
await page.close()
page = await context.newPage()
await openIn('en')

// The student's: a word of it changed, and it stays, in either view.
await openIn('en')
for (const old of programs.filter((o) => o.python.includes('was_pressed'))) {
  for (const view of ['blocks', 'text']) {
    const mine = old.python.replace(' as rec', '')
    const file = await page.evaluate(async ({ mine, view, path }) => {
      const app = window.openCodeBot
      app.workspace.setMode(view, view === 'text' ? '' : undefined)
      await app.stores.browser.write(path, mine)
      await app._openRef({ store: 'browser', path })
      await app._save(false)
      return app.stores.browser.read(path)
    }, { mine, view, path: `mine-${old.lang}-${view}.py` })
    check(file === mine, `the starter of ${old.from} (${old.lang}) with ' as rec' taken out, ${view === 'text' ? 'as Python' : 'in blocks'}, is the student's, and stays`)
  }
}

// Today's own, saved in either language and opened in the other: nothing to replace, and it beeps too.
for (const [from, to] of [['en', 'es'], ['es', 'en']]) {
  await openIn(from)
  await page.evaluate(async () => {
    const app = window.openCodeBot
    await app._pickTarget('codex')
    app.workspace.clear()
    await app._pickTarget('codeair')
    await app._save(true)
    app.workspace.save()
  })
  const was = await sent()
  await openIn(to)
  const now = await sent()
  toRun.add(now)
  check(was && now === was.replace(/# Device: .*/, now.match(/# Device: .*/)[0]), `today's starter saved in ${from} opens in ${to} as it was`)
}
await browser.close()
server?.close()

/** One run, button 0 as `presses` says ([seconds, down]): when each beep began and when the motors first turned. */
async function fly(source, presses) {
  const r = await runHeadless({ kind: 'codeair', source, seconds: 8, traceEveryMs: 10, inputs: presses.map(([t, down]) => ({ t, fn: (w, d) => d.press(0, down) })) })
  const beeps = r.trace.filter((s, i) => s.tone && !r.trace[i - 1]?.tone).map((s) => s.t)
  return { error: r.error, beeps, motors: r.trace.find((s) => s.motors === true)?.t ?? null }
}
check(toRun.size > 0 && !toRun.has(null), 'Run sent a program every time')
toRun.delete(null)
const beepsFirst = (r, press) => !r.error && r.motors !== null && r.beeps.filter((t) => t >= press && t < r.motors).length === 3 && r.motors - r.beeps[0] > 2.5

if (!haveFlight()) console.log('  skip  the flights (no CodeAIR flight library: SIM_FLIGHT=1 npm run sim:flight)')
else {
  const say = (r) => `beeps at ${r.beeps.map((t) => t.toFixed(1)).join(', ') || 'none'}, propellers at ${r.motors?.toFixed(1) ?? 'never'}`
  for (const [i, code] of [...toRun].entries()) {
    const label = `program ${i + 1} of ${toRun.size} that Run sent`
    const pressed = await fly(code, [[1, true], [1.2, false]])
    check(beepsFirst(pressed, 1), `${label}: button 0 pressed at 1 s, three beeps, then the propellers (${say(pressed)})`)
    const held = await fly(code, [[0, true]])
    check(beepsFirst(held, 0), `${label}: button 0 held down from the start, the same (${say(held)})`)
    const none = await fly(code, [])
    check(!none.error && none.motors === null, `${label}: no press, no propellers`)
  }
  // The check itself tells: the retired ones do turn the propellers with no beeps.
  for (const old of programs) {
    const r = await fly(old.python, [[1, true], [1.2, false]])
    check(r.motors !== null && !beepsFirst(r, 1), `the starter of ${old.from} (${old.lang}) as it was: no beeps first (${say(r)})`)
  }
}

if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('\nAll good.')
