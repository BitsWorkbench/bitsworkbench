/**
 * A MicroPython / CircuitPython board (the generic target), with no hardware
 * and no browser: the DeviceManager against a scripted board that speaks the
 * REPL as MicroPython and CircuitPython do (the friendly prompt, Ctrl-B's
 * banner, and the raw REPL: OK, output, EOT, error, EOT, `>`).
 *
 * Checked: the board's banner sets the flavor; Run sends the program through
 * the raw REPL and writes no file; the terminal shows the program's output
 * and none of the raw REPL's markers; an error names its line; Stop ends a
 * program that runs forever; a long program arrives whole; and a file that
 * cannot be written on a read-only drive says why.
 */
globalThis.localStorage ??= { getItem: () => null, setItem: () => {} }

const { DeviceManager } = await import('../src/device/device-manager.js')
const { genericFlavor, setGenericFlavor } = await import('../src/device/flavor.js')
const { t } = await import('../src/i18n/index.js')

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${name}${ok || !detail ? '' : `: ${detail}`}`)
  if (!ok) failures++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 3000) => {
  for (let i = 0; i < ms / 10; i++) {
    if (fn()) return true
    await sleep(10)
  }
  return false
}

const BANNER = {
  micropython: 'MicroPython v1.24.1 on 2024-11-29; Raspberry Pi Pico with RP2040\r\nType "help()" for more information.',
  circuitpython: 'Adafruit CircuitPython 9.2.1 on 2024-11-20; Raspberry Pi Pico with rp2040',
}

/** A board's REPL, as far as the app uses it. */
class FakeBoard {
  constructor(manager, flavor, { readOnly = false } = {}) {
    this.manager = manager
    this.flavor = flavor
    this.readOnly = readOnly
    this.mode = 'friendly' // 'friendly' | 'raw' | 'running'
    this.code = ''
    this.received = '' // everything the app sent
    this.programs = [] // every program the raw REPL ran
    this.pendingB = false
    this.softResets = 0 // Ctrl-D at the friendly prompt
  }

  say(text) {
    setTimeout(() => this.manager._onBytes(new TextEncoder().encode(text)), 1)
  }

  receive(data) {
    const text = typeof data === 'string' ? data : new TextDecoder().decode(data)
    this.received += text
    for (const ch of text) this.char(ch)
  }

  char(ch) {
    if (this.mode === 'busy') {
      // Its own main.py or code.py, running since it started: only Ctrl-C reaches it.
      if (ch === '\x03') {
        this.mode = 'friendly'
        this.say('\r\nTraceback (most recent call last):\r\n  File "code.py", line 3, in <module>\r\nKeyboardInterrupt: \r\n>>> ')
      }
      return
    }
    if (this.mode === 'running') {
      if (ch === '\x03') {
        this.say('\x04Traceback (most recent call last):\r\n  File "<stdin>", line 2, in <module>\r\nKeyboardInterrupt: \r\n\x04>')
        this.mode = 'raw'
        if (this.pendingB) this.char('\x02')
      } else if (ch === '\x02') {
        this.pendingB = true // waits in the input buffer until the program ends
      }
      return
    }
    if (this.mode === 'raw') {
      if (ch === '\x02') {
        this.pendingB = false
        this.mode = 'friendly'
        this.say(`\r\n${BANNER[this.flavor]}\r\n>>> `)
      } else if (ch === '\x04') {
        this.exec(this.code)
        this.code = ''
      } else if (ch !== '\x03' && ch !== '\x01') {
        this.code += ch
      }
      return
    }
    // friendly
    if (ch === '\x01') {
      this.mode = 'raw'
      this.say('raw REPL; CTRL-B to exit\r\n>')
    } else if (ch === '\x02') {
      this.say(`\r\n${BANNER[this.flavor]}\r\n>>> `)
    } else if (ch === '\x03' || ch === '\r') {
      this.say('\r\n>>> ')
    } else if (ch === '\x04') {
      this.softResets++
      this.say('\r\nsoft reboot\r\n>>> ')
    }
  }

  /** Run what the raw REPL was given: just enough Python for these checks. */
  exec(code) {
    if (/^fd=open\(/.test(code)) {
      this.say(this.readOnly
        ? 'OK\x04Traceback (most recent call last):\r\n  File "<stdin>", line 1, in <module>\r\nOSError: [Errno 30] Read-only filesystem\r\n\x04>'
        : 'OK\x04\x04>')
      return
    }
    if (/^(w=fd\.write|w\(|fd\.close|try:)/.test(code)) {
      this.say('OK\x04\x04>')
      return
    }
    this.programs.push(code)
    if (/while True/.test(code)) {
      this.say('OK')
      this.mode = 'running'
      return
    }
    // A call into a library that raises there: its frame is the innermost.
    if (/helper\.boom\(\)/.test(code)) {
      const line = code.split('\n').findIndex((l) => l.includes('helper.boom()')) + 1
      this.say(`OK\x04Traceback (most recent call last):\r\n  File "<stdin>", line ${line}, in <module>\r\n  File "/lib/helper.py", line 42, in boom\r\nValueError: deep\r\n\x04>`)
      return
    }
    const raised = /raise (\w+)\("([^"]*)"\)/.exec(code)
    const out = [...code.matchAll(/print\("([^"]*)"\)/g)].map((m) => `${m[1]}\r\n`).join('')
    if (raised) {
      const line = code.split('\n').findIndex((l) => l.includes('raise')) + 1
      this.say(`OK${out}\x04Traceback (most recent call last):\r\n  File "<stdin>", line ${line}, in <module>\r\n${raised[1]}: ${raised[2]}\r\n\x04>`)
    } else {
      this.say(`OK${out}\x04\x04>`)
    }
  }
}

/** A DeviceManager on a fake board, connected and at its prompt (or `busy` with its own program). */
async function connected(flavor, options = {}) {
  const manager = new DeviceManager()
  const board = new FakeBoard(manager, flavor, options)
  manager.link = { supported: true, isOpen: true, anyPort: true, send: async (data) => board.receive(data) }
  manager.repl.link = manager.link
  const shown = []
  const states = []
  const errors = []
  const notices = []
  manager.addEventListener('data', (e) => shown.push(new TextDecoder().decode(e.detail)))
  manager.addEventListener('state', (e) => states.push(e.detail))
  manager.addEventListener('program-error', (e) => errors.push(e.detail))
  manager.addEventListener('notice', (e) => notices.push(e.detail))
  manager._onConnected('generic')
  if (options.busy) board.mode = 'busy'
  else board.say('>>> ')
  return { manager, board, shown, states, errors, notices, text: () => shown.join('') }
}

for (const flavor of ['micropython', 'circuitpython']) {
  console.log(`A ${flavor} board`)
  setGenericFlavor(flavor === 'micropython' ? 'circuitpython' : 'micropython')
  const b = await connected(flavor)

  check('its banner sets the flavor', await until(() => genericFlavor() === flavor), genericFlavor())
  check('the manager knows it by the generic id', b.manager.targetId === 'generic')

  b.shown.length = 0
  const ok = await b.manager.run('print("hi")\nprint("there")\n')
  check('Run starts the program', ok === true)
  check('it ran from the raw REPL', b.board.programs.at(-1) === 'print("hi")\nprint("there")\n', JSON.stringify(b.board.programs))
  check('and wrote no file', !/open\(|main\.py|code\.py/.test(b.board.received), b.board.received)
  check('it ends at the friendly prompt', await until(() => b.board.mode === 'friendly' && b.manager.state === 'ready'), `${b.board.mode} ${b.manager.state}`)
  const shown = b.text()
  check('the terminal shows its output', shown.includes('hi\r\nthere\r\n'), JSON.stringify(shown))
  check('and none of the raw REPL', !/\x04|raw REPL|OK/.test(shown), JSON.stringify(shown))
  check('the state says it finished', b.states.some((s) => s.message === t('usb.finished')))

  await b.manager.run('x = 1\nraise ValueError("boom")\n')
  check('an error is reported with its line', await until(() => b.errors.length === 1) && b.errors[0].name === 'ValueError' && b.errors[0].line === 2, JSON.stringify(b.errors))
  await until(() => b.board.mode === 'friendly')

  // Raised inside a library the program called: the line is the program's call, not the library's.
  await b.manager.run('import helper\nx = 1\nhelper.boom()\n')
  check('an error raised in a library is reported at the program\'s line', await until(() => b.errors.length === 2) && b.errors[1].line === 3, JSON.stringify(b.errors))
  await until(() => b.board.mode === 'friendly')

  const errorsBefore = b.errors.length
  await b.manager.run('while True:\n    pass\n')
  check('a forever program is running', await until(() => b.manager.state === 'running'), b.manager.state)
  const stopped = await b.manager.stop()
  check('Stop gets back to the prompt', stopped && b.board.mode === 'friendly' && b.manager.state === 'ready', `${stopped} ${b.board.mode} ${b.manager.state}`)
  check('and the Stop is not an error', b.errors.length === errorsBefore)

  const long = Array.from({ length: 120 }, (_, i) => `print("line ${i} of a long program")`).join('\n') + '\n'
  await b.manager.run(long)
  check('a long program arrives whole', b.board.programs.at(-1) === long, `${b.board.programs.at(-1)?.length} of ${long.length}`)
  await until(() => b.board.mode === 'friendly')
}

console.log('Stop while a long program is still being sent')
{
  const b = await connected('micropython')
  await until(() => b.manager.state === 'ready')
  const ran = b.board.programs.length
  const long = Array.from({ length: 300 }, (_, i) => `print("line ${i} of a long program")`).join('\n') + '\n'
  const running = b.manager.run(long)
  await sleep(40)
  const stopped = await b.manager.stop()
  const result = await running
  await sleep(100)
  check('Run gives way', result === false)
  check('Stop gets back to the prompt', stopped && b.board.mode === 'friendly', `${stopped} ${b.board.mode}`)
  check('nothing more is sent, and the board is not reset', b.board.softResets === 0 && b.board.programs.length === ran, `${b.board.softResets} resets, ${b.board.programs.length - ran} programs`)
  check('no stray line reached its prompt', !/line 2\d\d of a long/.test(b.board.received.slice(b.board.received.lastIndexOf('\x02'))), '')
}

console.log('A CircuitPython board busy with its own program when connected')
{
  setGenericFlavor('micropython')
  const b = await connected('circuitpython', { busy: true })
  await sleep(50)
  check('it has not said which it is', genericFlavor() === 'micropython')
  await b.manager.identify()
  check('asked before Run, it says CircuitPython', genericFlavor() === 'circuitpython', genericFlavor())
}

console.log('A board running its own program when it connects, left alone')
{
  const b = await connected('micropython', { busy: true })
  check('nothing is sent to it at first', !b.board.received.includes('\x03'))
  check('quiet so long, its program is stopped with Ctrl-C', await until(() => b.board.received.includes('\x03'), 4000), JSON.stringify(b.board.received))
  check('and it is ready at its prompt, with no Stop pressed', await until(() => b.board.mode === 'friendly' && b.manager.state === 'ready', 3000), `${b.board.mode} ${b.manager.state}`)
  check('the terminal shows the prompt', b.text().includes('>>> '), JSON.stringify(b.text()))
  check('the interrupt is not a program error', b.errors.length === 0, JSON.stringify(b.errors))
}

console.log('A CodeX that boots as it connects, then runs its main.py')
{
  const manager = new DeviceManager()
  const board = new FakeBoard(manager, 'micropython')
  manager.link = { supported: true, isOpen: true, anyPort: true, send: async (data) => board.receive(data) }
  manager.repl.link = manager.link
  manager._onConnected('codex')
  board.mode = 'busy'
  board.say('FiriaLabs IoT Python 3.2.1 on 2024-05-01; CodeX with ESP32S3\r\n')
  check('its firmware is known from the banner', await until(() => !!manager.firmware), JSON.stringify(manager.firmware))
  check('its program is stopped with Ctrl-C after the wait', await until(() => board.received.includes('\x03'), 4000), JSON.stringify(board.received))
  check('and it is ready at its prompt', await until(() => board.mode === 'friendly' && manager.state === 'ready', 3000), `${board.mode} ${manager.state}`)
}

console.log('A CircuitPython drive the computer has')
{
  const b = await connected('circuitpython', { readOnly: true })
  await until(() => b.manager.state === 'ready')
  const ok = await b.manager.writeFile('helpers.py', 'x = 1\n')
  check('a file is not written', ok === false)
  check('and the student is told why', b.notices.some((n) => n.detail === t('usb.readOnlyDetail')), JSON.stringify(b.notices))
  check('the board is back at its prompt', await until(() => b.board.mode === 'friendly'), b.board.mode)
}

if (failures) {
  console.error(`\n${failures} failed`)
  process.exit(1)
}
console.log('\nAll good.')
process.exit(0)
