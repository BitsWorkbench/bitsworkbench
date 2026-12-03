// What CodeAIR's camera sees (world/camera.js), drawn by the view's own
// renderer: a camera carried on the drone's figure, so it moves and leans
// with the drone as drawn.
//
// The live view (picture in picture) is drawn into a 4:3 box in the lower
// left corner of the simulation, after the scene, only while it is shown:
// hidden, it costs nothing.
import * as THREE from 'three'
import { CAMERA, fieldOfView } from '../world/camera.js'

// The live view's box: its share of the view's width, within limits (CSS px),
// and its gap from the view's edges.
const PIP_SHARE = 0.38
const PIP_MIN = 128
const PIP_MAX = 320
const PIP_INSET = 10

export class CameraEye {
  /** `parent`: the figure's group that carries the drone's pose and lean, its origin the drone's centre at its underside. */
  constructor(parent) {
    const { forward, left, up } = CAMERA.mount
    this.camera = new THREE.PerspectiveCamera(fieldOfView().v, CAMERA.width / CAMERA.height, 0.001, 60)
    // The figure faces +x with +y up, its left toward -z. The camera looks
    // down (its -z) with its picture's top toward the nose (its +y), so its
    // picture's right is the drone's right (its +x, the figure's +z).
    this.camera.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(
      new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)))
    this.camera.position.set(forward, up, -left)
    parent.add(this.camera)
  }

  /** The live view's box in the view (CSS px, from its lower left corner) for a view w x h. */
  static pipBox(w, h) {
    let pw = Math.round(Math.min(PIP_MAX, Math.max(PIP_MIN, w * PIP_SHARE)))
    let ph = Math.round((pw * CAMERA.height) / CAMERA.width)
    // a short view (a phone held sideways) keeps the box within its height
    const room = h - 2 * PIP_INSET
    if (ph > room) { ph = Math.max(0, room); pw = Math.round((ph * CAMERA.width) / CAMERA.height) }
    return { x: PIP_INSET, y: PIP_INSET, w: pw, h: ph }
  }

  /** Draw the live view over the picture already drawn, in its corner of the view (w x h CSS px). */
  drawPip(renderer, scene, w, h) {
    const b = CameraEye.pipBox(w, h)
    if (b.w < 8 || b.h < 8) return null
    const autoClear = renderer.autoClear
    renderer.autoClear = false
    renderer.setScissorTest(true)
    renderer.setScissor(b.x, b.y, b.w, b.h)
    renderer.setViewport(b.x, b.y, b.w, b.h)
    renderer.clear(true, true, false)
    renderer.render(scene, this.camera)
    renderer.setScissorTest(false)
    renderer.setViewport(0, 0, w, h)
    renderer.autoClear = autoClear
    return b
  }
}
