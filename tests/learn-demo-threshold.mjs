/**
 * A demo in a pack (docs/mission-packs.md, "Demos"): `--Demo name={threshold}/--`
 * in an objective's instructions shows the app's threshold demo there, and it
 * plays: the camera's picture and its black and white copy, cut where the
 * slider says. It is the app's own: no frame, nothing from the pack runs.
 * Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}
let server = null
if (!(await reachable(BASE))) {
  server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable(BASE)); i++) await new Promise((r) => setTimeout(r, 250))
}

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

const PACK = {
  format: 6,
  id: 'DEMOPACK',
  title: 'Demo pack',
  brief: 'For the tests',
  board: 'codex',
  runs: 'sim',
  missions: [{
    id: 'DEMOPACK_M',
    title: 'Line Patrol',
    brief: 'Draw the line',
    flow: [{
      type: 'objective',
      id: 'DEMOPACK_1',
      title: 'Drawing the line',
      instructions: 'Turn the picture **black and white**.\n\n--Demo name={threshold}/--\n\nNow code it.',
      code: 'from codex import *\n',
      goals: [{ md: 'Print hi', check: { prints: 'hi' } }],
    }],
  }],
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await context.addInitScript(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.goto(BASE, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)

await page.setInputFiles('#pack-input', { name: 'demo.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(PACK)) })
await page.click('#learn-drawer .pack-card.is-fresh')
// Into the mission, past its introduction, to the objective.
await page.click('#learn-pane [data-mission="0"]')
await page.click('#learn-pane [data-learn="next"]')

const shown = await page.waitForSelector('.learn-md .pack-demo[data-demo="threshold"] input[type="range"]', { timeout: 30000 }).then(() => true, () => false)
check(shown, 'the threshold demo is in the instructions, with its slider')
check((await page.$$('.learn-md iframe')).length === 0, 'the app\'s own, in no frame')
const order = await page.evaluate(() => {
  const md = document.querySelector('.learn-md')
  const text = md.textContent
  return text.indexOf('black and white') < text.indexOf('Try a threshold') && text.indexOf('Try a threshold') < text.indexOf('Now code it')
})
check(order, 'where the instructions place it')

// A pixel of the black and white picture: on the line (x 80, y 0), and on the floor's dimmer left (x 20, y 60).
const pixel = (x, y) => page.evaluate(([x, y]) => document.querySelector('.pack-demo .demo-bw').getContext('2d').getImageData(x, y, 1, 1).data[0], [x, y])
const grey = (x, y) => page.evaluate(([x, y]) => document.querySelector('.pack-demo .demo-grey').getContext('2d').getImageData(x, y, 1, 1).data[0], [x, y])
check(await page.waitForFunction(() => document.querySelector('.pack-demo .demo-grey').getContext('2d').getImageData(20, 60, 1, 1).data[0] > 100, null, { timeout: 10000 }).then(() => true, () => false), 'the camera\'s picture is drawn, a light floor')
check((await grey(80, 0)) < 100, 'with a dark line')
check((await pixel(80, 0)) === 0 && (await pixel(20, 60)) === 255, 'at the cutoff it starts at, the line is black and the floor white')

const slide = (v) => page.evaluate((v) => {
  const s = document.querySelector('.pack-demo input[type="range"]')
  s.value = String(v)
  s.dispatchEvent(new Event('input'))
}, v)
await slide(250)
check((await pixel(20, 60)) === 0, 'slid high, the floor goes black too')
check((await page.textContent('.pack-demo .demo-value')) === '250', 'and the cutoff shows')
await slide(10)
check((await pixel(80, 0)) === 255, 'slid low, even the line goes white')

await browser.close()
server?.kill()
if (problems.length) {
  console.log(`\n${problems.length} problem(s):\n  ${problems.join('\n  ')}`)
  process.exit(1)
}
console.log('\nThe demo checks passed.')
