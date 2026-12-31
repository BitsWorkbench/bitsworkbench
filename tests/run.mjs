/**
 * The whole suite, as `npm test` runs it: each test file in its own Node
 * process, one after another, stopping at the first that fails. Run
 * `npm run build` first.
 *
 *   npm test                    every test, in the order below
 *   npm test -- --shard 2/11    the second of eleven parts, as CI runs them side by side
 *   npm test -- --again         the first test that fails is run once more: if it passes then, the rest go
 *                               on, and the run's summary names what failed first and its error
 *   npm test -- --list          the files, one a line, with the part each falls in
 *   npm test -- --plan 11       each of eleven parts' planned minutes, and nothing run
 *   npm test -- --times         new seconds for the list below, from CI logs on stdin:
 *                               for r in <run ids>; do gh run view $r --log; done | npm test -- --times
 *
 * The parts are balanced by the seconds each test took on CI's runner (the
 * numbers below; a new test is counted as a minute until it has its own).
 * Each test goes to the part with the fewest seconds so far, longest test
 * first, and a part runs its tests in the suite's order. A part's log opens
 * with every part's planned minutes, and a plan over PART_BUDGET fails at
 * once: a part that runs past CI's 30-minute limit is cancelled with no
 * word of which test was slow. At the end the runner prints how long each
 * test took, and names any that took far longer than its number here;
 * --times takes the longest of those in the runs it is given.
 *
 * The suite is every tests/*.mjs file but those run elsewhere (ELSEWHERE): a
 * new test is in it by being there, with no line to add here, and comes after
 * the timed ones, by name, until it has its seconds below. A test that takes
 * more than a few minutes wants its line at once (the mission playthroughs
 * take a quarter of an hour each).
 */
import { spawn } from 'node:child_process'
import { appendFileSync, closeSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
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

// [file, seconds on CI's runner (--times)], in the suite's order: the longest each took
// (a test's time varies by a third from run to run).
const TIMED = [
  ['protocol', 2],
  ['terminal', 1],
  ['generic-board', 5],
  ['quiet-upload', 57],
  ['codebot-connect', 9],
  ['brand', 1],
  ['learn-pack', 1],
  ['learn-words', 1],
  ['learn-checks', 1],
  ['i18n', 1],
  ['smoke', 65],
  ['device', 48],
  ['project', 266],
  ['starter-language', 228],
  ['retired-starters', 517],
  ['take-off', 1],
  ['take-off-notice', 136],
  ['newer-save', 444],
  ['text-mode', 70],
  ['lazy-parts', 88],
  ['palette', 5],
  ['palette-size', 20],
  ['libraries', 83],
  ['files', 37],
  ['slow-text', 1],
  ['share-link', 1],
  ['share', 364],
  ['share-dense', 306],
  ['files-board', 53],
  ['panels', 49],
  ['companions', 68],
  ['sim-start', 350],
  ['a11y', 43],
  ['pseudo', 86],
  ['subpath', 22],
  ['hosting', 1],
  ['new-build', 4],
  ['update-notice', 55],
  ['room-update', 45],
  ['privacy', 25],
  ['classroom', 148],
  ['paid-missions', 103],
  ['legal', 25],
  ['examples', 28],
  ['learn-board', 45],
  ['learn-ui', 36],
  ['learn-drawer', 27],
  ['help', 12],
  ['learn-journey', 189],
  ['learn-guided', 97],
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
  ['learn-demo', 279],
  ['round-trip', 9],
  ['start-imports', 8],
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
  ['step-branch', 138],
  ['codeair-floor', 4],
  ['free-missions', 2],
  ['bench-programs', 6],
  ['coming-soon', 51],
  ['sim-ui', 627],
  ['step-blocks', 21],
  ['sim-step-draw', 52],
  ['sim-browser', 4],
  ['data-panel', 50],
  ['updater-image', 1],
  ['updater-run', 1],
  ['updater', 112],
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

/** What went wrong, from a test's output: each check that failed, with the reason under it, then the crash, the test's own list of failures, or its last lines. */
function errorsIn(out) {
  const lines = out.replace(/\x1b\[[\d;]*m/g, '').split('\n').map((l) => l.trimEnd().slice(0, 1000)).filter(Boolean)
  const isFail = (l) => /^\s*FAIL\s/.test(l)
  const isList = (l) => /^FAILURES/.test(l)
  // (Node begins a crash with where it happened. The tests print what passes each in its own way.)
  const isCrash = (l) => /^(node:|file:\/\/|\/).*:\d+$/.test(l)
  const kept = []
  lines.forEach((l, i) => {
    if (!isFail(l)) return
    const after = lines.slice(i + 1, i + 13)
    const end = after.findIndex((x) => /^\s*ok\s/.test(x) || isFail(x) || isList(x) || isCrash(x))
    kept.push(l, ...(end < 0 ? after : after.slice(0, end)))
  })
  const from = lines.findLastIndex((l) => isCrash(l) || isList(l))
  const tail = from < 0 ? (kept.length ? [] : lines.slice(-40)) : lines.slice(from)
  // (Not twice what is above already.)
  const fresh = tail.filter((l) => !(l.startsWith(' - ') && kept.some((k) => k.includes(l.slice(3)))))
  const more = fresh.length === 1 && isList(fresh[0]) ? [] : fresh
  const cut = (all, n) => (all.length > n ? [...all.slice(0, n - 10), `... ${all.length - n} lines more, in the log ...`, ...all.slice(-10)] : all)
  return [...cut(kept, 100), ...cut(more, 60)]
}

/** Runs a test file, its output shown as it comes. { why: how it failed, or null; errors: what it said of it } */
async function runTest(f) {
  // (By way of a file: a test that ends at once after printing much would lose its last lines in a pipe.)
  const dir = mkdtempSync(join(tmpdir(), 'ocb-test-'))
  const path = join(dir, 'out')
  const to = openSync(path, 'a')
  const from = openSync(path, 'r')
  const chunks = []
  const show = () => {
    const chunk = Buffer.alloc(1 << 16)
    for (let n; (n = readSync(from, chunk)); ) {
      chunks.push(Buffer.from(chunk.subarray(0, n)))
      process.stdout.write(chunks.at(-1))
    }
  }
  const child = spawn(process.execPath, [`tests/${f}.mjs`], { stdio: ['inherit', to, to] })
  const showing = setInterval(show, 200)
  const [code, signal] = await new Promise((done) => child.on('exit', (...how) => done(how)))
  clearInterval(showing)
  show()
  closeSync(to)
  closeSync(from)
  rmSync(dir, { recursive: true })
  const out = Buffer.concat(chunks).toString()
  if (code === 0) return { why: null }
  return { why: signal ? `was stopped (${signal})` : `failed (exit ${code})`, errors: errorsIn(out) }
}

/** A test that failed and is run once more: a warning on the run at once, there even if the run is cut off before the second try ends. */
function sayFailed(f, { why, errors }) {
  console.log(`\ntests/${f}.mjs ${why}. Once more:\n`)
  if (!process.env.GITHUB_ACTIONS) return
  const escaped = errors.join('\n').replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
  console.log(`::warning title=tests/${f}.mjs ${why} and is run once more::${escaped}`)
}

/** One that passed then, with its first error: on the run's own page, where a green run still shows it. */
function sayPassed(f, { why, errors }) {
  const title = `tests/${f}.mjs passed on the second try`
  console.log(`\n${title}. The first ${why}:\n${errors.map((l) => `  ${l}`).join('\n')}\n`)
  if (!process.env.GITHUB_STEP_SUMMARY) return
  const indented = errors.map((l) => `    ${l}`).join('\n')
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${title}\n\nThe first ${why}:\n\n${indented}\n\n`)
}

async function main(args) {
  // (Read whole, then decoded: readFileSync(0, 'utf8') crashes Node 24.23 on a long, slow pipe.)
  if (args.includes('--times')) return takeTimes(readFileSync(0).toString())
  let k = 1
  let n = 1
  const at = args.indexOf('--shard')
  if (at >= 0) {
    const m = /^(\d+)\/(\d+)$/.exec(args[at + 1] ?? '')
    if (!m || +m[1] < 1 || +m[1] > +m[2]) {
      console.error('run.mjs: --shard takes a part and a count, like 2/11')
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
  const timed = async (f) => {
    const start = Date.now()
    const r = await runTest(f)
    took.push([f, (Date.now() - start) / 1000])
    return r
  }
  let again = args.includes('--again') // one second try, for the whole part
  let failed = null
  for (const f of files) {
    const first = await timed(f)
    if (!first.why) continue
    let last = first
    if (again) {
      again = false
      sayFailed(f, first)
      last = await timed(f)
      if (!last.why) {
        sayPassed(f, first)
        continue
      }
    }
    failed = `tests/${f}.mjs ${last.why}${last === first ? '' : ', twice'}`
    break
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
    process.exitCode = 1
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main(process.argv.slice(2))
