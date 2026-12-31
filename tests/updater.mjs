/**
 * The firmware updater's dialog (src/updater/dialog.js), driven through the
 * loopback board (`?flasher=loopback`): it's offered only where it should
 * be, a student is walked through update mode with their board's own
 * buttons, the update runs to "up to date", and Next board goes again. The
 * wrong board, an older layout, nothing chosen in Chrome's list, a board
 * that started normally and a cable pulled each get their own words and the
 * right next step; an update cut short is remembered and finished. What is
 * written, byte for byte, is tests/updater-run.mjs's.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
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

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await context.addInitScript(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))
let page = await context.newPage()
page.on('pageerror', (e) => { console.log(`  page error at ${page.url()}: ${e.message} ${e.stack?.split('\n')[1] ?? ''}`); problems.push(`page error: ${e.message}`) })

// The board chosen is this browser's (the device picker's), not the address's.
const visit = async (query) => {
  const board = new URLSearchParams(query).get('board')
  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await page.evaluate((b) => localStorage.setItem('opencodebot.device.v1', b), board)
  // The updater's list, asked for as the page opens (but not with the updater off, nor by the loopback's boards).
  const answered = process.env.VITE_UPDATER === '0' || /flasher=/.test(query) ? null : page.waitForRequest((r) => r.url().endsWith('firmware/firmware.json')).then((r) => r.response()).catch(() => null)
  await page.goto(`${BASE}?${query}`)
  await answered
  // Settled, or near enough: a request answered by a route as the page before went can hold this for good.
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {})
  await page.waitForFunction(() => window.openCodeBot?.workspace?.targetId, null, { timeout: 30000 })
  // The any-board choice isn't kept that way: it's chosen as the picker would.
  await page.evaluate((b) => {
    const app = window.openCodeBot
    if (app.workspace.targetId !== b) {
      app.workspace.setTarget(b)
      app._refreshDeviceChip()
    }
  }, board)
  if ((await page.evaluate(() => window.openCodeBot.workspace.targetId)) !== board) throw new Error(`the board is not ${board}`)
}
const item = async () => {
  await page.click('#btn-conn')
  await page.waitForTimeout(300)
  const shown = await page.isVisible('#btn-update')
  const text = shown ? await page.innerText('#btn-update') : ''
  return { shown, text }
}
const openIt = async () => {
  await item()
  await page.click('#btn-update')
  await page.waitForSelector('#updater[open]')
}
const body = () => page.innerText('#updater .modal-body')
const title = () => page.innerText('#updater h2')
const buttons = () => page.$$eval('#updater .modal-actions button', (bs) => bs.map((b) => b.dataset.updater))
const press = (id) => page.click(`#updater [data-updater="${id}"]`)
// A board's USB coming and going, as navigator.serial tells the page.
const usb = (type) => page.evaluate((type) => {
  const ev = new Event(type)
  ev.port = { getInfo: () => ({ usbVendorId: 0x544d, usbProductId: 0xc0de }) }
  navigator.serial?.dispatchEvent(ev)
}, type)
const waitTitle = (re, timeout = 15000) => page.waitForFunction((src) => new RegExp(src).test(document.querySelector('#updater h2')?.textContent ?? ''), re.source, { timeout }).then(() => true, () => false)

console.log('Where it is offered')
// Each board the site's own list names, and no other (public/firmware/firmware.json).
const listed = JSON.parse(readFileSync('public/firmware/firmware.json', 'utf8')).boards
for (const [board, name] of [['codeair', 'CodeAIR'], ['codebot', 'CodeBot'], ['codex', 'CodeX']]) {
  await visit(`board=${board}`)
  const { shown, text } = await item()
  const offers = listed[board]?.trial ? process.env.VITE_UPDATER === '1' : listed[board] && process.env.VITE_UPDATER !== '0'
  if (offers) check(text.includes(`Update my ${name}`), `${name}'s image is listed: "Update my ${name}"`)
  else check(!shown, `${name} has no image listed, or one on trial, or the updater is off: nothing`)
}
await page.route('**/firmware/firmware.json', (route) => route.fulfill({ contentType: 'application/json', body: '{ "boards": {} }' }))
await visit('board=codeair')
check(!(await item()).shown, 'with no firmware listed: nothing')
await page.unroute('**/firmware/firmware.json')
if (listed.codeair && process.env.VITE_UPDATER !== '0') {
  await page.route('**/firmware/firmware.json', (route) => route.abort())
  await visit('board=codeair')
  const without = await item()
  await page.unroute('**/firmware/firmware.json')
  await page.click('#btn-conn') // closed, to be opened again
  check(!without.shown && (await item()).shown, 'a list that did not come is asked for again when the menu opens')
}
await visit('flasher=loopback&board=generic')
check(!(await item()).shown, 'nor for a board the updater does not know')

console.log('A CodeX, from start to finish')
await visit('flasher=loopback&board=codex')
const offered = await item()
check(offered.shown && offered.text.includes('Update my CodeX'), `the connection menu offers "Update my CodeX" (${offered.text.replace(/\n/g, ' / ')})`)
await page.click('#btn-update')
await page.waitForSelector('#updater[open]')
check((await title()) === 'Update your CodeX', 'the dialog names the board')
await usb('connect')
check((await title()) === 'Update your CodeX', 'a board plugged in now is no board that started too soon')
check(/November 2026 firmware/.test(await body()) && /Your files stay on it/.test(await body()), 'and says what it gets, and that the files stay')
await press('next')
const steps = await page.$$eval('#updater .updater-steps li', (lis) => lis.map((l) => l.textContent))
check(steps.length === 4 && steps[1] === 'Hold down U.' && steps[2] === 'While you hold U, press and let go of RESET.' && steps[3] === 'Then let go of U.', `CodeX's own buttons, in order (${steps.join(' | ')})`)
check(/called ESP32-S2, not CodeX/.test(await body()), "and what Chrome's list calls it in update mode")
check(!/bootloader|port\b/i.test(await body()), 'no "bootloader" or "port" for a student to puzzle over')
const readyTitle = await title()
await usb('connect')
check((await title()) === readyTitle, 'nor one that comes without first going away')
await press('connect')
await page.waitForSelector('#updater .updater-progress')
// At once, while it still works: closed anyway (as Escape twice can), it opens again.
check(await page.evaluate(async () => {
  const d = document.getElementById('updater')
  d.close()
  await new Promise((r) => d.addEventListener('close', () => setTimeout(r, 0), { once: true }))
  return d.open && !!d.querySelector('.updater-progress') && window.openCodeBot.device.board?.link?.paused === true
}), 'closed anyway (Escape twice), it opens again, the link still paused')
await page.keyboard.press('Escape')
check(await page.evaluate(() => document.getElementById('updater').open), 'Escape does not close it while it works')
check(await waitTitle(/up to date/), 'it finishes: "Your CodeX is up to date"')
check(/Press RESET to start it/.test(await body()) && /1 board updated so far/.test(await body()), 'with what to do next, and a count')
await press('next-board')
await press('connect')
check(await waitTitle(/up to date/) && /2 boards updated so far/.test(await body()), 'Next CodeX goes again, and counts it')
await press('close')
check(!(await page.evaluate(() => document.getElementById('updater').open)), 'Close closes it')
check(await page.waitForFunction(() => window.openCodeBot.device.board?.link?.paused === false, null, { timeout: 5000 }).then(() => true, () => false), 'and the board link reconnects by itself again')

console.log('A CodeBot: its power switch')
await visit('flasher=loopback&board=codebot')
await openIt()
await press('next')
const cbSteps = await page.$$eval('#updater .updater-steps li', (lis) => lis.map((l) => l.textContent))
check(cbSteps.length === 5 && cbSteps[0] === 'Slide the power switch to USB.' && cbSteps[2] === 'Hold down BTN-0.', `the power switch first, then BTN-0 and REBOOT (${cbSteps.join(' | ')})`)
await press('connect')
check(await waitTitle(/up to date/) && /slide the power switch back/.test(await body()), 'and, done, the switch back')

console.log('A CodeAIR: its list name')
await visit('flasher=loopback&board=codeair')
await openIt()
await press('next')
check(/called USB JTAG\/serial debug unit, not CodeAIR/.test(await body()), "Chrome's list calls a CodeAIR something else again")

console.log('Refused')
await visit('flasher=loopback&board=codex&flashboard=codebot&flashlayout=codex')
await openIt()
await press('next')
await press('connect')
check(await waitTitle(/stopped/), 'a CodeBot chosen as a CodeX stops')
check(/That's a CodeBot, not a CodeX, so nothing was written/.test(await body()), 'naming the board it is, and that nothing was written')
check(!(await buttons()).includes('again') && /support@firialabs\.com/.test(await body()), 'with no Try again, and where to ask')

await visit('flasher=loopback&board=codex&flashlayout=codebot')
await openIt()
await press('next')
await press('connect')
check(await waitTitle(/stopped/) && /older firmware/.test(await body()) && /update it once in CodeSpace/.test(await body()) && /CODEX or CIRCUITPY/.test(await body()), 'an older layout: copy the files off, then CodeSpace once')

console.log('Nothing chosen in the list')
await visit('flasher=loopback&board=codex&flashfail=none')
await openIt()
await press('next')
await press('connect')
check(await waitTitle(/Nothing in the list/), 'one help for a canceled or empty list')
check(/keep holding U until after you let go of RESET/.test(await body()) && /303A:0002, 303A:1001/.test(await body()), "the buttons again, and the ids a school's IT needs")
await press('connect')
check(await waitTitle(/up to date/), 'and Connect from there carries on')

console.log('Started normally')
await visit('flasher=loopback&board=codex')
await openIt()
await press('next')
await usb('disconnect')
await usb('connect')
check(await waitTitle(/started normally/, 3000), 'a board that goes away and comes back as itself on the steps: started too soon')

await visit('flasher=loopback&board=codex&flashfail=normal')
await openIt()
await press('next')
await press('connect')
check(await waitTitle(/started normally/) && /U was let go too soon/.test(await body()), 'letting go of U too soon is named')
await press('again')
await press('connect')
check(await waitTitle(/up to date/), 'and trying again works')

console.log('The cable pulled')
await visit('flasher=loopback&board=codex&flashfail=gone')
await openIt()
await press('next')
await press('connect')
check(await waitTitle(/stopped/) && /didn't finish/.test(await body()) && /Your files are still on your CodeX, but it won't run programs until the update is done/.test(await body()), "the update didn't finish: the files stay, and it runs nothing until it's done")
await press('close')
await openIt()
check(/didn't finish\. This finishes it/.test(await body()), 'opened again, it remembers the update was left unfinished')
await press('next')
await press('connect')
check(await waitTitle(/up to date/), 'and finishes it')
await press('close')
await openIt()
check(!/didn't finish/.test(await body()), 'after which it is forgotten')

await browser.close()
server?.kill()
if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('\nAll good.')
