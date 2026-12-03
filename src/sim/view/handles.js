// CodeAIR in the student's hand (view.js): move arrows and rotation rings, as
// a slicer draws them, over the drone or over the ranger card, and the card
// itself. A drag on an arrow slides along it, on a ring turns about its axis,
// on the drone or the card itself slides it across the floor's plane; a tap
// on one puts the handles on it. Every part a finger takes is at least 44
// CSS pixels across, however far off the camera is, and pointer events make
// it the same for a mouse, a pen and a touch.
//
// The world decides where the drone is: the handles ask, through `hold(pose)`
// (a hand takes it, world/codeair.js hold) and `card(c)` (setCard), and draw
// where each snapshot says it is. Turned off, `release()` lets go.
//
// Everything here is in the world's frame (x east, y north, z up, view.js),
// inside a group turned into three's. The handles line up with the drone's
// heading, so its arrows read forward, left and up, its rings roll, pitch and
// heading, for the card as for the drone: moving the card toward the drone's
// front ranger is along one arrow.
import * as THREE from 'three'
import { AXIS_COLORS } from './axes.js'

// The handles' size on the page, CSS pixels: the rings' radius, the arrows'
// reach out from the middle, and how thick the part a finger takes is. With
// the camera near, the rings grow to go round what they hold (its reach, m),
// as a slicer's do, rather than hide it; the finger's part stays 44 pixels.
const RING = 58
const ARROW_GAP = 14            // from the ring out to an arrow's foot
const ARROW = 46                // an arrow's length, its head included
const GRAB = 22                 // half of 44
const REACH = { drone: 0.085, card: 0.095 }
// ...but never more than this share of the view's height across
const MOST = 0.3
// On a short view (a phone's), the rings and arrows come nearer the middle.
const SHORT_VIEW = 380
const SHORT_SCALE = 0.78
// A press that moves less than this (px), for less than this long (ms), is a tap.
const TAP_PX = 6
const TAP_MS = 600
// The ranger card (world/codeair.js cardSize), and where it first stands:
// this far ahead of the drone, upright, facing it.
const CARD = [0.15, 0.1, 0.003]
const CARD_AHEAD = 0.12
// The drone's underside never goes below the floor, as the world keeps it.
const FLOOR = 0

const WORLD_UP = new THREE.Vector3(0, 0, 1)

export class Handles {
  // view: the SimView; hand: { hold(pose), release(), card(c) }
  constructor(view, hand) {
    this.view = view
    this.hand = hand
    this.on = false               // the handles shown
    this.cardOn = false           // the card in the room
    this.target = 'drone'         // what the handles move: 'drone' or 'card'
    this.pose = null              // where the hand holds the drone, while it does
    this.card = null              // the card's place: { x, y, z, q: [w, x, y, z] }
    this.drawn = null             // the drone as last drawn (a snapshot)

    // the world's frame, inside three's: (x, y, z) to (x, z, -y)
    this.frame = new THREE.Group()
    this.frame.rotation.x = -Math.PI / 2
    view.scene.add(this.frame)

    this.cardMesh = cardMesh()
    this.cardMesh.visible = false
    this.frame.add(this.cardMesh)

    this.gizmo = gizmo()
    this.gizmo.root.visible = false
    this.frame.add(this.gizmo.root)

    this._bind(view.host, view.renderer.domElement)
  }

  /** Show or hide the handles; hidden, the hand lets go of the drone. */
  show(on) {
    if (on === this.on) return
    this.on = on
    if (!on && this.pose) {
      this.pose = null
      this.hand.release()
    }
    if (!on) this._end()
    this._place()
  }

  /** Put the ranger card in the room, in front of the drone (or where it was), or take it out. */
  showCard(on) {
    if (on === this.cardOn) return
    this.cardOn = on
    if (on) {
      // (before the drone is first drawn, it is put ahead of it then: update)
      if (!this.card && this.drawn) this.card = this._cardAhead()
      this.target = 'card'
    } else {
      this.target = 'drone'
      if (this.drag?.what === 'card') this._end()
    }
    if (!on || this.card) this.hand.card(on ? this.card : null)
    this._place()
  }

  /** Each drawn frame: the drone's snapshot, as drawn (view.js _loop). */
  update(s) {
    this.drawn = s
    // a world started again (reset, a new room) holds nothing and has no card:
    // the hand has let go, and the card goes back where it was
    // (a pose just asked for may not have reached the world yet: keys come fast)
    if (this.pose && !s.held && !this.drag && performance.now() - this.askedAt > ASK_GRACE_MS) this.pose = null
    if (this.cardOn && !this.card) this.card = this._cardAhead()
    if (this.cardOn && !s.card) this.hand.card(this.card)
    this._place()
  }

  // Where the handles are on the page (CSS px), for the tests: their middle,
  // the middle of each axis's forward arrow, and for each ring the point of
  // it farthest on the page from the other rings and the arrows (where only
  // it is taken); null hidden.
  points() {
    const at = this.on && this._at()
    if (!at) return null
    const { px, k } = this._size(at)
    const frame = new THREE.Quaternion().setFromAxisAngle(WORLD_UP, at.heading)
    const c = this._toPage(at.pos)
    const rings = {}, arrows = {}, round = {}
    for (const axis of ['X', 'Y', 'Z']) {
      const a = AXES[axis].clone().applyQuaternion(frame)
      const u = new THREE.Vector3().crossVectors(a, Math.abs(a.z) > 0.9 ? new THREE.Vector3(1, 0, 0) : WORLD_UP).normalize()
      const v = new THREE.Vector3().crossVectors(a, u)
      round[axis] = []
      for (let i = 0; i < 48; i++) {
        const th = (i / 48) * 2 * Math.PI
        round[axis].push(this._toPage(at.pos.clone().addScaledVector(u, Math.cos(th) * RING * k * px).addScaledVector(v, Math.sin(th) * RING * k * px)))
      }
      arrows[axis] = this._toPage(at.pos.clone().addScaledVector(a, arrowMid(k) * px))
    }
    const backs = ['X', 'Y'].map((axis) => this._toPage(at.pos.clone().addScaledVector(AXES[axis].clone().applyQuaternion(frame), -arrowMid(k) * px)))
    for (const axis of ['X', 'Y', 'Z']) {
      const others = [...Object.entries(round).filter(([a]) => a !== axis).flatMap(([, ps]) => ps), ...Object.values(arrows), ...backs]
      let best = null
      for (const p of round[axis]) {
        const clear = Math.min(...others.map((o) => Math.hypot(o.x - p.x, o.y - p.y)))
        if (!best || clear > best.clear) best = { x: p.x, y: p.y, clear }
      }
      rings[axis] = best
    }
    return { centre: c, rings, arrows, px, ringPx: RING * k }
  }

  dispose() {
    this.frame.removeFromParent()
    this._unbind?.()
  }

  // The card upright, this far ahead of the drone, facing it: its width
  // across the drone's way, its height up, its face along the drone's
  // forward (world/codeair.js cardHit takes either side).
  _cardAhead() {
    const s = this.drawn ?? { x: 0, y: 0, z: 0, heading: 0 }
    const f = new THREE.Vector3(Math.cos(s.heading), Math.sin(s.heading), 0)
    const left = new THREE.Vector3(-f.y, f.x, 0)
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(left, WORLD_UP, f))
    return { x: s.x + f.x * CARD_AHEAD, y: s.y + f.y * CARD_AHEAD, z: (s.z ?? 0) + CARD[1] / 2, q: [q.w, q.x, q.y, q.z] }
  }

  // Where the handles are and which way they face: the card's place, or the
  // drone's (the hand's pose while it holds it, else as drawn); facing the
  // drone's heading either way.
  _at() {
    const s = this.drawn
    if (!s) return null
    const heading = this.pose?.heading ?? s.heading
    if (this.target === 'card' && this.card) {
      return { pos: new THREE.Vector3(this.card.x, this.card.y, this.card.z), heading }
    }
    const p = this.pose ?? s
    // the drone's middle: a little above its underside
    return { pos: new THREE.Vector3(p.x, p.y, (p.z ?? 0) + 0.015), heading }
  }

  // Lay out the card and the handles for the frame about to be drawn.
  _place() {
    const c = this.card
    this.cardMesh.visible = this.cardOn && !!c
    if (this.cardMesh.visible) {
      this.cardMesh.position.set(c.x, c.y, c.z)
      this.cardMesh.quaternion.set(c.q[1], c.q[2], c.q[3], c.q[0])
    }
    const at = this.on && this._at()
    this.gizmo.root.visible = !!at
    if (!at) return
    const g = this.gizmo
    g.root.position.copy(at.pos)
    g.root.quaternion.setFromAxisAngle(WORLD_UP, at.heading)
    const { px, k } = this._size(at)
    g.root.scale.setScalar(px)
    g.layout(k)
  }

  // A CSS pixel's size where the handles are (m), so they keep their size on
  // the page, and how much bigger than their own the rings and arrows are
  // drawn: round what they hold, nearer on a short view.
  _size(at) {
    const px = this._metresPerPixel(at.pos)
    const h = this.view.host.clientHeight || 1
    const short = h < SHORT_VIEW ? SHORT_SCALE : 1
    const round = REACH[this.target === 'card' && this.card ? 'card' : 'drone'] / (RING * px)
    return { px, k: Math.max(short, Math.min(round, (MOST * h) / RING)) }
  }

  _metresPerPixel(worldPos) {
    const cam = this.view.camera
    const p = toThree(worldPos)
    const d = cam.position.distanceTo(p)
    const h = this.view.host.clientHeight || 1
    return (2 * d * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))) / h
  }

  // ---- pointer ----

  _bind(host, canvas) {
    const ray = new THREE.Raycaster()
    const aim = (e) => {
      const r = canvas.getBoundingClientRect()
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.view.camera)
      return ray
    }
    // Before the canvas sees it (its keys, the camera's drag): a press on a
    // handle, or on the drone or card, is the hand's.
    const down = (e) => {
      if (!this.on || e.target !== canvas || this.drag || (e.button ?? 0) !== 0) return
      this._place()
      this.frame.updateMatrixWorld(true)
      aim(e)
      const hit = this._hit(ray)
      if (!hit) return
      e.stopPropagation()
      e.preventDefault()
      canvas.focus()
      canvas.setPointerCapture?.(e.pointerId)
      this._start(hit, e, ray)
    }
    const move = (e) => {
      if (this.drag && e.pointerId === this.drag.id) {
        e.stopPropagation()
        aim(e)
        this._move(e, ray)
        return
      }
      if (!this.on || e.buttons !== 0 || e.target !== canvas) return
      // a hand over what it can take (and the canvas's own pointer left to it elsewhere)
      aim(e)
      const over = this._hit(ray)
      if (!over) return
      e.stopPropagation()
      canvas.style.cursor = over.part === 'body' ? 'grab' : 'pointer'
    }
    const up = (e) => {
      if (!this.drag || e.pointerId !== this.drag.id) return
      e.stopPropagation()
      const d = this.drag
      const tap = Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < TAP_PX && performance.now() - d.at < TAP_MS
      const picked = d.part === 'body' ? d.what : d.under
      if (tap && picked && picked !== this.target) this.target = picked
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

  // What the ray takes, nearest first: a handle (an arrow or a ring of the
  // handles shown), or the body of the drone or the card. { part, axis, what, point }
  _hit(ray) {
    const g = this.gizmo
    const hits = []
    if (g.root.visible) {
      for (const h of ray.intersectObjects(g.pickers, false)) hits.push({ part: h.object.userData.part, axis: h.object.userData.axis, what: this.target, point: h.point, d: h.distance })
    }
    // a handle wins over a body behind or around it, for a drag; a tap picks
    // the body (the card's rings can cover the drone on a small view)
    const body = this._body(ray)
    if (hits.length) return { ...hits.sort((a, b) => a.d - b.d)[0], under: body?.what ?? null }
    return body
  }

  // The drone or the card under the ray, nearest first, or null.
  _body(ray) {
    const bodies = []
    if (this.cardMesh.visible) for (const h of ray.intersectObject(this.cardMesh, false)) bodies.push({ part: 'body', what: 'card', point: h.point, d: h.distance })
    // the drone's model, not the shadow under it
    const fig = this.view.figures.values().next().value
    const body = fig && ray.intersectObject(fig.root, true).find((h) => h.object !== fig.shadow)
    if (body) bodies.push({ part: 'body', what: 'drone', point: body.point, d: body.distance })
    return bodies.sort((a, b) => a.d - b.d)[0] ?? null
  }

  // A drag begins: what it moves from (the drone's pose or the card's place),
  // and how the pointer's travel on the page maps to it.
  _start(hit, e, ray) {
    const what = hit.part === 'body' ? hit.what : this.target
    const s = this.drawn
    const from = this._from(what)
    const at = this._at()
    const frame = new THREE.Quaternion().setFromAxisAngle(WORLD_UP, at.heading)
    this.drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, at: performance.now(), part: hit.part, axis: hit.axis, under: hit.under, what, from, centre: at.pos.clone(), frame }
    if (hit.part === 'body') {
      // across the floor's plane, through where it was taken
      const p = toWorld(hit.point)
      this.drag.plane = new THREE.Plane(WORLD_UP.clone(), -p.z)
      this.drag.grab = p
    } else if (hit.part === 'ring') {
      this.drag.grab = toWorld(hit.point)
      this.drag.lastAngle = 0
    }
    this.gizmo.active(hit.part === 'body' ? null : `${hit.part}${hit.axis}`)
    this.view._touch()
  }

  _move(e, ray) {
    const d = this.drag
    if (d.part === 'body') {
      const o = toWorld(ray.ray.origin), dir = toWorldDir(ray.ray.direction)
      const hit = new THREE.Ray(o, dir).intersectPlane(d.plane, new THREE.Vector3())
      if (!hit) return
      this._apply(d.what, d.from.pos.clone().add(hit.sub(d.grab)), d.from.q)
    } else if (d.part === 'arrow') {
      const axis = AXES[d.axis].clone().applyQuaternion(d.frame)
      const along = this._screenAlong(d.centre, axis, e.clientX - d.x0, e.clientY - d.y0)
      this._apply(d.what, d.from.pos.clone().addScaledVector(axis, along), d.from.q)
    } else {
      const axis = AXES[d.axis].clone().applyQuaternion(d.frame)
      const angle = this._screenTurn(d, axis, e)
      const q = new THREE.Quaternion().setFromAxisAngle(axis, angle).multiply(d.from.q)
      this._apply(d.what, d.from.pos, q)
    }
  }

  // The pointer's travel on the page (dx, dy) as metres along a world axis
  // through `centre`: its share along the axis as the page shows it.
  _screenAlong(centre, axis, dx, dy) {
    const step = 0.05
    const a = this._toPage(centre), b = this._toPage(centre.clone().addScaledVector(axis, step))
    const vx = b.x - a.x, vy = b.y - a.y
    const len2 = vx * vx + vy * vy
    // an axis pointing at the camera barely shows: it does not move
    if (len2 < 4) return 0
    return ((dx * vx + dy * vy) / len2) * step
  }

  // The turn (radians) the pointer has made about a ring's axis since the
  // drag began. A ring seen face on turns as the pointer goes round its
  // middle; seen edge on, by the pointer's travel along the ring where it
  // was taken.
  _screenTurn(d, axis, e) {
    const cam = this.view.camera
    const look = toWorldDir(cam.getWorldDirection(new THREE.Vector3()))
    const facing = axis.dot(look)
    const c = this._toPage(d.centre)
    if (Math.abs(facing) > 0.35) {
      const a0 = Math.atan2(d.y0 - c.y, d.x0 - c.x), a1 = Math.atan2(e.clientY - c.y, e.clientX - c.x)
      let da = a1 - a0 - d.lastAngle
      da = Math.atan2(Math.sin(da), Math.cos(da))
      d.lastAngle += da
      // the page's y runs down, so the angle grows clockwise as seen: a turn
      // about an axis pointing away from the camera
      return facing > 0 ? d.lastAngle : -d.lastAngle
    }
    const r = d.grab.clone().sub(d.centre)
    const tangent = axis.clone().cross(r)
    const g = this._toPage(d.grab), g2 = this._toPage(d.grab.clone().addScaledVector(tangent, 0.05))
    const vx = (g2.x - g.x) / 0.05, vy = (g2.y - g.y) / 0.05
    const len2 = vx * vx + vy * vy
    if (len2 < 400) return 0
    return ((e.clientX - d.x0) * vx + (e.clientY - d.y0) * vy) / len2
  }

  // A world point on the page (CSS px).
  _toPage(p) {
    const r = this.view.renderer.domElement.getBoundingClientRect()
    const v = toThree(p).project(this.view.camera)
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height }
  }

  // Where what the hand takes is now: the card's place, or the drone's pose
  // (the hand's while it holds it, else as drawn). { pos, q }
  _from(what) {
    if (what === 'card') return { pos: new THREE.Vector3(this.card.x, this.card.y, this.card.z), q: quat(this.card.q) }
    const p = this.pose ?? this.drawn
    return { pos: new THREE.Vector3(p.x, p.y, p.z ?? 0), q: eulerQuat(p.heading, p.pitch ?? 0, p.roll ?? 0) }
  }

  // The keyboard, with the handles shown (view.js): the arrow keys slide what
  // they hold forward, back, left and right, Page Up and Page Down lift and
  // lower it, a step a press (held, again and again); with Shift they turn
  // it, left and right its heading, up and down its pitch, Page Up and Page
  // Down its roll; Home sets it level (the card upright). All in the
  // handles' frame, as their arrows and rings. True if the key was the hand's.
  key(e) {
    if (!this.on || !this.drawn || e.ctrlKey || e.metaKey || e.altKey) return false
    const k = HAND_KEYS[e.key]
    const level = e.key === 'Home'
    if (!k && !level) return false
    e.preventDefault()
    if (e.type !== 'keydown') return true
    const what = this.target === 'card' && this.card ? 'card' : 'drone'
    const { pos, q } = this._from(what)
    const heading = this._at().heading
    const frame = new THREE.Quaternion().setFromAxisAngle(WORLD_UP, heading)
    if (level) {
      const e2 = new THREE.Euler().setFromQuaternion(q, 'ZYX')
      if (what === 'drone') q.setFromEuler(new THREE.Euler(0, 0, e2.z, 'ZYX'))
      else q.copy(quat(this._cardAhead().q))
    } else if (e.shiftKey) {
      const [axis, sign] = k.turn
      q.premultiply(new THREE.Quaternion().setFromAxisAngle(AXES[axis].clone().applyQuaternion(frame), sign * KEY_TURN))
    } else {
      const [axis, sign] = k.move
      pos.addScaledVector(AXES[axis].clone().applyQuaternion(frame), sign * KEY_STEP)
    }
    this._apply(what, pos, q)
    return true
  }

  // The hand moves what it took to a position and a turn.
  _apply(what, pos, q) {
    if (what === 'card') {
      this.card = { x: pos.x, y: pos.y, z: Math.max(FLOOR + 0.001, pos.z), q: [q.w, q.x, q.y, q.z] }
      this.hand.card(this.card)
    } else {
      const e = new THREE.Euler().setFromQuaternion(q, 'ZYX')
      this.pose = { x: pos.x, y: pos.y, z: Math.max(FLOOR, pos.z), heading: e.z, pitch: e.y, roll: e.x }
      this.askedAt = performance.now()
      this.hand.hold(this.pose)
    }
    this._place()
    this.view._touch()
  }

  _end() {
    if (this.drag) this.view.renderer.domElement.releasePointerCapture?.(this.drag.id)
    this.drag = null
    this.gizmo.active(null)
  }
}

// How far out the middle of an arrow is (px), its rings drawn k times their own size.
const arrowMid = (k) => RING * k + ARROW_GAP + ARROW / 2

// The handles' own axes, in the heading's frame: forward, left, up.
const AXES = { X: new THREE.Vector3(1, 0, 0), Y: new THREE.Vector3(0, 1, 0), Z: new THREE.Vector3(0, 0, 1) }

// The keyboard's step (m) and turn (15 degrees) a press, and each key's
// move and, with Shift, turn: [axis, sign]. Shift and up tips the nose down,
// as the right-hand rule about left (Y) has it.
const KEY_STEP = 0.02
// How long a pose asked for may wait to show in the snapshots before the
// hand counts as let go (a reset).
const ASK_GRACE_MS = 1000
const KEY_TURN = Math.PI / 12
const HAND_KEYS = {
  ArrowUp: { move: ['X', 1], turn: ['Y', 1] },
  ArrowDown: { move: ['X', -1], turn: ['Y', -1] },
  ArrowLeft: { move: ['Y', 1], turn: ['Z', 1] },
  ArrowRight: { move: ['Y', -1], turn: ['Z', -1] },
  PageUp: { move: ['Z', 1], turn: ['X', 1] },
  PageDown: { move: ['Z', -1], turn: ['X', -1] },
}

// The ranger card: a thin, pale card, its width along its own x, its height
// along its own y, edged so it shows against a pale floor.
function cardMesh() {
  const geo = new THREE.BoxGeometry(...CARD)
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xfff3d6, roughness: 0.8 }))
  const edge = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0xc08a2e }))
  edge.raycast = () => {}
  m.add(edge)
  m.name = 'RangerCard'
  return m
}

// The arrows and rings, built in CSS pixels (the group is scaled to the
// page, Handles._place): each a part drawn over everything, and round it an
// unseen part 44 pixels thick that takes the pointer.
function gizmo() {
  const root = new THREE.Group()
  root.renderOrder = 1000
  const pickers = []
  const looks = new Map()       // `${part}${axis}` -> its drawn meshes
  const hidden = new THREE.MeshBasicMaterial({ visible: false })
  const drawn = (color) => new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false, transparent: true, opacity: 0.9, toneMapped: false })
  const parts = []              // { mesh, fn(scale) } laid out again for a short view

  // The rings: about forward (roll, X), left (pitch, Y) and up (heading, Z).
  const ringTurn = { X: [0, Math.PI / 2, 0], Y: [Math.PI / 2, 0, 0], Z: [0, 0, 0] }
  for (const axis of ['X', 'Y', 'Z']) {
    const g = new THREE.Group()
    g.rotation.set(...ringTurn[axis])
    const look = new THREE.Mesh(new THREE.TorusGeometry(1, 1, 8, 64), drawn(AXIS_COLORS[axis]))
    const pick = new THREE.Mesh(new THREE.TorusGeometry(1, 1, 6, 48), hidden)
    look.renderOrder = pick.renderOrder = 1000
    pick.userData = { part: 'ring', axis }
    g.add(look, pick)
    root.add(g)
    pickers.push(pick)
    looks.set(`ring${axis}`, [look])
    parts.push((k) => {
      const r = RING * k
      look.geometry.dispose()
      look.geometry = new THREE.TorusGeometry(r, 2.5, 8, 64)
      pick.geometry.dispose()
      pick.geometry = new THREE.TorusGeometry(r, GRAB, 6, 48)
    })
  }

  // The arrows: out along forward and back, left and right, and up, each
  // a shaft and a head; both of an axis move along it.
  const arrowDirs = [['X', 1], ['X', -1], ['Y', 1], ['Y', -1], ['Z', 1]]
  for (const [axis, sign] of arrowDirs) {
    const g = new THREE.Group()
    // three's cylinders stand along y: turned to lie along the axis, outward
    const dir = AXES[axis].clone().multiplyScalar(sign)
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir)
    const mat = drawn(AXIS_COLORS[axis])
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 1, 12), mat)
    const head = new THREE.Mesh(new THREE.ConeGeometry(9, 18, 16), mat)
    const pick = new THREE.Mesh(new THREE.CylinderGeometry(GRAB, GRAB, 1, 12), hidden)
    shaft.renderOrder = head.renderOrder = pick.renderOrder = 1000
    pick.userData = { part: 'arrow', axis }
    g.add(shaft, head, pick)
    root.add(g)
    pickers.push(pick)
    const key = `arrow${axis}`
    looks.set(key, [...(looks.get(key) ?? []), shaft, head])
    parts.push((k) => {
      const from = RING * k + ARROW_GAP, to = from + ARROW
      shaft.scale.y = to - 18 - from
      shaft.position.y = (from + to - 18) / 2
      head.position.y = to - 9
      // the finger's part, 44 px long at least, reaching a little past the head
      const pFrom = from - 6, pTo = Math.max(to + 6, pFrom + 2 * GRAB)
      pick.scale.y = pTo - pFrom
      pick.position.y = (pFrom + pTo) / 2
    })
  }

  let laidOut = null
  return {
    root,
    pickers,
    layout(k) {
      // (built again only for a change that shows)
      if (laidOut && Math.abs(k - laidOut) < 0.03 * laidOut) return
      laidOut = k
      for (const fn of parts) fn(k)
    },
    // the part being dragged, brighter and the rest fainter (or none)
    active(key) {
      for (const [k, meshes] of looks) for (const m of meshes) m.material.opacity = !key ? 0.9 : k === key ? 1 : 0.35
    },
  }
}

// A world point or direction in three's frame, and back (view.js).
function toThree(p) { return new THREE.Vector3(p.x, p.z, -p.y) }
function toWorld(p) { return new THREE.Vector3(p.x, -p.z, p.y) }
function toWorldDir(d) { return toWorld(d) }

// A world turn [w, x, y, z] as three's quaternion (in the world's frame).
function quat([w, x, y, z]) { return new THREE.Quaternion(x, y, z, w) }

// The drone's turn from its heading, pitch (nose down) and roll
// (world/codeair.js toWorld: roll, then pitch, then heading).
function eulerQuat(heading, pitch, roll) {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(roll, pitch, heading, 'ZYX'))
}
