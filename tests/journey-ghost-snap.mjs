/**
 * A block dropped loose near the ghost's outline goes in there (CodeBot's
 * review: a block let go beside the dashed outline sat loose, and the step
 * never ticked). In a CodeX journey whose step asks for "set all neopixels"
 * under the show block, with the ghost:
 *
 *   - the block dragged from the palette and let go about 50 px from the
 *     outline (past Blockly's own snap) goes in under the show block, and the
 *     step is met;
 *   - one let go far from the outline stays where it was dropped;
 *   - another kind of block let go as near stays where it was dropped;
 *   - with a block already under the spot, it goes in between, and the rest
 *     of the program stays joined under it.
 *
 * Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4207'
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

// Start the journey afresh; a second time, its file holds the block dropped before, so the app asks to replace it.
const open = async (code = 'from codex import *\n\ndisplay.show("Hi")\n') => {
  await page.evaluate(async (code) => {
    const item = {
      id: 'snap_test', title: 'Snap test',
      chapters: [{ title: 'Snapping', code, steps: [
        { id: 'snap_test_add', say: 'Drag **set all neopixels** under your show block.', point: 'palette-item:pixels.fill(...)', palette: 'lights', to: 'after:display.show(...)', do: { has: 'pixels.fill(...)' }, fx: ['ghost'] },
      ] }],
    }
    const pack = { id: 'snap-test', title: 'Snap test', board: 'codex', items: [item] }
    const j = window.openCodeBot.learn.journey
    await j.library.setGoals(pack.id, item.id, [])
    // Not awaited: it waits on the question, answered below.
    window.__started = j.start(pack, item, 'blocks', { now: true, chapter: 0 }).then(() => true)
  }, code)
  for (let i = 0; i < 40; i++) {
    const asked = await page.$('#modal[open] button[value="choice:replace"]')
    if (asked) await asked.click()
    if (await page.evaluate(() => window.__started && Promise.race([window.__started, new Promise((r) => setTimeout(() => r(false), 250))]))) return
  }
  problems.push('the journey did not start')
}

// Drag a block (by default "set all neopixels", the step's) from the palette, let go at (dx, dy) from the outline's top left.
async function dropNear(dx, dy, item = 'pixels.fill(...)', palette = null) {
  await page.waitForSelector('.journey-fx-slot:not([hidden])', { timeout: 15000 })
  await page.waitForTimeout(800)
  if (palette) {
    await page.evaluate((id) => window.openCodeBot.learn.journey.places.openPalette(id), palette)
    await page.waitForTimeout(500)
  }
  const from = await page.evaluate((item) => {
    const b = window.openCodeBot.learn.journey.places.resolve(`palette-item:${item}`)?.box
    return b && { x: b.x + 12, y: b.y + 10 }
  }, item)
  const slot = await page.locator('.journey-fx-slot').boundingBox()
  if (!from || !slot) return problems.push(`nothing to drag (${JSON.stringify({ from, slot })})`)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let k = 1; k <= 12; k++) await page.mouse.move(from.x + (slot.x + dx + 12 - from.x) * k / 12, from.y + (slot.y + dy + 10 - from.y) * k / 12)
  await page.mouse.up()
  await page.waitForTimeout(900)
}
const shape = () => page.evaluate(() => {
  const ws = window.openCodeBot.workspace.workspace
  const fill = ws.getAllBlocks(false).find((b) => b.type === 'codex_pixels_fill')
  return { parent: fill?.getParent()?.type ?? null, loose: !!fill && !fill.getParent(), met: window.openCodeBot.learn.journey.done.has('snap_test_add') }
})

await open()
await dropNear(40, 30)
const near = await shape()
check(near.parent !== null && !near.loose, `let go 50 px from the outline, it goes in (${JSON.stringify(near)})`)
check(/show/.test(near.parent ?? ''), `under the show block (${near.parent})`)
check(near.met, 'and the step is met')

await open()
await dropNear(260, 200)
const far = await shape()
check(far.loose && !far.met, `let go far from it, it stays loose (${JSON.stringify(far)})`)

// Another kind of block let go as near: it is not the step's, so it stays where it was dropped.
await open()
await dropNear(40, 30, 'time.sleep(...)', 'basics')
const other = await page.evaluate(() => {
  const ws = window.openCodeBot.workspace.workspace
  const sleep = ws.getAllBlocks(false).find((b) => b.type === 'ocb_wait')
  return { found: !!sleep, loose: !!sleep && !sleep.getParent() }
})
check(other.found && other.loose, `another kind of block let go as near stays loose (${JSON.stringify(other)})`)

// A block already under the spot: the new one goes in between, the rest of the program under it.
await open('from codex import *\n\ndisplay.show("Hi")\ndisplay.show("Bye")\n')
await dropNear(40, 30)
const between = await page.evaluate(() => {
  const ws = window.openCodeBot.workspace.workspace
  const loose = ws.getTopBlocks(false).filter((b) => b.type === 'codex_pixels_fill' || /show/.test(b.type)).length
  return { code: window.openCodeBot._currentPython(), loose }
})
const lines = between.code.split('\n').filter((l) => /display\.show|pixels\.fill/.test(l)).map((l) => l.trim().split('(')[0])
check(lines.join(' ') === 'display.show pixels.fill display.show', `it goes in between, the rest under it (${lines.join(', ')})`)

await browser.close()
if (problems.length) {
  console.log(`\njourney-ghost-snap: ${problems.length} problem(s)`)
  for (const p of problems) console.log(`  - ${p}`)
  process.exit(1)
}
console.log('\njourney-ghost-snap: all good')
process.exit(0)
