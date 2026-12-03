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
  mount: { forward: 0.0231, left: 0.0001, up: 0.0057 },
}

/** The camera's field of view in degrees, across (`h`) and front to back (`v`), from its diagonal over a 4:3 sensor. */
export function fieldOfView(cam = CAMERA) {
  const t = Math.tan((cam.diagonalDeg * Math.PI) / 360) / Math.hypot(cam.width, cam.height)
  const deg = (half) => (Math.atan(half) * 360) / Math.PI
  return { h: deg(t * cam.width), v: deg(t * cam.height) }
}
