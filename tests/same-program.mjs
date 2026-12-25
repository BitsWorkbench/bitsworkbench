/**
 * Python that becomes blocks does what it did. Each program in
 * same-program.txt, and each in the mission packs, is opened as blocks; the
 * blocks' own Python, once Blockly has settled, is compared with it by
 * Python's own parser (same-program.py), and the file is as it was typed.
 * The ones in the list are run too, before and after.
 * Run after `npm run build`. PROGRAMS: a JSON file of more, [{ text, board }].
 */
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import { chromium } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const reachable = () => fetch(BASE, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false)
let server = null
if (!(await reachable())) {
  server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable()); i++) await new Promise((r) => setTimeout(r, 250))
}

// A backslash and an n is a line break; two backslashes are one.
const spell = (line) => `${line.replace(/\\(.)/g, (all, c) => ({ n: '\n', '\\': '\\', "'": "'", '"': '"' })[c] ?? all)}\n`
const programs = fs.readFileSync(new URL('./same-program.txt', import.meta.url), 'utf8').split('\n').slice(1).filter(Boolean).map((line) => ({ text: spell(line), board: 'generic', run: true }))
const inPack = (value, board, key = '') => {
  if (typeof value === 'string') return ['code', 'python', 'solution', 'starter'].includes(key) && value.includes('\n') ? [{ text: value, board }] : []
  return value && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => inPack(v, board, k)) : []
}
for (const name of fs.readdirSync('public/learn/packs')) {
  const pack = name.endsWith('.json') && name !== 'index.json' && JSON.parse(fs.readFileSync(`public/learn/packs/${name}`, 'utf8'))
  if (pack) programs.push(...inPack(pack.missions, pack.board))
}
if (process.env.PROGRAMS) programs.push(...JSON.parse(fs.readFileSync(process.env.PROGRAMS, 'utf8')))

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const page = await browser.newPage()
let failed = 0
page.on('pageerror', (e) => {
  console.log(`  FAIL  page error: ${e.message}`)
  failed++
})
await page.addInitScript(() => {
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.device.v1', 'generic')
})
await page.goto(BASE, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot?.openFile)
await page.evaluate(() => window.openCodeBot.loadConverter())
const results = []
for (const [i, { text, board }] of programs.entries()) {
  results.push(await page.evaluate(async ({ text, board, path }) => { // a file each: one being left is saved
    const app = window.openCodeBot
    if (app.workspace.targetId !== board) app.workspace.setTarget(board)
    if (app.workspace.mode === 'text') { app.workspace.workspace.clear(); app.workspace.setMode('blocks') }
    await app.stores.browser.write(path, text)
    await app._openRef({ store: 'browser', path })
    await new Promise((resolve) => setTimeout(resolve, 40)) // Blockly's own looks at the blocks
    await app._save(false)
    return { view: app.view, python: `${app._blocksPython()}`, kept: (await app.stores.browser.read(path)) === text }
  }, { text, board, path: `p${i}.py` }))
}
await browser.close()
server?.kill()

const shown = results.map((r, i) => (r.view === 'blocks' ? i : -1)).filter((i) => i >= 0)
const differ = JSON.parse(execFileSync('python3', ['-W', 'ignore', new URL('./same-program.py', import.meta.url).pathname], { input: JSON.stringify(shown.map((i) => [programs[i].text, results[i].python, !!programs[i].run])), maxBuffer: 1e8 })).map((k) => shown[k])
for (const i of differ) console.log(`  FAIL  the blocks say something else: ${JSON.stringify(programs[i].text.slice(0, 300))}\n        ${JSON.stringify(results[i].python.slice(-300))}`)
const written = results.map((r, i) => (r.kept ? -1 : i)).filter((i) => i >= 0)
for (const i of written) console.log(`  FAIL  the file changed by being opened: ${JSON.stringify(programs[i].text.slice(0, 300))}`)
const stayed = results.length - shown.length
if (process.env.SHOW) results.forEach((r, i) => r.view !== 'blocks' && console.log(`  python  ${JSON.stringify(programs[i].text)}`))
if (stayed > 10) console.log(`  FAIL  ${stayed} did not become blocks`)
failed += differ.length + written.length + (stayed > 10 ? 1 : 0)
console.log(failed ? `\n${failed} failed of ${programs.length}` : `  ok    ${programs.length} programs do the same as blocks, ${stayed} of them kept as Python, and no file changed\n\nAll good.`)
process.exit(failed ? 1 : 0)
