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
async function person({ board = 'codebot', welcome = false, viewport = { width: 1280, height: 800 }, phone = false } = {}) {
  const context = await browser.newContext({ viewport, acceptDownloads: true, isMobile: phone, hasTouch: phone })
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

/** A person whose browser opens this folder when asked for one; `null`: one that cannot open any. */
async function withFolder(folder, options) {
  const who = await person(options)
  await who.context.addInitScript((folder) => {
    if (!folder) return void delete window.showDirectoryPicker
    window.showDirectoryPicker = async () => {
      window.__picked = (window.__picked || 0) + 1
      if (window.__cancel) throw new DOMException('cancelled', 'AbortError')
      return (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true })
    }
  }, folder)
  return who
}
/** Every file in the folder on the computer. */
const onDisk = (page, folder) => page.evaluate(async (folder) => {
  const all = {}
  const walk = async (dir, at) => { for await (const [n, e] of dir.entries()) e.kind === 'directory' ? await walk(e, `${at}${n}/`) : (all[at + n] = await (await e.getFile()).text()) }
  await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true }), '')
  return all
}, folder)
const offer = (page) => page.evaluate(() => { const n = document.querySelector('.toast-notice'); return n && { text: n.innerText, buttons: [...n.querySelectorAll('button')].map((b) => b.textContent) } })
const pressOffer = (page, n) => page.click(`.toast-notice .toast-actions button:nth-child(${n})`)
const openLink = async (page, link) => {
  await page.evaluate((hash) => { location.hash = hash }, new URL(link).hash)
  await until(page, () => document.getElementById('modal').open)
  await page.click('#modal button[value="choice:open"]')
}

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

console.log('Saved in a folder on the computer')
{
  const dora = await withFolder('projects')
  const p = await dora.open()
  await settled(p)
  await openLink(p, gameLink)
  await until(p, () => document.querySelector('.toast-notice'))
  let said = await offer(p)
  check(said?.text.includes('game/game.py') && said.buttons.join() === [en['shared.saveInFolder'], en['shared.notNow']].join(), `it opens in this browser, and a folder is offered (${JSON.stringify(said)})`)
  check(!(await p.evaluate(() => window.__picked)) && (await dialog(p)) === null, 'and nothing is asked')
  await p.evaluate(() => { window.__cancel = true })
  await pressOffer(p, 1)
  await until(p, () => window.__picked === 1)
  await p.waitForTimeout(200)
  check(!!(await offer(p)) && (await openPath(p)) === 'game/game.py', 'no folder chosen: the copy stays open, and the offer too')
  await p.evaluate(() => { window.__cancel = false })
  // A project of that name, with a file of its own, is there already.
  await p.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('projects', { create: true })
    const w = await (await (await dir.getDirectoryHandle('Game', { create: true })).getFileHandle('game.py', { create: true })).createWritable()
    await w.write('# theirs\n')
    await w.close()
  })
  // Changed first: a file it imports, then the program, a moment before.
  await p.evaluate(async () => { await window.openCodeBot._openRef({ store: 'browser', path: 'game/more.py' }) })
  check(!!(await offer(p)), 'it stays while another file of the project is looked at')
  await p.click('#python-editor .cm-content')
  await p.keyboard.press('Control+End')
  await p.keyboard.type('y = 2')
  await p.evaluate(async () => { await window.openCodeBot._openRef({ store: 'browser', path: 'game/game.py' }) })
  await p.click('#python-editor .cm-content')
  await p.keyboard.press('Control+End')
  await p.keyboard.type('# mine now')
  await pressOffer(p, 1)
  check(await until(p, () => window.openCodeBot.openFile?.store === 'folder' && window.openCodeBot.openFile.path === 'game-2/game.py'), 'one press: the project is in the folder, under a name not taken, and open there')
  let disk = await onDisk(p, 'projects')
  check(disk['Game/game.py'] === '# theirs\n', 'the project of that name is as it was')
  check(disk['game-2/game.py'] === `${PY}# mine now` && disk['game-2/more.py'] === 'x = 1\ny = 2' && disk['game-2/helpers.py'] === project.files[1].text && Object.keys(disk).length === 4, `every file of it is there, as last changed (${Object.keys(disk)})`)
  check((await offer(p)) === null, 'the offer is gone')
  await p.click('#python-editor .cm-content')
  await p.keyboard.press('Control+End')
  await p.keyboard.type('!')
  await settled(p)
  await p.waitForTimeout(1500)
  disk = await onDisk(p, 'projects')
  check(disk['game-2/game.py'].endsWith('# mine now!') && (await files(p))['game/game.py'].endsWith('# mine now'), 'what is typed next is saved in the folder, and the copy in this browser stays')

  // The folder is in use now: its name is on the button, and it is not asked for again.
  await openLink(p, await linkOf({ board: 'codebot', view: 'python', files: [{ name: 'solo.py', text: 'x = 1\n' }] }))
  await until(p, () => document.querySelector('.toast-notice'))
  said = await offer(p)
  check(said.buttons[0] === en['shared.saveIn'].replace('{folder}', 'projects'), `a folder in use is named (${said.buttons})`)
  await p.evaluate(() => { window.__write = window.openCodeBot.stores.folder.write; window.openCodeBot.stores.folder.write = async () => { throw new Error('disk full') } })
  await pressOffer(p, 1)
  check(await until(p, () => [...document.querySelectorAll('.toast-detail')].some((x) => x.textContent === 'disk full')), 'a folder that cannot be written says so')
  check(!!(await offer(p)) && (await openPath(p)) === 'solo.py' && !(await onDisk(p, 'projects'))['solo.py'] && (await files(p))['solo.py'] === 'x = 1\n', 'and the copy goes on in this browser')
  await p.evaluate(() => { window.openCodeBot.stores.folder.write = window.__write })
  await pressOffer(p, 1)
  check(await until(p, () => window.openCodeBot.openFile?.store === 'folder' && window.openCodeBot.openFile.path === 'solo.py') && (await onDisk(p, 'projects'))['solo.py'] === 'x = 1\n', 'a program alone goes in as one file')
  check((await p.evaluate(() => window.__picked)) === 2, 'with no folder asked for again')

  await openLink(p, gameLink)
  await until(p, () => document.querySelector('.toast-notice'))
  await pressOffer(p, 2)
  check((await offer(p)) === null && (await p.evaluate(() => window.openCodeBot.openFile.store)) === 'browser' && !(await onDisk(p, 'projects'))['game/game.py'], 'Not now: it stays in this browser')
  await openLink(p, gameLink)
  await until(p, () => document.querySelector('.toast-notice'))
  await p.evaluate(async () => { await window.openCodeBot._openRef({ store: 'folder', path: 'solo.py' }) })
  check((await offer(p)) === null, 'and another file opened takes the offer away')

  // Another folder taken from Files while it is offered: the button names it.
  await openLink(p, gameLink)
  await until(p, () => document.querySelector('.toast-notice'))
  await p.evaluate(async () => {
    window.__first = window.showDirectoryPicker
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('other', { create: true })
    const done = window.openCodeBot._attachFolder(false)
    while (!document.getElementById('modal').open) await new Promise((r) => setTimeout(r, 20))
    document.querySelector('#modal button[value="cancel"]').click()
    await done
  })
  check((await offer(p)).buttons[0] === en['shared.saveIn'].replace('{folder}', 'other'), 'another folder in use: the button names that one')
  // The browser no longer allows it: it is asked again at the press.
  await p.evaluate(() => {
    const proto = FileSystemHandle.prototype
    window.__asks = 0
    window.__answer = 'denied'
    proto.queryPermission = async () => (window.__answer === 'granted' ? 'granted' : 'prompt')
    proto.requestPermission = async () => (window.__asks++, window.__answer)
  })
  await pressOffer(p, 1)
  check(await until(p, (words) => [...document.querySelectorAll('.toast-detail')].some((x) => x.textContent === words), en['shared.notAllowed'].replace('{folder}', 'other')) && (await p.evaluate(() => window.__asks)) === 1 && !!(await offer(p)), 'a folder no longer allowed: the browser asks, and No is said back')
  // Another tab becomes the one that edits while the browser asks.
  await p.evaluate(() => { FileSystemHandle.prototype.requestPermission = async () => { window.openCodeBot._setReadOnly(true); return 'granted' } })
  await pressOffer(p, 1)
  await p.waitForTimeout(500)
  check(Object.keys(await onDisk(p, 'other')).length === 0 && (await openPath(p)).startsWith('game'), 'another tab edits by then: nothing is written')
  await p.evaluate(() => { window.openCodeBot._setReadOnly(false); window.__answer = 'granted' })
  await pressOffer(p, 1)
  check(await until(p, () => window.openCodeBot.openFile?.store === 'folder' && window.openCodeBot.openFile.folder === 'other') && !!(await onDisk(p, 'other'))['game/helpers.py'], 'allowed, it is saved in the folder the button names')
  // What this browser remembers of the folder is gone, or another tab's: the one in use here is still the one.
  await openLink(p, gameLink)
  await until(p, () => document.querySelector('.toast-notice'))
  const tab = await dora.open()
  await tab.evaluate(() => window.openCodeBot.stores.folder.pickFolder())
  await tab.close()
  const had = Object.keys(await onDisk(p, 'projects')).length
  await pressOffer(p, 1)
  check(await until(p, () => window.openCodeBot.openFile?.store === 'folder' && window.openCodeBot.openFile.path === 'game-2/game.py') && !!(await onDisk(p, 'other'))['game-2/game.py'] && Object.keys(await onDisk(p, 'projects')).length === had, 'another tab took another folder: it goes in the one the button names')
  await p.evaluate(() => { window.showDirectoryPicker = window.__first; return window.openCodeBot.stores.folder.pickFolder() })

  // A new visit: the folder used before is named, and only has to be allowed.
  await p.reload({ waitUntil: 'networkidle' })
  await p.waitForFunction(() => !!window.openCodeBot)
  await openLink(p, gameLink)
  await until(p, () => document.querySelector('.toast-notice'))
  check((await offer(p)).buttons[0] === en['shared.saveIn'].replace('{folder}', 'projects'), 'on a new visit, the folder used before is named')
  await pressOffer(p, 1)
  check(await until(p, () => window.openCodeBot.openFile?.store === 'folder' && window.openCodeBot.openFile.path === 'game-3/game.py') && !(await p.evaluate(() => window.__picked)), 'and one press saves it there')
  await dora.context.close()

  const fay = await withFolder(`Robotics Club Programs ${'2027'.repeat(12)}`, { viewport: { width: 390, height: 780 } })
  const r = await fay.open()
  await settled(r)
  await r.evaluate(() => window.openCodeBot.stores.folder.pickFolder())
  await openLink(r, gameLink)
  await until(r, () => document.querySelector('.toast-notice'))
  check(await r.evaluate(() => { const n = document.querySelector('.toast-notice').getBoundingClientRect(); return n.left >= 0 && n.right <= innerWidth && [...document.querySelectorAll('.toast-notice button')].every((b) => b.getBoundingClientRect().right <= n.right && b.scrollWidth <= b.clientWidth && b.scrollHeight <= b.clientHeight) }), 'on a phone, a folder with a long name fits')
  await fay.context.close()

  for (const [what, folder, options] of [
    ['a browser that cannot open a folder', null, {}],
    ['a phone whose browser can', 'projects', { phone: true, viewport: { width: 390, height: 780 } }],
  ]) {
    const eli = await withFolder(folder, options)
    const q = await eli.open()
    await settled(q)
    await openLink(q, gameLink)
    check(await until(q, (words) => [...document.querySelectorAll('.toast')].some((x) => x.innerText.includes(words)), en['shared.openedDetail'].replace('{file}', 'game/game.py')) && !(await offer(q)) && (await q.evaluate(() => 'showDirectoryPicker' in window)) === !!folder, `${what} says where the copy is, and offers none`)
    await eli.context.close()
  }
}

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
