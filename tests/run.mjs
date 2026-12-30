/**
 * The whole suite, as `npm test` runs it: each test file in its own Node
 * process, one after another, stopping at the first that fails. Run
 * `npm run build` first.
 *
 *   npm test                    every test, in the order below
 *   npm test -- --shard 2/4     the second of four parts, as CI runs them side by side
 *   npm test -- --list          the files, one a line, with the part each falls in
 *   npm test -- --times         new seconds for the list below, from CI logs on stdin:
 *                               for r in <run ids>; do gh run view $r --log; done | npm test -- --times
 *
 * The parts are balanced by the seconds each test took on CI's runner (the
 * numbers below; a new test is counted as a minute until it has its own).
 * Each test goes to the part with the fewest seconds so far, longest test
 * first, and a part runs its tests in the suite's order. At the end the
 * runner prints how long each test took; --times takes the longest of those
 * in the runs it is given. Bring the numbers up to date when a part comes near
 * CI's 30-minute limit: it is cut off there, whatever has passed. A test new
 * to the suite goes in this list, not in package.json.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// [file, seconds on CI's runner (--times)]
const SUITE = [
  ['protocol', 2],
  ['terminal', 1],
  ['generic-board', 5],
  ['quiet-upload', 57],
  ['codebot-connect', 9],
  ['brand', 1],
  ['learn-pack', 1],
  ['learn-checks', 1],
  ['i18n', 1],
  ['smoke', 64],
  ['device', 48],
  ['project', 266],
  ['starter-language', 228],
  ['retired-starters', 517],
  ['take-off', 1],
  ['take-off-notice', 136],
  ['newer-save', 444],
  ['text-mode', 69],
  ['lazy-parts', 88],
  ['palette', 5],
  ['palette-size', 20],
  ['libraries', 83],
  ['files', 37],
  ['slow-text', 1],
  ['share-link', 1],
  ['share', 364],
  ['share-dense', 306],
  ['files-board', 38],
  ['panels', 49],
  ['companions', 68],
  ['sim-start', 350],
  ['a11y', 43],
  ['pseudo', 86],
  ['subpath', 22],
  ['hosting', 1],
  ['new-build', 4],
  ['update-notice', 45],
  ['room-update', 45],
  ['privacy', 25],
  ['classroom', 148],
  ['paid-missions', 97],
  ['legal', 25],
  ['examples', 28],
  ['learn-board', 45],
  ['learn-ui', 36],
  ['learn-drawer', 27],
  ['help', 12],
  ['learn-journey', 189],
  ['learn-guided', 97],
  ['learn-demo', 279],
  ['round-trip', 9],
  ['start-imports', 7],
  ['typed-programs', 34],
  ['typed-names', 2],
  ['typed-means', 68],
  ['typed-edits', 33],
  ['typed-changes', 44],
  ['typed-canvas', 76],
  ['typed-first-visit', 83],
  ['typed-back', 24],
  ['typed-keys', 33],
  ['generic-ui', 5],
  ['my-blocks', 5],
  ['value-prompt', 33],
  ['sim', 23],
  ['sim-colliders', 28],
  ['codeair-floor', 3],
  ['free-missions', 2],
  ['bench-programs', 6],
  ['coming-soon', 51],
  ['sim-ui', 624],
  ['sim-browser', 4],
  ['data-panel', 40],
  ['updater-image', 1],
  ['updater-run', 1],
  ['updater', 112],
]
const NEW_TEST_SECONDS = 60

/** The suite split into `n` parts of about the same seconds, each in the suite's order. */
export function parts(n, suite = SUITE) {
  const load = Array(n).fill(0)
  const partOf = new Map()
  const timed = suite.map(([file, seconds]) => [file, seconds ?? NEW_TEST_SECONDS])
  for (const [file, seconds] of timed.sort((a, b) => b[1] - a[1])) {
    const i = load.indexOf(Math.min(...load))
    load[i] += seconds
    partOf.set(file, i)
  }
  return Array.from({ length: n }, (_, i) => ({ files: suite.filter(([f]) => partOf.get(f) === i).map(([f]) => f), seconds: load[i] }))
}

/** Writes each test's seconds in SUITE anew: the longest it took in these CI logs. */
function takeTimes(log) {
  const longest = new Map()
  let inTable = false
  for (const line of log.split('\n')) {
    if (line.includes('Seconds each test took')) inTable = true
    const m = inTable && /  (\S+) +(\d+)\s*$/.exec(line)
    if (m?.[1] === 'all') inTable = false
    else if (m) longest.set(m[1], Math.max(1, +m[2], longest.get(m[1]) ?? 0))
  }
  const here = fileURLToPath(import.meta.url)
  const text = readFileSync(here, 'utf8')
  writeFileSync(here, text.replace(/^  \['([\w-]+)'(?:, \d+)?\],$/gm, (was, f) => (longest.has(f) ? `  ['${f}', ${longest.get(f)}],` : was)))
  const missing = SUITE.map(([f]) => f).filter((f) => !longest.has(f))
  console.log(`${longest.size} tests timed${missing.length ? `; not in these logs, left as they were: ${missing.join(', ')}` : ''}`)
}

function main(args) {
  // (Read whole, then decoded: readFileSync(0, 'utf8') crashes Node 24.23 on a long, slow pipe.)
  if (args.includes('--times')) return takeTimes(readFileSync(0).toString())
  let k = 1
  let n = 1
  const at = args.indexOf('--shard')
  if (at >= 0) {
    const m = /^(\d+)\/(\d+)$/.exec(args[at + 1] ?? '')
    if (!m || +m[1] < 1 || +m[1] > +m[2]) {
      console.error('run.mjs: --shard takes a part and a count, like 2/4')
      process.exit(2)
    }
    ;[k, n] = [+m[1], +m[2]]
  }
  const all = parts(n)
  if (args.includes('--list')) {
    all.forEach((p, i) => p.files.forEach((f) => console.log(`${i + 1}/${n}\ttests/${f}.mjs`)))
    return
  }
  const { files, seconds } = all[k - 1]
  if (n > 1) console.log(`Part ${k} of ${n}: ${files.length} tests, about ${Math.round(seconds / 60)} minutes on CI\n`)
  const took = []
  let failed = null
  for (const f of files) {
    const start = Date.now()
    const r = spawnSync(process.execPath, [`tests/${f}.mjs`], { stdio: 'inherit' })
    took.push([f, (Date.now() - start) / 1000])
    if (r.status !== 0) {
      failed = `tests/${f}.mjs ${r.signal ? `was stopped (${r.signal})` : `failed (exit ${r.status})`}`
      break
    }
  }
  console.log(`\nSeconds each test took${n > 1 ? ` (part ${k} of ${n})` : ''}:`)
  for (const [f, s] of took) console.log(`  ${f.padEnd(16)} ${Math.round(s)}`)
  console.log(`  ${'all'.padEnd(16)} ${Math.round(took.reduce((a, [, s]) => a + s, 0))}`)
  if (failed) {
    console.error(`\n${failed}`)
    process.exit(1)
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv.slice(2))
