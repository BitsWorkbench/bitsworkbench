/**
 * Splits what a Firia Labs board says into what the terminal shows and what
 * it does not, so students only ever see their own output.
 *
 *   0xC2 0xAB ... 0xC2 0xBB   debugger output (dropped)
 *   0xC2 0xB7                 variable-report prefix (dropped to end marker)
 *   C0 DE CA FE + u32 len     an embedded data record (data-pipe.js): handed
 *                             to onRecord, ack'd every 1 KiB
 *   ...with a high length byte of 0x01 meaning "ping me back"
 *
 * The one thing we must answer is the device's ping, or it stalls; the acks
 * keep a large record (a camera frame) flowing at full speed.
 */
import { MAGIC, ACK, ACK_EVERY, PING_REPLY, DESCRIPTOR_LEN, isPing, decodeRecord, typeName } from './data-pipe.js'

const ESC = 0xc2
const ENTER_DEBUG = 0xab
const EXIT_DEBUG = 0xbb
const VAR_PREFIX = 0xb7

// A record longer than this is noise that happened to start with the magic.
const MAX_RECORD = 16 * 1024 * 1024
// A record that stops arriving for this long is abandoned (as CodeSpace does).
const STALL_MS = 2000
// While a large record arrives, progress is reported about this often.
const PROGRESS_EVERY = 4096

const ST_ON = 0
const ST_ON_ESC = 1
const ST_OFF = 2
const ST_OFF_ESC = 3
const ST_MAGIC = 4
const ST_LEN = 5
const ST_BLOB = 6

export class ConsoleFilter {
  /**
   * @param {(bytes: Uint8Array) => void} reply used to ack / answer pings
   * @param {object} [opts]
   * @param {(record: object) => void} [opts.onRecord] each finished record, decoded (data-pipe.js)
   * @param {(p: {type: string, received: number, total: number, failed?: boolean}) => void} [opts.onProgress]
   *   a large record on its way (type known once its descriptor is in); `failed` when it stalls
   * @param {boolean} [opts.ack] send the 1 KiB acks (a real board wants them; default true)
   * @param {boolean} [opts.debugger] hide the debugger's bracketed output (default true). The
   *   simulator has no debugger, so there 0xC2 0xAB is only a printed «.
   */
  constructor(reply, { onRecord, onProgress, ack = true, debugger: debug = true } = {}) {
    this._reply = reply || (() => {})
    this.onRecord = onRecord || null
    this.onProgress = onProgress || null
    this._ack = ack
    this._esc = debug ? ESC : -1
    this._stallTimer = null
    this.reset()
  }

  reset() {
    this._state = ST_ON
    this._scratch = []
    this._blob = null
    this._blobAt = 0
    this._unacked = 0
    this._nextProgress = 0
    this._clearStall()
  }

  /** Drop the debugger back into "show everything" mode. */
  suppressDebug(on) {
    this._state = on ? ST_OFF : ST_ON
  }

  /** True while debugger output is being swallowed. */
  get suppressed() {
    return this._state === ST_OFF || this._state === ST_OFF_ESC
  }

  /** True while a record is part way in. */
  get inRecord() {
    return this._state === ST_MAGIC || this._state === ST_LEN || this._state === ST_BLOB
  }

  /**
   * @param {Uint8Array} bytes raw from the serial port
   * @returns {Uint8Array} what the terminal should show
   */
  push(bytes) {
    const out = new Uint8Array(bytes.length + 4)
    let n = 0

    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i]

      switch (this._state) {
        case ST_ON:
          if (b === this._esc) this._state = ST_ON_ESC
          else if (b === MAGIC[0]) {
            this._scratch = [b]
            this._state = ST_MAGIC
          } else out[n++] = b
          break

        case ST_ON_ESC:
          if (b === ENTER_DEBUG || b === VAR_PREFIX) this._state = ST_OFF
          else {
            out[n++] = ESC
            this._state = ST_ON
            i-- // look at this byte again as ordinary output (it may start a record)
          }
          break

        case ST_OFF:
          if (b === ESC) this._state = ST_OFF_ESC
          break

        case ST_OFF_ESC:
          this._state = b === EXIT_DEBUG ? ST_ON : ST_OFF
          break

        case ST_MAGIC:
          if (b === MAGIC[this._scratch.length]) {
            this._scratch.push(b)
            if (this._scratch.length === 4) {
              this._scratch = []
              this._state = ST_LEN
            }
          } else {
            // Not a record after all: the bytes so far were output. Only the
            // first can begin the magic again, and it did not; this byte
            // gets a fresh look.
            for (const v of this._scratch) out[n++] = v
            this._scratch = []
            this._state = ST_ON
            i--
          }
          break

        case ST_LEN:
          this._scratch.push(b)
          if (this._scratch.length === 4) {
            const s = this._scratch
            const len = ((s[0] << 24) | (s[1] << 16) | (s[2] << 8) | s[3]) >>> 0
            this._scratch = []
            if (isPing(len)) {
              // Device is checking we are still here.
              this._reply(new TextEncoder().encode(PING_REPLY))
              this._state = ST_ON
            } else if (len === 0 || len > MAX_RECORD) {
              this._state = ST_ON
            } else {
              this._blob = new Uint8Array(len)
              this._blobAt = 0
              this._unacked = 0
              this._nextProgress = DESCRIPTOR_LEN
              this._state = ST_BLOB
            }
          }
          break

        case ST_BLOB: {
          // Take as much of this chunk as the record still needs, in one go.
          const take = Math.min(this._blob.length - this._blobAt, bytes.length - i)
          this._blob.set(bytes.subarray(i, i + take), this._blobAt)
          this._blobAt += take
          i += take - 1
          if (this._ack) {
            this._unacked += take
            while (this._unacked >= ACK_EVERY) {
              this._reply(new Uint8Array([ACK]))
              this._unacked -= ACK_EVERY
            }
          }
          if (this._blobAt >= this._blob.length) this._finish()
          else if (this._blobAt >= this._nextProgress) {
            this._progress()
            this._nextProgress = this._blobAt + PROGRESS_EVERY
          }
          break
        }
      }
    }

    if (this._state === ST_BLOB) this._armStall()
    else this._clearStall()
    return out.subarray(0, n)
  }

  _finish() {
    const blob = this._blob
    this._blob = null
    this._unacked = 0
    this._state = ST_ON
    this._clearStall()
    if (!this.onRecord) return
    try {
      this.onRecord(decodeRecord(blob))
    } catch (err) {
      console.error('data pipe: bad record', err)
    }
  }

  _progress(failed = false) {
    if (!this.onProgress || !this._blob) return
    const type = this._blobAt >= DESCRIPTOR_LEN ? typeName(this._blob.subarray(0, DESCRIPTOR_LEN)) : ''
    this.onProgress({ type, received: this._blobAt, total: this._blob.length, ...(failed ? { failed: true } : {}) })
  }

  // A record that stops part way (the board was unplugged or reset) must not
  // swallow everything after it: give up on it and show output again.
  _armStall() {
    this._clearStall()
    this._stallTimer = setTimeout(() => {
      this._stallTimer = null
      if (this._state !== ST_BLOB) return
      this._progress(true)
      this._blob = null
      this._state = ST_ON
    }, STALL_MS)
    this._stallTimer.unref?.() // under Node (the tests), never hold the process open
  }

  _clearStall() {
    if (this._stallTimer) clearTimeout(this._stallTimer)
    this._stallTimer = null
  }
}
