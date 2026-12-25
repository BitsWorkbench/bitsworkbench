/**
 * Whether a CodeAIR program would spin its propellers with no warning beep
 * first (src/convert/take-off-walk.js), judged by what the program does. Each
 * program here is also run in the simulator, button 0 and then button 1
 * pressed: one judged safe never turns the propellers before a beep. Offline;
 * the flights need the flight library (SIM_FLIGHT=1 npm run sim:flight).
 */
import fs from 'node:fs'
import { takesOffUnwarned } from '../src/convert/take-off-walk.js'
import { flies } from '../src/convert/take-off.js'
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
  // A value something out of sight changes is not known.
  ['a flag a function sets', `ready = False\ndef wait_for_button():\n    global ready\n    while not buttons.is_pressed(BTN_0):\n        time.sleep(0.05)\n    ready = True\nwait_for_button()\nif ready:\n    ${UP}`, true],
  ['a flag a function sets, in the main loop', `armed = False\ndef check():\n    global armed\n    if buttons.is_pressed(BTN_0):\n        armed = True\nwhile True:\n    check()\n    if armed:\n        ${UP}        break\n    time.sleep(0.05)\n`, true],
  ['a flag an inner function sets', `def main():\n    ready = False\n    def press():\n        nonlocal ready\n        ready = True\n    press()\n    if ready:\n        ${UP}main()\n`, true],
  ['a choice made by the buttons', `choice = 0\ndef pick():\n    global choice\n    while choice == 0:\n        if buttons.is_pressed(BTN_0):\n            choice = 1\n        if buttons.is_pressed(BTN_1):\n            choice = 2\npick()\nif choice == 1:\n    ${UP}elif choice == 2:\n    ${BEEP}    ${UP}`, true],
  ['a beep only if a flag is still down', `armed = False\ndef arm():\n    global armed\n    armed = True\narm()\nif not armed:\n    ${BEEP}${UP}`, true],
  ['a flag of a class with the same name', `ready = 0\nclass Bot:\n    ready = 1\nif ready:\n    ${BEEP}${UP}`, true],
  ['a flag set before a failure', `n = 1\ntry:\n    n = 0\n    1 / 0\nexcept ZeroDivisionError:\n    pass\nif n:\n    ${BEEP}${UP}`, true],
  // Several statements on a line.
  ['a break with a semicolon', `while True:\n    if buttons.is_pressed(BTN_0):\n        break;\n    time.sleep(0.05)\n${UP}`, true],
  ['a break after a semicolon', `while True:\n    if buttons.is_pressed(BTN_0): print('go'); break\n    time.sleep(0.05)\n${UP}`, true],
  ['a return after a semicolon', `def warn():\n    print('x'); return\n    ${BEEP}warn()\n${UP}`, true],
  ['numbers set on one line', `n = 0\nn = 3; m = 1\nif n > 0:\n    ${UP}`, true],
  // A function kept or passed along runs when something calls it, not at the end.
  ['functions in a list', `def hop():\n    ${UP}steps = [hop]\nfor step in steps:\n    step()\n${BEEP}`, true],
  ['functions in a dictionary', `def hop():\n    ${UP}moves = {'hop': hop}\nmoves['hop']()\n${BEEP}`, true],
  ['a function passed to another', `def hop():\n    ${UP}def run(action):\n    action()\nrun(hop)\n${BEEP}`, true],
  ['a function passed to another, after a beep', `def hop():\n    ${UP}def run(action):\n    action()\n${BEEP}run(hop)\n`, false],
  ['a function kept, a beep, and then run', `def hop():\n    ${UP}steps = [hop]\n${BEEP}for step in steps:\n    step()\n`, false],
  ['a function added to a list', `def hop():\n    ${UP}steps = []\nsteps.append(hop)\nsteps[0]()\n${BEEP}`, true],
  ['functions in a comprehension', `def hop():\n    ${UP}[f() for f in [hop]]\n${BEEP}`, true],
  ['a lambda, then a beep', `go = lambda: fly.take_off(0.4)\ngo()\n${BEEP}`, true],
  ['a beep, then a lambda', `go = lambda: fly.take_off(0.4)\n${BEEP}go()\n`, false],
  ['a function kept by an object', `class Bot:\n    pass\ndef hop():\n    ${UP}bot = Bot()\nbot.act = hop\nbot.act()\n${BEEP}`, true],
  ['a flight call given as a parameter left out', `def go(up=fly.take_off):\n    up(0.4)\ngo()\n${BEEP}`, true],
  ['a name set to another function', `def warn():\n    ${BEEP}def quiet():\n    pass\nwarn = quiet\nwarn()\n${UP}`, true],
  ['a function written twice', `def warn():\n    pass\ndef go():\n    warn()\n    ${UP}go()\ndef warn():\n    ${BEEP}`, true],
  // The rest of the flight library, and other names for it.
  ['with fly by another name', 'drone = fly\nwith drone:\n    time.sleep(1)\n', true],
  ['with fly as a parameter', 'def trip(drone):\n    with drone:\n        time.sleep(1)\ntrip(fly)\n', true],
  ['the high level commander', 'fly_high.takeoff(0.4, 2.0)\ntime.sleep(3)\n', true],
  ['the high level commander, going somewhere', 'fly_high.go_to(0, 0, 0.4, 0, 2)\ntime.sleep(3)\n', true],
  ['the high level commander, landing from the floor', 'fly_high.land(0.3, 1)\ntime.sleep(3)\n', true],
  ['setpoints', 'for i in range(30):\n    cf_commander.send_hover_setpoint(0, 0, 0, 0.4)\n    time.sleep(0.1)\n', true],
  ['flying enabled, then a stop', 'fly.enable_flying(True)\ntime.sleep(1)\nfly.stop()\n', true],
  ['flying enabled, then held steady', 'fly.enable_flying(True)\ntime.sleep(1)\nfly.steady(1)\n', true],
  ['the motors by a setting kept in a name', "P = 'motorPowerSet.enable'\nset_param(P, 1)\n", true],
  ['the battery test, which turns the motors', "set_param('health.startBatTest', 1)\n", true],
  ['by its name as text', "getattr(fly, 'take_off')(0.4)\n", true],
  ['in a formatted string', 'print(f"up {fly.take_off(0.4)}")\n', true],
  // A beep that may never sound.
  ['beeps for each of a list that may be empty', `times = []\nfor t in times:\n    ${BEEP}${UP}`, true],
  ['a tune', `tune = [440, 550, 660]\nfor note in tune:\n    speaker.beep(note, 100)\n${UP}`, false],
  ['a beep in one arm of a choice', `def warn():\n    ${BEEP}x = warn() if buttons.is_pressed(BTN_1) else None\n${UP}`, true],
  ['a beep after an or', `def warn():\n    ${BEEP}buttons.is_pressed(BTN_0) or True or warn()\n${UP}`, true],
  ['a generator never gone round', `def warn():\n    ${BEEP}    yield 1\nw = warn()\n${UP}`, true],
  ['a beep left on', `speaker.beep(660, 0)\ntime.sleep(1)\nspeaker.off()\n${UP}`, false],
  ['a beep with no pulse', `speaker.beep(660, 100, duty_cycle=0)\n${UP}`, true],
  // Flying enabled by one function kept, and a move by another.
  ['a list of steps: enable, then move', `def arm():\n    fly.enable_flying(True)\n    time.sleep(1)\ndef rise():\n    fly.start_up(0.2)\n    time.sleep(1)\nfor step in [arm, rise]:\n    step()\n${BEEP}`, true],
  ['enabled by a function passed to another', `def arm():\n    fly.enable_flying(True)\ndef run(action):\n    action()\nrun(arm)\nfly.start_up(0.2)\ntime.sleep(1)\n`, true],
  ['enabled by a lambda in a list', `[lambda: fly.enable_flying(True)][0]()\nfly.start_up(0.2)\ntime.sleep(1)\n`, true],
  // What is used up, or worked out earlier, is not there to go round.
  ['a tune gone round once already', `tune = zip([440, 550], [100, 100])\nprint(list(tune))\nfor n, t in tune:\n    speaker.beep(n, t)\n${UP}`, true],
  ['a range made before its number', `n = 0\nr = range(n)\nn = 3\nfor i in r:\n    ${BEEP}${UP}`, true],
  ['a beep for each of none, given to a call', `def warn():\n    ${BEEP}any(warn() for i in range(0))\n${UP}`, true],
  // Ordinary programs that beep first.
  ['a number set at the top, used in a function', `COUNT = 3\ndef countdown():\n    for i in range(COUNT):\n        ${BEEP}countdown()\n${UP}`, false],
  ['a tune given to a function', `def play(notes):\n    for n in notes:\n        speaker.beep(n, 100)\nplay([440, 550])\n${UP}`, false],
  ['a tune given to a function that may lose it', `def play(notes):\n    notes = notes[2:]\n    for n in notes:\n        speaker.beep(n, 100)\nplay([440, 550])\n${UP}`, true],
  ['round a tune by its length', `notes = [440, 550]\nfor i in range(len(notes)):\n    speaker.beep(notes[i], 100)\n${UP}`, false],
  ['until armed, which beeps', `armed = False\nwhile not armed:\n    if buttons.was_pressed(BTN_0):\n        ${BEEP}        armed = True\n    time.sleep(0.05)\n${UP}`, false],
  ['until armed, which beeps one way only', `armed = False\nwhile not armed:\n    if buttons.is_pressed(BTN_1):\n        ${BEEP}        armed = True\n    if buttons.is_pressed(BTN_0):\n        armed = True\n    time.sleep(0.05)\n${UP}`, true],
  ['stops where there is no beep', `import sys\nif power.battery_voltage() > 0.1:\n    ${BEEP}else:\n    sys.exit()\n${UP}`, false],
  // More names for one thing.
  ['a method kept, whose beep is its own', `class Talk:\n    def beep(self):\n        print('beep')\nt = Talk()\nsay = t.beep\nsay()\n${UP}`, true],
  ['called as a function, by what it takes after', `class A:\n    def __call__(self):\n        ${UP}class B(A):\n    pass\nb = B()\nb()\n${BEEP}`, true],
  ['fly entered by hand', `fly.__enter__()\ntime.sleep(1)\n${BEEP}`, true],
  ['the high level commander as a parameter, landing', `def down(d):\n    d.land(0.3, 1)\ndown(fly_high)\ntime.sleep(2)\n${BEEP}`, true],
  ['the settings by another name', "pm = param_manager\npm.set('motorPowerSet.enable', 1)\n", true],
  ['imported in both arms, one with a beep', `if buttons.is_pressed(BTN_1):\n    ${BEEP}    import launch\nelse:\n    import launch\n`, true, { launch: HEAD + UP }],
  ['its own file beeps only when run itself', `from safety import warn\nwarn()\n${UP}`, true, { safety: `from codeair import *\ndef warn():\n    if __name__ == '__main__':\n        ${BEEP}` }],
  ['a beep of its own that only prints', `class Talk:\n    def beep(self):\n        print('beep')\nt = Talk()\nt.beep()\n${UP}`, true],
  ['a failure let go by its own with', `class Safe:\n    def __enter__(self):\n        pass\n    def __exit__(self, *a):\n        return True\nwith Safe():\n    1 / 0\n    ${BEEP}${UP}`, true],
  // What Python calls by itself.
  ['takes off as a with begins', `class Trip:\n    def __enter__(self):\n        ${UP}    def __exit__(self, *a):\n        fly.land()\nwith Trip():\n    ${BEEP}`, true],
  ['takes off as a property is read', `class Bot:\n    @property\n    def up(self):\n        ${UP}Bot().up\n${BEEP}`, true],
  ['its own take_off, which beeps', `class Bot:\n    def take_off(self):\n        ${BEEP}        ${UP}bot = Bot()\nbot.take_off()\n`, false],
  // Names in its own files.
  ['a class of its own file', `import launcher\nlauncher.Launcher()\n${BEEP}`, true, { launcher: `${HEAD}class Launcher:\n    def __init__(self):\n        ${UP}` }],
  ['a class of its own file by another name', `from launcher import Launcher as La\nLa()\n${BEEP}`, true, { launcher: `${HEAD}class Launcher:\n    def __init__(self):\n        ${UP}` }],
  ['one name in two files', `import tools\ndef start():\n    ${BEEP}tools.start()\n`, true, { tools: `${HEAD}def start():\n    ${UP}` }],
  ['a beep of its own file that only prints', `import safety\nsafety.beep()\n${UP}`, true, { safety: "def beep():\n    print('beep')\n" }],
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
const needOwn = codes.some((c) => /^from safety import/m.test(c.code)) // a pack may stop before the missions that use it
check(own.length === (needOwn ? 1 : 0), `the missions have their safety.py${needOwn ? '' : ' (none uses it here)'}`)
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
  else check(verdict === p.unwarned && (!verdict || [p.source, ...p.files.map((f) => f.text)].some(flies)), `${p.what}: ${verdict ? 'unwarned' : 'beeps first, or never flies'}`)
  check(takesOffUnwarned(p.source.replace(/\n/g, '\r\n'), p.files) === verdict, `${p.what}: the same with Windows line endings`)
  if (!haveFlight()) continue
  const press = (t, num, down) => ({ t, fn: (w, d) => d.press(num, down) })
  const inputs = [[1, 0], [2.5, 1], [6, 0], [7, 1]].flatMap(([t, n]) => [press(t, n, true), press(t + 0.3, n, false)])
  const r = await runHeadless({ kind: 'codeair', source: onDrive(p.files) + p.source, seconds: p.mission ? 14 : 9, traceEveryMs: 10, inputs })
  const spins = r.trace.find((s) => s.motors === true)?.t
  const beeps = r.trace.find((s) => s.tone)?.t
  const unwarned = spins !== undefined && !(beeps < spins)
  if (spins !== undefined) flown++
  if (p.mission && verdict) check(beeps === undefined, `${p.what}: one that beeps first is not told of`)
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
