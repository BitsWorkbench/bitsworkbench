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
 *     reached, each leading into the next;
 *   - the toolbox: its tools collected as their chips are clicked, its list,
 *     and a tool's example shown as blocks in blocks and as Python in Python.
 *
 * OCB_SHOTS=<dir> keeps a picture of every step. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium, devices } from 'playwright'
import { ringLook, wrongRing } from './fixtures/ring-check.mjs'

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
const MISSIONS = (process.env.OCB_MISSIONS || 'FLY_Welcome,FLY_Intro,FLY_PreFlight').split(',')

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
  const retype = async (text, typed, nth = 0) => {
    const line = page.locator('.cm-line', { hasText: text }).nth(nth)
    // Into the line where it shows: a long line runs on under the mission bar, or starts scrolled off to the left.
    const at = async () => {
      const b = await line.boundingBox()
      // The line numbers stay put while the code scrolls sideways under them.
      const view = await page.evaluate(() => document.querySelector('.cm-gutters')?.getBoundingClientRect().right ?? 0)
      return { x: Math.max(b.x, view) + 24, y: b.y + b.height / 2 }
    }
    let p = await at()
    // Under the coach's bubble (a long program on a phone): the bubble folded away with its −, as a student does,
    // and if its chip is over the line, the code scrolled to bring the line up.
    const covered = (p) => page.evaluate((p) => !document.elementFromPoint(p.x, p.y)?.closest('.cm-content'), p)
    if ((await covered(p)) && (await page.isVisible('.journey-bubble [data-journey="fold"]'))) {
      await tap('.journey-bubble [data-journey="fold"]')
      await pause(300)
      p = await at()
    }
    if (await covered(p)) {
      await line.evaluate((e) => e.scrollIntoView({ block: 'start' }))
      await pause(300)
      p = await at()
    }
    await tapAt(p)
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
    // Where it goes slid into sight first (the student slides the blocks area), then the category opened.
    await page.evaluate(({ c, to }) => { const places = window.openCodeBot.learn.journey.places; places.reveal(to); places.openPalette(c) }, { c: category, to })
    await pause(500)
    const p = await plan(point, to)
    if (!p) return false
    await drag(p.grip, p.hand)
    await pause(400)
    return true
  }

  /** In blocks: the ids of the program's blocks of a type, top to bottom. */
  const blockIds = (type) => page.evaluate((type) => window.openCodeBot.workspace.workspace.getAllBlocks(true).filter((b) => b.type === type).map((b) => b.id), type)

  /** In blocks: the block of `type` that `act` adds, by its id. */
  const added = async (type, act) => {
    const before = new Set(await blockIds(type))
    if ((await act()) === false) return null
    await pause(300)
    return (await blockIds(type)).find((id) => !before.has(id)) ?? null
  }

  /** In blocks: a block of the program slid into sight, clear of the categories, as the coach does (places.reveal) and a student would. */
  const revealBlock = (blockId) => page.evaluate((id) => {
    const ws = window.openCodeBot.workspace.workspace
    const block = ws.getBlockById(id)
    const r = block.getBoundingRectangle()
    const Rect = r.constructor
    ws.scrollBoundsIntoView(new Rect(r.top, Math.min(r.bottom, r.top + block.height) + 48, r.left, Math.min(r.right, r.left + 240)), 16)
  }, blockId)

  /** In blocks: a field of a block (its own, or the value block plugged into `name`), as a box on screen. */
  const fieldBox = async (blockId, name) => {
    // Slid into sight first, as a student slides a block at the edge of the blocks area into view.
    await revealBlock(blockId)
    await pause(400)
    // A field past the edge of the blocks area (a wide block on a phone), or under its zoom buttons at the right: the area slid along.
    await page.evaluate(({ blockId, name }) => {
      const ws = window.openCodeBot.workspace.workspace
      const block = ws.getBlockById(blockId)
      const field = block?.getField(name) ?? block?.getInputTargetBlock(name)?.inputList.flatMap((i) => i.fieldRow).find((f) => f.EDITABLE)
      const area = window.openCodeBot.learn.journey.places.blocksArea()
      const f = field?.getSvgRoot()?.getBoundingClientRect()
      if (!f || !area || (f.left >= area.x && f.right <= area.x + area.w - 90)) return
      const b = block.getSvgRoot().getBoundingClientRect()
      const r = block.getBoundingRectangle()
      const left = r.left + (f.left - b.left) / ws.scale
      ws.scrollBoundsIntoView(new r.constructor(r.top, r.top + block.height, left - 16, left + (f.width + 100) / ws.scale), 16)
    }, { blockId, name })
    await pause(400)
    return fieldBoxNow(blockId, name)
  }
  const fieldBoxNow = (blockId, name) => page.evaluate(({ blockId, name }) => {
    const block = window.openCodeBot.workspace.workspace.getBlockById(blockId)
    const field = block?.getField(name) ?? block?.getInputTargetBlock(name)?.inputList.flatMap((i) => i.fieldRow).find((f) => f.EDITABLE)
    const r = field?.getSvgRoot()?.getBoundingClientRect()
    // Its left end: on a phone the blocks area's zoom buttons can sit over the rest of it.
    return r ? { x: r.left + Math.min(14, r.width / 2), y: r.top + r.height / 2 } : null
  }, { blockId, name })

  /** In blocks: a number typed into a block's field, as a student does. */
  const typeInto = async (blockId, name, text) => {
    const p = await fieldBox(blockId, name)
    if (!p) return false
    await tapAt(p)
    if (!(await page.waitForSelector(touch ? 'dialog.value-prompt input' : '.blocklyHtmlInput', { timeout: 5000 }).then(() => true, () => false))) {
      await snap(`field-${name}-unopened`)
      return check(false, `a tap on the ${name} field at ${Math.round(p.x)},${Math.round(p.y)} opens it`)
    }
    await page.keyboard.press('Control+A')
    await page.keyboard.type(text, { delay: 25 })
    await page.keyboard.press('Enter')
    await pause(300)
    return true
  }

  /** In blocks: an item picked from a block's dropdown (its own, or the value block's in `name`). */
  const pickInto = async (blockId, name, label) => {
    const p = await fieldBox(blockId, name)
    if (!p) return false
    await tapAt(p)
    const item = page.locator('.blocklyDropDownDiv .blocklyMenuItem', { hasText: new RegExp(`^${label}$`, 'i') }).first()
    if (!(await item.waitFor({ timeout: 5000 }).then(() => true, () => false))) {
      await snap(`dropdown-${name}-unopened`)
      const under = await page.evaluate((p) => { const e = document.elementFromPoint(p.x, p.y); return `${e?.tagName}.${e?.getAttribute('class')}` }, p)
      return check(false, `a tap on the ${name} dropdown at ${Math.round(p.x)},${Math.round(p.y)} (on ${under}) opens it`)
    }
    await item.scrollIntoViewIfNeeded()
    // The coach's bubble can sit over the menu on a phone: a student folds it, then opens the dropdown again.
    const press = (o) => (touch ? item.tap(o) : item.click(o))
    if (!(await press({ trial: true, timeout: 1500 }).then(() => true, () => false))) {
      await page.keyboard.press('Escape')
      const fold = page.locator('.journey-bubble [data-journey="fold"]')
      if (await fold.isVisible()) await (touch ? fold.tap() : fold.click())
      await pause(300)
      const q = await fieldBox(blockId, name)
      if (q) await tapAt(q)
      if (!(await item.waitFor({ timeout: 5000 }).then(() => true, () => false))) return check(false, `the ${name} dropdown opens again after folding the coach`)
      await item.scrollIntoViewIfNeeded()
      if (!(await press({ trial: true, timeout: 1500 }).then(() => true, () => false))) {
        await snap(`dropdown-${name}-covered`)
        const over = await item.evaluate((e) => { const r = e.getBoundingClientRect(); const o = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return `${o?.tagName}.${o?.getAttribute('class')} in ${o?.closest('[class]')?.parentElement?.className} at ${Math.round(r.x)},${Math.round(r.y)}: ${o?.textContent?.slice(0, 60)}` })
        return check(false, `the ${label} item of the ${name} dropdown can be pressed (covered by ${over})`)
      }
    }
    await press()
    await pause(300)
    return true
  }

  /** In blocks: a block of the program dragged by its edge to join under another (`after`) or into a loop's mouth (`into`). */
  const moveBlock = async (blockId, { after, into }) => {
    const p = await page.evaluate(({ blockId, after, into }) => {
      const ws = window.openCodeBot.workspace.workspace
      const block = ws.getBlockById(blockId)
      const target = after ? ws.getBlockById(after)?.nextConnection : ws.getBlockById(into)?.getInput('DO')?.connection
      if (!block || !target) return null
      const div = ws.getInjectionDiv().getBoundingClientRect()
      const o = ws.getOriginOffsetInPixels()
      const screen = (c) => ({ x: div.left + o.x + c.x * ws.scale, y: div.top + o.y + c.y * ws.scale })
      const r = block.getSvgRoot().getBoundingClientRect()
      // By its words: held by its left edge beside a phone's palette, the finger would drop it there, which deletes it.
      const grip = { x: r.left + 32, y: r.top + 10 }
      const own = screen(block.previousConnection)
      const drop = screen(target)
      return { grip, hand: { x: drop.x + grip.x - own.x, y: drop.y + grip.y - own.y } }
    }, { blockId, after, into })
    if (!p) return false
    // A copy that opened under the bubble (a phone): the bubble folded with its −, as its hint says.
    const held = await page.evaluate(({ blockId, p }) => window.openCodeBot.workspace.workspace.getBlockById(blockId).getSvgRoot().contains(document.elementFromPoint(p.x, p.y)), { blockId, p: p.grip })
    if (!held && (await page.isVisible('.journey-bubble [data-journey="fold"]'))) await tap('.journey-bubble [data-journey="fold"]')
    await drag(p.grip, p.hand, { sideways: false })
    await pause(400)
    return true
  }

  /** In blocks: a block of the program duplicated from its menu (right-click, or a long press on the phone); the copy's id. */
  const duplicate = async (blockId, type = 'codeair_led') => {
    const copy = await added(type, async () => {
      await revealBlock(blockId)
      await pause(400)
      const p = await page.evaluate((id) => {
        const r = window.openCodeBot.workspace.workspace.getBlockById(id).getSvgRoot().getBoundingClientRect()
        return { x: r.left + 10, y: r.top + 10 }
      }, blockId)
      if (touch) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y, id: 1 }] })
        await pause(1000)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      } else {
        await page.mouse.click(p.x, p.y, { button: 'right' })
      }
      const item = page.locator('.blocklyContextMenu .blocklyMenuItem', { hasText: 'Duplicate' }).first()
      if (!(await item.waitFor({ timeout: 4000 }).then(() => true, () => false))) {
        await snap('duplicate-no-menu')
        const under = await page.evaluate((p) => { const e = document.elementFromPoint(p.x, p.y); return `${e?.tagName}.${e?.getAttribute('class')}` }, p)
        return check(false, `the block's menu has Duplicate (${touch ? 'long press' : 'right-click'} at ${Math.round(p.x)},${Math.round(p.y)} on ${under})`)
      }
      await (touch ? item.tap() : item.click())
      return true
    })
    if (!copy) return copy
    // The student has to take hold of the copy: the bubble moves off it by itself.
    await pause(800)
    const under = await page.evaluate((id) => {
      const root = window.openCodeBot.workspace.workspace.getBlockById(id).getSvgRoot()
      const r = root.getBoundingClientRect(), b = document.querySelector('.journey-bubble')?.getBoundingClientRect()
      if (!b) return 0
      return Math.max(0, Math.min(r.right, b.right) - Math.max(r.left, b.left)) * Math.max(0, Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top)) / (r.width * r.height)
    }, copy)
    check(under < 0.1, `the bubble keeps off the copy just made (${Math.round(under * 100)}% of it covered)`)
    return copy
  }

  /** In blocks: the program's block whose statement matches `pattern`, by id. */
  const programBlockId = (pattern) => page.evaluate((p) => window.openCodeBot.learn.journey.places.programBlock(p)?.id ?? null, pattern)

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
    if (id === 'FLY_PreFlight_more') {
      // Two more blinks: on, wait, off and wait twice more, from the palette, under LED 0's off block.
      for (let i = 0; i < 2; i++) {
        for (const [category, point] of [['basics', 'palette-item:time.sleep(...)'], ['lights', 'palette-item:leds.set(...)'], ['basics', 'palette-item:time.sleep(...)'], ['lights', 'palette-item:leds.set(...)']]) {
          if (!(await dragIn(category, point, 'after:leds.set(0, 0)'))) return false
        }
      }
      return true
    }
    if (id === 'FLY_PreFlight_forever') {
      // Dropped on the blocks area below the program, standing on its own.
      await page.evaluate(() => window.openCodeBot.learn.journey.places.openPalette('basics'))
      await pause(500)
      const p = await page.evaluate(() => {
        const places = window.openCodeBot.learn.journey.places
        const from = places.resolve('palette-item:while True: ...')
        const prog = places.resolve('program')
        const area = places.blocksArea()
        if (!from || !prog || !area) return null
        const grip = { x: from.box.x + 10, y: from.box.y + 10 }
        return { grip, hand: { x: Math.max(area.x + 40, prog.box.x), y: Math.min(prog.box.y + prog.box.h + 50, area.y + area.h - 60) } }
      })
      if (!p) return false
      await drag(p.grip, p.hand)
      return true
    }
    if (id === 'FLY_PreFlight_inside') {
      const top = await programBlockId('leds.set(0, 50)')
      const loop = (await blockIds('ocb_forever'))[0]
      return !!top && !!loop && moveBlock(top, { into: loop })
    }
    const fix = /^FLY_PreFlight_fix([23]?)$/.exec(id)
    if (fix) {
      // The off block of the LED before duplicated, the copy put under this LED's wait.
      const n = Number(fix[1] || 1)
      const off = await programBlockId(`leds.set(${n - 1}, 0)`)
      const copy = off && (await duplicate(off))
      if (!copy) return false
      const wait = await page.evaluate((n) => window.openCodeBot.learn.journey.places.programBlock(`leds.set(${n}, 50)`)?.getNextBlock()?.id ?? null, n)
      return !!wait && moveBlock(copy, { after: wait })
    }
    const num = /^FLY_PreFlight_num([123])$/.exec(id)
    if (num) return typeInto(await page.evaluate((n) => window.openCodeBot.learn.journey.places.programBlock(`leds.set(${n - 1}, 0)`, 2)?.id ?? null, Number(num[1])), 'NUM', num[1])
    if (id === 'FLY_PreFlight_remix') return typeInField('field:speaker.beep(...)', '300')
    if (id === 'FLY_PreFlight_experiment') {
      const pixel = (await blockIds('codeair_pixel_set'))[0]
      return !!pixel && pickInto(pixel, 'COLOR', 'green')
    }
    // The green lights: a copy of a light that is there, its place and color picked.
    const copyPixel = async (pattern) => {
      const from = await programBlockId(pattern)
      const copy = from && (await duplicate(from, 'codeair_pixel_set'))
      return !!copy && moveBlock(copy, { after: from })
    }
    const pixelBlock = (pattern, which = 1) => page.evaluate(({ pattern, which }) => window.openCodeBot.learn.journey.places.programBlock(pattern, which)?.id ?? null, { pattern, which })
    if (id === 'FLY_PreFlight_green') return copyPixel('pixels.set(2, RED)')
    if (id === 'FLY_PreFlight_greentop') return pickInto(await pixelBlock('pixels.set(2, RED)', 2), 'NUM', 'front right top \\(0\\)')
    if (id === 'FLY_PreFlight_greencolor') return pickInto(await pixelBlock('pixels.set(0, ...)'), 'COLOR', 'green')
    if (id === 'FLY_PreFlight_greencopy') return copyPixel('pixels.set(0, GREEN)')
    if (id === 'FLY_PreFlight_greenbottom') return pickInto(await pixelBlock('pixels.set(0, GREEN)', 2), 'NUM', 'front right bottom \\(1\\)')
    if (id === 'FLY_PreFlight_white') {
      // The list's green, picked as white.
      const green = await page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(true).find((b) => b.type === 'ocb_color' && /green/i.test(b.getFieldValue('COLOR')))?.id ?? null)
      return !!green && pickInto(green, 'COLOR', 'white')
    }
    if (id === 'FLY_PreFlight_strobewhite') return pickInto((await blockIds('codeair_pixels_fill'))[0], 'COLOR', 'white')
    if (id === 'FLY_PreFlight_strobe50') return typeInto((await blockIds('codeair_pixels_fill'))[0], 'BRIGHT', '50')
    if (id === 'FLY_PreFlight_strobetenth') return typeInto(await pixelBlock('time.sleep(...)', 2), 'SECS', '0.1')
    return null
  }

  /** The same, in Python, typed. */
  const pythonStep = async (id) => {
    if (id === 'FLY_Welcome_color') return retype('pixels.fill', 'pixels.fill(RED, brightness=40)')
    if (id === 'FLY_Intro_type') return retype('TODO', 'leds.set(0, 50)')
    if (id === 'FLY_Intro_led1type') return retype('leds.set(0', 'leds.set(0, 50)\nleds.set(1, 50)')
    if (id === 'FLY_Intro_alleight') return retype('leds.set(1', 'leds.set(1, 50)\nleds.set(2, 50)\nleds.set(3, 50)\nleds.set(4, 50)\nleds.set(5, 50)\nleds.set(6, 50)\nleds.set(7, 50)')
    if (id === 'FLY_PreFlight_wait1py') return retype('leds.set(0, 50)', 'leds.set(0, 50)\nsleep(1)')
    if (id === 'FLY_PreFlight_wait2py') return retype('leds.set(0, 0)', 'leds.set(0, 0)\nsleep(1)')
    if (id === 'FLY_PreFlight_more') return retype('leds.set(0, 0)', 'leds.set(0, 0)\nsleep(1)\nleds.set(0, 50)\nsleep(1)\nleds.set(0, 0)\nsleep(1)\nleds.set(0, 50)\nsleep(1)\nleds.set(0, 0)')
    if (id === 'FLY_PreFlight_whilepy') {
      // The loop typed above the blink (Enter indents the line after the colon), then the rest selected and indented with Tab.
      await retype('leds.set(0, 50)', 'while True:\nleds.set(0, 50)')
      if (touch) {
        // A phone's keyboard has no Tab: four spaces typed at the start of each line, as the bubble says.
        for (const text of ['sleep(0.1)', 'leds.set(0, 0)', 'sleep(0.2)']) await retype(text, `    ${text}`)
        return true
      }
      const box = await page.locator('.cm-line', { hasText: 'sleep(0.1)' }).first().boundingBox()
      await tapAt({ x: box.x + 24, y: box.y + box.height / 2 })
      await page.keyboard.press('Home')
      await page.keyboard.press('Shift+ArrowDown')
      await page.keyboard.press('Shift+ArrowDown')
      await page.keyboard.press('Shift+End')
      await page.keyboard.press('Tab')
      return true
    }
    // Each LED off just after its own wait.
    if (id === 'FLY_PreFlight_typefix1') return retype('sleep(0.1)', 'sleep(0.1)\nleds.set(1, 0)', 1)
    if (id === 'FLY_PreFlight_typefix2') return retype('sleep(0.1)', 'sleep(0.1)\nleds.set(2, 0)', 2)
    if (id === 'FLY_PreFlight_typefix3') return retype('sleep(0.1)', 'sleep(0.1)\nleds.set(3, 0)', 3)
    if (id === 'FLY_PreFlight_remix') return retype('speaker.beep(E5, 100)', 'speaker.beep(E5, 300)')
    if (id === 'FLY_PreFlight_experiment') return retype('pixels.set', 'pixels.set(3, GREEN)')
    if (id === 'FLY_PreFlight_white') return retype('for color in', 'for color in [RED, WHITE, BLUE]:')
    if (id === 'FLY_PreFlight_typegreen') return retype('TODO', 'pixels.set(TOP_FRONT_RIGHT, GREEN)')
    if (id === 'FLY_PreFlight_typegreen2') return retype('TOP_FRONT_RIGHT', 'pixels.set(TOP_FRONT_RIGHT, GREEN)\npixels.set(BOTTOM_FRONT_RIGHT, GREEN)')
    if (id === 'FLY_PreFlight_typestrobe') return retype('sleep(1)', 'sleep(1)\npixels.fill(WHITE, brightness=50)')
    if (id === 'FLY_PreFlight_typestrobe2') return retype('brightness=50', 'pixels.fill(WHITE, brightness=50)\nsleep(0.1)')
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
      await tap('#btn-run')
      // A run of so many seconds is a loop that never ends: watched that long, then stopped, as the bubble says.
      if (d.seconds) {
        await pause((d.seconds + 1) * 1000)
        await tap('#btn-stop')
      }
      return true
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
      await snap(`${missionId}-no-begin`)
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
        const ringed = await ringLook(page, s.point)
        const done = await act(w)
        let ok = done !== false && (await met(w.id, 12000))
        const wrong = ok ? wrongRing(ringed, await ringLook(page, s.point)) : ''
        if (ringed) check(!wrong, `${label}: the ring is on the block it changes${wrong && `: ${wrong}`}`)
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
