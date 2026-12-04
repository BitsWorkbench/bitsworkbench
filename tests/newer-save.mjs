/**
 * A saved program this version cannot open: one a newer version saved (a
 * block or a slot this one does not have), or one no version opens (cut
 * off). It is never written over: it is kept as a copy, and nothing is
 * written from the page (the program, its file, a new file, the board) until
 * the student reloads, or, for a broken one, starts over. A version that
 * opens a copy never puts it over newer work: the saved program is used, and
 * the copy becomes a file of its own. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const KEY = 'opencodebot.project.v1'
const COPY = 'opencodebot.project.unopened.'
const OPEN_FILE = 'opencodebot.openFile.v1'

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}

let server = null
if (!(await reachable(BASE))) {
  server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable(BASE)); i++) await new Promise((r) => setTimeout(r, 250))
}

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
let context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
let page = await context.newPage()

/** A CodeBot project whose "on start" holds `n` "motors on" blocks, then these. */
const project = (n, ...extra) => {
  const blocks = [...Array(n)].map(() => ({ type: 'codebot_motors_enable', inputs: { ON: { shadow: { type: 'logic_boolean', fields: { BOOL: 'TRUE' } } } } })).concat(extra)
  let chain = null
  for (const b of blocks.reverse()) chain = { ...b, ...(chain ? { next: { block: chain } } : {}) }
  return JSON.stringify({
    version: 1,
    name: 'Rocket',
    device: 'codebot',
    blocks: { blocks: { languageVersion: 0, blocks: [{ type: 'ocb_on_start', x: 40, y: 40, inputs: { DO: { block: chain } } }] } },
  })
}
const future = { type: 'codebot_future_block' }
const newerBlock = project(2, future)
const newerSlot = project(1, { type: 'codebot_motors_enable', inputs: { LATER: { shadow: { type: 'math_number', fields: { NUM: 3 } } } } })
const cutOff = project(3).slice(0, 120)

/** How many "motors on" blocks a stored project or a program holds. */
const enables = (text) => (text?.match(/codebot_motors_enable|motors\.enable\(/g) || []).length

const ready = (p = page) => p.waitForFunction(() => !!window.openCodeBot?.workspace && !!window.openCodeBot.stores)

/** A fresh browser with these saved (and these files in it), then the page opened as a student opens it. */
async function open(saved, files = {}) {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await ready()
  await page.evaluate(async ([saved, files]) => {
    localStorage.clear()
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.device.v1', 'codebot')
    const store = window.openCodeBot.stores.browser
    for (const { name } of await store.list('')) await store.remove(name).catch(() => {})
    for (const [path, text] of Object.entries(files)) await store.write(path, text)
    for (const [k, v] of Object.entries(saved)) localStorage.setItem(k, v)
  }, [saved, files])
  await page.reload({ waitUntil: 'networkidle' })
  await ready()
  await page.waitForTimeout(800)
}

/** The student works on: a block added, the page saves as it does, and is left. */
async function work(p = page) {
  await p.evaluate(() => {
    const app = window.openCodeBot
    const b = app.workspace.workspace.newBlock('codebot_motors_enable')
    b.initSvg?.()
    b.render?.()
    app.workspace.save()
    app._fileChanged?.()
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await p.waitForTimeout(1500)
}

/** An action that may wait on the student (a dialog, on a version without the guard): 'hung' after a while. */
const settle = (promise, ms = 5000) => Promise.race([promise.catch(() => 'error'), new Promise((r) => setTimeout(() => r('hung'), ms))])
const stored = (key, p = page) => p.evaluate((k) => localStorage.getItem(k), key)
const copies = (p = page) => p.evaluate((prefix) => Object.keys(localStorage).filter((k) => k.startsWith(prefix)).sort().map((k) => localStorage.getItem(k)), COPY)
const card = () => page.evaluate(() => { const c = document.getElementById('save-unopened'); return c && !c.hidden ? c.textContent.replace(/\s+/g, ' ').trim() : '' })
const file = (path) => (path ? page.evaluate((p) => window.openCodeBot.stores.browser.read(p).catch(() => null), path).catch(() => null) : Promise.resolve(null))
const files = () => page.evaluate(async () => (await window.openCodeBot.stores.browser.list('')).map((e) => e.name))

console.log('Saved by a newer version')
for (const [what, saved] of [['a block this version does not have', newerBlock], ['a slot a block here does not have', newerSlot]]) {
  await open({ [KEY]: saved })
  await work()
  check((await stored(KEY)) === saved, `with ${what}: never written over`)
  check(JSON.stringify(await copies()) === JSON.stringify([saved]), '  and kept as a copy')
  const said = await card()
  check(/newest/.test(said) && /Saving, files and Run are off/.test(said) && /Offline/.test(said) && /Reload/.test(said), `  and a card that stays says saving is off, to reload, and what to do offline ("${said.slice(0, 60)}...")`)
  await page.reload({ waitUntil: 'networkidle' })
  await ready()
  await work()
  check((await stored(KEY)) === saved && (await copies()).length === 1, '  and again after a reload in the same version, with one copy')
}

console.log('Nothing is written from that page')
await open({ [KEY]: newerBlock, [OPEN_FILE]: JSON.stringify({ store: 'browser', folder: null, path: 'my_program.py', saved: 'A\n' }) }, { 'my_program.py': 'A\n', 'other.py': '# other work\n' })
await work()
check((await file('my_program.py')) === 'A\n', 'its open file, my_program.py, keeps the program')
check((await settle(page.evaluate(() => window.openCodeBot._openRef({ store: 'browser', path: 'other.py' }, { left: true })))) === false && JSON.parse(await stored(OPEN_FILE)).path === 'my_program.py', 'another file does not open, and the open file stays my_program.py')
await page.keyboard.press('Escape')
await settle(page.evaluate(() => window.openCodeBot._createEntry('browser', 'new_one.py', 'file')))
await page.keyboard.press('Escape')
check(!(await files()).includes('new_one.py') && (await file('other.py')) === '# other work\n', 'no new file is made, and other files stay as they are')
const writes = await settle(page.evaluate(async () => {
  const app = window.openCodeBot
  let asked = 0
  const real = app._storeFor
  app._storeFor = (...a) => { asked++; return real.apply(app, a) }
  // A class file open, as a class student has: nothing is sent.
  app.openFile = { store: 'class', folder: 'My class', path: 'mission.py', saved: 'B\n' }
  await app._save(false)
  await app._save(true)
  app._storeFor = real
  return asked
}))
await page.keyboard.press('Escape')
check(writes === 0, 'nor is a class file written or sent')
const ran = await settle(page.evaluate(async () => {
  const app = window.openCodeBot
  let sent = 0
  for (const k of ['run', 'runCode', 'runProgram', 'writeFile', 'sendRaw']) if (typeof app.device[k] === 'function') { const f = app.device[k]; app.device[k] = (...a) => { sent++; return f.apply(app.device, a) } }
  await app._run()
  return { sent, state: app.device.state, toast: [...document.querySelectorAll('#toast-stack .toast')].map((t) => t.textContent).join(' ') }
}), 15000)
check(ran?.sent === 0 && ran.state !== 'running' && /Saving is off/.test(ran.toast), `and Run puts nothing on the board (${JSON.stringify(ran?.sent === undefined ? ran : { sent: ran.sent, state: ran.state })})`)

console.log('Two saves no version here opens')
await open({ [KEY]: newerBlock })
await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, newerSlot])
await page.reload({ waitUntil: 'networkidle' })
await ready()
await page.waitForTimeout(800)
check(JSON.stringify(await copies()) === JSON.stringify([newerBlock, newerSlot]), 'each is kept as its own copy, the first not written over')

console.log('A save no version opens')
await open({ [KEY]: cutOff })
const broken = await card()
check(/could not be opened/.test(broken) && /Start over \(your copy is kept\)/.test(broken), `the card offers to start over, the copy kept ("${broken.slice(0, 50)}...")`)
await work()
check((await stored(KEY)) === cutOff, '  nothing is saved until then')
await page.click('#save-unopened button', { timeout: 3000 }).catch(() => {})
await work()
check((await stored(KEY)) !== cutOff && enables(await stored(KEY)) >= 1 && JSON.stringify(await copies()) === JSON.stringify([cutOff]), '  and after Start over the work is saved, the copy still kept')
check(!(await card()), '  and the card is gone')

console.log('A version that opens a copy')
await open({ [KEY]: project(5), [`${COPY}1000`]: project(2) })
check(enables(await stored(KEY)) === 5 && (await page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false).filter((b) => b.type === 'codebot_motors_enable').length)) === 5, 'newer work saved after the copy is the program shown, and kept')
const recovered = (await files()).find((n) => /recovered/.test(n))
check(!!recovered && enables(await file(recovered)) === 2 && (await copies()).length === 0, `the copy is a file of its own (${recovered}), never put over anything, and only then let go`)
await open({ [KEY]: newerBlock }) // the older visit kept it...
await page.evaluate(([k, v]) => { localStorage.setItem(k, v) }, [KEY, newerBlock.replace('codebot_future_block', 'codebot_motors_enable')])
await page.evaluate(([prefix, v]) => { for (const k of Object.keys(localStorage)) if (k.startsWith(prefix)) localStorage.setItem(k, v) }, [COPY, newerBlock.replace('codebot_future_block', 'codebot_motors_enable')])
await page.reload({ waitUntil: 'networkidle' })
await ready()
await page.waitForTimeout(1000)
check((await copies()).length === 0 && !(await files()).some((n) => /recovered/.test(n)), '...and the copy that is the saved program itself simply goes')
await open({ [`${COPY}1000`]: project(2) })
check(enables(await stored(KEY)) === 2 && (await copies()).length === 0, 'with nothing saved, the copy is brought back, saved, and let go')
await open({ [KEY]: project(1), [`${COPY}1000`]: newerBlock })
await work()
check(JSON.stringify(await copies()) === JSON.stringify([newerBlock]) && enables(await stored(KEY)) === 2, 'a copy this version cannot open either stays, and the saved program works as usual')

// The copy key the first version of this guard used: the same rule holds for it.
await open({ [KEY]: project(5), [`${COPY}v1`]: project(2) })
check(enables(await stored(KEY)) === 5 && (await files()).some((n) => /recovered/.test(n)) && (await copies()).length === 0, 'a copy under the first key (unopened.v1) never goes over newer work either')

// With a file open, a copy is never brought back in place: its Python would go over the file's.
const work3 = 'print("student work")\n'
await open({ [`${COPY}1000`]: project(3), [OPEN_FILE]: JSON.stringify({ store: 'browser', folder: null, path: 'my_program.py', saved: work3 }) }, { 'my_program.py': work3 })
await page.evaluate(() => {
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
})
await page.waitForTimeout(1500)
const kept3 = (await files()).find((n) => /recovered/.test(n))
const mine = await file('my_program.py')
check(/student work/.test(mine) && enables(mine) === 0 && !!kept3 && enables(await file(kept3)) === 3 && (await copies()).length === 0, `with nothing saved and my_program.py open, the copy is a file of its own (${kept3}), the open file untouched`)

// A copy of a newer format waits for a version that knows it: never made a file here, never let go.
const format2 = JSON.stringify({ ...JSON.parse(project(1)), formatVersion: 99 }).replace('"type":"codebot_motors_enable"', '"type":"codebot_motors_enable","fields":{"SPEED":"FAST"}')
await open({ [`${COPY}1000`]: format2, [OPEN_FILE]: JSON.stringify({ store: 'browser', folder: null, path: 'my_program.py', saved: work3 }) }, { 'my_program.py': work3 })
check(JSON.stringify(await copies()) === JSON.stringify([format2]) && !(await files()).some((n) => /recovered/.test(n)), 'a copy of a newer format stays a copy, never a file that drops what it holds')

// A file of comments only is the student's: the starter never goes over it.
const notes = '# my notes\n# for the robot\n'
await open({ [OPEN_FILE]: JSON.stringify({ store: 'browser', folder: null, path: 'my_program.py', saved: notes }) }, { 'my_program.py': notes })
await work()
check(/my notes/.test(await file('my_program.py')), `a file of comments only keeps them, the starter not put over it (${JSON.stringify((await file('my_program.py'))?.slice(-40))})`)

// The open file in a folder this visit cannot read yet: not kept open under the starter.
await open({ [OPEN_FILE]: JSON.stringify({ store: 'folder', folder: 'Robots', path: 'rover.py', saved: '# rover work\nprint(1)\n' }) })
const now = await page.evaluate(() => window.openCodeBot.openFile)
check(now?.store === 'browser' && now.path !== 'rover.py', `a folder's file that cannot be read now is not left open under the starter: ${JSON.stringify(now?.path)} in this browser is`)

console.log('The format version')
await open({ [KEY]: project(1) })
await work()
check(JSON.parse(await stored(KEY)).formatVersion >= 1, 'every save carries the format version')
const newerField = JSON.stringify({ ...JSON.parse(project(1)), formatVersion: 99 }).replace('"type":"codebot_motors_enable"', '"type":"codebot_motors_enable","fields":{"SPEED":"FAST"}')
await open({ [KEY]: newerField })
await work()
check((await stored(KEY)) === newerField && /newest/.test(await card()), 'a save of a newer format (a field this version lacks) is not opened, and never written over')

console.log('Start over only once the damaged save is safe')
const damaged = (i) => project(1).slice(0, 100) + i
const eight = Object.fromEntries([...Array(8)].map((_, i) => [`${COPY}${1000 + i}`, damaged(i)]))
await open({ ...eight, [KEY]: damaged(99) })
await page.waitForTimeout(800)
const asFile = (await files()).find((n) => /damaged/.test(n))
check(!!asFile && (await file(asFile)) === damaged(99) && /Files/.test(await card()) && /Start over/.test(await card()), `with no room for a ninth copy, its text is kept as a file (${asFile}) before Start over is offered`)
await page.click('#save-unopened button', { timeout: 3000 }).catch(() => {})
await work()
check((await file(asFile)) === damaged(99), '  and Start over leaves that file')

// Storage too full for any copy: the same, as a file.
for (const [what, script, wantFile] of [
  ['storage full for a copy', `(() => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (String(k).startsWith('${COPY}')) throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v) } })()`, true],
  ['no room for a copy or a file', `(() => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (String(k).startsWith('${COPY}')) throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v) }; const put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (v, k) { if (/damaged|dañado/.test(JSON.stringify(v))) throw new DOMException('full', 'QuotaExceededError'); return put.call(this, v, k) } })()`, false],
]) {
  await context.close()
  context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true })
  await context.addInitScript(script)
  page = await context.newPage()
  await open({ [KEY]: damaged(7) })
  await page.waitForTimeout(800)
  check((await copies()).length === 0, `${what}: no copy could be kept`)
  if (wantFile) {
    const f = (await files()).find((n) => /damaged/.test(n))
    check(!!f && (await file(f)) === damaged(7) && /Start over/.test(await card()), `  its text is kept as a file (${f}), then Start over is offered`)
  } else {
    const said = await card()
    check(/Download it/.test(said) && !/Start over \(/.test(said), `  Start over is not offered; Download it is ("${said.slice(0, 40)}...")`)
    await work()
    check((await stored(KEY)) === damaged(7), '  and nothing is saved over it')
    const button = (n) => page.click(`#save-unopened button:nth-of-type(${n})`, { timeout: 3000 }).catch(() => {})
    let got = page.waitForEvent('download', { timeout: 5000 }).then((d) => d.suggestedFilename(), () => null)
    await button(1)
    const name = await got
    const asked = await card()
    check(!!name && /Did .* save/.test(asked) && !/Start over/.test(asked), `  after Download (${name}) it asks whether the file saved, Start over not yet ("${asked.slice(0, 60)}...")`)
    // The save dialog cancelled, or downloads not allowed: No.
    await button(2)
    const shown = await page.evaluate(() => { const box = document.querySelector('#save-unopened textarea'); return box && !box.hidden ? box.value : null })
    check(shown === damaged(7) && !/Start over/.test(await card()), '  on No, Start over stays off and the text is shown to copy')
    got = page.waitForEvent('download', { timeout: 5000 }).then(() => true, () => false)
    await button(1)
    await got
    await button(1) // Yes, I have it
    check(/Start over/.test(await card()), '  on Yes, Start over is offered')
    await button(1)
    await work()
    check((await stored(KEY)) !== damaged(7) && enables(await stored(KEY)) >= 1, '  and after it the work saves as usual')
  }
}
await context.close()
context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
page = await context.newPage()

console.log('Two tabs')
await open({ [KEY]: project(5) })
const second = await context.newPage()
await page.evaluate(([k, v]) => localStorage.setItem(k, v), [`${COPY}2000`, project(2)])
await second.goto(BASE, { waitUntil: 'networkidle' })
await ready(second)
await second.waitForTimeout(1000)
check(enables(await stored(KEY, second)) === 5 && (await copies(second)).length === 1, 'a second tab, only showing, neither puts a copy over the program nor lets it go')
await second.close()

await browser.close()
server?.kill()
if (problems.length) {
  console.log(`\n${problems.length} problem(s)`)
  process.exit(1)
}
console.log('\nAll good.')
