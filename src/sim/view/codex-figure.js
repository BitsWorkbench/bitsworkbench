// CodeX as drawn: its model held over the floor, turned as the student turns
// it, with its screen, LEDs and NeoPixels lit from the snapshot and its keys
// pressed down while held.
//
// The model (codex.glb, built from sim/assets/CodeX.glb) is in millimetres,
// face up (+y), the top of the board toward -z, its right toward +x: the
// board's own frame (world/codex.js), so its orientation, a quaternion from
// the snapshot, turns it as it is. The world starts it upright, face to the
// student (world/codex.js UPRIGHT), and the accelerometer reads what that
// pose reads. The figure's root is the board's centre, 10 cm above the floor.
//
// Its own axes, as the silkscreen names them, can be drawn on it (showAxes),
// from the centre of its accelerometer chip, turning with it: X to its
// right, Y down the board, Z out of its face. The rotation overlay
// (sim-panel.js, view.js setAngles) turns it about them.
import * as THREE from 'three'
import { Light, glowSprite, neoPixel, wear } from './led.js'
import { Keys } from './keys.js'
import { Parts, loadParts } from './parts.js'
import { AXIS_COLORS, textSprite } from './axes.js'

export const CODEX_HEIGHT = 0.10    // m, the board's centre above the floor

// Keys as the program numbers them (BTN_U .. BTN_B = 0 .. 5), and the
// keyboard's keys for them while the view has focus.
const KEYS_BY_NAME = ['BTN_U', 'BTN_R', 'BTN_D', 'BTN_L', 'BTN_A', 'BTN_B']
export const CODEX_KEYS = {
  ArrowUp: 0, ArrowRight: 1, ArrowDown: 2, ArrowLeft: 3,
  a: 4, A: 4, z: 4, Z: 4, b: 5, B: 5, x: 5, X: 5,
}
const KEY_TRAVEL = 0.5              // mm a key goes down when pressed
const KEY_REACH = 4.5               // mm, the radius a click finds a key within

// The display: 240 x 240 pixels on a 1.54 inch panel, 27.72 mm square: the
// model's active area (LCD_Active; sim/tools/build-models.mjs names it).
const PIXELS = 240
const ACTIVE_MM = 27.72

// The six red LEDs: 0 to 3 in a row under the screen (the model's LED_0 to
// LED_3), and B and A (4 and 5) just above their keys. The model draws B and
// A only as part of its unnamed parts (the same package as LED_0, turned a
// quarter turn): each is drawn as a copy of LED_0, turned so and laid over
// that part, centred at [x, z] in model millimetres.
const LED_AB = { 4: [36.04, -7.55], 5: [26.01, -7.55] }
const LED_AB_OVER = 1.04            // the copy a little larger than the part, over it
const LED_RED = new THREE.Color(1, 0.07, 0.03)

// The board's own axes as drawn on it: the silkscreen's X, Y and Z, each an
// arrow this long (m) from the accelerometer's centre (the model's
// Accelerometer part), in its colour (axes.js AXIS_COLORS, the rotation
// overlay's), and the model's direction for each (X right, Y down the board,
// Z out of the face).
const AXIS_LEN = 0.055
export const DEVICE_AXES = { X: [1, 0, 0], Y: [0, 0, 1], Z: [0, 1, 0] }

export class CodeXFigure {
  constructor() {
    this.root = new THREE.Group()
    this.root.position.y = CODEX_HEIGHT
    this.turn = new THREE.Group()           // turned by the board's orientation
    this.root.add(this.turn)
    this.body = new THREE.Group()
    this.body.scale.setScalar(0.001)
    this.turn.add(this.body)
    this.orient = [1, 0, 0, 0]              // [w, x, y, z], from the snapshot
    this.keys = new Keys()                  // by number, a click presses them
    this.leds = []                          // by number: each a Light (led.js)
    this.pixels = []                        // NeoPixels 0 to 3: each a Light
  }

  /** Every light on the board (led.js), for its look. */
  get lights() {
    return [...this.leds, ...this.pixels].filter(Boolean)
  }

  async load(loader, base) {
    const [gltf, parts] = await Promise.all([loader.loadAsync(`${base}models/codex.glb`), loadParts(`${base}models/codex.parts.json`)])
    const model = gltf.scene
    this.parts = new Parts(model, parts)
    this.body.add(model)
    this.root.updateMatrixWorld(true)
    const node = (name) => model.getObjectByName(name)

    model.traverse((o) => {
      if (!o.isMesh) return
      // The screen's glass: see-through without a second render pass.
      for (const m of [o.material].flat()) {
        if (m.transmission > 0) {
          o.material = new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.12, roughness: 0.05, depthWrite: false })
        }
      }
    })

    // The keys: their normals face inward, so they shade flat (normals from
    // the surface as drawn); a click presses them (keys.js).
    KEYS_BY_NAME.forEach((name, n) => {
      const mesh = node(name)
      mesh.material = mesh.material.clone()
      mesh.material.flatShading = true
      this.keys.add(n, [mesh], { reach: KEY_REACH, travel: KEY_TRAVEL })
    })
    // Reset, on the back by the power switch: pressed where it can be seen,
    // never through the board (the model hides it).
    this.keys.model = model
    this.keys.add('reset', [node('ResetButton')], { reach: KEY_REACH, travel: -KEY_TRAVEL })

    // LEDs 0 to 3, and B and A copied from LED_0.
    const led0 = node('LED_0')
    for (let n = 0; n < 6; n++) {
      let mesh = node(`LED_${n}`)
      if (!mesh) {
        mesh = led0.clone()
        const [x, z] = LED_AB[n]
        mesh.rotation.y += Math.PI / 2
        mesh.scale.multiplyScalar(LED_AB_OVER)
        // the copy's mesh is centred elsewhere: move its centre (turned and
        // scaled with it) to the part's, keeping LED_0's height
        const c = centre(mesh)
        mesh.position.add(new THREE.Vector3(x - c.x, centre(led0).y - c.y, z - c.z))
        model.add(mesh)
      }
      this.leds[n] = this._light(mesh, 7)
    }
    // the NeoPixels lit in the cup in each one's top (led.js)
    for (let n = 0; n < 4; n++) {
      const part = node(`Neo_${n}`)
      this.pixels[n] = neoPixel(part.parent, part)
    }
    wear(this.leds, 'codex')
    wear(this.pixels, 'codex-neopixels')

    // The screen: a texture of the program's pixels over the active area,
    // drawn as the backlight lights it.
    const area = new THREE.Box3().setFromObject(node('LCD_Active'))
    const local = area.clone().applyMatrix4(new THREE.Matrix4().copy(model.matrixWorld).invert())
    this.screenData = new Uint8Array(PIXELS * PIXELS * 4)
    this.screenTex = new THREE.DataTexture(this.screenData, PIXELS, PIXELS)
    this.screenTex.colorSpace = THREE.SRGBColorSpace
    this.screenTex.magFilter = THREE.NearestFilter
    this.screenTex.minFilter = THREE.LinearMipmapLinearFilter
    this.screenTex.generateMipmaps = true
    this.screenTex.needsUpdate = true
    this.screen = new THREE.Mesh(
      new THREE.PlaneGeometry(ACTIVE_MM, ACTIVE_MM),
      new THREE.MeshBasicMaterial({ map: this.screenTex, toneMapped: false }),
    )
    this.screen.rotation.x = -Math.PI / 2   // facing up (+y), its top toward -z
    const mid = local.getCenter(new THREE.Vector3())
    this.screen.position.set(mid.x, local.max.y + 0.02, mid.z)
    this.screen.visible = false
    model.add(this.screen)

    // Centre the board on the root.
    this.body.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(this.body)
    const c = box.getCenter(new THREE.Vector3()).sub(this.root.getWorldPosition(new THREE.Vector3()))
    this.body.position.sub(c)
    this._axes()
  }

  // The board's own axes, drawn on it from the accelerometer's centre: an
  // arrow and a label for each, turning with it, over everything so the
  // board never hides them. Hidden until showAxes.
  _axes() {
    this.axes = new THREE.Group()
    this.axes.visible = false
    this.axes.position.copy(this.chipCentre())
    for (const [name, dir] of Object.entries(DEVICE_AXES)) {
      const color = new THREE.Color(AXIS_COLORS[name])
      const arrow = new THREE.ArrowHelper(new THREE.Vector3(...dir), new THREE.Vector3(), AXIS_LEN, color, 0.009, 0.005)
      arrow.traverse((o) => { if (o.material) Object.assign(o.material, { depthTest: false, transparent: true, toneMapped: false }) })
      arrow.renderOrder = 10
      this.axes.add(arrow)
      const label = textSprite(name, AXIS_COLORS[name], 0.009)
      label.position.set(...dir).multiplyScalar(AXIS_LEN + 0.008)
      this.axes.add(label)
    }
    this.axes.traverse((o) => { o.renderOrder = 10 })
    this.turn.add(this.axes)
  }

  /** The accelerometer chip's centre, in the turned board's frame (its box in the parts list, parts.js). */
  chipCentre() {
    const chip = this.parts.boxes.find((b) => b.name === 'Accelerometer')
    if (!chip) return new THREE.Vector3()
    this.root.updateMatrixWorld(true)
    return this.turn.worldToLocal(this.parts.model.localToWorld(chip.box.getCenter(new THREE.Vector3())))
  }

  /** The board's own axes drawn on it, or not. */
  showAxes(on) {
    if (this.axes) this.axes.visible = on
  }

  // A light on the board: the part itself lit in the program's colour (its
  // own material, the look in led.js), and a glow over it (`glow` mm
  // across) that shows at a distance.
  _light(mesh, glow) {
    const mat = mesh.material.clone()
    mesh.material = mat
    const halo = glowSprite(glow)
    halo.position.copy(centre(mesh)).add(new THREE.Vector3(0, 1.2, 0))
    mesh.parent.add(halo)
    return new Light(mat, halo)
  }

  // Where the camera starts: in front of the upright board's face, looking
  // north (into the room's Y axis), a little above, as a student holds a
  // CodeX to read it, near enough for the board and its axes (`size` across)
  // to fill the view and its screen to be read. It looks a little below the
  // board's centre, so the board sits high, clear of the overlays along the
  // view's foot.
  home() {
    return {
      target: new THREE.Vector3(0, CODEX_HEIGHT - 0.02, 0),
      from: new THREE.Vector3(0.04, 0.18, 1).normalize(),
      size: 0.2,
      minDistance: 0.05,
    }
  }

  // Key n's centre in the world.
  keyCentre(n) {
    return this.keys.keyCentre(n)
  }

  // The key a ray meets, or -1.
  keyAt(raycaster) {
    return this.keys.keyAt(raycaster)
  }

  // The part a ray meets, by the CAD's name, or null (parts.js).
  partAt(raycaster) {
    return this.parts?.at(raycaster) ?? null
  }

  // A new picture for the screen: RGB565 pixels, top row first.
  screenPixels(px) {
    const d = this.screenData
    for (let y = 0; y < PIXELS; y++) {
      // the texture's first row is the bottom of the picture
      let o = (PIXELS - 1 - y) * PIXELS * 4
      for (let x = 0; x < PIXELS; x++, o += 4) {
        const c = px[y * PIXELS + x]
        const r = (c >> 11) & 0x1f, g = (c >> 5) & 0x3f, b = c & 0x1f
        d[o] = (r << 3) | (r >> 2)
        d[o + 1] = (g << 2) | (g >> 4)
        d[o + 2] = (b << 3) | (b >> 2)
        d[o + 3] = 255
      }
    }
    this.screenTex.needsUpdate = true
  }

  // How bright the screen shows: 0 with the backlight off, else its level
  // as drawn (update), 0.05 to 1.
  backlight() {
    return this.screen.visible ? this.screen.material.color.r : 0
  }

  // The screen as drawn, top row first, before the backlight: an ImageData.
  screenImage() {
    const img = new ImageData(PIXELS, PIXELS)
    const row = PIXELS * 4
    for (let y = 0; y < PIXELS; y++) img.data.set(this.screenData.subarray((PIXELS - 1 - y) * row, (PIXELS - y) * row), y * row)
    return img
  }

  // The screen's colour at (x, y) as drawn, before the backlight: [r, g, b].
  screenRGB(x, y) {
    const o = ((PIXELS - 1 - y) * PIXELS + x) * 4
    return [this.screenData[o], this.screenData[o + 1], this.screenData[o + 2]]
  }

  update(s) {
    // the board as turned (see the top of this file)
    if (s.orient) {
      this.orient = s.orient
      const [w, x, y, z] = s.orient
      this.turn.quaternion.set(x, y, z, w)
    }
    // the backlight: off shows the panel itself
    this.screen.visible = s.brightness > 0
    this.screen.material.color.setScalar(Math.min(1, Math.max(0.05, s.brightness / 100)))
    s.leds?.forEach((on, n) => {
      const l = this.leds[n]
      if (!l) return
      l.show(LED_RED, on ? 1 : 0)
    })
    s.pixels?.forEach(([r, g, b], n) => this.pixels[n]?.rgb(r, g, b))
    if (s.buttons) this.keys.show((n) => (n === 'reset' ? s.reset : s.buttons[n]))
  }
}

// A mesh's centre, in its parent's frame.
function centre(mesh) {
  mesh.updateMatrix()
  mesh.geometry.computeBoundingBox()
  return mesh.geometry.boundingBox.getCenter(new THREE.Vector3()).applyMatrix4(mesh.matrix)
}
