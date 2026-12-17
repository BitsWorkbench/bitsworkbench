// Convex solids and where they touch, for the props that move
// (world/movers.js) and the robots that push them.
//
// A solid is a convex hull (corners, faces as planes, edges) or a sphere. A
// round hull (a cylinder, the bottle's turned profile) is the hull of a few
// coaxial circles, drawn with enough corners that its flats are within half
// a millimetre of the circle, and it remembers its circles: against a flat
// face it touches where the circles do, exactly, so a bottle stands on its
// rim and rolls smoothly on its side.
//
// Two hulls touch along the axis of least overlap among their faces'
// normals and the crosses of their edges (the separating axis test, which
// is exact for convex polyhedra). On a face, the touching face of the other
// is clipped to it and each of its corners inside is a contact (a box
// resting on a ramp touches at four); across two edges, the one point where
// they cross. Each contact is { p, n, depth }: n pushes the first solid out
// of the second.
//
// Only exact operations feed the state (world/fmath.js): + - * / and sqrt.
import { sincos } from './fmath.js'

// A hull from its corners and its faces (each a list of corner indices, in
// any winding): each face's outward plane { n, d } (n.x <= d inside), its
// edges with their two faces, and its edges' distinct directions. `round`:
// { axis, rings: [{ c, r }] } in the same frame, for a round one.
export function makeHull(v, faces, round = null) {
  const c = [0, 0, 0]
  for (const p of v) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2] }
  c[0] /= v.length; c[1] /= v.length; c[2] /= v.length
  const fs = faces.map((idx) => {
    // Newell's normal, then wound counter-clockwise seen from outside
    let n = [0, 0, 0]
    const m = [0, 0, 0]
    for (let i = 0; i < idx.length; i++) {
      const a = v[idx[i]], b = v[idx[(i + 1) % idx.length]]
      n[0] += (a[1] - b[1]) * (a[2] + b[2])
      n[1] += (a[2] - b[2]) * (a[0] + b[0])
      n[2] += (a[0] - b[0]) * (a[1] + b[1])
      m[0] += a[0]; m[1] += a[1]; m[2] += a[2]
    }
    n = unit(n)
    const out = [m[0] / idx.length - c[0], m[1] / idx.length - c[1], m[2] / idx.length - c[2]]
    if (dot(n, out) < 0) { n = [-n[0], -n[1], -n[2]]; idx = [...idx].reverse() }
    return { idx, n, d: dot(n, v[idx[0]]) }
  })
  const byKey = new Map()
  fs.forEach((f, fi) => {
    for (let i = 0; i < f.idx.length; i++) {
      const a = f.idx[i], b = f.idx[(i + 1) % f.idx.length]
      const key = a < b ? a * 65536 + b : b * 65536 + a
      const e = byKey.get(key)
      if (e) e.f1 = fi
      else byKey.set(key, { a, b, f0: fi, f1: -1 })
    }
  })
  const edges = [...byKey.values()]
  const dirs = []
  for (const e of edges) {
    const d = unit(sub(v[e.b], v[e.a]))
    let k = dirs.findIndex((u) => { const x = cross(u, d); return dot(x, x) < 1e-10 })
    if (k < 0) { k = dirs.length; dirs.push(d) }
    e.dir = k
  }
  return { v, faces: fs, edges, dirs, c, round }
}

// A convex polygon (counter-clockwise or not) in a plane, pulled out
// between w0 and w1: `at(u, v, w)` places a point of the plane at depth w.
export function extrude(poly, w0, w1, at) {
  const n = poly.length
  const v = [...poly.map(([u, vv]) => at(u, vv, w0)), ...poly.map(([u, vv]) => at(u, vv, w1))]
  const faces = [poly.map((_, i) => i), poly.map((_, i) => n + i)]
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; faces.push([i, j, n + j, n + i]) }
  return makeHull(v, faces)
}

// A box [x0, x1] by [y0, y1] by [z0, z1].
export function boxHull(x0, x1, y0, y1, z0, z1) {
  return extrude([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z0, z1, (u, v, w) => [u, v, w])
}

// How many corners round a circle of radius r keeps its flats within SAG of it.
const SAG = 0.0005
export function cornersFor(r) {
  let n = 12
  while (n < 64 && r * (1 - cosOf(Math.PI / n)) > SAG) n += 4
  return n
}
function cosOf(a) { return sincos(a)[1] }

// A solid turned about the z axis through (cx, cy): rings [{ z, r }] from the
// bottom up, each wider or narrower so the outline stays convex (a cylinder
// is two rings of the same radius, a cone's tip a ring of radius 0).
export function turnedHull(rings, cx = 0, cy = 0, n = cornersFor(Math.max(...rings.map((q) => q.r)))) {
  // convex only if each step's slope (dr/dz) is no more than the last
  for (let k = 2; k < rings.length; k++) {
    const s0 = (rings[k - 1].r - rings[k - 2].r) / (rings[k - 1].z - rings[k - 2].z)
    const s1 = (rings[k].r - rings[k - 1].r) / (rings[k].z - rings[k - 1].z)
    if (s1 > s0 + 1e-9) throw new Error(`turnedHull: not convex at ring ${k}`)
  }
  const ways = Array.from({ length: n }, (_, i) => sincos((2 * Math.PI * i) / n))
  const v = [], starts = []
  for (const q of rings) {
    starts.push(v.length)
    if (q.r === 0) v.push([cx, cy, q.z])
    else for (const [s, c] of ways) v.push([cx + q.r * c, cy + q.r * s, q.z])
  }
  const faces = []
  const ringIdx = (k) => (rings[k].r === 0 ? null : ways.map((_, i) => starts[k] + i))
  if (rings[0].r) faces.push(ringIdx(0))
  if (rings[rings.length - 1].r) faces.push(ringIdx(rings.length - 1))
  for (let k = 0; k + 1 < rings.length; k++) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      const lo = rings[k].r ? [starts[k] + i, starts[k] + j] : [starts[k]]
      const hi = rings[k + 1].r ? [starts[k + 1] + j, starts[k + 1] + i] : [starts[k + 1]]
      faces.push([...lo, ...hi])
    }
  }
  const round = { axis: [0, 0, 1], rings: rings.map((q) => ({ c: [cx, cy, q.z], r: q.r })) }
  return makeHull(v, faces, round)
}

// An upright cylinder.
export function cylinderHull(cx, cy, r, z0, z1) {
  return turnedHull([{ z: z0, r }, { z: z1, r }], cx, cy)
}

// A hull moved: turned by R (3x3, row by row) about the origin, then by t.
export function placeHull(h, R, t) {
  const at = (p) => [R[0] * p[0] + R[1] * p[1] + R[2] * p[2] + t[0], R[3] * p[0] + R[4] * p[1] + R[5] * p[2] + t[1], R[6] * p[0] + R[7] * p[1] + R[8] * p[2] + t[2]]
  const turn = (p) => [R[0] * p[0] + R[1] * p[1] + R[2] * p[2], R[3] * p[0] + R[4] * p[1] + R[5] * p[2], R[6] * p[0] + R[7] * p[1] + R[8] * p[2]]
  const v = h.v.map(at)
  const faces = h.faces.map((f) => { const n = turn(f.n); return { idx: f.idx, n, d: dot(n, v[f.idx[0]]) } })
  const round = h.round && { axis: turn(h.round.axis), rings: h.round.rings.map((q) => ({ c: at(q.c), r: q.r })) }
  return { v, faces, edges: h.edges, dirs: h.dirs.map(turn), c: at(h.c), round }
}

// The box round a hull, or a sphere ({ c, r }).
export function boundOf(s) {
  if (s.r !== undefined && !s.v) return { min: [s.c[0] - s.r, s.c[1] - s.r, s.c[2] - s.r], max: [s.c[0] + s.r, s.c[1] + s.r, s.c[2] + s.r] }
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (const p of s.v) for (let i = 0; i < 3; i++) { if (p[i] < min[i]) min[i] = p[i]; if (p[i] > max[i]) max[i] = p[i] }
  return { min, max }
}

// --- contacts ----------------------------------------------------------------

/**
 * Where two solids touch (each a hull or a sphere { c, r }): contacts
 * pushed onto `out`, each { p, n, depth, r } with n pushing `a` out of `b`
 * (r: a's radius when a is a sphere, for its rolling). Returns how many.
 */
export function touch(a, b, out) {
  const before = out.length
  const sa = !a.v, sb = !b.v
  if (sa && sb) sphereSphere(a, b, out)
  else if (sa) sphereHull(a, b, out, 1)
  else if (sb) {
    const k = out.length
    sphereHull(b, a, out, -1)
    for (let i = k; i < out.length; i++) out[i].r = 0
  } else hullHull(a, b, out)
  return out.length - before
}

/**
 * A solid against the plane n.x = d (n its outward normal, the solid on
 * neither side of it is pushed out along n): the floor, n = [0, 0, 1].
 */
export function touchPlane(s, n, d, out) {
  if (!s.v) {
    const depth = d + s.r - dot(n, s.c)
    if (depth > 0) out.push({ p: [s.c[0] - n[0] * s.r, s.c[1] - n[1] * s.r, s.c[2] - n[2] * s.r], n, depth, r: s.r })
    return
  }
  if (s.round) {
    const pts = roundExtremes(s.round, n)
    if (pts) {
      for (const p of pts) { const depth = d - dot(n, p); if (depth > 0) out.push({ p, n, depth, r: 0 }) }
      return
    }
  }
  const found = []
  for (const p of s.v) { const depth = d - dot(n, p); if (depth > 0) found.push({ p, n, depth, r: 0 }) }
  for (const c of fewest(found, n)) out.push(c)
}

// The points of a round hull's circles furthest along -n, or null when its
// circles face n (it stands flat on a face, touching at its corners).
function roundExtremes({ axis, rings }, n) {
  const an = dot(axis, n)
  const u = [n[0] - an * axis[0], n[1] - an * axis[1], n[2] - an * axis[2]]
  const l = Math.sqrt(dot(u, u))
  if (l < 0.02) return null
  return rings.map(({ c, r }) => [c[0] - (r * u[0]) / l, c[1] - (r * u[1]) / l, c[2] - (r * u[2]) / l])
}

function sphereSphere(a, b, out) {
  const d = sub(a.c, b.c)
  const l = Math.sqrt(dot(d, d))
  const depth = a.r + b.r - l
  if (depth <= 0) return
  const n = l > 1e-9 ? [d[0] / l, d[1] / l, d[2] / l] : [0, 0, 1]
  out.push({ p: [a.c[0] - n[0] * a.r, a.c[1] - n[1] * a.r, a.c[2] - n[2] * a.r], n, depth, r: a.r })
}

// A sphere s against a hull h; sign 1: n pushes the sphere out, -1: the hull.
function sphereHull(s, h, out, sign) {
  const c = s.c
  let inside = true, least = null
  let best = null, bestD = Infinity
  for (const f of h.faces) {
    const above = dot(f.n, c) - f.d
    if (above > s.r) return
    if (above > 0) {
      inside = false
      // the nearest point of this face: on it, or on one of its edges
      const q = [c[0] - above * f.n[0], c[1] - above * f.n[1], c[2] - above * f.n[2]]
      let on = true
      for (let i = 0; i < f.idx.length; i++) {
        const A = h.v[f.idx[i]], B = h.v[f.idx[(i + 1) % f.idx.length]]
        if (dot(cross(sub(B, A), f.n), sub(q, A)) > 0) { on = false; break }
      }
      if (on) { if (above < bestD) { bestD = above; best = q } continue }
      for (let i = 0; i < f.idx.length; i++) {
        const A = h.v[f.idx[i]], B = h.v[f.idx[(i + 1) % f.idx.length]]
        const p = closestOnSegment(A, B, c)
        const d = sub(c, p), dd = Math.sqrt(dot(d, d))
        if (dd < bestD) { bestD = dd; best = p }
      }
    } else if (!least || -above < least.depth) least = { depth: -above, n: f.n }
  }
  let n, depth, p
  if (inside) {
    n = least.n; depth = s.r + least.depth
    p = [c[0] + n[0] * least.depth, c[1] + n[1] * least.depth, c[2] + n[2] * least.depth]
  } else {
    if (bestD >= s.r) return
    const d = sub(c, best)
    n = bestD > 1e-9 ? [d[0] / bestD, d[1] / bestD, d[2] / bestD] : [0, 0, 1]
    depth = s.r - bestD
    p = best
  }
  if (sign > 0) out.push({ p: [c[0] - n[0] * s.r, c[1] - n[1] * s.r, c[2] - n[2] * s.r], n, depth, r: s.r })
  else out.push({ p, n: [-n[0], -n[1], -n[2]], depth, r: 0 })
}

function hullHull(a, b, out) {
  const fa = faceQuery(a, b)
  if (fa.s > 0) return
  const fb = faceQuery(b, a)
  if (fb.s > 0) return
  // Against a round hull, its many faces' normals already sample the ways
  // out closely, and its edges' directions are many (a bottle's 70, against
  // another's, 4,900 axes each of every vertex): their crosses are tried
  // only when the faces find no contact.
  const round = a.round || b.round
  let e = round ? null : edgeQuery(a, b)
  if (e && e.s > 0) return
  // a face unless an edge pair is clearly the shallower way out, and not
  // nearly along that face's normal (a round base's rim edges on a slope)
  const onB = fb.s > fa.s + 1e-6
  const face = onB ? fb.s : fa.s
  const fn = onB ? b.faces[fb.f].n : a.faces[fa.f].n
  if (e?.axis && e.s > face + 0.0002 && Math.abs(dot(e.axis, fn)) < 0.98) return edgeContact(a, b, e, out)
  const k = onB ? faceContact(b, fb.f, a, out, 1) : faceContact(a, fa.f, b, out, -1)
  if (k) return
  // overlapping, but no corner inside the face (a sliver): across the edges,
  // never deeper than the face finds them (merely touching, not at all)
  if (face > -1e-9) return
  e ??= edgeQuery(a, b)
  if (e.s <= 0 && e.axis) edgeContact(a, b, { ...e, s: Math.max(e.s, face) }, out)
}

// The face of a that b reaches least far past: { s (its separation, < 0
// overlapping), f }.
function faceQuery(a, b) {
  let s = -Infinity, best = -1
  for (let i = 0; i < a.faces.length; i++) {
    const f = a.faces[i]
    let lo = Infinity
    for (const p of b.v) { const x = f.n[0] * p[0] + f.n[1] * p[1] + f.n[2] * p[2]; if (x < lo) lo = x }
    const si = lo - f.d
    if (si > s) { s = si; best = i; if (s > 0) break }
  }
  return { s, f: best }
}

// The pair of edge directions across which they overlap least.
function edgeQuery(a, b) {
  let s = -Infinity, axis = null, ia = -1, ib = -1
  const ca = a.c, cb = b.c
  for (let i = 0; i < a.dirs.length; i++) {
    const da = a.dirs[i]
    for (let j = 0; j < b.dirs.length; j++) {
      let n = cross(da, b.dirs[j])
      const l = Math.sqrt(dot(n, n))
      if (l < 1e-5) continue
      n = [n[0] / l, n[1] / l, n[2] / l]
      if (n[0] * (cb[0] - ca[0]) + n[1] * (cb[1] - ca[1]) + n[2] * (cb[2] - ca[2]) < 0) n = [-n[0], -n[1], -n[2]]
      let hiA = -Infinity, loB = Infinity
      for (const p of a.v) { const x = n[0] * p[0] + n[1] * p[1] + n[2] * p[2]; if (x > hiA) hiA = x }
      for (const p of b.v) { const x = n[0] * p[0] + n[1] * p[1] + n[2] * p[2]; if (x < loB) loB = x }
      const si = loB - hiA
      if (si > s) { s = si; axis = n; ia = i; ib = j; if (s > 0) return { s } }
    }
  }
  return { s, axis, ia, ib }
}

// Two edges crossing: the point between them. The axis points from a to b.
function edgeContact(a, b, { s, axis, ia, ib }, out) {
  const pick = (h, k, sign) => {
    let best = null, bv = -Infinity
    for (const e of h.edges) {
      if (e.dir !== k) continue
      const p = h.v[e.a], q = h.v[e.b]
      const x = sign * (dot(axis, p) + dot(axis, q))
      if (x > bv) { bv = x; best = [p, q] }
    }
    return best
  }
  const [p1, q1] = pick(a, ia, 1), [p2, q2] = pick(b, ib, -1)
  const [x1, x2] = closestBetween(p1, q1, p2, q2)
  out.push({ p: mid(x1, x2), n: [-axis[0], -axis[1], -axis[2]], depth: -s, r: 0 })
}

// Face f of `ref` against `inc`: inc's touching face clipped to it, each
// corner below it a contact; sign 1, the contacts push inc out along f's
// normal (a is inc); -1, they push ref out against it (a is ref).
function faceContact(ref, fi, inc, out, sign) {
  const f = ref.faces[fi], n = f.n
  // a round one meets a flat face where its circles do; where they reach
  // past the face (a bottle lying across a box's edge), as its corners do
  const round = inc.round ? roundExtremes(inc.round, n) : null
  if (round) { const k = faceContactAt(ref, f, round, out, sign, true); if (k) return k }
  let g = null, least = Infinity
  for (const h of inc.faces) { const x = dot(h.n, n); if (x < least) { least = x; g = h } }
  return faceContactAt(ref, f, g.idx.map((i) => inc.v[i]), out, sign)
}

// The points (a polygon) clipped to face f, each below it a contact.
function faceContactAt(ref, f, pts, out, sign, open = false) {
  const n = f.n
  for (let i = 0; i < f.idx.length && pts.length; i++) {
    const A = ref.v[f.idx[i]], B = ref.v[f.idx[(i + 1) % f.idx.length]]
    const side = cross(sub(B, A), n)
    pts = clip(pts, side, dot(side, A), open)
  }
  const found = []
  const m = sign > 0 ? n : [-n[0], -n[1], -n[2]]
  for (const p of pts) {
    const depth = f.d - dot(n, p)
    if (depth <= 0) continue
    found.push({ p: [p[0] + (n[0] * depth) / 2, p[1] + (n[1] * depth) / 2, p[2] + (n[2] * depth) / 2], n: m, depth, r: 0 })
  }
  const kept = fewest(found, n)
  for (const c of kept) out.push(c)
  return kept.length
}

// A face's contacts cut to at most four that span it: the furthest each way
// across it. Each contact is a spring, so a round base's twenty corners on
// the floor would be twenty times as stiff as one, more than a substep can follow.
function fewest(cs, n) {
  if (cs.length <= 4) return cs
  const t = Math.abs(n[0]) < 0.6 ? [1, 0, 0] : [0, 1, 0]
  const u = unit(cross(n, t)), v = cross(n, u)
  const pick = new Set()
  for (const [w, sgn] of [[u, 1], [u, -1], [v, 1], [v, -1]]) {
    let best = null, bv = -Infinity
    for (const c of cs) { const x = sgn * dot(w, c.p); if (x > bv) { bv = x; best = c } }
    pick.add(best)
  }
  return [...pick]
}

// A polygon cut to the side n.x <= d.
// `open`: a line of points (a round one's), not a closed polygon.
function clip(pts, n, d, open = false) {
  const out = []
  const last = open ? pts.length - 1 : pts.length
  for (let i = 0; i < last; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length]
    const dp = dot(n, p) - d, dq = dot(n, q) - d
    if (dp <= 0) out.push(p)
    if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)) {
      const t = dp / (dp - dq)
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t])
    }
  }
  if (open && pts.length && dot(n, pts[last]) - d <= 0) out.push(pts[last])
  return out
}

function closestOnSegment(A, B, P) {
  const ab = sub(B, A)
  const l = dot(ab, ab)
  let t = l > 1e-18 ? dot(sub(P, A), ab) / l : 0
  t = t < 0 ? 0 : t > 1 ? 1 : t
  return [A[0] + ab[0] * t, A[1] + ab[1] * t, A[2] + ab[2] * t]
}

// The nearest points of segments p1q1 and p2q2.
function closestBetween(p1, q1, p2, q2) {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2)
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r)
  const c = dot(d1, r), b = dot(d1, d2)
  const den = a * e - b * b
  let s = den > 1e-18 ? (b * f - c * e) / den : 0
  s = s < 0 ? 0 : s > 1 ? 1 : s
  let t = e > 1e-18 ? (b * s + f) / e : 0
  if (t < 0) { t = 0; s = a > 1e-18 ? -c / a : 0 } else if (t > 1) { t = 1; s = a > 1e-18 ? (b - c) / a : 0 }
  s = s < 0 ? 0 : s > 1 ? 1 : s
  return [[p1[0] + d1[0] * s, p1[1] + d1[1] * s, p1[2] + d1[2] * s], [p2[0] + d2[0] * t, p2[1] + d2[1] * t, p2[2] + d2[2] * t]]
}

function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
function mid(a, b) { return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2] }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
function unit(a) { const l = Math.sqrt(dot(a, a)); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 1] }
