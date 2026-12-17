// CodeBot CB3: a differential-drive robot on the floor plane, with the
// hardware botcore exposes (motors, line sensors, proximity, encoders,
// accelerometer, buttons, LEDs, speaker).
//
// A purpose-built model, not a physics engine: each behaviour is a named
// parameter below. Pose is the midpoint of the drive axle; heading points
// forward; the body frame has +x forward and +y to the robot's left.
import { sincos, wrapAngle, clamp, atan2 } from './fmath.js'
import { Environment } from './environment.js'
import { Hits } from './hits.js'
import { Tumble } from './tumble.js'
import { CodeBotPush } from './movers.js'
import { extrude, placeHull, cornersFor } from './convex.js'

// Where things are on the CB3, from its 3D model (BotBody.glb, WheelAssy.glb),
// in mm in the model's frame: z forward, y up, the origin on the board's top
// face near its middle. Points in a side view (z, y).
export const CB3_BODY = {
  // The axle: the TT gearbox's output shaft, at the gearbox's mid-height and
  // 11 mm behind its front face (the model's gearbox spans 24 to 64 mm behind
  // the origin; the two screws 56 mm back hold it to the board).
  axle: [-35.5, -12.7],
  tyreRadius: 33.4,
  // The skid: the battery holder's front bottom edge, rounded 5.7 mm.
  skid: [39.4, -9.95],
  skidRadius: 5.7,
  // The line sensors' faces, on the board's underside (it is 1.8 mm thick).
  lineSensor: [59.5, -2.8],
  // The proximity sensors, on its top face at the front.
  proxSensor: [59.6, 5],
}

// Resting on its wheels and the skid, the board pitches nose down by the angle
// at which the floor touches both the tyres and the skid's rounded edge.
function restingPitch({ axle, tyreRadius, skid, skidRadius }) {
  const dz = skid[0] - axle[0], dy = skid[1] - axle[1]
  return Math.asin((tyreRadius - skidRadius) / Math.hypot(dz, dy)) + Math.atan2(dy, dz)
}
export const CB3_PITCH = restingPitch(CB3_BODY)

// A model point's place with the robot at rest: [ahead of the axle, above the
// floor], in metres.
export function cb3Rest([z, y], body = CB3_BODY, pitch = CB3_PITCH) {
  const dz = z - body.axle[0], dy = y - body.axle[1]
  const [s, c] = [Math.sin(pitch), Math.cos(pitch)]
  return [(dz * c + dy * s) / 1000, (body.tyreRadius - dz * s + dy * c) / 1000]
}

// The CB3's solid parts, from its 3D model, as BotSim's CodeBot was built
// (its board, battery pack, motors and wheels as boxes and cylinders), here
// at the CB3 model's own sizes: each a convex outline in the side view (z, y
// in mm, CB3_BODY's frame) pulled out across x (mm, symmetric).
export const CB3_PARTS = [
  // the board, 127 mm long and 81.6 mm wide
  { side: box2(-63, 63.9, -1.8, 0), x: [-40.8, 40.8] },
  // what stands on it: the CPU module, the speaker, connectors
  { side: box2(-50, 44.7, 0, 5), x: [-40.8, 40.8] },
  // the front sensor board, standing up at the nose, with the proximity sensors
  { side: box2(44.7, 60, -4.3, 7.9), x: [-42.9, 42.9] },
  // the battery holder, its front bottom edge rounded (the skid)
  { side: rounded(-18.4, 45.1, -15.65, -1.7, CB3_BODY.skidRadius), x: [-29.1, 29.1] },
  // the two gearboxes and their motors, behind the axle
  { side: box2(-85.6, -18.9, -23.6, -1.8), x: [-39.7, 39.7] },
  // the tyres: 65 mm wheels, 25 mm wide, on the axle 111 mm apart
  { side: 'tyre', x: [43, 68] },
  { side: 'tyre', x: [-68, -43] },
]

function box2(z0, z1, y0, y1) { return [[z0, y0], [z1, y0], [z1, y1], [z0, y1]] }
// A box with its front bottom edge rounded to radius r.
function rounded(z0, z1, y0, y1, r) {
  const arc = [-60, -30].map((deg) => { const [sa, ca] = sincos((deg * Math.PI) / 180); return [z1 - r + r * ca, y0 + r + r * sa] })
  return [[z0, y0], [z1 - r, y0], ...arc, [z1, y0 + r], [z1, y1], [z0, y1]]
}

// The parts as solids (world/convex.js) in the robot's resting frame:
// [ahead of the axle, to its left, up from the floor], metres. Made on first use.
let RESTING = null
function restingParts() {
  if (RESTING) return RESTING
  const n = cornersFor(CB3_BODY.tyreRadius / 1000)
  const tyre = Array.from({ length: n }, (_, i) => {
    const [sa, ca] = sincos((2 * Math.PI * i) / n)
    return [CB3_BODY.axle[0] + CB3_BODY.tyreRadius * ca, CB3_BODY.axle[1] + CB3_BODY.tyreRadius * sa]
  })
  RESTING = CB3_PARTS.map(({ side, x }) => extrude(side === 'tyre' ? tyre : side, x[0], x[1], (z, y, xx) => {
    const [ahead, up] = cb3Rest([z, y])
    return [ahead, xx / 1000, up]
  }))
  return RESTING
}

// The parts seen from above, at rest: each the rectangle round it, and the
// heights it stands between (Environment.pushOutParts), for the room's
// obstacles and the props it cannot push.
let PLAN = null
export function cb3Plan() {
  if (PLAN) return PLAN
  PLAN = restingParts().map((h) => {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
    for (const v of h.v) for (let i = 0; i < 3; i++) { if (v[i] < lo[i]) lo[i] = v[i]; if (v[i] > hi[i]) hi[i] = v[i] }
    return { a: [lo[0], hi[0]], l: [lo[1], hi[1]], u: [lo[2], hi[2]] }
  })
  return PLAN
}

// The parts where a robot is: on the floor at (x, y, z) under its axle,
// heading as it does, its nose up from resting by the angle whose sine and
// cosine are sp and cp.
export function cb3Solids(x, y, z, heading, sp = 0, cp = 1) {
  const [s, c] = sincos(heading)
  const R = [c * cp, -s, -c * sp, s * cp, c, -s * sp, sp, 0, cp]
  return restingParts().map((h) => placeHull(h, R, [x, y, z]))
}

// The line sensors look along the board's down direction, tilted back by the
// pitch, so each sees the floor a little behind the point under it.
const LINE_HEIGHT = 0.0055     // the sensors' faces above the floor: measured on a CB3
const LINE_AHEAD = cb3Rest(CB3_BODY.lineSensor)[0] - LINE_HEIGHT * Math.tan(CB3_PITCH)

// What the rooms' own walls and furniture send back to the proximity
// sensors, a share of the light: the range table (CB3.proxTable) was
// measured against such. A prop's color sends back more or less.
const PROX_REFLECTANCE = 0.6

// Physical parameters. Positions are from the CB3 3D model (above). The drive is a DC
// gearmotor model from the hardware: botcore's H-bridge (sign and 1 kHz PWM,
// standby to disable), the gearmotors' no-load speed and stall torque, the
// battery, the robot's mass, and the friction of the gears, the tyres and the
// skid. Every value marked (assumed) or (typical) is listed in sim/DESIGN.md
// "Calibration" to be confirmed on a CB3 in the final testing rounds.
export const CB3 = {
  wheelRadius: 0.0325,        // 65 mm wheels
  track: 0.111,               // wheel centre to wheel centre
  // In plan it reaches from the board's front edge (96 mm ahead of the axle)
  // to the motors' ends (50 mm behind it), and out to the tyres' outer faces:
  // the circle round that. It meets things by its parts (CB3_PARTS).
  bodyRadius: 0.073,
  bodyCenter: 0.0235,         // that circle's centre, ahead of the axle: the floor it stands on is read here
  height: 0.067,              // its top, the tyres': what reaches lower than this may meet it
  step: 0.01,                 // a ledge this low it drives over; higher, it drives off

  // Battery: four AA cells in series. (assumed: fresh alkaline)
  nominalVolts: 6.0,
  batteryOhms: 0.6,           // the pack's internal resistance, 0.15 per cell (assumed)
  // Gearmotors, at the wheel, at 6 V across the motor: the yellow 1:48 "TT"
  // gearmotor (plastic gears) driving a 65 mm wheel. (typical: published
  // figures for the TT motor at 6 V, not yet measured on a CB3's own)
  motorNoLoad: 20.9,          // rad/s, no load (200 rpm)
  motorStallTorque: 0.078,    // N m (0.8 kg cm)
  motorStallAmps: 1.5,        // so the winding is 4 ohms
  motorNoLoadAmps: 0.16,      // what it draws spinning free: its own friction
  wheelInertia: 1.4e-4,       // kg m^2 per wheel: a 130-size rotor's 0.6 g cm^2 through 48:1 (assumed)
  // The H-bridge: a TB6612FNG (the schematic), its motor supply straight from
  // the battery. Its two switches in the motor's path are 0.5 ohm together
  // (the datasheet's typical).
  bridgeOhms: 0.5,
  // Body. (assumed: mass, inertia, the skid's share of the weight, the frictions)
  mass: 0.40,                 // kg, with batteries
  yawInertia: 2.0e-3,         // kg m^2 about the axle's midpoint
  // The tyres on a school's hard floor (gym, classroom, cafeteria, stage):
  // the most a gripping wheel can push, then what a spinning one still
  // pushes, which falls from the grip toward tyreSlide as it slides faster
  // (half way at tyreSlideSpeed), as rubber's does. Chosen for two things a
  // CB3 does: driven at 50% or more into a wall, its wheels break loose and
  // spin on, a little slower (below that, they grip again and stall); and it
  // climbs and comes down the ramps of a classroom line track, up to 23
  // degrees, without slipping. sim/DESIGN.md "Calibration".
  tyreGrip: 0.6,
  tyreSlide: 0.2,
  tyreSlideSpeed: 0.03,       // m/s, rim over floor
  rollingResistance: 0.02,    // of each wheel's load
  skidLoad: 0.15,             // share of the weight on the front skid
  skidFriction: 0.25,         // the skid sliding on the floor, any direction
  skidAhead: cb3Rest(CB3_BODY.skid)[0],  // where the skid touches the floor: 70 mm ahead of the axle (the model)

  // Line sensors: 0 is the robot's left, 4 its right. Each is a QRE1113GR, a
  // 940 nm infrared emitter (40 mA at botcore's default power, 20 mA at the
  // lower: one or two 20 mA driver pins) beside a phototransistor on a 47k
  // pull-up into the ADC (the schematic): reflected light pulls the reading
  // down from dark, linearly, until the phototransistor saturates (47k takes
  // only 70 uA to pull it all the way). The board rests nose down on its skid,
  // 24 degrees, with the sensors' faces 5.5 mm above the floor (measured on a
  // CB3; the model gives 4 to 5), looking down and back along the tilt. The
  // span is CodeSpace's simulator's, which was tuned to the real robot, at
  // that geometry: a perfect white reads about 230, white paper about 810,
  // black tape about 3930. sim/DESIGN.md "Line sensor levels". (assumed:
  // each part's gain; the floor's visible reflectance stands in for its
  // infrared one)
  lineSensors: [0.0191, 0.0097, 0, -0.0097, -0.0191].map((left) => [LINE_AHEAD, left]),
  lineSpot: 0.004,            // radius of the floor area each sensor sees (assumed)
  lineDark: 4080,             // no light back (dark current under 100 nA): a CB2 read 4080, botcore matches the CB3 to it
  lineSaturated: 150,         // the phototransistor fully on: 0.1 V (assumed; the datasheet's most is 0.3 V, about 450)
  lineSpan: 3850,             // counts pulled down per unit reflectance, emitter at full (CodeSpace's, at 6 mm along the sensor's axis)
  lineNoise: 25,

  // Proximity: 0 is left, 1 right; they look straight ahead.
  proxSensors: [0.0358, -0.0358].map((left) => [cb3Rest(CB3_BODY.proxSensor)[0], left]),
  proxHeight: 0.03,
  proxHalfAngle: 0.26,        // rad, half the beam's spread
  proxRays: 7,
  // Detection range (cm) = slope * sensitivity + intercept, per power level
  // 1..8, measured on a physical CodeBot for CodeSpace.
  proxTable: [[0.128, 6.7], [0.148, 12.2], [0.173, 14.7], [0.198, 17.2],
    [0.215, 19.8], [0.232, 22.4], [0.270, 23.3], [0.307, 24.1]],

  encoderSlots: 20,           // a slotted disc on the wheel's shaft, read by an infrared slot sensor (the schematic's note: 200 a second at 10 rev/s)
  encoderNoise: 300,

  accelPerG: 16384,           // +-2 g full scale, signed 16-bit
  accelNoise: 60,
  gravity: 9.80665,

  // The gearmotors' hum, for the ear only: a voice per turning motor at three
  // times the motor's revolutions (48 to the wheel's one), about 410 Hz at
  // full speed, its level up to humLevel with speed: quiet, well under a
  // CodeAIR's whine.
  gearRatio: 48,
  humHarmonic: 3,
  humLevel: 0.25,
}

// The motors' hum: { freq, level, speed } for each motor turning, `speed`
// its share of the motor's free-running speed (src/sim/sound.js plays it).
export function humVoices(wheel, p = CB3) {
  const voices = []
  for (const w of wheel) {
    const a = Math.abs(w)
    if (a < 0.5) continue
    const speed = Math.min(1, a / p.motorNoLoad)
    voices.push({
      freq: Math.round((a * p.gearRatio * p.humHarmonic) / (2 * Math.PI) * 10) / 10,
      level: Math.round(speed * p.humLevel * 1000) / 1000,
      speed: Math.round(speed * 1000) / 1000,
    })
  }
  return voices
}

export class CodeBot {
  // z: the floor it starts on (a stage); 0, the room's floor, if not given.
  constructor(env, rng, { x = 0, y = 0, z = 0, heading = 0, id = 'codebot', params = CB3 } = {}) {
    this.kind = 'codebot'
    this.id = id
    this.env = env
    this.rng = rng
    this.p = params
    this.drive = CodeBot.driveConstants(params)
    this.reset(x, y, heading, z)
  }

  // The motor's constants from its datasheet numbers. At the wheel, a motor
  // gives torque kt * i - gearFriction, and i = (V - ke * w) / R. Spinning free
  // it draws just the current its own friction takes (gearFriction = kt * i0);
  // that, stall (w = 0) and no load (torque 0) at the nominal voltage fix kt,
  // ke and the friction.
  static driveConstants(p) {
    const motorOhms = p.nominalVolts / p.motorStallAmps
    const kt = p.motorStallTorque / (p.motorStallAmps - p.motorNoLoadAmps)
    const gearFriction = kt * p.motorNoLoadAmps
    const ke = (p.nominalVolts - p.motorNoLoadAmps * motorOhms) / p.motorNoLoad
    const weight = p.mass * p.gravity
    return {
      kt, ke, gearFriction,
      ohms: motorOhms + p.bridgeOhms,
      wheelLoad: (weight * (1 - p.skidLoad)) / 2,
      skidLoad: weight * p.skidLoad,
    }
  }

  reset(x, y, heading, z = 0) {
    this.x = x; this.y = y; this.heading = heading
    // on the floor nearest the height asked, as stepping would put it
    const [s, c] = sincos(heading)
    this.setLevel(this.env.supportAt(x + this.p.bodyCenter * c, y + this.p.bodyCenter * s, z, this.p.step))
    this.v = 0; this.omega = 0                     // body speed (m/s) and turn rate (rad/s)
    this.wheel = [0, 0]                            // wheel speeds, rad/s
    this.wheelAngle = [0, 0]
    this.power = [0, 0]
    this.enabled = false
    this.blocked = false
    this.wall = 0                                  // 1: pressed against something ahead; -1: behind
    this.slipping = [false, false]                 // each wheel spinning over the floor
    this.tumble = null                             // off an edge: its fall (tumble.js), until it is down again
    this.fallAccel = undefined                     // meanwhile, what the accelerometer feels upward, m/s^2
    this.slide = [0, 0]                            // and how fast its rim slides over it, m/s
    this.hits = new Hits()                         // knocks, for their sound
    this.accelBody = [0, 0]                      // filtered body-frame acceleration, m/s^2
    this.volts = this.p.nominalVolts
    this.leds = { user: 0, ls: 0, prox: 0, pwr: false, usb: false }
    this.tone = 0
    this.buttons = [false, false]
    this.pressedLatch = [false, false]
  }

  // --- the model --------------------------------------------------------

  // The floor it is on: the height of its wheels, and so what it can bump
  // into (whatever reaches above a climbable step and below its top, but a
  // prop light enough to push aside: world/movers.js).
  setLevel(z) {
    // the room changed under it while it lay still off an edge: it may move again
    if (this.tumble) { this.tumble.settled = false; this.tumble.quiet = 0 }
    this.z = z
    // the still ones kept; the props that move judged as it meets them (solid)
    this.still = this.env.obstaclesIn(z + this.p.step, z + this.p.height).filter((o) => !o.mover)
    this.movers = this.env.obstacles.filter((o) => o.mover)
  }

  // What it bumps into now: the still obstacles, and the props that move in
  // its band of heights that it cannot push aside (too heavy, or pinned).
  get boxes() {
    if (!this.movers.length) return this.still
    const z0 = this.z + this.p.step, z1 = this.z + this.p.height, push = CodeBotPush(this.p)
    const out = [...this.still]
    for (const o of this.movers) {
      if (!(o.min[2] < z1 && o.max[2] > z0)) continue
      if (o.resist <= push && !o.pinned) continue
      out.push(o.ramp ? Object.assign(Object.create(o), { above: z0 }) : o)
    }
    return out
  }

  step(dt) {
    const p = this.p, k = this.drive
    const v0 = this.v
    const r = p.wheelRadius, b = p.track / 2

    // The motors' pull at the floor. botcore sets each motor's direction and
    // its PWM duty from the power; in the off part of each 1 ms period the
    // bridge shorts the motor, so on average it sees duty x battery volts and
    // brakes as readily as it drives. At power 0, or disabled, the bridge
    // lets go and the motor coasts. The motor turns its wheel; the tyre, on
    // the floor, turns that into a push on the body (below).
    const wheel = this.wheel, I = p.wheelInertia
    let batteryAmps = 0
    for (let i = 0; i < 2; i++) {
      const pw = this.power[i]
      if (!this.enabled || pw === 0) continue
      const duty = Math.abs(pw) / 100
      const amps = (Math.sign(pw) * duty * this.volts - k.ke * wheel[i]) / k.ohms
      batteryAmps += duty * Math.sign(pw) * amps
      wheel[i] += (dt * k.kt * amps) / I
    }
    // What the battery delivers sags with the current drawn (next step's).
    this.volts = p.nominalVolts - p.batteryOhms * Math.max(0, batteryAmps)

    // Off an edge: it falls and lands (tumble.js) until it is down on its wheels again.
    if (this.tumble) return this.fall(dt)

    let v = this.v, om = this.omega
    // Still against it? (It may have turned away.) A couple of millimetres on
    // toward it would meet it.
    if (this.wall) {
      const [s, c] = sincos(this.heading)
      if (!this.collide(this.x + this.wall * 0.002 * c, this.y + this.wall * 0.002 * s, this.heading).hit) this.wall = 0
    }

    // Friction, as impulses that can stop a motion but never reverse it (so a
    // robot at rest stays at rest until the motors overcome it: the deadband),
    // settled together in a few passes:
    //   gears     against the wheel's turning
    //   rolling   each wheel's rolling resistance, against its speed over the floor
    //   tyre      the tyre's grip, holding the wheel's rim to the floor; past
    //             tyreGrip it breaks loose and spins, pushing only tyreSlide,
    //             until rim and floor move together again
    //   skid      the skid, against its own sliding
    //   wall      what the body presses against (the last step's): it stops
    //             the body, so the motors' whole push goes into the tyres
    const iv = 1 / p.mass, iw = 1 / p.yawInertia
    const gearMax = k.gearFriction * dt
    const rollMax = p.rollingResistance * k.wheelLoad * dt
    const gripMax = p.tyreGrip * k.wheelLoad * dt
    // a spinning tyre's push, by how fast it slid at the end of the last step
    const slideMax = this.slide.map((u) => (p.tyreSlide + ((p.tyreGrip - p.tyreSlide) * p.tyreSlideSpeed) / (p.tyreSlideSpeed + Math.abs(u))) * k.wheelLoad * dt)
    const skidMax = p.skidFriction * k.skidLoad * dt
    const a = p.skidAhead
    const wheelMass = 1 / (iv + b * b * iw)
    const gear = [0, 0], roll = [0, 0], tyre = [0, 0], skid = [0, 0]
    const wanted = [0, 0]
    let pressing = false
    for (let pass = 0; pass < 8; pass++) {
      for (let i = 0; i < 2; i++) {
        const s = i ? b : -b
        let old = gear[i]
        gear[i] = clamp(old - I * wheel[i], -gearMax, gearMax)
        wheel[i] += (gear[i] - old) / I
        old = roll[i]
        roll[i] = clamp(old - wheelMass * (v + s * om), -rollMax, rollMax)
        v += (roll[i] - old) * iv
        om += (roll[i] - old) * s * iw
        // the rim's speed over the floor, and the push at the floor that ends it
        const u = wheel[i] * r - (v + s * om)
        old = tyre[i]
        wanted[i] = old + u / ((r * r) / I + iv + s * s * iw)
        if (!this.slipping[i] && Math.abs(wanted[i]) > gripMax) this.slipping[i] = true
        const most = this.slipping[i] ? slideMax[i] : gripMax
        tyre[i] = clamp(wanted[i], -most, most)
        const d = tyre[i] - old
        wheel[i] -= (d * r) / I
        v += d * iv
        om += d * s * iw
      }
      let nx = skid[0] - p.mass * v
      let ny = skid[1] - (om * a) / (a * a * iw)
      const n = Math.hypot(nx, ny)
      if (n > skidMax) { nx *= skidMax / n; ny *= skidMax / n }
      v += (nx - skid[0]) * iv
      om += (ny - skid[1]) * a * iw
      skid[0] = nx; skid[1] = ny
      if (this.wall * v > 0) { v = 0; pressing = true }
    }
    // A spinning wheel grips again once the tyre's sliding push is enough to hold it.
    for (let i = 0; i < 2; i++) {
      if (this.slipping[i] && Math.abs(wanted[i]) <= slideMax[i]) this.slipping[i] = false
      this.slide[i] = this.slipping[i] ? wheel[i] * r - (v + (i ? b : -b) * om) : 0
    }

    // Move, then push the body out of anything it hit.
    const [s0, c0] = sincos(this.heading)
    const heading = wrapAngle(this.heading + om * dt)
    const [s1, c1] = sincos(this.heading + (om * dt) / 2)
    let x = this.x + v * c1 * dt
    let y = this.y + v * s1 * dt
    const [s2, c2] = sincos(heading)
    const out = this.collide(x, y, heading)
    // running into something (not pressing on against it) thumps
    if (out.hit && !this.blocked && Math.abs(v0) > 0.05) this.hits.add('thump', Math.abs(v0))
    this.blocked = out.hit || pressing
    if (out.hit) {
      const nx = out.x - x, ny = out.y - y
      x = out.x
      y = out.y
      // What really happened: the body moved only so far, and a wheel still
      // gripping the floor turned only as far as it did (a spinning one spins on).
      // Stopped, never thrown back: out of something it was found deep in
      // (a prop pinned against a wall) it is set back, but does not drive away.
      const dx = x - this.x, dy = y - this.y
      v = (dx * c0 + dy * s0) / dt
      v = v0 >= 0 ? Math.max(0, Math.min(v, v0)) : Math.min(0, Math.max(v, v0))
      const half = (om * p.track) / 2
      if (!this.slipping[0]) wheel[0] = (v - half) / r
      if (!this.slipping[1]) wheel[1] = (v + half) / r
      // Met more or less head on (within 45 degrees), ahead or behind, it
      // presses against it; at a glance it slides along it, as pushed out.
      const n = Math.hypot(nx, ny)
      const ahead = n > 1e-12 ? (nx * c2 + ny * s2) / n : 0
      this.wall = ahead < -Math.SQRT1_2 ? 1 : ahead > Math.SQRT1_2 ? -1 : 0
    } else if (!pressing) this.wall = 0
    this.x = x; this.y = y; this.heading = heading
    this.v = v; this.omega = om

    // Down a slope (a ramp's), a step at a time: it rolls on down. Off an
    // edge, once its centre of mass is over the drop, it tips over and
    // falls (tumble.js). Onto a step it can climb, it climbs.
    const ground = this.env.supportAt(x + p.bodyCenter * c2, y + p.bodyCenter * s2, this.z, p.step)
    if (ground < this.z && ground >= this.z - p.step) this.setLevel(ground)
    else if (ground < this.z) {
      const a = p.skidAhead * p.skidLoad
      if (this.env.supportAt(x + a * c2, y + a * s2, this.z, p.step) < this.z - p.step) {
        // nose up as the floor it leaves rises toward the edge (a ramp's top)
        const d = v >= 0 ? 0.05 : -0.05
        const from = this.env.supportAt(x - d * c2, y - d * s2, this.z + 0.04)
        const slope = atan2(this.z - from, Math.abs(d)) * Math.sign(d)
        this.tumble = new Tumble(this.env, { x, y, z: this.z, heading, v, slope, comAhead: a, mass: p.mass, gravity: p.gravity, grip: p.tyreGrip })
        this.omega = 0
      }
    } else if (ground > this.z) this.setLevel(ground)
    this.wheelAngle[0] += this.wheel[0] * dt
    this.wheelAngle[1] += this.wheel[1] * dt

    // Body-frame acceleration (forward, left), lightly filtered; a collision
    // shows as the sudden stop it is.
    const ax = (v - v0) / dt
    const ay = v * om
    const f = dt / 0.01
    this.accelBody[0] += (ax - this.accelBody[0]) * f
    this.accelBody[1] += (ay - this.accelBody[1]) * f
  }

  // A step off an edge: the body falls and lands (tumble.js), the motors
  // still turning the wheels (against their gears' friction) and the tyres
  // driving where they touch the floor, and it drives on once it is down on
  // its wheels and skid. On its back its tyres, standing proud of its top,
  // may still touch the floor and scoot it along; caught on its nose or a
  // ledge with its tyres clear, it stays there until the room changes.
  fall(dt) {
    const p = this.p, t = this.tumble
    for (let i = 0; i < 2; i++) {
      const stop = (this.drive.gearFriction * dt) / p.wheelInertia
      this.wheel[i] = Math.abs(this.wheel[i]) <= stop ? 0 : this.wheel[i] - Math.sign(this.wheel[i]) * stop
    }
    // the two wheels as one, in the plane it falls in
    const wheels = { speed: (this.wheel[0] + this.wheel[1]) / 2, inertia: 2 * p.wheelInertia }
    const before = [...t.vel]
    const rests = t.step(dt, wheels)
    const dw = wheels.speed - (this.wheel[0] + this.wheel[1]) / 2
    for (let i = 0; i < 2; i++) {
      this.wheel[i] += dw
      this.wheelAngle[i] += this.wheel[i] * dt
    }
    const o = t.origin
    this.x = t.ox + o.ahead * t.c
    this.y = t.oy + o.ahead * t.s
    this.z = o.up
    this.v = t.vel[0]
    this.slipping = [false, false]
    // what the accelerometer feels, turned with the body: nothing in free
    // fall, the landing's jolt, and gravity the other way up on its back
    const fa = (t.vel[0] - before[0]) / dt, fu = (t.vel[1] - before[1]) / dt + p.gravity
    const [sa, ca] = sincos(t.angle)
    this.accelBody[0] = fa * ca + fu * sa
    this.accelBody[1] = 0
    this.fallAccel = -fa * sa + fu * ca
    if (t.landed > 0.3) {
      this.hits.add('thump', t.landed)
      t.landed = 0
    }
    if (rests) {
      this.tumble = null
      this.fallAccel = undefined
      const [s0, c0] = sincos(this.heading)
      this.setLevel(this.env.supportAt(this.x + p.bodyCenter * c0, this.y + p.bodyCenter * s0, this.z + p.step, p.step))
      // clear of what it fell from
      const [s, c] = sincos(this.heading)
      for (let d = 0; d <= 2 * p.bodyRadius; d += 0.005) {
        for (const dir of [1, -1]) {
          const lx = this.x + dir * d * c, ly = this.y + dir * d * s
          if (!this.collide(lx, ly, this.heading).hit) {
            this.x = lx; this.y = ly
            return
          }
        }
      }
    }
  }

  // A body-frame point (forward, left) in the world.
  toWorld(fwd, left) {
    const [s, c] = sincos(this.heading)
    return [this.x + fwd * c - left * s, this.y + fwd * s + left * c]
  }

  // --- what botcore reads and writes --------------------------------------

  // A program ended: the board resets its pins, so the motors and speaker stop.
  programEnded() {
    this.enabled = false
    this.tone = 0
  }

  setPower(n, pct) { this.power[n] = clamp(pct, -100, 100) }
  enable(on) { this.enabled = !!on }

  // Line sensor n's 12-bit reading (0 brightest) with its emitter on at
  // `gain` (1 at full power): reflected light pulls it down from dark. Over
  // the edge of a stage nothing comes back, as over black.
  lineRead(n, gain = 1) {
    const p = this.p
    const [wx, wy] = this.toWorld(...p.lineSensors[n])
    const under = this.env.surfaceAt(wx, wy, this.z, p.step)
    const over = under.top < this.z - p.step
    // on the floor, its mats and tape; up on a prop, the prop's color
    const r = over ? 0 : under.o?.refl !== undefined ? under.o.refl : this.env.floor.reflectance(wx, wy, p.lineSpot)
    const lit = Math.max(p.lineSaturated, p.lineDark - p.lineSpan * r * gain)
    return Math.round(clamp(lit + p.lineNoise * this.rng.normal(), 0, 4095))
  }

  // A line sensor's reading with its emitter off: only ambient light.
  lineDark() {
    return Math.round(clamp(this.p.lineDark + this.p.lineNoise * this.rng.normal(), 0, 4095))
  }

  // Distance (m) from proximity sensor n to the nearest obstacle in its
  // beam, as its light finds it: a dark surface sends back less, so it
  // seems farther; a pale one, nearer (an obstacle's `refl` against the
  // rooms' own, PROX_REFLECTANCE).
  proxDistance(n) {
    const p = this.p
    const [fwd, left] = p.proxSensors[n]
    const [ox, oy] = this.toWorld(fwd, left)
    const h = this.z + p.proxHeight
    const boxes = this.env.obstaclesIn(h - 0.005, h + 0.005)
    let best = Infinity
    const hit = {}
    for (let i = 0; i < p.proxRays; i++) {
      const a = this.heading + p.proxHalfAngle * ((2 * i) / (p.proxRays - 1) - 1)
      const [s, c] = sincos(a)
      let d = Environment.rayCast(ox, oy, c, s, boxes, 1.0, hit)
      if (hit.o?.refl !== undefined) d *= Math.sqrt(PROX_REFLECTANCE / Math.max(0.02, hit.o.refl))
      if (d < best) best = d
    }
    return best
  }

  // Range (cm) at which a sensor detects, for an emitter power and a
  // sensitivity (0..100, the carrier's nearness to the receivers' frequency).
  static proxRangeCm(params, power, sens) {
    const [m, b] = params.proxTable[power - 1]
    return m * sens + b
  }

  proxDetect(n, power, sens) {
    if (power < 1 || sens < 2) return false
    const d = this.proxDistance(n) * 100 * (1 + 0.03 * this.rng.normal())
    return d <= CodeBot.proxRangeCm(this.p, power, sens)
  }

  encRead(n) {
    const p = this.p
    const phase = (this.wheelAngle[n] * p.encoderSlots) / (2 * Math.PI)
    const inSlot = phase - Math.floor(phase) < 0.5
    const noise = Math.abs(this.rng.normal()) * p.encoderNoise
    return Math.round(inSlot ? 4095 - noise : noise) & 4095
  }

  // What the KXTJ3 measures, signed 16-bit at +-2 g: specific force in the
  // chip's frame (taken as x right, y forward, z up; to be checked on a CB3),
  // so flat and still it measures (0, 0, +1 g).
  accelRead() {
    const p = this.p
    const g = p.accelPerG / p.gravity
    const [fwd, left] = this.accelBody
    const n = () => p.accelNoise * this.rng.normal()
    const up = this.fallAccel ?? p.gravity
    // the chip's range: +-2 g, a landing's jolt clipped there
    const read = (a) => clamp(Math.round(a * g + n()), -32768, 32767)
    return [read(-left), read(fwd), read(up)]
  }

  press(n, down) {
    if (down && !this.buttons[n]) this.pressedLatch[n] = true
    this.buttons[n] = down
  }

  wasPressed(n) {
    const w = this.pressedLatch[n]
    this.pressedLatch[n] = false
    return w
  }

  // Its parts, at (x, y) turned to heading, pushed out of what it bumps into:
  // { x, y, hit }.
  collide(x, y, heading) {
    return Environment.pushOutParts(x, y, heading, this.z, cb3Plan(), this.boxes, { step: this.p.step, centre: [this.p.bodyCenter, 0] })
  }

  // Its parts as solids where it is now (world/movers.js pushes props with them).
  solids() {
    if (this.tumble) return cb3Solids(this.x, this.y, this.z, this.heading, ...sincos(this.tumble.angle))
    // on a slope its floor is read ahead of the axle (bodyCenter): the axle's is that far back down it
    const [rise, run] = this.rise()
    if (!rise) return cb3Solids(this.x, this.y, this.z, this.heading)
    const l = Math.sqrt(rise * rise + run * run)
    return cb3Solids(this.x, this.y, this.z - (this.p.bodyCenter * rise) / run, this.heading, rise / l, run / l)
  }

  // Nose up (radians) on a ramp: the slope under it along its heading; 0 on level floor.
  slope() {
    const [rise, run] = this.rise()
    return rise ? Math.atan2(rise, run) : 0
  }

  // The same as [rise, run] (m): how much the floor under it rises along its heading.
  rise() {
    if (!this.env.propObstacles?.some((o) => o.ramp)) return [0, 1]
    const [s, c] = sincos(this.heading), d = 0.05
    const at = (k) => this.env.supportAt(this.x + k * d * c, this.y + k * d * s, this.z + 0.04)
    return [at(1) - at(-1), 2 * d]
  }

  snapshot() {
    return {
      id: this.id, kind: this.kind,
      x: this.x, y: this.y, z: this.z, heading: this.heading, pitch: this.tumble ? this.tumble.angle : this.slope(),
      falling: !!this.tumble,
      wheelAngle: [this.wheelAngle[0], this.wheelAngle[1]],
      leds: { ...this.leds }, tone: this.tone, enabled: this.enabled, blocked: this.blocked,
      buttons: [...this.buttons],
      whine: humVoices(this.wheel, this.p),
      hits: this.hits.snapshot(),
    }
  }
}
