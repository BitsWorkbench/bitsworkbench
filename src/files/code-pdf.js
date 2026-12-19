/**
 * "Save code as PDF": a program's files as one PDF, made in the page at the
 * size the student chose, so no print setting can shrink it. Loaded only when
 * a student saves one.
 *
 * Each file is under a heading with its path; its code is exactly as written
 * (comments, blank lines, indentation and trailing spaces kept, a tab as four
 * spaces), in a monospaced font at 10, 11 or 12 point, as real text a reader
 * can select and copy. A character none of its fonts has (a script beyond
 * Latin, Greek, Cyrillic and Vietnamese, or a control character) prints as an
 * empty box, and the caller is told where. A line wider than the page wraps at the margin with a
 * mark in the gutter; it is never cut. Line numbers in the gutter are drawn
 * as shapes, not text, so copying the code copies only the code. The footer
 * says "page n of m", and nothing else is added: no name, no class, no lesson.
 */
import { PDFDocument, PDFHexString, PDFName, PDFOperator, PDFOperatorNames as Ops, rgb } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import { BRAND } from '../brand.js'

/** The type sizes a student may pick, in points. College Board asks for at least 10. */
export const SIZES = [10, 11, 12]

const PAPER = { letter: [612, 792], a4: [595.28, 841.89] }

/** Letter where it is the usual paper (the Americas' letter countries and the Philippines), else A4. */
export function paperFor(locale) {
  const region = (() => {
    try {
      return new Intl.Locale(locale).maximize().region
    } catch {
      return undefined
    }
  })()
  return ['US', 'CA', 'MX', 'PR', 'PH', 'CL', 'CO', 'VE', 'GT', 'CR', 'PA', 'DO', 'SV', 'NI'].includes(region) ? 'letter' : 'a4'
}

/** The name the PDF downloads as: the program's own name, never the student's. */
export const pdfName = (programName) => `${programName.replace(/\.py$/i, '') || 'program'}-code.pdf`

const MARGIN = 54 // three quarters of an inch
const FOOTER = 10 // points, the footer's type
const BLACK = rgb(0, 0, 0)
const GREY = rgb(0.4, 0.4, 0.4)

/** A code point list, as `U+41-5A,U+20` ranges read into [[from, to], ...]. */
export function readRanges(text) {
  return text.split(',').map((part) => {
    const [from, to = from] = part.trim().replace(/^U\+/i, '').split('-')
    return [parseInt(from, 16), parseInt(to, 16)]
  })
}

/** What `Fonts` gives for a character no font has: it is drawn as an empty box, not as text. */
const MISSING = { missing: true }

/** A missing character's box, as wide as a character of the monospaced font, in ems. */
const BOX = 0.6

/**
 * Characters drawn as a box and named by code, as no font draws them as
 * text: control characters, and line and paragraph separators (pdf-lib
 * breaks a line at them or drops them).
 */
const UNDRAWABLE = (code) => (code < 0x20 && code !== 0x09) || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029

/**
 * Characters with no look of their own (Unicode's default ignorables: a
 * joiner, a variation selector, a tag, a zero-width space, a soft hyphen, a
 * mark that sets which way text runs). One counts only where the font makes
 * something of it with the character before it.
 */
const IGNORABLE = /\p{Default_Ignorable_Code_Point}/u
const IGNORABLES = /\p{Default_Ignorable_Code_Point}/gu

/** A font's bytes as TrueType (or OpenType): a WOFF font unpacked, any other as it is. */
export async function sfnt(bytes) {
  bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(0) !== 0x774f4646) return bytes // 'wOFF'
  const count = view.getUint16(12)
  const tables = []
  for (let i = 0; i < count; i++) {
    const at = 44 + i * 20
    const [tag, offset, packed, size, checksum] = [0, 4, 8, 12, 16].map((k) => view.getUint32(at + k))
    let data = bytes.subarray(offset, offset + packed)
    if (packed < size) data = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer())
    tables.push({ tag, checksum, data })
  }
  const head = 12 + count * 16
  const total = tables.reduce((sum, t) => sum + ((t.data.length + 3) & ~3), head)
  const out = new Uint8Array(total)
  const put = new DataView(out.buffer)
  let shift = 0
  while (2 ** (shift + 1) <= count) shift++
  put.setUint32(0, view.getUint32(4)) // the font's own flavor
  put.setUint16(4, count)
  put.setUint16(6, 16 * 2 ** shift)
  put.setUint16(8, shift)
  put.setUint16(10, count * 16 - 16 * 2 ** shift)
  let offset = head
  tables.forEach((t, i) => {
    put.setUint32(12 + i * 16, t.tag)
    put.setUint32(16 + i * 16, t.checksum)
    put.setUint32(20 + i * 16, offset)
    put.setUint32(24 + i * 16, t.data.length)
    out.set(t.data, offset)
    offset += (t.data.length + 3) & ~3
  })
  return out
}

/**
 * A chain of fonts, the first that has a character drawing it: each
 * { ranges, load } is loaded (load() gives its bytes) only when the text
 * uses a character in its ranges.
 */
class Fonts {
  constructor(pdf, chain) {
    this.pdf = pdf
    this.chain = chain.map((f) => ({ ...f, ranges: typeof f.ranges === 'string' ? readRanges(f.ranges) : f.ranges }))
    this.byCode = new Map()
    this.byGrapheme = new Map()
    this.widths = new Map()
  }

  /** Loads every font any of these characters needs, and picks each character's. */
  async prepare(text) {
    const codes = new Set()
    for (const ch of text) codes.add(ch.codePointAt(0))
    for (const code of codes) {
      const ch = String.fromCodePoint(code)
      if (this.byCode.has(code) || IGNORABLE.test(ch)) continue
      let chosen = MISSING
      if (!UNDRAWABLE(code)) {
        for (const f of this.chain) {
          if (!f.ranges.some(([a, b]) => code >= a && code <= b)) continue
          await this.load(f)
          if (f.face.hasGlyphForCodePoint(code)) {
            chosen = f
            break
          }
        }
      }
      // Only a font something is drawn in goes into the PDF.
      if (chosen !== MISSING) await this.embed(chosen)
      this.byCode.set(code, chosen)
    }
    // A grapheme of several characters (an emoji with joiners, a flag, a skin
    // tone) is drawn whole by the font that joins the most of it: Noto Emoji
    // comes in parts, each holding the joined glyphs of the characters it
    // carries, so a part further down the chain may join what the first
    // choice for each character would draw apart.
    for (const g of new Set(graphemes(text))) {
      const chars = [...g].filter((ch) => !IGNORABLE.test(ch))
      if (this.byGrapheme.has(g) || [...g].length < 2 || !chars.length) continue
      let best = null
      for (const f of this.chain) {
        if (!chars.some((ch) => f.ranges.some(([a, b]) => ch.codePointAt(0) >= a && ch.codePointAt(0) <= b))) continue
        await this.load(f)
        if (!chars.every((ch) => f.face.hasGlyphForCodePoint(ch.codePointAt(0)))) continue
        // A stray ignorable after the sequence lays out as a space glyph: it is not part of the join.
        f.space ??= f.face.glyphForCodePoint(0x20)?.id ?? -1
        const glyphs = f.face.layout(g).glyphs.filter((glyph) => glyph.id !== f.space).length
        if (glyphs < chars.length && (!best || glyphs < best.glyphs)) best = { f, glyphs }
      }
      if (best) await this.embed(best.f)
      this.byGrapheme.set(g, best?.f ?? null)
    }
  }

  /**
   * A font's face, read to see what it has. A WOFF font is unpacked to the
   * TrueType a PDF holds, and embedded whole: pdf-lib's subsetter writes some
   * fonts' glyphs (Noto Emoji's) damaged, and a font of one subset is small.
   */
  async load(f) {
    if (f.face) return
    f.bytes = await sfnt(await f.load())
    f.face = fontkit.create(f.bytes)
  }

  /**
   * A font into the PDF. Its text map (what a reader copying the text gets)
   * is made from the glyphs drawn, each with the characters it was drawn for:
   * pdf-lib's own map for a whole font takes each glyph's characters from the
   * font's character map, which has none for a glyph that draws several (an
   * emoji family, a flag), so those would copy as some other character.
   */
  async embed(f) {
    if (f.font) return
    f.font = await this.pdf.embedFont(f.bytes, { subset: false })
    f.drawn = new Map()
    f.seen = new Set()
    const embedder = f.font.embedder
    if (!embedder?.glyphCache || !embedder.font?.layout) throw new Error('pdf-lib has changed: its font embedder is not as code-pdf.js expects')
    embedder.glyphCache = { access: () => [...f.drawn.values()].sort((a, b) => a.id - b.id) }
  }

  async first() {
    const f = this.chain[0]
    await this.load(f)
    await this.embed(f)
    return f
  }

  /** `text` as runs of one font each: [{ font, text }], with { missing: true, text } for what no font has. */
  runs(text) {
    const out = []
    for (const g of graphemes(text)) {
      for (const [f, piece] of this.pieces(g)) {
        if (out.length && out.at(-1).f === f) out.at(-1).text += piece
        else out.push({ f, text: piece })
      }
    }
    return out.map(({ f, text }) => (f === MISSING ? { missing: true, text } : { font: f.font, f, text }))
  }

  /**
   * One grapheme as [font, text] pieces. A character with no look of its own
   * goes with the one before it, in that one's font, and stays only where the
   * font makes something of the two (one glyph for an emoji family, a flag,
   * a variation): fontkit lays out one the font ignores as a whole space, so
   * it is drawn as a box instead, and named. On its own it is a box.
   */
  pieces(g) {
    this.cut ||= new Map()
    let out = this.cut.get(g)
    if (out) return out
    const whole = this.byGrapheme.get(g)
    const parts = whole ? [[whole, g]] : []
    if (!whole) {
      for (const ch of g) {
        const f = IGNORABLE.test(ch) ? (parts.at(-1)?.[0] ?? MISSING) : this.byCode.get(ch.codePointAt(0))
        if (parts.length && parts.at(-1)[0] === f) parts.at(-1)[1] += ch
        else parts.push([f, ch])
      }
    }
    out = []
    for (const [f, text] of parts) {
      if (f === MISSING) {
        out.push([f, text])
        continue
      }
      const [kept, dropped] = this.settle(f, text)
      out.push([f, kept])
      if (dropped) out.push([MISSING, dropped])
    }
    this.cut.set(g, out)
    return out
  }

  /**
   * `text` in font `f` as [kept, dropped]: the characters with no look of
   * their own that the font makes something of are kept; one that only adds a
   * space glyph (fontkit lays out an ignorable the font has no use for as a
   * whole space) is dropped, to be drawn as a box. Tried one at a time from
   * the end, so a joiner after a flag goes and the flag's own tags stay.
   */
  settle(f, text) {
    const bare = text.replace(IGNORABLES, '')
    if (bare === text) return [text, '']
    f.space ??= f.face.glyphForCodePoint(0x20)?.id ?? -1
    const glyphs = (t) => f.face.layout(t).glyphs
    const spaces = (t) => glyphs(t).filter((g) => g.id === f.space).length
    const fine = (t) => spaces(t) <= spaces(bare) && glyphs(t).length <= glyphs(bare).length
    if (fine(text)) return [text, '']
    const kept = [...text]
    const dropped = []
    for (let i = kept.length - 1; i >= 0 && !fine(kept.join('')); i--) {
      if (!IGNORABLE.test(kept[i])) continue
      const without = [...kept.slice(0, i), ...kept.slice(i + 1)].join('')
      if (spaces(without) < spaces(kept.join(''))) dropped.unshift(...kept.splice(i, 1))
    }
    return fine(kept.join('')) ? [kept.join(''), dropped.join('')] : [bare, text.match(IGNORABLES).join('')]
  }

  /** The characters of `text` no font draws, each once. */
  missing(text) {
    return [...new Set(this.runs(text).filter((r) => r.missing).flatMap((r) => [...r.text]))]
  }

  /**
   * Notes the glyphs a run is drawn with, and the characters each stands
   * for, for its font's text map. A text map gives a glyph one string
   * wherever it is drawn, and fontkit's glyph keeps the characters of the
   * first text it was laid out in, so each character (with the variation
   * selectors and joiners after it) is laid out on its own here, and a whole
   * grapheme where it is drawn as one glyph (an emoji family, a flag). A glyph
   * drawn for several strings keeps the shortest: `1` both alone and in `1️⃣`
   * copies as `1`, without the selector that changes only how it looks.
   */
  drawn(run) {
    const embedder = run.font.embedder
    const layout = (text) => embedder.font.layout(text, embedder.fontFeatures).glyphs.filter((g) => g.id)
    const note = (glyph, text) => {
      let codePoints = [...text].map((ch) => ch.codePointAt(0))
      if (!codePoints.length) codePoints = glyph.codePoints?.length ? glyph.codePoints : [0xfffd]
      const had = run.f.drawn.get(glyph.id)
      const rank = text ? codePoints.length : Infinity
      if (!had || rank < had.rank) run.f.drawn.set(glyph.id, { id: glyph.id, advanceWidth: glyph.advanceWidth, codePoints, rank })
    }
    // Every glyph drawn is in the map (its width comes from there too), however the run shapes.
    for (const glyph of layout(run.text)) if (!run.f.drawn.has(glyph.id)) note(glyph, '')
    for (const g of graphemes(run.text)) {
      if (run.f.seen.has(g)) continue
      run.f.seen.add(g)
      const whole = layout(g)
      if (whole.length === 1) {
        note(whole[0], g)
        continue
      }
      // Several glyphs: each character, with the invisible ones after it, on its own.
      for (const piece of g.match(/[^\u200c\u200d\ufe00-\ufe0f][\u200c\u200d\ufe00-\ufe0f]*/gu) || []) {
        const glyphs = layout(piece)
        if (glyphs.length === 1) note(glyphs[0], piece)
        else for (const glyph of glyphs) note(glyph, String.fromCodePoint(...(embedder.font._cmapProcessor?.codePointsForGlyph(glyph.id) || []).slice(0, 1)))
      }
    }
  }

  /** The width of `text` at 1 point. */
  width(text) {
    let w = this.widths.get(text)
    if (w === undefined) {
      w = this.runs(text).reduce((sum, r) => sum + (r.missing ? graphemes(r.text).length * BOX : r.font.widthOfTextAtSize(r.text, 1)), 0)
      this.widths.set(text, w)
    }
    return w
  }
}

const graphemes = (() => {
  const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
  return (text) => (seg ? [...seg.segment(text)].map((s) => s.segment) : [...text])
})()

/** A line's text as drawn: each tab as four spaces. */
export const expandTabs = (line) => line.replace(/\t/g, '    ')

/**
 * Splits one line of code into the pieces that fit `room` points across at
 * `size`, by whole characters (an emoji or an accented letter is never split).
 */
function wrap(line, room, size, fonts) {
  if (fonts.width(line) * size <= room) return [line]
  const pieces = []
  let piece = ''
  let used = 0
  for (const g of graphemes(line)) {
    const w = fonts.width(g) * size
    if (piece && used + w > room) {
      pieces.push(piece)
      piece = ''
      used = 0
    }
    piece += g
    used += w
  }
  pieces.push(piece)
  return pieces
}

/** Characters for a person to read: as they are, or by code when they have no look of their own (a form feed is U+000C, a lone accent U+0301). */
const unseen = (ch) => UNDRAWABLE(ch.codePointAt(0)) || IGNORABLE.test(ch) || /\p{M}/u.test(ch)
const code = (ch) => `U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`
const named = (chars) => chars.map((ch) => (unseen(ch) ? code(ch) : ch)).join(' ')

/** Text for a person to read in a message, each character with no look of its own named by code. */
export const readable = (text) => [...text].map((ch) => (UNDRAWABLE(ch.codePointAt(0)) || IGNORABLE.test(ch) ? code(ch) : ch)).join('')

/**
 * The PDF of `files` ([{ path, text }], in the order to print them):
 * { bytes, missing }. `missing` lists the lines with a character no font has
 * ([{ path, line, chars }], `line` null for the file's name): each prints as an empty box, so the student can
 * be told. `fonts` is the font chain ([{ ranges, load }], the monospaced font
 * first). Options: `size` (10, 11 or 12), `numbers` (line numbers in the
 * gutter), `paper` ('letter' or 'a4'), `title` (the PDF's title), and the
 * words it prints that are not code: `pageOf(n, m)` and `empty` (an empty
 * file's line).
 */
export async function codePdf(files, fonts, { size = 11, numbers = true, paper = 'letter', title = '', pageOf = (n, m) => `page ${n} of ${m}`, empty = '(empty file)' } = {}) {
  if (!SIZES.includes(size)) throw new Error(`size ${size} is not one of ${SIZES.join(', ')}`)
  const pdf = await PDFDocument.create()
  pdf.registerFontkit(fontkit)
  pdf.setTitle(title)
  pdf.setCreator(BRAND.name)
  pdf.setProducer(BRAND.name)
  const chain = new Fonts(pdf, fonts)

  const sources = files.map((f) => ({ path: f.path, lines: f.text === '' ? null : f.text.replace(/\r\n?/g, '\n').split('\n').map(expandTabs) }))
  // A file's last newline ends its last line; it does not start another.
  for (const s of sources) if (s.lines && s.lines.length > 1 && s.lines.at(-1) === '') s.lines.pop()
  const most = Math.max(1, ...sources.map((s) => (s.lines ? s.lines.length : 0)))
  await chain.prepare([...sources.flatMap((s) => [s.path, ...(s.lines || [empty])]), pageOf(most, most), '0123456789'].join('\n'))
  const digits = (await chain.first()).face

  const [width, height] = PAPER[paper] || PAPER.letter
  const lead = size * 1.3
  const heading = size + 1
  const gutter = numbers ? (Math.max(2, String(most).length) + 1.5) * 0.6 * size : 1.5 * 0.6 * size
  const left = MARGIN + gutter
  const room = width - MARGIN - left
  const top = height - MARGIN - size
  const bottom = MARGIN + FOOTER * 2

  // Lay out first, into pages of drawing steps, so the footer knows the page count.
  const pages = []
  const missing = []
  let steps
  let y
  const newPage = () => {
    steps = []
    pages.push(steps)
    y = top
  }
  newPage()
  sources.forEach((s, i) => {
    if (i > 0) y -= lead
    // A long path wraps like a long line of code. A file's name can hold characters no font has too.
    const titled = wrap(s.path, width - 2 * MARGIN, heading, chain)
    const lostName = chain.missing(s.path)
    if (lostName.length) missing.push({ path: s.path, line: null, chars: named(lostName) })
    // A heading needs room for itself and a line of code under it, or it starts the next page.
    if (i > 0 && y - heading * 1.3 * (titled.length - 1) - lead * 2.5 < bottom) newPage()
    titled.forEach((piece, k) => {
      if (k) y -= heading * 1.3
      steps.push({ kind: 'heading', text: piece, y })
    })
    y -= heading * 0.5
    steps.push({ kind: 'rule', y })
    y -= lead * 1.2
    if (!s.lines) {
      steps.push({ kind: 'note', text: empty, y })
      y -= lead
      return
    }
    s.lines.forEach((line, n) => {
      const lost = chain.missing(line)
      if (lost.length) missing.push({ path: s.path, line: n + 1, chars: named(lost) })
      wrap(line, room, size, chain).forEach((piece, k) => {
        if (y < bottom) newPage()
        steps.push({ kind: 'code', text: piece, y, number: k === 0 ? n + 1 : null, more: k > 0 })
        y -= lead
      })
    })
  })

  const drawText = (page, text, x, y, at) => {
    for (const run of chain.runs(text)) {
      if (run.missing) {
        // An empty box per character, as a shape: there is no glyph to draw, and no text to copy.
        for (const g of graphemes(run.text)) {
          const w = BOX * at
          const svg = `M ${w * 0.15} 0 L ${w * 0.85} 0 L ${w * 0.85} ${-at * 0.72} L ${w * 0.15} ${-at * 0.72} Z`
          page.drawSvgPath(svg, { x, y, borderColor: BLACK, borderWidth: 0.6 })
          x += w
        }
        continue
      }
      // A grapheme of several characters is drawn in a span that says what it is (ActualText): its
      // glyph may stand for others too (a keycap's 1 is also the plain 1, and some emoji share one
      // drawing), and a reader that copies by the span copies it exactly as written.
      const segments = []
      for (const g of graphemes(run.text)) {
        const several = [...g].length > 1
        if (!several && segments.length && !segments.at(-1).several) segments.at(-1).text += g
        else segments.push({ text: g, several })
      }
      for (const { text: piece, several } of segments) {
        chain.drawn({ ...run, text: piece })
        if (several) page.pushOperators(PDFOperator.of(Ops.BeginMarkedContentSequence, [PDFName.of('Span'), pdf.context.obj({ ActualText: PDFHexString.fromText(piece) })]))
        page.drawText(piece, { x, y, size: at, font: run.font, color: BLACK })
        if (several) page.pushOperators(PDFOperator.of(Ops.EndMarkedContent))
        x += run.font.widthOfTextAtSize(piece, at)
      }
    }
  }
  // Shapes, not text: the gutter is not part of the code a reader copies.
  const drawShape = (page, svg, x, y, color) => page.drawSvgPath(svg, { x, y, color, borderWidth: 0 })
  const glyphShape = (ch, at) => {
    const glyph = digits.glyphForCodePoint(ch.codePointAt(0))
    const k = at / digits.unitsPerEm
    return { svg: glyph.path.scale(k, -k).toSVG(), advance: glyph.advanceWidth * k }
  }
  const drawNumber = (page, n, y) => {
    let x = left - 0.9 * 0.6 * size
    for (const ch of [...String(n)].reverse()) {
      const { svg, advance } = glyphShape(ch, size * 0.85)
      x -= advance
      drawShape(page, svg, x, y, GREY)
    }
  }
  // A hooked arrow: this line goes on from the one above.
  const drawMore = (page, y) => {
    const s = size * 0.6
    const x = left - s * 1.4
    const svg = `M ${0} ${-s * 0.9} L ${0} ${-s * 0.35} L ${s * 0.8} ${-s * 0.35} L ${s * 0.8} ${-s * 0.1} L ${s * 1.2} ${-s * 0.45} L ${s * 0.8} ${-s * 0.8} L ${s * 0.8} ${-s * 0.55} L ${s * 0.2} ${-s * 0.55} L ${s * 0.2} ${-s * 0.9} Z`
    drawShape(page, svg, x, y, GREY)
  }

  pages.forEach((steps, i) => {
    const page = pdf.addPage([width, height])
    for (const step of steps) {
      if (step.kind === 'heading') drawText(page, step.text, MARGIN, step.y, heading)
      else if (step.kind === 'rule') page.drawLine({ start: { x: MARGIN, y: step.y }, end: { x: width - MARGIN, y: step.y }, thickness: 0.5, color: GREY })
      else if (step.kind === 'note') drawText(page, step.text, left, step.y, size)
      else {
        if (step.text) drawText(page, step.text, left, step.y, size)
        if (numbers && step.number) drawNumber(page, step.number, step.y)
        if (step.more) drawMore(page, step.y)
      }
    }
    const footer = pageOf(i + 1, pages.length)
    drawText(page, footer, (width - chain.width(footer) * FOOTER) / 2, MARGIN, FOOTER)
  })
  return { bytes: await pdf.save(), missing }
}
