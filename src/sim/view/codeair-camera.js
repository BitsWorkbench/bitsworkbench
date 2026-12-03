// What CodeAIR's camera sees (world/camera.js), drawn by the view's own
// renderer: a camera carried on the drone's figure, so it moves and leans
// with the drone as drawn.
//
// The live view (picture in picture) is drawn into a 4:3 box in the lower
// left corner of the simulation, after the scene, only while it is shown:
// hidden, it costs nothing.
//
// A capture (camera.take() in Python) is drawn off screen when asked for, at
// the frame's size and twice over each way, toned as the screen is, averaged
// down and packed as the camera's bytes. The picture is the world's, so it
// is drawn the same at every realism level (realism.js): always as Medium.
import * as THREE from 'three'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { CAMERA, fieldOfView, frameView, packFrame } from '../world/camera.js'
import { PRESETS } from './realism.js'

const SUPER = 2                 // a capture drawn this many times larger each way, then averaged
const CAPTURE_LOOK = PRESETS.medium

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

  /** A frame w x h as the camera's bytes (RGB565 high byte first, or grey), of `scene` as it stands. */
  capture(renderer, scene, w, h, gray) {
    const W = w * SUPER, H = h * SUPER
    if (!this._targets || this._targets.w !== W || this._targets.h !== H) {
      this._targets?.linear.dispose()
      this._targets?.out.dispose()
      this._targets = {
        w: W, h: H,
        linear: new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType }),
        out: new THREE.WebGLRenderTarget(W, H),
      }
      this._output ??= new OutputPass()
    }
    const { linear, out } = this._targets
    const cam = this.camera
    const fov = frameView(w, h)
    const [fov0, aspect0] = [cam.fov, cam.aspect]
    cam.fov = fov.v
    cam.aspect = Math.tan((fov.h * Math.PI) / 360) / Math.tan((fov.v * Math.PI) / 360)
    cam.updateProjectionMatrix()
    // the world's picture, not the page's: the same at every realism level
    const shown = []
    scene.traverse((o) => {
      if (!o.userData.realism) return
      shown.push([o, o.visible])
      o.visible = CAPTURE_LOOK[o.userData.realism]
    })
    const before = renderer.getRenderTarget()
    renderer.setRenderTarget(linear)
    renderer.clear()
    renderer.render(scene, cam)
    this._output.render(renderer, out, linear)
    const px = new Uint8Array(W * H * 4)
    renderer.readRenderTargetPixels(out, 0, 0, W, H, px)
    renderer.setRenderTarget(before)
    for (const [o, v] of shown) o.visible = v
    cam.fov = fov0
    cam.aspect = aspect0
    cam.updateProjectionMatrix()
    // averaged down, and turned top row first (the target's rows start at the bottom)
    const rgba = new Uint8Array(w * h * 4)
    const n = SUPER * SUPER
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4
        for (let c = 0; c < 3; c++) {
          let sum = 0
          for (let sy = 0; sy < SUPER; sy++) {
            const row = H - 1 - (y * SUPER + sy)
            for (let sx = 0; sx < SUPER; sx++) sum += px[(row * W + x * SUPER + sx) * 4 + c]
          }
          rgba[o + c] = Math.round(sum / n)
        }
        rgba[o + 3] = 255
      }
    }
    return packFrame(rgba, w, h, gray)
  }

  dispose() {
    this._targets?.linear.dispose()
    this._targets?.out.dispose()
    this._output?.dispose()
  }
}
