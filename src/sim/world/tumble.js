// A CodeBot off an edge: its body as a rigid body seen from the side, in
// the plane of its heading, falling under gravity, tipping over the edge
// and landing on whatever it meets, until it comes to rest again.
//
// Its outline is the CB3's (codebot.js CB3_BODY): the tyres and the skid as
// circles, the board's front and the motors' ends as corners. The floor under
// it, along its heading, is the room's (Environment.supportAt), with every
// ledge in it a corner the body can rest on and pivot over. Contacts are
// stiff springs with damping and friction, stepped in short substeps, so a
// landing bounces a little and settles as a real one does.
//
// Positions are [ahead, up] in metres: `ahead` along the heading from where
// the tumble began, `up` from the room's floor. The body's own frame is the
// robot at rest on a level floor, its origin on the floor under the axle
// (the view's root, view/codebot-figure.js), turned nose up by `angle`.
import { CB3_BODY, cb3Rest } from './codebot.js'
import { Environment } from './environment.js'
import { sincos } from './fmath.js'

// The body. (assumed: the centre of mass's height, the inertia; the mass and
// the centre's place ahead of the axle are the drive model's, codebot.js)
const COM_UP = 0.03                 // m over the floor, at rest
const PITCH_INERTIA = 8e-4          // kg m^2 about the centre: a 0.4 kg box 145 by 60 mm
// The contacts.
const STIFF = 4e4                   // N/m, each
const DAMP = 120                    // N s/m, each: a drop bounces a little
const SLIP = 200                    // N s/m: friction's grip, up to its share of the load
const BODY_FRICTION = 0.35          // the board and plastic on the floor
const SUBSTEPS = 4
// Down again: not bouncing or turning, this long, on its wheels and skid.
const STILL_SPEED = 0.02, STILL_TURN = 0.2, STILL_TIME = 0.08
// The floor ahead and behind, sampled this finely for its ledges.
const SPAN = [-0.16, 0.2], SAMPLE = 0.0025, LEDGE = 0.003
// A ledge's face: a corner this far into it is pushed back out sideways
// (deeper, it is on top of it).
const FACE = 0.03

// The outline at rest: circles [ahead, up, radius], corners [ahead, up],
// and the whole as a convex polygon (the circles as many corners), for the
// ledges it meets. Made on first use (codebot.js, which this reads, also
// reads this).
let OUTLINE = null
function outline() {
  if (OUTLINE) return OUTLINE
  const tyre = [0, CB3_BODY.tyreRadius / 1000, CB3_BODY.tyreRadius / 1000]
  const skid = [...cb3Rest(CB3_BODY.skid), CB3_BODY.skidRadius / 1000]
  const corners = [
    cb3Rest([60.5, 0]), cb3Rest([60.5, -1.8]),         // the board's front edge, top and underside
    cb3Rest([-50, 0]),                                 // the board's back edge
    cb3Rest([-84.5, -2.7]), cb3Rest([-84.5, -22.7]),   // the motors' ends
  ]
  OUTLINE = { tyre, skid, corners, hull: hull([...corners, ...ring(tyre, 16), ...ring(skid, 8)]) }
  return OUTLINE
}

export class Tumble {
  // from: { x, y, z, heading, v, slope, comAhead, mass, gravity }: the robot
  // as it goes over (the floor under its axle at z, its speed along the
  // heading, its nose up by slope).
  constructor(env, { x, y, z, heading, v, slope, comAhead, mass, gravity, grip }) {
    this.env = env
    this.grip = grip
    this.ox = x; this.oy = y
    const [hs, hc] = sincos(heading)
    this.s = hs; this.c = hc
    this.m = mass; this.g = gravity
    this.com = [comAhead, COM_UP]
    this.angle = slope
    // the centre, from the origin on the floor under the axle
    const [a, u] = this.turn([0, 0])
    this.p = [-a, z - u]
    const [ss, cs] = sincos(slope)
    this.vel = [v * cs, v * ss]
    this.spin = 0
    this.still = 0
    this.landed = 0                 // the hardest landing's speed, m/s, for its thump
  }

  // A body point (at rest's frame) turned by the angle, from the centre.
  turn([a, u]) {
    const [s, c] = sincos(this.angle)
    const da = a - this.com[0], du = u - this.com[1]
    return [da * c - du * s, da * s + du * c]
  }

  // The floor's height `ahead` along the heading, for a point at height z.
  ground(ahead, z) {
    return this.env.supportAt(this.ox + ahead * this.c, this.oy + ahead * this.s, z)
  }

  // Where the body's origin (the floor under its axle, at rest) is now: { ahead, up, angle }.
  get origin() {
    const [a, u] = this.turn([0, 0])
    return { ahead: this.p[0] + a, up: this.p[1] + u, angle: this.angle }
  }

  // Step dt seconds. `wheels`: { speed (rad/s, forward), radius, inertia
  // (kg m^2, the two together) }: on the floor, the tyres grip it, so the
  // motors still drive, and the floor turns them; their speed comes back
  // changed. Returns true once it is down on its wheels and skid again (it
  // drives on), false while it falls, bounces or lies on its nose or back.
  step(dt, wheels) {
    const h = dt / SUBSTEPS
    const ledges = this.ledges()
    this.near = this.nearby()
    const { tyre, skid, corners, hull: H } = outline()
    let onTyre = false, onSkid = false
    for (let k = 0; k < SUBSTEPS; k++) {
      let fa = 0, fu = -this.m * this.g, tq = 0, rimPush = 0
      // the body's forward, turned
      const [fs, fc] = sincos(this.angle), fw = [fc, fs]
      const push = (r, n, depth, mu, rim = 0) => {
        // the point's velocity (the tyre's rim's, on a tyre), into the floor along n and across it
        const va = this.vel[0] - this.spin * r[1] - rim * fw[0], vu = this.vel[1] + this.spin * r[0] - rim * fw[1]
        const vn = va * n[0] + vu * n[1]
        const fn = Math.max(0, STIFF * depth - DAMP * vn)
        if (fn === 0) return
        if (-vn > this.landed) this.landed = -vn
        const t = [n[1], -n[0]]
        const vt = va * t[0] + vu * t[1]
        const ft = Math.max(-mu * fn, Math.min(mu * fn, -SLIP * vt))
        const ga = n[0] * fn + t[0] * ft, gu = n[1] * fn + t[1] * ft
        fa += ga; fu += gu
        tq += r[0] * gu - r[1] * ga
        if (rim) rimPush += ga * fw[0] + gu * fw[1]
      }
      // circles and corners on the floor under them
      const rim = wheels.speed * wheels.radius
      for (const [circle, mu, which] of [[tyre, this.grip, 0], [skid, BODY_FRICTION, 1]]) {
        const r = this.turn(circle)
        const ca = this.p[0] + r[0], cu = this.p[1] + r[1]
        const depth = this.ground(ca, cu) - (cu - circle[2])
        if (depth <= 0) continue
        if (which === 0) onTyre = true; else onSkid = true
        push([r[0], r[1] - circle[2]], [0, 1], depth, mu, which === 0 ? rim : 0)
      }
      // into a ledge's face: back out the way it came
      for (const pt of H) {
        const r = this.turn(pt)
        const side = this.face(this.p[0] + r[0], this.p[1] + r[1])
        if (side) push(r, [side.dir, 0], side.depth, BODY_FRICTION)
      }
      for (const pt of corners) {
        const r = this.turn(pt)
        const depth = this.ground(this.p[0] + r[0], this.p[1] + r[1] + LEDGE) - (this.p[1] + r[1])
        if (depth > 0) push(r, [0, 1], depth, BODY_FRICTION)
      }
      // a ledge's edge into the body: out through the nearest side
      for (const e of ledges) {
        const hit = this.into(e)
        if (hit) push(hit.r, hit.n, hit.depth, BODY_FRICTION)
      }
      // the floor's push on the tyres turns the wheels back
      wheels.speed -= (rimPush * wheels.radius * h) / wheels.inertia
      this.vel[0] += (fa / this.m) * h
      this.vel[1] += (fu / this.m) * h
      this.spin += (tq / PITCH_INERTIA) * h
      this.p[0] += this.vel[0] * h
      this.p[1] += this.vel[1] * h
      this.angle += this.spin * h
    }
    // over and over: the angle stays within a turn either way
    if (this.angle > Math.PI) this.angle -= 2 * Math.PI
    else if (this.angle < -Math.PI) this.angle += 2 * Math.PI
    const still = Math.abs(this.vel[1]) < STILL_SPEED && Math.abs(this.spin) < STILL_TURN
    this.still = still ? this.still + dt : 0
    return this.still >= STILL_TIME && onTyre && onSkid
  }

  // The room's obstacles within reach of it.
  nearby() {
    const x = this.ox + this.p[0] * this.c, y = this.oy + this.p[0] * this.s, R = 0.25
    return this.env.obstacles.filter((o) => o.min[0] < x + R && o.max[0] > x - R && o.min[1] < y + R && o.max[1] > y - R && o.min[2] < this.p[1] + R && o.max[2] > this.p[1] - R)
  }

  // A point `ahead` along the heading, at height z, in an obstacle near its
  // face: { dir, depth }, the way back out (+1 ahead, -1 back) and how far;
  // or null (clear, or deep enough under the top that the floor holds it up).
  face(ahead, z) {
    const solid = (a) => {
      const x = this.ox + a * this.c, y = this.oy + a * this.s
      for (const o of this.near) {
        if (z < o.min[2] || !Environment.contains(o, x, y)) continue
        const top = Environment.top(o, x, y)
        if (z < top) return top
      }
      return null
    }
    const top = solid(ahead)
    if (top === null) return null
    for (let d = 0.001; d <= FACE; d += 0.001) {
      if (d >= top - z) return null
      if (solid(ahead + d) === null) return { dir: 1, depth: d }
      if (solid(ahead - d) === null) return { dir: -1, depth: d }
    }
    return null
  }

  // The ledges near it along its heading: [ahead, up] of each top edge.
  ledges() {
    const out = []
    const z = this.p[1] + 0.2
    let prev = this.ground(this.p[0] + SPAN[0], z)
    for (let d = SPAN[0] + SAMPLE; d <= SPAN[1]; d += SAMPLE) {
      const a = this.p[0] + d, g = this.ground(a, z)
      if (Math.abs(g - prev) > LEDGE) out.push(g > prev ? [a, g] : [a - SAMPLE, prev])
      prev = g
    }
    return out
  }

  // A ledge's edge (a point) inside the body's outline: where, from the
  // centre, how deep, and which way the body is pushed off it (the outward
  // normal of the nearest side, reversed); or null.
  into([ea, eu]) {
    const [ns, c] = sincos(this.angle), s = -ns
    const da = ea - this.p[0], du = eu - this.p[1]
    // the edge in the body's frame at rest
    const la = da * c - du * s + this.com[0], lu = da * s + du * c + this.com[1]
    const { hull: H } = outline()
    let best = null
    for (let i = 0; i < H.length; i++) {
      const [a0, u0] = H[i], [a1, u1] = H[(i + 1) % H.length]
      const ta = a1 - a0, tu = u1 - u0, len = Math.sqrt(ta * ta + tu * tu)
      // outward normal of a counter-clockwise polygon's side
      const na = tu / len, nu = -ta / len
      const depth = -((la - a0) * na + (lu - u0) * nu)
      if (depth < 0) return null
      if (!best || depth < best.depth) best = { depth, na, nu }
    }
    const [ss, cc] = sincos(this.angle)
    const n = [-(best.na * cc - best.nu * ss), -(best.na * ss + best.nu * cc)]
    return { r: [da, du], n, depth: best.depth }
  }
}

// Points round a circle [ahead, up, radius].
function ring([a, u, r], n) {
  return Array.from({ length: n }, (_, i) => {
    const [s, c] = sincos((2 * Math.PI * i) / n)
    return [a + r * c, u + r * s]
  })
}

// The convex hull, counter-clockwise (Andrew's monotone chain).
function hull(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lo = [], hi = []
  for (const q of p) {
    while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop()
    lo.push(q)
  }
  for (const q of [...p].reverse()) {
    while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop()
    hi.push(q)
  }
  return [...lo.slice(0, -1), ...hi.slice(0, -1)]
}
