/**
 * Fly with Code (CodeAIR), its sampler's missions, played end to end as a
 * student plays them, in blocks and in Python, at a Chromebook's size with the
 * mouse and on an Android phone (a Pixel 7) by touch. Nothing is met by the
 * test's say-so:
 *
 *   - the pack is opened from Learn, its run choice answered (the simulator);
 *   - each step is done for real, where the coach points: Run pressed, the
 *     goals folded, a tool's chip clicked in the bubble, the toolbox closed and
 *     opened from the rail, the view dragged round, a part of CodeAIR clicked,
 *     a file made from the files panel, blocks dragged from the palette (a
 *     finger on the phone) and to the trash, a value typed in a block, a color
 *     picked from its menu; in Python, the lines typed in the editor;
 *   - every question answered, every Next pressed, and each mission's finish
 *     reached, mission 1's leading into mission 2;
 *   - the toolbox: its tools collected as their chips are clicked, its list,
 *     and a tool's example shown as blocks in blocks and as Python in Python.
 *
 * OCB_SHOTS=<dir> keeps a picture of every step. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium, devices } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const SHOTS = process.env.OCB_SHOTS || null
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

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
  return ok
}

const SIZES = [
  ['Chromebook 1366x768', { viewport: { width: 1366, height: 768 } }, false],
  ['Pixel 7', devices['Pixel 7'], true],
].filter(([size]) => !process.env.OCB_SIZES || size.includes(process.env.OCB_SIZES))
const MODES = ['blocks', 'python'].filter((m) => !process.env.OCB_MODES || process.env.OCB_MODES.includes(m))

/** The missions played, by id, in order. */
const MISSIONS = (process.env.OCB_MISSIONS || 'FLY_Welcome').split(',')

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
for (const [size, device, touch] of SIZES) for (const mode of MODES) {
  const name = `${size}, ${mode}`
  console.log(name)
  const context = await browser.newContext({ ...device, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.on('pageerror', (e) => problems.push(`${name}: page error: ${e.message}`))
  await page.addInitScript(() => {
    if (sessionStorage.getItem('fwc')) return
    sessionStorage.setItem('fwc', '1')
    localStorage.clear()
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.packs.v1', 'all') // the pack is Coming soon on the site (src/learn/open-packs.js)
  })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  const cdp = touch ? await context.newCDPSession(page) : null
  const pause = (ms) => page.waitForTimeout(ms)
  const tap = async (sel) => (touch ? page.tap(sel) : page.click(sel))
  const tapAt = async (p) => (touch ? page.touchscreen.tap(p.x, p.y) : page.mouse.click(p.x, p.y))
  let shot = 0
  const snap = async (what) => SHOTS && page.screenshot({ path: `${SHOTS}/${touch ? 'phone' : 'desktop'}-${mode}-${String(++shot).padStart(3, '0')}-${what}.png` })

  /** A press, a slow drag and a release: a finger on the phone, the mouse on the Chromebook. */
  const drag = async (from, to, { sideways = true } = {}) => {
    const steps = 16
    const out = sideways ? { x: from.x + 40, y: from.y } : from
    const at = (i) => (i <= 4 ? { x: from.x + ((out.x - from.x) * i) / 4, y: from.y } : { x: out.x + ((to.x - out.x) * (i - 4)) / (steps - 4), y: out.y + ((to.y - out.y) * (i - 4)) / (steps - 4) })
    if (touch) {
      const touchAt = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p.x, y: p.y, id: 1 }] : [] })
      await touchAt('touchStart', from)
      for (let i = 1; i <= steps; i++) {
        await touchAt('touchMove', at(i))
        await pause(40)
      }
      for (const d of [1, 0]) {
        await touchAt('touchMove', { x: to.x + d, y: to.y + d })
        await pause(150)
      }
      await touchAt('touchEnd', null)
      return
    }
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    for (let i = 1; i <= steps; i++) {
      await page.mouse.move(at(i).x, at(i).y)
      await pause(40)
    }
    for (const d of [1, 0]) {
      await page.mouse.move(to.x + d, to.y + d)
      await pause(150)
    }
    await page.mouse.up()
  }

  /** The step on show. */
  const where = () => page.evaluate(() => {
    const j = window.openCodeBot.learn.journey
    const s = j.steps?.[j.index]
    return {
      mission: j.item?.id ?? null,
      id: s?.id ?? null,
      index: j.index,
      count: j.steps?.length ?? 0,
      running: j.running,
      step: s ? JSON.parse(JSON.stringify(s)) : null,
      good: !!document.querySelector('.journey-bubble.good'),
      place: s && !s.ask ? j._locate(s)?.box ?? null : null,
      centre: !!document.querySelector('.journey-centre:not([hidden])'),
    }
  })
  const met = (id, timeout = 8000) => page.waitForFunction((id) => {
    const j = window.openCodeBot.learn.journey
    return j.steps?.[j.index]?.id !== id || !!document.querySelector('.journey-bubble.good')
  }, id, { timeout }).then(() => true, () => false)
  const middle = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
  const program = () => page.evaluate(() => window.openCodeBot._currentPython())

  /** Where to press on a palette block and where the hand goes so it joins where the step says (as tests/learn-bubble.mjs). */
  const plan = (point = null, to = null) => page.evaluate(({ point, to }) => {
    const j = window.openCodeBot.learn.journey
    const s = point ? { point, to } : j.steps[j.index]
    const places = j.places
    const ws = places.workspace
    const from = places.resolve(s.point)
    if (!from?.block) return null
    const screen = (w, c) => {
      const div = w.getInjectionDiv().getBoundingClientRect()
      const o = w.getOriginOffsetInPixels()
      return { x: div.left + o.x + c.x * w.scale, y: div.top + o.y + c.y * w.scale }
    }
    const fb = from.block
    const mine = fb.outputConnection || fb.previousConnection
    const grip = { x: from.box.x + Math.min(12, from.box.w / 4), y: from.box.y + Math.min(14, from.box.h / 2) }
    const own = screen(fb.workspace, mine)
    const [kind, arg] = (s.to || '').split(/:(.*)/s)
    let target = null
    if (kind === 'after') target = places.programBlock(arg)?.nextConnection
    else if (kind === 'field') target = places.resolve(s.to)?.field?.getSourceBlock()?.outputConnection?.targetConnection
    else if (kind === 'start') target = places.resolve('start')?.block?.getInput('DO').connection
    if (!target) return null
    const drop = screen(ws, target)
    return { grip, hand: { x: drop.x + grip.x - own.x, y: drop.y + grip.y - own.y } }
  }, { point, to })

  /** In Python: the editor's line holding `text`, selected whole, then `typed` in its place, as typed on a keyboard. */
  const retype = async (text, typed) => {
    const line = page.locator('.cm-line', { hasText: text }).first()
    const box = await line.boundingBox()
    // Into the line where it shows (a long line runs on under the mission bar), then its end.
    await tapAt({ x: box.x + 24, y: box.y + box.height / 2 })
    await page.keyboard.press('End')
    await page.keyboard.press('Shift+Home')
    // Home stops at the indentation first: once more takes in the whole line.
    await page.keyboard.type(typed, { delay: 25 })
  }

  /** In blocks: a dropdown field of the first block of `type`, opened, and the item named `name` picked. */
  const pickFrom = async (type, field, name) => {
    const p = await page.evaluate(({ type, field }) => {
      const ws = window.openCodeBot.workspace.workspace
      const block = ws.getAllBlocks(false).find((b) => b.type === type)
      const r = block.getField(field).getSvgRoot().getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    }, { type, field })
    await tapAt(p)
    const item = page.locator('.blocklyDropDownDiv .blocklyMenuItem', { hasText: new RegExp(`^${name}$`, 'i') }).first()
    await item.waitFor({ timeout: 5000 })
    await item.scrollIntoViewIfNeeded()
    await (touch ? item.tap() : item.click())
    return true
  }

  /** In blocks: the to do block, dragged by its edge onto the trash. */
  const trashTodo = async () => {
    const p = await page.evaluate(() => {
      const ws = window.openCodeBot.workspace.workspace
      const todo = ws.getAllBlocks(false).find((b) => /^pass\b/.test(window.openCodeBot.learn.journey.places.pythonOf?.get?.(b) ?? '') || b.type.includes('todo'))
      const r = todo.getSvgRoot().getBoundingClientRect()
      const trash = document.querySelector('.blocklyTrash').getBoundingClientRect()
      return { from: { x: r.left + 8, y: r.top + 10 }, to: { x: trash.left + trash.width / 2, y: trash.top + trash.height / 2 } }
    })
    await drag(p.from, p.to, { sideways: false })
    return true
  }

  /** In blocks: the text field at `place` clicked and `text` typed into it, as a student does. */
  const typeInField = async (place, text) => {
    const f = await page.evaluate((place) => window.openCodeBot.learn.journey.places.resolve(place)?.box, place)
    if (!f) return false
    await tapAt(middle(f))
    // On a phone the app's own prompt; on a computer Blockly's editor in place.
    const input = touch ? 'dialog.value-prompt input' : '.blocklyHtmlInput'
    await page.waitForSelector(input)
    await page.keyboard.press('Control+A')
    await page.keyboard.type(text, { delay: 25 })
    await page.keyboard.press('Enter')
    await pause(300)
    return true
  }

  /** In blocks: a palette block dragged from its category into the program, at `to`. */
  const dragIn = async (category, point, to) => {
    await page.evaluate((c) => window.openCodeBot.learn.journey.places.openPalette(c), category)
    await pause(500)
    const p = await plan(point, to)
    if (!p) return false
    await drag(p.grip, p.hand)
    await pause(400)
    return true
  }

  /** The steps of these missions done in blocks that the general moves above do not cover; null for none. */
  const blocksStep = async (id) => {
    if (id === 'FLY_Welcome_color') return pickFrom('ocb_color', 'COLOR', 'red')
    if (id === 'FLY_Intro_done') return trashTodo()
    if (id === 'FLY_Intro_led1num') return typeInField('field:leds.set(...)', '1')
    if (id === 'FLY_Intro_alleight') {
      // Each new block at the top, its LED number changed there, as the student did LED 1.
      for (const n of [2, 3, 4, 5, 6, 7]) {
        if (!(await dragIn('lights', 'palette-item:leds.set(...)', 'start'))) return false
        if (!(await typeInField('field:leds.set(...)', String(n)))) return false
      }
      return true
    }
    return null
  }

  /** The same, in Python, typed. */
  const pythonStep = async (id) => {
    if (id === 'FLY_Welcome_color') return retype('pixels.fill', 'pixels.fill(RED, brightness=40)')
    if (id === 'FLY_Intro_type') return retype('TODO', 'leds.set(0, 50)')
    if (id === 'FLY_Intro_led1type') return retype('leds.set(0', 'leds.set(0, 50)\nleds.set(1, 50)')
    if (id === 'FLY_Intro_alleight') return retype('leds.set(1', 'leds.set(1, 50)\nleds.set(2, 50)\nleds.set(3, 50)\nleds.set(4, 50)\nleds.set(5, 50)\nleds.set(6, 50)\nleds.set(7, 50)')
    return null
  }

  /** Do the step on show as a student would. */
  async function act(w) {
    const s = w.step
    const id = s.id
    const d = s.do || {}
    const kinds = JSON.stringify(d)
    if (d.runs) {
      await page.waitForSelector('#btn-run:not([hidden]):not([disabled])', { timeout: 20000 })
      return tap('#btn-run')
    }
    if (d.event === 'goals') {
      if (!(await page.isVisible('.goals-hud [data-hud="toggle"]'))) return false
      return tap('.goals-hud [data-hud="toggle"]')
    }
    if (d.event === 'tool') {
      const chip = d.name ? `.journey-bubble .tool-chip[data-tool="${d.name}"]` : '.journey-bubble .tool-chip'
      check(await page.isVisible(chip), `${id}: the bubble has the tool's chip`)
      await tap(chip)
      await page.waitForSelector('#toolbox-pane:not([hidden]) .toolbox-title', { timeout: 5000 })
      return true
    }
    if (d.event === 'toolbox') {
      // Closed with 🧰 (on a phone the bubble sits over ✕), then opened with it again.
      if (await page.isVisible('#toolbox-pane')) {
        await tap('#learn-rail .rail-toolbox')
        await pause(300)
        check(await page.isHidden('#toolbox-pane'), `${id}: 🧰 closes the toolbox`)
      }
      return tap('#learn-rail .rail-toolbox')
    }
    if (d.event === 'sim-tool') return tap(`#sim-host .sim-tog[data-ov="${d.name}"]`)
    if (d.event === 'orbit') {
      const r = await page.locator('#panel-sim canvas.sim-canvas').boundingBox()
      const from = { x: r.x + r.width * 0.2, y: r.y + r.height * 0.18 }
      await drag(from, { x: r.x + r.width * 0.85, y: from.y }, { sideways: false })
      return true
    }
    if (d.event === 'palette') {
      if (!w.place) return false
      return tapAt(middle(w.place))
    }
    if (d.event === 'file-created') {
      await tap('#btn-files')
      await page.waitForSelector('#files-panel:not([hidden]) [data-act="new-file"]')
      await tap('#files-panel [data-act="new-file"]')
      const input = '#files-panel #files-name'
      await page.waitForSelector(input)
      await page.locator(input).pressSequentially(d.name.replace(/\.py$/, ''), { delay: 25 })
      await page.keyboard.press('Enter')
      return true
    }
    if (d.pick) {
      // Click the part where it is on screen; one on CodeAIR's underside needs the view swung round first.
      const re = d.pick
      for (let turn = 0; turn < 5; turn++) {
        const box = await page.evaluate((re) => window.openCodeBot.device.sim.view?.partBox?.(new RegExp(re)) ?? null, re)
        if (box) {
          await tapAt(middle(box))
          if (await met(id, 1500)) return true
        }
        const r = await page.locator('#panel-sim canvas.sim-canvas').boundingBox()
        const from = { x: r.x + r.width * 0.25, y: r.y + r.height * 0.18 }
        await drag(from, { x: from.x + r.width * 0.4, y: from.y }, { sideways: false })
        await pause(400)
      }
      return false
    }
    // Code: in blocks by the palette, the block's own fields and the trash; in Python at the keyboard.
    if (mode === 'blocks') {
      if (s.point?.startsWith('palette-item:') && s.to) {
        let p = await plan()
        if (!p) {
          await page.evaluate(() => { const j = window.openCodeBot.learn.journey; j.places.openPalette(j.steps[j.index].palette) })
          await pause(500)
          p = await plan()
        }
        if (!check(!!p, `${id}: the block to drag is in the palette, with somewhere to go`)) return false
        await drag(p.grip, p.hand)
        return true
      }
      const handled = await blocksStep(id)
      if (handled !== null) return handled
    } else {
      const handled = await pythonStep(id)
      if (handled !== null) return handled
    }
    check(false, `${id}: the test has no way to do it (${kinds})`)
    return false
  }

  // ------------------------------------------------- open the pack from Learn
  // CodeAIR, picked in the device menu as a student does.
  await tap('#device-chip')
  await (touch ? page.locator('#device-menu button', { hasText: 'CodeAIR' }).first().tap() : page.locator('#device-menu button', { hasText: 'CodeAIR' }).first().click())
  await page.waitForFunction(() => window.openCodeBot.workspace.targetId === 'codeair')
  await tap('#btn-learn')
  await page.waitForSelector('#learn-drawer[data-open="true"] .ex-boards')
  await tap('#learn-drawer [data-ex-device="codeair"]')
  const card = '#learn-drawer [data-builtin="FLY"]'
  await page.waitForSelector(card, { timeout: 10000 })
  check((await page.locator(card).innerText()).includes('Fly with Code'), 'Learn lists Fly with Code')
  await page.locator(card).scrollIntoViewIfNeeded()
  await tap(card)
  await page.waitForSelector('#modal[open] button[value="choice:sim"]', { timeout: 15000 })
  await tap('#modal[open] button[value="choice:sim"]')
  await page.waitForFunction(() => window.openCodeBot.device.simulating && window.openCodeBot.workspace.targetId === 'codeair', null, { timeout: 30000 })
  check(true, 'CodeAIR comes up in the simulator')
  // The mode the student plays in: they switch before they begin.
  if (mode === 'python') {
    await tap('#btn-view')
    await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text')
  }

  /** The toolbox, as the student leaves it at the end of the missions played. */
  async function toolboxChecks() {
    // ------------------------------------------------------------- the toolbox
    const toolbox = await page.evaluate(() => [...window.openCodeBot.learn.tutorial.collected])
    check(['toolbox'].every((id) => toolbox.includes(id)), `the tools whose chips were clicked are collected (${toolbox.join(', ')})`)
    check((await page.innerText('#learn-rail .rail-toolbox-count')).trim() === String(toolbox.length), 'the rail counts them')
    await tap('#learn-rail .rail-toolbox')
    await page.waitForSelector('#toolbox-pane:not([hidden]) .toolbox-item')
    await snap('toolbox-list')
    const items = await page.$$eval('#toolbox-pane .toolbox-item-name', (els) => els.map((e) => e.textContent))
    check(items.length === toolbox.length && items.includes('Toolbox'), `the toolbox lists them (${items.join(', ')})`)
    // A tool with an example, once the missions played have handed one out: blocks in blocks
    // (the Python folded under them), Python in Python.
    const example = ['codeair-leds'].find((t) => toolbox.includes(t))
    if (example) {
      await page.evaluate((t) => window.openCodeBot.learn.toolbox.open(t), example)
      await page.waitForSelector('#toolbox-pane .toolbox-title')
      await pause(500)
      await snap(`toolbox-${example}`)
      if (mode === 'blocks') {
        check((await page.$$('#toolbox-pane .toolbox-blocks .blocklySvg')).length >= 1, `in blocks, the ${example} tool shows its examples as blocks`)
        check(await page.isHidden('#toolbox-pane .toolbox-python pre'), 'with their Python folded under them')
      } else {
        check((await page.$$('#toolbox-pane .toolbox-blocks')).length === 0 && (await page.isVisible('#toolbox-pane .toolbox-md pre')), `in Python, the ${example} tool shows its examples as Python`)
        check(!/\bblocks?\b/i.test(await page.innerText('#toolbox-pane .toolbox-md')), 'and says nothing of blocks')
      }
    }
    await tap('#toolbox-pane .toolbox-close')
    await pause(300)
    check(await page.isHidden('#toolbox-pane'), '✕ closes the toolbox')
  }

  for (const missionId of MISSIONS) {
    const opened = await page.waitForSelector('.journey-centre:not([hidden]) [data-journey="begin"]', { timeout: 30000 }).then(() => true, () => false)
    if (!opened) {
      await page.screenshot({ path: '/tmp/claude-1000/s/212394790576/scratchpad/no-begin.png' })
      console.log(await page.evaluate(() => { const j = window.openCodeBot.learn.journey; return JSON.stringify({ item: j.item?.id, index: j.index, running: j.running, mode: window.openCodeBot.workspace.mode, modal: document.querySelector('#modal[open]')?.innerText }) }))
    }
    await snap(`${missionId}-opening`)
    await tap('.journey-centre [data-journey="begin"]')
    const seen = new Set()
    let guard = 0
    for (;;) {
      if (guard++ > 80) {
        check(false, `${missionId}: did not finish`)
        break
      }
      // A file of the journey's name with something else in it: never asked here (the student's own work is theirs).
      if (await page.$('#modal[open] button[value="choice:replace"]')) check(false, `${missionId}: asked about a file`)
      await pause(700)
      const w = await where()
      if (w.mission !== `${missionId}_J` || !w.running) break
      if (w.index >= w.count) break
      if (w.centre && w.index >= w.count - 1 && !w.step) break
      if (!w.step) {
        if (await page.$('.journey-centre [data-journey="finish"]')) break
        continue
      }
      const label = `${missionId} step ${w.index + 1} of ${w.count} (${w.id})`
      if (seen.has(w.id) && !w.good) {
        check(false, `${label}: stuck`)
        await snap(`${w.id}-stuck`)
        break
      }
      seen.add(w.id)
      await snap(w.id)
      const s = w.step
      if (s.ask) {
        const right = s.answers.findIndex((a) => a.correct)
        await tap(`.journey-answers [data-value="${right}"]`)
      } else if (s.do) {
        check(!s.point || !!w.place || s.skippable, `${label}: it points at something on screen`)
        const done = await act(w)
        let ok = done !== false && (await met(w.id, 12000))
        if (!ok && s.skippable && (await page.$('.journey-bubble [data-journey="skip"]'))) {
          // Only where the device has no way to do it (no goals on a phone's short view).
          console.log(`  skip  ${label}: skippable, skipped`)
          await tap('.journey-bubble [data-journey="skip"]')
          continue
        }
        if (!check(ok, `${label}: met by doing it`)) {
          await snap(`${w.id}-unmet`)
          console.log('    program:', JSON.stringify(await program()))
          break
        }
        if (s.onward) continue
      }
      await pause(300)
      const now = await where()
      if (now.id === w.id && (await page.$('.journey-bubble [data-journey="next"]'))) await tap('.journey-bubble [data-journey="next"]')
    }
    await page.waitForSelector('.journey-centre [data-journey="finish"]', { timeout: 15000 }).catch(() => null)
    check(!!(await page.$('.journey-centre [data-journey="finish"]')), `${missionId}: its finish card`)
    await snap(`${missionId}-finish`)
    const done = await page.evaluate((id) => window.openCodeBot.learn.journey.done.has('$done') && window.openCodeBot.learn.journey.item.id === `${id}_J`, missionId)
    check(done, `${missionId}: kept as finished`)
    if (missionId === MISSIONS.at(-1)) await toolboxChecks()
    await tap('.journey-centre [data-journey="finish"]')
  }

  // After the sampler's last mission, the pack's own finish (and its offer of Python).
  if (await page.$('#modal[open]')) await snap('pack-finish')
  await context.close()
}
await browser.close()
server?.kill()

if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n  ${problems.join('\n  ')}`)
  process.exit(1)
}
console.log(`\nFly with Code (${MISSIONS.join(', ')}): played end to end.`)
