/**
 * Stepping a program in the simulator: one made of blocks pauses on blocks,
 * never on a line no block made (the import); typed Python starts past its
 * imports; and a journey's `stepped` is met once a Step has landed, not at
 * the press. Run it after `npm run build`.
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
})

// Step at rest: the program starts paused, on its first block (the import
// runs on), and the journey hears the step once it is there.
await page.click('#btn-step')
await page.waitForFunction(() => window.__stepped.length > 0, null, { timeout: 15000 }).catch(() => {})
const first = await page.evaluate(() => window.__stepped[0] ?? window.__shown())
if (!first.paused || first.lit.join() !== '0' || first.pixel0 !== '[0,0,0]') {
  problems.push(`Step at rest: not met paused on the first block (red) with pixel 0 still off: ${JSON.stringify(first)}`)
} else console.log(`step-blocks: Step at rest met paused on the first block (line ${first.line}), pixel 0 off`)

// Each Step: met once landed, on the next block, with the color just run there to see.
for (let i = 1; i <= 4; i++) {
  await page.click('#btn-step')
  await page.waitForFunction((n) => window.__stepped.length > n, i, { timeout: 10000 }).catch(() => {})
  const s = await page.evaluate((n) => window.__stepped[n] ?? null, i)
  if (!s) { problems.push(`Step ${i + 1}: never met`); break }
  if (i < 4) {
    if (!s.paused || s.lit.join() !== String(i) || s.pixel0 === '[0,0,0]') {
      problems.push(`Step ${i + 1}: met before it landed on block ${i + 1} with a color shown: ${JSON.stringify(s)}`)
    }
  } else if (s.state === 'running') {
    problems.push(`the last Step: met before the program was over: ${JSON.stringify(s)}`)
  }
}
if (!problems.length) console.log('step-blocks: each Step met once it landed on the next block, and the last once the program was over')

// Typed Python steps by line, but from rest it starts after the imports:
// stepping an import shows nothing.
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 15000 })
await page.click('#btn-view')
await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text', null, { timeout: 15000 })
await page.evaluate(() => {
  window.openCodeBot.pythonEditor.value = '# Light Show\nfrom codex import *\n\nimport time\npixels.set(0, RED)\npixels.set(0, GREEN)\n'
  window.__stepped = []
})
await page.click('#btn-step')
await page.waitForFunction(() => window.__stepped.length > 0, null, { timeout: 15000 }).catch(() => {})
const typed = await page.evaluate(() => ({ ...(window.__stepped[0] ?? window.__shown()), marked: window.openCodeBot.pythonEditor.selectedText }))
if (!typed.paused || typed.line !== 5 || typed.pixel0 !== '[0,0,0]') {
  problems.push(`typed Python, Step at rest: not met paused at line 5, the first after the imports: ${JSON.stringify(typed)}`)
} else console.log(`step-blocks: typed Python, Step at rest paused at line 5 (${typed.marked}), past the imports`)
await page.click('#btn-step')
await page.waitForFunction(() => window.__stepped.length > 1, null, { timeout: 10000 }).catch(() => {})
const red = await page.evaluate(() => window.__stepped[1] ?? null)
if (!red || red.line !== 6 || red.pixel0 === '[0,0,0]') problems.push(`typed Python, the next Step: not met at line 6 with red shown: ${JSON.stringify(red)}`)
await page.evaluate(() => window.openCodeBot.device.stop())

await browser.close()
if (problems.length) {
  console.error('step-blocks: FAILED')
  for (const p of problems) console.error('  ' + p)
  process.exit(1)
}
process.exit(0)
