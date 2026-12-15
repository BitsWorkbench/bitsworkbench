// A card as drawn: a thin board, its width along its own x, its height along
// its own y, its face toward its own +z, edged so it shows against a pale
// floor. CodeAIR's ranger card (handles.js) is a plain one; a card placed in
// the room (prop-meshes.js) shows its face (cards.js drawCard) on its front.
import * as THREE from 'three'
import { drawCard, facePixels } from '../cards.js'

export const CARD_THICK = 0.003

// w x h (m); `face`, a card record whose face to draw (cards.js), or none
// for a plain pale card. Returns the mesh; a face with a picture is drawn
// again once the picture has loaded (`onDrawn`).
export function cardMesh(w, h, face = null, onDrawn = () => {}) {
  const geo = new THREE.BoxGeometry(w, h, CARD_THICK)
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
    if (face.image && !face.image.startsWith('preset:')) {
      const img = new Image()
      img.onload = () => paint(img)
      img.src = face.image
    }
    front = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 })
  }
  // box faces: +x, -x, +y, -y, +z (the face), -z (its back)
  const m = new THREE.Mesh(geo, [plain, plain, plain, plain, front, plain])
  const edge = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0xc08a2e }))
  edge.raycast = () => {}
  m.add(edge)
  return m
}
