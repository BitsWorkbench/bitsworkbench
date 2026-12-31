/**
 * The `started` event (docs/mission-packs.md, checks): a step that waits on it
 * is met while the program runs, so a journey can say "watch it loop" and
 * then "press Stop", the second met by `runs` once it is stopped; and a
 * program already running when such a step opens meets it. Run after
 * `npm run build`.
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

const CODE = 'from codex import *\nimport time\n\nwhile True:\n    pixels.fill(RED)\n    time.sleep(0.2)\n    pixels.off()\n    time.sleep(0.2)\n'
const PACK = {
  format: 3,
  id: 'STARTED',
  title: 'Started pack',
  brief: 'For the tests',
  board: 'codex',
  runs: 'sim',
  missions: [{
    id: 'STARTED_M',
    title: 'Loop',
    brief: 'Watch it loop',
    flow: [{
      type: 'journey',
      id: 'STARTED_J',
      title: 'Loop',
      promise: 'Watch a loop, then stop it.',
      chapters: [{
        id: 'STARTED_C',
        title: 'Blink',
        code: CODE,
        steps: [
          { id: 'STARTED_watch', say: 'Press **Run** and watch it blink, over and over.', point: 'run', do: { event: 'started' } },
          { id: 'STARTED_stop', say: 'Now press **Stop**.', point: 'stop', do: { runs: true } },
          { id: 'STARTED_read', say: 'Read this, then go on.' },
          { id: 'STARTED_again', say: 'Watch it blink again.', point: 'run', do: { event: 'started' } },
        ],
      }],
      complete: 'Done.',
    }],
  }],
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
try {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } })
  const page = await context.newPage()
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  await page.setInputFiles('#pack-input', { name: 'started.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(PACK)) })
  await page.click('#learn-drawer .pack-card.is-fresh')
  await page.waitForSelector('.journey-centre:not([hidden]) [data-journey="begin"]', { timeout: 30000 })
  await page.click('.journey-centre [data-journey="begin"]')
  await page.waitForSelector('.journey-bubble:not([hidden])', { timeout: 20000 })
  const good = () => page.evaluate(() => !!document.querySelector('.journey-bubble')?.classList.contains('good'))
  check(!(await good()), 'before Run, the watch step is not met')

  await page.waitForSelector('#btn-run:not([hidden]):not([disabled])', { timeout: 30000 })
  await page.click('#btn-run')
  const met = await page.waitForFunction(() => document.querySelector('.journey-bubble')?.classList.contains('good'), null, { timeout: 30000 }).then(() => true, () => false)
  const running = await page.locator('#btn-stop').isVisible()
  check(met && running, `the watch step is met while the loop still runs (met ${met}, Stop showing ${running})`)
  await page.click('.journey-bubble [data-journey="next"]')
  await page.waitForTimeout(500)
  check(!(await good()), 'the stop step waits while it runs')
  await page.click('#btn-stop')
  const stopped = await page.waitForFunction(() => document.querySelector('.journey-bubble')?.classList.contains('good') || document.querySelector('.journey-centre [data-journey="finish"]'), null, { timeout: 15000 }).then(() => true, () => false)
  check(stopped, 'pressing Stop meets the stop step')

  // Run pressed early, while a step to read still shows: the next watch step opens met.
  await page.click('.journey-bubble [data-journey="next"]')
  await page.waitForSelector('#btn-run:not([hidden]):not([disabled])', { timeout: 30000 })
  await page.click('#btn-run')
  await page.waitForSelector('#btn-stop:not([hidden])', { timeout: 30000 })
  await page.click('.journey-bubble [data-journey="next"]')
  const early = await page.waitForFunction(() => document.querySelector('.journey-bubble')?.classList.contains('good'), null, { timeout: 10000 }).then(() => true, () => false)
  check(early, 'a program already running when a watch step opens meets it')
  await context.close()
} finally {
  await browser.close()
  server?.kill()
}

if (problems.length) {
  console.log(`\nFAILURES:\n - ${problems.join('\n - ')}`)
  process.exit(1)
}
console.log('\nall passed')
