/**
 * A project as a link: the program, the files it imports, its board and its
 * name, packed into the part of the address after the `#`. A browser never
 * sends that part to a server, so a shared program is only ever in the link.
 *
 *   https://.../#share=1.<data>.end
 *
 * `1` is the format's version. Links already sent must keep opening: a change
 * to what the data means gets a new number, and 1 is read as it is here for
 * good (tests/share-link.mjs holds links made by this version). `<data>` is
 * JSON, compressed (zlib, which checks itself), in URL-safe base64:
 *
 *   { b: board, l?: the generic board's Python, m: 'blocks' | 'python',
 *     f: [[name, text], ...] }   the program first, then the files it imports
 *
 * A program goes as its Python in either view, and `m` says which to open it
 * in: a file here is Python, and the blocks are made from it, as for any file.
 * So no block data is ever read from a link. `.end` shows that a link came
 * whole, and keeps it from ending in a character an app might leave off.
 *
 * Anyone can write a link, so reading one trusts nothing: its length, what it
 * unpacks to (counted while unpacking), the number of files and their names
 * are all held to limits.
 */
export const VERSION = 1

/**
 * The longest link made, whole. Browsers open far longer ones (Chrome 2 MB,
 * Firefox 1 MB); what carries a link does not: Outlook on Windows cuts one
 * past 8,192 characters.
 */
export const MAX_LINK = 8000
/** A link past this may be split or cut by a chat or text app (a Slack or Google Chat message holds about 4,000), so the panel says so. */
export const LONG_LINK = 3900

const MAX_READ = 100_000 // a longer link is no link of ours, now or after a larger MAX_LINK
const MAX_BYTES = 64_000 // unpacked: a full link holds about 25,000 characters of ordinary Python
const MAX_FILES = 20
const PIECE = 1024 // fed to a stream at a time; it can unpack to a thousand times as much
const MAX_NAME = 200

/** Why a link cannot be made or opened, as `code`: 'big', 'damaged', 'newer' or 'browser' (it cannot unpack one). */
export class LinkError extends Error {
  constructor(code) {
    super(`shared link: ${code}`)
    this.code = code
  }
}

/** Whether an address's hash is a shared project's, whole or not. */
export const isShared = (hash) => /^#share=/.test(hash)

/** Characters no file name here has: the ones that part folders, unprintable ones, and those that turn text around. */
// eslint-disable-next-line no-control-regex
const BAD_NAME = /[/\\:*?"<>|\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/

/** A program's own file name: a plain .py name, with no folder in it. */
const programName = (n) => typeof n === 'string' && n.length <= MAX_NAME && /[^.\s].*\.py$/i.test(n) && !/^[.\s]/.test(n) && !BAD_NAME.test(n)
/** A program's name as a link can hold it: a character it cannot is a `_`. */
export function sharedName(name) {
  const stem = name.replace(/\.py$/i, '').replace(new RegExp(BAD_NAME, 'g'), '_').replace(/^[.\s]+/, '').slice(0, MAX_NAME - 3)
  return `${stem.trim() ? stem : 'program'}.py`
}
/** The name of a file it imports: one Python can import. */
const moduleName = (n) => typeof n === 'string' && n.length <= MAX_NAME && /^[A-Za-z_]\w*\.py$/.test(n)

/**
 * The link for a project; throws LinkError 'big' for one too big to share.
 * @param {string} base the app's own address
 * @param {{board: string, flavor?: string, view: 'blocks'|'python', files: {name: string, text: string}[]}} project
 *   the program first
 */
export async function makeLink(base, { board, flavor, view, files }) {
  const json = JSON.stringify({ b: board, ...(flavor ? { l: flavor } : {}), m: view, f: files.map((f) => [f.name, f.text]) })
  const bytes = new TextEncoder().encode(json)
  if (bytes.length > MAX_BYTES || files.length > MAX_FILES) throw new LinkError('big')
  if (typeof CompressionStream !== 'function') throw new LinkError('browser')
  // Never a link its reader would refuse.
  checked(JSON.parse(json))
  const packed = await through(new CompressionStream('deflate'), bytes, Infinity)
  const link = `${base}#share=${VERSION}.${toBase64(packed)}.end`
  if (link.length > MAX_LINK) throw new LinkError('big')
  return link
}

/** The project in an address's hash, checked; throws LinkError. */
export async function readLink(hash) {
  const version = Number(/^#share=(\d{1,6})\./.exec(hash)?.[1])
  if (version > VERSION) throw new LinkError('newer')
  const data = /^#share=1\.([\w-]+)\.end/.exec(hash)?.[1]
  if (!data || hash.length > MAX_READ) throw new LinkError('damaged')
  if (typeof DecompressionStream !== 'function') throw new LinkError('browser')
  try {
    const bytes = await through(new DecompressionStream('deflate'), fromBase64(data), MAX_BYTES)
    return checked(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
  } catch {
    throw new LinkError('damaged')
  }
}

/** What a link holds, as a project, or an error: nothing it does not name is looked at. */
function checked(raw) {
  const files = raw?.f
  if (!Array.isArray(files) || !files.length || files.length > MAX_FILES) throw new Error('files')
  const seen = new Set()
  const read = files.map((entry, i) => {
    const [name, text] = Array.isArray(entry) ? entry : []
    if (!(i ? moduleName : programName)(name) || typeof text !== 'string') throw new Error('file')
    // A board's drive, and some computers', hold one file by names differing only by case.
    if (seen.has(name.toLowerCase())) throw new Error('twice')
    seen.add(name.toLowerCase())
    return { name, text }
  })
  return {
    board: typeof raw.b === 'string' ? raw.b : null,
    flavor: typeof raw.l === 'string' ? raw.l : null,
    view: raw.m === 'python' ? 'python' : 'blocks',
    files: read,
  }
}

/** `bytes` through a compression stream, stopped as soon as more than `max` have come out. */
async function through(stream, bytes, max) {
  const writer = stream.writable.getWriter()
  // A little at a time, each once the last is read: a browser unpacks a piece
  // whole, before any of it can be counted.
  const feed = async () => {
    for (let i = 0; i < bytes.length; i += PIECE) await writer.write(bytes.subarray(i, i + PIECE))
    await writer.close()
  }
  // (Failures show at the reader; these would only be reported twice.)
  feed().catch(() => {})
  const reader = stream.readable.getReader()
  const parts = []
  let size = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.length
    if (size > max) {
      reader.cancel().catch(() => {})
      throw new Error('too much')
    }
    parts.push(value)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

function toBase64(bytes) {
  let text = ''
  for (const b of bytes) text += String.fromCharCode(b)
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const fromBase64 = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
