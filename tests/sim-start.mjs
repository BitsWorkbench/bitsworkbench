/**
 * The simulator while it starts, closes and resets: closed before it is up
 * (a board on USB took over), or unable to start, it can be started again
 * without a reload; Run waits for it, and Stop, Escape and a key typed in the
 * terminal do then what they do at any other time; and Reset leaves the files
 * on the board's drive, as a board does. All with the page's own buttons and
 * keys. Run after `npm run build`.
 */
import { chromium } from 'playwright'
import { preview } from './fixtures/preview.mjs'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const server = await fetch(BASE, { signal: AbortSignal.timeout(1500) }).then(() => null, () => preview({ port: Number(new URL(BASE).port) || 4173 }))

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const SOON = 8000 // for what follows a click at once
const STARTS = 60000 // for the simulator to start

/** Whether it comes true on the page in that time. */
const comes = (page, fn, arg, timeout = SOON) => page.waitForFunction(fn, arg, { timeout, polling: 50 }).then(() => true, () => false)
const isUp = (page, board = 'codebot', timeout = STARTS) =>
  comes(page, (b) => window.openCodeBot?.device.simulating && window.openCodeBot.device.state === 'ready' && window.openCodeBot.device.targetId === b, board, timeout)
const said = (page, what, n = 1, timeout = SOON) => comes(page, ([what, n]) => window.__out.split(what).length > n, [what, n], timeout)
const times = (page, what) => page.evaluate((what) => window.__out.split(what).length - 1, what)
const state = (page) => page.evaluate(() => window.openCodeBot.device.state)

/**
 * A page of its own, and a gate on the room the simulator's worker fetches as
 * it starts: 'open', 'shut' (it stays starting until opened) or 'broken' (it
 * cannot start).
 */
async function fresh(query) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
  await context.addInitScript(() => {
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    window.__out = ''
  })
  const gate = { is: 'open', waiting: [] }
  gate.set = (is) => {
    gate.is = is
    if (is !== 'shut') for (const go of gate.waiting.splice(0)) go()
  }
  await context.route(/sim-assets\/env\/[^/]+\/world\.json/, async (route) => {
    if (gate.is === 'shut') await new Promise((go) => gate.waiting.push(go))
    await (gate.is === 'broken' ? route.abort() : route.continue()).catch(() => {})
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  await page.goto(BASE + query, { waitUntil: 'load' })
  await page.waitForFunction(() => window.openCodeBot?.workspace)
  return { page, gate, close: () => context.close() }
}

/** What the page prints to the terminal, from here on. */
const listen = (page) => page.evaluate(() => {
  window.__out = ''
  window.openCodeBot.device.addEventListener('data', (e) => (window.__out += new TextDecoder().decode(e.detail)))
})

/** A program, and the file it imports, open in Python. */
async function open(page, main) {
  await page.evaluate(async (main) => {
    const app = window.openCodeBot
    await app.stores.browser.write('proj/safety.py', 'def hello():\n    print("it " + "ran")\n')
    await app.stores.browser.write('proj/main.py', main)
    await app._openRef({ store: 'browser', path: 'proj/main.py' })
    if (app.workspace.mode !== 'text') app._toText()
  }, main)
  await page.waitForFunction(() => window.openCodeBot.openFile?.path === 'proj/main.py')
}
const PROGRAMS = [['that imports a file', 'import safety\nsafety.hello()\n'], ['that imports none', 'print("it " + "ran")\n']]

/** The connection menu, as a student uses it; `leave`: agree to leave the board in use. */
async function connect(page, item, { leave = false } = {}) {
  await page.click('#btn-conn')
  await page.click(item)
  if (leave) await page.click('#modal button[value="ok"]', { timeout: SOON }).catch(() => {})
}

/** A page whose simulator is held as it starts, with a program open. */
async function starting(main) {
  const at = await fresh('?device=sim&board=codebot')
  await isUp(at.page)
  await open(at.page, main)
  // (saved as the file last open, for the reload)
  await at.page.waitForFunction(() => Object.values(localStorage).some((v) => v.includes('proj/main.py')))
  at.gate.set('shut')
  await at.page.reload({ waitUntil: 'load' })
  await at.page.waitForFunction(() => window.openCodeBot?.device.sim.worker && window.openCodeBot.openFile?.path === 'proj/main.py', null, { timeout: STARTS })
  await listen(at.page)
  return at
}

const cases = {
  async 'Closed while it starts'() {
    const { page, gate, close } = await fresh('?device=loopback&board=codebot')
    gate.set('shut')
    await connect(page, '#btn-sim')
    await comes(page, () => window.openCodeBot.device.sim.worker)
    await page.keyboard.press('Control+Enter')
    const was = await state(page)
    await connect(page, '#btn-connect', { leave: true })
    check(was === 'connecting' && (await comes(page, () => window.openCodeBot.device.kind === 'loopback' && window.openCodeBot.device.state === 'ready')), `a board on USB takes over from the simulator (${was})`)
    check(await comes(page, () => document.querySelector('#btn-run').getAttribute('aria-disabled') === 'false'), 'the Run that waited for the simulator ends')
    gate.set('open')
    await connect(page, '#btn-sim', { leave: true })
    check(await isUp(page, 'codebot', 20000), 'Simulation chosen again starts it')
    check((await page.evaluate(() => window.openCodeBot.device.board.runs.length)) === 0, 'and that Run never went to the board')
    check((await page.locator('.sim-view canvas').count()) === 1, 'with one picture, not one more for the start that was cut short')
    await page.click('#device-chip')
    await page.click('#device-menu [role="option"]:has(img[src*="codex"])')
    check(await isUp(page, 'codex', 20000), 'and another board can be picked')
    await close()
  },

  async 'It cannot start'() {
    const { page, gate, close } = await starting(PROGRAMS[0][1])
    await page.keyboard.press('Control+Enter')
    gate.set('broken')
    check(await comes(page, () => window.openCodeBot.device.state === 'offline' && /Choose Simulation/.test(document.querySelector('.toast')?.innerText)), 'it says so, and how to try again, and closes')
    check(await comes(page, () => document.querySelector('#btn-run').getAttribute('aria-disabled') === 'false'), 'the Run that waited for it ends')
    gate.set('open')
    await connect(page, '#btn-sim')
    check(await isUp(page, 'codebot', 20000), 'Simulation chosen again starts it')
    await page.click('#btn-run', { timeout: SOON }).catch(() => {})
    const ran = await said(page, 'it ran')
    check(ran && (await isUp(page)) && (await times(page, 'it ran')) === 1, `and Run runs the program, once (${await times(page, 'it ran')})`)
    await close()
  },

  async 'Its own code does not load'() {
    const { page, close } = await fresh('?device=loopback&board=codebot')
    const code = /assets\/worker-[^/]*\.js/
    await page.context().route(code, (route) => route.abort())
    await connect(page, '#btn-sim')
    check(await comes(page, () => window.openCodeBot.device.state === 'offline' && /Choose Simulation/.test(document.querySelector('.toast')?.innerText)), 'it says how to try again, and closes')
    await page.context().unroute(code)
    await connect(page, '#btn-sim')
    check(await isUp(page, 'codebot', 20000), 'Simulation chosen again starts it')
    await close()
  },

  async 'Another file opened while it starts'() {
    const { page, gate, close } = await starting(PROGRAMS[1][1])
    await page.keyboard.press('Control+Enter')
    const was = await state(page)
    await page.evaluate(async () => {
      const app = window.openCodeBot
      await app.stores.browser.write('proj/other.py', 'print("the " + "other")\n')
      await app._openRef({ store: 'browser', path: 'proj/other.py' })
    })
    gate.set('open')
    await isUp(page)
    check(await comes(page, () => document.querySelector('#btn-run').getAttribute('aria-disabled') === 'false'), `the Run is given up (${was})`)
    await page.click('#btn-run')
    await said(page, 'the other')
    await isUp(page)
    const ran = [await times(page, 'it ran'), await times(page, 'the other')]
    check(was === 'connecting' && ran[0] === 0 && ran[1] === 1, `and the other file runs only when Run is pressed on it (${ran})`)
    await close()
  },

  async 'An edit while it starts'() {
    const { page, gate, close } = await starting(PROGRAMS[1][1])
    await page.keyboard.press('Control+Enter')
    await page.click('#python-editor .cm-content')
    await page.keyboard.press('Control+End')
    await page.keyboard.type('print("and " + "more")')
    const was = await state(page)
    gate.set('open')
    const ran = await said(page, 'and more', 1, 20000)
    await isUp(page)
    check(was === 'connecting' && ran && (await times(page, 'it ran')) === 1, `is in the program that runs, once (${await times(page, 'it ran')})`)
    await close()
  },

  async 'Reset'() {
    const { page, close } = await fresh('?device=sim&board=codebot')
    await isUp(page)
    await listen(page)
    await open(page, PROGRAMS[0][1])
    await page.click('#btn-run')
    check((await said(page, 'it ran')) && (await isUp(page)), 'a program that imports a file runs')
    let n = 1
    for (const [what, act] of [
      ['Reset', () => page.click('.sim-reset')],
      ['another room', () => page.selectOption('.sim-room', 'classroom')],
      ['a line course laid', async () => {
        await page.click('.sim-props-btn')
        await page.click('.sim-props-tile[data-kind="oval"]')
      }],
    ]) {
      // The new world's clock is back at the start.
      const was = await page.evaluate(() => window.openCodeBot.device.sim.lastFrame.t)
      await act()
      const rebuilt = await comes(page, (was) => window.openCodeBot.device.sim.lastFrame.t < was, was)
      await page.click('#btn-run')
      n += 1
      const ran = await said(page, 'it ran', n)
      check(rebuilt && ran && !(await times(page, 'ImportError')), `after ${what}, it runs again with the file still on the drive`)
      await isUp(page)
    }
    await close()
  },

  async 'Stop and Escape while it starts'() {
    for (const [what, main] of PROGRAMS) {
      for (const how of ['Stop', 'Escape']) {
        const { page, gate, close } = await starting(main)
        await page.keyboard.press('Control+Enter')
        const was = await state(page)
        const busy = await page.getAttribute('#btn-run', 'aria-disabled')
        const shows = await page.waitForSelector('#btn-stop', { state: 'visible', timeout: SOON }).then(() => true, () => false)
        if (how === 'Escape') await page.keyboard.press('Escape')
        else if (shows) await page.click('#btn-stop')
        const free = (await page.getAttribute('#btn-run', 'aria-disabled')) === 'false' && !(await page.isVisible('#btn-stop'))
        gate.set('open')
        await isUp(page)
        // Run now: had the first one not been given up, its output would come before this one's.
        await page.click('#btn-run', { timeout: SOON }).catch(() => {})
        await said(page, 'it ran')
        await isUp(page)
        const n = await times(page, 'it ran')
        check(was === 'connecting' && busy === 'true' && shows && free && n === 1, `${how} gives up a Run ${what} (${was}; Run busy ${busy}, Stop shown ${shows}, then free ${free}): it ran only when Run was pressed again (${n})`)
        await close()
      }
    }
  },

  async 'A key typed while it starts'() {
    for (const [what, main] of PROGRAMS) {
      const { page, gate, close } = await starting(main)
      await page.keyboard.press('Control+Enter')
      await page.click('#btn-term-toggle')
      await page.click('#terminal-host')
      await comes(page, () => document.activeElement.matches('.xterm-helper-textarea'))
      const typed = await page.evaluate(() => document.activeElement.matches('.xterm-helper-textarea'))
      await page.keyboard.type('x')
      const was = await state(page)
      gate.set('open')
      const ran = await said(page, 'it ran', 1, 20000)
      await isUp(page)
      const toasts = await page.$$eval('.toast', (all) => all.map((x) => x.innerText))
      check(typed && was === 'connecting' && ran && (await times(page, 'it ran')) === 1 && !toasts.length, `a Run ${what} still runs, once, and nothing is said to be wrong (${toasts.join(' | ')})`)
      await close()
    }
  },
}

// (OCB_CASE picks some, by their first words.)
for (const [name, run] of Object.entries(cases)) {
  if (process.env.OCB_CASE && !name.startsWith(process.env.OCB_CASE)) continue
  console.log(name)
  await run().catch((e) => check(false, `${name}: ${e.message.split('\n')[0]}`))
}

await browser.close()
server?.close()
if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('\nAll good.')
process.exit(0)
