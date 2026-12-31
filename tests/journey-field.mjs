/**
 * A journey place `field:2:pattern` (docs/mission-packs.md, "Journeys"): it
 * points at a block's second value, counted left to right as the student sees
 * it, in blocks and in Python alike. On a CodeX `pixels.set(0, RED, brightness=50)`
 * the second value is the brightness, though Blockly holds that field on the
 * block itself and the 0 in a block plugged into it. Run after `npm run build`.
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

const CODE = 'from codex import *\nimport time\n\npixels.set(0, RED, brightness=50)\ntime.sleep(7)\n'
const PACK = {
  format: 3,
  id: 'FIELDS',
  title: 'Field pack',
  brief: 'For the tests',
  board: 'codex',
  runs: 'sim',
  missions: [{
    id: 'FIELDS_M',
    title: 'Fields',
    brief: 'Point at a value',
    flow: [{
      type: 'journey',
      id: 'FIELDS_J',
      title: 'Brightness',
      promise: 'Change how bright the light is.',
      chapters: [{ id: 'FIELDS_C', title: 'Dim', code: CODE, steps: [{ id: 'FIELDS_dim', say: 'Make it dimmer.', point: 'field:2:pixels.set(...)', do: { has: 'pixels.set(0, RED, brightness=20)' } }] }],
      complete: 'Done.',
    }],
  }],
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
try {
  for (const mode of ['blocks', 'python']) {
    console.log(mode)
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 } })
    const page = await context.newPage()
    page.on('pageerror', (e) => problems.push(`${mode}: page error: ${e.message}`))
    await page.goto(BASE, { waitUntil: 'networkidle' })
    await page.evaluate(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))
    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForFunction(() => !!window.openCodeBot)

    await page.setInputFiles('#pack-input', { name: 'fields.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(PACK)) })
    await page.click('#learn-drawer .pack-card.is-fresh')
    await page.waitForSelector('.journey-centre:not([hidden]) [data-journey="begin"]', { timeout: 30000 })
    if (mode === 'python') {
      await page.click('#btn-view')
      await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text')
    }
    await page.click('.journey-centre [data-journey="begin"]')
    await page.waitForSelector('.journey-ring:not([hidden])', { timeout: 20000 })

    // What each place covers: in blocks the field's value, in Python the text under the middle of its box.
    const under = (place) => page.evaluate((place) => {
      const found = window.openCodeBot.learn.journey.places.resolve(place)
      if (!found) return null
      if (found.field) return String(found.field.getValue())
      const { x, y, w, h } = found.box
      const r = document.caretRangeFromPoint(x + Math.min(4, w / 2), y + h / 2)
      return r ? r.startContainer.textContent.slice(r.startOffset).match(/^\d+|^\w+/)?.[0] ?? null : null
    }, place)
    const first = await under('field:pixels.set(...)')
    const one = await under('field:1:pixels.set(...)')
    const second = await under('field:2:pixels.set(...)')
    check(first === '0', `field: is the first value, the pixel's number (${first})`)
    check(one === '0', `field:1: is the same (${one})`)
    check(second === '50', `field:2: is the second value, the brightness (${second})`)
    // Past its last value: the statement itself, never a value in the line after it.
    const third = await page.evaluate(() => {
      const p = window.openCodeBot.learn.journey.places
      const a = p.resolve('field:3:pixels.set(...)')
      const line = p.resolve('block:pixels.set(...)')
      return a && line ? { field: !!a.field, same: Math.abs(a.box.x - line.box.x) < 2 && Math.abs(a.box.y - line.box.y) < 2 } : null
    })
    check(third && !third.field && third.same, `field:3: rings the statement, not the sleep after it (${JSON.stringify(third)})`)
    const ring = await page.evaluate(() => {
      const found = window.openCodeBot.learn.journey.places.resolve('field:2:pixels.set(...)')
      const ring = document.querySelector('.journey-ring:not([hidden])')
      if (!found || !ring) return null
      const r = ring.getBoundingClientRect()
      const b = found.box
      return r.left <= b.x + 2 && r.right >= b.x + b.w - 2 && r.top <= b.y + 2 && r.bottom >= b.y + b.h - 2
    })
    check(ring === true, `the step's ring is around the brightness (${ring})`)
    await context.close()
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
