/**
 * The right-hand panel and the terminal: the panel hides to give the blocks
 * the whole width, stays hidden after a reload, and comes back on Run; the
 * terminal's copy button puts what it shows on the clipboard; under the
 * simulator the terminal starts closed and its title opens it. Run after
 * `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const URL_ = `${BASE}?device=loopback&board=codebot`

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}

let server = null
if (!(await reachable(BASE))) {
  // On the port OCB_URL names: other checkouts on this machine may be using 4173.
  server = spawn('npx', ['vite', 'preview', '--port', new URL(BASE).port || '4173', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable(BASE)); i++) await new Promise((r) => setTimeout(r, 250))
}

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, permissions: ['clipboard-read', 'clipboard-write'] })
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))

const open = async () => {
  await page.goto(URL_, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  if (await page.evaluate(() => document.getElementById('modal')?.open)) await page.click('#modal button[value="choice:go"]')
}
const widths = () => page.evaluate(() => ({
  side: document.getElementById('side-pane').getBoundingClientRect().width,
  blocks: document.getElementById('blocks-pane').getBoundingClientRect().width,
  state: document.querySelector('.workarea').dataset.side,
}))

await open()
check((await page.textContent('#term-title')).trim() === 'Terminal', 'the terminal is called Terminal')

// ------------------------------------------------------------ the copy button
await page.click('#btn-conn')
await page.click('#btn-connect')
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready')
await page.evaluate(() => window.openCodeBot.terminal.write('hello from the board\r\n'))
await page.waitForTimeout(200)
await page.click('#btn-copy-term')
await page.waitForTimeout(300)
const copied = await page.evaluate(() => navigator.clipboard.readText())
check(copied.includes('hello from the board') && !/[ \t]\n/.test(copied), `the copy button puts the terminal's text on the clipboard, without trailing spaces (${JSON.stringify(copied.slice(-60))})`)

// ------------------------------------------------------------ hide and show the panel
const before = await widths()
await page.click('#btn-side')
await page.waitForTimeout(400)
const hidden = await widths()
check(hidden.state === 'closed' && hidden.side < 2 && hidden.blocks > before.blocks + 200, `hiding the panel gives the blocks the width (${before.blocks} to ${hidden.blocks})`)
check((await page.getAttribute('#btn-side', 'aria-expanded')) === 'false', 'and the button says the panel is hidden')

await open()
check((await widths()).state === 'closed', 'the panel stays hidden after a reload')

await page.click('#btn-conn')
await page.click('#btn-connect')
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready')
await page.click('#btn-run')
await page.waitForTimeout(600)
const ran = await widths()
check(ran.state !== 'closed' && ran.side > 200, `Run brings the panel back, to show what the program does (${ran.side})`)

await page.click('#btn-side')
await page.waitForTimeout(300)
await page.click('#btn-side')
await page.waitForTimeout(300)
check((await widths()).side > 200, 'and the button shows it again')

// ------------------------------------------------------------ the simulator
// No board on USB: once the welcome is answered, programs run in the simulator.
await page.goto(`${BASE}?board=codebot`, { waitUntil: 'networkidle' })
if (await page.evaluate(() => document.getElementById('modal')?.open)) await page.click('#modal button[value="choice:go"]')
const started = await page.waitForFunction(() => window.openCodeBot.device.simulating, null, { timeout: 30000 }).then(() => true, () => false)
const label = await page.textContent('#conn-label')
check(started && label === 'Simulation', `with no board on USB the simulator starts by itself, and the button says Simulation (${started}, ${label})`)
await page.click('#btn-side')
await page.waitForTimeout(300)
await page.click('#btn-conn')
await page.click('#btn-sim')
await page.waitForTimeout(400)
check((await widths()).side > 200, 'picking Simulation brings the panel back')
await page.click('#btn-side')
await page.waitForTimeout(300)
await page.reload({ waitUntil: 'networkidle' })
if (await page.evaluate(() => document.getElementById('modal')?.open)) await page.click('#modal button[value="choice:go"]')
await page.waitForFunction(() => window.openCodeBot?.device.simulating, null, { timeout: 30000 })
await page.waitForTimeout(800)
check((await widths()).state === 'closed', 'and when it comes back by itself after a reload, a hidden panel stays hidden')

// ------------------------------------------------------------ the terminal under the simulator
// Closed to its header at first; its title (and its icon) opens and closes it, and it stays as left.
{
  const fresh = await browser.newContext({ viewport: { width: 1366, height: 768 } })
  const p = await fresh.newPage()
  p.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  await p.goto(`${BASE}?board=codebot`, { waitUntil: 'networkidle' })
  if (await p.evaluate(() => document.getElementById('modal')?.open)) await p.click('#modal button[value="choice:go"]')
  await p.waitForFunction(() => window.openCodeBot?.device.simulating, null, { timeout: 30000 })
  await p.waitForTimeout(400)
  const term = () => p.evaluate(() => ({
    state: document.getElementById('side-pane').dataset.term,
    body: !document.getElementById('term-body').hidden,
    expanded: document.getElementById('btn-term-title').getAttribute('aria-expanded'),
  }))
  const first = await term()
  check(first.state === 'closed' && !first.body && first.expanded === 'false', `the terminal starts closed, to its header (${JSON.stringify(first)})`)
  await p.click('#btn-term-title svg')
  await p.waitForTimeout(300)
  const opened = await term()
  check(opened.state === 'open' && opened.body && opened.expanded === 'true', `a click on the terminal's icon opens it (${JSON.stringify(opened)})`)
  await p.click('#btn-term-title')
  await p.waitForTimeout(300)
  check((await term()).state === 'closed', 'and on its title closes it again')
  await p.focus('#btn-term-title')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(300)
  check((await term()).state === 'open', 'Enter on the title opens it')
  await p.reload({ waitUntil: 'networkidle' })
  if (await p.evaluate(() => document.getElementById('modal')?.open)) await p.click('#modal button[value="choice:go"]')
  await p.waitForFunction(() => window.openCodeBot?.device.simulating, null, { timeout: 30000 })
  await p.waitForTimeout(400)
  check((await term()).state === 'open', 'left open, it is open after a reload')
  await fresh.close()
}

// ------------------------------------- an error opens the terminal at its newest line
{
  const fresh = await browser.newContext({ viewport: { width: 1366, height: 768 } })
  const p = await fresh.newPage()
  p.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  const start = async () => {
    await p.goto(`${BASE}?board=codebot`, { waitUntil: 'networkidle' })
    if (await p.evaluate(() => document.getElementById('modal')?.open)) await p.click('#modal button[value="choice:go"]')
    await p.waitForFunction(() => window.openCodeBot?.device.simulating && window.openCodeBot.device.state === 'ready', null, { timeout: 30000 })
  }
  await start()
  for (const run of ['first', 'second', 'third']) {
    // The second with the terminal closed again; the third, in a page just opened with it closed, with the side hidden while it runs.
    if (run === 'second') await p.click('#btn-term-title')
    if (run === 'third') {
      await p.evaluate(() => window.openCodeBot._setTermOpen(false))
      await start()
    }
    await p.waitForTimeout(400)
    await p.evaluate((run) => window.openCodeBot.device.run(`from time import sleep\nfor i in range(20):\n    print(i)\n    sleep(0.1)\nprint("${run} run")\nnum = 1 + "a"\n`), run)
    if (run === 'third') {
      await p.waitForTimeout(900)
      await p.evaluate(() => window.openCodeBot._setSideOpen(false))
      await p.waitForFunction(() => window.openCodeBot.terminal.text().split('third run')[1]?.includes('TypeError'), null, { timeout: 8000 }).catch(() => {})
      await p.evaluate(() => window.openCodeBot._setSideOpen(true))
    }
    const shown = await p.waitForFunction((run) => {
      const { term } = window.openCodeBot.terminal
      const { baseY, viewportY } = term.buffer.active
      const rows = Array.from({ length: term.rows }, (_, i) => term.buffer.active.getLine(viewportY + i)?.translateToString(true) ?? '')
      const all = window.openCodeBot.terminal.text()
      return all.includes(`${run} run`) && all.split(`${run} run`)[1].includes('TypeError') && viewportY === baseY && rows.some((r) => r.includes('TypeError'))
    }, run, { timeout: 8000 }).then(() => true, () => false)
    check(shown, `the ${run} program's error is in sight in the terminal`)
  }
  await fresh.close()
}

await browser.close()
server?.kill()
if (problems.length) {
  console.log('\nFAILURES:')
  for (const p of problems) console.log(` - ${p}`)
  process.exit(1)
}
console.log('\nAll good.')
