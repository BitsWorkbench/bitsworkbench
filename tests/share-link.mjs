/**
 * A project as a link (src/share/link.js) and the files that are not shared
 * (src/share/held.js), with no browser: what goes in comes out; links made by
 * version 1 open for good; and a link anyone could write (damaged, cut off,
 * newer, one that unpacks to far too much, one with names that climb out of a
 * folder) is refused with the right reason, never opened in part.
 */
import { deflateSync } from 'node:zlib'
import { makeLink, readLink, isShared, MAX_LINK, VERSION } from '../src/share/link.js'

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${name}${ok || !detail ? '' : `: ${detail}`}`)
  if (!ok) failures++
}
const BASE = 'https://example.org/'
const hashOf = (link) => new URL(link).hash
const why = (promise) => promise.then(() => 'opened', (err) => err.code ?? String(err))
const pack = (data, { version = 1, end = '.end' } = {}) => `#share=${version}.${deflateSync(typeof data === 'string' ? data : JSON.stringify(data)).toString('base64url')}${end}`
const project = (files, more = {}) => ({ b: 'codebot', m: 'blocks', f: files, ...more })

console.log('There and back')
const program = 'from botcore import *\n\nleds.user(0b1)\nprint("héllo 💚 \\\\ \'\'\' \\t")\r\n'
for (const p of [
  { board: 'codebot', flavor: null, view: 'blocks', files: [{ name: 'my_program.py', text: program }] },
  { board: 'generic', flavor: 'circuitpython', view: 'python', files: [{ name: 'Mi señal-2 (new).py', text: 'import safety, helpers\n' }, { name: 'safety.py', text: 'x = 1\n' }, { name: 'helpers.py', text: '' }] },
]) {
  const link = await makeLink(BASE, { ...p, flavor: p.flavor ?? undefined })
  check(`${p.files[0].name}: the same project`, JSON.stringify(await readLink(hashOf(link))) === JSON.stringify(p))
  check(`${p.files[0].name}: only letters any app keeps whole, and no ending one might drop`, /^https:\/\/example\.org\/#share=1\.[\w-]+\.end$/.test(link), link)
  check(`${p.files[0].name}: nothing before the # but the app's address`, link.startsWith(`${BASE}#`) && !new URL(link).search)
  check(`${p.files[0].name}: opens with the punctuation of the sentence it was in`, (await why(readLink(`${hashOf(link)}).`))) === 'opened')
}

console.log('Links already sent')
// Made by version 1 on Dec 25, 2026. Never change these: people have links like them.
const SENT = [
  ['#share=1.eJwVyEEKwyAQBdCryF81IUiz9SoxhI7aUpJxZDQLKbl76Fu-HwgOQWIiaZjAcKBDwl4x4Q23LOC-FZWPvtiW_l8VNiQtiCbz5SLazOizz0eK1Z416eNJ8-Az1vW6AetCICw.end', { board: 'codebot', flavor: null, view: 'blocks', files: [{ name: 'my_program.py', text: 'from botcore import *\n\nleds.user(0b1)\n' }] }],
  ['#share=1.eJwtik0KgCAUBq_y-FYF4gG8irqw0hLyB3Uj0d3DajUwMxcWCKxps8YXMAQI5N6OFMHgIKSEOzvPHQw-5FQaVeNs6yp-5HuaZhWhmcRv3nmzjkYSKhIRZVPruPT9AEDdJPk.end', { board: 'codeair', flavor: null, view: 'python', files: [{ name: 'fly.py', text: 'import safety\nsafety.go()\n' }, { name: 'safety.py', text: 'def go():\n    pass\n' }] }],
]
for (const [hash, p] of SENT) check(`${p.files[0].name} opens as it was`, JSON.stringify(await readLink(hash).catch(String)) === JSON.stringify(p))

console.log('Too big')
{
  // Text that does not compress.
  let seed = 7
  const noise = (n) => Array.from({ length: n }, () => String.fromCharCode(33 + ((seed = (seed * 48271) % 2147483647) % 90))).join('')
  const of = (n) => ({ board: 'codebot', view: 'python', files: [{ name: 'big.py', text: `# ${noise(n)}\n` }] })
  check('a program past the limit is refused', (await why(makeLink(BASE, of(9000)))) === 'big')
  let most = 0
  for (let n = 4000; n < 9000; n += 50) {
    const link = await makeLink(BASE, of(n)).catch(() => null)
    if (!link) break
    most = link.length
  }
  check(`every link made is within ${MAX_LINK} characters`, most > MAX_LINK - 200 && most <= MAX_LINK, `${most}`)
  check('so is one that packs small but opens huge', (await why(makeLink(BASE, { board: 'codebot', view: 'python', files: [{ name: 'a.py', text: ' '.repeat(300_000) }] }))) === 'big')
}

console.log('Links nobody should trust')
const good = hashOf(await makeLink(BASE, { board: 'codebot', view: 'blocks', files: [{ name: 'a.py', text: program }] }))
{
  let cutAll = true
  for (let n = '#share='.length; n < good.length; n++) if (!['damaged'].includes(await why(readLink(good.slice(0, n))))) cutAll = false
  check('cut off anywhere: damaged', cutAll)
  let changed = 0
  for (let i = 10; i < good.length - 4; i++) {
    const other = good[i] === 'A' ? 'B' : 'A'
    const got = await readLink(good.slice(0, i) + other + good.slice(i + 1)).catch((err) => err.code)
    // (The last character can hold bits that mean nothing: the project is then the same.)
    if (got !== 'damaged' && got.files?.[0].text !== program) changed++
  }
  check('one character changed anywhere: never another program', changed === 0, `${changed}`)
  check('a newer version', (await why(readLink(good.replace('=1.', `=${VERSION + 1}.`)))) === 'newer')
  check('a newer version, whatever it looks like', (await why(readLink('#share=12.{"new":true}'))) === 'newer')
  for (const odd of ['#share=', '#share=0.abc.end', '#share=x', '#share=1..end', '#share=1.%00.end', '#share=1.!!!.end', '#share=-1.a.end'])
    check(`${odd}: damaged`, (await why(readLink(odd))) === 'damaged')
  check('another hash is not a shared project', !isShared('#top') && !isShared('') && isShared('#share='))

  const bomb = pack(project([['a.py', 'x'.repeat(100_000_000)]]), {})
  const heap = process.memoryUsage().arrayBuffers
  check(`a link that opens to 100 MB (${bomb.length} characters)`, (await why(readLink(bomb))) === 'damaged')
  const small = pack(project([['a.py', 'x'.repeat(50_000_000)]])) // within the length read
  check(`and one within the length read (${small.length})`, small.length < 100_000 && (await why(readLink(small))) === 'damaged')
  check('without holding what it unpacks to', process.memoryUsage().arrayBuffers - heap < 20_000_000)
  check('a link too long to read', (await why(readLink(`#share=1.${'A'.repeat(200_000)}.end`))) === 'damaged')

  const bad = {
    'a name that climbs out': [['../a.py', '']],
    'a name in a folder': [['x/a.py', '']],
    'a Windows path': [['x\\a.py', '']],
    'a hidden file': [['.a.py', '']],
    'a file that is not Python': [['a.html', '']],
    'no name': [['.py', '']],
    'a name that turns text around': [['a\u202eyp.py', '']],
    'a name with a new line': [['a\nb.py', '']],
    'a very long name': [[`${'a'.repeat(200)}.py`, '']],
    'an imported file Python cannot import': [['a.py', ''], ['b-c.py', '']],
    'an imported file with markup': [['a.py', ''], ['<img>.py', '']],
    'two files of one name': [['a.py', ''], ['a.py', '']],
    'two names differing by case': [['a.py', ''], ['A.py', '']],
    'text that is not text': [['a.py', { toString: 1 }]],
    'a name that is not text': [[{ toString: 1 }, '']],
    'no files': [],
    'files that are no list': { length: 1, 0: ['a.py', ''] },
    'a file that is null': [null],
    'too many files': Array.from({ length: 21 }, (_, i) => [`a${i}.py`, '']),
  }
  for (const [what, f] of Object.entries(bad)) check(`${what}: refused`, (await why(readLink(pack(project(f))))) === 'damaged')
  for (const what of ['null', '7', '"text"', '[]', '{}', 'not json', '{"__proto__":{"f":[["a.py",""]]}}']) check(`${what}: refused`, (await why(readLink(pack(what)))) === 'damaged')

  const more = await readLink(pack(project([['a.py', '', 'extra']], { b: 7, m: 'nonsense', l: {}, run: true, blocks: { x: 1 } })))
  check('what it does not know is left out', JSON.stringify(more) === JSON.stringify({ board: null, flavor: null, view: 'blocks', files: [{ name: 'a.py', text: '' }] }), JSON.stringify(more))
}

console.log('Files not shared')
{
  const kept = new Map()
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) }
  const { HeldFiles, freeToShare } = await import('../src/share/held.js')
  const h = new HeldFiles()
  h.hold('browser:paid/m1.py')
  h.moved('browser:paid', 'browser:mine')
  check('a held file stays held in a renamed folder', h.has('browser:mine/m1.py') && !h.has('browser:paid/m1.py'))
  h.moved('browser:mine/m1.py', 'folder:Docs:m1.py', { copy: true })
  check('and its copy too, after a reload', new HeldFiles().has('folder:Docs:m1.py') && new HeldFiles().has('browser:mine/m1.py'))
  h.moved('browser:min', 'browser:x')
  check('a folder whose name only begins the same is another', h.has('browser:mine/m1.py'))
  h.removed('browser:mine')
  check('gone with its folder', !new HeldFiles().has('browser:mine/m1.py'))
  kept.set('opencodebot.notShared.v1', '{"a":1}')
  check('storage holding something odd is as none', !new HeldFiles().has('a'))
  const own = { own: true }
  check("the app's own missions are free", freeToShare(own, {}, false) && freeToShare(own, null, false))
  check('a paid one, one from a second file, a class pack or a pack from a file is not',
    !freeToShare(own, { paid: true }, false) && !freeToShare(own, { second: true }, false) && !freeToShare(own, {}, true) && !freeToShare({}, {}, false))
}

if (failures) {
  console.log(`\n${failures} failed`)
  process.exit(1)
}
console.log('\nAll good.')
