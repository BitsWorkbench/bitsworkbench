/**
 * The whole suite, as `npm test` runs it: each test file in its own Node
 * process, one after another, stopping at the first that fails. Run
 * `npm run build` first.
 *
 *   npm test                    every test, in the order below
 *   npm test -- --shard 2/5     the second of five parts, as CI runs them side by side
 *   npm test -- --again         the first test that fails is run once more: if it passes then, the rest go
 *                               on, and the run's summary names what failed first and its error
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
import { spawn } from 'node:child_process'
import { appendFileSync, closeSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
  ['sim-start', 669],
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
      console.error('run.mjs: --shard takes a part and a count, like 2/5')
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
  if (failed) {
    console.error(`\n${failed}`)
    process.exitCode = 1
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main(process.argv.slice(2))
