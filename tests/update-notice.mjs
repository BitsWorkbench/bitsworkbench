/**
 * A newer version, live while the app is open (src/ui/new-build.js): the page
 * asks for the service worker now and then, a small notice says the new
 * version is ready, and Update reloads onto it when the student chooses, their
 * work kept. Later puts the notice away. With a board connected, Update first
 * says what a reload costs. Offline, nothing shows and nothing fails.
 *
 * Its own server over dist/, where each "deploy" changes sw.js, as every build
 * does. Run with `npm run build` first.
 */
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { chromium } from 'playwright'

const DIST = path.resolve('dist')
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.glb': 'model/gltf-binary', '.cur': 'image/x-icon',
}

let deploy = 1
let rebuilt = 0    // a deploy whose app page differs too (its entry script), as a real build's does
let down = false   // offline: the site does not answer (the service worker's own requests too)
const server = http.createServer((req, res) => {
  if (down) return req.socket.destroy()
  const url = new URL(req.url, 'http://x')
  let file = path.join(DIST, decodeURIComponent(url.pathname))
  if (!file.startsWith(DIST)) return res.writeHead(403).end()
  if (url.pathname.endsWith('/')) file = path.join(file, 'index.html')
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return res.writeHead(404).end()
  let body = fs.readFileSync(file)
  if (url.pathname === '/sw.js') body = Buffer.concat([body, Buffer.from(`\n// deploy ${deploy}\n`)])
  if (rebuilt && url.pathname === '/sw.js') body = Buffer.from(body.toString().replace(/(\{url:"index\.html",revision:")[^"]*"/, `$1rebuilt-${rebuilt}"`))
  if (rebuilt && path.basename(file) === 'index.html' && file === path.join(DIST, 'index.html')) {
    body = Buffer.from(body.toString().replace(/(<script type="module"[^>]*src="[^"]+\.js)"/, `$1?rebuilt=${rebuilt}"`))
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' })
  res.end(body)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const BASE = `http://127.0.0.1:${server.address().port}/`

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
const page = await context.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))

const notice = page.locator('#toast-stack .toast[data-kind="update"]')
const controlled = () => page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 })
// The student comes back to the tab, which is when the app asks.
const lookAgain = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
const newDeploy = async () => {
  deploy++
  await lookAgain()
}
const blocks = () => page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false).length)
// The app saves the work a moment after a change, the project and then its file:
// until both hold what is on the canvas (that moment runs long on a busy runner).
const saved = () => page.waitForFunction(() => {
  const app = window.openCodeBot
  const kind = 'ocb_seconds_since_start'
  const onCanvas = app.workspace.workspace.getAllBlocks(false).filter((b) => b.type === kind).length
  const inProject = (localStorage.getItem('opencodebot.project.v1') || '').split(`"${kind}"`).length - 1
  return inProject === onCanvas && (!app.openFile || app.openFile.saved === app._currentPython())
}, null, { timeout: 15000 })
const open = async (query) => {
  await page.goto(`${BASE}${query}`, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  await page.keyboard.press('Escape')   // the welcome
}

console.log('First visit')
await open('?board=codebot')
await page.evaluate(() => localStorage.clear())
await controlled()
await page.waitForTimeout(500)
check(await notice.count() === 0, 'the service worker taking a first visit is not a new version')

console.log('A new version, while the app is open')
await open('?board=codebot')
await page.evaluate(() => window.openCodeBot.workspace.workspace.newBlock('ocb_seconds_since_start').initSvg())
const before = await blocks()
await saved()
await newDeploy()
const shown = await notice.waitFor({ timeout: 20000 }).then(() => true, () => false)
check(shown, 'coming back to the tab finds the new version, and a notice says so')
if (shown) {
  check(/new version/i.test(await notice.textContent()), `the notice says what it is ("${(await notice.textContent()).trim().replace(/\s+/g, ' ')}")`)
  check(await page.evaluate(() => !document.getElementById('modal').open), 'it is a notice, not a dialog')
  check(await page.evaluate(() => !document.activeElement?.closest('.toast')), 'it does not take the keyboard')
  await page.waitForTimeout(10000)
  check(await notice.count() === 1, 'it stays until the student chooses')
  await notice.getByRole('button', { name: 'Later' }).click()
  check(await notice.count() === 0, 'Later puts it away')
}

console.log('Another, and Update')
await page.evaluate(() => { window.__sameLoad = true })
await newDeploy()
check(await notice.waitFor({ timeout: 20000 }).then(() => true, () => false), 'a later version is offered again')
const reloaded = page.waitForEvent('load', { timeout: 15000 }).then(() => true, () => false)
await notice.getByRole('button', { name: 'Update' }).click().catch(() => {})
check(await reloaded, 'Update reloads the page')
await page.waitForFunction(() => !!window.openCodeBot)
check(await page.evaluate(() => !window.__sameLoad), 'onto a new page')
check(await blocks() === before, `the work is still there (${await blocks()} blocks of ${before})`)
await page.waitForTimeout(500)
check(await notice.count() === 0, 'the updated page shows no notice')

console.log('With a board connected')
await open('?device=loopback&board=codebot')
await page.click('#btn-conn')
await page.click('#btn-connect')
await page.waitForFunction(() => window.openCodeBot.device.isConnected)
await page.keyboard.press('Escape')
await newDeploy()
await notice.waitFor({ timeout: 20000 })
await page.evaluate(() => { window.__sameLoad = true })
// From the keyboard, as on a Chromebook.
await notice.getByRole('button', { name: 'Update' }).focus()
await page.keyboard.press('Enter')
await page.waitForTimeout(800)
check(await page.evaluate(() => window.__sameLoad === true), 'Update does not reload at once')
const warning = (await notice.textContent()).replace(/\s+/g, ' ')
check(/CodeBot/.test(warning) && /disconnect/i.test(warning), `it says the board will disconnect ("${warning.trim()}")`)
check(await page.evaluate(() => document.activeElement?.textContent === 'Update anyway'), 'the keyboard moves to Update anyway')

// A program started while the warning is up is one more cost: it is said before anything reloads.
await page.click('#btn-run')
await page.waitForFunction(() => window.openCodeBot.device.state === 'running')
await notice.getByRole('button', { name: 'Update anyway' }).click()
await page.waitForTimeout(800)
const again = (await notice.textContent()).replace(/\s+/g, ' ')
check(await page.evaluate(() => window.__sameLoad === true) && /program will stop/i.test(again), `a cost that came since is said first ("${again.trim()}")`)
const anyway = page.waitForEvent('load', { timeout: 15000 }).then(() => true, () => false)
await notice.getByRole('button', { name: 'Update anyway' }).click().catch(() => {})
check(await anyway, 'Update anyway reloads')

console.log('After a hard reload')
// Without the simulator. A page from the server boots it afresh, its 3D room
// drawn in software on a runner, and for those seconds the page can hear
// nothing: the new worker's takeover reached it ten to twenty seconds late
// (far later on a busy runner), where on a page without it it takes one.
await open('?device=loopback&board=codebot')
const cdp = await context.newCDPSession(page)
await cdp.send('Network.enable')
await cdp.send('Network.setBypassServiceWorker', { bypass: true })
await page.reload({ waitUntil: 'networkidle' })
await cdp.send('Network.setBypassServiceWorker', { bypass: false })
await page.waitForFunction(() => !!window.openCodeBot)
await page.keyboard.press('Escape')
check(await page.evaluate(() => !navigator.serviceWorker.controller), 'a page from the server, not the service worker')
await newDeploy()
check(await notice.waitFor({ timeout: 20000 }).then(() => true, () => false), 'a version deployed later is still offered')

console.log('A plain reload after a deploy')
// The old build serves the reload while the new one installs; the student
// has not touched the page yet, so it goes onto the new build by itself.
await open('?board=codebot')
await controlled()
await page.evaluate(() => window.openCodeBot.workspace.workspace.newBlock('ocb_seconds_since_start').initSvg())
const kept = await blocks()
await saved()
rebuilt++
deploy++
let loads = 0
const countLoad = () => loads++
page.on('load', countLoad)
await page.goto(`${BASE}?board=codebot`)
// The browser looks for the new worker on the navigation; so does the app
// whenever the tab is looked at again, which is not a touch.
for (let i = 0; i < 60 && loads < 2; i++) {
  if (i % 6 === 2) await lookAgain().catch(() => {})
  await page.waitForTimeout(500)
}
await page.waitForTimeout(4000)   // and only once
page.off('load', countLoad)
check(loads === 2, `the page reloads onto the new build by itself, once (${loads} loads)`)
await page.waitForFunction(() => !!window.openCodeBot)
await page.waitForTimeout(800)
check(await notice.count() === 0, 'and asks nothing')
check(await blocks() === kept, `the work is still there (${await blocks()} blocks of ${kept})`)

console.log('A new build while the page is in use')
await open('?board=codebot')   // a key pressed: the student is using it
await controlled()
await page.evaluate(() => { window.__sameLoad = true })
rebuilt++
await newDeploy()
check(await notice.waitFor({ timeout: 20000 }).then(() => true, () => false), 'it is offered the update')
check(await page.evaluate(() => window.__sameLoad === true), 'and not reloaded under the student')
await notice.getByRole('button', { name: 'Later' }).click().catch(() => {})

console.log('Offline')
await open('?board=codebot')
await context.setOffline(true)
down = true
deploy++
await lookAgain()
await page.evaluate(() => window.dispatchEvent(new Event('online')))
await page.waitForTimeout(2000)
check(await notice.count() === 0, 'offline, no notice')
await context.setOffline(false)
down = false

check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join('; ')}` : ''}`)

await browser.close()
server.close()

if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('\nAll good.')
