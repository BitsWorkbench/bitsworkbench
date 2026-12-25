/**
 * Which CodeAIR programs are told of as they open (src/ui/take-off.js): those
 * that can start the propellers with no beep anywhere in them. Every old
 * starter and flying example is, today's are not, and nor are the flight
 * missions, which beep. Offline.
 */
import fs from 'node:fs'
import { fliesWithNoBeep } from '../src/ui/take-off.js'

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}
const read = (path) => JSON.parse(fs.readFileSync(new URL(path, import.meta.url), 'utf8'))
/** As it is, with Windows line endings, and with a student's own spacing and comments. */
const told = (want, what, ...texts) => {
  const ways = [texts, texts.map((t) => t.replace(/\n/g, '\r\n')), texts.map((t) => t.replace(/\n/g, '  # speaker.beep(660, 100) here?\n\n').replace(/\(/g, ' ( '))]
  check(ways.every((w) => fliesWithNoBeep(...w) === want), `${what}: ${want ? 'told of' : 'not told of'}`)
}

for (const old of read('./fixtures/retired-codeair-starters.json')) told(true, `the starter of ${old.from} (${old.lang})`, old.python)
// "First hop" and "Fly a square" beep from Dec 22 on; "Fly with the buttons" always did.
for (const x of read('./fixtures/codeair-flying-examples.json')) told(x.example !== 'button' && x.from < '2026-12-22', `the example "${x.example}" of ${x.from} (${x.lang})`, x.python)

// The flight missions beep in the program, or in the student's own safety.py that it imports.
const codes = read('../public/learn/packs/FLY.json').missions.flatMap((m, i) => (m.flow || []).flatMap((s, j) => (s.code ? [{ what: `mission ${i}, step ${j}`, code: s.code }] : [])))
const safety = codes.find((c) => c.code.startsWith('"""Safety Module'))?.code
let missions = 0
for (const { what, code } of codes) {
  if (!/take_off|enable_flying|motor_test|motorPowerSet/.test(code)) continue
  if (/TODO: Imports/.test(code)) continue // one the student has to finish, which does not run as it is
  missions++
  told(false, `the flight pack's ${what}`, code, ...(/^from safety import/m.test(code) ? [safety] : []))
}
check(missions > 0 || !safety, `${missions} programs of the flight missions`)

const FLIGHT = 'from codeair import *\nfrom flight import *\n'
for (const [what, line] of [
  ['take off', 'fly.take_off(0.4)'], ['with fly', 'with fly:\n    pass'], ['flying enabled', 'fly.enable_flying(True)\nfly.up(0.2)'], ['the high level commander', 'fly_high.takeoff(0.4, 2)'],
  ['a setpoint', 'cf_commander.send_hover_setpoint(0, 0, 0, 0.4)'], ['the motor test', 'motor_test(True)'], ['the motors by their setting', "set_param('motorPowerSet.enable', 1)"],
]) {
  told(true, what, `${FLIGHT}${line}\n`)
  told(false, `${what}, with a beep`, `${FLIGHT}speaker.beep(660, 100)\n${line}\n`)
}
told(false, 'no flying', 'from codeair import *\npixels.fill(GREEN)\n')
told(false, 'the flight library for its sensors', `${FLIGHT}print(get_data(RANGERS))\n`)
told(false, 'a beep by another name', `${FLIGHT}say = speaker.beep\nsay(660, 100)\nfly.take_off(0.4)\n`)

if (problems.length) {
  console.log('\nFAILURES:')
  for (const p of problems) console.log(` - ${p}`)
  process.exit(1)
}
console.log('\nAll good.')
