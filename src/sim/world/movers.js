// Props that move: a tennis ball a CodeBot pushes and that rolls, a water
// bottle that tips, balloons that drift, and any shape not marked Immovable.
// Each is a rigid body in three dimensions under gravity, air drag and (a
// balloon) the air's lift, meeting the room's floor and obstacles, the other
// props that move, and the robots, which push it as they go and are not
// pushed back (world/codebot.js, world/codeair.js meet only the props they
// cannot push: `resist`, below). A flying CodeAIR's downdraft blows on them
// (`airAt`).
//
// Contacts are stiff springs with damping and friction, stepped in short
// substeps (as world/tumble.js's): each body's stiffness goes with its mass,
// so a balloon and a heavy box settle alike, and the damping is set from
// the two surfaces' restitution, multiplied, as BotSim's Ammo.js did. A body
// still for a while sleeps until something reaches it.
//
// Only exact operations feed the state (world/fmath.js): + - * / and sqrt.
//
// Frames: x east, y north, z up, metres. A body's own frame is its prop's as
// placed: its origin at the middle of its base, its x along the prop's yaw,
// its z up; `q` turns that frame into the room's.
import { sincos, atan2 } from './fmath.js'
import { touch, touchPlane, placeHull, boundOf, cylinderHull, turnedHull, boxHull, extrude } from './convex.js'
import { airSolids, airSolidsAt, reach } from './codeair.js'
import { PAPER_CUP, TENT_CARD } from '../props.js'

const AIR_DENSITY = 1.2                 // kg/m^3
// The floor's and the obstacles' own friction and restitution, as BotSim's
// rooms had them (GROUND_FRICTION, GROUND_RESTITUTION), multiplied by each
// prop's own; a robot's plastic.
const FLOOR = { friction: 0.8, restitution: 0.7 }
const ROBOT = { friction: 0.5, restitution: 0.5 }
// Contacts: each spring's natural frequency (rad/s, for the mass it holds),
// and the substeps a 1 ms tick takes.
const W = 2 * Math.PI * 50
const SUBSTEPS = 4
// Pressed this deep by a robot (m), a prop is pinned: met as an obstacle
// while the robot stays within PIN_NEAR of it, and this long (s) after.
const PIN_DEPTH = 0.004
const PIN_NEAR = 0.003
const PIN_TIME = 0.2
// For its first YOUNG_TIME (s) awake after it is laid, a contact deeper than
// MAX_DEPTH (m) pushes a prop off no faster than SEP_SPEED (m/s): props laid
// overlapping come apart gently.
const YOUNG_TIME = 0.5
const MAX_DEPTH = 0.0005
const SEP_SPEED = 0.3
// Each contact's spring is as stiff as for at least this mass (kg), and
// at most STIFF_RATIO times the mass it holds: a flat base meets the floor
// at a dozen points at once, which a substep must still follow.
const STIFF_MASS = 0.1
const STIFF_RATIO = 4
// A balloon's skin (kg): what the air it displaces never lifts.
const BALLOON_SKIN = 0.002
// Asleep after this long this still; woken by air that pushes it with
// WAKE_SHARE of what it takes to slide it, looked for every WAKE_EVERY ticks.
const SLEEP_SPEED = 0.01, SLEEP_TURN = 0.1, SLEEP_TIME = 0.5, WAKE_SHARE = 0.2, WAKE_EVERY = 8

// CodeAIR's downdraft. Its four rotors' thrust T pushes air down through
// their disks (area A) at v = sqrt(T / (2 rho A)), and the stream speeds up
// to twice that as it narrows below them (momentum theory: 2 v at half the
// area). Below, it widens (by SPREAD a metre down) and slows to keep its
// momentum. At the floor it turns outward: fastest about a jet's width out
// (the stagnation region of an impinging jet), then a wall jet that slows
// as r^-1.125 (measured: about r^-1.1, Poreh, Tsuei and Cermak 1967) in a
// layer half as fast at WALL_RISE r up (its half-velocity height, about
// 0.09 r in the same measurements), thin over the floor.
const ROTOR_RADIUS = 0.028              // m, a CodeAIR propeller (its model, CodeAIR.glb)
const SPREAD = 0.2
// The stream is fastest in its middle, falling off as e^-(r/w)^2: there
// sqrt(2) its mean, so it carries the momentum the thrust gives it.
const PEAK = Math.SQRT2
const WALL_RISE = 0.09
// Moving air pushes on a body's faces (`panels`, no bigger than PANEL a side):
// each facing it by the air's momentum into it, rho (u.n)^2 (Newton's impact
// rule), scaled by IMPACT and the kind's drag so a cylinder side-on has its
// drag; a ball by its drag. So a jet on part of a body turns it, and a jet
// on a slope (a bottle's shoulder) pushes it aside.
const PANEL = 0.06
const IMPACT = 0.75
// Air slower than this on a panel (m/s) pushes it too little to count.
const STILL_AIR = 0.05
const AIR_REACH = 1.5                   // m: past this, nothing

/**
 * The props that move in a room, laid by world/props.js. `specs`: each
 * { id, shape, mass, com, inertia, friction, restitution, drag, rolling,
 * volume, resist, place: { x, y, z, yaw } } (moverSpec, below).
 * `still`: the room's obstacles that never move.
 */
export class Movers {
  constructor(env, specs, still) {
    this.env = env
    this.still = still
    this.bodies = specs.map((s) => new Body(s))
    this.bodies.forEach((b, i) => { b.index = i })
    this.ticks = 0
    this.reset()
  }

  // Each body as it was in `old` (Movers), where its prop is unchanged.
  keep(old) {
    const was = new Map(old.bodies.map((b) => [b.spec.id, b]))
    for (const b of this.bodies) {
      const o = was.get(b.spec.id)
      if (!o || o.spec.key !== b.spec.key) continue
      for (const f of ['p', 'v', 'w', 'q', 'R']) b[f] = o[f]
      // awake, to settle on whatever is under it now
      b.wakeUp()
      b.bound()
    }
    this.setObstacles()
  }

  // Laid where another is (a ball on a box that moves): each on the top of
  // those under its place, the bigger ones first.
  stack() {
    const area = (b) => (b.box.max[0] - b.box.min[0]) * (b.box.max[1] - b.box.min[1])
    const order = [...this.bodies].sort((a, b) => area(b) - area(a))
    const laid = []
    for (const b of order) {
      const { x, y } = b.spec.place
      let top = b.spec.place.z
      for (const u of laid) {
        if (x >= u.box.min[0] && x <= u.box.max[0] && y >= u.box.min[1] && y <= u.box.max[1] && u.box.max[2] > top) top = u.box.max[2]
      }
      if (top > b.spec.place.z) { b.spec.place.z = top; b.reset() }
      laid.push(b)
    }
    this.setObstacles()
  }

  // Every body back where it was placed, at rest.
  reset() {
    for (const b of this.bodies) b.reset()
    this.setObstacles()
  }

  // The obstacles the room has for them (proximity sensors, the robots that
  // cannot push them): their shapes as they lie now, kept in the room's list.
  obstacles() {
    return this.bodies.map((b) => b.obstacle)
  }

  setObstacles() {
    for (const b of this.bodies) b.updateObstacle()
  }

  // Step dt seconds, the devices as they are now.
  step(dt, devices) {
    if (!this.bodies.length) return
    const pushers = devices.map(pusherOf).filter(Boolean)
    const fans = devices.map(fanOf).filter(Boolean)
    this.ticks++
    for (const b of this.bodies) b.near = this.nearby(b)
    this.wake(pushers, fans)
    const awake = this.bodies.filter((b) => !b.asleep)
    if (!awake.length) return
    const h = dt / SUBSTEPS
    for (const b of awake) {
      b.pushed = 0
      b.touched = pushers.some((p) => b.resist <= p.push && overlap(b.box, p.box, PIN_NEAR))
    }
    for (const b of awake) b.feel(fans, this.env)
    for (let k = 0; k < SUBSTEPS; k++) {
      for (const b of awake) b.startForces(this.env, fans, h)
      for (const b of awake) {
        b.meetStill(b.near)
        for (const p of pushers) if (b.resist <= p.push) b.meetPusher(p)
      }
      // each pair once; a sleeping one is met as it lies
      for (let i = 0; i < this.bodies.length; i++) {
        const a = this.bodies[i]
        for (let j = i + 1; j < this.bodies.length; j++) {
          const c = this.bodies[j]
          if (a.asleep && c.asleep) continue
          if (!overlap(a.box, c.box, 0.005)) continue
          meetBodies(a, c)
        }
      }
      for (const b of awake) b.integrate(h)
    }
    for (const b of awake) {
      if (b.young > 0) b.young -= dt
      b.pin(dt)
      b.updateObstacle()
      b.settle(dt)
    }
  }

  // The still obstacles each body may reach this tick.
  nearby(b) {
    const out = []
    for (const o of this.still) if (overlap(b.box, o, 0.05)) out.push(o)
    return out
  }

  // Wake what a robot reaches, what the air blows on, what a waking body touches.
  wake(pushers, fans) {
    for (const b of this.bodies) {
      if (!b.asleep) continue
      if (pushers.some((p) => b.resist <= p.push && overlap(b.box, p.box, 0.01))) b.wakeUp()
      else if (fans.length && (this.ticks + b.index) % WAKE_EVERY === 0 && b.stirred(fans, this.env)) b.wakeUp()
    }
    for (let changed = true; changed;) {
      changed = false
      for (const a of this.bodies) {
        if (a.asleep) continue
        for (const c of this.bodies) {
          if (c.asleep && overlap(a.box, c.box, 0.005)) { c.wakeUp(); changed = true }
        }
      }
    }
  }

  snapshot() {
    return this.bodies.map((b) => b.pose())
  }
}

// --- a body ------------------------------------------------------------------

class Body {
  constructor(s) {
    this.id = s.id
    this.spec = s
    this.shape = s.shape
    this.m = s.mass
    this.com = s.com
    this.inv = s.inertia.map((v) => 1 / v)
    this.invMost = Math.max(...this.inv)
    this.resist = s.resist
    this.obstacle = { name: 'prop', mover: true, resist: s.resist, refl: s.refl, min: [0, 0, 0], max: [0, 0, 0] }
    this.panels = panelsOf(s.shape)
    // a substep's length, for contacts met before its first (woken mid-tick)
    this.lastH = 0.001 / SUBSTEPS
    this.reach = Math.max(...this.panels.map((q) => Math.sqrt(dot(q.c, q.c)) + (q.r ?? 0)))
  }

  reset() {
    const { x, y, z, yaw, tilt } = this.spec.place
    const [s, c] = sincos(yaw / 2)
    this.q = [0, 0, s, c]
    // laid on a slope: turned from upright to its normal, the shortest way
    if (tilt) {
      const t = [-tilt[1], tilt[0], 0, 1 + tilt[2]], n = Math.sqrt(dot4(t, t))
      this.q = qmul([t[0] / n, t[1] / n, t[2] / n, t[3] / n], this.q)
    }
    this.R = rotation(this.q)
    const cw = mul(this.R, this.com)
    this.p = [x + cw[0], y + cw[1], z + cw[2]]
    this.v = [0, 0, 0]
    this.w = [0, 0, 0]
    this.F = [0, 0, 0]
    this.T = [0, 0, 0]
    this.asleep = true
    this.stillFor = 0
    this.near = []
    this.pushed = 0
    this.young = YOUNG_TIME
    this.pinnedFor = 0
    this.obstacle.pinned = false
    this.bound()
  }

  wakeUp() { this.asleep = false; this.stillFor = 0 }

  // A point of its own frame in the room.
  toRoom(l) {
    const r = mul(this.R, [l[0] - this.com[0], l[1] - this.com[1], l[2] - this.com[2]])
    return [this.p[0] + r[0], this.p[1] + r[1], this.p[2] + r[2]]
  }

  // Its middle (the middle of the box round its shape), where the air pushes.
  centre() { return this.toRoom(this.shape.middle) }

  // The velocity of its material at a point of the room.
  velocityAt(P) {
    const r = [P[0] - this.p[0], P[1] - this.p[1], P[2] - this.p[2]]
    const c = cross(this.w, r)
    return [this.v[0] + c[0], this.v[1] + c[1], this.v[2] + c[2]]
  }

  // Its solids as it lies now (world/convex.js), and the box round them for
  // the quick tests.
  bound() {
    const t0 = this.toRoom([0, 0, 0])
    this.solids = this.shape.parts.map((s) => (s.v ? placeHull(s, this.R, t0) : { c: this.toRoom(s.c), r: s.r }))
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
    for (const s of this.solids) {
      const b = boundOf(s)
      for (let i = 0; i < 3; i++) { if (b.min[i] < min[i]) min[i] = b.min[i]; if (b.max[i] > max[i]) max[i] = b.max[i] }
    }
    this.box = { min, max }
  }

  // Gravity, the air's lift and drag, ready for the contacts to add theirs
  // over a substep of h seconds.
  startForces(env, fans, h) {
    this.lastH = h
    const m = this.m, s = this.spec
    this.F = [0, 0, -m * GRAVITY + AIR_DENSITY * s.volume * GRAVITY]
    this.T = [0, 0, 0]
    if (this.wind) this.blown(h)
    else this.drag(this.centre(), ZERO, 1, h)
    // the air against its turning, never more than stops it in a substep
    const ws = Math.sqrt(dot(this.w, this.w))
    const k = Math.min(0.5 * AIR_DENSITY * s.drag * s.spinDrag * ws, 0.5 / (this.invMost * h))
    for (let i = 0; i < 3; i++) this.T[i] -= k * this.w[i]
  }

  // The still air's drag at P (or the moving air's, u), on a 1/n share of it.
  drag(P, u, n, h) {
    const vc = this.velocityAt(P)
    const rel = [vc[0] - u[0], vc[1] - u[1], vc[2] - u[2]]
    const speed = Math.sqrt(dot(rel, rel))
    if (speed < 1e-6) return
    const area = this.areaAlong(rel, speed) / n
    // never more than takes it to the air's speed in a substep (a big, light prop)
    const k = Math.min(0.5 * AIR_DENSITY * this.spec.drag * area * speed, (0.5 * this.m) / (n * h))
    this.force([-k * rel[0], -k * rel[1], -k * rel[2]], P)
  }

  // The air at each of its panels this tick (null in still air, out of
  // every fan's reach, or where it blows on none faster than STILL_AIR: then
  // the still air's drag on it as a whole).
  feel(fans, env) {
    this.wind = null
    if (!this.reached(fans)) return
    const R = this.R, t = this.toRoom([0, 0, 0])
    const wind = []
    let blows = false
    for (const q of this.panels) {
      const c = q.c
      const P = [R[0] * c[0] + R[1] * c[1] + R[2] * c[2] + t[0], R[3] * c[0] + R[4] * c[1] + R[5] * c[2] + t[1], R[6] * c[0] + R[7] * c[1] + R[8] * c[2] + t[2]]
      const u = airAt(fans, P[0], P[1], P[2], env, spanOf(q, R))
      if (u[0] * u[0] + u[1] * u[1] + u[2] * u[2] >= STILL_AIR * STILL_AIR) blows = true
      wind.push({ q, P, u, n: q.r ? null : mul(R, q.n) })
    }
    if (blows) this.wind = wind
  }

  // Whether any fan's air reaches it.
  reached(fans) {
    const c = this.centre(), reach = AIR_REACH + this.reach
    return fans.some((f) => (c[0] - f.x) * (c[0] - f.x) + (c[1] - f.y) * (c[1] - f.y) <= reach * reach)
  }

  // Whether the air pushes it hard enough to wake it: the most it could
  // push, every panel square on to the air there.
  stirred(fans, env) {
    if (!this.reached(fans)) return false
    let push = 0
    for (const q of this.panels) {
      const P = this.toRoom(q.c)
      const u = airAt(fans, P[0], P[1], P[2], env, spanOf(q, this.R))
      const a = q.r ? 0.5 * Math.PI * q.r * q.r : IMPACT * q.a
      push += a * this.spec.drag * AIR_DENSITY * (u[0] * u[0] + u[1] * u[1] + u[2] * u[2])
    }
    return push > WAKE_SHARE * this.resist
  }

  // Moving air on its panels: each pushed in by the air's momentum into it,
  // a ball's by its drag. Never more than takes it to the air's speed in a
  // substep.
  blown(h) {
    const n = this.panels.length, most = (0.5 * this.m) / (n * h)
    const k = IMPACT * this.spec.drag * AIR_DENSITY
    const p = this.p, v = this.v, w = this.w, F = this.F, T = this.T
    for (const { q, P, u, n: m } of this.wind) {
      if (q.r) { this.drag(P, u, n, h); continue }
      const rx = P[0] - p[0], ry = P[1] - p[1], rz = P[2] - p[2]
      const into = (u[0] - v[0] - (w[1] * rz - w[2] * ry)) * m[0] + (u[1] - v[1] - (w[2] * rx - w[0] * rz)) * m[1] + (u[2] - v[2] - (w[0] * ry - w[1] * rx)) * m[2]
      if (into >= 0) continue
      const f = Math.max(k * q.a * into, -most) * into
      const fx = -f * m[0], fy = -f * m[1], fz = -f * m[2]
      F[0] += fx; F[1] += fy; F[2] += fz
      T[0] += ry * fz - rz * fy; T[1] += rz * fx - rx * fz; T[2] += rx * fy - ry * fx
    }
  }

  // Its area seen along a direction of the room.
  areaAlong(d, n) {
    const a = this.shape.areas
    if (a.length === 1) return a[0]
    const l = mulT(this.R, d)
    return (Math.abs(l[0]) * a[0] + Math.abs(l[1]) * a[1] + Math.abs(l[2]) * a[2]) / n
  }

  force(F, P) {
    this.F[0] += F[0]; this.F[1] += F[1]; this.F[2] += F[2]
    const t = cross([P[0] - this.p[0], P[1] - this.p[1], P[2] - this.p[2]], F)
    this.T[0] += t[0]; this.T[1] += t[1]; this.T[2] += t[2]
  }

  // The room: its floor and the obstacles near it.
  meetStill(near) {
    const hits = []
    // each solid once (a sphere prop's slices are one ball)
    const solids = [...new Set(near.map(stillSolid))]
    for (const s of this.solids) {
      touchPlane(s, UP, 0, hits)
      const b = boundOf(s)
      for (const os of solids) if (overlap(b, os.box ??= boundOf(os), 0.001)) touch(s, os, hits)
    }
    for (const h of hits) this.contact(h.p, h.n, h.depth, FLOOR, null, h.r)
  }

  // A robot, by its own solids (a CodeBot's board, battery, gearboxes and tyres).
  meetPusher(p) {
    if (!overlap(this.box, p.box, 0)) return
    const hits = []
    for (const s of this.solids) {
      const b = boundOf(s)
      for (let i = 0; i < p.solids.length; i++) if (overlap(b, p.bounds[i], 0)) touch(s, p.solids[i], hits)
    }
    for (const h of hits) {
      if (h.depth > this.pushed) this.pushed = h.depth
      this.contact(h.p, h.n, h.depth, ROBOT, p.velocityAt(h.p), h.r)
    }
  }

  // A contact at P (on this body), pushing it along n by a spring `depth`
  // deep, against a surface `other` ({ friction, restitution }) moving at
  // `vo` (null: still), or against another body (`body`, which takes the
  // opposite push). A sphere's contact (radius r) also rolls against
  // its rolling resistance.
  contact(P, n, depth, other, vo, r = 0, body = null) {
    const s = this.spec
    const mu = Math.min(10, s.friction * other.friction)
    const e = s.restitution * other.restitution
    const m = body ? (this.m * body.m) / (this.m + body.m) : this.m
    // stiff as if it held at least STIFF_MASS (a heavy box on a tennis ball
    // presses it a couple of millimetres, not a centimetre), never so stiff
    // a substep cannot follow it
    const M = Math.min(Math.max(m, STIFF_MASS), STIFF_RATIO * m)
    const k = M * W * W
    // damped, but never more than a substep can follow at P: there a light
    // thing that turns easily (a card tent's foot) moves far less than m
    // (and two bodies together, the mass both move)
    const at = body ? 1 / (1 / this.massAt(P, n) + 1 / body.massAt(P, n)) : this.massAt(P, n)
    const c = Math.min(2 * damping(e) * W * Math.sqrt(M * m), at / (2 * this.lastH))
    const va = this.velocityAt(P)
    const vb = body ? body.velocityAt(P) : vo ?? ZERO
    const rel = [va[0] - vb[0], va[1] - vb[1], va[2] - vb[2]]
    const vn = dot(rel, n)
    let fn = k * depth - c * vn
    // just laid, overlapping: no faster apart than SEP_SPEED
    if (depth > MAX_DEPTH && (this.young > 0 || (body && body.young > 0))) fn = Math.min(fn, (m * (SEP_SPEED - vn)) / this.lastH)
    if (fn <= 0) return
    const vt = [rel[0] - vn * n[0], rel[1] - vn * n[1], rel[2] - vn * n[2]]
    const st = Math.sqrt(dot(vt, vt))
    let F = [fn * n[0], fn * n[1], fn * n[2]]
    if (st > 1e-9) {
      const ft = Math.min(mu * fn, 2 * m * W * st) / st
      F = [F[0] - ft * vt[0], F[1] - ft * vt[1], F[2] - ft * vt[2]]
    }
    this.force(F, P)
    if (body) body.force([-F[0], -F[1], -F[2]], P)
    // rolling resistance: against its turning across the contact, and
    // as much against its spinning about the contact (its patch's friction)
    if (r && s.rolling) {
      const wn = dot(this.w, n)
      const wt = [this.w[0] - wn * n[0], this.w[1] - wn * n[1], this.w[2] - wn * n[2]]
      const sw = Math.sqrt(dot(wt, wt))
      const most = 1 / (this.inv[0] * this.lastH)
      const t = s.rolling * fn * r
      if (sw > 1e-6) {
        const tw = Math.min(t, sw * most) / sw
        this.T[0] -= tw * wt[0]; this.T[1] -= tw * wt[1]; this.T[2] -= tw * wt[2]
      }
      const an = wn < 0 ? -wn : wn
      if (an > 1e-6) {
        const tn = Math.min(t, an * most) / an * wn
        this.T[0] -= tn * n[0]; this.T[1] -= tn * n[1]; this.T[2] -= tn * n[2]
      }
    }
  }

  // The mass a push along n at P moves, as it turns too:
  // 1 / (1/m + (r x n) . I^-1 (r x n)), its inertia I turned as it lies.
  massAt(P, n) {
    const l = mulT(this.R, cross([P[0] - this.p[0], P[1] - this.p[1], P[2] - this.p[2]], n))
    return 1 / (1 / this.m + this.inv[0] * l[0] * l[0] + this.inv[1] * l[1] * l[1] + this.inv[2] * l[2] * l[2])
  }

  integrate(h) {
    const im = 1 / this.m
    for (let i = 0; i < 3; i++) this.v[i] += this.F[i] * im * h
    // the turning, in its own frame (the inertia is about its own axes)
    const tl = mulT(this.R, this.T)
    const wl = mulT(this.R, this.w)
    for (let i = 0; i < 3; i++) wl[i] += tl[i] * this.inv[i] * h
    this.w = mul(this.R, wl)
    for (let i = 0; i < 3; i++) this.p[i] += this.v[i] * h
    // q' = q + h/2 (w, 0) q, then made unit again
    const [x, y, z, s] = this.q, [a, b, c] = this.w, f = h / 2
    const q = [x + f * (a * s + b * z - c * y), y + f * (b * s + c * x - a * z), z + f * (c * s + a * y - b * x), s - f * (a * x + b * y + c * z)]
    const n = Math.sqrt(dot4(q, q))
    this.q = [q[0] / n, q[1] / n, q[2] / n, q[3] / n]
    this.R = rotation(this.q)
    this.bound()
  }

  // Pressed deep by a robot, it cannot get out of the way (against a wall,
  // another prop): the robot meets it as an obstacle instead, as long as it
  // stays against it, and a moment after.
  pin(dt) {
    const held = this.pushed > PIN_DEPTH || (this.obstacle.pinned && this.touched)
    this.pinnedFor = held ? PIN_TIME : Math.max(0, this.pinnedFor - dt)
    this.obstacle.pinned = this.pinnedFor > 0
  }

  // Still long enough (and not pinned): asleep.
  settle(dt) {
    // a body gone wrong goes back where it was placed rather than poison the room
    if (!(Number.isFinite(this.p[0] + this.p[1] + this.p[2]) && Number.isFinite(this.v[0] + this.v[1] + this.v[2] + this.w[0] + this.w[1] + this.w[2]))) {
      this.reset()
      this.updateObstacle()
      return
    }
    const still = !this.obstacle.pinned && dot(this.v, this.v) < SLEEP_SPEED * SLEEP_SPEED && dot(this.w, this.w) < SLEEP_TURN * SLEEP_TURN
    this.stillFor = still ? this.stillFor + dt : 0
    if (this.stillFor >= SLEEP_TIME) {
      this.asleep = true
      this.v = [0, 0, 0]; this.w = [0, 0, 0]
    }
  }

  // Its obstacle in the room's list, as it lies now: upright, its own shape
  // (an upright cylinder; a turned box; a ramp); else the box round it.
  updateObstacle() {
    const o = this.obstacle, sh = this.shape
    delete o.c; delete o.r; delete o.ob; delete o.ramp
    o.solids = this.solids              // what a robot that cannot push it meets
    o.min = [...this.box.min]; o.max = [...this.box.max]
    const up = this.R[8]                // its z's share of the room's
    if (sh.round) {
      const [cx, cy] = this.toRoom(sh.round.c)
      o.c = [cx, cy]; o.r = sh.round.r
    } else if (sh.boxy && up > 0.995) {
      const [hx, hy] = sh.boxy
      const [ox, oy] = this.toRoom([0, 0, 0])
      const yaw = atan2(this.R[3], this.R[0])
      const [s, c] = sincos(yaw)
      o.ob = { cx: ox, cy: oy, hx, hy, c, s }
      if (sh.ramp) { o.ramp = true; o.min[2] = this.toRoom([0, 0, sh.ramp])[2] }
    } else if (sh.upright && up > 0.995) {
      const [cx, cy] = this.toRoom([0, 0, 0])
      o.c = [cx, cy]; o.r = sh.upright
    }
  }

  // Where its prop's frame is, for the view: its origin and its turn.
  pose() {
    const o = this.toRoom([0, 0, 0])
    return { id: this.id, x: o[0], y: o[1], z: o[2], q: [...this.q] }
  }
}

const GRAVITY = 9.80665
const UP = [0, 0, 1]
const ZERO = [0, 0, 0]

// Two bodies touching: each one's points (or spheres) into the other's shape.
// Touching, both are awake (one asleep wakes, its forces from the next tick).
function wakeBoth(x, y) {
  if (x.asleep) x.wakeUp()
  if (y.asleep) y.wakeUp()
}

function meetBodies(a, b) {
  const hits = [], back = []
  for (const sa of a.solids) {
    const ba = boundOf(sa)
    for (const sb of b.solids) {
      if (!overlap(ba, boundOf(sb), 0)) continue
      // a ball against a hull is met as the ball, for its rolling
      if (sa.v && !sb.v) touch(sb, sa, back)
      else touch(sa, sb, hits)
    }
  }
  if (!hits.length && !back.length) return
  wakeBoth(a, b)
  for (const h of hits) a.contact(h.p, h.n, h.depth, b.spec, null, h.r, b)
  for (const h of back) b.contact(h.p, h.n, h.depth, a.spec, null, h.r, a)
}

/**
 * One of the room's obstacles (world/environment.js) as a solid
 * (world/convex.js), made once: an axis-aligned box, a turned box, an
 * upright cylinder, a ramp (a wedge from the floor under it, `base`, its
 * low end `min[2]` high), or a ball (a sphere prop's slices share one).
 */
export function stillSolid(o) {
  if (o.solid) return o.solid
  if (o.ball) o.solid = o.ball.solid ??= { c: o.ball.c, r: o.ball.r }
  else if (o.r) o.solid = cylinderHull(o.c[0], o.c[1], o.r, o.min[2], o.max[2])
  else {
    const b = o.ob ?? { cx: (o.min[0] + o.max[0]) / 2, cy: (o.min[1] + o.max[1]) / 2, hx: (o.max[0] - o.min[0]) / 2, hy: (o.max[1] - o.min[1]) / 2, c: 1, s: 0 }
    const z0 = o.ramp ? o.base ?? o.min[2] : o.min[2]
    // its outline seen from the side, along its x, pulled out across its y
    const side = o.ramp ? [[-b.hx, z0], [b.hx, z0], [b.hx, o.max[2]], [-b.hx, o.min[2]]] : [[-b.hx, z0], [b.hx, z0], [b.hx, o.max[2]], [-b.hx, o.max[2]]]
    const at = (x, z, y) => [b.cx + x * b.c - y * b.s, b.cy + x * b.s + y * b.c, z]
    o.solid = extrude(side.filter((p, i) => i < 3 || p[1] > z0 || !o.ramp), -b.hy, b.hy, at)
  }
  return o.solid
}

// --- the robots and the air ------------------------------------------------

// A robot as a pusher: its solids as it is now, the box round them, and the
// most it can push (N): a prop whose `resist` is more stops it instead. A
// CodeBot is its own parts (world/codebot.js `solids`), a CodeAIR its own
// (world/codeair.js AIR_PARTS), each leaning as it does.
function pusherOf(d) {
  if (d.kind === 'codebot') {
    const solids = d.solids()
    const [s, c] = sincos(d.heading)
    const vx = d.v * c, vy = d.v * s, om = d.omega
    return withBounds({
      solids, push: CodeBotPush(d.p),
      velocityAt: (P) => [vx - om * (P[1] - d.y), vy + om * (P[0] - d.x), 0],
    })
  }
  if (d.kind === 'codeair') {
    // the box round it from the circle round its parts, and its parts only
    // when a prop comes inside that
    const r = airSolids(d.p.parts).planRadius, [lo, hi] = reach(d.p.parts, d.roll ?? 0, d.pitch ?? 0)
    const vx = d.vx, vy = d.vy, vz = d.vz, om = d.yawRate ?? 0
    let solids = null
    const pusher = {
      push: CodeAIRPush(d.p),
      box: { min: [d.x - r, d.y - r, d.z + lo], max: [d.x + r, d.y + r, d.z + hi] },
      velocityAt: (P) => [vx - om * (P[1] - d.y), vy + om * (P[0] - d.x), vz],
    }
    Object.defineProperty(pusher, 'solids', { get: () => (solids ??= airSolidsAt(d)) })
    Object.defineProperty(pusher, 'bounds', { get: () => pusher.solids.map((s) => s.box) })
    return pusher
  }
  return null
}

function withBounds(p) {
  p.bounds = p.solids.map(boundOf)
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (const b of p.bounds) for (let i = 0; i < 3; i++) { if (b.min[i] < min[i]) min[i] = b.min[i]; if (b.max[i] > max[i]) max[i] = b.max[i] }
  p.box = { min, max }
  return p
}

// What a CodeBot can push (N): its tyres' grip on its weight on them.
export function CodeBotPush(p) {
  return p.tyreGrip * (1 - p.skidLoad) * p.mass * p.gravity
}

// What a CodeAIR can push (N): the most it leans into it.
export function CodeAIRPush(p) {
  return p.mass * p.gravity * p.maxTiltG
}

// A CodeAIR's downdraft: where it is and how fast its rotors push the air.
function fanOf(d) {
  if (d.kind !== 'codeair' || !d.rotors) return null
  const share = (d.rotors[0] ** 2 + d.rotors[1] ** 2 + d.rotors[2] ** 2 + d.rotors[3] ** 2) / 4
  if (share < 0.01) return null
  const T = d.p.mass * d.p.gravity * share
  const v = Math.sqrt(T / (2 * AIR_DENSITY * 4 * Math.PI * ROTOR_RADIUS * ROTOR_RADIUS))
  return { x: d.x, y: d.y, z: d.z, v, floor: null }
}

// The stream `below` metres under a fan: its radius and its speed. At the
// disks it is all four as one (radius 2 R) at v; it narrows and speeds up to
// 2 v within a rotor's radius or so (momentum theory's 1 + b / sqrt(b^2 +
// R^2)), then widens, keeping its momentum.
function streamAt(f, below) {
  const b = Math.max(0, below)
  const s = 1 + b / Math.sqrt(b * b + ROTOR_RADIUS * ROTOR_RADIUS)
  const w0 = (2 * ROTOR_RADIUS) / Math.sqrt(s)
  const w = w0 + SPREAD * b
  return { w, u: (f.v * s * w0) / w }
}

/**
 * The air's velocity at a point of the room (m/s, [x, y, z]) from the
 * CodeAIRs flying (`fans`, fanOf): straight down under each, and outward
 * along the floor round where it lands.
 */
export function airAt(fans, x, y, z, env, span = 0) {
  const u = [0, 0, 0]
  for (const f of fans) {
    const dx = x - f.x, dy = y - f.y
    const r2 = dx * dx + dy * dy
    if (r2 > AIR_REACH * AIR_REACH) continue
    f.floor ??= env.supportAt(f.x, f.y, f.z)
    const up = z - f.floor
    if (up < 0) continue
    // down, under it, stopping on the floor
    const below = f.z - z
    if (below > -0.02) {
      const s = streamAt(f, below)
      u[2] -= PEAK * s.u * fade(r2 / (s.w * s.w)) * (up / (up + s.w * 0.5))
    }
    // outward along the floor, from where it lands
    const r = Math.sqrt(r2)
    if (r < 1e-6) continue
    const s = (f.ground ??= streamAt(f, f.z - f.floor))
    const d = 2 * s.w
    // rising from nothing under it to the jet's speed a jet's width out, then
    // slowing; falling to nothing at its reach
    const q = r / d
    const peak = q <= 1 ? q : 1 / (q * Math.sqrt(Math.sqrt(Math.sqrt(q))))
    const edge = 1 - r2 / (AIR_REACH * AIR_REACH)
    const half = WALL_RISE * Math.max(r, d)
    const k = (PEAK * s.u * peak * edge * edge * layer(up, span, half)) / r
    u[0] += k * dx; u[1] += k * dy
  }
  return u
}

// The faces of a shape, in its own frame, cut to PANEL or smaller: each
// { c, n, a } (its middle, outward normal and area); a ball { c, r } as one.
function panelsOf(sh) {
  const out = []
  let part = 0
  const cut = (a, b, c, n) => {
    const e = [[a, b], [b, c], [c, a]].map(([p, q]) => sub3(q, p))
    const l = e.map((x) => dot(x, x))
    const k = l.indexOf(Math.max(...l))
    if (l[k] > PANEL * PANEL) {
      const [p, q, r] = k === 0 ? [a, b, c] : k === 1 ? [b, c, a] : [c, a, b]
      const m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2]
      cut(p, m, r, n); cut(m, q, r, n)
      return
    }
    const x = cross(e[0], sub3(c, a))
    const lo = [0, 1, 2].map((i) => Math.min(a[i], b[i], c[i])), hi = [0, 1, 2].map((i) => Math.max(a[i], b[i], c[i]))
    out.push({ c: [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3], n, a: Math.sqrt(dot(x, x)) / 2, part, lo, hi })
  }
  // a face against another solid (a bottle's neck on its body), or facing
  // into the air its shape shelters (a tent card's inside), is out of the wind
  const within = (P, own) => sh.parts.some((s) => s !== own && (s.v
    ? s.faces.every((f) => dot(f.n, P) <= f.d)
    : dot(sub3(P, s.c), sub3(P, s.c)) <= s.r * s.r))
  for (const s of sh.parts) {
    part++
    if (!s.v) { out.push({ c: s.c, r: s.r }); continue }
    for (const f of s.faces) {
      const m = [0, 0, 0]
      for (const i of f.idx) for (let j = 0; j < 3; j++) m[j] += s.v[i][j] / f.idx.length
      const out = [m[0] + 1e-4 * f.n[0], m[1] + 1e-4 * f.n[1], m[2] + 1e-4 * f.n[2]]
      if (within(out, s) || (sh.sheltered && sh.sheltered.faces.every((g) => dot(g.n, out) <= g.d))) continue
      for (let i = 0; i < f.idx.length; i++) cut(m, s.v[f.idx[i]], s.v[f.idx[(i + 1) % f.idx.length]], f.n)
    }
  }
  // then joined, those of a part facing much the same way within a PANEL
  // cube, into one pushed where they are, by their area as one
  const joined = new Map()
  for (const q of out) {
    if (q.r) { joined.set(joined.size, q); continue }
    const key = [q.part, Math.round(atan2(q.n[1], q.n[0]) / (Math.PI / 4)) & 7, Math.round(q.n[2] * 2), ...q.c.map((v) => Math.floor(v / PANEL))].join()
    const j = joined.get(key) ?? { c: [0, 0, 0], n: [0, 0, 0], a: 0, lo: [...q.lo], hi: [...q.hi] }
    for (let i = 0; i < 3; i++) {
      j.c[i] += q.c[i] * q.a; j.n[i] += q.n[i] * q.a
      j.lo[i] = Math.min(j.lo[i], q.lo[i]); j.hi[i] = Math.max(j.hi[i], q.hi[i])
    }
    j.a += q.a
    joined.set(key, j)
  }
  return [...joined.values()].map((j) => {
    if (j.r) return j
    const l = Math.sqrt(dot(j.n, j.n))
    // and how far it reaches from its middle each way, for the air over it
    return { c: j.c.map((v) => v / j.a), n: j.n.map((v) => v / l), a: l, half: [0, 1, 2].map((i) => (j.hi[i] - j.lo[i]) / 2) }
  })
}
// How far a panel reaches up and down from its middle, turned by R.
function spanOf(q, R) {
  return q.r ?? Math.abs(R[6]) * q.half[0] + Math.abs(R[7]) * q.half[1] + Math.abs(R[8]) * q.half[2]
}
function sub3(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }

// The outward layer's share of its speed at `up` over the floor, half as
// fast WALL_RISE r up: over a face reaching `span` up and down from there,
// the share that pushes it as hard (the root of its mean square, the part
// above the floor, by Simpson's rule).
function layer(up, span, half) {
  const at = (y) => fade((0.69 * y * y) / (half * half))
  if (span < 0.1 * half) return at(up)
  const lo = Math.max(0, up - span), hi = up + span, m = (lo + hi) / 2
  const a = at(lo), b = at((lo + m) / 2), c = at(m), d = at((m + hi) / 2), e = at(hi)
  const mean = (a * a + 4 * b * b + 2 * c * c + 4 * d * d + e * e) / 12
  return Math.sqrt((mean * (hi - lo)) / (2 * span))
}

// e^-x, near enough, from exact operations: 1 / (1 + x + x^2/2 + x^3/6).
function fade(x) {
  return 1 / (1 + x * (1 + x * (0.5 + x / 6)))
}

// The damping ratio that gives a bounce of restitution e (a spring's).
function damping(e) {
  if (e <= 0) return 1
  const l = -ln(e)
  return l / Math.sqrt(Math.PI * Math.PI + l * l)
}

// ln(x) for 0 < x <= 1, from exact operations (its series in (x-1)/(x+1)).
function ln(x) {
  const t = (x - 1) / (x + 1), t2 = t * t
  let s = 0
  for (let k = 25; k >= 0; k--) s = 1 / (2 * k + 1) + t2 * s
  return 2 * t * s
}

// --- maths -----------------------------------------------------------------

function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
// The quaternion product a b (turn by b, then by a).
function qmul([ax, ay, az, aw], [bx, by, bz, bw]) {
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz]
}
function dot4(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
// A 3x3 matrix (row by row) times a vector, and its transpose times one.
function mul(R, v) { return [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]] }
function mulT(R, v) { return [R[0] * v[0] + R[3] * v[1] + R[6] * v[2], R[1] * v[0] + R[4] * v[1] + R[7] * v[2], R[2] * v[0] + R[5] * v[1] + R[8] * v[2]] }
// The rotation a unit quaternion [x, y, z, w] makes.
function rotation([x, y, z, w]) {
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ]
}
function overlap(a, b, m) {
  return a.min[0] - m < b.max[0] && a.max[0] + m > b.min[0] && a.min[1] - m < b.max[1] && a.max[1] + m > b.min[1] && a.min[2] - m < b.max[2] && a.max[2] + m > b.min[2]
}

// --- the shapes --------------------------------------------------------------

/**
 * A moving prop's body, from its kind's physics (MOVES) and its record as
 * placed (world/props.js: wx, wy, z, yaw, size, refl). With it: `mass`
 * (kg), `model` (the model's manifest entry, for its size) and `toe` (a
 * ramp's low end, world/props.js RAMP_TOE).
 */
export function moverSpec(q, { mass, model, toe }) {
  const phys = MOVES[q.kind]
  const sh = phys.shape(q.size, model, toe)
  const inertia = sh.inertia(mass)
  return {
    id: q.id, shape: sh, mass, com: sh.com, inertia,
    friction: phys.friction, restitution: phys.restitution, drag: phys.drag, rolling: phys.rolling ?? 0,
    // the air against its turning: its area, at a lever of its size (A L^3, L from A)
    spinDrag: spinArea(sh),
    // the air it displaces lifts all but its skin's weight, however light it is set
    volume: phys.buoyant ? Math.max(0, Math.min(sh.volume, (mass - BALLOON_SKIN) / AIR_DENSITY)) : 0, refl: q.refl,
    resist: mass * GRAVITY * (phys.rolling ?? phys.friction * FLOOR.friction),
    place: { x: q.wx, y: q.wy, z: q.z, yaw: q.yaw },
    // what makes it this prop as placed: another, laid again, starts over
    key: JSON.stringify([q.kind, q.size, q.wx, q.wy, q.z, q.yaw, mass]),
  }
}

function spinArea(sh) {
  const A = Math.max(...sh.areas), L = Math.sqrt(A / Math.PI)
  return A * L * L * L
}

// Each kind that moves: its friction, restitution and drag (BotSim's, where
// it had the kind), rolling resistance (a share of its load), and its shape
// from its size: its solids (`parts`, world/convex.js: spheres { c, r } and
// hulls) in its own frame. `round`, `upright` and `boxy` say how its
// obstacle is shaped while it stands as placed.
export const MOVES = {
  // BotSim's tennis ball: friction 0.7, restitution 0.7. It had no rolling
  // resistance; a felt ball on a gym floor has some.
  ball: { friction: 0.7, restitution: 0.7, drag: 0.5, rolling: 0.03, shape: (size, model) => balls(model.size[2] * size[0] / 2, true) },
  // BotSim's water bottle: restitution 0.8; its outline turned (BOTTLE).
  bottle: { friction: 0.5, restitution: 0.8, drag: 1.0, shape: (size, model) => bottle(model, size[0]) },
  // BotSim's balloon: friction 0.1, restitution 0.9; its three spheres (the
  // model's impostors). Light, it floats on the air it pushes aside.
  balloon: {
    friction: 0.1, restitution: 0.9, drag: 0.5, buoyant: true,
    shape: (size, model) => balloon(model, size[0]),
  },
  // A tent card (TENT_CARD): card on the floor, hardly a bounce.
  tent: { friction: 0.4, restitution: 0.2, drag: 1.0, shape: (size) => tent(size[0]) },
  // A paper cup: its card on the floor, hardly a bounce (PAPER_CUP).
  cup: { friction: 0.5, restitution: 0.3, drag: 1.0, shape: (size) => cup(size[0]) },
  sphere: { friction: 0.5, restitution: 0.5, drag: 0.5, rolling: 0.01, shape: (size) => balls(size[0] / 2, false) },
  cylinder: { friction: 0.5, restitution: 0.4, drag: 1.0, shape: (size) => cylinder(size[0] / 2, size[2], size[2] / 2) },
  box: { friction: 0.5, restitution: 0.4, drag: 1.0, shape: (size) => box(size[0] / 2, size[1] / 2, size[2]) },
  ramp: { friction: 0.5, restitution: 0.4, drag: 1.0, shape: (size, model, toe) => wedge(size[0] / 2, size[1] / 2, size[2], toe) },
}

// A ball of radius r on the floor (a hollow one: a tennis ball's shell).
function balls(r, hollow) {
  const k = hollow ? 2 / 3 : 2 / 5
  return {
    parts: [{ c: [0, 0, r], r }], com: [0, 0, r], middle: [0, 0, r], round: { c: [0, 0, r], r },
    areas: [Math.PI * r * r], volume: (4 / 3) * Math.PI * r * r * r,
    inertia: (m) => [k * m * r * r, k * m * r * r, k * m * r * r],
  }
}

// The balloon's three spheres, from the model's impostors (props.json), scaled.
function balloon(model, s) {
  const parts = model.spheres.map((b) => ({ c: b.c.map((v) => v * s), r: b.r * s }))
  const main = parts[0]
  const r = main.r
  return {
    parts, com: main.c, middle: main.c, round: { c: main.c, r },
    areas: [Math.PI * r * r], volume: parts.reduce((a, b) => a + (4 / 3) * Math.PI * b.r ** 3, 0) * 0.85,
    inertia: (m) => [(2 / 3) * m * r * r, (2 / 3) * m * r * r, (2 / 3) * m * r * r],
  }
}

// An upright cylinder, radius r, height h, its centre of mass cog up.
function cylinder(r, h, cog) {
  return {
    parts: [turnedHull([{ z: 0, r }, { z: h, r }])], com: [0, 0, cog], middle: [0, 0, h / 2], upright: r,
    areas: [2 * r * h, 2 * r * h, Math.PI * r * r], volume: Math.PI * r * r * h,
    inertia: (m) => [(m * (3 * r * r + h * h)) / 12, (m * (3 * r * r + h * h)) / 12, (m * r * r) / 2],
  }
}

// The water bottle's outline, measured from its model (WaterBottle.glb, the
// same as BotSim's) at its full size: { z, r } in metres from the base up,
// the widest at each height. Its body (BOTTLE) stands on its foot, rounded
// in to a 29.8 mm rim, is 73 mm across, and narrows at the shoulder to the
// neck; the neck and cap (BOTTLE_NECK) are a cylinder of their own, since
// the outline turns back up there and one solid must be convex.
const BOTTLE = [{ z: 0, r: 0.0298 }, { z: 0.028, r: 0.0366 }, { z: 0.148, r: 0.0363 }, { z: 0.193, r: 0.0154 }]
const BOTTLE_NECK = [{ z: 0.193, r: 0.0154 }, { z: 0.2215, r: 0.0154 }]
// A nearly empty plastic bottle: its centre of mass this share of its
// height up (its thick cap and neck high, its thin walls all the way up).
export const BOTTLE_COM = 0.55

function bottle(model, s) {
  const k = (model.size[2] * s) / BOTTLE_NECK[1].z
  const scale = (rings) => rings.map((q) => ({ z: q.z * k, r: q.r * k }))
  const body = scale(BOTTLE), h = BOTTLE_NECK[1].z * k, r = body[2].r
  return {
    parts: [turnedHull(body), turnedHull(scale(BOTTLE_NECK))], com: [0, 0, BOTTLE_COM * h], middle: [0, 0, h / 2],
    upright: Math.max(...body.map((q) => q.r)),
    areas: [2 * r * h, 2 * r * h, Math.PI * r * r], volume: Math.PI * r * r * h,
    // a thin shell: its wall's mass is far from its middle
    inertia: (m) => [m * (r * r / 2 + h * h / 12), m * (r * r / 2 + h * h / 12), m * r * r],
  }
}

// A paper cup (PAPER_CUP) at a scale: wider at its rim than its base, its
// paper all round its side and over its base, its centre of mass where
// that paper's is (0.49 of its height up). Open at the top, it meets the
// air there as if closed: the air it catches pushes on its base.
export const CUP_COM = 0.49
function cup(s) {
  const top = PAPER_CUP.top * s, base = PAPER_CUP.base * s, h = PAPER_CUP.h * s
  const r = (top + base) / 2
  return {
    parts: [turnedHull([{ z: 0, r: base }, { z: h, r: top }])], com: [0, 0, CUP_COM * h], middle: [0, 0, h / 2],
    upright: top,
    areas: [2 * r * h, 2 * r * h, Math.PI * top * top], volume: Math.PI * r * r * h,
    // a thin shell, as the bottle's
    inertia: (m) => [m * (r * r / 2 + h * h / 12), m * (r * r / 2 + h * h / 12), m * r * r],
  }
}

// A tent card (TENT_CARD) at a scale: its two halves, each a sheet
// CARD_SKIN thick (thicker than card, so a contact never misses it),
// leaning together to its fold along its own y.
const CARD_SKIN = 0.001
function tent(s) {
  const [s2, c2] = sincos(TENT_CARD.apart / 2)
  const b = TENT_CARD.side * s2 * s, h = TENT_CARD.side * c2 * s, hw = (TENT_CARD.w / 2) * s, t = CARD_SKIN / 2
  const at = (x, z, y) => [x, y, z]
  const half = (k) => extrude([[k * (b + t), 0], [k * (b - t), 0], [-k * t, h], [k * t, h]], -hw, hw, at)
  return {
    parts: [half(-1), half(1)], com: [0, 0, h / 2], middle: [0, 0, h / 2], boxy: [b, hw],
    // the air inside it, which its sheets shelter from the wind
    sheltered: extrude([[-b, 0], [b, 0], [0, h]], -hw, hw, at),
    areas: [2 * hw * h, b * h, 4 * b * hw], volume: 0,
    // its two sheets, each spread from its fold to its foot
    inertia: (m) => [m * (hw * hw / 3 + h * h / 12), m * (b * b / 3 + h * h / 12), m * (b * b / 3 + hw * hw / 3)],
  }
}

// A box on the floor.
function box(hx, hy, h) {
  return {
    parts: [boxHull(-hx, hx, -hy, hy, 0, h)],
    com: [0, 0, h / 2], middle: [0, 0, h / 2], boxy: [hx, hy],
    areas: [4 * hy * h, 4 * hx * h, 4 * hx * hy], volume: 8 * hx * hy * h / 2,
    inertia: (m) => [(m * (4 * hy * hy + h * h)) / 12, (m * (4 * hx * hx + h * h)) / 12, (m * (4 * hx * hx + 4 * hy * hy)) / 12],
  }
}

// A ramp: rising along its x from its toe (at -hx) to h (at +hx).
function wedge(hx, hy, h, toe) {
  const side = toe > 0 ? [[-hx, 0], [hx, 0], [hx, h], [-hx, toe]] : [[-hx, 0], [hx, 0], [hx, h]]
  return {
    parts: [extrude(side, -hy, hy, (x, z, y) => [x, y, z])],
    com: [hx / 3, 0, (h + toe) / 3], middle: [0, 0, h / 2], boxy: [hx, hy], ramp: toe,
    areas: [2 * hy * h, hx * (h + toe), 4 * hx * hy], volume: 2 * hx * 2 * hy * (h + toe) / 2,
    inertia: (m) => [(m * (4 * hy * hy + h * h)) / 12, (m * (4 * hx * hx + h * h)) / 12, (m * (4 * hx * hx + 4 * hy * hy)) / 12],
  }
}
