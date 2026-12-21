/**
 * The welcome and the demo: the welcome shows on every visit (Welcome, then
 * Welcome back with Resume), always with Try a Demo!; the demo is a small
 * guided CodeBot mission in blocks, in the simulator without asking, in a file
 * of its own, played to its end, which offers the program in Python. At a
 * Chromebook's size and a phone's, in English and in Spanish: every word the
 * demo says is the language's own (src/i18n). Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'
import en from '../src/i18n/en.js'
import es from '../src/i18n/es.js'
import { BRAND } from '../src/brand.js'

const TABLES = { en, es }
const LANGS = (process.env.OCB_LANGS || 'en,es').split(',')
/** The words a key shows in a language, for one view ('blocks' or 'python'), as the bubble reads them (no ** or `). */
const words = (lang, key, mode = 'blocks') => {
  const keep = mode === 'blocks' ? 'Blocks' : 'Python'
  const drop = keep === 'Blocks' ? 'Python' : 'Blocks'
  return (TABLES[lang][key] ?? en[key])
    .replace(/\{app\}/g, BRAND.name)
    .replace(new RegExp(`--${drop}--[\\s\\S]*?--/${drop}--`, 'g'), '')
    .replace(new RegExp(`--/?${keep}--`, 'g'), '')
    .replace(/\*\*|`/g, '')
    .trim()
}
const plain = (s) => s.replace(/\s+/g, ' ').trim()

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

const SIZES = [
  ['Chromebook 1366x768', 1366, 768, false],
  ['Phone 390x844', 390, 844, true],
]

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
for (const lang of LANGS) for (const [size, width, height, touch] of SIZES) {
  const name = `${size}, ${lang}`
  console.log(name)
  const W = (key, mode) => words(lang, key, mode)
  // No service worker: a part missing from the server is missing (as for a page left on an old build).
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, serviceWorkers: 'block' })
  // The test's language for a new visitor; a language chosen on the page then stays chosen.
  await context.addInitScript((lang) => localStorage.getItem('opencodebot.lang.v1') || localStorage.setItem('opencodebot.lang.v1', lang), lang)
  const page = await context.newPage()
  const say = async () => plain(await page.locator('.journey-bubble .journey-say').innerText())
  page.on('pageerror', (e) => problems.push(`${name}: page error: ${e.message}`))
  const welcome = () => page.waitForSelector('#modal[open] button[value="choice:demo"]', { timeout: 10000 }).then(() => true, () => false)
  const title = () => page.locator('#modal[open] h2').innerText()
  const onScreen = (sel) => page.evaluate((sel) => {
    const r = document.querySelector(sel)?.getBoundingClientRect()
    return !!r && r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
  }, sel)

  // A first visit.
  await page.goto(BASE, { waitUntil: 'networkidle' })
  check(await welcome(), 'the first visit is welcomed, with Try a Demo!')
  if (lang === 'en') {
    check((await title()) === 'Welcome to BitsWorkbench!', 'Welcome to BitsWorkbench!')
    const body = await page.locator('#modal[open] .modal-body').innerText()
    check(/Blocks or Python/.test(body) && /simulated/.test(body) && /open source, from Firia Labs/.test(body) && /community/.test(body), 'it says Blocks or Python, real or simulated, open source from Firia Labs, open to the community')
    check((await page.locator('#modal[open] button[value="choice:go"]').innerText()) === "Let's go!", "and Let's go!")
  }
  check(await onScreen('#modal[open] button[value="choice:demo"]'), 'its buttons are on screen')
  // Its languages: a small menu in the lower left, the one in use on its button; open, each language
  // in its own words, the one in use checked, those on the way greyed out. Another reloads into it, welcomed afresh.
  const toggle = '#modal[open] .welcome-lang-toggle'
  check(await onScreen(toggle), 'the language menu is on screen')
  check((await page.locator(toggle).innerText()).includes(lang === 'es' ? 'Español' : 'English'), `its button says ${lang}`)
  const box = await page.locator(toggle).boundingBox()
  const go = await page.locator('#modal[open] button[value="choice:go"]').boundingBox()
  check(box.x + box.width < go.x && box.y + box.height > go.y, 'it sits in the lower left, across from the buttons')
  check(await page.locator('#modal[open] .welcome-lang-list').isHidden(), 'its list is closed until asked for')
  await page.click(toggle)
  const items = await page.$$eval('#modal[open] .welcome-lang-item', (bs) => bs.map((b) => ({ lang: b.lang, text: b.textContent, checked: b.getAttribute('aria-checked'), off: b.disabled })))
  const ready = items.filter((b) => !b.off)
  check(
    ready.length === 2 && ready.some((b) => b.lang === 'en' && b.text.startsWith('English')) && ready.some((b) => b.lang === 'es' && b.text.startsWith('Español')) && items.every((b) => (b.checked === 'true') === (b.lang === lang)),
    `it offers English and Español, ${lang} checked (${JSON.stringify(items)})`,
  )
  check(items.length > 2 && items.filter((b) => b.off).every((b) => b.lang !== 'en' && b.lang !== 'es'), 'and more languages, greyed out')
  await page.keyboard.press('Escape')
  check((await welcome()) && (await page.locator('#modal[open] .welcome-lang-list').isHidden()), 'Escape closes the list, not the welcome')
  const other = lang === 'en' ? 'es' : 'en'
  await page.evaluate(() => { window.before = true })
  await page.click(toggle)
  await Promise.all([page.waitForEvent('framenavigated'), page.click(`#modal[open] .welcome-lang-item[lang="${other}"]`)])
  await page.waitForLoadState('networkidle')
  check(await welcome(), 'choosing another language reloads into the welcome again')
  check(!(await page.evaluate(() => window.before)) && (await page.evaluate(() => document.documentElement.lang)) === other, `the page is now in ${other}`)
  check((await title()) === TABLES[other]['welcome.title'].replace('{app}', BRAND.name), 'welcomed as a first visit, in its words')
  await page.click(toggle)
  await Promise.all([page.waitForEvent('framenavigated'), page.click(`#modal[open] .welcome-lang-item[lang="${lang}"]`)])
  await page.waitForLoadState('networkidle')
  check(await welcome(), 'and back')
  await page.click('#modal[open] button[value="choice:go"]')

  // Every visit after.
  await page.reload({ waitUntil: 'networkidle' })
  check(await welcome(), 'it shows again on the next visit')
  if (lang === 'en') check((await title()) === 'Welcome back to BitsWorkbench' && (await page.locator('#modal[open] button[value="choice:go"]').innerText()) === 'Resume', 'as Welcome back, with Resume')

  // The demo, in one click: a page that reloads on its way there (onto a new build) goes straight in.
  // As after a deploy: the simulator's picture is gone from the server, so the page reloads onto the new build.
  let gone = true
  await page.route(/\/assets\/view-[^/]*\.js$/, (route) => (gone ? route.fulfill({ status: 404, body: '' }) : route.continue()))
  const reloaded = page.waitForEvent('framenavigated', { timeout: 20000 }).then(() => true, () => false)
  await page.click('#modal[open] button[value="choice:demo"]')
  const didReload = await reloaded
  gone = false
  await page.waitForLoadState('networkidle')
  check(didReload && !(await welcome()), 'Try a Demo! is one click, even when the page reloads onto a new build on the way')
  await page.unroute(/\/assets\/view-[^/]*\.js$/)
  // Straight into the first step: no opening card to click past.
  await page.waitForSelector('.journey-bubble:not([hidden])', { timeout: 30000 })
  check(await page.locator('.journey-centre').isHidden(), 'no opening card: the demo opens at its first step')
  check((await say()) === W('demoPack.look.say'), `the first step, in the language's words (${await say()})`)
  const s = await page.evaluate(() => ({ sim: window.openCodeBot.device.simulating, board: window.openCodeBot.device.targetId, learn: document.querySelector('#btn-learn .btn-text').textContent }))
  check(s.sim && s.board === 'codebot', `CodeBot comes up in the simulator, nothing asked (${s.board})`)
  check(s.learn === W('btn.exitTutorial'), 'in tutorial mode')
  check(await page.evaluate(() => window.openCodeBot.device.sim.cameraMode === 'chase' && window.openCodeBot.device.sim.cameraOpts.turn === 155 && window.openCodeBot.device.sim.cameraOpts.height === 0.2), 'the chase camera, a three-quarter view of CodeBot\'s front from a little above')
  check((await page.evaluate(() => window.openCodeBot.openFile.path)) === 'demo/demo.py', 'the demo works in demo/demo.py')
  // The bubble about the simulator: to its left, pointing right, clear of its buttons and the terminal (where there is room).
  const beside = () => page.evaluate(() => {
    const b = document.querySelector('.journey-bubble').getBoundingClientRect()
    const sim = document.querySelector('#panel-sim canvas.sim-canvas').getBoundingClientRect()
    return { side: document.querySelector('.journey-bubble').dataset.side, left: b.right <= sim.left + 1 }
  })
  if (!touch) {
    const at = await beside()
    check(at.side === 'left' && at.left, `the simulator's bubble is to its left, pointing in (${JSON.stringify(at)})`)
  }

  const met = () => page.waitForSelector('.journey-bubble.good', { timeout: 20000 }).then(() => true, () => false)
  const next = async () => {
    await page.click('.journey-bubble [data-journey="next"]')
    await page.waitForTimeout(400)
  }
  const run = async () => {
    await page.waitForSelector('#btn-run:not([hidden]):not([disabled])', { timeout: 15000 })
    await page.click('#btn-run')
  }
  const load = (py) => page.evaluate(async (py) => {
    const app = window.openCodeBot
    await app.loadConverter()
    app.workspace.replaceBlocks(app.blocksFromPython(py).state)
  }, py)
  const at = () => page.evaluate(() => window.openCodeBot.learn.journey.steps[window.openCodeBot.learn.journey.index]?.id)
  const pointed = () => page.evaluate(() => { const j = window.openCodeBot.learn.journey; return !!j._locate(j.steps[j.index]) })

  // 1: look around: met by turning the view 45 degrees, not by a nudge.
  check((await at()) === 'DEMO_look' && (await pointed()), 'step 1 points at the simulator')
  const drag = async (dx) => {
    const r = await page.locator('#panel-sim canvas.sim-canvas').boundingBox()
    const x = r.x + r.width * 0.3, y = r.y + r.height * 0.75
    await page.mouse.move(x, y)
    await page.mouse.down()
    for (let i = 1; i <= 10; i++) await page.mouse.move(x + (dx * i) / 10, y)
    await page.mouse.up()
  }
  const quickly = () => page.waitForSelector('.journey-bubble.good', { timeout: 1500 }).then(() => true, () => false)
  if (!touch) {
    await drag(15)
    check(!(await quickly()), 'a nudge of the view does not meet it')
    await drag(Math.round((await page.locator('#panel-sim canvas.sim-canvas').boundingBox()).width * 0.5))
    check(await met(), 'turning it 45 degrees does')
    const at = await beside()
    check(at.side === 'left' && at.left, `and its cheer stays to the left (${JSON.stringify(at)})`)
    await next()
  } else {
    await page.click('.journey-bubble [data-journey="skip"]')
    await page.waitForTimeout(400)
  }
  // 2: the blocks, to read
  check((await at()) === 'DEMO_program' && (await pointed()), 'step 2 points at the blocks')
  check((await say()) === W('demoPack.program.say'), `and says what they do, in the language's words (${await say()})`)
  await next()
  // 3: Run
  check((await at()) === 'DEMO_run' && (await pointed()), 'step 3 points at Run')
  check((await say()) === W('demoPack.run.say'), `and talks of Run, not the blocks (${await say()})`)
  // Examples opened from Learn beside demo.py (names no program can import): Run leaves them be, and says nothing of them.
  await page.evaluate(async () => {
    const store = window.openCodeBot.stores.browser
    for (const name of ['fly-a-square.py', 'lights-and-a-beep.py', 'spirit-level.py']) await store.write(`demo/${name}`, 'print("an example")\n')
    window.__toasts = []
    window.__written = []
    const sim = window.openCodeBot.device.sim
    const write = sim.writeFile.bind(sim)
    sim.writeFile = (name, text) => (window.__written.push(name), write(name, text))
    new MutationObserver(() => document.querySelectorAll('#toast-stack .toast').forEach((t) => window.__toasts.push(t.innerText))).observe(document.body, { childList: true, subtree: true })
  })
  await run()
  check(await met(), 'running meets it')
  const said = await page.evaluate(() => window.__toasts.filter((t) => /not copied/i.test(t)))
  check(said.length === 0, `with examples beside it, Run says nothing of copying them (${said.join(' / ')})`)
  const written = await page.evaluate(() => window.__written)
  check(!written.some((n) => /-/.test(n)), `nor copies them (${written.join(', ') || 'nothing'})`)
  // The goals HUD over the simulator, and the rail: the pack, the mission, the objectives.
  const hud = await page.evaluate(() => {
    const h = document.querySelector('#panel-sim .goals-hud:not([hidden])')
    return h && { text: h.textContent, done: h.querySelectorAll('.goals-hud-box[data-done="true"]').length, boxes: h.querySelectorAll('.goals-hud-box').length }
  })
  // (A phone's view, under the coach, is too short for it.)
  if (!touch) check(!!hud && plain(hud.text).includes(`${W('hud.objective').replace('{n}', '1')} ${W('demoPack.drive')}`) && hud.boxes === 5 && hud.done === 3, `the goals HUD shows the objective and its goals, three met (${JSON.stringify(hud)})`)
  const rail = await page.evaluate(() => [...document.querySelectorAll('#learn-rail [data-rail="missions"], #learn-rail [data-rail-chapter]')].map((b) => `${b.querySelector('img') ? 'img ' : ''}${b.title}|${b.textContent.trim()}|${b.dataset.locked ?? ''}`))
  check(rail.length === 4 && rail[0] === `img ${W('demoPack.title')}||` && rail[1] === `img ${W('demoPack.mission')}||`, `the rail: the pack's picture and name, the mission's picture and name, no mission number (${rail.join(' / ')})`)
  check(rail[2] === `${W('demoPack.drive')}|1|false` && rail[3] === `${W('demoPack.lights')}|2🔒|true`, `then every objective's number, its name, the locked one with a lock (${rail.slice(2).join(' / ')})`)
  await next()
  // 3: full power
  check((await at()) === 'DEMO_power' && (await pointed()), 'step 3 points at the power in the drive block')
  const start = await page.evaluate(() => window.openCodeBot._currentPython())
  await load(start.replace('motors.run(LEFT, 50)', 'motors.run(LEFT, 100)').replace('motors.run(RIGHT, 50)', 'motors.run(RIGHT, 100)'))
  check(await met(), 'full power meets it')
  await next()
  await run()
  check(await met(), 'running again meets step 4')
  await page.waitForSelector('#btn-run:not([hidden])', { timeout: 15000 })
  await next()
  // 5: Lights
  check((await at()) === 'DEMO_palette' && (await pointed()), 'step 5 points at the Lights category')
  await page.evaluate(() => window.openCodeBot.learn.journey.places.openPalette('lights'))
  await page.waitForTimeout(600)
  check((await at()) === 'DEMO_leds' && (await pointed()), 'opening it goes straight on, no Done to press: step 6 points at the LED block in the palette')
  const lit = await page.evaluate(() => [...document.querySelectorAll('#learn-rail [data-rail-chapter]')].map((b) => `${b.textContent.trim()}|${b.dataset.done}|${b.dataset.locked}`))
  check(lit[0] === '1✓|true|false' && lit[1] === '2|false|false', `the rail: the first objective done, with a check; the second open (${lit.join(' / ')})`)
  // Dropped loose, beside the program: not snapped in.
  const loose = await page.evaluate(() => {
    const ws = window.openCodeBot.workspace.workspace
    const b = ws.newBlock('codebot_leds_all')
    b.initSvg()
    b.render()
    b.moveBy(40, 400)
    return b.id
  })
  check(!(await quickly()), 'a block dropped loose is not snapped in')
  // Dropped in the wrong place: the bubble points at where it goes, the dashed slot, not at Lights.
  if (!touch) {
    await page.evaluate(() => window.openCodeBot.workspace.workspace.getToolbox().clearSelection())
    await page.waitForTimeout(700)
    const aim = await page.evaluate(() => {
      const ring = document.querySelector('.journey-ring').getBoundingClientRect()
      const slot = document.querySelector('.journey-fx-slot:not([hidden])')?.getBoundingClientRect()
      const lights = window.openCodeBot.learn.journey.places.resolve('palette:lights')?.box
      return { slot: !!slot, atSlot: !!slot && Math.abs(ring.left + 5 - slot.left) < 4 && Math.abs(ring.top + 5 - slot.top) < 4, atLights: !!lights && Math.abs(ring.left + 5 - lights.x) < 4 }
    })
    check(aim.slot && aim.atSlot && !aim.atLights, `after a wrong drop, the ring and bubble are on the dashed slot (${JSON.stringify(aim)})`)
    // Show me opens Lights and flies the block to the slot, and the slot stays.
    await page.click('.journey-bubble [data-journey="show-me"]')
    await page.waitForTimeout(900)
    const shown = await page.evaluate(() => ({
      ghost: document.querySelectorAll('.journey-fx-ghost').length,
      slot: !!document.querySelector('.journey-fx-slot:not([hidden])'),
      open: !!window.openCodeBot.learn.journey.places.resolve('palette-item:leds.user(...)'),
    }))
    check(shown.ghost === 1 && shown.slot && shown.open, `Show me opens Lights, plays the block's flight, and keeps the slot (${JSON.stringify(shown)})`)
  }
  await page.evaluate((id) => window.openCodeBot.workspace.workspace.getBlockById(id).dispose(), loose)
  const now = await page.evaluate(() => window.openCodeBot._currentPython())
  await load(`${now.trimEnd()}\nleds.user(0b11111111)\n`)
  check(await met(), 'adding it meets it')
  await next()
  await run()
  check(await met(), 'running meets the last step')
  await page.waitForSelector('#btn-run:not([hidden])', { timeout: 15000 })
  check(await page.evaluate(() => window.openCodeBot.learn.journey.steps.length === 8), 'in blocks, eight steps and no Python question')
  await next()
  await page.waitForSelector('.journey-centre [data-journey="finish"]', { timeout: 5000 })
  const finish = await page.locator('.journey-centre').innerText()
  check(plain(finish).includes(W('demoPack.finish')), `the finish, in words for blocks (${plain(finish)})`)
  check(!!(await page.$('.journey-centre .journey-cheer strong')), 'with a cheer under Mission complete!')
  check(await onScreen('.journey-centre [data-journey="finish"]'), 'the finish card, on screen')
  await page.click('.journey-centre [data-journey="finish"]')
  // The end: the same again, in Python.
  const offered = await page.waitForSelector('#modal[open] button[value="choice:again"]', { timeout: 5000 }).then(() => true, () => false)
  check(offered, 'the end offers to try it in Python')
  await page.click('#modal[open] button[value="choice:again"]')
  check((await page.locator('.toast-notice', { hasText: TABLES[lang]['demo.nextTitle'] }).count()) === 0, 'on to Python: no notice yet, the demo goes on')
  await page.waitForSelector('.journey-centre [data-journey="begin"]', { timeout: 15000 })
  check(await page.evaluate(() => window.openCodeBot.workspace.mode === 'text' && window.openCodeBot.learn.journey.mode === 'python'), 'in the Python view, the demo starts again in Python')
  await page.click('.journey-centre [data-journey="begin"]')
  // demo.py holds only what the guide left there: it starts over without asking, and no demo_2.py.
  check(!(await page.waitForSelector('#modal[open] button[value="choice:save"]', { timeout: 2500 }).then(() => true, () => false)), 'demo.py as the guide left it is replaced without asking')
  await page.waitForSelector('.journey-bubble:not([hidden])')
  check(!(await page.evaluate(() => window.openCodeBot.stores.browser.exists('demo/demo_2.py'))), 'and no demo_2.py')
  const type = (py) => page.evaluate(async (py) => {
    const app = window.openCodeBot
    await app.pythonEditor.load()
    const view = app.pythonEditor.view
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: py } })
  }, py)
  await page.click('.journey-bubble [data-journey="skip"]')
  await page.waitForTimeout(400)
  check((await at()) === 'DEMO_program' && (await pointed()), 'Python: the step points at the program')
  await next()
  await run()
  check(await met(), 'Python: running meets it')
  await next()
  check((await at()) === 'DEMO_power' && (await pointed()), 'Python: the step points at the 50 in the editor')
  check((await say()) === W('demoPack.power.say', 'python'), `Python: in Python's words (${await say()})`)
  // Both wheels' 50s ringed, one under the other: the student changes each.
  const rings = await page.evaluate(() => {
    const box = (el) => el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect()
    return { main: box(document.querySelector('.journey-ring')), also: [...document.querySelectorAll('.journey-ring-also')].map(box) }
  })
  check(rings.main && rings.also.length === 1 && rings.also[0] && rings.also[0].top > rings.main.top + 4 && Math.abs(rings.also[0].left - rings.main.left) < 40, `Python: both 50s are ringed (${JSON.stringify(rings)})`)
  const py = await page.evaluate(() => window.openCodeBot._currentPython())
  check(py.trimEnd().endsWith('motors.enable(False)') && !py.includes('motors.run(LEFT, 0)'), `Python: the program ends by switching the motors off (${py})`)
  await type(py.replaceAll(', 50)', ', 100)'))
  check(await met(), 'Python: typing 100 for both meets it')
  await next()
  await run()
  check(await met(), 'Python: running again')
  await page.waitForSelector('#btn-run:not([hidden])', { timeout: 15000 })
  await next()
  check((await at()) === 'DEMO_palette' && (await pointed()), 'Python: the step points at the Python palette\'s Lights')
  await page.click('#py-palette .py-cat[data-id="lights"]')
  await page.waitForTimeout(600)
  check((await at()) === 'DEMO_leds' && (await pointed()), 'Python: opening Lights goes straight on, Lights left open')
  check(await page.evaluate(() => window.openCodeBot.learn.journey._locate(window.openCodeBot.learn.journey.steps[window.openCodeBot.learn.journey.index])?.el?.classList?.contains('snippet')), 'Python: the step points at the card')
  // Where the card goes: a drop line under the program's last line, and an arrow at it.
  const drop = await page.evaluate(() => {
    const line = document.querySelector('.journey-fx-drop')?.getBoundingClientRect()
    const arrow = document.querySelector('.journey-fx-drop-arrow')?.getBoundingClientRect()
    const view = window.openCodeBot.pythonEditor.view
    let n = view.state.doc.lines
    while (n > 1 && !view.state.doc.line(n).text.trim()) n--
    const last = view.coordsAtPos(view.state.doc.line(n).from)
    const editor = view.scrollDOM.getBoundingClientRect()
    const fly = document.querySelector('.py-flyout:not([hidden])')?.getBoundingClientRect()
    return {
      line: !!line && line.width > 100,
      arrow: !!arrow,
      under: !!line && Math.abs(line.top + 2 - last.bottom) < 4,
      // from the line's start, or past the open palette over it, to the editor's right edge
      start: !!line && (Math.abs(line.left - last.left) < 4 || (!!fly && line.left >= fly.right)),
      toEdge: !!line && Math.abs(line.right - (editor.right - 8)) < 6,
      beside: !!arrow && !!line && arrow.right <= line.left + 2,
      say: document.querySelector('.journey-bubble .journey-say')?.innerText,
    }
  })
  check(drop.line && drop.arrow && drop.under && drop.start && drop.toEdge && drop.beside, `Python: a drop line under the program's last line, across the editor, an arrow pointing to it (${JSON.stringify(drop)})`)
  check(plain(drop.say ?? '') === W('demoPack.leds.say', 'python'), `Python: the step in Python's words (${drop.say})`)
  check(await page.evaluate(() => document.querySelectorAll('.journey-fx-ghost').length === 0), 'Python: no flying block (that is for blocks)')
  // The card goes in where the cursor is: at the end, as a drag there would put it.
  await page.evaluate(() => {
    const view = window.openCodeBot.pythonEditor.view
    const last = view.state.doc.line(view.state.doc.lines - (view.state.doc.line(view.state.doc.lines).text.trim() ? 0 : 1))
    view.dispatch({ selection: { anchor: last.to } })
  })
  // The card writes the byte in binary, a digit for each LED.
  await page.locator('#py-palette .snippet').filter({ hasText: /^leds\.user\(0b11111111\)$/ }).click()
  check(await met(), 'Python: the card goes in under the last line, and meets it')
  check((await say()) === W('demoPack.leds.cheer', 'python'), `Python: Code added, in the language's words (${await say()})`)
  check((await page.evaluate(() => window.openCodeBot._currentPython())).trimEnd().endsWith('leds.user(0b11111111)'), 'Python: at the end of the program, in binary')
  check(await page.evaluate(() => !document.querySelector('.journey-fx-drop, .journey-fx-drop-arrow')), 'Python: the drop line and arrow go when the step is met')
  await next()
  await run()
  check(await met(), 'Python: running')
  await page.waitForSelector('#btn-run:not([hidden])', { timeout: 15000 })
  await next()
  const ask = await page.locator('.journey-bubble').innerText()
  check(plain(ask).includes(W('demoPack.ask')) && ask.includes('leds.user(0b11111111)') && !/0x/i.test(ask), `Python: "Which line moves CodeBot?", the LED line in binary (${plain(ask)})`)
  await page.click('.journey-answers [data-value="1"]')
  check(await met(), 'Python: the question')
  const cheer = plain(await page.locator('.journey-bubble').innerText())
  check(!(lang === 'en' && /blocks in/.test(cheer)) && !cheer.includes(plain(W('demoPack.complete', 'blocks'))), `Python: no words about blocks under it (${cheer})`)
  await next()
  await page.waitForSelector('.journey-centre [data-journey="finish"]', { timeout: 5000 })
  const finishPy = plain(await page.locator('.journey-centre').innerText())
  check(finishPy.includes(W('demoPack.finish', 'python')), `Python: the finish, in words for Python (${finishPy})`)
  await page.click('.journey-centre [data-journey="finish"]')
  check(await page.waitForSelector('#modal[open] button[value="choice:exit"]', { timeout: 5000 }).then(() => true, () => false), 'done in Python: the way out')
  await page.click('#modal[open] button[value="choice:exit"]')
  await page.waitForTimeout(500)
  check(await page.evaluate(() => !window.openCodeBot.learn.isOpen), 'out of the tutorial')
  // The demo done: a notice says where to go next (Jill's review: a student who went straight to the
  // demo never saw the one after Let's go!). Not now puts it away.
  const after = page.locator('.toast-notice', { hasText: TABLES[lang]['demo.nextTitle'] })
  check(await after.waitFor({ timeout: 5000 }).then(() => true, () => false), 'the demo done, a notice points the way to Learn')
  check((await after.locator('button').allInnerTexts()).join('|') === [TABLES[lang]['welcome.nextLearn'], TABLES[lang]['welcome.nextLater']].join('|'), 'with Open Learn and Not now')
  await after.locator('button', { hasText: TABLES[lang]['welcome.nextLater'] }).click()
  check((await after.count()) === 0, 'Not now: the notice goes')
  // Changed by the student after the guide: the demo again asks before it replaces their work.
  const mine = await page.evaluate(() => window.openCodeBot._currentPython())
  await type(`${mine.trimEnd()}\nprint("mine")\n`)
  await page.waitForTimeout(1500)
  // (Finished, the demo starts over without asking: there is nothing to carry on.)
  const demo = () => page.evaluate(() => { window.openCodeBot.learn.openDemo() })
  // Mid-session, from Learn: the demo for CodeBot, first under the board switch; none for CodeX.
  await page.click('#btn-learn')
  await page.waitForSelector('#learn-drawer[data-open="true"]')
  await page.click('#learn-drawer [data-ex-device="codex"]')
  check(await page.locator('#learn-drawer [data-demo]').count() === 0, 'Learn: no demo for CodeX')
  await page.click('#learn-drawer [data-ex-device="codebot"]')
  const card = page.locator('#learn-drawer [data-demo]')
  check(await card.count() === 1 && (await card.innerText()).includes(W('welcome.demo')), 'Learn: Try a Demo! for CodeBot')
  // The demo is kept as a pack once run, but Try a Demo! is its way in: no card for it among the packs.
  const keptDemo = await page.evaluate(async () => (await window.openCodeBot.learn.packs()).some((p) => p.id === 'DEMO'))
  const packCards = await page.locator('#learn-drawer .pack-card').allInnerTexts()
  check(keptDemo && (await page.locator('#learn-drawer [data-pack="DEMO"]').count()) === 0 && !packCards.some((s) => /demo/i.test(s)), `Learn: the demo, kept, is not among the packs (${JSON.stringify(packCards)})`)
  check(await page.evaluate(() => document.querySelector('#learn-drawer [data-demo]')?.compareDocumentPosition(document.querySelector('#learn-drawer .ex-list')) & Node.DOCUMENT_POSITION_FOLLOWING), 'above the quick starts')
  await card.click()
  check(await page.evaluate(() => document.getElementById('learn-drawer').dataset.open !== 'true'), 'the drawer goes away')
  check(await page.waitForSelector('#modal[open] button[value="choice:save"]', { timeout: 15000 }).then(() => true, () => false), 'demo.py changed by the student: it is theirs to keep')
  await page.click('#modal[open] button[value="choice:save"]')
  await page.waitForSelector('.journey-bubble:not([hidden])')
  const kept = await page.evaluate(() => window.openCodeBot.stores.browser.read('demo/demo_2.py').catch(() => null))
  check(kept?.includes('print("mine")'), 'kept as demo/demo_2.py')
  check(await page.evaluate(() => window.openCodeBot.workspace.mode === 'blocks' && window.openCodeBot.learn.journey.mode === 'blocks'), 'finished in Python, the demo starts over in blocks')

  // Tried before and left part way: asked whether to start over or carry on.
  const asked = () => page.waitForSelector('#modal[open] button[value="choice:over"]', { timeout: 10000 }).then(() => true, () => false)
  await page.click('.journey-bubble [data-journey="skip"]')
  await page.waitForTimeout(400)
  check((await at()) === 'DEMO_program', 'a step on')
  await demo()
  check(await asked(), 'Try a Demo! again, part way through: asked whether to start over')
  check((await page.locator('#modal[open] h2').innerText()) === W('demo.againTitle') && (await page.locator('#modal[open] button[value="choice:resume"]').count()) === 1, 'Start over, or Carry on')
  await page.click('#modal[open] button[value="choice:resume"]')
  await page.waitForSelector('.journey-bubble:not([hidden])')
  await page.waitForTimeout(400)
  check((await at()) === 'DEMO_program', 'Carry on: where they were')
  // In Python by now: Start over goes back to the first step, in blocks.
  await page.evaluate(() => window.openCodeBot.learn.toPython())
  await page.waitForTimeout(400)
  await demo()
  check(await asked(), 'asked again')
  await page.click('#modal[open] button[value="choice:over"]')
  await page.waitForSelector('.journey-bubble:not([hidden])')
  // the restart settles in its own time on a slow machine: wait for it, then check
  await page.waitForFunction(() => window.openCodeBot.learn.journey.steps[window.openCodeBot.learn.journey.index]?.id === 'DEMO_look', null, { timeout: 10000 }).catch(() => {})
  const over = await page.evaluate(() => ({ at: window.openCodeBot.learn.journey.steps[window.openCodeBot.learn.journey.index]?.id, mode: window.openCodeBot.workspace.mode, done: window.openCodeBot.learn.journey.done.size }))
  check(over.at === 'DEMO_look' && over.mode === 'blocks' && over.done === 0, `Start over: the first step, in blocks, nothing done (${JSON.stringify(over)})`)
  // Let's go! on a first visit leaves a beginner a next step: a notice that stays until the student picks one,
  // pointing at Learn and the demo. In a visit of its own: the simulator it starts would spoil the reload above.
  {
    const first = await browser.newContext({ viewport: { width, height }, hasTouch: touch, serviceWorkers: 'block' })
    await first.addInitScript((lang) => localStorage.getItem('opencodebot.lang.v1') || localStorage.setItem('opencodebot.lang.v1', lang), lang)
    const p = await first.newPage()
    await p.goto(BASE, { waitUntil: 'networkidle' })
    await p.click('#modal[open] button[value="choice:go"]')
    const note = p.locator('.toast-notice', { hasText: TABLES[lang]['welcome.nextTitle'] })
    check(await note.waitFor({ timeout: 5000 }).then(() => true, () => false), "after Let's go!, a notice points the way to Learn")
    check((await note.locator('button').allInnerTexts()).join('|') === [TABLES[lang]['welcome.nextLearn'], TABLES[lang]['welcome.demo'], TABLES[lang]['welcome.nextLater']].join('|'), 'with Open Learn, Try a Demo! and Not now')
    await p.waitForTimeout(5000)
    check(await note.isVisible(), 'and it stays until the student picks one')
    await note.locator('button', { hasText: TABLES[lang]['welcome.nextLearn'] }).click()
    check(await p.waitForFunction(() => document.getElementById('learn-drawer').dataset.open === 'true', null, { timeout: 5000 }).then(() => true, () => false), 'Open Learn opens Learn')
    check((await note.count()) === 0, 'and the notice goes')
    await p.reload({ waitUntil: 'networkidle' })
    await p.click('#modal[open] button[value="choice:go"]')
    await p.waitForTimeout(1500)
    check((await note.count()) === 0, 'Resume on a later visit shows no notice')
    await first.close()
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
