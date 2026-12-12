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
await browser.close()
server?.kill()

if (problems.length) {
  console.log(`\n${problems.length} problem(s):`)
  problems.forEach((p) => console.log(`  - ${p}`))
  process.exit(1)
}
console.log('\nall ok')
