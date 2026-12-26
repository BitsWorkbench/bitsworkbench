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
  await page.waitForFunction(() => !window.openCodeBot.workspace.holdsSave, null, { timeout: 30000 })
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

console.log('\nThe way to blocks slow, or not there')
const edited = JSON.parse(JSON.stringify(LEFT.project).replace('"NUM":5}', '"NUM":77}'))
for (const [what, project] of [['the blocks as they were', LEFT.project], ['blocks changed since', edited]]) {
  {
    const page = await visitor(TYPED, { project })
    const refuse = (route) => route.abort()
    await page.route(/to-blocks/, refuse)
    await page.goto(`${BASE}?device=loopback`)
    await settled(page)
    // The student goes on in blocks, and that is saved.
    await page.evaluate(async () => { const { openCodeBot: app } = window; app.workspace.workspace.getBlocksByType('ocb_wait')[0].dispose(true); await new Promise((r) => setTimeout(r, 100)); await app._save(true) })
    const first = await settled(page)
    check([first.file, ...first.beside].includes(TYPED), `it does not load, ${what}: what was typed is still a file`, JSON.stringify(first))
    await page.unroute(/to-blocks/, refuse)
    await page.goto(`${BASE}?device=loopback`)
    const then = await settled(page)
    check([then.file, ...then.beside].includes(TYPED) && (project !== edited || [then.program, then.file, ...then.beside].some((text) => text.includes('x = 77'))), `and at the next visit, ${what}: nothing is lost`, JSON.stringify(then))
    await page.context().close()
  }
  {
    const page = await visitor(TYPED, { project })
    await page.route(/to-blocks/, async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue().catch(() => {}) })
    await page.goto(`${BASE}?device=loopback`, { waitUntil: 'commit' })
    await ready(page)
    await page.waitForTimeout(100)
    const off = await page.evaluate(() => document.getElementById('btn-view').disabled)
    await page.evaluate(() => document.getElementById('btn-view').click())
    const { program, file, beside } = await settled(page)
    check(off && file === TYPED && program === TYPED && (project !== edited || beside.some((text) => text.includes('x = 77'))), `it is slow, and Python is asked for meanwhile, ${what}: the file is the program`, JSON.stringify({ off, program, file, beside }))
    await page.context().close()
  }
}
{
  // Made from blocks, one of them loose on the canvas, and changed since its file was written.
  const wait = (n, x) => ({ type: 'ocb_wait', x, y: 300, inputs: { SECS: { shadow: { type: 'math_number', fields: { NUM: n } } } } })
  const blocks = (n) => ({ blocks: { languageVersion: 0, blocks: [{ type: 'ocb_on_start', x: 60, y: 60, inputs: { DO: { block: { type: 'ocb_wait', inputs: { SECS: { shadow: { type: 'math_number', fields: { NUM: n } } } } } } } }, wait(9, 400)] } })
  const page = await visitor('')
  await page.goto(`${BASE}?device=loopback`)
  await ready(page)
  const file = await page.evaluate((state) => { const { Blockly, generatePython } = window.openCodeBotInternals; const ws = new Blockly.Workspace(); Blockly.serialization.workspaces.load(state, ws); return generatePython(ws, 'codex') }, blocks(33))
  await page.context().close()
  const again = await visitor(file, { project: { ...LEFT.project, blocks: blocks(55) }, layouts: { [`browser::${PATH}`]: { python: file, blocks: blocks(33), at: 1 } } })
  await again.goto(`${BASE}?device=loopback`)
  const { program, beside } = await settled(again)
  check(file.includes('33') && program.includes('55') && !beside.length, 'a program made from blocks, with one loose on the canvas, opens as the blocks were left', JSON.stringify({ file, program, beside }))
  await again.context().close()
  // The page closed half a second after the change: the layout has it, the file does not yet.
  const newer = file.replace('33', '55')
  const half = await visitor(file, { project: { ...LEFT.project, blocks: blocks(55) }, layouts: { [`browser::${PATH}`]: { python: newer, blocks: blocks(55), at: 1 } } })
  await half.goto(`${BASE}?device=loopback`)
  const got = await settled(half)
  check(got.program === newer && !got.beside.length, 'and with its last change in the layout and not in the file', JSON.stringify(got))
  await half.context().close()
  // The same file with something typed in it is typed Python: it is the program, and the blocks are kept beside it.
  const typed = file.replace('33', '33.0')
  const hand = await visitor(typed, { project: { ...LEFT.project, blocks: blocks(55) }, layouts: { [`browser::${PATH}`]: { python: newer, blocks: blocks(55), at: 1 } } })
  await hand.goto(`${BASE}?device=loopback`)
  const then = await settled(hand)
  check(then.file === typed && then.beside.some((text) => text.includes('55')), 'but a file with a value typed by hand is the program', JSON.stringify(then))
  await hand.context().close()
}

// fixtures/left-by-earlier.json: what that version left itself, with work changed in blocks (55) since
// the file was last written (33): the page left half a second after the change (`Left`), or the
// browser refusing to write the file (`Refused`); a program made from blocks, and a typed one.
console.log('\nWork newer than its file, as the earlier version left it')
const EARLIER = JSON.parse(fs.readFileSync(new URL('./fixtures/left-by-earlier.json', import.meta.url), 'utf8'))
/** What stops a page writing: its files, or everything it keeps. */
const REFUSE = {
  files: () => {
    const { put } = IDBObjectStore.prototype
    IDBObjectStore.prototype.put = function (...a) { const r = put.apply(this, a); this.transaction.abort(); return r }
  },
  silently: () => { IDBObjectStore.prototype.put = function () { return this.count() } },
  never: () => { const { put } = IDBObjectStore.prototype; IDBObjectStore.prototype.put = function (...a) { return a[0]?.path?.includes('recovered') ? {} : put.apply(this, a) } },
  storage: () => { Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError') } },
}
async function leftBy({ kept, files }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })
  const first = await context.newPage()
  await first.goto(`${BASE}?device=loopback`)
  await ready(first)
  await first.evaluate(async (files) => { for (const [path, text] of Object.entries(files)) await window.openCodeBot.stores.browser.write(path, text) }, files)
  await first.goto(`${BASE}favicon.ico`).catch(() => {})
  await first.evaluate((kept) => { localStorage.clear(); localStorage.setItem('opencodebot.welcome.v1', 'off'); for (const [key, value] of Object.entries(kept)) localStorage.setItem(key, value) }, kept)
  await first.close()
  return context
}
async function visit(context, refuse = [], stay = 2500) {
  const page = await context.newPage()
  for (const what of refuse) await page.addInitScript(REFUSE[what])
  await page.goto(`${BASE}?device=loopback`, { waitUntil: 'commit' })
  await ready(page)
  await page.waitForTimeout(stay)
  const got = await page.evaluate(async () => {
    const { browser } = window.openCodeBot.stores
    const files = await Promise.all((await browser.list('')).filter((f) => f.name.endsWith('.py')).map(async (f) => browser.read(f.path)))
    return { program: window.openCodeBot._currentPython(), project: localStorage.getItem('opencodebot.project.v1') ?? '', files }
  })
  await page.close()
  return got
}
for (const name of ['blocksLeft', 'blocksRefused']) {
  const context = await leftBy(EARLIER[name])
  const { program, files } = await visit(context)
  check(program.includes('55') && files.length === 1, `${name}: a program made from blocks opens as the blocks were left`, JSON.stringify({ program, files }))
  await context.close()
}
await Promise.all(Object.entries(EARLIER).map(async ([name, state]) => {
  {
    const context = await leftBy(state)
    const { program, files } = await visit(context)
    check(files.some((text) => text.includes('55')) && (program.includes('55') || files.includes(program)), `${name}: the newer work is a file, and so is what is on show`, JSON.stringify({ program, files }))
    await context.close()
  }
  for (const refuse of [['files'], ['silently'], ['files', 'storage']]) {
    const context = await leftBy(state)
    const during = await visit(context, refuse)
    check(during.program.includes('55') && during.project.includes('55'), `${name}, ${refuse.join(' and ')} refused: the newer work is on show and still saved, as the earlier version has it`, JSON.stringify(during))
    const after = await visit(context)
    check([after.program, ...after.files].some((text) => text.includes('55')), `${name}, ${refuse.join(' and ')} refused: there at the next visit too`, JSON.stringify(after))
    await context.close()
  }
  for (const stay of [0, 80, 250]) {
    const context = await leftBy(state)
    await visit(context, [], stay)
    const { program, files } = await visit(context)
    check([program, ...files].some((text) => text.includes('55')), `${name}, left ${stay} ms after the page is there: the newer work is kept`, JSON.stringify({ program, files }))
    await context.close()
  }
}))
for (const name of Object.keys(EARLIER).filter((name) => !name.startsWith('blocks'))) {
  // The converter slow to come, so that the page is asked for things while it settles.
  const context = await leftBy(EARLIER[name])
  const page = await context.newPage()
  await page.route(/to-blocks/, async (route) => { await new Promise((r) => setTimeout(r, 1200)); await route.continue() })
  await page.goto(`${BASE}?device=loopback`, { waitUntil: 'commit' })
  await ready(page)
  const { order, files, held } = await page.evaluate(async () => {
    const app = window.openCodeBot
    const { browser } = app.stores
    const order = []
    const held = app.workspace.holdsSave
    const saving = app._save(false).then(() => order.push('save'))
    const files = await app._inTurn(async () => {
      order.push('read')
      return Promise.all((await browser.list('')).filter((f) => f.name.endsWith('.py')).map((f) => browser.read(f.path)))
    })
    await saving
    return { order: order.join(), files, held }
  })
  check(held && order === 'save,read' && files.some((text) => text.includes('55')), `${name}: a save and then a read, asked for while it settles, come after it in that order: the newer work is a file by then`, JSON.stringify({ held, order, files }))
  await context.close()
}
{
  const context = await leftBy(EARLIER.blocksLeft)
  const { program, project } = await visit(context, ['never'], 8000)
  check(program.includes('55') && project.includes('55'), 'a browser that never answers a write: as the earlier version has it', JSON.stringify({ program, project }))
  await context.close()
}

await browser.close()
server?.kill?.()
console.log(problems.length ? `\n${problems.length} problem(s)` : '\nall good')
process.exit(problems.length ? 1 : 0)
