/**
 * No shared program holds the page for long, whatever is in it: made-up dense
 * programs, a different mix each (the same ones each run), are opened from
 * their links, looked at in both views, and met again on a reload. One that is
 * not cheap to show as blocks costs the reader the blocks, never the page.
 * Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { deflateSync } from 'node:zlib'
import { chromium } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const MOST_MS = 12_000 // more than a plain program holds it, on a busy CI runner; about 5 seconds on a desk computer
const PROGRAMS = Number(process.env.DENSE || 6)
const reachable = async () => { try { return (await fetch(BASE, { signal: AbortSignal.timeout(1500) })).ok } catch { return false } }

let server = null
if (!(await reachable())) {
  server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable()); i++) await new Promise((r) => setTimeout(r, 250))
}

let seed = Number(process.env.SEED || 11)
const below = (n) => { // mulberry32
  seed = (seed + 0x6d2b79f5) | 0
  let x = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
  return ((x ^ (x >>> 14)) >>> 0) % n
}
const pick = (list) => list[below(list.length)]
const several = (n, make, between = '') => Array.from({ length: n }, make).join(between)
const atom = () => pick(['1', 'a', 'b1', '"s"', 'True', 'a.b', 'a[0]', 'f(1, 2)', '(1, 2)', '[1, 2]', '-1', 'not a', '{}', 'x if y else z'])
/** An expression of `n` parts: a chain, a nest, or a list of them. */
const dense = (n) => {
  const [part, sign] = [atom(), pick(['+', ' - ', '*', '//', ' < ', ' and ', ' or ', ' == ', '**', '.'])]
  return pick([
    () => several(n, () => part, sign === '.' ? '+' : sign),
    () => `${several(n, () => pick(['-', 'not ', '~']))}1`,
    () => `[${several(n, () => part, ', ')}]`,
    () => `${'('.repeat(Math.min(n, 900))}${part}${')'.repeat(Math.min(n, 900))}`,
    () => `f(${several(n, atom, ', ')})`,
    () => `${'f('.repeat(Math.min(n, 900))}1${')'.repeat(Math.min(n, 900))}`,
    () => `a${several(n, () => pick(['.b', '[1]', '()']))}`,
    () => `"${'word '.repeat(n)}"`,
  ])()
}
const line = (n) => pick([
  () => `x = ${dense(n)}`,
  () => `print(${dense(n)})`,
  () => `if ${dense(n)}:\n    pass`,
  () => `for i in range(${dense(n)}):\n    x = i`,
  () => `def f${below(9999)}(${several(n, (_, i) => `a${i}`, ', ')}):\n    return ${dense(n)}`,
  () => `leds.user(${dense(n)})`,
  () => `a, b = ${dense(n)}`,
  () => `import m${below(99)}${several(n, () => ', a')}`,
  () => `x = 1  # ${'note '.repeat(n)}`,
  () => several(n, () => '# note\n\n'),
  () => `# ${'note '.repeat(n)}\nx = 1`,
  () => 'f(1, 2)',
])()
const program = (i) => {
  const size = pick([4000, 12_000, 29_000, 55_000])
  const parts = [2, 12, 120, 1000][i % 4]
  let text = ''
  // Some of one kind of line again and again, which packs small; some all different.
  const same = below(2) ? line(parts) : null
  for (;;) {
    const next = `${text}${same ?? line(parts)}\n`
    if (JSON.stringify(next).length > size) return text.trim() ? text : `x = ${several(500, () => '1', '+')}\n`
    text = next
  }
}

/** Each kind of program there is to draw, of `n` parts. */
const lines = (n, make) => several(n, make, '\n') + '\n'
const SHAPES = {
  'calls': (n) => lines(n, () => 'f(1,2)'),
  'prints': (n) => lines(n, () => 'print(1)'),
  'variables': (n) => lines(n, (_, i) => `a${i}=b${i}`),
  'sums': (n) => `x=${several(n, () => '1+')}1\n`,
  'ands': (n) => `x=${several(n, () => 'a and ')}b\n`,
  'a list': (n) => `x=[${several(n, () => '1,')}]\n`,
  'lists in lists': (n) => `x=${'['.repeat(n)}${']'.repeat(n)}\n`,
  'nots': (n) => `x=${'not '.repeat(n)}a\n`,
  'inputs': (n) => `def f(${several(n, (_, i) => `a${i}`, ',')}):\n    pass\n`,
  'functions': (n) => lines(n, (_, i) => `def f${i}():\n f${i}()`),
  'ifs': (n) => `if a:\n f()\n${several(n, () => 'elif a:\n f()\n')}`,
  'loops in loops': (n) => `${several(Math.min(n, 60), (_, i) => `${' '.repeat(i)}for a in b:\n`)}${' '.repeat(Math.min(n, 60))}f()\n`,
  'notes': (n) => `x=1\n${'#\n\n'.repeat(n)}`,
  'comments': (n) => lines(n, () => 'f() # a'),
  'lines with no block': (n) => lines(n, () => 'assert a'),
  'a long string': (n) => `x="${'ab '.repeat(n)}"\n`,
  'a long line with no block': (n) => `assert ${'a,'.repeat(n)}b\n`,
}

const cases = [
  ['a plain program', 'x = 1\n'],
  ['fourteen long sums', `x = ${'1+'.repeat(990)}1\n`.repeat(14)],
  ['2,900 inputs', SHAPES.inputs(2900)],
  ['5,900 notes', SHAPES.notes(5900)],
  // The most of each that is tried as blocks: the slowest there are (`n` found in the page).
  ...Object.entries(SHAPES).map(([what, make]) => [what, make, 'blocks']),
  ...Array.from({ length: PROGRAMS }, (_, i) => [`dense program ${i + 1}`, program(i)]),
]

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
/** The largest `n` whose program from a link is tried as blocks. */
async function most(page, make, board) {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(async (board) => {
    const app = window.openCodeBot
    app.markFromLink([{ store: 'browser', folder: null, path: 'try.py' }])
    await app.stores.browser.write('try.py', '(')
    await app._openRef({ store: 'browser', path: 'try.py' }, { view: 'python', board })
    await app.loadConverter()
  }, board)
  let [low, high] = [1, 6000]
  while (low < high) {
    const n = Math.ceil((low + high) / 2)
    if (await page.evaluate((text) => window.openCodeBot.blocksFromPython(text).ok, make(n))) low = n
    else high = n - 1
  }
  await page.evaluate(() => localStorage.removeItem('opencodebot.fromLinks.v1'))
  await page.goto('about:blank')
  return low
}

let failures = 0
let plain = null // the page's own start, whatever is in the program
for (const [i, [what, made, as]] of cases.entries()) {
  if (process.env.ONLY && i && !what.includes(process.env.ONLY)) continue
  const context = await browser.newContext()
  await context.addInitScript(() => {
    window.__held = 0
    new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__held = Math.max(window.__held, e.duration) }).observe({ type: 'longtask', buffered: true })
  })
  const page = await context.newPage()
  // (The board with no simulator, unless asked: a simulator's own start, seconds in software graphics, would hide a slow program.)
  const [board, view] = [process.env.BOARD || 'generic', as ?? (i % 2 ? 'python' : 'blocks')]
  const text = typeof made === 'string' ? made : made(await most(page, made, board))
  const json = JSON.stringify({ b: board, m: view, f: [['dense.py', text]] })
  const link = `${BASE}#share=1.${deflateSync(json).toString('base64url')}.end`
  const took = {}
  const held = async (name) => { took[name] = Math.round(await page.evaluate(() => { const ms = window.__held; window.__held = 0; return ms })) }
  try {
    await page.goto(link, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => document.getElementById('modal')?.open)
    await held('loading')
    await page.click('#modal button[value="choice:open"]')
    await page.waitForFunction(() => window.openCodeBot.openFile?.path === 'dense.py')
    await page.waitForTimeout(1500) // the marks beside its lines come a moment after
    await held('opening')
    const whole = await page.evaluate(() => window.openCodeBot.openFile.saved)
    if (whole !== text) throw new Error(`not whole: ${JSON.stringify(whole.slice(0, 200))}`)
    took.as = await page.evaluate(() => window.openCodeBot.view)
    await page.evaluate(() => document.getElementById('btn-view').click())
    await page.waitForTimeout(1500)
    await held('switching view')
    // Edited in Python, and to blocks again: every block is made anew.
    await page.evaluate(() => {
      const app = window.openCodeBot
      if (app.view !== 'python') document.getElementById('btn-view').click()
      app.workspace.setPythonText((app.pythonEditor.value = `${app.pythonEditor.value}y = 2\n`))
      document.getElementById('btn-view').click()
    })
    await page.waitForTimeout(1500)
    await held('switching again')
    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForFunction(() => window.openCodeBot?.openFile?.path === 'dense.py')
    await page.waitForTimeout(1000)
    await held('reloading')
  } catch (err) {
    took.failed = err.message.split('\n')[0]
  }
  const times = Object.values(took).filter(Number.isFinite)
  plain ??= Math.max(...times)
  const ok = !took.failed && times.every((ms) => ms < plain + MOST_MS)
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}, ${text.length} characters, ${board}, ${view}: held the page ${JSON.stringify(took)} ms${ok ? '' : ` ${JSON.stringify(text.slice(0, 160))}`}`)
  if (!ok) failures++
  await context.close()
}
await browser.close()
server?.kill()
if (failures) {
  console.log(`\n${failures} failed`)
  process.exit(1)
}
console.log('\nAll good.')
