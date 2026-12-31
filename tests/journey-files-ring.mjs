/**
 * Making a file in a guided step (as in CodeX mission 2, where a plain 📄+ in
 * the words reads as text, not as a button to look for):
 *
 *   - the step's words draw 📄+ as a button;
 *   - its ring is on the file's name, then, with Files open, on 📄+ (New
 *     file), then, with the name box open, on that box and Create, clear of
 *     the bubble.
 *
 * Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium, devices } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4237'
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
const step = pack.missions.flatMap((m) => m.flow).flatMap((f) => f.chapters || []).flatMap((c) => c.steps).find((s) => s.id === 'LCX_WelcomeToCodeX_newfile')
pack.id = 'FILES_RING'
pack.title = 'Making a file'
pack.missions = pack.missions.slice(0, 1)
const journey = pack.missions[0].flow.find((f) => f.type === 'journey')
journey.chapters = [{ ...journey.chapters[0], id: 'F_C0', title: 'Files', steps: [step, { id: 'F_end', goal: 'The end', say: 'Made.' }] }]

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, serviceWorkers: 'block' })
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.addInitScript(([board, id]) => {
  if (sessionStorage.getItem('files-ring')) return
  sessionStorage.setItem('files-ring', '1')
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
await page.waitForSelector('.journey-bubble:not([hidden]) .journey-say', { timeout: 30000 })
await page.waitForTimeout(500)

check((await page.locator('.journey-bubble .md-ui', { hasText: '📄+' }).count()) === 1, 'the words draw 📄+ as a button')
const ringed = () => page.evaluate(() => {
  const el = window.openCodeBot.learn.journey.places.resolve('files')?.el
  return el ? (el.id || el.dataset.act || el.className) : null
})
check((await ringed()) === 'btn-files', `the ring is on the file's name (${await ringed()})`)
await page.click('#btn-files')
await page.waitForSelector('#files-panel:not([hidden]) [data-act="new-file"]', { timeout: 5000 })
check((await ringed()) === 'new-file', `Files open: the ring is on 📄+ (${await ringed()})`)
await page.click('#files-panel [data-act="new-file"]')
await page.waitForSelector('#files-panel #files-name', { timeout: 5000 })
await page.waitForTimeout(600) // the coach follows its place four times a second
check((await ringed()) === 'files-form', `the name box open: the ring is on it and Create (${await ringed()})`)
check(await page.evaluate(() => { const b = document.querySelector('.journey-bubble').getBoundingClientRect(); const c = document.querySelector('#files-panel .files-form [type=submit]').getBoundingClientRect(); return b.right <= c.left || b.left >= c.right || b.bottom <= c.top || b.top >= c.bottom }), 'and the bubble keeps clear of Create')
await page.locator('#files-panel #files-name').pressSequentially('heart', { delay: 20 })
await page.keyboard.press('Enter')
check(await page.waitForSelector('.journey-bubble.good', { timeout: 5000 }).then(() => true, () => false), 'heart.py made: the step is met')

await browser.close()
if (problems.length) {
  console.log(`\njourney-files-ring: ${problems.length} problem(s)`)
  for (const p of problems) console.log(`  - ${p}`)
  process.exit(1)
}
console.log('\njourney-files-ring: all good')
process.exit(0)
