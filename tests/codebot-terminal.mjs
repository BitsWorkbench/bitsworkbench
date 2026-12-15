/**
 * What the terminal shows of a CodeBot on USB, against a board that answers as
 * CircuitPython really does (tests/fixtures/circuitpython-board.mjs), with no
 * hardware and no browser. From Kathy's checks on real CodeBots (Dec 15 2026):
 * the student sees their own program's words, never the app's.
 *
 * Checked: Stop shows no KeyboardInterrupt traceback and no park line, and
 * ends at a prompt, with the Files panel open too (it lists the board's files
 * once the board is at rest, and must not cut in while Stop is under way);
 * connecting to a board running its own program shows neither; Run and Copy
 * to the board show none of the raw REPL ("raw REPL; CTRL-B to exit", the OKs)
 * nor the soft reboot's words, only the program's output; and a park answered
 * late, after its wait is over, still never shows its line.
 */
globalThis.localStorage ??= { getItem: () => null, setItem: () => {} }

const { DeviceManager } = await import('../src/device/device-manager.js')
const { CircuitPythonBoard } = await import('./fixtures/circuitpython-board.mjs')

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${name}${ok || !detail ? '' : `: ${detail}`}`)
  if (!ok) failures++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 5000) => {
  for (let i = 0; i < ms / 10; i++) {
    if (fn()) return true
    await sleep(10)
  }
  return false
}
/** Resolves with the promise's value, or 'timed out' after `ms`. */
const within = (promise, ms) => Promise.race([promise, sleep(ms).then(() => 'timed out')])

const APP_WORDS = /Traceback|KeyboardInterrupt|exec\(|motors|botcore|raw REPL|OK|soft reboot|Auto-reload|Press any key|Code done running|output:/

/** A CodeBot on USB. `filesPanel`: the Files panel is open, and lists the board's files whenever it comes to rest. */
function connect({ running = false, filesPanel = false } = {}) {
  const manager = new DeviceManager()
  const board = new CircuitPythonBoard((bytes) => manager._onBytes(bytes))
  manager.link = { supported: true, isOpen: true, anyPort: true, send: async (data) => board.receive(data) }
  manager.repl.link = manager.link
  const shown = { text: '' }
  manager.addEventListener('data', (e) => (shown.text += new TextDecoder('latin1').decode(e.detail)))
  const listings = []
  if (filesPanel) {
    let last = manager.state
    manager.addEventListener('state', () => {
      const was = last
      last = manager.state
      if (was !== 'ready' && manager.state === 'ready') setTimeout(() => manager.listFiles().then((l) => listings.push(l)))
    })
  }
  if (running) board.runMain('')
  manager._onConnected('codebot')
  return { manager, board, shown, listings }
}

const settled = (c) => until(() => c.manager.state === 'ready' && !c.manager._parking && !c.manager.busy && !c.manager._filesJob)

console.log('Connecting to a CodeBot running its own program')
{
  const c = connect({ running: true, filesPanel: true })
  check('it is stopped, and ready', await settled(c), c.manager.state)
  await sleep(300)
  check('the terminal shows none of it', !APP_WORDS.test(c.shown.text), JSON.stringify(c.shown.text))
  check('and ends at a prompt', c.shown.text.endsWith('>>> '), JSON.stringify(c.shown.text.slice(-30)))
  c.manager._clearBootTimers()
}

console.log('Run')
{
  const c = connect()
  await settled(c)
  await sleep(300)
  let from = c.shown.text.length
  c.board.main = 'Press BTN-0 to go\r\n'
  check('the program goes on', await c.manager.run('print("Press BTN-0 to go")\n'))
  await until(() => /Press BTN-0 to go/.test(c.shown.text.slice(from)), 6000)
  const run = c.shown.text.slice(from)
  check('its output shows', /Press BTN-0 to go/.test(run), JSON.stringify(run))
  check('and nothing of the raw REPL or the soft reboot', !APP_WORDS.test(run), JSON.stringify(run))

  console.log('Stop, while it runs, with the Files panel open')
  let last = c.manager.state
  const listings = []
  c.manager.addEventListener('state', () => {
    const was = last
    last = c.manager.state
    if (was !== 'ready' && c.manager.state === 'ready') setTimeout(() => c.manager.listFiles().then((l) => listings.push(l)))
  })
  from = c.shown.text.length
  const stopped = await within(c.manager.stop(), 8000)
  check('Stop finishes, and stops it', stopped === true, String(stopped))
  await settled(c)
  await sleep(300)
  const stop = c.shown.text.slice(from)
  check('no traceback and no park line show', !APP_WORDS.test(stop), JSON.stringify(stop))
  check('it ends at a prompt', stop.endsWith('>>> '), JSON.stringify(stop))
  check('the motors were parked', c.board.lines.some((l) => /motors\.enable\(False\)/.test(l)), JSON.stringify(c.board.lines))
  check('the files were listed after it', listings.length >= 1 && listings.every(Boolean), JSON.stringify(listings))
  c.manager._clearBootTimers()
}

console.log('Copy to the board (a library file)')
{
  const c = connect()
  await settled(c)
  await sleep(300)
  const from = c.shown.text.length
  check('the file is written', await c.manager.writeFile('my_library.py', 'def hello():\n    print("hi")\n'))
  await sleep(300)
  check('it is on the board', /def hello/.test(c.board.files['my_library.py'] || ''), JSON.stringify(c.board.files))
  const copy = c.shown.text.slice(from)
  check('the terminal shows nothing of the raw REPL', !APP_WORDS.test(copy), JSON.stringify(copy))
  c.manager._clearBootTimers()
}

console.log('Stop keeps what the program said as it ended')
{
  const c = connect()
  await settled(c)
  await sleep(300)
  c.board.main = 'Running\r\n'
  c.board.goodbye = 'Bye from finally\r\n'
  await c.manager.run('print("Running")\n')
  await until(() => /Running/.test(c.shown.text), 6000)
  const from = c.shown.text.length
  await c.manager.stop()
  await settled(c)
  const stop = c.shown.text.slice(from)
  check('its goodbye shows', /Bye from finally/.test(stop), JSON.stringify(stop))
  check('and nothing of Stop', !APP_WORDS.test(stop), JSON.stringify(stop))
  check('then a prompt', stop.endsWith('>>> '), JSON.stringify(stop))
  c.manager._clearBootTimers()
}

console.log('Copy to the board, when the prompt after it comes in a later read')
{
  const c = connect()
  await settled(c)
  await sleep(300)
  c.board.splitReplies = true
  const from = c.shown.text.length
  check('the file is written', await c.manager.writeFile('my_library.py', 'x = 1\n'))
  await sleep(300)
  const copy = c.shown.text.slice(from)
  check('no banner or prompt shows after it', !/FiriaLabs|>>>/.test(copy) && !APP_WORDS.test(copy), JSON.stringify(copy))
  c.manager._clearBootTimers()
}

console.log('Stop while Run is still sending the program, with the Files panel open')
{
  const c = connect({ filesPanel: true })
  await settled(c)
  await sleep(300)
  c.board.rawDelay = 150
  const listedBefore = c.listings.length
  const run = c.manager.run('print("never")\n')
  await sleep(250)
  let busyListing = false
  const watch = setInterval(() => {
    if (c.manager._stopping && c.manager._filesJob) busyListing = true
  }, 5)
  const stopped = await within(c.manager.stop(), 8000)
  clearInterval(watch)
  await within(run, 4000)
  check('Stop finishes, and stops it', stopped === true, String(stopped))
  check('no listing of the files cuts in while it stops', !busyListing)
  check('the board is at rest after', await settled(c), c.manager.state)
  check('and the files are listed then', await until(() => c.listings.length > listedBefore && c.listings.every(Boolean)), JSON.stringify(c.listings))
  c.manager._clearBootTimers()
}

console.log('Stop while Run waits for the debugger to start the program')
{
  const c = connect({ filesPanel: true })
  await settled(c)
  await sleep(300)
  c.board.debugger = true
  const sent = []
  const send = c.manager.link.send
  c.manager.link.send = async (data) => {
    sent.push(typeof data === 'string' ? data : String.fromCharCode(...data))
    return send(data)
  }
  const listedBefore = c.listings.length
  const run = c.manager.run('print("never")\n')
  await until(() => c.board.mode === 'debug', 6000)
  const from = sent.length
  let busyListing = false
  const watch = setInterval(() => {
    if (c.manager._stopping && c.manager._filesJob) busyListing = true
  }, 5)
  const stopped = await within(c.manager.stop(), 8000)
  clearInterval(watch)
  check('Stop finishes, and stops it', stopped === true, String(stopped))
  check('Run does not carry on: no go to the debugger after Stop', !sent.slice(from).includes('c\r'), JSON.stringify(sent.slice(from)))
  check('and says it did not start', (await within(run, 4000)) === false)
  check('no listing of the files cuts in while it stops', !busyListing)
  check('the board is at rest after', await settled(c), c.manager.state)
  check('and the files are listed then', await until(() => c.listings.length > listedBefore), JSON.stringify(c.listings))
  c.manager._clearBootTimers()
}

console.log('Stop while a file is being copied to the board')
{
  const c = connect({ filesPanel: true })
  await settled(c)
  await sleep(300)
  c.board.rawDelay = 150
  const notices = []
  c.manager.addEventListener('notice', (e) => notices.push(e.detail))
  const copy = c.manager.writeFile('my_library.py', 'x = 1\n')
  await sleep(250)
  let busyListing = false
  const watch = setInterval(() => {
    if (c.manager._stopping && c.manager._filesJob) busyListing = true
  }, 5)
  const stopped = await within(c.manager.stop(), 8000)
  clearInterval(watch)
  await within(copy, 4000)
  check('Stop finishes', stopped === true, String(stopped))
  check('no listing of the files cuts in while it stops', !busyListing)
  check('and no error is shown for the copy Stop ended', !notices.some((n) => n.kind === 'error'), JSON.stringify(notices))
  check('the board is at rest after', await settled(c), c.manager.state)
  c.manager._clearBootTimers()
}

console.log('A park answered late, after its wait is over')
{
  const c = connect()
  await settled(c)
  await sleep(300)
  const from = c.shown.text.length
  // The board takes the park line in, and says it back only once the park
  // has stopped waiting for it.
  const receive = c.board.receive.bind(c.board)
  c.board.receive = (data) => {
    const text = typeof data === 'string' ? data : String.fromCharCode(...data)
    if (text.includes('motors.enable')) setTimeout(() => receive(data), 2600)
    else receive(data)
  }
  c.manager.parkActuators()
  await sleep(3200)
  const late = c.shown.text.slice(from)
  check('its line never shows', !/exec\(|motors|botcore/.test(late), JSON.stringify(late))
  c.manager._clearBootTimers()
}

if (failures) {
  console.error(`\n${failures} failed`)
  process.exit(1)
}
console.log('\nAll good.')
process.exit(0)
