/**
 * The bit that ties everything together: connect to a board, work out which
 * one it is, load a program onto it, and keep the UI honest about what is
 * happening. Everything the UI needs arrives as an event.
 *
 * This is the 'serial' DeviceTarget (see device-target.js and
 * docs/device-targets.md).
 *
 * Events: 'state', 'device', 'data', 'notice', 'progress', 'program-error',
 * 'pipe', 'pipe-progress'
 */
import { SerialLink } from './serial-link.js'
import { ConsoleFilter } from './console-filter.js'
import { UploadGate } from './upload-gate.js'
import { Repl, ReplAborted, BoardError, execRaw, CTRL_B, CTRL_C, CTRL_D } from './repl.js'
import { getTarget, targetIdForPort, TARGETS } from './targets.js'
import { flavorOfBanner, setGenericFlavor } from './flavor.js'

import { State, registerDeviceKind } from './device-target.js'
import { t } from '../i18n/index.js'

export { State }

/** Boards whose firmware halts main.py at a debug prompt until told to go. */
const DEBUGGER_TARGETS = new Set(['codex', 'codebot'])

const DEBUG_UNMUTE_MS = 3000
const BOOT_NUDGE_MS = 1000
const BOOT_WAIT_MS = 2200
/** After a failed or cancelled upload, how long the board has to leave the raw REPL before the terminal shows it regardless. */
const GATE_GRACE_MS = 1000
const PROGRAM_FILENAME = 'main.py'
/** CodeBot's motors off, as one line typed at its prompt (see parkActuators). */
const PARK_ANSWER_MS = 2000
/** The park line as the board echoes it back. */
const PARK_ECHO = 'exec("try:\\n from botcore import motors\\n motors.enable(False)\\nexcept Exception:\\n pass")'
// Ctrl-C first: after a program ends CircuitPython says "Press any key to
// enter the REPL" and takes the next key, which would be the line's first
// letter; at a prompt, Ctrl-C only gives a fresh one.
const PARK_CODEBOT = `\x03${PARK_ECHO}\r`
/** How long the start of what may be the park's echo waits for the rest. */
const SCRUB_WAIT_MS = 150
/** For this long after a park is sent, its echo may still come. */
const SCRUB_AFTER_PARK_MS = 10000
/** How long Run's soft reboot may talk before "main.py output:" (what it said then shows). */
const PREAMBLE_WAIT_MS = 4000

const latin1Bytes = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0))

const decodeLatin1 = (bytes) => {
  let out = ''
  for (let i = 0; i < bytes.length; i += 4096) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + 4096))
  }
  return out
}

export class DeviceManager extends EventTarget {
  constructor() {
    super()
    this.kind = 'serial'
    this.link = new SerialLink()
    this.repl = new Repl(this.link)
    this.filter = new ConsoleFilter((bytes) => this.link.send(bytes), {
      onRecord: (record) => this.dispatchEvent(new CustomEvent('pipe', { detail: record })),
      onProgress: (p) => this.dispatchEvent(new CustomEvent('pipe-progress', { detail: p })),
    })

    this.state = State.OFFLINE
    this.targetId = null // detected board, once connected
    this.firmware = null // { version, date }
    this.busy = false

    this._traceBuf = ''
    this._bootBuf = ''              // the tail of what it said, until its banner names its firmware
    this._bootTimers = []
    this._sawPrompt = false
    // A MicroPython / CircuitPython board (the generic target): the tail of
    // what it said, for its banner; whether it was asked for one yet; and the
    // program running from its raw REPL, if any (_genericVisible).
    this._bannerBuf = ''
    this._askedBanner = false
    this._flavorKnown = false
    this._raw = null
    this._sending = null
    // While the app is sending a file or a program: what the board says then
    // is said to the app, not the student (upload-gate.js).
    this._gate = null
    // The board is at the prompt the last upload left it at, untouched since.
    this._resting = false
    // A park sent to the prompt and not yet answered by the next one.
    this._parking = false
    // What the terminal would show while a park is out, held back (_holdPark),
    // and what the board said since the park went (_parkAnswered).
    this._parkHeld = null
    this._parkRaw = ''
    // The end of what the terminal shows.
    this._shownTail = ''
    // What a quiet stop hid, until its prompt (_afterPrompt).
    this._quietHeld = ''
    // A program being stopped, until its prompt: what it said is held.
    // { keep, prompt }: whether the program's own last words show, and the
    // prompt (_quietInterrupt); null when none is.
    this._quietStop = null
    // The Stop under way, or null.
    this._stopping = null
    // The end of the last read: a prompt can come in two.
    this._sniffTail = ''
    // Working on the board's files (_withFiles): what it says is the app's.
    this._muted = false
    // The start of what may be the park's echo, held (_scrubPark).
    this._scrubHeld = ''
    this._parkSentAt = -Infinity
    // What Run's soft reboot said so far, held until "main.py output:" (_afterPreamble); null when not.
    this._preamble = null

    this.link.onData = (bytes) => this._onBytes(bytes)
    this.link.onConnect = (targetId) => this._onConnected(targetId)
    this.link.onDisconnect = () => this._onDisconnected()
  }

  get supported() {
    return this.link.supported
  }

  get isConnected() {
    return this.link.isOpen
  }

  get target() {
    return getTarget(this.targetId)
  }

  /** The board the student picked: the MicroPython / CircuitPython board opens any serial port. */
  setPick(targetId) {
    this.link.anyPort = !!getTarget(targetId)?.anyPort
  }

  get _generic() {
    return this.targetId === 'generic'
  }

  /**
   * Before Run writes the program: a MicroPython / CircuitPython board that
   * has not named itself yet (it was running a program when it connected, so
   * there was no prompt to ask at) is stopped and asked, so the program is
   * written in its Python. Run would stop its program anyway.
   */
  async identify() {
    if (!this._generic || this._flavorKnown || !this.isConnected || this.busy) return
    this.repl.resume()
    const settle = () => new Promise((r) => setTimeout(r, 20)) // _sniff reads the same bytes just after
    if (!(await this.repl.interrupt())) return
    await settle()
    // The interrupt's Ctrl-B may have brought the banner already.
    if (this._flavorKnown) return
    this.link.send(CTRL_B)
    await this.repl.waitFor(/CircuitPython|MicroPython|FiriaLabs IoT Python/i, 1500).catch(() => {})
    await settle()
  }

  // ------------------------------------------------------------- lifecycle

  /** Show the port picker. Must be called straight from a click. */
  async connect() {
    if (!this.supported) {
      this._notice('error', t('usb.noSerialTitle'), t('usb.noSerialDetail'))
      return false
    }
    this._setState(State.CONNECTING, t('usb.looking'))
    try {
      const opened = (await this.link.openPaired()) || (await this.link.requestPort())
      if (!opened) this._setState(State.OFFLINE, t('usb.noneChosen'))
      return opened
    } catch (err) {
      if (err?.name === 'NotFoundError') {
        // The picker was dismissed — not an error worth shouting about.
        this._setState(State.OFFLINE, t('usb.noneChosen'))
        return false
      }
      console.error(err)
      this._setState(State.OFFLINE, t('usb.couldNotOpen'))
      this._notice('error', t('usb.couldNotOpenTitle'), friendlyOpenError(err))
      return false
    }
  }

  /** Quietly reopen a board that is plugged in and already paired. */
  async autoConnect() {
    return this.link.openPaired()
  }

  async disconnect() {
    this._clearBootTimers()
    await this.link.disconnect()
  }

  /** Forget paired ports so the next Connect re-opens the picker. */
  async forget() {
    this._clearBootTimers()
    await this.link.forgetAll()
  }

  _onConnected(targetId) {
    this.targetId = targetId
    this.firmware = null
    this._sawPrompt = false
    this._parking = false
    this._parkHeld = null
    this._parkRaw = ''
    this._quietStop = null
    this._quietHeld = ''
    this._sniffTail = ''
    this._scrubHeld = ''
    this._muted = false
    this._endPreamble()
    this._bootBuf = ''
    this._bannerBuf = ''
    this._askedBanner = false
    this._flavorKnown = false
    this._raw = null
    this._gate = null
    this._resting = false
    this.filter.reset()
    this.repl.resume()

    const target = getTarget(targetId)
    if (target && !target.supported) {
      this._notice('warn', t('usb.unsupportedTitle', { device: target.name }), t('usb.unsupportedDetail'))
    }

    this.dispatchEvent(new CustomEvent('device', { detail: { targetId, target } }))
    this._setState(State.CONNECTING, t('usb.hello', { device: target?.name || t('device.generic') }))

    // Say nothing at first. Interrupting CircuitPython while its USB stack is
    // still starting up can wedge it past the point where even Ctrl-C helps.
    // Listen for the board to speak, nudge gently, and only then interrupt.
    this._bootTimers.push(
      setTimeout(() => {
        if (!this._sawPrompt && !this.firmware) this.link.send('\r')
      }, BOOT_NUDGE_MS),
      setTimeout(() => {
        if (!this.firmware) this._stopOwnProgram()
      }, BOOT_WAIT_MS),
    )
  }

  /**
   * Still no prompt: the board is running a program of its own (its main.py
   * or code.py, since before it connected or since it booted). Stop it, as
   * Stop does, so the prompt shows and the board is ready at once; one that
   * does not answer is left running.
   */
  async _stopOwnProgram() {
    if (this._sawPrompt || this.busy || !this.isConnected) return
    this._setState(State.RUNNING, t('usb.alreadyRunning'))
    const stopped = await this.stop({ quiet: true, own: true }).catch(() => false)
    if (!stopped && this.isConnected && !this.busy) this._setState(State.RUNNING, t('usb.alreadyRunning'))
  }

  _onDisconnected() {
    this._releasePark()
    this._endPreamble()
    this._flushScrub()
    this._clearBootTimers()
    this.repl.cancelPending()
    this.targetId = null
    this.firmware = null
    this.busy = false
    this._raw = null
    this._gate = null
    this.dispatchEvent(new CustomEvent('device', { detail: { targetId: null, target: null } }))
    this._setState(State.OFFLINE, t('usb.unplugged'))
  }

  _clearBootTimers() {
    this._bootTimers.forEach(clearTimeout)
    this._bootTimers = []
  }

  // ------------------------------------------------------------- receiving

  _onBytes(bytes) {
    const text = decodeLatin1(bytes)
    this.repl.feed(text)
    // A listing or a file's bytes: never the terminal's, nor the filter's (a
    // file may hold the debugger's markers). A park's answer still ends it.
    if (this._muted) {
      if (this._parking && this._parkAnswered(text)) {
        this._parking = false
        // What it held before the mute (a crash's traceback) still shows; the
        // park's own echo and answer came while muted, and go with the rest.
        this._releasePark()
      }
      return
    }
    const quietStop = this._quietStop
    this._sniff(text)

    if (this._gate) {
      bytes = this._gate.push(bytes)
      if (this._gate.open) this._gate = null
    }
    // Only Firia Labs firmware brackets its debugger's chatter; on any other
    // board those bytes are the program's own.
    let visible = this._generic ? this._genericVisible(bytes) : this.filter.push(bytes)
    if (quietStop) visible = this._afterPrompt(visible, quietStop)
    if (this._parkHeld !== null) visible = this._holdPark(visible)
    if (this._preamble !== null) visible = this._afterPreamble(visible)
    this._show(visible)
  }

  /** Bytes for the terminal. */
  _show(bytes) {
    if (this.targetId === 'codebot') bytes = this._scrubPark(bytes)
    if (!bytes.length) return
    this._resting = false
    this._shownTail = (this._shownTail + decodeLatin1(bytes.subarray(-8))).slice(-8)
    this.dispatchEvent(new CustomEvent('data', { detail: bytes }))
  }

  /**
   * The park line's echo never reaches the terminal, however late it comes
   * (_holdPark tidies the usual case, at once). The end of a read that could
   * be the start of an echo waits for the next read, or a moment.
   */
  _scrubPark(bytes) {
    clearTimeout(this._scrubTimer)
    let text = this._scrubHeld + decodeLatin1(bytes)
    this._scrubHeld = ''
    for (let at; (at = text.indexOf(PARK_ECHO)) >= 0; ) {
      text = text.slice(0, at) + text.slice(at + PARK_ECHO.length).replace(/^\r?\n/, '')
    }
    // Hold back a tail that begins the echo, while one may still come (the
    // board says a line back as it reads it, a few letters a read): only
    // then, so what the student types shows at once.
    const shortest = Date.now() - this._parkSentAt < SCRUB_AFTER_PARK_MS ? 1 : PARK_ECHO.length
    for (let n = Math.min(PARK_ECHO.length - 1, text.length); n >= shortest; n--) {
      if (PARK_ECHO.startsWith(text.slice(-n))) {
        this._scrubHeld = text.slice(-n)
        text = text.slice(0, -n)
        this._scrubTimer = setTimeout(() => this._flushScrub(), SCRUB_WAIT_MS)
        break
      }
    }
    return latin1Bytes(text)
  }

  _flushScrub() {
    const held = this._scrubHeld
    this._scrubHeld = ''
    if (!held) return
    this._shownTail = (this._shownTail + held).slice(-8)
    this.dispatchEvent(new CustomEvent('data', { detail: latin1Bytes(held) }))
  }

  /** From Run's soft reboot until "main.py output:", what the board says is the reboot's. */
  _holdPreamble() {
    this._endPreamble()
    this._preamble = ''
    // Firmware that never says it: everything shows after all.
    this._preambleTimer = setTimeout(() => {
      const held = this._preamble
      this._endPreamble()
      if (held) this._show(latin1Bytes(held))
    }, PREAMBLE_WAIT_MS)
  }

  _endPreamble() {
    clearTimeout(this._preambleTimer)
    this._preamble = null
  }

  _afterPreamble(visible) {
    const held = this._preamble + decodeLatin1(visible)
    const m = /[\w.]+\.py output:\r?\n/.exec(held)
    if (!m) {
      this._preamble = held
      return visible.subarray(0, 0)
    }
    this._endPreamble()
    return latin1Bytes(held.slice(m.index + m[0].length))
  }

  /**
   * Stopping a program is the app's doing, not the student's: the
   * KeyboardInterrupt traceback, and CircuitPython's words on the way back to
   * the prompt, are hidden, up to the prompt it leaves, which shows. Stop
   * keeps what the program itself said as it ended (an except or finally
   * block's goodbye); the stop on connecting, of a program that is not the
   * student's, keeps nothing.
   */
  _afterPrompt(visible, { keep, prompt }) {
    const held = this._quietHeld + decodeLatin1(visible)
    const at = held.indexOf('>>> ')
    if (at < 0) {
      this._quietHeld = held
      return visible.subarray(0, 0)
    }
    const kept = keep ? withoutStopChatter(held.slice(0, at)) : ''
    this._quietHeld = ''
    this._quietStop = null
    // (No prompt to show: nor what follows it in the same read, a second one for the second key sent. Nothing of a new program's is on its way yet.)
    return latin1Bytes(prompt ? kept + held.slice(at) : kept)
  }

  /**
   * The park line is the app's, not the student's: while one is out, what
   * the terminal would show is held, and let go without the line's echo, its
   * answer and the prompt after them, once that prompt is in (or when the
   * park times out). Held, never dropped: the board's own words around it
   * (a crash's traceback, the prompts before) all still show.
   */
  _holdPark(visible, { now = false } = {}) {
    const held = this._parkHeld + decodeLatin1(visible)
    const at = held.indexOf(PARK_ECHO)
    const answer = at < 0 ? -1 : held.indexOf('>>> ', at + PARK_ECHO.length)
    if (answer < 0 && !now) {
      this._parkHeld = held
      return visible.subarray(0, 0)
    }
    this._parkHeld = null
    if (at < 0) return latin1Bytes(held)
    // Timed out with no answer: only the echo goes.
    if (answer < 0) return latin1Bytes(held.slice(0, at) + held.slice(at + PARK_ECHO.length))
    // The prompt the Ctrl-C gave, just before the line, goes with it, and the
    // one that answers it stands in for it, unless the terminal already ends
    // at a prompt (the park came at one): then that is the prompt it shows.
    const fresh = held.lastIndexOf('>>> ', at) === at - 4 && at >= 4
    const lead = held.slice(0, fresh ? at - 4 : at)
    const bare = lead.replace(/\r?\n$/, '')
    if (fresh && (this._shownTail + bare).endsWith('>>> ')) return latin1Bytes(bare + held.slice(answer + 4))
    return latin1Bytes(lead + held.slice(fresh ? answer : answer + 4))
  }

  /** The park's held text, let go now (it timed out, or the board went). */
  _releasePark() {
    if (this._parkHeld === null) return
    this._show(this._holdPark(new Uint8Array(0), { now: true }))
  }

  /** The park ends at the prompt after its own echo: one before it (the Ctrl-C's, a crash's) does not. */
  _parkAnswered(text) {
    this._parkRaw = (this._parkRaw + text).slice(-2000)
    const at = this._parkRaw.indexOf(PARK_ECHO)
    return at >= 0 && this._parkRaw.indexOf('>>> ', at + PARK_ECHO.length) >= 0
  }

  /**
   * What a MicroPython / CircuitPython board says, as the terminal shows it.
   * While a program runs from the raw REPL: nothing until the board has taken
   * it ("OK"), then the program's output without the raw REPL's markers (an
   * EOT after the output, another after any error, then its `>` prompt).
   */
  _genericVisible(bytes) {
    if (!this._raw) return bytes
    const out = []
    for (const b of bytes) {
      const raw = this._raw
      if (!raw) {
        out.push(b)
      } else if (raw.phase === 'ok') {
        raw.seen = (raw.seen + String.fromCharCode(b)).slice(-2)
        if (raw.seen === 'OK') raw.phase = 'running'
      } else if (raw.phase === 'running') {
        if (b !== 0x04) out.push(b)
        else if (++raw.eot === 2) raw.phase = 'end'
      } else if (b === 0x3e) {
        // The raw prompt after the second EOT: the program is over.
        this._raw = null
        this._rawFinished(raw)
      }
    }
    return new Uint8Array(out)
  }

  /** A program run from the raw REPL has ended: back to the friendly prompt, unless Stop is already on it. */
  _rawFinished(raw) {
    if (raw.stopping) return
    this.link.send(CTRL_B)
    // (A short program can end before Run has finished starting it: Run then leaves this state be.)
    this._setState(State.READY, t('usb.finished'))
  }

  /** Watch the stream for the things that change what the UI should say. */
  _sniff(text) {
    // A prompt can come in two reads: look across the last one's end.
    const prompt = (this._sniffTail + text).includes('>>> ')
    this._sniffTail = text.slice(-3)
    if (prompt) {
      this._sawPrompt = true
      this._clearBootTimers()
      if (!this.busy && !this._stopping && this.state !== State.READY) {
        this._setState(State.READY, t('usb.ready'))
      }
      // A MicroPython / CircuitPython board names itself in its banner, which
      // Ctrl-B at the prompt prints: ask once, so the blocks write its Python.
      if (this._generic && !this._askedBanner && !this.busy && !this._stopping && !this._raw) {
        this._askedBanner = true
        this.link.send(CTRL_B)
      }
    }

    if (this._generic && !this._raw) {
      this._bannerBuf = (this._bannerBuf + text).slice(-200)
      const flavor = flavorOfBanner(this._bannerBuf)
      if (flavor) {
        this._bannerBuf = ''
        this._flavorKnown = true
        setGenericFlavor(flavor, 'board')
      }
    }

    if (!this.firmware) {
      // The banner can come in more than one read: look at the tail of what was said.
      this._bootBuf = (this._bootBuf + text).slice(-400)
      for (const target of Object.values(TARGETS)) {
        const m = target.bootRegex.exec(this._bootBuf)
        if (m) {
          this._bootBuf = ''
          this.firmware = { version: m[1], date: m[2] }
          this._clearBootTimers()
          // Booted just now: its main.py runs next, unless a prompt comes first.
          this._bootTimers.push(setTimeout(() => this._stopOwnProgram(), BOOT_WAIT_MS))
          this.dispatchEvent(
            new CustomEvent('device', {
              detail: { targetId: this.targetId, target: this.target, firmware: this.firmware },
            }),
          )
          break
        }
      }
    }

    if (/Code done running\.|MP-Complete/.test(text) && !this.busy && !this._stopping) {
      this._setState(State.READY, t('usb.finished'))
    }

    this._checkTraceback(text)
    // The prompt that answers a park ends it; a traceback before it (read
    // just above) was the park's.
    if (this._parking && this._parkAnswered(text)) this._parking = false
  }

  _checkTraceback(text) {
    // An error while a file is being sent is the upload's, which reports it.
    if (this._gate) {
      this._traceBuf = ''
      return
    }
    this._traceBuf = (this._traceBuf + text).slice(-2000)
    if (!this._traceBuf.includes('Traceback')) return

    const m = /Traceback \(most recent call last\):([\s\S]*?)\r?\n([A-Za-z_]\w*(?:Error|Exception|Interrupt)[^\r\n]*)/.exec(
      this._traceBuf,
    )
    if (!m) return
    this._traceBuf = ''

    const [, frames, errorLine] = m
    if (/KeyboardInterrupt/.test(errorLine)) return // that was the Stop button
    // The app's own park, not the student's program: never an error to show,
    // and never a reason to park again.
    if (this._parking) return

    // The line in the student's own program (main.py, or <stdin> when run
    // through the raw REPL), never one in a library it called.
    const lineMatch = [...frames.matchAll(/File "([^"]*)", line (\d+)/g)]
      .filter(([, file]) => /(^|\/)(main|code)\.py$|^<stdin>$/.test(file))
      .map(([, , n]) => [null, n])
      .pop()
    const [name, ...rest] = errorLine.split(':')
    // A crashed CodeBot program leaves the wheels turning; park them.
    if (!this.busy && !this._stopping) this.parkActuators()

    this.dispatchEvent(
      new CustomEvent('program-error', {
        detail: {
          name: name.trim(),
          message: rest.join(':').trim(),
          line: lineMatch ? Number(lineMatch[1]) : null,
        },
      }),
    )
  }

  // --------------------------------------------------------------- actions

  /** Raw bytes from the terminal go straight through to the board. */
  sendRaw(data) {
    // While the board's files are being read or changed its prompt is the
    // app's: typing then would land in the app's Python, so it is dropped.
    if (!this.isConnected || this._muted) return
    const cancel = typeof data === 'string' && data.includes(CTRL_C)
    // While a file or a program is being sent, a key would land in the middle
    // of it: only Ctrl-C counts, and it is Stop.
    if (this._sending || this._gate) {
      if (cancel) this.stop({ quiet: true }).catch(() => {})
      return
    }
    this._resting = false
    if (cancel) {
      this.repl.cancelPending()
      this.busy = false
    }
    this.link.send(data)
  }

  /** Load `source` onto the board and start it. */
  async run(source) {
    if (!this.isConnected) {
      this._notice('warn', t('usb.notConnectedTitle'), t('usb.notConnectedDetail'))
      return false
    }
    // A listing of the board's files just begun (a program ended): Run waits for it.
    await this._filesDone()
    await this._parkDone()
    if (this.busy) return false

    this.busy = true
    this._clearBootTimers()
    this.repl.resume()
    this._setState(State.LOADING, t('usb.sending'))

    try {
      await this._ownPort()

      const progress = (fraction) => this.dispatchEvent(new CustomEvent('progress', { detail: fraction }))

      if (this._generic) {
        // Any MicroPython / CircuitPython board: run from the raw REPL and
        // write nothing to its drive. Its own main.py or code.py stays as it
        // was, and a CircuitPython drive is read-only to code anyway while
        // the computer has it.
        const raw = { phase: 'ok', eot: 0, seen: '', stopping: false, cancelled: false }
        this._raw = raw
        this._sending = execRaw(this.repl, source, {
          onProgress: progress,
          onSubmit: () => {
            this._gate = null
          },
          cancelled: () => raw.cancelled,
        })
        try {
          await this._sending
        } finally {
          this._sending = null
        }
        this.busy = false
        // A short program may be over already.
        if (this._raw) this._setState(State.RUNNING, t('usb.running'))
        return true
      }

      await this._sendFile(PROGRAM_FILENAME, source, progress)

      // Soft reboot: the board auto-runs main.py on the way back up. Its
      // words up to "main.py output:" are the reboot's, not the program's.
      this._holdPreamble()
      this.link.send(CTRL_D)

      if (DEBUGGER_TARGETS.has(this.targetId)) {
        // These builds halt at a debug prompt on restart; tell them to go.
        try {
          await this.repl.waitFor(/<<< /, 4000)
          // Stop came first (it ends the wait as well): the board is Stop's now.
          if (this._stopping) return false
          // The debugger's own chatter is bracketed, and we have missed the
          // opening marker, so mute until it closes.
          this.filter.suppressDebug(true)
          this.link.send('c\r')
          // Safety net: never leave the terminal muted if the closing marker
          // does not arrive, or the student sees nothing at all.
          setTimeout(() => {
            if (this.filter.suppressed) this.filter.reset()
          }, DEBUG_UNMUTE_MS)
        } catch {
          // No debugger in this firmware — it is already running.
        }
      }

      if (this._stopping) return false
      this.busy = false
      this._setState(State.RUNNING, t('usb.running'))
      return true
    } catch (err) {
      // Stop cut the sending short, and is under way: the board is Stop's.
      if (err instanceof ReplAborted && this._stopping) return false
      this.busy = false
      if (err instanceof ReplAborted) {
        if (this.isConnected) this._setState(State.READY, t('usb.stopped'))
        else this._notice('error', t('usb.loadFailedTitle'), t('usb.unplugged'))
        return false
      }
      console.error(err)
      // The program was submitted and never taken: what comes now is still not its output.
      if (this._raw && !this._gate) this._gate = new UploadGate({ inRaw: true })
      this._raw = null
      this._showBoardError(err)
      // Break out of any half-finished triple-quoted string on the device.
      this.link.send(CTRL_C)
      await this.stop({ quiet: true })
      if (err instanceof DeviceUnresponsive) {
        this._notice('error', t('usb.notAnsweringTitle', { device: this.target?.name || t('device.generic') }), t('usb.notAnsweringDetail'))
      } else {
        this._notice('error', t('usb.loadFailedTitle'), err.message || t('usb.tryAgain'))
      }
      return false
    }
  }

  /**
   * Bring the board to its prompt and take the port for an upload: from here
   * to the friendly prompt that ends it, what the board says stays off the
   * terminal. A program that was running says its last words first, except
   * after an upload that left the board at its prompt: then nothing was.
   */
  async _ownPort() {
    // (One that was stopped may have left its gate, with little time to run.)
    if (this._resting || this._gate) this._gate = new UploadGate()
    this._resting = false
    // (Its traceback is the app's doing, and the prompt is not for the student: neither shows.)
    if (!(await this._quietInterrupt({ keep: true, prompt: false }))) throw new DeviceUnresponsive()
    this._gate ??= new UploadGate()
    // Nothing of the old program's is still on its way: the board is at its prompt.
    this.filter.reset()
  }

  /**
   * Interrupt what runs (repl.interrupt, with `how`) without the terminal
   * showing what that makes the board say. `quiet`: { keep, prompt }, what
   * shows all the same (_afterPrompt).
   */
  async _quietInterrupt(quiet, how) {
    this._quietStop = quiet
    try {
      return await this.repl.interrupt(how)
    } finally {
      // (A newer one may have its place, and what this one held.)
      if (this._quietStop === quiet) {
        this._quietStop = null
        const held = this._quietHeld
        this._quietHeld = ''
        // No prompt came: what it said was its own, and shows after all.
        if (held) this._show(latin1Bytes(held))
      }
    }
  }

  /** Write one file, the port already taken (_ownPort). The board is at its friendly prompt after. */
  _sendFile(name, source, onProgress) {
    return this.repl.writeFile(name, source, { onProgress, onLeave: () => this._leaveUpload() })
  }

  _leaveUpload() {
    if (this._gate) this._gate.leaving = true
  }

  /** An upload that did not finish: its gate opens at the prompt, or soon after if no prompt comes. */
  _dropGate(gate = this._gate) {
    if (gate) setTimeout(() => { if (this._gate === gate) this._gate = null }, GATE_GRACE_MS)
  }

  /** The board's own words about an upload it refused (a full or read-only drive), in the terminal. */
  _showBoardError(err) {
    if (!(err instanceof BoardError)) return
    const bytes = Uint8Array.from(`\r\n${err.traceback}\r\n`, (c) => c.charCodeAt(0))
    this.dispatchEvent(new CustomEvent('data', { detail: bytes }))
  }

  /** Write a file to the board without running it. */
  async writeFile(name, contents) {
    await this._filesDone()
    await this._parkDone()
    if (!this.isConnected || this.busy) return false
    const idle = this.state === State.READY
    this.busy = true
    this.repl.resume()
    try {
      await this._ownPort()
      await this._sendFile(name, contents, (fraction) => {
        this.dispatchEvent(new CustomEvent('progress', { detail: fraction }))
      })
      this._resting = true
      this._setState(State.READY, t('usb.saved', { file: name }))
      return true
    } catch (err) {
      if (err instanceof ReplAborted) {
        // Stop, which says so itself, or the cable.
        if (!this.isConnected) this._notice('error', t('usb.saveFailedTitle', { file: name }), t('usb.unplugged'))
        return false
      }
      console.error(err)
      this._showBoardError(err)
      this._leaveUpload()
      const answered = await this.repl.interrupt().catch(() => null)
      this._dropGate()
      // (null: Stop, Ctrl-C or the cable came in meanwhile.)
      if (answered && this.isConnected) {
        // What was running was stopped to make room for the file.
        this.parkActuators()
        this._setState(State.READY, t(idle ? 'usb.ready' : 'usb.stoppedReady'))
      } else if (answered === false && this.state === State.LOADING) {
        // A Stop that this save cut short. A program that was running may run
        // on, on a board that does not answer: it keeps its Stop button.
        this._setState(State.READY, t('usb.noAnswer'))
      }
      // CircuitPython's drive is read-only to code while a computer has it mounted.
      const readOnly = /Errno 30|Read-only|EROFS/i.test(err.message || '')
      this._notice('error', t('usb.saveFailedTitle', { file: name }), readOnly ? t('usb.readOnlyDetail') : err.message || t('usb.tryAgain'))
      return false
    } finally {
      this.busy = false
    }
  }

  // ------------------------------------------------------- the board's files

  /** What is at the top of the board's drive: [{ name, dir, size }], or null if it could not be read. */
  listFiles() {
    return this._withFiles((repl) => repl.listDir(), t('boardFiles.listFailed'))
  }

  /** A file's bytes, or null. */
  readFile(name) {
    return this._withFiles((repl) => repl.readBytes(name), t('boardFiles.readFailed', { file: name }))
  }

  /** Rename a file on the board; false if it could not be. Not on a MicroPython or CircuitPython board: its files are its own. */
  async renameFile(from, to) {
    if (this._generic) return false
    return !!(await this._withFiles((repl) => repl.rename(from, to).then(() => true), t('boardFiles.renameFailed', { file: from })))
  }

  /** Delete a file from the board; false if it could not be. Not on a MicroPython or CircuitPython board. */
  async deleteFile(name) {
    if (this._generic) return false
    return !!(await this._withFiles((repl) => repl.remove(name).then(() => true), t('boardFiles.deleteFailed', { file: name })))
  }

  /**
   * `job(repl)` at the board's raw REPL, with no program running, and what
   * it answers; null when the board is not free (not connected, busy,
   * running a program) or the job failed, which `failTitle` then says.
   */
  _withFiles(job, failTitle) {
    // One at a time, each after the last.
    const turn = (this._filesJob ?? Promise.resolve()).then(() => this._filesTurn(job, failTitle))
    const mine = (this._filesJob = turn.catch(() => null))
    mine.then(() => {
      if (this._filesJob === mine) this._filesJob = null
    })
    return turn
  }

  /** Until no job on the board's files is waiting or under way. */
  async _filesDone() {
    while (this._filesJob) await this._filesJob
  }

  /** A park still out (a program just stopped) has the prompt: it goes first. */
  async _parkDone() {
    for (let i = 0; this._parking && i < 40; i++) await new Promise((r) => setTimeout(r, 50))
  }

  async _filesTurn(job, failTitle) {
    await this._parkDone()
    // Only at the prompt: not while connecting (a board booting), sending or running.
    if (!this.isConnected || this.busy || this.state !== State.READY) return null
    this.busy = true
    this._muted = true
    this.repl.resume()
    try {
      if (!(await this.repl.interrupt())) throw new DeviceUnresponsive()
      await this.repl.enterRaw()
      try {
        return await job(this.repl)
      } finally {
        await this.repl.exitRaw()
      }
    } catch (err) {
      console.error(err)
      const readOnly = /Errno 30|Read-only|EROFS/i.test(err.message || '')
      const detail =
        err instanceof DeviceUnresponsive ? t('usb.notAnsweringDetail') : readOnly ? t('boardFiles.readOnly') : err.message || t('usb.tryAgain')
      this._notice('error', failTitle, detail)
      return null
    } finally {
      this._muted = false
      this.busy = false
    }
  }

  /**
   * Leave nothing moving. Only CodeBot has anything to park, and this is only
   * ever sent at a REPL prompt. That prompt's namespace is fresh (CircuitPython
   * starts the REPL clean after a program), so the line imports `motors`
   * itself, inside a try: it cannot raise, whatever the firmware holds.
   */
  parkActuators() {
    if (this.targetId === 'codebot' && this.isConnected && !this._parking) {
      this._parking = true
      this._parkRaw = ''
      this._parkHeld ??= ''
      this._parkSentAt = Date.now()
      this.link.send(PARK_CODEBOT)
      // A prompt that never comes must not hide the next program's errors.
      clearTimeout(this._parkTimer)
      this._parkTimer = setTimeout(() => {
        this._parking = false
        this._releasePark()
      }, PARK_ANSWER_MS)
    }
  }

  /**
   * Stop whatever the board is doing and get back to a prompt. `quiet`: no
   * warning if the board does not answer. `own`: the program is the board's
   * own, not the student's (connecting), and nothing it said as it ended shows.
   */
  async stop({ quiet = false, own = false } = {}) {
    if (!this.isConnected) return false
    const mine = (this._stopping = {})
    try {
      return await this._stop(quiet, own)
    } finally {
      // (a second Stop may have taken this one's place)
      if (this._stopping === mine) this._stopping = null
    }
  }

  async _stop(quiet, own) {
    await this._filesDone()
    // A program still being sent to the raw REPL: stop sending it first, or
    // the rest would arrive at the prompt Stop leaves the board at.
    const raw = this._raw
    // Submitted, and not taken yet: its "OK" is still to come.
    if (raw?.phase === 'ok' && !this._gate) this._gate = new UploadGate({ inRaw: true })
    const gate = this._gate
    if (raw) raw.cancelled = true
    this._resting = false
    this._leaveUpload()
    this.repl.cancelPending()
    if (this._sending) await this._sending.catch(() => {})
    if (!this.isConnected) return false
    // (Not busy: a Run pressed now takes over from this Stop. The prompts on
    // the way are Stop's all the same: _sniff looks at `_stopping`.)
    this.busy = false
    // Nothing of the program had printed yet: the soft reboot's words go unseen.
    this._endPreamble()
    // A program running from the raw REPL: its end, after Ctrl-C, is Stop's.
    if (raw) raw.stopping = true
    this.filter.suppressDebug(false)
    this.filter.reset()
    this._setState(State.LOADING, t('usb.stopping'))

    // Stopping is the app's doing, not the student's: the KeyboardInterrupt
    // traceback is hidden, up to the prompt it leaves (_afterPrompt).
    let stopped = false
    let superseded = false
    try {
      stopped = await this._quietInterrupt({ keep: !own, prompt: true }, { tries: 5, timeout: 900 })
    } catch (err) {
      if (!(err instanceof ReplAborted)) throw err
      superseded = true
    }
    // At the friendly prompt again, the raw REPL's markers are long gone; with
    // no answer at all, nothing is known of them, and everything shows; and a
    // program the board never took has no output to wait for.
    if (raw && this._raw === raw && (!superseded || raw.phase === 'ok')) this._raw = null
    this._dropGate(gate)
    // Another Ctrl-C, a new Run or the cable: what follows is theirs to say.
    if (superseded) return false
    if (stopped) {
      this.parkActuators()
      this._setState(State.READY, t('usb.stoppedReady'))
    } else {
      this._setState(State.READY, t('usb.noAnswer'))
      if (!quiet) {
        this._notice('warn', t('usb.notAnsweringTitle', { device: this.target?.name || t('device.generic') }), t('usb.notAnsweringDetail'))
      }
    }
    return stopped
  }

  // ---------------------------------------------------------------- events

  _setState(state, message) {
    this.state = state
    this.dispatchEvent(new CustomEvent('state', { detail: { state, message } }))
  }

  _notice(kind, title, detail) {
    this.dispatchEvent(new CustomEvent('notice', { detail: { kind, title, detail } }))
  }
}

class DeviceUnresponsive extends Error {
  constructor() {
    super('Device unresponsive')
    this.name = 'DeviceUnresponsive'
  }
}

/**
 * What a board said as Stop ended its program, without what Stop itself
 * caused: the KeyboardInterrupt traceback, "Code done running.", "Press any
 * key...", the reload note and the banner. What is left is the program's own.
 */
function withoutStopChatter(text) {
  const left = text
    .replace(/Traceback \(most recent call last\):\r?\n(?:[ \t][^\n]*\n)*KeyboardInterrupt:?[^\n]*(?:\n|$)/g, '')
    .split('\n')
    .filter((line) => {
      const l = line.replace(/\r$/, '').trim()
      return l && !/^(Code done running\.|Press any key to enter the REPL|Auto-reload is on|soft reboot$)/.test(l) && !/ on \d{4}-\d\d-\d\d; /.test(l)
    })
  return left.length ? `${left.join('\n')}\n` : ''
}

function friendlyOpenError(err) {
  const text = String(err?.message || err)
  if (/already open|in use|Failed to open/i.test(text)) {
    return t('usb.busy')
  }
  if (/denied|security/i.test(text)) {
    return t('usb.blocked')
  }
  return text
}

export { targetIdForPort }

registerDeviceKind('serial', () => new DeviceManager(), { label: t('kind.serial') })
