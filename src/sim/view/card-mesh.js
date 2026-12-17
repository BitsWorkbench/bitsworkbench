// A card as drawn: a thin board, its width along its own x, its height along
// its own y, its face toward its own +z, edged so it shows against a pale
// floor. CodeAIR's ranger card (handles.js) is a plain one; a card placed in
// the room (prop-meshes.js) shows its face (cards.js drawCard) on its front;
// one cut out round (the helipad) is a thin disc.
import * as THREE from 'three'
import { drawCard, facePixels, cardPreset, cardRound, PICTURE_PRESETS } from '../cards.js'

export const CARD_THICK = 0.003

// w x h (m); `face`, a card record whose face to draw (cards.js), or none
// for a plain pale card; `presetUrl(file)`, where a picture preset's
// picture is. Returns the mesh; a face with a picture is drawn again once
// the picture has loaded (`onDrawn`).
export function cardMesh(w, h, face = null, onDrawn = () => {}, presetUrl = null) {
  const round = !!face && cardRound(face)
  const geo = round ? discGeometry(w, h) : new THREE.BoxGeometry(w, h, CARD_THICK)
  const plain = new THREE.MeshStandardMaterial({ color: face ? new THREE.Color(face.color ?? '#f4f1ea') : 0xfff3d6, roughness: 0.8 })
  let front = plain
  if (face) {
    const c = document.createElement('canvas')
    ;[c.width, c.height] = facePixels([w, h])
    const tex = new THREE.CanvasTexture(c)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 4
    const paint = (img) => {
      drawCard(c.getContext('2d'), c.width, c.height, face, img)
      tex.needsUpdate = true
      onDrawn()
    }
    paint(null)
    const preset = PICTURE_PRESETS[cardPreset(face)]
    const src = preset ? presetUrl?.(preset.file) : face.image && !face.image.startsWith('preset:') ? face.image : null
    if (src) {
      const img = new Image()
      img.onload = () => paint(img)
      img.src = src
    }
    front = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, alphaTest: round ? 0.5 : 0 })
  }
  // a box's faces: +x, -x, +y, -y, +z (the face), -z (its back); a disc's: its rim, its face, its back
  const m = new THREE.Mesh(geo, round ? [plain, front, plain] : [plain, plain, plain, plain, front, plain])
  const edge = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), new THREE.LineBasicMaterial({ color: 0xc08a2e }))
  edge.raycast = () => {}
  m.add(edge)
  return m
}

// A disc w x h (an ellipse), CARD_THICK thick, its face toward +z, the face's
// picture upright on it as on a box's.
function discGeometry(w, h) {
  const geo = new THREE.CylinderGeometry(0.5, 0.5, CARD_THICK, 64)
  // the cylinder's top (+y) becomes the face (+z)
  geo.rotateX(Math.PI / 2)
  geo.scale(w, h, 1)
  // the picture across it as across a box's face: u along x, v along y
  const pos = geo.attributes.position, uv = geo.attributes.uv
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / w + 0.5, pos.getY(i) / h + 0.5)
  return geo
}
