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
 * when they drift.
 *
 * The suite is every tests/*.mjs file but those run elsewhere (ELSEWHERE): a
 * new test is in it by being there, with no line to add here, and comes after
 * the timed ones, by name, until it has its seconds below.
 */
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

// Test files not in the suite, each run on its own elsewhere.
const ELSEWHERE = new Set([
  'run', // this runner
  'built-site', // the deployed site (deploy.yml)
  'perf', // timings, by hand
  'sim-engines', // other browser engines (ci.yml, without-jspi)
  'learn-packs-ui', // on WebKit (ci.yml, without-jspi)
  'learn-bubble', // its own job (ci.yml, tutorial-bubble)
])

// [file, seconds on CI's runner (the parts' own timings, Dec 6)], in the suite's order
const TIMED = [
  ['protocol', 2],
  ['terminal', 1],
  ['generic-board', 5],
  ['codebot-connect', 5],
  ['brand', 1],
  ['learn-pack', 1],
  ['learn-checks', 1],
  ['i18n', 1],
  ['smoke', 45],
  ['device', 47],
  ['project', 29],
  ['newer-save', 441],
  ['text-mode', 49],
  ['lazy-parts', 87],
  ['palette', 5],
  ['palette-size', 17],
  ['libraries', 77],
  ['files', 30],
  ['files-board', 60],
  ['panels', 36],
  ['companions', 14],
  ['a11y', 41],
  ['pseudo', 71],
  ['subpath', 16],
  ['hosting', 1],
  ['new-build', 3],
  ['update-notice', 44],
  ['room-update', 28],
  ['privacy', 20],
  ['classroom', 36],
  ['paid-missions', 95],
  ['legal', 24],
  ['examples', 24],
  ['learn-board', 60],
  ['learn-ui', 35],
  ['learn-drawer', 25],
  ['help', 11],
  ['learn-journey', 187],
  ['learn-guided', 63],
  ['journey-field', 40],
  ['journey-compare', 60],
  ['journey-card', 60],
  ['journey-cheer', 30],
  ['journey-new-file', 30],
  ['journey-keep-clear', 30],
  ['learn-demo', 243],
  ['round-trip', 7],
  ['start-imports', 8],
  ['generic-ui', 4],
  ['my-blocks', 4],
  ['value-prompt', 32],
  ['sim', 17],
  ['step-branch', 40],
  ['codeair-floor', 4],
  ['free-missions', 1],
  ['bench-programs', 7],
  ['coming-soon', 50],
  ['coding-with-codex', 300],
  ['sim-ui', 492],
  ['step-blocks', 60],
  ['sim-step-draw', 60],
  ['sim-browser', 4],
  ['data-panel', 33],
]
const NEW_TEST_SECONDS = 60

/** The suite: the timed tests, then any other test file, by name. */
export function suite(files = readdirSync(dirname(fileURLToPath(import.meta.url)))) {
  const names = files.filter((f) => f.endsWith('.mjs')).map((f) => f.slice(0, -4)).filter((f) => !ELSEWHERE.has(f))
  const timed = TIMED.filter(([f]) => names.includes(f))
  const known = new Set(TIMED.map(([f]) => f))
  return [...timed, ...names.filter((f) => !known.has(f)).sort().map((f) => [f])]
}
const SUITE = suite()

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
