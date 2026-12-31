// The simulator's worker: the world and MicroPython together, on simulated
// time. The page sends commands and gets frames, output and state back.
//
// in:  init { kind, env, assetsBase, seed, props, vm }   (vm: 'jspi' | 'asyncify')
//      props { props, restart }   (lay the room's props, src/sim/props.js;
//                          restart: the board starts again where they put it)
//      room { env }        (move to another room; the props come too)
//      run { source, seed, stepFirst } | stop | pause | resume | step | stepLine
//      speed { value } | input { what: 'button', n, down } | reset
//      stdin { text }   (keys typed at the terminal: the REPL between programs)
//      camera { id, px }   (a frame CodeAIR's camera asked for, drawn; px null if not)
// out: ready { snapshot, props, vm } | props { props } (as placed, to draw)
//      frame { snapshot } | output { bytes }
//      camera { id, w, h, gray, snapshot }   (draw this frame for CodeAIR's camera)
//      state { state, line } (line: main.py's, when paused) | done { result }
//      moved   (a room, or props with restart, is done with, laid or not, or a newer room takes its place: one for each asked)
//      error { message, during, name }   (during: the message that failed, by its t; name: a file's)
import { loadMicroPython } from './mp/micropython.mjs'
import { Engine } from './engine.js'
import { World } from '../world/world.js'
import { Environment } from '../world/environment.js'
import { createDevice } from '../devices.js'
import { KINDS as BOARDS, driveFiles } from '../kinds.js'
import { sounds as CODEX_SOUNDS } from 'virtual:codex-sounds'
import { files as FLIGHT_FILES } from 'virtual:sim-flight'
import { BroadcastAir } from './broadcast-air.js'
import { HandPress } from '../world/hand-press.js'
import { layProps } from '../world/props.js'
import { PROP_KINDS } from '../props.js'
import { drawCard, facePixels, cardPreset, cardRound, PICTURE_PRESETS } from '../cards.js'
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

let world, device, presses, engine, env, spawn, assetsBase, props = [], placed = { props: [], starts: {} }
let roomWanted = null   // a 'room' message that came while 'init' ran
// What props need from sim-assets/props/: the models' impostors, the picture mats.
// and each floor card's face as the line sensors see it, by what it shows
const faces = new Map()
const faceKey = (p) => [p.size[0], p.size[1], p.color, p.image, p.text, p.font, p.textColor, p.textBg].join('|')
const propAssets = { models: null, pictures: {}, face: (p) => faces.get(faceKey(p)) ?? null }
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

// A picture preset's picture (cards.js PICTURE_PRESETS), decoded once; null
// if it will not load this time, and asked for again the next time.
const presetImages = new Map()
function presetImage(file) {
  if (!presetImages.has(file)) {
    presetImages.set(file, fetch(simAssetUrl(assetsBase, `props/${file}`))
      .then((r) => { if (!r.ok) throw new Error(r.status); return r.blob() })
      .then((b) => createImageBitmap(b))
      .catch(() => { presetImages.delete(file); return null }))
  }
  return presetImages.get(file)
}

// Fetch what the props laid need and do not have yet.
async function loadPropAssets(list) {
  const kinds = list.map((p) => PROP_KINDS[p.kind]).filter(Boolean)
  if (kinds.some((k) => k.model) && !propAssets.models) {
    propAssets.models = await (await fetch(simAssetUrl(assetsBase, 'props/props.json'))).json()
  }
  for (const k of kinds) {
    if (!k.picture || propAssets.pictures[k.picture]) continue
    const bmp = await createImageBitmap(await (await fetch(simAssetUrl(assetsBase, `props/${k.picture}.webp`))).blob())
    const c = new OffscreenCanvas(bmp.width, bmp.height)
    const g = c.getContext('2d', { willReadFrequently: true })
    g.drawImage(bmp, 0, 0)
    const rgba = g.getImageData(0, 0, bmp.width, bmp.height).data
    const data = new Uint8Array(bmp.width * bmp.height)
    for (let i = 0; i < data.length; i++) data[i] = Math.round((rgba[i * 4] + rgba[i * 4 + 1] + rgba[i * 4 + 2]) / 3)
    propAssets.pictures[k.picture] = { width: bmp.width, height: bmp.height, data }
  }
  // cards lying on the floor: their faces, drawn as the view draws them
  if (typeof OffscreenCanvas === 'undefined') return
  const keep = new Set()
  for (const p of list) {
    if (!PROP_KINDS[p.kind]?.card || (p.tilt ?? 0) >= 0.05 || p.size[2] >= 0.005) continue
    const key = faceKey(p)
    keep.add(key)
    if (faces.has(key)) continue
    const [W, H] = facePixels(p.size)
    const c = new OffscreenCanvas(W, H)
    const g = c.getContext('2d', { willReadFrequently: true })
    const preset = PICTURE_PRESETS[cardPreset(p)]
    const img = preset ? await presetImage(preset.file)
      : p.image && !p.image.startsWith('preset:') ? await createImageBitmap(await (await fetch(p.image)).blob()).catch(() => null) : null
    drawCard(g, W, H, p, img)
    const rgba = g.getImageData(0, 0, W, H).data
    const data = new Uint8Array(W * H)
    for (let i = 0; i < data.length; i++) data[i] = Math.round((rgba[i * 4] + rgba[i * 4 + 1] + rgba[i * 4 + 2]) / 3)
    // a card cut out round: the floor shows past its edge
    let alpha = null
    if (cardRound(p)) {
      alpha = new Uint8Array(W * H)
      for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3]
    }
    // a face drawn without its preset's picture is not kept: the next lay tries again
    if (!preset || img) faces.set(key, { width: W, height: H, data, alpha })
  }
  for (const key of faces.keys()) if (!keep.has(key)) faces.delete(key)
}

// Lay the props in the room; where the board starts: on its kind's first
// start (a CodeBot's line course, a CodeAIR's helipad), else the room's.
async function lay(kind) {
  // new props while their assets load: load theirs too, then lay the newest
  let want
  do {
    want = props
    await loadPropAssets(want).catch((err) => console.warn('props', err))
  } while (want !== props)
  placed = layProps(env, props, propAssets)
  spawn = placed.starts[kind] ?? env.spawns[0]
}

// Whether an SD card is in the slot (a mission's `sim.sd`), for a board with
// one, and the files a mission puts on it not yet on it ({ path: bytes }).
let sdIn = true
let sdFiles = null
function putSdFiles() {
  if (!sdFiles || !engine?.sd.in) return
  const left = engine.putSd(sdFiles)
  if (left.length) console.warn('SD card full: not put on it:', left.join(', '))
  sdFiles = null
}

function build(kind, seed) {
  const last = engine
  world = new World(env, { seed })
  device = world.add(createDevice(kind, env, world.rng.fork(), spawn))
  presses = new HandPress(world, device)
  for (const part of [device.radio, device.infrared]) if (part) air.add(part)
  // CodeAIR's camera: the page draws each frame asked for (world/camera.js)
  if (device.camera) device.camera.onRequest = ({ id, w, h, gray, snapshot }) => post({ t: 'camera', id, w, h, gray, snapshot })
  // The files saved on the board's drive stay on it through a move or a reset:
  // the page sends a file again only when it changes.
  const saved = engine?.userFiles
  engine?.unmountSd()                 // mounted at the terminal: what it wrote stays on the card
  const sd = engine?.sd               // and the SD card in the slot, as it was
  engine = new Engine({
    loadMicroPython: vm.loadMicroPython, wasmUrl: vm.wasmUrl, world, files: pythonFiles(kind), drive: driveFiles(kind, CODEX_SOUNDS),
    bridge: device.bridge,
    stopGraceUs: device.stopGraceUs,
    speed: last?.speed ?? 1,
    trace: true,                  // main.py's lines, for stepping by line
    // as the program wrote it: the page takes out the data pipe's records, then mends line endings (sim-device.js)
    onOutput: (bytes) => post({ t: 'output', bytes }, [bytes.buffer]),
    onFrame: () => frame(true),
    onState: (state, line) => post({ t: 'state', state, line: line ?? null }),
  })
  // The files saved on the board's drive stay through a reset, as on a board.
  if (saved) engine.userFiles = saved
  if (sd) engine.sd = sd
  engine.sd.in = sdIn
  putSdFiles()
}

// A move: a 'room' message (a new room), or a 'props' message that moves
// the board (a mission's line course): the board at its start there. A room
// is not waited for once another is asked for (`given`, a promise): only the
// last one is built.
async function place(m, given) {
  // (a move's props were taken when it came: a later change of them wins)
  if (m.t === 'room') {
    const room = await Promise.race([loadEnv(m.env, assetsBase), given])
    if (!room) return
    env = room
  }
  await lay(device.kind)
  build(device.kind, m.seed ?? 1)
  screenVersion = -1
  post({ t: 'props', props: placed.props, at: env.courseAt, moved: true })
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
// A move cuts off a program running where the board was, at once, as a reset
// does (a mission's `sim` can arrive while one runs); the move follows when
// it has ended. `arrived`: told once it is done with, laid or not.
let giveUpRoom = null // ends the wait for the room that loads now, or is to load
function move(m, arrived) {
  if (engine.running) {
    engine.stop()
    engine.stop()
  }
  if (waitingRuns) stopWaiting = true   // a program still on its way would start in the old place
  let given = null
  if (m.t === 'room') {
    giveUpRoom?.()
    given = new Promise((r) => (giveUpRoom = () => r(null)))
  }
  inTurn(() => place(m, given).finally(arrived))
}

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
  // Still starting: a key typed or a button pressed has no board to go to yet.
  // (A program or a file never comes this early: the page holds it.)
  if (!engine && !['init', 'room', 'props', 'sd'].includes(m.t)) return
  // The page waits for it, to run a program: told once (moved).
  let moves = m.t === 'room' || (m.t === 'props' && !!(m.restart || m.move))
  const arrived = () => {
    if (moves) post({ t: 'moved' })
    moves = false
  }
  try {
    switch (m.t) {
      case 'init':
        // props sent while this loads come after it, and win (case 'props')
        props = m.props ?? []
        sdIn = m.sdIn ?? true
        if (m.sdFiles) sdFiles = { ...sdFiles, ...m.sdFiles }
        await useVm(m.vm)
        assetsBase = m.assetsBase
        env = await loadEnv(m.env, assetsBase)
        await lay(m.kind)
        build(m.kind, m.seed ?? 1)
        idle(true)
        post({ t: 'ready', snapshot: world.snapshot(), props: placed.props, at: env.courseAt, vm: vm.name })
        // a room asked for while this started: now
        if (roomWanted) { const r = roomWanted; roomWanted = null; self.onmessage({ data: r }) }
        break
      case 'room': {
        // A new room puts the robot back at its start; while starting, once started.
        if (!device) {
          moves = !!roomWanted     // (one that waited gives way to it; it is done with once it is laid)
          roomWanted = m
          break
        }
        moves = false              // (told once it is laid, in its turn)
        move(m, () => post({ t: 'moved' }))
        break
      }
      case 'props': {
        // Props moved, added or taken away: the world changes round the
        // board, which stays where it is; asked to (a line course laid, a
        // helipad), and with no program running, it starts again on it.
        // `move` (a mission's line course) moves it even from a running
        // program, as a new room does.
        props = m.props ?? []
        // still starting (init): it lays them when it gets there
        if (!device) break
        if (m.move) {
          moves = false            // (told once it is laid, in its turn)
          move(m, () => post({ t: 'moved' }))
          break
        }
        await lay(device.kind)
        const restart = m.restart && !engine.running && !waitingRuns
        if (restart) {
          build(device.kind, m.seed ?? 1)
          screenVersion = -1
        } else device.setLevel?.(device.z)
        post({ t: 'props', props: placed.props, at: env.courseAt, moved: restart })
        frame(true)
        break
      }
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
            // It could not start (Python did not load): the page hears so, or its Stop and Run wait for good.
            post({ t: 'error', message: String(err?.stack || err), during: 'run' })
          } finally {
            frame(true)
            idle(true)
          }
          if (result) post({ t: 'done', result })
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
                  // the SD card's, on a board with a slot (kinds.js `sd`)
                  : !BOARDS[device.kind]?.sd ? null
                    : m.op === 'sd-list' ? engine.sdFiles()
                      : m.op === 'sd-read' ? engine.readSd(m.name)
                        : m.op === 'sd-remove' ? engine.removeSd(m.name)
                          : null
        post({ t: 'drive', id: m.id, value })
        break
      }
      // An SD card put in the slot or taken out (a mission's `sim.sd`); its
      // files stay with it, and the mission's own go on it.
      case 'sd':
        sdIn = !!m.in
        if (m.files) sdFiles = { ...sdFiles, ...m.files }
        if (engine) {
          engine.sd.in = sdIn
          putSdFiles()
        }
        break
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
        if (m.what === 'button') presses.press(m.n, m.down)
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
    post({ t: 'error', message: String(err?.stack || err), during: m.t, name: m.name })
  } finally {
    arrived()
  }
}
