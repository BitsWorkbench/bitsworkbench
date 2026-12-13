// The simulator's worker: the world and MicroPython together, on simulated
// time. The page sends commands and gets frames, output and state back.
//
// in:  init { kind, env, assetsBase, seed, course, vm }   (vm: 'jspi' | 'asyncify')
//      course { course }   (lay a line course, world/courses.js; null takes it up)
//      room { env }        (move to another room; the course comes too)
//      run { source, seed, stepFirst } | stop | pause | resume | step | stepLine
//      speed { value } | input { what: 'button', n, down } | reset
//      stdin { text }   (keys typed at the terminal: the REPL between programs)
//      camera { id, px }   (a frame CodeAIR's camera asked for, drawn; px null if not)
// out: ready { snapshot, course, vm } | course { course } (its shape, to draw)
//      frame { snapshot } | output { bytes }
//      camera { id, w, h, gray, snapshot }   (draw this frame for CodeAIR's camera)
//      state { state, line } (line: main.py's, when paused) | done { result } | error { message }
import { loadMicroPython } from './mp/micropython.mjs'
import { Engine } from './engine.js'
import { World } from '../world/world.js'
import { Environment } from '../world/environment.js'
import { createDevice } from '../devices.js'
import { KINDS as BOARDS, driveFiles } from '../kinds.js'
import { sounds as CODEX_SOUNDS } from 'virtual:codex-sounds'
import { files as FLIGHT_FILES } from 'virtual:sim-flight'
import { BroadcastAir } from './broadcast-air.js'
import { layCourse, courseShape } from '../world/courses.js'
import { simAssetUrl } from '../asset-url.js'

// MicroPython: the JSPI build, bundled with this worker; or, where the page
// found no JSPI (src/sim/support.js), the Asyncify build, fetched only then.
let vm = { name: 'jspi', loadMicroPython, wasmUrl: new URL('./mp/micropython.wasm', import.meta.url).href }
async function useVm(which) {
  if (which !== 'asyncify') return
  const mod = await import('./mp-asyncify/micropython-asyncify.mjs')
  vm = {
    name: 'asyncify',
    loadMicroPython: mod.loadMicroPython,
    wasmUrl: new URL('./mp-asyncify/micropython-asyncify.wasm', import.meta.url).href,
  }
}
// The Python modules: the folders under python/ that the kind lists.
const PY = import.meta.glob('../python/**/*.py', { query: '?raw', import: 'default', eager: true })
function pythonFiles(kind) {
  const dirs = BOARDS[kind].python
  const files = {}
  for (const [p, src] of Object.entries(PY)) {
    const rel = p.split('/python/')[1]           // e.g. codex/codex_drivers/funcgen.py
    const top = rel.slice(0, rel.indexOf('/'))
    if (dirs.includes(top)) files[rel.slice(top.length + 1)] = src
  }
  // CodeAIR's flight library, fetched at build time (sim/tools/flight-library.mjs)
  if (BOARDS[kind].needsFlight) Object.assign(files, FLIGHT_FILES)
  return files
}

let world, device, engine, env, spawn, assetsBase, course = null
// The radio's link to the other boards (CodeX and CodeAIR have a radio).
const air = new BroadcastAir(() => world?.timeUs ?? 0)
let lastFrame = 0

const post = (msg, transfer) => self.postMessage(msg, transfer ?? [])

async function loadEnv(id, base) {
  if (!id || id === 'empty') return Environment.empty()
  const dir = `env/${id}/`
  const desc = await (await fetch(simAssetUrl(base, dir + 'world.json'))).json()
  const bmp = await createImageBitmap(await (await fetch(simAssetUrl(base, dir + desc.floor.image))).blob())
  const c = new OffscreenCanvas(bmp.width, bmp.height)
  const g = c.getContext('2d', { willReadFrequently: true })
  g.drawImage(bmp, 0, 0)
  const rgba = g.getImageData(0, 0, bmp.width, bmp.height).data
  const data = new Uint8Array(bmp.width * bmp.height)
  for (let i = 0; i < data.length; i++) data[i] = rgba[i * 4]
  return new Environment(desc, { ...desc.floor, width: bmp.width, height: bmp.height, data })
}

function build(kind, seed) {
  world = new World(env, { seed })
  device = world.add(createDevice(kind, env, world.rng.fork(), spawn))
  for (const part of [device.radio, device.infrared]) if (part) air.add(part)
  // CodeAIR's camera: the page draws each frame asked for (world/camera.js)
  if (device.camera) device.camera.onRequest = ({ id, w, h, gray, snapshot }) => post({ t: 'camera', id, w, h, gray, snapshot })
  // The files saved on the board's drive stay on it through a move or a reset:
  // the page sends a file again only when it changes.
  const saved = engine?.userFiles
  engine = new Engine({
    loadMicroPython: vm.loadMicroPython, wasmUrl: vm.wasmUrl, world, files: pythonFiles(kind), drive: driveFiles(kind, CODEX_SOUNDS),
    bridge: device.bridge,
    stopGraceUs: device.stopGraceUs,
    speed: engine?.speed ?? 1,
    trace: true,                  // main.py's lines, for stepping by line
    // as the program wrote it: the page takes out the data pipe's records, then mends line endings (sim-device.js)
    onOutput: (bytes) => post({ t: 'output', bytes }, [bytes.buffer]),
    onFrame: () => frame(true),
    onState: (state, line) => post({ t: 'state', state, line: line ?? null }),
  })
  if (saved) engine.userFiles = saved
}

// A room or course message: the board at its start there.
async function place(m) {
  if (m.t === 'room') env = await loadEnv(m.env, assetsBase)
  else course = m.course ?? null
  spawn = layCourse(env, course) ?? env.spawns[0]
  build(device.kind, m.seed ?? 1)
  screenVersion = -1
  post({ t: 'course', course: courseShape(course, env) })
  frame(true)
}
// Runs, moves and resets take turns, in the order they came: each builds
// the world or runs on it, so none starts while another is part way (a run
// sent while a room loads waits for it; a move sent while a program runs
// waits for it to stop). A turn that fails says so and the next goes on.
let turns = Promise.resolve()
function inTurn(fn) {
  turns = turns.then(fn).catch((err) => post({ t: 'error', message: String(err?.stack || err) }))
}
// Runs waiting their turn, and whether a stop came for them before they started.
let waitingRuns = 0
let stopWaiting = false

let screenVersion = -1
function frame(force) {
  const now = performance.now()
  if (!force && now - lastFrame < 15) return
  lastFrame = now
  device.gfx?.present()
  if (device.screen && device.screen.version !== screenVersion) {
    screenVersion = device.screen.version
    const px = device.screen.px.slice()
    post({ t: 'screen', px }, [px.buffer])
  }
  post({ t: 'frame', snapshot: world.snapshot() })
}

// While no program runs the world still turns (a robot coasting to a stop,
// buttons pressed), at real time.
let idleTimer = null
function idle(on) {
  clearInterval(idleTimer)
  if (!on) return
  let last = performance.now()
  idleTimer = setInterval(() => {
    const now = performance.now()
    // A REPL command moves the world itself, on its own clock.
    if (!engine.replBusy) world.advance(Math.round((now - last) * 1000))
    last = now
    frame(false)
  }, 16)
}

self.onmessage = async (e) => {
  const m = e.data
  try {
    switch (m.t) {
      case 'init':
        await useVm(m.vm)
        assetsBase = m.assetsBase
        env = await loadEnv(m.env, assetsBase)
        course = m.course ?? null
        spawn = layCourse(env, course) ?? env.spawns[0]
        build(m.kind, m.seed ?? 1)
        idle(true)
        post({ t: 'ready', snapshot: world.snapshot(), course: courseShape(course, env), vm: vm.name })
        break
      case 'room':
      case 'course':
        // A new room or course puts the robot back at its start, so a
        // program running where it was is cut off at once, as a reset does
        // (a mission's `sim` can arrive while one runs); the move follows
        // when it has ended.
        if (engine.running) {
          engine.stop()
          engine.stop()
        }
        if (waitingRuns) stopWaiting = true   // a program still on its way would start in the old place
        inTurn(() => place(m))
        break
      case 'run':
        waitingRuns++
        inTurn(async () => {
          waitingRuns--
          // Stopped before it could start (a room still loading ahead of it).
          if (stopWaiting) {
            if (!waitingRuns) stopWaiting = false
            post({ t: 'done', result: { stopped: true } })
            return
          }
          idle(false)
          let result
          try {
            result = await engine.run(m.source, { seed: m.seed ?? (Math.random() * 2 ** 32) >>> 0, stepFirst: !!m.stepFirst })
            device.programEnded()     // what the device does when a program ends
          } catch (err) {
            // It could not start: the page hears it ended, or its Stop and Run wait for good.
            post({ t: 'error', message: String(err?.stack || err) })
            result = { ok: false, stopped: false, error: { name: 'Error', message: String(err?.message || err), line: null } }
          } finally {
            frame(true)
            idle(true)
          }
          post({ t: 'done', result })
        })
        break
      case 'stdin':
        if (waitingRuns) {
          // A program on its way, not yet started: Ctrl-C stops it, and the REPL is not there to type to.
          if (m.text.includes('\x03')) stopWaiting = true
        } else if (engine.running) {
          if (m.text.includes('\x03')) engine.stop()
          else engine.typed(m.text)   // a line for the program's input()
        } else {
          await engine.replInput(m.text)
        }
        break
      case 'camera':
        device.camera?.deliver(m.id, m.px ?? null)
        break
      case 'file':
        engine.saveDrive(m.name, m.contents)
        post({ t: 'saved', name: m.name })
        break
      // The board's files browser (sim-device.js listFiles and the rest): each asked by id.
      case 'drive': {
        const value =
          m.op === 'list' ? engine.driveFiles()
            : m.op === 'read' ? engine.readDrive(m.name)
              : m.op === 'rename' ? engine.renameDrive(m.name, m.to)
                : m.op === 'remove' ? engine.removeDrive(m.name)
                  : null
        post({ t: 'drive', id: m.id, value })
        break
      }
      case 'stop':
        if (waitingRuns) stopWaiting = true
        engine.stop()
        if (m.hard) engine.stop()     // at once: no time to clean up (a reset)
        break
      case 'pause': engine.pause(); break
      case 'resume': engine.resume(); break
      case 'step': engine.step(); break
      case 'stepLine': engine.stepLine(); break
      case 'speed': engine.speed = m.value; break
      case 'input':
        if (m.what === 'button') device.press(m.n, m.down)
        if (m.what === 'orient') device.setOrient?.(m.q)
        if (m.what === 'light') device.lux = m.lux
        // CodeAIR in the student's hand, and the ranger card (view/handles.js)
        if (m.what === 'hold') device.hold?.(m.pose)       // it follows as the world turns
        if (m.what === 'release') { device.release?.(); frame(true) }
        if (m.what === 'card') { device.setCard?.(m.card); frame(true) }
        if (m.what === 'reset') { device.holdReset?.(m.down); frame(true) }
        break
      case 'reset':
        if (engine.running) return
        inTurn(() => {
          if (engine.running) return
          build(device.kind, m.seed ?? 1)
          screenVersion = -1
          frame(true)
        })
        break
    }
  } catch (err) {
    post({ t: 'error', message: String(err?.stack || err) })
  }
}
