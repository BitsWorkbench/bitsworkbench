/**
 * What the terminal shows while a file or a program is sent to a board, with
 * no hardware and no browser: the DeviceManager against a scripted board that
 * answers as CircuitPython does (raw REPL: "OK", output, EOT, error, EOT, ">").
 *
 * Checked: none of the upload's own bytes reach the terminal, whatever size
 * the serial reads come in; all that the program prints does, "OK" and ">"
 * and "raw REPL" included; an upload that fails, is stopped or loses its cable
 * says so, and the terminal works afterwards.
 */
globalThis.localStorage ??= { getItem: () => null, setItem: () => {} }
console.error = () => {} // the manager logs the failures made here on purpose

const { DeviceManager } = await import('../src/device/device-manager.js')
const { t } = await import('../src/i18n/index.js')

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${name}${ok || !detail ? '' : `: ${detail}`}`)
  if (!ok) failures++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 4000) => {
  for (let i = 0; i < ms / 5; i++) {
    if (fn()) return true
    await sleep(5)
  }
  return false
}

const BANNER = 'Adafruit CircuitPython 9.2.1 on 2026-11-12; Test board with ESP32S3'
const FULL = 'Traceback (most recent call last):\r\n  File "<stdin>", line 1, in <module>\r\nOSError: 28'
// What a Firia Labs board says of its own restart, before main.py's first word.
const RESTART = '\r\nsoft reboot\r\n\r\nmain.py output:\r\n'
const INTERRUPTED = 'Traceback (most recent call last):\r\n  File "main.py", line 4, in <module>\r\nKeyboardInterrupt: '
// A program that prints everything the upload says, and a character cut by any split.
const TRICKY = 'OK\r\n>\r\nOK>OK>OK>\r\nraw REPL; CTRL-B to exit\r\n>OK\r\n>> é 💚 done\r\n'
// The upload's own bytes. (A traceback's "<module>" is the program's.)
const NOISE = /raw REPL|OK|\x04|(?<![>e])>(?!>> )/

class Board {
  /** @param {{joined: boolean, read: number, prints: string, goodbye: string, fullAt: number, silentAt: number, forever: boolean, lag: number}} opts */
  constructor(manager, { joined = false, read = 64, prints = TRICKY, goodbye = '', fullAt = -1, silentAt = -1, forever = false, lag = 0 } = {}) {
    Object.assign(this, { manager, joined, read, prints, goodbye, fullAt, silentAt, forever, lag })
    this.mode = 'friendly'
    this.line = ''
    this.files = []
    this.writes = 0
    this.out = []
    this.gone = false
    /** Called with each step of an upload as the board reaches it: 'raw', then 'write 0', 'write 1'... */
    this.onStep = null
  }

  /** Bytes go out in reads of `read`, in order, `lag` ms after what they answer. */
  say(text) {
    if (this.lag) setTimeout(() => this.put(text), this.lag)
    else this.put(text)
  }

  put(text) {
    const bytes = new TextEncoder().encode(text)
    for (let i = 0; i < bytes.length; i += this.read) this.out.push(bytes.slice(i, i + this.read))
    this.pump()
  }

  pump() {
    if (this.pumping) return
    this.pumping = true
    const next = () => {
      if (!this.out.length || this.gone) return (this.pumping = false)
      this.manager._onBytes(this.joined ? Uint8Array.from(this.out.splice(0).flatMap((b) => [...b])) : this.out.shift())
      setImmediate(next)
    }
    setImmediate(next)
  }

  receive(data) {
    if (this.deaf) return
    const text = typeof data === 'string' ? data : new TextDecoder().decode(data)
    for (const ch of text) this.char(ch)
  }

  char(ch) {
    if (this.mode === 'running') {
      if (ch === '\x03' && this.fromRaw) {
        this.fromRaw = false
        this.mode = 'raw'
        this.say(`\x04${INTERRUPTED}\r\n\x04>`)
      } else if (ch === '\x03') {
        this.mode = 'friendly'
        this.say(`${this.goodbye}${INTERRUPTED}\r\n>>> `)
      }
    } else if (this.mode === 'raw') {
      if (ch === '\x02') {
        this.mode = 'friendly'
        this.line = ''
        this.say(`\r\n${BANNER}\r\n>>> `)
      } else if (ch === '\x03') this.line = ''
      else if (ch === '\x04') {
        const line = this.line
        this.line = ''
        this.exec(line)
      } else this.line += ch
    } else if (ch === '\x01') {
      this.mode = 'raw'
      setImmediate(() => this.onStep?.('raw'))
      this.say('raw REPL; CTRL-B to exit\r\n>')
    } else if (ch === '\x02') this.say(`\r\n${BANNER}\r\n>>> `)
    else if (ch === '\x03' || ch === '\r') this.say('\r\n>>> ')
    else if (ch === '\x04') {
      if (this.forever) this.mode = 'running'
      this.say(`${RESTART}${this.prints}${this.forever ? '' : '\r\nCode done running.\r\n>>> '}`)
    } else this.say(ch) // echo
  }

  exec(line) {
    const opened = /^fd=open\("([^"]+)"/.exec(line)
    if (opened) this.files.push({ name: opened[1], text: '' })
    const write = /^w\('''([\s\S]*)'''\.encode/.exec(line)
    if (write) {
      const n = this.writes++
      setImmediate(() => this.onStep?.(`write ${n}`))
      if (n === this.silentAt) return
      if (n === this.fullAt) return this.say(`OK\x04${FULL}\r\n\x04>`)
      this.files.at(-1).text += write[1].replace(/\\x5c/g, '\\').replace(/\\'/g, "'")
    }
    if (opened || write || /^(w=|fd\.close|try:)/.test(line)) return this.say('OK\x04\x04>')
    if (this.forever) {
      this.mode = 'running'
      this.fromRaw = true
      return this.say(`OK${this.prints}`)
    }
    this.say(`OK${this.prints}\x04\x04>`) // a program, run from here (the generic board)
  }
}

async function connected(opts = {}, id = 'codeair') {
  const manager = new DeviceManager()
  const board = new Board(manager, opts)
  manager.link = { supported: true, isOpen: true, anyPort: id === 'generic', send: async (data) => { if (!board.gone) board.receive(data) } }
  manager.repl.link = manager.link
  const shown = []
  const notices = []
  const errors = []
  manager.addEventListener('data', (e) => shown.push(...e.detail))
  manager.addEventListener('notice', (e) => notices.push(e.detail))
  manager.addEventListener('program-error', (e) => errors.push(e.detail))
  manager._onConnected(id)
  // Connecting is not what is tested here: its prompt comes in one read.
  const read = board.read
  board.read = 64
  board.say('>>> ')
  await until(() => manager.state === 'ready')
  board.read = read
  await sleep(60)
  shown.length = 0
  const text = () => new TextDecoder().decode(Uint8Array.from(shown))
  const pull = () => {
    board.gone = true
    manager.link.isOpen = false
    manager._onDisconnected()
  }
  return { manager, board, notices, errors, text, pull, clear: () => (shown.length = 0) }
}

const LONG = Array.from({ length: 200 }, (_, i) => `print('line ${i}: OK > \\\\')`).join('\n') + '\n'

console.log('Run on a Firia Labs board')
for (const read of [1, 2, 3, 7, 64, 4096]) {
  const b = await connected({ read })
  const ok = await b.manager.run(LONG)
  await until(() => b.text().endsWith('Code done running.\r\n>>> '))
  // The upload and the restart are the app's: only the program is left.
  check(`reads of ${read}: nothing shows but all the program prints, byte for byte`, ok && b.text() === `${TRICKY}\r\nCode done running.\r\n>>> `, JSON.stringify(b.text()))
  check(`reads of ${read}: the file arrives whole`, b.board.files.at(-1).name === 'main.py' && b.board.files.at(-1).text === LONG)
}

console.log('Answers that come together, in one read')
for (const id of ['codeair', 'codex', 'codebot', 'generic']) {
  const b = await connected({ joined: true }, id)
  const ok = await b.manager.run('print("x")\n')
  await until(() => b.text().endsWith('>>> '))
  check(`${id}: no prompt shows before the program's first word`, ok && b.text().startsWith(TRICKY), JSON.stringify(b.text().slice(0, 60)))
}

console.log('Run on a MicroPython / CircuitPython board')
for (const read of [1, 5, 4096]) {
  const b = await connected({ read }, 'generic')
  await b.manager.run('print("x")\n')
  await until(() => b.board.mode === 'friendly' && b.text().endsWith('>>> '))
  const at = b.text().indexOf(TRICKY)
  check(`reads of ${read}: all the program prints shows`, at >= 0, JSON.stringify(b.text()))
  check(`reads of ${read}: and nothing of the upload`, !NOISE.test(b.text().slice(0, at)) && !NOISE.test(b.text().slice(at + TRICKY.length)), JSON.stringify(b.text()))
}

console.log('Files, then Run')
{
  const b = await connected()
  check('the first file is saved', await b.manager.writeFile('one.py', LONG))
  await sleep(40)
  b.clear()
  check('and the next', await b.manager.writeFile('two.py', 'x = 1\n'))
  await sleep(40)
  check('which shows nothing at all', b.text() === '', JSON.stringify(b.text()))
  await b.manager.run('print(1)\n')
  await until(() => b.text().endsWith('Code done running.\r\n>>> '))
  check('Run after them shows the program, and not the restart', b.text().startsWith(TRICKY), JSON.stringify(b.text().slice(0, 80)))
  b.clear()
  b.manager.sendRaw('a')
  await sleep(40)
  check('typing shows again', b.text() === 'a', JSON.stringify(b.text()))
}

console.log('A program running when Run is pressed')
{
  const b = await connected({ forever: true, prints: 'tick\r\n', goodbye: 'Bye from finally\r\n' })
  await b.manager.run('while True: pass\n')
  await until(() => b.text().includes('tick'))
  b.clear()
  await b.manager.run('while True: pass\n')
  await until(() => b.text().includes('tick'))
  check('its last words still show', b.text().startsWith('Bye from finally'), JSON.stringify(b.text()))
  check('but not the traceback of being stopped, which is the app\'s doing', !b.text().includes('KeyboardInterrupt'), JSON.stringify(b.text()))
  check('and nothing of the upload', !NOISE.test(b.text()), JSON.stringify(b.text()))
}

console.log('A board with no room left')
for (const [what, call, title] of [
  ['Run', (m) => m.run(LONG), 'usb.loadFailedTitle'],
  ['a file', (m) => m.writeFile('big.py', LONG), 'usb.saveFailedTitle'],
]) {
  const b = await connected({ fullAt: 2, read: 3 })
  const ok = await call(b.manager)
  await sleep(60)
  check(`${what}: it fails`, ok === false)
  check(`${what}: the message gives the board's reason`, b.notices.length === 1 && b.notices[0].title === t(title, { file: 'big.py' }) && b.notices[0].detail === 'OSError: 28', JSON.stringify(b.notices))
  check(`${what}: its error is in the terminal`, b.text().includes(FULL), JSON.stringify(b.text()))
  check(`${what}: with nothing of the upload`, !NOISE.test(b.text().replace(FULL, '')), JSON.stringify(b.text()))
  check(`${what}: not called the student's error`, b.errors.length === 0, JSON.stringify(b.errors))
  check(`${what}: back at the prompt`, b.board.mode === 'friendly' && b.text().endsWith('>>> '), `${b.board.mode} ${JSON.stringify(b.text())}`)
  b.clear()
  b.manager.sendRaw('q')
  await sleep(30)
  check(`${what}: and typing shows`, b.text() === 'q', JSON.stringify(b.text()))
}

console.log('Stopped partway')
for (const [what, stop] of [
  ['Stop', (m) => m.stop()],
  ['Ctrl-C in the terminal', (m) => m.sendRaw('\x03')],
]) {
  // At each step, on the spot and a few reads later (the reply half in).
  for (const at of ['raw', 'write 0', 'write 3', 'write 5']) {
    for (const reads of [0, 2, 9]) {
      const name = `${what} at ${at}, ${reads} reads on`
      const b = await connected({ read: 2 })
      let pressed = false
      b.board.onStep = async (step) => {
        if (step !== at || pressed) return
        pressed = true
        for (let i = 0; i < reads; i++) await new Promise((r) => setImmediate(r))
        b.manager.sendRaw('zzz')
        stop(b.manager)
      }
      const ran = await b.manager.run(LONG)
      await until(() => b.manager.state === 'ready' && !b.manager._gate)
      await sleep(30)
      check(`${name}: Run gives way`, pressed && ran === false)
      check(`${name}: nothing of the upload shows`, !NOISE.test(b.text()) && !b.text().includes('z'), JSON.stringify(b.text()))
      check(`${name}: at the prompt, no error`, b.board.mode === 'friendly' && b.notices.length === 0, `${b.board.mode} ${JSON.stringify(b.notices)}`)
      b.clear()
      await b.manager.run('print(1)\n')
      await until(() => b.text().endsWith('Code done running.\r\n>>> '))
      check(`${name}: the next Run works`, b.text().includes(TRICKY) && b.board.files.at(-1).text === 'print(1)\n', JSON.stringify(b.text()))
    }
  }
}

console.log('Ctrl-C twice, and at the start of an upload')
// A board that takes a moment to answer, as a real one does. The terminal is
// judged by typing in it: "Ready" alone says nothing of what it shows.
const types = async (b) => {
  await until(() => b.manager.state === 'ready' && !b.manager._gate)
  await sleep(4 * b.board.lag)
  b.clear()
  b.manager.sendRaw('q')
  await until(() => b.text() === 'q', 500)
  return b.text() === 'q'
}
const UPLOADS = [
  ['Run on a Firia Labs board', 'codeair', (m) => m.run(LONG)],
  ['Run on another board', 'generic', (m) => m.run(LONG)],
  ['a file', 'codeair', (m) => m.writeFile('big.py', LONG)],
]
const cancels = []
for (const lag of [15, 30]) {
  for (const [what, id, call] of UPLOADS) {
    for (const apart of [5, 20, 33, 60]) {
      cancels.push(async () => {
        const b = await connected({ lag }, id)
        const sending = call(b.manager)
        await sleep(3.5 * lag)
        b.manager.sendRaw('\x03')
        await sleep(apart)
        b.manager.sendRaw('\x03')
        const gaveWay = (await sending) === false
        check(`${what}, ${lag} ms to answer, pressed ${apart} ms apart: typing shows`, gaveWay && (await types(b)), JSON.stringify(b.text()))
      })
    }
    for (const after of [2, 10, lag + 5]) {
      cancels.push(async () => {
        const b = await connected({ lag }, id)
        await b.manager.writeFile('one.py', 'x = 1\n')
        const sending = call(b.manager)
        await sleep(after)
        b.manager.sendRaw('\x03')
        const gaveWay = (await sending) === false
        check(`${what}, ${lag} ms to answer, stopped ${after} ms into a second upload: typing shows`, gaveWay && (await types(b)), JSON.stringify(b.text()))
      })
    }
  }
}
await Promise.all(cancels.map((go) => go())) // mostly waiting
{
  const b = await connected({ lag: 15 })
  const sending = b.manager.run(LONG)
  await sleep(50)
  const first = b.manager.stop()
  await sleep(5)
  const both = await Promise.race([Promise.all([first, b.manager.stop()]), sleep(3000)])
  check('two Stops both end, and the last one stops the board', both?.[1] === true && (await sending) === false, JSON.stringify(both))
}

console.log('Run pressed before the board has answered Stop')
await Promise.all(
  [['a Firia Labs board', 'codeair'], ['another board', 'generic']].flatMap(([what, id]) =>
    [30, 150, 300].flatMap((lag) =>
      ['a program', 'an upload'].map(async (stopping) => {
        const b = await connected({ lag, forever: true, prints: 'tick\r\n' }, id)
        const first = b.manager.run(LONG)
        if (stopping === 'a program') {
          await first
          await until(() => b.text().includes('tick'))
        } else await sleep(2.5 * lag)
        const stop = b.manager.stop()
        await sleep(lag / 2)
        b.clear()
        const ran = await b.manager.run('while True: pass\n')
        const stopped = await Promise.race([stop, sleep(3000).then(() => 'hung')])
        await sleep(1500) // past the old Stop's next try, and its gate's last moment
        const name = `${what}, ${lag} ms to answer, stopping ${stopping}`
        check(`${name}: the new program runs on`, ran === true && b.board.mode === 'running' && b.manager.state === 'running', `${ran} ${b.board.mode} ${b.manager.state}`)
        check(`${name}: the old Stop is over`, stopped === false, String(stopped))
        check(`${name}: nothing of the upload shows`, b.text().includes('tick') && !NOISE.test(b.text()), JSON.stringify(b.text()))
      }),
    ),
  ),
)

console.log('A long upload soon after one stopped as it began')
{
  const b = await connected({ lag: 15 })
  await b.manager.writeFile('one.py', 'x = 1\n')
  const second = b.manager.run(LONG)
  await sleep(2)
  b.manager.sendRaw('\x03')
  await second
  await until(() => b.manager.state === 'ready')
  await sleep(120)
  b.clear()
  const keys = setInterval(() => b.manager.busy && b.manager.sendRaw('z'), 50)
  const longer = LONG.repeat(16) // longer to send than the stopped one's gate is kept
  await b.manager.run(longer)
  clearInterval(keys)
  await until(() => b.text().endsWith('Code done running.\r\n>>> '))
  check('nothing of it shows', b.text().startsWith(TRICKY), JSON.stringify(b.text().slice(0, 80)))
  check('and no key gets into the file', b.board.files.at(-1).text === longer)
}

console.log('A board that says nothing to Stop, and speaks later')
await Promise.all(UPLOADS.map(async ([what, id, call]) => {
  const b = await connected({ lag: 5 }, id)
  const sending = call(b.manager)
  await sleep(25)
  b.board.deaf = true
  const stopped = await b.manager.stop()
  await sending
  await sleep(1100)
  b.clear()
  b.board.say('hello from the board\r\n')
  await sleep(60)
  check(`${what}: what it says shows`, stopped === false && b.text() === 'hello from the board\r\n', JSON.stringify(b.text()))
}))

console.log('A file sent before the board has answered Stop, and it never does')
{
  const b = await connected({ forever: true, prints: 'tick\r\n' }, 'codebot')
  await b.manager.run(LONG)
  b.board.deaf = true
  const stop = b.manager.stop()
  await sleep(50)
  const saved = await b.manager.writeFile('one.py', 'x = 1\n')
  await stop
  check('the file is not saved, and a message says so', saved === false && b.notices.some((n) => n.title === t('usb.saveFailedTitle', { file: 'one.py' })), JSON.stringify(b.notices))
  check('Run can be pressed again', b.manager.state === 'ready' && !b.manager.busy, b.manager.state)
  b.board.deaf = false
  check('and works once the board answers', (await b.manager.run(LONG)) === true && b.board.files.at(-1).text === LONG)
}
{
  const b = await connected({ forever: true, prints: 'tick\r\n', fullAt: 4 }, 'codebot')
  await b.manager.run('x = 1\n')
  const before = b.board.writes
  b.board.fullAt = before
  const sent = []
  const { send } = b.manager.link
  b.manager.link.send = (data) => (sent.push(String(data)), send(data))
  const saved = await b.manager.writeFile('one.py', LONG)
  check('a full board: the program it stopped is not called running', saved === false && b.manager.state === 'ready', b.manager.state)
  check('and its wheels are stopped', sent.some((x) => x.includes('motors')))
}
for (const id of ['codex', 'codeair']) {
  const b = await connected({ forever: true, prints: 'tick\r\n', fullAt: 4 }, id)
  await b.manager.run('x = 1\n')
  b.board.fullAt = b.board.writes
  const sent = []
  const { send } = b.manager.link
  b.manager.link.send = (data) => (sent.push(String(data)), send(data))
  const saved = await b.manager.writeFile('one.py', LONG)
  check(`a full ${id}: ready, and no motor line is sent`, saved === false && b.manager.state === 'ready' && !sent.some((x) => x.includes('motors')), b.manager.state)
}
{
  const b = await connected({ forever: true, prints: 'tick\r\n' }, 'codebot')
  await b.manager.run(LONG)
  b.board.deaf = true
  const saved = await b.manager.writeFile('one.py', 'x = 1\n')
  check('a board that does not answer while its program runs: Stop stays', saved === false && b.manager.state === 'running' && !b.manager.busy, b.manager.state)
  b.board.deaf = false
  check('and Stop works once the board answers', (await b.manager.stop()) === true && b.manager.state === 'ready', b.manager.state)
}
{
  const b = await connected({ fullAt: 0 }, 'codebot')
  await until(() => b.manager.state === 'ready')
  const said = []
  b.manager.addEventListener('state', (e) => said.push(e.detail.message))
  const saved = await b.manager.writeFile('one.py', LONG)
  check('a full board with nothing running: it does not say it stopped anything', saved === false && !said.includes(t('usb.stoppedReady')), JSON.stringify(said))
}

console.log('Keys pressed during an upload')
{
  const b = await connected({ read: 2 })
  let pressed = 0
  b.board.onStep = () => {
    pressed++
    b.manager.sendRaw('z')
  }
  await b.manager.run(LONG)
  check('never reach the file', pressed > 5 && b.board.files.at(-1).text === LONG)
}

console.log('The cable pulled partway')
for (const [what, call, title] of [
  ['Run', (m) => m.run(LONG), 'usb.loadFailedTitle'],
  ['a file', (m) => m.writeFile('big.py', LONG), 'usb.saveFailedTitle'],
]) {
  const b = await connected({ silentAt: 2 })
  const sending = call(b.manager)
  await until(() => b.board.writes === 3)
  b.pull()
  check(`${what}: it fails`, (await sending) === false)
  await sleep(20)
  check(`${what}: a message says the board was unplugged`, b.notices.length === 1 && b.notices[0].title === t(title, { file: 'big.py' }) && b.notices[0].detail === t('usb.unplugged'), JSON.stringify(b.notices))
  check(`${what}: and it is not called ready`, b.manager.state === 'offline', b.manager.state)
  b.board.gone = false
  b.board.mode = 'friendly'
  b.manager.link.isOpen = true
  b.manager._onConnected('codeair')
  b.clear()
  b.board.say('hello\r\n>>> ')
  await sleep(30)
  check(`${what}: plugged in again, the terminal shows it`, b.text() === 'hello\r\n>>> ', JSON.stringify(b.text()))
}

if (failures) {
  console.log(`\n${failures} failed`)
  process.exit(1)
}
console.log('\nAll good.')
process.exit(0)
