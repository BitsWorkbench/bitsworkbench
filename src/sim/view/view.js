// The simulator's picture: a Three.js scene of the room and the devices in
// it, drawn from the snapshots the world sends. It owns no state the program
// can see; the world decides where everything is.
//
// Coordinates: the world's (x east, y north, z up) is Three's (x, z up -> y,
// north -> -z); a heading h is a rotation of h about Three's +y.
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { CodeBotFigure } from './codebot-figure.js'
import { CodeAIRFigure } from './codeair-figure.js'
import { CodeXFigure, DEVICE_AXES } from './codex-figure.js'
import { UPRIGHT } from '../world/codex.js'
import { worldAxes } from './axes.js'
import { t } from '../../i18n/index.js'
import { withinReach } from './parts.js'
import { PropMeshes } from './prop-meshes.js'
import { paintRoom } from './over-floor.js'
import { PropHandles } from './prop-handles.js'
import { CameraRig } from './camera-rig.js'
import { Handles } from './handles.js'
import { PRESETS, AutoRealism, guessLevel, gpuName } from './realism.js'
import { settings } from '../settings.js'
import * as tuner from './led-tuner.js'
import { simAssetUrl } from '../asset-url.js'

const FIGURES = { codebot: CodeBotFigure, codeair: CodeAIRFigure, codex: CodeXFigure }
// Is an object drawn: it and every parent visible (a key's press target and the axes are not the board's surface).
const drawn = (o) => { for (let n = o; n; n = n.parent) if (!n.visible) return false; return true }
// How many of the small parts within a tap's reach are tried, nearest first, for one the board shows there (partsAt).
const MAX_REACH_RAYS = 3
const SKY = 0xdfe8ef
// The showroom's sky: a panorama in sim-assets/ (equirectangular, its
// source in sim/assets/showroom/, sim/tools/showroom-sky.mjs), or null for
// the plain sky drawn here. A Chinese garden, after CodeSpace's Sumo Garden,
// out of focus so CodeX stands out from it (blurred as it is built).
const SHOWROOM_SKY = 'env/showroom/sky.jpg'
// Half the showroom's mat (m): the grid under the board, the garden round it.
const MAT = 0.15
// The room's axes in the view's upper right corner: this many CSS pixels
// square, this far in from the corner.
const COMPASS_PX = 130
const COMPASS_INSET = 6
const ROBOT_CLOSEST = 0.12      // m, the nearest the camera comes to a robot
const ORBIT = Math.PI / 4       // turned this far, the student has looked around
const GLIDE_MS = 1500           // a drag's turn still counts this long after it ends

export class SimView {
  // `buttons`, for a board whose buttons the view presses (every board):
  // { keys, onButton, fullScreen }, keys from KeyboardEvent.key to a button's
  // number, onButton(n, down). Its buttons are then pressed by a click on the
  // model (the figure's keyAt, keys.js) and by those keys, which the camera
  // then no longer takes; with fullScreen, F shows the board's screen alone
  // (lcdView) and F or Esc goes back. With
  // `onOrient(q)` too (a quaternion [w, x, y, z], world/codex.js orient), the
  // board turns: to angles about its own X, Y and Z axes (setAngles, the
  // panel's rotation overlay), and by Shift and the arrow keys (X and Y) and
  // Shift with Page Up and Page Down (Z), 15 degrees a press; Home stands it
  // upright again. A turn not asked for by setAngles tells the page with a
  // `boardorient` event from the view's host (detail: its angles).
  // `onPick(names)`: a click on a board names the part it lands on, then
  // the small part within a fingertip of it, if any (partsAt).
  // `onOrbit()`: the student has turned the camera 45 degrees, by drag or
  // key, in all since the last time (a mission's `orbit` event).
  // `hand`, for a board a hand can take (CodeAIR): { hold(pose), release(),
  // card(c) }, which the handles (handles.js) call as the student drags.
  // `propHand`, for a room a student places props in: { select(id),
  // edit(id, patch, done), remove(id) }, which the props' handles
  // (prop-handles.js) call while placing is on (placeProps).
  constructor(host, { assetsBase, buttons = null, onPick = null, onOrbit = null, hand = null, propHand = null }) {
    this.host = host
    this.onOrbit = onOrbit
    this.assetsBase = assetsBase
    this.buttons = buttons
    this.onPick = onPick
    this.down = new Set()
    this.loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    this.figures = new Map()
    this.frames = [null, null]      // the two latest snapshots, with arrival times
    this._snaps = []                // the recent snapshots, for the playout clock (_current)
    this._play = null               // the playout clock: the simulated time drawn (µs)

    // Realism (realism.js): chosen in the settings panel, or Auto, which
    // starts from the graphics chip (where it settled last time, after the
    // first) and moves a level at a time from the frame rate it measures. A
    // school Chromebook's GPU gets fewer pixels and effects rather than fewer
    // frames.
    if (settings.realism === 'auto' && !settings.autoLevel) settings.setAutoLevel(guessLevel(gpuName()))
    this.auto = new AutoRealism(settings.autoLevel ?? 'medium')
    this.level = settings.realism === 'auto' ? this.auto.level : settings.realism
    this.fps = null                 // frames a second, the last second drawn; null at rest
    this._gov = { last: 0, sum: 0, n: 0, drawn: 0 }
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: PRESETS[this.level].antialias, powerPreference: 'low-power' }))
    this._realism()
    this._onSettings = (e) => {
      if (e.detail !== 'realism') return
      if (settings.realism === 'auto') this.auto = new AutoRealism(this.level)
      this._realism()
    }
    settings.addEventListener('change', this._onSettings)
    r.outputColorSpace = THREE.SRGBColorSpace
    r.toneMapping = THREE.ACESFilmicToneMapping
    host.appendChild(r.domElement)
    r.domElement.className = 'sim-canvas'

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(SKY)
    const sky = new THREE.HemisphereLight(0xffffff, 0x6b5b4b, LIGHT)
    const sun = new THREE.DirectionalLight(0xffffff, LIGHT)
    sun.position.set(3, 8, 2)
    this.scene.add(sky, sun)
    this.lights = [sky, sun]

    this.camera = new THREE.PerspectiveCamera(50, 1, 0.01, 200)
    this.camera.position.set(0.6, 0.5, 0.6)
    this.controls = new OrbitControls(this.camera, r.domElement)
    this.controls.enableDamping = true
    this.controls.minDistance = ROBOT_CLOSEST
    this.controls.maxDistance = 30
    this.controls.addEventListener('change', () => this._touch())
    // The cameras (camera-rig.js); the keyboard moves them with the view
    // focused, unless a board's key takes the key first.
    const canvas = r.domElement
    this.rig = new CameraRig(this.camera, this.controls, canvas, () => this._touch())
    this.rig.setMode('rotate')
    canvas.tabIndex = 0
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight ArrowUp ArrowDown + -' + (buttons?.onOrient || hand ? ' Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown Shift+PageUp Shift+PageDown Home' : ''))
    const key = (e) => {
      // a prop picked, the arrow keys move it (prop-handles.js key)
      if (this.propHandles?.key(e)) return
      // with the handles shown, the arrow keys move the drone or the card (handles.js key)
      if (this.handles?.key(e)) return
      if (this.buttons && this._buttonKey(e)) return
      const before = this._offset()
      if (this.rig.key(e)) this._turned(turnBetween(before, this._offset()))
    }
    // A drag that turns the camera, a step at a time, and the glide after it
    // (the controls' damping carries on turning once the pointer is up, and
    // on a slow machine most of the turn comes then).
    let last = null
    let glide = 0                   // when the glide after a drag is over
    this.controls.addEventListener('start', () => { last = this._offset(); glide = Infinity })
    this.controls.addEventListener('end', () => { glide = performance.now() + GLIDE_MS })
    this.controls.addEventListener('change', () => {
      if (!last) return
      if (performance.now() > glide) { last = null; return }
      const now = this._offset()
      this._turned(turnBetween(last, now))
      last = now
    })
    this._turnedBy = 0
    canvas.addEventListener('keydown', key)
    canvas.addEventListener('keyup', key)
    canvas.addEventListener('blur', () => {
      this._releaseAll()
      this.rig.held.clear()
      this.keysInUse(false)
    })
    if (buttons) this._bindPointer(canvas)
    // registered after the keys' and the camera's, but on the host, so a press on a handle comes to it first
    this.handles = hand ? new Handles(this, hand) : null
    // the props in the room, and the handles that place them
    this.props = new PropMeshes(this.scene, this.loader, assetsBase, () => this._touch())
    this.propHandles = propHand ? new PropHandles(this, this.props, propHand) : null
    this._changedAt = 0           // when the picture last had reason to change
    // The LED tuner's key chord, anywhere in the app (led-tuner.js).
    this._onTunerKey = (e) => {
      if (!tuner.chord(e)) return
      e.preventDefault()
      tuner.toggle(this)
    }
    addEventListener('keydown', this._onTunerKey)

    this._resize = new ResizeObserver(() => this.resize())
    this._resize.observe(host)
    this.resize()
    this._loop = this._loop.bind(this)
    this._raf = requestAnimationFrame(this._loop)
  }

  // The way the camera looks at what it turns round, as a unit vector
  // (turnBetween measures a turn from one to another).
  _offset() {
    return this.camera.position.clone().sub(this.controls.target).normalize()
  }

  // Count turning from now (a new step asking for it starts from nothing).
  resetTurn() {
    this._turnedBy = 0
  }

  // The camera turned by `radians`: 45 degrees in all is an orbit.
  _turned(radians) {
    if (!(radians > 0)) return
    this._turnedBy += radians
    if (this._turnedBy < ORBIT) return
    this._turnedBy = 0
    this.onOrbit?.()
  }

  // What a screen reader names and describes (sim/describe.js).
  get focusEl() {
    return this.renderer.domElement
  }

  // Whether the student is at the board's keys (CodeX's A and B): from a
  // key of the board's pressed, or the keyboard handed to the board for a
  // run, until the board loses the focus. A journey's met step leaves the
  // focus with them then (journey/coach.js), as it does with someone typing.
  keysInUse(on) {
    this.renderer.domElement.toggleAttribute('data-keys-in-use', on)
  }

  async loadRoom(id) {
    const ask = (this._roomAsked = id)
    const room = id === 'showroom' ? this._showroom() : (await this.loader.loadAsync(simAssetUrl(this.assetsBase, `env/${id}/room.glb`))).scene
    if (ask !== this._roomAsked) return        // another room was chosen meanwhile
    this.room?.removeFromParent()
    // the last room's buffers and textures, off the GPU
    this.room?.traverse((o) => {
      if (!o.isMesh) return
      o.geometry.dispose()
      for (const m of [o.material].flat()) {
        for (const v of Object.values(m)) if (v?.isTexture) v.dispose()
        m.dispose()
      }
    })
    this.room = room
    // The rooms are modelled at 1 unit = 10 cm; the showroom is built in metres.
    if (id !== 'showroom') {
      room.scale.setScalar(0.1)
      paintRoom(room)
    }
    this.scene.background = id === 'showroom' ? room.userData.sky : new THREE.Color(SKY)
    this.scene.environment = id === 'showroom' ? this._studio() : null
    this.compass = room.userData.compass ? (this.compass ?? this._compass()) : null
    if (this.compassName) this.compassName.hidden = !this.compass
    this.scene.add(this.room)
    this._realism()
    this.roomId = id
    this._touch()
  }

  // The showroom, CodeX's room: a pale mat 30 cm square (MAT either way) with
  // a Cartesian grid on it, centred under the board (a line every centimetre
  // near it, every 10 cm across the mat, its origin's lines darker), the
  // room's axes in the view's corner (_compass), and a sky
  // (SHOWROOM_SKY), lit as a photographer's studio (_studio).
  _showroom() {
    const room = new THREE.Group()
    room.userData.sky = this._showroomSky()
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(2 * MAT, 2 * MAT), new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.86, 0.85, 0.8, THREE.SRGBColorSpace), roughness: 0.95 }))
    floor.rotation.x = -Math.PI / 2
    room.add(floor)
    const lines = (coords, rgb, lift) => {
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(coords, 3))
      const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: new THREE.Color().setRGB(...rgb, THREE.SRGBColorSpace), toneMapped: false }))
      l.position.y = lift
      room.add(l)
    }
    // lines along x and along z at `step` (m), out to `half` either way
    const grid = (step, half, skip = 0) => {
      const out = []
      const n = Math.round(half / step)
      for (let i = -n; i <= n; i++) {
        if (i === 0 || (skip && i % skip === 0)) continue
        const at = i * step
        out.push(at, 0, -half, at, 0, half, -half, 0, at, half, 0, at)
      }
      return out
    }
    lines(grid(0.01, MAT, 10), [0.72, 0.71, 0.66], 0.0004)
    lines(grid(0.1, MAT), [0.45, 0.45, 0.42], 0.0005)
    // the room's x and y axes across the mat, under the board
    lines([-MAT, 0, 0, MAT, 0, 0, 0, 0, -MAT, 0, 0, MAT], [0.2, 0.2, 0.2], 0.0006)
    room.userData.compass = true
    return room
  }

  // The room's own axes (axes.js worldAxes), drawn in the view's upper right
  // corner over the picture, turned as the camera sees the room: a scene of
  // their own, and a camera that looks at them from the main camera's side.
  _compass() {
    const scene = new THREE.Scene()
    scene.add(worldAxes(1, 0.42))
    // its name over it, in the page
    const name = document.createElement('div')
    name.className = 'sim-compass'
    name.textContent = t('sim.worldAxes')
    this.host.appendChild(name)
    this.compassName = name
    const camera = new THREE.OrthographicCamera(-1.8, 1.8, 1.8, -1.8, 0.1, 10)
    return { scene, camera }
  }

  // The picture: the scene, the room's axes in their corner, and what
  // CodeAIR's camera sees while that is shown.
  _render() {
    const r = this.renderer
    r.render(this.scene, this.camera)
    this._drawCompass()
    this._unhanded(() => this._drawCameraView())
  }

  // Draw what CodeAIR's camera sees: the card, not the handles over it.
  _unhanded(draw) {
    const parts = [this.handles?.gizmo.root, this.propHandles?.gizmo?.root, this.propHandles?.outline].filter(Boolean)
    const shown = parts.map((p) => p.visible)
    for (const p of parts) p.visible = false
    try {
      return draw()
    } finally {
      parts.forEach((p, i) => { p.visible = shown[i] })
    }
  }

  _drawCompass() {
    const r = this.renderer
    if (!this.compass) return
    const { scene, camera } = this.compass
    camera.position.copy(this.camera.position).sub(this.controls.target).setLength(4)
    camera.up.copy(this.camera.up)
    camera.lookAt(0, 0, 0)
    const w = this.host.clientWidth, h = this.host.clientHeight
    const px = Math.min(COMPASS_PX, w / 3, h / 3)
    r.autoClear = false
    r.clearDepth()
    r.setViewport(w - px - COMPASS_INSET, h - px - COMPASS_INSET, px, px)
    r.render(scene, camera)
    r.setViewport(0, 0, w, h)
    r.autoClear = true
  }

  // CodeAIR's camera view (codeair-camera.js) in the view's lower left
  // corner, while it is shown; framed and named in the page.
  _drawCameraView() {
    const eye = this.cameraViewOn ? this._eye() : null
    const box = eye ? eye.drawPip(this.renderer, this.scene, this.host.clientWidth, this.host.clientHeight) : null
    if (box && !this.pipEl) {
      this.pipEl = document.createElement('div')
      this.pipEl.className = 'sim-pip'
      this.pipEl.innerHTML = `<span class="sim-pip-name"></span>`
      this.pipEl.querySelector('.sim-pip-name').textContent = t('sim.cameraView')
      this.host.appendChild(this.pipEl)
    }
    if (!this.pipEl) return
    this.pipEl.hidden = !box
    if (box) Object.assign(this.pipEl.style, { left: `${box.x}px`, bottom: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` })
  }

  // The figure's camera (CodeAIR's), or null.
  _eye() {
    for (const f of this.figures.values()) if (f.eye) return f.eye
    return null
  }

  /**
   * A frame from CodeAIR's camera, for camera.take() (world/camera.js
   * CameraPort): `snapshot` the drone at the moment asked for, w x h, grey or
   * RGB565. The camera's bytes, or null with no camera to draw from.
   */
  capture({ snapshot, w, h, gray }) {
    const fig = this.figures.get(snapshot.id)
    if (!fig?.eye) return null
    fig.update(snapshot)
    const px = this._unhanded(() => fig.eye.capture(this.renderer, this.scene, w, h, gray))
    // the next frame puts the figure back where the picture has it
    this._touch()
    return px
  }

  /** Show or hide what CodeAIR's camera sees, in the view's corner. */
  showCameraView(on) {
    this.cameraViewOn = !!on
    if (!on && this.pipEl) this.pipEl.hidden = true
    this._touch()
  }

  // The showroom's sky: the panorama SHOWROOM_SKY names, else (or until it
  // loads, or if it cannot) a plain sky, blue overhead and pale at the
  // horizon, drawn here.
  _showroomSky() {
    const plain = this._plainSky()
    if (SHOWROOM_SKY) {
      new THREE.TextureLoader().load(simAssetUrl(this.assetsBase, SHOWROOM_SKY), (sky) => {
        sky.mapping = THREE.EquirectangularReflectionMapping
        sky.colorSpace = THREE.SRGBColorSpace
        if (this.scene.background === plain) this.scene.background = sky
        if (this.room?.userData.sky === plain) this.room.userData.sky = sky
        this._touch()
      }, undefined, () => {})
    }
    return plain
  }

  _plainSky() {
    const c = document.createElement('canvas')
    c.width = 4
    c.height = 256
    const g = c.getContext('2d')
    const grad = g.createLinearGradient(0, 0, 0, 256)
    grad.addColorStop(0, '#5b8fd6')
    grad.addColorStop(0.45, '#a9c8ec')
    grad.addColorStop(0.5, '#e8eef2')
    grad.addColorStop(0.53, '#9fae8f')
    grad.addColorStop(1, '#55664a')
    g.fillStyle = grad
    g.fillRect(0, 0, 4, 256)
    const sky = new THREE.CanvasTexture(c)
    sky.mapping = THREE.EquirectangularReflectionMapping
    sky.colorSpace = THREE.SRGBColorSpace
    return sky
  }

  // Studio light for metal and glass to reflect: the showroom's, and the
  // robots' metal in every room (led.js, reflect). Three's RoomEnvironment,
  // made once.
  _studio() {
    if (!this._studioTex) {
      const pmrem = new THREE.PMREMGenerator(this.renderer)
      this._studioTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
      pmrem.dispose()
    }
    return this._studioTex
  }

  // The props in the room, as the world placed them (world/props.js).
  setProps(list) {
    this.props.set(list ?? [])
    this.propHandles?.update()
  }

  /** Placing props by hand on or off; `picked`, the prop picked (its id) or none. */
  placeProps(on, picked = null) {
    this.propHandles?.setEditing(!!on)
    this.propHandles?.pick(picked)
    this._touch()
  }

  /**
   * Step the camera back to see the floor round the robot (the props panel
   * opening): a camera nearer than this comes out to it, from higher up,
   * looking the way it did. Chase keeps following, from farther back.
   */
  overview(distance = 2.2) {
    const c = this.controls
    if (this.rig.mode === 'chase') {
      this.rig.chase.radius = Math.max(this.rig.chase.radius, distance * 0.7)
      this.rig.chase.height = Math.max(this.rig.chase.height, distance * 0.55)
    } else if (this.rig.mode === 'rotate') {
      const off = this.camera.position.clone().sub(c.target)
      if (off.length() >= distance) return
      const s = new THREE.Spherical().setFromVector3(off)
      s.radius = distance
      s.phi = Math.min(s.phi, 0.95)
      this.camera.position.copy(c.target).add(new THREE.Vector3().setFromSpherical(s))
      c.update()
    }
    this._touch()
  }

  /** Where the props' handles are on the page, for the tests (prop-handles.js points). */
  propHandlePoints() {
    return this.propHandles?.points() ?? null
  }

  async addDevice(snap) {
    const Figure = FIGURES[snap.kind]
    const fig = new Figure()
    await fig.load(this.loader, this.assetsBase, this._studio())
    this.scene.add(fig.root)
    this.figures.set(snap.id, fig)
    this._realism()
    this._touch()
    fig.update(snap)
    // The LED tuner, asked for in the page's address (led-tuner.js), opens once there are lights to tune.
    if (tuner.asked()) tuner.open(this)
    if (fig.home) {
      // a board that stays put: the camera starts where the figure says, and turns
      // round it (from a direction, near enough for its size to fit the view's narrower way)
      const h = fig.home()
      const half = Math.atan(Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * Math.min(1, this.camera.aspect))
      this.rig.setMode('rotate')
      this.controls.target.copy(h.target)
      this.camera.position.copy(h.target).addScaledVector(h.from, (h.size * 0.55) / Math.tan(half))
      this.controls.minDistance = h.minDistance
    } else {
      // how near the camera may come: a figure's own (CodeAIR, small, comes
      // closer, to its LEDs and buttons), or a robot's
      this.controls.minDistance = fig.closest ?? ROBOT_CLOSEST
      this.rig.aim = fig.aim ?? 0.04
      this._placeCamera(snap, true)
    }
    return fig
  }

  // A new picture for a board's screen (CodeX): RGB565 pixels.
  screen(px) {
    for (const f of this.figures.values()) f.screenPixels?.(px)
    if (this.lcdOn) this._lcdDraw()
    this._touch()
  }

  // The screen alone (CodeX): its pixels filling the view, square, crisp,
  // as bright as the backlight, for a class watching on a big display or a
  // student working on what it draws; again (or `on` false), the board.
  // The keys still press its buttons. Tells the page with an `lcdview`
  // event from the view's host (detail: on).
  lcdView(on = !this.lcdOn) {
    if (on === !!this.lcdOn) return this.lcdOn
    this.lcdOn = on
    if (on && !this.lcdEl) {
      this.lcdEl = document.createElement('div')
      this.lcdEl.className = 'sim-lcd'
      const c = document.createElement('canvas')
      c.width = c.height = 240
      c.setAttribute('role', 'img')
      c.setAttribute('aria-label', t('sim.lcdLabel'))
      this.lcdEl.append(c)
      this.host.append(this.lcdEl)
    }
    if (this.lcdEl) this.lcdEl.hidden = !on
    if (on) this._lcdDraw()
    this.renderer.domElement.focus()
    this.host.dispatchEvent(new CustomEvent('lcdview', { bubbles: true, detail: on }))
    return on
  }

  _lcdDraw() {
    const fig = [...this.figures.values()].find((f) => f.screenImage)
    const c = this.lcdEl?.querySelector('canvas')
    if (!fig || !c) return
    c.getContext('2d').putImageData(fig.screenImage(), 0, 0)
    this._lcdBright = fig.backlight()
    c.style.filter = `brightness(${this._lcdBright})`
  }

  // The screen's colour at (x, y), for the tests: [r, g, b].
  screenRGB(x, y) {
    for (const f of this.figures.values()) if (f.screenRGB) return f.screenRGB(x, y)
    return null
  }

  // Where key n of a board's model is on the page, for the tests: { x, y }.
  keyPoint(n) {
    for (const f of this.figures.values()) {
      const p = f.keyCentre?.(n)
      if (!p) continue
      p.project(this.camera)
      const r = this.renderer.domElement.getBoundingClientRect()
      return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height }
    }
    return null
  }

  // The box on the page around the parts of a board's model whose names
  // match `re`, for a mission journey to point at: { x, y, w, h }, or null.
  partBox(re) {
    const boxes = this.partBoxes(re)
    if (!boxes.length) return null
    const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y))
    const x1 = Math.max(...boxes.map((b) => b.x + b.w)), y1 = Math.max(...boxes.map((b) => b.y + b.h))
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
  }

  // Each matching part's own box on the page, in model order (a journey's
  // effect lights each NeoPixel): [{ name, x, y, w, h }], those on screen.
  partBoxes(re) {
    const out = []
    for (const f of this.figures.values()) {
      if (!f.parts) continue
      for (const p of f.pickables?.() ?? f.parts.pickables()) {
        if (!re.test(p.name)) continue
        const b = this._onPage(p)
        if (b) out.push(b)
      }
    }
    return out
  }

  // A part's box ({ name, box, space }: the box in the coordinates of `space`,
  // or the world's when null) on the page: { name, x, y, w, h }, clipped to the
  // canvas (a part off screen is pointed at where it leaves it), or null.
  _onPage({ name, box, space }) {
    const r = this.renderer.domElement.getBoundingClientRect()
    space?.updateWorldMatrix(true, false)
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (let i = 0; i < 8; i++) {
      const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z)
      if (space) space.localToWorld(p)
      p.project(this.camera)
      const px = r.left + ((p.x + 1) / 2) * r.width
      const py = r.top + ((1 - p.y) / 2) * r.height
      x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py)
    }
    x0 = Math.max(x0, r.left); y0 = Math.max(y0, r.top); x1 = Math.min(x1, r.right); y1 = Math.min(y1, r.bottom)
    return x1 > x0 && y1 > y0 ? { name, x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null
  }

  // How far the camera is from the nearest point of a part's box (as _onPage takes it), in the world.
  _nearestDistance({ box, space }) {
    const world = space ? box.clone().applyMatrix4(space.matrixWorld) : box
    return world.distanceToPoint(this.camera.position)
  }

  // A figure's size in the world: the diagonal of its box, measured once (it walks every vertex).
  _worldSize(f) {
    this._sizes ??= new WeakMap()
    if (!this._sizes.has(f)) this._sizes.set(f, new THREE.Box3().setFromObject(f.root).getSize(new THREE.Vector3()).length())
    return this._sizes.get(f)
  }

  // What a tap at page point (x, y) names: the part under it, and, where that
  // part is not itself too small to tap (the board, a large part, or none),
  // the one nearest part too small to tap whose `size`-pixel target holds the
  // tap (parts.js withinReach) and that the board shows there (a ray at its
  // centre meets it). A tap on a small part names that part, and a part
  // around it (whose box holds its box) only, so one tap never meets the
  // checks of the small parts beside it. [] for a tap off
  // every board.
  partsAt(x, y, size) {
    const ray = this._rayAt(x, y)
    const aim = (px, py) => this._rayAt(px, py, ray)
    let under = null
    let underFigure = null
    for (const f of this.figures.values()) {
      under = f.partAt?.(ray) ?? null
      if (under) {
        underFigure = f
        break
      }
    }
    const figures = underFigure ? [underFigure] : [...this.figures.values()]
    let near = []
    for (const f of figures) {
      const pickables = f.pickables?.() ?? f.parts?.pickables() ?? []
      const boxes = pickables.map((p) => this._onPage(p)).filter(Boolean)
      const own = under && boxes.find((b) => b.name === under)
      const small = own && own.w < size && own.h < size
      const reach = withinReach(boxes, x, y, size)
      if (!reach.length) {
        if (small) return [under]
        continue
      }
      const hit = this._surface(f, ray)
      // Tapped on a small part, smaller than a fingertip both ways: that is the part meant, never a
      // neighbour whose box only overlaps the spot. With it, where the tap meets it: a part whose box
      // holds that part's whole box, and a much smaller part the tap looks through to it (the wheel
      // encoder's middle, with the chassis showing through close below).
      if (small) {
        const inner = pickables.find((q) => q.name === under)
        const around = hit && inner?.space ? reach.filter((n) => {
          if (n === under) return false
          const p = pickables.find((q) => q.name === n)
          if (p.space !== inner.space) return false
          if (p.box.containsBox(inner.box)) return this._holds(f, p, hit, ray)
          const b = boxes.find((o) => o.name === n)
          return b.w * b.h * 4 < own.w * own.h && this._through(f, p, hit, ray)
        }) : []
        return [under, ...around]
      }
      // Where the tap meets the board: a part wholly behind that (on the board's far side) is not shown there.
      const depth = hit === undefined ? null : hit.distance + this._worldSize(f) * 0.005
      let held = null
      for (const name of reach) {
        // The part under the tap is named already (a long, thin one is in reach too).
        if (name === under) continue
        const p = pickables.find((q) => q.name === name)
        if (depth !== null && this._nearestDistance(p) > depth) continue
        const b = boxes.find((o) => o.name === name)
        // A part whose box on the page holds the tap is on it where the tap meets the board inside
        // the part's own box (partAt names the smallest part there; this one may hold it): known at
        // once, with no ray of its own. Where another part shows there, only its box is over the
        // tap; but a light (its box seen corner on reaches past the 3 mm partAt names it within), or
        // a part where the tap meets no part (at the board's edge), gets a ray at its centre.
        if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
          if (p.space && hit && this._holds(f, p, hit, ray)) {
            held = name
            break
          }
          if (p.space && under) continue
          // A light's box is its reach exactly: before the parts whose boxes only hold the tap too.
          if (!p.space) {
            const at = near.findIndex((n) => n.p.space)
            near.splice(at < 0 ? near.length : at, 0, { f, b, p })
            continue
          }
        }
        near.push({ f, b, p })
      }
      // A part found at once still waits for the lights queued before it (their boxes hold the tap too).
      if (held) return this._nearestShown(near.filter((n) => !n.p.space), aim, ray, under) ?? (under ? [under, held] : [held])
    }
    return this._nearestShown(near, aim, ray, under) ?? (under ? [under] : [])
  }

  // The first of the `near` parts the board shows at its centre, with `under`
  // before it; null for none. A ray each is costly on a large model, so only
  // the nearest few are tried.
  _nearestShown(near, aim, ray, under) {
    for (const { f, b, p } of near.slice(0, MAX_REACH_RAYS)) {
      aim(b.x + b.w / 2, b.y + b.h / 2)
      if (this._showsAt(f, p, ray)) return under ? [under, b.name] : [b.name]
    }
    return null
  }

  // A ray from the camera through page point (x, y), in `ray` if given.
  _rayAt(x, y, ray = new THREE.Raycaster()) {
    const r = this.renderer.domElement.getBoundingClientRect()
    ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), this.camera)
    return ray
  }

  // Is part `p` (a pickable of the model's) where a ray meets the board: the
  // surface it meets lies inside the part's box, or the ray looks through the
  // box to it (_through).
  _holds(f, p, hit, ray) {
    const box = p.box.clone().expandByScalar(f.parts?.slack ?? 0)
    return box.containsPoint(p.space.worldToLocal(hit.point.clone())) || this._through(f, p, hit, ray)
  }

  // Does a ray look through part `p`'s box to a surface just behind it: it
  // enters the box before the surface it meets, and that surface is within a
  // quarter of the part's own size of the box (the floor of a hole in the
  // part), not far behind a corner the ray only clipped.
  _through(f, p, hit, ray) {
    const box = p.box.clone().expandByScalar(f.parts?.slack ?? 0)
    const local = ray.ray.clone().applyMatrix4(p.space.matrixWorld.clone().invert())
    const enter = local.intersectBox(box, new THREE.Vector3())
    if (!enter || p.space.localToWorld(enter).distanceTo(ray.ray.origin) >= hit.distance) return false
    return box.distanceToPoint(p.space.worldToLocal(hit.point.clone())) <= box.getSize(new THREE.Vector3()).length() * 0.25
  }

  // The first drawn surface of a figure a ray meets, or undefined (a key's
  // press target, keys.js, has a material that is never drawn; nor is a
  // light's glow or a shadow, realism.js effects, anything to touch).
  _surface(f, ray) {
    const solid = (o) => o.isMesh && o.material?.visible !== false && !o.userData.realism && drawn(o)
    return f.root ? ray.intersectObject(f.root, true).find((h) => solid(h.object)) : undefined
  }

  // Does the board show part `p` (a pickable) where a ray at its centre meets
  // it: the first surface the ray meets is the part's own, inside its box (a
  // button's housing shows where its plunger is, a part inside the robot
  // never does). A light of the figure's own is named by partAt.
  _showsAt(f, p, ray) {
    if (!p.space) return f.partAt?.(ray) === p.name
    const hit = this._surface(f, ray)
    return !!hit && this._holds(f, p, hit, ray)
  }

  // The board's screen as a picture, top row first, for a journey's magnifier:
  // an ImageData, or null when no board has a screen.
  screenImage() {
    for (const f of this.figures.values()) if (f.screenImage) return f.screenImage()
    return null
  }

  // A key of the board's (true if it was one), or F for the screen alone
  // (and Esc, back from it).
  _buttonKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return false
    if (this.buttons.fullScreen && (e.key === 'f' || e.key === 'F' || (e.key === 'Escape' && this.lcdOn))) {
      e.preventDefault()
      if (e.type !== 'keydown') return true
      this.lcdView(e.key === 'Escape' ? false : undefined)
      return true
    }
    const turn = this.buttons.onOrient && (e.key === 'Home' ? 'home' : e.shiftKey && TURN_KEYS[e.key])
    if (turn) {
      e.preventDefault()
      if (e.type !== 'keydown') return true
      if (turn === 'home') this.resetOrient()
      else this.turnBoard(...turn)
      return true
    }
    const n = this.buttons.keys[e.key]
    if (n === undefined) return false
    e.preventDefault()
    if (e.type === 'keydown') this.keysInUse(true)
    if (!(e.type === 'keydown' && e.repeat)) this._press(n, e.type === 'keydown')
    return true
  }

  _press(n, down) {
    if (down === this.down.has(n)) return
    if (down) this.down.add(n); else this.down.delete(n)
    this.buttons.onButton(n, down)
  }

  // the figure that turns (CodeX), or null
  _turnFigure() {
    for (const f of this.figures.values()) if (f.orient) return f
    return null
  }

  // Turn the board `angle` radians about its own axis `axis` ('X', 'Y' or
  // 'Z', the silkscreen's), by the right-hand rule about that axis's arrow.
  turnBoard(axis, angle) {
    const q = this._orientIs()
    q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...DEVICE_AXES[axis]), angle))
    this._orient(q.normalize())
  }

  // Back upright, face to the student (world/codex.js UPRIGHT).
  resetOrient() {
    this._orient(quat(UPRIGHT))
  }

  // Turned from upright to `angles` (degrees, { X, Y, Z }): about the board's
  // own X, then its Y as that leaves it, then its Z (the rotation overlay's
  // sliders).
  setAngles({ X = 0, Y = 0, Z = 0 }) {
    const d = THREE.MathUtils.degToRad
    // the silkscreen's X, Y and Z are the model's x, z and y (codex-figure.js DEVICE_AXES)
    const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(d(X), d(Z), d(Y), 'XZY'))
    this._orient(quat(UPRIGHT).multiply(turn).normalize(), { quiet: true })
  }

  // The board's turn from upright as angles (degrees, { X, Y, Z }, setAngles),
  // Y within -90 to 90.
  angles() {
    const turn = quat(UPRIGHT).invert().multiply(this._orientIs())
    const e = new THREE.Euler().setFromQuaternion(turn, 'XZY')
    const g = (r) => Math.round(THREE.MathUtils.radToDeg(r) * 10) / 10 || 0
    return { X: g(e.x), Y: g(e.z), Z: g(e.y) }
  }

  // The board's own axes drawn on it (from its accelerometer), or not.
  showAxes(on) {
    for (const f of this.figures.values()) f.showAxes?.(on)
    this._touch()
  }

  // The scene lit for `lux` on the light sensor: 250, the room's light, as
  // drawn; darker below it, to a dim room at 0, brighter above, to 1000.
  // The board's own lights and screen glow as before, in any light.
  setLight(lux) {
    const f = Math.max(0, Math.min(1000, lux)) / LUX_ROOM
    const k = f <= 1 ? LIGHT_DIM + (1 - LIGHT_DIM) * f : 1 + (LIGHT_BRIGHT - 1) * ((f - 1) / 3)
    for (const l of this.lights) l.intensity = LIGHT * k
    this.scene.environmentIntensity = k
    this.scene.backgroundIntensity = k
    this._touch()
  }

  _orient(q, { quiet = false } = {}) {
    this._orientAsked = q.clone()
    this.buttons.onOrient([q.w, q.x, q.y, q.z])
    if (!quiet) this.host.dispatchEvent(new CustomEvent('boardorient', { bubbles: true, detail: this.angles() }))
  }

  // The orientation to turn from: the last one asked for (keys come faster
  // than the world's frames), else the board's as drawn.
  _orientIs() {
    if (this._orientAsked) return this._orientAsked.clone()
    return quat(this._turnFigure()?.orient ?? UPRIGHT)
  }

  _releaseAll() {
    for (const n of [...this.down]) this._press(n, false)
  }

  // A click on a key presses it while held (before the camera sees it, so it
  // does not turn); over a key the pointer shows a hand.
  _bindPointer(canvas) {
    const ray = new THREE.Raycaster()
    const aim = (e) => {
      const r = canvas.getBoundingClientRect()
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera)
      return ray
    }
    const keyAt = (e) => {
      aim(e)
      for (const f of this.figures.values()) {
        const n = f.keyAt?.(ray) ?? -1
        if (n !== -1) return n            // a button's number, or 'reset'
      }
      return -1
    }
    let held = null                 // { id, n } a key held down
    // A click (not a drag that turns the camera) names the parts it lands on:
    // `onPick(names)`, by the CAD's names for them (parts.js), for mission packs.
    let press = null                // { id, x, y, at } where the last press began
    canvas.addEventListener('pointerup', (e) => {
      const p = press
      press = null
      if (!p || p.id !== e.pointerId || !this.onPick) return
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 6 || performance.now() - p.at > 600) return
      // A fingertip is about 44 pixels across; a mouse needs the 24 of WCAG's minimum target.
      const names = this.partsAt(e.clientX, e.clientY, e.pointerType === 'touch' ? 44 : 24)
      if (names.length) this.onPick(names)
    })
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 0) press = { id: e.pointerId, x: e.clientX, y: e.clientY, at: performance.now() }
      if (e.button !== 0 || held) return
      const n = keyAt(e)
      if (n === -1) return
      e.stopImmediatePropagation()
      e.preventDefault()
      canvas.focus()
      canvas.setPointerCapture?.(e.pointerId)
      held = { id: e.pointerId, n }
      this._press(n, true)
    }, { capture: true })
    const up = (e) => {
      if (!held || e.pointerId !== held.id) return
      this._press(held.n, false)
      held = null
    }
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('pointercancel', up)
    canvas.addEventListener('pointermove', (e) => {
      if (held || e.buttons !== 0) return
      canvas.style.cursor = keyAt(e) !== -1 ? 'pointer' : ''
    })
  }

  // A snapshot from the world: { t, devices: [...] }.
  push(frame) {
    const at = performance.now()
    this.frames = [this.frames[1], { frame, at }]
    // The recent snapshots, by simulated time, for drawing (_current). A world
    // started over (time going back) or a device more or fewer starts afresh.
    const last = this._snaps[this._snaps.length - 1]
    if (last && (frame.t < last.t || frame.devices.length !== last.devices.length)) this._snaps = []
    // A frame at the time of the last (a line stepped that took no time) is the newer picture of it.
    if (last && frame.t === last.t && this._snaps.length) { last.devices = frame.devices; last.movers = frame.movers }
    else this._snaps.push({ t: frame.t, at, devices: frame.devices, movers: frame.movers })
    if (this._snaps.length > SNAPS) this._snaps.shift()
    // Frames keep coming while nothing moves; only a change needs drawing
    // (a device's, or a prop's that moves)
    const key = JSON.stringify(frame.devices) + (frame.movers ? JSON.stringify(frame.movers) : '')
    if (key !== this._lastKey) { this._lastKey = key; this._touch() }
  }

  _touch() {
    this._changedAt = performance.now()
  }

  /**
   * Held still (a program paused, or stepped a line): no frame comes after
   * the last, so the picture goes straight to it rather than playing out
   * behind it, and each Step's change shows at once.
   */
  hold(on) {
    // Let go, it plays on from the newest: the frames before the pause would
    // steer it back behind, and pace it by the wall time the pause took.
    if (this._held && !on && this._snaps.length) {
      this._snaps = this._snaps.slice(-1)
      this._play = this._snaps[0].t
    }
    this._held = !!on
    this._touch()
  }

  // A camera (camera-rig.js), at its home; again, back to its home.
  setCamera(mode, opts) {
    this._touch()
    const s = this.frames[1]?.frame.devices[0]
    if (s && s.x === undefined) return        // a board that stays put keeps its camera
    this.rig.setMode(mode, opts)
    if (!s) return
    this._placeCamera(s, true)
  }

  get cameraMode() {
    return this.rig.mode
  }

  // Size the drawing to the view's box. Giving a canvas a size clears it, even
  // the size it has, and the browser paints the cleared canvas unless it is
  // drawn again first: so nothing happens at the size already drawn, and a
  // new size is drawn at once, before the frame is painted (the view called
  // from a ResizeObserver or a drag), not on a later animation frame. Otherwise
  // the view flashes empty while its window is resized.
  resize() {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1
    const size = `${w}x${h}@${this.renderer.getPixelRatio()}`
    if (size === this._size) return
    this._size = size
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this._touch()
    if (this.host.isConnected && this.host.clientWidth) this._render()
  }

  dispose() {
    removeEventListener('keydown', this._onTunerKey)
    tuner.close()
    settings.removeEventListener('change', this._onSettings)
    cancelAnimationFrame(this._raf)
    this._resize.disconnect()
    this.controls.dispose()
    this._studioTex?.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
    this.compassName?.remove()
    this.pipEl?.remove()
    this._eye()?.dispose()
    this.lcdEl?.remove()
    this.handles?.dispose()
    this.propHandles?.dispose()
    this.props.dispose()
  }

  /** The move arrows and rotation rings over the drone (handles.js); hidden, the hand lets go. */
  showHandles(on) {
    this.handles?.show(!!on)
    this._touch()
  }

  /** The ranger card in the room, the rangefinders' to see (handles.js). */
  showCard(on) {
    this.handles?.showCard(!!on)
    this._touch()
  }

  /** Where the parts of the handles are on the page, for the tests: { centre, rings: {X,Y,Z}, arrows: {X,Y,Z} }. */
  handlePoints() {
    return this.handles?.points() ?? null
  }

  // Draw the device where it was at the playout clock: a simulated time a
  // little behind the newest snapshot, which runs on smoothly at the
  // simulation's pace, between the two snapshots either side of it. The
  // snapshots come from the worker about every 16 ms of wall clock, but
  // unevenly, and a frame of the screen may see none or two; drawn by when
  // each arrived, a robot driving steadily sped up and stalled by turns (and
  // the chase camera, following it, made the whole room lurch). Drawn on a
  // clock of its own, it moves as steadily as it was simulated.
  //   behind  two snapshots' worth of simulated time: the next is nearly
  //           always in hand
  //   pace    simulated time a wall millisecond, measured over the snapshots
  //           held; the clock is steered gently toward its place behind the
  //           newest (PLAY_STEER a second), so it neither drifts nor jumps
  //   jump    a clock more than PLAY_JUMP snapshots out (a pause, a reset, a
  //           slow page) goes straight to its place
  //   held    paused or stepped (hold), no later frame is coming: it draws the newest
  _current(dt) {
    const snaps = this._snaps
    const newest = snaps[snaps.length - 1]
    if (!newest) return null
    if (snaps.length < 2) { this._movers = newest.movers ?? null; return newest.devices }
    const first = snaps[0]
    const pace = newest.at > first.at ? (newest.t - first.t) / (newest.at - first.at) : 1000
    const gap = (newest.t - first.t) / (snaps.length - 1)
    const want = newest.t - 2 * gap
    let t = this._play ?? want
    t += pace * 1000 * Math.min(dt, 0.1)
    t += (want - t) * Math.min(1, PLAY_STEER * dt)
    if (Math.abs(want - t) > PLAY_JUMP * gap) t = want
    if (this._held) t = newest.t
    t = Math.min(newest.t, Math.max(first.t, t))
    this._play = t
    let i = snaps.length - 1
    while (i > 0 && snaps[i - 1].t > t) i--
    const a = snaps[Math.max(0, i - 1)], b = snaps[i]
    const f = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 1
    // the props that move: the nearer snapshot's (they move slowly beside a robot)
    this._movers = (f < 0.5 ? a : b).movers ?? null
    return b.devices.map((d, k) => lerpSnap(a.devices[k], d, f))
  }

  _placeCamera(s, jump, dt = 0) {
    this.rig.place(s, jump, dt)
  }

  _loop(now) {
    this._raf = requestAnimationFrame(this._loop)
    const dt = this._lastLoop ? (now - this._lastLoop) / 1000 : 0
    this._lastLoop = now
    if (!this.host.isConnected || this.host.clientWidth === 0) return
    const devices = this._current(dt)
    // a board that stays put (CodeX): the camera is the student's
    if (devices) {
      for (const s of devices) this.figures.get(s.id)?.update(s)
      if (this._movers) this.props.move(this._movers)
      this.handles?.update(devices[0])
      this.propHandles?.update()
      if (this.lcdOn) {
        const b = [...this.figures.values()].find((f) => f.backlight)?.backlight()
        if (b !== this._lcdBright) this._lcdDraw()
      }
      if (devices[0].x !== undefined) this._placeCamera(devices[0], false, dt)
    }
    if (this.rig.update(dt)) this._touch()
    const moved = this.rig.controls.enabled && this.controls.update()
    // Draw while things move, and a while after (the picture eases to rest:
    // interpolation, the chase camera); then rest, and leave the CPU to the
    // program.
    now = performance.now()
    if (!moved && now - this._changedAt > SETTLE_MS) { this._gov.last = 0; this.fps = null; return }
    // the level's frame cap: a frame comes no sooner than its share of a second
    const cap = PRESETS[this.level].fps
    if (cap && this._gov.drawn && now - this._gov.drawn < 1000 / cap - 4) return
    this._gov.drawn = now
    // the near plane follows the camera in, so a close look at a board's
    // parts is not cut away, and stays as far out as it may for depth
    const near = Math.min(0.01, Math.max(0.001, this.camera.position.distanceTo(this.controls.target) * 0.1))
    if (near !== this.camera.near) { this.camera.near = near; this.camera.updateProjectionMatrix() }
    this._render()
    this._govern(now)
  }

  // Every second of continuous drawing: the frame rate, for the settings
  // panel, and under Auto the level it calls for.
  _govern(now) {
    const g = this._gov
    if (g.last) { g.sum += now - g.last; g.n++ }
    g.last = now
    if (g.sum < 1000) return
    this.fps = (1000 * g.n) / g.sum
    g.sum = 0; g.n = 0
    if (settings.realism !== 'auto') return
    const level = this.auto.measure(this.fps)
    if (level === this.level) return
    this.level = level
    settings.setAutoLevel(level)
    this._realism()
  }

  // Draw at the level chosen: pixels, shadows, glow, texture sharpness.
  _realism() {
    if (settings.realism !== 'auto') this.level = settings.realism
    const p = PRESETS[this.level]
    const ratio = Math.min(p.ratio, globalThis.devicePixelRatio || 1)
    if (ratio !== this.ratio) {
      this.ratio = ratio
      this.renderer.setPixelRatio(ratio)
      if (this.camera) this.resize()
    }
    this.scene?.traverse((o) => {
      if (o.userData.realism) o.visible = p[o.userData.realism]
      const map = o.isMesh && o.material?.map
      if (map && map.anisotropy !== p.anisotropy) { map.anisotropy = p.anisotropy; map.needsUpdate = true }
    })
    this._touch()
  }
}

const SETTLE_MS = 1500

// The playout clock (_current): snapshots held (about half a second's), how
// fast the clock is steered to its place (a second), how far out it may be
// before it jumps there (in snapshots).
const SNAPS = 30
const PLAY_STEER = 2
const PLAY_JUMP = 15

// Turning the board with a key: a step (15 degrees). Shift and a key turn it
// about its own axes as [axis, angle]: the right arrow its right edge back
// (about Y), the down arrow its bottom edge back (about X), Page Up and Page
// Down in the plane of its face (about Z).
const TURN_STEP = Math.PI / 12
const TURN_KEYS = {
  ArrowRight: ['Y', -TURN_STEP], ArrowLeft: ['Y', TURN_STEP],
  ArrowDown: ['X', TURN_STEP], ArrowUp: ['X', -TURN_STEP],
  PageUp: ['Z', TURN_STEP], PageDown: ['Z', -TURN_STEP],
}

// The scene's light: the lights' intensity, and for setLight, the lux it
// reads as and how much of it there is at none and at 1000 lux.
const LIGHT = 1.6
const LUX_ROOM = 250
const LIGHT_DIM = 0.15
const LIGHT_BRIGHT = 1.8

// A quaternion [w, x, y, z] (world/codex.js) as Three's.
function quat([w, x, y, z]) {
  return new THREE.Quaternion(x, y, z, w)
}

function wrapPi(d) {
  return d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d
}

function lerpSnap(a, b, f) {
  let dh = b.heading - a.heading
  if (dh > Math.PI) dh -= 2 * Math.PI
  if (dh < -Math.PI) dh += 2 * Math.PI
  const L = (k) => (b[k] === undefined || a[k] === undefined ? b[k] : a[k] + (b[k] - a[k]) * f)
  return {
    ...b,
    x: L('x'), y: L('y'), z: L('z'), above: L('above'), roll: L('roll'), propAngle: L('propAngle'),
    // a CodeBot tumbling over and over: its pitch the short way round
    pitch: b.pitch === undefined || a.pitch === undefined ? b.pitch : a.pitch + wrapPi(b.pitch - a.pitch) * f,
    heading: a.heading + dh * f,
    wheelAngle: b.wheelAngle && a.wheelAngle ? b.wheelAngle.map((w, i) => a.wheelAngle[i] + (w - a.wheelAngle[i]) * f) : b.wheelAngle,
  }
}

// How far the camera turned between two of its directions (unit vectors from
// what it looks at): round the vertical, plus up or down. Not the angle
// between them: looking down steeply (CodeX's camera), a quarter turn round
// the board moves the direction by far less than a quarter turn.
const _sa = new THREE.Spherical(), _sb = new THREE.Spherical()
export function turnBetween(a, b) {
  _sa.setFromVector3(a)
  _sb.setFromVector3(b)
  let round = _sb.theta - _sa.theta
  if (round > Math.PI) round -= 2 * Math.PI
  if (round < -Math.PI) round += 2 * Math.PI
  return Math.abs(round) + Math.abs(_sb.phi - _sa.phi)
}
