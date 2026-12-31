// CodeBot as drawn: the CB3 body and wheels, its LEDs lit from the snapshot,
// and a soft shadow under it.
//
// The body model is in 10 cm units, front toward +z, left toward +x; the axle
// and the resting tilt are the world model's (CB3_BODY). The figure's root
// sits at the world pose: the axle's midpoint on the floor, facing +x.
import * as THREE from 'three'
import { CB3_BODY, CB3_PITCH } from '../world/codebot.js'
import { Led, reflect, wear } from './led.js'
import { Keys } from './keys.js'
import { SHADOW, SHADOW_Y, overFloor } from './over-floor.js'
import { Parts, loadParts } from './parts.js'

const U = 0.1                 // model units to metres
const AXLE_Z = CB3_BODY.axle[0] / 100    // model units
const AXLE_Y = CB3_BODY.axle[1] / 100
const WHEEL_R = CB3_BODY.tyreRadius / 1000
const TRACK = 0.111
const PITCH = CB3_PITCH       // rad, front down to the skid
// The main board's top face in model units (the model's board is 1.75 mm
// thick, centred 0.94 mm below the model's origin), and an LED's height, m.
const BOARD_TOP = -0.0007
const LED_H = 0.001

// LED positions in model units (x left, z forward), from the CB3 layout as
// CodeSpace's simulator has it: user LED 0 at the left, under its 0; the
// battery LED beside the power switch.
const USER = [18.9, 13.8, 8.7, 3.6, -3.6, -8.7, -13.8, -18.9].map((x) => [x / 100, 0.023])
const LS = [19.1, 9.7, 0, -9.7, -19.1].map((x) => [x / 100, 0.61])
const PROX = [[0.358, 0.596], [-0.358, 0.596]]
const PWR = [0.333, -0.386]
// The wheel encoders' slotted discs, in model units: they are part of the
// wheel's model (they turn with it), so the body's parts do not name them.
const disc = (x0, x1) => new THREE.Box3(new THREE.Vector3(x0, -0.2575, -0.4853), new THREE.Vector3(x1, 0.0033, -0.2245))
const DISCS = { ENCODER_L: disc(0.1117, 0.1639), ENCODER_R: disc(-0.1639, -0.1117) }
// The CB3's colours: red user LEDs, green line sensor and battery LEDs, and
// CodeSpace's amber for the proximity emitters.
const RED = 0xff1a10, GREEN = 0x22ff33, AMBER = 0xffb040

export class CodeBotFigure {
  constructor() {
    this.root = new THREE.Group()
    this.tilt = new THREE.Group()          // pitched about the axle
    this.root.add(this.tilt)
    this.tilt.position.y = WHEEL_R
    this.tilt.rotation.z = -PITCH
    this.leds = { user: [], ls: [], prox: [], pwr: [] }
    this.keys = new Keys()
  }

  /** Every light on the board (led.js), for its look. */
  get lights() {
    return Object.values(this.leds).flat()
  }

  // Button n's centre in the world; the button a ray meets, or -1 (view.js).
  keyCentre(n) { return this.keys.keyCentre(n) }
  keyAt(raycaster) { return this.keys.keyAt(raycaster) }
  // The part of the body a ray meets, by the CAD's name, or null (parts.js).
  // The LEDs are the figure's own, not the model's: one the ray passes within
  // 3 mm of is LED_<group>_<n> (LED_user_0 to 7, LED_ls_0 to 4, LED_prox_0 and 1,
  // LED_pwr_0), the nearest first. A wheel encoder's disc is ENCODER_L or ENCODER_R.
  partAt(raycaster) {
    let best = null
    let nearest = 0.003
    const at = new THREE.Vector3()
    for (const [group, leds] of Object.entries(this.leds)) {
      leds.forEach((led, n) => {
        const d = raycaster.ray.distanceToPoint(led.mesh.getWorldPosition(at))
        if (d < nearest) {
          nearest = d
          best = `LED_${group}_${n}`
        }
      })
    }
    return best ?? this._discAt(raycaster) ?? this.parts?.at(raycaster) ?? null
  }

  // The encoder disc a ray meets before the body, or null.
  _discAt(raycaster) {
    if (!this.parts || !this.wheels) return null
    const [hit] = raycaster.intersectObjects(this.wheels, true)
    if (!hit) return null
    const at = this.parts.model.worldToLocal(hit.point.clone())
    const name = Object.keys(DISCS).find((n) => DISCS[n].clone().expandByScalar(this.parts.slack).containsPoint(at))
    if (!name) return null
    const [body] = raycaster.intersectObject(this.parts.model, true)
    return !body || hit.distance <= body.distance ? name : null
  }

  // What partAt names, each with its box (parts.js pickables): an LED's is
  // the cube about its centre that its 3 mm reach holds from any side (3.4 mm
  // across), so a tap on its box on the page is a tap on the LED.
  pickables() {
    const leds = Object.entries(this.leds).flatMap(([group, list]) => list.map((led, n) => ({
      name: `LED_${group}_${n}`,
      box: new THREE.Box3().setFromCenterAndSize(led.mesh.getWorldPosition(new THREE.Vector3()), new THREE.Vector3(0.0034, 0.0034, 0.0034)),
      space: null,
    })))
    if (!this.parts) return leds
    const discs = Object.entries(DISCS).map(([name, box]) => ({ name, box, space: this.parts.model }))
    return [...leds, ...discs, ...this.parts.pickables()]
  }

  // env: studio light for the metal to reflect (view.js)
  async load(loader, base, env) {
    const [body, wheel, parts] = await Promise.all([
      loader.loadAsync(`${base}models/codebot-body.glb`),
      loader.loadAsync(`${base}models/codebot-wheel.glb`),
      loadParts(`${base}models/codebot-body.parts.json`),
    ])
    const b = body.scene
    this.parts = new Parts(b, parts)
    b.scale.setScalar(U)
    // Model forward (+z) to the figure's forward (+x); axle to the origin.
    b.rotation.y = Math.PI / 2
    b.position.set(-AXLE_Z * U, -AXLE_Y * U, 0)
    this.tilt.add(b)

    this.wheels = [1, -1].map((side) => {
      const w = wheel.scene.clone()
      w.scale.setScalar(U)
      const holder = new THREE.Group()
      holder.position.set(0, WHEEL_R, (-side * TRACK) / 2)
      // The wheel model's axis is its x; turn it to the figure's z (across).
      w.rotation.y = Math.PI / 2 * side
      holder.add(w)
      this.root.add(holder)
      return holder
    })

    reflect(b, env)
    reflect(wheel.scene, env)          // its clones share its materials
    // BTN-0 and BTN-1: a click presses them (keys.js), 0.5 mm down; never
    // through the robot, from below
    this.keys.model = b
    for (const n of [0, 1]) {
      this.keys.add(n, [b.getObjectByName(`BTN_${n}`), b.getObjectByName(`BTN_${n}_cap`)], { reach: 0.045, travel: 0.005 })
    }
    // A 0603 LED, 2 mm across by 1.4 mm, standing 1 mm on the board: its
    // base on the board's top face. Its glow is small and faint: the user
    // LEDs are 5.1 mm apart, and each stays its own light over the digits
    // printed beside it.
    const led = (group, x, z, color) => {
      // model (x left, z forward) to the body's frame after its rotation
      const at = new THREE.Vector3(z * U - AXLE_Z * U, (-AXLE_Y + BOARD_TOP) * U + LED_H / 2, -x * U)
      this.leds[group].push(new Led(this.tilt, at, [0.0014, LED_H, 0.002], color, 0.007, 1, { strength: 0.5 }))
    }
    USER.forEach(([x, z]) => led('user', x, z, RED))
    LS.forEach(([x, z]) => led('ls', x, z, GREEN))
    PROX.forEach(([x, z]) => led('prox', x, z, AMBER))
    led('pwr', PWR[0], PWR[1], GREEN)
    wear(this.lights, 'codebot')

    // A soft shadow, cheaper than a shadow map.
    const c = document.createElement('canvas')
    c.width = c.height = 64
    const g = c.getContext('2d')
    const grad = g.createRadialGradient(32, 32, 4, 32, 32, 32)
    grad.addColorStop(0, 'rgba(0,0,0,0.45)')
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = grad
    g.fillRect(0, 0, 64, 64)
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.22, 0.16),
      overFloor(new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }), SHADOW),
    )
    shadow.rotation.x = -Math.PI / 2
    shadow.position.set(0.045, SHADOW_Y, 0)
    shadow.userData.realism = 'shadows'   // drawn at the levels that have them (realism.js)
    this.root.add(shadow)
    this.shadow = shadow
  }

  update(s) {
    // falling off an edge, its soft shadow (which turns with it) is left out
    // (shrunk away: realism.js decides whether it is shown at all)
    this.shadow.scale.setScalar(s.falling ? 0 : 1)
    this.root.position.set(s.x, s.z ?? 0, -s.y)
    // its heading, then nose up on a ramp
    this.root.rotation.set(0, s.heading, s.pitch ?? 0, 'YZX')
    if (this.wheels && s.wheelAngle) {
      this.wheels[0].rotation.z = -s.wheelAngle[0]
      this.wheels[1].rotation.z = -s.wheelAngle[1]
    }
    const bits = (leds, v) => leds.forEach((l, i) => l.set((v >> i) & 1))
    bits(this.leds.user, s.leds.user)
    bits(this.leds.ls, s.leds.ls)
    bits(this.leds.prox, s.leds.prox)
    bits(this.leds.pwr, s.leds.pwr ? 1 : 0)
    if (s.buttons) this.keys.show((n) => s.buttons[n])
  }
}
