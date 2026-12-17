/**
 * A CodeBot-like board for the device tests, faithful to what CircuitPython
 * really says on its serial port (the transcripts from Kathy's sessions with
 * real CodeBots, Dec 2026), so the DeviceManager can be driven with no
 * hardware: its friendly REPL with echo, Ctrl-C stopping a running main.py
 * into "Press any key to enter the REPL" (no prompt until a key comes, and a
 * key typed while the program ran waits in the input buffer and is that
 * key), the raw REPL's "raw REPL; CTRL-B to exit" and OK replies, and a soft
 * reboot that runs the main.py just written.
 */
const BANNER = 'FiriaLabs IoT Python 6.1.0-rc.1-440-g82a1f8ae4 on 2021-10-20; 00000000 CodeBot CB3 with ESP32S2'

export class CircuitPythonBoard {
  /**
   * @param {(bytes: Uint8Array) => void} out where the board's words go (the manager's _onBytes)
   */
  constructor(out) {
    this.out = out
    this.mode = 'friendly' // 'friendly' | 'running' | 'anykey' | 'raw'
    this.line = ''
    this.raw = ''
    this.buffered = '' // typed while a program ran: read once it ends
    this.lines = [] // every line run at the friendly prompt
    this.files = { 'main.py': '' }
    this.main = null // what main.py prints when it runs; it then waits (for BTN-0)
    this.goodbye = '' // what main.py prints as it is stopped (an except or finally block)
    this.splitReplies = false // the raw REPL's way out comes in two reads, the banner a moment later
    this.rawDelay = 0 // ms before each raw REPL reply (a slow write to flash)
    this.debugger = false // main.py halts at the debugger's <<< prompt after a soft reboot, until 'c'
  }

  say(text) {
    const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0))
    setTimeout(() => this.out(bytes), 1)
  }

  receive(data) {
    const text = typeof data === 'string' ? data : String.fromCharCode(...data)
    for (const ch of text) this.char(ch)
  }

  /** A program of its own, running and waiting for BTN-0 (as after a power-up). */
  runMain(output = 'Press BTN-0 to go\r\n') {
    this.mode = 'running'
    this.say(output)
  }

  /** Ctrl-C while main.py runs: its KeyboardInterrupt, then no prompt until a key. */
  interruptMain() {
    this.mode = 'anykey'
    this.say(
      this.goodbye +
      '\r\nTraceback (most recent call last):\r\n  File "main.py", line 15, in <module>\r\n  File "main.py", line 9, in wait_for_btn0\r\n  File "botcore.py", line 192, in was_pressed\r\nKeyboardInterrupt: \r\n\r\nCode done running.\r\n\r\nPress any key to enter the REPL. Use CTRL-D to reload.\r\n',
    )
    if (this.buffered) {
      const keys = this.buffered
      this.buffered = ''
      setTimeout(() => this.receive(keys), 2)
    }
  }

  char(ch) {
    if (this.mode === 'debug') {
      if (ch === '\x03') this.interruptMain()
      else if (ch === '\r' && this.debugLine === 'c') {
        this.mode = 'running'
        this.say(this.main ?? 'Press BTN-0 to go\r\n')
      } else if (ch !== '\r') this.debugLine = (this.debugLine ?? '') + ch
      return
    }
    if (this.mode === 'running') {
      if (ch === '\x03') this.interruptMain()
      else this.buffered += ch
      return
    }
    if (this.mode === 'anykey') {
      this.mode = 'friendly'
      this.say(`\r\n\r\n${BANNER}\r\n>>> `)
      return
    }
    if (this.mode === 'raw') return this.rawChar(ch)
    // The friendly prompt.
    if (ch === '\x01') {
      this.mode = 'raw'
      this.raw = ''
      this.say('\r\nraw REPL; CTRL-B to exit\r\n>')
    } else if (ch === '\x02') {
      this.line = ''
      this.say(`\r\n${BANNER}\r\n>>> `)
    } else if (ch === '\x03') {
      this.line = ''
      this.say('\r\n>>> ')
    } else if (ch === '\x04') {
      this.say('\r\nsoft reboot\r\n\r\nAuto-reload is on. Simply save files over USB to run them or enter REPL to disable.\r\n\r\nmain.py output:\r\n')
      if (this.debugger) {
        // Its debugger's prompt, after a while (wanted: 'c' to go on).
        this.mode = 'debug'
        this.debugLine = ''
        setTimeout(() => this.say('<<< '), 400)
        return
      }
      this.mode = 'running'
      this.say(this.main ?? 'Press BTN-0 to go\r\n')
    } else if (ch === '\r') {
      const line = this.line
      this.line = ''
      if (line) this.lines.push(line)
      this.say('\r\n>>> ')
    } else {
      this.line += ch
      this.say(ch)
    }
  }

  rawChar(ch) {
    if (ch === '\x02') {
      this.mode = 'friendly'
      if (this.splitReplies) {
        this.say('\r\n')
        setTimeout(() => this.say(`${BANNER}\r\n>>> `), 60)
      } else this.say(`\r\n${BANNER}\r\n>>> `)
    } else if (ch === '\x04') {
      const code = this.raw
      this.raw = ''
      const m = /^fd=open\("([^"]+)"/.exec(code)
      if (m) {
        this.writing = m[1]
        this.files[m[1]] = ''
      }
      const w = /^w\('''([\s\S]*)'''\.encode/.exec(code)
      if (w && this.writing) this.files[this.writing] += w[1]
      let printed = ''
      if (/os\.listdir\(\)/.test(code)) {
        const names = Object.keys(this.files).sort()
        const page = /l\[(\d+):(\d+)\]/.exec(code)
        const hex = (s) => Array.from(s, (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('')
        printed = `${names.length}\r\n` + names.slice(+page[1], +page[2]).map((n) => `${hex(n)} 0 ${this.files[n].length}\r\n`).join('')
      }
      const reply = `OK${printed}\x04\x04>`
      if (this.rawDelay) setTimeout(() => this.say(reply), this.rawDelay)
      else this.say(reply)
    } else if (ch === '\x03') {
      this.raw = ''
      this.say('\r\n>')
    } else {
      this.raw += ch
    }
  }
}
