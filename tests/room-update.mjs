/**
 * A deploy that changes a simulator room reaches a returning visitor (src/sim/asset-url.js).
 *
 * The rooms are fetched when chosen, and the service worker keeps them
 * (sim-rooms, CacheFirst). Before each room file was asked for with its
 * content's hash, a deploy that changed one (CodeX's garden, blurred) went
 * unseen: the old file was served from the cache however often the page
 * reloaded, until a hard reload skipped the service worker.
 *
 * As a visitor meets it: the old build, its CodeX room seen (and so kept);
 * then a deploy whose garden differs; then a normal reload, and Update on the
 * new version's notice. The new garden is fetched from the site, and the
 * unchanged rooms are not fetched again.
 *
 * Its own server, over dist/ (the old build: run `npm run build` first) and
 * a second build made here, the same but for the garden.
 */
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { build } from 'vite'
import { chromium } from 'playwright'

const DIST = path.resolve('dist')
const SKY = 'sim-assets/env/showroom/sky.jpg'
if (!fs.existsSync(path.join(DIST, SKY))) {
  console.error(`room-update: no ${SKY} in dist/: run npm run build first`)
  process.exit(1)
}

// The new build: the same public/ but for the garden (its bytes changed, as a re-blur would).
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'room-update-'))
const PUBLIC2 = path.join(tmp, 'public')
const DIST2 = path.join(tmp, 'dist')
fs.cpSync('public', PUBLIC2, { recursive: true })
const oldSky = fs.readFileSync(path.join(PUBLIC2, SKY))
const newSky = Buffer.concat([oldSky, Buffer.from('\nthe new garden\n')])
fs.writeFileSync(path.join(PUBLIC2, SKY), newSky)
console.log('Building the new version')
await build({ configFile: path.resolve('vite.config.js'), publicDir: PUBLIC2, logLevel: 'warn', build: { outDir: DIST2, emptyOutDir: true } })

const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.wasm': 'application/wasm', '.jpg': 'image/jpeg',
  '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.glb': 'model/gltf-binary', '.cur': 'image/x-icon',
}

let site = DIST
const fetched = []   // the room files the site served: [path with query, the build]
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  let file = path.join(site, decodeURIComponent(url.pathname))
  if (!file.startsWith(site)) return res.writeHead(403).end()
  if (url.pathname.endsWith('/')) file = path.join(file, 'index.html')
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return res.writeHead(404).end()
  if (url.pathname.includes('/sim-assets/env/')) fetched.push([url.pathname.slice(1) + url.search, site === DIST ? 'old' : 'new'])
  // As the site serves them (firebase.json): the pages no-cache, the rooms for an hour.
  const cache = url.pathname.includes('/sim-assets/') ? 'public, max-age=3600' : url.pathname.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': cache })
  res.end(fs.readFileSync(file))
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

// The garden the page's simulator drew, and what the service worker keeps of it.
const skyKept = () => page.evaluate(async (sky) => {
  const cache = await caches.open('sim-rooms')
  const keys = (await cache.keys()).map((r) => r.url).filter((u) => u.includes(sky))
  return Promise.all(keys.map(async (u) => [u.slice(u.indexOf(sky)), (await (await cache.match(u)).arrayBuffer()).byteLength]))
}, SKY)
const openCodeX = async () => {
  // as the board switch does (sim-ui), so the app's own start of the simulator cannot put CodeBot back
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 60000 })
  await page.evaluate(() => window.openCodeBot._pickTarget('codex'))
  await page.waitForFunction(() => window.openCodeBot.device.state === 'ready' && window.openCodeBot.device.targetId === 'codex', null, { timeout: 60000 })
    .catch(async (err) => {
      const d = await page.evaluate(() => ({ state: window.openCodeBot.device.state, target: window.openCodeBot.device.targetId }))
      throw new Error(`CodeX's simulator not ready: ${JSON.stringify(d)}; page errors: ${errors.join('; ') || 'none'}`, { cause: err })
    })
  // the garden comes after the board: wait until the service worker has it
  await page.waitForFunction(async (sky) => (await (await caches.open('sim-rooms')).keys()).some((r) => r.url.includes(sky)), SKY, { timeout: 30000 })
}

console.log('A visit to the old version, CodeX in its garden')
await page.goto(`${BASE}?board=codex`, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 })
await page.keyboard.press('Escape')   // the welcome
await openCodeX()
const before = await skyKept()
check(before.length === 1 && before[0][1] === oldSky.length && /\?v=[0-9a-f]{10}$/.test(before[0][0]), `the garden is kept, asked for by its hash (${JSON.stringify(before)})`)
const roomsBefore = fetched.length

console.log('A deploy that changes the garden; a normal reload, and Update')
site = DIST2
await page.reload({ waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.keyboard.press('Escape').catch(() => {})
const offered = await notice.waitFor({ timeout: 30000 }).then(() => true, () => false)
check(offered, 'the reload finds the new version, and its notice offers it')
if (offered) {
  const reloaded = page.waitForEvent('load', { timeout: 20000 }).then(() => true, () => false)
  await notice.getByRole('button', { name: 'Update' }).click().catch(() => {})
  check(await reloaded, 'Update reloads onto it')
  await page.waitForFunction(() => !!window.openCodeBot)
  await page.keyboard.press('Escape').catch(() => {})
}
await openCodeX()
const after = await skyKept()
const now = after.find(([u]) => u !== before[0]?.[0])
check(!!now && now[1] === newSky.length, `the new garden is fetched from the site and kept (${JSON.stringify(after)})`)
const again = fetched.slice(roomsBefore)
check(again.length === 1 && again[0][0].startsWith(SKY) && again[0][1] === 'new', `only the changed file is fetched again (${JSON.stringify(again)})`)
const drawn = await page.evaluate((sky) => performance.getEntriesByType('resource').filter((e) => e.name.includes(sky)).map((e) => e.name.slice(e.name.indexOf(sky))), SKY)
check(drawn.length > 0 && drawn.every((u) => u === now?.[0]), `the view asked for the new garden (${JSON.stringify(drawn)})`)
check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join('; ') : ''}`)

await browser.close()
server.close()
fs.rmSync(tmp, { recursive: true, force: true })
if (problems.length) {
  console.log(`\nFAILURES:\n${problems.map((p) => ' - ' + p).join('\n')}`)
  process.exit(1)
}
console.log('\nroom-update: all good')
