/**
 * Stepping through an if/else pauses only on the branch that runs. With the
 * if true, the Step after its body never pauses on the else (MicroPython
 * gave code with no line of its own the last line compiled): not at the end
 * of the program (Display Games' "For the win"), nor round a loop, nor at
 * the end of a function, nor after a call, and in blocks the else's block is
 * never lit, nor, for an elif's test, a block in the if's branch. Nor does
 * an if not taken pause on its body, nor a loop on its last line for its test. Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server; not
// 4190, which fetch refuses ("bad port": the Fetch standard blocks it).
const PORT = '4196'
const URL = process.env.OCB_URL || `http://localhost:${PORT}/`

async function reachable(url) {
  try { return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok } catch { return false }
}
async function ensureServer() {
  if (await reachable(URL)) return null
  // its own process group, so stopping it stops vite and not only npx
  const proc = spawn('npx', ['vite', 'preview', '--port', PORT, '--strictPort'], { stdio: 'ignore', detached: true })
  const server = { kill: () => { try { process.kill(-proc.pid) } catch { /* gone */ } } }
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250))
    if (await reachable(URL)) return server
  }
  server.kill()
  throw new Error(`Nothing is serving ${URL}; run \`npm run build\` first.`)
}

const server = await ensureServer()
process.on('exit', () => server?.kill())

const problems = []
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
page.on('pageerror', (err) => problems.push(`page error: ${err.message}`))
await page.goto(URL)
await page.waitForFunction(() => window.openCodeBot?.device, null, { timeout: 30000 })
await page.keyboard.press('Escape')
await page.evaluate(() => { window.openCodeBot._pickTarget('codex') })
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready' && window.openCodeBot.device.targetId === 'codex', null, { timeout: 30000 })
await page.evaluate(() => {
  window.__paused = []
  window.openCodeBot.device.sim.addEventListener('line', (e) => { if (e.detail.line) window.__paused.push(e.detail.line) })
})

// Step from rest to the end: the lines paused on.
async function stepThrough(mode, code) {
  if (await page.evaluate(() => window.openCodeBot.workspace.mode) !== 'text') {
    await page.click('#btn-view')
    await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text', null, { timeout: 15000 })
  }
  await page.evaluate((code) => { window.openCodeBot.pythonEditor.value = code }, code)
  if (mode === 'blocks') {
    await page.click('#btn-view')
    await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'blocks', null, { timeout: 15000 })
    await page.waitForTimeout(300)
  }
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 30000 })
  await page.evaluate(() => { window.__paused = [] })
  for (let i = 0; i < 30; i++) {
    const before = await page.evaluate(() => window.__paused.length)
    await page.click('#btn-step')
    const moved = await page.waitForFunction((n) => window.__paused.length > n || window.openCodeBot.device.state === 'ready', before, { timeout: 8000 }).then(() => true, () => false)
    await page.waitForTimeout(150)
    if (!moved || await page.evaluate(() => window.openCodeBot.device.state === 'ready')) break
  }
  await page.evaluate(() => window.openCodeBot.device.stop?.())
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 15000 }).catch(() => {})
  return { paused: await page.evaluate(() => window.__paused) }
}

// The mission's own shape: the if/else ends the program.
const END = 'from codex import *\nx = 1\nif x == 1:\n    pixels.set(0, GREEN)\nelse:\n    pixels.set(0, RED)\n'
const end = await stepThrough('python', END)
if (end.paused.includes(6) || !end.paused.includes(4)) problems.push(`Python, an if/else ending the program: paused on the else (line 6) or not on the if's body (line 4): ${JSON.stringify(end)}`)
else console.log(`step-branch: Python, an if/else ending the program: paused on ${end.paused.join(', ')}, never the else`)

// Round a loop: the if's body, then back to the loop, not on to the else.
const LOOP = 'from codex import *\nn = 0\nwhile n < 2:\n    n += 1\n    if n == 1:\n        pixels.set(0, GREEN)\n    else:\n        pixels.set(1, RED)\n'
const loop = await stepThrough('python', LOOP)
const after6 = loop.paused.indexOf(6) >= 0 ? loop.paused[loop.paused.indexOf(6) + 1] : null
// (Entering the loop: the while, then its body's first line, never its last.)
const after3 = loop.paused[loop.paused.indexOf(3) + 1]
if (!loop.paused.includes(6) || after6 === 8 || after3 !== 4 || loop.paused.filter((l) => l === 8).length !== 1) problems.push(`Python, a loop ending with an if/else: after line 6 paused on ${after6}, after the while on ${after3}, or the else (line 8) paused other than once: ${JSON.stringify(loop)}`)
else console.log(`step-branch: Python, round a loop: paused on ${loop.paused.join(', ')}`)

// The end of a function.
const FN = 'from codex import *\ndef light(n):\n    if n == 1:\n        pixels.set(0, GREEN)\n    else:\n        pixels.set(0, RED)\nlight(1)\npixels.set(1, BLUE)\n'
const fn = await stepThrough('python', FN)
if (fn.paused.includes(6) || !fn.paused.includes(4) || !fn.paused.includes(8)) problems.push(`Python, a function ending with an if/else: paused on the else (line 6), or missed line 4 or 8: ${JSON.stringify(fn)}`)
else console.log(`step-branch: Python, the end of a function: paused on ${fn.paused.join(', ')}`)

// A branch that calls a function: back from it, on past the else.
const CALL = 'from codex import *\ndef light():\n    pixels.set(0, GREEN)\nx = 1\nif x == 1:\n    light()\nelse:\n    pixels.set(0, RED)\n'
const call = await stepThrough('python', CALL)
if (call.paused.includes(8) || !call.paused.includes(3)) problems.push(`Python, a branch calling a function: paused on the else (line 8), or not in the function (line 3): ${JSON.stringify(call)}`)
else console.log(`step-branch: Python, a branch calling a function: paused on ${call.paused.join(', ')}`)

// An if with no else, not taken: its body never paused on.
const NOELSE = 'from codex import *\nx = 0\nif x == 1:\n    pixels.set(0, RED)\n'
const noElse = await stepThrough('python', NOELSE)
if (noElse.paused.includes(4) || !noElse.paused.includes(3)) problems.push(`Python, an if not taken with no else: paused on its body (line 4): ${JSON.stringify(noElse)}`)
else console.log(`step-branch: Python, an if not taken: paused on ${noElse.paused.join(', ')}`)

// Recursion: each call's line after the inner call is paused on.
const REC = 'from codex import *\ndef count(n):\n    if n > 0:\n        count(n - 1)\n        pixels.set(n, GREEN)\n    else:\n        pixels.set(0, RED)\ncount(2)\n'
const rec = await stepThrough('python', REC)
if (rec.paused.filter((l) => l === 5).length !== 2 || rec.paused.filter((l) => l === 7).length !== 1) problems.push(`Python, recursion: line 5 not paused on twice or line 7 not once: ${JSON.stringify(rec)}`)
else console.log(`step-branch: Python, recursion: paused on ${rec.paused.join(', ')}`)

// A for loop over a range, its body ending in an if/else.
const FOR = 'from codex import *\nfor i in range(2):\n    if i == 0:\n        pixels.set(0, GREEN)\n    else:\n        pixels.set(1, RED)\n'
const forRange = await stepThrough('python', FOR)
const after4 = forRange.paused[forRange.paused.indexOf(4) + 1]
if (after4 === 6 || forRange.paused.filter((l) => l === 6).length !== 1) problems.push(`Python, a for loop ending with an if/else: after line 4 paused on ${after4}, or the else (line 6) other than once: ${JSON.stringify(forRange)}`)
else console.log(`step-branch: Python, a for loop: paused on ${forRange.paused.join(', ')}`)

// Inside a try/finally: on from the if's branch to the finally, not its else.
const TRY = 'from codex import *\nx = 1\ntry:\n    if x == 1:\n        pixels.set(0, GREEN)\n    else:\n        pixels.set(0, RED)\nfinally:\n    pixels.set(1, BLUE)\n'
const tryFin = await stepThrough('python', TRY)
if (tryFin.paused.includes(7) || !tryFin.paused.includes(9)) problems.push(`Python, an if/else in a try/finally: paused on the else (line 7), or not on the finally (line 9): ${JSON.stringify(tryFin)}`)
else console.log(`step-branch: Python, in a try/finally: paused on ${tryFin.paused.join(', ')}`)

// A line that runs and is only a jump (continue) or a pop (a bare except) still pauses.
const JUMPS = 'from codex import *\nfor i in range(3):\n    if i == 1:\n        continue\n    pixels.set(i, GREEN)\ntry:\n    1 / 0\nexcept:\n    pixels.set(0, RED)\n'
const jumps = await stepThrough('python', JUMPS)
if (jumps.paused.filter((l) => l === 4).length !== 1 || !jumps.paused.includes(8)) problems.push(`Python, a continue line and a bare except line: not paused on once each (lines 4 and 8): ${JSON.stringify(jumps)}`)
else console.log(`step-branch: Python, continue and a bare except pause: ${jumps.paused.join(', ')}`)

// A break from inside a try: out of the loop, not on to its last line; and a line starting with two Nones pauses.
const BRK = 'from codex import *\nfor i in range(3):\n    try:\n        if i == 1:\n            break\n    except ValueError:\n        pass\n    pixels.set(i, GREEN)\nrow = [None, None]\npixels.set(2, BLUE)\n'
const brk = await stepThrough('python', BRK)
if (brk.paused.filter((l) => l === 8).length !== 1 || !brk.paused.includes(9)) problems.push(`Python, a break from inside a try: line 8 not paused on once, or line 9 (two Nones) not at all: ${JSON.stringify(brk)}`)
else console.log(`step-branch: Python, a break from inside a try: paused on ${brk.paused.join(', ')}`)

// Blocks: the same program as the mission's, its else block never lit.
const blocks = await stepThrough('blocks', END)
const elseLine = await page.evaluate(() => {
  const ran = window.openCodeBot._ran
  const code = ran?.code ?? ''
  const lines = code.split('\n')
  return lines.findIndex((l) => /pixels\.set\(0, RED\)/.test(l)) + 1
})
if (!elseLine || blocks.paused.includes(elseLine)) problems.push(`blocks, an if/else ending the program: paused on the else's block (line ${elseLine}): ${JSON.stringify(blocks)}`)
else console.log(`step-branch: blocks: paused on ${blocks.paused.join(', ')}, never the else's block (line ${elseLine})`)

// Blocks, an if/elif/else with no button pressed: the elif's test lights the if block, never a block in the if's branch.
const ELIF = 'from codex import *\nif buttons.is_pressed(BTN_A):\n    pixels.set(0, RED)\nelif buttons.is_pressed(BTN_B):\n    pixels.set(0, GREEN)\nelse:\n    pixels.set(0, BLUE)\n'
const elif = await stepThrough('blocks', ELIF)
const lit = await page.evaluate((paused) => {
  const app = window.openCodeBot
  const ws = app.workspace.workspace
  const lines = app._ran.code.split('\n')
  return paused.map((l) => ({ line: l, code: lines[l - 1]?.trim(), block: ws.getBlockById(app._ran.blockAt[l])?.type ?? null, red: /RED/.test(ws.getBlockById(app._ran.blockAt[l])?.toString() ?? '') && ws.getBlockById(app._ran.blockAt[l])?.type !== 'controls_if' }))
}, elif.paused)
const elifLine = lit.find((x) => /^elif/.test(x.code ?? ''))
if (lit.some((x) => x.red) || !elifLine || elifLine.block !== 'controls_if') problems.push(`blocks, an if/elif/else with no button: a block in the if's branch lit, or the elif not on the if block: ${JSON.stringify(lit)}`)
else console.log(`step-branch: blocks, if/elif/else: ${lit.map((x) => `${x.code} -> ${x.block}`).join('; ')}`)

await browser.close()
if (problems.length) {
  console.error('step-branch: FAILED')
  for (const p of problems) console.error('  ' + p)
  process.exit(1)
}
console.log('step-branch: all good')
process.exit(0)
