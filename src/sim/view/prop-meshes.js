// The props as drawn (src/sim/props.js records, as the world placed them:
// world/props.js). Each is a group in three's frame, at its place in the
// room (wx, z, -wy) and turned by its yaw about the vertical; inside it, its
// own x is three's x and its own y is three's -z, as courses are drawn
// (course-mesh.js).
import * as THREE from 'three'
import { PROP_KINDS, TAPE, PAPER_CUP, TENT_CARD } from '../props.js'
import { COURSES, TAPE_WIDTH } from '../world/courses.js'
import { HOOP_TUBE, POST_R, FOOT, WALL_D, POLE_D, SUMO_EDGE, RAMP_TOE, hoopShape } from '../world/props.js'
import { cardMesh } from './card-mesh.js'
import { courseMesh } from './course-mesh.js'
import { simAssetUrl } from '../asset-url.js'
import { flatLift, overFloor } from './over-floor.js'

export class PropMeshes {
  // scene: three's; loader: a GLTFLoader that reads meshopt; assetsBase: sim-assets/'s URL; touch(): draw again
  constructor(scene, loader, assetsBase, touch) {
    this.root = new THREE.Group()
    this.root.name = 'props'
    scene.add(this.root)
    this.loader = loader
    this.assetsBase = assetsBase
    this.touch = touch
    this.items = new Map()          // id -> { group, key, prop }
    this.models = new Map()         // model id -> Promise<THREE.Object3D>
    this.textures = new Map()
  }

  /** Draw these props (as placed), building again only what changed shape. */
  set(list) {
    const seen = new Set()
    let layer = 0
    list.forEach((p) => {
      seen.add(p.id)
      // its place among the flat props, each over the one before (over-floor.js)
      const flat = isFlat(p) ? layer++ : ''
      const key = `${p.kind}|${p.size.join(',')}|${p.color ?? ''}|${flat}|${p.tilt ?? ''}|${p.text ?? ''}|${p.font ?? ''}|${p.textColor ?? ''}|${p.textBg ?? ''}|${p.image ?? ''}`
      let item = this.items.get(p.id)
      if (!item || item.key !== key) {
        if (item) dispose(item.group)
        item = { group: this._build(p, flat || 0), key, layer: flat || 0 }
        item.group.userData.propId = p.id
        this.root.add(item.group)
        this.items.set(p.id, item)
      }
      item.prop = p
      place(item.group, p)
    })
    for (const [id, item] of this.items) {
      if (seen.has(id)) continue
      dispose(item.group)
      this.items.delete(id)
    }
    this.touch()
  }

  /** Move one prop's picture at once, ahead of the world (a drag). */
  preview(p) {
    const item = this.items.get(p.id)
    if (!item) return
    const next = { ...item.prop, ...p }
    if ((p.size && p.size.join(',') !== item.prop.size.join(',')) || (p.tilt !== undefined && p.tilt !== item.prop.tilt)) {
      dispose(item.group)
      item.group = this._build(next, item.layer ?? 0)
      item.group.userData.propId = p.id
      item.key = null
      this.root.add(item.group)
    }
    item.prop = next
    place(item.group, item.prop)
    this.touch()
  }

  /**
   * Where the props that move are now (the world's snapshot `movers`: each
   * { id, x, y, z, q }, its frame's origin and turn in the room): drawn there,
   * over where they were placed.
   */
  move(poses) {
    let moved = false
    for (const m of poses) {
      const item = this.items.get(m.id)
      if (!item) continue
      const g = item.group
      // drawn again only when one has moved (they sleep, still, mostly)
      if (g.position.x === m.x && g.position.y === m.z && g.position.z === -m.y && g.quaternion.x === m.q[0] && g.quaternion.y === m.q[2] && g.quaternion.z === -m.q[1] && g.quaternion.w === m.q[3]) continue
      g.position.set(m.x, m.z, -m.y)
      // the room's x, y, z are three's x, -z, y
      g.quaternion.set(m.q[0], m.q[2], -m.q[1], m.q[3])
      moved = true
    }
    if (moved) this.touch()
  }

  /** The prop under a ray (a THREE.Raycaster), nearest first: its id, or null. */
  at(ray) {
    const hit = ray.intersectObject(this.root, true)[0]
    let o = hit?.object
    while (o && !o.userData.propId) o = o.parent
    return o?.userData.propId ?? null
  }

  /** The prop's group, as drawn. */
  group(id) {
    return this.items.get(id)?.group ?? null
  }

  dispose() {
    for (const item of this.items.values()) dispose(item.group)
    this.items.clear()
    this.root.removeFromParent()
  }

  _build(p, layer) {
    const g = new THREE.Group()
    const k = PROP_KINDS[p.kind]
    const lift = flatLift(layer)
    const paint = (color) => new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: 0.6 })
    const [w, d, h] = p.size
    const mesh = (geo, mat, y = 0) => {
      const m = new THREE.Mesh(geo, mat)
      m.position.y = y
      g.add(m)
      return m
    }
    if (k.course) {
      const c = COURSES[k.course]
      const course = courseMesh({ mat: c.mat, tapes: c.tapes, width: TAPE_WIDTH, z: lift - 0.001 })
      g.add(course)
    } else if (p.kind === 'box') {
      mesh(new THREE.BoxGeometry(w, h, d), paint(p.color), h / 2)
    } else if (p.kind === 'wall') {
      mesh(new THREE.BoxGeometry(w, h, WALL_D), paint(p.color), h / 2)
    } else if (p.kind === 'cylinder') {
      mesh(new THREE.CylinderGeometry(w / 2, w / 2, h, 32), paint(p.color), h / 2)
    } else if (p.kind === 'tent') {
      // its two halves leaning together along its fold (its own y, the view's z)
      const s = w, half = TENT_CARD.side * s, lean = TENT_CARD.apart / 2
      const card = paint(p.color)
      card.side = THREE.DoubleSide
      for (const side of [-1, 1]) {
        const sheet = mesh(new THREE.PlaneGeometry(half, TENT_CARD.w * s), card, (half / 2) * Math.cos(lean))
        sheet.position.x = side * (half / 2) * Math.sin(lean)
        sheet.rotation.x = -Math.PI / 2
        sheet.rotation.y = side * (Math.PI / 2 - lean)
      }
    } else if (p.kind === 'cup') {
      // open at the top, its paper seen inside too
      const s = w, top = PAPER_CUP.top * s, base = PAPER_CUP.base * s, ch = PAPER_CUP.h * s
      const paper = paint(p.color)
      paper.side = THREE.DoubleSide
      mesh(new THREE.CylinderGeometry(top, base, ch, 32, 1, true), paper, ch / 2)
      const floor = mesh(new THREE.CircleGeometry(base, 32), paper, 0.001)
      floor.rotation.x = -Math.PI / 2
      const rim = mesh(new THREE.TorusGeometry(top, 0.0015 * s, 6, 32), paper, ch)
      rim.rotation.x = Math.PI / 2
    } else if (p.kind === 'sphere') {
      mesh(new THREE.SphereGeometry(w / 2, 32, 16), paint(p.color), w / 2)
    } else if (p.kind === 'ramp') {
      // its low end a toe RAMP_TOE high, over the flat props at its foot
      const top = Math.max(h, RAMP_TOE)
      const s = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(w / 2, top), new THREE.Vector2(-w / 2, RAMP_TOE)])
      const geo = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false })
      geo.translate(0, 0, -d / 2)
      mesh(geo, paint(p.color))
    } else if (p.kind === 'hoop') {
      const [, , zc, R] = hoopShape({ ...p, wx: 0, wy: 0 })
      const ring = mesh(new THREE.TorusGeometry(R, HOOP_TUBE / 2, 12, 64), paint(p.color), zc)
      ring.rotation.y = Math.PI / 2
      const grey = paint('#8a8f96')
      mesh(new THREE.CylinderGeometry(FOOT.r, FOOT.r, FOOT.h, 32), grey, FOOT.h / 2)
      const post = zc - R - HOOP_TUBE / 2
      mesh(new THREE.CylinderGeometry(POST_R, POST_R, post, 12), grey, post / 2)
    } else if (p.kind === 'pole') {
      mesh(new THREE.CylinderGeometry(FOOT.r, FOOT.r, FOOT.h, 32), paint('#8a8f96'), FOOT.h / 2)
      mesh(new THREE.CylinderGeometry(POLE_D / 2, POLE_D / 2, h, 16), paint(p.color), h / 2)
      mesh(new THREE.SphereGeometry(POLE_D, 16, 8), paint('#e8532f'), h)
    } else if (p.kind === 'tape') {
      const strip = mesh(new THREE.PlaneGeometry(w, TAPE), overFloor(new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.5 })), lift)
      strip.rotation.x = -Math.PI / 2
    } else if (k.card) {
      // face up, then tipped up by its tilt about its own x; its middle at its height
      const card = cardMesh(w, d, p, () => this.touch(), (file) => simAssetUrl(this.assetsBase, `props/${file}`))
      card.rotation.x = -Math.PI / 2 + (p.tilt ?? 0)
      card.position.y = Math.max(h, lift + 0.0015)
      g.add(card)
    } else if (p.kind === 'sumo') {
      const disc = mesh(new THREE.PlaneGeometry(w, w), overFloor(new THREE.MeshStandardMaterial({ map: sumoTexture(), transparent: true, roughness: 0.8 })), lift)
      disc.rotation.x = -Math.PI / 2
    } else if (k.picture) {
      const sheet = mesh(new THREE.PlaneGeometry(w, w), overFloor(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 })), lift)
      sheet.rotation.x = -Math.PI / 2
      this._picture(k.picture).then((tex) => { sheet.material.map = tex; sheet.material.needsUpdate = true; this.touch() }, () => {})
    } else if (k.model) {
      this._model(k.model).then((model) => {
        const m = model.clone(true)
        // (its geometry is the loaded model's, kept for the next one)
        m.traverse((o) => { o.userData.shared = true })
        // a model painted its prop's color (a balloon): its own materials
        if (k.colors) {
          m.traverse((o) => {
            if (!o.isMesh) return
            o.material = o.material.clone()
            o.material.color.set(p.color)
            o.userData.ownMaterial = true
          })
        }
        m.scale.setScalar(w)
        g.add(m)
        this.touch()
      }, (err) => console.warn('prop', err))
    }
    return g
  }

  _model(id) {
    if (!this.models.has(id)) this.models.set(id, this.loader.loadAsync(simAssetUrl(this.assetsBase, `props/${id}.glb`)).then((gltf) => gltf.scene))
    return this.models.get(id)
  }

  _picture(name) {
    if (!this.textures.has(name)) {
      this.textures.set(name, new THREE.TextureLoader().loadAsync(simAssetUrl(this.assetsBase, `props/${name}.webp`)).then((tex) => {
        tex.colorSpace = THREE.SRGBColorSpace
        return tex
      }))
    }
    return this.textures.get(name)
  }
}

// A prop's group at its place, turned.
function place(g, p) {
  g.position.set(p.wx ?? p.x, p.z ?? 0, -(p.wy ?? p.y))
  g.rotation.set(0, p.yaw, 0)
}

// A prop lying on the floor: a line course, a mat, tape, a card lying flat.
function isFlat(p) {
  const k = PROP_KINDS[p.kind]
  return !!k?.floor || (!!k?.card && (p.tilt ?? 0) < 0.05 && p.size[2] < 0.005)
}

// A prop's picture taken away: its geometry, materials and own textures
// (a card's face). A model's parts and the shared textures (sumo, picture
// mats: `this.textures`) stay for the next.
function dispose(g) {
  g.removeFromParent()
  g.traverse((o) => {
    if (o.userData.ownMaterial) o.material.dispose()
    if (!(o.isMesh || o.isLine) || o.userData.shared) return
    o.geometry?.dispose()
    for (const m of [o.material].flat()) {
      if (!m) continue
      if (m.map?.isCanvasTexture && !m.map.userData.shared) m.map.dispose()
      m.dispose()
    }
  })
}

// The sumo ring's picture: black, edged white, as world/props.js lays it.
let sumoTex = null
function sumoTexture() {
  if (sumoTex) return sumoTex
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = c.getContext('2d')
  const r = 128
  g.fillStyle = '#f4f4f0'
  g.beginPath(); g.arc(r, r, r, 0, 2 * Math.PI); g.fill()
  g.fillStyle = '#111111'
  g.beginPath(); g.arc(r, r, r * (1 - SUMO_EDGE), 0, 2 * Math.PI); g.fill()
  sumoTex = new THREE.CanvasTexture(c)
  sumoTex.userData.shared = true
  sumoTex.colorSpace = THREE.SRGBColorSpace
  return sumoTex
}
