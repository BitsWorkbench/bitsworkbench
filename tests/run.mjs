/**
 * The whole suite, as `npm test` runs it: each test file in its own Node
 * process, one after another, stopping at the first that fails. Run
 * `npm run build` first.
 *
 *   npm test                    every test, in the order below
 *   npm test -- --shard 2/3     the second of three parts, as CI runs them side by side
 *   npm test -- --list          the files, one a line, with the part each falls in
 *
 * The parts are balanced by the seconds each test took on CI's runner (the
 * numbers below; a new test is counted as a minute until it has its own).
 * Each test goes to the part with the fewest seconds so far, longest test
 * first, and a part runs its tests in the suite's order. At the end the
 * runner prints how long each test took, to bring the numbers up to date
 * when they drift. A test new to the suite goes in this list, not in
 * package.json.
 */
import { spawnSync } from 'node:child_process'

// [file, seconds on CI's runner (main, Dec 6)]
const SUITE = [
  ['protocol', 2],
  ['terminal', 1],
  ['generic-board', 5],
  ['brand', 1],
  ['learn-pack', 1],
  ['learn-checks', 1],
  ['i18n', 3],
  ['smoke', 40],
  ['device', 33],
  ['project', 47],
  ['newer-save', 287],
  ['text-mode', 43],
  ['lazy-parts', 83],
  ['palette', 3],
  ['palette-size', 17],
  ['libraries', 78],
  ['files', 28],
  ['panels', 31],
  ['companions', 11],
  ['a11y', 30],
  ['pseudo', 71],
  ['subpath', 14],
  ['hosting', 2],
  ['new-build', 2],
  ['update-notice', 25],
  ['room-update', 25],
  ['privacy', 25],
  ['classroom', 30],
  ['paid-missions', 100],
  ['legal', 18],
  ['examples', 23],
  ['learn-ui', 33],
  ['learn-drawer', 24],
  ['help', 10],
  ['learn-journey', 100],
  ['learn-guided', 100],
  ['learn-demo', 238],
  ['round-trip', 10],
  ['start-imports', 2],
  ['generic-ui', 4],
  ['my-blocks', 2],
  ['value-prompt', 20],
  ['sim', 16],
  ['codeair-floor', 4],
  ['free-missions', 1],
  ['coming-soon', 57],
  ['sim-ui', 395],
  ['sim-browser', 25],
  ['data-panel', 15],
]
const NEW_TEST_SECONDS = 60

/** The suite split into `n` parts of about the same seconds, each in the suite's order. */
export function parts(n, suite = SUITE) {
  const load = Array(n).fill(0)
  const partOf = new Map()
  for (const [file, seconds] of [...suite].sort((a, b) => b[1] - a[1])) {
    const i = load.indexOf(Math.min(...load))
    load[i] += seconds ?? NEW_TEST_SECONDS
    partOf.set(file, i)
  }
  return Array.from({ length: n }, (_, i) => ({ files: suite.filter(([f]) => partOf.get(f) === i).map(([f]) => f), seconds: load[i] }))
}

function main(args) {
  let k = 1
  let n = 1
  const at = args.indexOf('--shard')
  if (at >= 0) {
    const m = /^(\d+)\/(\d+)$/.exec(args[at + 1] ?? '')
    if (!m || +m[1] < 1 || +m[1] > +m[2]) {
      console.error('run.mjs: --shard takes a part and a count, like 2/3')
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
