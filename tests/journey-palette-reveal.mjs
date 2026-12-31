/**
 * A step's palette place is scrolled into sight (on a phone, a palette's
 * categories and a category's blocks run under their fold). On a Pixel 7, in
 * blocks, with CodeX:
 *
 *   - a step on "break out of loop", the last of Loops' blocks: its category
 *     opens and its blocks scroll until the block is in sight, and the step
 *     points at the block, not at the category;
 *   - the student scrolls it back under the fold: it comes back up;
 *   - a step on a category under the categories' fold: they scroll until it
 *     is whole in sight, clear of the buttons over their foot, and the step
 *     points at it.
 *
 * Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium, devices } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4223'
const URL = process.env.OCB_URL || `http://localhost:${PORT}/`

async function reachable(url) {
  try { return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok } catch { return false }
}
async function ensureServer() {
  if (await reachable(URL)) return null
  // its own process group, so stopping it stops vite and not only npx
  const proc = spawn('npx', ['vite', 'preview', '--port', PORT, '--strictPort'], { stdio: 'ignore', detached: true })
  const server = { kill: () => { try { process.kill(-proc.pid) } catch { /* gone */ } } }
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250))
    if (await reachable(URL)) return server
  }
  server.kill()
  throw new Error(`Nothing is serving ${URL}; run \`npm run build\` first.`)
}
const server = await ensureServer()
process.on('exit', () => server?.kill())

const problems = []
function check(ok, label) {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}
const show = (b) => (b ? `${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}x${Math.round(b.h)}` : 'none')
/** Is box a whole inside box b, to a pixel? */
const inside = (a, b) => !!a && !!b && a.y >= b.y - 1 && a.y + a.h <= b.y + b.h + 1

const HEADER = 'from codex import *\nimport time\n\n'
const pack = JSON.parse(readFileSync(new globalThis.URL('../public/learn/packs/LCX.json', import.meta.url), 'utf8'))
pack.id = 'PALETTE_REVEAL'
pack.title = 'Palette places in sight'
pack.missions = pack.missions.slice(0, 1)
const journey = pack.missions[0].flow.find((f) => f.type === 'journey')
const STEPS = [
  { id: 'P_break', goal: 'Break out', say: 'From **Loops**, drag **break out of loop** into the loop.', point: 'palette-item:break', palette: 'loops', to: 'after:time.sleep(...)', do: { order: ['time.sleep(...)', 'break'] } },
  { id: 'P_btn', goal: 'Button A', say: 'From **Sensors**, drag **button A was pressed** under the wait.', point: 'palette-item:buttons.was_pressed(...)', palette: 'sensors', to: 'after:time.sleep(...)', do: { order: ['time.sleep(...)', 'buttons.was_pressed(...)'] } },
  { id: 'P_cat', goal: 'Open the last one', say: 'Open this category.', point: 'palette:LAST', do: { order: ['time.sleep(...)', 'print(...)'] } },
]
journey.chapters = [{ ...journey.chapters[0], id: 'P_C0', title: 'Palette', code: `${HEADER}while True:\n    time.sleep(1)\n`, steps: STEPS }]

const browser = await chromium.launch()
const context = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block' })
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.addInitScript(([board, id]) => {
  if (sessionStorage.getItem('palette-reveal')) return
  sessionStorage.setItem('palette-reveal', '1')
  localStorage.clear()
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.packs.v1', 'all')
  localStorage.setItem('opencodebot.device.v1', board)
  localStorage.setItem('opencodebot.learn.runOn.v1', JSON.stringify({ [id]: 'sim' }))
}, [pack.board, pack.id])
await page.goto(URL, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.evaluate(() => window.openCodeBot.loadConverter())
const text = JSON.stringify(pack)
await page.evaluate(async (text) => {
  const learn = window.openCodeBot.learn
  await learn.library.add(text)
  await learn.open(JSON.parse(text).id)
  await learn._beginMission(0)
}, text)
const choose = async () => {
  const asked = await page.$('#modal[open] button[value="choice:replace"], #modal[open] button[value="choice:sim"]')
  if (asked) await asked.click()
}
await page.waitForSelector('.journey-centre [data-journey="begin"], .journey-bubble:not([hidden])', { timeout: 60000 })
if (await page.$('.journey-centre:not([hidden]) [data-journey="begin"]')) await page.click('.journey-centre [data-journey="begin"]')
await page.waitForTimeout(500)
await choose()
await page.waitForFunction(() => window.openCodeBot.learn.journey.index === 0 && window.openCodeBot.workspace.mode === 'blocks', null, { timeout: 30000 })
await page.waitForTimeout(1200)
await choose()

/** Where the step points now, the open category's blocks and the categories, on screen. */
const where = () => page.evaluate(() => {
  const j = window.openCodeBot.learn.journey
  const P = j.places
  const at = j._locate(j.steps[j.index])
  const tb = P.workspace.getToolbox().HtmlDiv.getBoundingClientRect()
  return { box: at?.box ?? null, type: at?.block?.type ?? null, flyout: P.flyoutBox(), toolbox: { x: tb.left, y: tb.top, w: tb.width, h: tb.height }, vh: innerHeight }
})

// "break out of loop": its category opened, its blocks scrolled up to it.
let at = await where()
check(at.type === 'controls_flow_statements' && inside(at.box, at.flyout), `the step points at "break out of loop", in sight in Loops (${at.type} at ${show(at.box)}, Loops' blocks ${show(at.flyout)})`)

// The student scrolls Loops back to its top: the block comes back up.
await page.evaluate(() => window.openCodeBot.learn.journey.places.workspace.getFlyout().getWorkspace().scrollbar.set(0, 0))
await page.waitForTimeout(2500)
at = await where()
check(at.type === 'controls_flow_statements' && inside(at.box, at.flyout), `scrolled back under the fold, it comes back up (${at.type} at ${show(at.box)})`)

// The bubble keeps off the block, so a touch on it picks it up (a CodeX review: on a phone the bubble
// sat over the open palette, and a block scrolled to its top could not be picked up). Also with the
// block scrolled by the student to the palette's top.
const touch = () => page.evaluate(() => {
  const j = window.openCodeBot.learn.journey
  const at = j._locate(j.steps[j.index])
  if (!at?.box) return { under: 'no place' }
  const el = document.elementFromPoint(at.box.x + Math.min(20, at.box.w / 2), at.box.y + at.box.h / 2)
  return { box: at.box, under: el?.closest('.journey-bubble') ? 'the bubble' : el?.closest('.blocklyFlyout') ? 'the palette' : `${el?.tagName}.${el?.getAttribute('class') ?? ''}` }
})
let t = await touch()
check(t.under === 'the palette', `a touch on "break out of loop" reaches the palette (${t.under} at ${show(t.box)})`)
// "button A was pressed", in Sensors: the student scrolls it to the palette's very top.
await page.evaluate(() => {
  const j = window.openCodeBot.learn.journey
  j._go(j.steps.findIndex((s) => s.id === 'P_btn'), { fresh: false })
})
await page.waitForTimeout(1500)
await page.evaluate(() => {
  const P = window.openCodeBot.learn.journey.places
  const fw = P.workspace.getFlyout().getWorkspace()
  const b = P.flyoutBlock('buttons.was_pressed(...)').getSvgRoot().getBoundingClientRect()
  fw.scrollbar.set(0, -fw.scrollY + b.top - P.flyoutBox().y)
})
await page.waitForTimeout(1500)
t = await touch()
check(t.under === 'the palette' && t.box.y < 200, `"button A was pressed" scrolled to the palette's top: a touch on it still reaches the palette (${t.under} at ${show(t.box)})`)

// The last of the palette's categories, the one furthest under the fold.
const cat = await page.evaluate(() => window.openCodeBot.learn.journey.places.workspace.getToolbox().getToolboxItems().filter((i) => i.isSelectable?.()).at(-1).getId())
await page.evaluate(([cat]) => {
  const j = window.openCodeBot.learn.journey
  j.places.workspace.getToolbox().clearSelection?.()
  const i = j.steps.findIndex((s) => s.id === 'P_cat')
  j.steps[i].point = `palette:${cat}`
  j._go(i, { fresh: false })
}, [cat])
await page.waitForTimeout(2500)
at = await where()
check(!!at.box && inside(at.box, at.toolbox) && at.box.y + at.box.h <= at.vh, `the step on "${cat}", the last category, points at it whole in sight (${show(at.box)}, the categories ${show(at.toolbox)})`)
// Clear of the palette's size button, which floats over the categories' foot: a touch on the category reaches it.
const hit = (selector) => page.evaluate(([selector]) => {
  const j = window.openCodeBot.learn.journey
  const at = j._locate(j.steps[j.index])
  if (!at?.box) return null
  const el = document.elementFromPoint(at.box.x + at.box.w / 2, at.box.y + at.box.h / 2)
  return el?.closest(selector) ? 'the category' : el?.outerHTML.slice(0, 80) ?? 'nothing'
}, [selector])
let under = await hit('.blocklyToolboxCategory, .blocklyTreeRow')
check(under === 'the category', `a touch on "${cat}" reaches it, not a button over it (${under})`)

// In Python, the last of its palette's categories, under their fold the same way.
await page.click('#btn-view')
await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text', null, { timeout: 15000 })
await page.waitForTimeout(800)
const pyCat = await page.evaluate(() => [...document.querySelectorAll('.py-cats .py-cat')].at(-1)?.dataset.id)
await page.evaluate(([cat]) => {
  const j = window.openCodeBot.learn.journey
  const i = j.steps.findIndex((s) => s.id === 'P_cat')
  j.steps[i].point = `palette:${cat}`
  j._go(i, { fresh: false })
}, [pyCat])
await page.waitForTimeout(2500)
const py = await page.evaluate(() => {
  const j = window.openCodeBot.learn.journey
  const at = j._locate(j.steps[j.index])
  const r = document.querySelector('.py-cats').getBoundingClientRect()
  return { box: at?.box ?? null, cats: { x: r.left, y: r.top, w: r.width, h: r.height }, vh: innerHeight }
})
check(!!py.box && inside(py.box, py.cats) && py.box.y + py.box.h <= py.vh, `in Python, the step on "${pyCat}", the last category, points at it whole in sight (${show(py.box)}, the categories ${show(py.cats)})`)
under = await hit('.py-cat')
check(under === 'the category', `in Python, a touch on "${pyCat}" reaches it, not a button over it (${under})`)

await browser.close()
if (problems.length) {
  console.log(`\njourney-palette-reveal: ${problems.length} problem(s)`)
  for (const p of problems) console.log(`  - ${p}`)
  process.exit(1)
}
console.log('\njourney-palette-reveal: all good')
process.exit(0)
