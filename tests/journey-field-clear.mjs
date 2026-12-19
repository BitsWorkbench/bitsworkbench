/**
 * A step that points at a field leaves it where a tap reaches it. On a phone
 * the blocks area is narrow, and the trash and the zoom buttons float over its
 * right side: a field at the end of a long block lay under them, so tapping it
 * opened the trash instead of the field (Coding with CodeX's "change by 0.2").
 * On a Pixel 7, in blocks, with CodeX, a step on the last number of a long
 * block slides the blocks until that number is clear of those buttons; a tap
 * on it opens its editor, and the guide keeps the field while the editor is
 * open over it (on a phone and on a Chromebook). And `block:break` is the
 * break block, not the loop around it. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium, devices } from 'playwright'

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

// A long block whose last number, brightness, ends far right on a phone.
const CODE = 'from codex import *\n\npixels.set(0, PINK, brightness=40)\n'
const PACK = {
  format: 3,
  id: 'FIELDCLEAR',
  title: 'Field pack',
  brief: 'For the tests',
  board: 'codex',
  runs: 'sim',
  missions: [{
    id: 'FIELDCLEAR_M',
    title: 'Brighter',
    brief: 'A field',
    flow: [{
      type: 'journey',
      id: 'FIELDCLEAR_J',
      title: 'Brighter',
      promise: 'Change a number.',
      chapters: [{
        id: 'FIELDCLEAR_C0',
        title: 'Brighter',
        code: CODE,
        steps: [{ id: 'FIELDCLEAR_bright', mode: 'blocks', say: 'Make the brightness **80**.', point: 'field:2:pixels.set(...)', do: { has: 'pixels.set(0, PINK, brightness=80)' } }],
      }],
      complete: 'Done.',
    }],
  }],
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
try {
  const context = await browser.newContext({ ...devices['Pixel 7'] })
  const page = await context.newPage()
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  await page.setInputFiles('#pack-input', { name: 'field.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(PACK)) })
  await page.tap('#learn-drawer .pack-card.is-fresh')
  await page.waitForSelector('.journey-centre:not([hidden]) [data-journey="begin"]', { timeout: 30000 })
  await page.tap('.journey-centre [data-journey="begin"]')
  await page.waitForSelector('.journey-bubble:not([hidden])', { timeout: 20000 })
  await page.waitForTimeout(2500)

  const at = await page.evaluate(() => {
    const j = window.openCodeBot.learn.journey
    const r = j.places.resolve(j.steps[j.index].point)
    if (!r?.field) return null
    const b = r.field.getSvgRoot().getBoundingClientRect()
    const box = { x: b.left, y: b.top, w: b.width, h: b.height }
    const centre = { x: box.x + box.w / 2, y: box.y + box.h / 2 }
    const hit = document.elementFromPoint(centre.x, centre.y)
    return { box, centre, value: r.field.getValue(), reaches: !!hit && r.field.getSvgRoot().contains(hit), hit: hit?.outerHTML.slice(0, 80) ?? null }
  })
  check(at?.value === 40, `the step points at the brightness, 40 (${at?.value})`)
  check(!!at?.reaches, `clear of the trash and the zoom buttons: a tap there reaches the field (${at?.hit})`)

  // The student taps it: its editor opens, and the new number meets the step.
  if (at) await page.touchscreen.tap(at.centre.x, at.centre.y)
  const opened = await page.waitForSelector('dialog.value-prompt input', { timeout: 4000 }).then(() => true, () => false)
  check(opened, 'tapping it opens its editor')
  const kept = () => page.evaluate(() => { const j = window.openCodeBot.learn.journey; return !!j.places.resolve(j.steps[j.index].point)?.field })
  check(await kept(), 'while its editor is open over it, the guide still has the field')
  if (opened) {
    await page.keyboard.press('Control+A')
    await page.keyboard.type('80')
    await page.keyboard.press('Enter')
  }
  const met = await page.waitForFunction(() => document.querySelector('.journey-bubble')?.classList.contains('good'), null, { timeout: 10000 }).then(() => true, () => false)
  check(met, 'and 80 meets the step')
  await context.close()

  // On a Chromebook, Blockly's own editor opens in place over the field: the guide keeps it while it is open.
  const desk = await browser.newContext({ viewport: { width: 1366, height: 768 } })
  const dp = await desk.newPage()
  dp.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  await dp.goto(BASE, { waitUntil: 'networkidle' })
  await dp.evaluate(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))
  await dp.reload({ waitUntil: 'networkidle' })
  await dp.waitForFunction(() => !!window.openCodeBot)
  await dp.setInputFiles('#pack-input', { name: 'field.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(PACK)) })
  await dp.click('#learn-drawer .pack-card.is-fresh')
  await dp.waitForSelector('.journey-centre:not([hidden]) [data-journey="begin"]', { timeout: 30000 })
  await dp.click('.journey-centre [data-journey="begin"]')
  await dp.waitForSelector('.journey-bubble:not([hidden])', { timeout: 20000 })
  await dp.waitForTimeout(2000)
  const c = await dp.evaluate(() => { const j = window.openCodeBot.learn.journey; const r = j.places.resolve(j.steps[j.index].point); return r && { x: r.box.x + r.box.w / 2, y: r.box.y + r.box.h / 2 } })
  if (c) await dp.mouse.click(c.x, c.y)
  const editing = await dp.waitForSelector('.blocklyHtmlInput', { timeout: 4000 }).then(() => true, () => false)
  const deskKept = await dp.evaluate(() => { const j = window.openCodeBot.learn.journey; return !!j.places.resolve(j.steps[j.index].point)?.field })
  check(editing && deskKept, `on a Chromebook, with the field's editor open, the guide still has the field (editor ${editing}, kept ${deskKept})`)
  await dp.keyboard.press('Escape')

  // break marks its line twice, its own and its loop's: a step on `block:break` points at break, not
  // at the loop around it (Coding with CodeX's "drag break out of loop to the trash" ringed the loop).
  const brk = await dp.evaluate(() => {
    const places = window.openCodeBot.learn.journey.places
    const ws = places.workspace
    const start = ws.getTopBlocks(false).find((b) => b.getInput('DO') && !b.previousConnection)
    const loop = ws.newBlock('ocb_forever')
    const stop = ws.newBlock('controls_flow_statements')
    for (const b of [loop, stop]) { b.initSvg(); b.render() }
    start.getInput('DO').connection.targetBlock().nextConnection.connect(loop.previousConnection)
    loop.getInput('DO').connection.connect(stop.previousConnection)
    const found = places.programBlock('break')?.type ?? null
    loop.dispose(false)
    return found
  })
  check(brk === 'controls_flow_statements', `block:break is the break block, not its loop (${brk})`)
  await desk.close()
} finally {
  await browser.close()
  server?.kill()
}

if (problems.length) {
  console.log(`\nFAILURES:\n - ${problems.join('\n - ')}`)
  process.exit(1)
}
console.log('\nall passed')
