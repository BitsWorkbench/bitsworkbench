/**
 * Switching mode mid-journey pauses the coach, and the pause offers to carry
 * on in the new mode (docs/mission-packs.md, "Journeys"). In a journey of two
 * chapters begun in Blocks, with a step of each mode in the second:
 *
 *   - switching to Python pauses it, with "Back to Blocks" and "Carry on in Python";
 *   - carrying on shows the second chapter's first step not yet done, its
 *     Python step and never the Blocks one, with the program as it was and the
 *     journey in Python from then on;
 *   - switching back to Blocks pauses it again, and carrying on there returns
 *     to the Blocks step.
 *
 * Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4201'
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

await page.evaluate(async () => {
  const item = {
    id: 'mode_test', title: 'Mode test',
    chapters: [
      { title: 'One', code: 'from codex import *\n\npixels.fill(RED)\n', steps: [
        { id: 'mode_test_one', say: 'Chapter one.', point: 'run' },
      ] },
      { title: 'Two', steps: [
        { id: 'mode_test_read', say: 'Chapter two begins.', point: 'run' },
        { id: 'mode_test_blocks', mode: 'blocks', say: 'Drag a block.', point: 'run' },
        { id: 'mode_test_python', mode: 'python', say: 'Type a line.', point: 'run' },
        { id: 'mode_test_end', say: 'Both modes end here.', point: 'run' },
      ] },
    ],
  }
  const pack = { id: 'mode-test', title: 'Mode test', board: 'codex', items: [item] }
  await window.openCodeBot.learn.journey.start(pack, item, 'blocks', { now: true })
})
await page.waitForSelector('.journey-bubble:not([hidden]) .journey-say', { timeout: 15000 })

const say = () => page.locator('.journey-bubble .journey-say').innerText()
const next = async () => {
  await page.click('.journey-bubble [data-journey="next"]')
  await page.waitForTimeout(400)
}
const state = () => page.evaluate(() => {
  const j = window.openCodeBot.learn.journey
  return { mode: j.mode, paused: j.paused, step: j.steps[j.index]?.id, python: window.openCodeBot._blocksPython?.() ?? null }
})

// Through chapter one and the first step of chapter two, to "Drag a block".
await next()
await next()
check((await say()).includes('Drag a block'), `in Blocks, chapter two's Blocks step (${await say()})`)
const before = await state()

// To Python: paused, with both ways on.
await page.click('#btn-view')
await page.waitForTimeout(500)
check(await page.locator('.journey-centre [data-journey="switch-back"]').isVisible(), 'switching to Python pauses the guide, with Back to Blocks')
const carry = page.locator('.journey-centre [data-journey="carry-on"]')
check(await carry.isVisible(), 'and Carry on in Python')
check((await carry.count()) > 0 && (await carry.textContent()).includes('Python'), `which names Python (${await carry.textContent()})`)

if (await carry.isVisible()) {
  await carry.click()
  await page.waitForTimeout(600)
  const s = await state()
  check(!s.paused && s.mode === 'python', `carrying on plays the journey in Python (${JSON.stringify(s)})`)
  check(s.step === 'mode_test_python', `at chapter two's first step not done in Python, not its first (${s.step})`)
  check((await say()).includes('Type a line'), 'the Python step on show')
  check(!(await page.locator('.journey-centre [data-journey="carry-on"]').isVisible()), 'the paused card is gone')
  check(await page.evaluate(() => window.openCodeBot.view === 'python'), 'the editor stays in Python')
  check((await page.evaluate(() => window.openCodeBot.workspace.pythonText ?? '')).includes('pixels.fill(RED)'), 'the program is as it was')
  check(before.mode === 'blocks', 'it had been in Blocks')

  // Back to Blocks: paused again (the journey is in Python now), and carrying on returns to the Blocks step.
  await page.click('#btn-view')
  await page.waitForTimeout(600)
  check(await carry.isVisible() && (await carry.textContent()).includes('Blocks'), 'switching to Blocks now pauses it, offering Blocks')
  await carry.click()
  await page.waitForTimeout(600)
  const b = await state()
  check(b.mode === 'blocks' && b.step === 'mode_test_blocks', `carrying on in Blocks returns to the Blocks step (${JSON.stringify(b)})`)
}

await browser.close()
if (problems.length) {
  console.log(`\njourney-mode-switch: ${problems.length} problem(s)`)
  for (const p of problems) console.log(`  - ${p}`)
  process.exit(1)
}
console.log('\njourney-mode-switch: all good')
process.exit(0)
