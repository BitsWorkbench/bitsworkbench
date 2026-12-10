// The bench check programs in tools/bench (a first session with real devices),
// with no browser: does each one run to its end in the simulator? A program
// waits for its board's continue button (BTN-0 on CodeBot and CodeAIR, A on
// CodeX) at each step, so the test presses it every few seconds, and every
// button for the buttons checks. CodeAIR's programs run only with its flight
// library (SIM_FLIGHT=1).
//   node tests/bench-programs.mjs            every program
//   node tests/bench-programs.mjs --results  also print each RESULT line
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { runHeadless, haveFlight } from '../src/sim/headless.js'

const DIR = new URL('../tools/bench/', import.meta.url).pathname
const CONTINUE = { codebot: 0, codex: 4, codeair: 0 }
const BUTTONS = { codebot: 2, codex: 6, codeair: 2 }
const show = process.argv.includes('--results')
const problems = []
for (const board of Object.keys(CONTINUE)) {
  if (board === 'codeair' && !haveFlight()) {
    console.log('codeair: skipped, no CodeAIR flight library (SIM_FLIGHT=1 npm run sim:flight)')
    continue
  }
  for (const file of readdirSync(DIR + board).filter((f) => f.endsWith('.py')).sort()) {
    const source = readFileSync(DIR + board + '/' + file, 'utf8')
    const inputs = []
    for (let t = 2; t < 120; t += 4) {
      inputs.push({ t, fn: (w, d) => d.press(CONTINUE[board], true) })
      inputs.push({ t: t + 0.2, fn: (w, d) => d.press(CONTINUE[board], false) })
    }
    if (/buttons/.test(file)) for (let b = 0; b < BUTTONS[board]; b++) {
      inputs.push({ t: 3 + b, fn: (w, d) => d.press(b, true) })
      inputs.push({ t: 3.2 + b, fn: (w, d) => d.press(b, false) })
    }
    const r = await runHeadless({ kind: board, source, seconds: 150, inputs })
    const out = r.output || ''
    const name = `${board}/${file}`
    if (r.error) problems.push(`${name}: ${r.error.name}: ${r.error.message} (line ${r.error.line})`)
    else if (!/^DONE /m.test(out)) problems.push(`${name}: did not reach its DONE line`)
    console.log(`${name}: ${r.error ? 'error' : 'ran to the end'} (${r.simSeconds.toFixed(1)} s simulated)`)
    if (show) for (const l of out.split(/\r?\n/).filter((l) => /^RESULT /.test(l))) console.log('  ' + l)
  }
}
assert.deepEqual(problems, [], problems.join('\n'))
console.log('bench programs: ok')
