// Two CodeBot bench checks against what real CodeBots did (Kathy's session, Dec 15
// 2026), in the simulator, with no browser.
//
// cb5 (wheels on a stand) said TOO FAST TO COUNT at 75% and 100%: its loop
// read each wheel through enc.is_slot, which switches the emitter light on and
// off around every reading, and each switch is a write to the lights' shift
// register: four writes a check held the real board to 150 checks a second.
// The simulator charges nothing for a write, so here each one costs about
// 2 ms (that loop then makes about 120 checks a second here, and is TOO FAST
// TO COUNT at 75% and 100%, as on the board): counting must keep up anyway.
//
// cb2 (buttons) counted 6 and 5 presses for 3 on one CodeBot: buttons.was_pressed
// counts every time a switch makes contact, so a switch that bounces counts more
// than once. Here every press bounces: it must still count 3 of each.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runHeadless } from '../src/sim/headless.js'

const DIR = new URL('../tools/bench/codebot/', import.meta.url).pathname
const results = (out) => (out || '').split(/\r?\n/).filter((l) => /^RESULT /.test(l))
let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${name}${ok || !detail ? '' : `: ${detail}`}`)
  if (!ok) failures++
}

/** BTN-0 down and up every few seconds, from `t0` on: the program's continue button. */
const continues = (t0 = 2) => {
  const inputs = []
  for (let t = t0; t < 120; t += 4) {
    inputs.push({ t, fn: (w, d) => d.press(0, true) })
    inputs.push({ t: t + 0.2, fn: (w, d) => d.press(0, false) })
  }
  return inputs
}

console.log('cb5: wheel speed at 100%, with the real cost of a write to the lights')
{
  // Before the program: every write to the lights' shift register takes as
  // long as it does on a CodeBot.
  const slowLights = [
    'import botcore, time',
    '_write = botcore.leds.driver.write',
    'def _slow_write(v):',
    '    time.sleep(0.002)',
    '    _write(v)',
    'botcore.leds.driver.write = _slow_write',
    '',
  ].join('\n')
  const source = slowLights + readFileSync(DIR + 'cb5_wheels_on_stand.py', 'utf8')
  const r = await runHeadless({ kind: 'codebot', source, seconds: 150, inputs: continues() })
  const lines = results(r.output)
  check('it runs to its end', !r.error && /^DONE cb5/m.test(r.output || ''), r.error ? `${r.error.name}: ${r.error.message}` : '')
  const at = (power) => lines.find((l) => l.startsWith(`RESULT cb5 wheels at ${power}%:`)) || ''
  for (const power of [75, 100]) {
    check(`at ${power}% it counts every slot`, at(power) && !/TOO FAST/.test(at(power)), at(power))
  }
  const speed = (power) => Number(/left ([\d.]+) turns/.exec(at(power))?.[1])
  check('and 100% reads faster than 75%', speed(100) > speed(75), `${speed(75)} then ${speed(100)}`)
}

console.log('cb2: three presses of each button, each one bouncing')
{
  // A press that makes and breaks contact three times over 6 ms, then the
  // same as it is let go, 0.3 s later.
  const bouncy = (b, t) => {
    const out = []
    for (const [dt, down] of [[0, true], [0.002, false], [0.004, true], [0.006, false], [0.008, true],
      [0.3, false], [0.302, true], [0.304, false], [0.306, true], [0.308, false]]) {
      out.push({ t: t + dt, fn: (w, d) => d.press(b, down) })
    }
    return out
  }
  const inputs = []
  for (const [b, t] of [[0, 2], [0, 3], [0, 4], [1, 6], [1, 7], [1, 8]]) inputs.push(...bouncy(b, t))
  const source = readFileSync(DIR + 'cb2_buttons.py', 'utf8')
  const r = await runHeadless({ kind: 'codebot', source, seconds: 30, inputs })
  const lines = results(r.output)
  check('it runs to its end', !r.error && /^DONE cb2/m.test(r.output || ''), r.error ? `${r.error.name}: ${r.error.message}` : '')
  const counted = lines.find((l) => l.startsWith('RESULT cb2 buttons:')) || ''
  check('each button counts 3 presses', /BTN-0 3 presses, BTN-1 3 presses/.test(counted), counted)
}

assert.equal(failures, 0, `${failures} failed`)
console.log('bench-codebot: ok')
process.exit(0)
