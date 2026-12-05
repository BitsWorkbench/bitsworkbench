// CodeAIR's camera as it is on the drone: an OV2640 module under the board,
// in a clip ahead of the middle, looking straight down. The firmware
// (codeair.py) starts it at QQVGA, 160 x 120, RGB565.
//
// Where it is comes from the CAD model's camera part (Camera.001 in
// codeair.parts.json): its middle 23 mm ahead of the drone's centre and on the
// centre line, the bottom of the module 5.7 mm above the drone's underside.
//
// Which way the picture faces: its top is the drone's nose and it is not
// mirrored, as if seen from above with the nose up the screen. CodeSpace's
// lessons say so (a target high in the frame is ahead, one on the left is to
// the left), as does the helipad tracking demo's control law.
//
// The lens sees 66 degrees across its diagonal (David Ewing, Dec 3): about
// 54.9 degrees across and 42.6 front to back. CodeSpace's lessons measure a
// target on the floor with 53.8 and 41.3, within a degree and a half of it.
export const CAMERA = {
  width: 160,
  height: 120,
  diagonalDeg: 66,
  // metres, from the drone's centre at its underside: ahead, to its left, up
  mount: { forward: 0.0231, left: 0.0001, up: 0.0094 },
}

/** The camera's field of view in degrees, across (`h`) and front to back (`v`), from its diagonal over a 4:3 sensor. */
export function fieldOfView(cam = CAMERA) {
  const t = Math.tan((cam.diagonalDeg * Math.PI) / 360) / Math.hypot(cam.width, cam.height)
  const deg = (half) => (Math.atan(half) * 360) / Math.PI
  return { h: deg(t * cam.width), v: deg(t * cam.height) }
}

/**
 * The field of view (degrees) of a frame w x h: the sensor's 4:3 picture
 * scaled to it, or cut to it for a frame narrower or wider than 4:3 (96 x 96,
 * 240 x 240), as the sensor's own windowing does.
 */
export function frameView(w, h) {
  const full = fieldOfView()
  const tan = (d) => Math.tan((d * Math.PI) / 360)
  const deg = (t) => (Math.atan(t) * 360) / Math.PI
  if (w / h <= 4 / 3) return { h: deg((tan(full.v) * w) / h), v: full.v }
  return { h: full.h, v: deg((tan(full.h) * h) / w) }
}

// The frame sizes Python asks for (espcamera.FrameSize), wide by high.
export const FRAME_SIZES = [[96, 96], [160, 120], [176, 144], [240, 176], [240, 240], [320, 240], [400, 296], [480, 320], [640, 480]]

/** RGBA pixels (top row first) as the camera's bytes: RGB565 high byte first, or 8-bit grey. */
export function packFrame(rgba, w, h, gray) {
  const out = new Uint8Array(w * h * (gray ? 1 : 2))
  for (let i = 0, o = 0; i < w * h; i++) {
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2]
    if (gray) {
      out[o++] = Math.round(0.299 * r + 0.587 * g + 0.114 * b)
    } else {
      const v = ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3)
      out[o++] = v >> 8
      out[o++] = v & 0xff
    }
  }
  return out
}

/**
 * A frame with no picture drawn: the floor under the drone as the line
 * sensors know it (its map, mats and tape), in grey, through the camera's
 * lens at the drone's pose `s` (a snapshot). Deterministic, for headless runs
 * and tests, and for when the page cannot draw one.
 */
export function floorFrame(floor, s, w, h, gray) {
  const fov = frameView(w, h)
  const th = Math.tan((fov.h * Math.PI) / 360), tv = Math.tan((fov.v * Math.PI) / 360)
  const ch = Math.cos(s.heading), sh = Math.sin(s.heading)
  // the drone's body (forward, up, right) leaning as the view draws it:
  // roll about forward, then pitch (its nose down for a positive pitch)
  const cr = Math.cos(s.roll ?? 0), sr = Math.sin(s.roll ?? 0)
  const cp = Math.cos(-(s.pitch ?? 0)), sp = Math.sin(-(s.pitch ?? 0))
  const lean = (x, y, z) => {
    const x1 = x * cp - y * sp, y1 = x * sp + y * cp
    return [x1, y1 * cr - z * sr, y1 * sr + z * cr]
  }
  const toWorld = ([f, u, r]) => [f * ch + r * sh, f * sh - r * ch, u]
  const m = CAMERA.mount
  const [ox, oy, oz] = toWorld(lean(m.forward, m.up, -m.left))
  const o = [s.x + ox, s.y + oy, s.z + oz]
  const ground = s.z - (s.above ?? s.z)
  const rgba = new Uint8Array(w * h * 4)
  for (let j = 0; j < h; j++) {
    const fwd = (1 - (2 * (j + 0.5)) / h) * tv
    for (let i = 0; i < w; i++) {
      const right = ((2 * (i + 0.5)) / w - 1) * th
      const d = toWorld(lean(fwd, -1, right))
      let v = 128
      if (d[2] < -1e-6) {
        const t = (ground - o[2]) / d[2]
        if (t > 0) {
          const spot = (t * th) / w
          v = Math.round(255 * Math.min(1, Math.max(0, floor.reflectance(o[0] + d[0] * t, o[1] + d[1] * t, spot))))
        }
      }
      const k = (j * w + i) * 4
      rgba[k] = rgba[k + 1] = rgba[k + 2] = v
      rgba[k + 3] = 255
    }
  }
  return packFrame(rgba, w, h, gray)
}

// How long a capture waits for the page to draw its frame (wall clock),
// before it takes the floor instead.
const PAGE_WAIT_MS = 1500

/**
 * The drone's camera port: Python asks for a frame (request), the page draws
 * it at the drone's pose at that moment and hands it back (deliver), and
 * Python takes it (take). With no page to ask (`onRequest` unset), or none
 * answering, the frame is the floor (floorFrame).
 */
export class CameraPort {
  constructor(device) {
    this.device = device
    this.onRequest = null           // (request) => void: the worker's line to the page
    this.pending = null
    this.frame = null
    this._id = 0
  }

  request(w, h, gray) {
    const snap = this.device.snapshot()
    const req = { id: ++this._id, w, h, gray: !!gray, snapshot: snap, at: globalThis.performance.now() }
    this.frame = null
    this.pending = req
    if (this.onRequest) this.onRequest(req)
    else this._fallback()
  }

  /** The page's frame for request `id`, or null when it could not draw one. */
  deliver(id, px) {
    if (!this.pending || this.pending.id !== id) return
    if (px) { this.frame = px; this.pending = null } else this._fallback()
  }

  /** The frame asked for, once it is here (and then no more), or null while it is coming. */
  take() {
    if (!this.frame && this.pending && globalThis.performance.now() - this.pending.at > PAGE_WAIT_MS) this._fallback()
    const f = this.frame
    this.frame = null
    return f
  }

  _fallback() {
    const r = this.pending
    if (!r) return
    this.pending = null
    this.frame = floorFrame(this.device.env.floor, r.snapshot, r.w, r.h, r.gray)
  }
}
