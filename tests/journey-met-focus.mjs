/**
 * A step met while the student is typing keeps their focus: the Done bubble
 * does not take it, so a space typed next goes in the code, not on Next (which
 * would go on and lose the rest). Met while they are not typing, Next takes
 * the focus, for the keyboard. Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4195'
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
await page.waitForFunction(() => window.openCodeBot?.learn?.journey, null, { timeout: 30000 })
await page.keyboard.press('Escape')
await page.evaluate(() => { window.openCodeBot._pickTarget('codex') })
await page.waitForFunction(() => window.openCodeBot.device.targetId === 'codex', null, { timeout: 30000 })
await page.click('#btn-view')
await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text', null, { timeout: 15000 })

await page.evaluate(async () => {
  const item = {
    id: 'focus_test', title: 'Focus test',
    chapters: [{ title: 'Type', code: 'from codex import *\n', steps: [
      { id: 'focus_type', say: 'Type a line.', do: { event: 'edited' } },
      { id: 'focus_other', say: 'Again.', do: { event: 'edited' } },
    ] }],
  }
  const pack = { id: 'focus-test', title: 'Focus test', board: 'codex', items: [item] }
  await window.openCodeBot.learn.journey.start(pack, item, 'python', { now: true })
})
await page.waitForSelector('.journey-bubble:not([hidden]) .journey-say', { timeout: 15000 })
await page.waitForTimeout(500)

// The student types: the step is met as they go, and they type on, spaces and all.
await page.click('.cm-content')
await page.keyboard.press('Control+End')
await page.keyboard.type('x = 1', { delay: 80 })
await page.waitForSelector('.journey-bubble [data-journey="next"]', { timeout: 10000 })
await page.waitForTimeout(300)
await page.keyboard.type('  # still typing here', { delay: 60 })
await page.waitForTimeout(500)
const typed = await page.evaluate(() => ({
  inEditor: !!document.activeElement?.closest('.cm-editor'),
  code: window.openCodeBot.pythonEditor.value,
  stillMet: /Type a line|✓/.test(document.querySelector('.journey-bubble')?.textContent ?? '') && !/Again\./.test(document.querySelector('.journey-bubble .journey-say')?.textContent ?? ''),
}))
if (!typed.inEditor || !/x = 1 {2}# still typing here/.test(typed.code) || !typed.stillMet) problems.push(`typing on after the step was met: ${JSON.stringify(typed)}`)
else console.log('journey-met-focus: met while typing, the focus stays in the code and every space goes in it')

// Not typing: Next takes the focus. (After the first part only: on the parent, the space pressed Next and went on.)
if (!problems.length) {
  await page.click('.journey-bubble [data-journey="next"]')
  await page.waitForFunction(() => /Again\./.test(document.querySelector('.journey-bubble .journey-say')?.textContent ?? ''), null, { timeout: 10000 })
  await page.evaluate(() => { document.activeElement?.blur(); window.openCodeBot.pythonEditor.value += 'y = 2\n' })
  await page.waitForSelector('.journey-bubble [data-journey="next"]', { timeout: 10000 })
  await page.waitForTimeout(300)
  const next = await page.evaluate(() => document.activeElement?.dataset?.journey ?? document.activeElement?.tagName)
  if (next !== 'next') problems.push(`met while not typing, Next did not take the focus: ${next}`)
  else console.log('journey-met-focus: met while not typing, Next takes the focus')
}

await browser.close()
if (problems.length) {
  console.error('journey-met-focus: FAILED')
  for (const p of problems) console.error('  ' + p)
  process.exit(1)
}
console.log('journey-met-focus: all good')
process.exit(0)
