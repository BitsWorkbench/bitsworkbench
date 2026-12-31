/**
 * firebase.json against the built site: every file the site serves gets
 * exactly one Cache-Control rule, and the right one. A file kept a year
 * ("immutable") must have its content's hash in its name, or a deploy could
 * leave students on an old copy; the pages, the service worker and the
 * mission packs must be checked afresh every time. Run after `npm run build`.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createHash } from 'node:crypto'

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

const hosting = JSON.parse(readFileSync('firebase.json', 'utf8')).hosting
check(hosting.public === 'dist', 'Firebase serves dist/, what the build writes')

/** A Firebase Hosting glob (*, **, @(a|b)) as a RegExp over a path that starts with /. */
function glob(source) {
  let re = ''
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    if (c === '*' && source[i + 1] === '*') { re += '.*'; i++; if (source[i + 1] === '/') i++ }
    else if (c === '*') re += '[^/]*'
    else if (c === '@' && source[i + 1] === '(') {
      const end = source.indexOf(')', i)
      re += `(${source.slice(i + 2, end).split('|').map((s) => s.replace(/[.+?^${}[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('|')})`
      i = end
    } else re += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${source.startsWith('/') || source.startsWith('**') ? '' : '/'}${re}$`)
}

const rules = hosting.headers.map((h) => ({ source: h.source, re: glob(h.source), headers: Object.fromEntries(h.headers.map((x) => [x.key, x.value])) }))
const cacheFor = (path) => rules.filter((r) => r.re.test(path) && r.headers['Cache-Control'])

check(cacheFor('/').length === 1 && cacheFor('/')[0].headers['Cache-Control'] === 'no-cache', 'the site\'s root is checked afresh')

if (!existsSync('dist/index.html')) {
  console.log('  (no dist/: run npm run build to check every file)')
} else {
  const files = []
  const walk = (dir) => readdirSync(dir).forEach((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : files.push('/' + relative('dist', join(dir, f)).split('\\').join('/'))))
  walk('dist')
  const HASHED = /[-.][A-Za-z0-9_-]{8,}\.[a-z0-9]+$/
  const fresh = ['/index.html', '/boards.html', '/sw.js', '/registerSW.js', '/manifest.webmanifest']
  let unruled = [], twice = [], stale = []
  for (const path of files) {
    const hits = cacheFor(path)
    if (hits.length === 0) unruled.push(path)
    if (hits.length > 1) twice.push(`${path}: ${hits.map((h) => h.source).join(', ')}`)
    const value = hits[0]?.headers['Cache-Control'] ?? ''
    if (value.includes('immutable') && !HASHED.test(path)) stale.push(path)
  }
  check(unruled.length === 0, `every file has a Cache-Control rule${unruled.length ? ': none for ' + unruled.slice(0, 5).join(', ') : ''}`)
  check(twice.length === 0, `no file has two${twice.length ? ': ' + twice.slice(0, 3).join('; ') : ''}`)
  check(stale.length === 0, `only files named by their content are kept a year${stale.length ? ': not ' + stale.slice(0, 5).join(', ') : ''}`)
  for (const path of [...fresh, ...files.filter((f) => f.startsWith('/learn/'))]) {
    if (files.includes(path)) check(cacheFor(path)[0]?.headers['Cache-Control'] === 'no-cache', `${path} is checked afresh`)
  }
  const wasm = files.filter((f) => f.endsWith('.wasm'))
  check(wasm.length > 0 && wasm.every((f) => rules.some((r) => r.re.test(f) && r.headers['Content-Type'] === 'application/wasm')), `the simulator's wasm is served as application/wasm (${wasm.length})`)
  check(files.every((f) => rules.some((r) => r.re.test(f) && r.headers['Referrer-Policy'] === 'no-referrer')), 'no page tells another site where a student came from (Referrer-Policy)')
  // About links licenses/: a page, not the app's shell with its assets missing.
  check(files.includes('/licenses/index.html'), 'licenses/ has a page of its own')
  if (files.includes('/licenses/index.html')) {
    const page = readFileSync('dist/licenses/index.html', 'utf8')
    const local = [...page.matchAll(/href="([^"]+)"/g)].map((m) => m[1]).filter((h) => !/^https?:/.test(h))
    const missing = local.map((h) => new URL(h, 'https://x/licenses/').pathname).filter((p) => p !== '/' && !files.includes(p))
    check(local.length >= 3 && missing.length === 0, `and every file it links is on the site${missing.length ? ': not ' + missing.join(', ') : ''}`)
  }
  // Each image the updater lists is on the site as listed, and a CodeAIR image brings the
  // GPL's version 3 text for the flight controller's firmware inside it (THIRD_PARTY_NOTICES.md).
  const hasList = existsSync('dist/firmware/firmware.json')
  check(hasList, 'the updater\'s list is on the site, at firmware/firmware.json')
  const listed = hasList ? Object.entries(JSON.parse(readFileSync('dist/firmware/firmware.json', 'utf8')).boards ?? {}) : []
  if (process.env.VITE_UPDATER !== '1') check(!listed.some(([, e]) => e.trial), 'no board still on trial is in the list, but on a preview')
  if (process.env.VITE_UPDATER === '0') check(!listed.length, 'with the updater off, the list is empty')
  // The list names what this deploy serves: fetched afresh, never from the offline app's store.
  check(!/firmware\/firmware\.json/.test(readFileSync('dist/sw.js', 'utf8')), 'the offline app does not keep the updater\'s list')
  for (const [board, e] of listed) {
    const at = `dist/firmware/${e.file}`
    const bytes = existsSync(at) ? readFileSync(at) : null
    check(bytes && bytes.length === e.size && createHash('sha256').update(bytes).digest('hex') === e.sha256, `${board}'s image ${e.file} is on the site, its size and SHA-256 as listed`)
  }
  // An image on the site carries its licenses, whether this build's list names it or not.
  const images = existsSync('dist/firmware') ? readdirSync('dist/firmware').filter((f) => f.endsWith('.bin')) : []
  if (images.some((f) => /^(codebot|codex)-/.test(f))) {
    check(/In a CodeBot or CodeX firmware image/.test(readFileSync('dist/licenses/THIRD_PARTY_NOTICES.md', 'utf8')), 'with a CodeBot or CodeX image on the site, the notices say what it carries')
    // Their MP3 decoder is RealNetworks' Helix code, under RPSL 1.0: its text, and Firia Labs' change to it.
    const rpsl = existsSync('dist/licenses/RPSL-1.0.txt') ? readFileSync('dist/licenses/RPSL-1.0.txt', 'utf8') : ''
    check(/^RealNetworks Public Source License Version 1\.0/.test(rpsl), 'and the RPSL\'s text, for its MP3 decoder, at licenses/RPSL-1.0.txt')
    const patch = existsSync('dist/licenses/helix-mp3-firia.patch') ? readFileSync('dist/licenses/helix-mp3-firia.patch', 'utf8') : ''
    check(patch === readFileSync('licenses/helix-mp3-firia.patch', 'utf8') && /^diff --git a\/src\/assembly\.h/.test(patch), 'and Firia Labs\' change to the decoder, at licenses/helix-mp3-firia.patch')
    const page = readFileSync('dist/licenses/index.html', 'utf8')
    check(page.includes('href="RPSL-1.0.txt"') && page.includes('href="helix-mp3-firia.patch"'), 'and the licenses page links both')
    // RPSL 2.1(e): Exhibit A's Object Code Notice, where the other copyright notices are.
    const helix = /Helix DNA Client technology included\. Copyright \(c\) RealNetworks, Inc\., 1995-2002\. All rights\s+reserved\./
    check(helix.test(page) && helix.test(readFileSync('dist/licenses/THIRD_PARTY_NOTICES.md', 'utf8')), 'and RPSL\'s Object Code Notice, on the page and in the notices')
    check(/lwIP/.test(readFileSync('dist/licenses/THIRD_PARTY_NOTICES.md', 'utf8')) && /Swedish Institute of Computer Science/.test(readFileSync('dist/licenses/THIRD_PARTY_NOTICES.md', 'utf8')), 'and lwIP\'s notice, in full')
  }
  if (images.some((f) => /^codeair-/.test(f))) {
    const gpl = existsSync('dist/licenses/GPL-3.0.txt') ? readFileSync('dist/licenses/GPL-3.0.txt', 'utf8') : ''
    check(/GNU GENERAL PUBLIC LICENSE\s+Version 3, 29 June 2007/.test(gpl), 'with a CodeAIR image on the site, the GPL\'s version 3 text is at licenses/GPL-3.0.txt')
    // Its frozen flight library is GPL-2.0-or-later: that text too, in every build, flight or not.
    const gpl2 = existsSync('dist/licenses/GPL-2.0.txt') ? readFileSync('dist/licenses/GPL-2.0.txt', 'utf8') : ''
    check(/GNU GENERAL PUBLIC LICENSE\s+Version 2, June 1991/.test(gpl2), 'and the version 2 text, for the flight library frozen into it, at licenses/GPL-2.0.txt')
    const page = readFileSync('dist/licenses/index.html', 'utf8')
    check(page.includes('href="GPL-3.0.txt"') && page.includes('href="GPL-2.0.txt"'), 'and the licenses page links both')
    check(page.includes('href="https://github.com/firialabs/codeair-circuitpython/tree/CodeAIR-12092026"'), 'and the image\'s complete source')
    check(/In a CodeAIR firmware image/.test(readFileSync('dist/licenses/THIRD_PARTY_NOTICES.md', 'utf8')), 'and the notices say what the image carries')
    // CircuitPython 9 builds in TLSF (BSD-3-Clause) and quirc (ISC), whose notices go with every binary copy.
    const airNotices = readFileSync('dist/licenses/THIRD_PARTY_NOTICES.md', 'utf8')
    check(/Copyright \(c\) 2006-2016, Matt Conte/.test(airNotices) && /Copyright \(C\) 2010-2012 Daniel Beer/.test(airNotices), 'including TLSF\'s and quirc\'s notices in full')
  }
}

if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('All good.')
