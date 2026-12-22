// The board's push buttons as a hand on screen presses them, wherever it
// does: the buttons under the view, the ones drawn on the 3D board, CodeX's
// keys on the keyboard. A tap can go down and up at once, faster than any
// finger on a real button: it stays down HOLD_US at least, so a program that
// looks at the button now and then (`while not buttons.is_pressed(0):
// sleep(0.05)`) sees it. That is in simulated time, so at any speed, and a tap
// made while the program is paused is still down for the steps after it.
export const HOLD_US = 150000

export class HandPress {
  constructor(world, device) {
    this.world = world
    this.device = device
    this.since = new Map()    // the buttons down: n -> when each went down
    this.letGo = new Set()    // of those, the ones let go too soon, still to come up
    world.onTick(() => { for (const n of this.letGo) this._up(n) })
  }

  press(n, down) {
    if (down) {
      if (this.letGo.has(n)) this._up(n, true)   // pressed again before the last tap came up: a press of its own
      if (this.since.has(n)) return
      this.since.set(n, this.world.timeUs)
      this.device.press(n, true)
    } else if (this.since.has(n)) {
      this.letGo.add(n)
      this._up(n)
    }
  }

  // Up, once it has been down long enough (or `now`).
  _up(n, now = false) {
    if (!now && this.world.timeUs - this.since.get(n) < HOLD_US) return
    this.since.delete(n)
    this.letGo.delete(n)
    this.device.press(n, false)
  }
}
