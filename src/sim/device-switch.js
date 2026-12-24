// One device for the app: a DeviceTarget (docs/device-targets.md) that is
// either the board (whatever kind the page was opened with: the USB board, or
// the loopback in tests) or the simulator, and passes on the events of
// whichever is in use, so the rest of the app does not care which it is.
import { EVENTS } from '../device/device-target.js'

export class DeviceSwitch extends EventTarget {
  constructor(board, sim) {
    super()
    this.board = board
    this.sim = sim
    this.active = board
    for (const backend of [board, sim]) {
      for (const type of EVENTS) {
        backend.addEventListener(type, (e) => {
          // A board plugged in while simulating takes over: it is what the
          // student is holding.
          if (backend === board && backend !== this.active && type === 'device' && e.detail?.targetId) {
            this.sim.disconnect()
            this.active = board
          }
          if (backend === this.active) this.dispatchEvent(new CustomEvent(type, { detail: e.detail }))
        })
      }
    }
  }

  get simulating() { return this.active === this.sim && this.sim.isConnected }
  get kind() { return this.active.kind }
  get supported() { return this.board.supported }
  get isConnected() { return this.active.isConnected }
  get targetId() { return this.active.targetId }
  get target() { return this.active.target }
  get state() { return this.active.state }
  get firmware() { return this.active.firmware }

  async connect() {
    if (this.simulating) await this.sim.disconnect()
    this.active = this.board
    return this.board.connect()
  }

  async autoConnect() {
    return this.board.autoConnect?.() ?? false
  }

  async simulate(targetId) {
    if (this.board.isConnected) await this.board.disconnect()
    this.active = this.sim
    return this.sim.connect(targetId)
  }

  disconnect() { return this.active.disconnect() }
  run(source, opts) { return this.active.run(source, opts) }
  stop(opts) { return this.active.stop(opts) }
  sendRaw(data) { return this.active.sendRaw(data) }
  writeFile(name, contents) { return this.active.writeFile(name, contents) }
  // The board's files: optional members, null or false where a kind has none.
  listFiles() { return this.active.listFiles?.() ?? Promise.resolve(null) }
  readFile(name) { return this.active.readFile?.(name) ?? Promise.resolve(null) }
  renameFile(from, to) { return this.active.renameFile?.(from, to) ?? Promise.resolve(false) }
  deleteFile(name) { return this.active.deleteFile?.(name) ?? Promise.resolve(false) }
  // The SD card's files ({ in, files }), where a board has a slot the page can read: the simulator's CodeAIR.
  listSd() { return this.active.listSd?.() ?? Promise.resolve(null) }
  readSd(name) { return this.active.readSd?.(name) ?? Promise.resolve(null) }
  deleteSd(name) { return this.active.deleteSd?.(name) ?? Promise.resolve(false) }
}
