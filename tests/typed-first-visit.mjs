/**
 * The first visit after the update that keeps typed Python as it was typed.
 *
 * Until then only the blocks of a typed file were kept, and they could say
 * something else than the file. fixtures/saved-before-typed.json is what such a
 * version left in the browser. The file is the program: whenever the page is
 * reloaded or closed while it settles that, the file stays as it was, and an
 * edit made in blocks since is kept beside it. Run after `npm run build`.
 */
import fs from 'node:fs'
import { chromium } from 'playwright'
import { preview } from './fixtures/preview.mjs'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const LEFT = JSON.parse(fs.readFileSync(new URL('./fixtures/saved-before-typed.json', import.meta.url), 'utf8'))
const reachable = (url) => fetch(url, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false)
const server = (await reachable(BASE)) ? null : await preview({ port: Number(new URL(BASE).port) || 4173 })

const problems = []
const check = (ok, label, more = '') => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label), console.log(more)
}
const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const ready = (page) => page.waitForFunction(() => !!window.openCodeBot?.openFile)
const PATH = LEFT.openFile.path

/** A browser as the earlier version left it: `file` in it, and these saves. */
async function visitor(file, { project = LEFT.project, layouts = LEFT.layouts, saved = file } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`) && console.log(e.message))
  await page.goto(`${BASE}?device=loopback`)
  await ready(page)
  await page.evaluate(([path, text]) => window.openCodeBot.stores.browser.write(path, text), [PATH, file])
  // From a page that saves nothing as it is left.
  await page.goto(`${BASE}favicon.ico`).catch(() => {})
  await page.evaluate((kept) => {
    localStorage.clear()
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.device.v1', 'codex')
    for (const [key, value] of Object.entries(kept)) localStorage.setItem(`opencodebot.${key}.v1`, JSON.stringify(value))
  }, { project, layouts, openFile: { ...LEFT.openFile, saved } })
  return page
}
const look = (page) => page.evaluate(async (path) => {
  const { browser } = window.openCodeBot.stores
  const files = (await browser.list('')).map((f) => f.name).filter((name) => /recovered/.test(name))
  return { program: window.openCodeBot._currentPython(), file: await browser.read(path), beside: await Promise.all(files.map((name) => browser.read(name))) }
}, PATH)
/** Settled: what is on show and what is in the file stay the same for a while, longer than any save waits. */
async function settled(page) {
  await ready(page)
  await page.waitForFunction(async (path) => {
    const now = window.openCodeBot._currentPython() + '\0' + (await window.openCodeBot.stores.browser.read(path))
    if (now !== window.__was) (window.__was = now), (window.__since = performance.now())
    return performance.now() - window.__since > 1500
  }, PATH, { polling: 100, timeout: 20000 })
  return look(page)
}

const TYPED = LEFT.openFile.saved
console.log('\nLeft while it settles')
for (const after of [0, 20, 50, 100, 200, 300, 500, 900]) {
  const page = await visitor(TYPED)
  await page.goto(`${BASE}?device=loopback`, { waitUntil: 'commit' })
  await page.waitForFunction(() => window.openCodeBot?.workspace?.workspace?.typedProgram, null, { polling: 10 })
  await new Promise((r) => setTimeout(r, after))
  await page.reload()
  const { program, file } = await settled(page)
  check(file === TYPED && program === TYPED, `reloaded ${after} ms after its blocks appear: the file is as it was`, JSON.stringify({ program, file }))
  await page.context().close()
}
for (const after of [0, 100, 400]) {
  const page = await visitor(TYPED)
  await page.goto(`${BASE}?device=loopback`, { waitUntil: 'commit' })
  await page.waitForFunction(() => !!window.openCodeBot?.openFile, null, { polling: 5 })
  await new Promise((r) => setTimeout(r, after))
  for (let i = 0; i < 2; i++) await page.reload()
  const { program, file } = await settled(page)
  check(file === TYPED && program === TYPED, `reloaded twice, ${after} ms after the page is there: the file is as it was`, JSON.stringify({ program, file }))
  await page.context().close()
}

console.log("\nThe student's own work")
{
  // Blocks changed since the file was last saved.
  const project = JSON.parse(JSON.stringify(LEFT.project).replace('"NUM":5}', '"NUM":77}'))
  const page = await visitor(TYPED, { project })
  await page.goto(`${BASE}?device=loopback`)
  const { program, file, beside } = await settled(page)
  const everywhere = [program, file, ...beside]
  check(everywhere.some((text) => text.includes('x = 77')), 'blocks changed since the last save are kept', JSON.stringify(everywhere))
  check(everywhere.includes(TYPED), 'and so is the file as it was saved', JSON.stringify(everywhere))
  await page.context().close()
}
{
  // A program only ever built from blocks, whose last saves to its file failed.
  const blocks = (n) => ({ blocks: { languageVersion: 0, blocks: [{ type: 'ocb_on_start', x: 60, y: 60, inputs: { DO: { block: { type: 'ocb_wait', inputs: { SECS: { shadow: { type: 'math_number', fields: { NUM: n } } } } } } } }] } })
  const file = '# Made with BitsWorkbench 💚 Blocks in, Python out.\n# Device: CodeX handheld\n\nimport time\n\ntime.sleep(1)\n'
  const page = await visitor(file, { project: { ...LEFT.project, blocks: blocks(2) }, layouts: { [`browser::${PATH}`]: { python: file, blocks: blocks(1), at: 1 } } })
  await page.goto(`${BASE}?device=loopback`)
  const { program } = await settled(page)
  check(program.includes('time.sleep(2)'), 'a program built from blocks opens as the blocks were left', program)
  await page.context().close()
}

await browser.close()
server?.kill?.()
console.log(problems.length ? `\n${problems.length} problem(s)` : '\nall good')
process.exit(problems.length ? 1 : 0)
