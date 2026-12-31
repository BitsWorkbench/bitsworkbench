// What lies flat over a room's floor, drawn over it and never into it.
//
// A room's floor has layers of its own (the gym's court paint lies 1 mm over
// its wood), and a depth buffer cannot tell apart surfaces a fraction of a
// millimeter apart once they are a few meters off, least of all seen low and
// on a phone: they flicker through each other in stripes. So a flat prop lies
// FLAT_LIFT up, clear of the paint, each one over another a little higher,
// and is drawn nearer the camera than it is by a depth bias as well, which
// keeps it in front where millimeters no longer tell. Only the picture moves:
// the world's floor, wheels and sensors are where they were.

import * as THREE from 'three'
import { CARD_THICK } from './card-mesh.js'

// Over the floor's own paint (the gym's court, 1 mm up).
export const FLAT_LIFT = 0.002
// Each flat prop over the last, up to FLAT_LAYERS of them; past that they
// share the top layer.
export const FLAT_EACH = 0.0004
export const FLAT_LAYERS = 6
// A board's soft shadow: over the top of the highest flat prop, a card lying
// flat (CARD_THICK) or a course's tape (1 mm over its mat) included.
export const SHADOW_Y = FLAT_LIFT + FLAT_LAYERS * FLAT_EACH + Math.max(CARD_THICK, 0.001) + 0.0005

// The height a flat prop lies at, by its place among the flat props.
export function flatLift(layer) {
  return FLAT_LIFT + Math.min(layer, FLAT_LAYERS) * FLAT_EACH
}

// How much nearer the camera each is drawn than it lies, in steps: a room's
// paint over its floor, a flat prop over that, what is painted on a prop
// (a course's tape), a board's shadow over all of them.
export const PAINT = 1, PROP = 2, ON_PROP = 3, SHADOW = 4

// Draw `m` `nearer` steps nearer the camera than it lies.
export function overFloor(m, nearer = PROP) {
  m.polygonOffset = true
  m.polygonOffsetFactor = -nearer
  m.polygonOffsetUnits = -nearer
  return m
}

// A room's paint over its floor (the gym's court): a mesh with no height,
// a little over the floor (paint is a millimeter or so up; the floor itself
// at 0). Drawn a step nearer, so the floor does not show through it.
export function paintRoom(room) {
  room.updateMatrixWorld(true)
  const box = new THREE.Box3()
  room.traverse((o) => {
    if (!o.isMesh) return
    box.setFromObject(o)
    if (box.max.y - box.min.y > 0.0001 || box.min.y < 0.0005 || box.min.y > 0.01) return
    for (const m of [o.material].flat()) overFloor(m, PAINT)
  })
}
