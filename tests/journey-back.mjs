/**
 * ‹ Back in the guide, there whenever there is a step to go back to: the
 * step before, in the same chapter, again, as it was left: done, with Next.
 * Neither the program nor progress changes. A chapter's first step has no
 * Back (each chapter can start a program of its own).
 *
 *   - the first step has no Back; the second has;
 *   - met (green), a step still has Back;
 *   - Back shows the step before, done, with Next; the program and the
 *     steps done are as they were;
 *   - Next from there comes back to the step left, done before, with Next;
 *   - a question has Back before and after it is answered;
 *   - into the next chapter: no Back on its first step.
 *
 * Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium, devices } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4234'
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
pack.id = 'GUIDE_BACK'
pack.title = 'Back in the guide'
pack.missions = pack.missions.slice(0, 1)
const journey = pack.missions[0].flow.find((f) => f.type === 'journey')
const code = 'from codex import *\n\ndisplay.show("Hi!")\n'
journey.chapters = [
  { id: 'B_C0', title: 'One', code, steps: [
    { id: 'B_read1', goal: 'Read one', say: 'The first step.' },
    { id: 'B_tool', goal: 'Open a tool', say: 'Click ==display== to learn more.', do: { event: 'tool' }, cheer: 'Opened.' },
    { id: 'B_ask', ask: 'Which is right?', answers: [{ a: 'This one', correct: true }, { a: 'Not this one' }] },
    { id: 'B_read2', goal: 'Read two', say: 'The last step of chapter one.' },
  ] },
  { id: 'B_C1', title: 'Two', steps: [
    { id: 'B_next', goal: 'Read on', say: 'Chapter two begins.' },
  ] },
]

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, serviceWorkers: 'block' })
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.addInitScript(([board, id]) => {
  if (sessionStorage.getItem('guide-back')) return
  sessionStorage.setItem('guide-back', '1')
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
await page.waitForSelector('.journey-bubble:not([hidden]) [data-journey="next"]', { timeout: 30000 })
await page.waitForTimeout(500)

const at = () => page.evaluate(() => { const j = window.openCodeBot.learn.journey; return j.steps[j.index]?.id })
const on = (id) => page.waitForFunction((id) => { const j = window.openCodeBot.learn.journey; return j.steps[j.index]?.id === id }, id, { timeout: 5000 }).then(() => true, () => false)
const back = () => page.locator('.journey-bubble [data-journey="back"]')
const next = () => page.click('.journey-bubble [data-journey="next"]')
const done = () => page.evaluate(() => [...window.openCodeBot.learn.journey.done].sort().join(','))
const program = () => page.evaluate(() => window.openCodeBot._currentPython())

check((await at()) === 'B_read1' && (await back().count()) === 0, `the first step has no Back (${await at()})`)
await next()
check(await on('B_tool'), 'Next: the second step')
check(await back().isVisible(), 'it has ‹ Back')
const ahead = await done()
await back().click()
check(await on('B_read1'), 'Back before the step is met: the step before')
check((await done()) === ahead, 'the steps done are as they were')
check(await page.evaluate(() => document.activeElement?.dataset.journey === 'next'), 'Next has the focus')
await next()
check(await on('B_tool') && (await page.locator('.journey-bubble.good').count()) === 0, 'Next: the step left, still to do')
await page.click('.journey-bubble .tool-chip')
check(await page.waitForSelector('.journey-bubble.good', { timeout: 5000 }).then(() => true, () => false), 'met: the bubble turns green')
check(await back().isVisible(), 'and still has Back')
const before = { done: await done(), program: await program() }
await back().click()
check(await on('B_read1'), 'Back: the step before')
check(await page.isVisible('.journey-bubble [data-journey="next"]') && (await back().count()) === 0, 'with Next, and no Back on the first step')
check((await done()) === before.done, `the steps done are as they were (${await done()})`)
check((await program()) === before.program, 'the program is as it was')
await next()
check(await on('B_tool'), 'Next: back to the step left')
check(await page.isVisible('.journey-bubble .journey-before') && await page.isVisible('.journey-bubble [data-journey="next"]'), 'done before, with Next')
await next()
check(await on('B_ask'), 'Next: the question')
check(await back().isVisible(), 'a question has Back')
await page.click('.journey-answers [data-value="0"]')  // the right answer: answers keep their own index, shuffled or not
check(await page.waitForSelector('.journey-bubble.good', { timeout: 5000 }).then(() => true, () => false), 'answered')
check(await back().isVisible(), 'and still has Back')
// Count the waiting effects (a ghost to follow) the coach plays from here.
await page.evaluate(() => {
  const fx = window.openCodeBot.learn.journey.effects
  const waiting = fx.waiting.bind(fx)
  window.__waits = 0
  fx.waiting = (...args) => { window.__waits++; return waiting(...args) }
})
await back().click()
check(await on('B_tool'), 'Back from the question: the step to do, again')
check(await page.isVisible('.journey-bubble .journey-before') && await page.isVisible('.journey-bubble [data-journey="next"]'), 'done before, with Next')
check((await page.evaluate(() => window.__waits)) === 0, 'and no ghost to follow')
await next()
check(await on('B_ask'), 'Next: the question again')
await next()
check(await on('B_read2'), 'Next: the last step of the chapter')
await back().click()
check(await on('B_ask'), 'Back: the question again')
check(await page.isVisible('.journey-bubble.good [data-journey="next"]') && (await page.locator('.journey-answers [data-right]').count()) === 1, 'answered, with Next')
await next()
await next()
const entered = await on('B_next')
if (!entered) {
  const b = await page.$('.journey-centre:not([hidden]) [data-journey="begin"], #modal[open] button[value="choice:replace"], #modal[open] button[value="choice:keep"]')
  if (b) await b.click()
}
check(entered || (await on('B_next')), 'Next: into chapter two')
check((await back().count()) === 0, "a chapter's first step has no Back")

await browser.close()
if (problems.length) {
  console.log(`\njourney-back: ${problems.length} problem(s)`)
  for (const p of problems) console.log(`  - ${p}`)
  process.exit(1)
}
console.log('\njourney-back: all good')
process.exit(0)
