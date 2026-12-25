/**
 * Sharing a project by a link, in the browser: the Share panel makes a link
 * and copies it; another person's browser asks before it opens anything, and
 * opens a copy beside what is there, as blocks or Python as it was sent, for
 * its board, with the files it imports, and runs nothing. A link that is
 * damaged or newer says so. Work done in a mission goes as its code alone.
 * Run after `npm run build`.
 */
import fs from 'node:fs'
import { deflateSync, inflateSync } from 'node:zlib'
import { chromium } from 'playwright'
import { preview } from './fixtures/preview.mjs'
import { makeLink } from '../src/share/link.js'
import en from '../src/i18n/en.js'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const reachable = await fetch(BASE, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false)
const server = reachable ? null : await preview({ port: Number(new URL(BASE).port) || 4173 })

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}
const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const asked = [] // every address requested, in every browser here

/** Another person's browser. `welcome`: shown as on a first visit. */
async function person({ board = 'codebot', welcome = false, viewport = { width: 1280, height: 800 } } = {}) {
  const context = await browser.newContext({ viewport, acceptDownloads: true })
  context.on('request', (r) => asked.push(r.url()))
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(BASE).origin })
  await context.addInitScript(([board, welcome]) => {
    if (localStorage.getItem('share.set')) return
    localStorage.setItem('share.set', '1')
    if (!welcome) localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.packs.v1', 'all')
    if (board) localStorage.setItem('opencodebot.device.v1', board)
  }, [board, welcome])
  const open = async (url = BASE) => {
    const page = await context.newPage()
    page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
    await page.goto(url, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => !!window.openCodeBot)
    return page
  }
  return { context, open }
}
/** What a link holds, as sent: its JSON. */
const unpack = (link) => inflateSync(Buffer.from(/#share=1\.([\w-]+)\.end$/.exec(link)[1], 'base64url')).toString()
const until = (page, fn, arg, timeout = 15000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false)
const python = (page) => page.evaluate(() => window.openCodeBot._currentPython())
const openPath = (page) => page.evaluate(() => window.openCodeBot.openFile?.path)
const files = (page) => page.evaluate(async () => {
  const store = window.openCodeBot.stores.browser
  const all = {}
  const walk = async (dir) => { for (const e of await store.list(dir)) e.kind === 'dir' ? await walk(e.path) : (all[e.path] = await store.read(e.path)) }
  await walk('')
  return all
})
const dialog = (page) => page.evaluate(() => (document.getElementById('modal').open ? document.getElementById('modal').innerText : null))
const settled = (page) => until(page, () => window.openCodeBot.openFile?.saved && document.getElementById('file-dirty').hidden)
/** Files written, and one opened, as the student would from the files panel. */
const put = (page, all, open) => page.evaluate(async ([all, open]) => {
  const app = window.openCodeBot
  for (const [path, text] of Object.entries(all)) {
    const dir = path.split('/').slice(0, -1).join('/')
    if (dir) await app.stores.browser.mkdir(dir)
    await app.stores.browser.write(path, text)
  }
  await app._openRef({ store: 'browser', path: open })
}, [all, open])
const share = async (page) => {
  await page.click('#btn-share')
  await until(page, () => document.getElementById('modal').open)
  return page.evaluate(() => document.querySelector('#modal .share-link')?.value ?? null)
}
const closeDialog = (page) => page.evaluate(() => document.getElementById('modal').close())
const running = (page) => page.evaluate(() => window.openCodeBot.device.state)

// ---------------------------------------------------------------- the panel
console.log('The Share panel')
const ana = await person()
const sender = await ana.open()
await settled(sender)
const starter = await python(sender)
const look = await sender.evaluate(() => { const b = document.getElementById('btn-share'); const c = getComputedStyle(b); return { words: b.innerText.trim(), title: b.title, name: b.getAttribute('aria-label'), border: c.borderTopWidth === '0px' || /, 0\)$|transparent/.test(c.borderTopColor), back: /, 0\)$|transparent/.test(c.backgroundColor) } })
check(!look.words && look.border && look.back && look.title === en['share.buttonTitle'] && look.name === look.title, `Share is a plain icon with a tooltip and a name (${JSON.stringify(look)})`)
await sender.focus('#btn-share')
await sender.keyboard.press('Enter')
await until(sender, () => document.getElementById('modal').open)
const starterLink = await sender.evaluate(() => document.querySelector('#modal .share-link').value)
check(starterLink.startsWith(`${BASE}#share=1.`), `a link to this app (${starterLink.length} characters for the starter)`)
check((await dialog(sender)).includes(en['share.note']), 'it says who can see the code, and that later changes are not in it')
check(await sender.evaluate(() => document.activeElement.textContent) === en['share.copy'], 'the keyboard is on Copy link')
await sender.keyboard.press('Enter')
check(await until(sender, (said) => document.querySelector('.share-said').textContent === said, en['share.copied']), 'which says it copied, with the panel still open')
check((await sender.evaluate(() => navigator.clipboard.readText())) === starterLink, 'and the link is on the clipboard')
await sender.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('no')) })
await sender.keyboard.press('Enter')
check(await until(sender, (said) => document.querySelector('.share-said').textContent === said, en['share.copyFailed']) &&
  (await sender.evaluate(() => { const b = document.querySelector('.share-link'); return document.activeElement === b && b.selectionEnd - b.selectionStart === b.value.length })), 'where it cannot copy, the link is selected to copy by hand')
await sender.keyboard.press('Escape')
check((await dialog(sender)) === null && (await sender.evaluate(() => document.activeElement.id)) === 'btn-share', 'Escape closes it, back on the button')

// ------------------------------------------------------------- a new visitor
console.log('A new visitor opens the link')
const ben = await person({ board: null, welcome: true })
let page = await ben.open(starterLink)
await until(page, () => document.getElementById('modal').open)
const words = await dialog(page)
check(words.includes(en['shared.title']) && words.includes('my_program.py') && words.includes('CodeBot'), 'asked first, in place of the welcome: what it is, and its board')
check(words.includes(en['shared.copy']) && words.includes(en['shared.safe']), 'that nothing of theirs changes, and that nothing runs')
const beforeOpen = await files(page)
await page.click('#modal button[value="choice:open"]')
check(await until(page, () => window.openCodeBot.openFile?.path === 'my_program-2.py'), 'it opens as a new file')
await settled(page)
check((await python(page)) === starter, 'the same program')
check((await page.evaluate(() => window.openCodeBot.view)) === 'blocks' && (await page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false).length)) > 3, 'as blocks')
const after = await files(page)
check(Object.entries(beforeOpen).every(([p, text]) => after[p] === text) && Object.keys(after).length === Object.keys(beforeOpen).length + 1, 'every file that was there is as it was')
check(await until(page, () => window.openCodeBot.device.simulating && window.openCodeBot.device.state === 'ready', null, 40000), 'the simulator is ready')
await page.waitForTimeout(600)
check((await running(page)) === 'ready' && (await page.isVisible('#btn-run')), 'and nothing runs')
check(new URL(page.url()).hash === '', 'the link is gone from the address')
await page.reload({ waitUntil: 'networkidle' })
await until(page, () => document.getElementById('modal').open)
check(!(await dialog(page)).includes(en['shared.title']) && (await openPath(page)) === 'my_program-2.py', 'so a reload asks nothing again, and the copy is still open')
await closeDialog(page)
check(!asked.some((url) => url.includes('share=')), 'no request ever held the program')

// ------------------------------------------------------- no, and work of theirs
console.log('A student with a program of their own')
const cleo = await person()
page = await cleo.open()
await settled(page)
await put(page, { 'robot.py': 'from botcore import *\n\nprint("mine")\n' }, 'robot.py')
await page.click('#btn-view')
await page.click('#python-editor .cm-content')
await page.keyboard.press('Control+End')
await page.keyboard.type('print("typed just now")')
const linkOf = (p) => makeLink(BASE, p)
const PY = 'from codex import *\nimport helpers, sound_fx\n\nhelpers.go( 1 )   # as typed\n'
const project = { board: 'codex', view: 'python', files: [{ name: 'game.py', text: PY }, { name: 'helpers.py', text: 'import more\ndef go(n):\n    print(n)\n' }, { name: 'more.py', text: 'x = 1\n' }] }
const gameLink = await linkOf(project)
await page.evaluate((hash) => { location.hash = hash }, new URL(gameLink).hash)
await until(page, () => document.getElementById('modal').open)
check((await dialog(page)).includes('game.py') && (await dialog(page)).includes('helpers.py'), 'a link opened in the tab that is here asks too, and names the files with it')
await page.click('#modal button[value="choice:no"]')
await page.waitForTimeout(300)
check((await openPath(page)) === 'robot.py' && !(await files(page))['game/game.py'] && new URL(page.url()).hash === '', 'No: nothing opens and nothing is kept')
await page.evaluate((hash) => { location.hash = hash }, new URL(gameLink).hash)
await until(page, () => document.getElementById('modal').open)
await page.click('#modal button[value="choice:open"]')
check(await until(page, () => window.openCodeBot.openFile?.path === 'game/game.py'), 'Yes: with other files it opens in a folder of its own')
await settled(page)
check((await python(page)) === PY && (await page.evaluate(() => window.openCodeBot.view)) === 'python', 'typed Python opens as Python, exactly as it was typed')
const kept = await files(page)
check(kept['robot.py']?.endsWith('print("typed just now")'), 'what was typed a moment before is saved in its own file')
check(kept['game/helpers.py'] === project.files[1].text && kept['game/more.py'] === 'x = 1\n', 'the files it imports are beside it, under their names')
check((await page.evaluate(() => window.openCodeBot.workspace.targetId)) === 'codex', 'its board is the one picked')
await page.evaluate((hash) => { location.hash = hash }, new URL(gameLink).hash)
await until(page, () => document.getElementById('modal').open)
await page.click('#modal button[value="choice:open"]')
check(await until(page, () => window.openCodeBot.openFile?.path === 'game-2/game.py'), 'opened again, it is another copy')

// A round: what was received is shared on, with its files.
await settled(page)
const again = await share(page)
check(again === gameLink, 'shared on, it makes the same link')
await closeDialog(page)

// ------------------------------------------------------------- a second tab
console.log('Open in another tab already')
const second = await cleo.open(await linkOf({ board: 'codebot', view: 'blocks', files: [{ name: 'dance.py', text: 'from botcore import *\n\nprint("dance")\n' }] }))
await until(second, () => document.getElementById('modal').open)
check((await dialog(second)).includes('another tab'), 'it says the other tab stops being the one that edits')
await Promise.all([second.waitForNavigation({ waitUntil: 'networkidle' }), second.click('#modal button[value="choice:open"]')])
check(await until(second, () => window.openCodeBot?.openFile?.path === 'dance.py'), 'this tab opens it, without asking twice')
check((await python(second)).includes('dance') && !(await second.evaluate(() => window.openCodeBot._readOnly)), 'and edits it')
check(await until(page, () => window.openCodeBot._readOnly) && !!(await files(page))['robot.py'], 'the other tab only shows its program now')
await cleo.context.close()

// ----------------------------------------------------------------- CodeAIR
console.log('A CodeAIR program with no beep')
const dan = await person()
page = await dan.open(await linkOf({ board: 'codeair', view: 'python', files: [{ name: 'fly.py', text: 'from codeair import *\nimport mine\n\nmine.up()\n' }, { name: 'mine.py', text: 'from flight import *\n\ndef up():\n    fly.take_off(0.5)\n' }] }))
await until(page, () => document.getElementById('modal').open)
await page.click('#modal button[value="choice:open"]')
check(await until(page, (title) => [...document.querySelectorAll('.toast-title')].some((x) => x.textContent === title), en['takeOff.noBeepTitle']), 'is told of as any is, its own files looked in')
check((await running(page)) !== 'running', 'and does not run')
await dan.context.close()

// ------------------------------------------------------------ links that fail
console.log('Links that cannot open')
for (const [what, hash, said] of [
  ['cut off', new URL(starterLink).hash.slice(0, 80), en['shared.damaged']],
  ['newer', '#share=2.abc.end', en['shared.newer'].split('{app}')[1]],
]) {
  const eve = await person()
  page = await eve.open(`${BASE}${hash}`)
  await until(page, () => document.getElementById('modal').open)
  check((await dialog(page)).includes(said), `${what}: it says so`)
  await closeDialog(page)
  await settled(page)
  check(Object.keys(await files(page)).join() === 'my_program.py', `${what}: and nothing opens`)
  await eve.context.close()
}

// ----------------------------------------------------------------- too big
console.log('Too big for a link')
let seed = 7
const noise = (n) => Array.from({ length: n }, () => String.fromCharCode(97 + ((seed = (seed * 48271) % 2147483647) % 26))).join('')
const big = `import helper\n${Array.from({ length: 300 }, () => `x = "${noise(40)}"`).join('\n')}\n`
await put(sender, { 'big.py': big, 'helper.py': 'y = 2\n' }, 'big.py')
await sender.click('#btn-share')
await until(sender, () => document.getElementById('modal').open)
check((await dialog(sender)).includes(en['share.bigTitle']) && !(await sender.$('.share-link')), 'it says so, with no link')
const saved = []
sender.on('download', (d) => saved.push(d))
await sender.click('#modal button[value="ok"]')
for (let i = 0; i < 50 && saved.length < 2; i++) await sender.waitForTimeout(100)
check(saved.map((d) => d.suggestedFilename()).sort().join() === 'big.py,helper.py' && fs.readFileSync(await saved.find((d) => d.suggestedFilename() === 'big.py').path(), 'utf8') === big, 'and saves the program and its files instead')

const long = `${Array.from({ length: 110 }, () => `x = "${noise(40)}"`).join('\n')}\n`
await put(sender, { 'long.py': long }, 'long.py')
const longLink = await share(sender)
check(longLink?.length > 3900 && (await dialog(sender)).includes(en['share.long']), `a long link says some apps cut one (${longLink?.length} characters)`)
await closeDialog(sender)

// --------------------------------------------- a folder on the computer
console.log('A student who works in a folder')
{
  // The picker cannot be answered here: it hands over a folder of the browser's
  // own private files, with permissions this test says yes or no to.
  const fay = await person()
  await fay.context.addInitScript(() => {
    window.__asked = 0
    const say = { state: () => localStorage.getItem('test.folder') || 'granted' }
    FileSystemDirectoryHandle.prototype.queryPermission = async () => say.state()
    FileSystemDirectoryHandle.prototype.requestPermission = async () => {
      window.__asked++
      if (!navigator.userActivation.isActive) throw new DOMException('no click', 'SecurityError')
      if (say.state() === 'prompt') localStorage.setItem('test.folder', localStorage.getItem('test.answer'))
      return say.state()
    }
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('Robots', { create: true })
  })
  page = await fay.open()
  await settled(page)
  /** What is in the folder: every file's text by its path. */
  const inFolder = () => page.evaluate(async () => {
    await window.openCodeBot._fileQueue
    const all = {}
    const walk = async (d, at) => { for await (const [n, e] of d.entries()) e.kind === 'directory' ? await walk(e, `${at}${n}/`) : (all[at + n] = await (await e.getFile()).text()) }
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('Robots', { create: true }), '')
    return all
  })
  const ask = async (link) => {
    await page.evaluate((hash) => { location.hash = hash }, new URL(link).hash)
    await until(page, () => document.getElementById('modal').open)
    return dialog(page)
  }
  const yes = (path, store) => page.click('#modal button[value="choice:open"]').then(() => until(page, ([path, store]) => window.openCodeBot.openFile?.path === path && window.openCodeBot.openFile.store === store, [path, store]))
  const toast = (words) => until(page, (words) => [...document.querySelectorAll('#toast-stack .toast')].some((x) => x.innerText.includes(words)), words, 5000)
  const say = (key, vars) => Object.entries(vars).reduce((s, [k, v]) => s.replace(`{${k}}`, v), en[key])
  const mine = 'print("mine")\n'
  /** Back to their own file in the folder, as another visit finds it: `state` is what the browser says of the folder then, `answer` the student's. */
  const visit = async (state, answer = '') => {
    await page.evaluate(async () => { await window.openCodeBot._openRef({ store: 'folder', path: 'robot.py' }) })
    await settled(page)
    await page.evaluate(([s, a]) => { localStorage.setItem('test.folder', s); localStorage.setItem('test.answer', a) }, [state, answer])
    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForFunction(() => window.openCodeBot?.openFile?.path === 'robot.py')
    await page.waitForTimeout(500)
  }
  await page.evaluate(async (mine) => {
    const app = window.openCodeBot
    await app.stores.folder.pickFolder()
    await app.stores.folder.write('robot.py', mine)
    await app._openRef({ store: 'folder', path: 'robot.py' })
  }, mine)
  const one = await linkOf({ board: 'codebot', view: 'python', files: [{ name: 'robot.py', text: 'print("a friend")\n' }] })

  check((await ask(one)).includes(say('shared.copyFolder', { folder: 'Robots' })), 'the question names the folder')
  check(await yes('robot-2.py', 'folder'), 'one file goes beside theirs, under a name not taken')
  check(await toast(say('shared.openedFolder', { file: 'robot-2.py', folder: 'Robots' })), 'and the message says so')
  let had = await inFolder()
  check(had['robot.py'] === mine && had['robot-2.py'] === 'print("a friend")\n' && !Object.keys(await files(page)).includes('robot-2.py'), 'theirs is as it was, and nothing went in the browser')
  await ask(gameLink)
  check(await yes('game/game.py', 'folder'), 'with other files, it goes in a new folder there')
  had = await inFolder()
  check(had['game/game.py'] === PY && had['game/more.py'] === 'x = 1\n' && !!had['game/helpers.py'], 'all of them')
  await ask(gameLink)
  check(await yes('game-2/game.py', 'folder') && (await inFolder())['game/game.py'] === PY, 'and again: another folder, the first left alone')

  await visit('prompt', 'granted')
  await ask(one)
  check((await page.evaluate(() => window.__asked)) === 0, 'after a reload, the folder is not asked for before the click')
  check(await yes('robot-3.py', 'folder') && (await page.evaluate(() => window.__asked)) === 1, 'the click asks for it, once, and the copy goes there')

  await visit('prompt', 'denied')
  await ask(one)
  check(await yes('robot.py', 'browser'), 'refused: it goes in the browser')
  check(await toast(say('shared.openedInstead', { file: 'robot.py', folder: 'Robots' })), 'and the message says it went there instead')
  await page.evaluate(() => localStorage.setItem('test.folder', 'granted'))
  check(!(await inFolder())['robot-4.py'] && (await inFolder())['robot.py'] === mine, 'with nothing put in the folder')
  await page.evaluate(() => window.openCodeBot.stores.folder.reopen())

  await visit('granted')
  await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('Robots', { recursive: true }))
  await ask(one)
  check(await yes('robot-2.py', 'browser'), 'a folder since removed: it goes in the browser')
  check(await toast(say('shared.openedInstead', { file: 'robot-2.py', folder: 'Robots' })), 'and the message says so')
  check((await files(page))['robot-2.py'] === 'print("a friend")\n', 'whole')

  // A folder that takes the first file and no more: nothing half made is left in it.
  await page.evaluate(async (mine) => {
    const { folder } = window.openCodeBot.stores
    await folder.pickFolder()
    await folder.write('robot.py', mine)
    await window.openCodeBot._openRef({ store: 'folder', path: 'robot.py' })
    const write = folder.write.bind(folder)
    folder.write = (path, text) => (path.endsWith('helpers.py') ? Promise.reject(new Error('disk full')) : write(path, text))
  }, mine)
  await ask(gameLink)
  check(await yes('game/game.py', 'browser') && JSON.stringify(Object.keys(await inFolder())) === '["robot.py"]', 'a folder with no room: all of it goes in the browser, and none is left in the folder')
  await fay.context.close()
}

// ------------------------------------- the mark that a file came from a link
console.log('A browser with little room, and names used again')
{
  const kim = await person()
  page = await kim.open()
  await settled(page)
  const marks = () => page.evaluate(() => JSON.parse(localStorage.getItem('opencodebot.fromLinks.v1') || '[]'))
  /** Take what room is left, to the last letter. */
  const fill = () => page.evaluate(() => {
    let text = localStorage.getItem('test.full') || ''
    for (let n = 1 << 22; n >= 1; n >>= 1) {
      try {
        localStorage.setItem('test.full', text + 'x'.repeat(n))
        text += 'x'.repeat(n)
      } catch { /* less, then */ }
    }
  })
  const go = async (link) => {
    await page.evaluate((hash) => { location.hash = hash }, new URL(link).hash)
    await until(page, () => document.getElementById('modal').open)
    await page.click('#modal button[value="choice:open"]')
  }
  const calm = await linkOf({ board: 'codebot', view: 'python', files: [{ name: 'calm.py', text: 'x = 1\n' }] })
  await page.evaluate(() => {
    localStorage.setItem('opencodebot.layouts.v1', JSON.stringify({ 'browser::old.py': { python: 'x', blocks: { pad: 'y'.repeat(4000) }, at: 1 }, 'browser::new.py': { python: 'x', blocks: {}, at: 2 } }))
  })
  await fill()
  await go(calm)
  check(await until(page, () => window.openCodeBot.openFile?.path === 'calm.py'), 'storage full: the oldest layout makes room, and it opens')
  check((await marks()).includes('browser::calm.py'), 'marked, for the next visit too')
  check(await page.evaluate(() => { const l = JSON.parse(localStorage.getItem('opencodebot.layouts.v1')); return !l['browser::old.py'] && !!l['browser::new.py'] }), 'the newer layout is still there')

  await page.evaluate(() => { localStorage.removeItem('opencodebot.layouts.v1') })
  await fill()
  const before = Object.keys(await files(page)).length
  await go(calm)
  check(await until(page, (words) => [...document.querySelectorAll('#toast-stack .toast')].some((x) => x.innerText.includes(words)), en['shared.noRoom'], 5000), 'no room at all: it says so')
  check(Object.keys(await files(page)).length === before && (await page.evaluate(() => location.hash.startsWith('#share='))), 'nothing is written that could not be marked, and the link stays')
  await page.evaluate(() => { localStorage.removeItem('test.full'); history.replaceState(null, '', location.pathname + location.search) })

  // A copy that could not be written leaves no mark for a later file of that name.
  await page.evaluate(() => {
    const { browser } = window.openCodeBot.stores
    browser.write = (path, text) => (/helpers\.py$/.test(path) ? Promise.reject(new Error('disk full')) : Object.getPrototypeOf(browser).write.call(browser, path, text))
  })
  await go(gameLink)
  check(await until(page, () => [...document.querySelectorAll('#toast-stack .toast')].some((x) => x.innerText.includes('disk full')), null, 5000) && !(await marks()).some((k) => k.startsWith('browser::game')), 'a copy that could not be written leaves no mark')
  await page.evaluate(() => { delete window.openCodeBot.stores.browser.write; history.replaceState(null, '', location.pathname + location.search) })

  // One gone some other way: a new file there is the student's own.
  await page.evaluate(async () => {
    const app = window.openCodeBot
    app.markFromLink([{ store: 'browser', folder: null, path: 'mine.py' }, { store: 'browser', folder: null, path: 'mine2.py' }])
    await app._createEntry('browser', 'mine.py', 'file')
    await app._freePath(app.stores.browser, '', 'mine2.py')
  })
  check(!(await marks()).some((k) => /mine/.test(k)), 'a new file at a path a link once used is not taken for the link\'s')
  await kim.context.close()
}

// ------------------------------------------------- a link made to do harm
console.log('Whose program is held to what a link may bring')
{
  const lin = await person()
  page = await lin.open()
  await settled(page)
  const long = 'print(1)\n'.repeat(900)
  const blocks = () => page.evaluate(() => (window.openCodeBot.view === 'blocks' ? window.openCodeBot.workspace.workspace.getTopBlocks(false).length && window.openCodeBot.workspace.workspace.getAllBlocks(false).length : 0))
  const openLink = async (name, text) => {
    await page.evaluate((hash) => { location.hash = hash }, `#share=1.${deflateSync(JSON.stringify({ b: 'codebot', m: 'blocks', f: [[name, text]] })).toString('base64url')}.end`)
    await until(page, () => document.getElementById('modal').open)
    await page.click('#modal button[value="choice:open"]')
    await until(page, (name) => window.openCodeBot.openFile?.path === name, name)
    await page.waitForTimeout(500)
  }
  await put(page, { 'mine.py': long }, 'mine.py')
  check((await blocks()) >= 900, 'their own long program opens as blocks, as it always did')
  await openLink('theirs.py', long)
  check((await blocks()) === 0 && (await python(page)) === long, 'the same one from a link opens as Python')
  await page.evaluate(() => window.openCodeBot._renameEntry('browser', 'theirs.py', 'named.py'))
  await page.evaluate(() => window.openCodeBot._openRef({ store: 'browser', path: 'my_program.py' }))
  await page.evaluate(() => window.openCodeBot._openRef({ store: 'browser', path: 'named.py' }, { view: 'blocks' }))
  check((await blocks()) === 0, 'and again later, under another name')
  await openLink('small.py', 'print(1)\n')
  check((await blocks()) >= 1, 'a small one from a link opens as blocks')
  await page.evaluate(async (long) => {
    const app = window.openCodeBot
    app._toggleView()
    app.workspace.setPythonText((app.pythonEditor.value = long))
    await app._toggleView()
  }, long)
  check((await blocks()) >= 900, 'and is theirs from then on: made long, it still goes to blocks')
  await lin.context.close()
}

console.log('A browser with no room left')
{
  const abe = await person()
  page = await abe.open()
  await settled(page)
  await put(page, { 'robot.py': 'print("MY OWN WORK")\n' }, 'robot.py')
  await page.evaluate(() => {
    const { put } = IDBObjectStore.prototype
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args)
      request.onsuccess = () => this.transaction.abort()
      return request
    }
    window.__room = () => { IDBObjectStore.prototype.put = put }
  })
  await page.evaluate((hash) => { location.hash = hash }, new URL(gameLink).hash)
  await until(page, () => document.getElementById('modal').open)
  await page.click('#modal button[value="choice:open"]')
  check(await until(page, (title) => [...document.querySelectorAll('#toast-stack .toast')].some((x) => x.innerText.includes(title)), en['shared.failedTitle'], 5000), 'it says the project could not be opened')
  await page.evaluate(() => window.__room())
  await page.evaluate(() => window.openCodeBot._save(false))
  const all = await files(page)
  check(all['robot.py'] === 'print("MY OWN WORK")\n' && !Object.keys(all).some((path) => path.startsWith('game')), `the student's own file is as it was, nothing is half made, and saves go on (${Object.keys(all)})`)
  await abe.context.close()
}

console.log('A link that is too much for the page')
for (const [what, text, view = 'blocks', board = 'codebot'] of [
  ['5,000 lines', 'x = 1\n'.repeat(5000)],
  ['2,000 functions', Array.from({ length: 2000 }, (_, i) => `def f${i}():\n    pass\n`).join('')],
  ['a sum of 9,000 parts', `x = ${'1 + '.repeat(9000)}1\n`],
  // Slow only to a pattern that reads the text again from each place in it.
  ['31,000 blank lines', `${'\n'.repeat(31_000)}x = 1\n`],
  ['31,000 blank lines, in Python', `${'\n'.repeat(31_000)}x = 1\n`, 'python'],
  ['29,000 blank lines', `${'\n'.repeat(29_000)}x = 1\n`],
  ['a tuple of 9,000', `x = (${'1,\n'.repeat(9000)})\n`],
  ['a long gap in a line', `from a import b,${' '.repeat(29_000)}c\n`],
  ['a name of 60,000 letters', `from ${'a'.repeat(60_000)}\n`, 'python', 'codeair'],
]) {
  const eve = await person()
  page = await eve.open()
  await settled(page)
  await put(page, { 'robot.py': 'print("MY OWN WORK")\n' }, 'robot.py')
  const json = JSON.stringify({ b: board, m: view === 'python' ? view : 'blocks', f: [['evil.py', text]] })
  const began = Date.now()
  await page.evaluate((hash) => { location.hash = hash }, `#share=1.${deflateSync(json).toString('base64url')}.end`)
  await until(page, () => document.getElementById('modal').open)
  await page.click('#modal button[value="choice:open"]')
  const opened = await until(page, () => window.openCodeBot.openFile?.path === 'evil.py' && window.openCodeBot.workspace.mode === 'text', null, 12000)
  check(opened && (await python(page)) === text, `${what}: it opens as Python, its own program under its own name (${Date.now() - began} ms)`)
  await page.click('#python-editor .cm-content')
  await page.keyboard.press('Control+Home')
  await page.keyboard.type('# mine\n')
  // (Saved a moment after the typing, or once the simulator has changed to the program's board: seconds, in software graphics.)
  let all = {}
  for (let i = 0; i < 40 && !all['evil.py']?.startsWith('# mine\n'); i++) {
    await page.waitForTimeout(500)
    all = await files(page)
  }
  check(all['robot.py'] === 'print("MY OWN WORK")\n' && all['evil.py'] === `# mine\n${text}`, `${what}: what is typed goes to it, and the student's own file is as it was`)
  const again = Date.now()
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction(() => window.openCodeBot?.openFile?.path === 'evil.py')
  await page.waitForTimeout(1000)
  check((await python(page)) === `# mine\n${text}`, `${what}: and a reload shows the same`)
  check(Date.now() - again < 15000, `${what}: without a long wait (${Date.now() - again} ms)`)
  // The switch to blocks, and the marks beside lines with none, do not try either.
  const slowest = await page.evaluate(async () => {
    let worst = 0
    let last = performance.now()
    const timer = setInterval(() => { worst = Math.max(worst, performance.now() - last); last = performance.now() }, 20)
    document.getElementById('btn-view').click()
    await new Promise((resolve) => setTimeout(resolve, 2500))
    clearInterval(timer)
    return Math.round(worst)
  })
  check(slowest < 3000 && (await page.evaluate(() => window.openCodeBot.workspace.mode)) === 'text', `${what}: Blocks says it is too big, and stays in Python (${slowest} ms)`)
  await eve.context.close()
}
await put(sender, { 'uses.py': 'import random, helper\n', 'random.py': 'x = 1\n', 'helper.py': 'y = 1\n' }, 'uses.py')
check(!!(await share(sender)) && (await dialog(sender)).includes(en['share.leftOut'].replace('{files}', 'random.py')), 'a file that cannot go in the link is named in the panel')
await closeDialog(sender)

// ------------------------------------------------------ work done in a mission
console.log('Work in a pack from a file')
const pack = JSON.parse(fs.readFileSync('public/learn/packs/CTE.json', 'utf8'))
pack.id = 'MINE'
await sender.evaluate(async (text) => {
  const { learn } = window.openCodeBot
  await learn.library.add(text)
  await learn.open('MINE')
}, JSON.stringify(pack))
await sender.waitForTimeout(500)
await closeDialog(sender)
await put(sender, { 'work.py': '# Step 1: from the lesson\nimport lights\n', 'lights.py': 'x = 1\n' }, 'work.py')
const packLink = await share(sender)
await closeDialog(sender)
const held = JSON.parse(unpack(packLink))
check(Object.keys(held).sort().join() === 'b,f,m' && held.m === 'blocks' && held.b === 'codebot', `the link says the board and the view, and has no field for more (${Object.keys(held)})`)
check(JSON.stringify(held.f) === JSON.stringify([['work.py', await python(sender)], ['lights.py', 'x = 1\n']]), `and holds the code alone, by its file names (${JSON.stringify(held.f)})`)
const dee = await person()
page = await dee.open(packLink)
await until(page, () => document.getElementById('modal').open)
await page.click('#modal button[value="choice:open"]')
check(await until(page, () => window.openCodeBot.openFile?.path === 'work/work.py'), 'it opens for another person')
check(await page.evaluate(async () => !window.openCodeBot.learn.isOpen && !(await window.openCodeBot.learn.library.get('MINE').catch(() => null))), 'with no pack, and no lesson open')

await browser.close()
server?.close()
if (problems.length) {
  console.log(`\n${problems.length} problem(s):\n${problems.map((p) => `- ${p}`).join('\n')}`)
  process.exit(1)
}
console.log('\nAll good.')
