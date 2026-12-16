// The simulator's colliders: props that move meet ramps, boxes and other
// shapes as they are drawn (world/convex.js), CodeBot meets props and the
// room by its own parts (codebot.js CB3_PARTS), and the water bottle stands
// and tips as an empty plastic bottle does. No browser:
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
import { touch, touchPlane, boxHull, turnedHull, placeHull } from '../src/sim/world/convex.js'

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

// How deep a body's solids are in a still prop's (m).
function depthIn(body, o) {
  const out = []
  for (const s of body.solids) touch(s, stillSolid(o), out)
  return out.reduce((d, c) => Math.max(d, c.depth), 0)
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

console.log('props that move, against still ones')

await test('a bottle pushed against a ramp\'s side stays out of it', async () => {
  // the picture David sent: a bottle on the floor beside a ramp, pushed into its side
  const { world, bot, env, body } = room([
    { kind: 'ramp', x: 0.2, y: 0.4, set: { size: [0.6, 0.3, 0.12] } },
    { kind: 'bottle', x: 0.25, y: 0.2, id: 'b' },
  ], { x: 0.25, y: -0.05 })
  bot.enable(true); bot.setPower(0, 50); bot.setPower(1, 50)
  const ramp = env.movers.still.find((o) => o.ramp)
  let deepest = 0
  for (let t = 0; t < 30; t++) { world.advance(1e5); deepest = Math.max(deepest, depthIn(body('b'), ramp)) }
  assert.ok(deepest < 0.002, `the bottle went ${(deepest * 1000).toFixed(1)} mm into the ramp`)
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

console.log('the water bottle')

await test(`an empty bottle's centre of mass is half its height up (${BOTTLE_COM}), and it stands on its 30 mm rim`, async () => {
  const { body } = room([{ kind: 'bottle', x: 0, y: 0.5, id: 'b' }])
  const b = body('b')
  assert.ok(Math.abs(b.com[2] - 0.11075) < 1e-4, `${b.com[2]}`)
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

await test('a CodeBot driving into a bottle at half power or more knocks it over', async () => {
  for (const power of [50, 80, 100]) {
    const { world, bot, body } = room([{ kind: 'bottle', x: 0, y: 0.35, id: 'b' }])
    bot.enable(true); bot.setPower(0, power); bot.setPower(1, power)
    world.advance(1.5e6)
    bot.setPower(0, 0); bot.setPower(1, 0)
    world.advance(1.5e6)
    assert.ok(lean(body('b')) > 60, `at ${power}% it leans ${lean(body('b')).toFixed(0)} degrees`)
  }
})

await test('a CodeAIR taking off beside a bottle blows it over', async () => {
  for (const d of [0.1, 0.15, 0.2]) {
    const { env, body } = room([{ kind: 'bottle', x: d, y: 0, id: 'b' }])
    for (let t = 0; t < 3000; t++) {
      const z = Math.min(0.5, 0.01 + 0.3 * t / 1000)
      env.movers.step(0.001, [{ kind: 'codeair', x: 0, y: 0, z, vx: 0, vy: 0, vz: z < 0.5 ? 0.3 : 0, rotors: [1.1, 1.1, 1.1, 1.1], p: AIR }])
    }
    assert.ok(lean(body('b')) > 60, `${d * 100} cm away it leans ${lean(body('b')).toFixed(0)} degrees`)
  }
})

if (failed) {
  console.log(`\n${failed} failed`)
  process.exit(1)
}
