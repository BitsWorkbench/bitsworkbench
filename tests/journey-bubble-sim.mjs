/**
 * On a phone the blocks area is short (on a Pixel 7, about 230px under the
 * open palette), and a step's drop point can sit just under the block it
 * rings, leaving no room beside the block for a bubble clear of both. The
 * bubble then goes over the simulator, never over the drop point. Steps from
 * Coding with CodeX, each a block dragged from the palette, in a copy of its
 * first mission:
 *
 *   - a small heart after the wait (Heartbeat): where it goes is in sight;
 *   - a wait after red, between red and green (Light Show);
 *   - a small heart, and a wait, after a block the program does not have
 *     (the student changed it): where it goes is not in sight, so it goes
 *     under the program.
 *
 * At rest, the bubble covers neither the block it rings in the palette nor
 * the drop point, and stays inside the window, at a Chromebook's size and on
 * a Pixel 7; when it is not beside the block, it is over the simulator.
 * Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium, devices } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4217'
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

const HEADER = 'from codex import *\nimport time\n\n'
const CASES = [
  {
    name: 'a small heart after the wait',
    code: `${HEADER}display.show(pics.HEART)\ntime.sleep(1)\n`,
    step: { id: 'B_small', goal: 'Then a small heart', say: 'From **Screen**, drag **show** in under the wait.', point: 'palette-item:display.show(...)', palette: 'screen', to: 'after:time.sleep(...)', do: { order: ['display.show(pics.HEART)', 'time.sleep(1)', 'display.show(...)'] } },
  },
  {
    name: 'a wait after red',
    code: `${HEADER}pixels.set(0, RED)\npixels.set(0, GREEN)\npixels.set(0, BLUE)\n`,
    step: { id: 'B_wait', goal: 'Wait after red', say: 'Drag **wait** in just under the red block.', point: 'palette-item:time.sleep(...)', palette: 'basics', to: 'after:pixels.set(0, RED)', do: { order: ['pixels.set(0, RED)', 'time.sleep(...)', 'pixels.set(0, GREEN)'] } },
  },
  {
    name: 'a small heart after a wait the program lacks',
    code: `${HEADER}display.show(pics.HEART)\n`,
    // Words as long as Heartbeat's, with its tip: a bubble too tall for the room above the block.
    step: { id: 'B_nowait', goal: 'Then a small heart', say: 'Now drag another **show** from **Screen** under the **wait**, drop a picture on it, and pick **small heart** from its list. Then press **Run** and watch the heart beat: big, then small, again and again.', point: 'palette-item:display.show(...)', palette: 'screen', to: 'after:time.sleep(...)', do: { order: ['display.show(pics.HEART)', 'time.sleep(1)', 'display.show(...)'] } },
  },
  {
    name: 'a wait after a block the program lacks',
    code: `${HEADER}pixels.set(0, PINK)\npixels.set(0, PINK)\npixels.set(0, PINK)\n`,
    step: { id: 'B_gone', goal: 'Wait after red', say: 'Drag **wait** in just under the red block.', point: 'palette-item:time.sleep(...)', palette: 'basics', to: 'after:pixels.set(0, RED)', do: { order: ['pixels.set(0, RED)', 'time.sleep(...)'] } },
  },
]

const pack = JSON.parse(readFileSync(new globalThis.URL('../public/learn/packs/LCX.json', import.meta.url), 'utf8'))
pack.id = 'BUBBLE_SIM'
pack.title = 'Bubble over the simulator'
pack.missions = pack.missions.slice(0, 1)
const journey = pack.missions[0].flow.find((f) => f.type === 'journey')
journey.chapters = CASES.map((c, i) => ({ ...journey.chapters[0], id: `B_C${i}`, title: c.name, code: c.code, steps: [c.step] }))
const text = JSON.stringify(pack)

const SIZES = [
  ['Chromebook 1366x768', { viewport: { width: 1366, height: 768 } }, false],
  ['Pixel 7', devices['Pixel 7'], true],
]

const browser = await chromium.launch()
for (const [size, device, phone] of SIZES) {
  let overSim = 0
  console.log(size)
  const context = await browser.newContext({ ...device, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.on('pageerror', (e) => problems.push(`${size}: page error: ${e.message}`))
  await page.addInitScript(([board, id]) => {
    if (sessionStorage.getItem('bubble-sim')) return
    sessionStorage.setItem('bubble-sim', '1')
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
  await page.waitForFunction(() => window.openCodeBot.learn.journey.index === 0, null, { timeout: 30000 })

  for (const [i, c] of CASES.entries()) {
    // The chapter's program, as a student arriving at the step has it, and the step on it, its category open.
    await page.evaluate(([i, py]) => {
      const app = window.openCodeBot
      const j = app.learn.journey
      app.workspace.replaceBlocks(app.blocksFromPython(py).state)
      j._go(i, { fresh: false })
      j.places.openPalette(j.steps[i].palette)
    }, [i, c.code])
    // The coach looks again four times a second: past a few of those, the bubble is where it stays.
    await page.waitForTimeout(1000)
    await choose()
    const at = await page.evaluate(() => {
      const j = window.openCodeBot.learn.journey
      const s = j.steps[j.index]
      const places = j.places
      const ws = places.workspace
      const b = document.querySelector('.journey-bubble')
      const r = !b.hidden && b.getBoundingClientRect()
      const from = places.resolve(s.point)
      // Where the block's join lands (as Blockly's svgMath.wsToScreenCoordinates works it out): on the
      // block named by `to`, else under the program's last block; a fingertip's 24px around it.
      const screen = (c) => {
        const div = ws.getInjectionDiv().getBoundingClientRect()
        const o = ws.getOriginOffsetInPixels()
        return { x: div.left + o.x + c.x * ws.scale, y: div.top + o.y + c.y * ws.scale }
      }
      const target = places.programBlock(s.to.slice('after:'.length))?.nextConnection ?? places.programBlocks().at(-1)?.nextConnection
      const p = target && screen(target)
      return {
        id: s.id,
        bubble: r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null,
        place: from?.box ?? null,
        drop: p ? { x: p.x - 12, y: p.y - 12, w: 24, h: 24 } : null,
        win: { w: innerWidth, h: innerHeight },
        side: b.dataset.side,
        sim: (() => {
          const s = document.getElementById('panel-sim')?.getBoundingClientRect()
          return s && s.width ? { x: s.left, y: s.top, w: s.width, h: s.height } : null
        })(),
      }
    })
    const label = `${size}, ${c.name}`
    check(at.id === c.step.id, `${label}: the step is on show (${at.id})`)
    const onScreen = (b) => !!b && b.x >= 0 && b.y >= 0 && b.x + b.w <= at.win.w && b.y + b.h <= at.win.h
    check(onScreen(at.place) && onScreen(at.drop), `${label}: the block in the palette (${show(at.place)}) and the drop point (${show(at.drop)}) are on screen`)
    check(!!at.bubble && !meet(at.bubble, at.place), `${label}: the bubble (${show(at.bubble)}) is clear of the block it rings (${show(at.place)})`)
    check(!!at.bubble && !meet(at.bubble, at.drop), `${label}: the bubble (${show(at.bubble)}) is clear of the drop point (${show(at.drop)})`)
    check(onScreen(at.bubble), `${label}: the bubble is inside the window`)
    if (at.side === 'none') {
      const over = at.bubble && at.sim && at.bubble.x >= at.sim.x && at.bubble.y >= at.sim.y && at.bubble.x + at.bubble.w <= at.sim.x + at.sim.w && at.bubble.y + at.bubble.h <= at.sim.y + at.sim.h
      check(!!over, `${label}: not beside the block, the bubble (${show(at.bubble)}) is over the simulator (${show(at.sim)})`)
      if (over) overSim++
    }
  }
  // On the phone some step has no room beside its block: the bubble went over the simulator.
  if (phone) check(overSim > 0, `${size}: some step's bubble went over the simulator (${overSim})`)
  await context.close()
}
await browser.close()

if (problems.length) {
  console.log(`\njourney-bubble-sim: ${problems.length} problem(s)`)
  process.exit(1)
}
console.log('\njourney-bubble-sim: all good')
// Its preview server is a child of this process: exiting stops it (its 'exit' handler).
process.exit(0)
