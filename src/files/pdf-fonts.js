/**
 * The fonts a code PDF is drawn in, as code-pdf.js's font chain: Noto Sans
 * Mono's parts (Latin, Greek, Cyrillic, Vietnamese) first, then Noto Sans
 * Hebrew, Arabic and Devanagari (shaped: their letters join, reorder or carry
 * marks), Noto Emoji's parts, and last Noto Sans Simplified Chinese, Japanese
 * or Korean for Chinese, Japanese and Korean (with Korean's for the Hangul
 * the other two lack). Each is fetched from this site
 * only when the code uses a character in it. Built with the site, so a PDF is
 * made offline and nothing is asked of anywhere else; the Chinese and
 * Japanese and Korean fonts come in a hundred parts each, too many to download with the
 * app, so each part is kept once a PDF has used it (vite.config.js).
 */
import monoRanges from '@fontsource/noto-sans-mono/unicode.json'
import hebrewRanges from '@fontsource/noto-sans-hebrew/unicode.json'
import arabicRanges from '@fontsource/noto-sans-arabic/unicode.json'
import devanagariRanges from '@fontsource/noto-sans-devanagari/unicode.json'
import emojiRanges from '@fontsource/noto-emoji/unicode.json'
import scRanges from '@fontsource/noto-sans-sc/unicode.json'
import jpRanges from '@fontsource/noto-sans-jp/unicode.json'
import krRanges from '@fontsource/noto-sans-kr/unicode.json'

const MONO = import.meta.glob('/node_modules/@fontsource/noto-sans-mono/files/noto-sans-mono-*-400-normal.woff', { query: '?url', import: 'default', eager: true })
const HEBREW = import.meta.glob('/node_modules/@fontsource/noto-sans-hebrew/files/noto-sans-hebrew-hebrew-400-normal.woff', { query: '?url', import: 'default', eager: true })
const ARABIC = import.meta.glob('/node_modules/@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-400-normal.woff', { query: '?url', import: 'default', eager: true })
const DEVANAGARI = import.meta.glob('/node_modules/@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-400-normal.woff', { query: '?url', import: 'default', eager: true })
const EMOJI = import.meta.glob('/node_modules/@fontsource/noto-emoji/files/noto-emoji-[0-9]*-400-normal.woff', { query: '?url', import: 'default', eager: true })
const SC = import.meta.glob('/node_modules/@fontsource/noto-sans-sc/files/noto-sans-sc-[0-9]*-400-normal.woff', { query: '?url', import: 'default', eager: true })
const JP = import.meta.glob('/node_modules/@fontsource/noto-sans-jp/files/noto-sans-jp-[0-9]*-400-normal.woff', { query: '?url', import: 'default', eager: true })
const KR = import.meta.glob('/node_modules/@fontsource/noto-sans-kr/files/noto-sans-kr-[0-9]*-400-normal.woff', { query: '?url', import: 'default', eager: true })

const fetched = (url) => async () => {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}
const url = (files, name) => Object.entries(files).find(([path]) => path.endsWith(`/${name}`))?.[1]
/** Hangul: its jamo, compatibility jamo, extended jamo and syllables. */
const HANGUL = [[0x1100, 0x11ff], [0x3130, 0x318f], [0xa960, 0xa97f], [0xac00, 0xd7ff]]

/** A part's `U+a-b,U+c` ranges, as [[from, to]], cut to those inside `bounds`. */
const within = (ranges, bounds) =>
  ranges.split(',').flatMap((range) => {
    const [a, b = a] = range.trim().replace(/^U\+/i, '').split('-').map((n) => parseInt(n, 16))
    return bounds.map(([lo, hi]) => [Math.max(a, lo), Math.min(b, hi)]).filter(([from, to]) => from <= to)
  })

/** A font's numbered parts ([0], [1], ...), each with the characters it holds. */
const parts = (ranges, files, family) => Object.entries(ranges).filter(([key]) => key.startsWith('[')).map(([key, part]) => ({ ranges: part, load: fetched(url(files, `${family}-${key.slice(1, -1)}-400-normal.woff`)) }))

/**
 * The chain, Latin first: [{ ranges, load, shaped }]. Chinese characters are
 * drawn as Japanese or Korean writes them when the first of the reader's
 * `languages` (the browser's) that is Chinese, Japanese or Korean is that
 * one, and as Simplified Chinese writes them otherwise; the others follow, for
 * characters the first has no letter for.
 */
export function pdfFonts(languages = globalThis.navigator?.languages || []) {
  const order = ['latin', 'latin-ext', 'greek', 'greek-ext', 'cyrillic', 'cyrillic-ext', 'vietnamese']
  const mono = order.map((part) => ({ ranges: monoRanges[part], load: fetched(url(MONO, `noto-sans-mono-${part}-400-normal.woff`)) }))
  const shaped = [
    { ranges: hebrewRanges.hebrew, load: fetched(url(HEBREW, 'noto-sans-hebrew-hebrew-400-normal.woff')), shaped: true },
    { ranges: arabicRanges.arabic, load: fetched(url(ARABIC, 'noto-sans-arabic-arabic-400-normal.woff')), shaped: true },
    { ranges: devanagariRanges.devanagari, load: fetched(url(DEVANAGARI, 'noto-sans-devanagari-devanagari-400-normal.woff')), shaped: true },
  ]
  const emoji = parts(emojiRanges, EMOJI, 'noto-emoji')
  const first = (languages.find((l) => /^(zh|ja|ko)\b/i.test(l)) || '').slice(0, 2).toLowerCase()
  const korean = parts(krRanges, KR, 'noto-sans-kr')
  // Hangul from Korean's font whichever comes first, so a word is never set in two.
  const hangul = korean.map((part) => ({ ...part, ranges: within(part.ranges, HANGUL) })).filter((part) => part.ranges.length)
  const chinese = parts(scRanges, SC, 'noto-sans-sc')
  const japanese = parts(jpRanges, JP, 'noto-sans-jp')
  // The others after the one chosen, for what it lacks (Japanese's font has no simplified
  // characters, Korean's no kana-only ones): a part is fetched only for a character it is first for.
  const cjk = { ja: [...hangul, ...japanese, ...chinese], ko: [...korean, ...chinese, ...japanese] }[first] || [...hangul, ...chinese, ...japanese]
  return [...mono, ...shaped, ...emoji, ...cjk]
}
