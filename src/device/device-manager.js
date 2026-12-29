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
const PARK_CODEBOT ='exec("try:\\n from botcore import motors\\n motors.enable(False)\\nexcept Exception:\\n pass")\r'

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
    const stopped = await this.stop({ quiet: true }).catch(() => false)
    if (!stopped && this.isConnected && !this.busy) this._setState(State.RUNNING, t('usb.alreadyRunning'))
  }

  _onDisconnected() {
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
    this._sniff(text)

    if (this._gate) {
      bytes = this._gate.push(bytes)
      if (this._gate.open) this._gate = null
    }
    // Only Firia Labs firmware brackets its debugger's chatter; on any other
    // board those bytes are the program's own.
    const visible = this._generic ? this._genericVisible(bytes) : this.filter.push(bytes)
    if (visible.length) {
      this._resting = false
      this.dispatchEvent(new CustomEvent('data', { detail: visible }))
    }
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
    const prompt = text.includes('>>> ')
    if (prompt) {
      this._sawPrompt = true
      this._clearBootTimers()
      if (!this.busy && this.state !== State.READY) {
        this._setState(State.READY, t('usb.ready'))
      }
      // A MicroPython / CircuitPython board names itself in its banner, which
      // Ctrl-B at the prompt prints: ask once, so the blocks write its Python.
      if (this._generic && !this._askedBanner && !this.busy && !this._raw) {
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
      for (const target of Object.values(TARGETS)) {
        const m = target.bootRegex.exec(text)
        if (m) {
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

    if (/Code done running\.|MP-Complete/.test(text) && !this.busy) {
      this._setState(State.READY, t('usb.finished'))
    }

    this._checkTraceback(text)
    // The prompt that answers a park ends it; a traceback before it (read
    // just above) was the park's.
    if (prompt) this._parking = false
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

    const lineMatch = [...frames.matchAll(/line (\d+)/g)].pop()
    const [name, ...rest] = errorLine.split(':')
    // A crashed CodeBot program leaves the wheels turning; park them.
    if (!this.busy) this.parkActuators()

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
    if (!this.isConnected) return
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

      // Soft reboot: the board auto-runs main.py on the way back up.
      this.link.send(CTRL_D)

      if (DEBUGGER_TARGETS.has(this.targetId)) {
        // These builds halt at a debug prompt on restart; tell them to go.
        try {
          await this.repl.waitFor(/<<< /, 4000)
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

      this.busy = false
      this._setState(State.RUNNING, t('usb.running'))
      return true
    } catch (err) {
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
    if (!(await this.repl.interrupt())) throw new DeviceUnresponsive()
    this._gate ??= new UploadGate()
    // Nothing of the old program's is still on its way: the board is at its prompt.
    this.filter.reset()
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

  /**
   * Leave nothing moving. Only CodeBot has anything to park, and this is only
   * ever sent at a REPL prompt. That prompt's namespace is fresh (CircuitPython
   * starts the REPL clean after a program), so the line imports `motors`
   * itself, inside a try: it cannot raise, whatever the firmware holds.
   */
  parkActuators() {
    if (this.targetId === 'codebot' && this.isConnected && !this._parking) {
      this._parking = true
      this.link.send(PARK_CODEBOT)
      // A prompt that never comes must not hide the next program's errors.
      clearTimeout(this._parkTimer)
      this._parkTimer = setTimeout(() => (this._parking = false), PARK_ANSWER_MS)
    }
  }

  /** Stop whatever the board is doing and get back to a prompt. */
  async stop({ quiet = false } = {}) {
    if (!this.isConnected) return false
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
    this.busy = false
    // A program running from the raw REPL: its end, after Ctrl-C, is Stop's.
    if (raw) raw.stopping = true
    this.filter.suppressDebug(false)
    this.filter.reset()
    this._setState(State.LOADING, t('usb.stopping'))

    let stopped = false
    let superseded = false
    try {
      stopped = await this.repl.interrupt({ tries: 5, timeout: 900 })
    } catch (err) {
      if (!(err instanceof ReplAborted)) throw err
      superseded = true
    }
    // At the friendly prompt again, the raw REPL's markers are long gone; and
    // a program the board never took has no output to wait for.
    if (raw && this._raw === raw && (stopped || raw.phase === 'ok')) this._raw = null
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
