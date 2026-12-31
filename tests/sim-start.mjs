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
// Ready, and its room drawn once: with no GPU that first picture can hold the page still for longer than SOON, and nothing pressed meanwhile is answered.
const isUp = async (page, board = 'codebot', timeout = STARTS) => {
  const ready = await comes(page, (b) => window.openCodeBot?.device.simulating && window.openCodeBot.device.state === 'ready' && window.openCodeBot.device.targetId === b, board, timeout)
  if (ready) await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))))
  return ready
}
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

/** Whether the board's clock starts again (a new world), from here on; and whether it did while a program ran. */
const clock = (page) => page.evaluate(() => {
  const { sim } = window.openCodeBot.device
  let last = sim.lastFrame.t
  const at = (window.__clock = { rebuilt: false, whileRunning: false })
  sim.worker.addEventListener('message', ({ data }) => {
    if (data.t !== 'frame') return
    if (data.snapshot.t < last) {
      at.rebuilt = true
      if (sim.state === 'running') at.whileRunning = true
    }
    last = data.snapshot.t
  })
})

/** Another board, picked in the simulator. */
async function pick(page, board) {
  await page.click('#device-chip')
  await page.click(`#device-menu [role="option"]:has(img[src*="${board}"])`)
  return isUp(page, board)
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

  async 'The board changed before its reset button is pressed'() {
    const { page, close } = await fresh('?device=sim')
    await isUp(page)
    await pick(page, 'codex')
    await listen(page)
    await page.evaluate(() => window.openCodeBot.device.run('print("it " + "ran")'))
    check((await said(page, 'it ran')) && (await isUp(page, 'codex')), 'a program runs on a CodeX')
    check(await pick(page, 'codeair'), 'then a CodeAIR is picked')
    // (Its button is on the model: pressed as the model presses it.)
    const pressed = () => page.evaluate(async () => {
      const { sim } = window.openCodeBot.device
      sim.press('reset', true)
      await sim.press('reset', false)
      return sim.state
    })
    const after = await pressed()
    check(after === 'ready' && (await times(page, 'it ran')) === 1, `its reset button does not run the CodeX's program (${after})`)
    await page.evaluate(() => window.openCodeBot.device.run('print("its " + "own")'))
    await said(page, 'its own')
    await isUp(page, 'codeair')
    await pressed()
    check(await said(page, 'its own', 2), 'and runs its own again, once it has one')
    await close()
  },

  async 'Closed while a program stops'() {
    const { page, close } = await fresh('?device=sim')
    await isUp(page)
    await pick(page, 'codex')
    await listen(page)
    // Each waits for the program to stop: alone, and one begun while the other waits.
    for (const [what, closes] of [['Stop', true], ["the board's reset button", true], ["the board's reset button, then Stop, with it left open", false]]) {
      const ended = await page.evaluate(async ([what, closes]) => {
        const { sim } = window.openCodeBot.device
        await sim.run('while True:\n    pass\n')
        const waits = [what === 'Stop' ? sim.stop() : sim.press('reset', true)]
        await new Promise((r) => setTimeout(r)) // (the button's stop begins in its turn)
        if (closes) sim.disconnect()
        else waits.push(sim.stop())
        return Promise.race([Promise.all(waits).then(() => true), new Promise((r) => setTimeout(() => r(false), 5000))])
      }, [what, closes])
      check(ended, `${what}: nothing waits for ever`)
      if (closes) await page.evaluate(() => window.openCodeBot.device.simulate('codex'))
      else await page.evaluate(() => window.openCodeBot.device.sim.press('reset', false).catch(() => {}) && null)
      await comes(page, () => window.openCodeBot.device.sim.worker)
      if (!closes) await page.evaluate(() => { window.openCodeBot.device.stop() })
      check(await isUp(page, 'codex'), 'it is ready again')
    }
    await page.evaluate(() => window.openCodeBot.device.run('print("it " + "ran")'))
    await said(page, 'it ran')
    await isUp(page, 'codex')
    await page.evaluate(() => { const { sim } = window.openCodeBot.device; sim.press('reset', true); sim.press('reset', false) })
    check(await said(page, 'it ran', 2), 'and its reset button works')
    await close()
  },

  async 'Run asked for again while one runs'() {
    const { page, close } = await fresh('?device=sim')
    await isUp(page)
    await listen(page)
    const asks = (stop) => page.evaluate(async (stop) => {
      const { sim } = window.openCodeBot.device
      await sim.run('while True:\n    pass\n')
      const runs = [sim.run('print("the " + "first")'), sim.run('print("the " + "last")')]
      if (stop) runs.push(sim.stop())
      return Promise.race([Promise.all(runs).then(() => true), new Promise((r) => setTimeout(() => r(false), 5000))])
    }, stop)
    const ran = async () => [await times(page, 'the first'), await times(page, 'the last')].join()
    let ended = await asks(false)
    await said(page, 'the last')
    await isUp(page)
    check(ended && (await ran()) === '0,1', `the last one asked for runs, alone (${ended}; ${await ran()})`)
    ended = await asks(true)
    await isUp(page)
    await page.evaluate(() => window.openCodeBot.device.sim.run('print("a " + "later one")'))
    await said(page, 'a later one')
    check(ended && (await ran()) === '0,1', `and Stop gives up those that wait (${ended}; ${await ran()})`)
    await close()
  },

  async 'Python does not load'() {
    const { page, close } = await fresh('?device=sim&board=codebot')
    await isUp(page)
    await listen(page)
    await open(page, PROGRAMS[1][1])
    const python = /assets\/micropython[^/]*\.wasm/
    let asked = 0
    await page.context().route(python, (route) => (asked++, route.abort()))
    // A mission that asks for a run, any run.
    await page.evaluate(() => window.openCodeBot.learn.watcher.start([{ check: { runs: true } }]))
    const goal = () => page.evaluate(() => window.openCodeBot.learn.watcher.done[0])
    const free = () => comes(page, () => window.openCodeBot.device.state === 'ready' && document.querySelector('#btn-run').getAttribute('aria-disabled') === 'false' && document.querySelector('#btn-stop').hidden)
    await page.click('#btn-run')
    const says = await comes(page, () => /Press Run to try again/.test(document.querySelector('.toast')?.innerText))
    check(asked > 0 && says && (await free()), `Run says it could not start the program, and to press Run again (asked ${asked}, said ${says}, ${await state(page)})`)
    const t0 = await page.evaluate(() => window.openCodeBot.device.sim.lastFrame.t)
    check(await comes(page, (t0) => window.openCodeBot.device.sim.lastFrame.t > t0, t0), 'the room goes on meanwhile')
    check(!(await goal()), 'a mission does not count it as a run')
    // A key typed in the terminal needs Python too.
    await page.evaluate(() => window.openCodeBot.device.sendRaw('1'))
    check(await comes(page, () => [...document.querySelectorAll('.toast')].some((x) => /Type again to try again/.test(x.innerText))), 'a key typed in the terminal says to type again')
    await page.context().unroute(python)
    await page.evaluate(() => window.openCodeBot.device.sendRaw('6*7\r'))
    check(await said(page, '42'), 'once it loads, the terminal answers')
    await page.click('#btn-run')
    check((await said(page, 'it ran')) && (await isUp(page)) && (await goal()), 'and Run runs the program, which the mission counts')
    await close()
  },

  async 'It stops by itself'() {
    const LOOP = 'import time\nprint("it " + "ran")\nwhile True:\n    time.sleep(0.05)\n'
    // How it stops, on purpose; whether the page hears of it by itself; and the program.
    const ways = [
      ['an error in it', true, LOOP, (page) => page.workers().find((w) => /worker-/.test(w.url())).evaluate(() => void setTimeout(() => { throw new Error('stopped on purpose') }))],
      ['it dies without a word', false, LOOP, (page) => page.evaluate(() => window.openCodeBot.device.sim.worker.terminate())],
      ['one long calculation', false, 'print("it " + "ran")\nimport time\ntime.sleep(0.5)\nprint(sum(range(1000000000)))\n', (page) => page.waitForTimeout(2000)],
    ]
    for (const [what, heard, main, happens] of ways) {
      const { page, close } = await fresh('?device=sim&board=codebot')
      await isUp(page)
      await listen(page)
      await open(page, main)
      await page.evaluate(() => window.openCodeBot.learn.watcher.start([{ check: { runs: true } }]))
      await page.click('#btn-run')
      const ran = await said(page, 'it ran')
      await happens(page)
      if (!heard) {
        check(ran && (await state(page)) === 'running', `${what}: its program is still running, to the page`)
        await page.click('#btn-stop')
      }
      const t0 = Date.now()
      const says = await comes(page, () => /The simulator stopped[^]*Your program is still here/.test(document.querySelector('.toast-notice')?.innerText), null, 15000)
      const at = await page.evaluate(() => ({ state: window.openCodeBot.device.state, stop: !document.querySelector('#btn-stop').hidden, goal: window.openCodeBot.learn.watcher.done[0], text: window.openCodeBot.workspace.pythonText }))
      check(says && at.state === 'offline' && !at.stop, `${what}: ${heard ? 'the page says so at once' : 'Stop ends it, and the page says so'} (${Math.round((Date.now() - t0) / 1000)} s, ${at.state}, Stop shown ${at.stop})`)
      check(at.text === main && !at.goal, 'the program is still there, and a mission does not count it as a run')
      await page.waitForTimeout(heard ? 11000 : 0) // (longer than any other message stays)
      await page.click('.toast-notice button')
      check((await isUp(page)) && !(await page.locator('.toast-notice').count()), 'the button in the message starts it again, and the message goes')
      await page.click('#btn-run')
      check(await said(page, 'it ran', 2), 'and Run runs the program')
      await close()
    }
  },

  async 'Stopped by itself on the boards page'() {
    const context = await browser.newContext({ serviceWorkers: 'block' })
    const page = await context.newPage()
    await page.goto(BASE + 'boards.html')
    const main = 'while True:\n    pass\n'
    await page.fill('.bd-code', main)
    const running = () => comes(page, () => !document.querySelector('.bd-stop').disabled, null, STARTS)
    await page.click('.bd-run')
    await running()
    const worker = page.workers()[0]
    await worker.evaluate(() => void setTimeout(() => { throw new Error('stopped on purpose') }))
    const off = await comes(page, () => document.querySelector('.bd-stop').disabled && document.querySelector('.bd-stage').dataset.on === 'false')
    const says = await comes(page, () => /Press Run to start this board/.test(document.querySelector('.bd-term').innerText.replace(/\s+/g, ' ')))
    check(off && says && (await page.inputValue('.bd-code')) === main, `its board goes off and says how to start it, its program still there (${off}, ${says})`)
    await page.click('.bd-run')
    check(await running(), 'and Run starts it')
    await context.close()
  },

  async 'Stop while Python loads'() {
    const { page, close } = await fresh('?device=sim')
    await isUp(page)
    await open(page, PROGRAMS[1][1])
    await page.context().route(/assets\/micropython[^/]*\.wasm/, () => {}) // (never answered)
    await page.click('#btn-run')
    await page.click('#btn-stop')
    check(await comes(page, () => window.openCodeBot.device.state === 'offline' && document.querySelector('.toast-notice'), null, 20000), 'Stop ends it too')
    await close()
  },

  async 'Run pressed again while Python loads slowly'() {
    const { page, close } = await fresh('?device=sim')
    await isUp(page)
    await listen(page)
    await open(page, PROGRAMS[1][1])
    // Longer than Stop would wait for a word.
    await page.context().route(/assets\/micropython[^/]*\.wasm/, async (route) => { await new Promise((r) => setTimeout(r, 13000)); await route.continue().catch(() => {}) }, { times: 1 })
    await page.click('#btn-run')
    await comes(page, () => window.openCodeBot.device.state === 'running')
    await page.keyboard.press('Control+Enter')
    const ran = await said(page, 'it ran', 1, 30000)
    check(ran && !(await page.locator('.toast-notice').count()), `it is waited for, not taken for one that stopped, and the program runs (${ran}, ${await state(page)})`)
    // and Stop still ends it
    await isUp(page)
    await page.context().route(/assets\/micropython[^/]*\.wasm/, () => {}) // (never answered)
    await page.click('#btn-run')
    await comes(page, () => window.openCodeBot.device.state === 'running')
    await page.keyboard.press('Control+Enter')
    await page.waitForTimeout(500)
    await page.click('#btn-stop')
    check(await comes(page, () => window.openCodeBot.device.state === 'offline' && document.querySelector('.toast-notice'), null, 20000), 'and Stop ends one that never loads')
    await close()
  },

  async 'Closed while Python loads for a Run'() {
    const { page, close } = await fresh('?device=sim')
    await isUp(page)
    await page.context().route(/assets\/micropython[^/]*\.wasm/, () => {}) // (never answered)
    const ticked = () => page.evaluate(async () => {
      const { device, learn } = window.openCodeBot
      learn.watcher.start([{ check: { runs: true } }])
      await device.run('print(1)')
      const was = device.state
      await device.sim.disconnect()
      return [was, learn.watcher.done[0]].join()
    })
    const never = await ticked()
    check(never === 'running,false', `a mission does not count it as a run (${never})`)
    await close()
  },

  async 'The open file renamed while it starts'() {
    const { page, gate, close } = await starting(PROGRAMS[1][1])
    await page.keyboard.press('Control+Enter')
    const was = await state(page)
    const wrong = await page.evaluate(() => window.openCodeBot._renameEntry('browser', 'proj/main.py', 'proj/rover.py'))
    const path = await page.evaluate(() => window.openCodeBot.openFile.path)
    gate.set('open')
    const ran = await said(page, 'it ran', 1, 20000)
    await isUp(page)
    check(was === 'connecting' && !wrong && path === 'proj/rover.py' && ran && (await times(page, 'it ran')) === 1, `the Run still runs it, once (${was}, ${path}, ${await times(page, 'it ran')})`)
    await close()
  },

  async 'Its own code does not load as the page opens'() {
    const { page, close } = await fresh('?device=sim&board=codebot')
    let asked = 0
    await page.context().route(/assets\/worker-[^/]*\.js/, (route) => (asked++, route.abort()))
    await page.context().addInitScript(() => localStorage.removeItem('opencodebot.welcome.v1'))
    await page.reload({ waitUntil: 'load' })
    await comes(page, () => document.querySelector('.toast'))
    // Once the welcome is answered, the page tries again by itself.
    await page.evaluate(() => {
      window.__notices = 0
      window.openCodeBot.device.addEventListener('notice', () => window.__notices++)
    })
    await page.click('#modal .btn:not(.btn-ghost)')
    await comes(page, () => window.__notices === 1)
    const toasts = await page.$$eval('.toast', (all) => all.map((x) => x.innerText))
    check(asked === 2 && toasts.length === 1, `it is said once, though the page tries again by itself (tried ${asked}, said ${toasts.length})`)
    await close()
  },

  async 'A board that cannot start on the boards page'() {
    for (const [lang, again, not] of [['en', /Press Run to try again/, /Choose Simulation/], ['es', /Presiona Ejecutar para intentarlo/, /Elige Simulación/]]) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
      await context.route(/assets\/worker-[^/]*\.js/, (route) => route.abort())
      const page = await context.newPage()
      await page.goto(`${BASE}boards.html?boards=codex&lang=${lang}`, { waitUntil: 'load' })
      await page.waitForFunction(() => window.boards?.length)
      await page.evaluate(() => {
        window.__said = []
        window.boards[0].sim.addEventListener('notice', (e) => window.__said.push(e.detail.detail))
      })
      await page.click('.bd-run')
      await comes(page, () => window.__said.length)
      const said = await page.evaluate(() => window.__said.join(' '))
      check(again.test(said) && !not.test(said), `it says to press Run again (${lang}: ${said})`)
      await context.unroute(/assets\/worker-[^/]*\.js/)
      await page.click('.bd-run')
      check(await comes(page, () => window.boards[0].sim.state === 'running', null, STARTS), 'and Run starts it')
      await context.close()
    }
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
      // A new world's clock starts again: heard from the worker as its first frame comes, since on a
      // busy page the clock can be past the old one's before it is looked at.
      await clock(page)
      await act()
      const rebuilt = await comes(page, () => window.__clock.rebuilt)
      await page.click('#btn-run')
      n += 1
      const ran = await said(page, 'it ran', n)
      const lost = await times(page, 'ImportError')
      check(rebuilt && ran && !lost, `after ${what}, it runs again with the file still on the drive${rebuilt && ran && !lost ? '' : ` (a new world: ${rebuilt}; it ran: ${ran}; ImportErrors: ${lost})`}`)
      await isUp(page)
    }
    await close()
  },

  async 'Run pressed before a new room has loaded'() {
    for (const [what, shut, act] of [
      ['another room', null, (page) => page.selectOption('.sim-room', 'classroom')],
      // (the map's picture is what they wait for)
      ['saved props laid', /sim-assets\/props\/map\.webp/, (page) => page.evaluate(() => window.openCodeBot.device.sim.setProps([{ kind: 'map', x: 1, y: 0 }], { restart: true }))],
    ]) {
      for (const then of ['Run', 'Stop', 'close']) {
        const { page, gate, close } = await fresh('?device=sim')
        await isUp(page)
        await listen(page)
        await open(page, 'import time\nfor i in range(20):\n    time.sleep(0.05)\nprint("it " + "ran")\n')
        let go = () => gate.set('open')
        gate.set('shut')
        if (shut) await page.context().route(shut, async (route) => { await new Promise((r) => { const was = go; go = () => (was(), r()) }); await route.continue().catch(() => {}) })
        await clock(page)
        await page.evaluate(() => { // what the worker is told to run
          const { worker } = window.openCodeBot.device.sim
          const post = worker.postMessage
          window.__runs = 0
          worker.postMessage = function (m, ...rest) { if (m.t === 'run') window.__runs++; return post.call(this, m, ...rest) }
        })
        await act(page)
        await page.click('#btn-run')
        const shows = await page.waitForSelector('#btn-stop', { state: 'visible', timeout: SOON }).then(() => true, () => false)
        const early = then === 'Run' && await comes(page, () => window.__runs, null, 4000)
        if (then === 'Stop') await page.click('#btn-stop')
        if (then === 'close') await page.evaluate(() => window.openCodeBot.device.sim.disconnect())
        go()
        if (then === 'Run') {
          const ran = await said(page, 'it ran')
          await isUp(page)
          const at = await page.evaluate(() => window.__clock)
          check(shows && !early && ran && at.rebuilt && !at.whileRunning && (await times(page, 'it ran')) === 1, `${what}: the program waits for it, then runs there, once (${JSON.stringify({ shows, early, ran, ...at })})`)
        } else {
          const free = await comes(page, () => document.querySelector('#btn-run').getAttribute('aria-disabled') === 'false')
          if (then === 'Stop') await comes(page, () => window.__clock.rebuilt)
          await page.waitForTimeout(1500)
          check(free && !(await times(page, 'it ran')) && (await page.evaluate(() => !window.openCodeBot.device.sim._moving)), `${what}: ${then === 'Stop' ? 'Stop' : 'closing the simulator'} gives up the Run that waits`)
        }
        await close()
      }
    }
  },

  async 'Another room as a Run takes the place of a program'() {
    const { page, close } = await fresh('?device=sim')
    await isUp(page)
    await listen(page)
    await clock(page)
    await page.evaluate(async () => {
      const { sim } = window.openCodeBot.device
      await sim.run('while True:\n    pass\n')
      const next = sim.run('import time\ntime.sleep(3)\nprint("it " + "ran")')
      // the room is asked for as the worker ends the first, before the page hears of it
      const { worker } = sim
      const hear = worker.onmessage
      worker.onmessage = (e) => {
        if (e.data.t === 'done') { worker.onmessage = hear; sim.setRoom('classroom') }
        hear.call(worker, e)
      }
      await next
    })
    const ran = await said(page, 'it ran', 1, 20000)
    const at = await page.evaluate(() => window.__clock)
    check(ran && at.rebuilt && !at.whileRunning, `it waits for the room, and runs there (${JSON.stringify({ ran, ...at })})`)
    await close()
  },

  async 'A saved layout in another room, loaded while a program runs'() {
    const { page, close } = await fresh('?device=sim')
    await isUp(page)
    const home = await page.inputValue('.sim-room')
    await clock(page)
    await page.selectOption('.sim-room', 'classroom')
    await comes(page, () => window.__clock.rebuilt)
    await page.click('.sim-props-btn')
    await page.click('.sim-props-tab[data-tab="saved"]')
    await page.fill('.sim-props-name', 'Desks')
    await page.click('.sim-props-save button[type="submit"], .sim-props-save button:not([type])')
    await clock(page)
    await page.selectOption('.sim-room', home)
    await comes(page, () => window.__clock.rebuilt)
    await isUp(page)

    // the room the page has, the one its menu shows, and the ones the picture was asked for
    await page.evaluate(() => {
      const { view } = window.openCodeBot.device.sim
      const load = view.loadRoom
      window.__drawn = []
      view.loadRoom = function (id) { window.__drawn.push(id); return load.call(this, id) }
    })
    const at = () => page.evaluate(() => ({
      room: window.openCodeBot.device.sim.room, menu: document.querySelector('.sim-room').value, drawn: window.__drawn.join(),
      says: document.querySelector('.sim-props-status:not([hidden])')?.textContent, state: window.openCodeBot.device.state, ...window.__clock,
    }))
    await listen(page)
    await open(page, 'import time\nprint("it " + "ran")\nwhile True:\n    time.sleep(0.05)\n')
    await page.click('#btn-run')
    await said(page, 'it ran')
    await clock(page)
    const load = '.sim-props-list button[data-act="load"][data-name="Desks"]'
    await page.click(load)
    await page.waitForTimeout(1000)
    let now = await at()
    check(now.room === home && now.menu === home && !now.drawn && !now.rebuilt && now.state === 'running', `the program goes on, and the picture stays in the robot's room (${JSON.stringify(now)})`)
    check(/Stop/.test(now.says) && /Desks/.test(now.says), `and the panel says to press Stop first (${now.says})`)

    const file = { format: 1, kind: 'sim-environment', name: 'From a file', room: 'classroom', board: 'codebot', props: [] }
    await page.setInputFiles('.sim-props-import input', { name: 'room.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) })
    await comes(page, () => document.querySelector('.sim-props-status').textContent.includes('From a file'))
    now = await at()
    check(now.room === home && !now.drawn && /Stop/.test(now.says), `so too for one from a file (${now.says})`)

    await page.click('#btn-stop')
    await isUp(page)
    await page.click(load)
    await comes(page, () => window.__clock.rebuilt)
    now = await at()
    check(now.room === 'classroom' && now.menu === 'classroom' && now.drawn === 'classroom' && now.rebuilt, `once stopped, it loads: the picture and the robot are in its room (${JSON.stringify(now)})`)
    await close()
  },

  async 'Two rooms, one after the other'() {
    const { page, close } = await fresh('?device=sim')
    await isUp(page)
    const slow = [] // the first one asked for loads last
    await page.context().route(/sim-assets\/env\/classroom\/world\.json/, async (route) => { await new Promise((r) => slow.push(r)); await route.continue().catch(() => {}) })
    const worlds = () => page.evaluate(() => {
      window.__placed = 0
      window.openCodeBot.device.sim.addEventListener('props-placed', () => window.__placed++)
    })
    await worlds()
    await page.selectOption('.sim-room', 'classroom')
    await page.selectOption('.sim-room', 'cafeteria')
    await comes(page, () => window.__placed === 1)
    await listen(page)
    await open(page, 'print("it " + "ran")\n')
    await page.click('#btn-run')
    check(await said(page, 'it ran'), 'Run does not wait for the one given up')
    await isUp(page)
    for (const go of slow) go()
    await page.waitForTimeout(1500)
    check(await comes(page, () => !window.openCodeBot.device.sim._moving), 'both are done with')
    check((await page.evaluate(() => window.__placed)) === 1, 'and the robot is in the last one chosen')
    await close()
  },

  async 'A mission names its room before the picture has its code'() {
    const { page, close } = await fresh('?device=loopback&board=codebot')
    let held = null
    await page.context().route(/assets\/view-[^/]*\.js/, async (route) => {
      await new Promise((go) => (held = go))
      await route.continue().catch(() => {})
    })
    await connect(page, '#btn-sim', { leave: true })
    for (let i = 0; i < 400 && !held; i++) await page.waitForTimeout(50)
    // as the app does for a mission's `sim` (startSim)
    const early = await page.evaluate(() => {
      const { sim } = window.openCodeBot.device
      sim.setRoom('classroom')
      return !sim.view
    })
    held?.()
    await isUp(page)
    const now = await page.evaluate(() => ({ menu: document.querySelector('.sim-room').value, room: window.openCodeBot.device.sim.room, drawn: window.openCodeBot.device.sim.view.roomId }))
    check(early && now.menu === 'classroom' && now.room === 'classroom' && now.drawn === 'classroom', `the picture is of that room, as the menu and the robot are (${JSON.stringify(now)})`)
    await close()
  },

  async 'A layout file that names no room there is'() {
    const { page, close } = await fresh('?device=sim&board=codebot')
    await isUp(page)
    const before = await page.inputValue('.sim-room')
    await page.click('.sim-props-btn')
    await page.click('.sim-props-tab[data-tab="saved"]')
    for (const room of ['attic', 'constructor']) {
      const file = { format: 1, kind: 'sim-environment', name: `In ${room}`, room, board: 'codebot', props: [] }
      await page.setInputFiles('.sim-props-import input', { name: 'room.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) })
      await comes(page, (name) => document.querySelector('.sim-props-status').textContent.includes(name), file.name)
      await page.waitForTimeout(300) // some frames
      const now = await page.evaluate(() => ({ menu: document.querySelector('.sim-room').value, room: window.openCodeBot.device.sim.room, drawn: window.openCodeBot.device.sim.view.roomId, says: document.querySelector('.sim-props-status').textContent }))
      check(now.menu === before && now.room === null && now.drawn === before && now.says.includes(file.name), `"${room}": its props are laid in the room the board is in (${JSON.stringify(now)})`)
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
        const saw = n === 1 ? '' : `; the board ${await state(page)}, the terminal ${JSON.stringify(await page.evaluate(() => window.__out.slice(-400)))}`
        check(was === 'connecting' && busy === 'true' && shows && free && n === 1, `${how} gives up a Run ${what} (${was}; Run busy ${busy}, Stop shown ${shows}, then free ${free}): it ran only when Run was pressed again (${n}${saw})`)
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
