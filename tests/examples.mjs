/**
 * Starter projects: every example opens from the ⋯ menu, is a block program
 * for its board with no loose blocks, has a goal, turns into Python, and runs
 * in the simulator without an error. In Spanish too.
 * Run after `npm run build` (Node 24, for the simulator).
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'
import { runHeadless, haveFlight } from '../src/sim/headless.js'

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
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
const warnings = []
page.on('console', (m) => {
  if (m.type() === 'warning' || m.type() === 'error') warnings.push(m.text())
})

async function fresh(lang = 'en', device = 'codebot') {
  await page.goto(`${BASE}?device=loopback&lang=${lang}`, { waitUntil: 'networkidle' })
  await page.evaluate((device) => {
    localStorage.clear()
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.device.v1', device)
  }, device)
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  await page.evaluate(() => window.openCodeBot.loadConverter()) // Python to blocks, below (convert/load.js)
}

/** Open Learn on a board, with its other examples unfolded; returns every example it lists. */
async function openPicker(device) {
  if ((await page.getAttribute('#learn-drawer', 'data-open')) !== 'true') await page.click('#btn-learn')
  await page.waitForSelector('#learn-drawer[data-open="true"] .ex-boards')
  await page.click(`#learn-drawer [data-ex-device="${device}"]`)
  await page.evaluate(() => {
    const more = document.querySelector('#learn-drawer .ex-more')
    if (more) more.open = true
  })
  // The examples only: Learn lists mission packs below them, as cards too.
  return page.$$eval('#learn-drawer .ex-item[data-example]', (items) =>
    items.map((b) => ({
      id: b.dataset.example,
      title: b.querySelector('.ex-title').textContent,
      goal: b.querySelector('.ex-goal').textContent,
    })),
  )
}

/** Pick one example: it opens as a new file, never asking (the open file is kept). */
async function pick(id) {
  const was = await page.evaluate(() => window.openCodeBot.openFile?.path)
  await page.click(`#learn-drawer [data-example="${id}"]`)
  // The drawer goes at once; the example opens a moment later.
  await page.waitForFunction((was) => window.openCodeBot.openFile?.path !== was, was, { timeout: 5000 })
  return was
}

const programs = []
// Each board's starter program, the one a new project opens with, waits for button 0 too where it
// moves the board (checked in the simulator with the examples, below).
for (const device of ['codebot', 'codeair']) {
  await fresh('en', device)
  const starter = await page.evaluate(() => {
    const app = window.openCodeBot
    return { python: app._currentPython(), types: [...new Set(app.workspace.workspace.getAllBlocks(false).map((b) => b.type))] }
  })
  check(starter.types.length > 1, `${device}: a new project opens with its starter program`)
  programs.push({ device, label: `${device} starter program`, ...starter })
}
await fresh()

for (const device of ['codebot', 'codex', 'codeair']) {
  const list = await openPicker(device)
  check(list.length >= 5 && list.length <= 6, `${device}: 5 or 6 examples (${list.length})`)
  check(
    list.every((e) => e.title && e.goal && e.goal.length < 120),
    `${device}: each has a title and a one-line goal`,
  )
  const quick = await page.$$eval('#learn-drawer .ex-item[data-example]:not(.ex-more .ex-item)', (items) => items.map((b) => b.dataset.example))
  check(
    quick.length === 2 && quick.join() === list.slice(0, 2).map((e) => e.id).join(),
    `${device}: Learn shows its two easiest as quick starts, the rest folded away (${quick.join(' ')})`,
  )
  await page.keyboard.press('Escape')

  for (const ex of list) {
    warnings.length = 0
    await openPicker(device)
    const was = await pick(ex.id)
    const state = await page.evaluate(async (was) => {
      const app = window.openCodeBot
      const ws = app.workspace.workspace
      const tops = ws.getTopBlocks(false)
      return {
        target: app.workspace.targetId,
        file: app.openFile.path,
        kept: !was || (await app.stores.browser.exists(was)),
        saved: (await app.stores.browser.read(app.openFile.path)) === app._currentPython(),
        blocks: ws.getAllBlocks(false).length,
        types: [...new Set(ws.getAllBlocks(false).map((b) => b.type))],
        loose: tops.filter((b) => !['ocb_on_start', 'ocb_forever'].includes(b.type)).map((b) => b.type),
        python: app._currentPython(),
        mode: app.workspace.mode,
      }
    }, was)
    const label = `${device} "${ex.title}"`
    check(state.target === device && state.mode === 'blocks', `${label}: opens as blocks for ${device}`)
    check(/^[a-z0-9-]+\.py$/.test(state.file) && state.kept && state.saved, `${label}: a new file named for it (${state.file}), saved, and the last one kept`)
    check(state.blocks >= 3 && state.loose.length === 0, `${label}: ${state.blocks} blocks, none loose ${state.loose.join(' ')}`)
    check(warnings.length === 0, `${label}: loads without warnings ${warnings.slice(0, 2).join('; ')}`)
    check(/\S/.test(state.python) && !/\bpass\n?$/.test(state.python.trim()), `${label}: makes Python`)
    programs.push({ device, label, python: state.python, types: state.types })

    // Back from its Python, it is the same program: nothing lost, and the
    // same Python again.
    const back = await page.evaluate((py) => {
      const app = window.openCodeBot
      app._staysTyped = () => false // the converter itself, on every board
      const r = app.blocksFromPython(py)
      delete app._staysTyped
      if (!r.ok) return { line: r.line }
      app.workspace.replaceBlocks(r.state)
      return { python: app._currentPython() }
    }, state.python)
    const lines = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean)
    const lost = back.python ? lines(state.python).filter((l) => !lines(back.python).includes(l)) : ['(did not parse)']
    check(lost.length === 0, `${label}: back from Python, no line lost ${lost.slice(0, 2).join(' | ')}`)
    check(back.python === state.python, `${label}: back from Python, the same Python`)
  }
}

// Ordered easy to harder: each board starts with a plain sequence (no loops,
// choices or variables) and ends with a program that decides as it goes.
for (const device of ['codebot', 'codex', 'codeair']) {
  const mine = programs.filter((p) => p.device === device && !p.label.endsWith('starter program'))
  const first = mine[0].types.filter((t) => /^(controls_|variables_|math_change|ocb_forever)/.test(t))
  check(first.length === 0, `${device}: the first example is a plain sequence ${first.join(' ')}`)
  const last = mine.at(-1).types
  check(
    last.includes('controls_if') || last.includes('controls_whileUntil'),
    `${device}: the last example makes choices or waits for something`,
  )
}

// An example never asks: the program open stays in its own file.
await openPicker('codex')
await page.click('#learn-drawer [data-example="hello"]')
await page.waitForTimeout(300)
check(!(await page.evaluate(() => document.getElementById('modal')?.open)), 'opening an example over existing blocks does not ask')

// In Spanish the picker, the names and the words in the program are Spanish.
await fresh('es')
const es = await openPicker('codex')
check(es[0]?.title === 'Saluda', `Spanish titles (${es[0]?.title})`)
await pick('hello', es[0]?.title)
check(
  (await page.evaluate(() => window.openCodeBot._currentPython())).includes('¡Hola!'),
  'the program\'s own words are Spanish',
)

// The ⋯ menu holds only Help, About and Language: the examples are in Learn.
await page.keyboard.press('Escape')
await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()))
await page.click('#btn-menu')
const menu = await page.$$eval('#app-menu [data-action]', (items) => items.map((i) => i.dataset.action))
check(!menu.some((a) => ['examples', 'open', 'export-py', 'copy-py'].includes(a)), `the ⋯ menu leaves the examples and files to Learn and the file browser (${menu.join(', ')})`)
await page.keyboard.press('Escape')

await browser.close()
server?.kill()

// Each program runs in the simulator without an error.
console.log('in the simulator')
for (const p of programs) {
  if (p.device === 'codeair' && !haveFlight()) {
    console.log(`  skip  ${p.label} (no CodeAIR flight library: SIM_FLIGHT=1 npm run sim:flight)`)
    continue
  }
  // Button 0 pressed a second in: an example that drives or flies waits for it, still until then
  // (the program on a board runs again when it is switched on, on a desk too), and moves after.
  const at = { farthest: 0 }
  const where = (d) => {
    const s = d.snapshot()
    return { x: s.x, y: s.y, z: s.z ?? 0 }
  }
  const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
  const after = Array.from({ length: 27 }, (_, i) => ({ t: 1.5 + i * 0.25, fn: (w, d) => {
    at.farthest = Math.max(at.farthest, apart(at.press, where(d)))
    if (d.snapshot().motors === true) at.motorsAt ??= 1.5 + i * 0.25
  } }))
  const r = await runHeadless({
    kind: p.device,
    source: p.python,
    seconds: 8,
    inputs: [
      { t: 0.05, fn: (w, d) => (at.start = where(d)) },
      { t: 1, fn: (w, d) => { at.press = where(d); d.press(0, true) } },
      { t: 1.2, fn: (w, d) => d.press(0, false) },
      ...after,
    ],
  })
  check(!r.error, `${p.label} runs${r.error ? ': ' + r.error.name + ' ' + r.error.message + ' line ' + r.error.line : ''}`)
  const moves = p.types.some((t) => /^codebot_(drive|drive_for|motor)$|^codeair_(safe_flight|take_off)$/.test(t))
  if (moves && !r.error) {
    check(apart(at.start, at.press) < 0.005, `${p.label}: still until button 0 is pressed (moved ${(apart(at.start, at.press) * 100).toFixed(1)} cm)`)
    // A flight counts down first: 3 s from the press with its motors still off.
    if (p.device === 'codeair') {
      check(at.motorsAt === undefined || at.motorsAt - 1 > 2.5, `${p.label}: motors off for the countdown (on ${at.motorsAt === undefined ? 'never' : (at.motorsAt - 1).toFixed(2) + ' s'} after the press)`)
      // One edge on the button's wire, up again at once: the board remembers it as a press
      // (was_pressed). It must not start the motors.
      let flicker = false
      const f = await runHeadless({
        kind: p.device,
        source: p.python,
        seconds: 8,
        inputs: [
          { t: 1.013, fn: (w, d) => { d.press(0, true); d.press(0, false) } },
          ...Array.from({ length: 28 }, (_, i) => ({ t: 1.1 + i * 0.25, fn: (w, d) => (flicker ||= d.snapshot().motors === true) })),
        ],
      })
      check(!f.error && !flicker, `${p.label}: a flicker on button 0's wire does not start the motors`)
    }
    check(at.farthest > 0.05, `${p.label}: moves once button 0 is pressed (as far as ${(at.farthest * 100).toFixed(1)} cm)`)
    // And with no press, still the whole run, its motors off (a countdown or a take-off is slower than the second above).
    const still = { start: null, far: 0, motors: false }
    const q = await runHeadless({
      kind: p.device,
      source: p.python,
      seconds: 8,
      inputs: Array.from({ length: 32 }, (_, i) => ({
        t: 0.05 + i * 0.25,
        fn: (w, d) => {
          const now = where(d)
          still.start ??= now
          still.far = Math.max(still.far, apart(still.start, now))
          // CodeAIR says whether its motors are on; CodeBot's wheels turn.
          const s = d.snapshot()
          still.wheels ??= JSON.stringify(s.wheelAngle ?? null)
          if (s.motors === true || JSON.stringify(s.wheelAngle ?? null) !== still.wheels) still.motors = true
        },
      })),
    })
    check(!q.error && still.far < 0.005 && !still.motors, `${p.label}: without button 0, still all 8 seconds, motors off (moved ${(still.far * 100).toFixed(1)} cm${still.motors ? ', motors on' : ''})`)
  }
}

if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('\nAll good.')
