/**
 * A step that names its category and points elsewhere (the block the new one
 * goes in) keeps its bubble off that category's open blocks (Heartbeat on a
 * Pixel 7: "From Sensors, drop button A was pressed into the if", the bubble
 * over "button A was pressed", so a touch on it landed on the bubble). With
 * CodeX, in blocks:
 *
 *   - the student opens Sensors; the bubble is clear of its blocks;
 *   - a touch on each block of Sensors in sight misses the bubble.
 *
 * Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium, devices } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4231'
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
/** Do two boxes ({ x, y, w, h }) meet? */
const meet = (a, b) => !!a && !!b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

const HEADER = 'from codex import *\nimport time\n\n'
const pack = JSON.parse(readFileSync(new globalThis.URL('../public/learn/packs/LCX.json', import.meta.url), 'utf8'))
pack.id = 'BUBBLE_CATEGORY'
pack.title = 'The bubble off the category'
pack.missions = pack.missions.slice(0, 1)
const journey = pack.missions[0].flow.find((f) => f.type === 'journey')
const STEPS = [
  { id: 'C_if', goal: 'Break on A', say: 'From **Sensors**, drop **button A was pressed** into the **if**. Then from **Loops**, drag **break out of loop** inside the **if**.', point: 'block:if ...: ...', palette: 'sensors', do: { order: ['if buttons.was_pressed(...): ...', 'break'] } },
]
journey.chapters = [{ ...journey.chapters[0], id: 'C_C0', title: 'Category', code: `${HEADER}while True:\n    display.show(pics.HEART)\n    time.sleep(1)\n    if True:\n        pass\n`, steps: STEPS }]

const browser = await chromium.launch()
const context = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block' })
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.addInitScript(([board, id]) => {
  if (sessionStorage.getItem('bubble-category')) return
  sessionStorage.setItem('bubble-category', '1')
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

// The student opens Sensors, by a tap on it.
const row = await page.evaluate(() => {
  const r = window.openCodeBot.learn.journey.places.workspace.getToolbox().getToolboxItemById('sensors').getDiv().getBoundingClientRect()
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
})
await page.touchscreen.tap(row.x, row.y)
await page.waitForTimeout(1500)
const at = await page.evaluate(() => {
  const j = window.openCodeBot.learn.journey
  const P = j.places
  const b = document.querySelector('.journey-bubble').getBoundingClientRect()
  const flyout = P.flyoutBox()
  const blocks = P.workspace.getFlyout().getWorkspace().getTopBlocks(true).map((k) => {
    const r = k.getSvgRoot().getBoundingClientRect()
    return { type: k.type, x: r.left + 12, y: r.top + Math.min(r.height, 30) / 2 }
  }).filter((k) => flyout && k.y > flyout.y && k.y < flyout.y + flyout.h)
  const under = blocks.map((k) => {
    const el = document.elementFromPoint(k.x, k.y)
    return [k.type, el?.closest('.journey-bubble') ? 'the bubble' : el?.closest('.blocklyFlyout') ? 'the palette' : `${el?.tagName}.${el?.getAttribute('class') ?? ''}`]
  })
  return { open: P.workspace.getToolbox().getSelectedItem()?.getId?.(), bubble: { x: b.left, y: b.top, w: b.width, h: b.height }, flyout, under }
})
check(at.open === 'sensors', `Sensors is open (${at.open})`)
check(!meet(at.bubble, at.flyout), `the bubble is clear of its blocks (bubble ${show(at.bubble)}, Sensors' blocks ${show(at.flyout)})`)
check(at.under.length >= 3 && at.under.every(([, u]) => u !== 'the bubble'), `a touch on each of its blocks in sight misses the bubble (${at.under.map(([t, u]) => `${t}: ${u}`).join('; ')})`)

await browser.close()
if (problems.length) {
  console.log(`\njourney-bubble-category: ${problems.length} problem(s)`)
  for (const p of problems) console.log(`  - ${p}`)
  process.exit(1)
}
console.log('\njourney-bubble-category: all good')
process.exit(0)
