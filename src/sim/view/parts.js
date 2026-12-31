/**
 * The named parts of a board's model, for a click on the simulated board:
 * which part it landed on, by the name the CAD gives it (the model's
 * `.parts.json`, written by sim/tools/build-models.mjs). A mission pack's
 * `pick` check asks for a part by that name (docs/mission-packs.md).
 *
 * The built model joins most parts into one mesh, so a part is found by
 * where the click lands: the smallest part's box around that point.
 */
import * as THREE from 'three'

export class Parts {
  /** `model`: the model as loaded (its scene); `boxes`: [{ name, min, max }] in its coordinates. */
  constructor(model, boxes) {
    this.model = model
    this.boxes = boxes.map((b) => ({ name: b.name, box: new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max)) }))
    const all = new THREE.Box3()
    this.boxes.forEach((b) => all.union(b.box))
    // A point on a part's surface may sit a hair outside its box.
    this.slack = all.isEmpty() ? 0 : all.getSize(new THREE.Vector3()).length() * 0.002
  }

  /**
   * The part a ray meets first, or null. The first hit inside a part counts:
   * a key's invisible press target (keys.js) stands a little proud of the
   * board, outside every part.
   */
  at(raycaster) {
    for (const hit of raycaster.intersectObject(this.model, true)) {
      const name = this.around(this.model.worldToLocal(hit.point.clone()))
      if (name) return name
    }
    return null
  }

  /** The smallest part whose box holds a point in the model's coordinates, or null. */
  around(point) {
    let best = null
    let bestVolume = Infinity
    for (const { name, box } of this.boxes) {
      if (!box.clone().expandByScalar(this.slack).containsPoint(point)) continue
      const s = box.getSize(new THREE.Vector3())
      const volume = (s.x + this.slack) * (s.y + this.slack) * (s.z + this.slack)
      if (volume < bestVolume) {
        best = name
        bestVolume = volume
      }
    }
    return best
  }

  /** Every part's box, in the coordinates of `space` (the model): [{ name, box, space }]. */
  pickables() {
    return this.boxes.map(({ name, box }) => ({ name, box, space: this.model }))
  }
}

/**
 * The parts too small on the page to tap whose target holds a tap at (x, y),
 * nearest first. A part narrower or shorter than `size` page pixels is tapped
 * anywhere in a `size` square around its centre (or its own box, where wider):
 * a NeoPixel on a phone is a few pixels across, smaller than a fingertip.
 * `boxes`: [{ name, x, y, w, h }] on the page.
 */
export function withinReach(boxes, x, y, size) {
  const near = []
  for (const b of boxes) {
    if (b.w >= size && b.h >= size) continue
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2
    const x0 = Math.min(b.x, cx - size / 2), x1 = Math.max(b.x + b.w, cx + size / 2)
    const y0 = Math.min(b.y, cy - size / 2), y1 = Math.max(b.y + b.h, cy + size / 2)
    if (x < x0 || x > x1 || y < y0 || y > y1) continue
    // How far the tap is from the part itself, then from its centre.
    const off = Math.hypot(Math.max(b.x - x, 0, x - b.x - b.w), Math.max(b.y - y, 0, y - b.y - b.h))
    near.push({ name: b.name, off, centre: Math.hypot(x - cx, y - cy) })
  }
  return near.sort((a, b) => a.off - b.off || a.centre - b.centre).map((n) => n.name)
}

/** A model's parts file, or [] when there is none (a click then names no part). */
export async function loadParts(url) {
  try {
    const res = await fetch(url)
    return res.ok ? await res.json() : []
  } catch {
    return []
  }
}
