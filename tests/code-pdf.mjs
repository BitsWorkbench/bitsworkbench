/**
 * Save code as PDF. With no browser: the PDF's text, read back, is the code
 * exactly (comments, blank lines, indentation, trailing spaces, accents and
 * emoji), a long line wrapped and never cut, every glyph at 10 point or more,
 * line numbers kept out of the text, and nothing added but headings and
 * "page n of m". In the app: the ⋯ menu's dialog lists the program's files in
 * the order Python first imports them, each once, and offers the folder's
 * other files unticked; a ticked file is added, and the PDF downloads as
 * <program>-code.pdf, made in the page, asking nothing of anywhere else.
 * Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { codePdf, paperFor, pdfName, expandTabs, sfnt } from '../src/files/code-pdf.js'

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

// The fonts as the site has them, read from node_modules.
const pkg = (name) => new URL(`../node_modules/@fontsource/${name}/`, import.meta.url)
const FONTS = [
  ...['latin', 'latin-ext', 'greek', 'greek-ext', 'cyrillic', 'cyrillic-ext', 'vietnamese'].map((part) => ({
    ranges: JSON.parse(readFileSync(new URL('unicode.json', pkg('noto-sans-mono'))))[part],
    load: async () => readFileSync(new URL(`files/noto-sans-mono-${part}-400-normal.woff`, pkg('noto-sans-mono'))),
  })),
  ...Object.entries(JSON.parse(readFileSync(new URL('unicode.json', pkg('noto-emoji'))))).map(([key, ranges]) => ({
    ranges,
    load: async () => readFileSync(new URL(`files/noto-emoji-${key.slice(1, -1)}-400-normal.woff`, pkg('noto-emoji'))),
  })),
]

/**
 * A PDF read back: its pages' text as drawn ({ str, x, y, size } for each
 * piece of text shown, each glyph by the Unicode its font maps it to) and its
 * document info. Read from what is drawn rather than with getTextContent(),
 * which (as most text extractors do) rebuilds spaces from where the glyphs
 * sit and so drops an indent or a second space that is there.
 */
async function read(bytes) {
  const doc = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0 }).promise
  const pages = []
  for (let n = 1; n <= doc.numPages; n++) {
    const { fnArray, argsArray } = await (await doc.getPage(n)).getOperatorList()
    const items = []
    let size = 0
    let at = [0, 0]
    fnArray.forEach((fn, k) => {
      const args = argsArray[k]
      if (fn === OPS.setFont) size = args[1]
      else if (fn === OPS.setTextMatrix) at = [args[0][4] ?? args[4], args[0][5] ?? args[5]]
      else if (fn === OPS.showText) {
        const str = args[0].map((g) => (typeof g === 'object' && g ? g.unicode : '')).join('')
        if (str) items.push({ str, x: at[0], y: at[1], size })
      }
    })
    pages.push(items)
  }
  const { info } = await doc.getMetadata()
  return { pages, info }
}

/** One page's items as lines, top to bottom, each its items' text left to right: [{ y, x, size, text }]. */
function lines(items) {
  const rows = new Map()
  for (const item of items) {
    const y = Math.round(item.y * 10) / 10
    if (!rows.has(y)) rows.set(y, [])
    rows.get(y).push(item)
  }
  return [...rows.entries()].sort((a, b) => b[0] - a[0]).map(([y, row]) => {
    row.sort((a, b) => a.x - b.x)
    return { y, x: row[0].x, size: row[0].size, text: row.map((i) => i.str).join('') }
  })
}

/**
 * The code a PDF holds, file by file: { headings, code: { path: [lines] },
 * footers }, its wrapped lines left as drawn. A heading starts at the
 * margin; code is to the right of the gutter; the footer is the last line.
 */
function contents(pdf) {
  const headings = []
  const code = {}
  const footers = []
  let at = null
  for (const items of pdf.pages) {
    const rows = lines(items)
    footers.push(rows.pop().text)
    // Where the next line would be with no blank line between: a blank line draws nothing, so
    // the gap says how many there were (not counted at a file's or a page's top).
    let next = null
    for (const row of rows) {
      if (row.x < 55) {
        at = row.text
        headings.push(at)
        code[at] = []
        next = null
        continue
      }
      const lead = row.size * 1.3
      if (next !== null) for (let k = Math.round((next - row.y) / lead); k > 0; k--) code[at].push('')
      code[at].push(row.text)
      next = row.y - lead
    }
  }
  return { headings, code, footers }
}

/** Whether drawn lines are `source`'s lines exactly, each possibly wrapped over several. */
function sameCode(drawn, source) {
  const want = source.replace(/\n$/, '').split('\n').map(expandTabs)
  let i = 0
  for (const line of want) {
    let got = drawn[i++] ?? null
    while (got !== null && got.length < line.length && line.startsWith(got)) got += drawn[i++] ?? ''
    if (got !== line) return `line "${line.slice(0, 40)}" came out as "${String(got).slice(0, 40)}"`
  }
  return i === drawn.length ? true : `${drawn.length - i} lines more than the code`
}

console.log('The PDF holds the code exactly')
const TRICKY = [
  '# A comment on every line, a tab, trailing spaces, accents and emoji.  # one',
  'def greet(name):  # two',
  '\tprint("¡Hola, " + name + "! héllo wörld ✈️ 🎉 😀")  # three   ',
  '',
  '    # five: a blank line above',
  `message = "${'x'.repeat(200)}"  # six: 200 characters and more`,
  'ΑΒΓ = "Ελληνικά"; Д = "кириллица"  # seven',
  '',
].join('\n')
const HELPER = 'def add(a, b):\n    return a + b  # the sum\n'
for (const size of [10, 11, 12]) {
  const bytes = await codePdf([{ path: 'proj/main.py', text: TRICKY }, { path: 'proj/helper.py', text: HELPER }, { path: 'proj/empty.py', text: '' }], FONTS, { size, title: 'main.py' })
  const pdf = await read(bytes)
  const { headings, code, footers } = contents(pdf)
  check(headings.join() === 'proj/main.py,proj/helper.py,proj/empty.py', `${size} pt: a heading for each file, in order`)
  const same = sameCode(code['proj/main.py'], TRICKY)
  check(same === true, `${size} pt: the text read back is the code, each character, tabs as four spaces${same === true ? '' : `: ${same}`}`)
  check(code['proj/main.py'].length > TRICKY.split('\n').length - 1, `${size} pt: the 200-character line wraps rather than running off the page`)
  check(sameCode(code['proj/helper.py'], HELPER) === true, `${size} pt: the second file too`)
  check(code['proj/empty.py'].join() === '(empty file)', `${size} pt: an empty file says so`)
  const small = pdf.pages.flat().filter((i) => i.size < 9.99)
  check(!small.length, `${size} pt: every glyph is 10 point or more${small.length ? `: ${small[0].str} at ${small[0].size}` : ''}`)
  const coded = pdf.pages.flat().filter((i) => i.x > 55 && i.y > 60)
  check(coded.every((i) => Math.abs(i.size - size) < 0.01 || headings.includes(i.str)), `${size} pt: the code is at ${size} point`)
  check(!pdf.pages.flat().some((i) => /^\s*\d+\s*$/.test(i.str) && i.x < 80), `${size} pt: line numbers are not in the text a reader copies`)
  check(footers.every((f, n) => f === `page ${n + 1} of ${footers.length}`), `${size} pt: each page's footer is "page n of m" and nothing else`)
}
{
  const pdf = await read(await codePdf([{ path: 'main.py', text: TRICKY }], FONTS, { size: 11, title: 'main.py' }))
  check(pdf.info.Title === 'main.py' && !pdf.info.Author && !pdf.info.Subject && !pdf.info.Keywords, `the document names only the program: ${JSON.stringify({ Title: pdf.info.Title, Author: pdf.info.Author })}`)
  const plain = await read(await codePdf([{ path: 'main.py', text: 'x = 1\ny = 2\n' }], FONTS, { numbers: false }))
  check(sameCode(contents(plain).code['main.py'], 'x = 1\ny = 2\n') === true, 'without line numbers, the same code')
}
{
  const long = Array.from({ length: 600 }, (_, i) => `value_${i} = ${i} * 2  # line ${i + 1} of a long program`).join('\n')
  const bytes = await codePdf([{ path: 'main.py', text: long }], FONTS, { size: 11 })
  check(bytes.length < 1024 * 1024, `a 600-line program's PDF is under 1 MB: ${Math.round(bytes.length / 1024)} KB`)
  const pdf = await read(bytes)
  check(sameCode(contents(pdf).code['main.py'], long) === true && pdf.pages.length > 10, `all 600 lines, over ${pdf.pages.length} pages`)
}
{
  let error = null
  await codePdf([{ path: 'main.py', text: 'x' }], FONTS, { size: 8 }).catch((e) => (error = e))
  check(!!error, 'a size under 10 point is refused')
}
check(paperFor('en-US') === 'letter' && paperFor('es-MX') === 'letter' && paperFor('en-GB') === 'a4' && paperFor('es') === 'a4' && paperFor('xx') === 'a4', 'letter paper in the US and Mexico, A4 elsewhere')
check(pdfName('my_program.py') === 'my_program-code.pdf', "the PDF is named for the program, never the student")
check((await sfnt(new Uint8Array([0, 1, 0, 0, 9]))).length === 5, 'a font that is not WOFF is used as it is')

console.log('In the app')
const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const ORIGIN = new URL(BASE).origin
async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}
let server = null
if (!(await reachable(BASE))) {
  server = spawn('npx', ['vite', 'preview', '--port', String(new URL(BASE).port || 4173), '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable(BASE)); i++) await new Promise((r) => setTimeout(r, 250))
}
const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true })
  await context.addInitScript(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))
  const elsewhere = []
  context.on('request', (req) => {
    if (!/^(data|blob):/.test(req.url()) && new URL(req.url()).origin !== ORIGIN) elsewhere.push(req.url())
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  // main imports helper and then other; helper imports util, which imports main again (each file
  // once). codex.py is the board's own name: the board's codex is what runs, so it is only offered.
  const MAIN = 'import helper\n# says hi 👋\nimport other, codex\nhelper.hi()\nprint(  "broken"\n'
  await page.evaluate(async (main) => {
    const app = window.openCodeBot
    const files = { 'proj/main.py': main, 'proj/helper.py': 'import util\ndef hi():\n    print(util.WHO)\n', 'proj/util.py': 'import main\nWHO = "me"\n', 'proj/other.py': 'from helper import hi\n', 'proj/codex.py': 'x = 1\n', 'other/far.py': 'import main\n', 'proj/spare.py': 'pass\n', 'proj/readings.csv': 't,v\n1,2\n' }
    for (const [path, text] of Object.entries(files)) await app.stores.browser.write(path, text)
    await app._openRef({ store: 'browser', path: 'proj/main.py' })
    if (app.workspace.mode !== 'text') app._toText()
  }, MAIN)
  await page.waitForFunction(() => window.openCodeBot.openFile?.path === 'proj/main.py')
  await page.click('#btn-menu')
  await page.click('#app-menu [data-action="pdf"]')
  await page.waitForSelector('#modal[open] .pdf-files li')
  const listed = await page.$$eval('#modal .pdf-files li', (lis) => lis.map((li) => li.textContent))
  check(listed.join() === 'proj/main.py,proj/helper.py,proj/util.py,proj/other.py', `the dialog lists the program and its imports in the order Python first imports them, each once: ${listed}`)
  const offered = await page.$$eval('#modal .pdf-others input', (inputs) => inputs.map((i) => `${i.value}:${i.checked}`))
  check(offered.join() === 'proj/codex.py:false,proj/readings.csv:false,proj/spare.py:false', `the folder's other Python and data files are offered, unticked, the board's own name among them: ${offered}`)
  await page.check('#modal .pdf-others input[value="proj/spare.py"]')
  await page.selectOption('#modal .pdf-size', '12')
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#modal button[value="ok"]')])
  check(download.suggestedFilename() === 'main-code.pdf', `it downloads as main-code.pdf: ${download.suggestedFilename()}`)
  const pdf = await read(readFileSync(await download.path()))
  const { headings, code } = contents(pdf)
  check(headings.join() === 'proj/main.py,proj/helper.py,proj/util.py,proj/other.py,proj/spare.py', `the PDF holds those files, the ticked one last: ${headings}`)
  check(sameCode(code['proj/main.py'], MAIN) === true, 'the program as written, emoji and all')
  check(pdf.pages.flat().every((i) => i.y < 60 || i.x < 55 || Math.abs(i.size - 12) < 0.01), 'at the 12 point chosen')
  await page.waitForSelector('.toast')
  const toasts = await page.$$eval('.toast', (ts) => ts.map((t) => t.innerText).join(' | '))
  check(/main-code\.pdf/.test(toasts) && /line 5/.test(toasts), `it says where the PDF went, and that main.py has an error on line 5: ${toasts}`)
  check(!elsewhere.length, `nothing was asked of anywhere else${elsewhere.length ? `: ${elsewhere.join(', ')}` : ''}`)
  // Cancelled, nothing is saved.
  await page.click('#btn-menu')
  await page.click('#app-menu [data-action="pdf"]')
  await page.waitForSelector('#modal[open] .pdf-files li')
  check((await page.$eval('#modal .pdf-size', (s) => s.value)) === '12', 'the dialog keeps the size last chosen')
  let again = false
  page.once('download', () => (again = true))
  await page.click('#modal button[value="cancel"]')
  await page.waitForTimeout(500)
  check(!again, 'Cancel saves nothing')
  await context.close()
} finally {
  await browser.close()
  server?.kill()
}

if (problems.length) {
  console.log(`\n${problems.length} problem(s)`)
  process.exit(1)
}
console.log('\nAll good.')
