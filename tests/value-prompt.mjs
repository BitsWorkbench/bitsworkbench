/**
 * A value typed into a block on a phone: tapping one opens the app's own
 * prompt in the upper quarter of the screen, and it stays where the on-screen
 * keyboard leaves room, however tall the keyboard. On a computer or a
 * Chromebook Blockly edits a value in place, as before, and its own prompt
 * stays for what it still asks (a My Blocks name, say). Run after `npm run build`.
 *
 * The keyboard is stood in for by window.visualViewport: what a real one
 * changes is the visual viewport's height, so a fake one, shrunk, says the
 * same to the page.
 */
import { spawn } from 'node:child_process'
import { chromium, devices } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const SHOTS = process.env.OCB_SHOTS || null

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

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})

async function open(options) {
  const context = await browser.newContext(options)
  await context.addInitScript(() => {
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.device.v1', 'codebot')
    // the visual viewport, which the keyboard shrinks (keyboard(px))
    const vv = new EventTarget()
    Object.assign(vv, { offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0, scale: 1, width: innerWidth, height: innerHeight })
    Object.defineProperty(window, 'visualViewport', { get: () => vv })
    window.keyboard = (px) => {
      vv.height = innerHeight - px
      vv.dispatchEvent(new Event('resize'))
    }
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  const native = []
  page.on('dialog', (d) => {
    native.push(d.message())
    d.accept('75')
  })
  await page.goto(`${BASE}?board=codebot`, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  return { context, page, native }
}

const box = (page) => page.evaluate(() => {
  const d = document.querySelector('dialog.value-prompt[open]')
  if (!d) return null
  const r = d.getBoundingClientRect()
  return { top: r.top, bottom: r.bottom, height: innerHeight }
})
// The drive block's number (the starter's button wait has a 0, its LEDs a 1).
const value = (page) => page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false).flatMap((b) => b.inputList.flatMap((i) => i.fieldRow)).map((f) => f.getText()).find((s) => /^\d+$/.test(s) && s !== '0' && s !== '1'))
// The value's field, its block brought into view first: on a phone the
// starter runs on below the program's half of the screen.
async function valueField(page, text) {
  await page.evaluate((text) => {
    const ws = window.openCodeBot.workspace.workspace
    const block = ws.getAllBlocks(false).find((b) => b.inputList.some((i) => i.fieldRow.some((f) => f.getText() === text)))
    if (block) ws.centerOnBlock(block.id)
  }, text)
  return page.locator('.blocklyEditableField', { hasText: new RegExp(`^${text}$`) }).first()
}

// A phone: Android Chrome on a Pixel 7.
{
  console.log('Pixel 7')
  const { context, page, native } = await open(devices['Pixel 7'])
  const field = await valueField(page, '50')
  await field.tap()
  await page.waitForSelector('dialog.value-prompt[open]', { timeout: 5000 }).catch(() => {})
  const at = await box(page)
  check(!!at && native.length === 0 && !(await page.$('dialog.blocklyDialog[open]')), `tapping a value opens the app's prompt, not Blockly's own (${native})`)
  if (at) {
    const middle = (at.top + at.bottom) / 2
    check(middle < at.height * 0.3 && at.top >= 0, `in the upper quarter of the screen (centre at ${Math.round(middle)} of ${at.height})`)
    check(await page.evaluate(() => document.activeElement === document.querySelector('dialog.value-prompt input')), 'its field has the focus, the value selected')
    check(await page.evaluate(() => document.querySelector('dialog.value-prompt input').inputMode === 'decimal'), 'with the number keys')
    // a keyboard of 40% of the screen, then 70% (a phone on its side): the prompt stays above it
    for (const share of [0.4, 0.7]) {
      const px = Math.round(at.height * share)
      await page.evaluate((px) => window.keyboard(px), px)
      const now = await box(page)
      check(now.top >= 0 && now.bottom <= at.height - px, `above a keyboard of ${Math.round(share * 100)}% of the screen (${Math.round(now.top)} to ${Math.round(now.bottom)}, keyboard from ${at.height - px})`)
      if (SHOTS && share === 0.4) {
        await page.evaluate((px) => {
          const k = document.createElement('div')
          k.id = 'fake-keyboard'
          k.textContent = 'on-screen keyboard'
          Object.assign(k.style, { position: 'fixed', left: 0, right: 0, bottom: 0, height: `${px}px`, background: '#3c4043', color: '#e8eaed', font: '600 18px sans-serif', display: 'grid', placeItems: 'center', zIndex: 2147483647 })
          document.querySelector('dialog.value-prompt').append(k)
        }, px)
        await page.screenshot({ path: `${SHOTS}/2026-12-02 Value dialog, phone, keyboard open.png` })
        await page.evaluate(() => document.getElementById('fake-keyboard').remove())
      }
    }
    await page.fill('dialog.value-prompt input', '75')
    await page.press('dialog.value-prompt input', 'Enter')
    await page.waitForFunction(() => !document.querySelector('dialog.value-prompt'), null, { timeout: 3000 }).catch(() => {})
    check((await value(page)) === '75', `Enter sets the value (${await value(page)})`)
    await page.evaluate(() => window.keyboard(0))
    await (await valueField(page, '75')).tap()
    await page.waitForSelector('dialog.value-prompt[open]', { timeout: 5000 })
    await page.fill('dialog.value-prompt input', '20')
    await page.click('dialog.value-prompt button[value=cancel]')
    await page.waitForFunction(() => !document.querySelector('dialog.value-prompt'), null, { timeout: 3000 }).catch(() => {})
    check((await value(page)) === '75' && !(await page.$('dialog.value-prompt')), 'Cancel leaves it as it was')
  }
  await context.close()
}

// A phone's tap as Android Chrome sends it: touch start, touch end, then a
// click at the same spot, by which time the prompt is up. With the value under
// where Cancel appears, that click must not close the prompt.
{
  console.log('Pixel 7, the tap\'s own click')
  const { context, page } = await open(devices['Pixel 7'])
  const cdp = await context.newCDPSession(page)
  const tap = async (x, y) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  const field = await valueField(page, '50')
  await field.tap()
  await page.waitForSelector('dialog.value-prompt[open]', { timeout: 5000 })
  const cancel = await page.locator('dialog.value-prompt button[value=cancel]').boundingBox()
  await page.click('dialog.value-prompt button[value=cancel]')
  await page.waitForFunction(() => !document.querySelector('dialog.value-prompt'), null, { timeout: 3000 })
  // move the block so the value sits where Cancel was
  const at = await field.boundingBox()
  await page.evaluate(({ dx, dy }) => {
    const ws = window.openCodeBot.workspace.workspace
    const block = ws.getAllBlocks(false).find((b) => b.inputList.some((i) => i.fieldRow.some((f) => f.getText() === '50')))
    block.getRootBlock().moveBy(dx / ws.scale, dy / ws.scale)
  }, { dx: cancel.x + cancel.width / 2 - (at.x + at.width / 2), dy: cancel.y + cancel.height / 2 - (at.y + at.height / 2) })
  const now = await field.boundingBox()
  await tap(now.x + now.width / 2, now.y + now.height / 2)
  await page.waitForTimeout(600)
  check(!!(await page.$('dialog.value-prompt[open]')), 'the tap that opens the prompt does not also press Cancel')
  await page.fill('dialog.value-prompt input', '75')
  const ok = await page.locator('dialog.value-prompt button[value=ok]').boundingBox()
  await tap(ok.x + ok.width / 2, ok.y + ok.height / 2)
  await page.waitForFunction(() => !document.querySelector('dialog.value-prompt'), null, { timeout: 3000 }).catch(() => {})
  check((await value(page)) === '75', `a tap on OK still sets the value (${await value(page)})`)
  await context.close()
}

// A Chromebook: Blockly edits the value in place, as before.
{
  console.log('Chromebook 1366x768')
  const { context, page, native } = await open({ viewport: { width: 1366, height: 768 } })
  await (await valueField(page, '50')).click()
  await page.waitForTimeout(500)
  check(!(await page.$('dialog.value-prompt')) && native.length === 0 && !!(await page.$('.blocklyHtmlInput')), 'a click edits the value in place, no prompt')
  // a prompt Blockly still asks with there is its own
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.openCodeBotInternals.Blockly.dialog.prompt('A name?', 'x', (v) => { window.answer = v }))
  check(!!(await page.$('dialog.blocklyDialog[open]')) && !(await page.$('dialog.value-prompt')), 'what Blockly still asks, it asks with its own prompt')
  await page.fill('dialog.blocklyDialog .blocklyDialogInput', 'y')
  await page.keyboard.press('Enter')
  check((await page.waitForFunction(() => window.answer, null, { timeout: 3000 }).then((h) => h.jsonValue(), () => null)) === 'y', 'and the answer comes back')
  // and asks the same way the next time (ours is put back after it)
  await page.evaluate(() => window.openCodeBotInternals.Blockly.dialog.prompt('Again?', '', () => {}))
  check(!!(await page.$('dialog.blocklyDialog[open]')), 'again')
  await context.close()
}

await browser.close()
server?.kill()
if (problems.length) {
  console.log(`\n${problems.length} problem(s):`)
  for (const p of problems) console.log(`  ${p}`)
  process.exit(1)
}
console.log('\nAll good.')
