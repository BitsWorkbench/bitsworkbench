// Props in a room, as the world has them: obstacles the robots meet (the
// same turned boxes, upright cylinders and ramps a room's impostors are,
// world/environment.js) and what they lay on the floor for the line sensors
// (mats, discs, tape, world/floor.js). The records are src/sim/props.js's.
//
// `assets` carries what some kinds need from sim-assets/props/: `models`,
// the manifest of the models' impostors (sim/tools/build-props.mjs), and
// `pictures`, each picture mat's reflectance ({ width, height, data }), and
// `face(card)`, a card's face as the line sensors see it (the same), or
// null. A prop whose asset is not there yet lays nothing, or (a card) only
// its color.
//
// Every obstacle a prop makes carries its reflectance (`refl`, 0 to 1, from
// its color): how much of the proximity sensors' light it sends back, and
// what the line sensors see on top of it.
import { PROP_KINDS, TAPE, PAPER_CUP, TENT_CARD, startsBoard, propMoves, propMass } from '../props.js'
import { Movers, moverSpec } from './movers.js'
import { Environment } from './environment.js'
import { sincos } from './fmath.js'
import { cardFrame, cardRound, reflectanceOf } from '../cards.js'
import { COURSES, TAPE_WIDTH, TAPE_REFLECTANCE, MAT_REFLECTANCE } from './courses.js'

const WHITE = 0.85
// A hoop's tube, its stand's post and foot (m).
export const HOOP_TUBE = 0.03
export const POST_R = 0.0125
export const FOOT = { r: 0.1, h: 0.008 }
// A hoop is this many straight pieces round, for the physics.
const HOOP_PIECES = 20
// A wall's thickness, a pole's diameter (m).
export const WALL_D = 0.03
export const POLE_D = 0.025
// A sumo ring's white edge, a share of its radius (2.5 cm on a 77 cm ring, as robot sumo's).
export const SUMO_EDGE = 0.065
// What a model sends back to the proximity sensors, a share of the light.
const MODEL_REFLECTANCE = 0.6
// A standing card stops what meets it: as thick as this.
const CARD_THICK = 0.003
// A sphere is this many slices, for the physics.
const SLICES = 6
// A ramp's low end stands this high: over the flat props' top layer (a
// course's mat and its tape, view/over-floor.js), so they stop at its foot
// rather than showing on up its slope. Lower than a CodeBot's step, so it
// still drives on.
export const RAMP_TOE = 0.006

// Lay props in a room: their obstacles in with the room's, their mats and
// tape on its floor, and those that move as bodies (world/movers.js:
// env.movers, which the world steps). Returns the props as placed, each with
// where it stands in the room (wx, wy: m; z, the floor under it), and where
// a CodeBot starts on the first line course and a CodeAIR on the first
// helipad.
export function layProps(env, props = [], assets = {}) {
  env.setProps([])
  const before = env.movers
  env.movers = null
  env.floor.clear()
  const moving = []
  const at = env.courseAt ?? { x: 0, y: 0, z: 0 }
  const obstacles = []
  const cards = []
  const placed = []
  const starts = {}
  for (const p of props) {
    const k = PROP_KINDS[p.kind]
    if (!k) continue
    const wx = at.x + p.x, wy = at.y + p.y
    // the floor there as the room has it (a stage's top on a stage)
    const z = env.supportAt(wx, wy, (at.z ?? 0) + 0.02)
    const q = { ...p, wx, wy, z }
    const refl = reflectanceOf(p.color, MODEL_REFLECTANCE)
    // one that moves: a body, laid with the rest below (a model, once its size is known)
    if (propMoves(p) && (!k.model || assets.models?.[k.model])) {
      moving.push(moverSpec({ ...q, refl }, { mass: propMass(p), model: assets.models?.[k.model], toe: RAMP_TOE }))
      placed.push(q)
      continue
    }
    const add = (o) => obstacles.push({ ...o, refl })
    const lay = LAY[p.kind] ?? (k.model ? layModel : null)
    const start = lay?.(q, { env, add, assets, k, cards })
    const board = startsBoard(p)
    if (start && board && !starts[board]) starts[board] = start
    placed.push(q)
  }
  if (moving.length) {
    // each on whatever still prop it was put on (a ball on a box), never
    // inside it: on a ramp, its base along the slope (`tilt`, the slope's
    // normal); else over the highest of it under its base
    for (const s of moving) {
      const { x, y } = s.place
      const ramp = rampUnder(obstacles, x, y)
      if (ramp && ramp.top >= s.place.z) {
        s.place.z = ramp.top
        s.place.tilt = ramp.n
        continue
      }
      for (const [px, py] of basePoints(s)) s.place.z = Math.max(s.place.z, topUnder(obstacles, px, py))
    }
    env.movers = new Movers(env, moving, [...env.roomObstacles, ...obstacles])
    env.movers.stack()
    // laid again with the world running: what was not changed stays where it got to
    if (before) env.movers.keep(before)
    env.setProps([...obstacles, ...env.movers.obstacles()])
  } else env.setProps(obstacles)
  env.cards = cards
  return { props: placed, starts }
}

// Where a moving prop's base meets the floor, placed and turned as it is:
// its middle and its solids' lowest corners (a sphere's lowest point).
function basePoints(s) {
  const { x, y, yaw } = s.place
  const [sn, c] = sincos(yaw)
  const out = [[x, y]]
  for (const part of s.shape.parts) {
    const low = part.v ? part.v.filter((v) => v[2] < Math.min(...part.v.map((w) => w[2])) + 0.001) : [part.c]
    for (const [lx, ly] of low) out.push([x + lx * c - ly * sn, y + lx * sn + ly * c])
  }
  return out
}

// The ramp whose slope is the highest top over (x, y): { top, n (its
// slope's normal) }, or null when that is not a ramp.
function rampUnder(obstacles, x, y) {
  let top = -Infinity, best = null
  for (const o of obstacles) {
    if (o.thin || !Environment.contains(o, x, y)) continue
    const t = Environment.top(o, x, y)
    if (t > top) { top = t; best = o }
  }
  if (!best?.ramp) return null
  const rise = (best.max[2] - best.min[2]) / (2 * best.ob.hx), l = Math.sqrt(1 + rise * rise)
  return { top, n: [(-rise * best.ob.c) / l, (-rise * best.ob.s) / l, 1 / l] }
}

// The highest top of the obstacles over (x, y) (-Infinity: none).
function topUnder(obstacles, x, y) {
  let top = -Infinity
  for (const o of obstacles) {
    if (o.thin) continue
    const [cx, cy] = Environment.nearest(o, x, y)
    if ((cx - x) * (cx - x) + (cy - y) * (cy - y) > 1e-12) continue
    const t = Environment.top(o, x, y)
    if (t > top) top = t
  }
  return top
}

// Each kind's laying: obstacles through `add`, mats and tape on env.floor.
// Returns a start for a kind that has one.
const LAY = {
  box: (q, { add }) => add(turnedBox(q, q.size[0] / 2, q.size[1] / 2, q.z, q.z + q.size[2])),
  wall: (q, { add }) => add(turnedBox(q, q.size[0] / 2, WALL_D / 2, q.z, q.z + q.size[2])),
  // a ramp's obstacle starts at its toe (below that it is floor to a robot);
  // the props that move meet it from the floor under it, `base`
  ramp: (q, { add }) => add({ ...turnedBox(q, q.size[0] / 2, q.size[1] / 2, q.z + RAMP_TOE, q.z + Math.max(q.size[2], RAMP_TOE)), ramp: true, base: q.z }),
  cylinder: (q, { add }) => add(cylinder(q.wx, q.wy, q.size[0] / 2, q.z, q.z + q.size[2])),
  // as wide as its rim (the props that move meet its own shape, world/movers.js)
  tent: (q, { add }) => {
    const s = q.size[0], [s2, c2] = sincos(TENT_CARD.apart / 2)
    add(turnedBox(q, TENT_CARD.side * s2 * s, (TENT_CARD.w / 2) * s, q.z, q.z + TENT_CARD.side * c2 * s))
  },
  cup: (q, { add }) => add(cylinder(q.wx, q.wy, PAPER_CUP.top * q.size[0], q.z, q.z + PAPER_CUP.h * q.size[0])),
  pole: (q, { add }) => {
    add(cylinder(q.wx, q.wy, FOOT.r, q.z, q.z + FOOT.h))
    add(cylinder(q.wx, q.wy, POLE_D / 2, q.z, q.z + q.size[2]))
  },
  sphere: (q, { add }) => {
    // stacked slices, each as wide as the ball at its widest within it; the
    // props that move meet the ball itself (`ball`, world/movers.js)
    const r = q.size[0] / 2
    const ball = { c: [q.wx, q.wy, q.z + r], r }
    for (let i = 0; i < SLICES; i++) {
      const a = -r + (2 * r * i) / SLICES, b = a + (2 * r) / SLICES
      const widest = a < 0 && b > 0 ? r : Math.sqrt(Math.max(0, r * r - Math.min(a * a, b * b)))
      add({ ...cylinder(q.wx, q.wy, Math.max(0.002, widest), q.z + r + a, q.z + r + b), ball })
    }
  },
  hoop: (q, { add }) => {
    for (const o of hoopPieces(q)) add(o)
    const [, , zc, R] = hoopShape(q)
    add(cylinder(q.wx, q.wy, FOOT.r, q.z, q.z + FOOT.h))
    add(cylinder(q.wx, q.wy, POST_R, q.z, q.z + zc - R - HOOP_TUBE / 2))
  },
  card: (q, { env, add, assets, cards }) => {
    const [w, h, lift] = q.size
    const tilt = q.tilt ?? 0
    const frame = cardFrame({ x: q.wx, y: q.wy, z: q.z + lift, yaw: q.yaw, tilt, w, h, round: cardRound(q) })
    cards.push({ ...frame, refl: reflectanceOf(q.color) })
    if (tilt < 0.05 && lift < 0.005) {
      // on the floor: the line sensors see its face; where no face is drawn
      // (no OffscreenCanvas, as in Node), a round one is a disc of its color
      const face = assets.face?.(q) ?? null
      if (!face && cardRound(q)) env.floor.addDisc(q.wx, q.wy, Math.min(w, h) / 2, reflectanceOf(q.color))
      else env.floor.addTurnedMat(q.wx, q.wy, w / 2, h / 2, q.yaw, reflectanceOf(q.color), face)
      return { x: q.wx, y: q.wy, z: q.z, heading: q.yaw + Math.PI / 2 }
    }
    if (tilt > 1.2) {
      // standing: a thin wall, as high as it reaches
      const half = (Math.sin(tilt) * h) / 2
      add(turnedBox(q, w / 2, CARD_THICK / 2 + (Math.cos(tilt) * h) / 2, q.z + lift - half, q.z + lift + half))
    }
  },
  sumo: (q, { env }) => {
    // a black ring with a white edge, as robot sumo's
    const r = q.size[0] / 2
    env.floor.addDisc(q.wx, q.wy, r, WHITE)
    env.floor.addDisc(q.wx, q.wy, r * (1 - SUMO_EDGE), 0.05)
  },
  tape: (q, { env }) => {
    const h = q.size[0] / 2
    env.floor.addTape([turn(q, -h, 0), turn(q, h, 0)], TAPE, TAPE_REFLECTANCE)
  },
  map: (q, { env, assets }) => {
    const pic = assets.pictures?.map
    const h = q.size[0] / 2
    env.floor.addTurnedMat(q.wx, q.wy, h, h, q.yaw, MAT_REFLECTANCE, pic ?? null)
  },
}
for (const id of ['oval', 'eight', 'gap', 'tee']) {
  LAY[id] = (q, { env }) => {
    const c = COURSES[PROP_KINDS[id].course]
    const [x0, y0, x1, y1] = c.mat
    const [mx, my] = turn(q, (x0 + x1) / 2, (y0 + y1) / 2)
    env.floor.addTurnedMat(mx, my, (x1 - x0) / 2, (y1 - y0) / 2, q.yaw, MAT_REFLECTANCE)
    for (const pts of c.tapes) env.floor.addTape(pts.map(([x, y]) => turn(q, x, y)), TAPE_WIDTH, TAPE_REFLECTANCE)
    const [sx, sy] = turn(q, c.spawn.x, c.spawn.y)
    return { x: sx, y: sy, z: q.z, heading: c.spawn.heading + q.yaw }
  }
}

// A model: its impostors from the manifest, scaled and turned. Boxes come
// back turned boxes; cylinders, upright cylinders.
function layModel(q, { add, assets, k }) {
  const m = assets.models?.[k.model]
  if (!m) return
  const s = q.size[0]
  for (const o of m.impostors) {
    const z0 = q.z + o.min[2] * s, z1 = q.z + o.max[2] * s
    if (o.r) {
      const [cx, cy] = turn(q, o.c[0] * s, o.c[1] * s)
      add(cylinder(cx, cy, o.r * s, z0, z1))
    } else {
      const [cx, cy] = turn(q, ((o.min[0] + o.max[0]) / 2) * s, ((o.min[1] + o.max[1]) / 2) * s)
      add(turnedBox({ wx: cx, wy: cy, yaw: q.yaw }, ((o.max[0] - o.min[0]) / 2) * s, ((o.max[1] - o.min[1]) / 2) * s, z0, z1))
    }
  }
}

// A point of a prop's own frame (x along its yaw) in the room.
function turn(q, x, y) {
  const c = Math.cos(q.yaw), s = Math.sin(q.yaw)
  return [q.wx + x * c - y * s, q.wy + x * s + y * c]
}

// A box turned to a prop's yaw, centred where it stands (wx, wy).
function turnedBox(q, hx, hy, z0, z1) {
  const c = Math.cos(q.yaw), s = Math.sin(q.yaw)
  const ex = Math.abs(c) * hx + Math.abs(s) * hy, ey = Math.abs(s) * hx + Math.abs(c) * hy
  return { name: q.kind ?? 'prop', min: [q.wx - ex, q.wy - ey, z0], max: [q.wx + ex, q.wy + ey, z1], ob: { cx: q.wx, cy: q.wy, hx, hy, c, s } }
}

function cylinder(cx, cy, r, z0, z1) {
  return { name: 'prop', min: [cx - r, cy - r, z0], max: [cx + r, cy + r, z1], c: [cx, cy], r }
}

// A hoop: its ring stands across its own x (a drone flies through along
// x), its middle h over the floor. [outer diameter, -, h]; the middle never
// so low that the ring meets the foot. Returns [wx, wy, zc, R] (R: the
// tube's middle line).
export function hoopShape(q) {
  const R = q.size[0] / 2 - HOOP_TUBE / 2
  const zc = Math.max(q.size[2], R + HOOP_TUBE + 0.05)
  return [q.wx, q.wy, zc, R]
}

// The ring as straight pieces, each a box turned to the hoop's yaw, as
// thick as the tube along x, round the ring across y and up z.
function hoopPieces(q) {
  const [, , zc, R] = hoopShape(q)
  const t = HOOP_TUBE / 2
  const out = []
  for (let i = 0; i < HOOP_PIECES; i++) {
    const a0 = (2 * Math.PI * i) / HOOP_PIECES, a1 = (2 * Math.PI * (i + 1)) / HOOP_PIECES
    const ys = [R * Math.cos(a0), R * Math.cos(a1)], zs = [R * Math.sin(a0), R * Math.sin(a1)]
    const y0 = Math.min(...ys) - t, y1 = Math.max(...ys) + t
    const z0 = Math.min(...zs) - t, z1 = Math.max(...zs) + t
    const [cx, cy] = turn(q, 0, (y0 + y1) / 2)
    out.push({ ...turnedBox({ kind: 'hoop', wx: cx, wy: cy, yaw: q.yaw }, t, (y1 - y0) / 2, q.z + zc + z0, q.z + zc + z1), thin: true })
  }
  return out
}
