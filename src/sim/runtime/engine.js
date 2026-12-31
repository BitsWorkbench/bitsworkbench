// The simulation engine: a world, and MicroPython running a program on the
// world's simulated time. It runs anywhere a module runs (a Web Worker, Node).
//
// How the program and the world share time (sim/DESIGN.md, section 1):
// - every `hookPeriod` backward branches the VM charges `usPerBranch` each to
//   the world, as the bytecodes would take on the device;
// - a device call (reading a sensor) charges what it costs on the device;
// - sleeping advances the world;
// - every ~16 ms of simulated or wall time the VM suspends (JSPI), and the
//   engine paces against the wall clock, hands the caller a frame, and lets
//   messages in (pause, step, stop).
//
// Each run gets a fresh VM, as the device soft-reboots before each program.
import { encodePing, PING_REPLY as PING_REPLY_TEXT } from '../../device/data-pipe.js'

const FRAME_MS = 16
// The most the student's files on the simulated drive may hold, in bytes:
// about what a board's drive has free. A file a program writes that would
// take it past this is not kept (a program that logs forever cannot fill
// the page's memory).
export const DRIVE_CAP = 1024 * 1024
// The most the simulated SD card keeps, in bytes: room for a mission's
// flight logs and pictures, not a card's gigabytes (the page holds it).
export const SD_CAP = 8 * 1024 * 1024
const PING = encodePing()
const PING_REPLY = [...new TextEncoder().encode(PING_REPLY_TEXT)]

export class Engine {
  // opts:
  //   loadMicroPython  the loader from micropython.mjs
  //   wasmUrl          where micropython.wasm is (browser; Node finds it)
  //   world            a World
  //   bridge           (engine) => the `_sim` module object the shims call
  //   stopGraceUs      simulated time a stopped program has to clean up
  //   files            { 'botcore.py': source, ... } put on the VM's path
  //   drive            { 'sounds/welcome.mp3': text, ... } on the board's own drive, as it ships
  //   speed            simulated seconds per wall second; Infinity = flat out
  //   usPerBranch      simulated microseconds charged per backward branch
  //   hookPeriod       branches between charges
  //   onOutput(bytes)  program output (Uint8Array)
  //   onFrame()        called at each suspension, at most every FRAME_MS wall
  //   onState(state, line)  'running' | 'paused' | 'idle', and the program's
  //                    line when paused (with `trace`)
  //   trace            report main.py's lines, for stepping by line (stepLine)
  //   lockstep, member  a Lockstep (lockstep.js) and this world's place on it:
  //                    several engines on one timeline (Node). Their VMs share
  //                    one JS realm, so each must come from its own copy of
  //                    micropython.mjs, and the engine swaps the globals the
  //                    port keeps its proxies in (REALM) as VMs take turns.
  constructor(opts) {
    this.o = opts
    this.world = opts.world
    this.userFiles = {}            // the student's files at the top of the board's drive (text or bytes), on every VM
    // The SD card in the slot (a CodeAIR's): whether one is in, and its files
    // by path under /sd (bytes). On a VM only while a program has it mounted.
    this.sd = { in: true, files: {} }
    this._sdFS = null              // the file system of the VM the card is mounted on, if any
    this._lines = []               // lines typed while a program runs, for its input() (typed)
    this._serialIn = []            // bytes for the program's sys.stdin (_answerPings)
    this._typing = ''
    this.speed = opts.speed ?? 1
    this.usPerBranch = opts.usPerBranch ?? 5   // an ESP32-S2 at 240 MHz; to be measured
    this.hookPeriod = opts.hookPeriod ?? 1000
    this.paused = false
    this.stepPending = false
    this.lineStepPending = false
    this.line = null          // main.py's line now (with `trace`)
    this.stopRequested = false
    this.running = false
    // held: the program waits on the page for something the world needs no
    // time to make (a camera frame drawn); its bytecodes are not charged
    this.held = false
    this.mp = null
    this._resume = null
    this._wake = null
    this._outBuf = []
    this._lastFrameWall = 0
  }

  now() {
    return globalThis.performance.now()
  }

  // --- time ------------------------------------------------------------------

  // Charge simulated time with no suspension (device calls, branch counts).
  charge(us) {
    if (us > 0) this.world.advance(us)
  }

  // The program waits on the page (a camera frame drawn): its bytecodes cost
  // no simulated time until release(). The VM counts branches in batches of
  // hookPeriod, so release() also drops the count it has run up while
  // waiting, which would otherwise be charged at the next batch: the wait is
  // free however long the page took. (The few branches before hold() since
  // the last batch go with it, as they would at any batch that came mid-wait.)
  hold() { this.held = true }

  release() {
    this.held = false
    this.mp?._module?._sim_set_hook_period?.(this.hookPeriod)
  }

  _shouldYield() {
    if (this._interruptDue() || this.paused || this.stepPending) return true
    if (this.now() - this._lastYieldWall >= FRAME_MS) return true
    if (isFinite(this.speed) && this.world.timeUs - this._lastYieldSim >= FRAME_MS * 1000 * this.speed) return true
    if (this.o.lockstep && this.world.timeUs >= this.o.lockstep.horizonUs) return true
    return false
  }

  // Suspended: other VMs in this realm may run until it resumes.
  async _yield() {
    if (!this.o.lockstep) return this._turn()
    this._leaveRealm()
    try {
      return await this._turn()
    } finally {
      this._enterRealm()
    }
  }

  _leaveRealm() {
    if (this.mp) this.mp.realm = Object.fromEntries(REALM.map((k) => [k, globalThis[k]]))
  }

  _enterRealm() {
    if (this.mp?.realm) Object.assign(globalThis, this.mp.realm)
  }

  // Pace, report, take messages.
  async _turn() {
    this._flushOutput()
    if (this._interruptDue()) return this._interrupt()
    if (this.stepPending) { this.stepPending = false; this.paused = true }
    if (this.paused) {
      this._frame(true)
      this.o.onState?.('paused', this.line)
      while (this.paused && !this.stopRequested) await new Promise((r) => (this._resume = r))
      this._resume = null
      if (this._interruptDue()) return this._interrupt()
      this.o.onState?.('running')
      this._rebase()
    }
    if (isFinite(this.speed)) {
      const due = this._wall0 + (this.world.timeUs - this._sim0) / 1000 / this.speed
      const ahead = due - this.now()
      if (ahead > 1) {
        await new Promise((r) => {
          const id = setTimeout(r, ahead)
          this._wake = () => { clearTimeout(id); r() }
        })
        this._wake = null
      } else {
        if (ahead < -250) this._rebase()      // fell behind (a slow machine): do not sprint to catch up
        await macrotask()
      }
    } else {
      await macrotask()
    }
    if (this.o.lockstep) await this.o.lockstep.wait(this.o.member)
    if (this._interruptDue()) return this._interrupt()
    this._lastYieldWall = this.now()
    this._lastYieldSim = this.world.timeUs
    this._frame(false)
  }

  async _delay(us) {
    // In frame-sized pieces, so the picture keeps moving through a long sleep.
    let left = us
    do {
      let piece = isFinite(this.speed) ? Math.min(left, FRAME_MS * 1000 * this.speed) : left
      if (this.o.lockstep) piece = Math.min(piece, Math.max(0, this.o.lockstep.horizonUs - this.world.timeUs))
      this.charge(piece)
      left -= piece
      this._raised = false
      await this._yield()
    } while (left > 0 && !this._raised)
  }

  _rebase() {
    this._wall0 = this.now()
    this._sim0 = this.world.timeUs
  }

  _frame(force) {
    const t = this.now()
    if (force || t - this._lastFrameWall >= FRAME_MS) {
      this._lastFrameWall = t
      this.o.onFrame?.()
    }
  }

  // A stop raises KeyboardInterrupt in the program at the next suspension,
  // once. A device whose program cleans up after it (CodeAIR lands, from a
  // `with recorder:` block) gets `stopGraceUs` of simulated time to finish;
  // after that, or at a second stop, it is raised at every suspension, and a
  // program that still carries on is cut off.
  _interruptDue() {
    if (!this.stopRequested) return false
    if (!this._interrupts || this._stopAgain) return true
    return this.world.timeUs - this._firstInterruptUs >= (this.o.stopGraceUs ?? 0)
  }

  _interrupt() {
    this.mp._module._mp_sched_keyboard_interrupt()
    this._raised = true
    this._interrupts = (this._interrupts ?? 0) + 1
    if (this._interrupts === 1) this._firstInterruptUs = this.world.timeUs
    else if (this._interrupts === 2) this._stopAt = this.now()
    if (this._interrupts > 3 && this.now() - this._stopAt > 300) {
      this._abandon?.()
      return new Promise(() => {})        // never resumes; the VM is dropped
    }
  }

  // --- output ------------------------------------------------------------------

  // Output from the device itself, not the program's print (a board's
  // console, say): it goes out with the program's.
  write(bytes) {
    this._out(bytes)
  }

  _out(bytes) {
    this._answerPings(bytes)
    this._outBuf.push(bytes)
    if (this._outBuf.length > 256) this._flushOutput()
  }

  // The embedded data pipe's ping (src/device/data-pipe.js): C0 DE CA FE 01 00 00 00
  // asks whether a host is listening, and the board reads "OK\r" back from its
  // serial input within a few milliseconds. The page always listens, so the
  // board answers itself here, at once, where the program can read it.
  _answerPings(bytes) {
    for (const b of bytes) {
      this._ping = b === PING[this._ping ?? 0] ? (this._ping ?? 0) + 1 : b === PING[0] ? 1 : 0
      if (this._ping === PING.length) {
        this._ping = 0
        this._serialIn.push(...PING_REPLY)
      }
    }
  }

  _flushOutput() {
    if (!this._outBuf.length) return
    let n = 0
    for (const b of this._outBuf) n += b.length
    const all = new Uint8Array(n)
    let o = 0
    for (const b of this._outBuf) { all.set(b, o); o += b.length }
    this._outBuf = []
    this.o.onOutput?.(all)
  }

  // --- running -------------------------------------------------------------------

  async _newVM() {
    const out = (b) => this._out(b)
    const mp = await this.o.loadMicroPython({
      url: this.o.wasmUrl,
      stdout: out, stderr: out, linebuffer: false,
      // sys.stdin: what the page sends the board's serial port (a ping's reply), a byte at a time
      stdin: () => (this._serialIn.length ? this._serialIn.shift() : null),
      heapsize: 512 * 1024,
    })
    const M = mp._module
    if (this.o.lockstep && globalThis.Module !== M) throw new Error('another VM ran while this one loaded')
    // A VM that has been replaced (a stopped program that would not stop, a
    // REPL command cut off by Run) must never touch the world again: at its
    // next suspension it stops for good, and the garbage collector has it.
    const gen = (this.gen = (this.gen ?? 0) + 1)
    const live = () => gen === this.gen
    const never = () => new Promise(() => {})
    M.sim = {
      charge: (n) => {
        if (!live()) return 1
        if (!this.held) this.charge(n * this.usPerBranch)
        return this._shouldYield() ? 1 : 0
      },
      advance: (us) => { if (live()) this.charge(us) },
      yield: () => (live() ? this._yield() : never()),
      delay: (us) => (live() ? this._delay(us) : never()),
      ticksUs: () => this.world.timeUs,
      timeMs: () => this.world.epochMs + this.world.timeUs / 1000,
      // A new line of main.py (with `trace`): 1 pauses there.
      line: (n) => {
        if (!live()) return 0
        this.line = n
        if (!this.lineStepPending) return 0
        this.lineStepPending = false
        this.paused = true
        return 1
      },
    }
    M._sim_set_hook_period(this.hookPeriod)
    try { mp.FS.mkdir('/lib') } catch { /* exists */ }
    for (const [name, src] of Object.entries(this.o.files ?? {})) {
      const dir = name.includes('/') ? '/lib/' + name.slice(0, name.lastIndexOf('/')) : null
      if (dir) mp.FS.mkdirTree(dir)
      mp.FS.writeFile('/lib/' + name, src)
    }
    // The board's own files, then the student's (which may replace them, as on a board).
    for (const [name, src] of Object.entries(this.o.drive ?? {})) {
      if (name.includes('/')) mp.FS.mkdirTree('/' + name.slice(0, name.lastIndexOf('/')))
      mp.FS.writeFile('/' + name, src)
    }
    for (const [name, src] of Object.entries(this.userFiles)) mp.FS.writeFile('/' + name, src)
    const bridge = this.o.bridge(this)
    const guarded = {}
    for (const [k, f] of Object.entries(bridge)) {
      guarded[k] = (...a) => (live() ? f(...a) : 0)
    }
    mp.registerJsModule('_sim', guarded)
    // The SD card, for the simulated sdcardio and storage: mounted, its files
    // are on the VM under /sd; unmounted or at the run's end, what the program
    // left there goes back on the card.
    mp.registerJsModule('_simsd', {
      present: () => (live() && this.sd.in ? 1 : 0),
      mount: () => (live() ? this._mountSd() : 0),
      umount: () => { if (live()) this.unmountSd() },
    })
    // The console, for a running program's input(): the lines typed at the
    // terminal (typed()), taken one at a time.
    mp.registerJsModule('_simin', {
      ready: () => (live() && this._lines.length ? 1 : 0),
      take: () => (live() ? (this._lines.shift() ?? '') : ''),
      // bytes waiting on sys.stdin (supervisor.runtime.serial_bytes_available)
      serial: () => (live() ? this._serialIn.length : 0),
    })
    if (this.o.lockstep) mp.realm = Object.fromEntries(REALM.map((k) => [k, globalThis[k]]))
    return mp
  }

  // Run a program to its end (or a stop). Resolves { ok, error, stopped }.
  // stepFirst (with `trace`): pause at its first line, to step from there.
  async run(source, { seed, stepFirst = false } = {}) {
    if (this.running) throw new Error('already running')
    this.running = true
    this.stopRequested = false
    this.held = false
    this.paused = false
    this.stepPending = false
    this.lineStepPending = !!stepFirst
    this.line = null
    this._interrupts = 0
    this._stopAgain = false
    this.replVM = null
    this._replPending = 0
    this._lines = []             // lines typed while it runs, for input()
    this._serialIn = []          // bytes for sys.stdin
    this._ping = 0
    this._typing = ''            // the line being typed
    try {
      this.unmountSd()               // mounted at the terminal: what it wrote stays on the card
      this.mp = await this._newVM()
      // What the drive held as this run began: _keepDrive keeps what the program changed of it.
      this._put = { ...this.userFiles }
      this._enterRealm()
      this.mp.FS.writeFile('/main.py', source)
      this.mp.runPython(`import random\nrandom.seed(${(seed ?? 0) >>> 0})\ndel random`)
    } catch (e) {
      this.running = false       // it never started: the next run may
      throw e
    }
    this._rebase()
    this._lastYieldWall = this.now()
    this._lastYieldSim = this.world.timeUs
    this.o.onState?.('running')
    const abandoned = new Promise((r) => (this._abandon = () => r('abandoned')))
    let result
    try {
      const how = await Promise.race([
        this.mp.runPythonAsync(this.o.trace ? RUN_MAIN_TRACED : RUN_MAIN).then(() => 'done'),
        abandoned,
      ])
      result = how === 'abandoned' ? { ok: false, stopped: true } : { ok: true }
    } catch (e) {
      const text = String(e?.message ?? e)
      const stopped = /KeyboardInterrupt/.test(text)
      result = { ok: false, stopped, error: stopped ? null : parseTraceback(text) }
      if (!stopped) this._out(new TextEncoder().encode(cleanTraceback(text)))
    }
    this._flushOutput()
    this._keepDrive()
    this.unmountSd()
    this.running = false
    this.held = false
    this._abandon = null
    this.o.onFrame?.()
    this.o.onState?.('idle')
    return result
  }

  // The files a program left at the top of its drive stay there, as on a
  // board: what it wrote or changed is kept, and what it removed goes.
  // Only its own changes, against what the drive held as it began: a file
  // the page saved meanwhile (Run copying a companion while this program
  // still ran) stays as the page saved it. main.py is the program's own
  // (sim-device.js keeps it), and folders are the board's. A file that
  // would take the drive past DRIVE_CAP keeps the copy it had, if any.
  _keepDrive() {
    const fs = this.mp?.FS
    const put = this._put
    this._put = null
    if (!fs || !put) return
    let names
    try {
      names = fs.readdir('/')
    } catch {
      return
    }
    const now = {}
    for (const name of names) {
      if (name === '.' || name === '..' || name === 'main.py') continue
      try {
        if (fs.isFile(fs.stat('/' + name).mode)) now[name] = fs.readFile('/' + name)
      } catch {
        // gone as it was read
      }
    }
    const files = this.userFiles
    const untouched = (name) => files[name] === put[name]
    // Removed by the program, and not saved again by the page since.
    for (const name of Object.keys(put)) if (!(name in now) && untouched(name)) delete files[name]
    let used = 0
    for (const v of Object.values(files)) used += sizeOf(v)
    for (const name of Object.keys(now).sort()) {
      if (name in files && !untouched(name)) continue
      const bytes = now[name]
      const was = files[name]
      if (was != null && sameBytes(typeof was === 'string' ? new TextEncoder().encode(was) : was, bytes)) continue
      const grown = used - (was == null ? 0 : sizeOf(was)) + bytes.length
      if (grown > DRIVE_CAP) continue
      files[name] = bytes
      used = grown
    }
  }

  // Mount the card on /sd: its files and folders there, for the program to
  // open. 1 if mounted (or already), 0 with no card in the slot. Mounted on
  // another VM (the terminal's), what that one left goes on the card first.
  _mountSd() {
    if (!this.sd.in) return 0
    if (this._sdFS === this.mp.FS) return 1
    this.unmountSd()
    const fs = this.mp.FS
    layCard(fs, this.sd.files)
    this._sdFS = fs
    return 1
  }

  // What is under the mounted /sd now goes on the card: each file by its
  // path, an empty folder as its path and a slash. Files the program left as
  // they were are kept first; a changed or new file that would take the card
  // past SD_CAP keeps the copy it had, if that fits.
  _saveSd() {
    const fs = this._sdFS
    if (!fs) return
    const now = {}
    const walk = (dir, rel) => {
      let names
      try {
        names = fs.readdir(dir).filter((n) => n !== '.' && n !== '..')
      } catch {
        return
      }
      if (rel && !names.length) now[rel] = new Uint8Array(0)
      for (const name of names) {
        const path = `${dir}/${name}`
        try {
          const mode = fs.stat(path).mode
          if (fs.isDir(mode)) walk(path, rel + name + '/')
          else if (fs.isFile(mode)) now[rel + name] = fs.readFile(path)
        } catch {
          // gone as it was read
        }
      }
    }
    walk('/sd', '')
    const was = this.sd.files
    const same = (path) => was[path] != null && sameBytes(was[path], now[path])
    const files = {}
    let used = 0
    for (const path of Object.keys(now)) {
      if (!same(path)) continue
      files[path] = now[path]
      used += now[path].length
    }
    for (const path of Object.keys(now).sort()) {
      if (same(path)) continue
      let bytes = now[path]
      if (used + bytes.length > SD_CAP) bytes = was[path]
      if (!bytes || used + bytes.length > SD_CAP) continue
      files[path] = bytes
      used += bytes.length
    }
    this.sd.files = files
  }

  // Unmount the card: what is on /sd goes back on it, and /sd goes from the
  // VM it was mounted on. At a run's end, before the next run's VM, and
  // before the worker builds a new engine.
  unmountSd() {
    const fs = this._sdFS
    if (!fs) return
    this._saveSd()
    this._sdFS = null
    try {
      // a program that changed into /sd: out of it, so the folder can go
      if (fs.cwd() === '/sd' || fs.cwd().startsWith('/sd/')) fs.chdir('/')
    } catch {
      // the VM is gone
    }
    removeTree(fs, '/sd')
  }

  // The card's files: [{ name, size }] by path under /sd, or null with no card in.
  // Mounted at the terminal, the card is read as it is there now.
  sdFiles() {
    if (!this.sd.in) return null
    this._saveSd()
    return Object.entries(this.sd.files)
      .filter(([name]) => !name.endsWith('/'))
      .map(([name, v]) => ({ name, size: v.length }))
      .sort((a, b) => (a.name < b.name ? -1 : 1))
  }

  // A card file's bytes, or null if it is not there (or no card is in).
  readSd(name) {
    this._saveSd()
    const v = this.sd.in ? this.sd.files[name] : null
    return v == null ? null : v.slice()
  }

  // Put files on the card ({ path: bytes }), each replacing a file of its
  // name (a mission's `sim.sd.files`); mounted, under /sd as well.
  // Whatever is in a file's way goes: a file named as one of its folders,
  // and a folder of its own name with what is in it. A file that would take
  // the card past SD_CAP is not put, and its path is returned.
  putSd(files) {
    if (!this.sd.in) return []
    this._saveSd()
    const fs = this._sdFS
    const left = []
    for (const [path, bytes] of Object.entries(files)) {
      const parts = path.split('/')
      const ways = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/'))
      for (const k of Object.keys(this.sd.files)) {
        if (ways.includes(k) || ways.some((w) => k === w + '/') || k === path + '/' || k.startsWith(path + '/')) delete this.sd.files[k]
      }
      const used = Object.entries(this.sd.files).reduce((n, [k, v]) => n + (k === path ? 0 : v.length), 0)
      if (used + bytes.length > SD_CAP) {
        left.push(path)
        continue
      }
      this.sd.files[path] = bytes
    }
    // mounted: /sd on that VM made again from the card
    if (fs) {
      try {
        if (fs.cwd() === '/sd' || fs.cwd().startsWith('/sd/')) fs.chdir('/')
      } catch {
        // the VM is gone
      }
      removeTree(fs, '/sd')
      layCard(fs, this.sd.files)
    }
    return left
  }

  // Remove a card file; false if it is not there.
  removeSd(name) {
    this._saveSd()
    if (!this.sd.in || !(name in this.sd.files) || name.endsWith('/')) return false
    delete this.sd.files[name]
    // its folder stays, as on a card, when this was its last file
    const dir = name.includes('/') ? name.slice(0, name.lastIndexOf('/') + 1) : null
    if (dir && !Object.keys(this.sd.files).some((k) => k.startsWith(dir))) this.sd.files[dir] = new Uint8Array(0)
    try {
      this._sdFS?.unlink('/sd/' + name)
    } catch {
      // not on the terminal's VM
    }
    return true
  }

  // The student's files on the drive: [{ name, size }], by name.
  driveFiles() {
    return Object.entries(this.userFiles)
      .map(([name, v]) => ({ name, size: sizeOf(v) }))
      .sort((a, b) => (a.name < b.name ? -1 : 1))
  }

  // A drive file's bytes, or null if it is not there.
  readDrive(name) {
    const v = this.userFiles[driveKey(this.userFiles, name)]
    return v == null ? null : typeof v === 'string' ? new TextEncoder().encode(v) : v.slice()
  }

  // Save a file on the drive. As on a board's drive, capitals do not make
  // another file: Helpers.py written over helpers.py keeps the name it had.
  saveDrive(name, contents) {
    this.userFiles[driveKey(this.userFiles, name) ?? name] = contents
  }

  // Rename a drive file; false if it is not there, or another file has the
  // new name in any capitals.
  renameDrive(from, to) {
    const key = driveKey(this.userFiles, from)
    const other = driveKey(this.userFiles, to)
    if (key == null || (other != null && other !== key)) return false
    const v = this.userFiles[key]
    delete this.userFiles[key]
    this.userFiles[to] = v
    return true
  }

  // Remove a drive file; false if it is not there.
  removeDrive(name) {
    const key = driveKey(this.userFiles, name)
    if (key == null) return false
    delete this.userFiles[key]
    return true
  }

  // Keys typed at the terminal while a program runs: echoed as a board echoes
  // them, Backspace taking one back, and each line, at Enter, kept for the
  // program's input() (RUN_MAIN). Ctrl-C is the worker's (a stop).
  typed(text) {
    if (!this.running) return
    const enc = new TextEncoder()
    for (const ch of text) {
      if (ch === '\r' || ch === '\n') {
        this._lines.push(this._typing)
        this._typing = ''
        this._out(enc.encode('\r\n'))
      } else if (ch === '\x7f' || ch === '\b') {
        if (!this._typing) continue
        this._typing = [...this._typing].slice(0, -1).join('')
        this._out(enc.encode('\b \b'))
      } else if (ch >= ' ') {
        this._typing += ch
        this._out(enc.encode(ch))
      }
    }
    this._flushOutput()
  }

  // --- the REPL, between programs ------------------------------------------------

  get replBusy() {
    return (this._replPending ?? 0) > 0
  }

  // Characters typed at the terminal. A fresh VM starts at the first one, as
  // the device's REPL does after a program ends. Ctrl-C interrupts a command.
  async replInput(text) {
    if (this.running) return
    if (!this.replVM) {
      this._replStarting ??= (async () => {
        const mp = await this._newVM()
        mp.runPython(`import random\nrandom.seed(${Date.now() >>> 0})\ndel random`)
        // The terminal already shows the prompt (SimDevice): MicroPython's own banner and prompt are not shown again.
        this._flushOutput()
        mp.replInit()
        this._outBuf = []
        this.replVM = this.mp = mp
        this._flushOutput()
      })()
      try {
        await this._replStarting
      } finally {
        this._replStarting = null      // (did it not load, the next key tries again)
      }
    }
    for (const ch of text) {
      const code = ch.charCodeAt(0)
      if (code === 3 && this.replBusy) {
        this.stopRequested = true
        this._stopAt = this.now()
        this._resume?.()
        this._wake?.()
        continue
      }
      if (!this.replBusy) {
        this._rebase()
        this._lastYieldWall = this.now()
        this._lastYieldSim = this.world.timeUs
      }
      // Characters queue up behind a running command; the REPL is busy
      // until the last one is done. One at a time, each after the last has
      // been taken: MicroPython's line editor is not re-entrant, and a key
      // can be several characters at once (an arrow is ESC [ A). Handed in
      // together, the second began while the first was still in the VM: an
      // arrow printed a second prompt and a stray "[A", and history went to
      // the wrong line.
      this._replPending = (this._replPending ?? 0) + 1
      const vm = this.mp
      const done = () => {
        if (vm !== this.mp) return
        if (--this._replPending === 0) {
          this.stopRequested = false
          this._interrupts = 0
          this._stopAgain = false
        }
        this._flushOutput()
        this.o.onFrame?.()
      }
      this._replChain = (vm === this._replChainVM ? this._replChain : Promise.resolve())
        .then(() => (vm === this.mp ? vm.replProcessCharWithAsyncify(code) : null))
        .catch(() => {})
        .finally(done)
      this._replChainVM = vm
    }
    this._flushOutput()
  }

  stop() {
    if (!this.running) return
    if (this.stopRequested) this._stopAgain = true
    this.stopRequested = true
    this._stopAt = this.now()
    this._resume?.()
    this._wake?.()
  }

  pause() {
    this.paused = true
    this._wake?.()
  }

  resume() {
    this.paused = false
    this._resume?.()
  }

  step() {
    this.stepPending = true
    this.resume()
  }

  // Run on to the next line of main.py, and pause there (with `trace`).
  stepLine() {
    this.lineStepPending = true
    this.resume()
  }
}

// The name a drive file has, matched without regard to capitals (a board's drive is FAT), or null.
function driveKey(files, name) {
  if (name in files) return name
  const low = name.toLowerCase()
  return Object.keys(files).find((k) => k.toLowerCase() === low) ?? null
}

// Remove a folder and all under it from the VM's file system.
// The card's files and folders under /sd on a VM's file system.
function layCard(fs, files) {
  fs.mkdirTree('/sd')
  for (const [path, bytes] of Object.entries(files)) {
    const dir = path.endsWith('/') ? path.slice(0, -1) : path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : null
    if (dir) fs.mkdirTree('/sd/' + dir)
    if (!path.endsWith('/')) fs.writeFile('/sd/' + path, bytes)
  }
}

function removeTree(fs, dir) {
  let names
  try {
    names = fs.readdir(dir)
  } catch {
    return
  }
  for (const name of names) {
    if (name === '.' || name === '..') continue
    const path = `${dir}/${name}`
    try {
      if (fs.isDir(fs.stat(path).mode)) removeTree(fs, path)
      else fs.unlink(path)
    } catch {
      // gone already
    }
  }
  try {
    fs.rmdir(dir)
  } catch {
    // a program's cwd, or gone
  }
}

const sizeOf = (v) => (typeof v === 'string' ? new TextEncoder().encode(v).length : v.length)

function sameBytes(a, b) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

// The globals MicroPython's web port keeps its JS proxies in.
const REALM = ['Module', 'proxy_js_ref', 'proxy_js_ref_next', 'proxy_js_ref_map', 'proxy_js_map',
  'proxy_js_existing', 'pyProxyFinalizationRegistry']

// Run /main.py as __main__, as the device runs its program file. Its input()
// reads a line typed at the terminal: the prompt goes out, then it waits in
// short sleeps (the world and the output go on meanwhile) until a line comes.
const RUN_MAIN = `
def __run():
    import _simin, time
    def input(prompt=''):
        print(prompt, end='')
        while not _simin.ready():
            time.sleep(0.02)
        return _simin.take()
    with open('/main.py') as f:
        src = f.read()
    exec(compile(src, 'main.py', 'exec'), {'__name__': '__main__', 'input': input})
__run()
`
// The same, with main.py's lines reported (the trace is on for its frames only).
const RUN_MAIN_TRACED = RUN_MAIN.replace("    exec(", "    import _simtrace\n    _simtrace.on()\n    exec(")

// Python standing in for what is C on the board (time.sleep's checks), so a
// board's traceback has no frame of it.
const BOARD_C = /^\s+File "\/lib\/(time|_sleep_rules)\.py"/

// The traceback as the device would print it: without the frames of the
// runner above, nor of the simulator's stand-ins for the firmware's C.
export function cleanTraceback(text) {
  const lines = text.replace(/\r/g, '').split('\n')
  const kept = lines.filter((l) => !/^\s+File "<stdin>"/.test(l) && !BOARD_C.test(l))
  let s = kept.join('\n')
  if (!s.endsWith('\n')) s += '\n'
  return s.replace(/\n/g, '\r\n')
}

// { name, message, line } of the error the program raised.
export function parseTraceback(text) {
  const lines = text.replace(/\r/g, '').trim().split('\n')
  const last = lines[lines.length - 1] ?? ''
  const m = /^(\w+(?:\.\w+)*)(?::\s*(.*))?$/.exec(last.trim())
  let line = null
  for (const l of lines) {
    const f = /File "main\.py", line (\d+)/.exec(l)
    if (f) line = Number(f[1])
  }
  return { name: m?.[1] ?? 'Error', message: m?.[2] ?? last, line }
}

// A fresh macrotask (so messages get in), without setTimeout's clamping.
function macrotask() {
  return new Promise((resolve) => {
    const ch = new MessageChannel()
    ch.port1.onmessage = () => { ch.port1.close(); resolve() }
    ch.port2.postMessage(0)
  })
}
