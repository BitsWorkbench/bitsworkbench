/**
 * What reads a whole file's text when it opens takes time in proportion to it,
 * whatever it says: a file can come from anyone's shared link, and a pattern
 * that reads on from each place in it would freeze the page, each visit.
 * (tests/share.mjs opens some of these for real.)
 */
import { createServer } from 'vite'

const SIZE = 60_000 // as much as a link unpacks to (src/share/link.js)
const MOST_MS = 1500 // a pattern that reads on from each place takes many seconds; one that does not, under 0.05

const vite = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } })
const { librariesIn, LIBRARIES, DRAWERS } = await vite.ssrLoadModule('/src/blocks/libraries.js')
const { importsOf } = await vite.ssrLoadModule('/src/files/companions.js')
const { fliesWithNoBeep } = await vite.ssrLoadModule('/src/ui/take-off.js')

const readers = { librariesIn, importsOf, fliesWithNoBeep }
for (const { id, uses } of [...LIBRARIES, ...DRAWERS]) if (uses) readers[`${id}, uses`] = (text) => uses.test(text)

const REPEATED = ['\n', ' ', ' \n', 'a', 'a ', 'a,', 'a,\n', '(', '(,', '[', 'a[', 'if ', 'else ', 'with ', 'from a ', 'import a,', 'import a as b,', 'a.', '"', '"""', '"type" ', 'math.a ', 'min ', 'pixels.fill(', 'pixels.fill(,', 'prox.detect(', '/', '{"a":', '0', 'a=']
const STARTS = ['', 'from ', 'import ', 'import a', 'a', '(', 'min', 'if ', 'with ', '"type"', 'pixels.fill(', '"""']

let failures = 0
for (const [name, read] of Object.entries(readers)) {
  let worst = { ms: 0 }
  for (const start of STARTS) {
    for (const repeated of REPEATED) {
      if (worst.ms > MOST_MS) break
      const text = `${start}${repeated.repeat(SIZE / repeated.length)}\nx = 1\n`
      const began = performance.now()
      read(text)
      const ms = performance.now() - began
      if (ms > worst.ms) worst = { ms, on: JSON.stringify([start, repeated]) }
    }
  }
  const ok = worst.ms <= MOST_MS
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}: ${Math.round(worst.ms)} ms at most, on ${worst.on}`)
  if (!ok) failures++
}
// What the patterns still find.
const finds = (what, got, want) => {
  const ok = JSON.stringify([...got].sort()) === JSON.stringify([...want].sort())
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` ${JSON.stringify([...got])}`}`)
  if (!ok) failures++
}
finds('imports, by the package at the top', importsOf('from a.b import c\n  import d.e as f, g\nfrom h import (i)\n'), ['a', 'd', 'g', 'h'])
finds('a library imported last on its line', librariesIn('import time as t, os , random\n'), ['random'])
finds('names set from a tuple, indented', librariesIn('if a:\n    b, c = d\n'), ['extras'])
finds('a choice in one line, after an if', librariesIn('if a: b = 1 if c else 2\n'), ['drawers'])
finds('no choice in an if and its else', librariesIn('if a:\n    b = 1\nelse:\n    b = 2\n'), [])
finds('a color worked out for all the pixels', librariesIn('from codex import *\npixels.fill(a) ; pixels.fill(RED, brightness=b)\n'), ['codex_extras'])
finds('a flight in a with, second on its line', fliesWithNoBeep('with a, b:\n    pass\nwith open(x) as f, fly(y):\n') ? ['flies'] : [], ['flies'])
await vite.close()
if (failures) {
  console.log(`\n${failures} failed`)
  process.exit(1)
}
console.log('\nAll good.')
process.exit(0)
