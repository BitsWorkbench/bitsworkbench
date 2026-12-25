/**
 * CodeAIR's retired starter programs: the ones that flew as soon as they ran,
 * and the one that waited for button 0 but gave no beeps before the
 * propellers turned. Every one there ever was, as each version wrote it in
 * each language (fixtures/retired-codeair-starters.json), is replaced by
 * today's when it opens, whatever language it opens in. What Run then sends is
 * run in the simulator: three beeps after the press, then the propellers, and
 * never without them. Run after `npm run build`.
 */
import fs from 'node:fs'
import { chromium } from 'playwright'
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
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.addInitScript(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))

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
      await page.waitForFunction(() => window.openCodeBot._currentPython().includes('is_pressed'), null, { timeout: 8000 }).catch(() => {})
      const code = await sent()
      const label = `the starter of ${old.from} (${old.lang}), left open ${text ? 'as Python' : 'in blocks'}, opened in ${to}`
      check(/is_pressed[^]*speaker\.beep[^]*take_off/.test(code), `${label}: Run sends today's`)
      toRun.add(code)
    }
  }

  // A file opened from Files with no blocks kept for it: its Python alone, under every header.
  for (const [i, old] of RETIRED.entries()) {
    const file = await page.evaluate(async ({ old, path }) => {
      const app = window.openCodeBot
      await app.stores.browser.write(path, old.python)
      await app._openRef({ store: 'browser', path })
      await app._save(false)
      document.querySelectorAll('.toast button').forEach((b) => b.click())
      return app.stores.browser.read(path)
    }, { old, path: `old-${to}-${i}.py` })
    const code = await sent()
    check(file === code && /is_pressed[^]*speaker\.beep[^]*take_off/.test(code), `the file of ${old.from} (${old.lang}), opened in ${to}: Run sends today's, and the file holds it`)
    toRun.add(code)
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
