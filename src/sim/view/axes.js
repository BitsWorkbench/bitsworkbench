// Axes as the simulator labels them: a colour for each (X red, Y green, Z
// blue, as most 3D tools draw them) and a text label that always faces the
// camera.
import * as THREE from 'three'

export const AXIS_COLORS = { X: '#e5484d', Y: '#30a46c', Z: '#3e7bfa' }

// `text` on a label `size` tall, drawn over everything: in `color` on a pale
// disc (the board's own axes), or with `pill`, in white on a pill of `color`
// (the room's).
export function textSprite(text, color, size, { pill = false } = {}) {
  const c = document.createElement('canvas')
  const one = !pill
  c.height = 128
  const g = c.getContext('2d')
  g.font = 'bold 84px system-ui, sans-serif'
  c.width = one ? 128 : Math.max(128, Math.ceil(g.measureText(text).width) + 80)
  g.font = 'bold 84px system-ui, sans-serif'
  g.fillStyle = one ? 'rgba(255,255,255,0.85)' : color
  g.beginPath()
  g.roundRect(4, 4, c.width - 8, 120, 60)
  g.fill()
  g.fillStyle = one ? color : '#fff'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(text, c.width / 2, 68)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, toneMapped: false }))
  sprite.scale.set((size * c.width) / c.height, size, 1)
  sprite.renderOrder = 11
  return sprite
}

// The room's own axes, as the simulator's world has them (view.js: x east,
// y north, z up; Three's +x, -z and +y), from an origin, each `len` long,
// labelled `tag` tall on a pill of its colour: so they are never taken for
// the board's own X, Y and Z, which are on a disc.
export function worldAxes(len, tag) {
  const group = new THREE.Group()
  const dirs = { X: [1, 0, 0], Y: [0, 0, -1], Z: [0, 1, 0] }
  for (const [name, dir] of Object.entries(dirs)) {
    const d = new THREE.Vector3(...dir)
    const arrow = new THREE.ArrowHelper(d, new THREE.Vector3(), len, new THREE.Color(AXIS_COLORS[name]), len * 0.22, len * 0.12)
    arrow.traverse((o) => { if (o.material) o.material.toneMapped = false })
    group.add(arrow)
    const sprite = textSprite(name, AXIS_COLORS[name], tag, { pill: true })
    sprite.position.copy(d).multiplyScalar(len * 1.45)
    group.add(sprite)
  }
  return group
}
