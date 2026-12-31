/**
 * A seconds-long check of the built site, for the deploy workflow's fast mode.
 *
 *   node tests/built-site.mjs          dist/'s pages and every script and
 *                                      stylesheet they load are there, and
 *                                      no others
 *   node tests/built-site.mjs <url>    the site at <url> serves this build:
 *                                      its page loads the same bundle, and
 *                                      every file it loads answers as built
 *
 * Run after `npm run build`. The whole suite (`npm test`) is the real test;
 * this only catches a broken or missing bundle before and after publishing.
 */
import { readFileSync, existsSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

/**
 * The scripts and stylesheets a page may load, less the hash in their names:
 * these and no others. A new one is a change to the build to look at, then to
 * add here: the app may be split into more files, but never without notice.
 */
const SHARED = ['nunito.js', 'brand.js', 'starter-words.js', 'preload-helper.js', 'i18n.js', 'targets.js', 'notify.js', 'kinds.js', 'props.js', 'axis-colors.js', 'sim-panel.js', 'nunito.css', 'sim-panel.css', 'registerSW.js']
const MAY_LOAD = {
  'index.html': ['main.js', 'app.js', 'rolldown-runtime.js', 'dist.js', 'tree.js', 'blocks.js', 'browser-store.js', 'esc.js', 'pack.js', 'libraries.js', 'demos.js', ...SHARED],
  'boards.html': ['boards.js', 'boards.css', ...SHARED],
}
/** `assets/app-D6zAr6_P.js` as `app.js`. */
const plainName = (ref) => ref.replace(/^assets\/(.+)-[\w-]{8}\.(js|css)$/, '$1.$2')

/**
 * The scripts and stylesheets a page loads: under dist/, as their paths there,
 * and any other as it is written. Tags are read however they are written; a
 * script in the page itself is an "inline script", which no page has.
 */
function loads(html) {
  const refs = []
  for (const [, kind, rest] of html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<(script|link)\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi)) {
    const at = {}
    for (const [, name, , double, single, bare] of rest.matchAll(/([^\s"'=/]+)(\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) at[name.toLowerCase()] ??= double ?? single ?? bare ?? ''
    const script = kind.toLowerCase() === 'script'
    const rel = (at.rel ?? '').toLowerCase().split(/\s+/)
    if (!script && !['stylesheet', 'modulepreload', 'preload', 'prefetch'].some((r) => rel.includes(r))) continue
    const ref = script ? at.src : at.href
    if (!ref) refs.push(script ? 'inline script' : 'link to nothing')
    else refs.push(/^(?:[a-z][a-z\d+.-]*:|\/\/|\\)/i.test(ref) ? ref : ref.replace(/^\.?\//, '').split(/[?#]/)[0])
  }
  return refs
}

const text = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : '')
/**
 * The built files a script or a stylesheet names, to load at once or later: an import
 * (`./flight-Bz-jrrXY.js`), a worker (`worker-rZwMaFsR.js`), a sound, a font.
 */
const named = (path) => [...text(path).matchAll(/["'`(](?:\.\/)?([\w.-]+-[\w-]{8}\.(?:js|css|wasm|wav|woff2))["'`)]/g)].map((m) => join(dirname(path), m[1]))
/** Scripts and stylesheets it asks for from outside. (What the app fetches is the page's own rules' to hold.) */
const outsideIn = (path) =>
  [...text(path).matchAll(/(?:\bfrom|\bimport|\bWorker|\bimportScripts)\s*\(?\s*(?:\/\*(?:(?!\*\/)[\s\S])*\*\/\s*)?(?:url\(\s*)?["'`]?((?:https?:)?\/\/[\w[][^"'`\s)]*)/g)].map((m) => m[1])

const mainScript = (html) => html.match(/<script\b[^>]*type="module"[^>]*src="([^"]+)"/)?.[1]

const index = existsSync('dist/index.html') ? readFileSync('dist/index.html', 'utf8') : ''
check(index.length > 0, 'dist/index.html is built')
const bundle = mainScript(index)
check(Boolean(bundle), `index.html loads its bundle (${bundle})`)

const size = (path) => (existsSync(path) ? statSync(path).size : 0)
const seen = new Set()
for (const page of Object.keys(MAY_LOAD)) {
  const file = join('dist', page)
  if (!existsSync(file)) { check(false, `dist/${page} is built`); continue }
  const names = []
  for (const ref of loads(readFileSync(file, 'utf8'))) {
    const name = plainName(ref)
    check(MAY_LOAD[page].includes(name) && !names.includes(name), `${page} may load ${ref}, once`)
    names.push(name)
    const path = join('dist', ref)
    check(size(path) > 0, `${page} loads ${ref}, which is built`)
    seen.add(path)
  }
}
// And what those load in their turn, now or later. (A script another one loads at once has
// its own tag in the page, so an extra one is seen above.)
const missing = []
const outside = []
for (const path of seen) {
  if (!/\.(?:js|css)$/.test(path)) continue
  outside.push(...outsideIn(path).map((url) => `${url}, in ${path}`))
  for (const next of named(path)) {
    if (!size(next)) missing.push(`${next}, for ${path}`)
    seen.add(next)
  }
}
check(!missing.length, `the ${seen.size} files the pages load, now or later, are built${missing.length ? ` (missing ${missing.join('; ')})` : ''}`)
check(!outside.length, `none of them asks for a script or stylesheet from outside${outside.length ? ` (${outside.join('; ')})` : ''}`)
if (bundle) {
  // The app is in the bundle, or in the one file of its own that the bundle loads.
  const path = join('dist', bundle.replace(/^\.?\//, ''))
  const app = named(path).find((p) => /[\\/]app-[\w-]{8}\.js$/.test(p))
  const bytes = Math.max(size(path), app ? size(app) : 0)
  check(bytes > 100_000, `the bundle is the app, not a stub (${bytes} bytes${app ? `, in ${app}` : ''})`)
}

const url = process.argv[2]
if (url && bundle) {
  // The release is atomic and the page is served no-cache, so it is new at
  // once; a few tries cover a slow edge.
  let served = ''
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(20_000) })
      served = res.ok ? await res.text() : ''
    } catch { served = '' }
    if (mainScript(served) === bundle) break
    await new Promise((r) => setTimeout(r, 5000))
  }
  check(mainScript(served) === bundle, `${url} serves this build's page (bundle ${mainScript(served)})`)
  // Both pages and every file they load, now or later, are there with it, as they were built:
  // never the page of one version with a file of another.
  const answers = async (path) => {
    const asset = new URL(path.replaceAll('\\', '/').replace(/^dist\//, ''), url).href
    let last = ''
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        const res = await fetch(asset, { cache: 'no-store', signal: AbortSignal.timeout(20_000) })
        if (res.ok && Buffer.from(await res.arrayBuffer()).equals(readFileSync(path))) return true
        last = `${asset}: ${res.ok ? 'another file' : res.status}`
      } catch (err) { last = `${asset}: ${err.message}` }
      await new Promise((r) => setTimeout(r, 3000))
    }
    return last
  }
  const all = [...Object.keys(MAY_LOAD).map((page) => join('dist', page)), ...seen]
  const wrong = []
  for (let i = 0; i < all.length; i += 8) wrong.push(...(await Promise.all(all.slice(i, i + 8).map(answers))).filter((a) => a !== true))
  check(!wrong.length, `${url} answers with this build's file for all ${all.length}${wrong.length ? ` (not ${wrong.join('; ')})` : ''}`)
}

if (problems.length) {
  console.error(`\n${problems.length} problem(s) with the built site`)
  process.exit(1)
}
console.log('\nThe built site is whole')
