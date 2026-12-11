/**
 * break out of loop, dropped inside forever, is allowed and writes `break`:
 * Blockly greys it out ("may only be used within a loop") anywhere but a
 * loop it knows, and forever is ours. Heartbeat's "if A was pressed, break"
 * step could not be met. Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4192'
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
await page.waitForFunction(() => window.openCodeBot?.device && window.openCodeBotInternals, null, { timeout: 30000 })
await page.keyboard.press('Escape')
await page.evaluate(() => { window.openCodeBot._pickTarget('codex') })
await page.waitForFunction(() => window.openCodeBot.device.targetId === 'codex' && window.openCodeBot.workspace.mode === 'blocks', null, { timeout: 30000 })

// The student's program: forever, and in it an if. A break, loose on the
// workspace (grey there, rightly), is then dropped into the if.
const ids = await page.evaluate(() => {
  const { Blockly } = window.openCodeBotInternals
  const ws = window.openCodeBot.workspace.workspace
  ws.clear()
  const forever = Blockly.serialization.blocks.append({
    type: 'ocb_forever', x: 40, y: 40,
    inputs: { DO: { block: { type: 'controls_if', inputs: { IF0: { block: { type: 'logic_boolean', fields: { BOOL: 'TRUE' } } } } } } },
  }, ws)
  const brk = Blockly.serialization.blocks.append({ type: 'controls_flow_statements', x: 400, y: 300, fields: { FLOW: 'BREAK' } }, ws)
  return { forever: forever.id, brk: brk.id }
})
// Blockly checks a break's place on the change events, after this turn
await page.waitForFunction(({ brk }) => !window.openCodeBot.workspace.workspace.getBlockById(brk).isEnabled(), ids, { timeout: 5000 }).catch(() => {})
const loose = await page.evaluate(({ brk }) => window.openCodeBot.workspace.workspace.getBlockById(brk).isEnabled(), ids)
if (loose) problems.push('a break loose on the workspace is not greyed out')

await page.evaluate(({ forever, brk }) => {
  const ws = window.openCodeBot.workspace.workspace
  const ifBlock = ws.getBlockById(forever).getInputTargetBlock('DO')
  ifBlock.getInput('DO0').connection.connect(ws.getBlockById(brk).previousConnection)
}, ids)
await page.waitForFunction(({ brk }) => window.openCodeBot.workspace.workspace.getBlockById(brk).isEnabled(), ids, { timeout: 5000 }).catch(() => {})
const inside = await page.evaluate(({ brk }) => {
  const { generatePython } = window.openCodeBotInternals
  const ws = window.openCodeBot.workspace.workspace
  const b = ws.getBlockById(brk)
  return { enabled: b.isEnabled(), warning: b.getIcon?.('warning')?.getText?.() ?? null, code: generatePython(ws, 'codex') }
}, ids)
if (!inside.enabled || inside.warning || !/while True:\n {4}if True:\n {8}break\n/.test(inside.code)) {
  problems.push(`break inside forever: ${JSON.stringify(inside)}`)
} else console.log('forever-break: a break dropped inside forever is allowed and writes `break`')

// And back: that Python, turned into blocks, is forever with its break, not a "repeat while true".
await page.click('#btn-view')
await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text', null, { timeout: 15000 })
await page.click('#btn-view')
await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'blocks', null, { timeout: 15000 })
await page.waitForFunction(() => window.openCodeBot.workspace.workspace.getTopBlocks(false).length > 0, null, { timeout: 5000 }).catch(() => {})
const back = await page.evaluate(() => {
  const ws = window.openCodeBot.workspace.workspace
  const forever = ws.getTopBlocks(false).find((b) => b.type === 'ocb_forever')
  const brk = forever?.getDescendants(false).find((b) => b.type === 'controls_flow_statements')
  return { tops: ws.getTopBlocks(false).map((b) => b.type), brk: brk ? brk.isEnabled() : null }
})
if (!back.brk) problems.push(`back from Python, the break is not an allowed break in forever: ${JSON.stringify(back)}`)
else console.log('forever-break: back from Python, it is forever with its break')

// A while True with an else is not forever (which has no place for the else): its lines are kept.
await page.click('#btn-view')
await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text', null, { timeout: 15000 })
await page.evaluate(() => { window.openCodeBot.pythonEditor.value = 'from codex import *\nwhile True:\n    break\nelse:\n    pixels.set(0, GREEN)\n' })
await page.click('#btn-view')
await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'blocks', null, { timeout: 15000 })
await page.click('#btn-view')
await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text', null, { timeout: 15000 })
const kept = await page.evaluate(() => window.openCodeBot.pythonEditor.value)
if (!/else:\n {4}pixels\.set\(0, GREEN\)/.test(kept)) problems.push(`a while True with an else lost its else: ${JSON.stringify(kept)}`)
else console.log('forever-break: a while True with an else keeps it')

await browser.close()
if (problems.length) {
  console.error('forever-break: FAILED')
  for (const p of problems) console.error('  ' + p)
  process.exit(1)
}
console.log('forever-break: passed')
process.exit(0)
