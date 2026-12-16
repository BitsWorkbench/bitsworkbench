// Placing props by hand (view.js), while the props panel is open: a tap on a
// prop picks it, a tap on bare floor lets it go; a drag on the picked prop
// slides it across the floor; its ring turns it; its arrows size it, each
// along what it sizes (its width along its own x, its depth along its own
// y, its height up; a model's arrow, up, scales it). Handles keep their size
// on the page, and every part a finger takes is at least 44 CSS pixels
// across, as CodeAIR's (handles.js), which this follows.
//
// The world decides where a prop is: the handles show a drag at once
// (PropMeshes.preview), and ask for it through `onEdit(id, patch, done)`;
// the next layout the world sends puts it where it is.
import * as THREE from 'three'
import { AXIS_COLORS } from './axes.js'
import { PROP_KINDS, DIM_INDEX } from '../props.js'

const RING = 62                 // the ring's radius on the page, CSS px
const ARROW_GAP = 12            // from the ring out to an arrow's foot
const ARROW = 46
const GRAB = 22
const TAP_PX = 6
const TAP_MS = 600
// The keyboard: a step (m) and a turn a press.
const KEY_STEP = 0.05
const KEY_TURN = Math.PI / 12
const WORLD_UP = new THREE.Vector3(0, 0, 1)
// each sizing arrow: which way it points in the prop's own frame
const ARROW_DIRS = { w: ['X', new THREE.Vector3(1, 0, 0)], d: ['Y', new THREE.Vector3(0, 1, 0)], h: ['Z', new THREE.Vector3(0, 0, 1)], scale: ['Z', new THREE.Vector3(0, 0, 1)] }
// The way an arrow sizes a prop, in its own frame: a card's height runs up
// its face as it is tilted.
function arrowDir(what, prop) {
  if (what === 'd' && PROP_KINDS[prop.kind]?.card) return new THREE.Vector3(0, Math.cos(prop.tilt ?? 0), Math.sin(prop.tilt ?? 0))
  return ARROW_DIRS[what][1].clone()
}

export class PropHandles {
  // view: the SimView; meshes: its PropMeshes; on: { select(id), edit(id, patch, done), remove(id) }
  constructor(view, meshes, on) {
    this.view = view
    this.meshes = meshes
    this.on = on
    this.editing = false
    this.picked = null
    this.frame = new THREE.Group()
    this.frame.rotation.x = -Math.PI / 2
    view.scene.add(this.frame)
    this.gizmo = null
    this.outline = null
    this._bind(view.host, view.renderer.domElement)
  }

  /** Placing props on or off (the panel open or shut). */
  setEditing(on) {
    this.editing = on
    if (!on) this._end()
    this._place()
  }

  /** The prop picked (its id), or none. */
  pick(id) {
    if (id === this.picked) return this._place()
    this.picked = id
    this._end()
    this._place()
  }

  // The picked prop as drawn: { prop, kind }.
  _prop() {
    const item = this.picked && this.meshes.items.get(this.picked)
    return item ? { prop: item.prop, kind: PROP_KINDS[item.prop.kind] } : null
  }

  /** Lay out the handles for the frame about to be drawn (view.js, every frame). */
  update() {
    this._place()
  }

  _place() {
    const at = this.editing && this._prop()
    if (!this.outline) {
      this.outline = new THREE.Box3Helper(new THREE.Box3(), 0x2f80d1)
      this.outline.material.depthTest = false
      this.outline.renderOrder = 999
      this.view.scene.add(this.outline)
    }
    this.outline.visible = false
    if (!at) {
      if (this.gizmo) this.gizmo.root.visible = false
      return
    }
    const { prop, kind } = at
    const dims = kind.dims.map(([w]) => w)
    const look = `${dims.join()}|${prop.tilt ?? ''}`
    if (!this.gizmo || this.gizmo.look !== look) {
      this.gizmo?.root.removeFromParent()
      this.gizmo = gizmo(dims, prop)
      this.gizmo.look = look
      this.frame.add(this.gizmo.root)
    }
    const g = this.gizmo
    g.root.visible = true
    const pos = new THREE.Vector3(prop.wx, prop.wy, (prop.z ?? 0) + 0.005)
    g.root.position.copy(pos)
    g.root.quaternion.setFromAxisAngle(WORLD_UP, prop.yaw)
    g.root.scale.setScalar(this._metresPerPixel(pos))
    // the picked prop's outline: the box round it as drawn
    const group = this.meshes.group(this.picked)
    if (group) {
      this.outline.box.setFromObject(group)
      this.outline.visible = !this.outline.box.isEmpty()
    }
  }

  _metresPerPixel(worldPos) {
    const cam = this.view.camera
    const d = cam.position.distanceTo(new THREE.Vector3(worldPos.x, worldPos.z, -worldPos.y))
    return (2 * d * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))) / (this.view.host.clientHeight || 1)
  }

  _toPage(p) {
    const r = this.view.renderer.domElement.getBoundingClientRect()
    const v = new THREE.Vector3(p.x, p.z, -p.y).project(this.view.camera)
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height }
  }

  /** Where the handles are on the page (CSS px), for the tests: the middle, a point on the ring, each arrow's middle. */
  points() {
    const at = this.editing && this._prop()
    if (!at || !this.gizmo) return null
    const { prop } = at
    const c = new THREE.Vector3(prop.wx, prop.wy, (prop.z ?? 0) + 0.005)
    const px = this._metresPerPixel(c)
    const turn = new THREE.Quaternion().setFromAxisAngle(WORLD_UP, prop.yaw)
    const arrows = {}
    for (const what of this.gizmo.dims) {
      const dir = arrowDir(what, prop).applyQuaternion(turn)
      arrows[what] = this._toPage(c.clone().addScaledVector(dir, (RING + ARROW_GAP + ARROW / 2) * px))
    }
    // the ring's point farthest from the arrows
    let ring = null
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * 2 * Math.PI
      const p = this._toPage(c.clone().add(new THREE.Vector3(Math.cos(a), Math.sin(a), 0).multiplyScalar(RING * px)))
      const clear = Math.min(...Object.values(arrows).map((q) => Math.hypot(q.x - p.x, q.y - p.y)), Infinity)
      if (!ring || clear > ring.clear) ring = { ...p, clear }
    }
    return { centre: this._toPage(c), ring, arrows }
  }

  dispose() {
    this.frame.removeFromParent()
    this.outline?.removeFromParent()
    this._unbind?.()
  }

  // ---- pointer ----

  _bind(host, canvas) {
    const ray = new THREE.Raycaster()
    const aim = (e) => {
      const r = canvas.getBoundingClientRect()
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.view.camera)
      return ray
    }
    const down = (e) => {
      if (!this.editing || e.target !== canvas || this.drag || (e.button ?? 0) !== 0) return
      this._place()
      this.frame.updateMatrixWorld(true)
      aim(e)
      const handle = this.gizmo?.root.visible ? ray.intersectObjects(this.gizmo.pickers, false)[0] : null
      const id = this.meshes.at(ray)
      // a handle, the picked prop or another; bare floor is the camera's
      // (a tap on it lets the prop go: below)
      if (!handle && !id) {
        this.press = { x0: e.clientX, y0: e.clientY, at: performance.now() }
        return
      }
      e.stopPropagation()
      e.preventDefault()
      canvas.focus()
      canvas.setPointerCapture?.(e.pointerId)
      if (!handle && id !== this.picked) {
        this.picked = id
        this.on.select(id)
        this._place()
        this.frame.updateMatrixWorld(true)
      }
      this._start(handle ? handle.object.userData : { part: 'body' }, e, ray, handle?.point)
    }
    const move = (e) => {
      if (this.drag && e.pointerId === this.drag.id) {
        e.stopPropagation()
        aim(e)
        this._move(e, ray)
        return
      }
      if (!this.editing || e.buttons !== 0 || e.target !== canvas) return
      aim(e)
      const handle = this.gizmo?.root.visible && ray.intersectObjects(this.gizmo.pickers, false)[0]
      const id = !handle && this.meshes.at(ray)
      if (!handle && !id) return
      e.stopPropagation()
      canvas.style.cursor = handle ? 'pointer' : 'grab'
    }
    const up = (e) => {
      if (!this.drag) {
        // a tap on bare floor lets the prop go
        const p = this.press
        this.press = null
        if (p && this.picked && Math.hypot(e.clientX - p.x0, e.clientY - p.y0) < TAP_PX && performance.now() - p.at < TAP_MS) {
          this.picked = null
          this.on.select(null)
          this._place()
        }
        return
      }
      if (e.pointerId !== this.drag.id) return
      e.stopPropagation()
      const d = this.drag
      if (d.patch) this.on.edit(d.propId, d.patch, true)
      this._end()
      this._place()
      this.view._touch()
    }
    host.addEventListener('pointerdown', down, { capture: true })
    host.addEventListener('pointermove', move, { capture: true })
    host.addEventListener('pointerup', up, { capture: true })
    host.addEventListener('pointercancel', up, { capture: true })
    this._unbind = () => {
      host.removeEventListener('pointerdown', down, { capture: true })
      host.removeEventListener('pointermove', move, { capture: true })
      host.removeEventListener('pointerup', up, { capture: true })
      host.removeEventListener('pointercancel', up, { capture: true })
    }
  }

  _start(handle, e, ray, point) {
    const { prop } = this._prop()
    const centre = new THREE.Vector3(prop.wx, prop.wy, prop.z ?? 0)
    this.drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, part: handle.part, what: handle.what, propId: prop.id, from: { ...prop, size: [...prop.size] }, centre }
    if (handle.part === 'body') {
      const hit = new THREE.Ray(toWorld(ray.ray.origin), toWorld(ray.ray.direction)).intersectPlane(new THREE.Plane(WORLD_UP.clone(), -(prop.z ?? 0)), new THREE.Vector3())
      this.drag.grab = hit
    } else if (handle.part === 'ring') {
      this.drag.a0 = null
    }
    this.gizmo?.active(handle.part === 'body' ? null : handle.part === 'ring' ? 'ring' : handle.what)
    this.view._touch()
  }

  _move(e, ray) {
    const d = this.drag, f = d.from
    let patch = null
    if (d.part === 'body') {
      if (!d.grab) return
      const hit = new THREE.Ray(toWorld(ray.ray.origin), toWorld(ray.ray.direction)).intersectPlane(new THREE.Plane(WORLD_UP.clone(), -(f.z ?? 0)), new THREE.Vector3())
      if (!hit) return
      const dx = hit.x - d.grab.x, dy = hit.y - d.grab.y
      patch = { x: f.x + dx, y: f.y + dy, wx: f.wx + dx, wy: f.wy + dy }
    } else if (d.part === 'ring') {
      // the turn the pointer has made round the prop's middle, as the page shows it
      const c = this._toPage(d.centre)
      const a = Math.atan2(e.clientY - c.y, e.clientX - c.x)
      if (d.a0 === null) d.a0 = Math.atan2(d.y0 - c.y, d.x0 - c.x)
      // the page's y runs down; seen from above, a clockwise drag turns it clockwise
      const look = this.view.camera.getWorldDirection(new THREE.Vector3())
      const sign = look.y < 0 ? -1 : 1
      let yaw = f.yaw + sign * (a - d.a0)
      // near a quarter turn, it snaps to it
      const q = Math.round(yaw / (Math.PI / 12)) * (Math.PI / 12)
      if (Math.abs(yaw - q) < 0.05) yaw = q
      patch = { yaw: Math.atan2(Math.sin(yaw), Math.cos(yaw)) }
    } else {
      const axis = arrowDir(d.what, f).applyQuaternion(new THREE.Quaternion().setFromAxisAngle(WORLD_UP, f.yaw))
      const along = this._screenAlong(d.centre, axis, e.clientX - d.x0, e.clientY - d.y0)
      const k = PROP_KINDS[f.kind]
      const [, lo, hi] = k.dims.find(([w]) => w === d.what)
      const i = DIM_INDEX[d.what]
      const size = [...f.size]
      if (d.what === 'scale') size[0] = f.size[0] * Math.max(0.05, 1 + along / 0.15)
      // across: both sides grow, the middle stays; up: the top rises
      else size[i] = f.size[i] + (d.what === 'h' ? along : 2 * along)
      size[i] = Math.min(hi, Math.max(lo, size[i]))
      if (['cylinder', 'sphere'].includes(f.kind)) size[1] = size[0]
      if (f.kind === 'sphere') size[2] = size[0]
      patch = { size }
    }
    d.patch = patch
    this.meshes.preview({ id: d.propId, ...patch })
    this.on.edit(d.propId, patch, false)
    this._place()
  }

  _screenAlong(centre, axis, dx, dy) {
    const step = 0.05
    const a = this._toPage(centre), b = this._toPage(centre.clone().addScaledVector(axis, step))
    const vx = b.x - a.x, vy = b.y - a.y
    const len2 = vx * vx + vy * vy
    if (len2 < 4) return 0
    return ((dx * vx + dy * vy) / len2) * step
  }

  /** The keyboard, with a prop picked: arrows slide it, Shift and left or right turn it, Delete takes it away, Escape lets it go. True if the key was the props'. */
  key(e) {
    if (!this.editing || !this.picked || e.ctrlKey || e.metaKey || e.altKey) return false
    const at = this._prop()
    if (!at) return false
    const { prop } = at
    const moves = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      if (e.type === 'keydown') this.on.remove(prop.id)
      return true
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      if (e.type === 'keydown') { this.picked = null; this.on.select(null); this._place() }
      return true
    }
    const m = moves[e.key]
    if (!m) return false
    e.preventDefault()
    if (e.type !== 'keydown') return true
    let patch
    if (e.shiftKey) {
      if (!m[0]) return true
      patch = { yaw: Math.atan2(Math.sin(prop.yaw - m[0] * KEY_TURN), Math.cos(prop.yaw - m[0] * KEY_TURN)) }
    } else {
      // along the room's axes as the camera faces: up the screen is away from it
      const look = toWorld(this.view.camera.getWorldDirection(new THREE.Vector3()))
      const fwd = new THREE.Vector2(look.x, look.y)
      if (fwd.lengthSq() < 1e-6) fwd.set(0, 1)
      fwd.normalize()
      const right = new THREE.Vector2(fwd.y, -fwd.x)
      const dx = (fwd.x * m[1] + right.x * m[0]) * KEY_STEP, dy = (fwd.y * m[1] + right.y * m[0]) * KEY_STEP
      patch = { x: prop.x + dx, y: prop.y + dy, wx: prop.wx + dx, wy: prop.wy + dy }
    }
    this.meshes.preview({ id: prop.id, ...patch })
    this.on.edit(prop.id, patch, true)
    this._place()
    return true
  }

  _end() {
    if (this.drag) this.view.renderer.domElement.releasePointerCapture?.(this.drag.id)
    this.drag = null
    this.gizmo?.active(null)
  }
}

// The ring and the arrows for these sizes, in CSS pixels (the group is
// scaled to the page): each drawn over everything, with an unseen part 44
// pixels thick round it that takes the pointer.
function gizmo(dims, prop) {
  const root = new THREE.Group()
  root.renderOrder = 1000
  const pickers = []
  const looks = new Map()
  const hidden = new THREE.MeshBasicMaterial({ visible: false })
  const drawn = (color) => new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false, transparent: true, opacity: 0.9, toneMapped: false })

  // the ring, flat, round the vertical: it turns the prop
  const look = new THREE.Mesh(new THREE.TorusGeometry(RING, 2.5, 8, 64), drawn(AXIS_COLORS.Z))
  const pick = new THREE.Mesh(new THREE.TorusGeometry(RING, GRAB, 6, 48), hidden)
  look.renderOrder = pick.renderOrder = 1000
  pick.userData = { part: 'ring' }
  root.add(look, pick)
  pickers.push(pick)
  looks.set('ring', [look])

  for (const what of dims) {
    const [axis] = ARROW_DIRS[what]
    const dir = arrowDir(what, prop)
    const g = new THREE.Group()
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir)
    const mat = drawn(AXIS_COLORS[axis])
    const from = RING + ARROW_GAP, to = from + ARROW
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, to - 18 - from, 12), mat)
    shaft.position.y = (from + to - 18) / 2
    // a sizing arrow has heads both ways along its shaft's end: out and back
    const head = new THREE.Mesh(new THREE.ConeGeometry(9, 18, 16), mat)
    head.position.y = to - 9
    const tail = new THREE.Mesh(new THREE.ConeGeometry(7, 14, 16), mat)
    tail.position.y = from + 7
    tail.rotation.x = Math.PI
    const pFrom = from - 6, pTo = Math.max(to + 6, pFrom + 2 * GRAB)
    const p = new THREE.Mesh(new THREE.CylinderGeometry(GRAB, GRAB, pTo - pFrom, 12), hidden)
    p.position.y = (pFrom + pTo) / 2
    for (const m of [shaft, head, tail, p]) m.renderOrder = 1000
    p.userData = { part: 'arrow', what }
    g.add(shaft, head, tail, p)
    root.add(g)
    pickers.push(p)
    looks.set(what, [shaft, head, tail])
  }
  return {
    root, pickers, dims,
    active(key) {
      for (const [k, meshes] of looks) for (const m of meshes) m.material.opacity = !key ? 0.9 : k === key ? 1 : 0.35
    },
  }
}

// three's frame to the world's (view.js): (x, y, z) to (x, -z, y)
function toWorld(p) { return new THREE.Vector3(p.x, -p.z, p.y) }
