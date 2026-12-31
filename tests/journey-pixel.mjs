/**
 * A step can ask what the simulated board shows: `{ "pixel": 0, "color":
 * "GREEN" }`, NeoPixel 0 green while a program runs. In a CodeX journey
 * with that step:
 *
 *   - a run that lights pixel 0 red, or pixel 1 green, does not meet it;
 *   - a run that lights pixel 0 green, dimmed, does.
 *
 * Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4214'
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
  const app = window.openCodeBot
  await app.loadConverter()
  const item = {
    id: 'pixel_test', title: 'Pixel test',
    chapters: [{ title: 'Green', code: 'from codex import *\n', steps: [
      { id: 'pixel_test_green', say: 'Make pixel 0 **green**, then press **Run**.', point: 'run', do: { pixel: 0, color: 'GREEN' } },
    ] }],
  }
  const pack = { id: 'pixel-test', title: 'Pixel test', board: 'codex', items: [item] }
  const j = app.learn.journey
  await j.library.setGoals(pack.id, item.id, [])
  await j.start(pack, item, 'blocks', { now: true })
})
await page.waitForSelector('.journey-bubble:not([hidden]) .journey-say', { timeout: 15000 })

// Put a program in and run it to its end.
async function run(program) {
  await page.evaluate((p) => {
    const app = window.openCodeBot
    app.workspace.replaceBlocks(app.blocksFromPython(p).state)
    window.__ended = false
    let ran = false
    app.device.addEventListener('state', function on(e) {
      if (e.detail.state === 'running') ran = true
      else if (ran && e.detail.state === 'ready') { window.__ended = true; app.device.removeEventListener('state', on) }
    })
  }, program)
  await page.waitForTimeout(400)
  await page.click('#btn-run')
  await page.waitForFunction(() => window.__ended, null, { timeout: 30000 })
  await page.waitForTimeout(600)
}
const met = () => page.evaluate(() => window.openCodeBot.learn.journey.done.has('pixel_test_green'))

await run('from codex import *\nimport time\n\npixels.set(0, RED)\npixels.set(1, GREEN)\ntime.sleep(0.5)\n')
check(!(await met()), 'pixel 0 red and pixel 1 green do not meet "pixel 0 green"')
await run('from codex import *\nimport time\n\npixels.set(0, BLACK)\npixels.set(1, BLACK)\npixels.set(0, GREEN, brightness=20)\ntime.sleep(0.5)\n')
check(await met(), 'pixel 0 green, dimmed, meets it')

await browser.close()
if (problems.length) {
  console.log(`\njourney-pixel: ${problems.length} problem(s)`)
  for (const p of problems) console.log(`  - ${p}`)
  process.exit(1)
}
console.log('\njourney-pixel: all good')
process.exit(0)
