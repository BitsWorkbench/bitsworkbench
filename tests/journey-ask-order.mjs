/**
 * A journey's question shows its answers shuffled (docs/mission-packs.md:
 * "BitsWorkbench shuffles the answers"), as a quiz does: CodeBot's review
 * found the right answer always where the pack put it. Six answers, the
 * question opened eight times:
 *
 *   - every answer is there, once, in a new order each time it opens;
 *   - switching to Python and back keeps the order;
 *   - a wrong pick keeps the order and is marked on its own answer;
 *   - the right answer, wherever it is, solves it.
 *
 * Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4205'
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
const check = (ok, label) => {
  if (ok) console.log(`  ok  ${label}`)
  else { console.log(`  FAIL  ${label}`); problems.push(label) }
}

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
page.on('pageerror', (err) => problems.push(`page error: ${err.message}`))
await page.goto(URL)
await page.waitForFunction(() => window.openCodeBot?.learn?.journey, null, { timeout: 30000 })
await page.keyboard.press('Escape')
await page.evaluate(() => { window.openCodeBot._pickTarget('codex') })
await page.waitForFunction(() => window.openCodeBot.device.targetId === 'codex', null, { timeout: 30000 })

const ANSWERS = ['Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Violet']
// Open the question afresh: its answers' texts in the order shown.
const shown = async () => {
  await page.evaluate(async (answers) => {
    const item = {
      id: 'ask_order', title: 'Ask order',
      chapters: [{ title: 'Asking', code: 'from codex import *\n', steps: [
        { id: 'ask_order_q', ask: 'Which is green?', answers: answers.map((a) => (a === 'Green' ? { a, correct: true } : { a })) },
      ] }],
    }
    const pack = { id: 'ask-order', title: 'Ask order', board: 'codex', items: [item] }
    const j = window.openCodeBot.learn.journey
    await j.library.setGoals(pack.id, item.id, [])
    await j.start(pack, item, 'blocks', { now: true })
  }, ANSWERS)
  await page.waitForSelector('.journey-answers button', { timeout: 15000 })
  return page.$$eval('.journey-answers button', (bs) => bs.map((b) => b.textContent.trim()))
}

const orders = []
for (let k = 0; k < 8; k++) orders.push((await shown()).join(','))
check(orders.every((o) => o.split(',').sort().join(',') === [...ANSWERS].sort().join(',')), 'every answer is shown, once')
check(orders.some((o) => o !== ANSWERS.join(',')), `the answers are shuffled (${orders[0]})`)
check(new Set(orders).size > 1, `in a new order each time the question opens (${new Set(orders).size} orders in 8)`)

const answer = (text) => page.locator('.journey-answers button').filter({ hasText: new RegExp(`^\\s*${text}\\s*$`) })

// Switching to Python and back draws the question again, in the same order.
const order = () => page.$$eval('.journey-answers button', (bs) => bs.map((b) => b.textContent.trim()).join(','))
const kept = await order()
await page.click('#btn-view')
await page.waitForTimeout(500)
await page.click('.journey-centre [data-journey="switch-back"]')
await page.waitForTimeout(600)
check((await order()) === kept, `back from Python, the order is as it was (${kept} / ${await order()})`)

// A wrong pick keeps the order; the right one, wherever it is, is right.
const before = (await page.$$eval('.journey-answers button', (bs) => bs.map((b) => b.textContent.trim()))).join(',')
await answer('Blue').click()
await page.waitForTimeout(200)
check(await page.locator('.journey-again').isVisible(), 'a wrong pick says try again')
check((await page.$$eval('.journey-answers button', (bs) => bs.map((b) => b.textContent.trim()))).join(',') === before, 'and the order stays as it was')
check(await answer('Blue').getAttribute('data-wrong') !== null, 'the wrong pick is marked on its own answer')
await answer('Green').click()
await page.waitForTimeout(200)
check(await page.locator('.journey-bubble [data-journey="next"]').isVisible(), 'the right answer, wherever it is, solves it')
check(await page.evaluate(() => window.openCodeBot.learn.journey.done.has('ask_order_q')), 'and the step is done')

await browser.close()
if (problems.length) {
  console.log(`\njourney-ask-order: ${problems.length} problem(s)`)
  for (const p of problems) console.log(`  - ${p}`)
  process.exit(1)
}
console.log('\njourney-ask-order: all good')
process.exit(0)
