/**
 * A journey's centre cards (the opening and the finish) with a tall, portrait
 * picture: on a Chromebook, a phone and a phone on its side, the card stays
 * inside the window, clear of the mission bar, and its button is on screen and takes the click without
 * scrolling, the rest scrolling under it, and so again when the window turns. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'
import sharp from 'sharp'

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

// A portrait picture, as Light Show's closing one is: three times as tall as it is wide.
const tall = await sharp({ create: { width: 400, height: 1200, channels: 3, background: { r: 40, g: 120, b: 200 } } }).png().toBuffer()
const WORDS = 'You did it! Your CodeX lit up and said hello.\n\nNext, try a different colour for each light, then make them blink in turn.'
const PACK = {
  format: 1,
  id: 'TALLCARD',
  title: 'Tall card pack',
  brief: 'For the tests',
  board: 'codex',
  runs: 'sim',
  assets: { 'tall.png': `data:image/png;base64,${tall.toString('base64')}` },
  missions: [{
    id: 'TALLCARD_M',
    title: 'Lights',
    brief: 'Light it up',
    flow: [{
      type: 'journey',
      id: 'TALLCARD_J',
      title: 'Lights',
      promise: `![A tall CodeX](tall.png)\n\n${WORDS}`,
      chapters: [{ id: 'TALLCARD_C', title: 'Read', code: 'from codex import *\n', steps: [{ id: 'TALLCARD_read', say: 'Have a look around.' }] }],
      complete: `![A tall CodeX](tall.png)\n\n${WORDS}`,
    }],
  }],
}

const SIZES = [
  ['Chromebook 1366x768', 1366, 768, false],
  ['Phone 390x844', 390, 844, true],
  ['Phone on its side 844x390', 844, 390, true],
]

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
try {
  for (const [name, width, height, touch] of SIZES) {
    console.log(name)
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch })
    const page = await context.newPage()
    page.on('pageerror', (e) => problems.push(`${name}: page error: ${e.message}`))
    await page.goto(BASE, { waitUntil: 'networkidle' })
    await page.evaluate(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))
    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForFunction(() => !!window.openCodeBot)

    // The button is inside the window, inside the card's own box, and is what a click there reaches.
    const reachableButton = (sel) => page.evaluate((sel) => {
      const b = document.querySelector(sel)
      const card = document.querySelector('.journey-centre')
      if (!b || !card || card.hidden) return { ok: false, why: 'no card' }
      const r = b.getBoundingClientRect()
      const c = card.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return {
        ok: r.top >= 0 && r.bottom <= innerHeight && r.bottom <= c.bottom + 1 && (hit === b || b.contains(hit)) && c.bottom <= innerHeight && c.top >= 0,
        why: `button ${Math.round(r.top)}..${Math.round(r.bottom)}, card ${Math.round(c.top)}..${Math.round(c.bottom)}, window ${innerHeight}`,
      }
    }, sel)

    await page.setInputFiles('#pack-input', { name: 'tall.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(PACK)) })
    await page.click('#learn-drawer .pack-card.is-fresh')
    const begin = '.journey-centre [data-journey="begin"]'
    await page.waitForSelector(begin, { timeout: 30000 })
    await page.waitForFunction(() => [...document.querySelectorAll('.journey-centre img')].every((i) => i.complete))
    let r = await reachableButton(begin)
    check(r.ok, `the opening card's button is on screen and takes the click (${r.why})`)
    // Its buttons' row sticks only where the card scrolls: over the simulator a sticky row that has nowhere to
    // stick can leave an empty box painted under the card.
    const row = await page.evaluate(() => {
      const c = document.querySelector('.journey-centre')
      return { sticky: getComputedStyle(c.querySelector(':scope > .journey-row:last-child')).position === 'sticky', scrolls: c.scrollHeight > c.clientHeight + 1 }
    })
    check(row.sticky === row.scrolls, `the buttons' row sticks only where the card scrolls (scrolls: ${row.scrolls}, sticky: ${row.sticky})`)
    await page.click(begin)

    await page.waitForSelector('.journey-bubble [data-journey="next"]', { timeout: 15000 })
    await page.click('.journey-bubble [data-journey="next"]')
    const finish = '.journey-centre [data-journey="finish"]'
    await page.waitForSelector(finish, { timeout: 15000 })
    await page.waitForFunction(() => [...document.querySelectorAll('.journey-centre img')].every((i) => i.complete))
    const fit = await page.evaluate(() => {
      const card = document.querySelector('.journey-centre')
      const img = card.querySelector('img').getBoundingClientRect()
      const rail = document.querySelector('.learn-rail:not([hidden])')?.getBoundingClientRect()
      return { cardBottom: card.getBoundingClientRect().bottom, cardRight: card.getBoundingClientRect().right, railLeft: rail?.width ? rail.left : null, img: img.height, h: innerHeight }
    })
    check(fit.railLeft == null || fit.cardRight <= fit.railLeft, `the finish card leaves the mission bar clear (card's right ${Math.round(fit.cardRight)}, bar's left ${fit.railLeft == null ? 'none' : Math.round(fit.railLeft)})`)
    check(fit.cardBottom <= fit.h, `the finish card ends inside the window (${Math.round(fit.cardBottom)} of ${fit.h})`)
    check(fit.img <= fit.h * 0.4, `a portrait picture takes no more than about a third of the window (${Math.round(fit.img)} of ${fit.h})`)
    r = await reachableButton(finish)
    check(r.ok, `the finish card's Next is on screen and takes the click, without scrolling the card (${r.why})`)
    // The window changes while the card shows: a phone turned, or a zoom.
    await page.setViewportSize({ width: height, height: width })
    await page.waitForFunction(() => document.querySelector('.journey-centre').getBoundingClientRect().bottom <= innerHeight)
    r = await reachableButton(finish)
    check(r.ok, `turned to ${height}x${width}, the card fits again and Next still takes the click (${r.why})`)
    const turned = await page.evaluate(() => {
      const rail = document.querySelector('.learn-rail:not([hidden])')?.getBoundingClientRect()
      return { cardRight: document.querySelector('.journey-centre').getBoundingClientRect().right, railLeft: rail?.width ? rail.left : null }
    })
    check(turned.railLeft == null || turned.cardRight <= turned.railLeft, `and still leaves the mission bar clear (card's right ${Math.round(turned.cardRight)}, bar's left ${turned.railLeft == null ? 'none' : Math.round(turned.railLeft)})`)
    await page.click(finish)
    await page.waitForFunction(() => document.querySelector('.journey-centre')?.querySelector('[data-journey="finish"]') == null, null, { timeout: 15000 })
    check(true, 'Next on the finish card goes on')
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
