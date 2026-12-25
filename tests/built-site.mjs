/**
 * A seconds-long check of the built site, for the deploy workflow's fast mode.
 *
 *   node tests/built-site.mjs          dist/'s pages and every script and
 *                                      stylesheet they load are there
 *   node tests/built-site.mjs <url>    the site at <url> serves this build:
 *                                      its page loads the same bundle, and
 *                                      the bundle answers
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

/** The local scripts and stylesheets a page loads, as paths under dist/. */
function loads(html) {
  const refs = []
  for (const m of html.matchAll(/<(?:script|link)\b[^>]*>/g)) {
    const tag = m[0]
    if (tag.startsWith('<link') && !/rel="(?:stylesheet|modulepreload)"/.test(tag)) continue
    const ref = tag.match(/\b(?:src|href)="([^"]+)"/)?.[1]
    if (!ref || /^(?:[a-z]+:)?\/\//i.test(ref) || ref.startsWith('data:')) continue
    refs.push(ref.replace(/^\.?\//, '').split(/[?#]/)[0])
  }
  return refs
}

const mainScript = (html) => html.match(/<script\b[^>]*type="module"[^>]*src="([^"]+)"/)?.[1]

const index = existsSync('dist/index.html') ? readFileSync('dist/index.html', 'utf8') : ''
check(index.length > 0, 'dist/index.html is built')
const bundle = mainScript(index)
check(Boolean(bundle), `index.html loads its bundle (${bundle})`)

for (const page of ['index.html', 'boards.html']) {
  const file = join('dist', page)
  if (!existsSync(file)) { check(false, `dist/${page} is built`); continue }
  for (const ref of loads(readFileSync(file, 'utf8'))) {
    const path = join('dist', ref)
    check(existsSync(path) && statSync(path).size > 0, `${page} loads ${ref}, which is built`)
  }
}
if (bundle) {
  // The app is in the bundle, or in a file of its own that the bundle loads (assets/app-*.js).
  const path = join('dist', bundle.replace(/^\.?\//, ''))
  const code = existsSync(path) ? readFileSync(path, 'utf8') : ''
  const app = code.match(/\bfrom\s*"\.\/(app-[\w-]+\.js)"/)?.[1]
  const size = (file) => (existsSync(file) ? statSync(file).size : 0)
  const bytes = Math.max(size(path), app ? size(join(dirname(path), app)) : 0)
  check(bytes > 100_000, `the bundle is the app, not a stub (${bytes} bytes${app ? `, in ${app}` : ''})`)
}

const url = process.argv[2]
if (url && bundle) {
  // The release is atomic and the page is served no-cache, so it is new at
  // once; a few tries cover a slow edge.
  let served = ''
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const res = await fetch(url, { cache: 'no-store' })
      served = res.ok ? await res.text() : ''
    } catch { served = '' }
    if (mainScript(served) === bundle) break
    await new Promise((r) => setTimeout(r, 5000))
  }
  check(mainScript(served) === bundle, `${url} serves this build's page (bundle ${mainScript(served)})`)
  const asset = new URL(bundle, url).href
  const res = await fetch(asset, { method: 'HEAD' }).catch(() => null)
  check(res?.ok === true, `${asset} answers (${res?.status ?? 'no answer'})`)
}

if (problems.length) {
  console.error(`\n${problems.length} problem(s) with the built site`)
  process.exit(1)
}
console.log('\nThe built site is whole')
