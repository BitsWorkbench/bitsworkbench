// CodeX: a handheld with a 240x240 screen, six buttons, six red LEDs, four
// NeoPixels, a speaker, an accelerometer and a light sensor. No physics: the
// student holds it, so its orientation and the light are inputs.
//
// Orientation: a unit quaternion [w, x, y, z] turning the board's own frame
// into the room's. The board's frame: x to its right, y out of its face, z
// down the board (toward its bottom edge), the model's own axes. The room's:
// y up, so gravity is (0, -1, 0). [1, 0, 0, 0] is the board lying flat, face
// up. The silkscreen's axes are x (right), y (down the board) and z (out of
// the face): the frame's x, z and y.
//
// It starts UPRIGHT: stood on its bottom edge, its face toward the student
// (a quarter turn about its right-hand axis), as a student holds it to read
// the screen. Upright, the accelerometer reads +1 g on y.
import { Screen } from './screen.js'
import { Gfx } from './gfx.js'
import { sincos } from './fmath.js'
import { Radio } from './radio.js'
import { Infrared } from './infrared.js'

export const UPRIGHT = [Math.SQRT1_2, Math.SQRT1_2, 0, 0]

// Recorded sounds' ids start here; mixers' ids are 1000 and up (bridge/codex.js).
const CLIP_BASE = 2000

export class CodeX {
  constructor(env, rng, { id = 'codex' } = {}) {
    this.kind = 'codex'
    this.id = id
    this.rng = rng
    this.screen = new Screen(240, 240)
    this.gfx = new Gfx(this.screen)
    this.buttons = [false, false, false, false, false, false]   // U R D L A B
    this.fell = 0
    this.rose = 0
    this.ioOut = 0                 // the IO expander's outputs: LEDs from bit 2
    this.pixels = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]]
    this.brightness = 0            // backlight, percent
    this.orient = [...UPRIGHT]     // see the top of this file
    this.lux = 250
    this.volts = 4.1
    this.volume = 0
    this.voices = []               // { freq, wave, gate, glide }
    this.mixers = []               // [ { sample, level, start, loop } per voice ]
    this.i2s = { source: -1, mixer: -1 }
    this.clips = []                // recorded sounds, by id - CLIP_BASE: their names
    this.starts = 0                // counts plays, so the same sound played again starts again
    this.radio = new Radio(rng)
    this.infrared = new Infrared(rng)
  }

  step() {}

  // A program ended: sound stops; the screen and backlight stay as they were
  // (codex.py preserves the backlight), as do the LEDs and pixels.
  programEnded() {
    this.i2s = { source: -1, mixer: -1 }
    for (const v of this.voices) v.gate = false
  }

  // The reset button held down: the board is held in reset, its LEDs,
  // NeoPixels, sound and backlight off, until it is let go.
  holdReset(down) {
    this.resetHeld = down
    if (!down) return
    this.programEnded()
    this.ioOut = 0
    this.pixels = this.pixels.map(() => [0, 0, 0])
    this.brightness = 0
  }

  press(n, down) {
    if (down === this.buttons[n]) return
    this.buttons[n] = down
    if (down) this.fell |= 1 << n
    else this.rose |= 1 << n
  }

  // Bits low while pressed, as the buttons read on the IO expander.
  buttonBits() {
    let v = 0x3f
    this.buttons.forEach((b, i) => { if (b) v &= ~(1 << i) })
    return v
  }

  // Set the orientation: a quaternion [w, x, y, z] (see the top of this
  // file), made unit length here.
  setOrient(q) {
    const len = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3])
    if (!(len > 0)) return
    this.orient = q.map((v) => v / len)
  }

  // Turned from flat: the right edge `x` radians down, then the bottom edge
  // `y` radians down (about the board's own axes). For tests and setups.
  tilt(x, y) {
    const [sx, cx] = sincos(x / 2)
    const [sy, cy] = sincos(y / 2)
    // about the down-the-board axis (z) by -x, then about the right (x) by y
    this.setOrient(qmul([cx, 0, 0, -sx], [cy, sy, 0, 0]))
  }

  // The accelerometer's reading as the program sees it: 16384 per g, along
  // gravity, on the silkscreen's axes (x right, y down the board, z out of
  // the face): an axis pointing down reads +16384. Flat and face up:
  // (0, 0, -16384).
  gravity() {
    const [gx, gy, gz] = rotate(conj(this.orient), [0, -1, 0])
    const n = () => 40 * this.rng.normal()
    return [16384 * gx + n(), 16384 * gz + n(), 16384 * gy + n()]
  }

  // The sounds on the speaker now: { freq, wave, level } for each voice that
  // is connected and sounding.
  sounding() {
    if (this.volume <= 0) return []
    const out = []
    const add = (id, level) => {
      const v = this.voices[id]
      if (v && v.gate && v.freq > 0) out.push({ freq: v.freq, wave: v.wave, level: level * (this.volume / 100) })
    }
    if (this.i2s.source >= 0) add(this.i2s.source, 1)
    if (this.i2s.mixer >= 0) for (const m of this.mixers[this.i2s.mixer] ?? []) if (m.sample >= 0) add(m.sample, m.level)
    return out
  }

  // A recorded sound (an MP3 from the CodeX's sounds/ folder): its id for the
  // speaker. Ids from CLIP_BASE up, apart from the synthesised voices' ids.
  clip(name) {
    this.clips.push(name)
    return CLIP_BASE + this.clips.length - 1
  }

  isClip(id) {
    return id >= CLIP_BASE && id - CLIP_BASE < this.clips.length
  }

  // A play starting on the speaker or a mixer voice: a recorded sound gets a
  // new start, so the speaker plays it from the beginning.
  started(id) {
    return this.isClip(id) ? ++this.starts : 0
  }

  // The recorded sounds playing now: { name, start, level, loop }. The
  // speaker (src/sim/sound.js) plays each start once, and stops one that goes.
  playing() {
    if (this.volume <= 0) return []
    const out = []
    const add = (id, level, start, loop) => {
      if (this.isClip(id)) out.push({ name: this.clips[id - CLIP_BASE], start, level: level * (this.volume / 100), loop: !!loop })
    }
    if (this.i2s.source >= 0) add(this.i2s.source, 1, this.i2s.start, this.i2s.loop)
    if (this.i2s.mixer >= 0) for (const m of this.mixers[this.i2s.mixer] ?? []) if (m.sample >= 0) add(m.sample, m.level, m.start, m.loop)
    return out
  }

  snapshot() {
    return {
      id: this.id, kind: this.kind,
      leds: [0, 1, 2, 3, 4, 5].map((i) => !!((this.ioOut >> (i + 2)) & 1)),
      pixels: this.pixels.map((p) => [...p]),
      brightness: this.brightness,
      buttons: [...this.buttons], reset: !!this.resetHeld,
      sound: this.sounding(),
      clips: this.playing(),
      screenVersion: this.screen.version,
      orient: [...this.orient],
    }
  }
}

// Quaternions as [w, x, y, z].
function qmul(a, b) {
  return [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
  ]
}

function conj(q) {
  return [q[0], -q[1], -q[2], -q[3]]
}

// v turned by q.
function rotate(q, v) {
  const r = qmul(qmul(q, [0, ...v]), conj(q))
  return [r[1], r[2], r[3]]
}
