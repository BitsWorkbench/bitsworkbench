/**
 * Coding with CodeX, missions 1 to 6 (the free sampler), played end to end
 * as a student plays them, in blocks and in Python, at a Chromebook's size with the mouse and on
 * an Android phone (a Pixel 7) by touch. Nothing is met by the test's say-so:
 *
 *   - the pack is opened from Learn, its run choice answered (the simulator);
 *   - each step is done for real, where the coach points: Run pressed, the
 *     goals folded, a tool's chip clicked in the bubble, the toolbox closed and
 *     opened from the rail, the simulator's Rotate shown, the view dragged
 *     round, a part of CodeX clicked, a file made from the files panel, blocks
 *     dragged from the palette (a finger on the phone) and to the trash, a name
 *     typed in a block, a picture picked from its menu; in Python, the lines
 *     typed in the editor;
 *   - every question answered, every Next pressed, and each mission's finish
 *     reached, mission 1's leading into mission 2;
 *   - the toolbox: its tools collected as their chips are clicked, its list,
 *     and a tool's example shown as blocks in blocks and as Python in Python.
 *
 * Missions 3 to 6 add Step (pressed until the program ends, at rest or paused),
 * runs that are stopped or pressed through (a loop, a button pressed on the
 * board while it runs), and errors made on purpose. Every change to the
 * program is made as the student makes it, never put in by the test: a
 * value typed into its field, a color or picture picked from its menu, a
 * variable made with Create variable, blocks dropped into slots, duplicated
 * from their context menu and thrown in the trash, comments added; in
 * Python, lines typed and deleted at the keyboard. So a step whose action the
 * guide cannot see (a variable no block sets writes no Python) stalls here.
 * Each bubble is headed by its objective, never by a count of steps.
 *
 * The six missions are three parts, for CI's time limit: this file plays
 * missions 1 to 3, tests/coding-with-codex-later.mjs missions 4 and 5 (from
 * mission 4's opening card) and tests/coding-with-codex-heartbeat.mjs mission 6. OCB_MISSIONS=all plays all six, or a list of
 * ids plays those, from the first named.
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

/** The pack's missions, and the ones played, by id, in order. */
const ALL = ['LCX_Welcome', 'LCX_WelcomeToCodeX', 'LCX_LightShow', 'LCX_DisplayGames', 'LCX_MicroMusician', 'LCX_Heartbeat']
const ASKED = process.env.OCB_MISSIONS ?? 'LCX_Welcome,LCX_WelcomeToCodeX,LCX_LightShow'
const MISSIONS = ASKED === 'all' ? ALL : ALL.filter((m) => ASKED.split(',').includes(m))
/** The first part's chips are clicked in missions 1 and 2; the pack's closing card follows its last mission. */
const CHIPS = MISSIONS.includes('LCX_Welcome')
const ENDS = MISSIONS.at(-1) === ALL.at(-1)

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
for (const [size, device, touch] of SIZES) for (const mode of MODES) {
  const name = `${size}, ${mode}`
  console.log(name)
  const context = await browser.newContext({ ...device, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.on('pageerror', (e) => problems.push(`${name}: page error: ${e.message}`))
  await page.addInitScript(() => {
    if (sessionStorage.getItem('cwc')) return
    sessionStorage.setItem('cwc', '1')
    localStorage.clear()
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.packs.v1', 'all') // the pack is Coming soon on the site (src/learn/open-packs.js)
  })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  const cdp = touch ? await context.newCDPSession(page) : null
  const pause = (ms) => page.waitForTimeout(ms)
  /** Presses it. Not there in time, it says first what the page shows in its place, or that the page does not answer. */
  const tap = async (sel) => (touch ? page.tap(sel) : page.click(sel)).catch(async (err) => {
    const soon = (p) => Promise.race([p, new Promise((go) => setTimeout(go, 5000, 'the page does not answer'))]).catch((e) => e.message)
    const shows = await soon(page.evaluate(() => {
      const j = window.openCodeBot.learn.journey
      return { step: j.steps?.[j.index]?.id, order: j.order, running: j.running, paused: j.paused, bubble: document.querySelector('.journey-bubble')?.outerHTML.slice(-1500) }
    }))
    console.log(`  not there: ${sel}. The page: ${JSON.stringify(shows)}. Problems so far: ${JSON.stringify(problems)}`)
    throw err
  })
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
  const plan = () => page.evaluate(() => {
    const j = window.openCodeBot.learn.journey
    const s = j.steps[j.index]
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
    if (kind === 'after') { const m = /^(\d+):(.*)$/s.exec(arg); target = (m ? places.programBlock(m[2], Number(m[1])) : places.programBlock(arg))?.nextConnection }
    else if (kind === 'field') target = places.resolve(s.to)?.field?.getSourceBlock()?.outputConnection?.targetConnection
    else if (kind === 'start') target = (ws.getTopBlocks(false).find((b) => b.type === 'ocb_on_start') ?? places.resolve('start')?.block)?.getInput('DO').connection
    else if (kind === 'block') target = places.programBlock(arg)?.inputList.find((i) => i.connection?.type === 3 && !i.connection.targetBlock())?.connection
    if (!target) return null
    let drop = screen(ws, target)
    // WORKAROUND, out when the engine's blocksArea() allows for the open flyout (core-gaps): a
    // wide category (Screen) can cover the place to drop, so scroll the program clear of it first.
    const flyout = ws.getFlyout?.()
    const right = flyout?.isVisible?.() && ws.getInjectionDiv().getBoundingClientRect().left + (ws.getToolbox?.()?.getWidth?.() ?? 0) + flyout.getWidth()
    if (right && drop.x < right + 24) {
      const dx = right + 60 - drop.x
      const x0 = ws.scrollX
      ws.scroll(x0 + dx, ws.scrollY)
      drop = screen(ws, target)
      if (drop.x < right + 24) { ws.scroll(x0 - dx, ws.scrollY); drop = screen(ws, target) }
    }
    return { grip, hand: { x: drop.x + grip.x - own.x, y: drop.y + grip.y - own.y } }
  })

  // ------------------------------------------------- doing it as a student does

  /** Long press (touch) or right click (mouse) at a point: Blockly's context menu. */
  const contextAt = async (p) => {
    if (!touch) return page.mouse.click(p.x, p.y, { button: 'right' })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y, id: 1 }] })
    await pause(1000)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }

  /**
   * Blocks, found in the page: `spec` is a place (`block:pixels.set(0, PINK)`,
   * `field:...`), or { type, nth, last, loose } for the nth (or last) block of
   * a type, `loose` for one not joined to the program.
   */
  const FIND = `(spec) => {
    const places = window.openCodeBot.learn.journey.places
    const ws = places.workspace
    if (spec.id) return ws.getBlockById(spec.id)
    if (typeof spec === 'string') return places.resolve(spec)?.block ?? places.resolve(spec)?.field?.getSourceBlock() ?? null
    let all = ws.getAllBlocks(true).filter((b) => b.type === spec.type && !b.isShadow() && !b.isInFlyout)
    if (spec.loose) all = all.filter((b) => !b.getParent() && !b.previousConnection?.targetConnection)
    if (spec.under) all = all.filter((b) => { for (let p = b.getSurroundParent(); p; p = p.getSurroundParent()) if (p.type === spec.under) return true; return false })
    return (spec.last ? all.at(-1) : all[spec.nth ?? 0]) ?? null
  }`

  /**
   * Where a student grabs a block: a point of its own that is on top (not a
   * block lying over it, nor the bubble), along its top row first.
   */
  const GRAB = `(b) => {
    const root = b.getSvgRoot()
    const r = root.getBoundingClientRect()
    const rowH = Math.min(r.height, (b.height || r.height / b.workspace.scale) * b.workspace.scale)
    for (const fy of [0.5, 0.25, 0.75]) for (const dx of [8, 14, 24, 40, 60, r.width - 12]) {
      const p = { x: r.left + Math.min(dx, r.width - 4), y: r.top + rowH * fy }
      const hit = document.elementFromPoint(p.x, p.y)
      if (hit?.closest('.blocklyDraggable') === root && !hit.closest('.blocklyEditableText, .blocklyDropdownText')) return p
    }
    return { x: r.left + Math.min(10, r.width / 4), y: r.top + Math.min(12, r.height / 2) }
  }`

  /** A block's grip on screen, or null. */
  const gripOf = (spec) => page.evaluate(({ spec, FIND, GRAB }) => {
    const b = eval(FIND)(spec)
    if (!b) return null
    b.workspace.scrollBoundsIntoView?.(b.getBoundingRectangle())
    return eval(GRAB)(b)
  }, { spec, FIND, GRAB })

  /**
   * Where the hand goes for a block gripped at `grip` (its own connection at
   * `ownSpec` or a palette item) to join `to`: { type|place, input } for an
   * input, { after } under a block, { start } the program's top, { trash }.
   */
  const aim = (from, to) => page.evaluate(({ from, to, FIND, GRAB }) => {
    const find = eval(FIND)
    const places = window.openCodeBot.learn.journey.places
    const ws = places.workspace
    const screen = (w, c) => {
      const div = w.getInjectionDiv().getBoundingClientRect()
      const o = w.getOriginOffsetInPixels()
      return { x: div.left + o.x + c.x * w.scale, y: div.top + o.y + c.y * w.scale }
    }
    let fb, grip
    if (from.palette && from.type) {
      // A palette block by its type, where its Python does not tell it apart (create text with).
      fb = ws.getFlyout?.()?.getWorkspace().getTopBlocks(true).find((b) => b.type === from.type)
      if (!fb) return null
      const r = fb.getSvgRoot().getBoundingClientRect()
      grip = { x: r.left + Math.min(12, r.width / 4), y: r.top + Math.min(14, r.height / 2) }
    } else if (from.palette) {
      if (!places.resolve(`palette-item:${from.item}`)) places.reveal?.(`palette-item:${from.item}`)
      const r = places.resolve(`palette-item:${from.item}`)
      if (!r?.block) return null
      fb = r.block
      grip = { x: r.box.x + Math.min(12, r.box.w / 4), y: r.box.y + Math.min(14, r.box.h / 2) }
    } else {
      fb = find(from)
      if (!fb) return null
    }
    if (to.trash) {
      grip ??= eval(GRAB)(fb)
      const t = document.querySelector('.blocklyTrash').getBoundingClientRect()
      return { grip, hand: { x: t.left + t.width / 2, y: t.top + t.height / 2 } }
    }
    let target = null
    if (to.start) target = (ws.getTopBlocks(false).find((b) => b.type === 'ocb_on_start') ?? places.resolve('start')?.block)?.getInput('DO').connection
    else if (to.after) target = (typeof to.after === 'string' ? places.programBlock(to.after) : find(to.after))?.nextConnection
    else target = find(to.block ?? to)?.getInput(to.input)?.connection
    if (!target) return null
    const own = screen(fb.workspace, fb.outputConnection || fb.previousConnection)
    // The drop in sight, clear of the categories and of an open flyout (a wide category covers the program).
    const div = ws.getInjectionDiv().getBoundingClientRect()
    const flyout = ws.getFlyout?.()
    const left = div.left + (ws.getToolbox?.()?.getWidth?.() ?? 0) + (from.palette && flyout?.isVisible?.() ? flyout.getWidth() : 0) + 40
    let drop = screen(ws, target)
    const dx = drop.x < left ? left - drop.x : drop.x > div.right - 60 ? div.right - 60 - drop.x : 0
    const dy = drop.y < div.top + 40 ? div.top + 40 - drop.y : drop.y > div.bottom - 60 ? div.bottom - 60 - drop.y : 0
    if (dx || dy) { ws.scroll(ws.scrollX + dx, ws.scrollY + dy); drop = screen(ws, target) }
    if (from.palette) {
      // The scroll may have moved the palette item's place on screen: no, the flyout does not scroll with the workspace.
    } else {
      grip = eval(GRAB)(fb)
    }
    const own2 = screen(fb.workspace, fb.outputConnection || fb.previousConnection)
    return { grip, hand: { x: drop.x + grip.x - own2.x, y: drop.y + grip.y - own2.y }, own }
  }, { from, to, FIND, GRAB })

  /**
   * A drag as a student makes it: the block picked up at `grip` and lifted
   * clear (a palette closes as its block leaves it, showing the program), then
   * aimed at where `to` is now and let go there. `to` as for aim().
   */
  const pointer = async (type, p) => {
    if (touch) return cdp.send('Input.dispatchTouchEvent', { type: { down: 'touchStart', move: 'touchMove', up: 'touchEnd' }[type], touchPoints: type === 'up' ? [] : [{ x: p.x, y: p.y, id: 1 }] })
    if (type === 'down') { await page.mouse.move(p.x, p.y); return page.mouse.down() }
    if (type === 'move') return page.mouse.move(p.x, p.y)
    return page.mouse.up()
  }
  // A new line in the Python editor: on a phone the editor reads the keyboard's text, not an Enter key press.
  const newLine = () => (touch ? page.keyboard.insertText('\n') : page.keyboard.press('Enter'))
  const liveDrag = async (from, to, hops = 0, folded = false) => {
    // The place in sight first, clear of the categories (not of the palette: it closes once the block is lifted).
    await page.evaluate(({ to, FIND }) => {
      const find = eval(FIND)
      const places = window.openCodeBot.learn.journey.places
      const ws = places.workspace
      let target = null
      if (to.start) target = (ws.getTopBlocks(false).find((b) => b.type === 'ocb_on_start') ?? places.resolve('start')?.block)?.getInput('DO').connection
      else if (to.after) target = (typeof to.after === 'string' ? places.programBlock(...(/^(\d+):(.*)$/s.exec(to.after) ? [/^(\d+):(.*)$/s.exec(to.after)[2], Number(/^(\d+):(.*)$/s.exec(to.after)[1])] : [to.after])) : find(to.after))?.nextConnection
      else if (to.input) target = find(to.block ?? to)?.getInput(to.input)?.connection
      else if (to.field) target = places.resolve(to.field)?.field?.getSourceBlock()?.outputConnection?.targetConnection
      else if (to.inside) target = places.programBlock(to.inside)?.inputList.find((i) => i.connection?.type === 3 && !i.connection.targetBlock())?.connection
      if (!target) return
      const div = ws.getInjectionDiv().getBoundingClientRect()
      const o = ws.getOriginOffsetInPixels()
      const x = div.left + o.x + target.x * ws.scale, y = div.top + o.y + target.y * ws.scale
      const left = div.left + (ws.getToolbox?.()?.getWidth?.() ?? 0) + 60
      const dx = x < left ? left - x : x > div.right - 120 ? div.right - 120 - x : 0
      const dy = y < div.top + 60 ? div.top + 60 - y : y > div.bottom - 80 ? div.bottom - 80 - y : 0
      if (dx || dy) ws.scroll(ws.scrollX + dx, ws.scrollY + dy)
    }, { to, FIND })
    await pause(200)
    // A palette block: its category open again if sliding the blocks area closed it.
    if (from.palette) {
      const shut = await page.evaluate((cat) => {
        const places = window.openCodeBot.learn.journey.places
        if (places.workspace.getFlyout?.()?.isVisible?.()) return false
        places.openPalette(typeof cat === 'string' ? cat : window.openCodeBot.learn.journey.steps[window.openCodeBot.learn.journey.index].palette)
        return true
      }, from.palette)
      if (shut) await pause(500)
    }
    // Going to the trash or an empty spot, a block of the program out of sight is first scrolled into it.
    if ((to.trash || to.spot) && !from.palette && from.x === undefined) {
      await page.evaluate(({ from, FIND }) => {
        const b = eval(FIND)(from)
        const places = window.openCodeBot.learn.journey.places
        const r = b?.getSvgRoot().getBoundingClientRect(), area = places.blocksArea()
        if (!b || !area || (r.top + 10 > area.y && r.top + 30 < area.y + area.h && r.left + 10 > area.x && r.left + 10 < area.x + area.w)) return
        places.workspace.scrollBoundsIntoView(b.getBoundingRectangle(), 24)
      }, { from, FIND })
      await pause(250)
    }
    // Where to grab it, now that the blocks area has slid: a point given, or the block's own, on top.
    const grip = from.x !== undefined ? from : (await aim(from, { trash: true }))?.grip
    if (!grip) { console.log('    drag gave up: nothing to grab', JSON.stringify(from)); return false }
    // A block of the program out of sight once its place is in sight (a copy made at the top of a long
    // program, on a phone): carried toward its place in hops, as a student does, a screen at a time.
    if (!from.palette && from.x === undefined && hops < 6 && !to.trash && !to.spot) {
      const hop = await page.evaluate(({ from, grip, FIND }) => {
        const b = eval(FIND)(from)
        const ws = window.openCodeBot.learn.journey.places.workspace
        const area = window.openCodeBot.learn.journey.places.blocksArea()
        // By where it is, not by what is on top there (the guide's bubble can lie over it).
        const seen = grip.y > area.y && grip.y < area.y + area.h && grip.x > area.x && grip.x < area.x + area.w
        if (!b || seen) return null
        // Its place lies where the blocks area was slid to: the block goes to the area's edge on that side.
        const r = b.getSvgRoot().getBoundingClientRect()
        const down = r.top > area.y + area.h ? false : true
        ws.scrollBoundsIntoView(b.getBoundingRectangle(), 16)
        return { down }
      }, { from, grip, FIND })
      if (hop) {
        await pause(200)
        const area = await page.evaluate(() => window.openCodeBot.learn.journey.places.blocksArea())
        const spot = { x: area.x + area.w - 150, y: hop.down ? area.y + area.h - 30 : area.y + 30 }
        if (!(await liveDrag(from, { spot }, hops + 1))) return false
        // Let go near its place, it can snap in there (a loose block is loose no more): the step judges.
        if (!(await page.evaluate(({ from, FIND }) => !!eval(FIND)(from), { from, FIND }))) return true
        return liveDrag(from, to, hops + 1)
      }
    }
    await pointer('down', grip)
    let at = grip
    for (let i = 1; i <= 6; i++) { at = { x: grip.x + i * 12, y: grip.y + (i > 3 ? (i - 3) * 6 : 0) }; await pointer('move', at); await pause(40) }
    await pause(250)
    const aimNow = () => page.evaluate(({ to, FIND }) => {
      const find = eval(FIND)
      const places = window.openCodeBot.learn.journey.places
      const ws = places.workspace
      const dragged = ws.getAllBlocks(false).find((b) => b.getSvgRoot()?.classList.contains('blocklyDragging'))
      if (!dragged) return { error: 'nothing lifted' }
      const screen = (w, c) => {
        const div = w.getInjectionDiv().getBoundingClientRect()
        const o = w.getOriginOffsetInPixels()
        return { x: div.left + o.x + c.x * w.scale, y: div.top + o.y + c.y * w.scale }
      }
      if (to.trash) {
        const t = document.querySelector('.blocklyTrash').getBoundingClientRect()
        return { trash: { x: t.left + t.width / 2, y: t.top + t.height / 2 } }
      }
      if (to.spot) return { trash: to.spot }
      let target = null
      if (to.start) target = (ws.getTopBlocks(false).find((b) => b.type === 'ocb_on_start') ?? places.resolve('start')?.block)?.getInput('DO').connection
      else if (to.after) {
        const m = typeof to.after === 'string' && /^(\d+):(.*)$/s.exec(to.after)
        // Not the lifted block itself, when it is a copy of the one it goes under (print "Hello" under print "Hello").
        const nth = (pattern, which) => {
          for (let i = 1, left = which; i < 50; i++) {
            const b = places.programBlock(pattern, i)
            if (!b) return null
            if (b !== dragged && --left === 0) return b
          }
          return null
        }
        target = (typeof to.after === 'string' ? (m ? nth(m[2], Number(m[1])) : nth(to.after, 1)) : find(to.after))?.nextConnection
      } else if (to.field) {
        // The slot whose value holds the field: what is dropped there takes the value's place.
        const held = places.resolve(to.field)?.field?.getSourceBlock()
        target = held && held !== dragged ? held.outputConnection?.targetConnection : null
      } else if (to.inside) {
        // A block's first empty statement slot (into an empty if).
        target = places.programBlock(to.inside)?.inputList.find((i) => i.connection?.type === 3 && !i.connection.targetBlock())?.connection
      } else target = find(to.block ?? to)?.getInput(to.input)?.connection
      if (!target) return { error: 'no place to go' }
      // The lifted block's own connection, where the drag has it now.
      const xy = dragged.getRelativeToSurfaceXY()
      const c = dragged.outputConnection || dragged.previousConnection
      const ownWs = { x: xy.x + c.getOffsetInBlock().x, y: xy.y + c.getOffsetInBlock().y }
      const own = screen(ws, ownWs)
      const goal = screen(ws, target)
      return { dx: goal.x - own.x, dy: goal.y - own.y }
    }, { to, FIND })
    const a = await aimNow()
    if (process.env.OCB_DEBUG) console.log('    drag', JSON.stringify({ from, to, grip, a }))
    if (a.error === 'nothing lifted' && !folded && (await page.$('.journey-bubble:not([hidden]) [data-journey="fold"]'))) {
      // The guide's bubble lay over the block: folded away with its − as a student does, then the drag again.
      await pointer('up', at)
      await tap('.journey-bubble [data-journey="fold"]')
      await pause(400)
      return liveDrag(from, to, hops, true)
    }
    if (a.error) { console.log('    drag gave up:', a.error, JSON.stringify({ from, to })); await pointer('up', at); return false }
    const end = a.trash ?? { x: at.x + a.dx, y: at.y + a.dy }
    const lifted = at
    for (let i = 1; i <= 12; i++) { at = { x: lifted.x + ((end.x - lifted.x) * i) / 12, y: lifted.y + ((end.y - lifted.y) * i) / 12 }; await pointer('move', at); await pause(40) }
    // Once more, where the drag now is (the blocks area can slide as a block nears its edge).
    if (!a.trash) {
      const b = await aimNow()
      if (process.env.OCB_DEBUG) console.log('    again', JSON.stringify(b))
      if (!b.error && (Math.abs(b.dx) > 2 || Math.abs(b.dy) > 2)) { at = { x: at.x + b.dx, y: at.y + b.dy }; await pointer('move', at) }
    }
    await pause(150)
    await pointer('move', { x: at.x + 1, y: at.y + 1 })
    await pause(100)
    await pointer('move', at)
    await pause(150)
    await pointer('up', at)
    await pause(500)
    return true
  }

  /** A palette block dragged to `to`, its category opened first. */
  const drop = async (palette, item, to) => {
    await page.evaluate((palette) => window.openCodeBot.learn.journey.places.openPalette(palette), palette)
    await pause(700)
    const from = typeof item === 'object' ? { palette, ...item } : { palette, item }
    let p = null
    for (let i = 0; i < 3 && !p; i++) p = (await aim(from, { trash: true })) ?? (await pause(600), null)
    if (!p) return false
    return liveDrag(from, to)
  }

  /** A block of the program dragged to `to`. */
  const move = async (from, to) => liveDrag(from, to)

  /** Right click (long press) on a block, then Duplicate, then the copy dragged to `to`. */
  const duplicate = async (spec, to) => {
    const before = await page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false).map((b) => b.id))
    const g = await gripOf(spec)
    if (!g) return false
    await contextAt(g)
    const item = page.locator('.blocklyContextMenu .blocklyMenuItem', { hasText: /^\s*Duplicate/ }).first()
    if (!(await item.waitFor({ timeout: 4000 }).then(() => true, () => false))) return false
    await (touch ? item.tap() : item.click())
    await pause(400)
    const copy = await page.evaluate((before) => {
      const ws = window.openCodeBot.workspace.workspace
      const fresh = ws.getTopBlocks(false).find((b) => !before.includes(b.id))
      if (!fresh) return null
      fresh.__copy = true
      return fresh.id
    }, before)
    if (!copy) return false
    return move({ id: copy }, to)
  }

  /** The text or number in a field put to `text`: clicked, then typed as a student types. */
  const typeField = async (spec, text, nth = 0) => {
    const box = await page.evaluate(({ spec, nth, FIND }) => {
      const b = eval(FIND)(spec)
      const editable = []
      const walk = (blk) => {
        for (const input of blk.inputList) {
          for (const f of input.fieldRow) if (f.EDITABLE && (f.constructor.name.includes('Input') || f.constructor.name.includes('Number') || typeof f.getValue() === 'number' || f.getText) && !f.getOptions) editable.push(f)
          const child = input.connection?.targetBlock()
          if (child && input.type === 1) walk(child)
        }
      }
      if (!b) return null
      walk(b)
      const f = editable[nth]
      if (!f) return null
      b.workspace.scrollBoundsIntoView?.(b.getBoundingRectangle())
      // Under the trash or the zoom buttons (a phone's narrow blocks area), the blocks are panned aside
      // first, as a student does, until a tap on the field reaches it.
      const middle = () => { const r = f.getSvgRoot().getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } }
      for (let i = 0; i < 4; i++) {
        const m = middle(), hit = document.elementFromPoint(m.x, m.y)
        if (!hit?.closest('.blocklyTrash, .blocklyZoom')) break
        b.workspace.scroll(b.workspace.scrollX - 60, b.workspace.scrollY)
      }
      return middle()
    }, { spec, nth, FIND })
    if (!box) return false
    const under = process.env.OCB_DEBUG ? await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.outerHTML.slice(0, 160), box) : ''
    await tapAt(box)
    const input = touch ? 'dialog.value-prompt input' : '.blocklyHtmlInput'
    if (!(await page.waitForSelector(input, { timeout: 4000 }).then(() => true, () => false))) {
      if (process.env.OCB_DEBUG) console.log('    no field editor', JSON.stringify(box), under)
      return false
    }
    await page.keyboard.press('Control+A')
    await page.keyboard.type(String(text), { delay: 25 })
    await page.keyboard.press('Enter')
    await pause(300)
    return true
  }

  /** A choice made in a dropdown on the block (or a block in its slots) whose options include `label`. */
  const choose = async (spec, label, nth = 0) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (await chooseOnce(spec, label, nth, attempt > 0)) return true
      await page.keyboard.press('Escape').catch(() => {})
      await pause(300)
    }
    return false
  }
  const chooseOnce = async (spec, label, nth, centered) => {
    const box = await page.evaluate(({ spec, label, nth, FIND, centered }) => {
      const b = eval(FIND)(spec)
      if (!b) return null
      const found = []
      const walk = (blk) => {
        for (const input of blk.inputList) {
          for (const f of input.fieldRow) if (f.getOptions && f.getOptions(false).some(([t]) => typeof t === 'string' && t.toLowerCase() === label.toLowerCase())) found.push(f)
          const child = input.connection?.targetBlock()
          if (child && input.type === 1) walk(child)
        }
      }
      walk(b)
      const f = found[nth]
      if (!f) return null
      if (centered) b.workspace.centerOnBlock?.(b.id)
      else b.workspace.scrollBoundsIntoView?.(b.getBoundingRectangle())
      const r = f.getSvgRoot().getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    }, { spec, label, nth, FIND, centered })
    if (!box) return false
    await pause(200)
    // Only where the menu is on top: not under the trash, the zoom buttons or the guide's bubble.
    const under = await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y)
      return el?.closest('.blocklyDropdownText, .blocklyFieldRect, .blocklyEditableField, .blocklyDropdownField, g.blocklyDraggable') ? null : (el?.outerHTML.slice(0, 120) ?? 'nothing')
    }, box)
    if (under && !centered) { console.log('    menu covered by', under); return false }
    await tapAt(box)
    const item = page.locator('.blocklyDropDownDiv .blocklyMenuItem', { hasText: new RegExp(`^${label}$`, 'i') }).first()
    if (!(await item.waitFor({ timeout: 4000 }).then(() => true, () => false))) return false
    await item.scrollIntoViewIfNeeded()
    await (touch ? item.tap() : item.click())
    await pause(300)
    return true
  }

  /** Variables, then Create variable, then the name typed into the app's prompt. */
  const createVariable = async (name) => {
    const cat = await page.evaluate(() => window.openCodeBot.learn.journey.places.resolve('palette:variables')?.box ?? null)
    if (!cat) return false
    // Toward its right end: on a phone the toolbox's fold button can float over the row's left half.
    await tapAt({ x: cat.x + cat.w * 0.75, y: cat.y + cat.h / 2 })
    const button = page.locator('.blocklyFlyoutButton', { hasText: /Create variable/i }).first()
    if (!(await button.waitFor({ timeout: 4000 }).then(() => true, () => false))) {
      if (process.env.OCB_DEBUG) console.log('    no Create variable button', JSON.stringify(cat), await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.outerHTML.slice(0, 200), { x: cat.x + cat.w * 0.75, y: cat.y + cat.h / 2 }))
      return false
    }
    const r = await button.boundingBox()
    await tapAt({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
    const input = 'dialog[open] input'
    if (!(await page.waitForSelector(input, { timeout: 4000 }).then(() => true, () => false))) return false
    await page.keyboard.type(name, { delay: 25 })
    await page.keyboard.press('Enter')
    await pause(500)
    return true
  }

  /** Right click (long press) on a block, Add Comment, and the words typed into it. */
  const comment = async (spec, words) => {
    const g = await gripOf(spec)
    if (!g) return false
    await contextAt(g)
    const item = page.locator('.blocklyContextMenu .blocklyMenuItem', { hasText: /Add Comment/i }).first()
    if (!(await item.waitFor({ timeout: 4000 }).then(() => true, () => false))) return false
    await (touch ? item.tap() : item.click())
    // The new comment's own box (empty), in the blocks area: not another comment's, the terminal's or the editor's.
    const found = await page.waitForFunction(() => {
      const t = [...document.querySelectorAll('.blocklySvg textarea, .blocklyBubbleCanvas textarea, foreignObject textarea')].find((x) => !x.value && x.getBoundingClientRect().width > 0)
      if (!t) return false
      document.querySelectorAll('[data-new-comment]').forEach((x) => x.removeAttribute('data-new-comment'))
      t.setAttribute('data-new-comment', '')
      return true
    }, null, { timeout: 4000 }).then(() => true, () => false)
    if (!found) return false
    const area = page.locator('textarea[data-new-comment]')
    await (touch ? area.tap() : area.click())
    await page.keyboard.type(words, { delay: 20 })
    // Away from the comment, as a student clicks elsewhere: it is kept as it closes.
    await page.keyboard.press('Escape').catch(() => {})
    await pause(2500)
    return true
  }

  // In Python, at the keyboard. The editor completes names as they are typed: Escape closes its list before Enter.
  const lineOf = async (text) => {
    const line = page.locator('.cm-line', { hasText: text }).first()
    await line.scrollIntoViewIfNeeded()
    const box = await line.boundingBox()
    return box && { ...box, w: box.width, h: box.height }
  }
  /** A tap into an editor line, on its text where it shows: a narrow editor scrolled sideways hides a line's start under the line numbers. */
  const tapLine = async (box) => {
    const left = await page.evaluate(() => {
      const g = document.querySelector('#editor-python .cm-gutters, .cm-gutters')?.getBoundingClientRect()
      return g ? g.right : 0
    })
    await tapAt({ x: Math.max(box.x + 24, left + 16), y: box.y + box.h / 2 })
  }
  /** The editor's line holding `text`, selected (its indentation kept), then `typed` in its place. */
  const retype = async (text, typed) => {
    const box = await lineOf(text)
    // Into the line where it shows (a long line runs on under the mission bar), then its end.
    await tapLine(box)
    await page.keyboard.press('End')
    await page.keyboard.press('Shift+Home')
    await page.keyboard.type(typed, { delay: 25 })
    await page.keyboard.press('Escape')
    return true
  }
  /** Lines typed on new lines under the editor's line holding `text` (each line's own indentation, the editor's undone). */
  const typeUnder = async (text, lines) => {
    if (text === null) {
      const box = await lineOf('import')
      await tapLine(box)
      await page.keyboard.press('Control+End')
    } else {
      const box = await lineOf(text)
      await tapLine(box)
      await page.keyboard.press('End')
    }
    for (const l of lines) {
      await page.keyboard.press('Escape')
      await newLine()
      // The editor indents a new line as it sees fit: Backspace takes that back, then the line's own is typed.
      const before = () => page.evaluate(() => { const v = window.openCodeBot.pythonEditor.view; const h = v.state.selection.main.head; return v.state.sliceDoc(v.state.doc.lineAt(h).from, h) })
      for (let i = 0; i < 12 && /^ +$/.test(await before()); i++) await page.keyboard.press('Backspace')
      await page.keyboard.type(l, { delay: 20 })
    }
    await page.keyboard.press('Escape')
    return true
  }
  /** A new line typed above the editor's line holding `text`, at its indentation. */
  const typeAbove = async (text, line) => {
    const box = await lineOf(text)
    await tapLine(box)
    await page.keyboard.press('Home')
    await newLine()
    await page.keyboard.press('ArrowUp')
    await page.keyboard.type(line, { delay: 20 })
    await page.keyboard.press('Escape')
    return true
  }
  /** The editor's line holding `text`, deleted whole. */
  const deleteLine = async (text) => {
    const box = await lineOf(text)
    await tapLine(box)
    await page.keyboard.press('End')
    await page.keyboard.press('Shift+Home')
    await page.keyboard.press('Shift+Home')
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Backspace')
    return true
  }

  /** The program's last block, under its start (or a loop's last, given its type): { id }. */
  const bottom = (inside = null) => page.evaluate((inside) => {
    const places = window.openCodeBot.learn.journey.places
    const ws = places.workspace
    const holder = inside ? ws.getAllBlocks(true).find((x) => x.type === inside) : ws.getTopBlocks(false).find((x) => x.type === 'ocb_on_start')
    let b = holder?.getInput('DO')?.connection.targetBlock()
    while (b?.getNextBlock()) b = b.getNextBlock()
    return b ? { id: b.id } : null
  }, inside)

  /** Sets for a round of the game: its block (by index), button and pixel. */
  const PIXEL = (n) => ({ type: 'codex_pixel_set', nth: n })
  const round = async (k, btn) => {
    // Duplicate each block of the round before (show, wait, set pressed, if), the copies snapped on at the bottom in order.
    const tops = ['codex_show', 'ocb_wait', 'variables_set', 'controls_if']
    for (const type of tops) {
      const lastOfProgram = await page.evaluate(() => {
        const start = window.openCodeBot.learn.journey.places.workspace.getTopBlocks(false).find((b) => b.type === 'ocb_on_start')
        let b = start?.getInput('DO').connection.targetBlock()
        while (b?.getNextBlock()) b = b.getNextBlock()
        return b?.id ?? null
      })
      if (!(await duplicate({ type, nth: k - 1 }, { after: { id: lastOfProgram } }))) return false
    }
    const word = { BTN_U: 'U', BTN_B: 'B', BTN_D: 'D' }[btn]
    if (!(await typeField({ type: 'codex_show', last: true }, `Hold ${word}`))) return false
    // The block's menu names the arrows in words.
    if (!(await choose({ type: 'codex_button_pressed', last: true }, { BTN_U: 'up', BTN_B: 'B', BTN_D: 'down' }[btn]))) return false
    // The new if's two pixel numbers: green's, then red's.
    if (!(await typeField(PIXEL(2 * k), k))) return false
    return typeField(PIXEL(2 * k + 1), k)
  }

  /**
   * Each step that changes the program, done as the student does it: in
   * blocks by the palette, a block's own fields and menus, its context menu
   * and the trash; in Python at the keyboard. Steps with a palette block to
   * drag and a place for it are done from the step itself (below).
   */
  const BLOCKS = {
    LCX_Welcome_name: () => typeField('field:display.show(...)', "Hi, I'm Sam!"),
    LCX_WelcomeToCodeX_music: () => choose({ type: 'codex_pic' }, 'music'),
    LCX_LightShow_red: () => choose(PIXEL(0), 'red'),
    LCX_LightShow_green: () => choose(PIXEL(1), 'green'),
    LCX_LightShow_blue: () => choose(PIXEL(2), 'blue'),
    LCX_LightShow_white: () => choose(PIXEL(3), 'white'),
    LCX_LightShow_one: () => typeField({ type: 'ocb_wait' }, 1),
    LCX_LightShow_waits: async () => (await duplicate({ type: 'ocb_wait' }, { after: 'pixels.set(0, GREEN)' })) && duplicate({ type: 'ocb_wait' }, { after: 'pixels.set(0, BLUE)' }),
    LCX_LightShow_newvar: () => createVariable('delay'),
    LCX_LightShow_setone: () => typeField({ type: 'variables_set' }, 1),
    LCX_LightShow_usevar: async () => {
      for (let n = 0; n < 3; n++) if (!(await drop('variables', 'delay', { type: 'ocb_wait', nth: n, input: 'SECS' }))) return false
      return true
    },
    LCX_LightShow_fast: () => typeField({ type: 'variables_set' }, 0.3),
    LCX_LightShow_copycolor: async () => duplicate({ type: 'variables_set', nth: 1 }, { after: await bottom() }),
    LCX_LightShow_yellow: () => choose({ type: 'variables_set', last: true }, 'yellow'),
    LCX_LightShow_four: async () => duplicate(PIXEL(0), { after: await bottom() }),
    LCX_LightShow_four1: async () => duplicate(PIXEL(1), { after: await bottom() }),
    LCX_LightShow_four2: async () => duplicate(PIXEL(2), { after: await bottom() }),
    LCX_LightShow_four3: async () => duplicate(PIXEL(3), { after: await bottom() }),
    LCX_LightShow_waitagain: async () => duplicate({ type: 'ocb_wait' }, { after: await bottom() }),
    LCX_LightShow_speed: () => typeField({ type: 'variables_set' }, 0.5),
    LCX_DisplayGames_plane: () => choose({ type: 'codex_pic' }, 'plane'),
    LCX_DisplayGames_trashplane: () => move({ type: 'codex_pic' }, { trash: true }),
    LCX_DisplayGames_ahoy: () => typeField({ type: 'codex_show' }, 'Ahoy'),
    LCX_DisplayGames_numout: async () => {
      // Out of the slot and onto an empty spot of the blocks area, well away from any block (a phone has little room).
      const spot = await page.evaluate(() => {
        const ws = window.openCodeBot.learn.journey.places.workspace
        const r = document.querySelector('.blocklySvg').getBoundingClientRect()
        const boxes = ws.getAllBlocks(false).map((b) => b.getSvgRoot().getBoundingClientRect())
        // The block is held by its left end: room to its right, and clear of every slot it could snap into.
        for (const [mx, my] of [[70, 50], [50, 36], [36, 28]]) {
          const clear = (x, y) => boxes.every((b) => x < b.left - mx || x > b.right + 20 || y < b.top - my || y > b.bottom + my)
          for (let y = r.top + 30; y < r.bottom - 30; y += 8) for (let x = r.left + 70; x < r.right - 60; x += 8) {
            if (clear(x, y) && document.elementFromPoint(x, y)?.classList.contains('blocklyMainBackground')) return { x, y }
          }
        }
        return null
      })
      if (!check(!!spot, 'LCX_DisplayGames_numout: an empty spot to drop num on')) return false
      return liveDrag({ type: 'variables_get' }, { spot })
    },
    LCX_DisplayGames_join: () => drop('text', { type: 'text_join' }, { type: 'codex_show', input: 'THING' }),
    LCX_DisplayGames_str: () => move({ type: 'variables_get', loose: true }, { type: 'text_join', input: 'ADD0' }),
    LCX_DisplayGames_worldtext: () => typeField({ type: 'codex_show', nth: 1 }, 'World'),
    LCX_DisplayGames_printtext: () => typeField({ type: 'codex_print', nth: 1 }, 'World'),
    LCX_DisplayGames_false: () => choose({ type: 'variables_set' }, 'false'),
    LCX_DisplayGames_ispressed: () => drop('sensors', 'buttons.is_pressed(...)', { type: 'variables_set', input: 'VALUE' }),
    LCX_DisplayGames_trashfalse: () => move({ type: 'logic_boolean' }, { trash: true }),
    LCX_DisplayGames_holdtext: () => typeField({ type: 'codex_show' }, 'Hold A'),
    LCX_DisplayGames_holdone: () => typeField({ type: 'ocb_wait' }, 1),
    LCX_DisplayGames_round2: () => round(1, 'BTN_U'),
    LCX_DisplayGames_round3: () => round(2, 'BTN_B'),
    LCX_DisplayGames_round4: () => round(3, 'BTN_D'),
    LCX_MicroMusician_musicpick: () => choose({ type: 'codex_pic' }, 'music'),
    LCX_MicroMusician_africa: () => typeField({ type: 'codex_mp3' }, 'sounds/africa'),
    LCX_MicroMusician_comment: () => comment({ type: 'codex_show' }, 'Show the music picture.'),
    LCX_MicroMusician_comment2: () => comment({ type: 'codex_mp3' }, 'Play a song from the collection.'),
    LCX_Heartbeat_one: () => typeField({ type: 'ocb_wait' }, 1),
    LCX_Heartbeat_smallpick: () => choose({ type: 'codex_pic', nth: 1 }, 'small heart'),
    LCX_Heartbeat_wait2: async () => duplicate({ type: 'ocb_wait' }, { after: await bottom() }),
    LCX_Heartbeat_copy: async () => {
      const types = [['codex_show', 0], ['ocb_wait', 0], ['codex_show', 1], ['ocb_wait', 1]]
      for (const [type, nth] of types) {
        const last = await page.evaluate(() => {
          const start = window.openCodeBot.learn.journey.places.workspace.getTopBlocks(false).find((b) => b.type === 'ocb_on_start')
          let b = start?.getInput('DO').connection.targetBlock()
          while (b?.getNextBlock()) b = b.getNextBlock()
          return b?.id ?? null
        })
        if (!(await duplicate({ type, nth }, { after: { id: last } }))) return false
      }
      return true
    },
    LCX_Heartbeat_speed: async () => (await typeField({ type: 'ocb_wait', nth: 0 }, 0.5)) && typeField({ type: 'ocb_wait', nth: 1 }, 0.5),
    LCX_Heartbeat_waspressed: () => drop('sensors', 'buttons.was_pressed(...)', { type: 'controls_if', input: 'IF0' }),
    LCX_Heartbeat_break: () => drop('loops', 'break', { type: 'controls_if', input: 'DO0' }),
    LCX_Heartbeat_point2: () => typeField({ type: 'math_change' }, 0.2),
    LCX_Heartbeat_trashbreak: () => move({ type: 'controls_flow_statements' }, { trash: true }),
    LCX_Heartbeat_faster: () => duplicate({ type: 'controls_if' }, { after: { type: 'controls_if' } }),
    LCX_Heartbeat_btnb: () => choose({ type: 'codex_button_was_pressed', nth: 1 }, 'B'),
    LCX_Heartbeat_minus: () => typeField({ type: 'math_change', nth: 1 }, -0.2),
  }
  const PYTHON = {
    LCX_Welcome_name: () => retype('Hi there!', 'display.show("Hi, I\'m Sam!")'),
    LCX_WelcomeToCodeX_type: () => retype('TODO', 'display.show(pics.HEART)'),
    LCX_WelcomeToCodeX_music: () => retype('display.show', 'display.show(pics.MUSIC)'),
    LCX_LightShow_red: () => retype('pixels.set', 'pixels.set(0, RED, brightness=40)'),
    LCX_LightShow_todo: () => deleteLine('TODO'),
    LCX_LightShow_green: () => retype('PINK', 'pixels.set(0, GREEN, brightness=40)'),
    LCX_LightShow_typeblue: () => typeUnder('GREEN', ['pixels.set(0, BLUE)']),
    LCX_LightShow_typewhite: () => typeUnder('BLUE', ['pixels.set(0, WHITE)']),
    LCX_LightShow_one: () => retype('time.sleep', 'time.sleep(1)'),
    LCX_LightShow_waits: async () => (await typeUnder('GREEN', ['time.sleep(1)'])) && typeUnder('BLUE', ['time.sleep(1)']),
    LCX_LightShow_typevar: () => typeUnder('import time', ['delay = 1']),
    LCX_LightShow_usevar: async () => {
      for (let n = 0; n < 3; n++) await retype('time.sleep(1)', 'time.sleep(delay)')
      return true
    },
    LCX_LightShow_fast: () => retype('delay = 1', 'delay = 0.3'),
    LCX_LightShow_typeyellow: () => typeUnder(null, ['color = YELLOW']),
    LCX_LightShow_typefour: () => typeUnder(null, ['pixels.set(0, color)', 'pixels.set(1, color)', 'pixels.set(2, color)', 'pixels.set(3, color)']),
    LCX_LightShow_waitagain: () => typeUnder(null, ['time.sleep(delay)']),
    LCX_LightShow_speed: () => retype('delay = 1', 'delay = 0.5'),
    LCX_DisplayGames_plane: () => retype('display.show', 'display.show(pics.PLANE)'),
    LCX_DisplayGames_typeahoy: () => retype('display.show', 'display.show("Ahoy")'),
    LCX_DisplayGames_typestr: () => retype('display.show', 'display.show(str(num))'),
    LCX_DisplayGames_typeworld: () => typeUnder('Hello', ['display.show("World")']),
    LCX_DisplayGames_typeprint: () => typeUnder('Hello', ['display.print("World")']),
    LCX_DisplayGames_false: () => retype('pressed = True', 'pressed = False'),
    LCX_DisplayGames_ispressed: () => retype('pressed = False', 'pressed = buttons.is_pressed(BTN_A)'),
    LCX_DisplayGames_typehold: () => typeAbove('pressed =', 'display.show("Hold A")'),
    LCX_DisplayGames_typeimport: () => typeUnder('from codex import', ['import time']),
    LCX_DisplayGames_typewait: () => typeUnder('Hold A', ['time.sleep(1)']),
    LCX_DisplayGames_round2: () => typeUnder(null, ['display.show("Hold U")', 'time.sleep(1)', 'pressed = buttons.is_pressed(BTN_U)', 'if pressed:', '    pixels.set(1, GREEN)', 'else:', '    pixels.set(1, RED)']),
    LCX_DisplayGames_round3: () => typeUnder(null, ['display.show("Hold B")', 'time.sleep(1)', 'pressed = buttons.is_pressed(BTN_B)', 'if pressed:', '    pixels.set(2, GREEN)', 'else:', '    pixels.set(2, RED)']),
    LCX_DisplayGames_round4: () => typeUnder(null, ['display.show("Hold D")', 'time.sleep(1)', 'pressed = buttons.is_pressed(BTN_D)', 'if pressed:', '    pixels.set(3, GREEN)', 'else:', '    pixels.set(3, RED)']),
    LCX_MicroMusician_todo: () => deleteLine('TODO'),
    LCX_MicroMusician_typemusic: () => typeAbove('audio.mp3', 'display.show(pics.MUSIC)'),
    LCX_MicroMusician_africa: () => retype('audio.mp3', 'audio.mp3("sounds/africa")'),
    LCX_MicroMusician_blank: () => typeUnder('display.show', ['']),
    LCX_MicroMusician_comment: () => typeAbove('display.show', '# Show the music picture.'),
    LCX_MicroMusician_comment2: () => typeAbove('audio.mp3', '# Play a song from the collection.'),
    LCX_Heartbeat_typewait1: () => typeUnder('display.show', ['time.sleep(1)']),
    LCX_Heartbeat_typesmall: () => typeUnder('time.sleep', ['display.show(pics.HEART_SMALL)']),
    LCX_Heartbeat_wait2: () => typeUnder('HEART_SMALL', ['time.sleep(1)']),
    LCX_Heartbeat_copy: () => typeUnder(null, ['display.show(pics.HEART)', 'time.sleep(1)', 'display.show(pics.HEART_SMALL)', 'time.sleep(1)']),
    LCX_Heartbeat_speed: async () => (await retype('time.sleep(1)', 'time.sleep(0.5)')) && retype('time.sleep(1)', 'time.sleep(0.5)'),
    LCX_Heartbeat_typebreak: () => typeUnder(null, ['    if buttons.was_pressed(BTN_A):', '        break']),
    LCX_Heartbeat_typeslower: () => retype('break', 'delay = delay + 0.2'),
    LCX_Heartbeat_typefaster: () => typeUnder(null, ['    if buttons.was_pressed(BTN_B):', '        delay = delay - 0.2']),
  }

  /** Do the step on show as a student would. */
  async function act(w) {
    const s = w.step
    const id = s.id
    const d = s.do || {}
    const kinds = JSON.stringify(d)
    const state = () => page.evaluate(() => window.openCodeBot.device.state)
    const pressPart = async (re, times = 1, gap = 900) => {
      // A and B by their keys, as the bubbles offer, from any camera angle; the canvas takes them once focused.
      const key = { '^BTN_A$': 'a', '^BTN_B$': 'b' }[re]
      for (let i = 0; i < times; i++) {
        if (key) {
          await page.evaluate(() => document.querySelector('#panel-sim canvas.sim-canvas')?.focus())
          await page.keyboard.press(key)
        } else {
          const box = await page.evaluate((re) => window.openCodeBot.device.sim.view?.partBox?.(new RegExp(re)) ?? null, re)
          if (box) await tapAt(middle(box))
        }
        await pause(gap)
      }
    }
    if (d.event === 'stepped' || s.point === 'step') {
      // Step, at rest or paused; for a step that wants the program run, on to its end.
      await page.waitForSelector('#btn-step:not([hidden])', { timeout: 20000 })
      await tap('#btn-step')
      if (kinds.includes('runs')) {
        // From rest, that press starts the program (Step at rest): wait for it to be running.
        await page.waitForFunction(() => window.openCodeBot.device.state === 'running', null, { timeout: 20000 }).catch(() => null)
        // A loaded machine can take seconds a line (a screen to draw): a press a second, up to a minute.
        for (let i = 0; i < 60 && (await state()) === 'running'; i++) {
          await pause(1000)
          // A step that has the student press A while paused (out of a loop with break).
          if (i === 3 && /press \*\*A\*\*/.test(s.say || '')) await pressPart('^BTN_A$', 1)
          // Ended by now, a press would start the program over (Step at rest).
          if ((await state()) === 'running' && (await page.isVisible('#btn-step'))) await tap('#btn-step')
        }
      }
      return true
    }
    if (d.prints) {
      await page.waitForSelector('#btn-run:not([hidden]):not([disabled])', { timeout: 20000 })
      await tap('#btn-run')
      // An error the student makes by pressing B until the delay goes below zero.
      if (d.prints === 'ValueError') await pressPart('^BTN_B$', 20, 700)
      return true
    }
    if (s.point === 'stop') {
      await page.waitForSelector('#btn-stop:not([hidden])', { timeout: 20000 })
      return tap('#btn-stop')
    }
    if (d.runs || d.all?.some((c) => c.runs)) {
      await page.waitForSelector('#btn-run:not([hidden]):not([disabled])', { timeout: 20000 })
      await tap('#btn-run')
      // A program that runs on: its buttons pressed while it runs, then stopped.
      // (Or one the step says to stop, such as a long song.)
      if (/while True/.test(await program()) || /press \*\*Stop\*\*|\*\*Stop\*\* it/i.test(s.say || '')) {
        await pause(((d.seconds || d.all?.find((c) => c.runs)?.seconds || 0) + 1.5) * 1000)
        const fx = (s.fx || []).join(' ')
        if (/BTN_A/.test(fx) || /press \*\*A\*\*/.test(s.say || '')) await pressPart('^BTN_A$', 2)
        if (/BTN_\[AB\]/.test(fx) || /press \*\*B\*\*/.test(s.say || '')) await pressPart('^BTN_B$', 2)
        if ((await state()) === 'running') await tap('#btn-stop')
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
      await page.locator(input).pressSequentially('heart', { delay: 25 })
      await page.keyboard.press('Enter')
      return true
    }
    if (d.pick) {
      // Click the part where it is on screen; one on CodeX's back needs the view swung round first.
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
    // Code: in blocks by the palette, the block's own fields and menus and the trash; in Python at the keyboard.
    if (mode === 'blocks') {
      if (BLOCKS[id]) return BLOCKS[id]()
      if (s.point?.startsWith('palette-item:') && s.to) {
        let p = await plan()
        if (!p) {
          await page.evaluate(() => { const j = window.openCodeBot.learn.journey; j.places.openPalette(j.steps[j.index].palette) })
          await pause(500)
          p = await plan()
        }
        if (!check(!!p, `${id}: the block to drag is in the palette, with somewhere to go`)) return false
        const [kind, arg] = s.to.split(/:(.*)/s)
        const to = kind === 'start' ? { start: true } : kind === 'after' ? { after: arg } : kind === 'field' ? { field: s.to } : kind === 'block' ? { inside: arg } : { place: s.to }
        if (to.place) {
          await drag(p.grip, p.hand)
          return true
        }
        // As a student tries again when a block lands short of its place: once more from the palette, or the
        // block left loose moved on from where it lies.
        const tops = () => page.evaluate(() => window.openCodeBot.workspace.workspace.getTopBlocks(false).map((b) => b.id))
        for (let attempt = 0; attempt < 3; attempt++) {
          const before = await tops()
          const done = await liveDrag({ palette: s.palette, item: s.point.slice('palette-item:'.length) }, to)
          if (await met(id, 2500)) return true
          const loose = (await tops()).find((t) => !before.includes(t))
          if (loose) {
            await liveDrag({ id: loose }, to)
            if (await met(id, 2500)) return true
          }
          console.log(`    ${id}: try ${attempt + 1} did not meet the step (${done ? 'let go' : 'gave up'}${loose ? ', left loose' : ''})`)
        }
        return false
      }
      if (/_(done|todo)$/.test(id)) return move('block:pass', { trash: true })
    } else if (PYTHON[id]) return PYTHON[id]()
    else if (s.point?.startsWith('palette-item:') && s.palette) {
      // A card: the line the step says to click first (the TODO line for the program's top, else the line `to`
      // names, at its end), then the category, then the card; it goes in on a new line under the cursor.
      const [kind, arg] = (s.to || '').split(/:(.*)/s)
      const box = kind === 'after' ? await page.evaluate((a) => window.openCodeBot.learn.journey.places.resolve(`block:${a}`)?.box ?? null, arg) : await lineOf('TODO').catch(() => null)
      if (!check(!!box, `${id}: the line to click is in the editor`)) return false
      await tapAt({ x: box.x + Math.min(24, box.w / 2), y: box.y + box.h / 2 })
      await page.keyboard.press('End')
      const cat = await page.evaluate((c) => window.openCodeBot.learn.journey.places.resolve(`palette:${c}`)?.box ?? null, s.palette)
      if (!check(!!cat, `${id}: its category is in the Python palette`)) return false
      await tapAt(middle(cat))
      await pause(500)
      const card = await page.evaluate((p) => window.openCodeBot.learn.journey.places.resolve(p)?.box ?? null, s.point)
      if (!check(!!card, `${id}: its card is in the open category`)) return false
      await tapAt(middle(card))
      return true
    }
    check(false, `${id}: the test has no way to do it (${kinds})`)
    return false
  }

  // ------------------------------------------------- open the pack from Learn
  // CodeX, picked in the device menu as a student does.
  await tap('#device-chip')
  await (touch ? page.locator('#device-menu button', { hasText: 'CodeX' }).first().tap() : page.locator('#device-menu button', { hasText: 'CodeX' }).first().click())
  await page.waitForFunction(() => window.openCodeBot.workspace.targetId === 'codex')
  await tap('#btn-learn')
  await page.waitForSelector('#learn-drawer[data-open="true"] .ex-boards')
  await tap('#learn-drawer [data-ex-device="codex"]')
  const card = '#learn-drawer [data-builtin="LCX"]'
  await page.waitForSelector(card, { timeout: 10000 })
  check((await page.locator(card).innerText()).includes('Coding with CodeX'), 'Learn lists Coding with CodeX')
  await page.locator(card).scrollIntoViewIfNeeded()
  await tap(card)
  await page.waitForSelector('#modal[open] button[value="choice:sim"]', { timeout: 15000 })
  await tap('#modal[open] button[value="choice:sim"]')
  await page.waitForFunction(() => window.openCodeBot.device.simulating && window.openCodeBot.workspace.targetId === 'codex', null, { timeout: 30000 })
  check(true, 'CodeX comes up in the simulator')
  // The mode the student plays in: they switch before they begin.
  if (mode === 'python') {
    await tap('#btn-view')
    await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text')
  }

  // A later part: its first mission begun as the missions before it would leave it (they unlock it).
  if (MISSIONS[0] !== ALL[0]) {
    await page.waitForSelector('.journey-centre:not([hidden]) [data-journey="begin"]', { timeout: 30000 })
    await page.evaluate((i) => window.openCodeBot.learn._beginMission(i), ALL.indexOf(MISSIONS[0]))
    await pause(1500)
  }

  /** A mission's finish pressed: by tap where a student can reach it, else by script so the run goes on. */
  const finish = async (reach) => {
    if (reach) await tap('.journey-centre [data-journey="finish"]')
    else await page.evaluate(() => document.querySelector('.journey-centre [data-journey="finish"]')?.click())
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
      // Headed by the objective it serves, as the mission bar numbers it: never "Step 12 of 19".
      const head = await page.evaluate(() => document.querySelector('.journey-bubble:not(.good) .journey-n')?.textContent ?? null)
      const chapter = await page.evaluate(() => { const j = window.openCodeBot.learn.journey; return { n: j.steps[j.index].chapter + 1, title: j.item.chapters[j.steps[j.index].chapter].title } })
      if (head !== null) check(head === `Objective ${chapter.n}: ${chapter.title}`, `${label}: headed by its objective (${head})`)
      const s = w.step
      if (s.ask) {
        for (const [i, a] of s.answers.entries()) {
          if (!a.correct) continue
          // Solved at its first right answer, the rest are disabled.
          if (await page.$('.journey-answers button[disabled]')) break
          await tap(`.journey-answers [data-value="${i}"]`)
          await pause(300)
        }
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
    // Its button on screen, where a student can reach it (a tall picture can push it below).
    const reach = await page.evaluate(() => {
      const r = document.querySelector('.journey-centre [data-journey="finish"]')?.getBoundingClientRect()
      return !!r && r.top >= 0 && r.bottom <= window.innerHeight
    })
    check(reach, `${missionId}: its finish card's button is on screen`)
    // The last mission played: the toolbox is seen with its finish card up, before the next card (the next
    // mission's opening, or the pack's closing card) covers the rail.
    if (missionId !== MISSIONS.at(-1)) await finish(reach)
  }

  // ------------------------------------------------------------- the toolbox
  if (CHIPS) {
  const toolbox = await page.evaluate(() => [...window.openCodeBot.learn.tutorial.collected])
  check(['toolbox', 'codex-display'].every((id) => toolbox.includes(id)), `the tools whose chips were clicked are collected (${toolbox.join(', ')})`)
  check((await page.innerText('#learn-rail .rail-toolbox-count')).trim() === String(toolbox.length), 'the rail counts them')
  await tap('#learn-rail .rail-toolbox')
  await page.waitForSelector('#toolbox-pane:not([hidden]) .toolbox-item')
  await snap('toolbox-list')
  const items = await page.$$eval('#toolbox-pane .toolbox-item-name', (els) => els.map((e) => e.textContent))
  check(items.length === toolbox.length && items.includes('Toolbox'), `the toolbox lists them (${items.join(', ')})`)
  // A tool with an example: blocks in blocks (the Python folded under them), Python in Python.
  await page.evaluate(() => window.openCodeBot.learn.toolbox.open('codex-display'))
  await page.waitForSelector('#toolbox-pane .toolbox-title')
  await pause(500)
  await snap('toolbox-display')
  if (mode === 'blocks') {
    check((await page.$$('#toolbox-pane .toolbox-blocks .blocklySvg')).length >= 1, 'in blocks, the Display tool shows its examples as blocks')
    check(await page.isHidden('#toolbox-pane .toolbox-python pre'), 'with their Python folded under them')
  } else {
    check((await page.$$('#toolbox-pane .toolbox-blocks')).length === 0 && (await page.isVisible('#toolbox-pane .toolbox-md pre')), 'in Python, the Display tool shows its examples as Python')
    check(!/\bblocks?\b/i.test(await page.innerText('#toolbox-pane .toolbox-md')), 'and says nothing of blocks')
  }
  // ✕, unless the last mission's finish card sits over it (on a phone): then 🧰 on the mission bar, as a student would.
  const covered = await page.evaluate(() => {
    const x = document.querySelector('#toolbox-pane .toolbox-close'), r = x?.getBoundingClientRect()
    return !r || !x.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
  })
  await tap(covered ? '#learn-rail .rail-toolbox' : '#toolbox-pane .toolbox-close')
  await pause(300)
  check(await page.isHidden('#toolbox-pane'), `${covered ? '🧰' : '✕'} closes the toolbox`)
  }

  // ------------------------------------------------------------- the end of the pack
  if (ENDS) {
  await finish(await page.evaluate(() => {
    const r = document.querySelector('.journey-centre [data-journey="finish"]')?.getBoundingClientRect()
    return !!r && r.top >= 0 && r.bottom <= window.innerHeight
  }))
  const closing = await page.waitForSelector('#modal[open]', { timeout: 10000 }).catch(() => null)
  check(!!closing && /You finished/.test(await closing.innerText()), 'the last mission ends on the pack\'s closing card')
  await snap('pack-done')
  if (closing) await tap('#modal[open] button[value="choice:exit"]')
  }
  await context.close()
}
await browser.close()
server?.kill()

if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n  ${problems.join('\n  ')}`)
  process.exit(1)
}
console.log(`\nCoding with CodeX, ${MISSIONS.length} missions played end to end.`)
