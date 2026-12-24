/**
 * A part too small to tap is picked by a tap near it (view.js partsAt): on a
 * Pixel 7 CodeX's NeoPixel is about 7 pixels across, smaller than a
 * fingertip, and Light Show's first step asks the student to click one. A tap
 * just off it names it after the part under the tap, and meets a `pick`
 * check; a tap on a small part (another NeoPixel, a button) names it alone, a
 * tap on a large part still names that part first, a tap far off names no
 * NeoPixel, and one turned away from the camera is not named. At a
 * Chromebook's size the mouse gets a smaller reach. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium, devices } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4235/'

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}
let server = null
if (!(await reachable(BASE))) {
  server = spawn('npx', ['vite', 'preview', '--port', '4235', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable(BASE)); i++) await new Promise((r) => setTimeout(r, 250))
}

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

// [name, device, touch, how far off the NeoPixel's centre a tap still names it, how far names none]
const SIZES = [
  ['Pixel 7', devices['Pixel 7'], true, 6, 40],
  ['Chromebook 1366x768', { viewport: { width: 1366, height: 768 } }, false, 9, 30],
]


// Over the whole board on the page, lights off and on: no tap names two of the
// parts a lesson tells apart (NeoPixels, buttons, LEDs). (Parts that hold one
// another, a battery in its holder, are named together.)
const scan = (page) => page.evaluate(() => {
  const v = window.openCodeBot.device.sim.view
  const f = [...v.figures.values()][0]
  const r = v.renderer.domElement.getBoundingClientRect()
  const tell = /^(Neo_\d|BTN_\w+|LED_\w+)$/
  const bad = new Set()
  for (const lit of [0, 1]) {
    f.lights?.forEach((l) => l.set?.(lit))
    for (let x = r.left; x < r.right; x += 8) for (let y = r.top; y < r.bottom; y += 8) {
      const n = v.partsAt(x, y, 44)
      if (new Set(n.filter((m) => tell.test(m))).size > 1) bad.add(n.join(' + '))
    }
  }
  f.lights?.forEach((l) => l.set?.(0))
  return [...bad]
})

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
for (const [name, device, touch, near, far] of SIZES) {
  console.log(name)
  const context = await browser.newContext({ ...device, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.on('pageerror', (e) => problems.push(`${name}: page error: ${e.message}`))
  await page.addInitScript(() => {
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.device.v1', 'codex')
  })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  await page.click('#btn-conn')
  await page.click('#btn-sim')
  await page.waitForFunction(() => !!window.openCodeBot.device.sim.view?.partBox?.(/^Neo_0$/), null, { timeout: 30000 })
  await page.waitForTimeout(800)
  await page.evaluate(() => {
    window.picks = []
    window.openCodeBot.device.sim.addEventListener('pick', (e) => window.picks.push([].concat(e.detail)))
  })
  const box = (re) => page.evaluate((re) => window.openCodeBot.device.sim.view.partBox(new RegExp(re)), re)
  const centre = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
  // What one tap (a click at a desktop's size) at p names: [] for none.
  const tapAt = async (p) => {
    await page.evaluate(() => (window.picks = []))
    if (touch) await page.touchscreen.tap(p.x, p.y)
    else await page.mouse.click(p.x, p.y)
    await page.waitForTimeout(150)
    return page.evaluate(() => window.picks[0] ?? [])
  }

  const neo = await box('^Neo_0$')
  const c = centre(neo)
  console.log(`  NeoPixel 0 is ${neo.w.toFixed(1)} by ${neo.h.toFixed(1)} pixels`)
  check(neo.w / 2 < near && neo.h / 2 < near, `${name}: a tap ${near} pixels off the NeoPixel's centre lands off it`)
  check((await tapAt(c))[0] === 'Neo_0', `${name}: a tap on the NeoPixel names it first`)
  for (const [dx, dy] of [[near, 0], [-near, 0], [0, near], [0, -near]]) {
    const names = await tapAt({ x: c.x + dx, y: c.y + dy })
    check(names.includes('Neo_0'), `${name}: a tap ${near} pixels off it (${dx}, ${dy}) names NeoPixel 0 (${names.join(', ')})`)
  }
  const off = await tapAt({ x: c.x, y: c.y + far })
  check(!off.some((n) => /^Neo_/.test(n)), `${name}: a tap ${far} pixels below it names no NeoPixel (${off.join(', ')})`)

  // A tap off the NeoPixel meets a pick check for it, through the app.
  await page.evaluate(() => window.openCodeBot.learn.watcher.start([{ md: 'Click NeoPixel 0', check: { pick: '^Neo_0$' } }]))
  const meets = page.evaluate(() => new Promise((resolve) => {
    const goals = window.openCodeBot.learn.watcher
    goals.addEventListener('goals', (e) => resolve(e.detail[0]), { once: true })
    setTimeout(() => resolve(false), 3000)
  }))
  await (touch ? page.touchscreen.tap(c.x + near, c.y) : page.mouse.click(c.x + near, c.y))
  check(await meets, `${name}: a tap ${near} pixels off NeoPixel 0 meets a pick check for ^Neo_0$`)
  await page.evaluate(() => window.openCodeBot.learn.watcher.stop())

  // A tap on a small part names it alone: never its neighbour's check met (Display Games' Button Hunting
  // asks for each of CodeX's buttons in one objective; Light Show asks for NeoPixel 0, beside NeoPixel 1).
  for (const part of ['Neo_1', 'BTN_L', 'BTN_A']) {
    const names = await tapAt(centre(await box(`^${part}$`)))
    check(names.length === 1 && names[0] === part, `${name}: a tap on ${part} names it alone (${names.join(', ')})`)
  }
  if (touch) {
    const bad = await scan(page)
    check(!bad.length, `${name}: no tap names two NeoPixels or buttons (${bad.slice(0, 4).join('; ')})`)
  }

  // A large part is still named first where it is tapped, not a small one
  // beside the tap: in Welcome's shield step, the screen on the shield.
  const shield = await box('^(CPU_shield|CPU_PCB)$')
  const onShield = await tapAt(centre(shield))
  const first = onShield[0] && (await box(`^${onShield[0].replace(/[.]/g, '\\.')}$`))
  const reach = touch ? 44 : 24
  check(!!first && first.w >= reach && first.h >= reach, `${name}: a tap on the shield names a large part first (${onShield.join(', ')})`)

  // Turned away from the camera, the NeoPixels are not named from the back.
  await page.evaluate(() => window.openCodeBot.device.sim.view.setAngles({ Y: 180 }))
  await page.waitForTimeout(600)
  const back = await box('^Neo_0$')
  if (back) {
    const b = centre(back)
    const names = [...(await tapAt(b)), ...(await tapAt({ x: b.x + near, y: b.y }))]
    check(!names.some((n) => /^Neo_/.test(n)), `${name}: turned round, a tap where NeoPixel 0 is behind the board names no NeoPixel (${names.join(', ')})`)
  } else check(false, `${name}: turned round, NeoPixel 0 is still on the page to tap behind`)
  await context.close()
}
// CodeBot on a phone: its buttons' housings (the plunger shows where the
// housing is) and an LED (a tap anywhere on its box names it) are picked by a tap beside them.
{
  const name = 'Pixel 7, CodeBot'
  console.log(name)
  const context = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block' })
  const page = await context.newPage()
  page.on('pageerror', (e) => problems.push(`${name}: page error: ${e.message}`))
  await page.addInitScript(() => {
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.device.v1', 'codebot')
  })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  await page.click('#btn-conn')
  await page.click('#btn-sim')
  await page.waitForFunction(() => !!window.openCodeBot.device.sim.view?.partBox?.(/^Cylinder\.002$/), null, { timeout: 30000 })
  await page.waitForTimeout(800)
  await page.evaluate(() => {
    window.picks = []
    window.openCodeBot.device.sim.addEventListener('pick', (e) => window.picks.push([].concat(e.detail)))
  })
  const box = (re) => page.evaluate((re) => window.openCodeBot.device.sim.view.partBox(new RegExp(re)), re)
  const tapAt = async (p) => {
    await page.evaluate(() => (window.picks = []))
    await page.touchscreen.tap(p.x, p.y)
    await page.waitForTimeout(150)
    return page.evaluate(() => window.picks[0] ?? [])
  }
  // Coding with Robots asks for a button as any of its parts (housing, plunger, cap).
  const BUTTON = /^(Cylinder\.00[2-7]|Plane\.00[235689])$/
  for (const part of ['Cylinder.002', 'Cylinder.004']) {
    const b = await box(`^${part.replace('.', '\\.')}$`)
    if (!b) { check(false, `${name}: ${part} is on the page`); continue }
    const names = await tapAt({ x: b.x - 3, y: b.y + b.h / 2 })
    check(names.some((n) => BUTTON.test(n)), `${name}: a tap 3 pixels left of the button at ${part} (${b.w.toFixed(1)} by ${b.h.toFixed(1)} pixels) names the button (${names.join(', ')})`)
  }
  // An LED is the figure's own light, named within 3 mm of it: anywhere on its box on the page.
  // Also seen from the side and corner on, where its box on the page reaches past those 3 mm.
  const look = (az, el) => page.evaluate(([az, el]) => {
    const v = window.openCodeBot.device.sim.view
    const t = v.controls.target, d = v.camera.position.distanceTo(t)
    const a = (az * Math.PI) / 180, e = (el * Math.PI) / 180
    v.camera.position.set(t.x + d * Math.cos(e) * Math.cos(a), t.y + d * Math.sin(e), t.z + d * Math.cos(e) * Math.sin(a))
    v.camera.lookAt(t)
    v.controls.update()
    v.camera.updateMatrixWorld()
  }, [az, el])
  for (const [view, at] of [['as it opens', null], ['from 45 degrees round', [45, 35]], ['from 135 degrees round', [135, 35]]]) {
    if (at) {
      await look(...at)
      await page.waitForTimeout(400)
    }
    // Every corner of each LED's box names one LED (between two LEDs, either may be the nearer), and
    // the corner where the LED is clearly the nearest names it; unless, seen from the side, a taller
    // part stands in front of the LED there, or the tap is on another part too small to tap (that
    // part is the one meant). (partsAt with a finger's reach, as a tap.)
    const missed = await page.evaluate(() => {
      const v = window.openCodeBot.device.sim.view
      const f = [...v.figures.values()][0]
      const leds = f.pickables().filter((p) => /^LED_/.test(p.name)).map((p) => v._onPage(p)).filter(Boolean)
      const mid = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
      const d = (p, q) => Math.hypot(p.x - q.x, p.y - q.y)
      const out = []
      if (leds.length !== 16) out.push(`${leds.length} LEDs on the page`)
      const hidden = (x, y, name) => {
        const hit = v._surface(f, v._rayAt(x, y))
        const p = f.pickables().find((q) => q.name === name)
        return !!hit && v._nearestDistance(p) > hit.distance + v._worldSize(f) * 0.005
      }
      for (const b of leds) {
        const others = leds.filter((o) => o !== b).map(mid)
        for (const [x, y] of [[b.x + 0.3, b.y + 0.3], [b.x + b.w - 0.3, b.y + 0.3], [b.x + 0.3, b.y + b.h - 0.3], [b.x + b.w - 0.3, b.y + b.h - 0.3]]) {
          const all = v.partsAt(x, y, 44)
          const first = all[0] && !/^LED_/.test(all[0]) && v._onPage(f.pickables().find((q) => q.name === all[0]))
          if (first && first.w < 44 && first.h < 44) continue
          const named = all.filter((n) => /^LED_/.test(n))
          const clear = d({ x, y }, mid(b)) < 0.8 * Math.min(...others.map((o) => d({ x, y }, o)))
          if (hidden(x, y, b.name)) continue
          if (named.length !== 1 || (clear && named[0] !== b.name)) out.push(`${b.name}: ${named.join(', ') || 'none'}`)
        }
      }
      return out
    })
    check(!missed.length, `${name}: ${view}, every corner of each LED's box names an LED, its own where it is the nearest (${missed.slice(0, 4).join('; ')})`)
  }
  const bad = await scan(page)
  check(!bad.length, `${name}: turned round, no tap names two LEDs or buttons (${bad.slice(0, 4).join('; ')})`)
  await context.close()
}

// Every part CodeBot's and CodeAIR's guided missions ask the student to click is one they can (CodeX's missions
// have the student turn it over first): from the camera its chapter sets, a tap
// in the middle of the ring meets the step (CodeBot's motors and encoder disc and CodeAIR's switch and USB port were behind
// the board from the mission's first view).
for (const [packId, board] of [['PWR', 'codebot'], ['FLY', 'codeair']]) {
  const pack = JSON.parse(readFileSync(new URL(`../public/learn/packs/${packId}.json`, import.meta.url), 'utf8'))
  for (const [size, device, touch] of [['Pixel 7', devices['Pixel 7'], true], ['Chromebook', { viewport: { width: 1366, height: 768 } }, false]]) {
    const name = `${size}, ${pack.title}`
    console.log(name)
    const context = await browser.newContext({ ...device, serviceWorkers: 'block' })
    const page = await context.newPage()
    page.on('pageerror', (e) => problems.push(`${name}: page error: ${e.message}`))
    await page.addInitScript((board) => {
      localStorage.setItem('opencodebot.welcome.v1', 'off')
      localStorage.setItem('opencodebot.device.v1', board)
    }, board)
    await page.goto(BASE, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => !!window.openCodeBot)
    await page.click('#btn-conn')
    await page.click('#btn-sim')
    const journeys = pack.missions.flatMap((m) => m.flow).filter((f) => f.chapters)
    const steps = journeys.flatMap((j) => {
      let camera = j.sim?.camera
      return j.chapters.flatMap((c) => {
        camera = c.camera ?? camera
        return c.steps.filter((s) => s.do?.pick && s.point?.startsWith('part:')).map((s) => ({ s, camera }))
      })
    })
    await page.waitForFunction((re) => !!window.openCodeBot.device.sim.view?.partBox?.(new RegExp(re)), steps[0].s.point.slice(5), { timeout: 30000 })
    await page.waitForTimeout(800)
    await page.evaluate(() => window.openCodeBot.device.sim.addEventListener('pick', (e) => (window.picks = [].concat(e.detail))))
    for (const { s, camera } of steps) {
      if (camera) await page.evaluate((camera) => window.openCodeBot.device.sim.view.rig.setMode(camera.mode, camera), camera)
      await page.waitForTimeout(800)
      const b = await page.evaluate((re) => { window.picks = []; return window.openCodeBot.device.sim.view.partBox(new RegExp(re)) }, s.point.slice(5))
      if (b) await (touch ? page.touchscreen.tap(b.x + b.w / 2, b.y + b.h / 2) : page.mouse.click(b.x + b.w / 2, b.y + b.h / 2))
      await page.waitForTimeout(150)
      const names = await page.evaluate(() => window.picks)
      check(names.some((n) => new RegExp(s.do.pick).test(n)), `${name}: a tap in the middle of ${s.id}'s ring meets it (${names.join(', ')})`)
    }
    await context.close()
  }
}

await browser.close()
server?.kill()

if (problems.length) {
  console.log(`\n${problems.length} problem(s):`)
  problems.forEach((p) => console.log(`  - ${p}`))
  process.exit(1)
}
console.log('\nall ok')
