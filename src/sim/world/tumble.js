// A CodeBot off an edge: its body as a rigid body seen from the side, in
// the plane of its heading, falling under gravity, tipping over the edge
// and landing on whatever it meets, until it comes to rest again.
//
// Its outline is the CB3's (codebot.js CB3_BODY), as its parts: the tyres
// and the skid as circles, the board, the battery holder under it and the
// motors as boxes. The floor under it, along its heading, is the room's,
// with every ledge in it a corner the body can rest on and pivot over. Contacts are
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
// Lying quite still with its tyres off the floor (on its nose, or caught on
// a ledge) this long, it stays there until the room changes under it.
const SETTLE_TIME = 0.3, SETTLE_SPEED = 0.001, SETTLE_TURN = 0.02
const BODY_FRICTION = 0.35          // the board and plastic on the floor
const SUBSTEPS = 4
// Down again: not bouncing or turning, this long, on its wheels and skid.
const STILL_SPEED = 0.02, STILL_TURN = 0.2, STILL_TIME = 0.08
// The floor ahead and behind, sampled this finely for its ledges.
const SPAN = [-0.16, 0.2], SAMPLE = 0.0025, LEDGE = 0.003
// A ledge's face: a corner this far into it is pushed back out sideways
// (deeper, it is on top of it).
const FACE = 0.03

// The outline at rest, [ahead, up] in metres: the tyres and the skid as
// circles [ahead, up, radius]; every part as a convex polygon (counter-
// clockwise; the circles as many corners), for the ledges it meets; and the
// boxes' corners, for the floor. Made on first use (codebot.js, which this
// reads, also reads this).
let OUTLINE = null
function outline() {
  if (OUTLINE) return OUTLINE
  const tyre = [0, CB3_BODY.tyreRadius / 1000, CB3_BODY.tyreRadius / 1000]
  const skid = [...cb3Rest(CB3_BODY.skid), CB3_BODY.skidRadius / 1000]
  // boxes in the model's side view (z, y in mm, codebot.js CB3_BODY)
  const box = (z0, z1, y0, y1) => [[z0, y0], [z1, y0], [z1, y1], [z0, y1]].map((q) => cb3Rest(q))
  const boxes = [
    box(-50, 60.5, -1.8, 5),                           // the board and what stands on it
    box(-17, CB3_BODY.skid[0], -9.95 - 5.7, -1.8),     // the battery holder, back to its rounded front edge (the skid)
    box(-84.5, -24, -22.7, -2.7),                      // the gearboxes and motors
  ]
  // the boxes as polygons, for the ledges; the circles are met exactly
  const parts = boxes.map((q) => hull(q))
  OUTLINE = { tyre, skid, corners: boxes.flat(), parts, points: [...parts.flat(), ...ring(tyre, 16), ...ring(skid, 8)] }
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
    this.settled = false            // lying still off its wheels: it stays
    this.landed = 0                 // the hardest landing's speed, m/s, for its thump
  }

  // A body point (at rest's frame) turned by the angle, from the centre.
  turn([a, u]) {
    const [s, c] = sincos(this.angle)
    const da = a - this.com[0], du = u - this.com[1]
    return [da * c - du * s, da * s + du * c]
  }

  // The floor's height `ahead` along the heading, for a point at height z:
  // the highest top at or below it of the obstacles near it, or the room's floor.
  ground(ahead, z) {
    const x = this.ox + ahead * this.c, y = this.oy + ahead * this.s
    let top = 0
    for (const o of this.near) {
      if (!Environment.contains(o, x, y)) continue
      const t = Environment.top(o, x, y)
      if (t > top && t <= z + 1e-6) top = t
    }
    return top
  }

  // Where the body's origin (the floor under its axle, at rest) is now: { ahead, up, angle }.
  get origin() {
    const [a, u] = this.turn([0, 0])
    return { ahead: this.p[0] + a, up: this.p[1] + u, angle: this.angle }
  }

  // Step dt seconds. `wheels`: { speed (rad/s, forward), inertia (kg m^2,
  // the two together) }: on the floor, the tyres grip it, so the
  // motors still drive, and the floor turns them; their speed comes back
  // changed. Returns true once it is down on its wheels and skid again (it
  // drives on), false while it falls, bounces or lies on its nose or back.
  step(dt, wheels) {
    if (this.settled) return false
    const h = dt / SUBSTEPS
    this.near = this.nearby()
    const ledges = this.ledges()
    const { tyre, skid, corners, points } = outline()
    let onTyre = false, onSkid = false
    for (let k = 0; k < SUBSTEPS; k++) {
      let fa = 0, fu = -this.m * this.g, tq = 0, wheelTurn = 0
      const spin = -wheels.speed
      // `tyre`: where on a tyre it touches, from the axle (turned), or null
      const push = (r, n, depth, mu, tyre = null) => {
        // the point's velocity into the floor along n and across it; on a
        // tyre, the rim's, which the wheel turns about the axle besides
        let va = this.vel[0] - this.spin * r[1], vu = this.vel[1] + this.spin * r[0]
        if (tyre) { va -= spin * tyre[1]; vu += spin * tyre[0] }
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
        // and back on the wheel, about its axle
        if (tyre) wheelTurn += tyre[0] * gu - tyre[1] * ga
      }
      // circles and corners on the floor under them
      for (const [circle, mu, which] of [[tyre, this.grip, 0], [skid, BODY_FRICTION, 1]]) {
        const r = this.turn(circle)
        const ca = this.p[0] + r[0], cu = this.p[1] + r[1]
        const depth = this.ground(ca, cu) - (cu - circle[2])
        if (depth <= 0) continue
        if (which === 0) onTyre = true; else onSkid = true
        push([r[0], r[1] - circle[2]], [0, 1], depth, mu, which === 0 ? [0, -circle[2]] : null)
      }
      // into a ledge's face: back out the way it came
      for (const pt of points) {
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
        // on a tyre or the skid: out from its centre
        for (const [circle, mu, isTyre] of [[tyre, this.grip, true], [skid, BODY_FRICTION, false]]) {
          const c = this.turn(circle)
          const r = [e[0] - this.p[0], e[1] - this.p[1]]
          const da = c[0] - r[0], du = c[1] - r[1], d = Math.sqrt(da * da + du * du)
          if (d >= circle[2] || d < 1e-9) continue
          if (isTyre) onTyre = true
          push(r, [da / d, du / d], circle[2] - d, mu, isTyre ? [-da, -du] : null)
        }
      }
      // the floor's push on the tyres turns the wheels back
      wheels.speed -= (wheelTurn * h) / wheels.inertia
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
    // off its wheels and not moving at all: there it stays
    const quiet = Math.abs(this.vel[0]) < SETTLE_SPEED && Math.abs(this.vel[1]) < SETTLE_SPEED && Math.abs(this.spin) < SETTLE_TURN
    this.quiet = quiet && !onTyre ? (this.quiet ?? 0) + dt : 0
    if (this.quiet >= SETTLE_TIME) this.settled = true
    return this.still >= STILL_TIME && onTyre && onSkid
  }

  // The room's obstacles within reach of it.
  nearby() {
    const x = this.ox + this.p[0] * this.c, y = this.oy + this.p[0] * this.s, R = 0.3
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

  // A ledge's edge (a point) inside one of the body's boxes: where, from
  // the centre, how deep, and which way the body is pushed off it (the
  // outward normal of that box's nearest side, reversed); or null.
  into([ea, eu]) {
    const [ns, c] = sincos(this.angle), s = -ns
    const da = ea - this.p[0], du = eu - this.p[1]
    // the edge in the body's frame at rest
    const la = da * c - du * s + this.com[0], lu = da * s + du * c + this.com[1]
    let best = null
    const { parts } = outline()
    for (let k = 0; k < parts.length; k++) {
      const H = parts[k]
      let near = null
      for (let i = 0; i < H.length; i++) {
        const [a0, u0] = H[i], [a1, u1] = H[(i + 1) % H.length]
        const ta = a1 - a0, tu = u1 - u0, len = Math.sqrt(ta * ta + tu * tu)
        // outward normal of a counter-clockwise polygon's side
        const na = tu / len, nu = -ta / len
        const depth = -((la - a0) * na + (lu - u0) * nu)
        if (depth < 0) { near = null; break }
        if (!near || depth < near.depth) near = { depth, na, nu }
      }
      if (near && (!best || near.depth > best.depth)) best = near
    }
    if (!best) return null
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
