/**
 * Stepping draws each line's effect. A CodeX program runs a while (the view
 * plays its frames out a little behind the newest, as it does for anything
 * moving), is paused, and is stepped over three NeoPixel sets that take no
 * time. After each Step the board in view must show what the board holds now
 * (the simulator's last frame), not a frame from before it: Light Show's
 * "Step, and check pixel 0". Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium, devices } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4186'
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
if (!(await reachable(new globalThis.URL('sim-assets/codex/codex.glb', URL).href))) {
  console.log('sim-step-draw: skipped (no built simulator assets: npm run sim:assets, then npm run build)')
  process.exit(0)
}

const problems = []
const browser = await chromium.launch()
for (const [size, opts] of [['desktop', { viewport: { width: 1366, height: 768 } }], ['phone', devices['Pixel 7']]]) {
  const page = await browser.newPage(opts)
  page.on('pageerror', (err) => problems.push(`${size}: page error: ${err.message}`))
  await page.goto(URL)
  await page.waitForFunction(() => window.openCodeBot?.device, null, { timeout: 30000 })
  await page.evaluate(() => { window.openCodeBot._pickTarget('codex') })
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready' && window.openCodeBot.device.targetId === 'codex', null, { timeout: 30000 })
  await page.waitForFunction(() => window.openCodeBot.device.sim?.view?.figures?.size > 0, null, { timeout: 30000 })

  // Paused in the first sleep; its first Step runs the rest of it (frames
  // that move on in time), the next three each set pixel 0 in no time.
  const program = 'from codex import *\nimport time\ntime.sleep(1)\npixels.set(0, RED)\npixels.set(0, GREEN)\npixels.set(0, BLUE)\ntime.sleep(5)\n'

  // What the view draws (its playout of the frames) beside what the board
  // holds (the last frame the simulator sent), for pixel 0.
  const seen = () => page.evaluate(() => {
    const sim = window.openCodeBot.device.sim
    const p0 = [...sim.view.figures.values()][0].pixels[0]
    return {
      line: window.__line ?? null,
      holds: JSON.stringify(sim.lastFrame?.devices?.[0]?.pixels?.[0] ?? null),
      drawn: p0.level > 0 ? p0.color.getHexString() : 'off',
    }
  })

  await page.evaluate((src) => {
    const sim = window.openCodeBot.device.sim
    sim.setSpeed(1)
    window.__line = null
    sim.addEventListener('line', (e) => { window.__line = e.detail.line })
    return sim.run(src)
  }, program)
  await page.waitForFunction(() => window.openCodeBot.device.state === 'running', null, { timeout: 15000 })
  await page.waitForTimeout(400)
  await page.evaluate(() => window.openCodeBot.device.sim.pause())
  await page.waitForFunction(() => window.openCodeBot.device.sim.paused && window.__line, null, { timeout: 15000 })
  // On, a line at a time, to the first set (the sleep runs out on the way: frames that move on in time).
  for (let i = 0; i < 6 && (await page.evaluate(() => window.__line)) < 4; i++) {
    const at = await page.evaluate(() => window.__line)
    await page.evaluate(() => window.openCodeBot.device.sim.stepLine())
    await page.waitForFunction((n) => window.openCodeBot.device.sim.paused && window.__line && window.__line !== n, at, { timeout: 15000 })
  }

  const want = ['off', 'ff0000', '00ff00', '0000ff']
  for (let i = 0; i < 4; i++) {
    if (i) {
      await page.evaluate(() => window.openCodeBot.device.sim.stepLine())
      await page.waitForFunction((n) => window.openCodeBot.device.sim.paused && window.__line === n, 4 + i, { timeout: 15000 })
    }
    // A student looks a while before the next Step: seconds in which no
    // frame comes, and the view must still show the newest
    await page.waitForTimeout(3000)
    const s = await seen()
    if (s.drawn !== want[i]) problems.push(`${size}, Step ${i + 1} (paused at line ${s.line}): the view draws pixel 0 ${s.drawn}, the board holds ${s.holds}`)
  }
  // Resumed, the picture plays on from there: never back to a color before.
  const resumed = await page.evaluate(() => new Promise((done) => {
    const sim = window.openCodeBot.device.sim
    const p0 = [...sim.view.figures.values()][0].pixels[0]
    const drawn = new Set()
    const t0 = performance.now()
    const look = () => {
      drawn.add(p0.level > 0 ? p0.color.getHexString() : 'off')
      if (performance.now() - t0 < 600) requestAnimationFrame(look)
      else done([...drawn])
    }
    sim.resume()
    requestAnimationFrame(look)
  }))
  if (resumed.join() !== '0000ff') problems.push(`${size}, resumed: the view drew pixel 0 ${resumed.join(', then ')}, not blue alone`)
  await page.evaluate(() => window.openCodeBot.device.stop())
  await page.close()
}
await browser.close()

if (problems.length) {
  console.error('sim-step-draw: FAILED')
  for (const p of problems) console.error('  ' + p)
  process.exit(1)
}
console.log('sim-step-draw: each Step drew pixel 0 at once, as the board holds it, and Resume played on from there, on desktop and phone')
process.exit(0)
