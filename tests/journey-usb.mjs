/**
 * A guided mission with a board on USB (docs/mission-packs.md, "Guided
 * packs"): the goals show over the terminal, ticked as they are met; a step
 * only the simulator can meet (a part to click, the Step button), or that asks
 * for Step and is met by a run, offers the simulator, and can then be done; asked first only when that stops a running
 * program. At a Chromebook's size and a phone's. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'
import { simOnly } from '../src/learn/checks.js'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}
let server = null
if (!(await reachable(BASE))) {
  server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable(BASE)); i++) await new Promise((r) => setTimeout(r, 250))
}

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

console.log('Which checks need the simulator')
for (const [c, want] of [
  [{ pick: '^Neo_0$' }, true],
  [{ event: 'stepped' }, true],
  [{ all: [{ runs: true }, { event: 'orbit' }] }, true],
  [{ any: [{ runs: true }, { event: 'orbit' }] }, false],
  [{ runs: true, pressed: 'BTN_A' }, false],
  [{ pixel: 0, color: 'RED' }, false],
  [{ server: 0 }, false],
]) check(simOnly(c) === want, `${JSON.stringify(c)}: ${want}`)

const PACK = {
  format: 1,
  id: 'ONUSB',
  title: 'On USB',
  brief: 'For the tests',
  board: 'codex',
  complete: 'Done.',
  missions: [{
    id: 'ONUSB_M1',
    title: 'First',
    brief: 'The mission',
    flow: [{
      type: 'journey',
      id: 'ONUSB_J',
      title: 'On a board',
      promise: 'A mission.',
      complete: 'Done.',
      sim: { room: 'gym' },
      chapters: [{
        id: 'ONUSB_C1',
        title: 'Try it',
        code: 'from codex import *\n\npixels.set(0, RED)\npixels.set(1, GREEN)\n',
        steps: [
          { id: 'U_run', say: 'Press **Run**.', point: 'run', do: { event: 'started' }, goal: 'Run it', cheer: 'It runs!' },
          { id: 'U_pick', say: 'Click the screen.', point: 'part:^LCD_Shield$', do: { pick: '^LCD_Shield$' }, goal: 'Click the screen', cheer: 'That is it.' },
          { id: 'U_step', say: 'Press **Step**.', point: 'step', do: { event: 'stepped' }, goal: 'Step', cheer: 'One line.' },
          { id: 'U_steprest', say: 'Keep pressing **Step**, all the way to the end.', point: 'step', do: { runs: true }, goal: 'Step to the end', cheer: 'Done.' },
        ],
      }, {
        // A long mission: its dots take the strip to more than one line.
        id: 'ONUSB_C2',
        title: 'Then read',
        steps: Array.from({ length: 40 }, (_, i) => ({ id: `U_read${i}`, say: `Page ${i}.` })),
      }],
    }],
  }],
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
for (const [name, width, height, touch] of [['Chromebook 1366x768', 1366, 768, false], ['Phone 390x844', 390, 844, true]]) {
  console.log(name)
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch })
  const page = await context.newPage()
  page.on('pageerror', (e) => problems.push(`${name}: page error: ${e.message}`))
  const url = `${BASE}?device=loopback&board=codex`
  await page.goto(url, { waitUntil: 'networkidle' })
  await page.evaluate(() => {
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.packs.v1', 'all')
    localStorage.setItem('opencodebot.device.v1', 'codex')
  })
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  await page.evaluate(() => window.openCodeBot.device.connect())

  await page.setInputFiles('#pack-input', { name: 'onusb.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(PACK)) })
  await page.click('#learn-drawer .pack-card.is-fresh')
  await page.waitForSelector('#modal[open] button[value="choice:usb"]')
  await page.click('#modal[open] button[value="choice:usb"]')
  await page.click('.journey-centre [data-journey="begin"]', { timeout: 30000 })
  await page.waitForSelector('.journey-bubble:not([hidden])')

  const hud = () => page.evaluate(() => {
    const el = document.querySelector('.goals-hud:not([hidden])')
    const r = el?.getBoundingClientRect()
    if (!r?.height) return null
    const term = document.getElementById('panel-terminal').getBoundingClientRect()
    const strip = document.querySelector('.journey-strip:not([hidden])')?.getBoundingClientRect()
    return { strip: !!strip?.height && !!document.querySelector('.journey-dots i'), underStrip: !!strip && strip.bottom > r.top && strip.top < r.bottom, inSim: !!el.closest('#panel-sim'), overTerminal: r.bottom <= term.top + 1, termHeight: Math.round(term.height), done: el.querySelectorAll('.goals-hud-box[data-done="true"]').length, boxes: el.querySelectorAll('.goals-hud-box').length }
  })
  const offer = page.locator('.journey-bubble [data-journey="to-sim"]')
  const next = '.journey-bubble.good [data-journey="next"]'
  const simReady = () => page.waitForFunction(() => window.openCodeBot.device.simulating && window.openCodeBot.device.state === 'ready', null, { timeout: 30000 }).then(() => true, () => false)

  let h = await hud()
  check(h && !h.inSim && h.strip && !h.underStrip && h.overTerminal && h.boxes === 4 && h.termHeight >= 80, `the mission's strip and the goals show, clear of the terminal (${JSON.stringify(h)})`)
  check((await offer.count()) === 0, 'a step the board can meet offers no simulator')
  await page.click('#btn-run')
  await page.waitForSelector(next)
  h = await hud()
  check(h?.done === 1, `a goal met on the board is ticked (${JSON.stringify(h)})`)
  await page.click(next)

  // The part to click is in the simulator; the board is running, so its program is asked about.
  const offered = await offer.waitFor({ timeout: 4000 }).then(() => true, () => false)
  check(offered, 'a part to click offers the simulator')
  if (!offered) {
    await context.close()
    continue
  }
  await offer.click()
  check(await page.waitForSelector('#modal[open] button[value="ok"]', { timeout: 4000 }).then(() => true, () => false), 'a running program is asked about first')
  await page.click('#modal[open] button[value="ok"]')
  check(await simReady(), 'and the simulator comes on')
  check((await offer.count()) === 0, 'the step no longer offers it')
  check(await page.waitForFunction(() => window.openCodeBot.device.sim.room === 'gym', null, { timeout: 5000 }).then(() => true, () => false), "with the mission's room")
  await page.waitForFunction(() => !document.querySelector('.journey-ring').hidden, null, { timeout: 30000 })
  h = await hud()
  check(touch ? !h || h.inSim : h?.inSim && h.done === 1, `the goals are over the simulator again (${JSON.stringify(h)})`)
  const at = await page.evaluate(() => {
    const j = window.openCodeBot.learn.journey
    const { box } = j._locate(j.steps[j.index])
    return { x: box.x + box.w / 2, y: box.y + box.h / 2 }
  })
  await page.mouse.click(at.x, at.y)
  await page.waitForSelector(next, { timeout: 15000 })

  // A board on USB again before the next step, at rest, and another one than the mission's: one press, nothing asked.
  await page.click(next)
  await page.evaluate(() => {
    const { device } = window.openCodeBot
    device.board.board = 'codebot'
    return device.connect()
  })
  check(await offer.waitFor({ timeout: 4000 }).then(() => true, () => false), 'the board plugged in during a Step step offers the simulator')
  h = await hud()
  check(h && !h.inSim && h.strip && !h.underStrip && h.done === 2, `and the goals are over the terminal (${JSON.stringify(h)})`)
  // The bar follows the side as it changes size, and goes with it.
  const barOver = () => page.evaluate(() => {
    const at = (sel) => document.querySelector(sel).getBoundingClientRect()
    const [bar, row] = [at('.journey-strip'), at('#goals-dock')]
    return bar.height > 0 && Math.abs(bar.left - row.left) < 2 && Math.abs(bar.top - row.top) < 2 && Math.abs(bar.width - row.width) < 2
  })
  await page.setViewportSize({ width: width - 40, height: height - 120 })
  await page.waitForTimeout(400)
  check(await barOver(), 'the bar follows when the window changes size')
  await page.evaluate(() => window.openCodeBot._setSideOpen(false))
  await page.waitForTimeout(500)
  check(await page.evaluate(() => document.querySelector('.journey-strip').hidden), 'and goes with the side when it is hidden')
  await page.evaluate(() => window.openCodeBot._setSideOpen(true))
  await page.setViewportSize({ width, height })
  await page.waitForTimeout(500)
  check(await barOver(), 'and is back with it')
  check((await page.evaluate(() => getComputedStyle(document.querySelector('.goals-hud')).pointerEvents)) === 'auto', 'a long list of them scrolls')
  await offer.focus()
  await page.keyboard.press('Enter')
  const own = await page.waitForFunction(() => window.openCodeBot.device.simulating && window.openCodeBot.device.state === 'ready' && window.openCodeBot.device.targetId === 'codex', null, { timeout: 40000 }).then(() => true, () => false)
  check(own, "one press, and the mission's board comes on in the simulator")
  check(await page.evaluate(() => !!document.activeElement.closest('.journey-bubble')), 'the focus stays in the bubble')
  check(!(await page.evaluate(() => document.getElementById('modal').open)), 'nothing is asked: no program was running')
  await page.click('#btn-step', { timeout: 15000 })
  check(await page.waitForSelector(next, { timeout: 15000 }).then(() => true, () => false), 'Step is there, and meets the step')

  // Stepping to the end is met by a run, which a board can do; but it has no Step button to do it with.
  await page.evaluate(() => window.openCodeBot.device.connect())
  await page.click(next)
  await page.waitForFunction(() => { const j = window.openCodeBot.learn.journey; return j.steps[j.index].id === 'U_steprest' })
  check(await offer.waitFor({ timeout: 4000 }).then(() => true, () => false), 'with a board on USB, stepping to the end offers the simulator')
  check(!(await page.isVisible('#btn-step')), 'where there is no Step button')
  if (await offer.count()) {
    await offer.click()
    check(await simReady(), 'and the simulator comes on')
    check((await offer.count()) === 0, 'where the step no longer offers it')
    for (let i = 0; i < 12 && !(await page.isVisible(next)); i++) {
      await page.click('#btn-step', { timeout: 5000 }).catch(() => {})
      await page.waitForTimeout(400)
    }
    check(await page.isVisible(next), 'stepping to the end there meets it')
  }
  await context.close()
}
await browser.close()
server?.kill()
if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n  ${problems.join('\n  ')}`)
  process.exit(1)
}
console.log('\nAll good.')
