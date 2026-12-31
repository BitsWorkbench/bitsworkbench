// The simulator's colliders: props that move meet ramps, boxes and other
// shapes as they are drawn (world/convex.js), CodeBot and CodeAIR meet props
// and the room by their own parts (codebot.js CB3_PARTS, codeair.js
// AIR_PARTS), and the water bottle stands and tips as an empty plastic bottle
// does. No browser:
//
//   node tests/sim-colliders.mjs
import assert from 'node:assert/strict'
import { World } from '../src/sim/world/world.js'
import { Environment } from '../src/sim/world/environment.js'
import { createDevice } from '../src/sim/devices.js'
import { layProps, RAMP_TOE } from '../src/sim/world/props.js'
import { newProp } from '../src/sim/props.js'
import { AIR } from '../src/sim/world/codeair.js'
import { stillSolid, BOTTLE_COM } from '../src/sim/world/movers.js'
import { touch, touchPlane, boxHull, turnedHull, placeHull, extrude } from '../src/sim/world/convex.js'

let failed = 0
async function test(name, fn) {
  try { await fn(); console.log('  ok  ', name) } catch (e) { failed++; console.log('  FAIL', name, '\n      ', e.message) }
}

// The models' sizes, as props.json has them (sim/tools/build-props.mjs).
const MODELS = {
  ball: { size: [0.066, 0.066, 0.066], impostors: [{ c: [0, 0], r: 0.033, min: [-0.033, -0.033, 0], max: [0.033, 0.033, 0.066] }] },
  bottle: { size: [0.0734, 0.0734, 0.2215], impostors: [{ min: [-0.0359, -0.0359, 0.0018], max: [0.0359, 0.0359, 0.2201], c: [0, 0], r: 0.0359 }], cog: 0.1 },
}

// A room with props (records as the panel makes them, with `set` over them),
// and a CodeBot at (x, y) heading north.
function room(props, bot = { x: 0, y: 0 }) {
  const env = new Environment({ id: 'props', floor: null, obstacles: [], spawns: [{ x: bot.x, y: bot.y, heading: Math.PI / 2 }] })
  layProps(env, props.map((p, i) => ({ ...newProp(p.kind, p.x, p.y, p.yaw ?? 0, p.id ?? `p${i}`), ...p.set })), { models: MODELS })
  const world = new World(env)
  const cb = world.add(createDevice('codebot', env, world.rng.fork(), env.spawns[0]))
  return { env, world, bot: cb, body: (id) => env.movers.bodies.find((b) => b.id === id) }
}

// How deep two solids overlap (m; 0 or less: apart), measured without the
// code under test: the least overlap of their shadows along their faces'
// normals, the crosses of their edges, and 400 directions all round.
const ROUND = Array.from({ length: 400 }, (_, i) => {
  const z = 1 - (2 * i + 1) / 400, r = Math.sqrt(1 - z * z), a = i * 2.399963
  return [r * Math.cos(a), r * Math.sin(a), z]
})
function overlapDepth(a, b) {
  const span = (s, n) => {
    if (!s.v) { const c = s.c[0] * n[0] + s.c[1] * n[1] + s.c[2] * n[2]; return [c - s.r, c + s.r] }
    let lo = Infinity, hi = -Infinity
    for (const p of s.v) { const x = p[0] * n[0] + p[1] * n[1] + p[2] * n[2]; if (x < lo) lo = x; if (x > hi) hi = x }
    return [lo, hi]
  }
  const axes = [...ROUND]
  for (const h of [a, b]) if (h.v) for (const f of h.faces) axes.push(f.n)
  if (a.v && b.v) for (const u of a.dirs) for (const v of b.dirs) axes.push([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]])
  if (!a.v && !b.v) axes.push([b.c[0] - a.c[0], b.c[1] - a.c[1], b.c[2] - a.c[2]])
  // a ball and a hull: from the ball's middle to each corner, and to the
  // nearest point of each edge
  const [ball, hull] = a.v ? [b, a] : [a, b]
  if (!ball.v && hull.v) {
    const c = ball.c, to = (p) => [p[0] - c[0], p[1] - c[1], p[2] - c[2]]
    for (const p of hull.v) axes.push(to(p))
    for (const { a: i, b: j } of hull.edges) {
      const p = hull.v[i], q = hull.v[j]
      const e = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], ee = e[0] * e[0] + e[1] * e[1] + e[2] * e[2]
      const t = Math.max(0, Math.min(1, ((c[0] - p[0]) * e[0] + (c[1] - p[1]) * e[1] + (c[2] - p[2]) * e[2]) / ee))
      axes.push(to([p[0] + t * e[0], p[1] + t * e[1], p[2] + t * e[2]]))
    }
  }
  let least = Infinity
  for (let n of axes) {
    const l = Math.hypot(...n)
    if (l < 1e-9) continue
    n = n.map((x) => x / l)
    const [a0, a1] = span(a, n), [b0, b1] = span(b, n)
    least = Math.min(least, Math.min(a1, b1) - Math.max(a0, b0))
  }
  return least
}

// How deep a body's solids are in a still prop's, or in another body's (m).
function depthIn(body, other) {
  const theirs = other.solids ?? [stillSolid(other)]
  let d = 0
  for (const s of body.solids) for (const t of theirs) d = Math.max(d, overlapDepth(s, t))
  return d
}

// How far a body's axis leans from upright (degrees).
const lean = (b) => (Math.acos(Math.min(1, b.R[8])) * 180) / Math.PI

console.log('convex contacts')

await test('a box on a box touches at its four corners; a cylinder against a box\'s side along its height', async () => {
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  const under = boxHull(-0.2, 0.2, -0.2, 0.2, 0, 0.1)
  const out = []
  touch(placeHull(boxHull(-0.05, 0.05, -0.05, 0.05, 0, 0.1), I, [0, 0, 0.099]), under, out)
  assert.equal(out.length, 4)
  assert.ok(out.every((c) => c.n[2] === 1 && Math.abs(c.depth - 0.001) < 1e-9), JSON.stringify(out))
  const side = []
  touch(turnedHull([{ z: 0, r: 0.036 }, { z: 0.08, r: 0.036 }], 0.23, 0), under, side)
  assert.equal(side.length, 2, JSON.stringify(side))
  assert.ok(side.every((c) => c.n[0] > 0.999 && Math.abs(c.depth - 0.006) < 1e-6), JSON.stringify(side))
})

await test('a round base tipped on the floor stands on its rim, at the exact lowest point', async () => {
  const a = 0.2, c = Math.cos(a), s = Math.sin(a)
  const out = []
  touchPlane(placeHull(turnedHull([{ z: 0, r: 0.03 }, { z: 0.2, r: 0.03 }]), [c, 0, s, 0, 1, 0, -s, 0, c], [0, 0, 0.005]), [0, 0, 1], 0, out)
  assert.equal(out.length, 1)
  // the rim's lowest point: 0.03 m out along x, turned down by the tip
  assert.ok(Math.abs(out[0].depth - (0.03 * s - 0.005)) < 1e-12, `${out[0].depth}`)
})

await test('any two solids that overlap touch, their contact pushes them apart, and two apart never touch', async () => {
  let seed = 7
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
  const turn = () => {
    const q = [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5, rnd() - 0.5], n = Math.hypot(...q)
    const [x, y, z, w] = q.map((v) => v / n)
    return [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]
  }
  const shapes = [
    () => boxHull(-0.05, 0.05, -0.03, 0.03, 0, 0.08),
    () => turnedHull([{ z: 0, r: 0.0298 }, { z: 0.028, r: 0.0366 }, { z: 0.148, r: 0.0363 }, { z: 0.193, r: 0.0154 }]),
    () => turnedHull([{ z: 0, r: 0.0154 }, { z: 0.0285, r: 0.0154 }]),
    () => extrude([[-0.3, 0], [0.3, 0], [0.3, 0.1], [-0.3, 0.006]], -0.15, 0.15, (x, z, y) => [x, y, z]),
    () => turnedHull([{ z: 0, r: 0.04 }, { z: 0.1, r: 0.04 }]),
    () => ({ c: [0, 0, 0], r: 0.033 }),
  ]
  const place = (s, R, t) => (s.v ? placeHull(s, R, t) : { c: t, r: s.r })
  const moved = (s, d) => (s.v ? { ...s, v: s.v.map((p) => [p[0] + d[0], p[1] + d[1], p[2] + d[2]]) } : { c: s.c.map((v, i) => v + d[i]), r: s.r })
  let tried = 0, missed = 0, wrong = 0, apart = 0, phantom = 0
  for (let k = 0; k < 2500; k++) {
    const a = place(shapes[Math.floor(rnd() * shapes.length)](), turn(), [(rnd() - 0.5) * 0.2, (rnd() - 0.5) * 0.2, (rnd() - 0.5) * 0.2])
    const b = place(shapes[Math.floor(rnd() * shapes.length)](), turn(), [0, 0, 0])
    const depth = overlapDepth(a, b)
    const out = []
    touch(a, b, out)
    if (depth < -1e-4) { apart++; if (out.length) phantom++; continue }
    if (depth <= 1e-4) continue
    tried++
    if (!out.length) { missed++; continue }
    const c = out.reduce((m, x) => (x.depth > m.depth ? x : m))
    if (overlapDepth(moved(a, c.n.map((x) => x * c.depth)), b) > depth + 1e-6) wrong++
  }
  assert.ok(tried > 500, `only ${tried} overlapping pairs`)
  assert.ok(!missed && !wrong, `of ${tried} overlapping pairs, ${missed} had no contact and ${wrong} were pushed the wrong way`)
  assert.ok(apart > 500 && !phantom, `of ${apart} pairs apart, ${phantom} touched`)
})

await test('a box set down on a slope, turned any way, then pushed out along its contact, only touches: no contact past its faces', async () => {
  const wedge = extrude([[-0.3, 0], [0.3, 0], [0.3, 0.1], [-0.3, 0.006]], 0.35, 0.65, (x, z, y) => [x, y, z])
  let worst = 0
  for (let k = 0; k < 200; k++) {
    const [s, c] = [Math.sin(k * 0.0157), Math.cos(k * 0.0157)]
    const box = placeHull(boxHull(-0.0187, 0.0187, -0.0233, 0.0233, 0, 0.0183), [c, -s, 0, s, c, 0, 0, 0, 1], [0, 0.5, 0.0569 - (k % 7) * 0.0002])
    const first = []
    touch(box, wedge, first)
    if (!first.length) continue
    const d = first.reduce((m, x) => (x.depth > m.depth ? x : m))
    const out = placeHull(box, [1, 0, 0, 0, 1, 0, 0, 0, 1], d.n.map((v) => v * d.depth))
    const again = []
    touch(out, wedge, again)
    for (const x of again) worst = Math.max(worst, x.depth)
  }
  assert.ok(worst < 1e-6, `a touching box reported a contact ${(worst * 1000).toFixed(3)} mm deep`)
})

console.log('props that move, against still ones')

await test('a bottle pushed against a ramp\'s side stays out of it', async () => {
  // as a student might lay it: a bottle on the floor beside a ramp, pushed into its side
  const { world, bot, env, body } = room([
    { kind: 'ramp', x: 0.2, y: 0.4, set: { size: [0.6, 0.3, 0.12] } },
    { kind: 'bottle', x: 0.25, y: 0.2, id: 'b' },
  ], { x: 0.25, y: -0.05 })
  bot.enable(true); bot.setPower(0, 50); bot.setPower(1, 50)
  const ramp = env.movers.still.find((o) => o.ramp)
  let deepest = 0
  for (let t = 0; t < 30; t++) { world.advance(1e5); deepest = Math.max(deepest, depthIn(body('b'), ramp)) }
  // as it tips, its top meets the ramp while the robot still pushes its foot: squeezed
  // between them, it gives no more than it may press into the robot before it is pinned
  // (movers.js PIN_DEPTH)
  assert.ok(deepest < 0.004, `the bottle went ${(deepest * 1000).toFixed(1)} mm into the ramp`)
})

await test('a bottle laid overlapping a ramp comes out of it', async () => {
  const { env, body } = room([{ kind: 'ramp', x: 0, y: 0.4, set: { size: [0.6, 0.3, 0.12] } }, { kind: 'bottle', x: 0, y: 0.56, id: 'b' }])
  const b = body('b'), ramp = env.movers.still.find((o) => o.ramp)
  b.wakeUp()
  for (let t = 0; t < 2000; t++) env.movers.step(0.001, [])
  assert.ok(depthIn(b, ramp) < 0.001, `still ${(depthIn(b, ramp) * 1000).toFixed(1)} mm in`)
})

await test('a box on a ramp\'s slope lies flush with it and stays; a ball on a box rests on its top', async () => {
  const { env, body } = room([
    { kind: 'ramp', x: 0, y: 0.5, set: { size: [0.6, 0.3, 0.1] } },
    { kind: 'box', x: 0, y: 0.5, id: 'box', set: { immovable: false, size: [0.08, 0.08, 0.05], mass: 0.1 } },
    { kind: 'box', x: 0.5, y: 0.5, set: { size: [0.2, 0.2, 0.1] } },
    { kind: 'ball', x: 0.5, y: 0.5, id: 'ball' },
  ])
  for (const b of env.movers.bodies) b.wakeUp()
  for (let t = 0; t < 3000; t++) env.movers.step(0.001, [])
  const box = body('box'), slope = Math.atan((0.1 - RAMP_TOE) / 0.6) * 180 / Math.PI
  assert.ok(Math.abs(lean(box) - slope) < 0.2, `the box leans ${lean(box).toFixed(2)} degrees on a ${slope.toFixed(2)} degree slope`)
  assert.ok(Math.hypot(box.p[0], box.p[1] - 0.5) < 0.03, `the box slid to ${box.p}`)
  const ramp = env.movers.still.find((o) => o.ramp)
  assert.ok(depthIn(box, ramp) < 0.001, `the box is ${(depthIn(box, ramp) * 1000).toFixed(2)} mm into the slope`)
  const ball = body('ball')
  assert.ok(Math.abs(ball.p[2] - (0.1 + 0.033)) < 0.001, `the ball's middle is ${ball.p[2]} m up`)
})

console.log('CodeBot by its parts')

await test('CodeBot meets the room by its parts: its board\'s nose, its tyres, its motors\' ends', async () => {
  const at = (x, y) => {
    const env = new Environment({ id: 'p', floor: null, obstacles: [{ name: 'post', min: [x - 0.01, y - 0.01, 0], max: [x + 0.01, y + 0.01, 0.3], c: [x, y], r: 0.01 }], spawns: [{ x: 0, y: 0, heading: 0 }] })
    const bot = createDevice('codebot', env, new World(env).rng.fork(), env.spawns[0])
    return bot.collide(0, 0, 0).hit
  }
  // heading east: ahead is +x, left +y
  assert.ok(at(0.1, 0), 'a post at its nose')
  assert.ok(!at(0.11, 0), 'a post 4 mm clear of its nose')
  assert.ok(at(0, 0.075), 'a post against its tyre')
  assert.ok(!at(0, 0.082), 'a post 4 mm clear of its tyre')
  assert.ok(at(-0.055, 0), 'a post against its motors\' ends')
  // where its old round body reached, but none of its parts do: beside the board's nose, ahead of a tyre
  assert.ok(!at(0.075, 0.065), 'a post beside its nose, ahead of its tyre')
})

await test('CodeBot pushes a prop by its parts: a ball its tyre meets, never one clear of it', async () => {
  for (const [x, pushed] of [[0.09, true], [0.105, false]]) {
    const { world, bot, body } = room([{ kind: 'ball', x, y: 0.3, id: 'ball' }])
    bot.enable(true); bot.setPower(0, 40); bot.setPower(1, 40)
    world.advance(2e6)
    const ball = body('ball')
    const moved = Math.hypot(ball.p[0] - x, ball.p[1] - 0.3)
    assert.equal(moved > 0.01, pushed, `ball ${x} m to the side moved ${moved} m`)
  }
})

await test('CodeBot\'s tyre pushes a bottle beside its path, and never passes into it', async () => {
  const { world, bot, body } = room([{ kind: 'bottle', x: 0.09, y: 0.3, id: 'b' }])
  bot.enable(true); bot.setPower(0, 40); bot.setPower(1, 40)
  let deepest = 0
  for (let t = 0; t < 20; t++) {
    world.advance(1e5)
    for (const s of bot.solids()) for (const b of body('b').solids) deepest = Math.max(deepest, overlapDepth(s, b))
  }
  const b = body('b')
  assert.ok(deepest < 0.002, `the tyre went ${(deepest * 1000).toFixed(1)} mm into the bottle`)
  assert.ok(Math.hypot(b.p[0] - 0.09, b.p[1] - 0.3) > 0.02 || lean(b) > 30, `the bottle stayed at ${b.p}`)
})

await test('a ball rolled into a bottle, and a bottle into a bottle, bounce off without passing in', async () => {
  for (const [kind, from] of [['ball', 0.25], ['bottle', 0.2]]) {
    const { env, body } = room([{ kind: 'bottle', x: 0, y: 0.6, id: 'b' }, { kind, x: from, y: 0.6, id: 'm' }])
    const m = body('m'), b = body('b')
    m.wakeUp(); m.v = [-0.6, 0, 0]
    let deepest = 0
    for (let t = 0; t < 1500; t++) { env.movers.step(0.001, []); deepest = Math.max(deepest, depthIn(m, b)) }
    assert.ok(deepest < 0.003, `the ${kind} went ${(deepest * 1000).toFixed(1)} mm into the bottle`)
    assert.ok(Math.hypot(b.p[0], b.p[1] - 0.6) > 0.005 || lean(b) > 5, `the ${kind} never reached the bottle`)
  }
})

console.log('the water bottle')

await test(`an empty bottle's centre of mass is ${Math.round(BOTTLE_COM * 100)}% of its height up, and it stands on its 30 mm rim`, async () => {
  const { body } = room([{ kind: 'bottle', x: 0, y: 0.5, id: 'b' }])
  const b = body('b')
  assert.ok(Math.abs(b.com[2] - BOTTLE_COM * 0.2215) < 1e-4, `${b.com[2]}`)
  const out = []
  touchPlane(b.solids[0], [0, 0, 1], 0.0005, out)
  assert.ok(out.length && out.every((c) => Math.abs(Math.hypot(c.p[0], c.p[1] - 0.5) - 0.0298) < 0.001), JSON.stringify(out.map((c) => c.p)))
})

await test('a bottle stands on its own on a flat floor and on a gentle ramp', async () => {
  for (const h of [0, 0.06, 0.1]) {
    const props = h ? [{ kind: 'ramp', x: 0, y: 0.5, set: { size: [0.6, 0.3, h] } }] : []
    const { env, body } = room([...props, { kind: 'bottle', x: 0, y: 0.5, id: 'b' }])
    const b = body('b')
    b.wakeUp()
    for (let t = 0; t < 3000; t++) env.movers.step(0.001, [])
    const slope = h ? Math.atan((h - RAMP_TOE) / 0.6) * 180 / Math.PI : 0
    assert.ok(Math.abs(lean(b) - slope) < 1 && b.asleep, `on a ${slope.toFixed(1)} degree slope it leans ${lean(b).toFixed(1)} degrees, asleep ${b.asleep}`)
  }
})

await test('a CodeBot driving into a bottle at 60% power or more knocks it over; a slow one pushes it along', async () => {
  for (const [power, over] of [[40, false], [60, true], [80, true], [100, true]]) {
    for (const off of [0, 0.03]) {
      const { world, bot, body } = room([{ kind: 'bottle', x: off, y: 0.4, id: 'b' }])
      bot.enable(true); bot.setPower(0, power); bot.setPower(1, power)
      world.advance(2e6)
      bot.setPower(0, 0); bot.setPower(1, 0)
      world.advance(1.5e6)
      const b = body('b')
      assert.equal(lean(b) > 60, over, `at ${power}%, ${off * 100} cm off centre, it leans ${lean(b).toFixed(0)} degrees`)
      if (!over) assert.ok(b.p[1] > 0.45, `at ${power}% it was not pushed: ${b.p}`)
    }
  }
})

console.log('CodeAIR by its parts')

// A CodeAIR in a room with these obstacles (and props), at (x, y) turned to
// heading, its underside z up, level.
function airIn(obstacles, { x = 0, y = 0, z = 0.2, heading = 0 } = {}, props = []) {
  const env = new Environment({ id: 'p', floor: null, obstacles, spawns: [{ x, y, heading }] })
  if (props.length) layProps(env, props.map((p, i) => ({ ...newProp(p.kind, p.x, p.y, p.yaw ?? 0, p.id ?? `p${i}`), ...p.set })), { models: MODELS })
  const world = new World(env)
  const air = world.add(createDevice('codeair', env, world.rng.fork(), env.spawns[0]))
  air.z = z
  return { env, world, air }
}

// Moved toward +x a millimetre at a time, meeting the room each time: where it stops.
function approach(air, to) {
  while (air.x < to) {
    const was = air.x
    air.x += 0.001
    air.collide()
    if (air.x <= was + 1e-6) break
  }
  return air.x
}

// How deep its parts are in a still obstacle (m).
function airDepth(air, o) {
  let d = 0
  for (const s of air.solids()) d = Math.max(d, overlapDepth(s, stillSolid(o)))
  return d
}

await test('a guard touching a wall stops at the guard: 64.7 mm out ahead, 78.2 mm out on the diagonal', async () => {
  const wall = { name: 'wall', min: [0.3, -1, 0], max: [0.4, 1, 1] }
  for (const [heading, reach] of [[0, 0.0647], [Math.PI / 4, 0.0782], [Math.PI / 2, 0.0647]]) {
    const { air } = airIn([wall], { heading })
    const x = approach(air, 0.3)
    assert.ok(Math.abs(0.3 - x - reach) < 0.001, `turned ${Math.round(heading * 180 / Math.PI)} degrees it stopped ${((0.3 - x) * 1000).toFixed(1)} mm from the wall`)
    assert.ok(airDepth(air, wall) < 0.0005, `${(airDepth(air, wall) * 1000).toFixed(2)} mm into the wall`)
  }
})

await test('a thin post ahead comes in between the front guards to the brace that joins them', async () => {
  // the brace's front at 52.4 mm, the post's radius 5 mm
  const post = { name: 'post', min: [0.295, -0.005, 0], max: [0.305, 0.005, 1], c: [0.3, 0], r: 0.005 }
  const { air } = airIn([post])
  const x = approach(air, 0.3)
  assert.ok(Math.abs(0.3 - x - 0.0574) < 0.001, `stopped ${((0.3 - x) * 1000).toFixed(1)} mm from the post's middle`)
  assert.ok(airDepth(air, post) < 0.0005, `${(airDepth(air, post) * 1000).toFixed(2)} mm into the post`)
})

await test('flying under a box it stops at its guards\' tops; over one, it rests on the cage\'s feet', async () => {
  const shelf = { name: 'shelf', min: [-0.5, -0.5, 0.3], max: [0.5, 0.5, 0.35] }
  const under = airIn([shelf], { z: 0.29 })
  under.air.collide()
  assert.ok(Math.abs(under.air.z + 0.0329 - 0.3) < 0.0005, `its top at ${(under.air.z + 0.0329).toFixed(4)} m under a shelf at 0.3 m`)
  const box = { name: 'box', min: [-0.5, -0.5, 0], max: [0.5, 0.5, 0.1] }
  const over = airIn([box], { z: 0.095 })
  over.air.collide()
  assert.ok(Math.abs(over.air.z - 0.1) < 0.0005, `its underside at ${over.air.z.toFixed(4)} m on a 0.1 m box`)
})

await test('set down sliding on a box\'s top it stops as on the floor, and near the top\'s edge it rests level on it', async () => {
  const stops = [0, 0.1].map((top) => {
    const { world, air } = airIn(top ? [{ name: 'box', min: [-1, -1, 0], max: [1, 1, top] }] : [], { z: top + 0.03 })
    air.vx = 0.5
    world.advance(2e6)
    return air.x
  })
  assert.ok(Math.abs(stops[0] - stops[1]) < 0.001, `slid ${stops[0].toFixed(3)} m on the floor, ${stops[1].toFixed(3)} m on the box`)
  for (const edge of [0.005, 0.03]) {
    const box = { name: 'box', min: [-0.5, -0.5, 0], max: [edge, 0.5, 0.1] }
    const { world, air } = airIn([box], { z: 0.15 })
    world.advance(2e6)
    assert.ok(Math.abs(air.z - 0.1) < 0.0005 && Math.abs(air.pitch) < 0.005 && Math.abs(air.roll) < 0.005, `${edge * 1000} mm in from the edge: underside at ${air.z.toFixed(4)} m, pitch ${(air.pitch * 180 / Math.PI).toFixed(1)} degrees`)
  }
})

await test('a hoop: it flies through the middle untouched, a guard grazing the tube stops there, and it is never set on the tube', async () => {
  const hoopAt = (z, heading = 0) => {
    const r = airIn([], { x: -0.3, y: 0.4, z, heading }, [{ kind: 'hoop', x: 0, y: 0.4 }])
    const pieces = r.env.obstacles.filter((o) => o.thin)
    r.zc = pieces.reduce((a, o) => a + (o.min[2] + o.max[2]) / 2, 0) / pieces.length
    r.side = pieces.reduce((b, o) => (o.max[1] > b.max[1] ? o : b))
    r.bottom = pieces.reduce((b, o) => (o.min[2] < b.min[2] ? o : b))
    return r
  }
  const through = hoopAt(0)
  const { air } = through
  air.z = through.zc - 0.017
  const x = approach(air, 0.3)
  assert.ok(x >= 0.3 && Math.abs(air.y - 0.4) < 1e-9, `stopped at (${x.toFixed(3)}, ${air.y.toFixed(3)}) flying through the middle`)
  // inside the ring, sliding toward its side: stopped by the tube, never thrown along the hoop's axis
  const graze = hoopAt(0)
  graze.air.x = 0.002; graze.air.z = graze.zc - 0.017; graze.air.y = graze.side.min[1] - 0.09
  let jump = 0
  for (let i = 0; i < 60; i++) { const x0 = graze.air.x; graze.air.y += 0.001; graze.air.collide(); jump = Math.max(jump, Math.abs(graze.air.x - x0)) }
  // a guard meets the 30 mm tube 59.5 mm out from the middle, beside the brace that joins the two
  assert.ok(jump < 0.002, `thrown ${(jump * 1000).toFixed(1)} mm along the axis`)
  assert.ok(Math.abs(graze.side.min[1] - graze.air.y - 0.0595) < 0.001 && airDepth(graze.air, graze.side) < 0.0005, `stopped ${((graze.side.min[1] - graze.air.y) * 1000).toFixed(1)} mm from the tube, ${(airDepth(graze.air, graze.side) * 1000).toFixed(2)} mm into it`)
  // set down on the bottom of the ring: off it, out across the tube
  const on = hoopAt(0)
  on.air.x = 0.005; on.air.y = 0.4; on.air.z = on.bottom.max[2] - 0.002
  on.air.collide()
  const clear = on.air.solids().every((s) => overlapDepth(s, stillSolid(on.bottom)) <= 1e-6)
  assert.ok(clear && on.air.x > 0.005 && Math.abs(on.air.z - (on.bottom.max[2] - 0.002)) < 1e-9, `at (${on.air.x.toFixed(3)}, z ${on.air.z.toFixed(4)}), clear of the tube: ${clear}`)
})

await test('a heavy box it cannot push stops it at its guard, and stays put', async () => {
  const { env, air } = airIn([], { x: 0, y: 0, z: 0 }, [{ kind: 'box', x: 0.35, y: 0, id: 'box', set: { immovable: false, size: [0.1, 0.1, 0.1], mass: 1 } }])
  const x = approach(air, 0.3)
  assert.ok(Math.abs(0.3 - x - 0.0647) < 0.001, `stopped ${((0.3 - x) * 1000).toFixed(1)} mm from the box`)
  assert.ok(Math.hypot(env.movers.bodies[0].p[0] - 0.35, env.movers.bodies[0].p[1]) < 1e-6, 'the box moved')
})

// Dropped from 8 cm onto a ramp rising along +x, turned to heading: how it ends.
function dropOnRamp(heading) {
  const { env, world, air } = airIn([], { x: 0, y: 0.5, heading }, [{ kind: 'ramp', x: 0, y: 0.5, set: { size: [0.6, 0.3, 0.1] } }])
  const ramp = env.obstacles.find((o) => o.ramp)
  air.hold({ x: 0, y: 0.5, z: 0.13, roll: 0, pitch: 0 })
  world.advance(5e5)
  air.release()
  let deepest = 0
  for (let t = 0; t < 40; t++) { world.advance(5e4); deepest = Math.max(deepest, airDepth(air, ramp)) }
  // the cage's four feet, and the slope under each
  const feet = [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, l]) => {
    const [x, y, z] = air.toWorld([a * AIR.feet[0], l * AIR.feet[1], 0])
    return air.z + z - Environment.top(ramp, air.x + x, air.y + y)
  })
  return { air, deepest, feet }
}

await test('dropped onto a ramp it settles flat on its four feet along the slope, and stays there', async () => {
  const slope = Math.atan((0.1 - RAMP_TOE) / 0.6)
  // facing up the slope its nose rises (pitch is nose down); facing across it, its right side
  for (const [heading, roll, pitch] of [[0, 0, -slope], [Math.PI / 2, -slope, 0], [Math.PI, 0, slope]]) {
    const { air, deepest, feet } = dropOnRamp(heading)
    const deg = (a) => (a * 180 / Math.PI).toFixed(2)
    assert.ok(Math.abs(air.roll - roll) < 0.005 && Math.abs(air.pitch - pitch) < 0.005, `turned ${deg(heading)}: roll ${deg(air.roll)}, pitch ${deg(air.pitch)} on a ${deg(slope)} degree slope`)
    assert.ok(feet.every((f) => Math.abs(f) < 0.0005), `turned ${deg(heading)}: its feet ${feet.map((f) => (f * 1000).toFixed(2)).join(', ')} mm off the slope`)
    assert.ok(deepest < 0.001, `turned ${deg(heading)}: ${(deepest * 1000).toFixed(2)} mm into the ramp as it landed`)
    assert.ok(Math.hypot(air.x, air.y - 0.5) < 0.005, `turned ${deg(heading)}: it slid to (${air.x.toFixed(3)}, ${air.y.toFixed(3)})`)
  }
})

// Coming down under power at 20 cm/s from 25 cm up, for 2 s: the flight
// controller's setpoint stood in for.
function landUnderPower(air, world) {
  air.z = 0.25
  air.cf.setpointNow = () => ({ mode: 'velocity', vx: 0, vy: 0, vz: -0.2, yawRate: 0 })
  air.cf.motorTest = () => null
  world.advance(2e6)
}

await test('landing under power on a ramp it comes to rest flat on its feet; astride a box\'s edge, level on the box', async () => {
  const slope = Math.atan((0.1 - RAMP_TOE) / 0.6), h = 0.4
  const onRamp = airIn([], { x: 0, y: 0.5, heading: h }, [{ kind: 'ramp', x: 0, y: 0.5, set: { size: [0.6, 0.3, 0.1] } }])
  landUnderPower(onRamp.air, onRamp.world)
  const a = onRamp.air, deg = (v) => (v * 180 / Math.PI).toFixed(2)
  // turned 23 degrees from straight up the slope: its nose up, its left side down
  assert.ok(Math.abs(a.pitch + Math.atan(Math.tan(slope) * Math.cos(h))) < 0.005 && Math.abs(a.roll + Math.atan(Math.tan(slope) * Math.sin(h))) < 0.01, `roll ${deg(a.roll)}, pitch ${deg(a.pitch)}`)
  assert.ok(Math.hypot(a.x, a.y - 0.5) < 0.01, `it slid to (${a.x.toFixed(3)}, ${a.y.toFixed(3)})`)
  assert.ok(Math.abs(a.clearance()) < 0.0005, `${(a.clearance() * 1000).toFixed(2)} mm off the slope`)
  const box = { name: 'box', min: [-0.5, 0.45, 0], max: [0.01, 1, 0.1] }
  const edge = airIn([box], { x: 0, y: 0.5, heading: h })
  landUnderPower(edge.air, edge.world)
  assert.ok(Math.abs(edge.air.z - 0.1) < 0.0005 && Math.abs(edge.air.roll) < 0.005 && Math.abs(edge.air.pitch) < 0.005, `its underside at ${edge.air.z.toFixed(4)} m, roll ${deg(edge.air.roll)}, pitch ${deg(edge.air.pitch)}`)
  assert.ok(airDepth(edge.air, box) < 0.0005, `${(airDepth(edge.air, box) * 1000).toFixed(2)} mm into the box`)
})

await test('taking off beside a bottle, its guards knock it over where they reach it (9 cm away), and miss it at 10 cm', async () => {
  for (const [d, over] of [[0.09, true], [0.1, false]]) {
    const { env, body } = room([{ kind: 'bottle', x: d, y: 0, id: 'b' }])
    for (let t = 0; t < 3000; t++) {
      const z = Math.min(0.5, 0.01 + 0.3 * t / 1000)
      env.movers.step(0.001, [{ kind: 'codeair', x: 0, y: 0, z, vx: 0, vy: 0, vz: z < 0.5 ? 0.3 : 0, rotors: [1.1, 1.1, 1.1, 1.1], p: AIR }])
    }
    assert.equal(lean(body('b')) > 60, over, `${d * 100} cm away it leans ${lean(body('b')).toFixed(0)} degrees`)
  }
})

await test('a light box is bumped by the guard that reaches it: turned 45 degrees its guard does, square on none does', async () => {
  // the box's near face 74 mm ahead of where the drone stops: a guard reaches
  // 78.2 mm along its diagonal, but only 62 mm ahead across the box's width
  for (const [heading, bumped] of [[Math.PI / 4, true], [0, false]]) {
    const { env, body } = room([{ kind: 'box', x: 0.094, y: 0, id: 'box', set: { immovable: false, size: [0.04, 0.04, 0.05], mass: 0.02 } }])
    for (let t = 0; t <= 300; t++) {
      const x = -0.03 + 0.0001 * Math.min(t, 300)
      env.movers.step(0.001, [{ kind: 'codeair', x, y: 0, z: 0, heading, vx: t < 300 ? 0.1 : 0, vy: 0, vz: 0, rotors: [0, 0, 0, 0], p: AIR }])
    }
    const b = body('box'), moved = Math.hypot(b.p[0] - 0.094, b.p[1])
    assert.equal(moved > 0.002, bumped, `turned ${Math.round(heading * 180 / Math.PI)} degrees the box moved ${(moved * 1000).toFixed(1)} mm`)
  }
})

console.log('the wash under a hovering CodeAIR')

const hover = (z) => [{ kind: 'codeair', x: 0, y: 0, z, vx: 0, vy: 0, vz: 0, rotors: [1, 1, 1, 1], p: AIR }]
// Hovering z up for t ms; then the body as it is and how far it went.
function hoverBy(env, b, z, t = 2000) {
  const x0 = b.p[0], y0 = b.p[1]
  let most = 0
  for (let i = 0; i < t; i++) { env.movers.step(0.001, hover(z)); most = Math.max(most, lean(b)) }
  return { most, moved: Math.hypot(b.p[0] - x0, b.p[1] - y0) }
}

await test('no hover tips an empty 12 g bottle; a 4 g one tips with CodeAIR just over its shoulder, 5 cm to its side', async () => {
  // over its cap (22 cm) or beside it clear of its guards: the air presses
  // its shoulder, at best half what tips it, and slides along its base
  for (const [z, d] of [[0.23, 0.03], [0.23, 0.05], [0.25, 0.05], [0.25, 0.07], [0.3, 0.05], [0.05, 0.11], [0.1, 0.15]]) {
    const { env, body } = room([{ kind: 'bottle', x: d, y: 0, id: 'b' }])
    const { most } = hoverBy(env, body('b'), z)
    assert.ok(most < 5, `${z * 100} cm up, ${d * 100} cm aside, the bottle leaned ${most.toFixed(0)} degrees`)
  }
  for (const [d, over] of [[0.05, true], [0.08, false]]) {
    const { env, body } = room([{ kind: 'bottle', x: d, y: 0, id: 'b', set: { mass: 0.004 } }])
    const { most } = hoverBy(env, body('b'), 0.23)
    assert.equal(most > 60, over, `a 4 g bottle ${d * 100} cm aside leaned ${most.toFixed(0)} degrees`)
  }
})

await test('a paper cup stands under a hover, rolls away lying on its side, and a guard taking off beside it knocks it over', async () => {
  // standing: the air on its open top holds it down, and the thin layer
  // along the floor pushes its base with less than slides it
  for (const [z, d] of [[0.12, 0.05], [0.05, 0.12], [0.1, 0.15]]) {
    const { env, body } = room([{ kind: 'cup', x: d, y: 0, id: 'c' }])
    const { most, moved } = hoverBy(env, body('c'), z)
    assert.ok(most < 5 && moved < 0.003, `${z * 100} cm up, ${d * 100} cm aside, it leaned ${most.toFixed(0)} degrees and went ${(moved * 1000).toFixed(1)} mm`)
  }
  // lying on its side, 20 cm out: rolled along the floor
  const { env, body } = room([{ kind: 'cup', x: 0.2, y: 0, id: 'c' }])
  const c = body('c')
  c.spec.place.tilt = [0, 1, 0]; c.spec.place.z = 0.03; c.reset(); env.movers.setObstacles()
  for (let t = 0; t < 1500; t++) env.movers.step(0.001, [])
  const { moved } = hoverBy(env, c, 0.1)
  assert.ok(moved > 0.2, `lying, it rolled ${(moved * 100).toFixed(0)} cm`)
  for (const [d, over] of [[0.085, true], [0.11, false]]) {
    const { env, body } = room([{ kind: 'cup', x: d, y: 0, id: 'c' }])
    for (let t = 0; t < 3000; t++) {
      const z = Math.min(0.5, 0.01 + 0.3 * t / 1000)
      env.movers.step(0.001, [{ kind: 'codeair', x: 0, y: 0, z, vx: 0, vy: 0, vz: z < 0.5 ? 0.3 : 0, rotors: [1.1, 1.1, 1.1, 1.1], p: AIR }])
    }
    assert.equal(lean(body('c')) > 60, over, `${d * 100} cm away the cup leans ${lean(body('c')).toFixed(0)} degrees`)
  }
})

await test('a tent card stands still on its own and on a box, and a hover 10 cm up blows it away from 30 cm off, but not from 50 cm', async () => {
  const still = room([{ kind: 'tent', x: 0, y: 0, id: 't' }])
  const t0 = still.body('t')
  t0.wakeUp()
  for (let t = 0; t < 1000; t++) still.env.movers.step(0.001, [])
  assert.ok(lean(t0) < 1 && Math.hypot(t0.p[0], t0.p[1]) < 0.001 && t0.asleep, `woken, it leaned ${lean(t0).toFixed(1)} degrees and went ${Math.hypot(t0.p[0], t0.p[1])} m`)
  // on a box it is stacked on (another body under it)
  const stacked = room([{ kind: 'box', x: 0, y: 0, id: 'box', set: { immovable: false, size: [0.3, 0.3, 0.05] } }, { kind: 'tent', x: 0, y: 0, id: 't' }])
  stacked.env.movers.stack()
  const t1 = stacked.body('t')
  t1.wakeUp(); stacked.body('box').wakeUp()
  for (let t = 0; t < 1500; t++) stacked.env.movers.step(0.001, [])
  assert.ok(lean(t1) < 1 && Math.hypot(t1.p[0], t1.p[1]) < 0.002 && t1.asleep, `on a box it leaned ${lean(t1).toFixed(1)} degrees and went ${Math.hypot(t1.p[0], t1.p[1])} m`)
  for (const [d, blown] of [[0.1, true], [0.3, true], [0.5, false]]) {
    const { env, body } = room([{ kind: 'tent', x: d, y: 0, id: 't' }])
    const { moved } = hoverBy(env, body('t'), 0.1)
    assert.equal(moved > 0.05, blown, `${d * 100} cm off it went ${(moved * 100).toFixed(1)} cm`)
    if (!blown) assert.ok(moved < 0.01, `${d * 100} cm off it went ${(moved * 100).toFixed(1)} cm`)
  }
})

await test('CodeAIR sliding into a tent card pushes it by its sheets', async () => {
  for (const z of [0, 0.01]) {
    const { env, body } = room([{ kind: 'tent', x: 0.1, y: 0, id: 't' }])
    for (let t = 0; t <= 500; t++) {
      const x = -0.05 + 0.0003 * Math.min(t, 500)
      env.movers.step(0.001, [{ kind: 'codeair', x, y: 0, z, heading: 0, vx: t < 500 ? 0.3 : 0, vy: 0, vz: 0, rotors: [0, 0, 0, 0], p: AIR }])
    }
    const moved = Math.hypot(body('t').p[0] - 0.1, body('t').p[1])
    assert.ok(moved > 0.02, `${z * 100} cm up, the card went ${(moved * 100).toFixed(1)} cm`)
  }
})

await test('props out of the wash sleep through a flight; one a robot never woke meets a fast box without harm', async () => {
  const { env, body } = room([{ kind: 'bottle', x: 1.2, y: 0, id: 'b' }, { kind: 'cup', x: 0, y: 1.6, id: 'c' }, { kind: 'tent', x: -2, y: 0, id: 't' }])
  for (let t = 0; t < 2000; t++) env.movers.step(0.001, hover(0.3))
  for (const id of ['b', 'c', 't']) assert.ok(body(id).asleep, `${id} awake`)
  // a box thrown into one that has slept since it was laid, 5.5 mm off:
  // across that in a tick, it meets it before it has had a substep (laid
  // first, their contact is worked out from its side)
  const fast = room([{ kind: 'box', x: 0.3, y: 0, id: 'b' }, { kind: 'box', x: 0, y: 0, id: 'a', set: { immovable: false, size: [0.06, 0.06, 0.06] } }])
  const a = fast.body('a')
  a.p[0] += fast.body('b').box.min[0] - a.box.max[0] - 0.0055
  a.bound(); a.wakeUp(); a.v = [8, 0, 0]
  const x0 = a.p[0]
  fast.env.movers.step(0.001, []); fast.env.movers.step(0.001, [])
  for (const b of [a, fast.body('b')]) assert.ok([...b.p, ...b.v].every(Number.isFinite), `${b.id} at ${b.p}, ${b.v}`)
  assert.ok(a.p[0] > x0 + 0.004, `the thrown box went from ${x0} to ${a.p[0]} (back where it was laid, ${a.spec.place.x}?)`)
})

if (failed) {
  console.log(`\n${failed} failed`)
  process.exit(1)
}
