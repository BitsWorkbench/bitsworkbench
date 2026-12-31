/**
 * A room or course set while a program runs moves the simulated board, not
 * only the view and the dropdowns: a guided mission's `sim` (Coding with
 * Robots starts in the classroom) can arrive while the student's program
 * still runs in the gym. The program is stopped, as a reset stops it, and the
 * board starts again where the mission put it. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4246/'

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}
let server = null
if (!(await reachable(BASE))) {
  server = spawn('npx', ['vite', 'preview', '--port', '4246', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable(BASE)); i++) await new Promise((r) => setTimeout(r, 250))
}

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

// A board stuck running (Stop and Run waiting on it for good) fails here rather than hanging.
setTimeout(() => {
  console.log(`  FAIL  the board stopped answering\n\n${problems.length + 1} problem(s)`)
  server?.kill()
  process.exit(1)
}, 180000).unref()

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
await page.waitForFunction(() => window.openCodeBot.device.sim.isConnected && window.openCodeBot.device.sim.lastFrame, null, { timeout: 30000 })

// Where the board stands, from the world's latest frame.
const pose = () => page.evaluate(() => {
  const d = window.openCodeBot.device.sim.lastFrame.devices[0]
  return { x: d.x, y: d.y, heading: d.heading }
})
const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 0.005 && Math.abs(a.heading - b.heading) < 0.01
const settle = () => page.waitForTimeout(800)
const course = 'oval'   // a line course (props.js), as a mission's sim names one
// As a guided mission's `sim` does (app.js startSim): a room, then a course, not waited on.
const place = (room, course) => page.evaluate(([room, course]) => {
  const sim = window.openCodeBot.device.sim
  sim.setRoom(room)
  sim.setCourse(course)
}, [room, course])

// Where the classroom's course puts the board, moved there with nothing running.
await place('classroom', course)
await settle()
const there = await pose()
await place('gym', null)
await settle()
const gym = await pose()
check(!near(gym, there), `the gym's start and the classroom course's start differ (${JSON.stringify(gym)} and ${JSON.stringify(there)})`)

// The same move while a program runs in the gym.
await page.evaluate(() => { window.openCodeBot.device.sim.run('from time import sleep\nwhile True:\n    sleep(0.05)\n') })
await page.waitForFunction(() => window.openCodeBot.device.sim.state === 'running', null, { timeout: 15000 }).catch(() => {})
check(await page.evaluate(() => window.openCodeBot.device.sim.state === 'running'), 'the program runs in the gym')
await page.waitForTimeout(500)
await place('classroom', course)
await page.waitForFunction(() => window.openCodeBot.device.sim.state !== 'running', null, { timeout: 10000 }).catch(() => {})
check(await page.evaluate(() => window.openCodeBot.device.sim.state !== 'running'), 'the program is stopped by the move')
await settle()
const moved = await pose()
check(near(moved, there), `the simulated board is at the classroom course's start (${JSON.stringify(moved)}, want ${JSON.stringify(there)})`)
check(await page.evaluate(() => document.querySelector('.sim-room').value === 'classroom'), 'the room dropdown says classroom')

const ENDLESS = 'from time import sleep\nwhile True:\n    sleep(0.05)\n'
const state = () => page.evaluate(() => window.openCodeBot.device.sim.state)
// Stop, as the Stop button does; false if it never comes back.
const stops = () => page.evaluate(() => Promise.race([
  window.openCodeBot.device.sim.stop().then(() => true),
  new Promise((r) => setTimeout(() => r(false), 8000)),
]))

// Run sent while a room still loads waits for it, so Stop still stops it and it runs in the new room.
await place('gym', null)
await settle()
const gymAgain = await pose()
await page.evaluate((src) => {
  const sim = window.openCodeBot.device.sim
  sim.setRoom('classroom')
  sim.setCourse(null)
  sim.run(src)
}, ENDLESS)
await page.waitForTimeout(1500)
check((await state()) === 'running', 'a program sent while the room loads runs')
check(await stops(), 'Stop stops a program sent while the room loaded')
const classroomStart = await pose()
check(!near(classroomStart, gymAgain), `that program ran in the classroom, not the gym (${JSON.stringify(classroomStart)})`)

// A room, Run, then another room before the first has loaded: the program waits for the last room asked for, and never starts in the room left behind.
await page.evaluate((src) => {
  const sim = window.openCodeBot.device.sim
  window.__starts = []
  sim.addEventListener('state', (e) => { if (e.detail.state === 'running') window.__starts.push(!!sim._moving) })
  sim.setRoom('auditorium')
  sim.run(src)
  sim.setRoom('gym')
  sim.setCourse(null)
}, ENDLESS)
await page.waitForFunction(() => window.openCodeBot.device.sim.state === 'running', null, { timeout: 10000 }).catch(() => {})
await page.waitForTimeout(1000)
const starts = await page.evaluate(() => window.__starts)
check((await state()) === 'running' && starts.length && !starts.includes(true), `a program sent before a second move starts once the board is there (${await state()}, ${JSON.stringify(starts)})`)
check(await stops(), 'and Stop stops it')
check(near(await pose(), gymAgain), 'the board is in the room asked for last')

// Files saved on the board's drive stay on it through a move.
await page.evaluate(() => Promise.race([window.openCodeBot.device.sim.writeFile('helper.py', 'WORD = "kept"\n'), new Promise((r) => setTimeout(r, 5000))]))
await place('classroom', null)
await settle()
const said = await page.evaluate(() => new Promise((resolve) => {
  const sim = window.openCodeBot.device.sim
  let text = ''
  const on = (e) => { text += typeof e.detail === 'string' ? e.detail : new TextDecoder().decode(e.detail) }
  sim.addEventListener('data', on)
  sim.run('import helper\nprint(helper.WORD)\n')
  setTimeout(() => { sim.removeEventListener('data', on); resolve(text) }, 4000)
}))
check(/kept/.test(said), `a file saved before a move is still on the board after it (${JSON.stringify(said.slice(-80))})`)

// A room that fails to load, asked for while a program runs: the program still ends, and the board runs again.
await page.route('**/env/cafeteria/**', (route) => route.abort())
await page.evaluate((src) => { window.openCodeBot.device.sim.run(src) }, ENDLESS)
await page.waitForFunction(() => window.openCodeBot.device.sim.state === 'running', null, { timeout: 15000 }).catch(() => {})
await page.evaluate(() => window.openCodeBot.device.sim.setRoom('cafeteria'))
await page.waitForFunction(() => window.openCodeBot.device.sim.state !== 'running', null, { timeout: 10000 }).catch(() => {})
check((await state()) !== 'running', 'a move to a room that fails to load still ends the program')
await page.evaluate((src) => { window.openCodeBot.device.sim.run(src) }, ENDLESS)
await page.waitForFunction(() => window.openCodeBot.device.sim.state === 'running', null, { timeout: 15000 }).catch(() => {})
check((await state()) === 'running' && (await stops()), 'after that, a program runs and stops')

await browser.close()
server?.kill()
if (problems.length) {
  console.log(`\n${problems.length} problem(s):`)
  problems.forEach((p) => console.log(`  - ${p}`))
  process.exit(1)
}
console.log('\nall ok')
