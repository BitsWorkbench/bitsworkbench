/**
 * A marker on parts of a board, in the 3D world: where a mission's guide
 * wants the student to look (the screen, the CPU, a button). It is made of
 * the scene's own objects, tied to the part, so it stays on the part however
 * the camera or the board turns, and the student can come close to see.
 *
 * For each part: a gold pin over it that always faces the camera and keeps
 * its size on the page, its tip at the part's top edge as the camera sees
 * it, so the pin never covers what the part shows; a ring of light round it;
 * and, when the board hides the part (the CPU is on CodeX's back), the pin
 * faintly through the board, so the student knows to turn it round. It never
 * shows what the part shows: the screen is there to read.
 *
 * Under reduced motion it stands still; otherwise the pin bobs and the ring
 * breathes.
 */
import * as THREE from 'three'

const GOLD = '#F4D038'
const INK = '#4C4D4F'
const PIN_SIZE = 0.11 // of the picture's height
const HIDDEN_OPACITY = 0.55

let pinTexture = null
let ringTexture = null

/** A pin drawn once: a gold disc with a dark rim and a white eye, over a point. */
function pin() {
  if (pinTexture) return pinTexture
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 192
  const g = c.getContext('2d')
  g.lineJoin = 'round'
  g.beginPath()
  g.arc(64, 64, 52, Math.PI * 0.8, Math.PI * 0.2)
  g.lineTo(64, 184)
  g.closePath()
  g.fillStyle = GOLD
  g.strokeStyle = INK
  g.lineWidth = 10
  g.fill()
  g.stroke()
  g.beginPath()
  g.arc(64, 64, 20, 0, Math.PI * 2)
  g.fillStyle = '#fff'
  g.fill()
  g.lineWidth = 6
  g.stroke()
  pinTexture = new THREE.CanvasTexture(c)
  pinTexture.colorSpace = THREE.SRGBColorSpace
  return pinTexture
}

/** A ring of light: gold, its edges soft. */
function ring() {
  if (ringTexture) return ringTexture
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')
  const grad = g.createRadialGradient(64, 64, 34, 64, 64, 62)
  grad.addColorStop(0, 'rgba(244,208,56,0)')
  grad.addColorStop(0.55, 'rgba(244,208,56,0.95)')
  grad.addColorStop(1, 'rgba(244,208,56,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 128, 128)
  ringTexture = new THREE.CanvasTexture(c)
  ringTexture.colorSpace = THREE.SRGBColorSpace
  return ringTexture
}

const sprite = (map, { depthTest, opacity = 1, order }) => {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthTest, depthWrite: false, opacity, sizeAttenuation: false }))
  s.renderOrder = order
  return s
}

export class Marker {
  /** `scene`: where the marks go; `figures`: the view's boards, each with `parts` (parts.js) when it has named parts. */
  constructor(scene, figures) {
    this.scene = scene
    this.figures = figures
    this.marks = []
    this.re = null
  }

  /** Mark every part whose name matches `re` (a RegExp), or none for null. */
  set(re) {
    if (String(re) === String(this.re)) return
    this.clear()
    this.re = re
    if (!re) return
    for (const f of this.figures.values()) {
      const parts = f.parts
      if (!parts) continue
      for (const { name, box } of parts.boxes) {
        if (!re.test(name)) continue
        const centre = box.getCenter(new THREE.Vector3())
        const size = box.getSize(new THREE.Vector3())
        // The pin seen, on top of everything near it, and the pin through the board, faint.
        const seen = sprite(pin(), { depthTest: true, order: 1001 })
        const through = sprite(pin(), { depthTest: false, opacity: HIDDEN_OPACITY, order: 1000 })
        const halo = sprite(ring(), { depthTest: true, order: 999 })
        for (const s of [seen, through]) {
          s.center.set(0.5, 0) // the tip on the part
          s.scale.set(PIN_SIZE * (128 / 192), PIN_SIZE, 1)
        }
        halo.material.sizeAttenuation = true
        const group = new THREE.Group()
        group.add(halo, through, seen)
        group.userData = { parts, centre, reach: Math.max(size.x, size.y, size.z) }
        this.scene.add(group)
        this.marks.push(group)
      }
    }
  }

  get active() {
    return this.marks.length > 0
  }

  /**
   * Each frame, for the `camera` drawing it: on its part where the board is
   * now, the pin over the part's top edge on the page and a little toward the
   * camera (clear of the part's own shape); moving unless motion is reduced.
   */
  update(now, camera, reduced = false) {
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1)
    for (const g of this.marks) {
      const { parts, centre, reach } = g.userData
      parts.model.updateWorldMatrix(true, false)
      const at = parts.model.localToWorld(centre.clone())
      const size = reach * parts.model.getWorldScale(new THREE.Vector3()).x
      const toward = camera.position.clone().sub(at).normalize()
      g.position.copy(at)
      const [halo, through, seen] = g.children
      const breath = reduced ? 1 : 1 + 0.1 * Math.sin(now / 300)
      halo.scale.setScalar(size * 1.35 * breath)
      halo.position.copy(toward).multiplyScalar(size * 0.3)
      const bob = reduced ? 0 : 0.006 * (1 + Math.sin(now / 250))
      for (const s of [through, seen]) {
        s.position.copy(up).multiplyScalar(size * 0.5).addScaledVector(toward, size * 0.6)
        s.center.set(0.5, -bob / PIN_SIZE)
      }
    }
  }

  clear() {
    for (const g of this.marks) {
      this.scene.remove(g)
      for (const s of g.children) s.material.dispose()
    }
    this.marks = []
    this.re = null
  }
}
