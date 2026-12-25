/**
 * The whole suite, as `npm test` runs it: each test file in its own Node
 * process, one after another, stopping at the first that fails. Run
 * `npm run build` first.
 *
 *   npm test                    every test, in the order below
 *   npm test -- --shard 2/6     the second of six parts, as CI runs them side by side
 *   npm test -- --list          the files, one a line, with the part each falls in
 *   npm test -- --plan 6        each of six parts' planned minutes, and nothing run
 *
 * The parts are balanced by the seconds each test took on CI's runner (the
 * numbers below; a new test is counted as a minute until it has its own).
 * Each test goes to the part with the fewest seconds so far, longest test
 * first, and a part runs its tests in the suite's order. A part's log opens
 * with every part's planned minutes, and a plan over PART_BUDGET fails at
 * once: a part that runs past CI's 30-minute limit is cancelled with no
 * word of which test was slow. At the end the runner prints how long each
 * test took, and names any that took far longer than its number here, to
 * bring the numbers up to date when they drift.
 *
 * The suite is every tests/*.mjs file but those run elsewhere (ELSEWHERE): a
 * new test is in it by being there, with no line to add here, and comes after
 * the timed ones, by name, until it has its seconds below. A test that takes
 * more than a few minutes wants its line at once (the mission playthroughs
 * take a quarter of an hour each).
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

// [file, seconds on CI's runner], in the suite's order: the longest each took
// in three runs of Dec 11 (a test's time varies by a third from run to run).
const TIMED = [
  ['protocol', 2],
  ['terminal', 1],
  ['generic-board', 5],
  ['codebot-connect', 9],
  ['brand', 1],
  ['learn-pack', 1],
  ['learn-words', 1],
  ['learn-checks', 1],
  ['i18n', 1],
  ['smoke', 65],
  ['device', 42],
  ['project', 55],
  ['starter-language', 60],
  ['newer-save', 433],
  ['text-mode', 70],
  ['lazy-parts', 86],
  ['retired-starters', 60],
  ['newer-save', 441],
  ['text-mode', 49],
  ['lazy-parts', 87],
  ['palette', 5],
  ['palette-size', 18],
  ['libraries', 81],
  ['files', 30],
  ['files-board', 53],
  ['panels', 43],
  ['companions', 14],
  ['a11y', 38],
  ['pseudo', 85],
  ['subpath', 22],
  ['hosting', 1],
  ['new-build', 4],
  ['update-notice', 55],
  ['room-update', 44],
  ['privacy', 25],
  ['classroom', 38],
  ['paid-missions', 103],
  ['legal', 21],
  ['examples', 24],
  ['learn-board', 44],
  ['learn-ui', 36],
  ['learn-drawer', 26],
  ['help', 11],
  ['learn-journey', 186],
  ['learn-guided', 95],
  ['journey-flyout', 60],
  ['journey-field', 44],
  ['journey-compare', 95],
  ['journey-card', 73],
  ['journey-cheer', 21],
  ['journey-new-file', 14],
  ['journey-pressed', 30],
  ['journey-keep-clear', 30],
  ['journey-pixel', 20],
  ['journey-bubble-sim', 25],
  ['learn-demo', 277],
  ['round-trip', 9],
  ['start-imports', 8],
  ['generic-ui', 4],
  ['my-blocks', 5],
  ['value-prompt', 32],
  ['sim', 23],
  ['sim-colliders', 10],
  ['step-branch', 138],
  ['codeair-floor', 4],
  ['free-missions', 2],
  ['bench-programs', 6],
  ['coming-soon', 50],
  ['sim-ui', 627],
  ['step-blocks', 21],
  ['sim-step-draw', 52],
  ['sim-browser', 4],
  ['data-panel', 50],
  ['journey-met-focus', 16],
  ['journey-read', 14],
  ['journey-started', 23],
  ['journey-usb', 60],
  // The mission playthroughs, each three missions on two screens in blocks and Python.
  ['coding-with-robots', 870],
  // Estimates, until CI has timed them: every step done by touch and keyboard (Dec 16), the
  // seconds on a workstation by half again.
  ['coding-with-codex', 1200],
  ['coding-with-codex-later', 900],
  ['coding-with-codex-heartbeat', 600],
  ['fly-with-code', 870],
]
const NEW_TEST_SECONDS = 60
// The most a part may plan, in seconds: CI cancels a part at 30 minutes, the
// setup before the tests takes two, and a part's time varies by a fifth.
export const PART_BUDGET = 22 * 60
// A test that takes this many times its number (and a minute more) is named at the end.
const DRIFT = 1.5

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

/** Each part's planned minutes, one a line, and whether every part is within PART_BUDGET. */
function plan(all) {
  const n = all.length
  const minutes = (s) => (s / 60).toFixed(1)
  for (const [i, p] of all.entries()) {
    const over = p.seconds > PART_BUDGET ? `  over the ${minutes(PART_BUDGET)}-minute budget` : ''
    console.log(`  part ${i + 1} of ${n}: ${p.files.length} tests, ${minutes(p.seconds)} minutes planned${over}`)
  }
  return all.every((p) => p.seconds <= PART_BUDGET)
}

function main(args) {
  let k = 1
  let n = 1
  const at = args.indexOf('--shard')
  if (at >= 0) {
    const m = /^(\d+)\/(\d+)$/.exec(args[at + 1] ?? '')
    if (!m || +m[1] < 1 || +m[1] > +m[2]) {
      console.error('run.mjs: --shard takes a part and a count, like 2/6')
      process.exit(2)
    }
    ;[k, n] = [+m[1], +m[2]]
  }
  const planAt = args.indexOf('--plan')
  if (planAt >= 0) {
    const count = Number(args[planAt + 1])
    if (!Number.isInteger(count) || count < 1) {
      console.error('run.mjs: --plan takes a count of parts, like 6')
      process.exit(2)
    }
    process.exit(plan(parts(count)) ? 0 : 1)
  }
  const all = parts(n)
  if (args.includes('--list')) {
    all.forEach((p, i) => p.files.forEach((f) => console.log(`${i + 1}/${n}\ttests/${f}.mjs`)))
    return
  }
  if (n > 1) {
    console.log(`The suite in ${n} parts, by each test's seconds on CI (tests/run.mjs TIMED):`)
    if (!plan(all)) {
      console.error(`\nrun.mjs: a part plans more than ${PART_BUDGET / 60} minutes, and would near CI's 30-minute limit. Run the suite in more parts (ci.yml and deploy.yml), and check \`npm test -- --plan <parts>\`.`)
      process.exit(1)
    }
    console.log(`\nPart ${k} of ${n}: ${all[k - 1].files.length} tests\n`)
  }
  const { files } = all[k - 1]
  const planned = new Map(SUITE.map(([f, s]) => [f, s ?? NEW_TEST_SECONDS]))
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
  // On CI, a test far slower than its number: the parts are planned on that number.
  const slow = took.filter(([f, s]) => s > planned.get(f) * DRIFT + 60)
  for (const [f, s] of slow) {
    const where = TIMED.some(([t]) => t === f) ? 'its number in tests/run.mjs TIMED' : 'no line in tests/run.mjs TIMED yet'
    const line = `tests/${f}.mjs took ${Math.round(s)} seconds, planned at ${planned.get(f)} (${where}): give it its time, so the parts stay balanced`
    console.log(process.env.GITHUB_ACTIONS ? `::warning title=Test time::${line}` : `\n${line}`)
  }
  if (failed) {
    console.error(`\n${failed}`)
    process.exit(1)
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv.slice(2))
