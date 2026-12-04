/**
 * Headless smoke test: builds every block in every toolbox and makes sure it
 * produces Python without throwing. Run it with `npm test` after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

const URL = process.env.OCB_URL || 'http://localhost:4173/'
const DEVICES = ['codebot', 'codex', 'codeair']
const SHOT_DIR = process.env.OCB_SHOTS || 'tests/screenshots'

/** Serve dist/ ourselves unless something is already answering. */
async function ensureServer() {
  if (await reachable(URL)) return null
  const server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], {
    stdio: 'ignore',
  })
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250))
    if (await reachable(URL)) return server
  }
  server.kill()
  throw new Error(`Nothing is serving ${URL} — run \`npm run build\` first.`)
}

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}

const server = await ensureServer()

const problems = []
const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
page.on('console', (m) => {
  if (m.type() === 'error') problems.push(`console error: ${m.text()}`)
})

await page.goto(URL, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBotInternals)
if (await page.evaluate(() => document.getElementById('modal')?.open)) {
  await page.click('#modal button[value="choice:go"]')
}

for (const device of DEVICES) {
  const result = await page.evaluate((deviceId) => {
    const { Blockly, toolboxFor, generatePython } = window.openCodeBotInternals
    const types = []
    const walk = (items) => {
      for (const item of items || []) {
        if (item.kind === 'block') types.push(item.type)
        if (item.contents) walk(item.contents)
      }
    }
    // Every library's blocks too, and every "more" drawer's (blocks/toolbox.js FULL_PALETTE).
    walk(toolboxFor(deviceId, { libraries: true, open: true, only: null }).contents)
    // Waits are in seconds, and the palette's shows a fraction works.
    const waits = []
    const findWaits = (items) => {
      for (const item of items || []) {
        if (item.type === 'ocb_wait' || item.type === 'ocb_wait_ms') waits.push(item)
        if (item.contents) findWaits(item.contents)
      }
    }
    findWaits(toolboxFor(deviceId).contents)
    const waitProblem =
      waits.length !== 1 || waits[0].type !== 'ocb_wait' || waits[0].inputs.SECS.shadow.fields.NUM !== 1.5
        ? `palette wait: want one "wait 1.5 seconds", got ${JSON.stringify(waits)}`
        : null

    const scratch = new Blockly.Workspace()
    const failures = []
    let generated = 0
    for (const type of types) {
      try {
        const block = scratch.newBlock(type)
        block.initSvg?.()
        const code = generatePython(scratch, deviceId)
        if (!code.trim()) failures.push(`${type}: produced nothing`)
        else generated++
        block.dispose(false)
      } catch (err) {
        failures.push(`${type}: ${err.message}`)
      }
    }
    scratch.dispose()
    if (waitProblem) failures.push(waitProblem)
    return { count: types.length, generated, failures }
  }, device)

  console.log(`${device}: ${result.generated}/${result.count} blocks generated Python`)
  for (const failure of result.failures) problems.push(`${device} ▸ ${failure}`)

  // And render the real editor for that device, to catch layout errors.
  // Deliberately not returned to evaluate(): picking a board may open a
  // dialog, and evaluate() would sit waiting on the promise it hands back.
  await page.evaluate((deviceId) => {
    window.openCodeBot._pickTarget(deviceId)
  }, device)
  await page.waitForTimeout(800)
  await page.screenshot({ path: `${SHOT_DIR}/ocb-${device}.png` })
}

// The open palette is grey and partly see-through (Blockly's high-contrast
// look): it must stand apart from the near-white grid, so neither white nor
// clear, while the program shows faintly underneath.
{
  await page.evaluate(() => {
    const row = [...document.querySelectorAll('.blocklyToolboxCategory')].find((r) =>
      r.textContent.includes('Basics'),
    )
    row?.click()
  })
  await page.waitForTimeout(600)
  const flyout = await page.evaluate(() => {
    const bg = document.querySelector('.blocklyFlyoutBackground')
    if (!bg) return null
    const style = getComputedStyle(bg)
    const [r, g, b] = style.fill.match(/\d+/g).map(Number)
    return { alpha: Number(style.fillOpacity) * Number(style.opacity), light: Math.max(r, g, b) }
  })
  if (!flyout) {
    problems.push('flyout ▸ no background path found — did the flyout open?')
  } else if (flyout.light > 230) {
    problems.push(`flyout ▸ background is near-white (${flyout.light}): it blends into the grid`)
  } else if (flyout.alpha < 0.7 || flyout.alpha >= 1) {
    problems.push(`flyout ▸ background opacity ${flyout.alpha}: want grey that is partly see-through (0.7 to under 1)`)
  } else {
    console.log(`flyout: grey, opacity ${flyout.alpha}`)
  }
}

// Jill's reports (Oct 23): else-if must be addable straight from the block,
// and CodeBot needs line sensor LED and "was pressed" blocks. Check the
// Python each one produces, not just that it produces something.
{
  const result = await page.evaluate(() => {
    const { Blockly, generatePython } = window.openCodeBotInternals
    const ws = new Blockly.Workspace()
    const out = {}
    const ifBlock = ws.newBlock('controls_if')
    out.hasPlus = !!ifBlock.getField('PLUS')
    ifBlock.plus?.()
    ifBlock.plus?.()
    out.ifPython = generatePython(ws, null)
    ifBlock.dispose(false)
    const expect = {
      codebot_ls_led: 'leds.ls_num(',
      codebot_ls_leds_all: 'leds.ls(',
      codebot_prox_led: 'leds.prox_num(',
      codebot_pwr_led: 'leds.pwr(',
      codebot_button_was: 'buttons.was_pressed(',
      codebot_usb_led: 'leds.usb(',
      codebot_prox_range: 'prox.range()[',
      codebot_on_usb: 'system.pwr_is_usb()',
      codebot_temp: 'system.temp_F()',
    }
    out.missing = []
    for (const [type, call] of Object.entries(expect)) {
      const block = ws.newBlock(type)
      if (block.outputConnection) {
        const print = ws.newBlock('ocb_print')
        print.getInput('TEXT').connection.connect(block.outputConnection)
      }
      const code = generatePython(ws, 'codebot')
      if (!code.includes(call)) out.missing.push(`${type} should call ${call}`)
      ws.clear()
    }
    ws.dispose()
    return out
  })
  if (!result.hasPlus) problems.push('if ▸ no + button to add an else if')
  const elifs = (result.ifPython.match(/^elif /gm) || []).length
  if (elifs !== 2) problems.push(`if ▸ expected 2 elif branches after pressing + twice, got ${elifs}`)
  else console.log('if: + adds elif branches')
  for (const m of result.missing) problems.push(`codebot ▸ ${m}`)
}

// On a phone the ⋯ button wraps to the left edge: its menu must still open on
// screen and above the block palette, or Open, Save and the language cannot
// be reached. Learn, the first of the top bar's buttons, must be on screen too.
for (const width of [360, 412, 683]) {
  const narrow = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: true })
  await narrow.goto(URL, { waitUntil: 'networkidle' })
  if (await narrow.evaluate(() => document.getElementById('modal')?.open)) {
    await narrow.click('#modal button[value="choice:go"]')
  }
  const learn = await narrow.locator('#btn-learn').boundingBox()
  if (!learn || learn.x < 0 || learn.x + learn.width > width) problems.push(`Learn at ${width}px ▸ off screen (${JSON.stringify(learn)})`)
  await narrow.click('#btn-menu')
  for (const item of await narrow.locator('#app-menu [role^="menuitem"]').all()) {
    const box = await item.boundingBox()
    const label = (await item.innerText()).trim()
    if (!box || box.x < 0 || box.x + box.width > width) {
      problems.push(`menu at ${width}px ▸ "${label}" is off screen`)
      continue
    }
    const onTop = await item.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return el === hit || el.contains(hit)
    })
    if (!onTop) problems.push(`menu at ${width}px ▸ "${label}" is covered`)
  }
  await narrow.keyboard.press('Escape')
  await narrow.click('#device-chip')
  const picker = await narrow.locator('#device-menu').boundingBox()
  if (!picker || picker.x < 0 || picker.x + picker.width > width) {
    problems.push(`device menu at ${width}px ▸ off screen (${JSON.stringify(picker)})`)
  }
  console.log(`menus at ${width}px: on screen and on top`)
  await narrow.close()
}

await browser.close()
server?.kill()

if (problems.length) {
  console.error('\nFAILURES:')
  for (const problem of problems) console.error(' -', problem)
  process.exit(1)
}
console.log('\nAll good.')
