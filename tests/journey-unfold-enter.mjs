/**
 * Unfolded by a tap on its chip, the bubble stays unfolded on the next Enter
 * (a phone review: Enter pressed the bubble's −, and the bubble folded
 * straight back). On a Pixel 7, with CodeX:
 *
 *   - − folds the bubble to its chip, and a tap on the chip brings it back;
 *   - then Enter leaves it unfolded;
 *   - Escape still folds it, and once it is back, Tab reaches −.
 *
 * Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium, devices } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4225'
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

const pack = JSON.parse(readFileSync(new globalThis.URL('../public/learn/packs/LCX.json', import.meta.url), 'utf8'))
pack.id = 'UNFOLD_ENTER'
pack.title = 'Unfolded, then Enter'
pack.missions = pack.missions.slice(0, 1)
const journey = pack.missions[0].flow.find((f) => f.type === 'journey')
journey.chapters = [{ ...journey.chapters[0], id: 'U_C0', title: 'Unfold', code: 'from codex import *\nimport time\n\ntime.sleep(1)\n', steps: [
  { id: 'U_wait', goal: 'Wait longer', say: 'Make the wait **3** seconds.', point: 'field:time.sleep(...)', do: { has: 'time.sleep(3)' } },
] }]

const browser = await chromium.launch()
const context = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block' })
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.addInitScript(([board, id]) => {
  if (sessionStorage.getItem('unfold-enter')) return
  sessionStorage.setItem('unfold-enter', '1')
  localStorage.clear()
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.packs.v1', 'all')
  localStorage.setItem('opencodebot.device.v1', board)
  localStorage.setItem('opencodebot.learn.runOn.v1', JSON.stringify({ [id]: 'sim' }))
}, [pack.board, pack.id])
await page.goto(URL, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.evaluate(() => window.openCodeBot.loadConverter())
await page.evaluate(async (text) => {
  const learn = window.openCodeBot.learn
  await learn.library.add(text)
  await learn.open(JSON.parse(text).id)
  await learn._beginMission(0)
}, JSON.stringify(pack))
await page.waitForSelector('.journey-centre [data-journey="begin"], .journey-bubble:not([hidden])', { timeout: 60000 })
if (await page.$('.journey-centre:not([hidden]) [data-journey="begin"]')) await page.click('.journey-centre [data-journey="begin"]')
await page.waitForTimeout(800)
const asked = await page.$('#modal[open] button[value="choice:replace"], #modal[open] button[value="choice:sim"]')
if (asked) await asked.click()
await page.waitForSelector('.journey-bubble:not([hidden]) .journey-fold', { timeout: 30000 })
await page.waitForTimeout(800)

const folded = () => page.evaluate(() => document.querySelector('.journey-bubble').classList.contains('folded'))
await page.tap('.journey-bubble .journey-fold')
await page.waitForTimeout(400)
check(await folded(), '− folds the bubble to its chip')
await page.tap('.journey-bubble .journey-chip')
await page.waitForTimeout(400)
check(!(await folded()), 'a tap on the chip brings it back')
await page.keyboard.press('Enter')
await page.waitForTimeout(400)
check(!(await folded()), 'then Enter leaves it unfolded')
await page.keyboard.press('Escape')
await page.waitForTimeout(400)
check(await folded(), 'Escape still folds it')
await page.tap('.journey-bubble .journey-chip')
await page.waitForTimeout(400)
await page.keyboard.press('Tab')
const on = await page.evaluate(() => document.activeElement?.className)
check(on === 'journey-fold', `once it is back, Tab reaches − (${on})`)

await browser.close()
if (problems.length) {
  console.log(`\njourney-unfold-enter: ${problems.length} problem(s)`)
  for (const p of problems) console.log(`  - ${p}`)
  process.exit(1)
}
console.log('\njourney-unfold-enter: all good')
process.exit(0)
