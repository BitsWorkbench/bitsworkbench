/**
 * Whether a CodeAIR program would spin its propellers with no warning beep
 * first (src/convert/take-off-walk.js), judged by what the program does. Each
 * program here is also run in the simulator, button 0 and then button 1
 * pressed: one judged safe never turns the propellers before a beep. Offline;
 * the flights need the flight library (SIM_FLIGHT=1 npm run sim:flight).
 */
import fs from 'node:fs'
import { takesOffUnwarned } from '../src/convert/take-off-walk.js'
import { runHeadless, haveFlight } from '../src/sim/headless.js'

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}
const HEAD = 'from codeair import *\nfrom flight import *\nimport time\n\n'
const BEEP = 'speaker.beep(660, 100)\n'
const UP = 'fly.take_off(0.4)\n'

/** [what, the program, whether it is unwarned, its own files] */
const CASES = [
  ['takes off at once', UP, true],
  ['beeps, then takes off', BEEP + UP, false],
  ['takes off, then beeps', UP + BEEP, true],
  ['the beep is a comment', `# speaker.beep(660, 100)\n${UP}`, true],
  ['the take off is a comment', '# fly.take_off(0.4)\n', false],
  ['the take off is text', "print('fly.take_off(0.4)')\n", false],
  ['waits for button 0, no beep', `while not buttons.is_pressed(BTN_0):\n    time.sleep(0.05)\n${UP}`, true],
  ['counts down with a for loop', `for n in range(3, 0, -1):\n    ${BEEP}${UP}`, false],
  ['counts down with a while loop', `n = 3\nwhile n > 0:\n    ${BEEP}    n = n - 1\n${UP}`, false],
  ['a loop that never runs', `for n in range(0):\n    ${BEEP}${UP}`, true],
  ['a while loop that never runs', `n = 0\nwhile n > 0:\n    ${BEEP}    n -= 1\n${UP}`, true],
  ['beeps only if a button is down', `if buttons.is_pressed(BTN_1):\n    ${BEEP}${UP}`, true],
  ['beeps in both branches', `if buttons.is_pressed(BTN_1):\n    ${BEEP}else:\n    ${BEEP}${UP}`, false],
  ['takes off in the branch with no beep', `if buttons.is_pressed(BTN_1):\n    ${BEEP}else:\n    ${UP}`, true],
  ['stops in the branch with no beep', `while True:\n    if buttons.is_pressed(BTN_0):\n        ${BEEP}        break\n    time.sleep(0.05)\n${UP}`, false],
  ['a function that beeps', `def warn():\n    ${BEEP}\nwarn()\n${UP}`, false],
  ['a function that beeps, never called', `def warn():\n    ${BEEP}\n${UP}`, true],
  ['a function that takes off, called before the beep', `def go():\n    ${UP}\ngo()\n${BEEP}`, true],
  ['a function that takes off, called after the beep', `def go():\n    ${UP}\n${BEEP}go()\n`, false],
  ['a function that takes off, never called', `def go():\n    ${UP}`, false],
  ['a countdown given its number', `def countdown(n):\n    for i in range(n):\n        ${BEEP}\ncountdown(3)\n${UP}`, false],
  ['a function that calls itself', `def down(n):\n    ${BEEP}    if n > 0:\n        down(n - 1)\n\ndown(2)\n${UP}`, false],
  ['flying enabled, then a move', 'fly.enable_flying(True)\ntime.sleep(1)\nfly.start_up(0.2)\ntime.sleep(1)\n', true],
  ['flying enabled, a beep, then a move', `fly.enable_flying(True)\ntime.sleep(1)\n${BEEP}fly.start_up(0.2)\ntime.sleep(1)\n`, false],
  ['flying enabled and no move', 'fly.enable_flying(True)\ntime.sleep(1)\nfly.enable_flying(False)\n', false],
  ['a move that is refused on the ground', 'fly.forward(0.5)\n', false],
  ['enabled late in a loop, moved at its top', 'on = False\nwhile True:\n    if on:\n        fly.start_up(0.2)\n    fly.enable_flying(True)\n    on = True\n    time.sleep(1)\n', true],
  ['with fly', 'with fly:\n    time.sleep(1)\n', true],
  ['a beep, with fly', `${BEEP}with fly:\n    time.sleep(1)\n`, false],
  ['with recorder', `with recorder as rec:\n    ${UP}`, true],
  ['the motor test', 'motor_test(True)\n', true],
  ['the motor test, off', 'motor_test(False)\n', false],
  ['the motors by their setting', "set_param('motorPowerSet.enable', 1)\n", true],
  ['fly by another name', 'from flight import fly as f\nf.take_off(0.4)\n', true],
  ['take off by another name', 'up = fly.take_off\nup(0.4)\n', true],
  ['the whole library by its name', 'import flight\nflight.fly.take_off(0.4)\n', true],
  ['a class that beeps', `class Bot:\n    def __init__(self):\n        ${BEEP}\nbot = Bot()\n${UP}`, false],
  ['a method that takes off', `class Bot:\n    def go(self):\n        ${UP}\nbot = Bot()\nbot.go()\n`, true],
  ['handed over: a lambda', `go = lambda: fly.take_off(0.4)\ngo()\n`, true],
  ['fails before the beep, and goes on', `try:\n    1 / 0\n    ${BEEP}except ZeroDivisionError:\n    pass\n${UP}`, true],
  ['takes off even if stopped before the beep', `try:\n    time.sleep(1)\n    ${BEEP}finally:\n    ${UP}`, true],
  ['lands however it ends', `try:\n    ${BEEP}    ${UP}finally:\n    fly.land()\n`, false],
  ['another program, no flying', BEEP, false],
  ['its own file beeps', `from safety import warn\nwarn()\n${UP}`, false, { safety: `from codeair import *\ndef warn():\n    ${BEEP}` }],
  ['its own file, by its name', `import safety\nsafety.warn()\n${UP}`, false, { safety: `from codeair import *\ndef warn():\n    ${BEEP}` }],
  ['its own file has a beep it does not call', `from safety import warn\n${UP}`, true, { safety: `from codeair import *\ndef warn():\n    ${BEEP}` }],
  ['its own file takes off as it is imported', `import launch\n${BEEP}`, true, { launch: HEAD + UP }],
  ['its own file, run on its own only', `import launch\n${BEEP}`, false, { launch: `${HEAD}if __name__ == '__main__':\n    ${UP}` }],
]
const list = CASES.map(([what, body, unwarned, files = {}]) => ({ what, source: HEAD + body, unwarned, files: Object.entries(files).map(([name, text]) => ({ name: `${name}.py`, text })) }))

// Every starter there was before today's, none of which beeps.
for (const old of JSON.parse(fs.readFileSync(new URL('./fixtures/retired-codeair-starters.json', import.meta.url), 'utf8'))) list.push({ what: `the starter of ${old.from} (${old.lang})`, source: old.python, unwarned: true, files: [] })

// Every flying example there was, and today's, as students saved them: "First hop" and "Fly a square" beep from Dec 22 on.
const beepsSince = (x) => x.example === 'button' || x.from >= '2026-12-22'
for (const x of JSON.parse(fs.readFileSync(new URL('./fixtures/codeair-flying-examples.json', import.meta.url), 'utf8'))) list.push({ what: `the example "${x.example}" of ${x.from} (${x.lang})`, source: x.python, unwarned: !beepsSince(x), files: [] })

// The flight missions: they beep in the student's own safety.py, once it is there.
const fly = JSON.parse(fs.readFileSync(new URL('../public/learn/packs/FLY.json', import.meta.url), 'utf8'))
const codes = fly.missions.flatMap((m, i) => (m.flow || []).flatMap((s, j) => (s.code ? [{ what: `mission ${i}, step ${j}`, code: s.code }] : [])))
const module = (doc) => codes.find((c) => c.code.startsWith(doc))?.code
const own = Object.entries({ safety: module('"""Safety Module') }).filter(([, text]) => text).map(([name, text]) => ({ name: `${name}.py`, text }))
check(own.length === 1, 'the missions have their safety.py')
for (const { what, code } of codes) {
  const imports = own.filter((f) => new RegExp(`^from ${f.name.slice(0, -3)} import`, 'm').test(code))
  if (/take_off|enable_flying|motor_test|motorPowerSet/.test(code)) list.push({ what: `the flight pack's ${what}`, source: code, files: imports, mission: true })
}

/** Its own files put beside it first, as Run does. */
const onDrive = (files) => files.map((f) => `with open(${JSON.stringify(f.name)}, 'w') as _f:\n    _f.write(${JSON.stringify(f.text)})\n`).join('')
let flown = 0
for (const p of list) {
  const verdict = takesOffUnwarned(p.source, p.files)
  if (p.mission) console.log(`  --    ${p.what}: ${verdict ? 'unwarned' : 'beeps first'}`)
  else check(verdict === p.unwarned, `${p.what}: ${verdict ? 'unwarned' : 'beeps first, or never flies'}`)
  check(takesOffUnwarned(p.source.replace(/\n/g, '\r\n'), p.files) === verdict, `${p.what}: the same with Windows line endings`)
  if (!haveFlight()) continue
  const press = (t, num, down) => ({ t, fn: (w, d) => d.press(num, down) })
  const inputs = [[1, 0], [2.5, 1], [6, 0], [7, 1]].flatMap(([t, n]) => [press(t, n, true), press(t + 0.3, n, false)])
  const r = await runHeadless({ kind: 'codeair', source: onDrive(p.files) + p.source, seconds: p.mission ? 14 : 9, traceEveryMs: 10, inputs })
  const spins = r.trace.find((s) => s.motors === true)?.t
  const beeps = r.trace.find((s) => s.tone)?.t
  const unwarned = spins !== undefined && !(beeps < spins)
  if (spins !== undefined) flown++
  if (!verdict) check(!unwarned, `${p.what}: in the simulator too (beep ${beeps?.toFixed(1) ?? 'never'}, propellers ${spins?.toFixed(1) ?? 'never'})`)
  else console.log(`  --    ${p.what}: in the simulator, beep ${beeps?.toFixed(1) ?? 'never'}, propellers ${spins?.toFixed(1) ?? 'never'}${r.error ? ` (${String(r.error.message ?? r.error).split('\n').at(-1).slice(0, 80)})` : ''}`)
}
if (haveFlight()) check(flown > 20, `${flown} of them flew in the simulator`)
else console.log('  skip  the flights (no CodeAIR flight library: SIM_FLIGHT=1 npm run sim:flight)')

// It never throws and never hangs, whatever it is given.
check(takesOffUnwarned('def f(:\n  fly.take_off(') === null, 'a program that does not parse is not judged here')
const deep = Array.from({ length: 60 }, (_, i) => `def f${i}():\n    f${i + 1}()\n    f${i + 1}()\n`).join('') + `def f60():\n    ${BEEP}\nf0()\n${UP}`
const t0 = Date.now()
check(takesOffUnwarned(HEAD + deep) === false && Date.now() - t0 < 1000, 'functions that call each other sixty deep are walked once each')

if (problems.length) {
  console.log('\nFAILURES:')
  for (const p of problems) console.log(` - ${p}`)
  process.exit(1)
}
console.log('\nAll good.')
