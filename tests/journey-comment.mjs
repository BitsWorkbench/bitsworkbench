/**
 * A comment step (Micro Musician's review: Add Comment seemed to add only a
 * "?" on the block, and an empty comment met the step). With CodeX, on a
 * Chromebook and on a Pixel 7:
 *
 *   - Add Comment, from the block's right-click menu, opens the comment's
 *     note with its text box ready to type in;
 *   - the step (`{ "comment": "display.show(...)" }`) is not met by the empty
 *     comment, and is met once words are typed in it, while the student is
 *     still in the note (not only once it loses the focus).
 *
 * Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium, devices } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4226'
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
function check(ok, label) {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

const pack = JSON.parse(readFileSync(new globalThis.URL('../public/learn/packs/LCX.json', import.meta.url), 'utf8'))
pack.id = 'COMMENT_STEP'
pack.title = 'A comment step'
pack.missions = pack.missions.slice(0, 1)
const journey = pack.missions[0].flow.find((f) => f.type === 'journey')
journey.chapters = [{ ...journey.chapters[0], id: 'K_C0', title: 'Comment', code: 'from codex import *\n\ndisplay.show(pics.MUSIC)\n', steps: [
  { id: 'K_comment', goal: 'Comment the picture', say: 'Right-click your **show** block, choose **Add Comment**, and type what it does.', point: 'block:display.show(...)', do: { comment: 'display.show(...)' } },
] }]

const SIZES = [
  ['Chromebook 1366x768', { viewport: { width: 1366, height: 768 } }],
  ['Pixel 7', devices['Pixel 7']],
]
const browser = await chromium.launch()
for (const [size, device] of SIZES) {
  console.log(size)
  const context = await browser.newContext({ ...device, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.on('pageerror', (e) => problems.push(`${size}: page error: ${e.message}`))
  await page.addInitScript(([board, id]) => {
    if (sessionStorage.getItem('comment-step')) return
    sessionStorage.setItem('comment-step', '1')
    localStorage.clear()
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.packs.v1', 'all')
    localStorage.setItem('opencodebot.device.v1', board)
    localStorage.setItem('opencodebot.learn.runOn.v1', JSON.stringify({ [id]: 'sim' }))
  }, [pack.board, pack.id])
  await page.goto(URL, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  await page.evaluate(() => window.openCodeBot.loadConverter())
  await page.evaluate(async (text) => {
    const learn = window.openCodeBot.learn
    await learn.library.add(text)
    await learn.open(JSON.parse(text).id)
    await learn._beginMission(0)
  }, JSON.stringify(pack))
  await page.waitForSelector('.journey-centre [data-journey="begin"], .journey-bubble:not([hidden])', { timeout: 60000 })
  if (await page.$('.journey-centre:not([hidden]) [data-journey="begin"]')) await page.click('.journey-centre [data-journey="begin"]')
  await page.waitForTimeout(800)
  const asked = await page.$('#modal[open] button[value="choice:replace"], #modal[open] button[value="choice:sim"]')
  if (asked) await asked.click()
  await page.waitForFunction(() => window.openCodeBot.learn.journey?.steps?.[0]?.id === 'K_comment' && window.openCodeBot.workspace.mode === 'blocks', null, { timeout: 30000 })
  await page.waitForTimeout(1200)

  // The show block's words, at its left end, right-clicked; Add Comment from its menu.
  const at = await page.evaluate(() => {
    const block = window.openCodeBot.workspace.workspace.getAllBlocks(false).find((b) => b.type.includes('show'))
    const r = block.getSvgRoot().getBoundingClientRect()
    return { x: r.left + 24, y: r.top + 14 }
  })
  await page.mouse.click(at.x, at.y, { button: 'right' })
  const item = page.locator('.blocklyWidgetDiv .blocklyMenuItem', { hasText: /^\s*Add Comment\s*$/ })
  await item.waitFor({ timeout: 5000 })
  // Where the bubble meets the menu it is over it until PR 254's change lands: out of the way for the pick.
  await page.evaluate(() => { document.querySelector('.journey-bubble').style.visibility = 'hidden' })
  await item.click()
  await page.evaluate(() => { document.querySelector('.journey-bubble').style.visibility = '' })
  await page.waitForTimeout(600)
  const open = await page.evaluate(() => {
    const ta = document.querySelector('.blocklyBubbleCanvas textarea.blocklyCommentText')
    const r = ta?.getBoundingClientRect()
    return { shown: !!r && r.width > 0 && r.height > 0, focused: !!ta && document.activeElement === ta }
  })
  check(open.shown, `${size}: Add Comment opens the comment's note`)
  check(open.focused, `${size}: its text box is ready to type in`)
  await page.waitForTimeout(1000)
  const metNow = () => page.evaluate(() => !!window.openCodeBot.learn.journey.coach.good || window.openCodeBot.learn.journey.done?.has?.('K_comment'))
  check(!(await metNow()), `${size}: the empty comment does not meet the step`)
  await page.keyboard.type('Show the music picture.')
  await page.waitForFunction(() => !!window.openCodeBot.learn.journey.coach.good, null, { timeout: 10000 }).catch(() => {})
  const still = await page.evaluate(() => document.activeElement?.classList.contains('blocklyCommentText'))
  check(still && await metNow(), `${size}: with words typed in it, the step is met while the student is still in the note`)
  await context.close()
}

await browser.close()
if (problems.length) {
  console.log(`\njourney-comment: ${problems.length} problem(s)`)
  for (const p of problems) console.log(`  - ${p}`)
  process.exit(1)
}
console.log('\njourney-comment: all good')
process.exit(0)
