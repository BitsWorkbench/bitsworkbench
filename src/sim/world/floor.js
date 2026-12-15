// The floor as the line sensors see it: reflectance from 0 (black) to 1
// (white), from the room's floor map plus any mats and tape laid on it.
//
// The map is the room's floor seen from above (built by
// sim/tools/build-env.mjs). Tape is vector: a line course is a polyline with a
// width, sampled exactly, so a 19 mm tape line is crisp however coarse the map.
export class Floor {
  // map: { minX, maxY, resolution, width, height, data: Uint8Array } with rows
  // from north (maxY) to south. Without a map the floor is uniform `plain`.
  constructor(map, plain = 0.5) {
    this.map = map
    this.plain = plain
    this.mats = []
    this.discs = []
    this.tapes = []
  }

  // Lay a mat (a sheet under a course): a rectangle in metres, reflectance 0..1.
  addMat(minX, minY, maxX, maxY, reflectance = 0.85) {
    const mat = { box: [minX, minY, maxX, maxY], reflectance }
    this.mats.push(mat)
    return mat
  }

  // Lay tape: points [[x, y], ...] in metres, width in metres, reflectance 0..1.
  addTape(points, width, reflectance = 0.04) {
    const segs = []
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (let i = 0; i + 1 < points.length; i++) segs.push([points[i], points[i + 1]])
    for (const [x, y] of points) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x)
      minY = Math.min(minY, y); maxY = Math.max(maxY, y)
    }
    const h = width / 2
    const tape = { points, width, reflectance, segs, h, box: [minX - h, minY - h, maxX + h, maxY + h] }
    this.tapes.push(tape)
    return tape
  }

  // Lay a mat turned by `yaw` about its centre (cx, cy), half sizes hx, hy;
  // with `picture` ({ width, height, data }: 8-bit reflectance, rows from its
  // far edge, local +y, to its near one) its reflectance is the picture's;
  // where the picture has `alpha` (as data) below half, the floor under it shows.
  addTurnedMat(cx, cy, hx, hy, yaw, reflectance = 0.85, picture = null) {
    const c = Math.cos(yaw), s = Math.sin(yaw)
    const ex = Math.abs(c) * hx + Math.abs(s) * hy, ey = Math.abs(s) * hx + Math.abs(c) * hy
    const mat = { box: [cx - ex, cy - ey, cx + ex, cy + ey], reflectance, ob: { cx, cy, hx, hy, c, s }, picture }
    this.mats.push(mat)
    return mat
  }

  // Lay a disc (a ring, with `inner` its hole's radius) of reflectance 0..1.
  addDisc(cx, cy, r, reflectance, inner = 0) {
    const disc = { cx, cy, r, inner, reflectance, box: [cx - r, cy - r, cx + r, cy + r] }
    this.discs.push(disc)
    return disc
  }

  // Take up every mat, disc and tape.
  clear() {
    this.mats.length = 0
    this.discs.length = 0
    this.tapes.length = 0
  }

  // The map's reflectance at a point, bilinearly interpolated.
  base(x, y) {
    const m = this.map
    if (!m) return this.plain
    const fx = (x - m.minX) / m.resolution - 0.5
    const fy = (m.maxY - y) / m.resolution - 0.5
    if (fx < 0 || fy < 0 || fx >= m.width - 1 || fy >= m.height - 1) return this.plain
    const ix = Math.floor(fx), iy = Math.floor(fy)
    const tx = fx - ix, ty = fy - iy
    const o = iy * m.width + ix
    const d = m.data
    const top = d[o] + (d[o + 1] - d[o]) * tx
    const bot = d[o + m.width] + (d[o + m.width + 1] - d[o + m.width]) * tx
    return (top + (bot - top) * ty) / 255
  }

  // Mean reflectance over a sensor's spot of the given radius.
  reflectance(x, y, radius) {
    let r = this.base(x, y)
    for (const m of this.mats) {
      const [x0, y0, x1, y1] = m.box
      if (!m.ob) {
        const cover = span(x - radius, x + radius, x0, x1) * span(y - radius, y + radius, y0, y1)
        r += (m.reflectance - r) * cover
        continue
      }
      if (x < x0 - radius || x > x1 + radius || y < y0 - radius || y > y1 + radius) continue
      // in the mat's own frame, the spot as a square there
      const o = m.ob, dx = x - o.cx, dy = y - o.cy
      const lx = dx * o.c + dy * o.s, ly = -dx * o.s + dy * o.c
      const cover = span(lx - radius, lx + radius, -o.hx, o.hx) * span(ly - radius, ly + radius, -o.hy, o.hy)
      if (!cover) continue
      const v = m.picture ? pictureAt(m.picture, o, lx, ly) : m.reflectance
      if (v !== null) r += (v - r) * cover
    }
    for (const d of this.discs) {
      if (x < d.box[0] - radius || x > d.box[2] + radius || y < d.box[1] - radius || y > d.box[3] + radius) continue
      const dist = Math.hypot(x - d.cx, y - d.cy)
      const cover = bandCover(dist, d.r, radius) - (d.inner ? bandCover(dist, d.inner, radius) : 0)
      if (cover > 0) r += (d.reflectance - r) * cover
    }
    for (const t of this.tapes) {
      if (x < t.box[0] - radius || x > t.box[2] + radius || y < t.box[1] - radius || y > t.box[3] + radius) continue
      let cover = 0
      for (const [a, b] of t.segs) {
        const c = bandCover(distToSegment(x, y, a, b), t.h, radius)
        if (c > cover) cover = c
      }
      r += (t.reflectance - r) * cover
    }
    return r
  }
}

// A picture mat's reflectance at a point in its own frame (nearest pixel,
// the spot's centre kept on it); null where the picture is clear.
function pictureAt(p, o, lx, ly) {
  const u = Math.min(1, Math.max(0, (lx + o.hx) / (2 * o.hx)))
  const v = Math.min(1, Math.max(0, (o.hy - ly) / (2 * o.hy)))
  const ix = Math.min(p.width - 1, Math.floor(u * p.width)), iy = Math.min(p.height - 1, Math.floor(v * p.height))
  const i = iy * p.width + ix
  if (p.alpha && p.alpha[i] < 128) return null
  return p.data[i] / 255
}

// Fraction of [a, b] that lies within [lo, hi].
function span(a, b, lo, hi) {
  const l = Math.max(a, lo), h = Math.min(b, hi)
  return h > l ? (h - l) / (b - a) : 0
}

function distToSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay
  const len2 = dx * dx + dy * dy
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0
  t = t < 0 ? 0 : t > 1 ? 1 : t
  const ex = ax + t * dx - px, ey = ay + t * dy - py
  return Math.sqrt(ex * ex + ey * ey)
}

// Fraction of a spot of radius r, centred d from a band's centre line, that
// lies within the band of half-width h (measured across the band).
function bandCover(d, h, r) {
  const lo = Math.max(d - r, -h), hi = Math.min(d + r, h)
  return hi > lo ? (hi - lo) / (2 * r) : 0
}
