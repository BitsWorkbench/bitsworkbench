/**
 * The simulator's room and course dropdowns show where the board is, however
 * it got there: a guided mission's `sim` moves CodeBot to its room and course
 * (Coding with Robots starts in the classroom), and the dropdowns follow, not
 * only a change made in them. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4240/'

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}
let server = null
if (!(await reachable(BASE))) {
  server = spawn('npx', ['vite', 'preview', '--port', '4240', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable(BASE)); i++) await new Promise((r) => setTimeout(r, 250))
}

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, serviceWorkers: 'block' })
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.addInitScript(() => {
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.device.v1', 'codebot')
})
await page.goto(BASE, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.click('#btn-conn')
await page.click('#btn-sim')
await page.waitForFunction(() => window.openCodeBot.device.sim.isConnected && !document.querySelector('.sim-room').closest('[hidden]'), null, { timeout: 30000 })
// The room in its dropdown; the line course is a prop (the props panel shows it), so the board's own.
const shown = () => page.evaluate(() => ({ room: document.querySelector('.sim-room').value, course: window.openCodeBot.device.sim.course ?? '' }))

check((await shown()).room === 'gym', 'CodeBot starts in the gymnasium, and the room dropdown says so')
const course = 'oval'   // a line course (props.js), as a mission's sim names one

// As a guided mission's `sim` does (app.js startSim): a room and a course.
await page.evaluate((course) => {
  const sim = window.openCodeBot.device.sim
  sim.setRoom('classroom')
  sim.setCourse(course)
}, course)
await page.waitForTimeout(300)
let now = await shown()
check(now.room === 'classroom', `a mission's room shows in the room dropdown (${now.room})`)
check(now.course === course, `a mission's course is laid as the board's course (${now.course})`)

await page.evaluate(() => window.openCodeBot.device.sim.setCourse(null))
await page.waitForTimeout(300)
now = await shown()
check(now.course === '', `the course taken up shows as none (${JSON.stringify(now.course)})`)

// The student's own choice still moves the board.
await page.selectOption('.sim-room', 'gym')
await page.waitForTimeout(300)
check((await page.evaluate(() => window.openCodeBot.device.sim.room)) === 'gym' && (await shown()).room === 'gym', 'picking a room in the dropdown moves the board there')

await browser.close()
server?.kill()
if (problems.length) {
  console.log(`\n${problems.length} problem(s):`)
  problems.forEach((p) => console.log(`  - ${p}`))
  process.exit(1)
}
console.log('\nall ok')
