/**
 * Goal checks, with no browser: code patterns match the program the way a
 * person reads it (spaces, quotes, parentheses and extra keyword arguments do
 * not matter; `...` is anything), counts and scopes, order, the checks of
 * what happened, and the regular-expression shapes a pack may not use.
 */
import { readFileSync } from 'node:fs'
import { met, same } from '../src/learn/checks.js'
import { tree } from '../src/convert/tree.js'
import { riskyRegex, RegexTester } from '../src/learn/regex.js'
import { caption, trekSnippets } from '../src/learn/trek.js'

let failures = 0
const check = (name, condition, detail = '') => {
  if (condition) console.log(`  ok  ${name}`)
  else {
    console.log(`  FAIL ${name} ${detail}`)
    failures++
  }
}

const seen = (program, more = {}) => ({ program, runs: [], events: [], printed: new Set(), picked: new Set(), ...more })
const has = (pattern, program, more = {}) => met({ has: pattern, ...more }, seen(program))

console.log('Patterns')
check('a call, however it is spaced', has('motors.run(LEFT, 50)', 'from botcore import *\nmotors.run( LEFT ,50 )\n'))
check('not with another argument', !has('motors.run(LEFT, 50)', 'motors.run(LEFT, 40)\n'))
check('... is any argument', has('motors.run(LEFT, ...)', 'motors.run(LEFT, speed * 2)\n'))
check('the call may have more keyword arguments', has('pixels.set(0, RED)', 'pixels.set(0, RED, brightness=40)\n'))
check('a keyword argument the pattern names must be there', !has('pixels.set(0, RED, brightness=40)', 'pixels.set(0, RED)\n'))
check('and have its value', has('pixels.set(0, RED, brightness=40)', 'pixels.set(0, RED, brightness=40.0)\n'))
check('numbers by value (1 is 1.0, 0b11111111 is 255)', has('delay = 1', 'delay = 1.0\n') && has('leds.user(0b11111111)', 'leds.user(255)\n'))
check('strings by value, either quote', has("display.show('Hi')", 'display.show("Hi")\n'))
check('parentheses do not matter', has('n = n + 1', 'n = (n + 1)\n'))
check('a call inside anything', has('leds.user(255)', 'while True:\n    if x:\n        leds.user(255)\n'))
check('a name is a name', !has('leds.user(255)', 'leds.ls(255)\n'))
check('an if with elif and else matches if a: ...', has('if buttons.was_pressed(0): ...', 'if buttons.was_pressed(0):\n    a()\nelif b:\n    pass\nelse:\n    c()\n'))
check('a body names statements in order, others between', has('while True:\n    leds.user(255)\n    sleep(1)', 'while True:\n    x = 1\n    leds.user(255)\n    y = 2\n    sleep(1)\n'))
check('but not out of order', !has('while True:\n    sleep(1)\n    leds.user(255)', 'while True:\n    leds.user(255)\n    sleep(1)\n'))
check('a function by its name and parameters', has('def note(freq, duration): ...', 'def note(freq, duration):\n    audio.pitch(freq, duration)\n'))
check('x += 1', has('count += 1', 'count += 1\n') && !has('count += 1', 'count = count + 1\n'))
// The spellings blocks write: a wait block is `import time` and `time.sleep(...)`, a
// "change by" block is `+=`.
check('x = x + 1 is met by x += 1', has('delay = delay + 0.2', 'delay += 0.2\n') && has('n = n * 2', 'n *= 2\n'))
check('any other assignment is not met by an update, and checking it ends', (() => {
  try {
    return !has('delay = 5', 'delay += 1\n') && !has('delay = other + 1', 'delay += 1\n') && has('delay = 5', 'delay += 1\ndelay = 5\n')
  } catch {
    return false
  }
})())
check('but not by another update', !has('delay = delay + 0.2', 'delay -= 0.2\n') && !has('delay = delay + 0.2', 'delay += 0.5\n') && !has('delay = delay + 0.2', 'other += 0.2\n'))
check('sleep(1) is met by time.sleep(1) when time is imported', has('sleep(1)', 'import time\ntime.sleep(1)\n') && has('sleep(...)', 'import time\nwhile True:\n    time.sleep(0.5)\n'))
check('with the same arguments', !has('sleep(1)', 'import time\ntime.sleep(2)\n'))
check('not through a module that is not imported, or another name', !has('sleep(1)', 'time.sleep(1)\n') && !has('sleep(1)', 'import time\ntime.slept(1)\n') && !has('sleep(1)', 'import time\nclock.sleep(1)\n'))
check('a member call still needs a member pattern', !has('time.sleep(1)', 'from time import sleep\nsleep(1)\n') && has('time.sleep(1)', 'import time\ntime.sleep(1)\n'))
check('in order and in a scope too', met({ order: ['leds.user(255)', 'sleep(1)'] }, seen('import time\nleds.user(255)\ntime.sleep(1)\n')) && has('sleep(...)', 'import time\nwhile True:\n    time.sleep(1)\n', { in: 'while True: ...' }))
check('from time import sleep is met by import time', has('from time import sleep', 'import time\n') && has('from time import sleep', 'import math, time\n'))
{
  // After a check of a program that imports time, same() on its own knows no imports.
  has('sleep(1)', 'import time\ntime.sleep(1)\n')
  const call = (s) => tree(s).root.children[0].children[0]
  check("same() on its own does not read the last program's imports", !same(call('sleep(1)\n'), call('time.sleep(1)\n')))
}
check('but not by another module', !has('from time import sleep', 'import math\n') && !has('import time', 'from time import sleep\n'))
// A function's blocks write one `global` line naming every variable it uses.
{
  const blocks = 'menu_index = None\nprev_sel = None\n\ndef menu_buttons():\n    global menu_index, prev_sel, menu_y\n    menu_index = 1\n'
  const typed = 'def menu_buttons():\n    global menu_index\n    menu_index = 1\n'
  const forgot = 'def menu_buttons():\n    menu_index = 1\n'
  check('global x is met by a global line naming x among others', has('global menu_index', blocks, { in: 'def menu_buttons(): ...' }) && has('global menu_index', typed, { in: 'def menu_buttons(): ...' }))
  check('global a, b in any order, among others', has('global target_speed, power', 'def drive(cm, speed):\n    global err, power, x, target_speed\n') && has('global power, target_speed', 'global target_speed, power\n'))
  check('but not with a name missing, nor with no global', !has('global target_speed, power', 'global target_speed, err\n') && !has('global menu_index', forgot) && !has('global menu_index', 'global menu_y, prev_sel\n'))
  check('nor in another function, nor nonlocal for global', !has('global menu_index', 'def other():\n    global menu_index\n\ndef menu_buttons():\n    menu_index = 1\n', { in: 'def menu_buttons(): ...' }) && !has('global menu_index', 'def f():\n    nonlocal menu_index\n') && has('nonlocal n', 'def f():\n    nonlocal m, n\n'))
}
check('comments are not code', !has('leds.user(255)', '# leds.user(255)\nx = 1\n'))
check('a line indented under nothing meets no code check: Python stops at it', !has('b(2)', 'while True:\n    a(1)\nb(2)\n    c(3)\n') && !has('a(1)', '  a(1)\n') && !has('b(2)', 'while True:\n    a(1)\n  b(2)\n'))
check('lines, comments and blank lines that do line up still do', has('d(1)', 'if x:\n    a(1); b(1)\n  # hi\nelse:\n  c(1)\n   \nd(1)\n'))
check('a program that does not parse meets no code check', !has('x = 1', 'x = 1\nif\n'))

console.log('Counts and scopes')
const three = 'motors.run(LEFT, 50)\nsleep(1)\nmotors.run(LEFT, 0)\nsleep(1)\nmotors.run(RIGHT, 50)\n'
check('min', has('motors.run(...)', three, { min: 3 }) && !has('motors.run(...)', three, { min: 4 }))
check('max: 0 is none', has('print(...)', three, { max: 0 }) && !has('sleep(...)', three, { max: 0 }))
const inIf = 'if buttons.was_pressed(0):\n    leds.user_num(0, True)\nleds.user_num(1, True)\n'
check('in: inside a statement matching', has('leds.user_num(0, True)', inIf, { in: 'if buttons.was_pressed(0): ...' }))
check('in: not outside it', !has('leds.user_num(1, True)', inIf, { in: 'if buttons.was_pressed(0): ...' }))
check('order', met({ order: ['motors.enable(True)', 'motors.run(LEFT, ...)', 'motors.enable(False)'] }, seen('motors.enable(True)\nmotors.run(LEFT, 50)\nmotors.enable(False)\n')))
check('order, not met out of order', !met({ order: ['motors.enable(True)', 'motors.run(LEFT, ...)'] }, seen('motors.run(LEFT, 50)\nmotors.enable(True)\n')))

console.log('What happened')
check('runs: a run without an error', met({ runs: true }, seen('', { runs: [{ ok: true, seconds: 0.2 }] })) && !met({ runs: true }, seen('', { runs: [{ ok: false, seconds: 3 }] })))
check('runs for at least n seconds', met({ runs: true, seconds: 2 }, seen('', { runs: [{ ok: true, seconds: 2.5 }] })) && !met({ runs: true, seconds: 2 }, seen('', { runs: [{ ok: true, seconds: 1 }] })))
check('prints: a regex output matched', met({ prints: '^hello' }, seen('', { printed: new Set(['^hello']) })) && !met({ prints: '^hello' }, seen('')))
check('event, with a name', met({ event: 'file-created', name: 'a.py' }, seen('', { events: [{ name: 'file-created', detail: 'a.py' }] })) && !met({ event: 'file-created', name: 'a.py' }, seen('', { events: [{ name: 'file-created', detail: 'b.py' }] })))
check('runs with a button pressed: that button, not the other', met({ runs: true, pressed: 1 }, seen('', { runs: [{ ok: true, seconds: 1, pressed: [1] }] })) && !met({ runs: true, pressed: 1 }, seen('', { runs: [{ ok: true, seconds: 1, pressed: [0] }] })))
check('on a board over USB, where buttons cannot be seen, any run meets it', met({ runs: true, pressed: 1 }, seen('', { runs: [{ ok: true, seconds: 1, pressed: null }] })))
check('and in the same run, without an error', !met({ runs: true, pressed: 0 }, seen('', { runs: [{ ok: true, seconds: 1, pressed: [] }, { ok: false, seconds: 1, pressed: [0] }] })) && !met({ runs: true, pressed: 0 }, seen('', { runs: [{ ok: true, seconds: 1 }] })))
const shown = (...keys) => seen('', { shown: new Set(keys) })
check('pixel: a run that showed pixel 0 green', met({ pixel: 0, color: 'GREEN' }, shown('0:0,255,0')))
check('pixel: dimmed green is green', met({ pixel: 0, color: 'GREEN' }, shown('0:0,25,0')) && met({ pixel: 2, color: 'ORANGE' }, shown('2:51,33,0')))
check('pixel: another color, or another pixel, is not', !met({ pixel: 0, color: 'GREEN' }, shown('0:255,0,0', '1:0,255,0', '0:0,255,40')))
check('pixel: black is never met (every board starts off)', !met({ pixel: 3, color: 'BLACK' }, shown('3:0,0,0')))
check('pixel: a pixel nearly off is no color', !met({ pixel: 0, color: 'RED' }, shown('0:1,1,1', '0:2,2,2', '0:11,0,0')) && met({ pixel: 0, color: 'RED' }, shown('0:12,0,0')))
check('pixel: dark green, dimmed, is not green', !met({ pixel: 0, color: 'GREEN' }, shown(...[9, 10, 15, 20, 40].map((b) => `0:${Math.floor(34 * b / 100)},${Math.floor(139 * b / 100)},${Math.floor(34 * b / 100)}`))))
check('pixel: a color as [r, g, b]', met({ pixel: 1, color: [255, 20, 147] }, shown('1:255,20,147')))
check('pixel: on a board over USB, which cannot be seen, any run meets it', met({ pixel: 0, color: 'GREEN' }, shown('*')))
check('pixel: nothing shown, not met', !met({ pixel: 0, color: 'GREEN' }, seen('')))
const commented = (program) => met({ comment: 'display.show(...)' }, seen(program))
check('comment: a comment with words just above the statement', commented('from codex import *\n# Show the music picture.\ndisplay.show(pics.MUSIC)\n'))
check('comment: or at the end of its line', commented('display.show(pics.MUSIC)  # the music picture\n'))
check('comment: or among the comment lines just above it', commented('# Show the\n# music picture.\ndisplay.show(pics.MUSIC)\n') && commented('# Show it.\n#\ndisplay.show(pics.MUSIC)\n'))
check('comment: an empty comment (Add Comment, nothing typed) is none', !commented('#\ndisplay.show(pics.MUSIC)\n') && !commented('#   \ndisplay.show(pics.MUSIC)\n') && !commented('display.show(pics.MUSIC)  #\n'))
check('comment: one above another statement, or the line before, is not its', !commented('# Wait.\ntime.sleep(1)\ndisplay.show(pics.MUSIC)\n') && !commented('# Wait.\n\ndisplay.show(pics.MUSIC)\n'))
check('comment: a stray mark is no words', !commented('# ?\ndisplay.show(pics.MUSIC)\n') && !commented('# S\ndisplay.show(pics.MUSIC)\n'))
check('comment: above a statement whose pattern starts on a later line', met({ comment: 'pics.MUSIC' }, seen('# The music picture.\ndisplay.show(\n    pics.MUSIC)\n')))
check('comment: a program that does not parse meets none', !commented('# Show it.\ndisplay.show(pics.MUSIC)\nif\n'))

// A pattern with a comment at the end of its line matches only a statement with that comment.
const capstone = 'if buttons.was_pressed(1):\n    pass  # TODO: Spin in place\nelse:\n    pass  # TODO: Motors off\n'
check('a pattern\'s comment: only the statement with that comment', has('pass  # TODO: Motors off', capstone, { max: 1 }) && !has('pass  # TODO: Turn', capstone))
check('a pattern\'s comment: by its words, any case or spacing', has('pass  # todo:   motors OFF', capstone))
check('a pattern\'s comment: or a comment line just above the statement', has('motors.enable(False)  # Motors off', '# Motors off\nmotors.enable(False)\n') && !has('motors.enable(False)  # Motors off', '# Motors off\nx = 1\nmotors.enable(False)\n'))
check('a pattern without a comment matches with or without one', has('pass', capstone, { min: 2 }))
check('a pattern\'s comment counts in order too', met({ order: ['pass  # TODO: Spin', 'pass  # TODO: Motors off'] }, seen(capstone)) && !met({ order: ['pass  # TODO: Motors off', 'pass  # TODO: Spin'] }, seen(capstone)))
check('comment: none on the statement, not met', !commented('display.show(pics.MUSIC)\n') && !commented('# no show here\n'))
check('all and any', met({ all: [{ has: 'x = 1' }, { any: [{ event: 'stepped' }, { runs: true }] }] }, seen('x = 1\n', { runs: [{ ok: true, seconds: 1 }] })))

console.log('Regular expressions a pack may not use')
for (const r of ['(a+)+$', '(a*)*b', '(\\w+\\s?)*$', '(a|aa)+', '((ab)*)+', '(x+x+)+y', '(.*a){2,}', '(a)\\1', '(?<n>a)\\k<n>']) check(`refused: /${r}/ (${riskyRegex(r)})`, riskyRegex(r) !== null)
for (const r of ['^hello', '\\d+ cm', '(ab)+', '(\\d+)?', '[a-z(+]+$', '(?:x|y)z', '(?<n>a)b', '(?<=a)b', '\\(a+\\)+', 'temp: -?\\d+(\\.\\d+)?', '(a|b)?c']) check(`allowed: /${r}/`, riskyRegex(r) === null, riskyRegex(r))

console.log('CodeTrek chunks for the Python palette')
{
  const [first, second, third] = trekSnippets([
    { md: 'Turn **every** light on: `leds.user(0b11111111)` and see [why](https://firialabs.com)', python: 'leds.user(0b11111111)\n' },
    { md: '--Concept--Wait a while, then turn the lights off again so the bot rests and nobody squints--/Concept--', python: 'from time import sleep\nsleep(1)\npass  # TODO: turn them off\n' },
    { md: 'Import', python: 'from botcore import *\n' },
  ])
  check('a caption is numbered plain text', first.name === '1. Turn every light on: leds.user(0b11111111) and see why', first.name)
  check('a long caption is cut short', second.name.length <= 73 && second.name.endsWith('…'), second.name)
  check('a chunk is a line snippet of its code', first.code === 'leds.user(0b11111111)' && first.line && first.trek)
  check('its imports go to the top when dropped', second.imports.join() === 'from time import sleep' && second.code === 'sleep(1)\npass  # TODO: turn them off')
  check('a chunk that is only an import is that import', third.code === 'from botcore import *' && !third.imports.length)
  check('caption() numbers from 1', caption('x', 1) === '1. x')
  const both = 'Add the wait. --Blocks--Drag the ⏳ wait block in.--/Blocks----Python--Type `sleep(1)`.--/Python--'
  check("a caption keeps only its palette's mode", caption(both, 1, 'blocks') === '1. Add the wait. Drag the ⏳ wait block in.' && caption(both, 1, 'python') === '1. Add the wait. Type sleep(1).', `${caption(both, 1, 'blocks')} / ${caption(both, 1, 'python')}`)
  check('and the Python palette shows the Python text', trekSnippets([{ md: both, python: 'sleep(1)\n' }])[0].name === '1. Add the wait. Type sleep(1).')
}

console.log('The time-box starts once its worker has loaded')
{
  /**
   * A stand-in worker: loads in `startMs` (never, if null), answers each test
   * in `matchMs`. Like a real one, what is sent before it loads waits until it has.
   */
  class FakeWorker extends EventTarget {
    constructor({ startMs, matchMs }) {
      super()
      this.matchMs = matchMs
      this.terminated = false
      this.waiting = []
      if (startMs !== null) {
        setTimeout(() => {
          this.loaded = true
          this._send({ ready: true })
          this.waiting.forEach((m) => this.postMessage(m))
        }, startMs)
      }
    }
    postMessage(m) {
      if (!this.loaded) return this.waiting.push(m)
      setTimeout(() => this._send({ id: m.id, match: new RegExp(m.source).test(m.text) }), this.matchMs)
    }
    terminate() {
      this.terminated = true
    }
    _send(data) {
      if (this.terminated) return
      const e = new Event('message')
      e.data = data
      this.dispatchEvent(e)
    }
  }
  const quietly = async (fn) => {
    const warn = console.warn
    console.warn = () => {}
    try {
      return await fn()
    } finally {
      console.warn = warn
    }
  }
  const made = []
  const tester = (startMs, matchMs, startLimitMs) =>
    new RegexTester({ startLimitMs, makeWorker: () => (made.push(new FakeWorker({ startMs, matchMs })), made.at(-1)) })

  // A worker 300 ms in loading (well past the 100 ms limit), then quick.
  const coldStart = tester(300, 5)
  check('a good regex on a slow-loading worker matches', (await coldStart.test('^ok', 'ok')) === true)
  check('and is not marked slow', !coldStart.slow.has('^ok'))

  // A worker that loads at once, but a test that takes 200 ms.
  made.length = 0
  const slowMatch = tester(0, 200)
  check('a test over 100 ms counts as not matching', (await quietly(() => slowMatch.test('^ok', 'ok'))) === false)
  check('marks the regex slow and ends its worker', slowMatch.slow.has('^ok') && made[0].terminated)
  check('the slow regex is not tried again', (await slowMatch.test('^ok', 'ok')) === false && made.length === 1)

  // A worker that never loads: given up after its start limit, the regex not blamed, a new worker next time.
  made.length = 0
  const neverStarts = tester(null, 5, 150)
  check('a worker that never loads gives up the test', (await quietly(() => neverStarts.test('^ok', 'ok'))) === false)
  check('without marking the regex slow', !neverStarts.slow.has('^ok') && made[0].terminated)
  await quietly(() => neverStarts.test('^ok', 'ok'))
  check('and the next test makes a new worker', made.length === 2)
}

// A block let go one row too high, or a line typed in the wrong place, does not meet the step: the steps after it
// would then point at the wrong branch, and one of them could never be met.
{
  const steps = (id) => JSON.parse(readFileSync(new URL(`../public/learn/packs/${id}.json`, import.meta.url), 'utf8')).missions
    .flatMap((m) => m.flow).flatMap((f) => f.chapters ?? []).flatMap((c) => c.steps)
  const step = (pack, id, program) => met(steps(pack).find((s) => s.id === id).do, seen(program))
  const branches = (one, two, three) => `if buttons.was_pressed(0):\n    motors.enable(True)\n${one}elif buttons.was_pressed(1):\n${two}else:\n${three}`
  const off = '    motors.enable(False)\n', todo = '    pass  # TODO: Spin in place\n', last = '    pass  # TODO: Motors off\n'
  check('Coding with Robots: a block put in the else if meets its step', step('PWR', 'PWR_TimeMotion_spinblocks', branches(off, off + todo, last)))
  check('not one at the end of the branch above', !step('PWR', 'PWR_TimeMotion_spinblocks', branches(off + off, todo, last)))
  check('a block put in the else meets its step', step('PWR', 'PWR_TimeMotion_stop', branches(off, off, off + last)))
  check('not one at the end of the else if', !step('PWR', 'PWR_TimeMotion_stop', branches(off, off + off, last)))
  const turns = (...first) => `while True:\n${first.map((l) => `    ${l}\n`).join('')}    leds.set(2, 50)\n    sleep(0.1)\n`
  check("Fly with Code: LED 1's off line after its sleep meets its step", step('FLY', 'FLY_PreFlight_typefix1', turns('leds.set(1, 50)', 'sleep(0.1)', 'leds.set(1, 0)')))
  check('not one before its sleep', !step('FLY', 'FLY_PreFlight_typefix1', turns('leds.set(1, 50)', 'leds.set(1, 0)', 'sleep(0.1)')))
  check('at any brightness', step('FLY', 'FLY_PreFlight_typefix1', turns('leds.set(1, 100)', 'sleep(0.1)', 'leds.set(1, 0)').replace('(2, 50)', '(2, 100)')))
  const lit = turns('leds.set(1, 50)', 'sleep(0.1)', 'leds.set(1, 0)').trimEnd() + '\n    leds.set(2, 0)\n    leds.set(3, 50)\n    sleep(0.1)\n'
  check("LED 3's off line in the loop meets its step", step('FLY', 'FLY_PreFlight_typefix3', lit + '    leds.set(3, 0)\n'))
  check('not one under the loop, outside it', !step('FLY', 'FLY_PreFlight_typefix3', lit + 'leds.set(3, 0)\n'))
  // A step to copy a block: the copy meets it, the block itself moved there does not, or a later step finds one too few.
  const copy = (first, then) => `while True:\n    leds.set(0, 50)\n    sleep(0.1)\n${first}    leds.set(1, 50)\n    sleep(0.1)\n${then}    leds.set(2, 50)\n    sleep(0.1)\n    leds.set(3, 50)\n    sleep(0.1)\n`
  check("LED 0's off block copied under LED 1's wait meets its step", step('FLY', 'FLY_PreFlight_fix', copy('    leds.set(0, 0)\n', '    leds.set(0, 0)\n')))
  check('not the block itself moved there', !step('FLY', 'FLY_PreFlight_fix', copy('', '    leds.set(0, 0)\n')))
  const show = (first, then) => `leds.user_num(0, True)\ntime.sleep(delay)\n${first}leds.user_num(1, True)\ntime.sleep(delay)\n${then}leds.user_num(2, True)\ntime.sleep(delay)\nleds.user_num(3, True)\n`
  check("Coding with Robots: LED 0's off block copied meets its step", step('PWR', 'PWR_TimeMotion_offall', show('leds.user_num(0, False)\n', 'leds.user_num(0, False)\n')))
  check('not the block itself moved', !step('PWR', 'PWR_TimeMotion_offall', show('', 'leds.user_num(0, False)\n')))
  // Then the copy gets its LED's number: the block it was copied from, given that number, does not meet the step.
  check('the copy given its number meets its step', step('FLY', 'FLY_PreFlight_num1', copy('    leds.set(0, 0)\n', '    leds.set(1, 0)\n')) && step('PWR', 'PWR_TimeMotion_pick1', show('leds.user_num(0, False)\n', 'leds.user_num(1, False)\n')))
  check('not the block it was copied from', !step('FLY', 'FLY_PreFlight_num1', copy('    leds.set(1, 0)\n', '    leds.set(0, 0)\n')) && !step('PWR', 'PWR_TimeMotion_pick1', show('leds.user_num(1, False)\n', 'leds.user_num(1, False)\n')))
}

if (failures) {
  console.log(`\n${failures} failed`)
  process.exit(1)
}
console.log('\nall passed')
