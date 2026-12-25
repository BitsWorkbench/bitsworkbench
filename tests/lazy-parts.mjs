/**
 * The first visit is light: the Python editor (CodeMirror), the mission
 * text's Markdown and the way from Python to blocks come in only when first
 * needed (src/editor/lazy-editor.js, src/learn/tutorial.js,
 * src/convert/load.js). Here: none loads with the page, which stays in its
 * download budget; and nothing a student types or has saved is lost while a
 * part loads late, or if it cannot load at all. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { gzipSync } from 'node:zlib'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { asBlocks } from './fixtures/as-blocks.mjs'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const URL_ = `${BASE}?device=loopback&board=codebot`
const DIST = new URL('../dist/', import.meta.url).pathname
const FIRST_KB = 1024 // the first visit's budget, gzip (tests/perf.mjs, where it says why)
const EDITOR = /\/assets\/python-editor-[^/]*\.js$/
const MARKDOWN = /\/assets\/markdown-[^/]*\.js$/
const CONVERTER = /\/assets\/to-blocks-[^/?]*\.js(\?.*)?$/ // Python to blocks (src/convert/load.js)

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

/**
 * A fresh page (no service worker, so every request is the network's and
 * routes see it), welcomed, on CodeBot, with `project` saved if given.
 * `editor`: 'slow' holds the editor's part back until `release()`, 'gone'
 * fails it on the network, 'deployed' answers 404. `convert` does the same
 * to the converter's part (Python to blocks); `online()` lets it through again.
 */
async function open({ project = null, editor = 'normal', convert = 'normal' } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })
  await context.addInitScript(asBlocks)
  await context.addInitScript((p) => {
    if (sessionStorage.getItem('lazy-parts.set')) return
    sessionStorage.setItem('lazy-parts.set', '1')
    localStorage.clear()
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.device.v1', 'codebot')
    if (p) localStorage.setItem('opencodebot.project.v1', JSON.stringify(p))
  }, project)
  let release = () => {}
  const held = new Promise((r) => { release = r })
  if (editor === 'slow') await context.route(EDITOR, async (route) => { await held; await route.continue() })
  if (editor === 'gone') await context.route(EDITOR, (route) => route.abort())
  // Gone after a deploy: a 404, a moment late (time to type into the box first).
  if (editor === 'deployed') await context.route(EDITOR, async (route) => { await new Promise((r) => setTimeout(r, 800)); await route.fulfill({ status: 404, body: '' }) })
  let convertHeld = () => {}
  const convertGate = new Promise((r) => { convertHeld = r })
  const cut = (route) => route.abort()
  if (convert === 'slow') await context.route(CONVERTER, async (route) => { await convertGate; await route.continue() })
  if (convert === 'gone') await context.route(CONVERTER, cut)
  if (convert === 'deployed') await context.route(CONVERTER, async (route) => { await new Promise((r) => setTimeout(r, 800)); await route.fulfill({ status: 404, body: '' }) })
  const online = () => context.unroute(CONVERTER, cut)
  // 'delay': the converter's part takes `delay.ms` to come (0 at first).
  const delay = { ms: 0 }
  if (convert === 'delay') await context.route(CONVERTER, async (route) => { await new Promise((r) => setTimeout(r, delay.ms)); await route.continue() })
  // 'hang': once `delay.hang` is set, a request for the part is never answered.
  if (convert === 'hang') await context.route(CONVERTER, async (route) => { if (delay.hang) await new Promise(() => {}); await route.continue() })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const urls = []
  page.on('request', (r) => urls.push(r.url()))
  // A held part keeps the network busy: then only to the page's load.
  await page.goto(URL_, { waitUntil: editor === 'slow' ? 'load' : 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  return { context, page, urls, errors, release, releaseConvert: convertHeld, online, delay }
}

// 0. A snippet put in the text box goes where the editor would put it.
{
  const { snippetInLines } = await import('../src/editor/lazy-editor.js')
  const put = (text, at, snippet) => {
    const r = snippetInLines(text, at, at, snippet)
    return { text: r.lines.join('\n'), line: r.line, col: r.col }
  }
  const fwd = { line: true, code: 'forward()' }
  let r = put('while True:\n', 'while True:\n'.length, fwd)
  check(r.text === 'while True:\n    forward()', `on the blank line after a colon, into the body (${JSON.stringify(r.text)})`)
  r = put('x = 1  # todo:\n', 15, fwd)
  check(r.text === 'x = 1  # todo:\nforward()', 'a colon in a comment does not open a block')
  r = put('if a:\n    b()\nc()', 'if a:\n    b()'.length, fwd)
  check(r.text === 'if a:\n    b()\n    forward()\nc()', 'after a line in a body, as deep as it')
  r = put('x = ', 4, { line: false, code: 'ls.read(0)' })
  check(r.text === 'x = ls.read(0)' && r.line === 0 && r.col === 14, 'a value goes inside the line, the cursor after it')
  const withImport = { line: true, code: 'radio.on()', imports: ['import radio', 'import time'] }
  r = put('# hello\nfrom botcore import *\n\nleds.user(1)', 0, { ...withImport, code: 'x()' })
  check(r.text.split('\n')[0] === '# hello' && r.text.includes('import radio\nfrom botcore import *\nimport time'), `radio's import before the others, the rest after them, the comment kept first (${JSON.stringify(r.text)})`)
  check(r.text.split('\n')[r.line] === 'x()' && r.col === 3, 'with the cursor above the imports, it ends after the snippet')
  r = put('from botcore import *\nleds.user(1)', 'from botcore import *\nleds.user(1)'.length, withImport)
  check(r.text.split('\n')[r.line] === 'radio.on()', 'with the cursor below the imports, it ends after the snippet')
}

const ed = (page, expr) => page.evaluate(`(() => { const e = window.openCodeBot.pythonEditor; return ${expr} })()`)
const pythonText = (page) => page.evaluate(() => window.openCodeBot.workspace.pythonText)
const editorIn = (page) => page.waitForSelector('#python-editor .cm-editor', { timeout: 15000 })

// 0b. A part that has not answered by its timeout fails, but its request is kept: the next call
// waits on the same one, so a slow connection gets the part in the end (ui/late-part.js).
{
  const { latePart } = await import('../src/ui/late-part.js')
  let asked = 0
  let arrive = () => {}
  const slow = () => {
    asked++
    return new Promise((r) => { arrive = r })
  }
  const loader = latePart(slow, 'slow', { timeout: 50 })
  const first = await loader().then(() => 'loaded', (e) => e.message)
  check(/did not load in 50 ms/.test(first), `a part slower than its timeout fails (${first})`)
  const second = loader()
  arrive({ part: 'slow' })
  const got = await second.then((m) => m?.part, (e) => e.message)
  check(got === 'slow' && asked === 1, `the next call has it when it comes, from the same request (${got}, asked ${asked} times)`)
  check((await loader().then((m) => m?.part, (e) => e.message)) === 'slow' && asked === 1, 'and a later call has it at once')
}

// 1. The first visit: no editor, no Markdown, within budget.
{
  const { context, page, urls } = await open()
  check(!urls.some((u) => EDITOR.test(u)), 'the first visit does not load the Python editor')
  check(!urls.some((u) => MARKDOWN.test(u)), 'the first visit does not load the Markdown renderer')
  check(fs.readdirSync(path.join(DIST, 'assets')).some((f) => /^to-blocks-.*\.js$/.test(f)), 'Python to blocks is a part of its own')
  check(!urls.some((u) => CONVERTER.test(u)), 'the first visit does not load Python to blocks')
  check((await page.locator('.cm-editor').count()) === 0, 'and no editor is made while the blocks show')
  const gz = (u) => {
    const p = path.join(DIST, new URL(u).pathname.replace(/^\//, ''))
    return u.startsWith(BASE) && fs.existsSync(p) && fs.statSync(p).isFile() ? gzipSync(fs.readFileSync(p)).length : 0
  }
  const kb = Math.round([...new Set(urls)].reduce((a, u) => a + gz(u), 0) / 1024)
  check(kb <= FIRST_KB, `the first visit is ${kb} KB gzip, within its ${FIRST_KB} KB budget`)
  // The editor comes when Python is first shown.
  await page.click('#btn-view')
  await editorIn(page)
  check(urls.some((u) => EDITOR.test(u)), 'switching to Python loads the editor')
  await context.close()
}

// 2. Typing while the editor is still on its way lands, and carries on in the editor.
{
  const { context, page, errors, release } = await open({ editor: 'slow' })
  await page.click('#btn-view')
  await page.keyboard.type('x = 1')
  check(await page.isVisible('#python-editor .python-editor-box'), 'while the editor loads, a text box holds the program')
  check(await page.evaluate(() => document.activeElement?.classList.contains('python-editor-box')), 'and has the focus, so typing goes in')
  check((await pythonText(page)).endsWith('x = 1'), 'what is typed meanwhile is the program at once')
  release()
  await editorIn(page)
  check((await page.locator('#python-editor .python-editor-box').count()) === 0, 'once the editor is in, the box is gone')
  check(await page.evaluate(() => !!document.activeElement?.closest('.cm-editor')), 'and the editor has the focus')
  await page.keyboard.type(' + 2')
  check((await ed(page, 'e.value')).endsWith('x = 1 + 2'), 'typing carries on where it was, nothing lost')
  check((await pythonText(page)) === (await ed(page, 'e.value')), 'and the program is what the editor holds')
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join('; ')}` : ''}`)
  await context.close()
}

// 3. A snippet used while the editor loads goes into the program at once, and stays through the swap.
{
  const { context, page, release } = await open({ editor: 'slow' })
  await page.click('#btn-view')
  await page.click('.py-cat')
  const card = page.locator('.snippet').first()
  const first = (await card.textContent()).trim().split('\n')[0]
  await card.click()
  check((await pythonText(page)).includes(first), 'a snippet clicked while the editor loads is in the program at once')
  release()
  await editorIn(page)
  check((await ed(page, 'e.value')).includes(first) && (await pythonText(page)) === (await ed(page, 'e.value')), 'and still there once the editor is in')
  await context.close()
}

// 3b. A snippet clicked during the load, then straight back to blocks: the blocks have it.
{
  const { context, page, release } = await open({ editor: 'slow' })
  await page.click('#btn-view')
  await page.click('.py-cat')
  await page.locator('.snippet').first().click()
  const typed = await pythonText(page)
  await page.click('#btn-view')
  check((await page.evaluate(() => window.openCodeBot.workspace.mode)) === 'blocks', 'switching back to blocks during the load works')
  const blocksPython = await page.evaluate(() => window.openCodeBot._blocksPython())
  // (The blocks' Python spaces its code its own way: blank lines aside, the same.)
  const lines = (s) => s.split('\n').filter((l) => l.trim()).join('\n')
  check(lines(blocksPython) === lines(typed), 'and the blocks are the program with the snippet in it')
  release()
  await page.waitForTimeout(500)
  await page.click('#btn-view')
  await editorIn(page)
  check((await ed(page, 'e.value')).trim() === typed.trim(), 'back in Python, the editor shows the same program')
  await context.close()
}

// 3c. Gone elsewhere while the editor loads: it does not take the focus back.
{
  const { context, page, release } = await open({ editor: 'slow' })
  await page.click('#btn-view')
  await page.focus('#btn-files')
  release()
  await editorIn(page)
  check(await page.evaluate(() => document.activeElement?.id === 'btn-files'), 'focus moved away during the load stays where the student put it')
  await context.close()
}

// 4. A saved Python program opens, while the editor loads and after.
{
  const saved = { format: 'opencodebot', version: 1, name: 'kept', device: 'codebot', blocks: {}, mode: 'text', python: 'from botcore import *\nprint("kept")\n' }
  const { context, page, release } = await open({ project: saved, editor: 'slow' })
  check((await page.inputValue('#python-editor .python-editor-box').catch(() => '')) === saved.python, 'a saved Python program shows at once, before the editor is in')
  release()
  await editorIn(page)
  check((await ed(page, 'e.value')) === saved.python, 'and the editor opens with it, unchanged')
  check((await page.evaluate(() => window.openCodeBot.workspace.mode)) === 'text', 'still as Python')
  await context.close()
}

// 5. The editor cannot load (a flaky network, or offline before the app is kept): the page does
// not reload; the box is the editor, takes snippets, and keeps the work.
{
  const { context, page, errors } = await open({ editor: 'gone' })
  let reloads = 0
  page.on('load', () => reloads++)
  await page.click('#btn-view')
  await page.waitForTimeout(1500)
  check(reloads === 0, 'a part that failed on the network does not reload the page')
  check((await page.locator('#python-editor .python-editor-box').count()) === 1, 'with no editor to load, the text box stays and is the editor')
  await page.click('#python-editor .python-editor-box')
  await page.keyboard.press('Control+End')
  await page.keyboard.type('y = 2')
  check((await pythonText(page)).endsWith('y = 2'), 'typing in it is the program')
  await page.click('.py-cat')
  const first = (await page.locator('.snippet').first().textContent()).trim().split('\n')[0]
  await page.locator('.snippet').first().click()
  check((await pythonText(page)).includes(first), 'a snippet clicked goes into the box')
  const before = await pythonText(page)
  await page.waitForTimeout(1500) // the app saves a moment after a change
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('#python-editor .python-editor-box', { timeout: 10000 })
  check((await page.inputValue('#python-editor .python-editor-box')) === before, 'and the program is kept across a reload')
  check(!errors.some((e) => !/dynamically imported module|Importing a module script failed/i.test(e)), `no other page errors${errors.length ? `: ${errors.join('; ')}` : ''}`)
  await context.close()
}

// 6. The editor's part is gone from the server (a deploy): the page reloads once onto the new
// build, keeping what was typed while it was asked for; then the box carries on.
{
  const { context, page } = await open({ editor: 'deployed' })
  await page.click('#btn-view')
  const reloaded = page.waitForEvent('load', { timeout: 10000 }).then(() => true, () => false)
  await page.keyboard.type('z = 3')
  check(await reloaded, 'a part gone from the server reloads the page')
  await page.waitForFunction(() => !!window.openCodeBot)
  await page.waitForSelector('#python-editor .python-editor-box', { timeout: 10000 })
  check((await page.inputValue('#python-editor .python-editor-box')).endsWith('z = 3'), 'and what was typed before it is kept')
  await context.close()
}

// Python to blocks (src/convert/load.js) loads when Python is first to become
// blocks. Without it nothing of the student's changes: Python stays Python.
const PROGRAM = 'from botcore import *\n\nleds.user(5)\nprint("kept")\n'
const typeProgram = async (page, text) => {
  await page.click('#btn-view')
  await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text')
  await page.evaluate((text) => {
    const app = window.openCodeBot
    app.pythonEditor.value = text
    app.workspace.setPythonText(text)
  }, text)
}
const mode = (page) => page.evaluate(() => window.openCodeBot.workspace.mode)
const toastSays = (page, words) => page.waitForSelector(`.toast:has-text("${words}")`, { timeout: 8000 }).then(() => true, () => false)
// Waits for a state; false when it never comes (a check then says what is missing).
const until = (page, fn, timeout = 10000) => page.waitForFunction(fn, null, { timeout }).then(() => true, () => false)

// 7. Typed Python becomes blocks: the converter comes with the Python view.
{
  const { context, page, urls, errors } = await open()
  await typeProgram(page, PROGRAM)
  await until(page, () => performance.getEntriesByType('resource').some((r) => /\/to-blocks-[^/]*\.js$/.test(r.name)))
  check(urls.some((u) => CONVERTER.test(u)), 'showing Python loads Python to blocks')
  await page.click('#btn-view')
  await until(page, () => window.openCodeBot.workspace.mode === 'blocks')
  check((await page.evaluate(() => window.openCodeBot._blocksPython())).includes("print('kept')"), 'and the typed Python becomes blocks')
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join('; ')}` : ''}`)
  await context.close()
}

// 8. Back to blocks while the converter is still on its way: blocks once it is in, as typed.
{
  const { context, page, releaseConvert } = await open({ convert: 'slow' })
  await typeProgram(page, PROGRAM)
  await page.click('#btn-view')
  await page.waitForTimeout(300)
  check((await mode(page)) === 'text', 'while Python to blocks loads, the program stays Python')
  check((await pythonText(page)) === PROGRAM, 'and unchanged')
  releaseConvert()
  await until(page, () => window.openCodeBot.workspace.mode === 'blocks')
  check((await page.evaluate(() => window.openCodeBot._blocksPython())).includes('leds.user(5)'), 'once it is in, the program is blocks')
  await context.close()
}

// 9. Offline (the part fails on the network): the Python stays as typed, the student is told,
// the page does not reload, and back online it becomes blocks.
{
  const { context, page, errors, online } = await open({ convert: 'gone' })
  let reloads = 0
  page.on('load', () => reloads++)
  await typeProgram(page, PROGRAM)
  await page.click('#btn-view')
  check(await toastSays(page, 'Blocks did not load'), 'switching to blocks offline says blocks did not load')
  check((await mode(page)) === 'text', 'the program stays Python')
  check((await pythonText(page)) === PROGRAM, 'exactly as typed')
  check(reloads === 0, 'a converter that failed on the network does not reload the page')
  await online()
  await page.click('#btn-view')
  await until(page, () => window.openCodeBot.workspace.mode === 'blocks')
  check((await page.evaluate(() => window.openCodeBot._blocksPython())).includes("print('kept')"), 'back online, the same switch makes it blocks')
  check(!errors.some((e) => !/dynamically imported module|Importing a module script failed/i.test(e)), `no other page errors${errors.length ? `: ${errors.join('; ')}` : ''}`)
  await context.close()
}

// 10. A saved Python file opened in blocks while the converter cannot load: it opens as its
// Python, unchanged, and the file is not touched.
{
  const { context, page } = await open({ convert: 'gone' })
  check((await mode(page)) === 'blocks', 'the blocks are on show')
  await page.evaluate(async (text) => {
    const app = window.openCodeBot
    await app.stores.browser.write('saved.py', text)
    await app._openRef({ store: 'browser', path: 'saved.py' })
  }, PROGRAM)
  await until(page, () => window.openCodeBot.openFile?.path === 'saved.py')
  check((await mode(page)) === 'text', 'a Python file with no way to blocks opens as Python')
  check((await pythonText(page)) === PROGRAM, 'with its text as saved')
  check(await toastSays(page, 'Blocks did not load'), 'and says why')
  await page.waitForTimeout(1500) // the app saves a moment after a change
  check((await page.evaluate(() => window.openCodeBot.stores.browser.read('saved.py'))) === PROGRAM, 'the file itself is unchanged')
  await context.close()
}

// 10b. A file opened in blocks while the converter is slow: the open file is left only once it
// is in, so an edit made meanwhile is saved to the file it was made in.
{
  const { context, page, releaseConvert } = await open({ convert: 'slow' })
  const before = await page.evaluate(async (text) => {
    const app = window.openCodeBot
    await app.stores.browser.write('other.py', text)
    window.lazyOpened = app._openRef({ store: 'browser', path: 'other.py' })
    return app.openFile?.path ?? null
  }, PROGRAM)
  // The student goes on in the blocks of the file still open.
  await page.evaluate(() => {
    const { Blockly } = window.openCodeBotInternals
    const ws = window.openCodeBot.workspace.workspace
    Blockly.serialization.blocks.append({ type: 'ocb_print', x: 300, y: 300, inputs: { TEXT: { block: { type: 'text', fields: { TEXT: 'made meanwhile' } } } } }, ws)
  })
  await page.waitForTimeout(300)
  check((await page.evaluate(() => window.openCodeBot.openFile?.path ?? null)) === before, 'while the converter loads, the file on show stays the open one')
  releaseConvert()
  await page.evaluate(() => window.lazyOpened)
  check((await page.evaluate(() => window.openCodeBot.openFile?.path)) === 'other.py', 'once it is in, the other file opens')
  const kept = before && (await page.evaluate((p) => window.openCodeBot.stores.browser.read(p), before))
  check(!!before && kept.includes('made meanwhile'), `the edit made meanwhile is saved in ${before}`)
  check((await page.evaluate(() => window.openCodeBot._blocksPython())).includes('leds.user(5)') && !(await page.evaluate(() => window.openCodeBot._blocksPython())).includes('made meanwhile'), 'and the other file shows its own program')
  await context.close()
}

// 10c. A cold start whose program is only its open file (nothing else saved): while the
// converter loads, the file is named open but its program is not on show yet. No save reaches
// the file meanwhile, from leaving the page or from a block added; then it shows as its blocks.
for (const meanwhile of ['leave', 'block']) {
  const { context, page, delay } = await open({ convert: 'delay' })
  await page.evaluate(async (text) => {
    const app = window.openCodeBot
    await app.stores.browser.write('saved.py', text)
    await app._openRef({ store: 'browser', path: 'saved.py' })
  }, PROGRAM)
  await until(page, () => window.openCodeBot.openFile?.path === 'saved.py' && window.openCodeBot.workspace.mode === 'blocks')
  await page.waitForTimeout(1500) // saved, and nothing more to save
  await page.evaluate(() => {
    localStorage.removeItem('opencodebot.project.v1')
    localStorage.removeItem('opencodebot.layouts.v1')
  })
  delay.ms = 4000
  await page.reload({ waitUntil: 'load' })
  await page.waitForFunction(() => !!window.openCodeBot)
  const waiting = await until(page, () => !document.getElementById('blocks-loading').hidden, 3000)
  check(waiting, `${meanwhile}: while the converter loads, a quiet sign says the blocks are on their way`)
  if (meanwhile === 'leave') {
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
  } else {
    await page.evaluate(() => {
      const { Blockly } = window.openCodeBotInternals
      Blockly.serialization.blocks.append({ type: 'ocb_print', x: 40, y: 40, inputs: { TEXT: { block: { type: 'text', fields: { TEXT: 'too soon' } } } } }, window.openCodeBot.workspace.workspace)
    })
  }
  await page.waitForTimeout(1200) // past the save a change makes a moment later
  check((await page.evaluate(() => window.openCodeBot.stores.browser.read('saved.py'))) === PROGRAM, `${meanwhile}: the file is not written while its program is on its way`)
  if (meanwhile === 'leave') await page.evaluate(() => { delete document.visibilityState })
  await until(page, () => document.getElementById('blocks-loading').hidden, 8000)
  await page.waitForTimeout(300)
  check((await page.evaluate(() => window.openCodeBot._blocksPython())).includes('leds.user(5)'), `${meanwhile}: then the file shows as its blocks`)
  await page.waitForTimeout(1200)
  check((await page.evaluate(() => window.openCodeBot.stores.browser.read('saved.py'))).includes('leds.user(5)'), `${meanwhile}: and the file still holds its program`)
  await context.close()
}

// 10d. A new, empty file made offline in blocks opens in blocks: an empty program needs no converter.
{
  const { context, page } = await open({ convert: 'gone' })
  await page.click('#btn-files')
  await page.click('#files-panel .files-section[data-store="browser"] [data-act="new-file"]')
  await page.fill('#files-name', 'empty')
  await page.press('#files-name', 'Enter')
  await until(page, () => window.openCodeBot.openFile?.path === 'empty.py')
  check((await page.evaluate(() => window.openCodeBot.openFile?.path)) === 'empty.py', 'a new file made offline opens')
  check((await mode(page)) === 'blocks', 'in blocks, with no converter')
  await context.close()
}

/**
 * A cold start as in 10c: saved.py open with nothing else saved, then the page
 * reloaded with the converter's part held back as `how` says ('delay' or 'hang').
 */
async function coldOpen(how) {
  const opened = await open({ convert: how })
  const { page, delay } = opened
  await page.evaluate(async (text) => {
    const app = window.openCodeBot
    await app.stores.browser.write('saved.py', text)
    await app._openRef({ store: 'browser', path: 'saved.py' })
  }, PROGRAM)
  await until(page, () => window.openCodeBot.openFile?.path === 'saved.py' && window.openCodeBot.workspace.mode === 'blocks')
  await page.waitForTimeout(1500)
  // Cleared as the page comes back: leaving it saves the program and its layout once more.
  await opened.context.addInitScript(() => {
    if (!sessionStorage.getItem('lazy-parts.cold')) return
    sessionStorage.removeItem('lazy-parts.cold')
    localStorage.removeItem('opencodebot.project.v1')
    localStorage.removeItem('opencodebot.layouts.v1')
  })
  await page.evaluate(() => sessionStorage.setItem('lazy-parts.cold', '1'))
  delay.ms = 4000
  delay.hang = true
  await page.reload({ waitUntil: 'load' })
  await page.waitForFunction(() => !!window.openCodeBot)
  return opened
}

/** Drag the print block from Basics onto the canvas; resolves to the canvas's block count after. */
async function dragABlock(page) {
  await page.evaluate(() => {
    const tb = window.openCodeBot.workspace.workspace.getToolbox()
    tb.clearSelection() // (selecting the open category again would close it)
    tb.setSelectedItem(tb.getToolboxItemById('basics'))
  })
  await page.waitForTimeout(400)
  const from = await page.evaluate(() => {
    const fly = window.openCodeBot.workspace.workspace.getToolbox().getFlyout().getWorkspace()
    const r = fly.getTopBlocks(true).find((b) => b.type === 'ocb_print').getSvgRoot().getBoundingClientRect()
    return { x: r.left + 10, y: r.top + 10 }
  })
  const canvas = await page.locator('#blockly-root').boundingBox()
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + 40, from.y + 10, { steps: 5 })
  await page.mouse.move(canvas.x + canvas.width * 0.6, canvas.y + canvas.height * 0.6, { steps: 10 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  return page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false).length)
}

// 10e. While the blocks get ready, the canvas takes no block: one dragged in would be lost
// when the file's program takes its place. Once they are in, blocks drag as ever.
{
  const { context, page } = await coldOpen('delay')
  await until(page, () => !document.getElementById('blocks-loading').hidden, 3000)
  const before = await page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false).length)
  const after = await dragABlock(page)
  check(after === before, `while the blocks get ready, a block dragged in is not taken (${before} then ${after})`)
  await until(page, () => document.getElementById('blocks-loading').hidden, 8000)
  await page.waitForTimeout(300)
  check((await page.evaluate(() => window.openCodeBot._blocksPython())).includes('leds.user(5)'), 'then the file shows as its blocks')
  const shown = await page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false).length)
  const dragged = await dragABlock(page)
  check(dragged > shown, `and a block drags in as ever (${shown} then ${dragged}, read-only ${await page.evaluate(() => window.openCodeBot.workspace.workspace.isReadOnly())})`)
  await context.close()
}

// 10f. A request for the converter that never answers fails after a while as offline does:
// the file opens as its Python, the student is told, and saves are free again.
{
  const { context, page } = await coldOpen('hang')
  await until(page, () => !document.getElementById('blocks-loading').hidden, 3000)
  check(await page.waitForSelector('.toast:has-text("Blocks did not load")', { timeout: 30000 }).then(() => true, () => false), 'a converter that never answers is given up on, and the student told')
  await until(page, () => window.openCodeBot.workspace.mode === 'text')
  check((await pythonText(page)) === PROGRAM, 'the file opens as its Python, as saved')
  check(await page.evaluate(() => document.getElementById('blocks-loading').hidden), 'and the sign is gone')
  await page.evaluate(() => {
    const app = window.openCodeBot
    const text = app.workspace.pythonText + 'print("later")\n'
    app.pythonEditor.value = text
    app.workspace.setPythonText(text)
  })
  let saved = ''
  for (let i = 0; i < 20 && !saved.includes('print("later")'); i++) {
    await page.waitForTimeout(250)
    saved = await page.evaluate(() => window.openCodeBot.stores.browser.read('saved.py'))
  }
  check(saved.includes('print("later")'), 'what is typed then saves to the file')
  await context.close()
}

// 10g. A library or the Python editor that failed to load (offline) loads once the network is
// back, without a reload: a browser keeps a failed module failed, so the retry asks afresh.
{
  const RANDOM = /\/assets\/random-[^/?]*\.js(\?.*)?$/
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })
  await context.addInitScript(asBlocks)
  await context.addInitScript(() => {
    if (sessionStorage.getItem('lazy-parts.set')) return
    sessionStorage.setItem('lazy-parts.set', '1')
    localStorage.clear()
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.device.v1', 'codebot')
  })
  const cut = (route) => route.abort()
  await context.route(RANDOM, cut)
  await context.route(EDITOR, cut)
  const page = await context.newPage()
  await page.goto(URL_, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  const addRandom = async () => {
    await page.evaluate(() => {
      const tb = window.openCodeBot.workspace.workspace.getToolbox()
      tb.setSelectedItem(tb.getToolboxItemById('add-library'))
    })
    await (await page.waitForSelector('.blocklyFlyoutButton:has-text("Add 🎲 Random")')).click()
  }
  await addRandom()
  check(await page.waitForSelector('.toast:has-text("did not load")', { timeout: 8000 }).then(() => true, () => false), 'offline, adding a library says it did not load')
  await page.click('#btn-view')
  await page.waitForTimeout(1500)
  check((await page.locator('#python-editor .cm-editor').count()) === 0, 'offline, the Python editor does not load')
  await page.click('#btn-view')
  await context.unroute(RANDOM, cut)
  await context.unroute(EDITOR, cut)
  await addRandom()
  check(await until(page, () => !!window.openCodeBot.workspace.workspace.getToolbox().getToolboxItemById('random'), 8000), 'back online, adding it again loads it, with no reload')
  await page.click('#btn-view')
  check(await page.waitForSelector('#python-editor .cm-editor', { timeout: 10000 }).then(() => true, () => false), 'and showing Python again loads the editor')
  await context.close()
}

// 10h. While the blocks get ready, the switch to Python is off: Python typed meanwhile would be
// replaced by the file's program when it arrives, and its saves are held, so it would be lost.
{
  const { context, page } = await coldOpen('delay')
  await until(page, () => !document.getElementById('blocks-loading').hidden, 3000)
  check(await page.evaluate(() => document.getElementById('btn-view').disabled), 'while the blocks get ready, the switch to Python is off')
  await page.click('#btn-view', { timeout: 1000 }).catch(() => {})
  let typed = false
  if ((await mode(page)) === 'text') {
    typed = true
    await page.evaluate(() => {
      const app = window.openCodeBot
      const text = app.workspace.pythonText + 'TYPED = 1\n'
      app.pythonEditor.value = text
      app.workspace.setPythonText(text)
    })
  }
  await until(page, () => document.getElementById('blocks-loading').hidden, 8000)
  await page.waitForTimeout(2500)
  const saved = await page.evaluate(() => window.openCodeBot.stores.browser.read('saved.py'))
  const showing = await page.evaluate(() => window.openCodeBot.workspace.mode === 'text' ? window.openCodeBot.workspace.pythonText : window.openCodeBot._blocksPython())
  check(!typed || (saved.includes('TYPED = 1') && showing.includes('TYPED = 1')), `nothing typed then is lost (typed ${typed}, saved has it ${saved.includes('TYPED = 1')}, on show ${showing.includes('TYPED = 1')})`)
  check(await page.evaluate(() => !document.getElementById('btn-view').disabled), 'once the blocks are in, the switch is on again')
  await context.close()
}

// 10i. Offline, a part asked for again after a failure (`?try=`, ui/late-part.js) is served by
// the service worker from its cache, as the part itself is.
{
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'allow' })
  await context.addInitScript(asBlocks)
  await context.addInitScript(() => {
    if (sessionStorage.getItem('lazy-parts.set')) return
    sessionStorage.setItem('lazy-parts.set', '1')
    localStorage.clear()
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.device.v1', 'codebot')
  })
  const page = await context.newPage()
  await page.goto(URL_, { waitUntil: 'networkidle' })
  await page.evaluate(() => navigator.serviceWorker.ready)
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) await page.reload({ waitUntil: 'networkidle' })
  const part = await page.evaluate(async () => {
    for (const name of await caches.keys()) {
      for (const req of await (await caches.open(name)).keys()) if (/\/assets\/random-[^/?]*\.js/.test(req.url)) return req.url.split('?')[0]
    }
    return null
  })
  check(!!part, `Random's part is in the service worker's cache (${part})`)
  if (part) {
    await context.setOffline(true)
    const got = await page.evaluate((url) => import(`${url}?try=1`).then((m) => typeof m.install, (e) => `failed: ${e.message}`), part)
    check(got === 'function', `offline, the part asked for again at ?try=1 loads from the cache (${got})`)
    await context.setOffline(false)
  }
  await context.close()
}

// 11. A saved blocks program opens without the converter: blocks need no way back.
{
  const saved = {
    format: 'opencodebot', version: 1, formatVersion: 2, name: 'kept', device: 'codebot',
    blocks: { blocks: { languageVersion: 0, blocks: [{ type: 'ocb_on_start', x: 20, y: 20, inputs: { DO: { block: { type: 'ocb_print', inputs: { TEXT: { block: { type: 'text', fields: { TEXT: 'kept' } } } } } } } }] } },
  }
  const { context, page, urls } = await open({ project: saved, convert: 'gone' })
  check((await page.evaluate(() => window.openCodeBot._blocksPython())).includes("print('kept')"), 'a saved blocks program opens as it was')
  check(!urls.some((u) => CONVERTER.test(u)), 'without asking for Python to blocks')
  await context.close()
}

// 12. The converter's part is gone from the server (a deploy): the page reloads once onto the
// new build, keeping the typed Python.
{
  const { context, page } = await open({ convert: 'deployed' })
  const reloaded = page.waitForEvent('load', { timeout: 10000 }).then(() => true, () => false)
  await typeProgram(page, PROGRAM).catch(() => {})
  await page.click('#btn-view').catch(() => {})
  check(await reloaded, 'a converter gone from the server reloads the page')
  await page.waitForFunction(() => !!window.openCodeBot)
  await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text', null, { timeout: 10000 }).catch(() => {})
  check((await pythonText(page)) === PROGRAM, 'and the typed Python is kept, still Python')
  await context.close()
}

await browser.close()
server?.kill()
if (problems.length) {
  console.log(`\nlazy-parts: ${problems.length} problem(s)`)
  process.exit(1)
}
console.log('\nlazy-parts: all good')
