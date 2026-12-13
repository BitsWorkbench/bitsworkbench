/**
 * The board's files on a real board, with no hardware: the device manager
 * lists, reads, renames and deletes over a stand-in serial link whose raw
 * REPL runs each command in a real Python, in a folder that stands for the
 * board's drive. Checked: every name and byte comes back whole (non-ASCII
 * names, a file bigger than one reply, the debugger's own marker bytes in
 * it), a long listing of long names comes in pages that each fit a reply,
 * nothing reaches the terminal, the board is back at its prompt after each
 * action (keys typed meanwhile, and Stop, included), a failure names the
 * file, and a MicroPython board's files are not changed.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeviceManager } from '../src/device/device-manager.js'

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${name} ${ok ? '' : detail}`)
  if (!ok) failures++
}

const drive = mkdtempSync(join(tmpdir(), 'ocb-drive-'))
writeFileSync(join(drive, 'main.py'), 'print("main")\n')
writeFileSync(join(drive, 'helpers.py'), 'def hi():\n    return 1\n')
writeFileSync(join(drive, 'música.txt'), 'ñ\n')
// Bigger than one reply, with the debugger's markers (C2 AB) and every byte value in it.
const big = Uint8Array.from({ length: 5000 }, (_, i) => (i % 7 === 0 ? 0xc2 : i % 7 === 1 ? 0xab : i % 256))
writeFileSync(join(drive, 'big.bin'), big)
for (let i = 0; i < 40; i++) writeFileSync(join(drive, `f${String(i).padStart(2, '0')}.py`), `x = ${i}\n`)
// Long names: a page of them must still fit one reply.
for (let i = 0; i < 12; i++) writeFileSync(join(drive, `${'n'.repeat(200)}${i}.py`), '')
mkdirSync(join(drive, 'lib'))

const latin1 = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff)

/** A board at its prompt: the raw REPL runs each submission in Python, in the drive's folder. */
function standInBoard(device) {
  let raw = false
  let code = ''
  const say = (text) => setTimeout(() => device._onBytes(latin1(text)), 1)
  return {
    isOpen: true,
    get raw() {
      return raw
    },
    async send(data) {
      const text = typeof data === 'string' ? data : new TextDecoder('latin1').decode(data)
      for (const ch of text) {
        if (!raw) {
          if (ch === '\x03') say('\r\n>>> ')
          else if (ch === '\x01') (raw = true), (code = ''), say('raw REPL; CTRL-B to exit\r\n>')
        } else if (ch === '\x02') {
          raw = false
          say('\r\nAdafruit CircuitPython 9.2.1 on 2024-11-20; Firia Labs CodeBot\r\n>>> ')
        } else if (ch === '\x04') {
          const ran = spawnSync('python3', ['-c', code], { cwd: drive, encoding: 'latin1' })
          code = ''
          // A Python traceback, as a board's, ends with the error's line.
          say(`OK${ran.stdout}\x04${ran.stderr}\x04>`)
        } else {
          code += ch
        }
      }
    },
  }
}

const device = new DeviceManager()
const link = standInBoard(device)
device.link = link
device.repl.link = link
device.state = 'ready'
device.targetId = 'codebot'
const shown = []
const notices = []
device.addEventListener('data', (e) => shown.push(e.detail))
device.addEventListener('notice', (e) => notices.push(e.detail))

console.log('Listing')
const listed = await device.listFiles()
const names = (listed ?? []).map((e) => e.name)
check('lists every entry at the top of the drive, over many pages', listed?.length === 57, `(${listed?.length})`)
check('long names whole', names.filter((n) => n.startsWith('n'.repeat(200))).length === 12)
check('and the board is back at its prompt', !link.raw)
check('a name in other letters comes back whole', names.includes('música.txt'))
check('folders are marked as folders', listed?.find((e) => e.name === 'lib')?.dir === true && listed.find((e) => e.name === 'main.py')?.dir === false)
check('with each file\'s size', listed?.find((e) => e.name === 'big.bin')?.size === 5000)

console.log('Reading')
const bytes = await device.readFile('big.bin')
check('a file bigger than one reply comes back byte for byte', bytes && bytes.length === big.length && bytes.every((b, i) => b === big[i]))
check('text in other letters too', new TextDecoder().decode(await device.readFile('música.txt')) === 'ñ\n')

console.log('Changing')
check('renames a file', (await device.renameFile('helpers.py', 'tools.py')) === true && existsSync(join(drive, 'tools.py')) && !existsSync(join(drive, 'helpers.py')))
check('deletes a file', (await device.deleteFile('tools.py')) === true && !existsSync(join(drive, 'tools.py')))
check('back at its prompt after changing', !link.raw)
check('main.py is untouched', readFileSync(join(drive, 'main.py'), 'utf8') === 'print("main")\n')

console.log('Quiet')
check('nothing of it reaches the terminal', shown.length === 0, `(${shown.map((b) => new TextDecoder().decode(b)).join('|')})`)
check('the debugger filter was not left muted by the file\'s bytes', !device.filter.suppressed)
check('the board is free again', device.busy === false)

console.log('Interrupted')
{
  const reading = device.listFiles()
  device.sendRaw('print(1)\r\x03')
  const got = await reading
  check('keys typed while it reads are dropped, and the listing still comes', got?.length === 56, `(${got?.length})`)
  check('the board is back at its prompt', !link.raw)
  const copying = device.readFile('big.bin')
  const stopped = device.stop({ quiet: true })
  const [bytes2] = await Promise.all([copying, stopped])
  check('Stop waits for a read under way, which finishes whole', bytes2?.length === big.length)
  check('and leaves the board at its prompt', !link.raw)
  device.state = 'ready'
}

console.log('Failing')
check('a file that is not there reads as null', (await device.readFile('nope.py')) === null)
check('and the notice names it', notices.some((n) => /nope\.py/.test(n.title)), JSON.stringify(notices))

console.log('A MicroPython board')
device.targetId = 'generic'
check('its files are not renamed', (await device.renameFile('f00.py', 'g.py')) === false && existsSync(join(drive, 'f00.py')))
check('nor deleted', (await device.deleteFile('f00.py')) === false && existsSync(join(drive, 'f00.py')))
check('but are listed', ((await device.listFiles()) ?? []).length === 56)

console.log('A program running')
device.targetId = 'codebot'
device.state = 'running'
check('nothing is read while a program runs', (await device.listFiles()) === null)

console.log(failures ? `\n${failures} failure(s)` : '\nAll good.')
process.exit(failures ? 1 : 0)
