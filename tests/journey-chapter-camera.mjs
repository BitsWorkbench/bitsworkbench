/**
 * A chapter's own camera (docs/mission-packs.md, format 4): as a journey's
 * chapter begins in the simulator, the view turns to the camera it names. A
 * CodeBot journey starts behind the robot (its `sim`), and its second chapter,
 * about the lights, turns the camera round to the robot's front. A chapter
 * with none leaves the camera as it is. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4244/'

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}
let server = null
if (!(await reachable(BASE))) {
  server = spawn('npx', ['vite', 'preview', '--port', '4244', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable(BASE)); i++) await new Promise((r) => setTimeout(r, 250))
}

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

const CODE = 'from botcore import *\n'
const PACK = {
  format: 4,
  id: 'CAMS',
  title: 'Camera pack',
  brief: 'For the tests',
  board: 'codebot',
  runs: 'sim',
  missions: [{
    id: 'CAMS_M',
    title: 'Cameras',
    brief: 'Look around',
    flow: [{
      type: 'journey',
      id: 'CAMS_J',
      title: 'Cameras',
      promise: 'Look at CodeBot from where each chapter needs.',
      sim: { room: 'gym', course: 'oval', camera: { mode: 'chase', turn: 0 } },
      chapters: [
        { id: 'CAMS_C1', title: 'Drive', code: CODE, steps: [{ id: 'CAMS_1', say: 'From behind, to drive.' }] },
        { id: 'CAMS_C2', title: 'Lights', camera: { mode: 'chase', turn: 180, height: 0.15 }, steps: [{ id: 'CAMS_2', say: 'From the front, to see its lights.' }] },
        { id: 'CAMS_C3', title: 'More lights', steps: [{ id: 'CAMS_3', say: 'Still from the front.' }] },
      ],
      complete: 'Done.',
    }],
  }],
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, serviceWorkers: 'block' })
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.addInitScript(() => {
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.packs.v1', 'all')
  localStorage.setItem('opencodebot.device.v1', 'codebot')
})
await page.goto(BASE, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.click('#btn-conn')
await page.click('#btn-sim')
await page.waitForFunction(() => !!window.openCodeBot.device.sim.view, null, { timeout: 30000 })
const camera = () => page.evaluate(() => {
  const sim = window.openCodeBot.device.sim
  return { mode: sim.cameraMode, turn: sim.cameraOpts?.turn ?? null, course: sim.course, mission: sim.mission }
})

await page.setInputFiles('#pack-input', { name: 'cams.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(PACK)) })
await page.click('#learn-drawer .pack-card.is-fresh')
await page.waitForFunction(() => !document.getElementById('learn-pane').hidden)
await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()))
await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()))
// Into the journey however the pack opens: its mission, the drawer's Next and journey button, the opening card.
const into = async () => {
  for (let i = 0; i < 20; i++) {
    if (await page.locator('.journey-bubble [data-journey="next"]').isVisible().catch(() => false)) return true
    for (const sel of ['.journey-centre [data-journey="begin"]', '#learn-pane [data-learn="journey"]', '#learn-pane [data-learn="next"]', '#learn-pane [data-mission="0"]']) {
      const el = page.locator(sel).first()
      if (await el.isVisible().catch(() => false)) {
        // (It may go as the pack opens on its own: the next round looks again.)
        await el.click({ timeout: 2000 }).catch(() => {})
        break
      }
    }
    await page.waitForTimeout(400)
  }
  return false
}
check(await into(), 'the journey opens at its first step')

let now = await camera()
check(now.mode === 'chase' && now.turn === 0 && now.course === 'oval', `chapter 1 has the journey's camera, behind the robot (${JSON.stringify(now)})`)
await page.click('.journey-bubble [data-journey="next"]')
await page.waitForTimeout(500)
now = await camera()
check(now.mode === 'chase' && now.turn === 180, `chapter 2's camera turns the view to the robot's front (${JSON.stringify(now)})`)
check(now.course === 'oval' && now.mission, `chapter 2's camera turns only the view: the journey's course stays laid (${JSON.stringify(now)})`)
await page.click('.journey-bubble [data-journey="next"]')
await page.waitForTimeout(500)
now = await camera()
check(now.mode === 'chase' && now.turn === 180, `chapter 3 has no camera of its own: the view stays (${JSON.stringify(now)})`)

// However the student arrives, a chapter has the same view: back on the rail, and on again.
const railTo = async (i) => {
  await page.click(`[data-rail-chapter="${i}"]`)
  await page.waitForTimeout(600)
  // a chapter left half done may ask first: carry on to the one picked
  const ask = page.locator('dialog[open] button.primary, dialog[open] [data-choice]').first()
  if (await ask.isVisible().catch(() => false)) {
    await ask.click()
    await page.waitForTimeout(600)
  }
  return camera()
}
now = await railTo(0)
check(now.turn === 0 && now.course === 'oval', `back on the rail to chapter 1: the journey's camera again (${JSON.stringify(now)})`)
now = await railTo(2)
check(now.turn === 180, `on the rail to chapter 3: chapter 2's camera, the nearest before it (${JSON.stringify(now)})`)

// Resumed in chapter 3 after a reload: the same view as played straight through.
await page.reload({ waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
if (!(await page.locator('.journey-bubble').isVisible().catch(() => false))) {
  await page.click('#btn-learn').catch(() => {})
  await page.waitForTimeout(600)
  await into()
}
await page.waitForFunction(() => !!window.openCodeBot.device.sim?.view, null, { timeout: 30000 })
await page.waitForTimeout(600)
const at = await page.evaluate(() => window.openCodeBot.learn.journey.steps?.[window.openCodeBot.learn.journey.index]?.chapter)
now = await camera()
check(at === 2 && now.turn === 180, `resumed in chapter 3: chapter 2's camera, as played straight through (chapter ${at}, ${JSON.stringify(now)})`)

await browser.close()
server?.kill()
if (problems.length) {
  console.log(`\n${problems.length} problem(s):`)
  problems.forEach((p) => console.log(`  - ${p}`))
  process.exit(1)
}
console.log('\nall ok')
