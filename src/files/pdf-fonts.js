/**
 * The fonts a code PDF is drawn in, as code-pdf.js's font chain: Noto Sans
 * Mono's parts (Latin, Greek, Cyrillic, Vietnamese) first, then Noto Emoji's,
 * each fetched from this site only when the code uses a character in it.
 * Built with the site, so a PDF is made offline and nothing is asked of
 * anywhere else.
 */
import monoRanges from '@fontsource/noto-sans-mono/unicode.json'
import emojiRanges from '@fontsource/noto-emoji/unicode.json'

const MONO = import.meta.glob('/node_modules/@fontsource/noto-sans-mono/files/noto-sans-mono-*-400-normal.woff', { query: '?url', import: 'default', eager: true })
const EMOJI = import.meta.glob('/node_modules/@fontsource/noto-emoji/files/noto-emoji-[0-9]*-400-normal.woff', { query: '?url', import: 'default', eager: true })

const fetched = (url) => async () => new Uint8Array(await (await fetch(url)).arrayBuffer())
const url = (files, name) => Object.entries(files).find(([path]) => path.endsWith(`/${name}`))?.[1]

/** The chain, Latin first: [{ ranges, load }]. */
export function pdfFonts() {
  const order = ['latin', 'latin-ext', 'greek', 'greek-ext', 'cyrillic', 'cyrillic-ext', 'vietnamese']
  const mono = order.map((part) => ({ ranges: monoRanges[part], load: fetched(url(MONO, `noto-sans-mono-${part}-400-normal.woff`)) }))
  const emoji = Object.entries(emojiRanges).map(([key, ranges]) => ({ ranges, load: fetched(url(EMOJI, `noto-emoji-${key.slice(1, -1)}-400-normal.woff`)) }))
  return [...mono, ...emoji]
}
