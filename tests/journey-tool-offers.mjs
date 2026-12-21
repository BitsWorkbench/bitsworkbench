/**
 * A step that offers several tools keeps them in reach once one is opened
 * (Jill's review, CodeX mission 2: "click one of those to learn more", and
 * after one click the others were gone). With CodeX's parts step:
 *
 *   - opening one tool meets the step, and the green bubble still shows the
 *     chips of the others;
 *   - a second chip opens its tool too;
 *   - Next goes on to the next step;
 *   - a step offering one tool shows only its cheer when met.
 *
 * Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium, devices } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4233'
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
const parts = pack.missions.flatMap((m) => m.flow).flatMap((f) => f.chapters || []).flatMap((c) => c.steps).find((s) => s.id === 'LCX_WelcomeToCodeX_parts')
// One tool on offer, no tool named (as CodeBot's parts step).
const one = { id: 'T_one', goal: 'Open a tool', say: 'Click ==display== to learn more.', do: { event: 'tool' }, cheer: 'One tool, opened.' }
pack.id = 'TOOL_OFFERS'
pack.title = 'Tools on offer'
pack.missions = pack.missions.slice(0, 1)
const journey = pack.missions[0].flow.find((f) => f.type === 'journey')
journey.chapters = [{ ...journey.chapters[0], id: 'T_C0', title: 'Tools', steps: [
  parts,
  { id: 'T_read', goal: 'Read on', say: 'On you go.' },
  one,
  { id: 'T_end', goal: 'The end', say: 'That is all.' },
] }]

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, serviceWorkers: 'block' })
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.addInitScript(([board, id]) => {
  if (sessionStorage.getItem('tool-offers')) return
  sessionStorage.setItem('tool-offers', '1')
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
await page.waitForSelector('.journey-bubble:not([hidden]) .tool-chip', { timeout: 30000 })
await page.waitForTimeout(500)

const chips = () => page.locator('.journey-bubble .tool-chip').evaluateAll((els) => els.map((e) => e.dataset.tool))
const offered = await chips()
check(offered.length === 3, `the parts step offers three tools (${offered.join(', ')})`)
const met = () => page.waitForSelector('.journey-bubble.good', { timeout: 5000 }).then(() => true, () => false)
const toolShown = () => page.locator('#toolbox-pane:not([hidden]) .toolbox-title').innerText({ timeout: 5000 }).catch(() => '')
await page.click(`.journey-bubble .tool-chip[data-tool="${offered[0]}"]`)
check(await met(), 'opening one tool meets the step')
const first = await toolShown()
const still = await chips()
check(offered.every((id) => still.includes(id)), `the green bubble still offers every tool (${still.join(', ')})`)
check(await page.isVisible(`.journey-bubble .tool-chip[data-tool="${offered[1]}"]`), 'and they are on screen')
check((await page.locator('.journey-bubble').innerText()).includes('Get ready'), 'with the cheer under them')
const again = page.locator(`.journey-bubble .tool-chip[data-tool="${offered[1]}"]`)
if (await again.count()) await again.click()
const second = (await again.count()) ? await toolShown() : ''
check(second && second !== first, `a second chip opens its tool (${first} then ${second})`)
await page.click('.journey-bubble [data-journey="next"]')
check(await page.waitForFunction(() => window.openCodeBot.learn.journey.steps[window.openCodeBot.learn.journey.index]?.id === 'T_read', null, { timeout: 5000 }).then(() => true, () => false), 'Next goes on to the next step')
await page.click('.journey-bubble [data-journey="next"]')
await page.waitForSelector('.journey-bubble .tool-chip', { timeout: 5000 })
await page.click('.journey-bubble .tool-chip')
check(await met(), 'a step offering one tool is met')
check((await page.locator('.journey-bubble .tool-chip').count()) === 0, 'and shows only its cheer')

await browser.close()
if (problems.length) {
  console.log(`\njourney-tool-offers: ${problems.length} problem(s)`)
  for (const p of problems) console.log(`  - ${p}`)
  process.exit(1)
}
console.log('\njourney-tool-offers: all good')
process.exit(0)
