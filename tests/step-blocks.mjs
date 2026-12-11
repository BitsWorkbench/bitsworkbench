/**
 * Stepping a program made of blocks, in the simulator: it pauses on blocks,
 * never on a line no block made (the import), and a journey's `stepped` is
 * met once a Step has landed, not at the press. Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4187'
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
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
page.on('pageerror', (err) => problems.push(`page error: ${err.message}`))
await page.goto(URL)
await page.waitForFunction(() => window.openCodeBot?.device, null, { timeout: 30000 })
await page.keyboard.press('Escape')
await page.evaluate(() => { window.openCodeBot._pickTarget('codex') })
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready' && window.openCodeBot.device.targetId === 'codex', null, { timeout: 30000 })

// Four colors on one pixel, as Light Show steps through them, made blocks.
await page.click('#btn-view')
await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text', null, { timeout: 15000 })
await page.evaluate(() => {
  window.openCodeBot.pythonEditor.value = 'from codex import *\npixels.set(0, RED)\npixels.set(0, GREEN)\npixels.set(0, BLUE)\npixels.set(0, WHITE)\n'
})
await page.click('#btn-view')
await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'blocks', null, { timeout: 15000 })

// What is shown when paused: the line, the block lit, pixel 0. And each
// `stepped` the journey hears, with what was shown at that moment.
await page.evaluate(() => {
  const app = window.openCodeBot
  const sim = app.device.sim
  window.__line = null
  sim.addEventListener('line', (e) => { window.__line = e.detail.line })
  window.__shown = () => {
    const lit = app.workspace.workspace.getAllBlocks(false).filter((b) => b.getSvgRoot()?.classList.contains('blocklyHighlighted'))
    return {
      line: Number(/(\d+)/.exec(document.getElementById('status-msg').textContent)?.[1]) || null,
      paused: sim.paused,
      state: app.device.state,
      // which of the program's blocks is lit: 0 for the first (red)
      lit: lit.map((b) => [...new Set((app._ran?.blockAt ?? []).filter(Boolean))].indexOf(b.id)),
      pixel0: JSON.stringify(sim.lastFrame?.devices?.[0]?.pixels?.[0] ?? null),
    }
  }
  window.__stepped = []
  const event = app.learn.event.bind(app.learn)
  app.learn.event = (name, ...rest) => {
    if (name === 'stepped') window.__stepped.push(window.__shown())
    return event(name, ...rest)
  }
  // Run starts the program paused at its first line, as Step at rest does.
  const run = app.device.run.bind(app.device)
  app.device.run = (code, opts) => run(code, { ...opts, stepFirst: true })
})
await page.click('#btn-run')
await page.waitForFunction(() => window.openCodeBot.device.sim.paused && window.__line, null, { timeout: 15000 })
// paused on a block, given the time the import takes (else as it was, after a while)
await page.waitForFunction(() => window.__shown().lit.length, null, { timeout: 8000 }).catch(() => {})
const first = await page.evaluate(() => window.__shown())
if (first.lit.join() !== '0' || first.pixel0 !== '[0,0,0]') {
  problems.push(`started paused, not on the first block (red) with pixel 0 still off: ${JSON.stringify(first)}`)
} else console.log(`step-blocks: started paused on the first block (line ${first.line}), pixel 0 off`)

// Each Step: met once landed, on the next block, with the color just run there to see.
for (let i = 0; i < 4; i++) {
  await page.click('#btn-step')
  await page.waitForFunction((n) => window.__stepped.length > n, i, { timeout: 10000 }).catch(() => {})
  const s = await page.evaluate((n) => window.__stepped[n] ?? null, i)
  if (!s) { problems.push(`Step ${i + 1}: never met`); break }
  if (i < 3) {
    if (!s.paused || s.lit.join() !== String(i + 1) || s.pixel0 === '[0,0,0]') {
      problems.push(`Step ${i + 1}: met before it landed on block ${i + 2} with a color shown: ${JSON.stringify(s)}`)
    }
  } else if (s.state === 'running') {
    problems.push(`the last Step: met before the program was over: ${JSON.stringify(s)}`)
  }
}
if (!problems.length) console.log('step-blocks: each Step met once it landed on the next block, and the last once the program was over')

await browser.close()
if (problems.length) {
  console.error('step-blocks: FAILED')
  for (const p of problems) console.error('  ' + p)
  process.exit(1)
}
process.exit(0)
