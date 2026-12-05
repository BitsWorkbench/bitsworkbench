/**
 * Packs marked Coming soon (src/learn/open-packs.js): each still shows in
 * Learn, greyed and marked Coming soon, and opens nothing, whether picked in
 * Learn, kept as the pack that was open before a reload, opened by its id, or
 * reached by an address. What stays open does open: the demo (the CodeBot
 * tutorial mission), from Learn and from the welcome, a quick start example,
 * and a pack file opened from the student's own disk. Run after `npm run build`.
 *
 *   OCB_SHOTS=dir node tests/coming-soon.mjs     also keep phone-size screenshots
 */
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'
import { COMING_SOON } from '../src/learn/open-packs.js'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const SHOTS = process.env.OCB_SHOTS || ''

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}
let server = null
if (!(await reachable(BASE))) {
  server = spawn('npx', ['vite', 'preview', '--port', new URL(BASE).port || '4173', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable(BASE)); i++) await new Promise((r) => setTimeout(r, 250))
}

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

if (COMING_SOON.length === 0) {
  console.log('Every pack opens in this build: nothing is Coming soon.')
  process.exit(0)
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
// Android Chrome on a phone (Pixel 7).
const page = await browser.newPage({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true })
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
if (SHOTS) mkdirSync(SHOTS, { recursive: true })
const shot = (name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` })

async function fresh({ welcome = false } = {}) {
  await page.goto(`${BASE}?device=loopback`, { waitUntil: 'networkidle' })
  await page.evaluate(async (welcome) => {
    localStorage.clear()
    sessionStorage.clear()
    if (!welcome) localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.device.v1', 'codebot')
    await new Promise((r) => {
      const req = indexedDB.deleteDatabase('opencodebot-learn')
      req.onsuccess = req.onerror = req.onblocked = r
    })
  }, welcome)
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
}
const openPack = () => page.evaluate(() => window.openCodeBot.learn.packId)
const toastSays = async (title) => {
  try {
    await page.waitForFunction((title) => [...document.querySelectorAll('#toast-stack .toast-title')].some((e) => e.textContent === title), title, { timeout: 3000 })
    return true
  } catch {
    return false
  }
}
const clearToasts = () => page.evaluate(() => (document.getElementById('toast-stack').innerHTML = ''))
async function openLearn() {
  if ((await page.getAttribute('#learn-drawer', 'data-open')) !== 'true') await page.click('#btn-learn')
  await page.waitForSelector('#learn-drawer[data-open="true"] .ex-boards')
}

const builtins = await (await fetch(new URL('learn/packs/index.json', BASE))).json()
const closed = builtins.filter((p) => COMING_SOON.includes(p.id))
check(closed.length > 0, `packs that come with the app are closed (${closed.map((p) => p.id).join(', ')})`)

console.log('Learn')
await fresh()
await openLearn()
for (const board of ['codebot', 'codex', 'codeair']) {
  await page.click(`#learn-drawer [data-ex-device="${board}"]`)
  for (const p of closed.filter((p) => p.board === board)) {
    const card = page.locator(`#learn-drawer [data-builtin="${p.id}"]`)
    check((await card.count()) === 1, `${p.id} is still listed for ${board}`)
    check((await card.getAttribute('aria-disabled')) === 'true', `${p.id} is marked disabled`)
    check((await card.locator('.pack-badge.is-soon').innerText()) === 'Coming soon', `${p.id} says Coming soon`)
  }
  if (board === 'codebot') {
    await page.locator('#learn-drawer .learn-packs').scrollIntoViewIfNeeded()
    await shot('1-learn-menu')
  }
}
await page.click('#learn-drawer [data-ex-device="codebot"]')
const first = closed.find((p) => p.board === 'codebot')
// aria-disabled: Playwright waits for an enabled element; a person's tap still lands.
await page.click(`#learn-drawer [data-builtin="${first.id}"]`, { force: true })
check(await toastSays('Coming soon'), `picking ${first.id} says Coming soon`)
if (SHOTS) await page.waitForTimeout(600) // the toast in, past its fade
await shot('2-coming-soon')
await page.waitForTimeout(500)
check((await openPack()) === null, `${first.id} does not open`)
check((await page.getAttribute('#learn-drawer', 'data-open')) === 'true', 'Learn stays out')
check(!(await page.evaluate((id) => window.openCodeBot.learn.library.get(id), first.id)), `${first.id} is not even fetched and kept`)

check((await page.locator('#learn-drawer [data-pack-file]').getAttribute('aria-disabled')) === null, 'Open a pack file is not Coming soon')

console.log('By id, by a kept place, and by address')
for (const p of closed) {
  await clearToasts()
  await page.evaluate((p) => window.openCodeBot.learn.openBuiltin(p), p)
  check((await openPack()) === null, `openBuiltin(${p.id}) opens nothing`)
}
// A pack kept in this browser (from before the gate) and remembered as open: a reload does not bring it back.
await page.evaluate(async (file) => {
  const text = await (await fetch(`learn/packs/${file}`)).text()
  await window.openCodeBot.learn.library.add(text)
}, first.file)
await clearToasts()
await page.evaluate((id) => window.openCodeBot.learn.open(id), first.id)
check((await openPack()) === null, `open(${first.id}) of a kept pack opens nothing`)
check(await toastSays('Coming soon'), 'and says Coming soon')
await page.evaluate((id) => localStorage.setItem('opencodebot.learn.v1', JSON.stringify({ id, drawer: true })), first.id)
await page.reload({ waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.waitForTimeout(800)
check((await openPack()) === null, `${first.id}, open before a reload, does not come back`)
check(!JSON.parse((await page.evaluate(() => localStorage.getItem('opencodebot.learn.v1'))) || '{}').id, 'and is forgotten as the open pack')
await openLearn()
const keptCard = page.locator(`#learn-drawer [data-builtin="${first.id}"]`)
check((await keptCard.getAttribute('aria-disabled')) === 'true', 'a kept copy is still listed as Coming soon')
for (const address of [`?pack=${first.id}`, `#${first.id}`, `?device=loopback&pack=${first.id}#mission=1`]) {
  await page.goto(`${BASE}${address}`, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  await page.waitForTimeout(500)
  check((await openPack()) === null, `the address ${address} opens nothing`)
}

console.log('What stays open')
await fresh()
await openLearn()
await page.click('#learn-drawer [data-demo]')
await page.waitForFunction(() => window.openCodeBot.learn.packId === 'DEMO', null, { timeout: 15000 })
check((await openPack()) === 'DEMO', 'the demo (the CodeBot tutorial mission) opens from Learn')

await fresh({ welcome: true })
await page.waitForSelector('#modal button[value="choice:demo"], #modal [value="demo"]', { timeout: 10000 }).catch(() => null)
await page.locator('#modal button', { hasText: 'Try a Demo!' }).click()
await page.waitForFunction(() => window.openCodeBot.learn.packId === 'DEMO', null, { timeout: 15000 })
check((await openPack()) === 'DEMO', 'the demo opens from the welcome')

await fresh()
await openLearn()
const before = await page.evaluate(() => window.openCodeBot.openFile?.path ?? null)
await page.locator('#learn-drawer .ex-list [data-example]').first().click()
await page.waitForFunction((before) => (window.openCodeBot.openFile?.path ?? null) !== before, before, { timeout: 10000 })
check(true, 'a quick start example opens')

// A pack file from the student's own disk is theirs, not one of ours: it opens.
const OWN = {
  format: 1,
  id: 'MINE',
  title: 'My own pack',
  brief: 'From my disk',
  board: 'codebot',
  missions: [{ id: 'MINE_A', title: 'Lights', brief: 'On', flow: [{ type: 'objective', id: 'MINE_A_1', title: 'Lights On', instructions: 'Turn them on.', goals: [{ md: 'On', check: { has: 'leds' } }] }] }],
}
await fresh()
await openLearn()
const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#learn-drawer [data-pack-file]')])
await chooser.setFiles({ name: 'mine.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(OWN)) })
await page.waitForSelector('#learn-drawer [data-pack="MINE"].is-fresh')
check((await page.locator('#learn-drawer [data-pack="MINE"]').getAttribute('aria-disabled')) === null, 'a pack file from disk is listed, not Coming soon')
await page.click('#learn-drawer [data-pack="MINE"]')
await page.waitForFunction(() => window.openCodeBot.learn.packId === 'MINE', null, { timeout: 10000 }).catch(() => null)
check((await openPack()) === 'MINE', 'and opens')

await browser.close()
server?.kill()
if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n  ${problems.join('\n  ')}`)
  process.exit(1)
}
console.log('\nComing soon: all good.')
