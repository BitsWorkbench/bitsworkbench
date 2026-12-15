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
import { Environment } from './environment.js'
import { sincos, atan2 } from './fmath.js'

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
// Asleep after this long this still; woken by air faster than WAKE_AIR.
const SLEEP_SPEED = 0.01, SLEEP_TURN = 0.1, SLEEP_TIME = 0.5, WAKE_AIR = 0.1

// CodeAIR's downdraft. Its rotors' thrust T pushes air down through their
// disks at v0 = sqrt(T / (2 rho A)) (momentum theory); below, the jet
// widens (by SPREAD a metre down) and slows to keep its momentum; at the
// floor it turns outward, fastest a jet's width out, then slowing as it
// spreads, in a layer that thickens with distance.
const ROTOR_RADIUS = 0.023              // m (assumed: a CodeAIR propeller)
const JET_RADIUS = 0.046                // m, the four disks' stream as one
const SPREAD = 0.2
const LAYER = [0.1, 0.2]                // m, and m per m out: the outward layer's thickness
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
    for (const b of this.bodies) b.near = this.nearby(b)
    this.wake(pushers, fans)
    const awake = this.bodies.filter((b) => !b.asleep)
    if (!awake.length) return
    const h = dt / SUBSTEPS
    for (const b of awake) {
      b.pushed = 0
      b.touched = pushers.some((p) => b.resist <= p.push && overlap(b.box, p.box, PIN_NEAR))
    }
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
      else if (fans.length) {
        const c = b.centre()
        const u = airAt(fans, c[0], c[1], c[2], this.env)
        if (u[0] * u[0] + u[1] * u[1] + u[2] * u[2] > WAKE_AIR * WAKE_AIR) b.wakeUp()
      }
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
  }

  reset() {
    const { x, y, z, yaw } = this.spec.place
    const [s, c] = sincos(yaw / 2)
    this.q = [0, 0, s, c]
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

  // A point of the room in its own frame.
  toLocal(P) {
    const d = [P[0] - this.p[0], P[1] - this.p[1], P[2] - this.p[2]]
    const l = mulT(this.R, d)
    return [l[0] + this.com[0], l[1] + this.com[1], l[2] + this.com[2]]
  }

  // Its middle (the middle of the box round its shape), where the air pushes.
  centre() { return this.toRoom(this.shape.middle) }

  // The velocity of its material at a point of the room.
  velocityAt(P) {
    const r = [P[0] - this.p[0], P[1] - this.p[1], P[2] - this.p[2]]
    const c = cross(this.w, r)
    return [this.v[0] + c[0], this.v[1] + c[1], this.v[2] + c[2]]
  }

  // The box round it in the room, for the quick tests.
  bound() {
    const sh = this.shape
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
    const add = (P, r) => { for (let i = 0; i < 3; i++) { if (P[i] - r < min[i]) min[i] = P[i] - r; if (P[i] + r > max[i]) max[i] = P[i] + r } }
    if (sh.spheres) for (const s of sh.spheres) add(this.toRoom(s.c), s.r)
    else for (const pt of sh.points) add(this.toRoom(pt), 0)
    this.box = { min, max }
  }

  // Gravity, the air's lift and drag, ready for the contacts to add theirs
  // over a substep of h seconds.
  startForces(env, fans, h) {
    this.lastH = h
    const m = this.m, s = this.spec
    this.F = [0, 0, -m * GRAVITY + AIR_DENSITY * s.volume * GRAVITY]
    this.T = [0, 0, 0]
    const c = this.centre()
    const u = fans.length ? airAt(fans, c[0], c[1], c[2], env) : ZERO
    const vc = this.velocityAt(c)
    const rel = [vc[0] - u[0], vc[1] - u[1], vc[2] - u[2]]
    const speed = Math.sqrt(dot(rel, rel))
    if (speed > 1e-6) {
      const area = this.areaAlong(rel, speed)
      // never more than takes it to the air's speed in a substep (a big, light prop)
      const k = Math.min(0.5 * AIR_DENSITY * s.drag * area * speed, (0.5 * m) / h)
      this.force([-k * rel[0], -k * rel[1], -k * rel[2]], c)
    }
    // the air against its turning, never more than stops it in a substep
    const ws = Math.sqrt(dot(this.w, this.w))
    const k = Math.min(0.5 * AIR_DENSITY * s.drag * s.spinDrag * ws, 0.5 / (this.invMost * h))
    for (let i = 0; i < 3; i++) this.T[i] -= k * this.w[i]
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
    const sh = this.shape
    if (sh.spheres) {
      for (const s of sh.spheres) {
        const c = this.toRoom(s.c)
        if (c[2] < s.r) this.contact([c[0], c[1], c[2] - s.r], [0, 0, 1], s.r - c[2], FLOOR, null, s.r)
        for (const o of near) {
          const hit = obstacleContact(o, c, s.r)
          if (hit) this.contact([c[0] - hit.n[0] * s.r, c[1] - hit.n[1] * s.r, c[2] - hit.n[2] * s.r], hit.n, hit.depth, FLOOR, null, s.r)
        }
      }
      return
    }
    for (const pt of sh.points) {
      const P = this.toRoom(pt)
      if (P[2] < 0) this.contact(P, [0, 0, 1], -P[2], FLOOR, null)
      for (const o of near) {
        const hit = obstacleContact(o, P, 0)
        if (hit) this.contact(P, hit.n, hit.depth, FLOOR, null)
      }
    }
  }

  // A robot, as a moving upright cylinder.
  meetPusher(p) {
    if (!overlap(this.box, p.box, 0)) return
    const sh = this.shape
    const meet = (P, r) => {
      const hit = obstacleContact(p.shape, P, r)
      if (!hit) return
      const at = [P[0] - hit.n[0] * r, P[1] - hit.n[1] * r, P[2] - hit.n[2] * r]
      if (hit.depth > this.pushed) this.pushed = hit.depth
      this.contact(at, hit.n, hit.depth, ROBOT, p.velocityAt(at), r)
    }
    if (sh.spheres) { for (const s of sh.spheres) meet(this.toRoom(s.c), s.r); return }
    for (const pt of sh.points) meet(this.toRoom(pt), 0)
    // and the robot's round side against this body's flat faces, which its
    // corners alone never meet: points round it, low, halfway and high
    const { c: [cx, cy], r, min: [, , z0], max: [, , z1] } = p.shape
    for (const z of [z0 + 0.004, (z0 + z1) / 2, z1 - 0.002]) {
      for (const [s, c] of RING) {
        const P = [cx + r * c, cy + r * s, z]
        const hit = shapeContact(this, P, 0)
        if (!hit) continue
        if (hit.depth > this.pushed) this.pushed = hit.depth
        this.contact(P, [-hit.n[0], -hit.n[1], -hit.n[2]], hit.depth, ROBOT, p.velocityAt(P))
      }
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
    const c = 2 * damping(e) * W * Math.sqrt(M * m)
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
const ZERO = [0, 0, 0]

// Two bodies touching: each one's points (or spheres) into the other's shape.
// Touching, both are awake (one asleep wakes, its forces from the next tick).
function wakeBoth(x, y) {
  if (x.asleep) x.wakeUp()
  if (y.asleep) y.wakeUp()
}

function meetBodies(a, b) {
  const pass = (x, y) => {
    const sx = x.shape
    if (sx.spheres) {
      for (const s of sx.spheres) {
        const c = x.toRoom(s.c)
        const hit = shapeContact(y, c, s.r)
        if (hit) { wakeBoth(x, y); x.contact([c[0] - hit.n[0] * s.r, c[1] - hit.n[1] * s.r, c[2] - hit.n[2] * s.r], hit.n, hit.depth, y.spec, null, s.r, y) }
      }
    } else {
      for (const pt of sx.points) {
        const P = x.toRoom(pt)
        const hit = shapeContact(y, P, 0)
        if (hit) { wakeBoth(x, y); x.contact(P, hit.n, hit.depth, y.spec, null, 0, y) }
      }
    }
  }
  pass(a, b)
  // a sphere against a sphere is met once
  if (!(a.shape.spheres && b.shape.spheres)) pass(b, a)
}

// A point P (or a sphere's centre, radius r) against a body's shape: the
// depth it is in and the way out (in the room), or null.
function shapeContact(body, P, r) {
  const l = body.toLocal(P)
  const sh = body.shape
  let hit = null
  if (sh.spheres) {
    for (const s of sh.spheres) {
      const d = [l[0] - s.c[0], l[1] - s.c[1], l[2] - s.c[2]]
      const n = Math.sqrt(dot(d, d))
      const depth = s.r + r - n
      if (depth > 0 && (!hit || depth > hit.depth)) hit = { depth, n: n > 1e-9 ? [d[0] / n, d[1] / n, d[2] / n] : [0, 0, 1] }
    }
  } else if (sh.cylinder) {
    const { r: R, h } = sh.cylinder
    const d = Math.sqrt(l[0] * l[0] + l[1] * l[1])
    const outs = [[R + r - d, d > 1e-9 ? [l[0] / d, l[1] / d, 0] : [1, 0, 0]], [h + r - l[2], [0, 0, 1]], [l[2] + r, [0, 0, -1]]]
    hit = deepest(outs)
  } else {
    // a convex solid by its faces' planes: { n, d } with n.x <= d inside
    const outs = sh.planes.map((p) => [p.d + r - dot(p.n, l), p.n])
    hit = deepest(outs)
  }
  if (!hit) return null
  return { depth: hit.depth, n: mul(body.R, hit.n) }
}

// Inside all of them (every depth positive): out the shallowest way.
function deepest(outs) {
  let best = null
  for (const [depth, n] of outs) {
    if (depth <= 0) return null
    if (!best || depth < best.depth) best = { depth, n }
  }
  return best
}

// A point P (or a sphere's centre, radius r) against one of the room's
// obstacles (world/environment.js: an axis-aligned box, a turned box, a
// ramp, an upright cylinder): the depth it is in and the way out, or null.
export function obstacleContact(o, P, r) {
  const [x, y, z] = P
  if (z + r <= o.min[2] || z - r >= o.max[2]) return null
  // its outline seen from above: the nearest point of it, and which way out of it across
  let lx, ly, inside
  let nx = 0, ny = 0, side = Infinity
  if (o.r) {
    const dx = x - o.c[0], dy = y - o.c[1], d = Math.sqrt(dx * dx + dy * dy)
    inside = d <= o.r
    if (inside) { side = o.r - d; if (d > 1e-9) { nx = dx / d; ny = dy / d } else nx = 1 }
  } else {
    const ob = o.ob ?? { cx: (o.min[0] + o.max[0]) / 2, cy: (o.min[1] + o.max[1]) / 2, hx: (o.max[0] - o.min[0]) / 2, hy: (o.max[1] - o.min[1]) / 2, c: 1, s: 0 }
    const dx = x - ob.cx, dy = y - ob.cy
    lx = dx * ob.c + dy * ob.s; ly = -dx * ob.s + dy * ob.c
    inside = Math.abs(lx) <= ob.hx && Math.abs(ly) <= ob.hy
    if (inside) {
      // the nearest side, in the box's frame, then turned back
      const faces = [[ob.hx - lx, 1, 0], [ob.hx + lx, -1, 0], [ob.hy - ly, 0, 1], [ob.hy + ly, 0, -1]]
      let f = faces[0]
      for (const g of faces) if (g[0] < f[0]) f = g
      // a ramp's low end is no wall
      side = f[0]
      nx = f[1] * ob.c - f[2] * ob.s; ny = f[1] * ob.s + f[2] * ob.c
    }
  }
  if (inside) {
    const top = Environment.top(o, x, y)
    let upDepth = top - z + r, upN = [0, 0, 1]
    if (o.ramp) {
      // the slope's own normal: rising along the ramp's x
      const rise = (o.max[2] - o.min[2]) / (2 * o.ob.hx)
      const n = 1 / Math.sqrt(1 + rise * rise)
      upN = [-rise * o.ob.c * n, -rise * o.ob.s * n, n]
      upDepth = (top - z) * n + r
    }
    if (upDepth <= 0) return null
    const down = z + r - o.min[2]
    const across = side + r
    if (upDepth <= across && upDepth <= down) return { depth: upDepth, n: upN }
    if (down <= across && o.min[2] > 0.001) return { depth: down, n: [0, 0, -1] }
    if (o.ramp && upDepth <= across) return { depth: upDepth, n: upN }
    return { depth: across, n: [nx, ny, 0] }
  }
  if (r === 0) return null
  // outside its outline: the nearest point of its solid
  const [qx, qy] = Environment.nearest(o, x, y)
  const top = Environment.top(o, qx, qy)
  const qz = z < o.min[2] ? o.min[2] : z > top ? top : z
  const d = [x - qx, y - qy, z - qz]
  const n = Math.sqrt(dot(d, d))
  if (n >= r || n < 1e-9) return null
  return { depth: r - n, n: [d[0] / n, d[1] / n, d[2] / n] }
}

// sixteen ways round a robot's side
const RING = Array.from({ length: 16 }, (_, i) => sincos((2 * Math.PI * i) / 16))

// --- the robots and the air ------------------------------------------------

// A robot as a pusher: an upright cylinder moving with it, and the most it
// can push (N): a prop whose `resist` is more stops it instead.
function pusherOf(d) {
  if (d.kind === 'codebot') {
    const p = d.p
    const [s, c] = sincos(d.heading)
    const cx = d.x + p.bodyCenter * c, cy = d.y + p.bodyCenter * s
    const shape = { c: [cx, cy], r: p.bodyRadius, min: [cx - p.bodyRadius, cy - p.bodyRadius, d.z], max: [cx + p.bodyRadius, cy + p.bodyRadius, d.z + p.height] }
    const vx = d.v * c, vy = d.v * s, om = d.omega
    return {
      shape, box: shape, push: CodeBotPush(p),
      velocityAt: (P) => [vx - om * (P[1] - d.y), vy + om * (P[0] - d.x), 0],
    }
  }
  if (d.kind === 'codeair') {
    const p = d.p, r = p.radius
    const shape = { c: [d.x, d.y], r, min: [d.x - r, d.y - r, d.z], max: [d.x + r, d.y + r, d.z + p.height] }
    const v = [d.vx, d.vy, d.vz]
    return { shape, box: shape, push: CodeAIRPush(p), velocityAt: () => v }
  }
  return null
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
  const v0 = Math.sqrt(T / (2 * AIR_DENSITY * 4 * Math.PI * ROTOR_RADIUS * ROTOR_RADIUS))
  return { x: d.x, y: d.y, z: d.z, v0, floor: null }
}

/**
 * The air's velocity at a point of the room (m/s, [x, y, z]) from the
 * CodeAIRs flying (`fans`, fanOf): straight down under each, and outward
 * along the floor round where it lands.
 */
export function airAt(fans, x, y, z, env) {
  const u = [0, 0, 0]
  for (const f of fans) {
    const dx = x - f.x, dy = y - f.y
    const r2 = dx * dx + dy * dy
    if (r2 > AIR_REACH * AIR_REACH) continue
    const r = Math.sqrt(r2)
    // down, under it
    const below = f.z - z
    if (below > -0.02) {
      const w = JET_RADIUS + SPREAD * Math.max(0, below)
      u[2] -= ((f.v0 * JET_RADIUS) / w) * fade(r2 / (w * w))
    }
    // outward, along the floor under it
    f.floor ??= env.supportAt(f.x, f.y, f.z)
    const fall = Math.max(0, f.z - f.floor)
    const wf = JET_RADIUS + SPREAD * fall
    const uf = (f.v0 * JET_RADIUS) / wf
    const up = z - f.floor
    if (up < 0 || r < 1e-6) continue
    // falling to nothing at its reach
    const edge = 1 - r2 / (AIR_REACH * AIR_REACH)
    const out = ((uf * 2 * r * wf) / (r2 + wf * wf)) * edge * edge
    const thick = LAYER[0] + LAYER[1] * r
    const k = (out * fade(up / thick)) / r
    u[0] += k * dx; u[1] += k * dy
  }
  return u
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
// from its size: spheres { c, r }, an upright cylinder, or a convex solid
// by its corners and faces. `round` and `boxy` say how its obstacle is
// shaped while it stands as placed.
export const MOVES = {
  // BotSim's tennis ball: friction 0.7, restitution 0.7. It had no rolling
  // resistance; a felt ball on a gym floor has some.
  ball: { friction: 0.7, restitution: 0.7, drag: 0.5, rolling: 0.03, shape: (size, model) => balls(model.size[2] * size[0] / 2, true) },
  // BotSim's water bottle: friction 0.2, restitution 0.8, its centre of mass
  // where the model's COG marker is (props.json `cog`).
  bottle: { friction: 0.5, restitution: 0.8, drag: 1.0, shape: (size, model) => cylinder(model.size[0] * size[0] / 2, model.size[2] * size[0], (model.cog ?? model.size[2] / 2) * size[0]) },
  // BotSim's balloon: friction 0.1, restitution 0.9; its three spheres (the
  // model's impostors). Light, it floats on the air it pushes aside.
  balloon: {
    friction: 0.1, restitution: 0.9, drag: 0.5, buoyant: true,
    shape: (size, model) => balloon(model, size[0]),
  },
  sphere: { friction: 0.5, restitution: 0.5, drag: 0.5, rolling: 0.01, shape: (size) => balls(size[0] / 2, false) },
  cylinder: { friction: 0.5, restitution: 0.4, drag: 1.0, shape: (size) => cylinder(size[0] / 2, size[2], size[2] / 2) },
  box: { friction: 0.5, restitution: 0.4, drag: 1.0, shape: (size) => solid(boxCorners(size[0] / 2, size[1] / 2, size[2]), [size[0] / 2, size[1] / 2]) },
  ramp: { friction: 0.5, restitution: 0.4, drag: 1.0, shape: (size, model, toe) => wedge(size[0] / 2, size[1] / 2, size[2], toe) },
}

// A ball of radius r on the floor (a hollow one: a tennis ball's shell).
function balls(r, hollow) {
  const k = hollow ? 2 / 3 : 2 / 5
  return {
    spheres: [{ c: [0, 0, r], r }], com: [0, 0, r], middle: [0, 0, r], round: { c: [0, 0, r], r },
    areas: [Math.PI * r * r], volume: (4 / 3) * Math.PI * r * r * r,
    inertia: (m) => [k * m * r * r, k * m * r * r, k * m * r * r],
  }
}

// The balloon's three spheres, from the model's impostors (props.json), scaled.
function balloon(model, s) {
  const spheres = model.spheres.map((b) => ({ c: b.c.map((v) => v * s), r: b.r * s }))
  const main = spheres[0]
  const r = main.r
  return {
    spheres, com: main.c, middle: main.c, round: { c: main.c, r },
    areas: [Math.PI * r * r], volume: spheres.reduce((a, b) => a + (4 / 3) * Math.PI * b.r ** 3, 0) * 0.85,
    inertia: (m) => [(2 / 3) * m * r * r, (2 / 3) * m * r * r, (2 / 3) * m * r * r],
  }
}

// An upright cylinder, radius r, height h, its centre of mass cog up.
function cylinder(r, h, cog) {
  const points = []
  for (let i = 0; i < 12; i++) {
    const [s, c] = sincos((2 * Math.PI * i) / 12)
    points.push([r * c, r * s, 0], [r * c, r * s, h])
  }
  points.push([0, 0, 0], [0, 0, h])
  return {
    cylinder: { r, h }, points, com: [0, 0, cog], middle: [0, 0, h / 2], upright: r,
    areas: [2 * r * h, 2 * r * h, Math.PI * r * r], volume: Math.PI * r * r * h,
    inertia: (m) => [(m * (3 * r * r + h * h)) / 12, (m * (3 * r * r + h * h)) / 12, (m * r * r) / 2],
  }
}

function boxCorners(hx, hy, h) {
  const out = []
  for (const x of [-hx, hx]) for (const y of [-hy, hy]) for (const z of [0, h]) out.push([x, y, z])
  return out
}

// A box on the floor.
function solid(corners, boxy) {
  const [hx, hy] = boxy
  const h = corners[corners.length - 1][2]
  return {
    planes: [
      { n: [1, 0, 0], d: hx }, { n: [-1, 0, 0], d: hx }, { n: [0, 1, 0], d: hy }, { n: [0, -1, 0], d: hy },
      { n: [0, 0, 1], d: h }, { n: [0, 0, -1], d: 0 },
    ],
    points: withEdges(corners, 2 * Math.max(hx, hy, h) * 1.01),
    com: [0, 0, h / 2], middle: [0, 0, h / 2], boxy,
    areas: [4 * hy * h, 4 * hx * h, 4 * hx * hy], volume: 8 * hx * hy * h / 2,
    inertia: (m) => [(m * (4 * hy * hy + h * h)) / 12, (m * (4 * hx * hx + h * h)) / 12, (m * (4 * hx * hx + 4 * hy * hy)) / 12],
  }
}

// A ramp: rising along its x from its toe (at -hx) to h (at +hx).
function wedge(hx, hy, h, toe) {
  const corners = [
    [-hx, -hy, 0], [-hx, hy, 0], [hx, -hy, 0], [hx, hy, 0],
    [-hx, -hy, toe], [-hx, hy, toe], [hx, -hy, h], [hx, hy, h],
  ]
  // its slope's plane: n.(x, z) = d through (-hx, toe) and (hx, h)
  const sx = -(h - toe), sz = 2 * hx, sl = Math.sqrt(sx * sx + sz * sz)
  const n = [sx / sl, 0, sz / sl]
  return {
    planes: [
      { n: [1, 0, 0], d: hx }, { n: [-1, 0, 0], d: hx }, { n: [0, 1, 0], d: hy }, { n: [0, -1, 0], d: hy },
      { n: [0, 0, -1], d: 0 }, { n, d: n[0] * -hx + n[2] * toe },
    ],
    points: withEdges(corners, 2 * Math.max(hx, hy) * 1.01),
    com: [hx / 3, 0, (h + toe) / 3], middle: [0, 0, h / 2], boxy: [hx, hy], ramp: toe,
    areas: [2 * hy * h, hx * (h + toe), 4 * hx * hy], volume: 2 * hx * 2 * hy * (h + toe) / 2,
    inertia: (m) => [(m * (4 * hy * hy + h * h)) / 12, (m * (4 * hx * hx + h * h)) / 12, (m * (4 * hx * hx + 4 * hy * hy)) / 12],
  }
}

// Corners and the middles of the edges between them (pairs nearer than `most`
// that differ along one axis only).
function withEdges(corners, most) {
  const out = corners.map((c) => [...c])
  for (let i = 0; i < corners.length; i++) {
    for (let j = i + 1; j < corners.length; j++) {
      const a = corners[i], b = corners[j]
      const differ = [0, 1, 2].filter((k) => a[k] !== b[k]).length
      if (differ === 1 || (differ === 2 && a[1] === b[1] && a[2] !== b[2] && a[0] !== b[0])) {
        const d = Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2)
        if (d < most) out.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2])
      }
    }
  }
  return out
}
