/**
 * A CodeBot on USB, with no hardware and no browser: the DeviceManager against
 * a scripted CodeBot whose REPL starts with a fresh namespace after a program,
 * as CircuitPython's does, so `motors` means nothing until something imports
 * it from botcore.
 *
 * Checked: connecting to a CodeBot running its own program stops it and parks
 * the motors with a line that cannot fail, once, with no error shown; a
 * program that crashes is reported once and parks once; and a park that does
 * fail is never reported as the student's error and never parks again.
 */
globalThis.localStorage ??= { getItem: () => null, setItem: () => {} }

const { DeviceManager } = await import('../src/device/device-manager.js')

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

const NAME_ERROR = "Traceback (most recent call last):\r\n  File \"<stdin>\", line 1, in <module>\r\nNameError: name 'motors' is not defined\r\n"

/** CodeBot's friendly REPL, as far as connecting and parking use it. */
class FakeCodeBot {
  constructor(manager, { parkFails = false, echo = false } = {}) {
    this.manager = manager
    this.parkFails = parkFails // a firmware where even the import fails
    this.echo = echo // say back each character typed at the prompt, as a real REPL does
    this.mode = 'friendly' // 'friendly' | 'busy' (its own main.py)
    this.line = ''
    this.names = new Set() // the REPL's namespace
    this.lines = [] // every line typed at the prompt
    this.nameErrors = 0
  }

  say(text) {
    setTimeout(() => this.manager._onBytes(new TextEncoder().encode(text)), 1)
  }

  receive(data) {
    const text = typeof data === 'string' ? data : new TextDecoder().decode(data)
    for (const ch of text) this.char(ch)
  }

  /** main.py ends, by Ctrl-C or a crash: the REPL starts clean. */
  endProgram(traceback) {
    this.mode = 'friendly'
    this.names.clear()
    this.say(`\r\n${traceback}\r\n>>> `)
  }

  char(ch) {
    // CircuitPython after a program ends: "Press any key to enter the REPL",
    // and that key is taken for it.
    if (this.mode === 'anykey') {
      this.mode = 'friendly'
      this.say('\r\n\r\nFiriaLabs IoT Python 6.1.0 on 2021-10-20; CodeBot CB3 with ESP32S2\r\n>>> ')
      return
    }
    if (this.mode === 'busy') {
      if (ch === '\x03') this.endProgram('Traceback (most recent call last):\r\n  File "main.py", line 4, in <module>\r\nKeyboardInterrupt: ')
      return
    }
    if (ch === '\x02' || ch === '\x03') {
      this.line = ''
      this.say('\r\n>>> ')
    } else if (ch === '\r') {
      const line = this.line
      this.line = ''
      if (line) this.lines.push(line)
      this.say(`\r\n${this.run(line)}>>> `)
    } else {
      this.line += ch
      if (this.echo) this.say(ch)
    }
  }

  /** Just enough Python for a park line. */
  run(line) {
    // A line that lost its first letter ("Press any key" took it) is no Python at all.
    if (/^xec\(/.test(line)) return "Traceback (most recent call last):\r\n  File \"<stdin>\", line 1, in <module>\r\nNameError: name 'xec' isn't defined\r\n"
    if (!/motors\./.test(line)) return ''
    const guarded = /try:/.test(line)
    if (/from botcore import (\*|motors)/.test(line) && !this.parkFails) this.names.add('motors')
    if (this.names.has('motors') || guarded) return ''
    this.nameErrors++
    return NAME_ERROR
  }
}

async function connected(options = {}) {
  const manager = new DeviceManager()
  const board = new FakeCodeBot(manager, options)
  manager.link = { supported: true, isOpen: true, anyPort: true, send: async (data) => board.receive(data) }
  manager.repl.link = manager.link
  const errors = []
  manager.addEventListener('program-error', (e) => errors.push(e.detail))
  const shown = { text: '' } // what the terminal shows
  manager.addEventListener('data', (e) => (shown.text += new TextDecoder('latin1').decode(e.detail)))
  const firmware = []
  manager.addEventListener('device', (e) => e.detail.firmware && firmware.push(e.detail.firmware))
  manager._onConnected('codebot')
  board.mode = options.mode ?? 'busy'
  return { manager, board, errors, shown, firmware }
}

const parks = (board) => board.lines.filter((l) => /motors\.enable\(False\)/.test(l)).length

console.log('A CodeBot running its own program when it connects')
{
  const b = await connected()
  check('its program is stopped, and it is ready', await until(() => b.board.mode === 'friendly' && b.manager.state === 'ready', 4000), `${b.board.mode} ${b.manager.state}`)
  await sleep(600)
  check('the motors are parked once', parks(b.board) === 1, JSON.stringify(b.board.lines))
  check('by a line that imports them first', /from botcore import motors/.test(b.board.lines.at(-1) || ''), b.board.lines.at(-1))
  check('the park raises nothing on the board', b.board.nameErrors === 0, `${b.board.nameErrors} NameErrors`)
  check('and no error reaches the student', b.errors.length === 0, JSON.stringify(b.errors))
  b.manager._clearBootTimers()
}

console.log('A CodeBot program that crashes')
{
  const b = await connected()
  await until(() => b.manager.state === 'ready', 4000)
  // The park sent on connecting is answered first, or the crash below is taken for that park's.
  check('the park on connecting is answered', await until(() => !b.manager._parking, 4000))
  const before = parks(b.board)
  b.board.mode = 'busy'
  b.board.endProgram('Traceback (most recent call last):\r\n  File "main.py", line 7, in <module>\r\nValueError: too fast')
  await sleep(600)
  check('the error is reported once, with its line', b.errors.length === 1 && b.errors[0].name === 'ValueError' && b.errors[0].line === 7, JSON.stringify(b.errors))
  check('and the motors are parked once', parks(b.board) - before === 1, JSON.stringify(b.board.lines))
  check('the park raises nothing', b.board.nameErrors === 0, `${b.board.nameErrors} NameErrors`)
}

console.log('A CodeBot whose park fails anyway')
{
  const b = await connected({ parkFails: true })
  await until(() => b.manager.state === 'ready', 4000)
  // The park sent on connecting is answered first: its prompt, arriving
  // after the flag below is set, would end the park this case stands for.
  check('the park on connecting is answered', await until(() => !b.manager._parking, 4000))
  // Even a park that raised must not be taken for the student's error, or
  // parked after, which would raise again: a loop that never ends.
  b.manager.link.send('motors.enable(False)\r')
  b.manager._parking = true
  await sleep(800)
  check('its traceback is not the student\'s error', b.errors.length === 0, JSON.stringify(b.errors))
  check('and it does not park again and again', parks(b.board) <= 2, `${parks(b.board)} parks`)
}

console.log('What the terminal shows of a park')
{
  const b = await connected({ echo: true })
  check('its program is stopped, and it is ready', await until(() => b.manager.state === 'ready' && !b.manager._parking, 4000))
  await sleep(300)
  check('the park was sent', parks(b.board) === 1, JSON.stringify(b.board.lines))
  check('the terminal never shows the park line', !/motors|botcore|exec\(/.test(b.shown.text), JSON.stringify(b.shown.text))
  check('nor the traceback of its own program, stopped on connecting', !/Traceback|KeyboardInterrupt/.test(b.shown.text), JSON.stringify(b.shown.text))
  check('and ends at a prompt', b.shown.text.trimEnd().endsWith('>>>'), JSON.stringify(b.shown.text.slice(-40)))
  // What the student types after it shows as ever.
  b.manager.sendRaw('print(1)')
  await sleep(100)
  check('what the student types next still shows', b.shown.text.endsWith('print(1)'), JSON.stringify(b.shown.text.slice(-40)))
  b.manager._clearBootTimers()
}

console.log('What the terminal shows of a crash and its park')
{
  const b = await connected({ echo: true })
  await until(() => b.manager.state === 'ready' && !b.manager._parking, 4000)
  await sleep(300)
  const from = b.shown.text.length
  const before = parks(b.board)
  b.board.mode = 'busy'
  b.board.endProgram('Traceback (most recent call last):\r\n  File "main.py", line 7, in <module>\r\nValueError: too fast')
  await sleep(600)
  const after = b.shown.text.slice(from)
  check('the crash is parked once', parks(b.board) - before === 1, JSON.stringify(b.board.lines))
  check('its error shows', /ValueError: too fast/.test(after), JSON.stringify(after))
  check('the park line does not', !/motors|botcore|exec\(/.test(after), JSON.stringify(after))
  check('and it ends at a prompt', after.trimEnd().endsWith('>>>'), JSON.stringify(after.slice(-40)))
  b.manager._clearBootTimers()
}

console.log('A prompt that comes in two reads, while the board\'s own program is stopped')
{
  const b = await connected({ echo: true })
  // Its answer to Ctrl-C, with the prompt split across two reads.
  b.board.endProgram = function () {
    this.mode = 'friendly'
    this.names.clear()
    this.say('\r\nTraceback (most recent call last):\r\n  File "main.py", line 4, in <module>\r\nKeyboardInterrupt: \r\n>>')
    setTimeout(() => this.manager._onBytes(new TextEncoder().encode('> ')), 5)
  }
  check('its program is stopped, and it is ready', await until(() => b.manager.state === 'ready' && !b.manager._parking, 4000))
  await sleep(300)
  check('the traceback is hidden', !/Traceback|KeyboardInterrupt/.test(b.shown.text), JSON.stringify(b.shown.text))
  check('and a prompt shows', b.shown.text.trimEnd().endsWith('>>>'), JSON.stringify(b.shown.text))
  b.manager._clearBootTimers()
}

console.log('Stop pressed at a prompt')
{
  const b = await connected({ echo: true })
  await until(() => b.manager.state === 'ready' && !b.manager._parking && b.manager._parkHeld === null, 4000)
  await sleep(300)
  const from = b.shown.text.length
  const before = parks(b.board)
  await b.manager.stop()
  await sleep(600)
  const after = b.shown.text.slice(from)
  check('Stop parks once', parks(b.board) - before === 1, JSON.stringify(b.board.lines))
  check('the park line does not show', !/motors|botcore|exec\(/.test(after), JSON.stringify(after))
  check('and it ends at a prompt', after.trimEnd().endsWith('>>>'), JSON.stringify(after.slice(-40)))
  b.manager._clearBootTimers()
}

console.log('A crash that leaves no prompt ("Press any key to enter the REPL")')
{
  const b = await connected({ echo: true })
  await until(() => b.manager.state === 'ready' && !b.manager._parking && b.manager._parkHeld === null, 4000)
  await sleep(300)
  const from = b.shown.text.length
  const before = parks(b.board)
  b.board.mode = 'anykey'
  b.board.say('\r\nTraceback (most recent call last):\r\n  File "main.py", line 7, in <module>\r\nValueError: too fast\r\n\r\nCode done running.\r\n\r\nPress any key to enter the REPL. Use CTRL-D to reload.\r\n')
  await sleep(100)
  // Parked at once, not left waiting for a prompt with the wheels turning.
  check('the motors are parked at once', parks(b.board) === before + 1, JSON.stringify(b.board.lines))
  await sleep(2500)
  const after = b.shown.text.slice(from)
  check('its error shows', /ValueError: too fast/.test(after), JSON.stringify(after))
  check('the park runs: "Press any key" takes the Ctrl-C before it, not its first letter', !/NameError/.test(after) && !b.board.lines.some((l) => /^xec\(/.test(l)), JSON.stringify(b.board.lines.slice(-2)))
  check('the student is shown only their own error', b.errors.length === 1 && b.errors[0].name === 'ValueError', JSON.stringify(b.errors))
  check('the park line does not show', !/motors|botcore|xec\(/.test(after), JSON.stringify(after))
  check('and it ends at a prompt', after.trimEnd().endsWith('>>>'), JSON.stringify(after.slice(-40)))
  b.manager._clearBootTimers()
}

console.log('A banner that comes in two reads')
{
  const b = await connected({ mode: 'friendly' })
  b.manager._onBytes(new TextEncoder().encode('\r\nFiriaLabs IoT Python 6.1.0-rc.1-440-g82a1f8ae4 on 2021-10-20; 00000000 Code'))
  b.manager._onBytes(new TextEncoder().encode('Bot CB3 with ESP32S2\r\n>>> '))
  check('the firmware is named', b.firmware.length === 1 && b.firmware[0].version === '6.1.0-rc.1-440-g82a1f8ae4' && b.firmware[0].date === '2021-10-20', JSON.stringify(b.firmware))
  b.manager._clearBootTimers()
}

if (failures) {
  console.error(`\n${failures} failed`)
  process.exit(1)
}
console.log('\nAll good.')
process.exit(0)
