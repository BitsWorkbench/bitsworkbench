/**
 * A journey's finish cheers the board the mission is for: "Your CodeX, your
 * rules", never "Your robot" on a board that is not one; and a pack with no
 * board never shows that line. Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4193'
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

// Finish a one-step journey with the first cheer picked (the one naming the board): the cheer shown.
async function finish(board) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  page.on('pageerror', (err) => problems.push(`page error: ${err.message}`))
  await page.goto(URL)
  await page.waitForFunction(() => window.openCodeBot?.learn?.journey, null, { timeout: 30000 })
  await page.keyboard.press('Escape')
  await page.evaluate(() => { window.openCodeBot._pickTarget('codex') })
  await page.waitForFunction(() => window.openCodeBot.device.targetId === 'codex', null, { timeout: 30000 })
  await page.evaluate(async (board) => {
    const item = { id: 'cheer_test', title: 'Cheer test', chapters: [{ title: 'Only', code: 'from codex import *\n', steps: [{ id: 'cheer_test_read', say: 'Read me.' }] }] }
    const pack = { id: 'cheer-test', title: 'Cheer test', items: [item], ...(board ? { board } : {}) }
    await window.openCodeBot.learn.journey.start(pack, item, 'blocks', { now: true })
  }, board)
  await page.waitForSelector('.journey-bubble [data-journey="next"]', { timeout: 15000 })
  await page.evaluate(() => { Math.random = () => 0 })
  await page.click('.journey-bubble [data-journey="next"]')
  await page.waitForSelector('.journey-cheer', { timeout: 10000 })
  const cheer = await page.evaluate(() => document.querySelector('.journey-cheer').textContent)
  await page.close()
  return cheer
}

const codex = await finish('codex')
if (!/Your CodeX, your rules/.test(codex)) problems.push(`CodeX's finish: ${JSON.stringify(codex)}`)
else console.log(`journey-cheer: CodeX's finish: ${codex}`)
const none = await finish(null)
if (/\{board\}|robot|your rules/i.test(none) || !none.trim()) problems.push(`a pack with no board: ${JSON.stringify(none)}`)
else console.log(`journey-cheer: a pack with no board: ${none}`)

await browser.close()
if (problems.length) {
  console.error('journey-cheer: FAILED')
  for (const p of problems) console.error('  ' + p)
  process.exit(1)
}
console.log('journey-cheer: all good')
process.exit(0)
