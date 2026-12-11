/**
 * A block's dropdown and its right-click menu are never under a tutorial's
 * bubble (Coding with CodeX's review: the true/false menu and the
 * right-click menu opened under the step's bubble). Blockly draws them
 * inside the blocks area, under the layer the bubble is drawn in, so while
 * one is open the bubble makes way.
 *
 * On a phone (a Pixel 7), in Coding with CodeX's first step, with a program
 * whose dropdown and menu reach where the bubble is, each opened as a
 * student does (a tap on the field, a right click on the block): it stays
 * open, and where it meets the bubble it is what is on top; closed, the
 * bubble is back. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium, devices } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4220'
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

const pack = readFileSync(new globalThis.URL('../public/learn/packs/LCX.json', import.meta.url), 'utf8')
const browser = await chromium.launch()
const context = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block' })
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.addInitScript(() => {
  if (sessionStorage.getItem('menus')) return
  sessionStorage.setItem('menus', '1')
  localStorage.clear()
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.packs.v1', 'all')
  localStorage.setItem('opencodebot.device.v1', 'codex')
  localStorage.setItem('opencodebot.learn.runOn.v1', JSON.stringify({ LCX: 'sim' }))
})
await page.goto(URL, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.evaluate(() => window.openCodeBot.loadConverter())
await page.evaluate(async (text) => {
  const learn = window.openCodeBot.learn
  await learn.library.add(text)
  await learn.open('LCX')
  await learn._beginMission(0)
}, pack)
await page.waitForSelector('.journey-centre [data-journey="begin"], .journey-bubble:not([hidden])', { timeout: 60000 })
if (await page.$('.journey-centre:not([hidden]) [data-journey="begin"]')) await page.click('.journey-centre [data-journey="begin"]')
await page.waitForTimeout(800)
const asked = await page.$('#modal[open] button[value="choice:replace"], #modal[open] button[value="choice:sim"]')
if (asked) await asked.click()
await page.waitForSelector('.journey-bubble:not([hidden])', { timeout: 30000 })
await page.evaluate(() => {
  const app = window.openCodeBot
  app.workspace.replaceBlocks(app.blocksFromPython('from codex import *\n\npixels.set(0, RED)\nif True:\n    pass\n').state)
})
// The coach looks again four times a second: past a few of those, the bubble is where it stays.
await page.waitForTimeout(1200)

// Where on the page to press: the color field, or the set block's own row (clear of its fields).
const target = (what) => page.evaluate((what) => {
  const ws = window.openCodeBot.workspace.workspace
  const blocks = ws.getAllBlocks(true)
  const el = what === 'the color dropdown'
    ? blocks.flatMap((b) => b.inputList.flatMap((i) => i.fieldRow)).find((f) => f.getOptions && /red/i.test(f.getText?.() ?? '')).getSvgRoot()
    : blocks.find((b) => b.type.includes('pixel')).getSvgRoot().querySelector('.blocklyPath')
  const r = el.getBoundingClientRect()
  return what === 'the color dropdown' ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: r.left + 10, y: r.top + 10 }
}, what)
/** The menu, the bubble, and what is on top where they meet. */
const look = (what) => page.evaluate((what) => {
  const box = (el) => {
    const r = el?.getBoundingClientRect()
    return r && r.width ? { x: r.left, y: r.top, w: r.width, h: r.height } : null
  }
  const menu = document.querySelector(what === 'the color dropdown' ? '.blocklyDropDownDiv .blocklyMenu' : '.blocklyWidgetDiv .blocklyMenu')
  const m = box(menu)
  const bubble = document.querySelector('.journey-bubble')
  const b = box(bubble)
  // A point where the two meet, a little inside both.
  const x = m && b && Math.max(m.x, b.x) + 6
  const y = m && b && Math.max(m.y, b.y) + 6
  const meet = !!m && !!b && x < Math.min(m.x + m.w, b.x + b.w) && y < Math.min(m.y + m.h, b.y + b.h)
  const top = meet ? document.elementFromPoint(x, y) : null
  return {
    menu: m, bubble: b, meet, items: menu?.querySelectorAll('.blocklyMenuItem').length ?? 0,
    onTop: !!top && !!menu?.contains(top), top: top?.className?.baseVal ?? top?.className ?? null,
    shown: getComputedStyle(bubble).visibility !== 'hidden',
  }
}, what)

for (const what of ['the color dropdown', 'the right-click menu']) {
  const p = await target(what)
  // As a student opens it: a tap on the field, a right click on the block.
  if (what === 'the color dropdown') await page.touchscreen.tap(p.x, p.y)
  else await page.mouse.click(p.x, p.y, { button: 'right' })
  // Past Blockly's own fade (a menu that closes itself goes in 250 ms).
  await page.waitForTimeout(700)
  const at = await look(what)
  check(at.items > 0, `${what} opens and stays open (${at.items} items, ${show(at.menu)})`)
  check(at.meet, `${what} (${show(at.menu)}) reaches where the bubble is (${show(at.bubble)})`)
  check(at.onTop, `where they meet, ${what} is on top (${at.top})`)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(700)
  check((await look(what)).shown, `${what} closed, the bubble is back`)
}

// Closed by a tap outside the blocks area (on the simulator), the dropdown fades out with no event after it:
// the bubble is back soon all the same, with the coach's following stopped (as in a question step).
const p = await target('the color dropdown')
await page.touchscreen.tap(p.x, p.y)
await page.waitForTimeout(700)
check((await look('the color dropdown')).items > 0, 'the color dropdown is open again')
await page.evaluate(() => clearInterval(window.openCodeBot.learn.journey.coach.timer))
const sim = await page.evaluate(() => {
  const r = document.getElementById('panel-sim').getBoundingClientRect()
  return { x: r.left + r.width / 2, y: r.bottom - 40 }
})
await page.touchscreen.tap(sim.x, sim.y)
await page.waitForTimeout(900)
const after = await look('the color dropdown')
check(after.items === 0 && after.shown, `closed by a tap on the simulator, the bubble is back (${JSON.stringify({ items: after.items, shown: after.shown })})`)

await context.close()
await browser.close()
if (problems.length) {
  console.log(`\njourney-menus-over: ${problems.length} problem(s)`)
  process.exit(1)
}
console.log('\njourney-menus-over: all good')
// Its preview server is a child of this process: exiting stops it (its 'exit' handler).
process.exit(0)
