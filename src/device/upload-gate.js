/**
 * Keeps an upload's own conversation with the board off the terminal.
 *
 * To send a file or a program, the app enters the raw REPL ("raw REPL; CTRL-B
 * to exit") and gets a reply to every piece ("OK", two EOTs, ">"). None of it
 * is the student's. The gate goes by where the stream is, never by what a line
 * looks like: everything is held back from the moment the app has the port
 * until the friendly prompt that follows leaving the raw REPL, so a program
 * that prints "OK" or ">" is never touched.
 */
const ENTERED = 'raw REPL'
const PROMPT = '>>> '

export class UploadGate {
  /** @param {{inRaw?: boolean}} [opts] inRaw: the board is in the raw REPL already */
  constructor({ inRaw = false } = {}) {
    this._inRaw = inRaw
    this._tail = ''
    /** The app has asked the board to leave the raw REPL: the next friendly prompt opens the gate. */
    this.leaving = false
    /** The upload is over: what comes next is the board's to say. */
    this.open = false
  }

  /**
   * @param {Uint8Array} bytes from the board, split anywhere
   * @returns {Uint8Array} what comes after the upload's end (usually nothing)
   */
  push(bytes) {
    for (let i = 0; i < bytes.length; i++) {
      this._tail = (this._tail + String.fromCharCode(bytes[i])).slice(-ENTERED.length)
      // A prompt from before the raw REPL (an interrupt draws two) ends nothing.
      if (!this._inRaw) this._inRaw = this._tail === ENTERED
      else if (this.leaving && this._tail.endsWith(PROMPT)) {
        this.open = true
        return bytes.subarray(i + 1)
      }
    }
    return bytes.subarray(bytes.length)
  }
}
