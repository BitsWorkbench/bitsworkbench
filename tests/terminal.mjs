/**
 * The terminal's handling of a board's line editor (src/ui/line-edits.js):
 * cursor-back becomes backspaces, clear-to-end-of-line clears the wrapped
 * rows too, colours and every other sequence go through untouched, and a
 * sequence split across reads is held until it is whole. And the app's own
 * lines (src/ui/app-lines.js) never split a line the board is writing, and
 * wrap at spaces, not in the middle of a word.
 */
import assert from 'node:assert/strict'
import { LineEdits } from '../src/ui/line-edits.js'
import { AppLines, wrapWords } from '../src/ui/app-lines.js'

let failed = 0
const test = (name, fn) => {
  try {
    fn()
    console.log(`  ok  ${name}`)
  } catch (err) {
    failed++
    console.log(`  FAIL  ${name}\n${err.message}`)
  }
}
const run = (...chunks) => {
  const f = new LineEdits()
  return chunks.map((c) => f.push(c)).join('')
}
const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0))
const text = (b) => String.fromCharCode(...b)

test('ESC [ n D becomes n backspaces', () => {
  assert.equal(run('abc\x1b[12Dxyz'), `abc${'\b'.repeat(12)}xyz`)
  assert.equal(run('\x1b[D'), '\b')
})
test('ESC [ K (and ESC [ 0 K) clears to the end of the screen', () => {
  assert.equal(run('1+1\x1b[K'), '1+1\x1b[J')
  assert.equal(run('1+1\x1b[0K'), '1+1\x1b[J')
  assert.equal(run('\x1b[2K'), '\x1b[2K')
})
test('colours, bold, reset and other sequences go through as they are', () => {
  for (const s of ['\x1b[31mRED\x1b[0m', '\x1b[1;38;5;208mORANGE\x1b[0m', '\x1b[38;2;10;20;30mrgb', '\x1b[?45h', '\x1b]0;title\x1b\\', '\x1b[2J\x1b[H', '\x1b[5C', '\x1bc']) {
    assert.equal(run(s), s, JSON.stringify(s))
  }
})
test('a sequence split across reads is held until whole', () => {
  assert.equal(run('ab\x1b', '[1', '2D', 'c'), `ab${'\b'.repeat(12)}c`)
  assert.equal(run('x\x1b[', 'K'), 'x\x1b[J')
  assert.equal(run('\x1b[3', '1mred'), '\x1b[31mred')
})
test('bytes in, bytes out, UTF-8 untouched', () => {
  const f = new LineEdits()
  const hi = new TextEncoder().encode('é🙂')
  const out = f.push(Uint8Array.from([...bytes('a\x1b[5D'), ...hi]))
  assert.ok(out instanceof Uint8Array)
  assert.equal(new TextDecoder().decode(out), `a${'\b'.repeat(5)}é🙂`)
  assert.equal(text(f.push(bytes('\x1b[K'))), '\x1b[J')
})
test('a long run of output goes through whole', () => {
  const big = 'x'.repeat(200000)
  assert.equal(run(big), big)
})

// The app's own lines among the board's (app-lines.js), drawn into one string.
const screen = ({ cols = 80, wait = 500 } = {}) => {
  const s = { out: '' }
  s.lines = new AppLines({ drawBoard: (d) => (s.out += typeof d === 'string' ? d : text(d)), drawApp: (t) => (s.out += t), cols: () => cols, wait })
  return s
}
const BANNER = 'FiriaLabs IoT Python 6.1.0 on 2021-10-20; CodeBot CB3 with ESP32S2'
test('an app line that comes while the board is part way through its banner waits for the banner\'s line to end', () => {
  const s = screen()
  s.lines.board('\r\nFiriaLabs IoT Python 6.1.0 on 2021-10-20; Code')
  s.lines.line('CodeBot connected, firmware 6.1.0 (2021-10-20)', '\x1b[32m')
  s.lines.board('Bot CB3 with ESP32S2\r\n>>> ')
  assert.equal(s.out, `\r\n${BANNER}\r\n\r\n\x1b[32mCodeBot connected, firmware 6.1.0 (2021-10-20)\x1b[0m\r\n>>> `)
  clearTimeout(s.lines.timer)
})
test('and so does it when the board\'s words come as bytes', () => {
  const s = screen()
  s.lines.board(bytes('FiriaLabs IoT Python 6.1.0 on 2021-10-20; Code'))
  s.lines.line('connected', '\x1b[32m')
  s.lines.board(bytes('Bot CB3 with ESP32S2\r\n>>> '))
  assert.equal(s.out, `${BANNER}\r\n\r\n\x1b[32mconnected\x1b[0m\r\n>>> `)
})
test('an app line at the start of a line is drawn at once', () => {
  const s = screen()
  s.lines.board(`${BANNER}\r\n`)
  s.lines.line('connected', '\x1b[32m')
  assert.equal(s.out, `${BANNER}\r\n\r\n\x1b[32mconnected\x1b[0m\r\n`)
})
{
  // A line left open (a prompt) gets the app line after a short wait.
  const s = screen({ wait: 30 })
  s.lines.board('>>> ')
  s.lines.line('one', '\x1b[32m')
  s.lines.line('two', '\x1b[33m')
  const before = s.out
  await new Promise((r) => setTimeout(r, 60))
  test('a line left open (a prompt) gets the app line after a short wait, in order with any after it', () => {
    assert.equal(before, '>>> ')
    assert.equal(s.out, '>>> \r\n\x1b[32mone\x1b[0m\r\n\r\n\x1b[33mtwo\x1b[0m\r\n')
  })
}
test('a line said just before a run does not wait for an open line: it ends it, after any line waiting', () => {
  const s = screen()
  s.lines.board('>>> 1+1\r\n2\r\n>>> ')
  s.lines.line('one', '\x1b[32m')
  s.lines.line('Copied to the board: helper.py', '\x1b[32m', { now: true })
  s.lines.board('first line\r\n')
  assert.equal(s.out, '>>> 1+1\r\n2\r\n>>> \r\n\x1b[32mone\x1b[0m\r\n\r\n\x1b[32mCopied to the board: helper.py\x1b[0m\r\nfirst line\r\n')
  assert.equal(s.lines.timer, null)
})
test('an app line wraps at spaces to the terminal\'s width, each row in its colour', () => {
  const s = screen({ cols: 20 })
  s.lines.line('CodeBot connected, firmware 6.1.0 (2021-10-20)', '\x1b[32m')
  assert.equal(s.out, '\r\n\x1b[32mCodeBot connected,\x1b[0m\r\n\x1b[32mfirmware 6.1.0\x1b[0m\r\n\x1b[32m(2021-10-20)\x1b[0m\r\n')
  assert.ok(wrapWords('CodeBot connected, firmware 6.1.0 (2021-10-20)', 20).every((l) => l.length <= 20))
})
test('wrapping keeps its own line breaks, and leaves a word longer than a row whole', () => {
  assert.deepEqual(wrapWords('a b\r\nc', 80), ['a b', 'c'])
  assert.deepEqual(wrapWords('see https://bitsworkbench.org/a/very/long/path now', 10), ['see', 'https://bitsworkbench.org/a/very/long/path', 'now'])
})

if (failed) {
  console.error(`\n${failed} failed`)
  process.exit(1)
}
console.log('\nterminal: all good')
