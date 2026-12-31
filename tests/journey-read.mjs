/**
 * A journey's steps to read show all they carry (docs/mission-packs.md,
 * "Journeys"): a step with nothing to do has its cheer and its `show` card
 * with it (there is no meeting to wait for), and any step's `more` is there,
 * folded until the student opens it, and stays open while the step is drawn
 * again (a hint, an answer picked). A step to do shows its picture with its
 * bubble too: the picture is often the help. Run it after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

// Its own port, so it never meets another test's (or someone's) server.
const PORT = '4189'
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
const check = (ok, label) => {
  if (ok) console.log(`  ok  ${label}`)
  else { console.log(`  FAIL  ${label}`); problems.push(label) }
}

// A picture for the card: a small green square.
const PICTURE = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#2e7d32"/></svg>')

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
page.on('pageerror', (err) => problems.push(`page error: ${err.message}`))
await page.goto(URL)
await page.waitForFunction(() => window.openCodeBot?.learn?.journey, null, { timeout: 30000 })
await page.keyboard.press('Escape')
await page.evaluate(() => { window.openCodeBot._pickTarget('codex') })
await page.waitForFunction(() => window.openCodeBot.device.targetId === 'codex', null, { timeout: 30000 })

await page.evaluate(async (picture) => {
  const item = {
    id: 'read_test', title: 'Read test',
    chapters: [{ title: 'Reading', code: 'from codex import *\n', steps: [
      { id: 'read_test_story', say: 'CodeX has **four** NeoPixels.', cheer: 'Bright ideas ahead!', more: 'Each NeoPixel holds a red, a green and a blue light.', show: { card: 'picture', asset: 'pixel.svg', caption: 'A NeoPixel up close.' } },
      { id: 'read_test_quiz', ask: 'How many NeoPixels?', answers: [{ a: 'Four', correct: true }, { a: 'Two' }], more: 'Count the corners of the board.', show: { card: 'picture', asset: 'pixel.svg', caption: 'The board, from the top.' } },
      { id: 'read_test_press', say: 'Press **A**.', point: 'run', do: { event: 'never-sent' }, hints: ['Button A is on the left.'], more: 'Buttons A and B sit under the screen.', show: { card: 'picture', asset: 'pixel.svg', caption: 'Button A, on the left.' } },
    ] }],
  }
  const pack = { id: 'read-test', title: 'Read test', board: 'codex', items: [item], assets: { 'pixel.svg': picture } }
  await window.openCodeBot.learn.journey.start(pack, item, 'blocks', { now: true })
}, PICTURE)
await page.waitForSelector('.journey-bubble:not([hidden]) .journey-say', { timeout: 15000 })
await page.waitForTimeout(500)

// The step to read: its cheer, its picture card, and its `more` folded.
const story = await page.evaluate(() => {
  const b = document.querySelector('.journey-bubble')
  const more = b.querySelector('details.journey-more-read')
  const card = document.querySelector('.journey-card')
  return {
    say: b.querySelector('.journey-say')?.textContent ?? '',
    next: !!b.querySelector('[data-journey="next"]'),
    moreOpen: more ? more.open : null,
    moreText: more?.textContent ?? '',
    card: card && !card.hidden ? { img: card.querySelector('img')?.getAttribute('src') ?? null, text: card.textContent } : null,
  }
})
check(story.next && /four/i.test(story.say), 'a step to read: its words and Next at once')
check(/Bright ideas ahead!/.test(story.say), 'a step to read shows its cheer with it')
check(story.moreOpen === false && /red, a green and a blue/.test(story.moreText), 'its `more` is there, folded')
check(!!story.card?.img?.startsWith('data:image/svg') && /up close/.test(story.card.text), 'its picture card shows with it')
await page.click('.journey-more-read summary')
check(await page.evaluate(() => document.querySelector('.journey-more-read').open), 'opened, its `more` reads')

// Next: a question, with its own `more` folded under it.
await page.click('.journey-bubble [data-journey="next"]')
await page.waitForFunction(() => /How many/.test(document.querySelector('.journey-bubble')?.textContent ?? ''), null, { timeout: 10000 })
const quiz = await page.evaluate(() => {
  const more = document.querySelector('.journey-bubble details.journey-more-read')
  const card = document.querySelector('.journey-card')
  return { moreOpen: more ? more.open : null, moreText: more?.textContent ?? '', card: card && !card.hidden ? card.textContent : null }
})
check(/from the top/.test(quiz.card ?? ''), 'a question shows its picture with it')
check(quiz.moreOpen === false && /corners/.test(quiz.moreText), 'a question has its `more` too, folded')
await page.click('.journey-bubble .journey-more-read summary')
await page.click('.journey-bubble [data-journey="answer"] >> text=Two')
await page.waitForTimeout(300)
check(await page.evaluate(() => document.querySelector('.journey-bubble .journey-more-read')?.open === true), 'opened, it stays open when a wrong answer is picked')
await page.click('.journey-bubble [data-journey="answer"] >> text=Four')
await page.waitForTimeout(300)
check(await page.evaluate(() => document.querySelector('.journey-bubble .journey-more-read')?.open === true), 'and once the question is answered')

// A step to do: its picture shows with its bubble, before it is met.
await page.click('.journey-bubble [data-journey="next"]')
await page.waitForFunction(() => /Press/.test(document.querySelector('.journey-bubble .journey-say')?.textContent ?? ''), null, { timeout: 10000 })
await page.waitForTimeout(300)
const press = await page.evaluate(() => {
  const card = document.querySelector('.journey-card')
  return card && !card.hidden ? { img: card.querySelector('img')?.getAttribute('src') ?? null, text: card.textContent } : null
})
check(!!press?.img?.startsWith('data:image/svg') && /on the left/.test(press.text), 'a step to do shows its picture with its bubble')
await page.click('.journey-bubble .journey-more-read summary')
await page.click('.journey-bubble [data-journey="hint"]')
await page.waitForFunction(() => /is on the left/.test(document.querySelector('.journey-bubble')?.textContent ?? ''), null, { timeout: 5000 })
check(await page.evaluate(() => document.querySelector('.journey-bubble .journey-more-read')?.open === true), 'an opened `more` stays open when a hint is asked for')

await browser.close()
if (problems.length) {
  console.error('journey-read: FAILED')
  for (const p of problems) console.error('  ' + p)
  process.exit(1)
}
console.log('journey-read: all good')
process.exit(0)
