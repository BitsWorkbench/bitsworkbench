/**
 * A journey's places in the program stay clear of an open category's blocks.
 * With CodeX's widest category open on a Chromebook (Screen's blocks reach
 * most of the way across), a step pointing under a block (`after:`) must not
 * point at a spot under the open category, where a drop throws the block
 * away: reveal scrolls the program out from under it. Run it after
 * `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium, devices } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4188'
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

// CodeX, with Heartbeat's program made blocks: the wait is the block to drop under.
async function open(opts) {
  const page = await browser.newPage(opts)
  page.on('pageerror', (err) => problems.push(`page error: ${err.message}`))
  await page.goto(URL)
  await page.waitForFunction(() => window.openCodeBot?.learn?.journey?.places, null, { timeout: 30000 })
  await page.keyboard.press('Escape')
  await page.evaluate(() => { window.openCodeBot._pickTarget('codex') })
  await page.waitForFunction(() => window.openCodeBot.device.targetId === 'codex', null, { timeout: 30000 })
  await page.click('#btn-view')
  await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text', null, { timeout: 15000 })
  await page.evaluate(() => {
    window.openCodeBot.pythonEditor.value = 'from codex import *\nimport time\npixels.set(0, RED)\ntime.sleep(1)\n'
  })
  await page.click('#btn-view')
  await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'blocks', null, { timeout: 15000 })
  await page.waitForTimeout(500)
  return page
}
const page = await open({ viewport: { width: 1366, height: 768 } })

// The widest category, opened: its blocks over the program.
const opened = await page.evaluate(() => {
  const places = window.openCodeBot.learn.journey.places
  const ws = places.workspace
  ws.scroll(0, 0)
  let widest = null
  for (const item of ws.getToolbox().getToolboxItems()) {
    const id = item.getId?.()
    if (!id || !item.isSelectable?.() || item.isVisible?.() === false) continue
    places.openPalette(id)
    const w = ws.getFlyout()?.isVisible() ? ws.getFlyout().getWidth() : 0
    if (!widest || w > widest.w) widest = { id, w }
  }
  places.openPalette(widest.id)
  return widest
})
await page.waitForTimeout(300)

const place = 'after:time.sleep(...)'
const where = () => page.evaluate((place) => {
  const places = window.openCodeBot.learn.journey.places
  const r = document.querySelector('.blocklyFlyout:not([style*="display: none"])')?.getBoundingClientRect()
  return { box: places.resolve(place)?.box ?? null, flyoutRight: r && r.width ? r.right : null, open: !!places.workspace.getFlyout()?.isVisible() }
}, place)

const before = await where()
// The program's start still has its place (seen through the open category, as before): a step dragging a block to the start.
if (!(await page.evaluate(() => !!window.openCodeBot.learn.journey.places.resolve('start')))) problems.push(`start lost its place with ${opened.id} open`)
if (!before.open || !before.flyoutRight) problems.push(`no category open to test with: ${JSON.stringify({ opened, before })}`)
// Under the open category, the place is not where a student can drop.
if (before.box && before.box.x < before.flyoutRight) problems.push(`${place} resolved under the open ${opened.id} category: ${JSON.stringify(before)}`)
await page.evaluate((place) => window.openCodeBot.learn.journey.places.reveal(place), place)
await page.waitForTimeout(500)
const after = await where()
if (!after.box) problems.push(`${place} not in sight after reveal, with ${opened.id} open: ${JSON.stringify(after)}`)
else if (after.box.x < after.flyoutRight) problems.push(`${place} still under the open ${opened.id} category after reveal: ${JSON.stringify(after)}`)
else if (!after.open) problems.push(`the category closed: ${JSON.stringify(after)}`)

// The student drags a block from the open category to where the step points:
// the category closes as the drag starts, the program stays put, and the
// block goes in under the wait.
if (after.box) {
  const from = await page.evaluate(() => window.openCodeBot.learn.journey.places.resolve('palette-item:display.show(...)')?.box ?? null)
  if (!from) problems.push(`no display.show block in the open ${opened.id} category`)
  else {
    await page.mouse.move(from.x + 12, from.y + 12)
    await page.mouse.down()
    await page.mouse.move(from.x + 40, from.y + 40, { steps: 5 })
    const during = await where()
    // the block's top left where the step's spot starts, held by where it was picked up
    await page.mouse.move(after.box.x + 12, after.box.y + 12, { steps: 15 })
    await page.mouse.up()
    await page.waitForTimeout(500)
    const code = await page.evaluate(() => window.openCodeBot.learn.journey.places.programText())
    if (Math.abs((during.box?.x ?? -1) - after.box.x) > 2) problems.push(`the program moved as the drag started: ${JSON.stringify({ after: after.box, during })}`)
    if (!/time\.sleep\(1\)\ndisplay\.show\(/.test(code)) problems.push(`the block did not go in under the wait: ${JSON.stringify(code)}`)
    // The student scrolls a little: the program moves with it, and does not snap back left.
    const x0 = await page.evaluate(() => window.openCodeBot.learn.journey.places.programBlock('time.sleep(...)').getSvgRoot().getBoundingClientRect().x)
    await page.mouse.move(after.box.x + 100, after.box.y + 120)
    await page.mouse.wheel(0, 60)
    await page.waitForTimeout(400)
    const x1 = await page.evaluate(() => window.openCodeBot.learn.journey.places.programBlock('time.sleep(...)').getSvgRoot().getBoundingClientRect().x)
    if (Math.abs(x1 - x0) > 4) problems.push(`a scroll after the drop moved the program sideways by ${Math.round(x1 - x0)} px`)
  }
}

// Through a journey, as a mission plays it: a step dragging a block from the
// category to under the wait. The category opens after the step shows, and
// the spot where the block goes is brought out from under it.
{
  const jp = await open({ viewport: { width: 1366, height: 768 } })
  const got = await jp.evaluate(async (id) => {
    const app = window.openCodeBot
    const j = app.learn.journey
    const code = 'from codex import *\nimport time\npixels.set(0, RED)\ntime.sleep(1)\n'
    const item = {
      id: 'flyout_test', title: 'Flyout test',
      chapters: [{ title: 'Under the wait', code, steps: [
        { id: 'flyout_test_drag', say: 'Drag **show** under the wait.', point: 'palette-item:display.show(...)', palette: id, to: 'after:time.sleep(...)', do: { order: ['time.sleep(1)', 'display.show('] } },
      ] }],
    }
    const pack = { id: 'flyout-test', title: 'Flyout test', board: 'codex', items: [item] }
    const ok = await j.start(pack, item, 'blocks', { now: true })
    const places = j.places
    let box = null
    for (let i = 0; i < 40 && !box; i++) {
      await new Promise((r) => setTimeout(r, 250))
      box = places.resolve('after:time.sleep(...)')?.box ?? null
    }
    const r = document.querySelector('.blocklyFlyout:not([style*="display: none"])')?.getBoundingClientRect()
    return { ok, open: !!places.workspace.getFlyout()?.isVisible(), box, flyoutRight: r && r.width ? r.right : null }
  }, opened.id)
  if (!got.ok || !got.open) problems.push(`journey: the step did not open the ${opened.id} category: ${JSON.stringify(got)}`)
  else if (!got.box) problems.push(`journey: where the block goes is not in sight with ${opened.id} open: ${JSON.stringify(got)}`)
  else if (got.box.x < got.flyoutRight) problems.push(`journey: where the block goes is under the open ${opened.id} category: ${JSON.stringify(got)}`)
  else console.log(`journey-flyout: in a journey, the spot under the wait is brought clear of the open ${opened.id} category`)
  await jp.close()
}

// A phone: the open category leaves no room beside it, so the place stays
// where it is (the category closes as the drag starts) and is not lost.
{
  const phone = await open({ ...devices['Pixel 7'] })
  const shown = await phone.evaluate(async ({ place, id }) => {
    const places = window.openCodeBot.learn.journey.places
    places.openPalette(id)
    places.reveal(place)
    await new Promise((r) => setTimeout(r, 400))
    return { open: !!places.workspace.getFlyout()?.isVisible(), box: places.resolve(place)?.box ?? null, sleep: !!places.programBlock('time.sleep(...)') }
  }, { place, id: opened.id })
  if (!shown.sleep || !shown.open) problems.push(`phone: no program or no open category to test with: ${JSON.stringify(shown)}`)
  else if (!shown.box) problems.push(`phone: ${place} has no place with ${opened.id} open: ${JSON.stringify(shown)}`)
  else console.log(`journey-flyout: on a phone, ${place} keeps its place with ${opened.id} open`)
  await phone.close()
}

await browser.close()
if (problems.length) {
  console.error('journey-flyout: FAILED')
  for (const p of problems) console.error('  ' + p)
  process.exit(1)
}
console.log(`journey-flyout: with ${opened.id} open (${Math.round(opened.w)} px), ${place} is revealed right of it, and a block dragged there goes in`)
process.exit(0)
