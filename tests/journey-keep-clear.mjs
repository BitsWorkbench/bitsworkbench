/**
 * The coach's bubble keeps clear of what a step needs from the palette, as
 * Coding with Robots' review found it did not:
 *
 *   - a step pointing at a category, with where the block goes named (Drive's
 *     set motor, under the left motor's): once the student opens the category,
 *     the bubble, and folded, its chip, are off the flyout of blocks;
 *   - a step pointing at a category with nowhere named (make a variable): the
 *     bubble is off the program, where the block will go;
 *   - a step pointing at a block of the program, its new block from the
 *     palette (a wait after it): the bubble is off the room under that block,
 *     and still points at it;
 *   - a step asking for a copy of a block: the copy Duplicate makes opens near
 *     the block, and the bubble moves off it, so it can be taken hold of.
 *
 * Played in blocks, and the first in Python too, at a Chromebook's size and
 * on a phone (a Pixel 7), in a copy of the CodeBot mission in
 * tests/fixtures/square-dance.json. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium, devices } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4197'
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
/** Do two boxes ({ x, y, w, h }) meet? */
const meet = (a, b) => !!a && !!b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
const show = (b) => (b ? `${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}x${Math.round(b.h)}` : 'none')

const pack = JSON.parse(readFileSync(new globalThis.URL('./fixtures/square-dance.json', import.meta.url), 'utf8'))
pack.id = 'KEEP_CLEAR'
pack.title = 'Keep clear'
const journey = pack.missions[0].flow.find((f) => f.type === 'journey')
journey.chapters = [{
  ...journey.chapters[0],
  steps: [
    { id: 'K_drive', goal: 'Run the right motor backward', say: 'From **Drive**, drag **set motor** under **set LEFT motor**, pick **right**, and make its power **-50**.', point: 'palette:move', palette: 'move', to: 'after:motors.run(LEFT, 50)', do: { has: 'motors.run(RIGHT, -50)' } },
    { id: 'K_var', goal: 'Make delay', say: 'Open **Variables**, press **Create variable** and name it **delay**. Then drag **set delay to** to the very top of your program.', point: 'palette:variables', do: { has: 'delay = 1' } },
    { id: 'K_wait', goal: 'Wait after it', say: 'Now add a 1 second wait after this one, and after the next one too.', point: 'block:time.sleep(1)', palette: 'basics', do: { order: ['time.sleep(1)', 'time.sleep(1)'] } },
    { id: 'K_copy', goal: 'Copy the wait', say: 'Turn it off after its turn, the way the first one does. Right-click (or press and hold) this **wait** block, pick **Duplicate**, and snap the copy in at the end.', point: 'block:time.sleep(1)', do: { has: 'time.sleep(1)', min: 9 }, hints: ['Right-click it.'], onward: true },
  ],
}]
const text = JSON.stringify(pack)

const SIZES = [
  ['Chromebook 1366x768', { viewport: { width: 1366, height: 768 } }],
  ['Pixel 7', devices['Pixel 7']],
]

const browser = await chromium.launch()
for (const [size, device] of SIZES) {
  console.log(size)
  const context = await browser.newContext({ ...device, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.on('pageerror', (e) => problems.push(`${size}: page error: ${e.message}`))
  await page.addInitScript(([board, id]) => {
    if (sessionStorage.getItem('keep')) return
    sessionStorage.setItem('keep', '1')
    localStorage.clear()
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.packs.v1', 'all')
    localStorage.setItem('opencodebot.device.v1', board)
    localStorage.setItem('opencodebot.learn.runOn.v1', JSON.stringify({ [id]: 'sim' }))
  }, [pack.board, pack.id])
  await page.goto(URL, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  await page.evaluate(() => window.openCodeBot.loadConverter())
  const choose = async () => {
    const asked = await page.$('#modal[open] button[value="choice:replace"], #modal[open] button[value="choice:sim"]')
    if (asked) await asked.click()
  }
  await page.evaluate(async (text) => {
    const learn = window.openCodeBot.learn
    await learn.library.add(text)
    await learn.open(JSON.parse(text).id)
    await learn._beginMission(0)
  }, text)
  await page.waitForSelector('.journey-centre [data-journey="begin"], .journey-bubble:not([hidden])', { timeout: 60000 })
  if (await page.$('.journey-centre:not([hidden]) [data-journey="begin"]')) await page.click('.journey-centre [data-journey="begin"]')
  await page.waitForTimeout(500)
  await choose()
  await page.waitForFunction(() => window.openCodeBot.learn.journey.steps?.[window.openCodeBot.learn.journey.index]?.id === 'K_drive', null, { timeout: 30000 })
  await page.waitForTimeout(500)
  await choose()

  /** The boxes that matter now: the bubble (or its chip), the open flyout, the program. */
  const boxes = () => page.evaluate(() => {
    const box = (el) => {
      const r = el && !el.hidden && el.getBoundingClientRect()
      return r && r.width && r.height ? { x: r.left, y: r.top, w: r.width, h: r.height } : null
    }
    const j = window.openCodeBot.learn.journey
    const b = document.querySelector('.journey-bubble')
    const folded = b.classList.contains('folded')
    const flyout = j.places.workspace.getFlyout?.()?.isVisible?.() ? box(document.querySelector('.blocklyToolboxFlyout')) : null
    const place = j._locate(j.steps[j.index])?.box ?? null
    return { bubble: box(folded ? b.querySelector('.journey-chip') : b), flyout, program: j.places.boxes('program')[0] ?? null, place, side: b.dataset.side }
  })
  // The coach looks again four times a second: past two of those, the bubble is where it stays.
  const settle = () => page.waitForTimeout(800)

  // 1. Drive opened: the bubble, and folded its chip, off its blocks.
  await page.evaluate(() => {
    const j = window.openCodeBot.learn.journey
    j.places.openPalette('move')
  })
  await settle()
  let at = await boxes()
  check(!!at.flyout, `${size}: Drive's blocks are open (${show(at.flyout)})`)
  check(at.bubble && !meet(at.bubble, at.flyout), `${size}: Drive open, the bubble (${show(at.bubble)}) is off its blocks (${show(at.flyout)})`)
  await page.click('.journey-bubble [data-journey="fold"]')
  await settle()
  at = await boxes()
  check(at.bubble && !meet(at.bubble, at.flyout), `${size}: folded, its chip (${show(at.bubble)}) is off Drive's blocks (${show(at.flyout)})`)
  await page.click('.journey-bubble [data-journey="unfold"]')

  // 2. A variable to make, nowhere named: the bubble off the program.
  await page.evaluate(() => {
    const j = window.openCodeBot.learn.journey
    j.places.workspace.getToolbox()?.clearSelection?.()
    j._go(1)
  })
  await settle()
  at = await boxes()
  check(at.bubble && !meet(at.bubble, at.program), `${size}: making a variable, the bubble (${show(at.bubble)}) is off the program (${show(at.program)})`)

  // 3. A wait after a block of the program: the bubble beside that block, pointing at it, off the room under it.
  await page.evaluate(() => window.openCodeBot.learn.journey._go(2))
  await settle()
  at = await boxes()
  const under = at.place && { x: at.place.x, y: at.place.y + at.place.h, w: at.place.w, h: 56 }
  check(at.bubble && !meet(at.bubble, under), `${size}: a wait after a block, the bubble (${show(at.bubble)}) is off the room under it (${show(under)})`)
  check(at.side && at.side !== 'none', `${size}: and points at the block (on its ${at.side})`)
  // 4. A block copied with its menu: the bubble off the copy.
  await page.evaluate(() => {
    const j = window.openCodeBot.learn.journey
    j.places.workspace.getToolbox()?.clearSelection?.()
    j._go(3)
  })
  await settle()
  const from = await page.evaluate(() => {
    const j = window.openCodeBot.learn.journey
    window.copied = new Set(j.places.workspace.getAllBlocks().map((b) => b.id))
    const r = j.places.programBlock('time.sleep(1)').getSvgRoot().getBoundingClientRect()
    return { x: r.left + 10, y: r.top + 10 }
  })
  await page.mouse.click(from.x, from.y, { button: 'right' })
  await page.locator('.blocklyContextMenu .blocklyMenuItem', { hasText: 'Duplicate' }).first().click()
  await page.waitForTimeout(1500)
  const { copy, share, bubble } = await page.evaluate(() => {
    const b = window.openCodeBot.learn.journey.places.workspace.getTopBlocks().find((b) => !window.copied.has(b.id))
    const r = b?.getSvgRoot().getBoundingClientRect(), u = document.querySelector('.journey-bubble').getBoundingClientRect()
    if (!b) return { copy: null }
    const over = Math.max(0, Math.min(r.right, u.right) - Math.max(r.left, u.left)) * Math.max(0, Math.min(r.bottom, u.bottom) - Math.max(r.top, u.top))
    const box = (r) => ({ x: r.left, y: r.top, w: r.width, h: r.height })
    return { copy: box(r), share: over / (r.width * r.height), bubble: box(u) }
  })
  check(copy && share < 0.1, `${size}: the bubble (${show(bubble)}) is off the copy just made (${show(copy)}; ${Math.round(share * 100)}% covered)`)

  // 5. In Python, Drive's cards open: the bubble off them.
  await page.evaluate(() => document.getElementById('btn-view').click())
  await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text')
  await page.waitForTimeout(500)
  await choose()
  await page.evaluate(() => {
    const j = window.openCodeBot.learn.journey
    j._go(0)
    j.places.openPalette('move')
  })
  await settle()
  const py = await page.evaluate(() => {
    const r = document.getElementById('py-flyout')?.getBoundingClientRect()
    return r && r.width ? { x: r.left, y: r.top, w: r.width, h: r.height } : null
  })
  at = await boxes()
  check(!!py, `${size}: in Python, Drive's cards are open (${show(py)})`)
  check(at.bubble && !meet(at.bubble, py), `${size}: in Python, the bubble (${show(at.bubble)}) is off Drive's cards (${show(py)})`)
  await context.close()
}
await browser.close()

if (problems.length) {
  console.log(`\njourney-keep-clear: ${problems.length} problem(s)`)
  process.exit(1)
}
console.log('\njourney-keep-clear: all good')
// Its preview server is a child of this process: exiting stops it (its 'exit' handler).
process.exit(0)
