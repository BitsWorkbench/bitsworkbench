// CodeAIR meets the floor as it is drawn: dropped or held tipped at several
// angles, no part of the drawn drone goes into the floor, and once it rests
// it sits on the floor rather than above it.
//   node tests/codeair-floor.mjs
// Measured on the built model (public/sim-assets/models/codeair.glb, from
// `npm run sim:assets`), placed by the page's own figure: every vertex, every
// step.
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'
import { CodeAIR } from '../src/sim/world/codeair.js'
import { CodeAIRFigure } from '../src/sim/view/codeair-figure.js'
import { Environment } from '../src/sim/world/environment.js'
import { Rng } from '../src/sim/world/rng.js'
import { TICK_US } from '../src/sim/world/world.js'

const DT = TICK_US / 1e6
const SINK = 0.001               // m: the most any drawn part may go into the floor
const FLOAT = 0.002              // m: the most a resting drone's lowest part may sit above it

// The model's vertices, as the figure's body group holds them.
async function modelVertices() {
  await MeshoptDecoder.ready
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
  const doc = await io.read(new URL('../public/sim-assets/models/codeair.glb', import.meta.url).pathname)
  const out = []
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh()
    if (!mesh) continue
    const m = new THREE.Matrix4().fromArray(node.getWorldMatrix())
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION')
      const v = [0, 0, 0]
      for (let i = 0; i < pos.getCount(); i++) out.push(new THREE.Vector3(...pos.getElement(i, v)).applyMatrix4(m))
    }
  }
  return out
}

const vertices = await modelVertices()
const figure = new CodeAIRFigure()
figure.shadow = new THREE.Mesh(undefined, new THREE.MeshBasicMaterial())   // load() makes it; update() places it
const p = new THREE.Vector3()

// The drawn drone's lowest point, m above the floor (negative: into it).
function lowestDrawn(air) {
  figure.update(air.snapshot())
  figure.root.updateMatrixWorld(true)
  const m = figure.body.matrixWorld
  let low = Infinity
  for (const v of vertices) low = Math.min(low, p.copy(v).applyMatrix4(m).y)
  return low
}

let failed = 0
function test(name, fn) {
  try { fn(); console.log('  ok  ', name) } catch (e) { failed++; console.log('  FAIL', name, '\n      ', e.message) }
}

const deg = (d) => (d * Math.PI) / 180
const fresh = () => new CodeAIR(Environment.empty(), new Rng(7))

// Run it for `seconds`: the deepest any part went (m, positive into the
// floor) and how it ends.
function run(air, seconds, then = () => {}) {
  let deepest = -Infinity
  for (let i = 0; i < seconds / DT; i++) {
    then(i * DT)
    air.step(DT)
    if (i % 5 === 0) deepest = Math.max(deepest, -lowestDrawn(air))
  }
  return { deepest, rest: lowestDrawn(air) }
}

const mm = (m) => `${(m * 1000).toFixed(1)} mm`

console.log('CodeAIR against the floor')

test('its solids fit the drawn drone at every lean: never inside it, at most 3 mm outside', () => {
  const air = fresh()
  let worst = { sink: 0, float: 0 }
  for (let r = -85; r <= 85; r += 5) {
    for (let q = -60; q <= 60; q += 10) {
      air.roll = deg(r); air.pitch = deg(q); air.z = 0.2
      const gap = lowestDrawn(air) - (air.z + air.reach()[0])
      if (gap < worst.sink) worst = { ...worst, sink: gap, at: [r, q] }
      worst.float = Math.max(worst.float, gap)
    }
  }
  assert.ok(worst.sink > -0.0005, `the drawn drone reaches ${mm(-worst.sink)} below its solids at roll ${worst.at?.[0]}, pitch ${worst.at?.[1]}`)
  assert.ok(worst.float < 0.003, `its solids reach ${mm(worst.float)} below the drawn drone`)
})

test('resting level, it stands on the floor: no part in it, none above it', () => {
  const air = fresh()
  const { deepest, rest } = run(air, 0.5)
  assert.ok(deepest <= SINK, `a part ${mm(deepest)} into the floor`)
  assert.ok(rest <= FLOAT, `its lowest part ${mm(rest)} above the floor`)
})

const DROPS = [
  ['rolled 20 degrees', { roll: deg(20) }],
  ['pitched 30 degrees nose down', { pitch: deg(30) }],
  ['pitched 30 degrees nose up', { pitch: deg(-30) }],
  ['rolled 45 degrees', { roll: deg(-45) }],
  ['rolled and pitched 30 degrees', { roll: deg(30), pitch: deg(30) }],
  ['rolled 70 degrees', { roll: deg(70) }],
]
for (const [name, tilt] of DROPS) {
  test(`dropped from 15 cm ${name}: no part goes into the floor, and it settles on it`, () => {
    const air = fresh()
    air.hold({ z: 0.15, ...tilt })
    run(air, 1)                        // up there and tipped, in the hand
    air.release()
    const { deepest, rest } = run(air, 1.5)
    assert.ok(deepest <= SINK, `a part ${mm(deepest)} into the floor`)
    assert.ok(rest <= FLOAT, `once settled, its lowest part ${mm(rest)} above the floor`)
    assert.ok(Math.abs(air.roll) < 0.01 && Math.abs(air.pitch) < 0.01, `settled leaning (roll ${air.roll.toFixed(3)}, pitch ${air.pitch.toFixed(3)})`)
  })
}

for (const [name, tilt] of DROPS.slice(0, 5)) {
  test(`held on the floor ${name}: no part goes into it`, () => {
    const air = fresh()
    air.hold({ z: 0, ...tilt })
    const { deepest, rest } = run(air, 1)
    assert.ok(deepest <= SINK, `a part ${mm(deepest)} into the floor`)
    assert.ok(rest <= FLOAT, `held down, its lowest part ${mm(rest)} above the floor`)
  })
}

if (failed) { console.log(`${failed} failed`); process.exit(1) }
console.log('all passed')
