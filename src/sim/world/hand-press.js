// The board's push buttons as a hand on screen presses them, wherever it
// does: the buttons under the view, the ones drawn on the 3D board, CodeX's
// keys on the keyboard. A tap can go down and up at once, faster than any
// finger on a real button: it stays down HOLD_US at least, so a program that
// looks at the button now and then (`while not buttons.is_pressed(0):
// sleep(0.05)`) sees it. Between two presses the button is up GAP_US at least,
// so quick taps, up to ten a second, are seen as separate ones too: a press
// that comes sooner cuts the last tap's hold short and goes down after the gap.
// Both are in simulated time, so at any speed, and a tap made while the
// program is paused is still down for the steps after it.
export const HOLD_US = 150000
export const GAP_US = 50000

export class HandPress {
  constructor(world, device) {
    this.world = world
    this.device = device
    this.buttons = new Map()   // n -> { held, down, at, next }
    world.onTick(() => { for (const n of this.buttons.keys()) this._settle(n) })
  }

  press(n, down) {
    // held: by the hand. down: on the board, since `at`. next: a press waiting for the gap.
    let b = this.buttons.get(n)
    if (!b) this.buttons.set(n, b = { held: false, down: false, at: -Infinity, next: false })
    if (down === b.held) return
    b.held = down
    if (down) {
      // Again while the last tap is still held for it: up now, unless it has
      // only just gone down (two taps while paused, say, are one).
      if (b.down && this.world.timeUs - b.at >= GAP_US) this._set(n, b, false)
      b.next = !b.down
    }
    this._settle(n)
  }

  _settle(n) {
    const b = this.buttons.get(n)
    const past = this.world.timeUs - b.at
    if (b.next && past >= GAP_US) {
      b.next = false
      this._set(n, b, true)
    } else if (b.down && !b.held && past >= HOLD_US) this._set(n, b, false)
  }

  _set(n, b, down) {
    b.down = down
    b.at = this.world.timeUs
    this.device.press(n, down)
  }
}
