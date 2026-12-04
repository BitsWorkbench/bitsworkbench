/**
 * A program saved by a newer version, opened by an older one still cached in
 * the browser: a block or a slot this version does not have. It is never
 * written over: it is kept aside, nothing is saved from the page, and the
 * student is told to reload. A version that opens it brings it back.
 * Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const KEY = 'opencodebot.project.v1'
const BACKUP = 'opencodebot.project.unopened.v1'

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
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })

/** A CodeBot project whose "on start" holds these blocks. */
const project = (name, ...blocks) => {
  let chain = null
  for (const b of blocks.reverse()) chain = { ...b, ...(chain ? { next: { block: chain } } : {}) }
  return JSON.stringify({
    version: 1,
    name,
    device: 'codebot',
    blocks: { blocks: { languageVersion: 0, blocks: [{ type: 'ocb_on_start', x: 40, y: 40, inputs: { DO: { block: chain } } }] } },
  })
}
const enable = { type: 'codebot_motors_enable', inputs: { ON: { shadow: { type: 'logic_boolean', fields: { BOOL: 'TRUE' } } } } }

/** A fresh browser with these saved, then the page opened as a student opens it. */
async function open(saved) {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate((saved) => {
    localStorage.clear()
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.device.v1', 'codebot')
    for (const [k, v] of Object.entries(saved)) localStorage.setItem(k, v)
  }, saved)
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot?.workspace)
}

/** The student works on: a block added, the page saves as it does, and is left. */
async function work() {
  await page.evaluate(() => {
    const app = window.openCodeBot
    const b = app.workspace.workspace.newBlock('codebot_motors_enable')
    b.initSvg?.()
    b.render?.()
    app.workspace.save()
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForTimeout(1500)
}

/** How many "motors on" blocks a stored project holds. */
const enables = (raw) => (raw?.match(/"codebot_motors_enable"/g) || []).length
const stored = (key) => page.evaluate((k) => localStorage.getItem(k), key)
const noticeText = () => page.evaluate(() => [...document.querySelectorAll('.toast-notice')].map((n) => n.textContent).join(' '))

for (const [what, saved] of [
  ['a block this version does not have', project('Rocket', enable, { type: 'codebot_future_block' })],
  ['a slot a block here does not have', project('Rocket', { ...enable, inputs: { ...enable.inputs, LATER: { shadow: { type: 'math_number', fields: { NUM: 3 } } } } }, enable)],
]) {
  await open({ [KEY]: saved })
  await work()
  check((await stored(KEY)) === saved, `saved with ${what}: never written over`)
  check((await stored(BACKUP)) === saved, '  and kept aside')
  check(/reload/i.test(await noticeText()), `  and the student is told to reload (${(await noticeText()).slice(0, 80)})`)
  // Opened again by the same old version: still kept, the copy too.
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot?.workspace)
  await work()
  check((await stored(KEY)) === saved && (await stored(BACKUP)) === saved, '  and again after a reload in the same version')
}

// A version that opens the kept program brings it back, and only then lets the copy go.
const kept = project('Rocket', enable, enable)
await open({ [KEY]: project('Starter'), [BACKUP]: kept })
const shown = await page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false).filter((b) => b.type === 'codebot_motors_enable').length)
check(shown === 2, `a version that opens the kept program shows it (${shown} of its 2 blocks)`)
check((await stored(BACKUP)) === null, '  and lets the copy go')
check(enables(await stored(KEY)) === 2, '  which is the saved project again')
check(!(await noticeText()), '  with nothing to say')

// A copy no version here opens yet stays, and the saved project opens as usual.
const future = project('Rocket', { type: 'codebot_future_block' })
await open({ [KEY]: kept, [BACKUP]: future })
await work()
check((await stored(BACKUP)) === future, 'a copy this version cannot open either stays')
check(enables(await stored(KEY)) === 3, `  and the saved project opens, and saves the student's work, as usual (${enables(await stored(KEY))} blocks)`)

await browser.close()
server?.kill()
if (problems.length) {
  console.log(`\n${problems.length} problem(s)`)
  process.exit(1)
}
console.log('\nAll good.')
