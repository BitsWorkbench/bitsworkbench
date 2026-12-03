// CodeAIR's camera, for its espcamera and img_utils stand-ins: a frame asked
// for and taken (world/camera.js CameraPort), and img_utils's C blob detector.
// Frames and bitmaps cross as hex: bytes.fromhex and bytes.hex are C in the
// VM, and fast.

// Device time (estimates until measured): take() returns the newest of its
// two frame buffers, and copies it; the blob detector is C over every pixel.
const TAKE_US = 25000
const BLOB_US_PER_PIXEL = 0.5

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'))
const toHex = (bytes) => {
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += HEX[bytes[i]]
  return s
}
const fromHex = (h) => {
  const out = new Uint8Array(h.length >> 1)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16)
  return out
}

export function cameraCalls(air, engine) {
  const c = (us) => engine.charge(us)
  return {
    // a frame w x h, grey or RGB565, of the drone where it is now
    // (waiting for it, the program's own steps cost no simulated time)
    cam_request(w, h, gray) {
      engine.held = true
      air.camera.request(w, h, !!gray)
    },
    // the frame asked for, as hex, or '' while it is coming
    cam_frame() {
      const px = air.camera.take()
      if (!px) return ''
      engine.held = false
      c(TAKE_US)
      return toHex(px)
    },
    // img_utils.detect_color_blob over a 16-bit bitmap's bytes (hex):
    // [cx, cy, confidence] (and the debug mask's bytes as hex), or null
    cam_blob(hex, w, h, minHue, maxHue, minSat, minVal, k, density, minArea, debug) {
      c(w * h * BLOB_US_PER_PIXEL * Math.max(1, (k * k) / 4))
      const r = detectColorBlob(fromHex(hex), w, h, { minHue, maxHue, minSat, minVal, k, density, minArea, debug: !!debug })
      if (!r) return null
      return r.debug ? [r.cx, r.cy, r.confidence, toHex(r.debug)] : [r.cx, r.cy, r.confidence]
    },
  }
}

/**
 * CodeAIR's img_utils.detect_color_blob (mod_img_utils.c), step for step:
 * each pixel's hue, saturation and value against the limits, then a k x k
 * count of matching neighbours; the pixels with at least `density` of them
 * are the blob. `bytes` are the bitmap's memory: RGB565, high byte first.
 */
export function detectColorBlob(bytes, w, h, { minHue, maxHue, minSat = 30, minVal = 40, k = 5, density = 13, minArea = 100, debug = false }) {
  const mask = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) {
    const v = (bytes[2 * i] << 8) | bytes[2 * i + 1]
    const r = ((v >> 11) & 0x1f) << 3, g = ((v >> 5) & 0x3f) << 2, b = (v & 0x1f) << 3
    const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min
    if (max < minVal || delta === 0) continue
    if (Math.floor((255 * delta) / max) < minSat) continue
    let hue
    if (max === r) hue = Math.trunc((60 * (g - b)) / delta)
    else if (max === g) hue = Math.trunc((60 * (b - r)) / delta) + 120
    else hue = Math.trunc((60 * (r - g)) / delta) + 240
    hue = ((hue % 360) + 360) % 360
    const match = minHue <= maxHue ? hue >= minHue && hue <= maxHue : hue >= minHue || hue <= maxHue
    if (match) mask[i] = 1
  }
  const off = k >> 1
  let minX = w, maxX = -1, minY = h, maxY = -1, sumX = 0, sumY = 0, count = 0
  const blob = debug ? new Uint8Array(w * h) : null
  for (let y = off; y < h - off; y++) {
    for (let x = off; x < w - off; x++) {
      let n = 0
      for (let ky = -off; ky <= off; ky++) for (let kx = -off; kx <= off; kx++) n += mask[(y + ky) * w + x + kx]
      if (n < density) continue
      count++; sumX += x; sumY += y
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      if (blob) blob[y * w + x] = 1
    }
  }
  if (count === 0 || count < minArea) return null
  const cx = Math.floor(sumX / count), cy = Math.floor(sumY / count)
  const confidence = Math.floor((count * 100) / ((maxX - minX + 1) * (maxY - minY + 1)))
  let dbg = null
  if (blob) {
    dbg = new Uint8Array(w * h * 2)
    for (let i = 0; i < w * h; i++) if (blob[i]) { dbg[2 * i] = 0xff; dbg[2 * i + 1] = 0xff }
  }
  return { cx, cy, confidence, debug: dbg }
}
