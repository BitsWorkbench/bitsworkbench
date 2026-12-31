/**
 * Switching mode mid-journey pauses the coach, and the pause offers to carry
 * on in the new mode (docs/mission-packs.md, "Journeys"). In a journey of three
 * chapters begun in Blocks, with steps of one mode only, the third `fresh`
 * with its own file:
 *
 *   - switching to Python pauses it, with "Back to Blocks" and "Carry on in Python";
 *   - carrying on shows the second chapter's first step not yet done, its
 *     Python step and never the Blocks one, with the program as it was and the
 *     journey in Python from then on;
 *   - the first chapter's Python step counts as done, so the journey opened
 *     again in Python carries on at the same step;
 *   - switching back to Blocks pauses it again, and carrying on there returns
 *     to the Blocks step;
 *   - with the second chapter all done, carrying on goes into the third, from
 *     its own program;
 *   - at the finish, carrying on stays at the finish, and opened again it is still there;
 *   - starting the second chapter over clears its steps in both modes;
 *   - a chapter skipped in Blocks does not count as done in Python.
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
        { id: 'mode_test_one_py', mode: 'python', say: 'Chapter one, in Python.', point: 'run' },
      ] },
      { title: 'Two', steps: [
        { id: 'mode_test_read', say: 'Chapter two begins.', point: 'run' },
        { id: 'mode_test_blocks', mode: 'blocks', say: 'Drag a block.', point: 'run' },
        { id: 'mode_test_python', mode: 'python', say: 'Type a line.', point: 'run' },
        { id: 'mode_test_end', say: 'Both modes end here.', point: 'run' },
      ] },
      { title: 'Three', fresh: true, file: 'three.py', code: 'from codex import *\n\npixels.fill(BLUE)\n', steps: [
        { id: 'mode_test_three', say: 'Chapter three.', point: 'run' },
        { id: 'mode_test_three_py', mode: 'python', say: 'Chapter three, in Python.', point: 'run' },
        { id: 'mode_test_three_blocks', mode: 'blocks', say: 'Chapter three, in Blocks.', point: 'run' },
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

  // The chapter before counts as done in Python too: opened again in Python, the journey carries on here.
  check(await page.evaluate(() => window.openCodeBot.learn.journey.done.has('mode_test_one_py')), 'chapter one\'s Python step counts as done')
  await page.evaluate(() => { const j = window.openCodeBot.learn.journey; return j.start(j.pack, j.item, 'python') })
  await page.waitForTimeout(600)
  check((await state()).step === 'mode_test_python', `opened again in Python, it carries on at the same step (${(await state()).step})`)

  // Read on to chapter two's last step, then back to Blocks: paused again, and carrying on returns to the Blocks step.
  await next()
  check((await state()).step === 'mode_test_end', `Next goes on to chapter two's last step (${(await state()).step})`)
  await page.click('#btn-view')
  await page.waitForTimeout(600)
  check(await carry.isVisible() && (await carry.textContent()).includes('Blocks'), 'switching to Blocks now pauses it, offering Blocks')
  await carry.click()
  await page.waitForTimeout(600)
  const b = await state()
  check(b.mode === 'blocks' && b.step === 'mode_test_blocks', `carrying on in Blocks returns to the Blocks step (${JSON.stringify(b)})`)

  // Chapter two done in Blocks, on its last step: carrying on in Python goes into chapter three, from its own program.
  await next()
  await page.evaluate(() => window.openCodeBot.learn.journey.mark('mode_test_end'))
  await page.click('#btn-view')
  await page.waitForTimeout(600)
  await carry.click()
  await page.waitForTimeout(1200)
  const c = await state()
  check(c.mode === 'python' && c.step === 'mode_test_three', `with chapter two all done, carrying on goes into chapter three (${c.step})`)
  check((await page.evaluate(() => window.openCodeBot.workspace.pythonText ?? '')).includes('pixels.fill(BLUE)'), 'chapter three starts from its own program')

  // At the finish, carrying on in the other mode stays at the finish, though that mode has a step there never done.
  await next()
  await next()
  check(await page.locator('.journey-centre [data-journey="finish"]').isVisible(), 'Next reaches the finish')
  await page.click('#btn-view')
  await page.waitForTimeout(600)
  await carry.click()
  await page.waitForTimeout(600)
  const f = await state()
  check(f.mode === 'blocks' && !f.paused && f.step === undefined, `carrying on at the finish stays there (${JSON.stringify(f)})`)
  check(await page.locator('.journey-centre [data-journey="finish"]').isVisible(), 'the finish on show')
  await page.evaluate(() => { const j = window.openCodeBot.learn.journey; return j.start(j.pack, j.item, 'blocks') })
  await page.waitForTimeout(600)
  check(await page.locator('.journey-centre [data-journey="finish"]').isVisible(), `opened again in Blocks, it is still at the finish (${(await state()).step})`)

  // Starting chapter two over clears its steps in both modes.
  await page.evaluate(() => { const j = window.openCodeBot.learn.journey; return j.start(j.pack, j.item, 'blocks', { chapter: 1 }) })
  await page.waitForTimeout(600)
  const left = await page.evaluate(() => ['mode_test_blocks', 'mode_test_python', 'mode_test_three_py'].filter((id) => window.openCodeBot.learn.journey.done.has(id)))
  check(left.length === 0, `starting chapter two over clears both modes' steps there and after (${left})`)

  // A chapter skipped, not done, in Blocks does not count as done in Python.
  await page.evaluate(() => { const j = window.openCodeBot.learn.journey; return j.start(j.pack, j.item, 'blocks', { chapter: 2 }) })
  await page.waitForTimeout(600)
  await page.click('#btn-view')
  await page.waitForTimeout(600)
  await carry.click()
  await page.waitForTimeout(600)
  const skipped = await page.evaluate(() => ['mode_test_read', 'mode_test_python', 'mode_test_end'].filter((id) => window.openCodeBot.learn.journey.done.has(id)))
  check(skipped.length === 0, `carrying on past a chapter skipped in Blocks leaves it not done (${skipped})`)
}

await browser.close()
if (problems.length) {
  console.log(`\njourney-mode-switch: ${problems.length} problem(s)`)
  for (const p of problems) console.log(`  - ${p}`)
  process.exit(1)
}
console.log('\njourney-mode-switch: all good')
process.exit(0)
