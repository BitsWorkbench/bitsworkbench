// Axes as the simulator labels them: a colour for each (X red, Y green, Z
// blue, as most 3D tools draw them) and a text label that always faces the
// camera.
import * as THREE from 'three'

export const AXIS_COLORS = { X: '#e5484d', Y: '#30a46c', Z: '#3e7bfa' }

// `text` in `color` on a pale disc, `size` (m) tall, drawn over everything.
export function textSprite(text, color, size) {
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 128
  const g = c.getContext('2d')
  g.fillStyle = 'rgba(255,255,255,0.85)'
  g.beginPath()
  g.arc(64, 64, 60, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = color
  g.font = `bold ${text.length > 1 ? 56 : 84}px system-ui, sans-serif`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(text, 64, 68)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, toneMapped: false }))
  sprite.scale.setScalar(size)
  sprite.renderOrder = 11
  return sprite
}
