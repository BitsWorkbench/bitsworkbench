/**
 * The app's own lines in the terminal ("CodeBot connected, firmware ..."),
 * kept whole among what the board says: one that comes while the board is
 * part way through a line waits for that line to end, so it never splits
 * it (the board's banner, read in two parts), and waits no longer than
 * `wait` ms, so a prompt left open still gets it. A line said just before
 * a run starts (`now`) does not wait: it ends the open line itself, so the
 * program's first output comes after it. Its words wrap at spaces to the
 * terminal's width, not in the middle of a word.
 */
const NEWLINE = 10

export class AppLines {
  /**
   * `drawBoard(data)`: draws what the board said (a string or bytes).
   * `drawApp(text)`: draws an app line, as text. `cols()`: the terminal's width.
   */
  constructor({ drawBoard, drawApp, cols, wait = 500 }) {
    this.drawBoard = drawBoard
    this.drawApp = drawApp
    this.cols = cols
    this.wait = wait
    this.open = false // the board's last line has begun and not ended
    this.held = [] // app lines waiting for it to end
    this.timer = null
  }

  /** What the board said: drawn now, with any app line waiting drawn as its line ends. */
  board(data) {
    const at = this.held.length ? newlineIn(data) : -1
    if (at < 0) return this._drawBoard(data)
    this._drawBoard(data.slice(0, at + 1))
    this._flush()
    if (at + 1 < data.length) this._drawBoard(data.slice(at + 1))
  }

  /**
   * An app line, in the colour `sgr` starts (an SGR sequence such as \x1b[32m).
   * `now`: drawn at once, after any line still waiting, ending the board's open line.
   */
  line(text, sgr, { now = false } = {}) {
    const lines = wrapWords(text, this.cols()).map((l) => `${sgr}${l}\x1b[0m`).join('\r\n')
    const drawn = `\r\n${lines}\r\n`
    if (now) {
      this._flush()
      return this.drawApp(drawn)
    }
    if (!this.open && !this.held.length) return this.drawApp(drawn)
    this.held.push(drawn)
    this.timer ??= setTimeout(() => this._flush(), this.wait)
  }

  _drawBoard(data) {
    if (!data.length) return
    const at = lastNewlineIn(data)
    this.open = at < data.length - 1
    this.drawBoard(data)
  }

  _flush() {
    clearTimeout(this.timer)
    this.timer = null
    const held = this.held
    this.held = []
    for (const text of held) this.drawApp(text)
    this.open = false
  }
}

/**
 * `text` with its words wrapped at spaces to `cols` columns, as lines (its
 * own line breaks kept). A word longer than a line is left whole, for the
 * terminal to wrap.
 */
export function wrapWords(text, cols) {
  const width = Math.max(1, Math.floor(cols) || 80)
  const out = []
  for (const para of String(text).split(/\r?\n/)) {
    let line = ''
    for (const word of para.split(' ')) {
      if (!line) line = word
      else if (line.length + 1 + word.length <= width) line += ` ${word}`
      else {
        out.push(line)
        line = word
      }
    }
    out.push(line)
  }
  return out
}

function newlineIn(data) {
  return typeof data === 'string' ? data.indexOf('\n') : data.indexOf(NEWLINE)
}

function lastNewlineIn(data) {
  return typeof data === 'string' ? data.lastIndexOf('\n') : data.lastIndexOf(NEWLINE)
}
