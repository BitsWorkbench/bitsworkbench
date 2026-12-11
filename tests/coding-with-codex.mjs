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
 * board while it runs), and errors made on purpose. Where a step changes a
 * value in a block or a line of typed Python, the program after it is put in
 * from tests/fixtures/coding-with-codex-programs.json: the blocks dragged, the
 * buttons pressed and the parts clicked are still done for real.
 *
 * The six missions are two parts, for CI's time limit: this file plays
 * missions 1 to 3, and tests/coding-with-codex-later.mjs missions 4 to 6,
 * from mission 4's opening card. OCB_MISSIONS=all plays all six, or a list of
 * ids plays those, from the first named.
 *
 * OCB_SHOTS=<dir> keeps a picture of every step. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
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
/** The program after each step that changes a value or a typed line, by step id. */
const PROGRAMS = JSON.parse(readFileSync(new URL('./fixtures/coding-with-codex-programs.json', import.meta.url), 'utf8'))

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
    if (kind === 'after') target = places.programBlock(arg)?.nextConnection
    else if (kind === 'field') target = places.resolve(s.to)?.field?.getSourceBlock()?.outputConnection?.targetConnection
    else if (kind === 'start') target = places.resolve('start')?.block?.getInput('DO').connection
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
      if (PROGRAMS[id]) await load(PROGRAMS[id])
      // A step that also wants an edit (a comment of the student's own) gets one first.
      else if (d.all?.some((c) => c.event === 'edited')) await load((await program()) + '\n# A note.\n')
      // An edit counts once the program has settled, as when a student types and then reaches for Run.
      if (d.all?.some((c) => c.event === 'edited')) await pause(2500)
      await page.waitForSelector('#btn-run:not([hidden]):not([disabled])', { timeout: 20000 })
      await tap('#btn-run')
      // A program that runs on: its buttons pressed while it runs, then stopped.
      // (Or one the step says to stop, such as a long song.)
      if (/while True/.test(await program()) || /press \*\*Stop\*\*/i.test(s.say || '')) {
        await pause(((d.seconds || d.all?.find((c) => c.runs)?.seconds || 0) + 1.5) * 1000)
        const fx = (s.fx || []).join(' ')
        if (/BTN_A/.test(fx)) await pressPart('^BTN_A$', 2)
        if (/BTN_\[AB\]/.test(fx)) await pressPart('^BTN_B$', 2)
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
        // A value in the dropped block (a color, a number) is then set as the step asks.
        if (PROGRAMS[id] && !(await met(id, 2500))) await load(PROGRAMS[id])
        return true
      }
      if (id === 'LCX_Heartbeat_waspressed') {
        // Built by hand, not loaded from Python: a block that only a drop shows wrong (break in forever) shows here.
        const into = (palette, item, input) => page.evaluate(({ palette, item, input }) => {
          const places = window.openCodeBot.learn.journey.places
          const ws = places.workspace
          // The block as the app shows it (scrolled into sight on a phone), and only where a touch reaches it.
          const gripOf = (b) => ({ x: b.x + Math.min(12, b.w / 4), y: b.y + Math.min(14, b.h / 2) })
          const reach = (b) => !!document.elementFromPoint(gripOf(b).x, gripOf(b).y)?.closest('.blocklyFlyout')
          // A block below the palette's fold is scrolled up first, as a finger would (the app's own reveal).
          if (!places.resolve(`palette-item:${item}`)) places.reveal(`palette-item:${item}`)
          let from = places.resolve(`palette-item:${item}`)
          // Workaround until the editor gap 45a2c1a9 is fixed: on a phone a block in sight can sit under the
          // step's bubble, so the palette is scrolled, as a finger would, to put it in a band a touch reaches.
          const fold = [...document.querySelectorAll('.blocklyFlyout')].map((f) => f.getBoundingClientRect()).find((r) => r.width > 0 && r.height > 0)
          const fw = ws.getFlyout?.()?.getWorkspace?.()
          if (from?.box && fold && fw && !reach(from.box)) {
            const x = fold.left + Math.min(20, fold.width / 4)
            const bands = []
            for (let y = fold.top + 2; y < fold.bottom; y += 4) {
              if (!document.elementFromPoint(x, y)?.closest('.blocklyFlyout')) continue
              const last = bands.at(-1)
              if (last && y - last.to <= 4) last.to = y; else bands.push({ from: y, to: y })
            }
            for (const band of bands.filter((b) => b.to - b.from >= 16)) {
              fw.scrollbar?.set(0, fw.getMetrics().viewTop + gripOf(from.box).y - (band.from + band.to) / 2)
              from = places.resolve(`palette-item:${item}`)
              if (from?.box && reach(from.box)) break
            }
          }
          const at = from?.box && gripOf(from.box)
          if (at && !document.elementFromPoint(at.x, at.y)?.closest('.blocklyFlyout')) {
            window.__aimMiss = { block: from.box, grip: at, bubble: document.querySelector('.journey-bubble')?.getBoundingClientRect() }
            return null
          }
          const iff = ws.getAllBlocks(false).find((b) => b.type === 'controls_if')
          const target = iff?.getInput(input)?.connection
          if (!from?.block || !target) return null
          const screen = (w, c) => {
            const div = w.getInjectionDiv().getBoundingClientRect()
            const o = w.getOriginOffsetInPixels()
            return { x: div.left + o.x + c.x * w.scale, y: div.top + o.y + c.y * w.scale }
          }
          const fb = from.block
          const grip = { x: from.box.x + Math.min(12, from.box.w / 4), y: from.box.y + Math.min(14, from.box.h / 2) }
          const own = screen(fb.workspace, fb.outputConnection || fb.previousConnection)
          // The drop in sight and clear of the category list, where a block let go is thrown away.
          // The open palette closes as the block leaves it, so it may sit over the drop.
          const div = ws.getInjectionDiv().getBoundingClientRect()
          const left = div.left + (ws.getToolbox?.()?.getWidth?.() ?? 0) + 40
          let drop = screen(ws, target)
          const dx = drop.x < left ? left - drop.x : drop.x > div.right - 40 ? div.right - 40 - drop.x : 0
          if (dx) { ws.scroll(ws.scrollX + dx, ws.scrollY); drop = screen(ws, target) }
          return { grip, hand: { x: drop.x + grip.x - own.x, y: drop.y + grip.y - own.y } }
        }, { palette, item, input })
        let folded = false
        for (const [palette, item, input] of [['sensors', 'buttons.was_pressed(...)', 'IF0'], ['loops', 'break', 'DO0']]) {
          // The category opened, then given time to lay out (and the program to settle) before aiming.
          await page.evaluate((palette) => window.openCodeBot.learn.journey.places.openPalette(palette), palette)
          await pause(1200)
          let p = null
          for (let i = 0; i < 3 && !p; i++) p = (await into(palette, item, input)) ?? (await pause(1000), null)
          if (!p && touch && !folded) {
            // Where no scroll clears it (the block near the palette's top, the bubble over all of that),
            // the student folds the bubble with its − and tries again (45a2c1a9).
            await tap('.journey-bubble:not([hidden]) [data-journey="fold"]')
            folded = true
            await page.evaluate((palette) => window.openCodeBot.learn.journey.places.openPalette(palette), palette)
            await pause(1200)
            for (let i = 0; i < 3 && !p; i++) p = (await into(palette, item, input)) ?? (await pause(1000), null)
          }
          if (!check(!!p, `${id}: ${item} is in the palette, with the if to go in`)) {
            console.log(`    aim: ${JSON.stringify(await page.evaluate(() => window.__aimMiss ?? null))}`)
            await snap(`${id}-${input}-unaimed`)
            return false
          }
          await drag(p.grip, p.hand)
          await pause(600)
          // Joined only if the new block is there: the if already holds false, which the drop replaces.
          const got = await page.evaluate((input) => {
            const ws = window.openCodeBot.workspace.workspace
            const t = ws.getAllBlocks(false).find((b) => b.type === 'controls_if')?.getInput(input)?.connection?.targetBlock()
            return { type: t?.type ?? null, top: ws.getTopBlocks(false).map((b) => b.type) }
          }, input)
          if (!check(got.type && got.type !== 'logic_boolean', `${id}: ${item} dropped into the if`)) {
            console.log(`    in the if: ${got.type}; loose blocks: ${got.top.join(', ')}`)
            await snap(`${id}-${input}-missed`)
          }
        }
        // The bubble brought back by its chip, as it was.
        if (folded && (await page.locator('.journey-bubble.folded .journey-chip').count())) await tap('.journey-bubble.folded .journey-chip')
        return true
      }
      if (id === 'LCX_Welcome_name') {
        const f = await page.evaluate(() => { const j = window.openCodeBot.learn.journey; return j.places.resolve('field:display.show(...)')?.box })
        await tapAt(middle(f))
        // On a phone the app's own prompt; on a computer Blockly's editor in place.
        const input = touch ? 'dialog.value-prompt input' : '.blocklyHtmlInput'
        await page.waitForSelector(input)
        await page.keyboard.press('Control+A')
        await page.keyboard.type("Hi, I'm Sam!", { delay: 25 })
        await page.keyboard.press('Enter')
        // Away from the field, as a student clicks elsewhere.
        return true
      }
      if (id === 'LCX_WelcomeToCodeX_music') {
        // The picture's menu: its arrow in the picture block, then music.
        const p = await page.evaluate(() => {
          const ws = window.openCodeBot.workspace.workspace
          const pic = ws.getAllBlocks(false).find((b) => b.type === 'codex_pic')
          const r = pic.getField('PIC').getSvgRoot().getBoundingClientRect()
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
        })
        await tapAt(p)
        const item = page.locator('.blocklyDropDownDiv .blocklyMenuItem', { hasText: /^music$/i }).first()
        await item.waitFor({ timeout: 5000 })
        await item.scrollIntoViewIfNeeded()
        await (touch ? item.tap() : item.click())
        return true
      }
      if (/_(done|todo)$/.test(id)) {
        // The to do block, dragged by its edge onto the trash.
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
    } else {
      if (id === 'LCX_Welcome_name') return retype('Hi there!', 'display.show("Hi, I\'m Sam!")')
      if (id === 'LCX_WelcomeToCodeX_type') return retype('TODO', 'display.show(pics.HEART)')
      if (id === 'LCX_WelcomeToCodeX_music') return retype('display.show', 'display.show(pics.MUSIC)')
    }
    if (PROGRAMS[id] || d.event === 'edited') return load(PROGRAMS[id] || (await program()) + '\n# A note.\n')
    check(false, `${id}: the test has no way to do it (${kinds})`)
    return false
  }

  /** The program put in: typed into the editor in Python, made into blocks in blocks. */
  async function load(py) {
    return page.evaluate(async ({ py, typed }) => {
      const app = window.openCodeBot
      if (typed) {
        const view = app.pythonEditor.view
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: py } })
        return true
      }
      const r = app.blocksFromPython(py)
      if (r.ok) app.workspace.replaceBlocks(r.state)
      return r.ok
    }, { py, typed: mode === 'python' })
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
