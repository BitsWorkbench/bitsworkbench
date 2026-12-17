// A room: its obstacles and its floor, in metres (x east, y north, z up).
//
// Obstacles are what the rooms' physics impostors are: axis-aligned boxes,
// and upright cylinders (table legs, pillars), which carry their centre `c`
// and radius `r` beside the box around them. A robot meets an obstacle only
// if it reaches into the robot's height band, so a CodeBot drives under a
// locker that a CodeAIR hits. The top of an obstacle is also a floor: a
// stage, a table top (supportAt).
//
// Props a student places (world/props.js) add two more: a box turned about
// the vertical (`ob`: its centre, half sizes and the cosine and sine of its
// turn), and a ramp, such a box whose top rises from its underside at its
// back (local -x) to its top at its front (local +x). Their `min` and `max`
// are the axis-aligned box round them, for the height bands.
import { Floor } from './floor.js'
import { sincos } from './fmath.js'

export class Environment {
  // world: the parsed world.json; floorMap: the decoded floor image (or null).
  constructor(world, floorMap = null) {
    this.id = world.id
    this.roomObstacles = world.obstacles.map((o) => (o.r ? { name: o.name, min: o.min, max: o.max, c: o.c, r: o.r } : { name: o.name, min: o.min, max: o.max }))
    this.obstacles = this.roomObstacles
    this.spawns = world.spawns ?? [{ name: 'center', x: 0, y: 0, heading: 0 }]
    this.courseAt = world.courseAt ?? { x: 0, y: 0, z: 0 }
    this.floor = new Floor(floorMap, world.floor?.plain ?? 0.5)
  }

  // An empty square room, for tests and as a fallback.
  static empty(size = 4) {
    const h = size / 2, t = 0.1, H = 1
    const wall = (name, min, max) => ({ name, min, max })
    return new Environment({
      id: 'empty',
      floor: { minX: -h, maxX: h, minY: -h, maxY: h, plain: 0.8 },
      obstacles: [
        wall('north', [-h - t, h, 0], [h + t, h + t, H]),
        wall('south', [-h - t, -h - t, 0], [h + t, -h, H]),
        wall('east', [h, -h, 0], [h + t, h, H]),
        wall('west', [-h - t, -h, 0], [-h, h, H]),
      ],
      spawns: [{ name: 'center', x: 0, y: 0, heading: Math.PI / 2 }],
    })
  }

  // The room's own obstacles and the props' (world/props.js), together.
  setProps(obstacles) {
    this.propObstacles = obstacles
    this.obstacles = obstacles.length ? [...this.roomObstacles, ...obstacles] : this.roomObstacles
  }

  // The obstacles that reach into the band of heights [z0, z1]. A ramp comes
  // as the part of it that stands above z0 (`above`): below that, it is a
  // slope to drive up, not a wall. A prop that moves (world/movers.js) and
  // takes no more than `push` (N) to move is left out (whatever asks pushes
  // it aside), unless it is pinned where it cannot give way. One that moves is the same object as it goes, so a list kept
  // sees it where it is.
  obstaclesIn(z0, z1, push = 0) {
    const out = []
    for (const o of this.obstacles) {
      if (!(o.min[2] < z1 && o.max[2] > z0)) continue
      if (o.mover && o.resist <= push && !o.pinned) continue
      out.push(o.ramp ? (o.mover ? Object.assign(Object.create(o), { above: z0 }) : { ...o, above: z0 }) : o)
    }
    return out
  }

  // The height of the floor under (x, y) for something whose underside is
  // at z: the highest top at or below z + step (a step that low is climbed),
  // or the room's floor, 0.
  supportAt(x, y, z, step = 0) {
    return this.surfaceAt(x, y, z, step).top
  }

  // The same, with the obstacle whose top it is: { top, o } (o null for the room's floor).
  surfaceAt(x, y, z, step = 0) {
    let top = 0, under = null
    for (const o of this.obstacles) {
      if (!Environment.contains(o, x, y)) continue
      const t = Environment.top(o, x, y)
      if (t > top && t <= z + step + 1e-6) { top = t; under = o }
    }
    return { top, o: under }
  }

  // The height of an obstacle's top over (x, y): a ramp's slope there, else its top.
  static top(o, x, y) {
    if (!o.ramp) return o.max[2]
    const [lx] = local(o.ob, x, y)
    const f = Math.min(1, Math.max(0, (lx + o.ob.hx) / (2 * o.ob.hx)))
    return o.min[2] + f * (o.max[2] - o.min[2])
  }

  // Whether an obstacle covers (x, y), seen from above.
  static contains(o, x, y) {
    if (o.r) {
      const dx = x - o.c[0], dy = y - o.c[1]
      return dx * dx + dy * dy <= o.r * o.r
    }
    if (o.ob) {
      const [lx, ly] = local(o.ob, x, y)
      return Math.abs(lx) <= o.ob.hx && Math.abs(ly) <= o.ob.hy
    }
    return x >= o.min[0] && x <= o.max[0] && y >= o.min[1] && y <= o.max[1]
  }

  // The point of an obstacle's outline, seen from above, nearest (x, y); (x, y)
  // itself when it is inside a box.
  static nearest(o, x, y) {
    if (o.r) {
      const dx = x - o.c[0], dy = y - o.c[1]
      const d = Math.sqrt(dx * dx + dy * dy)
      if (d < 1e-12) return [o.c[0] + o.r, o.c[1]]
      return d <= o.r ? [x, y] : [o.c[0] + (dx / d) * o.r, o.c[1] + (dy / d) * o.r]
    }
    if (o.ob) {
      const b = o.ob
      const [lx, ly] = local(b, x, y)
      return world(b, Math.min(b.hx, Math.max(-b.hx, lx)), Math.min(b.hy, Math.max(-b.hy, ly)))
    }
    return [x < o.min[0] ? o.min[0] : x > o.max[0] ? o.max[0] : x, y < o.min[1] ? o.min[1] : y > o.max[1] ? o.max[1] : y]
  }

  // Push a circle (x, y, radius r) out of the given obstacles. Returns the
  // corrected centre and whether it touched anything.
  static pushOut(x, y, r, boxes) {
    let hit = false
    for (let pass = 0; pass < 3; pass++) {
      let moved = false
      for (const b of boxes) {
        if (b.ob) {
          // A turned box: the same, in its own frame. A ramp stops only what
          // meets it where it stands higher than can be climbed (its sides
          // and front); on it, or at its foot, it is floor.
          const o = b.ob
          let [lx, ly] = local(o, x, y)
          const cx = Math.min(o.hx, Math.max(-o.hx, lx)), cy = Math.min(o.hy, Math.max(-o.hy, ly))
          let dx = lx - cx, dy = ly - cy
          const d2 = dx * dx + dy * dy
          if (d2 >= r * r) continue
          if (b.ramp && (d2 < 1e-12 || Environment.top(b, ...world(o, cx, cy)) <= (b.above ?? -Infinity) + 1e-6)) continue
          hit = moved = true
          if (d2 > 1e-12) {
            const d = Math.sqrt(d2)
            lx = cx + (dx / d) * r
            ly = cy + (dy / d) * r
          } else {
            const exits = [
              [lx + o.hx + r, -1, 0], [o.hx - lx + r, 1, 0],
              [ly + o.hy + r, 0, -1], [o.hy - ly + r, 0, 1],
            ].sort((p, q) => p[0] - q[0])
            lx += exits[0][1] * exits[0][0]
            ly += exits[0][2] * exits[0][0]
          }
          ;[x, y] = world(o, lx, ly)
          continue
        }
        if (b.r) {
          // circle against circle: out along the line between the centres
          let dx = x - b.c[0], dy = y - b.c[1]
          const R = r + b.r, d2 = dx * dx + dy * dy
          if (d2 >= R * R) continue
          hit = moved = true
          const d = Math.sqrt(d2)
          if (d < 1e-12) { dx = 1; dy = 0 } else { dx /= d; dy /= d }
          x = b.c[0] + dx * R
          y = b.c[1] + dy * R
          continue
        }
        const cx = x < b.min[0] ? b.min[0] : x > b.max[0] ? b.max[0] : x
        const cy = y < b.min[1] ? b.min[1] : y > b.max[1] ? b.max[1] : y
        let dx = x - cx, dy = y - cy
        const d2 = dx * dx + dy * dy
        if (d2 >= r * r) continue
        hit = moved = true
        if (d2 > 1e-12) {
          const d = Math.sqrt(d2)
          x = cx + (dx / d) * r
          y = cy + (dy / d) * r
        } else {
          // Centre inside the box: leave by the nearest face.
          const exits = [
            [x - b.min[0] + r, -1, 0], [b.max[0] - x + r, 1, 0],
            [y - b.min[1] + r, 0, -1], [b.max[1] - y + r, 0, 1],
          ].sort((p, q) => p[0] - q[0])
          x += exits[0][1] * exits[0][0]
          y += exits[0][2] * exits[0][0]
        }
      }
      if (!moved) break
    }
    return { x, y, hit }
  }

  /**
   * Push a robot made of parts out of the given obstacles, seen from above.
   * Its pose: (x, y) on the floor at height z, turned to `heading`; each
   * part a rectangle in its own frame ({ a: [back, front], l: [right,
   * left], u: [bottom, top] }: ahead, to the left, up, in metres), meeting
   * only what reaches into its own heights above a climbable `step`. A ramp
   * is floor while `centre` (a point of the robot's frame, [ahead, left]) is
   * over it or comes to it from its low end. Returns the corrected (x, y)
   * and whether it touched anything.
   */
  static pushOutParts(x, y, heading, z, parts, boxes, { step = 0, centre = [0, 0] } = {}) {
    const [s, c] = sincos(heading)
    let hit = false
    for (let pass = 0; pass < 3; pass++) {
      let moved = false
      for (const b of boxes) {
        let ramp = null
        if (b.ramp) {
          const mx = x + centre[0] * c - centre[1] * s, my = y + centre[0] * s + centre[1] * c
          const [nx, ny] = Environment.nearest(b, mx, my)
          const d2 = (nx - mx) ** 2 + (ny - my) ** 2
          if (d2 < 1e-12 || Environment.top(b, nx, ny) <= (b.above ?? -Infinity) + 1e-6) continue
          ramp = b
        }
        for (const q of parts) {
          if (!(b.min[2] < z + q.u[1] && (ramp || b.max[2] > z + Math.max(q.u[0], step)))) continue
          const push = partOut(x, y, s, c, q, b)
          if (!push) continue
          x += push[0]; y += push[1]
          hit = moved = true
        }
      }
      if (!moved) break
    }
    return { x, y, hit }
  }

  // Distance along a ray in the floor plane (unit direction) to the first
  // obstacle, or Infinity. With `out`, out.o is that obstacle.
  static rayCast(ox, oy, dx, dy, boxes, maxDist, out = null) {
    let best = maxDist
    let first = null
    for (const b of boxes) {
      const t = rayOne(b, ox, oy, dx, dy, best)
      if (t < best) { best = t; first = b }
    }
    if (out) out.o = best < maxDist ? first : null
    return best < maxDist ? best : Infinity
  }
}

// Distance along a ray in the floor plane to one obstacle, if it meets it
// before `best`; else Infinity.
function rayOne(b, ox, oy, dx, dy, best) {
  if (b.ob) {
    // in the box's own frame; a ramp is only its part above the ray's band
    const o = b.ob
    const [lx, ly] = local(o, ox, oy)
    const ldx = dx * o.c + dy * o.s, ldy = -dx * o.s + dy * o.c
    let x0 = -o.hx
    if (b.ramp) {
      const rise = b.max[2] - b.min[2]
      const f = rise > 0 ? ((b.above ?? b.min[2]) - b.min[2]) / rise : 0
      if (f >= 1) return Infinity
      x0 = -o.hx + Math.max(0, f) * 2 * o.hx
    }
    return slab(lx, ly, ldx, ldy, x0, -o.hy, o.hx, o.hy, best)
  }
  if (b.r) {
    const fx = ox - b.c[0], fy = oy - b.c[1]
    const along = fx * dx + fy * dy
    const c = fx * fx + fy * fy - b.r * b.r
    if (c <= 0) return 0                          // starts inside it
    const disc = along * along - c
    if (along >= 0 || disc < 0) return Infinity
    return -along - Math.sqrt(disc)
  }
  return slab(ox, oy, dx, dy, b.min[0], b.min[1], b.max[0], b.max[1], best)
}

// How far to move a robot (pose x, y, heading's sine s and cosine c) for
// its part q to clear obstacle b, seen from above: [dx, dy], or null if they
// do not meet. A box (turned or not) by the axis of least overlap among the
// two rectangles' sides; a cylinder from the part's nearest point.
function partOut(x, y, s, c, q, b) {
  const ac = (q.a[0] + q.a[1]) / 2, lc = (q.l[0] + q.l[1]) / 2
  const ha = (q.a[1] - q.a[0]) / 2, hl = (q.l[1] - q.l[0]) / 2
  const px = x + ac * c - lc * s, py = y + ac * s + lc * c
  if (b.r) {
    const dx = b.c[0] - px, dy = b.c[1] - py
    const lx = dx * c + dy * s, ly = -dx * s + dy * c
    const qx = lx < -ha ? -ha : lx > ha ? ha : lx, qy = ly < -hl ? -hl : ly > hl ? hl : ly
    const ex = lx - qx, ey = ly - qy, d2 = ex * ex + ey * ey
    if (d2 >= b.r * b.r) return null
    let mx, my
    if (d2 > 1e-12) {
      const d = Math.sqrt(d2), k = (b.r - d) / d
      mx = -ex * k; my = -ey * k
    } else {
      // its centre inside the part: out the shortest way
      const exits = [[ha + b.r - lx, -1, 0], [lx + ha + b.r, 1, 0], [hl + b.r - ly, 0, -1], [ly + hl + b.r, 0, 1]]
      let e = exits[0]
      for (const f of exits) if (f[0] < e[0]) e = f
      mx = e[1] * e[0]; my = e[2] * e[0]
    }
    return [mx * c - my * s, mx * s + my * c]
  }
  const o = b.ob ?? { cx: (b.min[0] + b.max[0]) / 2, cy: (b.min[1] + b.max[1]) / 2, hx: (b.max[0] - b.min[0]) / 2, hy: (b.max[1] - b.min[1]) / 2, c: 1, s: 0 }
  const D = [o.cx - px, o.cy - py]
  let best = null
  for (const n of [[c, s], [-s, c], [o.c, o.s], [-o.s, o.c]]) {
    const rp = ha * Math.abs(c * n[0] + s * n[1]) + hl * Math.abs(-s * n[0] + c * n[1])
    const ro = o.hx * Math.abs(o.c * n[0] + o.s * n[1]) + o.hy * Math.abs(-o.s * n[0] + o.c * n[1])
    const dn = D[0] * n[0] + D[1] * n[1]
    const over = rp + ro - Math.abs(dn)
    if (over <= 0) return null
    if (!best || over < best.over) best = { over, n, sign: dn > 0 ? -1 : 1 }
  }
  return [best.sign * best.over * best.n[0], best.sign * best.over * best.n[1]]
}

// A point in a turned box's own frame, and back.
function local(o, x, y) {
  const dx = x - o.cx, dy = y - o.cy
  return [dx * o.c + dy * o.s, -dx * o.s + dy * o.c]
}
function world(o, lx, ly) {
  return [o.cx + lx * o.c - ly * o.s, o.cy + lx * o.s + ly * o.c]
}

// Distance along a ray (from inside counts as 0) to an axis-aligned box, or Infinity past `most`.
function slab(ox, oy, dx, dy, x0, y0, x1, y1, most) {
  let t0 = 0, t1 = most
  for (const [o, d, lo, hi] of [[ox, dx, x0, x1], [oy, dy, y0, y1]]) {
    if (Math.abs(d) < 1e-12) {
      if (o < lo || o > hi) return Infinity
      continue
    }
    let ta = (lo - o) / d, tb = (hi - o) / d
    if (ta > tb) { const s = ta; ta = tb; tb = s }
    if (ta > t0) t0 = ta
    if (tb < t1) t1 = tb
    if (t0 > t1) return Infinity
  }
  return t0
}
