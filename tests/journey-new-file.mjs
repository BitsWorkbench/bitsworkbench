/**
 * A mission that asks for a new file takes the one the student makes: made
 * at the top of the files (the most visible 📄+), it is made in the mission's
 * folder, and the next chapter works in it, with the student's code. Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4194'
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

// Chapter 1 asks for lights_on.py; chapter 2 works in it.
await page.evaluate(async () => {
  const item = {
    id: 'newfile_test', title: 'New file test',
    chapters: [
      { title: 'Make it', code: 'from codex import *\n', steps: [{ id: 'newfile_make', say: 'Make a new file, **lights_on.py**.', do: { event: 'file-created', name: 'lights_on.py' } }] },
      { title: 'Use it', file: 'lights_on.py', steps: [{ id: 'newfile_use', say: 'Your program is here.' }] },
    ],
  }
  const pack = { id: 'newfile-test', title: 'New file test', board: 'codex', items: [item] }
  await window.openCodeBot.learn.journey.start(pack, item, 'python', { now: true })
})
await page.waitForSelector('.journey-bubble:not([hidden]) .journey-say', { timeout: 15000 })
await page.waitForTimeout(500)

// The student makes it at the top of their files, as the most visible 📄+ does, and writes in it.
const made = await page.evaluate(async () => {
  const app = window.openCodeBot
  const error = await app._createEntry('browser', 'lights_on.py', 'file')
  return { error, open: app.openFile?.path ?? null }
})
await page.waitForTimeout(500)
await page.evaluate(() => { window.openCodeBot.pythonEditor.value = 'from codex import *\npixels.set(0, GREEN)  # mine\n' })
await page.waitForTimeout(1500)
const met = await page.evaluate(() => !!document.querySelector('.journey-bubble [data-journey="next"]'))
if (made.error || !met) problems.push(`making the file: ${JSON.stringify({ made, met })}`)

// On to the chapter working in it: the student's file, with their code.
if (met) {
  await page.click('.journey-bubble [data-journey="next"]')
  await page.waitForFunction(() => /is here/.test(document.querySelector('.journey-bubble')?.textContent ?? ''), null, { timeout: 15000 })
  await page.waitForTimeout(800)
}
const after = await page.evaluate(async () => {
  const app = window.openCodeBot
  const store = app.stores.browser
  return {
    open: app.openFile?.path ?? null,
    code: app.pythonEditor.value,
    top: await store.exists('lights_on.py'),
  }
})
if (!/# mine/.test(after.code)) problems.push(`the chapter's file has not the student's code: ${JSON.stringify({ made, after })}`)
else if (after.top) problems.push(`a second lights_on.py was left at the top of the files: ${JSON.stringify({ made, after })}`)
else console.log(`journey-new-file: made at the top, it went in ${made.open}, and the next chapter works in it (${after.open}) with the student's code`)

// Later, with no step asking for it, a file of that name is made where the student asks.
const later = await page.evaluate(async () => {
  const app = window.openCodeBot
  const error = await app._createEntry('browser', 'Lights_On.py', 'file')
  return { error, open: app.openFile?.path ?? null }
})
if (later.error || later.open !== 'Lights_On.py') problems.push(`with no step asking, a new file still went to the mission: ${JSON.stringify(later)}`)
else console.log('journey-new-file: with no step asking for it, a file of that name is made where asked')

await browser.close()
if (problems.length) {
  console.error('journey-new-file: FAILED')
  for (const p of problems) console.error('  ' + p)
  process.exit(1)
}
console.log('journey-new-file: all good')
process.exit(0)
