/**
 * A step's place can name a line by its comment (checks.js: a pattern with a
 * comment at the end matches only a statement with that comment). Coding with
 * Robots' capstone has two `pass  # TODO` lines, Spin in place and Motors off:
 * `block:pass  # TODO: Motors off` is the second, in blocks and in Python,
 * where `block:pass` is the first. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4242/'

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}
let server = null
if (!(await reachable(BASE))) {
  server = spawn('npx', ['vite', 'preview', '--port', '4242', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable(BASE)); i++) await new Promise((r) => setTimeout(r, 250))
}

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

const PROGRAM = 'from botcore import *\n\nif buttons.was_pressed(1):\n    pass  # TODO: Spin in place\nelse:\n    pass  # TODO: Motors off\n'

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, serviceWorkers: 'block' })
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.addInitScript(() => {
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.device.v1', 'codebot')
})
await page.goto(BASE, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot?.learn?.journey?.places)
await page.evaluate(() => window.openCodeBot.loadConverter())
await page.evaluate((py) => {
  const app = window.openCodeBot
  app.workspace.replaceBlocks(app.blocksFromPython(py).state)
}, PROGRAM)
await page.waitForTimeout(500)

console.log('Blocks')
const first = await page.evaluate(() => window.openCodeBot.learn.journey.places.programBlock('pass')?.id)
const motors = await page.evaluate(() => window.openCodeBot.learn.journey.places.programBlock('pass  # TODO: Motors off')?.id)
const spin = await page.evaluate(() => window.openCodeBot.learn.journey.places.programBlock('pass  # TODO: Spin in place')?.id)
check(!!first && first === spin, 'block:pass is the first pass, Spin in place')
check(!!motors && motors !== spin, 'block:pass  # TODO: Motors off is another block, the else\'s')
const elseBlock = await page.evaluate(() => {
  const ws = window.openCodeBot.workspace.workspace
  const ifBlock = ws.getTopBlocks(true).flatMap((b) => b.getDescendants(false)).find((b) => b.getInput('ELSE'))
  return ifBlock?.getInputTargetBlock('ELSE')?.id ?? null
})
check(!!elseBlock && motors === elseBlock, 'and it is the block in the else')
check(!!(await page.evaluate(() => window.openCodeBot.learn.journey.places.resolve('block:pass  # TODO: Motors off'))), 'the coach can point at it')

console.log('Python')
await page.click('#btn-view')
await page.waitForSelector('#python-editor .cm-content')
await page.waitForTimeout(300)
const pyLine = async (place) => page.evaluate((place) => {
  const got = window.openCodeBot.learn.journey.places.resolve(place)
  if (!got) return null
  const view = window.openCodeBot.pythonEditor.view
  const pos = view.posAtCoords({ x: got.box.x + 2, y: got.box.y + got.box.h / 2 })
  return pos == null ? null : view.state.doc.lineAt(pos).text.trim()
}, place)
const pyMotors = await pyLine('block:pass  # TODO: Motors off')
check(pyMotors === 'pass  # TODO: Motors off', `block:pass  # TODO: Motors off is its line (${pyMotors})`)
const pyFirst = await pyLine('block:pass')
check(pyFirst === 'pass  # TODO: Spin in place', `block:pass is the first (${pyFirst})`)

await browser.close()
server?.kill()
if (problems.length) {
  console.log(`\n${problems.length} problem(s):`)
  problems.forEach((p) => console.log(`  - ${p}`))
  process.exit(1)
}
console.log('\nall ok')
