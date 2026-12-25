/**
 * Protocol tests that need no hardware and no browser.
 *
 * The important one is the file transfer: the chunks we send are Python
 * source, so we hand them to a real Python interpreter and check that what
 * the device would have written matches the program byte for byte.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Repl } from '../src/device/repl.js'
import { ConsoleFilter } from '../src/device/console-filter.js'
import { decodeRecord, encodeChart, encodeImage, encodePing, encodeText, rgb565ToRgba } from '../src/device/data-pipe.js'

let failures = 0
const check = (name, condition, detail = '') => {
  if (condition) console.log(`  ok  ${name}`)
  else {
    console.log(`  FAIL ${name} ${detail}`)
    failures++
  }
}

const latin1 = (bytes) => String.fromCharCode(...bytes)
const bytes = (...values) => Uint8Array.from(values)

// ------------------------------------------------------------ console filter
console.log('ConsoleFilter')
{
  const replies = []
  const filter = new ConsoleFilter((data) => replies.push(data))
  const enc = (s) => new TextEncoder().encode(s)

  check(
    'passes ordinary output through',
    latin1(filter.push(enc('hello\r\n'))) === 'hello\r\n',
  )

  // 0xC2 0xAB ... 0xC2 0xBB brackets debugger chatter.
  const withDebug = Uint8Array.from([
    ...enc('a'), 0xc2, 0xab, ...enc('block=x file=y line=3'), 0xc2, 0xbb, ...enc('b'),
  ])
  check('drops debugger chatter', latin1(filter.push(withDebug)) === 'ab')

  // Split across two reads, the way real serial data arrives.
  filter.reset()
  const first = filter.push(Uint8Array.from([...enc('a'), 0xc2]))
  const second = filter.push(Uint8Array.from([0xab, ...enc('noise'), 0xc2, 0xbb, ...enc('b')]))
  check('handles an escape split across reads', latin1(first) + latin1(second) === 'ab')

  // C0DECAFE + length with a high byte of 0x01 is the device's ping.
  filter.reset()
  replies.length = 0
  const ping = bytes(0xc0, 0xde, 0xca, 0xfe, 0x01, 0x00, 0x00, 0x00)
  check('swallows the ping', filter.push(ping).length === 0)
  check('answers the ping', replies.length === 1 && latin1(replies[0]) === 'OK\r')

  // A real blob is dropped, and normal output resumes straight after.
  filter.reset()
  const blob = Uint8Array.from([0xc0, 0xde, 0xca, 0xfe, 0, 0, 0, 3, 1, 2, 3, ...enc('done')])
  check('drops an embedded-data blob', latin1(filter.push(blob)) === 'done')

  // Four bytes that merely start like the magic must survive untouched.
  filter.reset()
  check(
    'keeps output that only looks like a blob header',
    latin1(filter.push(Uint8Array.from([0xc0, 0xde, 0xca, 0x41, ...enc('x')]))) ===
      latin1(Uint8Array.from([0xc0, 0xde, 0xca, 0x41, ...enc('x')])),
  )
}

// ---------------------------------------------------------- embedded data pipe
console.log('Embedded data pipe')
{
  const enc = (s) => new TextEncoder().encode(s)
  const hex = (b) => Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('')

  // The bytes CodeAIR's embedded_data.py writes, worked out by hand from its
  // struct formats, so the encoders are pinned to the device and not to
  // themselves.
  check('text: as the device writes it', hex(encodeText('hi')) ===
    'c0decafe' + '00000012' + hex(enc('text')) + '00'.repeat(12) + hex(enc('hi')))
  check('chart: as the device writes it', hex(encodeChart('alt', 1.5, { ms: 1000 })) ===
    'c0decafe' + '00000019' + hex(enc('chart')) + '00' + hex(enc('alt')) + '00'.repeat(7) + '00' + '3fc00000' + '000003e8')
  check('chart: a named series and two points', hex(encodeChart('imu', [[1, 1], [-2, 2]], { series: 'x', type: 'bar' })) ===
    'c0decafe' + '00000022' + hex(enc('chart')) + '01' + hex(enc('imu')) + '00'.repeat(7) + hex(enc('x')) + '00' +
    '3f800000' + '00000001' + 'c0000000' + '00000002')
  check('chart: the name is cut at 10 bytes', decodeRecord(encodeChart('altitude_meters', 1, { ms: 0 }).subarray(8)).name === 'altitude_m')
  const px = Uint8Array.from([0xf8, 0x00, 0x07, 0xe0, 0x00, 0x1f, 0xff, 0xff]) // red, green, blue, white
  check('image: as the device writes it', hex(encodeImage(2, 2, px)) ===
    'c0decafe' + '00000018' + hex(enc('image')) + '10' + '0002' + '0002' + '00'.repeat(6) + hex(px))
  check('ping: as the device writes it', hex(encodePing()) === 'c0decafe01000000')

  // Decoding what was encoded gives the call back.
  const rt = (bytes) => decodeRecord(bytes.subarray(8))
  check('text round-trips (UTF-8)', rt(encodeText('höhe 💚')).text === 'höhe 💚')
  const c = rt(encodeChart('temp', [[21.5, 10], [22, 20]], { series: 'room' }))
  check('chart round-trips', c.type === 'chart' && c.name === 'temp' && c.kind === 'line' && c.series === 'room' &&
    JSON.stringify(c.points) === '[[21.5,10],[22,20]]', JSON.stringify(c))
  check('chart: the default series is empty', rt(encodeChart('t', 3, { ms: 5 })).series === '')
  const im = rt(encodeImage(2, 2, px))
  check('image round-trips', im.type === 'image' && im.width === 2 && im.height === 2 && im.bpp === 16 && hex(im.pixels) === hex(px))
  check('RGB565 to RGBA', hex(rgb565ToRgba(px, 2, 2)) === 'ff0000ff' + '00ff00ff' + '0000ffff' + 'ffffffff')
  check('an unknown type is reported, not thrown', rt(Uint8Array.from([...encodeText('x').subarray(0, 8), ...enc('graph'), ...new Uint8Array(11)])).type === 'unknown')

  // The filter: records between output, split at every byte, in one stream.
  const stream = Uint8Array.from([
    ...enc('before\r\n'),
    ...encodeChart('alt', 0.25, { ms: 7 }),
    ...enc('mid'), 0xc0, 0x41, // a lone 0xC0 that is not a record
    ...encodePing(),
    ...encodeImage(2, 2, px),
    ...encodeText('done'),
    ...enc('after\r\n'),
  ])
  const wantText = latin1(enc('before\r\nmid')) + '\xc0A' + 'after\r\n'
  let allSplitsOk = true
  let detail = ''
  for (let cut = 0; cut <= stream.length; cut++) {
    const records = []
    const replies = []
    const f = new ConsoleFilter((r) => replies.push(latin1(r)), { onRecord: (r) => records.push(r) })
    const shown = latin1(f.push(stream.subarray(0, cut))) + latin1(f.push(stream.subarray(cut)))
    const ok = shown === wantText && records.length === 3 && replies.join('') === 'OK\r' &&
      records[0].type === 'chart' && records[0].points[0][0] === 0.25 &&
      records[1].type === 'image' && hex(records[1].pixels) === hex(px) &&
      records[2].type === 'text' && records[2].text === 'done'
    if (!ok) { allSplitsOk = false; detail = `cut at ${cut}: ${JSON.stringify(shown)} ${records.map((r) => r.type)}`; break }
  }
  check('records and output survive a split at every byte', allSplitsOk, detail)

  {
    const records = []
    const f = new ConsoleFilter(() => {}, { onRecord: (r) => records.push(r) })
    const out = []
    for (const b of stream) out.push(latin1(f.push(Uint8Array.of(b))))
    check('one byte at a time', out.join('') === wantText && records.length === 3)
  }

  // 0xC0 0xC0 DE CA FE: the second 0xC0 starts the record.
  {
    const records = []
    const f = new ConsoleFilter(() => {}, { onRecord: (r) => records.push(r) })
    const shown = latin1(f.push(Uint8Array.from([0xc0, ...encodeText('x')])))
    check('a record right after a stray 0xC0', shown === '\xc0' && records.length === 1 && records[0].text === 'x')
  }

  // A camera frame: one ACK per 1024 bytes of the record, as the firmware waits for.
  {
    const frameBytes = encodeImage(160, 120, new Uint8Array(160 * 120 * 2))
    let acks = 0
    const progress = []
    const records = []
    const f = new ConsoleFilter((r) => { if (r[0] === 0x06) acks++ }, {
      onRecord: (r) => records.push(r), onProgress: (p) => progress.push(p),
    })
    for (let i = 0; i < frameBytes.length; i += 64) f.push(frameBytes.subarray(i, i + 64))
    check('acks every 1024 bytes of a frame', acks === Math.floor((frameBytes.length - 8) / 1024), `(got ${acks})`)
    check('a 160 x 120 frame arrives', records.length === 1 && records[0].width === 160 && records[0].height === 120)
    check('reports progress on a frame', progress.length > 3 && progress.every((p) => p.type === 'image' && p.total === 16 + 38400))
    const quiet = new ConsoleFilter((r) => { if (r[0] === 0x06) acks = -1 }, { ack: false })
    quiet.push(frameBytes)
    check('sends no acks when told not to (the simulator)', acks !== -1)
  }

  // A plain REPL session on a real board, with no records in it, reaches the
  // terminal byte for byte, split anywhere, and raises no record: a banner,
  // prompts, ANSI colours, line editing (backspace, cursor moves), Ctrl-C's
  // traceback, and UTF-8 text from every range (accents, °, emoji, CJK).
  {
    const session = enc([
      'Adafruit CircuitPython 9.2.1 on 2026-11-12; CodeAIR with ESP32S3\r\n>>> ',
      'print("héllo ° 💚 日本 ñ ü € ½ ©")\r\nhéllo ° 💚 日本 ñ ü € ½ ©\r\n>>> ',
      'for i in range(2):\r\n...     print(i)\r\n...     \r\n0\r\n1\r\n>>> ',
      'abc\x08\x08\x08\x1b[K\x1b[1D\x1b[2C\x1b[32mgreen\x1b[0m\r\n',
      '\x03Traceback (most recent call last):\r\n  File "main.py", line 3, in <module>\r\nKeyboardInterrupt: \r\n',
      'Code done running.\r\n\r\nPress any key to enter the REPL. Use CTRL-D to reload.\r\n',
      [...Array(0x7ff - 0xa0)].map((_, k) => String.fromCodePoint(0xa0 + k)).filter((c) => c !== '«' && c !== '·').join(''),
    ].join(''))
    let same = true
    let raised = 0
    let replies = 0
    for (const cut of [0, 1, 7, 64, 333, session.length - 1]) {
      const f = new ConsoleFilter(() => replies++, { onRecord: () => raised++, onProgress: () => raised++ })
      const shown = Uint8Array.from([...f.push(session.subarray(0, cut)), ...f.push(session.subarray(cut))])
      if (shown.length !== session.length || shown.some((b, i) => b !== session[i])) same = false
    }
    check('a plain REPL session passes through byte for byte', same)
    check('and raises no record, sends nothing back', raised === 0 && replies === 0)
  }

  // A record cut off part way is abandoned, and output shows again.
  {
    const progress = []
    const f = new ConsoleFilter(() => {}, { onProgress: (p) => progress.push(p) })
    f.push(encodeImage(160, 120, new Uint8Array(160 * 120 * 2)).subarray(0, 5000))
    check('a stalled record holds the stream', f.inRecord && latin1(f.push(enc('xyz'))) === '')
    await new Promise((r) => setTimeout(r, 2100))
    check('a stalled record is abandoned after 2 seconds', !f.inRecord && progress.at(-1)?.failed === true)
    check('output shows again after a stall', latin1(f.push(enc('back'))) === 'back')
  }
}

// -------------------------------------------------------------- file transfer
console.log('Repl.writeFile')
{
  const source = [
    "print('quotes and \\\\ backslashes')",
    'text = "she said \'hi\'"',
    "trailing = 'ends with a quote:'",
    '# a long line to force a second chunk: ' + 'x'.repeat(1200),
    "emoji = '💚 ünïcode'",
    "doc = '''a triple-quoted string, right in the source'''",
    'other = ' + '"'.repeat(3) + 'double triple' + '"'.repeat(3),
    '',
  ].join('\n')

  const sent = []
  const fakeLink = {
    send(data) {
      sent.push(data)
      // Every raw-REPL submission is answered with a prompt; Ctrl-A and Ctrl-B as a board answers them.
      const answer = data === '\x01' ? 'raw REPL; CTRL-B to exit\r\n>' : data === '\x02' ? '\r\n>>> ' : 'OK\x04\x04>'
      queueMicrotask(() => repl.feed(answer))
      return Promise.resolve()
    },
  }
  const repl = new Repl(fakeLink)
  await repl.writeFile('main.py', source)

  const writes = sent
    .join('')
    .split('\x04')
    .map((line) => line.trim())
    .filter((line) => line.startsWith("w('''"))
  check('splits into chunks', writes.length >= 2, `(got ${writes.length})`)

  const dir = mkdtempSync(join(tmpdir(), 'ocb-'))
  const outPath = join(dir, 'out.bin')
  const script = [
    'import io',
    '_buf = io.BytesIO()',
    'def w(data): _buf.write(data)',
    ...writes,
    `open(${JSON.stringify(outPath)}, "wb").write(_buf.getvalue())`,
  ].join('\n')
  writeFileSync(join(dir, 'replay.py'), script)
  execFileSync('python3', [join(dir, 'replay.py')])

  const rebuilt = readFileSync(outPath, 'utf8')
  check('device would reconstruct the program exactly', rebuilt === source, `\n--- got ---\n${rebuilt}\n--- want ---\n${source}`)
}

console.log(failures ? `\n${failures} failure(s)` : '\nAll good.')
process.exit(failures ? 1 : 0)
