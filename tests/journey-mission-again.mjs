/**
 * A mission done before, picked again from the pack's missions, opens at its
 * start, done, with Next (Jill's review: only its "mission complete" showed,
 * and none of its objectives could be reached):
 *
 *   - mission 1 finished, mission 2 on show; mission 1 picked: its first
 *     step, done before, with Next, and its progress kept;
 *   - Next walks on through it, and at its finish back to the mission not
 *     done (not the next one, nor the pack's last words).
 *
 * Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium, devices } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4239'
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
pack.id = 'MISSION_AGAIN'
pack.title = 'Missions again'
pack.missions = pack.missions.slice(0, 2)
const code = 'from codex import *\n\ndisplay.show("Hi!")\n'
pack.missions.forEach((m, k) => {
  const journey = m.flow.find((f) => f.type === 'journey')
  m.flow = [journey]
  journey.chapters = [{ ...journey.chapters[0], id: `A${k}_C0`, title: `Chapter ${k + 1}`, code, file: undefined, fresh: undefined, steps: [
    { id: `A${k}_one`, goal: 'Read one', say: `Mission ${k + 1}, step one.` },
    { id: `A${k}_two`, goal: 'Read two', say: `Mission ${k + 1}, step two.` },
  ] }]
})
const first = pack.missions[0].flow[0]

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, serviceWorkers: 'block' })
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.addInitScript(([board, id]) => {
  if (sessionStorage.getItem('mission-again')) return
  sessionStorage.setItem('mission-again', '1')
  localStorage.clear()
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.packs.v1', 'all')
  localStorage.setItem('opencodebot.device.v1', board)
  localStorage.setItem('opencodebot.learn.runOn.v1', JSON.stringify({ [id]: 'sim' }))
}, [pack.board, pack.id])
await page.goto(URL, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.evaluate(() => window.openCodeBot.loadConverter())
// Mission 1 finished; mission 2 begun.
await page.evaluate(async ([text, id, steps]) => {
  const learn = window.openCodeBot.learn
  await learn.library.add(text)
  await learn.library.setGoals(JSON.parse(text).id, id, [...steps, '$done'])
  await learn.open(JSON.parse(text).id)
  await learn._beginMission(1)
}, [JSON.stringify(pack), first.id, first.chapters[0].steps.map((s) => s.id)])
await page.waitForSelector('.journey-centre [data-journey="begin"], .journey-bubble:not([hidden])', { timeout: 60000 })
if (await page.$('.journey-centre:not([hidden]) [data-journey="begin"]')) await page.click('.journey-centre [data-journey="begin"]')
await page.waitForTimeout(800)
const asked = await page.$('#modal[open] button[value="choice:replace"], #modal[open] button[value="choice:sim"]')
if (asked) await asked.click()
await page.waitForSelector('.journey-bubble:not([hidden]) [data-journey="next"]', { timeout: 30000 })

const at = () => page.evaluate(() => { const j = window.openCodeBot.learn.journey; return `${j.item?.id}:${j.steps[j.index]?.id ?? 'finish'}` })
const on = (id) => page.waitForFunction((id) => { const j = window.openCodeBot.learn.journey; return j.steps[j.index]?.id === id }, id, { timeout: 8000 }).then(() => true, () => false)
check((await at()).endsWith('A1_one'), `mission 2 on show (${await at()})`)

// From the rail's missions: mission 1.
await page.evaluate(() => { window.openCodeBot.learn._missionsCard() })
await page.waitForSelector('#modal[open] [data-guide-mission="0"]', { timeout: 5000 })
await page.click('#modal[open] [data-guide-mission="0"]')
await page.waitForFunction(() => { const j = window.openCodeBot.learn.journey; return j.item?.id?.startsWith('LCX_Welcome_') }, null, { timeout: 8000 }).catch(() => {})
await page.waitForTimeout(1500) // settled: the mission begun, whatever it shows first
check((await at()) === 'LCX_Welcome_J:A0_one', `mission 1, picked again, opens at its first step (${await at()})`)
const finish = await page.locator('.journey-centre:not([hidden]) [data-journey="finish"]').count()
check(await page.isVisible('.journey-bubble:not([hidden]) [data-journey="next"]') && finish === 0, `with Next, not its finish (finish card: ${finish})`)
const kept = await page.evaluate(async ([id, item]) => window.openCodeBot.learn.library.goals(id, item), [pack.id, first.id])
check(kept.includes('$done') && kept.includes('A0_two'), `its progress kept (${kept.join(',')})`)
await page.click('.journey-bubble [data-journey="next"]')
check(await on('A0_two'), 'Next: its second step')
await page.click('.journey-bubble [data-journey="next"]')
await page.waitForSelector('.journey-centre:not([hidden]) [data-journey="finish"]', { timeout: 8000 })
await page.click('.journey-centre [data-journey="finish"]')
check(await page.waitForFunction(() => { const j = window.openCodeBot.learn.journey; return j.item?.id?.startsWith('LCX_WelcomeToCodeX') }, null, { timeout: 8000 }).then(() => true, () => false), `at its finish, Next goes back to the mission not done, mission 2 (${await at()})`)
check((await page.locator('#modal[open]').count()) === 0, "and not to the pack's last words")

await browser.close()
if (problems.length) {
  console.log(`\njourney-mission-again: ${problems.length} problem(s)`)
  for (const p of problems) console.log(`  - ${p}`)
  process.exit(1)
}
console.log('\njourney-mission-again: all good')
process.exit(0)
