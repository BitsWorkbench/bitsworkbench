/**
 * Indent and Outdent over the Python editor on a touch screen: a phone's
 * keyboard has no Tab, and Python's blocks are made by indenting. On a Pixel 7
 * the pair shows over the program; a tap on Indent moves the cursor's line in
 * by four spaces, Outdent moves it back, a selection moves all its lines, and
 * the editor keeps the focus (the keyboard stays up). At a Chromebook's size,
 * with a mouse and Tab, the pair is not there. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium, devices } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4236/'

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}
let server = null
if (!(await reachable(BASE))) {
  server = spawn('npx', ['vite', 'preview', '--port', '4236', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable(BASE)); i++) await new Promise((r) => setTimeout(r, 250))
}

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

const PROGRAM = 'while True:\nprint(1)\nprint(2)\n'

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
for (const [name, device, touch] of [['Pixel 7', devices['Pixel 7'], true], ['Chromebook 1366x768', { viewport: { width: 1366, height: 768 } }, false]]) {
  console.log(name)
  const context = await browser.newContext({ ...device, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.on('pageerror', (e) => problems.push(`${name}: page error: ${e.message}`))
  await page.addInitScript(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  await (touch ? page.tap('#btn-view') : page.click('#btn-view'))
  await page.waitForSelector('#python-editor .cm-content')
  await page.evaluate((py) => { window.openCodeBot.pythonEditor.value = py }, PROGRAM)
  const text = () => page.evaluate(() => window.openCodeBot.pythonEditor.value)
  const indent = page.locator('#python-editor [data-indent="more"]')
  const outdent = page.locator('#python-editor [data-indent="less"]')

  if (!touch) {
    check((await indent.count()) === 0 && (await outdent.count()) === 0, `${name}: no Indent pair with a mouse`)
    await context.close()
    continue
  }
  check(await indent.isVisible() && await outdent.isVisible(), `${name}: Indent and Outdent show over the program`)
  const [ib, ob] = [await indent.boundingBox(), await outdent.boundingBox()]
  check(ib.width >= 44 && ib.height >= 40 && ob.width >= 44 && ob.height >= 40, `${name}: each is big enough for a finger (${ib.width.toFixed(0)}x${ib.height.toFixed(0)}, ${ob.width.toFixed(0)}x${ob.height.toFixed(0)})`)

  // The cursor on line 2, by a tap on its text.
  await page.locator('#python-editor .cm-line').nth(1).tap()
  await indent.tap()
  check((await text()) === 'while True:\n    print(1)\nprint(2)\n', `${name}: Indent moves the cursor's line in by four spaces`)
  check(await page.evaluate(() => document.activeElement?.classList.contains('cm-content')), `${name}: the editor keeps the focus after Indent`)
  await outdent.tap()
  check((await text()) === PROGRAM, `${name}: Outdent moves it back`)

  // A selection of lines 2 and 3 moves together.
  await page.evaluate(() => {
    const view = window.openCodeBot.pythonEditor.view
    const doc = view.state.doc
    view.dispatch({ selection: { anchor: doc.line(2).from, head: doc.line(3).to } })
  })
  await indent.tap()
  check((await text()) === 'while True:\n    print(1)\n    print(2)\n', `${name}: Indent moves every selected line`)
  await outdent.tap()
  await outdent.tap()
  check((await text()) === PROGRAM, `${name}: Outdent at the margin leaves a line there`)
  await context.close()
}
await browser.close()
server?.kill()

if (problems.length) {
  console.log(`\n${problems.length} problem(s):`)
  problems.forEach((p) => console.log(`  - ${p}`))
  process.exit(1)
}
console.log('\nall ok')
