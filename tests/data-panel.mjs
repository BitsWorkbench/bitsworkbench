/**
 * The data panel: a program's charts, pictures and messages (the embedded
 * data pipe) shown beside the terminal, in the simulator, on a laptop, a
 * Chromebook and a phone. Run after `npm run build` (or with OCB_URL at a dev
 * server). OCB_SHOTS=dir saves a screenshot of each.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const SHOTS = process.env.OCB_SHOTS || ''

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

// A CodeX draws a picture and sends it; then charts two series and says hello.
const CODEX = [
  'from codex import *',
  'from embedded_data import EmbeddedDataPipe',
  'from bitmap import Bitmap',
  'import time, math',
  'pipe = EmbeddedDataPipe()',
  'b = Bitmap(80, 60)',
  'b.fill((40, 120, 200))',
  'b.fill_circle(40, 30, 18, (250, 210, 60))',
  'pipe.image(b)',
  'pipe.text("hello from the program")',
  'for i in range(40):',
  '    pipe.chart("sensors", math.sin(i / 4) * 10, "tilt")',
  '    pipe.chart("sensors", math.cos(i / 4) * 6 + 2, "light")',
  '    time.sleep(0.05)',
  'print("done")',
  '',
].join('\n')

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})

for (const [name, viewport, mobile] of [
  ['laptop', { width: 1280, height: 800 }, false],
  ['chromebook', { width: 1366, height: 768 }, false],
  ['phone', { width: 390, height: 844 }, true],
]) {
  console.log(`${name} ${viewport.width}x${viewport.height}`)
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 })
  const page = await context.newPage()
  page.on('pageerror', (e) => problems.push(`${name}: page error: ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`${name}: console error: ${m.text()}`) })
  await page.addInitScript(() => {
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.device.v1', 'codex')
  })
  await page.goto(`${BASE}?lang=en`, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => window.openCodeBot.device.simulating && window.openCodeBot.device.state === 'ready', null, { timeout: 30000 })

  check(await page.locator('#tab-data').isHidden(), 'no Data tab before any data')
  await page.evaluate((code) => window.openCodeBot.device.run(code), CODEX)
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready' && window.openCodeBot.data.hasData, null, { timeout: 30000 })
  await page.waitForTimeout(400)

  check(await page.locator('#tab-data').isVisible(), 'the Data tab appears when data first comes')
  check(await page.locator('#tab-data').getAttribute('aria-selected') === 'true', 'and is shown, the panel opened')
  check(await page.locator('.data-picture canvas.data-frame').isVisible(), 'the picture is shown')
  const px = await page.evaluate(() => {
    const c = document.querySelector('.data-frame')
    const d = c.getContext('2d').getImageData(40, 30, 1, 1).data
    const e = c.getContext('2d').getImageData(2, 2, 1, 1).data
    return [Array.from(d.slice(0, 3)), Array.from(e.slice(0, 3))]
  })
  check(px[0][0] > 200 && px[0][2] < 100 && px[1][2] > 180, `with the program's colours (centre ${px[0]}, corner ${px[1]})`)
  check((await page.locator('.data-chart .data-card-title').innerText()) === 'sensors', 'one chart, named as the program named it')
  const legend = await page.locator('.data-chart .data-legend').innerText()
  check(/tilt/.test(legend) && /light/.test(legend), `a line for each series (${legend.replace(/\n/g, ' ')})`)
  check((await page.locator('.data-message').innerText()) === 'hello from the program', 'the message is listed')
  const term = await page.evaluate(() => window.openCodeBot.terminal.text())
  check(/done/.test(term) && !/[À-ÿ]{2}/.test(term), 'the terminal shows only what was printed')
  if (SHOTS) {
    fs.mkdirSync(SHOTS, { recursive: true })
    await page.screenshot({ path: path.join(SHOTS, `data-${name}.png`) })
  }

  await page.click('#tab-terminal')
  check(await page.locator('#terminal-host').isVisible() && await page.locator('#data-host').isHidden(), 'the Terminal tab shows the terminal again')
  await page.evaluate(() => window.openCodeBot.device.run('from embedded_data import EmbeddedDataPipe\nEmbeddedDataPipe().text("again")\n'))
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 20000 })
  await page.waitForTimeout(300)
  check(await page.locator('#data-dot').isVisible(), 'new data while the terminal is shown puts a dot on the Data tab')
  await page.click('#tab-data')
  check(await page.locator('#data-dot').isHidden(), 'which goes when the data is shown')
  await page.click('#btn-clear-term')
  check(!(await page.evaluate(() => window.openCodeBot.data.hasData)), 'Clear on the Data tab clears the data')
  check(/done/.test(await page.evaluate(() => window.openCodeBot.terminal.text())), 'and leaves the terminal')

  const split = page.locator('#btn-split-data')
  if (viewport.width >= 1000) {
    const wide = () => page.evaluate(() => document.getElementById('panel-terminal').getBoundingClientRect().width)
    check(await split.isHidden(), `no side by side in a ${Math.round(await wide())} px panel`)
    // Widen the side with the divider's arrow keys.
    await page.focus('#splitter')
    for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowLeft')
    await page.waitForTimeout(300)
    check(await split.isVisible(), `side by side offered in a ${Math.round(await wide())} px panel`)
    await split.click()
    await page.waitForTimeout(200)
    check(await page.locator('#terminal-host').isVisible() && await page.locator('#data-host').isVisible(), 'side by side: both shown')
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `data-${name}-split.png`) })
    await split.click()
    check(await page.locator('#terminal-host').isHidden() !== await page.locator('#data-host').isHidden(), 'and one at a time again')
  } else {
    check(await split.isHidden(), 'no side by side on a phone')
  }
  await context.close()
}

await browser.close()
server?.kill()
if (problems.length) {
  console.log(`\n${problems.length} problem(s):\n  ${problems.join('\n  ')}`)
  process.exit(1)
}
console.log('\nAll good.')
