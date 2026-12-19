/**
 * Save code as PDF. With no browser: the PDF's text, read back, is the code
 * exactly (comments, blank lines, indentation, trailing spaces, accents,
 * emoji and other scripts, right-to-left ones read right to left), a long line wrapped and never cut, every glyph at 10 point or more,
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
import { PDFDocument, PDFArray, decodePDFRawStream } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import { codePdf, paperFor, pdfName, expandTabs, sfnt, skipMissingAnchors } from '../src/files/code-pdf.js'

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
  ...['hebrew', 'arabic', 'devanagari'].map((script) => ({
    ranges: JSON.parse(readFileSync(new URL('unicode.json', pkg(`noto-sans-${script}`))))[script],
    load: async () => readFileSync(new URL(`files/noto-sans-${script}-${script}-400-normal.woff`, pkg(`noto-sans-${script}`))),
    shaped: true,
  })),
  ...['noto-emoji', 'noto-sans-sc', 'noto-sans-kr'].flatMap((family) =>
    Object.entries(JSON.parse(readFileSync(new URL('unicode.json', pkg(family))))).filter(([key]) => key.startsWith('[')).map(([key, ranges]) => ({
      ranges,
      load: async () => readFileSync(new URL(`files/${family}-${key.slice(1, -1)}-400-normal.woff`, pkg(family))),
    })),
  ),
]

/**
 * A PDF read back: its pages' text as drawn ({ str, x, y, size } for each
 * piece of text shown, each glyph by the Unicode its font maps it to) and its
 * document info. Read from what is drawn rather than with getTextContent(),
 * which (as most text extractors do) rebuilds spaces from where the glyphs
 * sit and so drops an indent or a second space that is there. With `plain`,
 * a span's ActualText is ignored: each glyph reads as its font maps it, in
 * the order drawn.
 */
async function read(bytes, { plain = false } = {}) {
  const doc = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0 }).promise
  const spans = await actualTexts(bytes)
  const pages = []
  for (let n = 1; n <= doc.numPages; n++) {
    const { fnArray, argsArray } = await (await doc.getPage(n)).getOperatorList()
    const items = []
    let size = 0
    let at = [0, 0]
    // Inside a span that says what its text is (ActualText), that is what copies, as a reader that
    // honours it (Acrobat, Chrome's, Poppler) copies it. pdf.js's operator list drops the span's
    // properties, so they are read from the page's own content, in order.
    // A run marked ReversedChars is drawn from its end (right-to-left text, as browsers print it):
    // its pieces are read back last first, as a reader that honours the mark reads them.
    const marks = []
    const span = () => marks.findLast((m) => m.text !== undefined)
    const reversed = () => marks.find((m) => m.reversed)
    fnArray.forEach((fn, k) => {
      const args = argsArray[k]
      if (fn === OPS.setFont) size = args[1]
      else if (fn === OPS.setTextMatrix) at = [args[0][4] ?? args[4], args[0][5] ?? args[5]]
      else if (fn === OPS.beginMarkedContentProps) {
        const text = args[0] === 'Span' ? spans[n - 1].shift() : undefined
        marks.push(plain ? {} : { text })
      } else if (fn === OPS.beginMarkedContent) marks.push((args[0]?.name ?? args[0]) === 'ReversedChars' && !plain ? { reversed: [] } : {})
      else if (fn === OPS.endMarkedContent) {
        const mark = marks.pop()
        // At the line's own height: a mark the font raises or lowers is drawn above or below it.
        const ys = mark?.reversed?.map((i) => i.y) || []
        const y = ys.sort((a, b) => ys.filter((v) => v === b).length - ys.filter((v) => v === a).length)[0]
        if (mark?.reversed?.length) items.push({ ...mark.reversed[0], y, str: mark.reversed.map((i) => i.str).reverse().join('') })
      } else if (fn === OPS.showText) {
        let str = args[0].map((g) => (typeof g === 'object' && g ? g.unicode : '')).join('')
        const inSpan = span()
        if (inSpan) [str, inSpan.text] = [inSpan.text ?? str, '']
        const item = { str, x: at[0], y: at[1], size }
        if (reversed()) reversed().reversed.push(item)
        else if (str) items.push(item)
      }
    })
    pages.push(items)
  }
  const { info } = await doc.getMetadata()
  return { pages, info }
}

/** Each page's ActualText strings, in the order its content gives them. */
async function actualTexts(bytes) {
  const pdf = await PDFDocument.load(bytes)
  return pdf.getPages().map((page) => {
    const contents = page.node.Contents()
    const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => pdf.context.lookup(ref)) : [contents]
    const text = streams.map((stream) => Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1')).join('\n')
    return [...text.matchAll(/\/ActualText\s*<([0-9A-Fa-f]*)>/g)].map(([, hex]) => {
      const units = Buffer.from(hex, 'hex')
      return units.subarray(2).swap16().toString('utf16le') // UTF-16BE after its byte order mark
    })
  })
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
        // A long path wraps over several heading lines.
        at = next === 'heading' ? headings.pop() + row.text : row.text
        headings.push(at)
        code[at] = []
        next = 'heading'
        continue
      }
      if (next === 'heading') next = null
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
    while (got !== null && i < drawn.length && got.length < line.length && line.startsWith(got)) got += drawn[i++]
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
  'team = "👨‍👩‍👧 🇺🇸 🏳️‍🌈 👍🏽"  # eight: a family, flags and a skin tone, each one emoji of several characters',
  '',
].join('\n')
const HELPER = 'def add(a, b):\n    return a + b  # the sum\n'
for (const size of [10, 11, 12]) {
  const { bytes } = await codePdf([{ path: 'proj/main.py', text: TRICKY }, { path: 'proj/helper.py', text: HELPER }, { path: 'proj/empty.py', text: '' }], FONTS, { size, title: 'main.py' })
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
  const pdf = await read((await codePdf([{ path: 'main.py', text: TRICKY }], FONTS, { size: 11, title: 'main.py' })).bytes)
  check(pdf.info.Title === 'main.py' && !pdf.info.Author && !pdf.info.Subject && !pdf.info.Keywords, `the document names only the program: ${JSON.stringify({ Title: pdf.info.Title, Author: pdf.info.Author })}`)
  const plain = await read((await codePdf([{ path: 'main.py', text: 'x = 1\ny = 2\n' }], FONTS, { numbers: false })).bytes)
  check(sameCode(contents(plain).code['main.py'], 'x = 1\ny = 2\n') === true, 'without line numbers, the same code')
}
{
  const long = Array.from({ length: 600 }, (_, i) => `value_${i} = ${i} * 2  # line ${i + 1} of a long program`).join('\n')
  const { bytes } = await codePdf([{ path: 'main.py', text: long }], FONTS, { size: 11 })
  check(bytes.length < 1024 * 1024, `a 600-line program's PDF is under 1 MB: ${Math.round(bytes.length / 1024)} KB`)
  const pdf = await read(bytes)
  check(sameCode(contents(pdf).code['main.py'], long) === true && pdf.pages.length > 10, `all 600 lines, over ${pdf.pages.length} pages`)
}
{
  // Characters no font has: other scripts, and control characters pdf-lib cannot draw as text.
  const OTHER = '# ሰላም გამარჯობა\nx = "ሰላም"\ny = 1\f\vz = 2\u2028\u0085\n# ok é\n'
  const { bytes, missing } = await codePdf([{ path: 'main.py', text: OTHER }], FONTS, { size: 11 })
  check(JSON.stringify(missing.map((m) => [m.path, m.line])) === '[["main.py",1],["main.py",2],["main.py",3]]', `the lines with characters it cannot show are named: ${JSON.stringify(missing)}`)
  check(missing[0].chars === 'ሰ ላ ም გ ა მ რ ჯ ო ბ' && missing[2].chars === 'U+000C U+000B U+2028 U+0085', `each such character once, a control character by its code: ${missing.map((m) => m.chars).join(' | ')}`)
  const drawn = contents(await read(bytes)).code['main.py']
  const strip = (text) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u1200-\u137f\u10a0-\u10ff]/gu, '')
  check(sameCode(drawn, strip(OTHER)) === true, `the text read back holds the rest exactly and nothing in their place (no other character copied for them): ${JSON.stringify(drawn)}`)
}
{
  // Keycaps are drawn whole, and a 1 or # alone (the footer's too) still copies as itself.
  const KEYCAPS = 'menu = "1️⃣ start  #️⃣ settings"\n# choose an option\nchoice = 1\n'
  const pdf = await read((await codePdf([{ path: 'main.py', text: KEYCAPS }], FONTS, { size: 11 })).bytes)
  const { code, footers } = contents(pdf)
  check(sameCode(code['main.py'], KEYCAPS) === true, `keycaps copy as written, and a 1 or # alone as itself: ${JSON.stringify(code['main.py'])}`)
  check(footers[0] === 'page 1 of 1', `the footer too: ${JSON.stringify(footers[0])}`)
}
{
  // A file's name is checked too, and characters with no look of their own are boxes, named by code.
  const { bytes, missing } = await codePdf([{ path: 'main.py', text: 'import ሰላም\na = "x\u200by\u00ad"  # soft\u00adhyphen\n' }, { path: 'ሰላም.py', text: 'x = 1\n' }], FONTS, { size: 11 })
  check(JSON.stringify(missing) === JSON.stringify([{ path: 'main.py', line: 1, chars: 'ሰ ላ ም' }, { path: 'main.py', line: 2, chars: 'U+200B U+00AD' }, { path: 'ሰላም.py', line: null, chars: 'ሰ ላ ም' }]), `a name with them is reported, and invisible characters by code: ${JSON.stringify(missing)}`)
  const { code } = contents(await read(bytes))
  check(code['main.py'][1] === 'a = "xy"  # softhyphen', `nothing is copied in their place: ${JSON.stringify(code['main.py'][1])}`)
}
{
  // A character with no look of its own that the font makes nothing of is a box, named, never a space:
  // at a line's start (before any space is drawn), between letters, and as a stray tag.
  const ZW = '\u200cprint("hi")\nx = 1\na = "x\u200dy"\n\ufeffy = 2\nt = "\u{e0073}"\n'
  const { bytes, missing } = await codePdf([{ path: 'main.py', text: ZW }], FONTS, { size: 11 })
  const { code, footers } = contents(await read(bytes))
  check(sameCode(code['main.py'], ZW.replace(/[\u200c\u200d\ufeff\u{e0073}]/gu, '')) === true, `they copy as nothing, and every space as a space: ${JSON.stringify(code['main.py'])}`)
  check(footers[0] === 'page 1 of 1', `the footer too: ${JSON.stringify(footers[0])}`)
  check(missing.map((m) => `${m.line}:${m.chars}`).join() === '1:U+200C,3:U+200D,4:U+FEFF,5:U+E0073', `each is named by code, on its line: ${missing.map((m) => `${m.line}:${m.chars}`)}`)
}
{
  // Joined emoji whose parts the first-choice fonts hold apart are drawn whole by a font that joins them.
  const JOINED = 's = "🧑‍💻 ❤️‍🔥 🤷‍♀️ 🐈‍⬛ 🧑‍🤝‍🧑 🙋🏾‍♀️ 👩‍💻"\n'
  const { bytes, missing } = await codePdf([{ path: 'main.py', text: JOINED }], FONTS, { size: 11 })
  check(sameCode(contents(await read(bytes)).code['main.py'], JOINED) === true && !missing.length, `common joined emoji copy as written, with no warning: ${JSON.stringify(missing)}`)
}
{
  // A stray joiner after a joined emoji or a tag-sequence flag is a box: never a space, and the emoji keeps its own.
  const STRAY = 'a = "👨‍👩‍👦\u200d"\nb = "🏳️‍🌈\u200c"\nc = "🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}\u200d"\nd = "🧑‍💻\u200d"\ne = "1️⃣\u200c"\nf = "🧑‍💻\u200c"\n'
  const { bytes, missing } = await codePdf([{ path: 'main.py', text: STRAY }], FONTS, { size: 11 })
  const { code } = contents(await read(bytes))
  check(sameCode(code['main.py'], STRAY.replace(/[\u200c\u200d](?=")/g, '')) === true, `the emoji copy as written, the stray joiner as nothing: ${JSON.stringify(code['main.py'])}`)
  // Read by the glyphs alone (no span), each is one drawing: drawn apart, 🧑 and 💻 would read as two.
  const glyphs = (await read(bytes, { plain: true })).pages.flat().map((i) => i.str).join('')
  check(glyphs.includes('🧑‍💻') && glyphs.includes('1️⃣') && !glyphs.includes('🧑💻'), `each is drawn as one glyph: ${JSON.stringify(glyphs)}`)
  check(missing.map((m) => `${m.line}:${m.chars}`).join() === '1:U+200D,2:U+200C,3:U+200D,4:U+200D,5:U+200C,6:U+200C', `only the stray joiner is named: ${missing.map((m) => `${m.line}:${m.chars}`)}`)
}
{
  // Other scripts print, shaped and in their order: Chinese, Japanese and Korean, Hebrew with its
  // points, Arabic joined (a non-joiner keeping two letters apart), Devanagari's conjuncts and vowel
  // signs, and right-to-left comments with numbers, brackets and an emoji in them.
  const SCRIPTS = [
    '# 你好，世界 こんにちは カタカナ 안녕하세요',
    '# שָׁלוֹם עולם',
    '# שלום (עולם) 😀 ok',
    '# שלום 😀 עולם',
    '# שלום 🇺🇸 עולם 🆗',
    'x = 1  # مرحبا بالعالم 123',
    'n = 5  # العدد ١٢٣ هنا',
    'print("سلام")  # فارسی\u200cزبان',
    '# नमस्ते दुनिया, क्षत्रिय किताब',
    '',
  ].join('\n')
  const { bytes, missing, offline } = await codePdf([{ path: 'main.py', text: SCRIPTS }], FONTS, { size: 11 })
  check(!missing.length && !offline, `every character has a font: ${JSON.stringify(missing)}`)
  // A right-to-left piece is marked as drawn from its end (ReversedChars), so a reader honouring the
  // mark reads each piece in written order; it then orders a line's pieces by its own rules (the
  // test's reader leaves them as drawn: a number before the Arabic it follows).
  const PIECES = SCRIPTS.replace('# مرحبا بالعالم 123', '# 123مرحبا بالعالم ').replace('# العدد ١٢٣ هنا', '#  هنا١٢٣العدد ')
  const { code } = contents(await read(bytes))
  check(sameCode(code['main.py'], PIECES) === true, `each right-to-left piece reads back in written order: ${JSON.stringify(code['main.py'])}`)
  // pdf.js (Firefox) ignores the marks and orders the glyphs it reads itself: Hebrew is found by search.
  const doc = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise
  const found = (await (await doc.getPage(1)).getTextContent()).items.map((i) => i.str).join(' ')
  check(['שלום', 'עולם', 'שָׁלוֹם'].every((word) => found.includes(word)), `pdf.js reads Hebrew words in written order: ${JSON.stringify(found.slice(0, 160))}`)
  // Drawn, right-to-left text reads from the right: its glyphs are shown last letter first, a bracket
  // mirrored and an emoji in its place among the words; a number in it reads left to right.
  const shown = (await read(bytes, { plain: true })).pages.flat().map((i) => i.str).join('')
  check(shown.includes('םלוע') && !shown.includes('עולם'), `Hebrew is drawn right to left: ${JSON.stringify(shown.slice(0, 120))}`)
  check(shown.includes('(םלוע) םולש') && shown.includes('םלוע 😀 םולש') && shown.includes('םולש 🇺🇸 םלוע 🆗'), `with its brackets mirrored, an emoji among its words, and a flag (left to right) keeping each word its own side: ${JSON.stringify(shown.slice(0, 200))}`)
  check(shown.includes('١٢٣') && !shown.includes('٣٢١'), `and a number in Arabic text left to right, as numbers are: ${JSON.stringify(shown.slice(0, 200))}`)
  // Read by glyph alone (as pdf.js does), Arabic has nothing stray in it: a letter's dots, drawn apart, are a shape, not text.
  check(!/[\ufffd\u034f\u0100-\u024f]/u.test(shown) && shown.includes('ابحرم'), `Arabic letters' dots add no characters: ${JSON.stringify(shown.slice(0, 220))}`)
}
{
  // Arabic letters that share one drawing (ب ت ث ن ي before another letter) each copy as themselves,
  // and pdf.js (Firefox) reads each word whole, so search finds it. Letters whose dots the font
  // leaves unattached (ڢ ڣ ڥ) print too.
  const ARABIC = '# كتاب جديد\n# بيت نبت ثبت\n# تين يبن\nx = 1  # مرحبا بالعالم\n# ڢ ڣڣ بڥب\n'
  const { bytes, missing } = await codePdf([{ path: 'main.py', text: ARABIC }], FONTS, { size: 11 })
  check(!missing.length, `every Arabic letter prints: ${JSON.stringify(missing)}`)
  const { code } = contents(await read(bytes))
  check(sameCode(code['main.py'], ARABIC) === true, `letters sharing a drawing copy as written: ${JSON.stringify(code['main.py'])}`)
  const doc = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise
  const items = (await (await doc.getPage(1)).getTextContent()).items.map((i) => i.str)
  const words = ['كتاب', 'جديد', 'بيت', 'نبت', 'ثبت', 'تين', 'يبن', 'مرحبا', 'بالعالم', 'ڢ', 'ڣڣ', 'بڥب']
  check(words.every((word) => items.includes(word)), `pdf.js reads each Arabic word whole, in written order: ${JSON.stringify(items.filter((s) => s.trim()))}`)
  check(!(await actualTexts(bytes)).flat().length, `with no span to split a word: ${JSON.stringify(await actualTexts(bytes))}`)
}
{
  // A mark with no anchor on its base does not attach by that subtable, so the lookup's next one
  // gets its try. Noto Sans Arabic leaves the dots of ڢ ڣ ڥ no anchor on some bases, with one
  // subtable per lookup: given a second that has an anchor everywhere, those marks are placed by it.
  const face = fontkit.create(await sfnt(readFileSync(new URL('files/noto-sans-arabic-arabic-400-normal.woff', pkg('noto-sans-arabic')))))
  face.layout('ب')
  skipMissingAnchors(face._layoutEngine.engine.GPOSProcessor)
  const bySecond = () => face.layout('ڢ ڣڣ بڥب', [], undefined, undefined, 'rtl').positions.filter((p) => p.xOffset === 1111 && p.yOffset === 2222).length
  const before = bySecond()
  const everywhere = { xCoordinate: 1111, yCoordinate: 2222 }
  for (const lookup of face.GPOS.lookupList.toArray()) {
    if (lookup.lookupType !== 4) continue
    const [first] = lookup.subTables
    lookup.subTables.push({ ...first, markArray: first.markArray.map((m) => ({ ...m, markAnchor: { xCoordinate: 0, yCoordinate: 0 } })), baseArray: first.baseArray.map((row) => row.map(() => everywhere)) })
  }
  const after = bySecond()
  check(before === 0 && after > 0, `a mark with no anchor in a lookup's first subtable is placed by its next: ${JSON.stringify({ before, after })}`)
  let other = null
  const failing = { applyAnchor() {}, applyLookup() { throw new Error('broken table') } }
  skipMissingAnchors(failing)
  try { failing.applyLookup(4, {}) } catch (err) { other = err }
  check(other?.message === 'broken table', 'any other error still reaches the caller')
}
{
  // Shaped left-to-right text, with nothing drawn right to left, prints as before.
  const HINDI = '# नमस्ते दुनिया\nx = 1  # क्षत्रिय\n'
  const hindi = await codePdf([{ path: 'main.py', text: HINDI }], FONTS, { size: 11 })
  check(sameCode(contents(await read(hindi.bytes)).code['main.py'], HINDI) === true, 'shaped left-to-right text copies as written')
}
{
  // Only the fonts a character is drawn in are fetched: a Chinese font's part that lists a few
  // Devanagari or Arabic letters is not, so offline, text that prints in full is not reported.
  const loaded = new Set()
  const counted = FONTS.map((f, i) => ({ ...f, load: async () => (loaded.add(i), i > 30 ? Promise.reject(new Error('offline')) : f.load()) }))
  const { missing, offline } = await codePdf([{ path: 'main.py', text: '# नमस्ते बिल्ली हिंदी दिन नदी\n# بِسْمِ اللَّهِ\n# 🇺🇸\n' }], counted, { size: 11 })
  check(!missing.length && !offline && [...loaded].every((i) => i <= 20), `Hindi, Arabic and a flag fetch only their own fonts: ${JSON.stringify({ loaded: [...loaded], missing, offline })}`)
}
{
  // A font that cannot be fetched (offline, never used before) leaves its characters as boxes, and says so.
  const unfetched = FONTS.map((f, i) => (i > 9 ? { ...f, load: async () => Promise.reject(new Error('offline')) } : f))
  const { missing, offline } = await codePdf([{ path: 'main.py', text: '# 你好\nx = 1\n' }], unfetched, { size: 11 })
  check(offline === true && missing.map((m) => `${m.line}:${m.chars}`).join() === '1:你 好', `the PDF is still made, the characters named and the fetch reported: ${JSON.stringify({ missing, offline })}`)
}
{
  // A long path wraps rather than running off the page.
  const path = `${'a_long_folder_name/'.repeat(5)}main_program.py`
  const doc = await getDocument({ data: (await codePdf([{ path, text: 'x = 1\n' }], FONTS, { size: 12 })).bytes, verbosity: 0 }).promise
  const items = (await (await doc.getPage(1)).getTextContent()).items.filter((i) => i.transform[4] < 55 && i.str)
  check(items.length > 1 && items.every((i) => i.transform[4] + i.width <= 612 - 54 + 0.5), `a ${path.length}-character heading wraps within the margins: ${items.map((i) => Math.round(i.transform[4] + i.width))}`)
}
{
  let error = null
  await codePdf([{ path: 'main.py', text: 'x' }], FONTS, { size: 8 }).catch((e) => (error = e))
  check(!!error, 'a size under 10 point is refused')
}
check(paperFor('en-US') === 'letter' && paperFor('es-MX') === 'letter' && paperFor('en-GB') === 'a4' && paperFor('es') === 'a4' && paperFor('xx') === 'a4', 'letter paper in the US and Mexico, A4 elsewhere')
check(pdfName('my_program.py') === 'my_program-code.pdf', "the PDF is named for the program, never the student")
{
  // As Chrome names a download: control and format characters and those a folder cannot hold are
  // _, dots at the start go, a space at the start is _, and an emoji keeps its variation selector.
  const NAMES = { 'a\u200bb\tc:d?.py': 'a_b_c_d_', '\u200b.py': '_', 'x\u0600y.py': 'x_y', 'a\u00adb\u202ec.py': 'a_b_c', '.hidden.py': 'hidden', ' lead.py': '_lead', '  two.py': '_ two', '\u2764\ufe0f.py': '\u2764\ufe0f', 'caf\u00e9\u034f.py': 'caf\u00e9\u034f', '..py': 'program' }
  const wrong = Object.entries(NAMES).filter(([name, want]) => pdfName(name) !== `${want}-code.pdf`).map(([name]) => `${JSON.stringify(name)} -> ${JSON.stringify(pdfName(name))}`)
  check(!wrong.length, `the PDF's name is the name Chrome gives the file${wrong.length ? `: ${wrong.join(', ')}` : ''}`)
}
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
  const MAIN = 'import helper\n# says hi 👋 你好 ሰላም\nimport other, codex\nhelper.hi()\nprint(  "broken"\n'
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
  check(sameCode(code['proj/main.py'], MAIN.replace('ሰላም', '')) === true, `the program as written, emoji and Chinese and all, but for the three characters no font has: ${JSON.stringify(code['proj/main.py'])}`)
  check(pdf.pages.flat().every((i) => i.y < 60 || i.x < 55 || Math.abs(i.size - 12) < 0.01), 'at the 12 point chosen')
  await page.waitForSelector('.toast')
  const toasts = await page.$$eval('.toast', (ts) => ts.map((t) => t.innerText).join(' | '))
  check(/main-code\.pdf/.test(toasts) && /line 5/.test(toasts), `it says where the PDF went, and that main.py has an error on line 5: ${toasts}`)
  check(/main\.py line 2 .*ሰ ላ ም/.test(toasts) && !/你/.test(toasts), `and that line 2 has characters it prints as boxes, naming them: ${toasts}`)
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

  // A program whose name has an invisible character in it: the toasts name it by code, so the
  // student can tell which file they mean.
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()))
  await page.evaluate(async () => {
    const app = window.openCodeBot
    await app.stores.browser.write('zw/a\u200bb.py', 'print(  "broken"\n')
    await app._openRef({ store: 'browser', path: 'zw/a\u200bb.py' })
    if (app.workspace.mode !== 'text') app._toText()
  })
  await page.waitForFunction(() => window.openCodeBot.openFile?.path === 'zw/a\u200bb.py')
  await page.click('#btn-menu')
  await page.click('#app-menu [data-action="pdf"]')
  await page.waitForSelector('#modal[open] .pdf-files li')
  const [zwDownload] = await Promise.all([page.waitForEvent('download'), page.click('#modal button[value="ok"]')])
  check(zwDownload.suggestedFilename() === 'a_b-code.pdf', `it downloads with the invisible character as _: ${JSON.stringify(zwDownload.suggestedFilename())}`)
  await page.waitForFunction(() => document.querySelectorAll('.toast').length >= 3)
  const zwToasts = await page.$$eval('.toast', (ts) => ts.map((t) => t.innerText))
  const saved = zwToasts.find((t) => /PDF saved/.test(t)) || ''
  const error = zwToasts.find((t) => /line 1\b/.test(t) && /Fix it/.test(t)) || ''
  check(saved.includes(`for ${zwDownload.suggestedFilename()}`), `the saved toast names the file as it downloaded: ${JSON.stringify(saved)}`)
  check(error.includes('aU+200Bb.py') && !error.includes('\u200b'), `and so does the toast about the program's error: ${JSON.stringify(error)}`)
  // Chrome keeps each name the PDF is given as it is, so the toast names the file it saved.
  const renamed = []
  for (const name of ['a\u200bb\tc:d?.py', 'x\u0600y.py', '.hidden.py', ' lead.py', '\u2764\ufe0f.py', 'caf\u00e9\u034f.py']) {
    const want = pdfName(name)
    const [got] = await Promise.all([
      page.waitForEvent('download'),
      page.evaluate((file) => {
        const a = document.createElement('a')
        a.href = URL.createObjectURL(new Blob(['%PDF']))
        a.download = file
        a.click()
      }, want),
    ])
    if (got.suggestedFilename() !== want) renamed.push(`${JSON.stringify(want)} -> ${JSON.stringify(got.suggestedFilename())}`)
  }
  check(!renamed.length, `Chrome saves each PDF under the name it was given${renamed.length ? `: ${renamed.join(', ')}` : ''}`)
  await context.close()

  // A Japanese browser draws Chinese characters as Japanese writes them, and still prints the
  // simplified ones Japanese's font has no letters for.
  const ja = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1280, height: 860 }, acceptDownloads: true })
  await ja.addInitScript(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))
  const jaPage = await ja.newPage()
  jaPage.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  await jaPage.goto(BASE, { waitUntil: 'networkidle' })
  await jaPage.waitForFunction(() => !!window.openCodeBot)
  const JA = '# 这是我们的程序 気 ㄅ\nprint("hi")\n'
  await jaPage.evaluate(async (text) => {
    const app = window.openCodeBot
    await app.stores.browser.write('ja/main.py', text)
    await app._openRef({ store: 'browser', path: 'ja/main.py' })
    if (app.workspace.mode !== 'text') app._toText()
  }, JA)
  await jaPage.waitForFunction(() => window.openCodeBot.openFile?.path === 'ja/main.py')
  await jaPage.click('#btn-menu')
  await jaPage.click('#app-menu [data-action="pdf"]')
  await jaPage.waitForSelector('#modal[open] .pdf-files li')
  const [jaDownload] = await Promise.all([jaPage.waitForEvent('download'), jaPage.click('#modal button[value="ok"]')])
  const jaPdf = await read(readFileSync(await jaDownload.path()))
  await jaPage.waitForSelector('.toast')
  const jaToasts = await jaPage.$$eval('.toast', (ts) => ts.map((t) => t.innerText).join(' | '))
  check(sameCode(contents(jaPdf).code['ja/main.py'], JA) === true && !/这|気|ㄅ/.test(jaToasts), `with a Japanese browser, simplified Chinese and bopomofo print too: ${jaToasts}`)
  await ja.close()
} finally {
  await browser.close()
  server?.kill()
}

if (problems.length) {
  console.log(`\n${problems.length} problem(s)`)
  process.exit(1)
}
console.log('\nAll good.')
