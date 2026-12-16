// CodeAIR: a small quadcopter, and the board around its flight controller
// (NeoPixels, blue LEDs, buttons, speaker, battery).
//
// The flight is arcade, not real dynamics (sim/DESIGN.md, section 2): the
// flight controller's setpoints (velocities, a height, a yaw rate) are reached
// through first-order lags; seeded Ornstein-Uhlenbeck drift wanders it about
// as a real one wanders; it bounces off what it meets. With its motors off it falls. The setpoints come from the
// simulated Crazyflie (crazyflie.js), which keeps the flight controller's own
// rules: a setpoint is good for half a second, and after two seconds without
// one the motors stop.
//
// It meets the floor, the room, the props and the tops of things by its own
// parts as it leans (AIR_PARTS, from its 3D model): its battery cage and the
// battery in it, its board and arms, its motors, its four round prop guards
// with the rotors inside them, and the struts under them. On the floor or on
// a slope it settles flat on the cage's four feet.
//
// Pose: (x, y) the centre, z the height of its underside above the floor,
// heading counter-clockwise from +x as for CodeBot.
import { sincos, wrapAngle, clamp, atan2 } from './fmath.js'
import { Environment } from './environment.js'
import { Crazyflie } from './crazyflie.js'
import { Radio } from './radio.js'
import { Infrared } from './infrared.js'
import { CodeAIRPush, stillSolid } from './movers.js'
import { Hits } from './hits.js'
import { rayCard } from '../cards.js'
import { boxHull, turnedHull, extrude, placeHull, boundOf, touch } from './convex.js'

// CodeAIR's solid parts, measured on its 3D model (sim/assets/CodeAIR.glb),
// in mm in the frame of AIR.rangers: x forward, y left, z up from the
// underside's centre. Each is convex and encloses what it stands for: a box
// [min, max]; a bar, a box along a line in plan ([from, to], its half width
// w); or a round solid about an upright axis at `at`, its rings [z, r] from
// the bottom up. The motors are at (+-32.5, +-32.5).
const MOTORS = [[1, 1], [1, -1], [-1, -1], [-1, 1]]
export const AIR_PARTS = [
  // the battery cage: its four feet underneath are what it stands on
  { box: [[-18.7, -23.3, 0], [18.7, 23.3, 18.3]] },
  // the battery in it, and its leads out to the left
  { box: [[-12.5, -23.4, 4], [12.2, 49.2, 12.5]] },
  // the board's middle and what stands on it; its nose, with the camera under
  // it and the front ranger; its tail
  { box: [[-13.5, -22.5, 15.1], [16.5, 22.5, 18.5]] },
  { box: [[16.5, -7, 9.2], [30.3, 7, 16.9]] },
  { box: [[-25.5, -7.5, 15.1], [-13.5, 7.5, 16.9]] },
  // the board's two arms, corner to corner under the motors
  { bar: [[-32.5, -32.5], [32.5, 32.5]], w: 3.5, z: [15.1, 16.9] },
  { bar: [[32.5, -32.5], [-32.5, 32.5]], w: 3.5, z: [15.1, 16.9] },
  ...MOTORS.flatMap(([sx, sy]) => [
    // the motor and its mount
    { at: [32.5 * sx, 32.5 * sy], rings: [[6.2, 4.6], [24.7, 4.6]] },
    // the dome its arm ends in
    { at: [32.5 * sx, 32.5 * sy], rings: [[12.7, 6.5], [19.3, 6.5]] },
    // the clip that holds the motor, lower and inboard
    { at: [27.6 * sx, 29.3 * sy], rings: [[4, 6.5], [13.4, 6.5]] },
    // the prop guard, 64.4 mm across, its wall narrowing to its top, and the
    // rotor inside it up to its hub
    { at: [32.5 * sx, 32.5 * sy], rings: [[24.7, 32.2], [28.5, 32.2], [32.1, 31.6], [32.9, 10]] },
    // the guard's two struts from the motor out to its wall, under it
    { bar: [[32.5 * sx, 32.5 * sy], [63.7 * sx, 38.4 * sy]], w: 2.8, z: [19.6, 22.7] },
    { bar: [[32.5 * sx, 32.5 * sy], [24.9 * sx, 63.3 * sy]], w: 2.8, z: [19.6, 22.7] },
  ]),
  // where the guards join: front and back, left and right
  { box: [[45.9, -7.4, 24.7], [52.4, 7.4, 28.5]] },
  { box: [[-52.4, -7.4, 24.7], [-45.9, 7.4, 28.5]] },
  { box: [[-6.6, 43.5, 24.7], [6.6, 49.1, 28.5]] },
  { box: [[-6.6, -49.1, 24.7], [6.6, -43.5, 28.5]] },
]

// The parts as solids (world/convex.js), in metres; made once for each list.
const SOLIDS = new WeakMap()
export function airSolids(parts = AIR_PARTS) {
  let s = SOLIDS.get(parts)
  if (s) return s
  const m = (v) => v / 1000
  s = parts.map((q) => {
    if (q.box) return boxHull(m(q.box[0][0]), m(q.box[1][0]), m(q.box[0][1]), m(q.box[1][1]), m(q.box[0][2]), m(q.box[1][2]))
    if (q.bar) {
      const [[x0, y0], [x1, y1]] = q.bar, l = Math.sqrt((x1 - x0) ** 2 + (y1 - y0) ** 2)
      const ux = (x1 - x0) / l, uy = (y1 - y0) / l, nx = -uy * q.w, ny = ux * q.w
      const plan = [[x0 + nx, y0 + ny], [x1 + nx, y1 + ny], [x1 - nx, y1 - ny], [x0 - nx, y0 - ny]].map(([x, y]) => [m(x), m(y)])
      return extrude(plan, m(q.z[0]), m(q.z[1]), (x, y, z) => [x, y, z])
    }
    return turnedHull(q.rings.map(([z, r]) => ({ z: m(z), r: m(r) })), m(q.at[0]), m(q.at[1]))
  })
  // the circle round them all in plan, all their corners, and the ball round
  // each one ([centre, radius])
  s.planRadius = Math.max(...s.flatMap((h) => h.v.map((v) => Math.hypot(v[0], v[1]))))
  s.corners = s.flatMap((h) => h.v)
  s.balls = s.map((h) => [h.c, Math.max(...h.v.map((v) => Math.hypot(v[0] - h.c[0], v[1] - h.c[1], v[2] - h.c[2])))])
  SOLIDS.set(parts, s)
  return s
}

// Contacts whose normal is at least this upright hold it up (or down), as a
// floor (a box's top, a ramp's slope) or a ceiling holds it; less upright,
// they push it aside.
const SUPPORT = 0.7

// Every number is an estimate until it is measured on a CodeAIR (see
// sim/DESIGN.md, "Calibration").
export const AIR = {
  mass: 0.055,               // kg (Firia's published weight), for its thrust: its downdraft, what it pushes aside (world/movers.js)
  height: 0.034,              // underside to the top of the prop guards
  tauXY: 0.35,                // s, lag to a horizontal velocity setpoint
  tauZ: 0.1,                  // s, lag to a vertical velocity
  tauYaw: 0.12,               // s, lag to a yaw rate
  zGain: 5,                   // 1/s, vertical speed per metre of height error
  maxVz: 1.0,                 // m/s, the most it climbs or sinks under control
  posGain: 1.5,               // 1/s, speed per metre of position error (position setpoints)
  maxV: 1.5,                  // m/s
  drag: 0.6,                  // 1/s, what slows it with no setpoint holding it
  // Drift: Ornstein-Uhlenbeck velocity noise, theta 1/s and sigma m/s/sqrt(s);
  // more of it near the floor, where its own downwash bounces back.
  driftTheta: 0.8,
  driftSigma: 0.03,
  groundEffect: 0.15,         // m, below which drift doubles
  yawDriftSigma: 0.01,        // rad/s/sqrt(s)
  restitution: 0.35,          // off walls and boxes
  floorRestitution: 0.2,
  bounceJitter: 0.25,         // random share added to a bounce's sideways kick
  gravity: 9.80665,
  maxTiltG: 0.35,             // the steepest the picture leans, as a share of g
  stabilizeS: 0.5,            // the flight controller's setpoint timeouts
  shutdownS: 2.0,
  estDriftSigma: 0.004,       // m/sqrt(s), the position estimate's random walk
  // The battery, one LiPo cell: its resting voltage from its charge (the
  // flight firmware's table, empty to full), less a sag with the current.
  batteryCurve: [3.00, 3.78, 3.83, 3.87, 3.89, 3.92, 3.96, 4.00, 4.04, 4.07, 4.10],
  batteryCharge: 0.9,         // share of full when the simulator starts
  batteryMah: 400,
  batteryOhms: 0.08,          // the cell and its wiring
  boardAmps: 0.15,            // the boards alone, motors off
  hoverAmps: 4.0,             // the motors at hover; the power goes with rotor speed cubed
  hoverPwm: 36000,            // the motor power (of 65535) that holds it up
  // Held in a hand: it follows the hand's pose through this lag, no faster
  // than a hand moves, and shakes a little once off the floor.
  holdTau: 0.1,               // s
  holdMaxV: 3,                // m/s
  holdMaxTurn: 12,            // rad/s
  tremorSigma: 0.03,          // rad/s, the shake's size (about 2 degrees a second)
  // The rangers: where each sits on the frame (m, x forward, y left, z up
  // from the underside's centre) and which way it looks.
  rangers: {
    front: { at: [0.04, 0, 0.017], dir: [1, 0, 0] },
    up: { at: [0, 0, 0.034], dir: [0, 0, 1] },
    down: { at: [0, 0, 0.01], dir: [0, 0, -1] },
  },
  cardSize: [0.15, 0.1],      // m, the ranger card's width and height
  parts: AIR_PARTS,           // what it meets things with
  feet: [0.0187, 0.0233],     // m, the battery cage's feet: half its length and width
  // The rotors, for their whine only: speeds as shares of the hover speed.
  idleThrust: 0.5,            // share of hover thrust, motors on and still on the floor
  climbThrust: 0.8,          // thrust share per m/s of climb (less sinking): climbing takes power
  speedThrust: 0.1,           // thrust share per m/s across the floor (the lean against drag)
  rotorLean: 0.05,           // thrust share per rad/s of lean rate, front against back, left against right
  rotorYaw: 0.02,            // thrust share per rad/s^2 of yaw acceleration, diagonal against diagonal
  spinUpS: 0.1,             // s, a rotor's lag speeding up
  spinDownS: 0.25,            // s, and running down with the motors off
  whineHz: 560,               // Hz, the whine's fundamental at hover
  whineDetune: [1, 1.007, 0.994, 1.012],   // no two motors quite alike: they beat
}

// The whine the rotors make: a voice for each, its pitch the rotor's speed
// and its level the thrust (speed squared), hover 0.5. Silent when stopped.
export function whineVoices(rotors, p = AIR) {
  const voices = []
  rotors.forEach((r, i) => {
    if (r < 0.02) return
    voices.push({ freq: Math.round(p.whineHz * r * p.whineDetune[i] * 10) / 10, level: Math.round(Math.min(1, r * r / 2) * 1000) / 1000 })
  })
  return voices
}

// How far the parts reach below and above the underside's centre (m, the
// lowest negative), leaning by `roll` and `pitch` as toWorld turns it. A
// round part's lowest point is on one of its rings, the ring's centre less
// its radius times how far its axis leans from upright.
export function reach(parts, roll, pitch) {
  const [sr, cr] = sincos(roll), [sp, cp] = sincos(pitch)
  const up = (v) => -sp * v[0] + cp * (sr * v[1] + cr * v[2])
  const rim = Math.sqrt(Math.max(0, 1 - (cp * cr) ** 2))
  let lo = Infinity, hi = -Infinity
  for (const h of airSolids(parts)) {
    if (h.round) {
      for (const g of h.round.rings) {
        const z = up(g.c)
        lo = Math.min(lo, z - g.r * rim); hi = Math.max(hi, z + g.r * rim)
      }
    } else {
      for (const v of h.v) { const z = up(v); lo = Math.min(lo, z); hi = Math.max(hi, z) }
    }
  }
  return [lo, hi]
}

// The parts as solids at a pose ({ x, y, z, heading, roll, pitch, p }: a
// CodeAIR, or a record of one; a turn left out is none), each with the box
// round it (`box`).
export function airSolidsAt(d) {
  const R = turnOf(d.roll ?? 0, d.pitch ?? 0, d.heading ?? 0), t = [d.x, d.y, d.z]
  return airSolids(d.p?.parts).map((h) => {
    const s = placeHull(h, R, t)
    s.box = boundOf(s)
    return s
  })
}

// The turn toWorld makes, as a matrix row by row (for placeHull).
function turnOf(roll, pitch, heading) {
  const [sr, cr] = sincos(roll), [sp, cp] = sincos(pitch), [sy, cy] = sincos(heading)
  return [
    cy * cp, cy * sp * sr - sy * cr, cy * sp * cr + sy * sr,
    sy * cp, sy * sp * sr + cy * cr, sy * sp * cr - cy * sr,
    -sp, cp * sr, cp * cr,
  ]
}

export class CodeAIR {
  // z: the floor it starts on (a stage); 0, the room's floor, if not given.
  constructor(env, rng, { x = 0, y = 0, z = 0, heading = 0, id = 'codeair', params = AIR } = {}) {
    this.kind = 'codeair'
    this.id = id
    this.env = env
    this.rng = rng
    this.p = params
    this.cf = new Crazyflie(this)
    this.radio = new Radio(rng)
    this.infrared = new Infrared(rng)
    // A stopped program gets this long (simulated) to finish what its
    // KeyboardInterrupt sets off: `with recorder:` lands, at 0.2 m/s from up
    // to 2 m.
    this.stopGraceUs = 12e6
    this.reset(x, y, heading, z)
  }

  reset(x, y, heading, z = 0) {
    // on the floor nearest the height asked (a stage's top, to the millimetre)
    z = this.env.supportAt(x, y, z, 0.01)
    this.x = x; this.y = y; this.z = z; this.heading = heading
    this.vx = 0; this.vy = 0; this.vz = 0; this.yawRate = 0
    this.ax = 0; this.ay = 0; this.az = 0          // world acceleration, m/s^2, last step
    this.roll = 0; this.pitch = 0                  // rad, as drawn and as the estimator reports
    this.rollRate = 0; this.pitchRate = 0
    this.drift = [0, 0, 0]                         // vx, vy (m/s), yaw rate (rad/s)
    this.motors = false
    this.rotors = [0, 0, 0, 0]                     // front left, front right, rear right, rear left
    this.propAngle = 0
    this.bump = 0                                  // g, a knock the accelerometer feels
    this.hits = new Hits()                         // knocks, for their sound
    this.tUs = 0
    this.est = { x0: x, y0: y, z0: z, h0: heading, ex: 0, ey: 0 }
    // the board
    this.pixels = Array.from({ length: 8 }, () => [0, 0, 0])
    this.leds = new Array(9).fill(0)               // LP5009 outputs: 0-7 the blue LEDs (reversed), 8 status
    this.buttons = [false, false]
    this.pressedLatch = [false, false]
    this.tone = 0
    this.held = null                               // where a hand holds it: { x, y, z, heading, roll, pitch }
    this.tremor = [0, 0, 0]                        // the hand's shake: roll, pitch, yaw rates (rad/s)
    this.card = null                               // the ranger card: { x, y, z, q: [w, x, y, z] }
    this.charge = this.p.batteryCharge
    this.amps = this.p.boardAmps
    this.volts = this.batteryVolts()
    this.usb = false
    this.cf.reset()
  }

  // --- the model --------------------------------------------------------

  step(dt) {
    const p = this.p
    this.tUs += dt * 1e6
    this.cf.step(dt)
    const sp = this.cf.setpointNow(this.tUs)
    const vx0 = this.vx, vy0 = this.vy, vz0 = this.vz, yaw0 = this.yawRate
    const [s, c] = sincos(this.heading)
    const onFloor = this.clearance() <= 1e-6

    // The motor test drives the motors itself: no setpoint flies it.
    const test = this.cf.motorTest()
    this.motors = !!sp && !test
    if (this.held) return this.stepHeld(dt, test)
    if (this.motors) {
      // What the flight controller asks for, in the world frame. Its heights
      // are the estimator's, from where it took off (a stage, a table).
      const z0 = this.est.z0
      let tvx = 0, tvy = 0, tvz = null, tz = this.z, tyaw = 0
      if (sp.mode === 'hover' || sp.mode === 'velocity') {
        if (sp.world) { tvx = sp.vx; tvy = sp.vy } else { tvx = c * sp.vx - s * sp.vy; tvy = s * sp.vx + c * sp.vy }
        tyaw = sp.yawRate
        if (sp.vz !== undefined) tvz = sp.vz
        else tz = z0 + sp.z
      } else if (sp.mode === 'position') {
        const [ex, ey] = this.estimateXY()
        const [hs, hc] = sincos(this.est.h0)
        const dx = sp.x - ex, dy = sp.y - ey
        tvx = p.posGain * (hc * dx - hs * dy)
        tvy = p.posGain * (hs * dx + hc * dy)
        tz = z0 + sp.z
        tyaw = clamp(3 * wrapAngle(this.est.h0 + sp.yaw - this.heading), -3, 3)
      } else if (sp.mode === 'level') {
        // A setpoint gone stale: level, holding its height, coasting.
        tvx = this.vx * (1 - p.drag * dt); tvy = this.vy * (1 - p.drag * dt)
        tz = sp.z === undefined ? this.z : z0 + sp.z
      } else if (sp.mode === 'tilt') {
        // Roll and pitch angles: lean, and accelerate along the lean.
        const ax = p.gravity * sp.pitch, ay = -p.gravity * sp.roll
        tvx = this.vx + (c * ax - s * ay) * p.tauXY
        tvy = this.vy + (s * ax + c * ay) * p.tauXY
        tyaw = sp.yawRate
        if (sp.z !== undefined) tz = z0 + sp.z
        else tvz = sp.climb ?? 0
      }
      const sp2 = tvx * tvx + tvy * tvy
      if (sp2 > p.maxV * p.maxV) { const k = p.maxV / Math.sqrt(sp2); tvx *= k; tvy *= k }
      if (tvz === null) tvz = clamp(p.zGain * (tz - this.z), -p.maxVz, p.maxVz)

      const airborne = this.clearance() > 0.002 || tvz > 0
      if (airborne) {
        this.driftStep(dt)
        tvx += this.drift[0]; tvy += this.drift[1]; tyaw += this.drift[2]
      }
      this.vx += (tvx - this.vx) * (dt / p.tauXY)
      this.vy += (tvy - this.vy) * (dt / p.tauXY)
      this.vz += (tvz - this.vz) * (dt / p.tauZ)
      this.yawRate += (tyaw - this.yawRate) * (dt / p.tauYaw)
      if (onFloor && this.vz <= 0) { this.vx = 0; this.vy = 0; this.vz = 0; this.yawRate = 0 }
      this.propAngle += 160 * dt
    } else {
      // Motors off: it falls, and on the floor it stays put.
      this.yawRate *= 1 - 2 * dt
      if (onFloor && this.vz <= 0) {
        this.vx *= 1 - 12 * dt; this.vy *= 1 - 12 * dt; this.vz = 0; this.yawRate *= 1 - 12 * dt
      } else {
        this.vz -= p.gravity * dt
        this.vx *= 1 - 0.3 * dt; this.vy *= 1 - 0.3 * dt
      }
    }

    // Move, then meet the room.
    this.heading = wrapAngle(this.heading + this.yawRate * dt)
    this.x += this.vx * dt; this.y += this.vy * dt; this.z += this.vz * dt
    this.collide()

    // What it felt, and how it leans.
    this.ax = (this.vx - vx0) / dt; this.ay = (this.vy - vy0) / dt; this.az = (this.vz - vz0) / dt
    const [s1, c1] = sincos(this.heading)
    const fwd = c1 * this.ax + s1 * this.ay, left = -s1 * this.ax + c1 * this.ay
    const lim = p.maxTiltG
    // motors off it keeps its lean as it falls (a hand let go of it tipped);
    // resting on the floor, a slope or a top, it settles flat on its feet
    const ground = onFloor && this.vz <= 0 ? this.groundTilt() : null
    const pitch = ground ? ground[1] : this.motors ? clamp(fwd / p.gravity, -lim, lim) : this.pitch
    const roll = ground ? ground[0] : this.motors ? clamp(-left / p.gravity, -lim, lim) : this.roll
    // smooth the picture: a real frame does not snap to a new lean
    const k = dt / 0.08
    this.pitchRate = (pitch - this.pitch) * k / dt
    this.rollRate = (roll - this.roll) * k / dt
    this.pitch += (pitch - this.pitch) * k
    this.roll += (roll - this.roll) * k
    // settling flat, it tips down onto what holds it rather than hanging
    // from the edge it landed on (a drop further than a tip makes, it falls)
    if (ground) this.z -= Math.min(this.clearance(), 0.005)
    this.bump *= 1 - 30 * dt
    this.spinRotors(dt, onFloor, (this.yawRate - yaw0) / dt, test)
    if (test) this.propAngle += 160 * dt * Math.max(...this.rotors)
    this.drain(dt)

    // The estimate wanders from the truth while it flies.
    if (this.motors && this.rangeDown() > 0.002) {
      const q = p.estDriftSigma * Math.sqrt(dt)
      this.est.ex += q * this.rng.normal(); this.est.ey += q * this.rng.normal()
    }
  }

  // The four rotors' speeds, for the whine: the collective thrust holds it up
  // and lifts it (vertical acceleration over the lean, and a little more to
  // climb or to fly along), and each rotor gives a
  // little more or less to lean it and turn it. Speed is the square root of
  // thrust; each lags, faster up than down.
  // The battery: the current the boards and rotors draw (each rotor's power
  // goes with its speed cubed, hover at speed 1) takes its charge, and its
  // voltage sags with that current.
  drain(dt) {
    const p = this.p
    this.amps = p.boardAmps + p.hoverAmps * this.rotors.reduce((a, r) => a + r * r * r, 0) / 4
    this.charge = Math.max(0, this.charge - (this.amps * dt) / 3600 / (p.batteryMah / 1000))
    this.volts = this.batteryVolts()
  }

  batteryVolts() {
    const c = this.p.batteryCurve
    const at = Math.min(c.length - 1, Math.max(0, this.charge) * (c.length - 1))
    const i = Math.min(c.length - 2, Math.floor(at))
    return c[i] + (c[i + 1] - c[i]) * (at - i) - this.amps * this.p.batteryOhms
  }

  spinRotors(dt, onFloor, yawAcc, test = null) {
    const p = this.p, r = this.rotors
    let thrust = [0, 0, 0, 0]
    if (test) {
      // the motor test's powers, in shares of hover thrust; motorPowerSet's
      // m1 to m4 are CodeAIR's own motors 1 to 4 (front left, front right,
      // rear left, rear right: motors.c sets each by its physical number)
      const share = test.map((pwm) => pwm / p.hoverPwm)
      thrust = [share[0], share[1], share[3], share[2]]
    } else if (this.motors) {
      const lift = onFloor && this.vz <= 0
        ? p.idleThrust
        : clamp((p.gravity + this.az) / p.gravity / (Math.cos(this.roll) * Math.cos(this.pitch))
          + p.climbThrust * this.vz + p.speedThrust * Math.hypot(this.vx, this.vy), 0.3, 2)
      const dp = p.rotorLean * this.pitchRate          // leaning forward: the rear pair works harder
      const dr = p.rotorLean * this.rollRate           // leaning left: the right pair
      const dy = clamp(p.rotorYaw * yawAcc, -0.3, 0.3) // turning left: one diagonal pair
      thrust = [lift - dp + dr + dy, lift - dp - dr - dy, lift + dp - dr + dy, lift + dp + dr - dy]
    }
    for (let i = 0; i < 4; i++) {
      const target = Math.sqrt(Math.max(0, thrust[i]))
      r[i] += (target - r[i]) * Math.min(1, dt / (target > r[i] ? p.spinUpS : p.spinDownS))
      if (target === 0 && r[i] < 0.01) r[i] = 0
    }
  }

  driftStep(dt) {
    const p = this.p
    const sig = (this.rangeDown() < p.groundEffect ? 2 : 1) * p.driftSigma * Math.sqrt(dt)
    const d = this.drift
    d[0] += -p.driftTheta * d[0] * dt + sig * this.rng.normal()
    d[1] += -p.driftTheta * d[1] * dt + sig * this.rng.normal()
    d[2] += -p.driftTheta * d[2] * dt + p.yawDriftSigma * Math.sqrt(dt) * this.rng.normal()
  }

  // Its parts, as it leans, against the floor and against the room's
  // obstacles and the props it cannot push aside (a prop light enough, it
  // pushes: world/movers.js), each met as the solid it is (world/convex.js,
  // movers.js stillSolid). A contact facing up holds it up (a box's top, a
  // ramp's slope), one facing down holds it under, and one from the side
  // pushes it sideways out; the speed into the surface comes back off it,
  // reduced. A hoop's tube (thin) is never sat on or flown under: it turns
  // the drone back across the tube, on the side its middle is.
  collide() {
    const p = this.p
    const [lo, hi] = this.reach()
    if (this.z + lo < 0) {
      this.z = -lo
      if (this.vz < -0.3) this.knock(-this.vz, 2, p.floorRestitution)
      else this.vz = 0
    }
    for (let pass = 0; pass < 3; pass++) {
      const near = this.nearObstacles()
      if (!near.length) return
      let mine = this.partsNear(near), moved = false
      for (const b of near) {
        const c = deepest(mine, b.mover ? b.solids ?? [] : [stillSolid(b)])
        if (!c) continue
        moved = true
        this.meet(b, c)
        // where it is now, for the next one
        mine = this.partsNear(near)
      }
      if (!moved) return
    }
  }

  // One contact c (deepest): out of obstacle b.
  meet(b, c) {
    const p = this.p
    const [nx, ny, nz] = c.n
    const up = nz >= SUPPORT, down = nz <= -SUPPORT
    if (up && !b.thin) {
      this.z += c.depth / nz
      if (this.vz < -0.3) this.knock(-this.vz, 2, p.floorRestitution)
      else if (this.vz < 0) this.vz = 0
      return
    }
    if (down && !b.thin) {
      this.z += c.depth / nz
      if (this.vz > 0) this.knock(this.vz, -2, p.restitution)
      return
    }
    let ux, uy, move
    if (up || down) {
      // on or under a hoop's tube: back out across it, on the side its middle
      // is, as far as the part that touches it reaches into it
      const { cx: ox, cy: oy, c: oc, s: os } = b.ob
      const along = (this.x - ox) * oc + (this.y - oy) * os
      const out = along !== 0 ? Math.sign(along) : -Math.sign(this.vx * oc + this.vy * os) || 1
      ux = out * oc; uy = out * os
      move = spanOverlap(c.part, c.other, ux, uy)
    } else {
      const h = Math.sqrt(nx * nx + ny * ny)
      ux = nx / h; uy = ny / h; move = c.depth / h
    }
    this.x += ux * move; this.y += uy * move
    this.bounce(ux, uy)
  }

  // Off a side whose outward direction across the floor is (nx, ny).
  bounce(nx, ny) {
    const p = this.p
    const vn = this.vx * nx + this.vy * ny
    if (vn >= 0) return
    const e = p.restitution
    this.vx -= (1 + e) * vn * nx; this.vy -= (1 + e) * vn * ny
    // a knock is never quite square: a little sideways kick
    const j = p.bounceJitter * vn * this.rng.normal()
    this.vx += -ny * j; this.vy += nx * j
    this.drift[0] *= -e; this.drift[1] *= -e
    this.bump = Math.min(4, this.bump + -vn * 2)
    if (vn < -0.1) this.hits.add('thump', -vn)
  }

  // The room's obstacles, and the props it cannot push, that its parts may
  // reach where it is now: in its band of heights, and within the circle
  // round its parts in plan.
  nearObstacles(z0 = this.z + this.reach()[0], z1 = this.z + this.reach()[1]) {
    const push = CodeAIRPush(this.p), r = airSolids(this.p.parts).planRadius
    const out = []
    for (const o of this.env.obstacles) {
      if (!(o.min[2] < z1 && o.max[2] > z0)) continue
      if (o.mover && o.resist <= push && !o.pinned) continue
      if (o.min[0] > this.x + r || o.max[0] < this.x - r || o.min[1] > this.y + r || o.max[1] < this.y - r) continue
      const [cx, cy] = Environment.nearest(o, this.x, this.y)
      if ((cx - this.x) ** 2 + (cy - this.y) ** 2 > r * r) continue
      out.push(o)
    }
    return out
  }

  // Its parts as solids where it is now, leaning as it does.
  solids() {
    return airSolidsAt(this)
  }

  // The same, only those whose ball (airSolids `balls`) reaches into the box
  // round one of these obstacles.
  partsNear(obstacles) {
    const base = airSolids(this.p.parts)
    const R = turnOf(this.roll, this.pitch, this.heading), t = [this.x, this.y, this.z]
    const out = []
    base.forEach((h, i) => {
      const [c, r] = base.balls[i]
      const x = t[0] + R[0] * c[0] + R[1] * c[1] + R[2] * c[2]
      const y = t[1] + R[3] * c[0] + R[4] * c[1] + R[5] * c[2]
      const z = t[2] + R[6] * c[0] + R[7] * c[1] + R[8] * c[2]
      const reaches = (o) => x + r > o.min[0] && x - r < o.max[0] && y + r > o.min[1] && y - r < o.max[1] && z + r > o.min[2] && z - r < o.max[2]
      if (!obstacles.some(reaches)) return
      const s = placeHull(h, R, t)
      s.box = boundOf(s)
      out.push(s)
    })
    return out
  }

  // The slope of what it rests on, under the battery cage's four feet:
  // [roll, pitch] that lay it flat on them (0 on a level floor). Its feet on
  // different things (astride a box's edge, a ramp's foot), level.
  groundTilt() {
    const [fx, fy] = this.p.feet, [s, c] = sincos(this.heading), z = this.z + 0.02
    const feet = [[fx, fy], [fx, -fy], [-fx, -fy], [-fx, fy]].map(([a, l]) => this.env.surfaceAt(this.x + a * c - l * s, this.y + a * s + l * c, z))
    if (feet.some((f) => f.o !== feet[0].o)) return [0, 0]
    const [fl, fr, rr, rl] = feet.map((f) => f.top)
    const lim = 0.6
    return [
      clamp(atan2((fl + rl - fr - rr) / 2, 2 * fy), -lim, lim),
      clamp(-atan2((fl + fr - rl - rr) / 2, 2 * fx), -lim, lim),
    ]
  }

  // A vertical knock: speed into the surface `v`, the way back out `dir`
  // (2 up, -2 down: also how hard the accelerometer feels it per m/s).
  knock(v, dir, e) {
    // down onto something, the frame clatters; up into something, a thump
    this.hits.add(dir > 0 ? 'clatter' : 'thump', v)
    this.vz = Math.sign(dir) * v * e
    this.bump = Math.min(4, this.bump + v * Math.abs(dir) / 2)
  }

  // --- what the sensors see ------------------------------------------------

  // The flight controller's position estimate, in its own frame: origin and
  // heading where the estimator was last reset, x forward, y left (m).
  estimateXY() {
    const e = this.est
    const [hs, hc] = sincos(e.h0)
    const dx = this.x - e.x0, dy = this.y - e.y0
    return [hc * dx + hs * dy + e.ex, -hs * dx + hc * dy + e.ey]
  }

  resetEstimate() {
    this.est = { x0: this.x, y0: this.y, z0: this.z - this.rangeDown(), h0: this.heading, ex: 0, ey: 0 }
  }

  // The estimator's height: from the floor it was last reset on.
  estimateZ() {
    return this.z - this.est.z0
  }

  // Body-frame velocity: forward, left (m/s).
  bodyVelocity() {
    const [s, c] = sincos(this.heading)
    return [c * this.vx + s * this.vy, -s * this.vx + c * this.vy]
  }

  // A vector in the body's frame (x forward, y left, z up) turned into the
  // room's: by roll about x, pitch about y (nose down positive), then heading.
  toWorld([x, y, z]) {
    const [sr, cr] = sincos(this.roll), [sp, cp] = sincos(this.pitch), [sy, cy] = sincos(this.heading)
    const y1 = cr * y - sr * z, z1 = sr * y + cr * z
    const x2 = cp * x + sp * z1, z2 = -sp * x + cp * z1
    return [cy * x2 - sy * y1, sy * x2 + cy * y1, z2]
  }

  // What a ranger sees (m from the sensor): its ray, from where it sits on
  // the frame along where the frame points it, to the nearest of the floor
  // or a top below it, an underside above it, a wall or box ahead, and the
  // ranger card. Level, these are the room's own distances; tilted, a slant.
  ranger(name) {
    const r = this.p.rangers[name]
    const at = this.toWorld(r.at), d = this.toWorld(r.dir)
    const o = [this.x + at[0], this.y + at[1], this.z + at[2]]
    let best = Infinity
    if (d[2] < -1e-6) best = Math.min(best, (o[2] - this.env.supportAt(o[0], o[1], o[2])) / -d[2])
    if (d[2] > 1e-6) {
      for (const b of this.env.obstacles) {
        if (b.min[2] >= o[2] - 1e-6 && Environment.contains(b, o[0], o[1])) best = Math.min(best, (b.min[2] - o[2]) / d[2])
      }
    }
    const h = Math.hypot(d[0], d[1])
    if (h > 1e-6) {
      const t = Environment.rayCast(o[0], o[1], d[0] / h, d[1] / h, this.env.obstaclesIn(o[2] - 0.001, o[2] + 0.001), 20)
      best = Math.min(best, t / h)
    }
    return Math.min(best, this.cardHit(o, d))
  }

  // Where a ray meets a card, or Infinity: the ranger card in the
  // student's hand (a rectangle centred on its position, its width along
  // its own x, its height along its own y, facing along its own z) and the
  // cards placed in the room (world/props.js), either side.
  cardHit(o, d) {
    let best = Infinity
    const c = this.card
    if (c) {
      const [u, v, n] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((a) => rotate(c.q, a))
      const [w, h] = this.p.cardSize
      best = rayCard({ x: c.x, y: c.y, z: c.z, u, v, n, w, h }, o, d)
    }
    for (const card of this.env.cards ?? []) best = Math.min(best, rayCard(card, o, d))
    return best
  }

  // The ranger card: put it in the room (a position and a quaternion
  // [w, x, y, z]), move it, or take it out (null).
  setCard(card) {
    this.card = card ? { x: card.x, y: card.y, z: card.z, q: normalize(card.q ?? [1, 0, 0, 0]) } : null
  }

  // A hand takes it, or moves it to a new pose (any of x, y, z, heading,
  // roll, pitch; the rest stay as they are). It follows the hand from then
  // on, whatever its motors do. It never goes through the floor.
  hold(pose = {}) {
    const h = this.held ?? { x: this.x, y: this.y, z: this.z, heading: this.heading, roll: this.roll, pitch: this.pitch }
    this.held = { ...h, ...pose }
  }

  // The hand lets go: it keeps the hand's speed, and with its motors off it
  // falls to whatever is below.
  release() {
    this.held = null
    this.tremor = [0, 0, 0]
  }

  stepHeld(dt, test) {
    const p = this.p, h = this.held
    const vx0 = this.vx, vy0 = this.vy, vz0 = this.vz
    const k = 1 / p.holdTau
    const z = Math.max(h.z, this.env.supportAt(h.x, h.y, Math.max(h.z, this.z) + 0.02) - reach(p.parts, h.roll, h.pitch)[0])
    let vx = (h.x - this.x) * k, vy = (h.y - this.y) * k, vz = (z - this.z) * k
    const sp = Math.hypot(vx, vy, vz)
    if (sp > p.holdMaxV) { const f = p.holdMaxV / sp; vx *= f; vy *= f; vz *= f }
    this.vx = vx; this.vy = vy; this.vz = vz
    this.x += vx * dt; this.y += vy * dt; this.z += vz * dt
    // the shake, once off the floor: a little wander in each turning rate
    const lifted = this.clearance() > 0.005
    for (let i = 0; i < 3; i++) {
      this.tremor[i] += -10 * this.tremor[i] * dt + (lifted ? p.tremorSigma * Math.sqrt(20 * dt) * this.rng.normal() : 0)
      if (!lifted) this.tremor[i] = 0
    }
    const turn = (to, from) => clamp(wrapAngle(to - from) * k, -p.holdMaxTurn, p.holdMaxTurn)
    this.rollRate = turn(h.roll, this.roll) + this.tremor[0]
    this.pitchRate = turn(h.pitch, this.pitch) + this.tremor[1]
    this.yawRate = turn(h.heading, this.heading) + this.tremor[2]
    this.roll += this.rollRate * dt
    this.pitch += this.pitchRate * dt
    this.heading = wrapAngle(this.heading + this.yawRate * dt)
    // the hand turns it, and the lag never lets a tipped edge into the floor
    const low = this.reach()[0]
    const floor = this.env.supportAt(this.x, this.y, this.z + low + 0.02)
    if (this.z + low < floor) this.z = floor - low
    this.ax = (this.vx - vx0) / dt; this.ay = (this.vy - vy0) / dt; this.az = (this.vz - vz0) / dt
    this.spinRotors(dt, false, 0, test)
    if (this.motors || test) this.propAngle += 160 * dt * Math.max(...this.rotors)
    this.drain(dt)
  }

  // The shape's reach below and above the underside's centre as it leans now.
  reach() {
    const m = this.reached
    if (m && m.roll === this.roll && m.pitch === this.pitch && m.parts === this.p.parts) return m.at
    this.reached = { roll: this.roll, pitch: this.pitch, parts: this.p.parts, at: reach(this.p.parts, this.roll, this.pitch) }
    return this.reached.at
  }

  // How far it can come down before a part rests on the floor or on the top
  // of something below (a stage, a box, a ramp's slope): 0 resting on it,
  // level or tipped; negative, a part is in it. Over a top, each corner of
  // its parts above it is measured to the top there.
  clearance() {
    const [lo, hi] = this.reach()
    let gap = this.z + lo
    // anything below it, up to its top (one whose top is above all of it is
    // beside it or over it: not under it)
    const tops = this.nearObstacles(-Infinity, this.z + hi).filter((o) => !o.thin && (o.ramp ? o.min[2] : o.max[2]) < this.z + hi + 0.01)
    if (!tops.length) return gap
    const R = turnOf(this.roll, this.pitch, this.heading)
    for (const v of airSolids(this.p.parts).corners) {
      const x = this.x + R[0] * v[0] + R[1] * v[1] + R[2] * v[2]
      const y = this.y + R[3] * v[0] + R[4] * v[1] + R[5] * v[2]
      const z = this.z + R[6] * v[0] + R[7] * v[1] + R[8] * v[2]
      for (const o of tops) {
        if (!Environment.contains(o, x, y)) continue
        const d = z - Environment.top(o, x, y)
        if (d > -0.01 && d < gap) gap = d
      }
    }
    return gap
  }

  // Down: underside to the floor or to the top of whatever is below.
  rangeDown() {
    return this.z - this.env.supportAt(this.x, this.y, this.z)
  }

  // Up: the top of the frame to the ceiling or whatever is above.
  rangeUp() {
    const z1 = this.z + this.p.height
    let low = Infinity
    for (const b of this.env.obstacles) {
      if (b.min[2] >= z1 - 1e-6 && b.min[2] < low && Environment.contains(b, this.x, this.y)) low = b.min[2]
    }
    return low - z1
  }

  // Front: from the front edge, straight ahead at the sensor's height.
  rangeFront() {
    const zs = this.z + this.p.height / 2
    const [s, c] = sincos(this.heading)
    const d = Environment.rayCast(this.x, this.y, c, s, this.env.obstaclesIn(zs - 0.001, zs + 0.001), 20)
    return d - 0.04
  }

  // --- the board -----------------------------------------------------------

  press(n, down) {
    if (down && !this.buttons[n]) this.pressedLatch[n] = true
    this.buttons[n] = down
  }

  // A program ended: the speaker stops; LEDs and pixels stay as they were.
  // The flight controller flies on without setpoints until its watchdog
  // stops it, as on the drone.
  programEnded() {
    this.tone = 0
  }

  // The reset button held down: the board is held in reset, everything it
  // drives off at once (in flight, it drops), until it is let go. Where it
  // is and how it moves carry on.
  holdReset(down) {
    this.resetHeld = down
    if (!down) return
    this.programEnded()
    this.cf.reset()
    this.pixels = this.pixels.map(() => [0, 0, 0])
    this.leds.fill(0)
  }

  snapshot() {
    return {
      id: this.id, kind: this.kind,
      x: this.x, y: this.y, z: this.z, above: this.rangeDown(), heading: this.heading,
      roll: this.roll, pitch: this.pitch,
      propAngle: this.propAngle, motors: this.motors,
      pixels: this.pixels.map((px) => [...px]),
      leds: [...this.leds],
      buttons: [...this.buttons], reset: !!this.resetHeld,
      tone: this.tone,
      whine: whineVoices(this.rotors, this.p),
      hits: this.hits.snapshot(),
      held: !!this.held,
      card: this.card ? { x: this.card.x, y: this.card.y, z: this.card.z, q: [...this.card.q] } : null,
    }
  }
}

// The deepest contact of any of `mine` in any of `theirs` (solids, each
// with its box, made here if missing): { n, depth, part, other }, n pushing
// the part out; or null if none touch.
function deepest(mine, theirs) {
  let best = null
  const out = []
  for (const b of theirs) {
    const bb = b.box ??= boundOf(b)
    for (const a of mine) {
      const ab = a.box
      if (ab.min[0] > bb.max[0] || ab.max[0] < bb.min[0] || ab.min[1] > bb.max[1] || ab.max[1] < bb.min[1] || ab.min[2] > bb.max[2] || ab.max[2] < bb.min[2]) continue
      out.length = 0
      touch(a, b, out)
      for (const c of out) if (!best || c.depth > best.depth) best = { n: c.n, depth: c.depth, part: a, other: b }
    }
  }
  return best
}

// How far solid a must move along (ux, uy) across the floor to clear solid
// b's shadow on that line (m).
function spanOverlap(a, b, ux, uy) {
  const span = (s) => {
    if (!s.v) { const m = s.c[0] * ux + s.c[1] * uy; return [m - s.r, m + s.r] }
    let lo = Infinity, hi = -Infinity
    for (const v of s.v) { const m = v[0] * ux + v[1] * uy; if (m < lo) lo = m; if (m > hi) hi = m }
    return [lo, hi]
  }
  const [a0] = span(a), [, b1] = span(b)
  return Math.max(0, b1 - a0)
}

// A vector turned by a unit quaternion [w, x, y, z].
function rotate([w, x, y, z], [vx, vy, vz]) {
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx)
  return [vx + w * tx + (y * tz - z * ty), vy + w * ty + (z * tx - x * tz), vz + w * tz + (x * ty - y * tx)]
}

function normalize(q) {
  const n = Math.hypot(...q) || 1
  return q.map((v) => v / n)
}
