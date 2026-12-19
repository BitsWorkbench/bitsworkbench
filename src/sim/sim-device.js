// A simulated board: a DeviceTarget (docs/device-targets.md) of kind 'sim',
// which the app treats as one more device. Beyond the interface, connect()
// takes the board to simulate, and its own event 'line' gives the program's
// line while paused ({ line }, null when it runs on).
import { State, registerDeviceKind } from '../device/device-target.js'
import { t, language } from '../i18n/index.js'
import { getTarget } from '../device/targets.js'
import { KINDS, ROOMS, MUSIC } from './kinds.js'
import { FLIGHT } from 'virtual:sim-flight'
import { browserCanSimulate, simulatorVm } from './support.js'
import { Describer } from './describe.js'
import { Speaker } from './sound.js'
import { reloadIfStale } from '../ui/new-build.js'
import { ConsoleFilter } from '../device/console-filter.js'
import { crlf } from './crlf.js'
import { PROP_KINDS, PROP_TILES, MAX_PROPS, newProp, cleanProp, startsBoard } from './props.js'
import { loadWorking, saveWorking } from './props-store.js'

const enc = new TextEncoder()

export class SimDevice extends EventTarget {
  constructor() {
    super()
    this.kind = 'sim'
    this.isSimulator = true
    this.state = State.OFFLINE
    this.targetId = null
    this.firmware = null
    this.busy = false
    this.worker = null
    this.view = null
    this.viewHost = null
    this.cameraMode = 'rotate'     // view/camera-rig.js CAMERA_MODES
    this.cameraOpts = {}           // and where it starts: { turn } for chase
    this.props = loadWorking()     // the props in the room (src/sim/props.js), as the student left them
    this.mission = false           // the room is a mission's (setCourse): changes to it are not kept
    this.placed = []               // and as the world placed them (world/props.js)
    this.courseAt = { x: 0, y: 0, z: 0 }   // where props are measured from in this room
    this.room = null               // a room from kinds.js ROOMS; null: the board's own
    this.supported = 'WebAssembly' in globalThis && typeof Worker !== 'undefined'
    // The program's output, as a board's would reach the page: the embedded
    // data pipe's records out (no acks: nothing here waits for them), then
    // CR LF line endings.
    this._pipe = new ConsoleFilter(null, {
      ack: false,
      debugger: false,
      onRecord: (record) => this.dispatchEvent(new CustomEvent('pipe', { detail: record })),
      onProgress: (p) => this.dispatchEvent(new CustomEvent('pipe-progress', { detail: p })),
    })
    this._crlf = crlf()
  }

  get isConnected() {
    return !!this.worker
  }

  get target() {
    return getTarget(this.targetId)
  }

  // CodeAIR needs a build with its flight library (sim/tools/flight-library.mjs).
  static canSimulate(targetId) {
    const kind = KINDS[targetId]
    return !!kind && (!kind.needsFlight || FLIGHT) && browserCanSimulate()
  }

  // Why a board cannot be simulated: [title, detail].
  static whyNot(targetId) {
    if (!browserCanSimulate()) return [t('sim.browserTitle'), t('sim.browserDetail')]
    const device = getTarget(targetId)?.name ?? t('sim.thatDevice')
    if (KINDS[targetId]?.needsFlight) return [t('sim.flightComingTitle', { device }), t('sim.flightComingDetail')]
    return [t('sim.cannotTitle', { device }), t(FLIGHT ? 'sim.noneYetDetail' : 'sim.noneYetDetailNoFlight')]
  }

  // Where the picture goes; set before connect.
  attachView(host) {
    this.viewHost = host
  }

  async connect(targetId = 'codebot') {
    if (this.worker) return true
    if (!SimDevice.canSimulate(targetId)) {
      this._notice('warn', ...SimDevice.whyNot(targetId))
      return false
    }
    this._setState(State.CONNECTING, t('sim.starting'))
    const assetsBase = new URL('sim-assets/', document.baseURI).href
    this.worker = new Worker(new URL('./runtime/worker.js', import.meta.url), { type: 'module' })
    this.worker.onmessage = (e) => this._onMessage(e.data)
    this.worker.onerror = async (e) => {
      console.error(e)
      // A worker whose script would not load, on a page a deploy left behind:
      // the page reloads onto the new build instead.
      if (!e.message && (await reloadIfStale())) return
      this._notice('error', t('sim.stoppedTitle'), e.message || t('sim.stoppedDetail'))
    }
    this.targetId = targetId
    const kind = KINDS[targetId]
    const room = kind.view === '3d' ? (this.room ?? kind.env) : kind.env
    const ready = new Promise((resolve) => (this._ready = resolve))
    this.worker.postMessage({ t: 'init', kind: targetId, env: room, assetsBase, props: this.props, vm: simulatorVm(), sdIn: this._sdIn ?? true, sdFiles: this._sdFiles ?? null })
    this.speaker = new Speaker()
    this._roomMusic(room)

    // A click on the board names parts: the `pick` event, { detail: names },
    // the part under it first (view.js partsAt).
    const onPick = (names) => this.dispatchEvent(new CustomEvent('pick', { detail: names }))
    try {
      await this._openView(kind, room, assetsBase, onPick)
    } catch (err) {
      // No WebGL (turned off, or a machine without a GPU that allows it): the
      // view cannot be drawn, so say so rather than starting forever.
      console.error(err)
      await this.disconnect()
      this._notice('warn', t('sim.noViewTitle'), t('sim.noViewDetail'))
      return false
    }
    if (this.view) {
      const keys = kind.view === 'codex'
        ? t('sim.keysCodex')
        : t('sim.keys3d')
      this.describer = new Describer(this.viewHost, this.view.focusEl, t('sim.viewLabel', { device: this.target?.name, keys }))
    }
    const snap = await ready
    for (const d of snap.devices) await this.view?.addDevice(d)
    this.view?.setProps?.(this.placed)
    this.view?.push(snap)

    this.firmware = { version: 'simulator', date: '' }
    this.dispatchEvent(new CustomEvent('device', { detail: { targetId, target: this.target } }))
    this._setState(State.READY, t('sim.ready'))
    this._prompt()
    return true
  }

  async _openView(kind, room, assetsBase, onPick) {
    // The student turning the camera 45 degrees: a mission journey can ask for it (the `orbit` event).
    const onOrbit = () => this.dispatchEvent(new CustomEvent('orbit'))
    if (this.viewHost) {
      if (kind.view === 'codex') {
        // CodeX is held over the showroom's floor; the view presses its keys and turns it
        const [{ SimView }, { CODEX_KEYS }] = await Promise.all([import('./view/view.js'), import('./view/codex-figure.js')])
        this.view = new SimView(this.viewHost, { assetsBase, onPick, onOrbit, buttons: { keys: CODEX_KEYS, fullScreen: true, onButton: (n, down) => this.press(n, down), onOrient: (q) => this.orient(q) } })
        await this.view.loadRoom(kind.room).catch((err) => console.warn('room', err))
      } else {
        // a robot in a room: a click on its buttons presses them; the arrow
        // keys stay the camera's
        const { SimView } = await import('./view/view.js')
        // CodeAIR a hand can take, and its ranger card (view/handles.js)
        const hand = kind.view === '3d' && this.targetId === 'codeair'
          ? { hold: (pose) => this.hold(pose), release: () => this.release(), card: (c) => this.setCard(c) }
          : null
        // the props a student places, by hand while the props panel is open
        const propHand = {
          select: (id) => this.dispatchEvent(new CustomEvent('prop-picked', { detail: id })),
          edit: (id, patch, done) => this.updateProp(id, patch, { done }),
          remove: (id) => this.removeProp(id),
        }
        this.view = new SimView(this.viewHost, { assetsBase, onPick, onOrbit, hand, propHand, buttons: { keys: {}, onButton: (n, down) => this.press(n, down) } })
        this.view.setCamera(this.cameraMode, this.cameraOpts)
        await this.view.loadRoom(room).catch((err) => console.warn('room', err))
      }
    }
  }

  async disconnect() {
    this.worker?.terminate()
    this.worker = null
    // Its drive goes with it: main.py, and asks still on their way.
    this._source = null
    for (const answer of this._drive?.values() ?? []) answer(null)
    this._drive?.clear()
    this.view?.dispose()
    this.view = null
    this.describer?.dispose()
    this.describer = null
    this.speaker?.close()
    this.speaker = null
    this.setMusic(null)
    this.targetId = null
    this.busy = false
    // A program held when the simulator closed is gone with it.
    this._held = false
    this.dispatchEvent(new CustomEvent('device', { detail: { targetId: null, target: null } }))
    this._setState(State.OFFLINE, t('sim.closed'))
  }

  // stepFirst: pause at the program's first line, to step it by line.
  async run(source, { stepFirst = false } = {}) {
    if (!this.worker) return false
    if (this.state === State.RUNNING) {
      await this.stop()
    }
    this._source = source             // the board's program, run again after a reset
    // A program's output starts on a line of its own, not after the prompt.
    if (this._atPrompt) this._emitText('\r\n')
    this._atPrompt = false
    this._pipe.reset()                // a record the last program left part way is gone with it
    this._post({ t: 'run', source, stepFirst })
    // A new program starts running, not held, until the engine says otherwise.
    this._held = false
    this._setState(State.RUNNING, t('sim.running'))
    return true
  }

  // hard: cut the program off at once, with no time to clean up (as a reset
  // does; a CodeAIR does not land first)
  async stop({ hard = false } = {}) {
    if (!this.worker || this.state !== State.RUNNING) return true
    const done = new Promise((r) => (this._stopped = r))
    this._post({ t: 'stop', hard })
    await done
    return true
  }

  // Save a file on the simulated board's drive; programs run after can open it.
  async writeFile(name, contents) {
    if (!this.worker) return false
    const saved = new Promise((r) => ((this._saved ??= new Map()).set(name, r)))
    this._post({ t: 'file', name, contents })
    await saved
    return true
  }

  // The simulated board's files, for the file browser (docs/device-targets.md):
  // main.py, the last program it ran, then the student's files at the top of
  // its drive. Not while a program runs, as on a board.
  async listFiles() {
    if (!this.worker || this.state === State.RUNNING) return null
    const files = (await this._askDrive({ op: 'list' })) ?? []
    const main = this._source == null ? [] : [{ name: 'main.py', dir: false, size: enc.encode(this._source).length }]
    return [...main, ...files.map((f) => ({ ...f, dir: false }))]
  }

  async readFile(name) {
    if (!this.worker || this.state === State.RUNNING) return null
    if (name === 'main.py') return this._source == null ? null : enc.encode(this._source)
    return this._askDrive({ op: 'read', name })
  }

  async renameFile(from, to) {
    if (!this.worker || this.state === State.RUNNING) return false
    return !!(await this._askDrive({ op: 'rename', name: from, to }))
  }

  async deleteFile(name) {
    if (!this.worker || this.state === State.RUNNING) return false
    return !!(await this._askDrive({ op: 'remove', name }))
  }

  // The SD card in the slot (a CodeAIR's): { in, files: [{ name, size }] },
  // files by path under /sd, or null where the board has no slot. Not while
  // a program runs: it may be writing to the card.
  async listSd() {
    if (!this.worker || this.state === State.RUNNING || !KINDS[this.targetId]?.sd) return null
    const files = await this._askDrive({ op: 'sd-list' })
    return { in: files !== null, files: files ?? [] }
  }

  async readSd(name) {
    if (!this.worker || this.state === State.RUNNING) return null
    return this._askDrive({ op: 'sd-read', name })
  }

  async deleteSd(name) {
    if (!this.worker || this.state === State.RUNNING) return false
    return !!(await this._askDrive({ op: 'sd-remove', name }))
  }

  // Put an SD card in the slot, or take it out (a mission's `sim.sd`). What
  // is on it stays with it; `files` ({ path: bytes }) are put on it, each
  // replacing a file of its name.
  insertSd(inserted, files = null) {
    this._sdIn = !!inserted
    // kept for a new worker (another board and back), whose card starts empty
    if (files) this._sdFiles = { ...this._sdFiles, ...files }
    this._post({ t: 'sd', in: this._sdIn, ...(files ? { files } : {}) })
  }

  _askDrive(msg) {
    const id = (this._driveId = (this._driveId ?? 0) + 1)
    const answer = new Promise((r) => (this._drive ??= new Map()).set(id, r))
    this._post({ t: 'drive', id, ...msg })
    return answer
  }

  // Held still by pause or a step, while its program runs.
  get paused() { return this.state === State.RUNNING && !!this._held }
  pause() { this._post({ t: 'pause' }) }
  resume() { this._post({ t: 'resume' }) }
  step() { this._post({ t: 'step' }) }
  stepLine() { this._post({ t: 'stepLine' }) }
  setSpeed(value) {
    this.speed = value
    this._pace = null
    this._post({ t: 'speed', value })
  }
  press(n, down) {
    if (n === 'reset') return this._reset(down)
    // Which button, for a mission's `runs` check with `pressed`.
    if (down) this.dispatchEvent(new CustomEvent('button', { detail: n }))
    this._post({ t: 'input', what: 'button', n, down })
  }

  // The board's reset button (CodeAIR's, CodeX's): held, the board is held
  // in reset, its program stopped and everything it drives off; let go, it
  // starts again and runs its program from the top, as a board runs the
  // program saved on it, wherever it is. Presses run in turn.
  _reset(down) {
    this._resetting = (this._resetting ?? Promise.resolve()).then(async () => {
      if (down) {
        await this.stop({ hard: true })
        this._post({ t: 'input', what: 'reset', down: true })
      } else {
        this._post({ t: 'input', what: 'reset', down: false })
        if (this._source != null) await this.run(this._source)
      }
    })
    return this._resetting
  }
  orient(q) { this._post({ t: 'input', what: 'orient', q }) }
  // The light on CodeX's sensor, in lux: the program reads it, and the view lights the scene to match.
  setLight(lux) {
    this._post({ t: 'input', what: 'light', lux })
    this.view?.setLight?.(lux)
  }
  // CodeAIR in a hand (world/codeair.js hold): a pose it follows, any of
  // { x, y, z, heading, roll, pitch }; release lets go.
  hold(pose) { this._post({ t: 'input', what: 'hold', pose }) }
  release() { this._post({ t: 'input', what: 'release' }) }
  // The ranger card: { x, y, z, q: [w, x, y, z] }, or null to take it out.
  setCard(card) { this._post({ t: 'input', what: 'card', card }) }
  reset() { this._post({ t: 'reset' }) }
  // A room with only this line course (an id from world/courses.js), or
  // nothing; the robot starts again on it. A mission's sim names one
  // (src/learn/pack.js): the room is then the mission's, and nothing done in
  // it is kept, so the student's own props are there again after a reload,
  // or at once with ownRoom().
  setCourse(id) {
    this.mission = true
    // as a new room does: even a running program is stopped for it
    this.setProps(id && PROP_KINDS[id]?.course ? [newProp(id)] : [], { restart: true, move: true })
    this.dispatchEvent(new CustomEvent('place'))
  }

  /** The student's own props back in the room (after a mission's), kept again from here. */
  ownRoom() {
    if (!this.mission) return
    this.mission = false
    this.setProps(loadWorking(), { restart: true, keep: false })
  }

  /** The line course laid (its kind's id), or null. */
  get course() {
    return this.props.find((p) => PROP_KINDS[p.kind]?.course)?.kind ?? null
  }

  // The props in the room (src/sim/props.js records): kept in the browser,
  // and laid by the world. `restart`: the board starts again where they put
  // it (on a line course, a helipad), unless a program runs. The `props`
  // event tells the panel.
  setProps(list, { restart = false, keep = true, move = false } = {}) {
    this.props = list.map(cleanProp).filter(Boolean).slice(0, MAX_PROPS)
    const kept = keep && !this.mission ? saveWorking(this.props) : true
    this._post({ t: 'props', props: this.props, restart, move })
    this.dispatchEvent(new CustomEvent('props', { detail: this.props }))
    if (!kept) this.dispatchEvent(new Event('props-unsaved'))
  }

  /**
   * A prop of this kind, put where the camera looks (a line course where
   * the room lays one, if none is laid yet). Returns its record. A line
   * course for a CodeBot, a helipad for a CodeAIR, starts it there.
   */
  addProp(tile) {
    const k = PROP_KINDS[PROP_TILES[tile]?.kind]
    if (!k || this.props.length >= MAX_PROPS) return null
    let [x, y, yaw] = [0, 0, 0]
    const firstCourse = k.course && !this.course
    const d = this.lastFrame?.devices[0]
    if (!firstCourse && d) {
      // in front of the board, where it would meet it; from where props are measured
      const ahead = 0.4 + (k.model ? 0.1 : k.course ? 1.4 : (k.size[0] ?? 0.3) / 2)
      x = d.x + ahead * Math.cos(d.heading) - this.courseAt.x
      y = d.y + ahead * Math.sin(d.heading) - this.courseAt.y
      // facing the board: a hoop to fly through, a card's face toward it
      if (!k.course) yaw = Math.atan2(Math.sin(d.heading - (k.card ? Math.PI / 2 : 0)), Math.cos(d.heading - (k.card ? Math.PI / 2 : 0)))
    }
    const p = newProp(tile, x, y, yaw)
    // the first line course for a CodeBot, helipad for a CodeAIR: it starts there
    const starts = startsBoard(p) === this.targetId && !this.props.some((q) => startsBoard(q) === this.targetId)
    this.setProps([...this.props, p], { restart: starts })
    return p
  }

  /** Change a prop: any of { x, y, yaw, size, color } and a card's { tilt, image, text, font, textColor, textBg } ('' takes one away). `done`: the end of a drag (until then the browser is not written). */
  updateProp(id, patch, { done = true } = {}) {
    const list = this.props.map((p) => {
      if (p.id !== id) return p
      const q = { ...p }
      for (const f of ['x', 'y', 'yaw', 'size', 'color', 'tilt', 'image', 'text', 'font', 'textColor', 'textBg', 'immovable']) if (patch[f] !== undefined) q[f] = patch[f]
      // a mass cleared (null): its kind's again
      if (patch.mass === null) delete q.mass
      else if (patch.mass !== undefined) q.mass = patch.mass
      return q
    })
    this.setProps(list, { keep: done })
  }

  removeProp(id) {
    this.setProps(this.props.filter((p) => p.id !== id))
    this.dispatchEvent(new CustomEvent('prop-picked', { detail: null }))
  }

  /** The same prop again, a little to the side. Returns its record. */
  duplicateProp(id) {
    const p = this.props.find((q) => q.id === id)
    if (!p || this.props.length >= MAX_PROPS) return null
    const copy = { ...p, ...newProp(p.kind, p.x + 0.15, p.y - 0.15, p.yaw), size: [...p.size] }
    for (const f of ['color', 'tilt', 'image', 'text', 'font', 'textColor', 'textBg']) if (p[f] !== undefined) copy[f] = p[f]
    this.setProps([...this.props, copy])
    return copy
  }

  /** Placing props by hand on or off, and the prop picked. */
  placeProps(on, picked = null) {
    this.view?.placeProps?.(on, picked)
  }
  // Move a 3D board to another room (an id from kinds.js ROOMS); it starts
  // again at the room's start, on the course if one is laid.
  // Either fires `place`, for the panel's room and course to follow (a mission's `sim` sets them).
  setRoom(id) {
    if (!ROOMS[id]) return
    this.room = id
    this.dispatchEvent(new CustomEvent('place'))
    if (!this.worker || KINDS[this.targetId]?.view !== '3d') return
    this._post({ t: 'room', env: id })
    this.view?.loadRoom(id).catch((err) => console.warn('room', err))
    this._roomMusic(id)
  }
  // A room's music track (kinds.js MUSIC), or none.
  _roomMusic(id) {
    const m = MUSIC[id]
    this.setMusic(m ? new URL(m.file, new URL('sim-assets/', document.baseURI)).href : null, m ? t(m.credit) : null)
  }
  // Play a music track (a URL; null for none) on the music bus, looped, with
  // its credit. The settings panel shows the Music slider and the credit
  // while there is one ('music' event).
  setMusic(url, credit = null) {
    if ((this.music ?? null) === (url ?? null)) return
    this.music = url ?? null
    this.musicCredit = url ? credit : null
    this.speaker?.music(this.music)
    this.dispatchEvent(new CustomEvent('music', { detail: { url: this.music, credit: this.musicCredit } }))
  }
  // The room a 3D board is in, as a sentence names it; null for CodeX.
  _roomName() {
    const kind = KINDS[this.targetId]
    return kind?.view === '3d' ? ROOMS[this.room ?? kind.env]?.toLocaleLowerCase(language) : null
  }

  // A camera, at its home (again: back to its home). The bar's menu follows.
  // `opts` ({ turn }, camera-rig.js): left out, the same mode keeps its own
  // (back to its home), and another mode has none.
  setCamera(mode, opts) {
    this.cameraOpts = opts ?? (mode === this.cameraMode ? this.cameraOpts : {})
    this.cameraMode = mode
    this.view?.setCamera(mode, this.cameraOpts)
    this.dispatchEvent(new CustomEvent('camera', { detail: mode }))
  }

  // The terminal: Ctrl-C stops a program; between programs, a live REPL.
  sendRaw(data) {
    const text = typeof data === 'string' ? data : new TextDecoder('latin1').decode(data)
    this._atPrompt = false
    this._post({ t: 'stdin', text })
  }

  /**
   * The `>>>` prompt, as a board shows it, so the terminal ends where typing
   * starts. Only the prompt: the REPL itself starts at the first key
   * (engine.js), so it never races a program that is about to run.
   */
  _prompt() {
    this._emitText('>>> ')
    this._atPrompt = true
  }

  _post(m) {
    this.worker?.postMessage(m)
  }

  _onMessage(m) {
    switch (m.t) {
      // vm: which MicroPython build runs ('jspi' or 'asyncify'), for support.
      case 'ready': this.placed = m.props; this.courseAt = m.at ?? this.courseAt; this.vm = m.vm; this._ready?.(m.snapshot); break
      // The props as placed; with `moved`, the robot back at its start (a new
      // room, a line course laid): the camera goes with it, at the frame that
      // follows (the worker's first there; frames still on their way from the
      // old room come before).
      case 'props':
        this.placed = m.props
        this.courseAt = m.at ?? this.courseAt
        this.view?.setProps?.(m.props)
        if (m.moved) this._moved = true
        this.dispatchEvent(new CustomEvent('props-placed', { detail: m.props }))
        break
      case 'frame': {
        this.view?.push(m.snapshot)
        if (this._moved) { this._moved = false; this.view?.setCamera?.(this.cameraMode, this.cameraOpts); this.dispatchEvent(new Event('restarted')) }
        this.describer?.frame(m.snapshot, this._roomName())
        this.lastFrame = m.snapshot
        // For a mission's checks of what the board shows (`pixel`).
        this.dispatchEvent(new CustomEvent('frame', { detail: m.snapshot }))
        this.speaker?.frame(m.snapshot.devices[0])
        this._measurePace(m.snapshot.t)
        break
      }
      case 'screen': this.view?.screen?.(m.px); break
      // CodeAIR's camera.take(): its frame drawn here, at the drone's pose
      // then (view.js capture); none, and the worker takes the floor's
      case 'camera': {
        let px = null
        try { px = this.view?.capture?.(m) ?? null } catch (err) { console.warn('camera', err) }
        this.worker?.postMessage({ t: 'camera', id: m.id, px }, px ? [px.buffer] : [])
        break
      }
      case 'saved': this._saved?.get(m.name)?.(); this._saved?.delete(m.name); break
      case 'drive': this._drive?.get(m.id)?.(m.value); this._drive?.delete(m.id); break
      case 'output': {
        const shown = this._crlf(this._pipe.push(m.bytes))
        if (shown.length) this.dispatchEvent(new CustomEvent('data', { detail: shown }))
        break
      }
      case 'state':
        // paused, simulated time stands still, and so does the sound
        this.speaker?.hold(m.state === 'paused')
        this._pace = null
        this.slow = false
        this._held = m.state === 'paused'
        this.view?.hold?.(this._held)
        if (m.state === 'paused') this._setState(State.RUNNING, m.line ? t('sim.pausedAt', { line: m.line }) : t('sim.paused'))
        else if (m.state === 'running') this._setState(State.RUNNING, t('sim.running'))
        this._line(m.state === 'paused' ? m.line : null)
        break
      case 'done': {
        const r = m.result
        this.speaker?.hold(false)
        this._held = false
        this.view?.hold?.(false)
        this.slow = false
        this._line(null)
        this._stopped?.()
        this._stopped = null
        if (r.error) {
          this.dispatchEvent(new CustomEvent('program-error', { detail: r.error }))
          this._setState(State.READY, t('sim.stoppedWithError'))
        } else if (r.stopped) {
          this._emitText(`\r\n\x1b[90m${t('sim.stopped')}\x1b[0m\r\n`)
          this._setState(State.READY, t('sim.stoppedReady'))
        } else {
          this._emitText(`\r\n\x1b[90m${t('sim.finished')}\x1b[0m\r\n`)
          this._setState(State.READY, t('sim.finished'))
        }
        this._prompt()
        break
      }
      case 'error':
        console.error(m.message)
        this._notice('error', t('sim.problemTitle'), m.message.split('\n')[0])
        break
    }
  }

  // The pace: simulated seconds a wall second, over each second of frames.
  // A machine that cannot keep up never shortens the world's steps: the
  // simulation runs slower than real time instead, and the status says so.
  _measurePace(simUs) {
    const now = performance.now()
    const p = (this._pace ??= { wall: now, sim: simUs })
    if (now - p.wall < 1000) return
    this.pace = (simUs - p.sim) / 1000 / (now - p.wall)
    this._pace = { wall: now, sim: simUs }
    if (this.state !== State.RUNNING || this._held) return
    const slow = this.pace < 0.85 * (this.speed ?? 1)
    if (slow === !!this.slow) return
    this.slow = slow
    this._setState(State.RUNNING, slow ? t('sim.runningSlow', { percent: Math.round((100 * this.pace) / (this.speed ?? 1)) }) : t('sim.running'))
  }

  _line(line) {
    this.dispatchEvent(new CustomEvent('line', { detail: { line } }))
  }

  _emitText(s) {
    this.dispatchEvent(new CustomEvent('data', { detail: enc.encode(s) }))
  }

  _setState(state, message) {
    this.state = state
    this.dispatchEvent(new CustomEvent('state', { detail: { state, message } }))
  }

  _notice(kind, title, detail) {
    this.dispatchEvent(new CustomEvent('notice', { detail: { kind, title, detail } }))
  }
}

registerDeviceKind('sim', () => new SimDevice(), { label: t('kind.sim') })
