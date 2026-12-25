/**
 * Talking to a Firia Labs board over its CircuitPython REPL.
 *
 * The protocol is the same one CodeSpace uses: drop into the raw REPL, write
 * the program to main.py a chunk at a time, then soft-reboot so the board
 * runs it. Everything here works on a latin-1 view of the byte stream, so a
 * multi-byte character can never split a match.
 */

export const CTRL_A = '\x01' // enter raw REPL
export const CTRL_B = '\x02' // exit raw REPL
export const CTRL_C = '\x03' // interrupt
export const CTRL_D = '\x04' // submit (raw) / soft reboot (friendly)

export const REPL_PROMPT = '>>> '
export const DEBUG_PROMPT = '<<< '

const CHUNK_SIZE = 1024
/** A program sent to the raw REPL goes in pieces this size, a breath apart: no board drops bytes. */
const EXEC_CHUNK = 256
const EXEC_PAUSE_MS = 8
const DEFAULT_TIMEOUT = 4000
/** What Ctrl-A answers, to its prompt: not the '>' of a friendly prompt still on its way. */
const RAW_BANNER = /raw REPL[^\n]*\n>/
/** Keep only enough tail to span a prompt split across two serial reads. */
const MATCH_TAIL = 4096

export class ReplTimeout extends Error {
  constructor(what) {
    super(`Timed out waiting for ${what}`)
    this.name = 'ReplTimeout'
  }
}

export class ReplAborted extends Error {
  constructor() {
    super('Interrupted')
    this.name = 'ReplAborted'
  }
}

/** The board raised an error at a line of the app's own: `message` is its last line, `traceback` all of it. */
export class BoardError extends Error {
  /** @param {string} reply the raw REPL's whole reply (latin-1): OK, output, EOT, error, EOT, `>` */
  constructor(reply) {
    super(replErrorText(reply))
    this.name = 'BoardError'
    this.traceback = reply.slice(reply.indexOf('Traceback')).split('\x04')[0].trimEnd()
  }
}

export class Repl {
  /** @param {{send: (data: string|Uint8Array) => Promise<void>}} link */
  constructor(link) {
    this.link = link
    this._pending = null
    this._watchers = new Set()
    this.aborted = false
  }

  /** Feed decoded (latin-1) serial text in. Called for every read. */
  feed(text) {
    if (this._pending) {
      this._pending.buf += text
      if (this._pending.buf.length > MATCH_TAIL) {
        this._pending.buf = this._pending.buf.slice(-MATCH_TAIL)
      }
      if (this._pending.expect.test(this._pending.buf)) {
        const { resolve, buf } = this._pending
        this._pending = null
        resolve(buf)
      }
    }

    for (const watcher of [...this._watchers]) {
      watcher.buf = (watcher.buf + text).slice(-MATCH_TAIL)
      if (watcher.expect.test(watcher.buf)) {
        this._watchers.delete(watcher)
        watcher.resolve(watcher.buf)
      }
    }
  }

  /** Resolve once `expect` shows up in the stream (no writing involved). */
  waitFor(expect, timeout = DEFAULT_TIMEOUT) {
    return new Promise((resolve, reject) => {
      const watcher = { expect, buf: '', resolve }
      this._watchers.add(watcher)
      setTimeout(() => {
        if (this._watchers.delete(watcher)) reject(new ReplTimeout(String(expect)))
      }, timeout)
    })
  }

  /** Abandon anything in flight — used when the user hits Stop. */
  cancelPending(reason = new ReplAborted()) {
    this.aborted = true
    if (this._pending) {
      const { reject } = this._pending
      this._pending = null
      reject(reason)
    }
    for (const watcher of this._watchers) watcher.resolve?.('')
    this._watchers.clear()
  }

  resume() {
    this.aborted = false
  }

  /**
   * Send `cmd` and wait for `expect`. Resolves with everything received, or
   * throws ReplTimeout. The write is inside the race on purpose: a wedged
   * board stops draining USB and a blocked write would otherwise hang us.
   */
  async send(cmd, { expect = />/, submit = false, timeout = DEFAULT_TIMEOUT } = {}) {
    if (this.aborted) throw new ReplAborted()

    const payload = submit ? cmd + CTRL_D : cmd
    // One conversation at a time: a wait this one takes the place of is over
    // (a Stop that a new Run overtook), and must not try again later.
    this._pending?.reject(new ReplAborted())
    // Only its own wait is this call's to end: a newer one may be in its place.
    let mine
    const release = () => {
      if (this._pending === mine) this._pending = null
    }
    let timer
    const answer = new Promise((resolve, reject) => {
      this._pending = mine = { expect, buf: '', resolve, reject }
      timer = setTimeout(() => {
        release()
        reject(new ReplTimeout(String(expect)))
      }, timeout)
    })
    // Nothing awaits `answer` until the write below settles; absorb an early
    // rejection so it can never surface as an unhandled rejection.
    answer.catch(() => {})

    try {
      await this.link.send(payload)
      return await answer
    } finally {
      clearTimeout(timer)
      release()
    }
  }

  /** Try to get back to a friendly `>>>` prompt. Returns true if we did. */
  async interrupt({ tries = 4, timeout = 900 } = {}) {
    this.resume()
    for (let i = 0; i < tries; i++) {
      try {
        await this.send(CTRL_B + CTRL_C, { expect: />>> /, timeout })
        return true
      } catch (err) {
        if (err instanceof ReplAborted) throw err
      }
    }
    return false
  }

  /**
   * Run one line of the app's own in the raw REPL. The whole reply is wanted,
   * to the raw prompt after its second EOT (a traceback's "<stdin>" has a '>'
   * of its own); a traceback in it is thrown as a BoardError.
   */
  async _exec(line, timeout) {
    const reply = await this.send(line, { submit: true, expect: /\x04>/, timeout })
    if (reply.includes('Traceback')) throw new BoardError(reply)
  }

  /**
   * Write `source` to `filename` on the board using the raw REPL, and come
   * back to the friendly prompt. When it throws, the board may still be in
   * the raw REPL: the caller brings it back (interrupt).
   * @param {object} [hooks]
   * @param {(fraction: number) => void} [hooks.onProgress]
   * @param {() => void} [hooks.onLeave] called just before the raw REPL is left: the next friendly prompt ends the upload
   */
  async writeFile(filename, source, { onProgress, onLeave } = {}) {
    const body = source.replace(/\r\n/g, '\n')

    await this.send(CTRL_A, { expect: RAW_BANNER, timeout: 3000 })
    // The file may not open (a CircuitPython drive is read-only to code while
    // a computer has it): _exec says why, not what failed after it.
    await this._exec(`fd=open(${JSON.stringify(filename)}, "wb")`)
    await this._exec('w=fd.write')

    for (let i = 0; i < body.length; i += CHUNK_SIZE) {
      // Each chunk travels inside a triple-quoted Python literal. Escaping
      // every backslash and every quote keeps the student's own source
      // completely untouched — even if it contains ''' itself.
      const chunk = body
        .substr(i, CHUNK_SIZE)
        .replace(/\\/g, '\\x5c')
        .replace(/'/g, "\\'")
      await this._exec(`w('''${chunk}'''.encode('utf-8'))`, 6000)
      onProgress?.(Math.min(1, (i + CHUNK_SIZE) / Math.max(1, body.length)))
    }

    await this._exec('fd.close()')
    // Flush to flash where the port supports it; harmless where it does not.
    await this._exec('try:\n import os\n os.sync()\nexcept Exception: pass', 6000)
    onLeave?.()
    await this.send(CTRL_B, { expect: />>> /, timeout: 3000 })
    onProgress?.(1)
  }
}

/**
 * Start `source` running from the raw REPL, as `mpremote run` does: nothing
 * is written to the board's files. Resolves once the board has accepted the
 * program ("OK"); what it prints, and the end of the run (two EOTs and the
 * raw prompt), arrive on the stream like any other output.
 * @param {Repl} repl
 * @param {{onProgress?: (fraction: number) => void, onSubmit?: () => void, cancelled?: () => boolean}} [hooks]
 *   onSubmit is called just before the program is submitted: what the board
 *   says from then on is the program's. cancelled is asked before every
 *   piece: true (the student pressed Stop) ends the sending there, with
 *   ReplAborted, before anything more reaches the board.
 */
export async function execRaw(repl, source, { onProgress, onSubmit, cancelled } = {}) {
  // In bytes, so a character is never cut in two between pieces.
  const body = new TextEncoder().encode(source.replace(/\r\n/g, '\n'))
  const stop = () => {
    if (repl.aborted || cancelled?.()) throw new ReplAborted()
  }
  stop()
  await repl.send(CTRL_A, { expect: RAW_BANNER, timeout: 3000 })
  for (let i = 0; i < body.length; i += EXEC_CHUNK) {
    stop()
    await repl.link.send(body.subarray(i, i + EXEC_CHUNK))
    await new Promise((r) => setTimeout(r, EXEC_PAUSE_MS))
    onProgress?.(Math.min(1, (i + EXEC_CHUNK) / Math.max(1, body.length)))
  }
  stop()
  onSubmit?.()
  await repl.send(CTRL_D, { expect: /OK/, timeout: 4000 })
  onProgress?.(1)
}

/** Pull the useful line out of a raw-REPL traceback. */
export function replErrorText(text) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\x04/g, '').trim())
    .filter((l) => l && l !== '>')
  const last = lines[lines.length - 1]
  return last && last !== '>' ? last : 'The device reported an error.'
}
