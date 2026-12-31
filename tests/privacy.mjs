/**
 * Nothing leaves the browser: every request the app makes, from the page, its
 * workers and its service worker, goes to the site it was loaded from. This
 * walks the app (palette, dialogs, a run, the simulator in every room, the
 * boards page) and fails on any request elsewhere. Then it goes offline and
 * reloads: the app still opens, as About says. The open build offers no class.
 *
 * A build with a Classroom address (src/classroom/config.js) is checked too,
 * against the tests' class service: it makes no request there (or anywhere
 * else) until a student joins, and then only there. Run after `npm run build`.
 */
import { chromium } from 'playwright'
import { startClassroom, CODE } from './fixtures/classroom-server.mjs'
import { configuredApp, CLASS_PORT } from './fixtures/classroom-build.mjs'
import { preview } from './fixtures/preview.mjs'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const ORIGIN = new URL(BASE).origin

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}

// The open build: the server OCB_URL names when one runs (CI starts it), else one of its own.
const server = (await reachable(BASE)) ? null : await preview({ port: Number(new URL(BASE).port) || 4173 })

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
// A fresh profile with service workers on, as a first-time visitor has.
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'allow' })
const elsewhere = new Set()
let requests = 0
// The context sees the page's, its workers' and the service worker's requests.
context.on('request', (req) => {
  const url = req.url()
  if (/^(data|blob):/.test(url)) return
  requests++
  if (new URL(url).origin !== ORIGIN) elsewhere.add(`${req.resourceType()} ${url}`)
})
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))

await page.goto(`${BASE}?device=loopback&board=codebot`, { waitUntil: 'networkidle' })
await page.evaluate(() => {
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.device.v1', 'codebot')
})
await page.reload({ waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.evaluate(() => navigator.serviceWorker.ready)

// The palette, every category.
// (CodeTrek's is hidden until an objective has one.)
for (let i = 0; i < (await page.$$('.blocklyToolboxCategory:visible')).length; i++) {
  await (await page.$$('.blocklyToolboxCategory:visible'))[i].click()
  await page.waitForTimeout(100)
}
await page.keyboard.press('Escape')

// Help and About.
for (const action of ['help', 'about']) {
  await page.click('#btn-menu')
  await page.click(`#app-menu [data-action="${action}"]`)
  await page.waitForFunction((action) => (action === 'help' ? document.getElementById('help-drawer').dataset.open === 'true' : document.getElementById('modal')?.open), action)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
}

// Save code as PDF, with an emoji in the code so a second font is fetched too.
const savePdf = async () => {
  await page.evaluate(() => window.openCodeBot.workspace.workspace.getTopBlocks(false)[0]?.setCommentText?.('a comment 🎉'))
  await page.click('#btn-menu')
  await page.click('#app-menu [data-action="pdf"]')
  await page.waitForSelector('#modal[open] .pdf-files li')
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click('#modal button[value="ok"]')])
  return download.suggestedFilename()
}
check(/-code\.pdf$/.test(await savePdf()), 'a code PDF is saved')

// A run, and the Python tab.
await page.click('#btn-conn')
await page.click('#btn-connect')
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready')
await page.click('#btn-run')
await page.waitForFunction(() => window.openCodeBot.device.state === 'running')
await page.click('#btn-stop')
await page.click('#btn-view') // the Python, in place of the blocks
await page.click('#btn-view') // and back

// The simulator, in every room it has (the board on USB gives way once agreed to).
await page.click('#btn-conn')
await page.click('#btn-sim')
await page.waitForFunction(() => document.getElementById('modal')?.open)
await page.click('#modal button[value="ok"]')
await page.waitForFunction(() => window.openCodeBot.device.simulating && window.openCodeBot.device.state === 'ready', null, { timeout: 20000 })
const rooms = await page.$$eval('.sim-room option', (os) => os.map((o) => o.value))
for (const room of rooms) {
  await page.selectOption('.sim-room', room)
  await page.waitForLoadState('networkidle')
}
check(rooms.length > 1, `the simulator visited ${rooms.length} rooms`)

// No class in the open build: Learn and the files panel offer none.
await page.click('#btn-learn')
await page.waitForSelector('#learn-drawer-body .learn-packs')
check(!(await page.$('#class-section, [data-class-join]')), 'the open build offers no class to join')
await page.keyboard.press('Escape')
await page.evaluate(() => window.openCodeBot._toggleFiles(true))
check(!(await page.$('#files-panel [data-act="join-class"], .files-section[data-store="class"]')), 'nor does its files panel')
await page.evaluate(() => window.openCodeBot._toggleFiles(false))

// The boards page.
await page.goto(`${BASE}boards.html`, { waitUntil: 'networkidle' })

check(requests > 20, `requests seen: ${requests}`)
check(elsewhere.size === 0, `every request went to the app's own site${elsewhere.size ? ': ' + [...elsewhere].join('; ') : ''}`)

// Offline, the app still opens and works from what the service worker kept.
await context.setOffline(true)
await page.goto(`${BASE}?device=loopback&board=codebot`, { waitUntil: 'domcontentloaded' })
const offline = await page
  .waitForFunction(() => !!window.openCodeBot && document.querySelectorAll('.blocklyToolboxCategory').length > 5, null, { timeout: 15000 })
  .then(() => true)
  .catch(() => false)
check(offline, 'with no network, the app still opens')
if (offline) check(/-code\.pdf$/.test(await savePdf().catch((e) => e.message)), 'and still saves a code PDF')
await context.setOffline(false)

// ------------------------------------------------------------ a build with a class service
const fake = await startClassroom({ port: CLASS_PORT })
const app = await configuredApp()
const APP = new URL(app.url).origin
const CLASS = new URL(fake.base).origin
const classContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'allow' })
const seen = [] // { origin, joined }
let joined = false
classContext.on('request', (req) => {
  if (/^(data|blob):/.test(req.url())) return
  seen.push({ origin: new URL(req.url()).origin, joined })
})
const cpage = await classContext.newPage()
cpage.on('pageerror', (e) => problems.push(`page error (class build): ${e.message}`))
await cpage.goto(`${app.url}?device=loopback&board=codebot`, { waitUntil: 'networkidle' })
await cpage.evaluate(() => {
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.device.v1', 'codebot')
})
await cpage.reload({ waitUntil: 'networkidle' })
await cpage.waitForFunction(() => !!window.openCodeBot?.classroom)
await cpage.evaluate(() => navigator.serviceWorker.ready)
// Around the app, the class's ways in on show.
await cpage.click('#btn-learn')
await cpage.waitForSelector('#class-section [data-class-join]')
await cpage.keyboard.press('Escape')
await cpage.evaluate(() => window.openCodeBot._toggleFiles(true))
await cpage.waitForSelector('#files-panel [data-act="join-class"]')
await cpage.evaluate(() => window.openCodeBot._toggleFiles(false))
await cpage.waitForLoadState('networkidle')
check(seen.length > 5 && seen.every((r) => r.origin === APP), `with a class service, nothing leaves the app's site before a join (${seen.length} requests)`)
check(fake.state.requests.length === 0, 'and the class service has heard nothing')

// A student joins.
joined = true
await cpage.click('#btn-learn')
await cpage.click('#class-section [data-class-join]')
await cpage.fill('#class-code', CODE)
await cpage.click('#class-dialog button[type="submit"]')
await cpage.click('#class-dialog .class-name:has-text("Ana R.")')
await cpage.waitForFunction(() => window.openCodeBot.classroom.joined)
await cpage.waitForSelector('#class-section .class-assignment')
await cpage.waitForLoadState('networkidle')
const after = seen.filter((r) => r.joined)
const away = [...new Set(after.filter((r) => r.origin !== APP && r.origin !== CLASS).map((r) => r.origin))]
check(after.some((r) => r.origin === CLASS) && away.length === 0, `once joined, it reaches the class service, and only it${away.length ? ': ' + away.join(', ') : ''}`)

await browser.close()
app.close()
await fake.close()
server?.close()

if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('\nAll good.')
