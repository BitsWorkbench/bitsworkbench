/**
 * A journey step that asks for a new variable (docs/mission-packs.md, the
 * `variable` event): pressing Create variable and naming it meets the step,
 * though a variable no block sets writes no Python for a code check to see;
 * then **set delay to** is the block the coach points at in Variables (not
 * the round **delay** block, whose code once matched `delay = ...` through
 * the declaration Blockly writes for it), with a number in it to change;
 * a variable made before a reload still meets the step; and each bubble is
 * headed by the objective it serves, never by a count of steps. Run after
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

const CODE = 'from codex import *\nimport time\n\npixels.set(0, RED)\ntime.sleep(1)\npixels.set(0, GREEN)\n'
const PACK = {
  format: 3,
  id: 'VARIABLE',
  title: 'Variable pack',
  brief: 'For the tests',
  board: 'codex',
  runs: 'sim',
  missions: [{
    id: 'VARIABLE_M',
    title: 'Name it',
    brief: 'A variable',
    flow: [{
      type: 'journey',
      id: 'VARIABLE_J',
      title: 'Name it',
      promise: 'Give a number a name.',
      chapters: [
        { id: 'VARIABLE_C0', title: 'Look first', code: CODE, steps: [{ id: 'VARIABLE_read', say: 'Read this, then go on.' }] },
        {
          id: 'VARIABLE_C1',
          title: 'Name that number',
          steps: [
            { id: 'VARIABLE_new', say: 'Open **Variables**, press **Create variable**, and call it **delay**.', point: 'palette:variables', do: { event: 'variable', name: 'delay' } },
            { id: 'VARIABLE_set', say: 'Drag **set delay to** to the top.', point: 'palette-item:delay = ...', palette: 'variables', to: 'start', do: { order: ['delay = 0', 'pixels.set(0, RED)'] } },
          ],
        },
      ],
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
  await page.setInputFiles('#pack-input', { name: 'variable.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(PACK)) })
  await page.click('#learn-drawer .pack-card.is-fresh')
  await page.waitForSelector('.journey-centre:not([hidden]) [data-journey="begin"]', { timeout: 30000 })
  await page.click('.journey-centre [data-journey="begin"]')
  await page.waitForSelector('.journey-bubble:not([hidden])', { timeout: 20000 })
  const head = () => page.locator('.journey-bubble .journey-n').first().textContent()
  check((await head()) === 'Objective 1: Look first', `the bubble is headed by its objective (${await head()})`)
  check(!/step \d+ of \d+/i.test(await page.innerText('.journey-bubble')), 'and never by a count of steps')
  check((await page.locator('.journey-bubble .journey-chip-n').textContent()) === '💬 Objective 1', 'its folded chip names the objective')
  await page.click('.journey-bubble [data-journey="next"]')
  await page.waitForTimeout(500)
  check((await head()) === 'Objective 2: Name that number', `the next objective's step is headed by it (${await head()})`)
  const good = () => page.evaluate(() => !!document.querySelector('.journey-bubble')?.classList.contains('good'))
  check(!(await good()), 'before the variable is made, the step waits')

  // Create variable, as the student presses it: Variables, the button, the name typed.
  await page.click('.blocklyToolboxCategory:has-text("Variables")')
  await page.locator('.blocklyFlyoutButton', { hasText: /Create variable/i }).first().click()
  await page.waitForSelector('dialog[open] input')
  await page.keyboard.type('delay')
  await page.keyboard.press('Enter')
  const made = await page.waitForFunction(() => document.querySelector('.journey-bubble')?.classList.contains('good'), null, { timeout: 10000 }).then(() => true, () => false)
  const py = await page.evaluate(() => window.openCodeBot._currentPython())
  check(made && !/delay/.test(py), `making the variable meets the step, though the program has no delay in it yet (met ${made})`)

  // The next step points at set delay to, with a number in it.
  await page.click('.journey-bubble [data-journey="next"]')
  await page.waitForTimeout(800)
  const pointed = await page.evaluate(() => {
    const j = window.openCodeBot.learn.journey
    const r = j.places.resolve('palette-item:delay = ...')
    return r?.block ? { type: r.block.type, slot: r.block.getInput('VALUE')?.connection?.targetBlock()?.type ?? null } : null
  })
  check(pointed?.type === 'variables_set', `the coach points at set delay to, not the delay block (${pointed?.type})`)
  check(pointed?.slot === 'math_number', `set delay to comes with a number to change (${pointed?.slot})`)

  // The join writes str(x) for one filled slot, nothing for an empty one.
  const join = await page.evaluate(async () => {
    const app = window.openCodeBot
    const ws = app.workspace.workspace
    const start = ws.getTopBlocks(false).find((b) => b.getInput('DO') && !b.previousConnection)
    const show = ws.newBlock('codex_show')
    const j = ws.newBlock('text_join')
    const v = ws.newBlock('variables_get')
    v.setFieldValue(ws.getVariableMap().getVariable('delay').getId(), 'VAR')
    for (const b of [show, j, v]) { b.initSvg(); b.render() }
    start.getInput('DO').connection.connect(show.previousConnection)
    show.getInput('THING').connection.connect(j.outputConnection)
    const settled = async () => { await new Promise((r) => setTimeout(r, 50)); await app.workspace.finish() } // (a change is in the program once it is checked)
    await settled()
    const empty = app._currentPython()
    j.getInput('ADD0').connection.connect(v.outputConnection)
    await settled()
    const one = app._currentPython()
    show.dispose(true)
    return { empty: /display\.show\(''\)/.test(empty), one: /display\.show\(str\(delay\)\)/.test(one), noStr: !/str\(''\)/.test(one) }
  })
  check(join.empty && join.one && join.noStr, `create text with: empty writes '', one slot filled writes str(delay) (${JSON.stringify(join)})`)

  // Made before a reload, the variable still meets its step when it opens again.
  await page.evaluate(async () => {
    const j = window.openCodeBot.learn.journey
    j.done.delete('VARIABLE_new')
    await j._save()
  })
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('.journey-bubble:not([hidden])', { timeout: 20000 })
  const again = await page.waitForFunction(() => {
    const j = window.openCodeBot.learn.journey
    return j.steps?.[j.index]?.id !== 'VARIABLE_new' || document.querySelector('.journey-bubble')?.classList.contains('good')
  }, null, { timeout: 15000 }).then(() => true, () => false)
  check(again, 'a variable made before the reload meets the step at once')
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
