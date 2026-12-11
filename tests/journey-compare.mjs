/**
 * A journey step's `compare` card (docs/mission-packs.md, "Journeys": `show`):
 * it shows the student's program as Python, in blocks and in Python alike,
 * and sits inside the window, on a Chromebook and on a phone, and again when
 * the window is turned. Run after `npm run build`.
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

const CODE = 'from codex import *\n\ndisplay.show("Hello compare")\n'
const PACK = {
  format: 1,
  id: 'COMPARE',
  title: 'Compare pack',
  brief: 'For the tests',
  board: 'codex',
  runs: 'sim',
  missions: [{
    id: 'COMPARE_M',
    title: 'Compare',
    brief: 'See the Python',
    flow: [{
      type: 'journey',
      id: 'COMPARE_J',
      title: 'Compare',
      promise: 'See your program as Python.',
      // Met as soon as it starts: the program already shows the words.
      chapters: [{ id: 'COMPARE_C', title: 'Look', code: CODE, steps: [{ id: 'COMPARE_see', say: 'Here is your program.', do: { has: 'display.show(...)' }, show: { card: 'compare', caption: 'Your program, in Python.' } }] }],
      complete: 'Done.',
    }],
  }],
}

const SIZES = [
  ['Chromebook 1366x768', 1366, 768, false],
  ['Phone 390x844', 390, 844, true],
]

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
try {
  for (const [name, width, height, touch] of SIZES) {
    for (const mode of ['blocks', 'python']) {
      console.log(`${name}, ${mode}`)
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch })
      const page = await context.newPage()
      page.on('pageerror', (e) => problems.push(`${name} ${mode}: page error: ${e.message}`))
      await page.goto(BASE, { waitUntil: 'networkidle' })
      await page.evaluate(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))
      await page.reload({ waitUntil: 'networkidle' })
      await page.waitForFunction(() => !!window.openCodeBot)

      await page.setInputFiles('#pack-input', { name: 'compare.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(PACK)) })
      await page.click('#learn-drawer .pack-card.is-fresh')
      await page.waitForSelector('.journey-centre:not([hidden]) [data-journey="begin"]', { timeout: 30000 })
      if (mode === 'python') {
        await page.click('#btn-view')
        await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text')
      }
      await page.click('.journey-centre [data-journey="begin"]')
      await page.waitForSelector('.journey-card:not([hidden]) .journey-code', { timeout: 20000 })
      const card = await page.evaluate(() => {
        const c = document.querySelector('.journey-card')
        const r = c.getBoundingClientRect()
        return { text: c.querySelector('.journey-code').textContent, top: r.top, bottom: r.bottom, left: r.left, right: r.right, w: innerWidth, h: innerHeight }
      })
      check(card.text.includes('display.show("Hello compare")') || card.text.includes("display.show('Hello compare')"), `the card shows the program as Python (${JSON.stringify(card.text.slice(-60))})`)
      check(card.top >= 0 && card.bottom <= card.h && card.left >= 0 && card.right <= card.w, `the card is inside the window (${Math.round(card.left)},${Math.round(card.top)} to ${Math.round(card.right)},${Math.round(card.bottom)} in ${card.w}x${card.h})`)
      // Turned or resized: it moves back inside the smaller window.
      await page.setViewportSize({ width: height, height: Math.min(width, 420) })
      await page.waitForTimeout(300)
      const turned = await page.evaluate(() => {
        const r = document.querySelector('.journey-card').getBoundingClientRect()
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, w: innerWidth, h: innerHeight }
      })
      check(turned.top >= 0 && turned.bottom <= turned.h && turned.left >= 0 && turned.right <= turned.w, `turned to ${turned.w}x${turned.h}, the card is still inside it (${Math.round(turned.left)},${Math.round(turned.top)} to ${Math.round(turned.right)},${Math.round(turned.bottom)})`)
      await context.close()
    }
  }
} finally {
  await browser.close()
  server?.kill()
}

if (problems.length) {
  console.log(`\nFAILURES:\n - ${problems.join('\n - ')}`)
  process.exit(1)
}
console.log('\nall passed')
