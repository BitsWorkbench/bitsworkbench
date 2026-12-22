// Simulator tests: real programs on a simulated CodeBot, headless.
//   node tests/sim.mjs
// Uses the gym when its built assets are present (they are not published
// yet), and an empty room otherwise.
import fs from 'node:fs'
import crypto from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { mp3Seconds, recordedSounds } from '../sim/tools/codex-sounds.mjs'
import { runHeadless, runHeadlessGroup } from '../src/sim/headless.js'
import { REMOTE_CODEX, LISTENER_CODEX, LISTENER_CODEAIR, REMOTE_FOR_CODEAIR, XFLY_CODEAIR } from '../src/sim/boards/examples.js'
import { COURSES, courseShape } from '../src/sim/world/courses.js'
import { CB3, humVoices } from '../src/sim/world/codebot.js'
import { AIR } from '../src/sim/world/codeair.js'
import { CAMERA, fieldOfView } from '../src/sim/world/camera.js'
import { ROOMS } from '../src/sim/kinds.js'
import { AutoRealism, WARMUP, guessLevel } from '../src/sim/view/realism.js'
import * as THREE from 'three'
import { yawIn, Light, LOOKS } from '../src/sim/view/led.js'
import { describe, change, compass } from '../src/sim/describe.js'
import { loadEnvironment } from '../src/sim/headless.js'
import { Engine } from '../src/sim/runtime/engine.js'
import { World } from '../src/sim/world/world.js'
import { HandPress } from '../src/sim/world/hand-press.js'
import { Environment } from '../src/sim/world/environment.js'
import { createDevice } from '../src/sim/devices.js'
import { layProps } from '../src/sim/world/props.js'
import { newProp, readLayout, PROP_KINDS, propMoves, propMass, MASS_RANGE } from '../src/sim/props.js'
import { airAt } from '../src/sim/world/movers.js'
import { PICTURE_PRESETS, rayCard } from '../src/sim/cards.js'
import { pythonFiles, haveFlight, vmLoader, VM_DIR } from '../src/sim/headless.js'

const haveGym = fs.existsSync(new URL('../public/sim-assets/env/gym/world.json', import.meta.url))
let failed = 0
async function test(name, fn) {
  try { await fn(); console.log('  ok  ', name) } catch (e) { failed++; console.log('  FAIL', name, '\n      ', e.message) }
}
// A test that needs a CodeAIR that flies: its flight library is fetched only
// for a build with CodeAIR flight (sim/tools/flight-library.mjs).
const flightTest = haveFlight() ? test : async (name) => console.log('  skip ', name, '(no CodeAIR flight library: SIM_FLIGHT=1 npm run sim:flight)')

console.log(`simulator (MicroPython build: ${VM_DIR}; OCB_SIM_VM=asyncify runs the fallback)`)

// A hand's presses (world/hand-press.js), on a clock of the test's own:
// `events` are [ms, down], and the answer is what the board's button did, as
// [ms, down] too.
function handPresses(events, untilMs = 2000) {
  const did = []
  let tick
  const world = { timeUs: 0, onTick: (f) => { tick = f } }
  const hand = new HandPress(world, { press: (n, down) => did.push([world.timeUs / 1000, down]) })
  for (let ms = 0; ms <= untilMs; ms++) {
    world.timeUs = ms * 1000
    tick()
    for (const [at, down] of events) if (at === ms) hand.press(0, down)
  }
  return did
}
await test("a hand's tap holds the button 150 ms, a longer press just as long", () => {
  assert.deepEqual(handPresses([[10, true], [10, false]]), [[10, true], [160, false]])
  assert.deepEqual(handPresses([[10, true], [400, false]]), [[10, true], [400, false]])
  assert.deepEqual(handPresses([[10, true], [10, false], [10, true], [10, false]]), [[10, true], [160, false]], 'two taps at one instant (paused)')
})
await test('quick taps by hand are each seen by a program that polls: down and up 50 ms at least', () => {
  for (const every of [100, 120, 137, 150, 160, 190, 250]) {
    const events = []
    for (let i = 0; i < 8; i++) events.push([10 + i * every, true], [10 + i * every + 60, false])
    const did = handPresses(events, 3000)
    assert.equal(did.filter(([, down]) => down).length, 8, `8 taps ${every} ms apart: ${JSON.stringify(did)}`)
    did.forEach(([at, down], i) => {
      assert.equal(down, i % 2 === 0)
      if (i) assert.ok(at - did[i - 1][0] >= 50, `${every} ms apart: ${down ? 'up' : 'down'} only ${at - did[i - 1][0]} ms`)
    })
    assert.equal(did.at(-1)[1], false, 'left down')
  }
})

// The JSPI and Asyncify builds (sim/runtime/build.sh) come from one source:
// the same MicroPython commit, patches, variant and Emscripten.
await test('the JSPI and Asyncify builds were built from the same source', async () => {
  const stamp = (dir) => fs.readFileSync(new URL(`../src/sim/runtime/${dir}/BUILT_FROM.txt`, import.meta.url), 'utf8')
  const [jspi, asyncify] = [stamp('mp'), stamp('mp-asyncify')]
  assert.match(jspi, /suspend jspi\n$/)
  assert.match(asyncify, /suspend asyncify\n$/)
  assert.equal(jspi.replace(/suspend .*\n$/, ''), asyncify.replace(/suspend .*\n$/, ''))
  // The stamp is of the sources in this checkout: rebuild after changing them.
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(new URL(`../sim/runtime/${f}`, import.meta.url))).digest('hex').slice(0, 16)
  assert.match(jspi, new RegExp(`port.patch ${sha('port.patch')}\n`), 'port.patch changed since the build: npm run sim:runtime')
  assert.match(jspi, new RegExp(`py.patch ${sha('py.patch')}\n`), 'py.patch changed since the build: npm run sim:runtime')
  assert.match(jspi, new RegExp(`shared.patch ${sha('shared.patch')}\n`), 'shared.patch changed since the build: npm run sim:runtime')
  const variantDir = new URL('../sim/runtime/variant/', import.meta.url)
  const variant = crypto.createHash('sha256')
    .update(Buffer.concat(fs.readdirSync(variantDir).sort().map((f) => fs.readFileSync(new URL(f, variantDir)))))
    .digest('hex').slice(0, 16)
  assert.match(jspi, new RegExp(`variant ${variant}\n`), 'the variant changed since the build: npm run sim:runtime')
})

await test('sleep advances simulated time exactly', async () => {
  const r = await runHeadless({ source: 'import time\nt = time.monotonic()\ntime.sleep(2.5)\nprint(round(time.monotonic() - t, 3))' })
  assert.equal(r.output.trim(), '2.5')
  assert.ok(r.wallMs < 2000, `took ${r.wallMs} ms of wall time`)
})

await test('driving straight at equal power keeps the heading', async () => {
  const r = await runHeadless({
    source: 'from botcore import *\nimport time\nmotors.enable(True)\nmotors.run(LEFT, 50)\nmotors.run(RIGHT, 50)\ntime.sleep(2)',
  })
  const e = r.trace.at(-1)
  assert.ok(Math.abs(e.heading - Math.PI / 2) < 1e-9, `heading ${e.heading}`)
  assert.ok(e.y > 0.3 && e.y < 1.2, `went ${e.y} m`)
})

// The drive is a gearmotor model from the hardware (sim/DESIGN.md,
// "Calibration"): what it claims, through the real botcore.
await test('drives as its gearmotors would: a deadband, then faster with more power, spins too', async () => {
  const drive = async (l, r, run, coast = 0) => {
    const res = await runHeadless({
      source: `from botcore import *\nimport time\nmotors.enable(True)\nmotors.run(LEFT, ${l})\nmotors.run(RIGHT, ${r})\ntime.sleep(${run})\nmotors.run(LEFT, 0)\nmotors.run(RIGHT, 0)\ntime.sleep(${coast})`,
      seconds: run + coast + 0.5, traceEveryMs: 10,
    })
    const at = (t) => res.trace.reduce((a, p) => (Math.abs(p.t - t) < Math.abs(a.t - t) ? p : a))
    // heading turned between two times, unwrapped (it may turn past 180 in a trace step)
    const turned = (t0, t1) => {
      let sum = 0
      const pts = res.trace.filter((p) => p.t >= t0 && p.t <= t1)
      for (let i = 1; i < pts.length; i++) sum += ((pts[i].heading - pts[i - 1].heading + 3 * Math.PI) % (2 * Math.PI)) - Math.PI
      return (sum * 180) / Math.PI
    }
    return { at, start: res.trace[0], turned }
  }
  const speeds = []
  for (const p of [10, 20, 50, 100]) {
    const { at, start } = await drive(p, p, 2, 1)
    const dist = (t) => Math.hypot(at(t).x - start.x, at(t).y - start.y)
    speeds.push((dist(2) - dist(1.5)) / 0.5)
    if (p === 100) {
      // 1:48 gearmotors on 65 mm wheels at 6 V: about 0.6 m/s, and it coasts a few hand-widths
      assert.ok(speeds.at(-1) > 0.5 && speeds.at(-1) < 0.7, `full power, ${speeds.at(-1).toFixed(3)} m/s`)
      const coast = dist(3) - dist(2)
      assert.ok(coast > 0.05 && coast < 0.4, `coasted ${coast.toFixed(3)} m`)
    }
  }
  assert.ok(speeds[0] < 0.001, `10% is inside the deadband, yet it moved at ${speeds[0].toFixed(4)} m/s`)
  for (let i = 1; i < speeds.length; i++) assert.ok(speeds[i] > speeds[i - 1], `speeds by power ${speeds.map((s) => s.toFixed(3))}`)
  const spins = []
  for (const p of [25, 50, 100]) {
    const { turned } = await drive(-p, p, 2)
    spins.push(turned(1.5, 2) * 2)
  }
  for (let i = 1; i < spins.length; i++) assert.ok(spins[i] > spins[i - 1], `spin rates by power ${spins.map((s) => s.toFixed(0))} deg/s`)
  // a pivot on one wheel turns the robot toward the stopped wheel
  const { turned } = await drive(0, 50, 2)
  assert.ok(turned(1.5, 2) > 20, `pivot on the left wheel turned ${turned(1.5, 2).toFixed(0)} deg in half a second`)
})

await test('motors do nothing until enabled', async () => {
  const r = await runHeadless({ source: 'from botcore import *\nimport time\nmotors.run(LEFT, 80)\nmotors.run(RIGHT, 80)\ntime.sleep(1)' })
  assert.ok(Math.abs(r.trace.at(-1).y) < 1e-9)
})

await test('a wall stops the robot', async () => {
  const r = await runHeadless({
    source: `from botcore import *
import time
motors.enable(True)
motors.run(LEFT, 70)
motors.run(RIGHT, 70)
time.sleep(12)`,
  })
  const e = r.trace.at(-1)
  assert.ok(e.y < 2 && e.y > 1.7, `stopped at y = ${e.y}`)
  // running into it thumps, once, at about the speed it was going; pressing
  // on against it is silent
  const hits = r.device.hits
  assert.ok(hits.n >= 1 && hits.n <= 2, `${hits.n} knocks against the wall`)
  assert.equal(hits.list[0].kind, 'thump')
  assert.ok(hits.list[0].speed > 0.2 && hits.list[0].speed < 0.7, `hit at ${hits.list[0].speed} m/s`)
})

// Each power for `secs`, the robot on a heading north from (0, y).
const driveAt = (power, secs) => `from botcore import *
import time
motors.enable(True)
motors.run(LEFT, ${power})
motors.run(RIGHT, ${power})
time.sleep(${secs})`

await test('driven into a wall at 50% or more, the wheels spin on, a little slower; at 40% they stall', async () => {
  // the empty room's north wall, 0.7 m ahead
  const spawn = { x: 0, y: 1.3, heading: Math.PI / 2 }
  for (const power of [30, 40, 50, 75, 100]) {
    const wall = (await runHeadless({ source: driveAt(power, 8), seconds: 8.5, env: 'empty', spawn })).device
    const free = (await runHeadless({ source: driveAt(power, 1.5), seconds: 2, env: 'empty' })).device
    const ratio = wall.wheel.map((w, i) => w / free.wheel[i])
    assert.ok(wall.blocked && wall.y > 1.85, `${power}%: at the wall (y = ${wall.y}, blocked ${wall.blocked})`)
    if (power < 50) {
      assert.ok(ratio.every((x) => Math.abs(x) < 0.01) && !wall.slipping.some(Boolean), `${power}%: the wheels stall (${ratio})`)
      assert.equal(humVoices(wall.wheel).length, 0, `${power}%: and fall silent`)
    } else {
      assert.ok(wall.slipping.every(Boolean) && ratio.every((x) => x > 0.45 && x < 0.95), `${power}%: the wheels spin on at ${ratio.map((x) => x.toFixed(2))} of their free speed`)
      assert.equal(humVoices(wall.wheel).length, 2, `${power}%: and hum`)
    }
  }
})

await test('the classroom line track\'s ramps, up to 23 degrees: climbed at 75% and more, come down at any power, no wheel slipping', async () => {
  // Firia Labs' classroom line track (not in the simulator's rooms) has ramps
  // of 10 to 23 degrees. Here, the floor tilts under the robot for 0.6 m, 0.4 m
  // after it starts: gravity along the ramp, and less of the weight on the floor.
  const ramp = (degrees) => (world, bot) => {
    const y0 = bot.y, step = bot.step.bind(bot), wheelLoad = bot.drive.wheelLoad, skidLoad = bot.drive.skidLoad
    bot.slipped = 0
    bot.top = 0
    bot.step = (dt) => {
      const s = bot.y - y0, on = s > 0.4 && s < 1.0
      const th = on ? (degrees * Math.PI) / 180 : 0
      bot.drive.wheelLoad = wheelLoad * Math.cos(th)
      bot.drive.skidLoad = skidLoad * Math.cos(th)
      bot.v -= CB3.gravity * Math.sin(th) * dt
      step(dt)
      if (on && bot.slipping.some(Boolean)) bot.slipped++
      bot.top = Math.max(bot.top, s)
    }
  }
  const spawn = { x: 0, y: -1.5, heading: Math.PI / 2 }
  for (const degrees of [10, 16, 19, 22.8, -16, -22.8]) {
    for (const power of degrees > 0 ? [75, 100] : [30, 50, 75, 100]) {
      const bot = (await runHeadless({ source: driveAt(power, 10), seconds: 10, env: 'empty', spawn, setup: ramp(degrees) })).device
      assert.ok(bot.top > 1.0, `${degrees} degrees at ${power}%: made it to ${bot.top.toFixed(2)} m of 1.0`)
      assert.equal(bot.slipped, 0, `${degrees} degrees at ${power}%: a wheel slipped for ${bot.slipped} ms`)
    }
  }
})

await test('the gearmotors hum as the wheels turn, and not when they stop', async () => {
  const r = await runHeadless({ source: 'from botcore import *\nimport time\nmotors.enable(True)\nmotors.run(LEFT, 60)\nmotors.run(RIGHT, 60)\ntime.sleep(1)\nmotors.run(LEFT, 0)\nmotors.run(RIGHT, 0)\ntime.sleep(1)', seconds: 3 })
  const at = (t) => r.trace.find((s) => Math.abs(s.t - t) < 0.001)
  const moving = at(0.9).whine
  assert.equal(moving.length, 2)
  assert.ok(moving[0].freq > 150 && moving[0].freq < 450, `hums at ${moving[0].freq} Hz`)
  assert.ok(moving[0].level > 0.05 && moving[0].level <= 0.25, `hum level ${moving[0].level}`)
  assert.equal(at(1.95).whine.length, 0, 'still humming stopped')
})

await test('the same seed gives the same run, bit for bit', async () => {
  const source = `from botcore import *
import time, random
motors.enable(True)
for i in range(60):
    motors.run(LEFT, random.randint(-100, 100))
    motors.run(RIGHT, random.randint(-100, 100))
    s = sum(ls.check(0)) + sum(accel.read())
    time.sleep(0.05)
print(s)`
  const a = await runHeadless({ source, seed: 7 })
  const b = await runHeadless({ source, seed: 7 })
  assert.deepEqual(a.trace, b.trace)
  assert.equal(a.output, b.output)
  const c = await runHeadless({ source, seed: 8 })
  assert.notDeepEqual(a.trace.at(-1), c.trace.at(-1))
})

await test('the run does not depend on the pace: flat out and paced against the wall clock give the same trace', async () => {
  // Paced, the engine waits on the wall clock and hands out frames at its
  // own moments, as in a browser drawing at any frame rate (realism changes
  // only that): the world's ticks, and so the run, are the same.
  const source = `from botcore import *
import time, random
motors.enable(True)
for i in range(20):
    motors.run(LEFT, random.randint(-100, 100))
    motors.run(RIGHT, random.randint(-100, 100))
    n = 0
    for j in range(300):
        n += j
    s = sum(ls.check(0)) + sum(accel.read())
    time.sleep(0.05)
print(s)`
  const fast = await runHeadless({ source, seed: 3, seconds: 3 })
  const paced = await runHeadless({ source, seed: 3, seconds: 3, speed: 4 })
  assert.deepEqual(paced.trace, fast.trace)
  assert.equal(paced.output, fast.output)
})

await test('a tight loop costs simulated time', async () => {
  const r = await runHeadless({ source: 'import time\nn = 0\nt = time.monotonic()\nwhile time.monotonic() - t < 1:\n    n += 1\nprint(n)' })
  const n = Number(r.output.trim())
  assert.ok(n > 5000 && n < 500000, `${n} iterations in a simulated second`)
})

// A loop's test is compiled at its top (sim/runtime/py.patch), for stepping by
// line, and the device tests at the bottom: a round of it costs one branch all
// the same (5 us; the VM charges 1000 at a time), so 10000 rounds about 50 ms,
// not twice that.
await test('a round of a while or range loop costs one branch, as on the device', async () => {
  const r = await runHeadless({ source: `import time
def took(t):
    return (time.monotonic_ns() - t) // 1000000
t = time.monotonic_ns()
i = 0
while i < 10000:
    i += 1
a = took(t)
t = time.monotonic_ns()
for j in range(10000):
    pass
b = took(t)
print(a, b)` })
  assert.equal(r.error, undefined, r.output)
  const [w, f] = r.output.trim().split(/\s+/).map(Number)
  assert.ok(w >= 45 && w <= 60, `${w} ms for 10000 rounds of a while loop`)
  assert.ok(f >= 45 && f <= 60, `${f} ms for 10000 rounds of a range loop`)
})

await test('an error gives the device traceback, with the line', async () => {
  const r = await runHeadless({ source: 'print("hi")\nx = [1]\nprint(x[3])' })
  assert.equal(r.ok, false)
  assert.deepEqual(r.error, { name: 'IndexError', message: 'list index out of range', line: 3 })
  assert.match(r.output, /Traceback \(most recent call last\):\r\n  File "main.py", line 3, in <module>\r\nIndexError/)
  assert.doesNotMatch(r.output, /<stdin>/)
})

await test('a negative sleep is the board\'s own ValueError, at the student\'s line', async () => {
  const codex = await runHeadless({ kind: 'codex', source: 'import time\ndelay = 0.2\ndelay = delay - 0.4\ntime.sleep(delay)' })
  assert.deepEqual(codex.error, { name: 'ValueError', message: 'sleep length must be non-negative', line: 4 }, codex.output)
  assert.match(codex.output, /File "main.py", line 4, in <module>\r\nValueError: sleep length must be non-negative/, 'only the student\'s frame, as the board prints it')
  const ms = await runHeadless({ kind: 'codex', source: 'from time import sleep_ms\nsleep_ms(-5)' })
  assert.deepEqual(ms.error, { name: 'ValueError', message: 'sleep_ms length must be non-negative', line: 2 }, ms.output)
  const air = await runHeadless({ kind: 'codeair', source: 'import time\ntime.sleep(-0.2)' })
  assert.deepEqual(air.error, { name: 'ValueError', message: 'seconds must be >= 0', line: 2 }, air.output)
  const nearZero = await runHeadless({ kind: 'codeair', source: 'import time\ntime.sleep(-0.0009)\nprint("ok")' })
  assert.equal(nearZero.error, undefined, nearZero.output)
  const past = await runHeadless({ kind: 'codeair', source: 'import time\ntime.sleep(-0.0015)' })
  assert.equal(past.error?.message, 'seconds must be >= 0', past.output)
  const fine = await runHeadless({ kind: 'codex', source: 'import time\ntime.sleep(0)\ntime.sleep(0.1)\nprint("ok")' })
  assert.equal(fine.error, undefined, fine.output)
  const text = await runHeadless({ kind: 'codex', source: 'import time\ntime.sleep("1")' })
  assert.equal(text.error?.name, 'TypeError', text.output)
})

await test('a program that never ends is stopped at its deadline', async () => {
  const r = await runHeadless({ source: 'while True:\n    pass', seconds: 3 })
  assert.equal(r.stopped, true)
  assert.equal(r.timedOut, true)
})

await test('a program that swallows the stop is still stopped', async () => {
  const r = await runHeadless({ source: 'while True:\n    try:\n        while True:\n            pass\n    except:\n        pass', seconds: 1 })
  assert.equal(r.stopped, true)
})

await test('buttons and LEDs', async () => {
  const r = await runHeadless({
    source: `from botcore import *
import time
while not buttons.was_pressed(1):
    time.sleep(0.01)
leds.user(0b10100101)
leds.ls_num(2, True)
print("pressed")`,
    inputs: [{ t: 0.5, fn: (w, bot) => bot.press(1, true) }],
  })
  assert.equal(r.output.trim(), 'pressed')
  assert.equal(r.device.leds.user, 0b10100101)
  assert.equal(r.device.leds.ls, 4)
})

await test('the battery LED is off until a program turns it on', async () => {
  const off = await runHeadless({ source: 'print(1)' })
  assert.equal(off.device.leds.pwr, false)
  const on = await runHeadless({ source: 'from botcore import *\nleds.pwr(True)' })
  assert.equal(on.device.leds.pwr, true)
})

await test('pause holds simulated time; step and resume continue', async () => {
  const env = Environment.empty()
  const world = new World(env)
  const bot = world.add(createDevice('codebot', env, world.rng.fork(), env.spawns[0]))
  const loadMicroPython = await vmLoader()
  const engine = new Engine({ loadMicroPython, world, bridge: bot.bridge, files: pythonFiles(), speed: 1 })
  const done = engine.run('import time\nwhile True:\n    time.sleep(0.01)')
  await delay(100)
  engine.pause()
  await delay(50)
  const t1 = world.timeUs
  await delay(200)
  assert.equal(world.timeUs, t1)
  engine.step()
  await delay(50)
  assert.ok(world.timeUs > t1 && world.timeUs - t1 <= 20000, `a step moved ${world.timeUs - t1} us`)
  engine.resume()
  await delay(100)
  const stopAt = performance.now()
  engine.stop()
  const r = await done
  assert.equal(r.stopped, true)
  assert.ok(performance.now() - stopAt < 50, 'stop was slow')
})

await test('step by line: each step stops at the next line of main.py, through its functions, not botcore\'s', async () => {
  const env = Environment.empty()
  const world = new World(env)
  const bot = world.add(createDevice('codebot', env, world.rng.fork(), env.spawns[0]))
  const loadMicroPython = await vmLoader()
  const paused = []
  const engine = new Engine({
    loadMicroPython, world, bridge: bot.bridge, files: pythonFiles(), speed: 1, trace: true,
    onState: (s, line) => { if (s === 'paused') paused.push(line) },
  })
  const src = [
    'from botcore import *',       // 1
    'def blink(n):',               // 2
    '    leds.user(n)',            // 3
    '    return n + 1',            // 4
    'x = 0',                       // 5
    'while True:',                 // 6
    '    x = blink(x) % 200',      // 7
  ].join('\n')
  const done = engine.run(src, { stepFirst: true })
  for (let i = 0; i < 9; i++) {
    const n = paused.length
    for (let w = 0; paused.length === n && w < 400; w++) await delay(5)
    engine.stepLine()
  }
  await delay(50)
  engine.resume()
  const t = world.timeUs
  await delay(100)
  engine.pause()
  await delay(50)
  assert.ok(world.timeUs > t, 'resume after stepping runs on')
  engine.stop()
  await done
  // (`while True:` has no code of its own; each turn of the loop is line 7 again)
  assert.deepEqual(paused.slice(0, 9), [1, 2, 5, 7, 3, 4, 7, 3, 4])
})

await test('tracing main.py costs no simulated time', async () => {
  const src = 'import time\nt = time.ticks_us()\nn = 0\nfor i in range(2000):\n    n += i\nprint(time.ticks_us() - t)'
  const a = await runHeadless({ source: src, env: 'empty' })
  const b = await runHeadless({ source: src, env: 'empty', trace: true })
  assert.equal(b.output, a.output)
})

await test('proximity sees a wall ahead, and not one far away', async () => {
  const src = 'from botcore import *\nprint(prox.detect(1, 100), prox.range(8, 4))'
  const near = await runHeadless({ source: src, spawn: { x: 0, y: 1.82, heading: Math.PI / 2 } })
  const far = await runHeadless({ source: src, spawn: { x: 0, y: 0, heading: Math.PI / 2 } })
  assert.match(near.output, /^\(True, True\) \(\d+, \d+\)/)
  assert.equal(far.output.trim(), '(False, False) (-1, -1)')
})

await test('the accelerometer reads as the CB3 does, flat and still', async () => {
  const r = await runHeadless({ source: 'from botcore import *\nx, y, z = accel.read()\nprint(abs(x) < 400, abs(y) < 400, abs(z + 16384) < 400)' })
  assert.equal(r.output.trim(), 'True True True')
})

// CodeX's silkscreen: x to the right, y down the board, z out of the face
// toward the user. An axis pointing straight down reads +1 g (16384) on it,
// as a CodeX does: turned so the x arrow points down, x +16384; lying on its
// back, face to the sky, z -16384.
await test('the CodeX accelerometer reads +1 g on whichever axis points down', async () => {
  const q = Math.PI / 2
  const poses = [
    ['face up', 0, 0, [0, 0, -1]],
    ['face down', 2 * q, 0, [0, 0, 1]],
    ['x arrow down (turned right)', q, 0, [1, 0, 0]],
    ['x arrow up (turned left)', -q, 0, [-1, 0, 0]],
    ['y arrow down (bottom edge down)', 0, q, [0, 1, 0]],
    ['y arrow up (top edge down)', 0, -q, [0, -1, 0]],
    ['halfway: right and bottom edges down', q / 2, 0, [Math.SQRT1_2, 0, -Math.SQRT1_2]],
    // standing up, face to the user (about the right-hand axis), then spun a
    // quarter turn in the face's own plane, so the x arrow points up
    ['standing, face to the user', [Math.SQRT1_2, Math.SQRT1_2, 0, 0], null, [0, 1, 0]],
    ['standing, spun so the x arrow points up', [0.5, 0.5, 0.5, 0.5], null, [-1, 0, 0]],
  ]
  for (const [name, tx, ty, want] of poses) {
    const r = await runHeadless({
      kind: 'codex', seconds: 2,
      setup: (world, cx) => (Array.isArray(tx) ? cx.setOrient(tx) : cx.tilt(tx, ty)),
      source: 'from codex import *\nprint(*accel.read())',
    })
    const got = r.output.trim().split(/\s+/).map(Number)
    want.forEach((w, i) => assert.ok(Math.abs(got[i] - w * 16384) < 400, `${name}: read ${got}, want ${want.map((v) => Math.round(v * 16384))}`))
  }
})

await test('a CodeX starts upright, face to the user: +1 g on y', async () => {
  const r = await runHeadless({ kind: 'codex', seconds: 2, source: 'from codex import *\nprint(*accel.read())' })
  const [x, y, z] = r.output.trim().split(/\s+/).map(Number)
  assert.ok(Math.abs(x) < 400 && Math.abs(y - 16384) < 400 && Math.abs(z) < 400, `read ${[x, y, z]}`)
})

await test('the device modules are the CB3\'s own, on the CircuitPython layer', async () => {
  const r = await runHeadless({ source: 'import botcore, botservices, board, digitalio, busio\nprint(botcore.System.__name__, hasattr(botcore, \'__doc__\'))\nprint(board.I2C().scan())' })
  assert.equal(r.output.trim(), 'System False\n[14, 28]')
})

await test('the REPL runs commands on the simulated board', async () => {
  const env = Environment.empty()
  const world = new World(env)
  const bot = world.add(createDevice('codebot', env, world.rng.fork(), env.spawns[0]))
  const loadMicroPython = await vmLoader()
  let out = ''
  const engine = new Engine({ loadMicroPython, world, bridge: bot.bridge, files: pythonFiles(), speed: Infinity, onOutput: (b) => (out += new TextDecoder().decode(b)) })
  await engine.replInput('from botcore import *\r')
  await engine.replInput('leds.user(5); print(6 * 7)\r')
  // each step waits for what it expects (never a fixed time, which a busy
  // machine overruns)
  await until(() => /42/.test(out))
  assert.match(out, />>> /)
  assert.equal(bot.leds.user, 5)
  // a command that loops forever, then Ctrl-C
  await engine.replInput('while True:\r    pass\r\r')
  await until(() => engine.replBusy)
  await engine.replInput('\x03')
  await until(() => /KeyboardInterrupt/.test(out) && !engine.replBusy)
})

if (haveGym) {
  // The court's wood reads about 2100 to 2600 and its painted lines about
  // 1000 (as in CodeSpace's simulator), so the threshold sits between them.
  await test('gym: the line sensors see the court lines', async () => {
    const r = await runHeadless({
      env: 'gym', spawn: { x: 0.3, y: 0, heading: Math.PI / 2 },
      source: `from botcore import *
import time
motors.enable(True)
motors.run(LEFT, 60)
motors.run(RIGHT, 60)
seen = 0
for i in range(600):
    if ls.check(1500, True)[2]:
        seen += 1
    time.sleep(0.01)
print(seen)`,
    })
    const seen = Number(r.output)
    assert.ok(seen > 3 && seen < 300, `saw a line ${r.output.trim()} times in 600`)
  })
} else {
  console.log('  skip  gym tests (no built gym: node sim/tools/build-env.mjs gym)')
}

console.log('line courses')

// A follower as a student builds it from the blocks.
const FOLLOW = `from botcore import *
motors.enable(True)
while True:
    s = ls.check()
    if s[2] or (s[1] and s[3]):
        motors.run(LEFT, 40)
        motors.run(RIGHT, 40)
    elif s[1] or s[0]:
        motors.run(LEFT, 10)
        motors.run(RIGHT, 45)
    elif s[3] or s[4]:
        motors.run(LEFT, 45)
        motors.run(RIGHT, 10)
    else:
        motors.run(LEFT, 30)
        motors.run(RIGHT, 30)
`
// The share of a run the line sensors' middle spends off the tape. Over the
// gap (the gap course's 120 mm break, mid top straight) there is no tape to be
// on, so that stretch does not count: how long it takes to cross depends on
// the speed at 30%, not on following.
function offTape(r, course) {
  const floor = r.world.env.floor
  const ahead = CB3.lineSensors[2][0]
  const sensor = (p) => [p.x + ahead * Math.cos(p.heading), p.y + ahead * Math.sin(p.heading)]
  const overGap = ([x, y]) => course === 'gap' && Math.abs(x) < 0.1 && Math.abs(y - 0.5) < 0.05
  const counted = r.trace.filter((p) => !overGap(sensor(p)))
  const off = counted.filter((p) => floor.reflectance(...sensor(p), 0.03) > 0.6)
  return off.length / counted.length
}
for (const course of ['oval', 'eight', 'gap']) {
  await test(`a follower goes round the ${COURSES[course].name.toLowerCase()} and keeps to it`, async () => {
    const r = await runHeadless({ source: FOLLOW, course, env: haveGym ? 'gym' : 'empty', seconds: 20, traceEveryMs: 100 })
    assert.ok(!r.error, r.output)
    const dist = r.trace.reduce((a, p, i) => (i ? a + Math.hypot(p.x - r.trace[i - 1].x, p.y - r.trace[i - 1].y) : 0), 0)
    // 20 s at mostly 40% (0.17 m/s), less what the turns take
    assert.ok(dist > 3.0, `went ${dist.toFixed(1)} m`)
    assert.ok(offTape(r, course) < 0.03, `off the tape ${(offTape(r, course) * 100).toFixed(0)}% of the time`)
  })
}

// The stem is 19 mm wide and the sensors 9.7 mm apart, so sensors 1 and 3 sit
// on its edges, about half over tape: they read near 2300, dark by ls.check()'s
// default 1000, so three sensors see the stem.
await test('on the T it starts on the stem (a 19 mm tape under three sensors), and the crossbar reads on all five', async () => {
  const r = await runHeadless({
    course: 'tee', env: 'empty', seconds: 15,
    source: `from botcore import *\nimport time\nprint(ls.check())\nmotors.enable(True)\nmotors.run(LEFT, 50)\nmotors.run(RIGHT, 50)\nwhile not all(ls.check()):\n    time.sleep(0.005)\nmotors.enable(False)\nprint('bar')`,
  })
  assert.equal(r.error, undefined, r.output)
  const [first, last] = r.output.trim().split('\n')
  assert.equal(first, '(False, True, True, True, False)')
  assert.equal(last, 'bar')
  const sensorsY = r.device.y + CB3.lineSensors[2][0]
  assert.ok(Math.abs(sensorsY - 0.5) < 0.03, `stopped with its sensors at y ${sensorsY.toFixed(3)}`)
})

console.log('CodeAIR')

const air = (source, opts = {}) => runHeadless({ kind: 'codeair', env: 'empty', seconds: 40, traceEveryMs: 20, ...opts, source })
const PRE = 'from codeair import *\nfrom flight import *\nimport time\n'

await flightTest('take off, hold, and land, with its own motion commander', async () => {
  let top = 0
  const r = await air(PRE + 'get_data(RANGERS)\nfly.take_off(0.5)\nfly.steady(2)\nprint(round(get_data(RANGERS)[2] / 1000, 1))\nfly.land()\nfly.steady(1)', {
    setup: (w, d) => w.onTick(() => { if (w.timeUs > 6e6 && w.timeUs < 7e6) top = Math.max(top, d.z) }),
  })
  assert.equal(r.error, undefined, r.output)
  assert.equal(r.output.trim(), '0.5')
  assert.ok(Math.abs(top - 0.5) < 0.04, `held at ${top} m`)
  assert.ok(r.device.z < 0.001 && !r.device.motors, `ended at ${r.device.z} m, motors ${r.device.motors}`)
  // it waited for the estimator reset (2.1 s) before it left the floor
  assert.ok(r.trace.find((s) => s.z > 0.01).t > 2.1)
})

await flightTest('dropped, it clatters on the floor, hardest first; a landing is softer or silent', async () => {
  const r = await air('import time\ntime.sleep(2)', { seconds: 3, setup: (w, d) => { d.z = 1 } })
  const hits = r.device.hits.list
  assert.ok(hits.length >= 1 && hits.every((h) => h.kind === 'clatter'), JSON.stringify(hits))
  assert.ok(Math.abs(hits[0].speed - Math.sqrt(2 * 9.81)) < 0.4, `hit the floor at ${hits[0].speed} m/s`)
  assert.ok(hits.every((h, i) => i === 0 || h.speed < hits[i - 1].speed), 'each bounce softer')
  const landed = await air(PRE + 'fly.take_off(0.5)\nfly.steady(1)\nfly.land()\nfly.steady(1)', { seconds: 15 })
  const touch = landed.device.hits.list.filter((h) => h.kind === 'clatter')
  // its landing touches at about 1 m/s: a light tap at the sound's scale
  assert.ok(touch.every((h) => h.speed < 1.3), `landed at ${JSON.stringify(touch)}`)
})

await flightTest('the rotors whine as the motors turn: up to take off, steady in a hover, apart in a turn, silent when stopped', async () => {
  const r = await air(PRE + 'time.sleep(0.5)\nfly.take_off(0.5)\nfly.steady(1)\nfly.turn_left(90)\nfly.steady(1)\nfly.land()\ntime.sleep(1.5)')
  const pitch = (s) => s.whine.reduce((a, v) => a + v.freq, 0) / s.whine.length
  const diagonals = ({ whine: w }) => Math.abs(w[0].freq + w[2].freq - w[1].freq - w[3].freq) / 2
  const at = (t0, t1) => r.trace.filter((s) => s.t >= t0 && s.t < t1)
  assert.ok(r.trace.filter((s) => !s.motors && s.z === 0 && s.t < 1).every((s) => s.whine.length === 0), 'whined before the motors ran')
  // spawned facing +y: the turn starts when the heading leaves 90 degrees
  const turn = r.trace.find((s) => s.heading > Math.PI / 2 + 0.03).t
  const climbing = r.trace.filter((s) => s.motors && s.z > 0.1 && s.z < 0.4 && s.t < turn)
  const hover = at(turn - 0.4, turn - 0.05)
  const landing = r.trace.filter((s) => s.motors && s.z > 0.1 && s.z < 0.4 && s.t > turn)
  assert.ok(climbing.length && hover.length && landing.length)
  const mean = (ss, f) => ss.reduce((a, s) => a + f(s), 0) / ss.length
  const [up, still, down] = [mean(climbing, pitch), mean(hover, pitch), mean(landing, pitch)]
  assert.ok(Math.abs(still - AIR.whineHz) < 0.05 * AIR.whineHz, `hovers at ${still} Hz`)
  assert.ok(up > still * 1.04 && down < still * 0.96, `climbs at ${up} Hz, hovers at ${still}, sinks at ${down}`)
  assert.ok(Math.abs(mean(hover, (s) => s.whine[0].level) - 0.5) < 0.05)
  // a turn works one diagonal pair against the other
  const turning = Math.max(...at(turn, turn + 1.5).map(diagonals)), steady = Math.max(...hover.map(diagonals))
  assert.ok(turning > steady + 20, `diagonals ${turning} Hz apart in the turn, ${steady} Hz in the hover`)
  assert.equal(r.device.snapshot().whine.length, 0, 'still whining after it landed')
})

await flightTest('forward and turn go about as far as asked, with some drift', async () => {
  const r = await air(PRE + 'fly.take_off(0.4)\nfly.forward(1.0)\nfly.turn_left(90)\nfly.land()')
  const end = r.trace.at(-1)
  // spawned at the centre facing +y
  assert.ok(Math.abs(end.y - 1.0) < 0.25 && Math.abs(end.x) < 0.25, `ended at ${end.x}, ${end.y}`)
  // turn_left(90) polls for round(12.5) = 12 tenths of a second: 86.4 degrees on the drone
  const turned = ((end.heading - Math.PI / 2) * 180) / Math.PI
  assert.ok(Math.abs(turned - 86.4) < 8, `turned ${turned} degrees`)
})

await flightTest('the same seed flies the same path, bit for bit', async () => {
  const src = PRE + 'fly.take_off(0.4)\nfly.forward(0.5)\nfly.circle_left(0.3)\nfly.land()'
  const [a, b] = [await air(src), await air(src)]
  assert.deepEqual(a.trace.map((s) => [s.x, s.y, s.z]), b.trace.map((s) => [s.x, s.y, s.z]))
  const c = await air(src, { seed: 2 })
  assert.notDeepEqual(a.trace.map((s) => s.x), c.trace.map((s) => s.x))
})

await flightTest('with no setpoints for 2 s the flight controller stops the motors, and it falls', async () => {
  const r = await air(PRE + 'fly.take_off(0.8)\ntime.sleep(3)\nprint(fly.is_flying())')
  const t0 = r.trace.find((s) => s.z > 0.75).t
  const fell = r.trace.find((s) => s.t > t0 && !s.motors && s.z > 0.5)
  assert.ok(fell, 'the motors never stopped in the air')
  assert.ok(r.device.z < 0.001, `still at ${r.device.z} m`)
  assert.equal(r.output.trim(), 'True')          // the program does not know
})

await flightTest('a stop inside `with recorder:` lands it, as on the drone', async () => {
  const r = await air(PRE + 'with recorder:\n    fly.take_off(0.6)\n    while True:\n        fly.steady(1)', { seconds: 8 })
  assert.equal(r.stopped, true)
  assert.ok(r.simSeconds > 9, `ended at ${r.simSeconds} s`)
  // land() stops the motors a few centimetres up, still sinking
  assert.ok(r.device.z < 0.08 && r.device.cf.setpoint.mode === 'stop', `at ${r.device.z} m, ${r.device.cf.setpoint.mode}`)
  // it came down under control, not falling: never faster than 0.5 m/s
  let fastest = 0
  for (let i = 1; i < r.trace.length; i++) fastest = Math.max(fastest, (r.trace[i - 1].z - r.trace[i].z) / 0.02)
  assert.ok(fastest < 0.5, `fell at ${fastest} m/s`)
  assert.equal(r.device.pixels[0][0] > 0 && r.device.pixels[0][1] === 0, true)   // the recorder's red
})

await flightTest('a wall stops it, and the rangers see the room', async () => {
  // the empty room's north wall is 2 m ahead
  const r = await air(PRE + 'fly.take_off(0.5)\nfly.steady(0.5)\nprint(get_data(RANGERS))\nfly.forward(3, 0.5)\nprint(get_data(RANGERS)[0])\nfly.land()')
  const [first, second] = r.output.trim().split('\n')
  const [front, up, down] = first.replace(/[()]/g, '').split(',').map(Number)
  assert.ok(Math.abs(front - 1960) < 120, `front ${front}`)
  assert.equal(up, 32767)                        // nothing above in reach
  assert.ok(Math.abs(down - 510) < 30, `down ${down}`)
  assert.ok(Number(second) < 60, `front at the wall ${second}`)
  const far = Math.max(...r.trace.map((s) => s.y))
  assert.ok(far < 2 - 0.06 && far > 1.85, `got to ${far}`)
})

// The motion commander's safety limits: one move flies at most 5 m at any
// speed, the height target stays at or under 2 m, and a landing comes all the
// way down before the motors stop. A big room, so no wall cuts a move short.
const open = () => Environment.empty(80)
const across = (r) => Math.max(...r.trace.map((s) => Math.hypot(s.x, s.y)))
// The fastest it came down while more than 5 cm up (below that, the last
// touch after the motors stop is a drop of a centimetre or two).
const fastestFall = (r) => {
  let fastest = 0
  for (let i = 1; i < r.trace.length; i++) {
    if (r.trace[i].z > 0.05) fastest = Math.max(fastest, (r.trace[i - 1].z - r.trace[i].z) / 0.02)
  }
  return fastest
}

await flightTest('a long move stops at 5 m, at the speed asked', async () => {
  const r = await air(PRE + 'fly.take_off(0.5)\nfly.forward(50)\nfly.land()', { env: open(), seconds: 40 })
  assert.equal(r.error, undefined, r.output)
  const far = across(r)
  assert.ok(far > 4.6 && far < 5.3, `flew ${far.toFixed(2)} m`)
})

await flightTest('a long slow move stops at 5 m too', async () => {
  const r = await air(PRE + 'fly.take_off(0.5)\nfly.forward(20, 0.05)\nfly.land()', { env: open(), seconds: 115 })
  assert.equal(r.error, undefined, r.output)
  const far = across(r)
  assert.ok(far > 4.6 && far < 5.3, `flew ${far.toFixed(2)} m`)
})

await flightTest('climbs stop at the 2 m ceiling', async () => {
  const r = await air(PRE + 'fly.take_off(0.5)\nfly.up(2)\nfly.up(2)\nfly.start_up()\nfly.steady(5)\nfly.land()', { env: open(), seconds: 60 })
  assert.equal(r.error, undefined, r.output)
  const top = Math.max(...r.trace.map((s) => s.z))
  assert.ok(top < 2.1 && top > 1.9, `climbed to ${top.toFixed(2)} m`)
})

await flightTest('a landing from the ceiling comes all the way down before the motors stop', async () => {
  const r = await air(PRE + 'fly.take_off(0.5)\nfly.up(2)\nfly.land()\nfly.steady(2)', { env: open(), seconds: 40 })
  assert.equal(r.error, undefined, r.output)
  const stopped = r.trace.find((s, i) => i && r.trace[i - 1].motors && !s.motors && s.t > 3)
  assert.ok(stopped && stopped.z < 0.08, `the motors stopped at ${stopped?.z} m`)
  assert.ok(fastestFall(r) < 0.5, `fell at ${fastestFall(r).toFixed(2)} m/s`)
  assert.ok(r.device.z < 0.001, `ended at ${r.device.z} m`)
})

await flightTest('its board: LEDs, NeoPixels, buttons, speaker, battery, parameters', async () => {
  let tone = 0
  const r = await air(PRE + `leds.set(0, 200)
leds.set_status(9)
pixels.set(TOP_FRONT_LEFT, RED, 100)
print(leds.get(0), leds.get_status(), pixels.get(TOP_FRONT_LEFT))
speaker.beep(880, 100)
while not buttons.was_pressed(BTN_1):
    time.sleep(0.01)
print(buttons.is_pressed(), round(power.battery_voltage(5), 1), power.is_usb())
set_param('motorPowerSet.m1', 1234)
print(get_param('motorPowerSet.m1'), version())`, {
    inputs: [{ t: 1, fn: (w, d) => d.press(1, true) }],
    setup: (w, d) => w.onTick(() => { tone = Math.max(tone, d.tone) }),
  })
  assert.equal(r.error, undefined, r.output)
  const lines = r.output.trim().split('\n')
  assert.equal(lines[0], '200 9 (255, 0, 0)')
  assert.equal(lines[1], '(False, True) 4.1 False')
  assert.match(lines[2], /^1234 CodeAIR/)
  assert.equal(r.device.leds[7], 200)            // LED 0 is the driver's output 7
  assert.equal(tone, 880)
  assert.equal(r.device.tone, 0)
})

// What CodeAIR's flight controller firmware reports (codeair-stm32-ref):
// the values a mission compares against must come out as on the drone.
const tuples = (out) => out.trim().split('\n').map((l) => l.replace(/[()]/g, '').split(',').map(Number))

await flightTest('on the floor, its sensors read as the drone\'s firmware reports them', async () => {
  const r = await air(PRE + `time.sleep(0.5)
print(get_data(ACCEL))
print(get_data(GYRO))
print(get_data(MAG))
print(get_data(('pm.vbat', 'pm.batteryLevel', 'range.back', 'range.left', 'range.right')))
print(get_data(BAROMETER))
print(get_data(('motion.motion', 'stateEstimate.qw', 'stabilizer.pitch', 'stateEstimate.pitch')))`, { seconds: 5 })
  assert.equal(r.error, undefined, r.output)
  const [acc, gyro, mag, pm, baro, more] = tuples(r.output)
  assert.ok(Math.abs(acc[0]) < 0.1 && Math.abs(acc[1]) < 0.1 && Math.abs(acc[2] - 1) < 0.1, `accel ${acc}`)
  // raw counts, integers, a few counts of bias and noise when still
  assert.ok(gyro.every((g) => Number.isInteger(g) && Math.abs(g) < 60), `gyro ${gyro}`)
  assert.deepEqual(mag, [0, 0, 0])               // no working magnetometer
  assert.equal(pm[0].toFixed(1), '3.7')          // the power manager's constant
  assert.deepEqual(pm.slice(1), [10, 0, 0, 0])
  // baro.asl as the firmware works it from the pressure (1015.7 hPa at the sea)
  const [asl, temp, hPa] = baro
  assert.ok(Math.abs(asl - ((Math.pow(1015.7 / hPa, 0.19026) - 1) * 298.15) / 0.0065) < 0.5, `asl ${asl} at ${hPa} hPa`)
  assert.ok(hPa > 950 && hPa < 1013 && temp > 20 && temp < 28, `baro ${baro}`)
  assert.equal(more[0], 176)
  assert.ok(Math.abs(more[1] - 1) < 0.01, `qw ${more[1]}`)
  assert.equal(more[2], more[3])                 // one variable under both names
})

await flightTest('flow and gyro signs: forward is +deltaX, left is -deltaY, a left turn is +zRaw', async () => {
  const r = await air(PRE + `fly.take_off(0.4)
def sums(move):
    move()
    fly.steady(0.5)
    sx = sy = 0
    for i in range(20):
        dx, dy = get_data(FLOW)
        sx += dx
        sy += dy
        fly.steady(0.05)
    fly.stop()
    fly.steady(1)
    print(sx, sy)
sums(lambda: fly.start_forward(0.3))
sums(lambda: fly.start_left(0.3))
fly.start_turn_left(90)
fly.steady(0.5)
print(get_data(GYRO)[2])
fly.stop()
fly.land()`, { seconds: 30 })
  assert.equal(r.error, undefined, r.output)
  const [fwd, left, turn] = r.output.trim().split('\n').map((l) => l.split(' ').map(Number))
  assert.ok(fwd[0] > 40 && Math.abs(fwd[1]) < fwd[0] / 2, `forward ${fwd}`)
  assert.ok(left[1] < -40 && Math.abs(left[0]) < -left[1] / 2, `left ${left}`)
  assert.ok(Math.abs(turn[0] - 90 * 16.384) < 300, `turning left at ${turn[0]} counts`)
})

await flightTest('the rangers read at their own rates: front and up at 10 Hz, down at 40 Hz', async () => {
  const r = await air(PRE + `fly.take_off(0.5)
seen = []
for i in range(40):
    seen.append(get_data(RANGERS, rate=0.005))
    fly.steady(0.005)
fly.land()
print([len(set(s[k] for s in seen)) for k in range(3)])`, { seconds: 20 })
  assert.equal(r.error, undefined, r.output)
  // 40 reads 10 ms apart: a new reading ahead every 100 ms, below every 25 ms
  const [front, up, down] = JSON.parse(r.output.trim())
  assert.ok(front <= 6 && down >= 2 * front, `front ${front} readings, up ${up}, down ${down}`)
})

await flightTest('the motor test spins each motor as set, never flies, and is heard', async () => {
  const r = await air(PRE + `set_param('motorPowerSet.enable', 1)
set_param('motorPowerSet.m2', 18000)
time.sleep(1)
print(get_data(('motor.m1', 'motor.m2')))
set_param('motorPowerSet.m2', 0)
set_param('motorPowerSet.enable', 0)
time.sleep(1)`, { seconds: 5 })
  assert.equal(r.error, undefined, r.output)
  assert.deepEqual(tuples(r.output)[0], [0, 18000])
  // motor 2 is the front right rotor, here at half hover thrust; it never leaves the floor
  const spun = r.trace.filter((s) => s.whine.length)
  assert.ok(spun.length > 20 && r.trace.every((s) => s.z === 0 && s.whine.length <= 1), JSON.stringify(spun[0]))
  const top = Math.max(...spun.map((s) => s.whine[0].freq))
  assert.ok(Math.abs(top - AIR.whineHz * Math.sqrt(0.5) * AIR.whineDetune[1]) < 5, `whined at ${top} Hz`)
  assert.equal(r.device.snapshot().whine.length, 0)
})

await flightTest('the battery sags under the motors and runs down as it flies', async () => {
  const r = await air(PRE + `rest = power.battery_voltage(10)
fly.take_off(0.5)
fly.steady(1)
hover = power.battery_voltage(10)
fly.steady(120)
later = power.battery_voltage(10)
fly.land()
print(rest, hover, later)`, { seconds: 140 })
  assert.equal(r.error, undefined, r.output)
  const [rest, hover, later] = r.output.trim().split(' ').map(Number)
  assert.ok(rest > 4.0 && rest < 4.15, `at rest ${rest} V`)
  assert.ok(rest - hover > 0.2 && hover > 3.6, `hovering ${hover} V`)
  assert.ok(hover - later > 0.02, `two minutes later ${later} V`)
})

// Held in a hand, and the ranger card: what a student does with a drone on
// the desk (covers a ranger, slides it, tips it, turns it), read as a
// program on the drone would. The drone starts at the room's centre facing
// +y, so its front ranger looks along +y and its left is -x.
const CARD_UPRIGHT = [Math.SQRT1_2, Math.SQRT1_2, 0, 0]      // turned a quarter about x: it faces along y
const consoleTuples = (out) => [...out.matchAll(/\(\s*(-?\d+\.?\d*)\s*,\s*(-?\d+\.?\d*)\s*,\s*(-?\d+\.?\d*)\s*\)/g)].map((m) => m.slice(1, 4).map(Number))
const readAll = `def read(group):
    r = get_data(group)
    while None in r:
        r = get_data(group)
    return r
`

await flightTest('the card against each ranger reads under 2 mm, and taken away over 1000 mm', async () => {
  const card = (c) => (w, d) => d.setCard(c)
  const r = await air('from flight import *\nwhile True:\n    print(get_data(RANGERS))', {
    seconds: 8,
    inputs: [
      { t: 1, fn: card({ x: 0, y: 0, z: 0.035 }) },                          // 1 mm over the up ranger
      { t: 2, fn: card(null) },
      { t: 3, fn: card({ x: 0, y: 0.041, z: 0.017, q: CARD_UPRIGHT }) },    // 1 mm before the front one
      { t: 4, fn: card(null) },
      { t: 5, fn: (w, d) => d.hold({ z: 1.2 }) },                            // lifted high
      { t: 6, fn: card({ x: 0, y: 0, z: 1.209 }) },                          // 1 mm under the down one
      { t: 7, fn: card(null) },
    ],
  })
  // each ranger below 2 and above 1000 at some point, (0, 0, 0) ignored
  const seen = consoleTuples(r.output).filter((t) => t.some((v) => v !== 0))
  for (const k of [0, 1, 2]) {
    const vs = seen.map((t) => t[k])
    assert.ok(Math.min(...vs) < 2 && Math.max(...vs) > 1000, `ranger ${k}: ${Math.min(...vs)} to ${Math.max(...vs)}`)
  }
})

await flightTest('slid across the floor by hand, the flow sums pass -50 and +50 both ways', async () => {
  // sum the flow sensor's counts, leaving out any reading over 50 as a glitch
  const src = `from flight import *
import time
time.sleep(3)
x = y = 0
while True:
    dx, dy = get_data(FLOW)
    x += dx if abs(dx) <= 50 else 0
    y += dy if abs(dy) <= 50 else 0
    print('x=%d y=%d' % (x, y))
`
  const inputs = []
  // slide 10 cm/s: forward 15 cm, back 30, left 15, right 30 (a hand on the floor)
  const legs = [[0, 0.01], [0, -0.01], [-0.01, 0], [0.01, 0]]
  let t = 4, x = 0, y = 0
  legs.forEach(([dx, dy], i) => {
    for (let n = 0; n < (i % 2 ? 30 : 15); n++) {
      x += dx; y += dy
      const at = { x, y }
      inputs.push({ t, fn: (w, d) => d.hold(at) })
      t += 0.1
    }
  })
  const r = await air(src, { seconds: t + 1, inputs })
  const xs = [...r.output.matchAll(/x\s*=\s*(-?\d+)/g)].map((m) => Number(m[1]))
  const ys = [...r.output.matchAll(/y\s*=\s*(-?\d+)/g)].map((m) => Number(m[1]))
  assert.ok(Math.max(...xs) > 50 && Math.min(...xs) < -50, `x from ${Math.min(...xs)} to ${Math.max(...xs)}`)
  assert.ok(Math.max(...ys) > 50 && Math.min(...ys) < -50, `y from ${Math.min(...ys)} to ${Math.max(...ys)}`)
})

await flightTest('held flat, then tipped left side down, then turned: the accelerometer and gyroscope read it', async () => {
  const inputs = [
    { t: 1.2, fn: (w, d) => d.hold({ z: 0.3 }) },
    { t: 1.6, fn: (w, d) => d.hold({ roll: -0.6 }) },
  ]
  // turned by hand at about 2 rad/s, from 3.5 s
  for (let n = 0; n < 30; n++) inputs.push({ t: 3.5 + n * 0.05, fn: (w, d) => d.hold({ heading: d.held.heading + 0.1 }) })
  const r = await air(PRE + readAll + `time.sleep(1)
print(read(ACCEL))
time.sleep(1.5)
print(read(ACCEL))
print(read(GYRO))
time.sleep(1.2)
print(read(GYRO))
print(read(RANGERS)[2])`, { seconds: 8, inputs })
  assert.equal(r.error, undefined, r.output)
  const [flat, tilted, still, turning] = consoleTuples(r.output)
  assert.ok(Math.abs(flat[0]) <= 0.1 && Math.abs(flat[1]) <= 0.1 && flat[2] > 0.9, `flat ${flat}`)
  // left side down: y goes negative
  assert.ok(tilted[1] < -0.3 && tilted[2] > 0.7, `tilted ${tilted}`)
  assert.ok(still.every((g) => Number.isInteger(g) && Math.abs(g) <= 300), `held still ${still}`)
  assert.ok(turning.every(Number.isInteger) && turning[2] > 300, `turning ${turning}`)
  // tipped 0.6 rad, the down ranger reads the slant to the floor
  const down = Number(r.output.trim().split('\n').at(-1))
  assert.ok(Math.abs(down - 310 / Math.cos(0.6)) < 15, `down ranger ${down} mm`)
})

await flightTest('let go above the floor it falls; the card is no obstacle to flight', async () => {
  const r = await air(PRE + 'time.sleep(3)', {
    seconds: 3,
    inputs: [{ t: 0.5, fn: (w, d) => d.hold({ z: 0.5 }) }, { t: 1.5, fn: (w, d) => d.release() }],
  })
  assert.ok(r.trace.some((s) => s.z > 0.45), 'never lifted')
  assert.ok(r.device.z < 0.001 && r.device.hits.list.some((h) => h.kind === 'clatter'), `ended at ${r.device.z} m`)
  // a card held 0.8 m up, kept over the drone as it drifts; it flies on under it
  const over = Array.from({ length: 50 }, (_, i) => ({ t: 0.5 + i * 0.2, fn: (w, d) => d.setCard({ x: d.x, y: d.y, z: 0.8 }) }))
  const flown = await air(PRE + 'fly.take_off(0.5)\nfly.steady(1)\nprint(get_data(RANGERS)[1])\nfly.land()', { seconds: 15, inputs: over })
  assert.equal(flown.error, undefined, flown.output)
  // up: from the frame's top at 0.534 m to the card at 0.8 m
  assert.ok(Math.abs(Number(flown.output.trim()) - 266) < 30, `up ${flown.output}`)
})

console.log('rooms')

// An upright cylinder, as the rooms' table legs are: in world.json's shape.
const cylinder = (name, x, y, r, z0, z1) => ({ name, min: [x - r, y - r, z0], max: [x + r, y + r, z1], c: [x, y], r })

await test('a table leg (an upright cylinder) stops a CodeBot, and its proximity sensors see it', async () => {
  const env = new Environment({ id: 'leg', floor: null, obstacles: [cylinder('leg', 0, 0.5, 0.02, 0, 0.7)], spawns: [{ x: 0, y: 0, heading: Math.PI / 2 }] })
  const world = new World(env)
  const bot = world.add(createDevice('codebot', env, world.rng.fork(), env.spawns[0]))
  // the left sensor is 36 mm left of the centre line, so its beam meets the leg
  const d = bot.proxDistance(0)
  assert.ok(d > 0.25 && d < 0.4, `saw it at ${d} m`)
  bot.enable(true); bot.setPower(0, 60); bot.setPower(1, 60)
  world.advance(4e6)
  // stopped with its body (its collision circle, ahead of the axle) against the leg
  const front = bot.y + CB3.bodyCenter + CB3.bodyRadius
  assert.ok(bot.blocked && front > 0.47 && front < 0.49, `body front at ${front}, blocked ${bot.blocked}`)
  assert.ok(Math.abs(bot.x) < 0.02, `pushed aside to ${bot.x}`)
})

const ROOM_IDS = Object.keys(ROOMS).filter((id) => fs.existsSync(new URL(`../public/sim-assets/env/${id}/world.json`, import.meta.url)))
if (ROOM_IDS.length < Object.keys(ROOMS).length) console.log(`  skip  rooms not built: ${Object.keys(ROOMS).filter((id) => !ROOM_IDS.includes(id)).join(', ')} (npm run sim:assets)`)

for (const id of ROOM_IDS) {
  await test(`${id}: a board starts on clear floor, and every course lies on clear floor`, async () => {
    const env = await loadEnvironment(id)
    const p = CB3
    // the start: on its floor, and the body touching nothing
    const s = env.spawns[0], z = s.z ?? 0
    assert.ok(Math.abs(env.supportAt(s.x, s.y, z, p.step) - z) < 0.005, `the start is not on its floor (${z} m)`)
    const band = env.obstaclesIn(z + p.step, z + 0.5)
    const bx = s.x + p.bodyCenter * Math.cos(s.heading), by = s.y + p.bodyCenter * Math.sin(s.heading)
    const hit = band.find((o) => Math.hypot(...Environment.nearest(o, bx, by).map((v, i) => v - [bx, by][i])) < p.bodyRadius + 0.1)
    assert.ok(!hit, `the start is within 10 cm of ${hit?.name}`)
    // each course: its mat, and 15 cm round it, on one level and clear up to half a metre
    for (const [cid, c] of Object.entries(COURSES)) {
      const shape = courseShape(cid, env)
      const [x0, y0, x1, y1] = shape.mat, m = 0.15
      const near = env.obstaclesIn(shape.z + p.step, shape.z + 0.5).find((o) => {
        const qx = Math.min(Math.max(o.r ? o.c[0] : (o.min[0] + o.max[0]) / 2, x0 - m), x1 + m)
        const qy = Math.min(Math.max(o.r ? o.c[1] : (o.min[1] + o.max[1]) / 2, y0 - m), y1 + m)
        const [nx, ny] = Environment.nearest(o, qx, qy)
        return nx >= x0 - m && nx <= x1 + m && ny >= y0 - m && ny <= y1 + m
      })
      assert.ok(!near, `${c.name}: ${near?.name} is on or by the mat`)
      for (let x = x0 - m; x <= x1 + m; x += 0.05) {
        for (let y = y0 - m; y <= y1 + m; y += 0.05) {
          const g = env.supportAt(x, y, shape.z, p.step)
          assert.ok(Math.abs(g - shape.z) < 0.005, `${c.name}: the floor at (${x.toFixed(2)}, ${y.toFixed(2)}) is at ${g} m, not ${shape.z}`)
        }
      }
    }
  })

  if (id !== 'gym') {
    await test(`${id}: a follower keeps to the oval`, async () => {
      const r = await runHeadless({ source: FOLLOW, course: 'oval', env: id, seconds: 15, traceEveryMs: 100 })
      assert.ok(!r.error, r.output)
      const dist = r.trace.reduce((a, q, i) => (i ? a + Math.hypot(q.x - r.trace[i - 1].x, q.y - r.trace[i - 1].y) : 0), 0)
      assert.ok(dist > 2.4, `went ${dist.toFixed(1)} m`)
      assert.ok(offTape(r) < 0.03, `off the tape ${(offTape(r) * 100).toFixed(0)}% of the time`)
    })
  }
}

if (ROOM_IDS.includes('auditorium')) {
  await test('auditorium: a CodeBot driven off the stage sees the edge, then falls to the floor', async () => {
    const env = await loadEnvironment('auditorium')
    const world = new World(env)
    const bot = world.add(createDevice('codebot', env, world.rng.fork(), env.spawns[0]))
    const stage = bot.z
    assert.ok(stage > 0.9, `starts at ${stage} m`)
    const onStage = bot.lineRead(2)
    // 2.4 m to the front of the apron
    bot.enable(true); bot.setPower(0, 60); bot.setPower(1, 60)
    let edge = null
    while (bot.z === stage && world.timeUs < 15e6) {
      world.advance(5000)
      if (edge === null && bot.lineRead(2) > 3800) edge = { t: world.timeUs, z: bot.z }
    }
    assert.ok(edge && edge.z === stage, 'its middle line sensor never saw the edge from the stage')
    assert.ok(onStage < 3800, `on the stage it read ${onStage}, as over the edge`)
    // a fall of a meter takes a moment; it lands on the floor, on its
    // wheels or (as a real one can, from that high) on its back
    for (let i = 0; i < 60 && bot.tumble && !bot.tumble.settled; i++) world.advance(5e4)
    assert.ok(bot.z < 0.1 && (!bot.tumble || bot.tumble.settled), `fell to ${bot.z} m, falling still: ${!!bot.tumble}`)
    // on its wheels, it bumps into the stage it fell from
    if (!bot.tumble) {
      bot.setPower(0, -60); bot.setPower(1, -60)
      world.advance(3e6)
      assert.ok(bot.z < 0.01 && bot.blocked, `backing up: at ${bot.z} m, blocked ${bot.blocked}`)
    }
  })

  await flightTest('auditorium: CodeAIR takes off from the stage, holds its height above it, and lands back on it', async () => {
    let top = 0
    const r = await air(PRE + 'get_data(RANGERS)\nfly.take_off(0.5)\nfly.steady(2)\nprint(round(get_data(RANGERS)[2] / 1000, 1))\nfly.land()\nfly.steady(1)', {
      env: 'auditorium',
      setup: (w, d) => w.onTick(() => { if (w.timeUs > 6e6 && w.timeUs < 7e6) top = Math.max(top, d.z) }),
    })
    assert.equal(r.error, undefined, r.output)
    assert.equal(r.output.trim(), '0.5')
    const stage = r.world.env.spawns[0].z
    assert.ok(Math.abs(top - stage - 0.5) < 0.04, `held at ${top} m, the stage at ${stage} m`)
    assert.ok(Math.abs(r.device.z - stage) < 0.01 && !r.device.motors, `ended at ${r.device.z} m, motors ${r.device.motors}`)
  })
}

console.log('props')

// A room with nothing in it but its props, a CodeBot at the middle facing +y.
function propRoom(props) {
  const env = new Environment({ id: 'props', floor: null, obstacles: [], spawns: [{ x: 0, y: 0, heading: Math.PI / 2 }] })
  layProps(env, props.map((p, i) => newProp(p.tile, p.x, p.y, p.yaw ?? 0, `t${i}`)).map((p, i) => ({ ...p, ...props[i].set })))
  const world = new World(env)
  const bot = world.add(createDevice('codebot', env, world.rng.fork(), env.spawns[0]))
  return { env, world, bot }
}

await test('a box turned 45 degrees stops a CodeBot at its corner, and its proximity sensors see it', async () => {
  const { world, bot } = propRoom([{ tile: 'box', x: 0, y: 0.6, yaw: Math.PI / 4 }])
  const d = bot.proxDistance(0)
  assert.ok(d > 0.25 && d < 0.5, `saw it at ${d} m`)
  bot.enable(true); bot.setPower(0, 60); bot.setPower(1, 60)
  world.advance(5e6)
  // a 30 cm box turned 45 degrees: its near corner 21 cm short of its middle
  const front = bot.y + CB3.bodyCenter + CB3.bodyRadius
  assert.ok(bot.blocked && front > 0.37 && front < 0.41, `body front at ${front}, blocked ${bot.blocked}`)
})

await test('proximity sees a white box farther than a black one', async () => {
  const at = (color) => propRoom([{ tile: 'wall', x: 0, y: 0.5, set: { color, size: [0.6, 0, 0.3] } }]).bot.proxDistance(0)
  const white = at('#f4f1ea'), black = at('#2b2b2b')
  assert.ok(white > 0 && (black < 0 || black > white * 1.5), `white seen at ${white} m, black at ${black} m`)
})

await test('a ramp is climbed from its low end, nose up, and stops a CodeBot from its side', async () => {
  // its low end toward the robot: the ramp rises along its own +x, turned to +y
  const up = propRoom([{ tile: 'ramp', x: 0, y: 0.5, yaw: Math.PI / 2 }])
  up.bot.enable(true); up.bot.setPower(0, 80); up.bot.setPower(1, 80)
  let pitch = 0, top = 0
  for (let i = 0; i < 40; i++) { up.world.advance(1e5); pitch = Math.max(pitch, up.bot.snapshot().pitch ?? 0); top = Math.max(top, up.bot.z) }
  assert.ok(top > 0.05 && pitch > 0.1, `climbed to ${top} m, pitched ${pitch}`)
  const side = propRoom([{ tile: 'ramp', x: 0, y: 0.5, yaw: 0 }])
  side.bot.enable(true); side.bot.setPower(0, 80); side.bot.setPower(1, 80)
  side.world.advance(4e6)
  assert.ok(side.bot.blocked && side.bot.z < 0.01, `from the side: at ${side.bot.y}, z ${side.bot.z}`)
})

await test('a ramp\'s low end stands over the flat props, so a mat stops at its foot', async () => {
  const { RAMP_TOE } = await import('../src/sim/world/props.js')
  const { flatLift, FLAT_LAYERS } = await import('../src/sim/view/over-floor.js')
  // the top flat layer and a course's tape on it (1 mm)
  assert.ok(RAMP_TOE > flatLift(FLAT_LAYERS) + 0.001 && RAMP_TOE < CB3.step, `toe ${RAMP_TOE} m`)
  const { world } = propRoom([{ tile: 'ramp', x: 0, y: 0.5 }])
  const ramp = world.env.propObstacles.find((o) => o.ramp)
  assert.equal(ramp.min[2], RAMP_TOE)
})

await test('driven off a ledge as high as itself, a CodeBot tips over it, falls, lands and drives on', async () => {
  const env = Environment.empty(4)
  const H = 0.07
  env.setProps([{ name: 'ledge', min: [-1, -0.5, 0], max: [0, 0.5, H] }])
  const world = new World(env)
  const bot = world.add(createDevice('codebot', env, world.rng.fork(), { x: -0.3, y: 0, z: H, heading: 0 }))
  bot.enable(true); bot.setPower(0, 50); bot.setPower(1, 50)
  let off = null, down = null, light = Infinity, nose = 0, thumps = 0
  for (let i = 0; i < 4000 && !(down && !bot.tumble); i++) {
    world.advance(1000)
    const s = bot.snapshot()
    thumps += s.hits.filter((h) => h.kind === 'thump').length
    if (bot.tumble && off === null) off = world.timeUs
    if (off === null) continue
    light = Math.min(light, bot.accelRead()[2] / CB3.accelPerG)
    nose = Math.min(nose, s.pitch)
    if (down === null && s.z < 0.005 && Math.abs(s.pitch) < 0.2) down = world.timeUs
  }
  // over the edge once its centre of mass is (about a centimetre ahead of its axle)
  assert.ok(off !== null, 'never went over')
  assert.ok(nose < -0.3, `nose down at most ${nose} rad`)
  assert.ok(light < 0.3, `weighed ${light} g at the least, falling`)
  assert.ok(thumps > 0, 'landed without a sound')
  const t = (down - off) / 1e6
  assert.ok(t > 0.12 && t < 1.5, `down on its wheels ${t} s after going over`)
  assert.ok(!bot.tumble && bot.z < 0.005, `resting at ${bot.z} m`)
  const x = bot.x
  world.advance(5e5)
  assert.ok(bot.x > x + 0.05, `drove on from ${x} to ${bot.x}`)
})

await test('off a low step, 12 to 25 mm, a CodeBot comes down onto its wheels and drives on at once', async () => {
  for (const [H, power] of [[0.012, 30], [0.015, 30], [0.02, 30], [0.025, 40]]) {
    const env = Environment.empty(4)
    env.setProps([{ name: 'step', min: [-1, -0.5, 0], max: [0, 0.5, H] }])
    const world = new World(env)
    const bot = world.add(createDevice('codebot', env, world.rng.fork(), { x: -0.2, y: 0, z: H, heading: 0 }))
    bot.enable(true); bot.setPower(0, power); bot.setPower(1, power)
    let off = null, tumbled = 0
    for (let i = 0; i < 3000; i++) {
      world.advance(1000)
      if (bot.tumble) { tumbled++; off ??= world.timeUs }
    }
    assert.ok(off !== null && tumbled < 600, `${H * 1000} mm at ${power}: falling ${tumbled} ms`)
    assert.ok(!bot.tumble && bot.z < 0.002 && bot.x > 0.08, `${H * 1000} mm at ${power}: at ${bot.x} m, ${bot.z} m up`)
  }
})

await test('the world\'s arc tangent, from exact operations, agrees with Math.atan2 to 1e-12 all round', async () => {
  const { atan2 } = await import('../src/sim/world/fmath.js')
  for (let i = 0; i < 720; i++) {
    const a = (i / 720) * 2 * Math.PI - Math.PI + 1e-3
    for (const r of [1e-3, 1, 50]) {
      const y = r * Math.sin(a), x = r * Math.cos(a)
      assert.ok(Math.abs(atan2(y, x) - Math.atan2(y, x)) < 1e-12, `at ${a}`)
    }
  }
  assert.equal(atan2(0, -1), Math.PI)
  assert.equal(atan2(0, 0), 0)
})

await test('a CodeAIR over a ramp, above its slope there, is not pulled down onto it', async () => {
  const { world } = propRoom([{ tile: 'ramp', x: 0, y: 0.5, set: { size: [0.6, 0.3, 0.3] } }])
  const env = world.env
  const air = world.add(createDevice('codeair', env, world.rng.fork(), { x: -0.25, y: 0.5, heading: 0 }))
  air.z = 0.15
  air.collide()
  assert.ok(Math.abs(air.z - 0.15) < 1e-9, `moved to ${air.z}`)
})

await test('a card flat on the floor is its color to the line sensors; standing, it stops a CodeBot', async () => {
  const flat = propRoom([{ tile: 'card', x: 0, y: 0.5, set: { tilt: 0, size: [0.3, 0.2, 0], color: '#1a1a1a' } }])
  const on = flat.env.floor.reflectance(0, 0.5, 0.01), off = flat.env.floor.reflectance(0, 0.2, 0.01)
  assert.ok(on < 0.15 && off > on + 0.2, `read ${on} on the card, ${off} beside it`)
  const stand = propRoom([{ tile: 'card', x: 0, y: 0.5 }])
  stand.bot.enable(true); stand.bot.setPower(0, 60); stand.bot.setPower(1, 60)
  stand.world.advance(5e6)
  assert.ok(stand.bot.blocked && stand.bot.y < 0.5, `ran on to ${stand.bot.y}`)
})

await flightTest('a CodeAIR flies through a hoop in line with it, and is stopped by one that is not', async () => {
  // a 60 cm hoop across its path, at 0.9 m; its middle at h
  const fly = (h) => air(PRE + 'fly.take_off(0.8)\nfly.forward(1.6)\nfly.land()', { props: [{ ...newProp('hoop', 0.05, 0.9, Math.PI / 2), size: [0.6, 0, h] }] })
  const through = await fly(0.8)
  assert.ok(through.trace.at(-1).y > 1.3, `ended at y ${through.trace.at(-1).y}`)
  // the ring's bottom at its height: it meets the tube and goes no farther
  const blocked = await fly(0.8 + 0.285)
  assert.ok(blocked.trace.every((s) => s.y < 0.92), `got to y ${Math.max(...blocked.trace.map((s) => s.y))}`)
})

await test('a CodeAIR starts on the first helipad, a CodeBot on the first line course', async () => {
  const props = [newProp('box', 1, 1), newProp('helipad', 0.5, -0.4, 0.3), newProp('oval', -1, 0)]
  const a = await runHeadless({ kind: 'codeair', env: 'empty', seconds: 0.1, source: 'pass', props })
  assert.ok(Math.abs(a.device.x - 0.5) < 0.01 && Math.abs(a.device.y + 0.4) < 0.01, `CodeAIR at ${a.device.x}, ${a.device.y}`)
  const b = await runHeadless({ kind: 'codebot', env: 'empty', seconds: 0.1, source: 'pass', props })
  assert.ok(Math.abs(b.device.x - (-1 - 0.3)) < 0.01 && Math.abs(b.device.y + 0.5) < 0.01, `CodeBot at ${b.device.x}, ${b.device.y}`)
})

await test('the printed helipad is round: rays and the floor past its edge miss it; Cody is a card as printed', async () => {
  const helipad = newProp('helipad', 0, 0.5)
  assert.deepEqual(helipad.size.slice(0, 2), PICTURE_PRESETS.helipad.size)
  const { env } = propRoom([{ tile: 'helipad', x: 0, y: 0.5, set: { color: '#111111' } }])
  const r = PICTURE_PRESETS.helipad.size[0] / 2
  // straight down onto its middle, and onto a corner of the square round it
  const down = (x, y) => rayCard(env.cards[0], [x, y, 0.5], [0, 0, -1])
  assert.ok(Number.isFinite(down(0, 0.5)))
  assert.equal(down(r * 0.9, 0.5 + r * 0.9), Infinity)
  assert.ok(env.floor.reflectance(0, 0.5, 0.005) < 0.1, 'its middle reads dark')
  assert.ok(env.floor.reflectance(r * 0.9, 0.5 + r * 0.9, 0.005) > 0.4, 'its corner reads the floor')
  // a picture with see-through corners: the floor shows there
  const picture = { width: 2, height: 2, data: new Uint8Array([20, 20, 20, 20]), alpha: new Uint8Array([0, 255, 255, 255]) }
  env.floor.clear()
  env.floor.addTurnedMat(0, 0.5, 0.1, 0.1, 0, 0.5, picture)
  assert.ok(env.floor.reflectance(-0.05, 0.55, 0.001) > 0.4, 'the clear corner reads the floor')
  assert.ok(env.floor.reflectance(0.05, 0.45, 0.001) < 0.1)
  const cody = newProp('cody', 0, 0)
  assert.deepEqual(cody.size.slice(0, 2), PICTURE_PRESETS.cody.size)
  assert.equal(cody.image, 'preset:cody')
  assert.equal(readLayout({ format: 1, props: [cody] }).props[0].image, 'preset:cody')
})

await test('a layout read back is cleaned: unknown kinds dropped, sizes clamped, a course still loads by name', async () => {
  const list = readLayout({ format: 1, props: [{ kind: 'box', x: 0, y: 0, size: [9, 0.3, 0.3] }, { kind: 'dragon' }, { kind: 'card', image: 'javascript:alert(1)', text: 'x'.repeat(200) }, { kind: 'oval', x: 0, y: 0 }] }).props
  assert.deepEqual(list.map((p) => p.kind), ['box', 'card', 'oval'])
  // crafted records are dropped or cleaned, never thrown on
  const odd = readLayout({ format: 1, props: [{ kind: 'constructor' }, { kind: 'toString' }, { kind: 'box', color: ['#aabbcc'] }, { kind: 'card', textColor: ['#000000'], textBg: {} }] }).props
  assert.deepEqual(odd.map((p) => p.kind), ['box', 'card'])
  assert.equal(odd[0].color, PROP_KINDS.box.color)
  assert.equal(list[0].size[0], PROP_KINDS.box.dims[0][2])
  assert.equal(list[1].image, undefined)
  assert.ok(list[1].text.length <= 80)
})

// The models' impostors the moving props need (public/sim-assets/props/props.json, as built)
const MODELS = {
  ball: { size: [0.066, 0.066, 0.066], impostors: [{ c: [0, 0], r: 0.033, min: [-0.033, -0.033, 0], max: [0.033, 0.033, 0.066] }] },
  bottle: { size: [0.0734, 0.0734, 0.2215], impostors: [{ min: [-0.0359, -0.0359, 0.0018], max: [0.0359, 0.0359, 0.2201], c: [0, 0], r: 0.0359 }], cog: 0.1 },
  balloon: { size: [0.204, 0.2008, 0.2652], impostors: [{ min: [-0.0991, -0.1004, 0.0595], max: [0.1017, 0.1004, 0.2603] }], spheres: [{ c: [0.0013, 0, 0.1599], r: 0.1004 }, { c: [0.0013, 0, 0.1162], r: 0.0851 }, { c: [-0.0002, -0.0007, 0.0672], r: 0.0536 }] },
}
function moverRoom(props) {
  const env = new Environment({ id: 'props', floor: null, obstacles: [], spawns: [{ x: 0, y: 0, heading: Math.PI / 2 }] })
  layProps(env, props.map((p, i) => ({ ...newProp(p.tile, p.x, p.y, p.yaw ?? 0, `t${i}`), ...p.set })), { models: MODELS })
  const world = new World(env)
  const bot = world.add(createDevice('codebot', env, world.rng.fork(), env.spawns[0]))
  return { env, world, bot, at: (id) => world.snapshot().movers?.find((m) => m.id === id) }
}
// CodeAIR held still in the air, its rotors at hover
const hovering = (x, y, z) => ({ kind: 'codeair', x, y, z, vx: 0, vy: 0, vz: 0, rotors: [1, 1, 1, 1], p: AIR })

await test('a shape\'s mass and Immovable are kept in a saved layout; old shapes stay put, old things move', async () => {
  const box = { ...newProp('box', 0, 0.5, 0, 'b'), mass: 0.25, immovable: false }
  const [back] = readLayout({ format: 1, props: [box] }).props
  assert.equal(back.mass, 0.25)
  assert.equal(back.immovable, false)
  assert.ok(propMoves(back))
  // clamped, and a mass that is no number is dropped: its default again
  const odd = readLayout({ format: 1, props: [{ kind: 'box', x: 0, y: 0, mass: 1e6 }, { kind: 'cylinder', x: 0, y: 0, mass: 'heavy', immovable: 'yes' }] }).props
  assert.equal(odd[0].mass, MASS_RANGE[1])
  assert.equal(odd[1].mass, undefined)
  assert.equal(odd[1].immovable, undefined)
  // saved before props had a mass: shapes immovable, the tennis ball movable
  const old = readLayout({ format: 1, props: [{ kind: 'box', x: 0, y: 0 }, { kind: 'ramp', x: 0, y: 0 }, { kind: 'ball', x: 0, y: 0 }] }).props
  assert.deepEqual(old.map(propMoves), [false, false, true])
  // new: a ramp stays put, a cube moves; a default mass from its size
  assert.equal(propMoves(newProp('ramp', 0, 0)), false)
  assert.equal(propMoves(newProp('box', 0, 0)), true)
  const cube = newProp('box', 0, 0)
  assert.ok(Math.abs(propMass(cube) - cube.size[0] * cube.size[1] * cube.size[2] * 100) < 1e-9, `${propMass(cube)} kg`)
  assert.ok(propMass(newProp('ball', 0, 0)) > 0.015 && propMass(newProp('ball', 0, 0)) < 0.03)
})

await test('a CodeBot pushes a tennis ball, and it rolls on', async () => {
  const { world, bot, at } = moverRoom([{ tile: 'ball', x: 0, y: 0.3 }])
  bot.enable(true); bot.setPower(0, 50); bot.setPower(1, 50)
  world.advance(2e6)
  bot.setPower(0, 0); bot.setPower(1, 0)
  const pushed = at('t0')
  assert.ok(!bot.blocked, 'the ball blocked it')
  assert.ok(pushed.y > 0.4 && Math.abs(pushed.x) < 0.1, `ball at ${pushed.x}, ${pushed.y}`)
  world.advance(5e5)
  assert.ok(at('t0').y > pushed.y + 0.02, `rolled on from ${pushed.y} to ${at('t0').y}`)
})

await test('a CodeBot pushes a light box, and a heavy or immovable one stops it', async () => {
  const run = (set) => {
    const { world, bot, at } = moverRoom([{ tile: 'box', x: 0, y: 0.4, set }])
    bot.enable(true); bot.setPower(0, 60); bot.setPower(1, 60)
    world.advance(3e6)
    return { bot, box: at('t0') }
  }
  const light = run({ mass: 0.05, immovable: false, size: [0.1, 0.1, 0.1] })
  assert.ok(!light.bot.blocked && light.box.y > 0.6, `light box at ${light.box?.y}`)
  const heavy = run({ mass: 20, immovable: false, size: [0.1, 0.1, 0.1] })
  assert.ok(heavy.bot.blocked && Math.abs(heavy.box.y - 0.4) < 0.01, `heavy box at ${heavy.box?.y}, blocked ${heavy.bot.blocked}`)
  const fixed = run({ immovable: true, size: [0.1, 0.1, 0.1] })
  assert.ok(fixed.bot.blocked && fixed.box === undefined, 'an immovable box is no mover')
})

await test('CodeAIR\'s downdraft: its thrust\'s momentum straight down, then a thin layer out along the floor; it scatters balloons', async () => {
  // a 55 g CodeAIR hovering: 4.8 m/s through its four 28 mm rotors
  // (momentum theory), its stream twice that below, fastest in its middle
  const v = Math.sqrt((0.055 * 9.81) / (2 * 1.2 * 4 * Math.PI * 0.028 ** 2))
  assert.ok(Math.abs(v - 4.78) < 0.01, `${v} m/s through the disks`)
  assert.equal(AIR.mass, 0.055)
  const fan = [{ x: 0, y: 0, z: 0.3, v, floor: 0 }]
  const under = -airAt(fan, 0, 0, 0.2, null)[2]
  assert.ok(under > 7 && under < 2 * Math.SQRT2 * v, `${under} m/s 10 cm under it`)
  // out along the floor: fastest about a jet's width out, then slowing near
  // r^-1.1 (here r^-1.125, and fading to nothing 1.5 m out)
  const out = (r, z = 0.003) => airAt(fan, r, 0, z, null)[0]
  assert.ok(out(0.2) > out(0.1) && out(0.2) > out(0.3), `${out(0.1)}, ${out(0.2)}, ${out(0.3)} m/s 10, 20, 30 cm out`)
  const fall = out(0.6) / out(0.3), edge = ((1 - 0.36 / 2.25) / (1 - 0.09 / 2.25)) ** 2
  assert.ok(Math.abs(fall / edge - 2 ** -1.125) < 0.01, `${fall} from 30 to 60 cm`)
  // a thin layer: half as fast about 0.09 r up
  assert.ok(out(0.2, 0.05) < 0.1 * out(0.2, 0.01), `${out(0.2, 0.01)} m/s 1 cm up, ${out(0.2, 0.05)} at 5 cm`)
  const far = airAt(fan, 2, 0, 0.1, null)
  assert.ok(Math.abs(far[0]) + Math.abs(far[1]) + Math.abs(far[2]) < 1e-3, `${far} m/s 2 m away`)
  const { env } = moverRoom([{ tile: 'balloon', x: -0.3, y: 0 }, { tile: 'balloon', x: 0, y: 0.35 }])
  const before = env.movers.snapshot()
  const air = hovering(0, 0, 0.2)
  for (let t = 0; t < 3000; t++) env.movers.step(0.001, [air])
  const after = env.movers.snapshot()
  for (const i of [0, 1]) {
    const r0 = Math.hypot(before[i].x, before[i].y), r1 = Math.hypot(after[i].x, after[i].y)
    assert.ok(r1 > r0 + 0.1, `balloon ${i} from ${r0} m to ${r1} m`)
  }
})

await test('a big, light prop stays sound: under CodeAIR, against a CodeBot, overlapping one at the start', async () => {
  const ok = (env) => env.movers.snapshot().every((m) => [m.x, m.y, m.z, ...m.q].every(Number.isFinite))
  const sheet = moverRoom([{ tile: 'box', x: 0, y: 0.5, set: { mass: 0.001, immovable: false, size: [1, 1, 0.01] } }])
  const air = hovering(0, 0.5, 0.1)
  for (let t = 0; t < 500; t++) sheet.env.movers.step(0.001, [air])
  assert.ok(ok(sheet.env), JSON.stringify(sheet.env.movers.snapshot()))
  const over = moverRoom([{ tile: 'box', x: 0, y: 0.05, set: { mass: 0.001, immovable: false, size: [0.3, 0.3, 0.3] } }])
  over.bot.enable(true); over.bot.setPower(0, 60); over.bot.setPower(1, 60)
  over.world.advance(1e6)
  assert.ok(ok(over.env), JSON.stringify(over.env.movers.snapshot()))
})

await test('a ball pushed into a wall rides up on CodeBot\'s low nose, and stays on its side of the wall', async () => {
  const env = new Environment({ id: 'props', floor: null, obstacles: [{ name: 'wall', min: [-1, 0.6, 0], max: [1, 0.7, 0.3] }], spawns: [{ x: 0, y: 0, heading: Math.PI / 2 }] })
  layProps(env, [newProp('ball', 0, 0.4, 0, 'b')], { models: MODELS })
  const world = new World(env)
  const bot = world.add(createDevice('codebot', env, world.rng.fork(), env.spawns[0]))
  bot.enable(true); bot.setPower(0, 60); bot.setPower(1, 60)
  world.advance(4e6)
  // the board's front edge is 4 mm off the floor, under the ball's middle:
  // pressed to the wall, the ball goes up onto it, and the robot stops at the wall
  const [x, y, z] = env.movers.bodies[0].p
  assert.ok(bot.blocked && bot.y < 0.6, `robot at ${bot.y}, blocked ${bot.blocked}`)
  assert.ok(y < 0.6 - 0.03 && z > 0.04 && Math.abs(x) < 0.05, `ball's middle at ${x}, ${y}, ${z}`)
})

await test('a ball put on a box rests on its top; props laid overlapping come apart gently', async () => {
  const on = moverRoom([{ tile: 'box', x: 0, y: 0.5, set: { immovable: true, size: [0.3, 0.3, 0.3] } }, { tile: 'ball', x: 0, y: 0.5 }])
  const ball = on.env.movers.bodies[0]
  assert.ok(Math.abs(ball.p[2] - 0.333) < 0.002, `its middle ${ball.p[2]} m up`)
  let fastest = 0
  const air = hovering(0, 0.5, 0.6)
  for (let t = 0; t < 2000; t++) { on.env.movers.step(0.001, [air]); fastest = Math.max(fastest, Math.sqrt(ball.v[0] ** 2 + ball.v[1] ** 2 + ball.v[2] ** 2)) }
  assert.ok(fastest < 2, `moved at up to ${fastest} m/s`)
  // on a box that moves too, and it stays on top
  const both = moverRoom([{ tile: 'box', x: 0, y: 0.5, set: { immovable: false, size: [0.3, 0.3, 0.3] } }, { tile: 'ball', x: 0, y: 0.5 }])
  const [box2, ball2] = both.env.movers.bodies
  assert.ok(ball2.p[2] > 0.32, `the ball's middle ${ball2.p[2]} m up`)
  both.env.movers.bodies.forEach((b) => b.wakeUp())
  for (let t = 0; t < 2000; t++) both.env.movers.step(0.001, [])
  assert.ok(ball2.p[2] > 0.32 && box2.p[2] > 0.14, `ball at ${ball2.p[2]} m, box at ${box2.p[2]} m`)
  // laid overlapping, two come apart gently
  const two = moverRoom([{ tile: 'ball', x: 0, y: 0.5 }, { tile: 'ball', x: 0.06, y: 0.5 }])
  two.env.movers.bodies.forEach((b) => b.wakeUp())
  fastest = 0
  for (let t = 0; t < 2000; t++) { two.env.movers.step(0.001, []); for (const b of two.env.movers.bodies) fastest = Math.max(fastest, Math.sqrt(b.v[0] ** 2 + b.v[1] ** 2 + b.v[2] ** 2)) }
  assert.ok(fastest < 1, `came apart at up to ${fastest} m/s`)
})

await test('woken at rest, light props with flat bases settle and sleep', async () => {
  for (const [tile, set] of [['bottle', {}], ['box', { mass: 0.001, immovable: false, size: [0.1, 0.1, 0.1] }], ['cylinder', { mass: 0.001, immovable: false }]]) {
    const { env } = moverRoom([{ tile, x: 0, y: 0.5, set }])
    const b = env.movers.bodies[0]
    b.wakeUp()
    let fastest = 0
    for (let t = 0; t < 3000; t++) { env.movers.step(0.001, []); fastest = Math.max(fastest, Math.sqrt(b.v[0] ** 2 + b.v[1] ** 2 + b.v[2] ** 2)) }
    assert.ok(fastest < 0.05 && b.asleep, `${tile}: up to ${fastest} m/s, asleep ${b.asleep}`)
  }
})

await test('a heavy box set on a tennis ball rests on it; a prop whose support is taken away falls', async () => {
  const { env } = moverRoom([{ tile: 'ball', x: 0, y: 0.5 }, { tile: 'box', x: 0, y: 0.5, set: { immovable: false, mass: 2, size: [0.1, 0.1, 0.1] } }])
  const [ball, box] = env.movers.bodies
  // the box (bigger) is laid first, the ball on it: put the ball under it instead
  ball.spec.place.z = 0; ball.reset(); box.spec.place.z = 0.066; box.reset()
  env.movers.bodies.forEach((b) => b.wakeUp())
  for (let t = 0; t < 1000; t++) env.movers.step(0.001, [])
  assert.ok(ball.p[2] > 0.03, `the ball pressed to ${ball.p[2]} m`)
  const props = [{ ...newProp('box', 0, 0.5, 0, 'x'), immovable: true, size: [0.3, 0.3, 0.3] }, newProp('ball', 0, 0.5, 0, 'b')]
  const room = new Environment({ id: 'props', floor: null, obstacles: [], spawns: [{ x: 0, y: 0, heading: Math.PI / 2 }] })
  layProps(room, props, { models: MODELS })
  layProps(room, [props[1]], { models: MODELS })
  for (let t = 0; t < 1500; t++) room.movers.step(0.001, [])
  assert.ok(room.movers.bodies[0].p[2] < 0.04, `left at ${room.movers.bodies[0].p[2]} m`)
})

await test('pinned against a wall, a prop holds a CodeBot steadily: no shuffling, no more thumps', async () => {
  const env = new Environment({ id: 'props', floor: null, obstacles: [{ name: 'wall', min: [-1, 0.6, 0], max: [1, 0.7, 0.3] }], spawns: [{ x: 0, y: 0, heading: Math.PI / 2 }] })
  layProps(env, [{ ...newProp('box', 0, 0.45, 0, 'b'), mass: 0.05, immovable: false, size: [0.1, 0.1, 0.1] }], { models: MODELS })
  const world = new World(env)
  const bot = world.add(createDevice('codebot', env, world.rng.fork(), env.spawns[0]))
  bot.enable(true); bot.setPower(0, 60); bot.setPower(1, 60)
  world.advance(2e6)
  let flips = 0, pinned = env.movers.bodies[0].obstacle.pinned
  const n0 = bot.hits.n
  const y0 = bot.y
  let lo = y0, hi = y0
  for (let t = 0; t < 3000; t++) {
    world.advance(1000)
    const now = env.movers.bodies[0].obstacle.pinned
    if (now !== pinned) { flips++; pinned = now }
    lo = Math.min(lo, bot.y); hi = Math.max(hi, bot.y)
  }
  assert.ok(pinned && flips === 0, `pinned ${pinned}, flipped ${flips} times`)
  const thumps = bot.hits.n - n0
  assert.ok(hi - lo < 0.002 && thumps === 0, `shuffled ${hi - lo} m, thumped ${thumps} times`)
})

await test('a balloon set lighter than the air it holds still rests on the floor', async () => {
  const { env } = moverRoom([{ tile: 'balloon', x: 0, y: 0.5, set: { mass: 0.001 } }])
  env.movers.wake([], [])
  env.movers.bodies[0].wakeUp()
  for (let t = 0; t < 3000; t++) env.movers.step(0.001, [])
  // its centre of mass no higher than it is from the floor lying down
  const c = env.movers.bodies[0].p[2]
  assert.ok(c < 0.15, `its middle ${c} m up`)
})

await test('laid again while the world runs, a moving prop that was not changed stays where it got to', async () => {
  const props = [{ ...newProp('ball', 0, 0.3, 0, 'b') }, { ...newProp('box', 1, 1, 0, 'x'), immovable: true }]
  const env = new Environment({ id: 'props', floor: null, obstacles: [], spawns: [{ x: 0, y: 0, heading: Math.PI / 2 }] })
  layProps(env, props, { models: MODELS })
  const world = new World(env)
  const bot = world.add(createDevice('codebot', env, world.rng.fork(), env.spawns[0]))
  bot.enable(true); bot.setPower(0, 50); bot.setPower(1, 50)
  world.advance(2e6)
  const y = world.snapshot().movers[0].y
  assert.ok(y > 0.4, `pushed to ${y}`)
  layProps(env, [props[0], { ...props[1], color: '#123456' }], { models: MODELS })
  assert.equal(env.movers.snapshot()[0].y, y)
  layProps(env, [{ ...props[0], x: 0.5 }, props[1]], { models: MODELS })
  assert.equal(env.movers.snapshot()[0].x, 0.5)
})

await test('moving props move the same way every run', async () => {
  const run = () => {
    const { env } = moverRoom([{ tile: 'ball', x: 0.05, y: 0.02 }, { tile: 'balloon', x: -0.2, y: 0.1 }, { tile: 'bottle', x: 0.1, y: -0.1 }])
    const air = hovering(0, 0, 0.3)
    for (let t = 0; t < 2000; t++) env.movers.step(0.001, [air])
    return JSON.stringify(env.movers.snapshot())
  }
  assert.equal(run(), run())
})

console.log('realism')

await test('Auto realism steps down when frames lag, up when they are comfortably fast, and settles without flapping', async () => {
  const auto = new AutoRealism('medium')
  for (let i = 0; i < WARMUP; i++) auto.measure(5)
  assert.equal(auto.level, 'medium', 'the first seconds (the room loading, shaders compiling) are not counted')
  for (let i = 0; i < 8; i++) auto.measure(60)
  assert.equal(auto.level, 'high', 'eight fast seconds at Medium')
  auto.measure(20)
  assert.equal(auto.level, 'high', 'one slow second is not enough')
  auto.measure(20)
  assert.equal(auto.level, 'medium', 'two slow seconds')
  for (let i = 0; i < 60; i++) auto.measure(60)
  assert.equal(auto.level, 'medium', 'went back up to a level it came down from')
  auto.measure(10); auto.measure(10)
  assert.equal(auto.level, 'low')
  for (let i = 0; i < 20; i++) auto.measure(30)
  assert.equal(auto.level, 'low', 'Low at its cap of 30 may not climb to a level it left')
  const fresh = new AutoRealism('low')
  for (let i = 0; i < WARMUP + 8; i++) fresh.measure(29)
  assert.equal(fresh.level, 'medium', 'Low running at its cap climbs')
})

await test('Auto starts from the graphics chip', async () => {
  assert.equal(guessLevel('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)'), 'low', 'drawn in software')
  assert.equal(guessLevel('ANGLE (ARM, Mali-G72, OpenGL ES 3.2)'), 'medium', 'a Chromebook')
  assert.equal(guessLevel('ANGLE (Intel, Intel(R) UHD Graphics 600, OpenGL 4.6)'), 'medium', 'an older Intel chip')
  assert.equal(guessLevel('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics, D3D11)'), 'high', 'a recent laptop')
  assert.equal(guessLevel('ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)'), 'high', 'a MacBook Air')
  assert.equal(guessLevel('ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Max, Unspecified Version)'), 'ultra', 'a MacBook Pro')
  assert.equal(guessLevel('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)'), 'ultra', 'a graphics card')
  assert.equal(guessLevel(''), 'medium', 'a chip that says nothing')
})

await test('a lit NeoPixel keeps the colour the program set, bright or dim', async () => {
  const light = new Light(new THREE.MeshStandardMaterial({ color: 0xf4ebb8, transparent: true, opacity: 0.8 }),
    new THREE.Sprite(new THREE.SpriteMaterial()))
  // what the screen shows of the lit body (it is not tone mapped): its
  // emission in sRGB, as a hue and saturation
  const seen = () => ({
    c: light.mat.emissive.getRGB({}, THREE.SRGBColorSpace),
    hsl: light.mat.emissive.getHSL({}, THREE.SRGBColorSpace),
  })
  const want = (r, g, b) => new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace).getHSL({}, THREE.SRGBColorSpace)
  // At full (emissive 1) the very colour; hotter (the default look's emissive
  // past 1, led.js hot) the same hue, lighter, toward white.
  const full = { ...LOOKS.codebot, emissive: 1 }
  for (const [name, rgb] of Object.entries({ ORANGE: [255, 165, 0], PURPLE: [0x6a, 0x0d, 0xad], RED: [255, 0, 0], BLUE: [0, 0, 255] })) {
    for (const [scale, look] of [[1, full], [0.1, full], [1, LOOKS.codebot]]) {
      light.look = look
      light.rgb(...rgb.map((v) => Math.round(v * scale)))
      const { c, hsl } = seen()
      const w = want(...rgb)
      assert.ok(Math.abs(hsl.h - w.h) < 0.02, `${name} at ${scale}, emissive ${look.emissive}: hue ${hsl.h.toFixed(3)}, want ${w.h.toFixed(3)}`)
      if (look === full) assert.ok(hsl.s > 0.95 * w.s, `${name} at ${scale}: saturation ${hsl.s.toFixed(3)}, want ${w.s.toFixed(3)}`)
      else assert.ok(hsl.l > w.l, `${name} hotter: lightness ${hsl.l.toFixed(3)}, want more than ${w.l.toFixed(3)}`)
      assert.ok(Math.max(c.r, c.g, c.b) <= 1 + 1e-6, `${name}: driven past full, a channel clips`)
      assert.equal(light.mat.color.getHex(), 0, 'nothing pale under the light')
      assert.equal(light.mat.toneMapped, false)
      assert.ok(light.halo.material.color.equals(light.color), 'the glow is the same colour')
      assert.notEqual(light.halo.material.blending, THREE.AdditiveBlending, 'the glow tints, it does not add up to white')
    }
  }
  light.rgb(0, 0, 0)
  assert.equal(light.mat.color.getHex(), 0xf4ebb8, 'off, the lens again')
  assert.equal(light.halo.visible, false)
})

await test("a board's NeoPixels have a look of their own, apart from its LEDs", async () => {
  for (const board of ['codex', 'codeair']) {
    const leds = LOOKS[board], pixels = LOOKS[`${board}-neopixels`]
    assert.ok(pixels && pixels !== leds, `${board}: a NeoPixel look of its own`)
    assert.deepEqual(Object.keys(pixels), Object.keys(leds), `${board}: the same numbers to tune`)
    const was = pixels.glow
    leds.glow += 1
    assert.equal(pixels.glow, was, `${board}: tuning the LEDs leaves the NeoPixels as they were`)
    leds.glow -= 1
  }
})

await test("an LED's lens turns with its part on the board", async () => {
  const frame = new THREE.Group()
  frame.rotation.y = Math.PI / 2            // a figure's model frame, itself turned
  const part = (deg, w = 0.0035, l = 0.0035) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.001, l))
    m.rotation.y = (deg * Math.PI) / 180
    m.position.set(0.04, 0.017, -0.03)
    frame.add(m)
    return (yawIn(frame, m) * 180) / Math.PI
  }
  const near = (got, want) => assert.ok(Math.abs(got - want) < 0.01, `${got} for ${want}`)
  near(part(34), 34)
  near(part(-34), -34)
  near(part(56), -34)                       // a square repeats every quarter turn
  near(part(0, 0.0016, 0.0008), 0)
  near(part(90, 0.0016, 0.0008), 0)
})

console.log('in words, for a screen reader')

await test('a board described: where, which way, what it is doing; and what changed', async () => {
  const bot = { kind: 'codebot', x: 0.32, y: -1.04, z: 0, heading: Math.PI / 2, leds: { user: 0b101 }, tone: 440, blocked: false }
  const text = describe(bot, { room: 'classroom', motion: 'moving' })
  assert.match(text, /^Simulated CodeBot in the classroom, about 0\.3 m east and 1\.0 m south of the room's middle, facing north, driving forward\./)
  assert.match(text, /2 of 8 user lights on\. Its speaker plays 440 hertz\./)
  assert.equal(compass(-Math.PI / 2), 'south')
  assert.equal(compass(3 * Math.PI / 4 + 0.1), 'north-west')
  assert.equal(change(bot, { ...bot, blocked: true }, 'moving', 'still'), 'Bumped into something.')
  assert.equal(change({ ...bot, z: 0.97 }, bot, 'moving', 'moving'), 'Fell off the edge.')
  assert.equal(change(bot, bot, 'moving', 'still'), 'Stopped.')
  assert.equal(change(bot, bot, 'still', 'still'), null)
  const air = { kind: 'codeair', x: 0, y: 0, z: 1.47, above: 0.5, heading: 0, motors: true, pixels: [[0, 0, 9], [0, 0, 0]] }
  assert.match(describe(air, { room: 'auditorium' }), /CodeAIR in the auditorium, flying 0\.5 m up,.*Motors on\. 1 of 8 NeoPixels lit\./)
  assert.equal(change({ ...air, above: 0 }, air, 'still', 'still'), 'Took off.')
  assert.match(describe({ kind: 'codex', pixels: [[1, 0, 0]], leds: [1, 0, 0, 0, 0, 0] }), /1 of 4 NeoPixels lit, 1 of 6 red LEDs on/)
})

console.log('CodeX sound files')

// An MP3 of `frames` MPEG-1 Layer III frames (128 kbit/s, 44.1 kHz: 417 bytes,
// 1152 samples each), with an ID3 tag and an encoder's Info frame in front.
function fakeMp3(frames) {
  const frame = () => { const f = Buffer.alloc(417); f.set([0xff, 0xfb, 0x90, 0x00]); return f }
  const info = frame()
  info.write('Info', 36, 'latin1')
  const id3 = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 20, ...new Array(20).fill(0)])
  return Buffer.concat([id3, info, ...Array.from({ length: frames }, frame)])
}

await test('an MP3 plays as long as its frames say (the ID3 tag and Info frame left out)', async () => {
  assert.equal(mp3Seconds(fakeMp3(100)).toFixed(4), (100 * 1152 / 44100).toFixed(4))
  assert.equal(mp3Seconds(Buffer.from('not an mp3')), 0)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-sounds-'))
  fs.writeFileSync(path.join(dir, 'welcome.mp3'), fakeMp3(200))
  const table = recordedSounds(dir)
  assert.deepEqual(Object.keys(table), ['welcome'])
  assert.equal(table.welcome.audio, true)
  assert.equal(table.welcome.seconds, Math.round(200 * 1152 / 44100 * 1000) / 1000)
  fs.rmSync(dir, { recursive: true })
})

await test("audio.mp3() of a recorded sound plays it on the speaker, for its length, and the program waits", async () => {
  const r = await runHeadless({
    kind: 'codex', seconds: 10, traceEveryMs: 100, sounds: { welcome: { seconds: 2.5, audio: true } },
    source: 'from codex import *\nimport time\nt = time.monotonic()\naudio.mp3("sounds/welcome")\nprint("after", round(time.monotonic() - t, 1))\ntime.sleep(0.5)',
  })
  assert.ok(!r.error && !r.timedOut, `${JSON.stringify({ error: r.error, timedOut: r.timedOut })} ${r.output}`)
  assert.match(r.output, /after 2\.5/)
  // The CodeX library takes a moment to start: times from the play.
  const t0 = r.trace.find((s) => s.clips?.length)?.t
  assert.ok(t0 !== undefined, 'the speaker plays it')
  const during = r.trace.filter((s) => s.t >= t0 && s.t < t0 + 2.3)
  assert.ok(during.every((s) => s.clips?.length === 1 && s.clips[0].name === 'welcome' && s.clips[0].level > 0), `welcome all along: ${JSON.stringify(during.map((s) => s.clips))}`)
  assert.equal(new Set(during.map((s) => s.clips[0].start)).size, 1, 'one play, started once')
  const after = r.trace.filter((s) => s.t > t0 + 2.7)
  assert.ok(after.length && after.every((s) => !s.clips?.length), `and then nothing: ${JSON.stringify(after.map((s) => s.clips))}`)
})

await test('a recorded sound played again starts again; a looped one plays until stopped; volume 0 is silent', async () => {
  const r = await runHeadless({
    kind: 'codex', seconds: 10, traceEveryMs: 100, sounds: { funk: { seconds: 1, audio: true } },
    source: [
      'from soundlib import *', 'import time',
      'm = soundmaker.get_mp3("sounds/funk", play=False)',
      'm.play()', 'time.sleep(0.5)', 'm.play()', 'time.sleep(0.5)',
      'm.play(loop=True)', 'time.sleep(2)', 'm.stop()', 'time.sleep(0.5)',
    ].join('\n'),
  })
  assert.ok(!r.error, r.output)
  const starts = [...new Set(r.trace.flatMap((s) => (s.clips ?? []).map((c) => c.start)))]
  assert.equal(starts.length, 3, `three plays: ${JSON.stringify(starts)}`)
  // Times from the first play: the third starts at 1 s, loops for 2 s, then stops.
  const t0 = r.trace.find((s) => s.clips?.length).t
  const looping = r.trace.filter((s) => s.t > t0 + 1.2 && s.t < t0 + 2.9)
  assert.ok(looping.length && looping.every((s) => s.clips?.[0]?.loop), `the third loops past its length: ${JSON.stringify(looping.map((s) => s.clips))}`)
  assert.ok(r.trace.filter((s) => s.t > t0 + 3.2).every((s) => !s.clips?.length), 'and stops when stopped')

  const v = await runHeadless({
    kind: 'codex', seconds: 10, traceEveryMs: 100, sounds: { funk: { seconds: 1, audio: true } },
    source: 'from codex import *\naudio.set_volume(30)\naudio.mp3("sounds/funk")\naudio.set_volume(0)\naudio.mp3("sounds/funk")',
  })
  assert.ok(!v.error, v.output)
  const levels = v.trace.flatMap((s) => (s.clips ?? []).map((c) => c.level))
  assert.ok(levels.length && levels.every((l) => Math.abs(l - 0.3) < 1e-9), `at volume 30, level 0.3: ${JSON.stringify([...new Set(levels)])}`)
})

await test("with no recording, a CodeX's sound plays a second of silence, and the program goes on", async () => {
  const r = await runHeadless({
    kind: 'codex', seconds: 10, traceEveryMs: 100, sounds: {},
    source: 'from codex import *\nimport time\nt = time.monotonic()\naudio.mp3("sounds/welcome")\naudio.mp3("sounds/africa.mp3")\nprint("after", round(time.monotonic() - t, 1))',
  })
  assert.ok(!r.error && !r.timedOut, `${JSON.stringify({ error: r.error, timedOut: r.timedOut, simSeconds: r.simSeconds })} ${r.output}`)
  const [, took] = r.output.match(/after ([\d.]+)/) ?? []
  assert.ok(Number(took) >= 2 && Number(took) < 2.6, `two sounds took ${took} s: ${r.output}`)
  assert.ok(r.trace.every((s) => !s.clips?.length), 'and the speaker plays nothing')
})

await test("every name in a CodeX's sounds/ folder plays; a name it does not have is an OSError, as on the board", async () => {
  const names = ['a', 'zero', 'nine', 'codetrek', 'okay', 'bohemia']
  const ok = await runHeadless({ kind: 'codex', seconds: 20, sounds: {}, source: `from codex import *\nfor n in ${JSON.stringify(names)}:\n    audio.mp3("sounds/" + n)\nprint("all played")` })
  assert.ok(!ok.error, ok.output)
  assert.match(ok.output, /all played/)
  const r = await runHeadless({ kind: 'codex', seconds: 5, source: 'from codex import *\naudio.mp3("sounds/no_such_song")' })
  assert.equal(r.error?.name, 'OSError', r.output)
})

await test('a sound played through the sound library plays its length too', async () => {
  const r = await runHeadless({
    kind: 'codex', seconds: 10, sounds: {},
    source: 'from soundlib import *\nimport time\nm = soundmaker.get_mp3("sounds/roll")\nprint("playing", m.voice.playing)\ntime.sleep(1.2)\nprint("then", m.voice.playing)',
  })
  assert.equal(r.error, undefined, r.output)
  assert.match(r.output, /playing True/)
  assert.match(r.output, /then False/)
})

// With Firia Labs' labs-demos checked out beside this one, the real files' lengths match ffprobe's.
const STOCK = new URL('../../labs-demos/codex/stock_sounds/', import.meta.url)
await (fs.existsSync(STOCK) ? test : async (name) => console.log('  skip ', name, '(no ../labs-demos checkout)'))("the CodeX's own files' lengths, as ffprobe gives them", async () => {
  const table = recordedSounds(STOCK.pathname)
  assert.equal(Object.keys(table).length, 35)
  assert.equal(table.welcome.seconds, 7.092)
  assert.equal(table.roll.seconds, 41.076)
  assert.equal(table.a.seconds, 0.468)
})

console.log('CodeX screen')

await test("show() draws text as the firmware does: white, top left, scale 2", async () => {
  const r = await runHeadless({ kind: 'codex', seconds: 5, source: 'from codex import *\nimport time\ndisplay.show("Hello, world")\ntime.sleep(0.2)' })
  r.device.gfx.present(true)       // as the browser's worker does each frame
  const px = r.device.screen.px, at = (x, y) => px[y * 240 + x]
  assert.equal(at(0, 0), 0xffff, "H's top left is white at (0, 0)")
  assert.equal(at(1, 1), 0xffff, 'at scale 2')
  let right = 0, below = 0
  for (let y = 0; y < 240; y++) for (let x = 0; x < 240; x++) if (at(x, y)) { if (x >= 144) right++; if (y >= 16) below++ }
  assert.equal(right, 0, '12 characters of 12 pixels: nothing right of x 144')
  assert.equal(below, 0, 'one row of 16 pixels: nothing below y 16')
})

await test('show() clears only for a new object, or after fill()', async () => {
  const r = await runHeadless({
    kind: 'codex', seconds: 5,
    source: 'from codex import *\nimport time\ns = "A"\ndisplay.show(s)\ndisplay.fill_rect(200, 200, 10, 10, RED)\ndisplay.show(s)\ntime.sleep(0.1)\nprint(display.get_pixel(205, 205))\ndisplay.show("B")\ntime.sleep(0.1)\nprint(display.get_pixel(205, 205))',
  })
  assert.equal(r.error ?? null, null)
  const [same, other] = r.output.trim().split(/\r?\n/)
  assert.notEqual(same, '(0, 0, 0)', 'showing the same string again drew over the square')
  assert.equal(other, '(0, 0, 0)', 'a different string cleared it')
})

console.log('radio')

const PING = `import radio, time
radio.on()
radio.config(channel=5)
for i in range(3):
    radio.send('ping %d' % i)
    while True:
        heard = radio.receive_full()
        if heard:
            print(heard)
            break
        time.sleep(0.01)
`
const PONG = `import radio, time
radio.on()
radio.config(channel=5)
n = 0
while n < 3:
    m = radio.receive()
    if m:
        radio.send(m.replace('ping', 'pong'))
        n += 1
    time.sleep(0.005)
print('done', time.ticks_ms())
`

await test('a CodeX and a CodeAIR talk, the same way every time', async () => {
  const run = () => runHeadlessGroup({ seconds: 5, devices: [{ kind: 'codex', source: PING }, { kind: 'codeair', source: PONG }] })
  const a = await run()
  const [x, air] = a.results
  assert.equal(x.error, undefined, x.output)
  assert.equal(air.error, undefined, air.output)
  assert.ok(x.ok && air.ok, 'both programs end on their own')
  const lines = x.output.trim().split('\n')
  assert.deepEqual(lines.map((l) => /'(pong \d)'/.exec(l)?.[1]), ['pong 0', 'pong 1', 'pong 2'])
  const rssi = Number(/, (-\d+),/.exec(lines[0])[1])
  assert.ok(rssi < -30 && rssi > -60, `rssi ${rssi}`)
  const b = await run()
  assert.equal(b.results[0].output, x.output)
  assert.equal(b.results[1].output, air.output)
})

await test('only the same channel, only while on, and never itself', async () => {
  const listen = (setup) => `import radio, time\nradio.on()\n${setup}\ntime.sleep(0.5)\nn = 0\nwhile radio.receive():\n    n += 1\nprint(n)\n`
  const { results } = await runHeadlessGroup({ seconds: 2, devices: [
    { kind: 'codex', source: 'import radio, time\nradio.on()\nradio.config(channel=7)\nfor i in range(4):\n    radio.send(i)\n    time.sleep(0.05)\ntime.sleep(0.3)\nprint(radio.receive())' },
    { kind: 'codex', source: listen('radio.config(channel=7)') },
    { kind: 'codex', source: listen('radio.config(channel=3)') },
    { kind: 'codeair', source: listen('radio.config(channel=7)\nradio.off()\ntime.sleep(0.1)\nradio.on()') },
  ] })
  assert.deepEqual(results.map((r) => r.output.trim()), ['None', '4', '0', '2'])
})

await flightTest('the boards page examples: a CodeX remote lights the listeners', async () => {
  const press = (n, t) => [{ t, fn: (w, d) => d.press(n, true) }, { t: t + 0.2, fn: (w, d) => d.press(n, false) }]
  let greenAt1
  const { results } = await runHeadlessGroup({ seconds: 2, devices: [
    { kind: 'codex', source: REMOTE_CODEX, inputs: [...press(4, 0.5), ...press(5, 1.2)] },
    { kind: 'codex', source: LISTENER_CODEX, inputs: [{ t: 1, fn: (w, d) => { greenAt1 = d.snapshot().pixels[0] } }] },
    { kind: 'codeair', source: LISTENER_CODEAIR },
  ] })
  for (const r of results) assert.ok(!r.error, r.output)
  assert.ok(greenAt1[1] > 0 && greenAt1[0] === 0, `after A: ${greenAt1}`)
  for (const r of results.slice(1)) {
    const p = r.device.snapshot().pixels[0]
    assert.ok(p[0] > 0 && p[1] === 0, `after B: ${p}`)
  }
})

console.log('infrared')

await flightTest('infrared: the devices\' own infrared.py, between boards and back to the sender', async () => {
  const { results } = await runHeadlessGroup({ seconds: 8, devices: [
    { kind: 'codex', source: 'import infrared, time\nfrom codex import *\nir = infrared.Infrared(power)\ntime.sleep(1.5)\nir.send("Hi!")\nprint(ir.receive())\nir.send("ok")\nir.flush()\nprint(ir.receive())' },
    { kind: 'codeair', source: 'import infrared, time\nfrom codeair import *\nir = infrared.Infrared()\nheard = []\nfor i in range(200):\n    heard += ir.receive_queue()\n    time.sleep(0.02)\nprint(heard)' },
  ] })
  assert.deepEqual(results.map((r) => r.output.trim()), ['Hi!\nNone', "['Hi!', 'ok']"])
})

await flightTest('CodeAIR\'s factory program pairs with a CodeX remote by infrared, then flies by radio', async () => {
  const press = (n, t, d = 0.3) => [{ t, fn: (w, dv) => dv.press(n, true) }, { t: t + d, fn: (w, dv) => dv.press(n, false) }]
  let top = 0
  const { results } = await runHeadlessGroup({ seconds: 16, devices: [
    { kind: 'codex', source: REMOTE_FOR_CODEAIR, inputs: [...press(5, 1, 2), ...press(4, 5), ...press(0, 9, 1.5), ...press(5, 12)] },
    { kind: 'codeair', source: XFLY_CODEAIR, env: haveGym ? 'gym' : 'empty', setup: (w, d) => w.onTick(() => { top = Math.max(top, d.z) }) },
  ] })
  const [remote, air] = results
  assert.ok(!remote.error && !air.error, remote.output + air.output)
  assert.match(air.output, /Ctrl mode: ch=\d+, nid=\d+/)
  assert.ok(top > 0.3, `it rose to ${top.toFixed(2)} m`)
  assert.ok(air.device.z < 0.02 && air.device.y > 0.15, `it ended at z ${air.device.z.toFixed(2)}, y ${air.device.y.toFixed(2)}`)
})

// The embedded data pipe: a program's charts, messages and pictures reach the
// page as records, the same bytes a real CodeAIR sends, with the terminal
// showing only what was printed (no CR slipped into a record, no stray bytes).
await flightTest('CodeAIR sends charts and text through codeair.pipe', async () => {
  const r = await runHeadless({ kind: 'codeair', seconds: 5, source: [
    'from codeair import *', 'import time', 'print("before")',
    'for i in range(3):', '    pipe.chart("alt", i * 0.5, "z")', '    time.sleep(0.1)',
    'pipe.chart("imu", [(1.0, 10), (-2.0, 20)])', 'pipe.text("hello")', 'print("after")', '',
  ].join('\n') })
  assert.ok(r.ok, r.error?.message)
  assert.equal(r.output, 'before\nafter\n')
  const charts = r.records.filter((x) => x.type === 'chart')
  assert.deepEqual(charts.slice(0, 3).map((c) => [c.name, c.series, c.points[0][0]]), [['alt', 'z', 0], ['alt', 'z', 0.5], ['alt', 'z', 1]])
  assert.ok(charts[1].points[0][1] - charts[0].points[0][1] >= 100, 'the points carry the device clock, 100 ms apart')
  assert.deepEqual(charts[3].points, [[1, 10], [-2, 20]])
  assert.deepEqual(r.records.at(-1), { type: 'text', text: 'hello' })
})

await flightTest('CodeAIR sends a camera frame through codeair.pipe', async () => {
  const r = await runHeadless({ kind: 'codeair', seconds: 5, source: ['from codeair import *', 'pipe.image(camera.take())', 'print("done")', ''].join('\n') })
  assert.ok(r.ok, r.error?.message)
  assert.equal(r.output, 'done\n')
  const [img] = r.records
  assert.deepEqual([r.records.length, img.type, img.width, img.height, img.bpp, img.pixels.length], [1, 'image', 160, 120, 16, 160 * 120 * 2])
})

await test('CodeX sends a bitmap and a chart through embedded_data', async () => {
  const r = await runHeadless({ kind: 'codex', seconds: 5, source: [
    'from codex import *', 'from embedded_data import EmbeddedDataPipe', 'from bitmap import Bitmap',
    'pipe = EmbeddedDataPipe()', 'b = Bitmap(3, 2)', 'b.fill((255, 0, 0))', 'b.set_pixel(2, 1, (0, 0, 255))',
    'pipe.image(b)', 'pipe.chart("light", 3)', 'print("done")', '',
  ].join('\n') })
  assert.ok(r.ok, r.error?.message)
  assert.equal(r.output, 'done\n')
  const [img, chart] = r.records
  assert.equal(img.type, 'image')
  assert.deepEqual([img.width, img.height, img.bpp], [3, 2, 16])
  assert.deepEqual(Array.from(img.pixels), [0xf8, 0, 0xf8, 0, 0xf8, 0, 0xf8, 0, 0xf8, 0, 0x00, 0x1f])
  assert.deepEqual([chart.name, chart.points[0][0]], ['light', 3])
})

await test('CodeBot sends chart points through embedded_data', async () => {
  const r = await runHeadless({ kind: 'codebot', seconds: 5, source: [
    'from botcore import *', 'from embedded_data import EmbeddedDataPipe',
    'pipe = EmbeddedDataPipe()', 'pipe.chart("ls", [(1, 10), (2, 20)], "left")', 'print("done")', '',
  ].join('\n') })
  assert.ok(r.ok, r.error?.message)
  assert.equal(r.output, 'done\n')
  assert.deepEqual(r.records, [{ type: 'chart', name: 'ls', kind: 'line', series: 'left', points: [[1, 10], [2, 20]] }])
})

// The page always listens, so the pipe's ping is answered, and the flight
// recorder (which reports only when it is) prints its log.
await flightTest('CodeAIR: pipe.ping() is answered and the flight log reports', async () => {
  const r = await runHeadless({ kind: 'codeair', seconds: 5, source: [
    'from codeair import *', 'print(pipe.ping(), pipe.ping())',
    'with recorder:', '    recorder.log("hello log")', 'recorder.print_report()', '',
  ].join('\n') })
  assert.ok(r.ok, r.error?.message)
  assert.match(r.output, /^True True\n/)
  assert.match(r.output, /Begin Log Report[\s\S]*hello log[\s\S]*End Log Report/)
})

await test('CodeX: pipe.ping() is answered', async () => {
  const r = await runHeadless({ kind: 'codex', seconds: 5, source: 'from embedded_data import EmbeddedDataPipe\nprint(EmbeddedDataPipe().ping())\n' })
  assert.ok(r.ok, r.error?.message)
  assert.equal(r.output, 'True\n')
})

await test('CodeAIR\'s camera: 66 degrees across the diagonal, 160 x 120, ahead of the centre and under the board', async () => {
  const { h, v } = fieldOfView()
  assert.ok(Math.abs(h - 54.9) < 0.05 && Math.abs(v - 42.58) < 0.05, `field of view ${h.toFixed(2)} x ${v.toFixed(2)}`)
  assert.equal(CAMERA.width, 160)
  assert.equal(CAMERA.height, 120)
  // where the CAD model has its camera module (Camera.001): its middle, and its underside above the drone's
  const parts = JSON.parse(fs.readFileSync('public/sim-assets/models/codeair.parts.json', 'utf8'))
  const cam = parts.find((p) => p.name === 'Camera.001')
  if (cam) {
    assert.ok(Math.abs((cam.min[2] + cam.max[2]) / 2 - CAMERA.mount.forward) < 0.001, 'ahead of the centre as modelled')
    assert.ok(Math.abs((cam.min[0] + cam.max[0]) / 2 - CAMERA.mount.left) < 0.001, 'on the centre line as modelled')
  }
})

// A frame headless is the floor under the drone (world/camera.js floorFrame):
// here a dark tape ahead of it and one to its left, 0.5 m below.
const CAM_PRE = `from codeair import *
import espcamera, time, img_utils
`
const camAir = (source) => runHeadless({
  kind: 'codeair', env: 'empty', seconds: 5, source: CAM_PRE + source,
  setup: (w, d) => {
    // held 0.5 m up, level (as on a stand), while the program starts
    w.onTick(() => { d.z = 0.5; d.vz = 0 })
    // facing +y (the empty room's spawn): ahead is +y, its left is -x
    d.env.floor.addTape([[-1, 0.12], [1, 0.12]], 0.06)
    d.env.floor.addTape([[-0.15, -1], [-0.15, 1]], 0.06)
  },
})

await test('CodeAIR\'s camera takes a frame as the device does: 160 x 120, RGB565 high byte first, read-only', async () => {
  const r = await camAir(`t0 = time.monotonic_ns()
f = camera.take()
t1 = time.monotonic_ns()
b = img_utils.get_bitmap_bytes(f)
print(f.width, f.height, f.bits_per_value, len(b), camera.frame_available)
print(hex(b[0]), hex(b[1]), hex(f[0, 0]))
print((t1 - t0) // 1000000)
try:
    f[0, 0] = 0
except TypeError:
    print('read-only')
`)
  assert.equal(r.error, undefined, r.output)
  const [size, bytes, ms, ro] = r.output.trim().split('\n').map((l) => l.trim())
  assert.equal(size, '160 120 16 38400 True')
  // the empty room's floor (0.8) as grey 204: RGB565 0xce79, sent high byte first, read byte-swapped
  assert.equal(bytes, '0xce 0x79 0x79ce')
  assert.equal(ms, '25', 'a frame costs what take() costs on the device, no more')
  assert.equal(ro, 'read-only')
})

// A slow page (software drawing on a busy machine): take() spins on sleep(0)
// while it waits, thousands of times, and those branches must not reach the
// program's clock. The VM charges branches in batches of 1000 (5 ms), so
// before release() dropped the count run up while waiting, what came after
// take() (here a loop of 600 branches, under a batch) could set off a batch
// early and cost 5 ms more.
await test('CodeAIR\'s camera: a frame costs 25 ms however long the page takes to draw it', async () => {
  const r = await runHeadless({
    kind: 'codeair', env: 'empty', seconds: 10, source: CAM_PRE + `ms = []
for i in range(6):
    t0 = time.monotonic_ns()
    camera.take()
    for _ in range(600):
        pass
    ms.append((time.monotonic_ns() - t0) // 1000)
print(ms)
`,
    setup: (w, d) => {
      w.onTick(() => { d.z = 0.5; d.vz = 0 })
      d.camera.onRequest = (req) => setTimeout(() => d.camera.deliver(req.id, null), 150 + 50 * (req.id % 3))
    },
  })
  assert.equal(r.error, undefined, r.output)
  assert.equal(r.output.trim(), '[25000, 25000, 25000, 25000, 25000, 25000]', 'each take() in microseconds')
})

await test('CodeAIR\'s camera: the top of the picture is ahead, its left the drone\'s left', async () => {
  const r = await camAir(`camera.reconfigure(pixel_format=espcamera.PixelFormat.GRAYSCALE)
f = camera.take()
def row(y):
    return sum(f[x, y] for x in range(80, 160)) // 80
def col(x):
    return sum(f[x, y] for y in range(60, 120)) // 60
rows = [y for y in range(120) if row(y) < 100]
cols = [x for x in range(160) if col(x) < 100]
print(f.bits_per_value, sum(rows) // len(rows), sum(cols) // len(cols), len(rows) > 5, row(110) > 180)
`)
  assert.equal(r.error, undefined, r.output)
  const [bpv, y, x, dark, light] = r.output.trim().split(/\s+/)
  // the tape 0.12 m ahead (0.097 m ahead of the lens, 0.506 m below it): row about 30;
  // the one 0.15 m to the left: column about 34
  assert.equal(bpv, '8')
  assert.ok(Math.abs(Number(y) - 30) <= 2, `the tape ahead is at row ${y}`)
  assert.ok(Math.abs(Number(x) - 34) <= 2, `the tape to the left is at column ${x}`)
  assert.equal(dark, 'True')
  assert.equal(light, 'True')
})

await test('img_utils.detect_color_blob finds a red patch as the device\'s C does', async () => {
  const r = await camAir(`import displayio
bm = displayio.Bitmap(160, 120, 65536)
red = 0xF800
swapped = ((red << 8) & 0xFF00) | (red >> 8)
for y in range(40, 70):
    for x in range(100, 130):
        bm[x, y] = swapped
print(img_utils.detect_color_blob(bm, 340, 20, 30, 40, 5, 13, 100, False))
cx, cy, conf, dbg = img_utils.detect_color_blob(bm, 340, 20, 30, 40, 5, 13, 100, True)
print(dbg[cx, cy] == 0xFFFF, dbg[0, 0] == 0)
print(img_utils.detect_color_blob(bm, 100, 140))
`)
  assert.equal(r.error, undefined, r.output)
  const [found, dbg, none] = r.output.trim().split('\n').map((l) => l.trim())
  // the patch is x 100..129, y 40..69; the 5 x 5 kernel needs 13 of 25, so the blob is the patch less three pixels at each corner
  assert.equal(found, '(114, 54, 98)')
  assert.equal(dbg, 'True True')
  assert.equal(none, 'None')
})

function delay(ms) { return new Promise((r) => setTimeout(r, ms)) }
// Waits until `ok()` holds, failing after `ms`.
async function until(ok, ms = 10000) {
  for (const end = Date.now() + ms; !ok(); await delay(10)) {
    if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${ok}`)
  }
}

if (failed) { console.log(`${failed} failed`); process.exit(1) }
process.exit(0)
