/**
 * The simulator in the real app, in headless Chromium: start it, run every
 * CodeBot block's Python on it, run the starter project with the Run button,
 * and talk to the REPL. Run it after `npm run build` (and `npm run sim:assets`).
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'
import sharp from 'sharp'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4183'
const URL = process.env.OCB_URL || `http://localhost:${PORT}/`
const SHOT_DIR = process.env.OCB_SHOTS || 'tests/screenshots'

async function reachable(url) {
  try { return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok } catch { return false }
}
async function ensureServer() {
  if (await reachable(URL)) return null
  // its own process group, so stopping it stops vite and not only npx
  const proc = spawn('npx', ['vite', 'preview', '--port', PORT, '--strictPort'], { stdio: 'ignore', detached: true })
  const server = { kill: () => { try { process.kill(-proc.pid) } catch { /* gone */ } } }
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250))
    if (await reachable(URL)) return server
  }
  server.kill()
  throw new Error(`Nothing is serving ${URL}; run \`npm run build\` first.`)
}

if (!(await reachable(new globalThis.URL('sim-assets/env/gym/world.json', URL).href)) && !(await reachable(URL))) {
  // fall through: ensureServer below reports it
}
const server = await ensureServer()
process.on('exit', () => server?.kill())          // even when a step throws
if (!(await reachable(new globalThis.URL('sim-assets/env/gym/world.json', URL).href))) {
  console.log('sim-ui: skipped (no built simulator assets: npm run sim:assets, then npm run build)')
  server?.kill()
  process.exit(0)
}

const problems = []

// A board's NeoPixels as drawn (led.js neoPixel): each one's lens in the cup
// in its part's top, as the model has it: a real cup found (shallower than
// the part, narrower than it), the lens no wider than the cup, over the
// part's middle, and from inside the part to just over its top face. A lens
// sized to the whole part, or floating over it, fails.
function lensesSeated() {
  const f = [...window.openCodeBot.device.sim.view.figures.values()][0]
  const out = []
  f.pixels.forEach((p, n) => {
    const { lens, part, mesh, facing } = p
    if (!lens || !part) { out.push(`pixel ${n}: no lens from its part`); return }
    const frame = mesh.parent
    frame.updateMatrixWorld(true)
    const inv = frame.matrixWorld.clone().invert()
    const V = mesh.position.constructor
    const lo = new V(Infinity, Infinity, Infinity), hi = new V(-Infinity, -Infinity, -Infinity)
    part.traverse((o) => {
      if (!o.isMesh) return
      const pos = o.geometry.attributes.position
      for (let i = 0; i < pos.count; i++) {
        const v = new V().fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).applyMatrix4(inv)
        lo.min(v); hi.max(v)
      }
    })
    const g = mesh.geometry.parameters
    const top = facing > 0 ? hi.y : lo.y
    const face = mesh.position.y + facing * g.height / 2     // the lens's outer face
    const inner = mesh.position.y - facing * g.height / 2
    const off = Math.hypot(mesh.position.x - (lo.x + hi.x) / 2, mesh.position.z - (lo.z + hi.z) / 2)
    const fails = [
      !(lens.depth > 0 && lens.depth < hi.y - lo.y) && `cup depth ${lens.depth}`,
      !(lens.side < 0.9 * lens.body) && `cup ${lens.side} as wide as the part ${lens.body}`,
      !(g.width <= lens.side && g.depth <= lens.side) && `lens ${g.width} x ${g.depth} wider than its cup ${lens.side}`,
      !(off < 0.1 * lens.body) && `lens ${off} off the part's middle`,
      !(facing * (face - top) > 0 && facing * (face - top) < 0.25 * lens.depth) && `lens face ${face} not just over the top ${top}`,
      !(inner >= lo.y && inner <= hi.y) && `lens base ${inner} outside the part`,
    ].filter(Boolean)
    if (fails.length) out.push(`pixel ${n}: ${fails.join('; ')}`)
  })
  return out
}

// Every light's glow on the board in view (`device`, its figure's `lights`)
// is fixed to the light and faces out of it: each light is lit alone and
// looked at from the front (along the way it shines), at an angle, from the
// side (along the board's face) and from behind (through the board), the
// figure held still and off the floor, the room hidden. From the front or at
// an angle it glows; from no side has it a hard line across it (other than
// where a part in front hides it, as a real part would, or where it ends at
// the board's face); from the side none of it lies behind the board's face,
// and from behind none shows. What is measured is the glow drawn alone, over
// black, the board and its parts hiding it but not drawn. Its lit views are
// saved under `${SHOT_DIR}/glow/`. Returns each light's result, by name.
const GLOW_VIEWS = { front: [0.05, 1, 0.15], oblique: [0.8, 0.55, 0.25], side: [1, 0.04, 0], back: [0.15, -1, 0.1] }
async function glowCheck(device) {
  // drawing is the same on either VM: checked once, on the JSPI run
  if (FALLBACK) return null
  const fs = await import('node:fs')
  fs.mkdirSync(`${SHOT_DIR}/glow`, { recursive: true })
  const names = await page.evaluate((device) => {
    const v = window.openCodeBot.device.sim.view
    const f = [...v.figures.values()][0]
    const C = v.camera.position.constructor
    const c = v.controls
    // the figure held as the test sets it, the camera free to go anywhere
    window.__glow = {
      was: { pos: v.camera.position.toArray(), target: c.target.toArray(), min: c.minDistance, maxPolar: c.maxPolarAngle, mode: v.rig.mode, ratio: v.renderer.getPixelRatio() },
      lights: f.lights,
      names: device === 'codebot'
        ? Object.entries(f.leds).flatMap(([g, ls]) => ls.map((_, n) => ({ user: `user LED ${n}`, ls: `line sensor LED ${n}`, prox: `proximity LED ${n}`, pwr: 'power LED' })[g]))
        : device === 'codex'
          ? [...f.leds.map((_, n) => (n < 4 ? `LED ${n}` : `LED ${n} (${n === 4 ? 'A' : 'B'})`)), ...f.pixels.map((_, n) => `NeoPixel ${n}`)]
          : [...f.leds.map((_, n) => (n < 8 ? `BYTE LED ${n}` : 'STA LED')), ...['2 top', '2 under', '1 top', '1 under', '3 under', '3 top', '4 top', '4 under'].map((p) => `NeoPixel ${p}`)],
    }
    f.update = () => {}
    v.renderer.setPixelRatio(1)              // one pixel read back for each pixel of the page
    f.root.position.y += 0.3                 // off the floor, so a light under the board is seen from below
    // the room hidden: only the board is drawn, so no wall comes between the camera and a light
    window.__glow.room = v.scene.children.filter((o) => o.visible && !o.isLight && !o.isCamera && o !== f.root && !o.getObjectById(f.root.id))
    for (const o of window.__glow.room) o.visible = false
    window.__glow.clear = v.renderer.getClearColor(new (f.lights[0].color.constructor)())
    window.__glow.clearAlpha = v.renderer.getClearAlpha()
    v.rig.setMode('rotate')                  // a camera that follows the board (CodeAIR's) stays where it is put
    c.minDistance = 0
    c.maxPolarAngle = Math.PI
    // light n alone, or none
    window.__glow.light = (n) => window.__glow.lights.forEach((l, i) => {
      if (i !== n) l.show(l.color, 0)
      else if (l.part) l.rgb(255, 0, 128)
      else if (l.set) l.set(1)
      else l.show(new l.color.constructor(1, 0, 0), 1)
    })
    // the camera looking at light n's glow from `dir` (in the glow's frame:
    // y the way it shines), its size about a sixth of the view's height;
    // where the glow's centre and a point just behind it fall on the view,
    // in pixels
    window.__glow.aim = (n, dir) => {
      const h = window.__glow.lights[n].halo
      h.updateMatrixWorld(true)
      const ctr = new C().setFromMatrixPosition(h.matrixWorld)
      const axes = [0, 1, 2].map((i) => new C().setFromMatrixColumn(h.matrixWorld, i).normalize())
      const size = new C().setFromMatrixScale(h.matrixWorld).x
      const d = axes[0].clone().multiplyScalar(dir[0]).addScaledVector(axes[1], dir[1]).addScaledVector(axes[2], dir[2]).normalize()
      const dist = Math.max(0.02, (size * 6) / (2 * Math.tan((v.camera.fov * Math.PI) / 360)))
      c.target.copy(ctr)
      v.camera.position.copy(ctr).addScaledVector(d, dist)
      c.update()
      v.camera.updateMatrixWorld()
      v._touch()
      const r = v.renderer.domElement.getBoundingClientRect()
      const px = (p) => { const s = p.clone().project(v.camera); return [((s.x + 1) / 2) * r.width, ((1 - s.y) / 2) * r.height] }
      const back = ctr.clone().addScaledVector(axes[1], -size * 0.2)
      return { centre: px(ctr), back: px(back), rect: [r.left, r.top, r.width, r.height] }
    }
    // light n alone (-1 none), drawn at once, and the view S pixels
    // square from (x, y) read back as it was drawn (RGBA, top row first,
    // base64): what the scene draws, without the page over it. Only that
    // square is drawn. `mode`: 'scene' as it looks; 'glow' its glow alone
    // over black, the board and its parts hiding it where they stand in
    // front of it but not drawn (the glow's own strength, whatever is
    // behind it); 'through' its glow alone with nothing hiding it.
    window.__glow.grab = (n, x, y, S, mode = 'scene') => {
      window.__glow.light(n)
      const halo = n >= 0 && window.__glow.lights[n].halo
      const r = v.renderer
      const alone = mode !== 'scene'
      const was = []
      const background = v.scene.background
      if (alone) {
        v.scene.background = null
        r.setClearColor(0x000000, 1)
        v.scene.traverse((o) => {
          if (o === halo || !o.material) return
          for (const m of [o.material].flat()) { was.push([m, m.colorWrite]); m.colorWrite = false }
        })
        if (mode === 'through') halo.material.depthTest = false
      }
      r.setScissor(x, v.host.clientHeight - y - S, S, S)
      r.setScissorTest(true)
      r.render(v.scene, v.camera)
      r.setScissorTest(false)
      if (alone) {
        for (const [m, w] of was) m.colorWrite = w
        v.scene.background = background
        r.setClearColor(window.__glow.clear, window.__glow.clearAlpha)
        halo.material.depthTest = true
      }
      const gl = v.renderer.getContext()
      const k = v.renderer.getPixelRatio()
      const w = Math.round(S * k)
      const px = new Uint8Array(w * w * 4)
      gl.readPixels(Math.round(x * k), gl.drawingBufferHeight - Math.round(y * k) - w, w, w, gl.RGBA, gl.UNSIGNED_BYTE, px)
      const rows = new Uint8Array(px.length)
      for (let r = 0; r < w; r++) rows.set(px.subarray((w - 1 - r) * w * 4, (w - r) * w * 4), r * w * 4)
      let bin = ""
      for (let i = 0; i < rows.length; i += 0x8000) bin += String.fromCharCode(...rows.subarray(i, i + 0x8000))
      return btoa(bin)
    }
    return window.__glow.names
  }, device)
  // the view round the light, S pixels square
  const S = 360
  const shot = async (n, x, y, mode = 'scene') => {
    const data = Buffer.from(await page.evaluate(([n, x, y, S, mode]) => window.__glow.grab(n, x, y, S, mode), [n, x, y, S, mode]), 'base64')
    const w = Math.round(Math.sqrt(data.length / 4))
    return { data, w, h: w, ch: 4 }
  }
  // one view drawn before the first is measured (the glow's shader is built on first use)
  await page.evaluate(() => window.__glow.aim(0, [0, 1, 0.1]))
  await shot(0, 0, 0)
  await shot(0, 0, 0, 'glow')
  const results = {}
  for (let n = 0; n < names.length; n++) {
    const fails = []
    let scale = 1
    for (const [name, dir] of Object.entries(GLOW_VIEWS)) {
      const where = await page.evaluate(([n, dir]) => window.__glow.aim(n, dir), [n, dir])
      const [, , rw, rh] = where.rect
      const cx = Math.round(Math.min(Math.max(0, where.centre[0] - S / 2), rw - S)), cy = Math.round(Math.min(Math.max(0, where.centre[1] - S / 2), rh - S))
      // the view lit (saved), its glow alone, and its glow with nothing in front of it
      const a = await shot(n, cx, cy)
      const g = await shot(n, cx, cy, 'glow')
      const t = await shot(n, cx, cy, 'through')
      await sharp(a.data, { raw: { width: a.w, height: a.h, channels: a.ch } })
        .png().toFile(`${SHOT_DIR}/glow/${device}-${names[n].replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}-${name}.png`)
      // where the glow's centre and the point behind it are in the shot
      // (its pixels may be fewer than the page's: k of them to one)
      const k = (scale = g.w / S)
      const at = ([x, y]) => [(x - cx) * k, (y - cy) * k]
      const centre = at(where.centre), back = at(where.back)
      // the glow's strength at each pixel (0 to 255), and whether a part in front of it hides it there
      const strength = (img, x, y) => { const o = (y * img.w + x) * img.ch; return Math.max(img.data[o], img.data[o + 1], img.data[o + 2]) }
      const d0 = (x, y) => strength(g, x, y)
      const hidden = (x, y) => Math.abs(d0(x, y) - strength(t, x, y)) > 6
      // the side of the board's face a pixel is on: + in front, - behind (along the line from the glow's centre to the point behind it)
      const bx = back[0] - centre[0], by = back[1] - centre[1], bl = Math.hypot(bx, by)
      const along = (x, y) => ((x - centre[0]) * bx + (y - centre[1]) * by) / bl
      const behind = (x, y) => bl > 1 && along(x, y) > 3
      // on the board's face, seen edge on: where the glow ends, by design
      const onFace = (x, y) => bl > 1 && Math.abs(along(x, y)) <= 3
      let glow = 0, seam = 0, behindLit = 0
      for (let y = 1; y < g.h - 1; y++) {
        for (let x = 1; x < g.w - 1; x++) {
          const d = d0(x, y)
          if (d < 12) continue
          glow++
          if (name === 'back' || (name === 'side' && behind(x, y))) behindLit++
          // a hard line in the glow itself: stepping from strong to nothing
          // between neighbours, not where a part in front of it hides it
          // (as a real part would) nor along the board's face, where it ends
          const near = [[x + 1, y], [x, y + 1], [x - 1, y], [x, y - 1]]
          if (d > 45 && !hidden(x, y) && !onFace(x, y) && near.every(([u, w]) => !hidden(u, w)) &&
            Math.min(...near.map(([u, w]) => d0(u, w))) < 6) seam++
        }
      }
      if (seam > 6) fails.push(`from the ${name}, a hard edge in the glow (${seam} pixels)`)
      if (behindLit > 6) fails.push(`from the ${name}, glow behind the board (${behindLit} pixels)`)
      results[names[n]] = { ...results[names[n]], [name]: { glow, seam, behind: behindLit } }
    }
    // seen from the front or at an angle (one of them may be behind the board's own parts)
    const seen = Math.max(results[names[n]].front.glow, results[names[n]].oblique.glow)
    if (seen < 200 * scale * scale) fails.push(`hardly any glow from the front or at an angle (${seen} pixels)`)
    results[names[n]].fails = fails
    if (fails.length) problems.push(`glow: ${device} ${names[n]}: ${fails.join('; ')}`)
  }
  await page.evaluate(() => {
    const v = window.openCodeBot.device.sim.view
    const f = [...v.figures.values()][0]
    const { was } = window.__glow
    delete f.update
    f.root.position.y -= 0.3
    for (const o of window.__glow.room) o.visible = true
    v.rig.setMode(was.mode)
    v.renderer.setPixelRatio(was.ratio)
    v.controls.minDistance = was.min
    v.controls.maxPolarAngle = was.maxPolar
    v.camera.position.fromArray(was.pos)
    v.controls.target.fromArray(was.target)
    v.controls.update()
    v._touch()
    delete window.__glow
  })
  fs.writeFileSync(`${SHOT_DIR}/glow/${device}.json`, JSON.stringify(results, null, 1))
  const bad = Object.values(results).filter((r) => r.fails.length).length
  if (!bad) console.log(`sim-ui: ${device}: each of its ${names.length} lights glows soft and fixed to it, from the front, at an angle, from the side and from behind, and none shows behind the board`)
  return results
}

// No simulation speed control in the board's bar (left out for now; the
// panel keeps its code, sim-panel.js SPEED_IN_BAR).
async function noSpeedControl(device) {
  if (await page.$('.sim-bar .sim-speed')) problems.push(`speed: ${device}'s bar has the speed control`)
  else console.log(`sim-ui: ${device}'s bar has no speed control`)
}

// OCB_CHROMIUM: use an installed Chromium when Playwright's own is missing.
const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
// One context, so a second page is another tab of the same browser.
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
// OCB_SIM_VM=asyncify: the page finds no JSPI, as in Safari and Firefox, and so
// runs everything below on the Asyncify build (src/sim/support.js).
const FALLBACK = process.env.OCB_SIM_VM === 'asyncify'
if (FALLBACK) await context.addInitScript(() => { delete WebAssembly.Suspending; delete WebAssembly.promising })
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
page.on('console', (m) => { if (m.type() === 'error') problems.push(`console error: ${m.text()}`) })
await page.addInitScript((realism) => {
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.packs.v1', 'all') // every pack opens (src/learn/open-packs.js)
  localStorage.setItem('opencodebot.device.v1', 'codebot')
  if (realism) localStorage.setItem('opencodebot.simSettings.v1', JSON.stringify({ realism }))
  // Medium, as Auto started everywhere before it guessed from the graphics chip (it would start this software renderer at Low). OCB_REALISM picks another.
}, process.env.OCB_REALISM || 'medium')
await page.goto(URL, { waitUntil: 'networkidle' })
// With no board on USB the simulator starts by itself.
await page.waitForFunction(() => window.openCodeBot.device.simulating && window.openCodeBot.device.state === 'ready', null, { timeout: 20000 })

// Collect what the simulated board says and the errors it reports.
await page.evaluate(() => {
  const d = window.openCodeBot.device
  window.__sim = { out: '', errors: [] }
  d.addEventListener('data', (e) => { window.__sim.out += new TextDecoder('latin1').decode(e.detail) })
  d.addEventListener('program-error', (e) => window.__sim.errors.push(e.detail))
  d.sim.setSpeed(8)
})

// A click on a part of the board names it, by the CAD's name (parts.js), for
// mission packs' `pick` goals; a drag that turns the camera names nothing.
{
  await page.evaluate(() => { window.__picks = []; window.openCodeBot.device.sim.addEventListener('pick', (e) => window.__picks.push(e.detail)) })
  const centre = (name) => page.evaluate((name) => {
    const view = window.openCodeBot.device.sim.view
    const parts = [...view.figures.values()][0].parts
    const part = parts.boxes.find((b) => b.name === name)
    if (!part) return null
    const c = part.box.getCenter(part.box.min.clone())
    parts.model.localToWorld(c).project(view.camera)
    const r = view.renderer.domElement.getBoundingClientRect()
    return { x: r.left + ((c.x + 1) / 2) * r.width, y: r.top + ((1 - c.y) / 2) * r.height }
  }, name)
  const picked = async (act) => {
    await page.evaluate(() => (window.__picks.length = 0))
    await act()
    await page.waitForTimeout(100)
    return page.evaluate(() => window.__picks.slice())
  }
  await page.waitForTimeout(1500)
  const speaker = await centre('Cylinder') // the speaker, as CodeSpace's PWR pack names it
  if (!speaker) problems.push('pick: CodeBot has no part named Cylinder (codebot-body.parts.json)')
  else {
    const got = await picked(() => page.mouse.click(speaker.x, speaker.y))
    if (got.join() !== 'Cylinder') problems.push(`pick: a click on the speaker named ${got.join() || 'nothing'}, not Cylinder`)
    const dragged = await picked(async () => {
      await page.mouse.move(speaker.x, speaker.y)
      await page.mouse.down()
      await page.mouse.move(speaker.x + 60, speaker.y + 10, { steps: 5 })
      await page.mouse.up()
    })
    if (dragged.length) problems.push(`pick: a drag named ${dragged.join()}`)
    const button = await centre('Cylinder.006') // BTN-0's plunger, under its press target
    const pressed = button ? await picked(() => page.mouse.click(button.x, button.y)) : []
    if (!/^(Cylinder\.00[2456])|(Plane\.00[235689])$/.test(pressed.join())) problems.push(`pick: a click on BTN-0 named ${pressed.join() || 'nothing'}`)
    // The LEDs are the figure's own: user LED 3, by name.
    const led = await page.evaluate(() => {
      const view = window.openCodeBot.device.sim.view
      const c = [...view.figures.values()][0].leds.user[3].mesh.getWorldPosition(view.camera.position.clone()).project(view.camera)
      const r = view.renderer.domElement.getBoundingClientRect()
      return { x: r.left + ((c.x + 1) / 2) * r.width, y: r.top + ((1 - c.y) / 2) * r.height }
    })
    const lit = await picked(() => page.mouse.click(led.x, led.y))
    if (lit.join() !== 'LED_user_3') problems.push(`pick: a click on user LED 3 named ${lit.join() || 'nothing'}`)
    if (!problems.some((p) => p.startsWith('pick'))) console.log('sim-ui: a click names the part of CodeBot it lands on; a drag names none')
  }
}

// Every CodeBot block, alone, generated and run.
const codes = await page.evaluate(() => {
  const { Blockly, toolboxFor, generatePython } = window.openCodeBotInternals
  const types = []
  const walk = (items) => { for (const it of items || []) { if (it.kind === 'block') types.push(it.type); if (it.contents) walk(it.contents) } }
  walk(toolboxFor('codebot').contents)
  const scratch = new Blockly.Workspace()
  const out = []
  for (const type of types) {
    const block = scratch.newBlock(type)
    out.push([type, generatePython(scratch, 'codebot')])
    block.dispose(false)
  }
  scratch.dispose()
  return out
})
let ran = 0
for (const [type, code] of codes) {
  const r = await page.evaluate(async (code) => {
    const d = window.openCodeBot.device
    window.__sim.errors = []
    await d.run(code)
    const t0 = performance.now()
    while (d.state === 'running' && performance.now() - t0 < 1500) await new Promise((r) => setTimeout(r, 25))
    if (d.state === 'running') await d.stop()
    return window.__sim.errors
  }, code)
  // A generic block alone can be wrong Python (a `break` outside a loop,
  // `0 % 0`), and the simulator rightly says so. What must never happen is
  // the simulator missing something the device has.
  const gap = (e) => type.startsWith('codebot') || /NameError|ImportError|AttributeError|NotImplementedError|TypeError/.test(e.name)
  for (const e of r.filter(gap)) problems.push(`${type} ▸ ${e.name}: ${e.message} (line ${e.line})\n${code}`)
  ran++
}
console.log(`sim-ui: ran ${ran} CodeBot blocks on the simulator`)

// The starter project, with the Run button: it waits for button 0 (it would drive off a desk
// whenever the robot is switched on), pressed on the simulated robot once it runs.
await page.evaluate(() => window.openCodeBot.device.sim.setSpeed(1))
await page.evaluate(() => {
  window.__sim.out = ''
  // This run's own start and end: the status line may still say how the last program ended.
  window.__run = { started: false, ended: false }
  window.openCodeBot.device.addEventListener('state', (e) => {
    if (e.detail.state === 'running') window.__run.started = true
    else if (window.__run.started) window.__run.ended = true
  })
})
await page.click('#btn-run')
// Pressed once it says so: after its imports, where a press before them is cleared.
await page.waitForFunction(() => /Press button 0 to go/.test(window.__sim.out), null, { timeout: 20000 })
await page.waitForTimeout(300)
const waited = await page.evaluate(() => !window.__run.ended)
await page.evaluate(() => window.openCodeBot.device.sim.press(0, true))
await page.waitForTimeout(150)
await page.evaluate(() => window.openCodeBot.device.sim.press(0, false))
await page.waitForFunction(() => window.__run.ended && /Program finished|stopped with an error/.test(document.getElementById('status-msg').textContent), null, { timeout: 20000 })
if (!waited) problems.push('starter project: it ended before button 0 was pressed')
const status = await page.locator('#status-msg').textContent()
if (!/Program finished/.test(status)) problems.push(`starter project: ${status}`)
else console.log('sim-ui: the starter project ran to the end')

// The REPL, between programs.
// (Once the board is back at its prompt: typed before the >>>, the keys are lost, and a
// slow machine gets there later.)
// A program's end leaves the terminal at the prompt, with nothing after it, ready for typing.
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready' && />>> $/.test(window.__sim.out), null, { timeout: 20000 })
  .then(() => console.log('sim-ui: the terminal ends at a >>> prompt once a program ends'))
  .catch(async () => problems.push(`REPL: no >>> prompt after the program ended: ${JSON.stringify(await page.evaluate(() => window.__sim.out.slice(-80)))}`))
await page.evaluate(() => { window.__sim.out = ''; window.openCodeBot.device.sendRaw('print(6 * 7)\r') })
await page.waitForFunction(() => /42/.test(window.__sim.out), null, { timeout: 20000 }).catch(() => problems.push('REPL: no answer to print(6 * 7)'))

// The REPL as the terminal shows it: colours drawn, not printed; the arrows
// recall history on an empty prompt with no second prompt and no stray
// characters, a line longer than the terminal is wide included; and a paste
// of several commands, one of them waiting, runs them in turn.
{
  const before = problems.length
  const shown = () => page.evaluate(() => {
    const b = window.openCodeBot.terminal.term.buffer.active
    const rows = []
    for (let i = 0; i < b.length; i++) rows.push(b.getLine(i).translateToString(true))
    return rows.join('\n').trimEnd()
  })
  const lastRow = async () => (await shown()).split('\n').pop()
  const key = async (k) => { await page.evaluate((k) => window.openCodeBot.device.sendRaw(k), k); await page.waitForTimeout(400) }
  await page.evaluate(() => window.openCodeBot.terminal.clear())
  const long = `print("${'x'.repeat(140)}")`
  await key('print("\\x1b[31mRED\\x1b[0m and \\x1b[1;38;5;208mORANGE\\x1b[0m")\r')
  await key('1+1\r')
  await key(`${long}\r`)
  await key('2+2\r')
  const colour = await page.evaluate(() => {
    const b = window.openCodeBot.terminal.term.buffer.active
    for (let i = b.length - 1; i >= 0; i--) {
      const line = b.getLine(i), s = line.translateToString(true)
      if (s.startsWith('RED and ORANGE')) return { red: line.getCell(0).getFgColor(), orange: line.getCell(8).getFgColor(), bold: !!line.getCell(8).isBold() }
    }
    return null
  })
  if (!colour || colour.red !== 1 || colour.orange !== 208 || !colour.bold) problems.push(`REPL: colours not drawn (${JSON.stringify(colour)}): ${await shown()}`)
  await key('\x1b[A')
  if (await lastRow() !== '>>> 2+2') problems.push(`REPL: Up on an empty prompt gave "${await lastRow()}"`)
  await key('\x1b[A')
  await key('\x1b[B')
  if (await lastRow() !== '>>> 2+2') problems.push(`REPL: Up, Up, Down (from a line longer than the terminal) gave "${await lastRow()}"`)
  // (history goes on from the line on show: the long line, 1+1, the colours, then back to 1+1)
  await key('\x1b[A')
  await key('\x1b[A')
  await key('\x1b[A')
  await key('\x1b[B')
  if (await lastRow() !== '>>> 1+1') problems.push(`REPL: back through history and forward again gave "${await lastRow()}"`)
  await key('\r')
  await page.waitForTimeout(400)
  const end = (await shown()).split('\n').slice(-3)
  if (end.join('|') !== '>>> 1+1|2|>>>') problems.push(`REPL: running the recalled line gave ${JSON.stringify(end)}`)
  if (/\[A|\[B|>>> >>>/.test(await shown())) problems.push(`REPL: stray characters or a second prompt: ${await shown()}`)
  await page.evaluate(() => { window.__sim.out = ''; window.openCodeBot.device.sendRaw('import time\rtime.sleep(0.3)\rprint(6 * 7)\r') })
  await page.waitForFunction(() => /42\r\n>>> $/.test(window.__sim.out), null, { timeout: 15000 }).catch(async () => problems.push(`REPL: a paste of three commands gave ${JSON.stringify(await page.evaluate(() => window.__sim.out))}`))
  if (problems.length === before) console.log('sim-ui: the REPL draws colours, recalls history cleanly (a wrapped line too), and runs a pasted line after a waiting one')
}

// A program's input() reads a line typed at the terminal (Python Level 1): what it
// printed before shows while it waits, the keys are echoed, Backspace takes one back.
{
  await page.evaluate(() => { window.__sim.out = ''; window.openCodeBot.device.run('ages = {"Ann": 12}\nprint("ages:", ages)\nname = input("Name? ")\nprint("Hello,", name, ages["Ann"])\n') })
  const waiting = await page.waitForFunction(() => /ages: \{'Ann': 12\}\r\nName\? $/.test(window.__sim.out), null, { timeout: 15000 }).then(() => true, () => false)
  if (!waiting) problems.push(`input: the prompt, and what came before it, did not show while it waited (${JSON.stringify(await page.evaluate(() => window.__sim.out))})`)
  await page.evaluate(() => window.openCodeBot.device.sendRaw('Jilx\x7fl\r'))
  const answered = await page.waitForFunction(() => window.__sim.out.includes('Name? Jilx\b \bl\r\nHello, Jill 12'), null, { timeout: 15000 }).then(() => true, () => false)
  if (!answered) problems.push(`input: the typed line did not reach the program (${JSON.stringify(await page.evaluate(() => window.__sim.out))})`)
  else console.log('sim-ui: a program\'s input() reads a line typed at the terminal')
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 15000 }).catch(() => {})
}

// A program's print ends its line with CR LF, as a board's console does, so
// the terminal starts each line at the left (a bare LF would stair-step).
await page.evaluate(() => { window.__sim.out = '' })
await page.evaluate(() => window.openCodeBot.device.run("print('one')\nprint('two')\n"))
await page.waitForFunction(() => /two/.test(window.__sim.out) && window.openCodeBot.device.state === 'ready', null, { timeout: 10000 }).catch(() => {})
{
  const out = await page.evaluate(() => window.__sim.out)
  if (!/one\r\ntwo\r\n/.test(out) || /[^\r]\n/.test(out)) problems.push(`print line endings: ${JSON.stringify(out.slice(0, 120))}`)
  else console.log('sim-ui: print ends its lines with CR LF')
}

await page.screenshot({ path: `${SHOT_DIR}/ocb-sim.png` })

// The settings panel: the gear opens it with focus inside; the keyboard sets
// a bus's gain, mute zeroes it; realism and the frame-rate readout follow;
// Music shows only with a track; Escape closes it back to the gear; the
// choices outlast a reload.
{
  await page.click('.sim-gear')
  const opened = await page.evaluate(() => ({
    open: !document.querySelector('.sim-settings').hidden,
    expanded: document.querySelector('.sim-gear').getAttribute('aria-expanded'),
    focus: document.activeElement?.closest('.sim-vol')?.dataset.bus,
    music: !document.querySelector('.sim-vol[data-bus="music"]').hidden,
  }))
  if (!opened.open || opened.expanded !== 'true' || opened.focus !== 'motors' || opened.music) problems.push(`settings: opened as ${JSON.stringify(opened)}`)
  const levels = () => page.evaluate(() => window.openCodeBot.device.sim.speaker.levels())
  const before = await levels()
  if (Math.abs(before.effects - 0.49) > 1e-3 || Math.abs(before.speaker - 0.64) > 1e-3) problems.push(`settings: default levels ${JSON.stringify(before)}`)
  await page.focus('.sim-vol[data-bus="effects"] input')
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft')
  await page.click('.sim-vol[data-bus="speaker"] .sim-mute')
  const after = await levels()
  if (Math.abs(after.effects - 0.25) > 1e-3 || after.speaker !== 0 || Math.abs(after.motors - before.motors) > 1e-3) problems.push(`settings: after effects 50 and speaker muted, levels ${JSON.stringify(after)}`)
  if (await page.getAttribute('.sim-vol[data-bus="speaker"] .sim-mute', 'aria-pressed') !== 'true') problems.push('settings: the speaker\'s mute does not say it is pressed')
  // the knocks play without a fault
  await page.evaluate(() => { const s = window.openCodeBot.device.sim.speaker; s.clatter(4.4); s.thump(0.5) })

  await page.selectOption('.sim-realism', 'low')
  await page.check('.sim-show-fps')
  await page.evaluate(() => window.openCodeBot.device.sim.view.setCamera('rotate'))   // something to draw
  await page.waitForTimeout(1200)
  const view = await page.evaluate(() => ({ level: window.openCodeBot.device.sim.view.level, ratio: window.openCodeBot.device.sim.view.ratio, overlay: document.querySelector('.sim-perf').hidden ? null : document.querySelector('.sim-perf').textContent }))
  if (view.level !== 'low' || view.ratio > 0.6 || !/fps/.test(view.overlay ?? '')) problems.push(`settings: realism low and frame rate shown gave ${JSON.stringify(view)}`)
  // The readout's words change as drawing starts and rests; the panel, anchored at its foot, keeps its size.
  const tall = await page.evaluate(async () => {
    const box = document.querySelector('.sim-settings'), pace = box.querySelector('.sim-pace')
    const h = []
    for (const words of ['Frame rate 60 a second; simulation 1.0× real time', 'Nothing moving, nothing drawn; simulation 1.0× real time']) {
      pace.textContent = words
      h.push(box.getBoundingClientRect().height)
    }
    return h
  })
  if (tall[0] !== tall[1]) problems.push(`settings: the panel changes height with the frame-rate readout (${tall.join(' to ')} px)`)

  // Resizing never paints an empty view: sizing a canvas clears it, so each
  // new size is drawn before the frame is painted. A ResizeObserver made after
  // the view's runs just after it, before the paint, and checks.
  await page.evaluate(() => {
    const v = window.openCodeBot.device.sim.view, r = v.renderer
    const log = (window.__resizeLog = { sized: 0, blank: 0, observed: 0, cleared: false })
    const setSize = r.setSize.bind(r), render = r.render.bind(r)
    r.setSize = (...a) => { log.sized++; log.cleared = true; return setSize(...a) }
    r.render = (...a) => { log.cleared = false; return render(...a) }
    new ResizeObserver(() => { log.observed++; if (log.cleared) log.blank++ }).observe(v.host)
  })
  const vp = page.viewportSize()
  for (const dw of [-40, -80, -120, -60, 0]) {
    await page.setViewportSize({ width: vp.width + dw, height: vp.height + dw / 2 })
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  }
  const sizedBefore = await page.evaluate(() => window.__resizeLog.sized)
  await page.evaluate(() => window.openCodeBot.device.sim.view.resize())
  const resized = await page.evaluate(() => window.__resizeLog)
  if (resized.observed < 4 || resized.blank) problems.push(`resize: the view showed empty while resized ${JSON.stringify(resized)}`)
  if (resized.sized !== sizedBefore) problems.push('resize: sizing to the size it has cleared the view')
  else console.log(`sim-ui: resized ${resized.observed} times, drawn at once each time`)

  // a track (a quarter second of silence) brings the Music row and its credit
  const wav = (() => {
    const n = 2000, b = Buffer.alloc(44 + n * 2)
    b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16)
    b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28)
    b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40)
    return `data:audio/wav;base64,${b.toString('base64')}`
  })()
  await page.evaluate((url) => window.openCodeBot.device.sim.setMusic(url, 'A test track'), wav)
  await page.waitForFunction(() => window.openCodeBot.device.sim.speaker.track?.source, null, { timeout: 15000 }).catch(() => problems.push('settings: the music track did not start'))
  const music = await page.evaluate(() => ({ shown: !document.querySelector('.sim-vol[data-bus="music"]').hidden, credit: document.querySelector('.sim-credit').textContent }))
  if (!music.shown || music.credit !== 'A test track') problems.push(`settings: with a track, the Music row ${JSON.stringify(music)}`)
  await page.evaluate(() => window.openCodeBot.device.sim.setMusic(null))
  if (await page.evaluate(() => !document.querySelector('.sim-vol[data-bus="music"]').hidden)) problems.push('settings: the Music row stayed without a track')
  await page.screenshot({ path: `${SHOT_DIR}/ocb-sim-settings.png` })

  await page.keyboard.press('Escape')
  const closed = await page.evaluate(() => ({ hidden: document.querySelector('.sim-settings').hidden, focus: document.activeElement?.classList.contains('sim-gear') }))
  if (!closed.hidden || !closed.focus) problems.push(`settings: Escape gave ${JSON.stringify(closed)}`)

  // another tab of the same browser starts with the same settings
  const again = await context.newPage()
  await again.goto(URL, { waitUntil: 'networkidle' })
  // The simulator was on: it comes back by itself, without a click.
  await again.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 20000 })
    .then(() => console.log('sim-ui: the simulator came back on a new page, as it was left'))
    .catch(() => problems.push('panels: the simulator did not come back on a new page'))
  await again.click('.sim-gear')
  const kept = await again.evaluate(() => ({
    effects: document.querySelector('.sim-vol[data-bus="effects"] input').value,
    speakerMuted: document.querySelector('.sim-vol[data-bus="speaker"] .sim-mute').getAttribute('aria-pressed'),
    realism: document.querySelector('.sim-realism').value,
    showFps: document.querySelector('.sim-show-fps').checked,
    levels: window.openCodeBot.device.sim.speaker.levels(),
  }))
  if (kept.effects !== '50' || kept.speakerMuted !== 'true' || kept.realism !== 'low' || !kept.showFps || kept.levels.speaker !== 0) problems.push(`settings: not kept across a reload: ${JSON.stringify(kept)}`)
  // a phone: the panel fits, and nothing scrolls sideways
  await again.setViewportSize({ width: 360, height: 740 })
  await again.keyboard.press('Escape')
  await again.click('.sim-gear')
  await again.waitForTimeout(300)
  const fit = await again.evaluate(() => {
    const el = document.querySelector('.sim-settings')
    const r = el.getBoundingClientRect()
    const onTop = [0.1, 0.5, 0.9].every((f) => el.contains(document.elementFromPoint(r.left + r.width * f, r.top + 20)))
    return { left: r.left, right: r.right, height: r.height, width: innerWidth, scroll: document.documentElement.scrollWidth, onTop }
  })
  if (fit.left < 0 || fit.right > fit.width || fit.scroll > fit.width || fit.height < 200 || !fit.onTop) problems.push(`settings: at phone width ${JSON.stringify(fit)}`)
  await again.screenshot({ path: `${SHOT_DIR}/ocb-sim-settings-phone.png` })
  await again.keyboard.press('Escape')
  // a phone: the bar under the view wraps, so it shows its first line and a button for the rest
  const bar = () => again.evaluate(() => {
    const el = document.querySelector('.sim-bar')
    const more = el.querySelector('.sim-more')
    const r = el.getBoundingClientRect()
    const shown = [...el.children].filter((c) => c !== more && c.offsetParent)
    const cut = shown.filter((c) => c.getBoundingClientRect().top >= r.bottom - 1).length
    const keys = [...el.querySelectorAll('.sim-buttons')].find((g) => g.offsetParent)?.getBoundingClientRect()
    return { fold: el.dataset.fold, more: !more.hidden, expanded: more.getAttribute('aria-expanded'), label: more.getAttribute('aria-label'), cut, height: Math.round(r.height), keys: !!keys && keys.bottom <= r.bottom }
  })
  await again.waitForTimeout(300)
  // (the gear, on its second line, opened the bar when it took the focus above)
  if ((await bar()).fold === 'open') await again.click('.sim-more')
  await again.waitForTimeout(200)
  const folded = await bar()
  if (folded.fold !== 'folded' || !folded.more || folded.expanded !== 'false' || folded.label !== 'More controls' || folded.cut === 0 || !folded.keys) problems.push(`sim bar: at phone width not folded to its first line, with the board's buttons on it: ${JSON.stringify(folded)}`)
  await again.click('.sim-more')
  await again.waitForTimeout(200)
  const unfolded = await bar()
  if (unfolded.fold !== 'open' || unfolded.expanded !== 'true' || unfolded.label !== 'Fewer controls' || unfolded.cut !== 0 || unfolded.height <= folded.height) problems.push(`sim bar: the button does not show the rest: ${JSON.stringify(unfolded)}`)
  await again.click('.sim-more')
  await again.waitForTimeout(200)
  if ((await bar()).fold !== 'folded') problems.push('sim bar: the button does not fold it again')
  // the keyboard reaching a control on a folded line opens the bar, so the focus is never out of sight
  await again.focus('.sim-gear')
  await again.waitForTimeout(200)
  const focused = await bar()
  if (focused.fold !== 'open' || focused.cut !== 0) problems.push(`sim bar: a folded control taking the focus does not open the bar: ${JSON.stringify(focused)}`)
  await again.click('.sim-more')
  await again.waitForTimeout(200)
  await again.setViewportSize({ width: 1440, height: 900 })
  await again.waitForTimeout(400)
  const wide = await bar()
  if (wide.fold !== '' || wide.more || wide.cut !== 0) problems.push(`sim bar: on a wide screen it shows all of itself, with no button: ${JSON.stringify(wide)}`)
  else console.log('sim-ui: at phone width the bar shows its first line, and its button opens and folds the rest')
  await again.close()

  // back to the defaults for what follows
  await page.click('.sim-gear')
  await page.click('.sim-vol[data-bus="speaker"] .sim-mute')
  await page.focus('.sim-vol[data-bus="effects"] input')
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
  await page.selectOption('.sim-realism', 'auto')
  await page.uncheck('.sim-show-fps')
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.openCodeBot.device.sim.setCamera('chase'))
  console.log('sim-ui: the settings panel sets each bus, realism and the frame-rate readout, and keeps them')
}

// A line course from the picker, and a follower on it, at 4x.
await page.evaluate(() => window.openCodeBot.device.sim.setCourse('oval'))
await page.waitForFunction(() => {
  const d = window.openCodeBot.device.sim.lastFrame?.devices[0]
  return d && Math.abs(d.x + 0.3) < 0.01 && Math.abs(d.y + 0.5) < 0.01
}, null, { timeout: 15000 }).catch(() => problems.push('course: the robot did not move to the oval\'s start'))
await page.evaluate(() => { window.openCodeBot.device.sim.setSpeed(4); window.__sim.errors = [] })
await page.evaluate(() => window.openCodeBot.device.run(`from botcore import *
motors.enable(True)
while True:
    s = ls.check()
    if s[2] or (s[1] and s[3]):
        motors.run(LEFT, 40)
        motors.run(RIGHT, 40)
    elif s[1] or s[0]:
        motors.run(LEFT, 10)
        motors.run(RIGHT, 45)
    elif s[3] or s[4]:
        motors.run(LEFT, 45)
        motors.run(RIGHT, 10)
`))
await page.evaluate(() => window.openCodeBot.device.sim.setCamera('universal'))   // from high above
await page.waitForTimeout(3000)
const onOval = await page.evaluate(() => {
  const d = window.openCodeBot.device.sim.lastFrame.devices[0]
  // the oval: straights at y = +-0.5 for |x| <= 0.6, half circles of 0.5 m beyond
  const ax = Math.max(0, Math.abs(d.x) - 0.6)
  return { at: [d.x, d.y], off: Math.abs(Math.hypot(ax, d.y) - 0.5) }
})
await page.screenshot({ path: `${SHOT_DIR}/ocb-sim-course.png` })
await page.evaluate(() => window.openCodeBot.device.stop())
await page.evaluate(() => window.openCodeBot.device.sim.setCourse(null))
if (onOval.off > 0.08) problems.push(`course: the follower left the oval (at ${onOval.at}, ${onOval.off.toFixed(2)} m off)`)
else console.log('sim-ui: a follower kept to the oval course')

// CodeBot's LEDs as drawn: a lit user LED red, a lit line sensor LED green,
// an unlit one its pale lens (never a black box).
await page.evaluate(() => window.openCodeBot.device.run('from botcore import *\nleds.user(1)\nleds.ls(1)\nwhile True:\n    pass\n'))
const cbLeds = await page.waitForFunction(() => {
  const f = [...window.openCodeBot.device.sim.view.figures.values()][0]
  const rgb = (c) => c.toArray().map((v) => +v.toFixed(2))
  const u = f.leds.user
  return u[0].mat.emissive.r > 0 && { user0: rgb(u[0].mat.emissive), ls0: rgb(f.leds.ls[0].mat.emissive), user1: rgb(u[1].mat.color), user1Glow: rgb(u[1].mat.emissive) }
}, null, { timeout: 15000 }).then((h) => h.jsonValue()).catch(() => null)
await page.evaluate(() => window.openCodeBot.device.stop())
const redOf = ([r, g, b]) => r > 0.5 && g < r / 3 && b < r / 3
const greenOf = ([r, g, b]) => g > 0.5 && r < g / 3 && b < g / 3
if (!cbLeds || !redOf(cbLeds.user0) || !greenOf(cbLeds.ls0) || Math.min(...cbLeds.user1) < 0.5 || Math.max(...cbLeds.user1Glow) > 0) problems.push(`CodeBot LEDs: drawn ${JSON.stringify(cbLeds)}`)
else console.log('sim-ui: CodeBot\'s LEDs lit red and green, unlit ones pale')
await glowCheck('codebot')
await noSpeedControl('codebot')

// A click on the model's BTN-1 presses it, as the bar's button does (and the
// camera stays put); while held it is drawn down.
{
  await page.evaluate(() => window.openCodeBot.device.run('from botcore import *\nwhile not buttons.was_pressed(1):\n    pass\n'))
  await page.waitForTimeout(1000)
  const at =await page.evaluate(() => window.openCodeBot.device.sim.view.keyPoint(1))
  const cam = await page.evaluate(() => window.openCodeBot.device.sim.view.camera.position.toArray().join())
  if (!at) problems.push('CodeBot: no BTN-1 on the model')
  else {
    const restY = await page.evaluate(() => [...window.openCodeBot.device.sim.view.figures.values()][0].keys.keys.get(1).meshes[0].position.y)
    await page.mouse.move(at.x, at.y)
    await page.mouse.down()
    const down = await page.waitForFunction((y) => [...window.openCodeBot.device.sim.view.figures.values()][0].keys.keys.get(1).meshes[0].position.y < y, restY, { timeout: 3000 }).then(() => true, () => false)
    await page.mouse.up()
    if (!down) problems.push('CodeBot: BTN-1 was not drawn down while held')
    await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 15000 })
      .then(() => console.log('sim-ui: a click on the CodeBot model pressed its BTN-1'), () => problems.push('CodeBot: a click on the model did not press BTN-1'))
    if ((await page.evaluate(() => window.openCodeBot.device.sim.view.camera.position.toArray().join())) !== cam) problems.push('CodeBot: pressing a button on the model turned the camera')
  }
}

// Another room: the camera that turns round the robot turns round it at its new start, as it was to begin with.
await page.evaluate(() => window.openCodeBot.device.sim.setCamera('rotate'))
for (const room of ['auditorium', 'gym']) {
  const start = await page.evaluate(async (id) => (await (await fetch(`sim-assets/env/${id}/world.json`)).json()).spawns[0], room)
  await page.selectOption('.sim-room', room)
  const at = await page.waitForFunction(({ id, s }) => {
    const sim = window.openCodeBot.device.sim
    const d = sim.lastFrame?.devices[0]
    if (!(sim.view?.roomId === id && d && Math.abs(d.x - s.x) < 0.01 && Math.abs(d.y - s.y) < 0.01)) return null
    const c = sim.view.controls.target
    const off = Math.hypot(c.x - d.x, c.z + d.y)
    return off < 0.02 ? { off, distance: sim.view.camera.position.distanceTo(c) } : null
  }, { id: room, s: start }, { timeout: 15000, polling: 200 }).then((h) => h.jsonValue(), () => null)
  const seen = at ?? (await page.evaluate(() => {
    const sim = window.openCodeBot.device.sim, d = sim.lastFrame?.devices[0], c = sim.view?.controls.target
    return { room: sim.view?.roomId, robot: d && [d.x, d.y], target: c && [c.x, -c.z] }
  }))
  if (!at || !(at.distance < 1)) problems.push(`rooms: in the ${room}, the camera is not on the robot at its start (${JSON.stringify(seen)})`)
}
if (!problems.some((p) => p.startsWith('rooms'))) console.log('sim-ui: a new room recentres the camera on the robot')

// The other rooms, from the picker: each drawn, the robot at its start.
await page.evaluate(() => window.openCodeBot.device.sim.setCamera('chase'))
for (const room of ['classroom', 'cafeteria', 'auditorium', 'gym']) {
  await page.selectOption('.sim-room', room)
  const ok = await page.waitForFunction(async (id) => {
    const sim = window.openCodeBot.device.sim
    const s = (await (await fetch(`sim-assets/env/${id}/world.json`)).json()).spawns[0]
    const d = sim.lastFrame?.devices[0]
    return sim.view?.roomId === id && d && Math.abs(d.x - s.x) < 0.01 && Math.abs(d.y - s.y) < 0.01 && Math.abs(d.z - (s.z ?? 0)) < 0.01
  }, room, { timeout: 15000, polling: 200 }).catch(() => null)
  if (!ok) { problems.push(`rooms: the ${room} did not load, or the robot is not at its start`); continue }
  await page.waitForTimeout(1500)
  await page.screenshot({ path: `${SHOT_DIR}/ocb-sim-${room}.png` })
}
if (!problems.some((p) => p.startsWith('rooms'))) console.log('sim-ui: the room picker moved the robot through every room')

// Without a mouse: the view is named and described for a screen reader,
// the keyboard turns the camera, and Space holds the board's button.
{
  const before = problems.length
  await page.focus('.sim-canvas')
  await page.waitForTimeout(1200)
  const a11y = await page.evaluate(() => {
    const c = document.querySelector('.sim-canvas')
    const desc = document.getElementById(c.getAttribute('aria-describedby'))
    return { label: c.getAttribute('aria-label'), desc: desc?.textContent ?? '', mode: window.openCodeBot.device.sim.cameraMode }
  })
  if (!/CodeBot/.test(a11y.label ?? '')) problems.push(`a11y: the 3D view's label is ${a11y.label}`)
  if (!/CodeBot in the gymnasium.*facing/.test(a11y.desc)) problems.push(`a11y: the 3D view's description is "${a11y.desc}"`)
  // in chase, left turns it round the robot, and it stays in chase
  const camAt = () => page.evaluate(() => window.openCodeBot.device.sim.view.camera.position.toArray())
  const camBefore = await camAt()
  await page.keyboard.press('ArrowLeft')
  const turned = await page.evaluate(() => ({ mode: window.openCodeBot.device.sim.view.cameraMode, turn: window.openCodeBot.device.sim.view.rig.chase.turn, menu: document.querySelector('.sim-camera').value }))
  const camAfter = await camAt()
  if (turned.mode !== 'chase' || turned.menu !== 'chase' || Math.abs(turned.turn + 0.2) > 0.01 || Math.hypot(camAfter[0] - camBefore[0], camAfter[2] - camBefore[2]) < 0.02) problems.push(`a11y: an arrow key in chase gave ${JSON.stringify(turned)} (camera ${camBefore} to ${camAfter})`)
  await page.evaluate(() => { window.__sim.out = ''; window.openCodeBot.device.run('from botcore import *\nimport time\nwhile not buttons.was_pressed(0):\n    time.sleep(0.02)\nprint("held")') })
  await page.waitForTimeout(500)
  await page.focus('.sim-board-btn[data-n="0"]')
  await page.keyboard.down(' ')
  await page.waitForTimeout(150)
  await page.keyboard.up(' ')
  await page.waitForFunction(() => /held/.test(window.__sim.out), null, { timeout: 15000 }).catch(() => problems.push('a11y: Space on BTN 0 did not press button 0'))
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 15000 }).catch(() => {})
  // A tap that goes down and up at once, as a trackpad's can, is seen by a program that looks at the button now and then.
  await page.evaluate(() => { window.__sim.out = ''; window.openCodeBot.device.run('from botcore import *\nimport time\nfor i in range(3):\n    print("tap", i)\n    while not buttons.is_pressed(0):\n        time.sleep(0.05)\n    while buttons.is_pressed(0):\n        time.sleep(0.01)\nprint("tapped")') })
  for (let i = 0; i < 3; i++) {
    await page.waitForFunction((n) => window.__sim.out.includes(`tap ${n}`), i, { timeout: 15000 }).catch(() => {})
    await page.evaluate(() => {
      const b = document.querySelector('.sim-board-btn[data-n="0"]')
      for (const type of ['pointerdown', 'pointerup']) b.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true }))
    })
  }
  await page.waitForFunction(() => /tapped/.test(window.__sim.out), null, { timeout: 5000 }).catch(() => problems.push('a tap on BTN 0, down and up at once, was missed by a program that polls is_pressed'))
  if (await page.locator('.sim-board-btn[data-n="0"].is-down').count()) problems.push('a tap on BTN 0 left it held down')
  // So is one on the button drawn on the 3D board, by the shared hold in the worker (world/hand-press.js).
  await page.evaluate(() => window.openCodeBot.device.sim.stop())
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 15000 }).catch(() => {})
  const tap3d = () => page.evaluate(() => {
    const canvas = document.querySelector('.sim-canvas')
    const { view } = window.openCodeBot.device.sim
    const c = [...view.figures.values()][0].keys.keyCentre(0).project(view.camera)
    const r = canvas.getBoundingClientRect()
    canvas.setPointerCapture = () => {}   // a pointer made here has none to capture
    const at = { bubbles: true, cancelable: true, pointerId: 77, button: 0, clientX: r.left + ((c.x + 1) / 2) * r.width, clientY: r.top + ((1 - c.y) / 2) * r.height }
    const pressed = !canvas.dispatchEvent(new PointerEvent('pointerdown', { ...at, buttons: 1 }))   // the board's button takes it
    canvas.dispatchEvent(new PointerEvent('pointerup', { ...at, buttons: 0 }))
    delete canvas.setPointerCapture
    return pressed
  })
  await page.evaluate(() => { window.__sim.out = ''; window.openCodeBot.device.sim.setCamera('chase'); window.openCodeBot.device.run('from botcore import *\nimport time\nfor i in range(5):\n    print("tap", i)\n    while not buttons.is_pressed(0):\n        time.sleep(0.05)\n    while buttons.is_pressed(0):\n        time.sleep(0.01)\nprint("tapped")') })
  await page.waitForTimeout(1200)   // the camera there
  for (let i = 0; i < 5; i++) {
    await page.waitForFunction((n) => window.__sim.out.includes(`tap ${n}`), i, { timeout: 5000 }).catch(() => {})
    if (!(await tap3d())) problems.push('a tap where BTN 0 is drawn on the board did not land on it')
  }
  await page.waitForFunction(() => /tapped/.test(window.__sim.out), null, { timeout: 5000 }).catch(() => problems.push('a tap on the 3D board\'s BTN 0, down and up at once, was missed by a program that polls is_pressed'))
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 15000 }).catch(() => {})
  // Paused in a wait, a tap is still down for the steps after it.
  await page.evaluate(() => { window.__sim.out = ''; window.openCodeBot.device.run('from botcore import *\nimport time\nprint("waiting")\nwhile not buttons.is_pressed(0):\n    time.sleep(0.05)\nprint("went on")\ntime.sleep(5)') })
  await page.waitForFunction(() => /waiting/.test(window.__sim.out), null, { timeout: 15000 }).catch(() => {})
  await page.evaluate(() => window.openCodeBot.device.sim.pause())
  await page.waitForFunction(() => window.openCodeBot.device.sim.paused, null, { timeout: 5000 }).catch(() => problems.push('the program did not pause in its wait'))
  await tap3d()
  await page.waitForTimeout(500)    // longer than the hold, in real time
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => window.openCodeBot.device.sim.stepLine())
    await page.waitForTimeout(250)
  }
  if (!(await page.evaluate(() => /went on/.test(window.__sim.out)))) problems.push('a tap made while paused was gone by the next Step')
  await page.evaluate(() => window.openCodeBot.device.sim.stop())
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 15000 }).catch(() => {})
  await page.evaluate(() => window.openCodeBot.device.sim.setCamera('chase'))
  if (problems.length === before) console.log('sim-ui: the view is described, arrows turn the camera, and Space holds a board button')
}

// A steady drive, followed by the chase camera, moves steadily on screen: the
// robot is drawn on a playout clock in simulated time, not by when each
// snapshot arrived, and the camera eases by time (camera-rig.js). Measured on
// the frames themselves, the drawing left out so the page keeps its frame
// rate without a graphics chip. (Drawn by arrival, the robot's step from one
// frame to the next varied by half, and four frames in ten were a third off.)
// A frame's time is the browser's for it (_lastLoop), not when the page came to
// draw it: one draw a few milliseconds late (the graphics level changing, say)
// is on screen no less steadily, and read as a slow frame and a double one.
{
  await page.evaluate(() => {
    const view = window.openCodeBot.device.sim.view
    window.openCodeBot.device.sim.setSpeed(1)          // at real time (the course check above left it at 4x)
    window.openCodeBot.device.sim.setCamera('chase', { turn: 150 })
    window.__steady = []
    window.__draw = view.renderer.render
    view.renderer.render = (scene, cam) => {
      const p = [...view.figures.values()][0].root.position
      window.__steady.push({ now: view._lastLoop, bx: p.x, bz: p.z, cx: cam.position.x, cz: cam.position.z })
    }
    window.openCodeBot.device.run('from botcore import *\nimport time\nmotors.enable(True)\nmotors.run(LEFT, 50)\nmotors.run(RIGHT, 50)\ntime.sleep(4)\nmotors.run(LEFT, 0)\nmotors.run(RIGHT, 0)\n')
  })
  await page.waitForTimeout(6000)
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 15000 }).catch(() => {})
  const steady = await page.evaluate(() => {
    const view = window.openCodeBot.device.sim.view
    view.renderer.render = window.__draw
    const r = window.__steady
    const v = []
    for (let i = 1; i < r.length; i++) {
      const a = r[i - 1], b = r[i], dt = (b.now - a.now) / 1000
      if (!dt) continue      // drawn twice in one frame
      v.push({ at: b.now, bot: Math.hypot(b.bx - a.bx, b.bz - a.bz) / dt, cam: Math.hypot(b.cx - a.cx, b.cz - a.cz) / dt })
    }
    const moving = v.filter((x) => x.bot > 0.05)
    if (moving.length < 10) return { frames: 0, drawn: r.length, moving: moving.length }
    const t0 = moving[0].at, t1 = moving[moving.length - 1].at
    if (t1 - t0 < 3000) return { frames: 0, drawn: r.length, moving: moving.length, ms: Math.round(t1 - t0) }
    const mid = v.filter((x) => x.at > t0 + 1500 && x.at < t1 - 1000)
    const spread = (xs) => { const m = xs.reduce((s, x) => s + x, 0) / xs.length; return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length) / m }
    const bot = mid.map((x) => x.bot)
    const med = [...bot].sort((a, b) => a - b)[Math.floor(bot.length / 2)]
    return { frames: mid.length, bot: spread(bot), cam: spread(mid.map((x) => x.cam)), off: bot.filter((x) => Math.abs(x - med) > med / 3).length / bot.length }
  })
  if (!(steady.frames >= 20 && steady.bot < 0.1 && steady.cam < 0.1 && steady.off < 0.1)) problems.push(`chase: a steady drive is not drawn steadily ${JSON.stringify(steady)}`)
  else console.log(`sim-ui: a steady drive in chase is drawn steadily (the robot's speed varies ${Math.round(steady.bot * 100)}% frame to frame, the camera's ${Math.round(steady.cam * 100)}%)`)
  await page.evaluate(() => { window.openCodeBot.device.sim.setCamera('chase'); window.openCodeBot.device.sim.setSpeed(4) })
}

// The camera menu: each of CodeSpace's four where it should be for the robot,
// Universal flown by the keyboard, and Center back to the camera's home.
{
  const before = problems.length
  // the camera's distance from the robot, and its height above it
  const where = () => page.evaluate(() => {
    const v = window.openCodeBot.device.sim.view
    const d = window.openCodeBot.device.sim.lastFrame.devices[0]
    const c = v.camera.position
    return { mode: v.cameraMode, far: Math.hypot(c.x - d.x, c.z + d.y), up: c.y - (d.z ?? 0), at: c.toArray() }
  })
  const want = { rotate: [0.25, 0.45], chase: [0.25, 0.35], universal: [0.6, 0.8], attached: [0.1, 0.16] }
  for (const [mode, [lo, hi]] of Object.entries(want)) {
    await page.selectOption('.sim-camera', mode)
    const w = await where()
    if (w.mode !== mode || w.far < lo || w.far > hi) problems.push(`cameras: ${mode} put the camera ${JSON.stringify(w)}`)
  }
  await page.selectOption('.sim-camera', 'universal')
  await page.focus('.sim-canvas')
  const from = await where()
  await page.keyboard.down('w')
  await page.waitForFunction((y) => window.openCodeBot.device.sim.view.camera.position.y < y - 0.05, from.at[1], { timeout: 15000 })
    .catch(() => problems.push('cameras: W did not fly the universal camera forward'))
  await page.keyboard.up('w')
  await page.selectOption('.sim-camera', 'rotate')
  const home = await where()
  await page.focus('.sim-canvas')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  const moved = await where()
  await page.click('.sim-center')
  const back = await where()
  const gap = (a, b) => Math.hypot(...a.at.map((v, i) => v - b.at[i]))
  if (gap(moved, home) < 0.05 || gap(back, home) > 0.01) problems.push(`cameras: center did not bring rotate home (${JSON.stringify({ home, moved, back })})`)
  if (await page.inputValue('.sim-camera') !== 'rotate') problems.push('cameras: the menu does not show rotate')
  await page.evaluate(() => window.openCodeBot.device.sim.setCamera('chase'))
  if (problems.length === before) console.log('sim-ui: the four cameras sit where they should, Universal flies, and Center brings one home')
}

// The run controls: at rest Run, and Step (it starts the program paused);
// running, Stop and Pause; paused, Step too, and Pause and Step stay until the
// program stops.
const shown = () =>
  page.evaluate(() => ['btn-run', 'btn-stop', 'btn-pause', 'btn-step'].filter((id) => !document.getElementById(id).hidden).join(' '))
const runPaused = async (started = async () => {}) => {
  await page.click('#btn-run')
  await page.waitForFunction(() => window.openCodeBot.device.state === 'running', null, { timeout: 10000 })
  const running = await shown()
  await started()
  await page.click('#btn-pause')
  await page.waitForFunction(() => window.openCodeBot.device.sim.paused, null, { timeout: 10000 }).catch(() => {})
  return running
}

// Step by line: Run, Pause, then Step: the paused line is marked in the
// Python and on its block; each step moves on a line.
await page.evaluate(() => {
  const sim = window.openCodeBot.device.sim
  sim.setSpeed(1)
  sim.addEventListener('line', (e) => { window.__line = e.detail.line })
})
const atRest = await shown()
// The starter waits for button 0, which stepping would only go round and round: press it, and pause as it drives.
await page.evaluate(() => { window.__sim.out = '' })
const whileRunning = await runPaused(async () => {
  await page.waitForFunction(() => /Press button 0 to go/.test(window.__sim.out), null, { timeout: 20000 })
  await page.waitForTimeout(300)
  await page.evaluate(() => window.openCodeBot.device.sim.press(0, true))
  await page.waitForTimeout(150)
  await page.evaluate(() => window.openCodeBot.device.sim.press(0, false))
})
const whilePaused = await shown()
// The paused line, as the simulator reports it, and the block it is marked on.
const marked = async () => page.evaluate(() => {
  const app = window.openCodeBot
  const ran = app._ran
  const n = window.__line ?? null
  const block = n ? ran.blockAt[n] ?? null : null
  return { n, text: n ? ran.code.split('\n')[n - 1] : null, block, lit: !!block && app.workspace.workspace.getBlockById(block)?.isHighlighted?.() !== false, state: app.device.state }
})
await page.waitForFunction(() => window.__line, null, { timeout: 10000 }).catch(() => {})
// The imports come first, with no block; step on to the blocks' lines.
const step = async () => {
  const before = (await marked()).n
  await page.click('#btn-step')
  await page.waitForFunction((n) => window.__line && window.__line !== n, before, { timeout: 5000 }).catch(() => {})
  return marked()
}
let first = await marked()
for (let i = 0; i < 8 && !first.block; i++) first = await step()
const second = await step()
await page.screenshot({ path: `${SHOT_DIR}/ocb-sim-step.png` })
await page.evaluate(() => window.openCodeBot.device.stop())
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 20000 })
// Resumed, Step stays; stopped, Run alone (a program that runs on, so it is
// still running when resumed).
await page.evaluate(() => window.openCodeBot.device.run('import time\nwhile True:\n    time.sleep(0.1)\n'))
await page.waitForFunction(() => window.openCodeBot.device.state === 'running', null, { timeout: 10000 })
await page.click('#btn-pause')
await page.waitForFunction(() => window.openCodeBot.device.sim.paused, null, { timeout: 10000 }).catch(() => {})
await page.click('#btn-pause') // Resume
await page.waitForFunction(() => !window.openCodeBot.device.sim.paused, null, { timeout: 15000 }).catch(() => {})
const resumed = await shown()
await page.click('#btn-stop')
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 20000 })
const stopped = await shown()
const buttons = { atRest, whileRunning, whilePaused, resumed, stopped }
if (atRest !== 'btn-run btn-step' || whileRunning !== 'btn-stop btn-pause' || whilePaused !== 'btn-stop btn-pause btn-step' ||
    resumed !== 'btn-stop btn-pause btn-step' || stopped !== 'btn-run btn-step') {
  problems.push(`run controls: ${JSON.stringify(buttons)}`)
} else console.log('sim-ui: Run and Step at rest; Stop and Pause running; Step once paused, until stopped')
if (!first.n || !first.block || !second.n || second.n === first.n || !second.block) {
  problems.push(`step by line: ${JSON.stringify({ first, second })}`)
} else console.log(`sim-ui: stepped by line, ${first.n} then ${second.n} (${second.text.trim()}), on their blocks`)

// Text mode: Run in the simulator runs the typed Python, not the blocks', and
// stepping marks the typed line itself (line n is the editor's line n).
{
  // The sleep gives Pause a moment to land in.
  const typed = "from botcore import *\nfrom time import sleep\nsleep(2)\nprint('typed one')\nx = 2\nprint('typed', x * 3)\n"
  await page.click('#btn-view')
  await page.evaluate((text) => { window.openCodeBot.pythonEditor.value = text }, typed)
  await page.evaluate(() => { window.__sim.out = '' })
  await page.click('#btn-run')
  await page.waitForFunction(() => /Program finished|stopped with an error/.test(document.getElementById('status-msg').textContent), null, { timeout: 20000 })
  const out = await page.evaluate(() => window.__sim.out)
  const ranTyped = /typed one/.test(out) && /typed 6/.test(out)
  const selected = () => page.evaluate(() => window.openCodeBot.pythonEditor.selectedText)
  await runPaused()
  await page.waitForFunction(() => window.openCodeBot.pythonEditor.selectedText, null, { timeout: 10000 }).catch(() => {})
  const line1 = await selected()
  const marked1 = await page.isVisible('#python-editor .cm-run-line')
  await page.click('#btn-step')
  // Wait for the next line to be marked, not just for a change.
  await page.waitForFunction((was) => {
    const now = window.openCodeBot.pythonEditor.selectedText
    return now && now !== was
  }, line1, { timeout: 10000 }).catch(() => {})
  const line2 = await selected()
  await page.evaluate(() => window.openCodeBot.device.stop())
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 20000 })
  // back to blocks for what follows (the typed Python becomes blocks)
  await page.click('#btn-view')
  await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'blocks', null, { timeout: 15000 })
  if (!ranTyped || line1 !== 'sleep(2)' || line2 !== "print('typed one')" || !marked1) {
    problems.push(`text mode: ${JSON.stringify({ out: out.slice(-200), line1, line2, marked1 })}`)
  } else console.log('sim-ui: text mode ran the typed Python, and stepped it line by line in the editor')
}

// Step at rest: a program that runs straight through (no sleep to pause in)
// starts paused at its first line, which has not run yet; each Step runs one
// line. Stepped to its end, it finishes, and Run and Step are back.
{
  const typed = "print('first')\nprint('second')\n"
  await page.click('#btn-view')
  await page.evaluate((text) => { window.openCodeBot.pythonEditor.value = text }, typed)
  await page.evaluate(() => { window.__sim.out = '' })
  await page.click('#btn-step')
  await page.waitForFunction(() => window.openCodeBot.device.sim.paused && window.openCodeBot.pythonEditor.selectedText, null, { timeout: 10000 }).catch(() => {})
  const at1 = await page.evaluate(() => ({ line: window.openCodeBot.pythonEditor.selectedText, out: window.__sim.out, shown: ['btn-run', 'btn-stop', 'btn-pause', 'btn-step'].filter((id) => !document.getElementById(id).hidden).join(' ') }))
  await page.click('#btn-step')
  await page.waitForFunction(() => /first/.test(window.__sim.out), null, { timeout: 10000 }).catch(() => {})
  const at2 = await page.evaluate(() => ({ line: window.openCodeBot.pythonEditor.selectedText, out: window.__sim.out }))
  for (let i = 0; i < 4 && (await page.evaluate(() => window.openCodeBot.device.state)) === 'running'; i++) {
    await page.click('#btn-step')
    await page.waitForTimeout(400)
  }
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 10000 }).catch(() => {})
  const end = await shown()
  await page.click('#btn-view')
  await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'blocks', null, { timeout: 15000 })
  if (at1.line !== "print('first')" || /first/.test(at1.out) || at1.shown !== 'btn-stop btn-pause btn-step' ||
      at2.line !== "print('second')" || !/first/.test(at2.out) || /second/.test(at2.out) || end !== 'btn-run btn-step') {
    problems.push(`step at rest: ${JSON.stringify({ at1, at2, end })}`)
  } else console.log('sim-ui: Step at rest starts the program paused at its first line, not yet run, and steps it to its end')
}

// CodeX: switch boards, run every CodeX block, draw, and press a button
// with the keyboard.
await page.evaluate(() => { window.openCodeBot._pickTarget('codex') })   // CodeX takes CodeBot's place
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready' && window.openCodeBot.device.targetId === 'codex', null, { timeout: 20000 })
await page.evaluate(() => {
  const d = window.openCodeBot.device
  d.addEventListener('data', (e) => { window.__sim.out += new TextDecoder('latin1').decode(e.detail) })
  d.addEventListener('program-error', (e) => window.__sim.errors.push(e.detail))
  d.sim.setSpeed(8)
})
const cxCodes = await page.evaluate(() => {
  const { Blockly, toolboxFor, generatePython } = window.openCodeBotInternals
  const types = []
  const walk = (items) => { for (const it of items || []) { if (it.kind === 'block') types.push(it.type); if (it.contents) walk(it.contents) } }
  walk(toolboxFor('codex').contents)
  const scratch = new Blockly.Workspace()
  const out = []
  for (const type of types.filter((t) => t.startsWith('codex'))) {
    const block = scratch.newBlock(type)
    out.push([type, generatePython(scratch, 'codex')])
    block.dispose(false)
  }
  scratch.dispose()
  return out
})
for (const [type, code] of cxCodes) {
  const errs = await page.evaluate(async (code) => {
    const d = window.openCodeBot.device
    window.__sim.errors = []
    await d.run(code)
    const t0 = performance.now()
    while (d.state === 'running' && performance.now() - t0 < 3000) await new Promise((r) => setTimeout(r, 25))
    if (d.state === 'running') await d.stop()
    return window.__sim.errors
  }, code)
  // codex_mp3 plays one of the CodeX's own sound files: in the simulator, a second of
  // silence (src/sim/python/codex/audiomp3.py), with no error, like every other block.
  if (type === 'codex_mp3' && !code.includes("audio.mp3('sounds/welcome')")) problems.push(`codex_mp3: expected audio.mp3('sounds/welcome')\n${code}`)
  for (const e of errs) problems.push(`${type} ▸ ${e.name}: ${e.message} (line ${e.line})\n${code}`)
}
console.log(`sim-ui: ran ${cxCodes.length} CodeX blocks on the simulator`)

await page.evaluate(() => window.openCodeBot.device.sim.setSpeed(1))
await page.evaluate(() => window.openCodeBot.device.run(`from codex import *
display.fill(BLUE)
display.draw_text("Press A", x=36, y=100, color=WHITE, scale=3)
while not buttons.was_pressed(BTN_A):
    pass
display.fill(GREEN)
pixels.fill(RED, 100)
`))
await page.waitForTimeout(1500)
await page.focus('.sim-canvas')
await page.keyboard.down('a')
await page.waitForTimeout(150)
await page.keyboard.up('a')
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 15000 }).catch(() => problems.push('CodeX: the A key did not press button A'))
const green = await page.evaluate(() => window.openCodeBot.device.sim.view.screenRGB(120, 20))
if (!(green[1] > 200 && green[0] < 50)) problems.push(`CodeX: the screen is ${green}, not green`)
else console.log('sim-ui: CodeX drew, and the keyboard pressed its A button')
{
  // (the program's last line lights them: on the slower Asyncify build, give the view its next frames)
  await page.waitForFunction(() => [...window.openCodeBot.device.sim.view.figures.values()][0].pixels[0].mat.emissive.r > 0.5, null, { timeout: 2000 }).catch(() => {})
  const cxPixel = await page.evaluate(() => [...window.openCodeBot.device.sim.view.figures.values()][0].pixels[0].mat.emissive.toArray())
  const cxLens = await page.evaluate(lensesSeated)
  // red, hot past full (led.js hot): toward white, red still well ahead
  if (!(cxPixel[0] > 0.5 && cxPixel[1] < 0.4 * cxPixel[0] && cxPixel[2] < 0.4 * cxPixel[0]) || cxLens.length) problems.push(`CodeX NeoPixels: lit ${cxPixel}; ${cxLens.join(' | ')}`)
  else console.log('sim-ui: CodeX\'s NeoPixels lit red in the cup in each one\'s top')
}
await page.screenshot({ path: `${SHOT_DIR}/ocb-sim-codex.png` })

// A click on the model's B key presses it (and does not turn the camera).
await page.evaluate(() => window.openCodeBot.device.run(`from codex import *
while not buttons.was_pressed(BTN_B):
    pass
`))
await page.waitForTimeout(1000)
const keyB = await page.evaluate(() => window.openCodeBot.device.sim.view.keyPoint(5))
const camBefore = await page.evaluate(() => window.openCodeBot.device.sim.view.camera.position.toArray().join())
await page.mouse.move(keyB.x, keyB.y)
await page.mouse.down()
await page.mouse.move(keyB.x + 30, keyB.y + 10, { steps: 3 })
await page.waitForTimeout(150)
await page.mouse.up()
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 15000 })
  .then(() => console.log('sim-ui: a click on the CodeX model pressed its B key'), () => problems.push('CodeX: a click on the model did not press button B'))
if ((await page.evaluate(() => window.openCodeBot.device.sim.view.camera.position.toArray().join())) !== camBefore) problems.push('CodeX: pressing a key on the model turned the camera')

// CodeX's reset is on its back: a click on the face over it does not reach it.
{
  await page.evaluate(() => window.openCodeBot.device.run('while True:\n    pass\n'))
  await page.waitForTimeout(800)
  const at = await page.evaluate(() => window.openCodeBot.device.sim.view.keyPoint('reset'))
  await page.mouse.click(at.x, at.y)
  await page.waitForTimeout(800)
  const still = await page.evaluate(() => [window.openCodeBot.device.state, window.openCodeBot.device.sim.lastFrame.devices[0].reset])
  if (still[0] !== 'running' || still[1]) problems.push(`CodeX: a click on the face reached the reset on its back (${still})`)
  else console.log('sim-ui: CodeX\'s reset, on its back, is not pressed through the board')
  await page.evaluate(() => window.openCodeBot.device.stop())
}

// Rotation: CodeX starts upright, face to the camera; the rotation overlay,
// shown from the bar, turns it from there about its own X, Y and Z axes, by
// slider or typed degrees (the model turns, the accelerometer reads it, the
// camera stays), and draws its axes only while it shows; Shift and the arrow
// keys turn it too, the overlay following, and Upright and Home stand it up.
{
  const before = problems.length
  const overlay = () => page.evaluate(() => ({
    shown: !document.querySelector('.sim-ov-rotate').hidden,
    pressed: document.querySelector('.sim-tog[data-ov="rotate"]').getAttribute('aria-pressed'),
    axes: [...window.openCodeBot.device.sim.view.figures.values()][0].axes.visible,
    nums: [...document.querySelectorAll('.sim-rot-num')].map((n) => n.value).join(),
  }))
  let o = await overlay()
  if (o.shown || o.axes) problems.push(`rotate: the overlay or the board's axes show before it is asked for (${JSON.stringify(o)})`)
  await page.click('.sim-tog[data-ov="rotate"]')
  o = await overlay()
  if (!o.shown || !o.axes || o.pressed !== 'true') problems.push(`rotate: its button did not show the overlay and the board's axes (${JSON.stringify(o)})`)
  const labels = await page.$$eval('.sim-ov-rotate .sim-rot-axis', (els) => els.map((e) => e.textContent))
  if (labels.join() !== 'X,Y,Z') problems.push(`rotate: the overlay's axes are ${labels}, not X, Y, Z`)
  // the axes start at the accelerometer chip's centre (the model's Accelerometer part), not the board's
  const fromChip = await page.evaluate(() => {
    const f = [...window.openCodeBot.device.sim.view.figures.values()][0]
    const chip = f.parts.boxes.find((b) => b.name === 'Accelerometer')
    const c = f.parts.model.localToWorld(chip.box.getCenter(f.axes.position.clone()))
    return { off: c.distanceTo(f.axes.getWorldPosition(f.axes.position.clone())), fromCentre: f.axes.position.length() }
  })
  if (!(fromChip.off < 0.001 && fromChip.fromCentre > 0.005)) problems.push(`rotate: the board's axes are not at the accelerometer's centre (${JSON.stringify(fromChip)})`)
  await page.evaluate(() => { window.__sim.out = ''; window.openCodeBot.device.run(`from codex import *
import time
while True:
    print('A', *accel.read())
    time.sleep(0.1)
`) })
  // the program's latest reading, once one passes `ok`
  const reads = (ok, what) => page.waitForFunction((src) => {
    const m = [...window.__sim.out.matchAll(/A (-?\d+) (-?\d+) (-?\d+)/g)].pop()
    if (!m) return false
    const [x, y, z] = m.slice(1).map(Number)
    return new Function('x', 'y', 'z', `return ${src}`)(x, y, z) && [x, y, z]
  }, ok, { timeout: 5000 }).then((h) => h.jsonValue(), async () => { problems.push(`rotate: ${what} (last: ${(await page.evaluate(() => window.__sim.out)).trim().split('\n').pop()})`); return null })
  const now = () => page.evaluate(() => {
    const v = window.openCodeBot.device.sim.view
    const f = [...v.figures.values()][0]
    const q = f.turn.quaternion
    return { world: window.openCodeBot.device.sim.lastFrame.devices[0].orient, model: [q.w, q.x, q.y, q.z], cam: v.camera.position.toArray().join() }
  })
  // degrees typed in for an axis (Enter), or its slider moved there
  const type = async (axis, deg) => {
    await page.fill(`.sim-rot-num[data-axis="${axis}"]`, String(deg))
    await page.press(`.sim-rot-num[data-axis="${axis}"]`, 'Enter')
  }
  const slide = (axis, deg) => page.locator(`.sim-rot-range[data-axis="${axis}"]`).fill(String(deg))
  // (readings are gravity along the silkscreen's axes, x right, y down the
  // board, z out of the face, as a CodeX reads: an axis pointing down reads
  // above zero on it)
  await reads('Math.abs(x) < 1500 && y > 14000 && Math.abs(z) < 1500', 'it did not start upright (y down)')
  const cam0 = (await now()).cam
  await type('X', -90)                 // its bottom edge brought forward and up: flat, face up
  await reads('Math.abs(x) < 1500 && Math.abs(y) < 1500 && z < -14000', '-90 about X did not lay it flat, face up')
  await type('X', 0)
  await slide('Z', 90)                 // in the face's plane: its x arrow up
  await reads('x < -14000 && Math.abs(y) < 1500', 'the Z slider at 90 did not stand it with its x arrow up')
  o = await overlay()
  if (o.nums !== '0.0,0.0,90.0') problems.push(`rotate: the degrees read ${o.nums}, not 0.0, 0.0, 90.0`)
  // (the picture follows the world a frame or two behind)
  await page.waitForFunction(() => {
    const { view, lastFrame } = window.openCodeBot.device.sim
    const q = [...view.figures.values()][0].turn.quaternion
    return [q.w, q.x, q.y, q.z].every((v, i) => Math.abs(v - lastFrame.devices[0].orient[i]) <= 0.01)
  }, null, { timeout: 5000 }).catch(() => {})
  const t = await now()
  if (t.model.some((v, i) => Math.abs(v - t.world[i]) > 0.01)) problems.push(`rotate: the model turned to ${t.model}, the board is at ${t.world}`)
  if (t.cam !== cam0) problems.push('rotate: turning the board turned the camera')
  await page.screenshot({ path: `${SHOT_DIR}/ocb-sim-codex-rotate.png` })
  await page.click('.sim-rotate-reset')
  await reads('Math.abs(x) < 1500 && y > 14000', 'Upright did not stand it up')
  o = await overlay()
  if (o.nums !== '0.0,0.0,0.0') problems.push(`rotate: Upright left the degrees at ${o.nums}`)
  await page.focus('.sim-canvas')
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+ArrowDown')
  await reads('y > 12000 && y < 15500 && Math.abs(x) < 1500', 'Shift+Down did not lean it back')
  o = await overlay()
  if (o.nums !== '30.0,0.0,0.0') problems.push(`rotate: two Shift+Down left the degrees at ${o.nums}, not 30.0, 0.0, 0.0`)
  await page.keyboard.press('Home')
  await reads('Math.abs(x) < 1500 && y > 14000 && Math.abs(z) < 1500', 'Home did not stand it upright')
  await page.click('.sim-tog[data-ov="rotate"]')
  o = await overlay()
  if (o.shown || o.axes) problems.push('rotate: its button again did not hide the overlay and the board\'s axes')
  await page.evaluate(() => window.openCodeBot.device.stop())
  if (problems.length === before) console.log('sim-ui: CodeX starts upright; the rotation overlay turns it about its own X, Y and Z by slider and degrees, its axes from the accelerometer showing with it; the keys too, Upright and Home stand it up')
}

// Ambient light: its overlay sets the light the sensor reads and lights the scene to match.
{
  const before = problems.length
  await page.click('.sim-tog[data-ov="light"]')
  if (await page.evaluate(() => document.querySelector('.sim-ov-light').hidden)) problems.push('light: its button did not show the overlay')
  const lit = () => page.evaluate(() => window.openCodeBot.device.sim.view.lights[0].intensity)
  const room = await lit()
  await page.evaluate(() => { window.__sim.out = ''; window.openCodeBot.device.run(`from codex import *
import time
while True:
    print('L', light.read())
    time.sleep(0.1)
`) })
  const lightReads = (ok, what) => page.waitForFunction((src) => {
    const m = [...window.__sim.out.matchAll(/L (\d+)/g)].pop()
    return m && new Function('v', `return ${src}`)(Number(m[1])) && Number(m[1])
  }, ok, { timeout: 5000 }).then((h) => h.jsonValue(), () => { problems.push(`light: ${what}`); return null })
  const at250 = await lightReads('v > 0', 'the sensor read nothing in the room\'s light')
  await page.locator('.sim-light').fill('1000')
  if (at250 != null) await lightReads(`v > ${at250} * 2`, 'the sensor did not read more at 1000 lux')
  if (!((await lit()) > room)) problems.push('light: 1000 lux did not light the scene more')
  if ((await page.textContent('.sim-light-out')).trim() !== '1,000 lux' && (await page.textContent('.sim-light-out')).trim() !== '1000 lux') problems.push(`light: the overlay reads ${await page.textContent('.sim-light-out')}`)
  await page.locator('.sim-light').fill('0')
  if (!((await lit()) < room)) problems.push('light: 0 lux did not darken the scene')
  await page.locator('.sim-light').fill('250')
  await page.click('.sim-tog[data-ov="light"]')
  await page.evaluate(() => window.openCodeBot.device.stop())
  if (problems.length === before) console.log('sim-ui: the ambient light overlay sets what the sensor reads and lights the scene to match')
}

// The buttons overlay is hidden at the start, the board in clear view; its
// button in the bar shows it, its keys press CodeX's buttons, and the button
// hides it again.
{
  const before = problems.length
  const shown = () => page.evaluate(() => !document.querySelector('.sim-ov-buttons').hidden)
  if (await shown()) problems.push('buttons: the overlay shows from the start')
  if (await page.$eval('.sim-tog[data-ov="buttons"]', (b) => b.getAttribute('aria-pressed')) !== 'false') problems.push('buttons: its button reads as pressed at the start')
  if (await page.$('.sim-bar .cx-btn, .sim-bar .sim-light')) problems.push('buttons: the bar still has the board\'s keys or the light slider')
  await page.click('.sim-tog[data-ov="buttons"]')
  if (!(await shown())) problems.push('buttons: its button did not show the overlay')
  await page.evaluate(() => window.openCodeBot.device.run(`from codex import *
while not buttons.was_pressed(BTN_B):
    pass
`))
  await page.waitForTimeout(1000)
  await page.click('.sim-ov-buttons .cx-B', { delay: 150 })
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 15000 }).catch(() => problems.push('buttons: the overlay\'s B did not press button B'))
  await page.click('.sim-tog[data-ov="buttons"]')
  if (await shown()) problems.push('buttons: its button did not hide the overlay')
  if (problems.length === before) console.log('sim-ui: the buttons overlay starts hidden; the bar shows it, its keys press CodeX\'s buttons, and the bar hides it')
}

// The settings panel is over everything on the view: with each of CodeX's
// overlays shown, and over its screen alone, every point of the panel is
// the panel's.
{
  const before = problems.length
  const ontop = () => page.evaluate(() => {
    const box = document.querySelector('.sim-settings')
    const r = box.getBoundingClientRect()
    const out = []
    for (const fx of [0.1, 0.5, 0.9]) for (const fy of [0.1, 0.5, 0.9]) {
      const el = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy)
      if (!box.contains(el)) out.push(`${fx},${fy}: ${el?.className || el?.tagName}`)
    }
    return out
  })
  for (const ov of ['rotate', 'light', 'buttons']) await page.click(`.sim-tog[data-ov="${ov}"]`)
  await page.click('.sim-gear')
  let under = await ontop()
  if (under.length) problems.push(`settings: under an overlay (${under.join('; ')})`)
  await page.screenshot({ path: `${SHOT_DIR}/ocb-sim-settings-over-overlays.png` })
  await page.click('.sim-gear')
  await page.click('.sim-full')
  await page.click('.sim-gear')
  under = await ontop()
  if (under.length) problems.push(`settings: under the screen alone (${under.join('; ')})`)
  await page.click('.sim-gear')
  await page.click('.sim-full')
  for (const ov of ['rotate', 'light', 'buttons']) await page.click(`.sim-tog[data-ov="${ov}"]`)
  if (problems.length === before) console.log('sim-ui: the settings panel is over CodeX\'s overlays and its screen alone')
}

// Every light's glow on CodeX (glowCheck), the view clear of overlays.
await glowCheck('codex')
await noSpeedControl('codex')

// The display button in CodeX's bar shows its screen alone, filling the
// view, crisp, and the program's picture on it; again, or Esc, the board.
{
  const before = problems.length
  await page.evaluate(() => window.openCodeBot.device.run('from codex import *\nimport time\ndisplay.fill(RED)\nwhile True:\n    time.sleep(0.2)\n'))
  await page.waitForFunction(() => window.openCodeBot.device.sim.view.screenImage()?.data[0] > 200, null, { timeout: 10000 }).catch(() => problems.push('lcd: the program did not fill the screen red'))
  await page.click('.sim-full')
  const lcd = await page.evaluate(() => {
    const el = document.querySelector('.sim-lcd')
    const c = el?.querySelector('canvas')
    const view = document.querySelector('.sim-view').getBoundingClientRect()
    const box = c?.getBoundingClientRect()
    const px = c?.getContext('2d').getImageData(120, 120, 1, 1).data
    return { shown: !!el && !el.hidden, fills: box && box.width >= view.width - 20 && box.height >= view.height - 20, red: px && px[0] > 200 && px[1] < 60, pressed: document.querySelector('.sim-full').getAttribute('aria-pressed') }
  })
  if (!lcd.shown || !lcd.fills) problems.push(`lcd: the button did not show the screen filling the view (${JSON.stringify(lcd)})`)
  if (!lcd.red) problems.push('lcd: the screen alone does not show the program\'s picture')
  if (lcd.pressed !== 'true') problems.push('lcd: the button does not show it is on')
  await page.screenshot({ path: `${SHOT_DIR}/ocb-sim-codex-lcd.png` })
  await page.keyboard.press('Escape')
  if (await page.evaluate(() => !document.querySelector('.sim-lcd').hidden)) problems.push('lcd: Esc did not go back to the board')
  await page.click('.sim-full')
  await page.click('.sim-full')
  if (await page.evaluate(() => !document.querySelector('.sim-lcd').hidden || document.querySelector('.sim-full').getAttribute('aria-pressed') !== 'false')) problems.push('lcd: the button again did not go back to the board')
  await page.evaluate(() => window.openCodeBot.device.stop())
  if (problems.length === before) console.log('sim-ui: the display button shows the CodeX screen alone, filling the view; again or Esc, the board')
}

// CodeAIR flies only in a build with its flight library (SIM_FLIGHT=1,
// sim/tools/flight-library.mjs), which serves the GPL's text with it.
// (A missing file answers with the app's page, so look for the text itself.)
const FLIGHT = await fetch(new globalThis.URL('licenses/GPL-2.0.txt', URL).href)
  .then((r) => r.text(), () => '').then((s) => s.includes('GNU GENERAL PUBLIC LICENSE'))
if (FLIGHT) {
  // CodeAIR: switch boards, run every CodeAIR block, and fly.
  await page.evaluate(() => { window.openCodeBot._pickTarget('codeair') })
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready' && window.openCodeBot.device.targetId === 'codeair', null, { timeout: 20000 })
  await page.evaluate(() => {
    const d = window.openCodeBot.device
    d.addEventListener('data', (e) => { window.__sim.out += new TextDecoder('latin1').decode(e.detail) })
    d.addEventListener('program-error', (e) => window.__sim.errors.push(e.detail))
    d.sim.setSpeed(8)
  })
  const airCodes = await page.evaluate(() => {
    const { Blockly, toolboxFor, generatePython } = window.openCodeBotInternals
    const types = []
    const walk = (items) => { for (const it of items || []) { if (it.kind === 'block') types.push(it.type); if (it.contents) walk(it.contents) } }
    walk(toolboxFor('codeair').contents)
    const scratch = new Blockly.Workspace()
    const out = []
    for (const type of types.filter((t) => t.startsWith('codeair'))) {
      const block = scratch.newBlock(type)
      let code = generatePython(scratch, 'codeair')
      // a move alone would rightly fail on the ground: take off first
      if (/\nfly\.(?!take_off|land|steady)/.test(code)) code = code.replace(/\nfly\./, '\nfly.take_off(0.4)\nfly.')
      out.push([type, code])
      block.dispose(false)
    }
    scratch.dispose()
    return out
  })
  for (const [type, code] of airCodes) {
    const errs = await page.evaluate(async (code) => {
      const d = window.openCodeBot.device
      window.__sim.errors = []
      await d.run(code)
      const t0 = performance.now()
      while (d.state === 'running' && performance.now() - t0 < 8000) await new Promise((r) => setTimeout(r, 25))
      if (d.state === 'running') await d.stop()
      return window.__sim.errors
    }, code)
    for (const e of errs) problems.push(`${type} ▸ ${e.name}: ${e.message} (line ${e.line})\n${code}`)
  }
  console.log(`sim-ui: ran ${airCodes.length} CodeAIR blocks on the simulator`)

  // A flight at real speed: take off, light up, and see it in the air.
  await page.evaluate(() => { window.openCodeBot.device.sim.reset(); window.openCodeBot.device.sim.setSpeed(1) })
  await page.evaluate(() => window.openCodeBot.device.run(`from codeair import *
from flight import *
with recorder:
    pixels.fill(BLUE, 100)
    leds.set_mask(0b10101010, 255)
    leds.set_status(255)
    fly.take_off(0.5)
    fly.turn_left(45)
    fly.steady(5)
    fly.land()
`))
  await page.waitForFunction(() => (window.openCodeBot.device.sim.lastFrame?.devices[0].z ?? 0) > 0.45, null, { timeout: 15000 })
    .catch(() => problems.push('CodeAIR: it never got to 0.45 m'))
  await page.waitForTimeout(1500)
  await page.screenshot({ path: `${SHOT_DIR}/ocb-sim-codeair.png` })
  // its LEDs as drawn: BYTE 1, 3, 5, 7 lit blue, the others their pale lens,
  // STA green, the pixels blue; every LED on the board (whose top is 17.2 mm
  // up the model), none floating above it
  const air = await page.evaluate(() => {
    const f = [...window.openCodeBot.device.sim.view.figures.values()][0]
    const rgb = (c) => c.toArray().map((v) => +v.toFixed(2))
    return {
      lit: f.leds.slice(0, 8).map((l) => rgb(l.mat.emissive)),
      sta: rgb(f.leds[8].mat.emissive),
      lens: rgb(f.leds[0].mat.color),
      pixel: rgb(f.pixels[0].mat.emissive),
      heights: [...f.leds, ...f.pixels].map((l) => +(l.mesh.position.y * 1000).toFixed(1)),
    }
  })
  const blueOf = ([r, g, b]) => b > 0.5 && r < b / 2
  const greenOfAir = ([r, g, b]) => g > 0.5 && r < g / 3 && b < g / 3
  const seated = air.heights.every((y) => (y > 17 && y < 19.5) || (y > 14 && y < 15.4))
  if (!air.lit.every((c, n) => (n % 2 ? blueOf(c) : Math.max(...c) === 0)) || !greenOfAir(air.sta) || Math.min(...air.lens) < 0.5 || !blueOf(air.pixel) || !seated) {
    problems.push(`CodeAIR LEDs: drawn ${JSON.stringify(air)}`)
  } else console.log('sim-ui: CodeAIR\'s LEDs lit blue on the board and STA green, unlit ones pale')

  // What its camera sees (view/codeair-camera.js): under the board, looking
  // straight down with its picture's top toward the nose; shown in the view's
  // corner by the bar's camera button, and never drawn while hidden.
  const eye = await page.evaluate(async () => {
    const view = window.openCodeBot.device.sim.view
    const f = [...view.figures.values()][0]
    const e = f.eye
    let drawn = 0
    const draw = e.drawPip.bind(e)
    e.drawPip = (...a) => { drawn++; return draw(...a) }
    const wait = (ms) => new Promise((r) => setTimeout(r, ms))
    const btn = document.querySelector('.sim-camview')
    const shown = () => { const p = document.querySelector('.sim-pip'); return !!p && !p.hidden }
    const out = { button: !!btn && btn.offsetParent !== null, pressedBefore: btn?.getAttribute('aria-pressed') }
    view._touch(); await wait(400)
    out.hiddenDraws = drawn; out.shownBefore = shown()
    btn.click(); await wait(400)
    out.pressed = btn.getAttribute('aria-pressed'); out.shown = shown(); out.draws = drawn
    const box = document.querySelector('.sim-pip').getBoundingClientRect()
    out.box = [box.x, box.y, box.width, box.height].map(Math.round)
    // a picture of the floor, not a blank box: read back as drawn (in the
    // same task as the drawing, before the page shows it)
    view._render()
    const gl = view.renderer.domElement, k = gl.width / gl.getBoundingClientRect().width
    const cr = gl.getBoundingClientRect()
    const c = document.createElement('canvas')
    c.width = Math.round((box.width - 8) * k); c.height = Math.round((box.height - 8) * k)
    const g = c.getContext('2d')
    g.drawImage(gl, (box.x - cr.x + 4) * k, (box.y - cr.y + 4) * k, c.width, c.height, 0, 0, c.width, c.height)
    const d = g.getImageData(0, 0, c.width, c.height).data
    const shades = new Set()
    for (let i = 0; i < d.length; i += 4) shades.add((d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | d[i + 2] >> 4)
    out.shades = shades.size
    // which way it looks, in the room: down; its picture's top toward the nose, its right to the drone's right
    e.camera.updateMatrixWorld(true)
    f.root.updateMatrixWorld(true)
    const V = e.camera.position.constructor
    const look = e.camera.getWorldDirection(new V())
    const up = new V(0, 1, 0).transformDirection(e.camera.matrixWorld)
    const nose = new V(1, 0, 0).transformDirection(f.root.matrixWorld)
    out.down = +look.y.toFixed(2)
    out.upNose = +up.dot(nose).toFixed(2)
    return out
  })
  await page.screenshot({ path: `${SHOT_DIR}/ocb-sim-codeair-camera.png` })
  const off = await page.evaluate(async () => {
    document.querySelector('.sim-camview').click()
    await new Promise((r) => setTimeout(r, 300))
    const p = document.querySelector('.sim-pip')
    return { pressed: document.querySelector('.sim-camview').getAttribute('aria-pressed'), hidden: !p || p.hidden }
  })
  if (!eye.button || eye.pressedBefore !== 'false' || eye.shownBefore || eye.hiddenDraws !== 0 || eye.pressed !== 'true' || !eye.shown
    || eye.draws < 1 || eye.down > -0.9 || eye.upNose < 0.9 || eye.shades < 8 || off.pressed !== 'false' || !off.hidden) {
    problems.push(`CodeAIR camera view: ${JSON.stringify({ ...eye, off })}`)
  } else console.log(`sim-ui: CodeAIR's camera view shown and hidden by its button, looking down, nose up the picture, not drawn while hidden`)
  const airLens = await page.evaluate(lensesSeated)
  if (airLens.length) problems.push(`CodeAIR NeoPixels: ${airLens.join(' | ')}`)
  else console.log('sim-ui: CodeAIR\'s NeoPixels lit in the cup in each one\'s top, above and below the arms')
  await page.evaluate(() => window.openCodeBot.device.stop())
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 20000 })
  const landed = await page.evaluate(() => window.openCodeBot.device.sim.lastFrame.devices[0].z)
  if (landed > 0.08) problems.push(`CodeAIR: stopped inside with recorder:, it did not land (at ${landed} m)`)
  else console.log('sim-ui: CodeAIR flew, and a stop landed it')
  await glowCheck('codeair')
  await noSpeedControl('codeair')

  // camera.take() in the page: each frame drawn by the view at the drone's
  // pose (view.js capture), colour then grey, costing take()'s 25 ms of
  // simulated time however long the drawing took, and the frame the
  // picture's (the court lines and the floor's grain), not the floor map.
  // Held 0.5 m over the drone's start (as on a stand, and as the headless
  // camera tests hold it): a camera resting on the floor sees a few
  // centimetres of it, plain or crossed by a line depending on where the
  // flight before set it down, which depends on how fast the machine ran it.
  await page.evaluate(() => { const s = window.openCodeBot.device.sim; s.reset(); s.hold({ x: 0, y: 0, z: 0.5, heading: Math.PI / 2, roll: 0, pitch: 0 }) })
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready' && window.openCodeBot.device.sim.lastFrame?.devices[0].z > 0.45, null, { timeout: 20000 })
  const caps = await page.evaluate(async () => {
    const d = window.openCodeBot.device
    const view = d.sim.view
    const drawn = []
    let colourPx = null
    const capture = view.capture.bind(view)
    view.capture = (m) => {
      const px = capture(m)
      drawn.push({ w: m.w, h: m.h, gray: m.gray, n: px?.length ?? 0, at: ['x', 'y', 'z', 'heading'].map((k) => Number(m.snapshot?.[k]?.toFixed?.(3) ?? NaN)) })
      if (px && !m.gray) colourPx = Array.from(px)
      return px
    }
    let out = ''
    const onData = (e) => { out += new TextDecoder('latin1').decode(e.detail) }
    d.addEventListener('data', onData)
    d.run(`from codeair import *
import espcamera, time
def shades(f, step):
    return len(set(f[x, y] for x in range(0, f.width, step) for y in range(0, f.height, step)))
t0 = time.monotonic_ns()
f = camera.take()
print('colour', f.width, f.height, f.bits_per_value, (time.monotonic_ns() - t0) // 1000000, shades(f, 4))
camera.reconfigure(pixel_format=espcamera.PixelFormat.GRAYSCALE)
g = camera.take()
print('grey', g.width, g.height, g.bits_per_value, shades(g, 4))
`)
    const t0 = performance.now()
    while (!/grey \d/.test(out) && performance.now() - t0 < 20000) await new Promise((r) => setTimeout(r, 100))
    d.removeEventListener('data', onData)
    view.capture = capture
    return { out: out.replace(/\r/g, ''), drawn, colourPx }
  })
  const { colourPx } = caps
  delete caps.colourPx
  const colour = /colour (\d+) (\d+) (\d+) (\d+) (\d+)/.exec(caps.out), grey = /grey (\d+) (\d+) (\d+) (\d+)/.exec(caps.out)
  if (!colour || !grey || colour.slice(1, 5).join() !== '160,120,16,25' || Number(colour[5]) < 8 || grey.slice(1, 4).join() !== '160,120,8'
    || Number(grey[4]) < 3 || caps.drawn.length !== 2 || caps.drawn[0].n !== 38400 || caps.drawn[1].n !== 19200) {
    problems.push(`CodeAIR camera.take(): ${JSON.stringify(caps)}`)
    // the colour frame as the page drew it (RGB565, high byte first), kept with the screenshots
    if (colourPx) {
      const sharp = (await import('sharp')).default
      const rgb = Buffer.alloc(160 * 120 * 3)
      for (let i = 0; i < 160 * 120; i++) {
        const v = (colourPx[2 * i] << 8) | colourPx[2 * i + 1]
        rgb[3 * i] = ((v >> 11) & 31) << 3; rgb[3 * i + 1] = ((v >> 5) & 63) << 2; rgb[3 * i + 2] = (v & 31) << 3
      }
      ;(await import('node:fs')).mkdirSync(SHOT_DIR, { recursive: true })
      await sharp(rgb, { raw: { width: 160, height: 120, channels: 3 } }).png().toFile(`${SHOT_DIR}/codeair-camera-take.png`)
    }
  } else console.log(`sim-ui: CodeAIR's camera.take() drawn by the page, colour and grey, ${colour[5]} and ${grey[4]} shades, 25 ms each`)
  await page.evaluate(() => { const s = window.openCodeBot.device.sim; s.release(); s.reset() })
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 20000 })

  // A close look: the wheel brings the camera within 3 cm of the board, and
  // the near plane comes in with it (nothing cut away).
  {
    const box = await (await page.$('.sim-canvas')).boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, -300); await page.waitForTimeout(20) }
    const close = await page.waitForFunction(() => {
      const v = window.openCodeBot.device.sim.view
      const d = v.camera.position.distanceTo(v.controls.target)
      return d < 0.035 && { d, near: v.camera.near, aimY: v.controls.target.y }
    }, null, { timeout: 15000 }).then((h) => h.jsonValue(), () => null)
    if (!close || close.near > close.d * 0.2 || close.aimY > 0.03) problems.push(`CodeAIR: no close look at the board (${JSON.stringify(close)})`)
    else console.log('sim-ui: the camera comes within 3 cm of CodeAIR\'s board')
    await page.evaluate(() => window.openCodeBot.device.sim.setCamera('rotate'))
  }

  // A click on the model's BTN-0 presses it; a click on its reset holds the
  // board in reset (LEDs off) and, let go, runs the program again from the top.
  {
    const before = problems.length
    // Held for at least holdMs; with `whileHeld`, held until `until` is true of what it
    // returns (or 10 s pass), so a slow machine (the deploy's runner) gets there in its
    // own time rather than being read at a fixed moment. Returns the last reading.
    // Where a key is on the page once it has stopped moving there: the camera eases after a
    // change of view, and Chase follows a board in flight, so a point read once can be stale
    // by the time the mouse presses it.
    const steadyPoint = async (n) => {
      let last = null
      for (const t0 = Date.now(); Date.now() - t0 < 10000;) {
        const at = await page.evaluate((k) => window.openCodeBot.device.sim.view.keyPoint(k), n)
        if (!at) return null
        if (last && Math.hypot(at.x - last.x, at.y - last.y) < 1) return at
        last = at
        await page.waitForTimeout(100)
      }
      return last
    }
    // A press lands on the key, or it is let go and aimed again. The view's own record of the
    // keys held down says whether it landed; a miss records what was under the mouse.
    const isDown = (k) => page.evaluate((key) => window.openCodeBot.device.sim.view.down.has(key), k)
    const click = async (n, holdMs = 150, whileHeld = null, until = () => true) => {
      let landed = false
      const tries = []
      for (const t0 = Date.now(); !landed && Date.now() - t0 < 10000;) {
        const at = await steadyPoint(n)
        if (!at) { problems.push(`CodeAIR: no ${n} button on the model`); return null }
        await page.mouse.move(at.x, at.y)
        await page.mouse.down()
        landed = await isDown(n)
        if (!landed) {
          // what was under the mouse, for the failure to say why it missed
          tries.push(await page.evaluate(({ x, y }) => {
            const view = window.openCodeBot.device.sim.view
            const s = window.openCodeBot.device.sim.lastFrame?.devices[0] ?? {}
            const el = document.elementFromPoint(x, y)
            return {
              at: [Math.round(x), Math.round(y)], on: el?.className?.baseVal ?? el?.className ?? el?.tagName,
              cursor: view.renderer.domElement.style.cursor, down: [...view.down],
              pose: [s.x, s.y, s.z, s.heading].map((v) => v === undefined ? null : +v.toFixed(3)),
              cam: view.camera.position.toArray().map((v) => +v.toFixed(3)), focus: document.activeElement?.id || document.activeElement?.tagName,
            }
          }, at))
          await page.mouse.up()
        }
      }
      if (!landed) {
        const presses = await page.evaluate(() => window.__presses.slice(-6))
        problems.push(`CodeAIR: a click never landed on the ${n} key (${tries.length} tries; first ${JSON.stringify(tries[0])}; last ${JSON.stringify(tries.at(-1))}; presses ${JSON.stringify(presses)})`)
        return null
      }
      await page.waitForTimeout(holdMs)
      let held = whileHeld && await page.evaluate(whileHeld)
      for (const t0 = Date.now(); whileHeld && !until(held) && Date.now() - t0 < 10000;) {
        await page.waitForTimeout(50)
        held = await page.evaluate(whileHeld)
      }
      await page.mouse.up()
      return held
    }
    // Which keys the model's clicks pressed, for a failure to say whether a click missed.
    await page.evaluate(() => {
      const view = window.openCodeBot.device.sim.view
      window.__presses = []
      if (!view.__pressWatched) {
        const press = view._press.bind(view)
        view._press = (n, down) => { window.__presses.push([n, down, window.openCodeBot.device.state]); press(n, down) }
        view.__pressWatched = true
      }
    })
    await page.evaluate(() => { window.__sim.out = ''; window.openCodeBot.device.run(`from codeair import *
print('top')
leds.set_mask(255, 100)
while not buttons.was_pressed(0):
    pass
print('pressed 0')
while True:
    pass
`) })
    await page.waitForFunction(() => window.__sim.out.includes('top') && window.openCodeBot.device.state === 'running', null, { timeout: 30000 })
      .catch(() => problems.push('CodeAIR: the button program never started'))
    // Straight down onto the board, 15 cm over its keys: Universal, flown there as a student
    // would. From the side (Rotate) the model hides BTN-0 and BTN-1, and a click on a hidden
    // key presses nothing (keys.js). Universal's own place, 1.6 m up and looking in at an
    // angle, failed two ways: a 4 mm key there is one pixel, so a click a pixel off missed;
    // and at some headings the drone came to rest at after its flight, another part of it
    // stands between that camera and reset. From straight above, nothing covers the keys
    // whatever the heading, and each is a target about 14 pixels across (measured: the same
    // at every heading tried).
    await page.evaluate(() => window.openCodeBot.device.sim.setCamera('universal'))
    const apart = await page.evaluate(() => {
      const view = window.openCodeBot.device.sim.view
      const f = [...view.figures.values()][0]
      const over = f.keyCentre(0).add(f.keyCentre(1)).add(f.keyCentre('reset')).multiplyScalar(1 / 3)
      view.camera.position.set(over.x, over.y + 0.15, over.z + 0.0001)
      view.camera.lookAt(over)
      view.camera.updateMatrixWorld()
      view._touch()
      const a = view.keyPoint(0), b = view.keyPoint('reset')
      return Math.hypot(a.x - b.x, a.y - b.y)
    })
    if (!(apart >= 40)) problems.push(`CodeAIR: from above, its keys are too close together to click (${apart} px apart)`)
    // held until the program has seen it, however long a slow machine takes
    await click(0, 150, () => window.__sim.out.includes('pressed 0'), (seen) => seen)
    await page.waitForFunction(() => window.__sim.out.includes('pressed 0'), null, { timeout: 15000 })
      .catch(async () => problems.push(`CodeAIR: a click on the model did not press BTN-0 (${JSON.stringify(await page.evaluate(() => ({ presses: window.__presses, out: window.__sim.out, state: window.openCodeBot.device.state })))})`))
    const held = await click('reset', 600, () => {
      const s = window.openCodeBot.device.sim.lastFrame.devices[0]
      return { reset: s.reset, leds: s.leds.slice(0, 8).every((v) => v === 0), state: window.openCodeBot.device.state }
    }, (h) => h?.reset && h.leds && h.state !== 'running')
    if (!held?.reset || !held.leds || held.state === 'running') problems.push(`CodeAIR: reset held did not hold the board in reset (${JSON.stringify(held)})`)
    await page.waitForFunction(() => (window.__sim.out.match(/top/g) || []).length >= 2 && window.openCodeBot.device.state === 'running', null, { timeout: 8000 })
      .catch(async () => problems.push(`CodeAIR: after reset the program did not start again (${JSON.stringify(await page.evaluate(() => [window.__sim.out, window.openCodeBot.device.state]))})`))
    // The propellers stop wherever the flight left them, and at this heading one can rest
    // with a blade over reset (150 and 330 degrees, measured): a click passes through it.
    // Each angle in turn, the pointer over reset shows the hand that says a click presses it.
    {
      await page.evaluate(() => {
        const f = [...window.openCodeBot.device.sim.view.figures.values()][0]
        f.__update = f.update
        f.update = (s) => { f.__update(s); f.props.forEach((p, i) => { p.rotation.y = (i === 0 || i === 3 ? 1 : -1) * window.__propAt }) }
      })
      const hidden = []
      for (let deg = 0; deg < 360; deg += 15) {
        await page.evaluate((deg) => { window.__propAt = deg * Math.PI / 180; window.openCodeBot.device.sim.view._touch() }, deg)
        await page.waitForTimeout(150)
        const at = await page.evaluate(() => window.openCodeBot.device.sim.view.keyPoint('reset'))
        await page.mouse.move(at.x + 40, at.y + 40)
        await page.mouse.move(at.x, at.y)
        if (await page.evaluate(() => window.openCodeBot.device.sim.view.renderer.domElement.style.cursor) !== 'pointer') hidden.push(deg)
      }
      await page.evaluate(() => { const f = [...window.openCodeBot.device.sim.view.figures.values()][0]; f.update = f.__update })
      if (hidden.length) problems.push(`CodeAIR: a propeller at rest hides reset from a click (at ${hidden.join(', ')} degrees)`)
    }
    await page.evaluate(() => window.openCodeBot.device.stop())
    // in flight, a reset cuts the motors: it drops, it does not land
    await page.evaluate(() => window.openCodeBot.device.run(`from codeair import *
from flight import *
with recorder:
    fly.take_off(0.5)
    fly.steady(20)
`))
    await page.waitForFunction(() => (window.openCodeBot.device.sim.lastFrame?.devices[0].z ?? 0) > 0.45, null, { timeout: 15000 })
      .catch(() => problems.push('CodeAIR: it never got to 0.45 m before the reset'))
    // The reset pressed as a click that finds it presses it (the view's own press; a click
    // finding the key is checked on the ground above). In flight the drone wobbles, and a
    // click aimed at a 4 mm key on a moving board tests the aim, not the reset.
    await page.evaluate(() => window.openCodeBot.device.sim.view._press('reset', true))
    const fell = await page.waitForFunction(() => {
      const s = window.openCodeBot.device.sim.lastFrame.devices[0]
      return s.z < 0.05 && { z: s.z, reset: s.reset, state: window.openCodeBot.device.state }
    }, null, { timeout: 15000 }).then((h) => h.jsonValue(), async () => page.evaluate(() => {
      const s = window.openCodeBot.device.sim.lastFrame.devices[0]
      return { z: s.z, reset: s.reset, state: window.openCodeBot.device.state }
    }))
    await page.evaluate(() => window.openCodeBot.device.sim.view._press('reset', false))
    if (!(fell?.z < 0.05) || !fell.reset) problems.push(`CodeAIR: a reset in flight did not drop it (${JSON.stringify(fell)})`)
    await page.waitForTimeout(300)
    await page.evaluate(() => window.openCodeBot.device.stop())
    await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 20000 }).catch(() => {})
    await page.evaluate(() => window.openCodeBot.device.sim.setCamera('rotate'))
    if (problems.length === before) console.log('sim-ui: a click on CodeAIR\'s BTN-0 pressed it; its reset restarted the program, with a propeller over it or not, and in flight dropped it')
  }

  // CodeAIR in the student's hand (view/handles.js): the bar's move button
  // shows arrows and rings over it. A drag on an arrow slides it or lifts it,
  // on a ring turns it, a press beside an arrow (within a finger's width)
  // still takes it, and a touch drags as a mouse does. The card button puts
  // the ranger card ahead of it, which the front ranger reads; the move
  // button again lets go, and it falls to the floor and settles flat.
  {
    const before = problems.length
    await page.evaluate(() => window.openCodeBot.device.stop())
    await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 20000 }).catch(() => {})
    const air = () => page.evaluate(() => {
      const s = window.openCodeBot.device.sim.lastFrame.devices[0]
      return { x: s.x, y: s.y, z: s.z, heading: s.heading, roll: s.roll, pitch: s.pitch, held: s.held, card: s.card }
    })
    const points = () => page.evaluate(() => window.openCodeBot.device.sim.view.handlePoints())
    const drag = async (from, dx, dy) => {
      await page.mouse.move(from.x, from.y)
      await page.mouse.down()
      for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + (dx * i) / 10, from.y + (dy * i) / 10)
      await page.mouse.up()
    }
    // wait for what the hand asked for to be where the world has the drone
    const settled = (test, what) => page.waitForFunction(test, null, { timeout: 10000 }).catch(async () => problems.push(`CodeAIR in hand: ${what} (${JSON.stringify(await air())})`))
    // The rangers as a program reads them, 0.3 s after the room last changed:
    // the front ranger measures every 100 ms and the flight controller keeps
    // its newest log packet, so a read straight after the card goes in can
    // still be the room's distance, on a CodeAIR as here.
    const rangers = async () => {
      await page.evaluate(() => { window.__sim.out = ''; window.openCodeBot.device.run('from codeair import *\nfrom flight import *\nimport time\ntime.sleep(0.3)\nr = get_data(RANGERS)\nfor i in range(100):\n    if None not in r:\n        break\n    time.sleep(0.05)\n    r = get_data(RANGERS)\nprint("R", r)\n') })
      // (each ranger reports at its own rate: a first read may come before one has)
      await page.waitForFunction(() => /R \(/.test(window.__sim.out) && window.openCodeBot.device.state === 'ready', null, { timeout: 20000 }).catch(() => {})
      const m = await page.evaluate(() => /R \(([^)]*)\)/.exec(window.__sim.out)?.[1])
      return m ? m.split(',').map(Number) : null
    }

    await page.click('.sim-hands')
    const shown = await page.waitForFunction(() => window.openCodeBot.device.sim.view.handlePoints(), null, { timeout: 5000 }).then(() => true, () => false)
    if (!shown || (await page.getAttribute('.sim-hands', 'aria-pressed')) !== 'true') problems.push('CodeAIR in hand: the move button did not show the handles')
    const s0 = await air()
    let p = await points()
    if (shown && p) {
      // the forward arrow, pressed 18 px to the side of its line, dragged 80 px out along it
      const a = p.arrows.X, c = p.centre
      const len = Math.hypot(a.x - c.x, a.y - c.y), ux = (a.x - c.x) / len, uy = (a.y - c.y) / len
      await drag({ x: a.x - uy * 18, y: a.y + ux * 18 }, ux * 80, uy * 80)
      await settled(`(() => { const s = window.openCodeBot.device.sim.lastFrame.devices[0]
        return s.held && (s.x - ${s0.x}) * Math.cos(${s0.heading}) + (s.y - ${s0.y}) * Math.sin(${s0.heading}) > 0.02 })()`, 'the forward arrow did not slide it forward')
      // up: the up arrow dragged 60 px up the page
      p = await points()
      await drag(p.arrows.Z, 0, -60)
      await settled('window.openCodeBot.device.sim.lastFrame.devices[0].z > 0.02', 'the up arrow did not lift it')
      // turned: the heading ring dragged round its middle, a touch this time
      p = await points()
      const h0 = (await air()).heading
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
      const r = p.rings.Z, cx = p.centre.x, cy = p.centre.y
      const at = (t) => {
        const a0 = Math.atan2(r.y - cy, r.x - cx) + t, d = Math.hypot(r.x - cx, r.y - cy)
        return [{ x: cx + d * Math.cos(a0), y: cy + d * Math.sin(a0), id: 1, radiusX: 8, radiusY: 8 }]
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) })
      for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at((0.6 * i) / 10) })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false })
      await settled(`Math.abs(Math.atan2(Math.sin(window.openCodeBot.device.sim.lastFrame.devices[0].heading - ${h0}), Math.cos(window.openCodeBot.device.sim.lastFrame.devices[0].heading - ${h0}))) > 0.1`, 'a touch on the heading ring did not turn it')
      // tipped: the roll ring dragged 50 px
      p = await points()
      await drag(p.rings.X, 0, 50)
      await settled('Math.abs(window.openCodeBot.device.sim.lastFrame.devices[0].roll) > 0.08', 'the roll ring did not tip it')
      // the keyboard, the view focused: Home levels it, up three times slides it 6 cm forward,
      // Shift and left turns it 15 degrees left
      await page.focus('.sim-canvas')
      await page.keyboard.press('Home')
      await settled('Math.abs(window.openCodeBot.device.sim.lastFrame.devices[0].roll) < 0.02', 'Home did not level it')
      const k0 = await air()
      for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowUp')
      await settled(`(() => { const s = window.openCodeBot.device.sim.lastFrame.devices[0]
        const d = (s.x - ${k0.x}) * Math.cos(${k0.heading}) + (s.y - ${k0.y}) * Math.sin(${k0.heading})
        return Math.abs(d - 0.06) < 0.01 })()`, 'the up arrow key did not slide it 2 cm a press')
      await page.keyboard.press('Shift+ArrowLeft')
      await settled(`(() => { const s = window.openCodeBot.device.sim.lastFrame.devices[0]
        const d = Math.atan2(Math.sin(s.heading - ${k0.heading}), Math.cos(s.heading - ${k0.heading}))
        return Math.abs(d - Math.PI / 12) < 0.03 })()`, 'Shift and the left key did not turn it 15 degrees left')
      await page.screenshot({ path: `${SHOT_DIR}/ocb-sim-codeair-handles.png` })

      // the card: ahead of the drone, and the front ranger reads it; taken away, it reads the room
      const far = await rangers()
      await page.click('.sim-cardtog')
      await settled('!!window.openCodeBot.device.sim.lastFrame.devices[0].card', 'the card button put no card in the room')
      const near = await rangers()
      if (!far || !near || !(near[0] < 260 && near[0] < far[0] - 100)) problems.push(`CodeAIR in hand: the front ranger did not see the card (${JSON.stringify({ far, near })})`)
      // the handles are on the card now: an arrow of its moves it (the one
      // longest on the page, of those on it: the card may stand near the view's edge)
      const c0 = (await air()).card
      // the camera turned to look at the card, as a student would, from 40 cm off
      await page.evaluate(() => {
        const v = window.openCodeBot.device.sim.view
        const c = v.handles.card
        const at = v.camera.position.clone().set(c.x, c.z, -c.y)
        v.controls.target.copy(at)
        v.camera.position.copy(at).add(at.clone().set(0.25, 0.22, 0.25))
        v.controls.update()
        v._touch()
      })
      await page.waitForTimeout(300)
      p = await points()
      const box = await page.evaluate(() => {
        const r = window.openCodeBot.device.sim.view.renderer.domElement.getBoundingClientRect()
        return { left: r.left + 10, top: r.top + 10, right: r.right - 10, bottom: r.bottom - 10 }
      })
      const cc = p.centre
      const ca = Object.values(p.arrows)
        .filter((a) => a.x > box.left && a.x < box.right && a.y > box.top && a.y < box.bottom)
        .sort((a, b) => Math.hypot(b.x - cc.x, b.y - cc.y) - Math.hypot(a.x - cc.x, a.y - cc.y))[0]
      if (!ca) problems.push(`CodeAIR in hand: none of the card's arrows is on the page (${JSON.stringify(p)})`)
      else {
        const cl = Math.hypot(ca.x - cc.x, ca.y - cc.y)
        const dx = ((ca.x - cc.x) / cl) * 60, dy = ((ca.y - cc.y) / cl) * 60
        // outward, unless that leaves the view: then back toward the middle
        const out = ca.x + dx > box.left && ca.x + dx < box.right && ca.y + dy > box.top && ca.y + dy < box.bottom
        await drag(ca, out ? dx : -dx, out ? dy : -dy)
        await settled(`(() => { const c = window.openCodeBot.device.sim.lastFrame.devices[0].card; return c && Math.hypot(c.x - ${c0.x}, c.y - ${c0.y}, c.z - ${c0.z}) > 0.02 })()`, `the card's arrow did not move it (${JSON.stringify({ ca, cc, box })})`)
      }
      await page.screenshot({ path: `${SHOT_DIR}/ocb-sim-codeair-card.png` })
      // a tap on the drone puts the handles back on it, even where the card's rings cover it
      const dronePt = await page.evaluate(() => {
        const v = window.openCodeBot.device.sim.view
        const f = v.figures.values().next().value
        const p = f.root.getWorldPosition(f.root.position.clone())
        p.y += 0.012
        p.project(v.camera)
        const r = v.renderer.domElement.getBoundingClientRect()
        return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height }
      })
      await page.mouse.click(dronePt.x, dronePt.y)
      await settled("window.openCodeBot.device.sim.view.handles.target === 'drone'", `a tap on the drone did not put the handles on it (at ${JSON.stringify(dronePt)})`)
      await page.click('.sim-cardtog')
      await settled('!window.openCodeBot.device.sim.lastFrame.devices[0].card', 'the card button again did not take the card away')
    }
    // let go: it falls, and settles flat on the floor
    await page.click('.sim-hands')
    await settled(`(() => { const s = window.openCodeBot.device.sim.lastFrame.devices[0]
      return !s.held && s.z < 0.002 && Math.abs(s.roll) < 0.01 && Math.abs(s.pitch) < 0.01 })()`, 'the move button again did not let it fall and settle flat')
    if (await page.evaluate(() => window.openCodeBot.device.sim.view.handlePoints())) problems.push('CodeAIR in hand: the handles still show')
    await page.evaluate(() => window.openCodeBot.device.sim.reset())
    if (problems.length === before) console.log('sim-ui: CodeAIR in hand: arrows slid and lifted it, rings turned and tipped it (by touch too), the front ranger read the card, and let go it settled flat')
  }

  // The boards page: a CodeX remote and a CodeAIR listener, each in its own
  // worker, and the app's CodeX (still on this page's tab) listening too.
  await page.evaluate(async () => {
    const d = window.openCodeBot.device
    await d.disconnect()
    await d.simulate('codex')
  })
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 20000 })
  await page.evaluate(() => window.openCodeBot.device.run(`import radio
from codex import *
radio.on()
radio.config(channel=7)
while True:
    m = radio.receive()
    if m:
        print('app heard', m)
`))
  if (!(await page.isVisible('.sim-boards'))) problems.push('boards: no "More boards" link in the simulator bar for CodeX')
  const boards = await context.newPage()
  await boards.setViewportSize({ width: 1280, height: 900 })
  boards.on('pageerror', (e) => problems.push(`boards page error: ${e.message}`))
  boards.on('console', (m) => { if (m.type() === 'error') problems.push(`boards console error: ${m.text()}`) })
  await boards.goto(new globalThis.URL('boards.html?boards=codex,codeair', URL).href, { waitUntil: 'networkidle' })
  for (const b of await boards.$$('.bd-run')) await b.click()
  await boards.waitForFunction(() => window.boards.every((b) => b.sim.state === 'running'), null, { timeout: 20000 })
  await boards.waitForTimeout(500)
  await boards.click('.bd-card:first-child .cx-A', { delay: 150 })
  await boards.waitForFunction(() => {
    const p = window.boards[1].sim.lastFrame?.devices[0].pixels[0]
    return p && p[1] > 0 && p[0] === 0
  }, null, { timeout: 15000 }).catch(() => problems.push('boards: the CodeAIR did not hear the CodeX remote'))
  await page.waitForFunction(() => window.__sim.out.includes('app heard A'), null, { timeout: 15000 })
    .catch(() => problems.push('boards: the app, in another tab, did not hear the remote'))
  await boards.waitForTimeout(300)
  await boards.screenshot({ path: `${SHOT_DIR}/ocb-sim-boards.png` })
  console.log('sim-ui: boards page: a CodeX remote reached a CodeAIR and the app in another tab')
  await boards.close()

  // CodeAIR's factory program and a CodeX remote: hold B to pair by infrared,
  // then A takes off.
  await page.evaluate(() => window.openCodeBot.device.stop())
  const xfly = await context.newPage()
  await xfly.setViewportSize({ width: 1280, height: 900 })
  xfly.on('pageerror', (e) => problems.push(`xfly page error: ${e.message}`))
  await xfly.goto(new globalThis.URL('boards.html?boards=codex:codeair-remote,codeair:xfly', URL).href, { waitUntil: 'networkidle' })
  // What each board prints, to wait on what happens rather than on the clock
  // (a slow machine runs the boards slower than real time); heard from before
  // they run, since one board may start well before another is ready.
  await xfly.evaluate(() => {
    window.__out = window.boards.map(() => '')
    window.boards.forEach((b, i) => b.sim.addEventListener('data', (e) => { window.__out[i] += new TextDecoder().decode(e.detail) }))
  })
  for (const b of await xfly.$$('.bd-run')) await b.click()
  await xfly.waitForFunction(() => window.boards.every((b) => b.sim.state === 'running'), null, { timeout: 20000 })
  await xfly.waitForFunction(() => /No pairing found/.test(window.__out[1]), null, { timeout: 20000 })
    .catch(() => problems.push('xfly: the CodeAIR never began to seek a pairing'))
  const holdB = xfly.locator('.bd-card:first-child .cx-B')
  await holdB.dispatchEvent('pointerdown')
  await xfly.waitForFunction(() => /Ctrl mode/.test(window.__out[1]), null, { timeout: 20000 })
    .catch(() => problems.push('xfly: holding B did not pair the CodeAIR'))
  await xfly.waitForTimeout(1000)                       // the remote's ACKs, then its flight screen
  await holdB.dispatchEvent('pointerup')
  await xfly.waitForTimeout(500)
  await xfly.click('.bd-card:first-child .cx-A', { delay: 150 })
  const rose = await xfly.waitForFunction(() => (window.boards[1].sim.lastFrame?.devices[0].z ?? 0) > 0.3, null, { timeout: 15000 })
    .then(() => true, () => false)
  await xfly.screenshot({ path: `${SHOT_DIR}/ocb-sim-xfly.png` })
  if (!rose) problems.push('xfly: the CodeAIR did not pair and take off from the CodeX remote')
  else console.log('sim-ui: a CodeX remote paired with CodeAIR\'s factory program by infrared and flew it')
  await xfly.close()
} else {
  // Without it CodeAIR is not offered: the app says flight is coming, and
  // the boards page leaves it out.
  await page.evaluate(() => window.openCodeBot.device.disconnect())
  await page.evaluate(() => { window.openCodeBot._pickTarget('codeair') })
  await page.waitForTimeout(300)
  await page.click('#btn-conn')
  await page.click('#btn-sim')
  await page.waitForTimeout(500)
  if (!(await page.evaluate(() => document.body.innerText.includes('Flight simulation is coming')))) problems.push('no flight: picking CodeAIR did not say flight simulation is coming')
  if (await page.evaluate(() => window.openCodeBot.device.simulating)) problems.push('no flight: a CodeAIR started in the simulator')
  const boards = await context.newPage()
  await boards.goto(new globalThis.URL('boards.html?boards=codex,codeair', URL).href, { waitUntil: 'networkidle' })
  const kinds = await boards.evaluate(() => [...document.querySelector('.bd-kind').options].map((o) => o.value))
  if (kinds.includes('codeair')) problems.push(`no flight: the boards page offers ${kinds}`)
  if ((await boards.evaluate(() => window.boards.length)) !== 1) problems.push('no flight: the boards page started a CodeAIR board')
  await boards.close()
  console.log('sim-ui: no CodeAIR flight in this build: CodeAIR is not offered, and the app says flight is coming')
}

// After all those programs: they ran on the build the page chose, and the
// service worker kept the fallback's loader and wasm for the next visit, or in
// a browser with JSPI never saw either. (Checked at the end: the CodeAIR
// clicks above are sensitive to the timing of anything added before them.)
{
  const want = FALLBACK ? 'asyncify' : 'jspi'
  const vm = await page.evaluate(() => window.openCodeBot.device.sim.vm)
  if (vm !== want) problems.push(`MicroPython: expected the ${want} build, running ${vm}`)
  else console.log(`sim-ui: ran on the ${want} build of MicroPython`)
}
{
  const cached = await page.evaluate(async () => {
    if (!(await caches.has('sim-asyncify'))) return []
    return (await (await caches.open('sim-asyncify')).keys()).map((r) => r.url.split('/').pop())
  })
  const kinds = cached.map((u) => u.split('.').pop()).sort().join(',')
  if (FALLBACK ? kinds !== 'js,wasm' : cached.length) problems.push(`the sim-asyncify cache holds ${cached.join(', ') || 'nothing'}`)
  else console.log(`sim-ui: the service worker ${FALLBACK ? 'kept the Asyncify build once fetched' : 'never saw the Asyncify build'}`)
}
await browser.close()
server?.kill()

if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('sim-ui: all good')
