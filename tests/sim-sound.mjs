/**
 * While the simulated board's speaker sounds, the simulator says so (Micro
 * Musician's review: nothing showed that sound was playing, and with the
 * speaker muted, or a laptop's volume down, a sound played unseen). With CodeX:
 *
 *   - a program's pitch shows "Playing a sound" while it sounds, and the note
 *     goes once it stops, and once the program stops;
 *   - with the speaker muted in the settings, the note says so;
 *   - paused, while the sound stands still, the note goes, and comes back on
 *     resuming.
 *
 * Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4228'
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
await page.waitForFunction(() => window.openCodeBot.device.simulating && window.openCodeBot.device.sim.view, null, { timeout: 30000 })

const PROGRAM = 'from codex import *\nimport time\nprint("sounding")\naudio.pitch(440, 2)\naudio.off()\nprint("quiet")\nwhile True:\n    time.sleep(0.05)\n'
const note = () => page.evaluate(() => {
  const n = document.querySelector('.sim-sound')
  const r = n.getBoundingClientRect()
  return { text: n.textContent, state: n.dataset.state ?? '', shown: !n.hidden && r.width > 0 }
})
/** The note, once it says `state` ('' for none), or as it is after 8 seconds. */
const noteSays = async (state) => {
  await page.waitForFunction((state) => (document.querySelector('.sim-sound').dataset.state ?? '') === state, state, { timeout: 8000 }).catch(() => {})
  return note()
}
const said = (n) => JSON.stringify(n)

await page.evaluate((code) => { window.openCodeBot.pythonEditor.value = code }, PROGRAM)
let at = await note()
check(!at.shown, `at rest, no note (${said(at)})`)
await page.click('#btn-run')
await page.waitForFunction(() => /sounding/.test(window.openCodeBot.terminal.text()), null, { timeout: 20000 })
at = await noteSays('on')
check(at.shown && /Playing a sound/.test(at.text), `while the pitch sounds, it says so (${said(at)})`)
await page.waitForFunction(() => /quiet/.test(window.openCodeBot.terminal.text()), null, { timeout: 20000 })
at = await noteSays('')
check(!at.shown, `once it stops sounding, the note goes (${said(at)})`)
await page.evaluate(() => window.openCodeBot._stop())

// The speaker muted in the settings: the note says it is.
await page.click('.sim-gear')
await page.click('.sim-vol[data-bus="speaker"] .sim-mute')
await page.keyboard.press('Escape')
await page.click('#btn-run')
await page.waitForFunction(() => /sounding/.test(window.openCodeBot.terminal.text().split('quiet').pop()), null, { timeout: 20000 })
at = await noteSays('muted')
check(at.shown && /muted/.test(at.text), `muted, the note says the speaker is muted (${said(at)})`)
// Paused while it sounds, the sound stands still: the note goes, and comes back on resuming.
await page.evaluate(() => window.openCodeBot.device.sim.pause())
at = await noteSays('')
check(!at.shown, `paused while it sounds, the note goes (${said(at)})`)
await page.evaluate(() => window.openCodeBot.device.sim.resume())
at = await noteSays('muted')
check(at.shown, `resumed, it is back (${said(at)})`)
// Stopped while it sounds: the note goes.
await page.evaluate(() => window.openCodeBot._stop())
at = await noteSays('')
check(!at.shown, `stopped while it sounds, the note goes (${said(at)})`)

await browser.close()
if (problems.length) {
  console.log(`\nsim-sound: ${problems.length} problem(s)`)
  for (const p of problems) console.log(`  - ${p}`)
  process.exit(1)
}
console.log('\nsim-sound: all good')
process.exit(0)
