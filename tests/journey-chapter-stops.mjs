/**
 * A program held paused (stepping) in one chapter is stopped when the
 * journey moves into the next: that chapter starts with Run to hand, not
 * Resume, Step and Stop over the last chapter's program (CodeBot's
 * missions: the paused program carried on across chapters). A program
 * paused within a chapter stays paused. Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4185'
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
await page.waitForFunction(() => window.openCodeBot?.learn?.journey, null, { timeout: 30000 })
await page.keyboard.press('Escape')
await page.evaluate(() => { window.openCodeBot._pickTarget('codex') })
await page.waitForFunction(() => window.openCodeBot.device.targetId === 'codex', null, { timeout: 30000 })
await page.click('#btn-view')
await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text', null, { timeout: 15000 })
await page.waitForFunction(() => window.openCodeBot.device.simulating && window.openCodeBot.device.state === 'ready', null, { timeout: 30000 })

const CODE = 'from codex import *\nimport time\npixels.set(0, RED)\npixels.set(1, GREEN)\ntime.sleep(5)\n'
await page.evaluate(async (code) => {
  const item = {
    id: 'chapstop_test', title: 'Chapter stop test',
    chapters: [
      { title: 'Step', code, steps: [
        { id: 'chapstop_step', say: 'Press Step.', do: { event: 'stepped' } },
        { id: 'chapstop_read', say: 'Look at the board.' },
      ] },
      { title: 'Run', steps: [{ id: 'chapstop_run', say: 'Now press Run.', do: { runs: true } }] },
    ],
  }
  const pack = { id: 'chapstop-test', title: 'Chapter stop test', board: 'codex', items: [item] }
  await window.openCodeBot.learn.journey.start(pack, item, 'python', { now: true })
}, CODE)
await page.waitForSelector('.journey-bubble:not([hidden]) .journey-say', { timeout: 15000 })
await page.waitForTimeout(500)

const state = () => page.evaluate(() => ({
  state: window.openCodeBot.device.state,
  paused: window.openCodeBot.device.sim.paused,
  run: !document.getElementById('btn-run').hidden,
  say: document.querySelector('.journey-bubble .journey-say')?.textContent ?? '',
}))
const next = async (say) => {
  await page.click('.journey-bubble [data-journey="next"]')
  await page.waitForFunction((s) => (document.querySelector('.journey-bubble .journey-say')?.textContent ?? '').includes(s), say, { timeout: 10000 })
  await page.waitForTimeout(500)
}

// Step at rest: the program starts paused, and the step is met.
await page.click('#btn-step')
await page.waitForSelector('.journey-bubble [data-journey="next"]', { timeout: 15000 })
await page.waitForFunction(() => window.openCodeBot.device.sim.paused, null, { timeout: 15000 })

// Next, within the chapter: still paused.
await next('Look at the board')
const within = await state()
if (!within.paused) problems.push(`within the chapter, the paused program did not stay paused: ${JSON.stringify(within)}`)
else console.log('journey-chapter-stops: within a chapter, the paused program stays paused')

// Next, into the next chapter: stopped, Run to hand, and that stop is no run of this chapter's.
await next('Now press Run')
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 10000 }).catch(() => {})
await page.waitForTimeout(1000)
const into = await state()
const metAlready = await page.$('.journey-bubble [data-journey="next"]')
if (into.paused || into.state !== 'ready' || !into.run) problems.push(`into the next chapter, the paused program carried on: ${JSON.stringify(into)}`)
else if (metAlready) problems.push('into the next chapter, stopping the last chapter\'s program met its Run step')
else console.log('journey-chapter-stops: into the next chapter, the paused program is stopped and Run is to hand')

// A stopped CodeAIR lands before it is at rest, saying it is running again meanwhile: a forgotten run
// that comes back so meets nothing either (the states as the simulator sends them while it lands).
if (!problems.length) {
  await page.evaluate(() => {
    const w = window.openCodeBot.learn.journey.watcher
    w.forgetRun()
    w._state('running')
    w._state('running')
    w._state('ready')
  })
  await page.waitForTimeout(500)
  if (await page.$('.journey-bubble [data-journey="next"]')) problems.push('a forgotten run that said it was running again, as CodeAIR does while it lands, met the Run step')
  else console.log('journey-chapter-stops: a forgotten run that runs on while landing meets nothing')
}

// The student's own run meets it.
if (!problems.length) {
  await page.click('#btn-run')
  const met = await page.waitForSelector('.journey-bubble [data-journey="next"]', { timeout: 20000 }).then(() => true, () => false)
  if (!met) problems.push('a run in the new chapter did not meet its Run step')
  else console.log('journey-chapter-stops: a run in the new chapter meets its step')
}

await browser.close()
if (problems.length) {
  console.error('journey-chapter-stops: FAILED')
  for (const p of problems) console.error('  ' + p)
  process.exit(1)
}
console.log('journey-chapter-stops: passed')
process.exit(0)
