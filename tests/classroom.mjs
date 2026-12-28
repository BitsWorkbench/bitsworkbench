/**
 * A class, against the tests' own class service (fixtures/classroom-server.mjs)
 * and the app built with its address (fixtures/classroom-build.mjs): nothing
 * goes to the class before a join; a wrong code, then joining by name; a PIN,
 * wrong then right; My class with its assignments and feedback; class files
 * saved on a pause and on Run, under the write limit; progress from the class
 * joined into the computer's (a goal met stays met) and kept apart from the
 * student's own; a Firia pack fetched once, then by its ETag; a raised hand;
 * writes kept offline and after the session lapses, sent once back; old work
 * never saved over newer work, even a save landing just before it; and on a
 * shared computer, no name remembered and nothing of one student's left for
 * the next. Run after `npm run build`.
 */
import assert from 'node:assert/strict'
import { inflateSync } from 'node:zlib'
import { chromium } from 'playwright'
import { makeLink } from '../src/share/link.js'
import en from '../src/i18n/en.js'
import { mergeGoals } from '../src/classroom/goals.js'
import { startClassroom, CODE } from './fixtures/classroom-server.mjs'
import { configuredApp, CLASS_PORT } from './fixtures/classroom-build.mjs'

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

// ------------------------------------------------------------ goals, joined
console.log('goals')
assert.deepEqual(mergeGoals([true, false], [false, true]), [true, true])
assert.deepEqual(mergeGoals([true], [false, false, true]), [true, false, true])
assert.deepEqual(mergeGoals(['s1'], ['s2', '$done']), ['s1', 's2', '$done'])
assert.deepEqual(mergeGoals(null, [false]), [false])
check(true, 'a goal met in either place stays met; journey steps join as a set')

const fake = await startClassroom({ port: CLASS_PORT })
const app = await configuredApp()
const CLASS_ORIGIN = new URL(fake.base).origin
const APP_ORIGIN = new URL(app.url).origin

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const elsewhere = new Set()
context.on('request', (req) => {
  const url = req.url()
  if (/^(data|blob):/.test(url)) return
  const o = new URL(url).origin
  if (o !== APP_ORIGIN && o !== CLASS_ORIGIN) elsewhere.add(url)
})
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))

const until = (fn, arg, timeout = 15000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false)
const untilNode = async (fn, timeout = 15000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (fn()) return true
  return false
}
const work = (who, path) => fake.state.work[who]?.[path]?.text

await page.goto(`${app.url}?device=loopback&board=codebot`, { waitUntil: 'networkidle' })
await page.evaluate(async () => {
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.packs.v1', 'all') // every pack opens (src/learn/open-packs.js)
  localStorage.setItem('opencodebot.device.v1', 'codebot')
  for (const db of ['opencodebot-learn', 'opencodebot-classroom', 'opencodebot-browser-files']) {
    await new Promise((r) => { const q = indexedDB.deleteDatabase(db); q.onsuccess = q.onerror = q.onblocked = r })
  }
})
await page.reload({ waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot?.classroom)

// ------------------------------------------------------------ before a join: nothing goes to the class
console.log('joining')
await page.click('#btn-learn')
await page.waitForSelector('#class-section [data-class-join]')
await page.evaluate(() => window.openCodeBot._toggleFiles(true))
await page.waitForSelector('#files-panel [data-act="join-class"]')
await page.evaluate(() => window.openCodeBot._toggleFiles(false))
check(fake.state.requests.length === 0, 'Learn and the files panel offer Join, and nothing has gone to the class')

await page.click('#class-section [data-class-join]')
await page.waitForSelector('#class-dialog[open] #class-code')
check(!(await page.isChecked('#class-shared')), 'not a Chromebook: not marked a shared computer')
await page.fill('#class-code', 'NOPE-0000')
await page.click('#class-dialog button[type="submit"]')
await until((msg) => document.querySelector('#class-dialog .class-problem')?.textContent === msg, en['classroom.error.door_closed'])
check((await page.textContent('#class-dialog .class-problem')) === en['classroom.error.door_closed'], 'a wrong code says so, in words')

await page.fill('#class-code', CODE)
await page.click('#class-dialog button[type="submit"]')
await page.waitForSelector('#class-dialog .class-name')
check((await page.$$eval('#class-dialog .class-name', (bs) => bs.map((b) => b.textContent))).join('|') === 'Ana R.|Ben T.', 'the code opens the class list')
await page.click('#class-dialog .class-name:has-text("Ana R.")')
check(await until(() => window.openCodeBot.classroom.joined), 'a name with no PIN joins at once')
check(fake.state.requests.every((r) => r.origin === APP_ORIGIN), 'every class request comes from the app')

// (My class is drawn again as the join ends, its list empty for a moment: wait for the whole of it.)
check(await until(() => document.querySelectorAll('#class-section .class-assignment').length === 2), 'My class lists the two assignments')
check(await until(() => document.querySelector('#class-section .class-feedback')?.textContent.includes('Bright work!')), 'and the feedback returned')
check((await page.textContent('#class-title')).includes('Room 12'), "and the class's name")

// ------------------------------------------------------------ class files
console.log('class files')
await page.click('#btn-learn-close')
await page.evaluate(() => window.openCodeBot._toggleFiles(true))
await page.waitForSelector('.files-section[data-store="class"]')
await page.click('.files-section[data-store="class"] .files-head [data-act="new-file"]')
await page.fill('#files-name', 'robot')
await page.keyboard.press('Enter')
await until(() => window.openCodeBot.openFile?.store === 'class' && window.openCodeBot.openFile.path === 'robot.py')
check(await page.evaluate(() => !document.querySelector('.files-section[data-store="class"] [data-act="delete"]')), 'a class file has no rename or delete')
await page.click('#btn-view')
await page.click('#python-editor .cm-content')
await page.keyboard.type('print("hello class")\n')
check(await untilNode(() => work('s-ana', 'robot.py')?.includes('hello class')), 'a pause in typing saves to the class')
await page.click('#btn-share')
await until(() => document.getElementById('modal').open)
const link = await page.evaluate(() => document.querySelector('.share-link')?.value)
const sent = JSON.parse(inflateSync(Buffer.from(/#share=1\.([\w-]+)\.end$/.exec(link)[1], 'base64url')).toString())
check(Object.keys(sent).sort().join() === 'b,f,m' && sent.f.length === 1 && sent.f[0][0] === 'robot.py' && sent.f[0][1].includes('hello class'), 'a class file is shared as its code, by its own name')
check(!/Ana|Room 12|s-ana|a-1|a-2|Lights, our way/.test(link + JSON.stringify(sent)), 'and nothing in the link says which class or student')
await page.evaluate(() => document.getElementById('modal').close())
// A shared program opened here is the student's own file: the class's stays as it was.
const classWork = work('s-ana', 'robot.py')
await page.waitForTimeout(300) // the panel is put away
const other = await makeLink('http://x/', { board: 'codebot', view: 'python', files: [{ name: 'robot.py', text: 'print("from a friend")\n' }] })
await page.evaluate((hash) => { location.hash = hash }, new URL(other).hash)
await page.click('#modal button[value="choice:open"]')
check(await until(() => window.openCodeBot.openFile?.store === 'browser' && window.openCodeBot._currentPython().includes('from a friend')), 'a shared robot.py opens in this browser, not in the class')
await page.waitForTimeout(1500)
check(work('s-ana', 'robot.py') === classWork, "and the class's robot.py is untouched")
await page.evaluate(() => window.openCodeBot._openRef({ store: 'class', folder: window.openCodeBot.classroom.who, path: 'robot.py' }))
await until(() => window.openCodeBot.openFile?.store === 'class')

await page.click('#btn-conn')
await page.click('#btn-connect')
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready')
await page.click('#python-editor .cm-content')
await page.keyboard.press('Control+End')
await page.keyboard.type('x = 2\n')
await page.waitForTimeout(900) // the editor's own save, then Run
const before = Date.now()
await page.click('#btn-run')
check(await untilNode(() => work('s-ana', 'robot.py')?.includes('x = 2'), 3000) && Date.now() - before < 3000, 'Run sends class work at once')
await page.click('#btn-stop').catch(() => {})

// Files saved into a folder from another computer while this page is open: in the panel once the folder is opened, and on the board at a Run.
const inFolder = () => page.$$eval('.files-section[data-store="class"] .files-item[data-path^="proj/"]', (bs) => bs.map((b) => b.dataset.path).join())
await page.evaluate(() => window.openCodeBot.stores.class.write('proj/main.py', 'import helper\nprint(helper.N)\n'))
await page.evaluate(() => window.openCodeBot._renderFiles())
await page.waitForSelector('.files-section[data-store="class"] .files-item[data-path="proj"]')
fake.state.saveElsewhere('s-ana', 'proj/helper.py', 'N = 1\n')
await page.click('.files-section[data-store="class"] .files-item[data-path="proj"]')
check(await until(() => !!document.querySelector('.files-item[data-path="proj/helper.py"]')), `a file saved into a folder from another computer is there when the folder is opened (${await inFolder()})`)
const lists = fake.state.calls('list_work').length
await page.evaluate(() => window.openCodeBot._renderFiles())
await until(() => !!document.querySelector('.files-item[data-path="proj/helper.py"]'))
const asked = fake.state.calls('list_work').length - lists
check(asked === 1, `the panel drawn again with a folder open asks the class for its list once (${asked})`)
await page.evaluate(() => window.openCodeBot._openRef({ store: 'class', path: 'proj/main.py' }))
await page.evaluate(() => window.openCodeBot._opening)
// The program now imports a file this page has not heard of.
fake.state.saveElsewhere('s-ana', 'proj/extra.py', 'M = 2\n')
await page.click('#python-editor .cm-content')
await page.keyboard.press('Control+End')
await page.keyboard.type('import extra\n')
await page.evaluate(() => window.openCodeBot._run())
check(await page.evaluate(() => window.openCodeBot.device.board.files['extra.py'] === 'M = 2\n'), 'and Run puts one the program imports on the board')
await page.evaluate(() => window.openCodeBot._stop())
// The class takes the request for its list and never answers: a Run and an opened folder go on with what the page knows.
await page.route('**/call/list_work', () => {})
fake.state.saveElsewhere('s-ana', 'proj/unheard.py', 'K = 3\n')
await page.keyboard.type('import unheard\n')
const hung = await page.evaluate(async (title) => {
  const app = window.openCodeBot
  document.querySelectorAll('.toast').forEach((e) => e.remove())
  const within = (work) => Promise.race([work.then(() => true), new Promise((r) => setTimeout(r, 12000, false))])
  const [ran, names] = await Promise.all([within(app._run()), Promise.race([app.stores.class.list('proj').then((es) => es.map((e) => e.name).join()), new Promise((r) => setTimeout(r, 12000, 'no answer'))])])
  return { ran, names, main: !!app.device.board.files['main.py']?.includes('import unheard'), said: [...document.querySelectorAll('.toast-title')].some((e) => e.textContent === title) }
}, en['run.someUnreadTitle'])
check(hung.ran && hung.main && hung.names === 'extra.py,helper.py,main.py', `the class never answering for its list: Run goes on, and the folder shows the files known (${JSON.stringify(hung)})`)
check(hung.said, 'and it says a file the program imports may not have been copied')
// Nor for anything else: what the program imports goes as this page last read it.
await page.unrouteAll()
await page.evaluate(() => window.openCodeBot.stores.class.list('proj')) // unheard.py is known now, and not read
await page.route('**/client/v1/**', () => {})
const silent = await page.evaluate(async (title) => {
  const app = window.openCodeBot
  await app._stop()
  const board = app.device.board
  app.copiedFiles.forget(`${app.device.kind}:${app.device.targetId}`)
  delete board.files['extra.py']
  document.querySelectorAll('.toast').forEach((e) => e.remove())
  const t = performance.now()
  const ran = await Promise.race([app._run().then(() => true), new Promise((r) => setTimeout(r, 30000, false))])
  return { ran, extra: board.files['extra.py'] === 'M = 2\n', said: [...document.querySelectorAll('.toast-title')].some((e) => e.textContent === title), seconds: Math.round((performance.now() - t) / 1000) }
}, en['run.someUnreadTitle'])
check(silent.ran && silent.extra && silent.said, `the class answering nothing at all: Run goes on with the files as last read, one never read or not, and says so (${JSON.stringify(silent)})`)
await page.unrouteAll()
// Run pressed again while the class is slow to answer: the program starts once. Stop gives that Run up, and the next one runs.
const starts = await page.evaluate(async () => {
  const app = window.openCodeBot
  await app._stop()
  window.__starts = []
  app.device.run = async (code) => void window.__starts.push(code)
  return app.device.state
})
await page.route('**/call/list_work', async (r) => (await new Promise((done) => setTimeout(done, 2500)), r.continue()))
await page.click('#btn-run')
await page.waitForTimeout(700)
const busy = await page.getAttribute('#btn-run', 'aria-disabled')
await page.click('#btn-run', { force: true })
await page.keyboard.press('Control+Enter')
await page.waitForTimeout(6000)
const once = await page.evaluate(() => window.__starts.length)
check(starts === 'ready' && busy === 'true' && once === 1, `Run pressed three times while the class is slow: the button shows it is getting ready (${busy}), and the program starts once (${once})`)
check((await page.getAttribute('#btn-run', 'aria-disabled')) === 'false', 'and Run can be pressed again')
await page.evaluate(() => (window.__starts.length = 0))
await page.unroute('**/call/list_work')
await page.route('**/call/list_work', async (r) => (await new Promise((done) => setTimeout(done, 4000)), r.continue()))
const early = []
for (const giveUp of [() => page.click('#btn-stop', { timeout: 3000 }), () => page.keyboard.press('Escape')]) {
  await page.click('#btn-run')
  early.push(await page.isVisible('#btn-stop')) // not at once: a second press of Run would land on it
  await page.waitForTimeout(1300)
  await page.focus('#btn-run')
  await giveUp()
  early.push(await page.isVisible('#btn-stop'), await page.getAttribute('#btn-run', 'aria-disabled'))
  await page.waitForTimeout(4500)
}
check(early.join() === 'false,false,false,false,false,false', `Stop shows beside Run only while a Run is long getting ready, and goes with it (${early})`)
const givenUp = await page.evaluate(() => window.__starts.length)
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready')
await page.click('#btn-run')
await page.waitForTimeout(5500)
const after = await page.evaluate(() => window.__starts.length)
check(givenUp === 0 && after === 1, `Stop, or Escape, while a Run is getting ready: it does not start (${givenUp}), and the next Run does (${after})`)
// A program that imports only the board's own modules does not wait for the class.
const own = await page.evaluate(async () => {
  const app = window.openCodeBot
  await app._openRef({ store: 'class', path: 'robot.py' })
  await app._opening
  window.__starts.length = 0
  const t = performance.now()
  await app._run()
  const ms = Math.round(performance.now() - t)
  const n = window.__starts.length
  delete app.device.run
  return { ms, n }
})
check(own.n === 1 && own.ms < 2000, `a program that imports no file of the student's starts without waiting for the class (${JSON.stringify(own)})`)
await page.unrouteAll()
await page.evaluate(() => window.openCodeBot._openRef({ store: 'class', path: 'proj/main.py' }))
// A first save lands, its version is never read back, and the page is opened again with the list not coming: New file does not go over it.
await page.route('**/call/get_work', (r) => r.abort())
await page.evaluate(() => window.openCodeBot.stores.class.write('proj/first.py', 'mine = 1\n'))
await page.evaluate(() => window.openCodeBot.classroom.flush())
await untilNode(() => work('s-ana', 'proj/first.py') === 'mine = 1\n')
await page.waitForFunction(async () => (await window.openCodeBot.classroom.pending()).length === 0, null, { polling: 200 })
const unseen = await page.evaluate(() => window.openCodeBot.classroom.seenOf('proj/first.py'))
await page.unrouteAll()
await page.route('**/call/list_work', (r) => r.abort())
const again = await page.evaluate(async () => {
  window.openCodeBot.stores.class._reset(window.openCodeBot.classroom.who) // as the page opened again
  return window.openCodeBot._createEntry('class', 'proj/first.py', 'file')
})
// One sent and refused is not there once the class's list says so: its name can be used.
await page.unrouteAll()
const refusedName = await page.evaluate(async () => {
  window.openCodeBot.classroom._sent('proj/refused.py', 'x')
  return window.openCodeBot.stores.class.exists('proj/refused.py')
})
check(refusedName === false, `a file sent and not kept is not there once the class's list has come (${refusedName})`)
// A save that arrives after the page's list came, its version not read back: the class is asked again, and New file does not go over it.
await page.evaluate(() => window.openCodeBot.stores.class.list('proj'))
fake.state.saveElsewhere('s-ana', 'proj/since.py', 'mine = 2\n')
const since = await page.evaluate(() => {
  window.openCodeBot.classroom._sent('proj/since.py', 'mine = 2\n')
  return window.openCodeBot._createEntry('class', 'proj/since.py', 'file')
})
await page.evaluate(() => window.openCodeBot.classroom.flush())
check(!!since && work('s-ana', 'proj/since.py') === 'mine = 2\n', `nor over one that arrived after the class's list did (${since}; ${JSON.stringify(work('s-ana', 'proj/since.py'))})`)
// Nor is a name every object has taken for a file that is there.
const plain = await page.evaluate(() => window.openCodeBot.stores.class.exists('constructor'))
await page.unrouteAll()
await page.evaluate(() => window.openCodeBot.classroom.flush())
await page.waitForTimeout(500)
check(unseen === null && !!again && work('s-ana', 'proj/first.py') === 'mine = 1\n', `a new file never goes over a first save whose version was not read back (${unseen}; ${again}; ${JSON.stringify(work('s-ana', 'proj/first.py'))})`)
check(plain === false, `a file called constructor is not there until it is saved (${plain})`)
// A page with no list yet: New file never goes over a file the class holds, however late its list is, or if it never comes.
fake.state.saveElsewhere('s-ana', 'proj/held.py', 'held = 1\n')
const newFile = (path) => page.evaluate(async (path) => {
  window.openCodeBot.stores.class._reset(window.openCodeBot.classroom.who) // as the page opened again
  return window.openCodeBot._createEntry('class', path, 'file')
}, path)
await page.route('**/call/list_work', async (r) => (await new Promise((done) => setTimeout(done, 6500)), r.continue()))
const slow = await newFile('proj/held.py')
await page.unrouteAll()
await page.route('**/call/list_work', (r) => r.abort())
const never = await newFile('proj/extra.py') // this computer has read it
await page.unrouteAll()
await page.evaluate(() => window.openCodeBot.classroom.flush())
check(!!slow && !!never && work('s-ana', 'proj/held.py') === 'held = 1\n' && work('s-ana', 'proj/extra.py') === 'M = 2\n', `a new file never takes the place of one in the class, its list late or not coming (${slow}; ${never})`)
await page.evaluate(() => window.openCodeBot._stop())
await page.evaluate(() => window.openCodeBot._openRef({ store: 'class', path: 'robot.py' }))

// A burst of typing is one write, not one a key.
const saves = fake.state.calls('save_work').length
await page.click('#python-editor .cm-content')
await page.keyboard.press('Control+End')
for (let i = 0; i < 30; i++) await page.keyboard.type(`y${i} = ${i}\n`, { delay: 20 })
check(await untilNode(() => work('s-ana', 'robot.py')?.includes('y29 = 29')), 'thirty lines typed reach the class')
const burst = fake.state.calls('save_work').length - saves
check(burst <= 3 && fake.state.refused.length === 0, `under the write limit: ${burst} saves for the typing, none refused`)

// ------------------------------------------------------------ progress
console.log('progress')
fake.state.progress['s-ana'] = { 'T1CLS/T1CLS_B_1': { goals: [true, false], done: false, attempts: 1 } }
fake.state.place['s-ana'] = { T1CLS: { mission: 'T1CLS_B', step: 1 } }
await page.evaluate(() => window.openCodeBot.learn.library.setGoals('T1CLS', 'T1CLS_B_1', [false, true], { quiet: true }))
await page.click('#btn-learn')
await page.click('#class-section .class-assignment:has-text("Lights, our way")')
await page.waitForFunction(() => document.querySelector('#learn-pane .learn-pack-title')?.textContent === 'Our pack')
const lib = await page.evaluate(async () => {
  const l = window.openCodeBot.learn.library
  const scoped = await l.goals('T1CLS', 'T1CLS_B_1')
  const place = await l.place('T1CLS')
  const scope = l.scopeOf
  l.scopeOf = () => ''
  const own = await l.goals('T1CLS', 'T1CLS_B_1')
  l.scopeOf = scope
  return { scoped, place, own }
})
check(JSON.stringify(lib.scoped) === '[true,true]', "the class's progress joins the computer's: a goal met in either stays met")
check(lib.place?.mission === 1 && lib.place.step === 1, "the class's place opens the pack where the student was")
check(lib.own.length === 0, "the class's progress is kept apart from the student's own")
await page.evaluate(() => window.openCodeBot.learn.library.setGoals('T1CLS', 'T1CLS_B_2', [true, true]))
check(await untilNode(() => fake.state.progress['s-ana']['T1CLS/T1CLS_B_2']?.done === true), 'a goal met goes to the class, done when all are')

await page.evaluate(() => window.openCodeBot.learn.close())
await page.click('#btn-learn')
await page.click('#class-section .class-assignment:has-text("A Firia pack")')
await page.waitForFunction(() => document.querySelector('#learn-pane .learn-pack-title')?.textContent === 'Paid test pack')
check(await page.evaluate(async () => (await window.openCodeBot.learn.library.get('TESTP')).missions.map((m) => (m.locked ? 'locked' : m.paid ? 'paid' : 'free')).join() === 'free,paid,locked,locked'), "a Firia pack's sampler and its first paid mission come from the class; the rest wait, locked")
await page.click('#btn-learn')
await page.click('#class-section .class-assignment:has-text("A Firia pack")')
await page.waitForTimeout(800)
const reads = fake.state.packReads.map((r) => `${r.part}:${r.status}`).join(' ')
check(reads === 'sampler:200 index:200 TESTP_B:200 sampler:304 index:304 TESTP_C:403', `opened again, each is asked for by its ETag, a mission kept as the index names it not at all, and the next one not open yet: ${reads}`)

await page.click('#btn-learn')
await page.click('#class-section [data-class-hand]')
check(await untilNode(() => fake.state.hands.length === 1 && fake.state.hands[0].assignment_id === 'a-2'), 'Raise hand reaches the teacher, with the assignment open')
await page.click('#class-section [data-class-hand]')
check(await untilNode(() => fake.state.hands.every((h) => h.cleared)), 'and Lower hand lowers it')
await page.click('#btn-learn-close')

// ------------------------------------------------------------ offline, and a session that lapses
console.log('the outbox')
await context.setOffline(true)
await page.evaluate(() => window.openCodeBot.stores.class.write('offline.py', 'print("from the bus")\n'))
await page.waitForTimeout(5500)
const waiting = await page.evaluate(async () => (await window.openCodeBot.classroom.pending()).length)
check(waiting === 1 && !work('s-ana', 'offline.py'), 'offline, a save waits on this computer')
check((await page.evaluate(() => window.openCodeBot.stores.class.read('offline.py'))).includes('from the bus'), 'and reads back while it waits')
await context.setOffline(false)
check(await untilNode(() => work('s-ana', 'offline.py')?.includes('from the bus')), 'back online, it is sent')

// Old work waiting here never overwrites newer work saved on another computer: both are kept.
fake.state.saveElsewhere('s-ana', 'both.py', 'first = 1\n')
await page.evaluate(() => window.openCodeBot.stores.class.read('both.py'))
await context.setOffline(true)
await page.evaluate(() => window.openCodeBot.stores.class.write('both.py', 'from = "this computer"\n'))
fake.state.saveElsewhere('s-ana', 'both.py', 'from = "the other computer"\n')
await context.setOffline(false)
const copy = 'both (from this computer).py'
check(await untilNode(() => work('s-ana', copy) === 'from = "this computer"\n'), 'old work sent late is kept beside the newer copy, under a new name')
check(work('s-ana', 'both.py') === 'from = "the other computer"\n', 'and the newer work saved elsewhere is untouched')
check(await until((msg) => [...document.querySelectorAll('.toast-title')].some((e) => e.textContent === msg), (en['classroom.keptBoth'] ?? '').replace('{copy}', copy)), 'the student is told, in words')
// Sent once more after that: no copy of a copy, and the server's newer text still stands.
await page.evaluate(() => window.openCodeBot.classroom.flush())
await page.waitForTimeout(500)
check(Object.keys(fake.state.work['s-ana']).filter((p) => p.startsWith('both')).length === 2, 'one copy, not more')
// A save after reading the newer copy goes over it, as an ordinary save.
await page.evaluate(() => window.openCodeBot.stores.class.read('both.py'))
await page.evaluate(() => window.openCodeBot.stores.class.write('both.py', 'merged = True\n'))
await page.evaluate(() => window.openCodeBot.classroom.flush())
check(await untilNode(() => work('s-ana', 'both.py') === 'merged = True\n'), 'once this computer has read the newer work, saving over it is an ordinary save')

// A save from another computer landing just before this one arrives (after this computer last read the file) is caught too.
fake.state.saveElsewhere('s-ana', 'race.py', 'a = 1\n')
await page.evaluate(() => window.openCodeBot.stores.class.read('race.py'))
fake.state.beforeSave = (who, path) => path === 'race.py' && !!fake.state.saveElsewhere(who, path, 'b = "the other computer"\n')
await page.evaluate(() => window.openCodeBot.stores.class.write('race.py', 'c = "this computer"\n'))
await page.evaluate(() => window.openCodeBot.classroom.flush())
check(await untilNode(() => work('s-ana', 'race (from this computer).py') === 'c = "this computer"\n') && work('s-ana', 'race.py') === 'b = "the other computer"\n', 'a save from another computer arriving between the read and the save is kept, and this one goes beside it')
check(fake.state.calls('save_work').every((r) => 'base' in (r.params ?? {})), 'every save names the version it goes over')

fake.state.expire()
await page.evaluate(() => window.openCodeBot.stores.class.write('later.py', 'v = 1\n'))
check(await until(() => window.openCodeBot.classroom.lapsed), 'a session that ran out lapses')
await page.evaluate(() => window.openCodeBot.stores.class.write('later.py', 'v = 2\n'))
await page.evaluate(() => window.openCodeBot.learn.library.setGoals('T1CLS', 'T1CLS_A_1', [true, false]))
check(!work('s-ana', 'later.py'), 'nothing is sent without a session')
await page.click('#btn-learn')
await page.click('#class-section [data-class-join="again"]')
await page.waitForSelector('#class-dialog .class-name')
check((await page.textContent('#class-dialog .class-name')).includes('Ana R.') && (await page.textContent('#class-dialog .class-name')) === en['classroom.thatsMe'].replace('{name}', 'Ana R.'), 'on a computer that is not shared, the name is remembered, first')
await page.click('#class-dialog .class-name')
check(await untilNode(() => work('s-ana', 'later.py') === 'v = 2\n' && fake.state.progress['s-ana']['T1CLS/T1CLS_A_1']), 'joined again, what waited is sent, the latest text')
check(await until(async () => (await window.openCodeBot.classroom.pending()).length === 0), 'and nothing is left waiting')
const laterSaves = fake.state.requests.filter((r) => r.endpoint === 'save_work' && r.params?.path === 'later.py' && fake.state.sessions.has(r.token))
check(laterSaves.length === 1, `sent once: ${laterSaves.length}`)

// ------------------------------------------------------------ leaving; a PIN; a shared computer
console.log('a shared computer')
await page.click('#btn-learn-close')
await page.waitForFunction(() => document.getElementById('learn-drawer').hidden)
await page.evaluate(() => window.openCodeBot._openRef({ store: 'class', path: 'robot.py' }))
await page.click('#btn-learn')
await page.click('#class-section [data-class-leave]')
await page.click('#modal button[value="ok"]')
check(await until(() => !window.openCodeBot.classroom.session), 'Leave class signs out')
check(await until(() => window.openCodeBot.openFile.store === 'browser' && !window.openCodeBot._currentPython().includes('hello class')), 'the class file closes, and its work leaves the screen')

await page.click('#class-section [data-class-join="new"]')
await page.waitForSelector('#class-dialog #class-code')
await page.check('#class-shared')
await page.fill('#class-code', CODE)
await page.click('#class-dialog button[type="submit"]')
await page.click('#class-dialog .class-name:has-text("Ben T.")')
await page.waitForSelector('#class-pin')
await page.fill('#class-pin', '1111')
await page.click('#class-dialog button[type="submit"]')
await until((msg) => document.querySelector('#class-dialog .class-problem')?.textContent === msg, en['classroom.error.pin_wrong'])
check((await page.textContent('#class-dialog .class-problem')) === en['classroom.error.pin_wrong'], 'a wrong PIN says so')
await page.fill('#class-pin', '4321')
await page.click('#class-dialog button[type="submit"]')
check(await until(() => window.openCodeBot.classroom.joined && window.openCodeBot.classroom.who === 's-ben'), 'the right PIN joins')
// (The class's packs come with its assignments, a moment after the join: until then a goal is not known to be the class's.)
await until(() => window.openCodeBot.classroom.session.packs.includes('T1CLS'))
check(await page.evaluate(() => JSON.parse(localStorage.getItem('opencodebot.classroom.v1')).subject === null), 'on a shared computer, no name is remembered')
const benFiles = await page.evaluate(async () => (await window.openCodeBot.stores.class.list('')).map((e) => e.name))
check(!benFiles.includes('robot.py') && !benFiles.includes('later.py'), "one student never sees another's class files")
check((await page.evaluate(() => window.openCodeBot.learn.library.goals('T1CLS', 'T1CLS_B_1'))).length === 0, "nor their progress")
await page.evaluate(() => window.openCodeBot.learn.library.setGoals('T1CLS', 'T1CLS_A_2', [true, true]))
check(await untilNode(() => fake.state.progress['s-ben']?.['T1CLS/T1CLS_A_2']), "Ben's goal goes to Ben")
if ((await page.getAttribute('#learn-drawer', 'data-open')) !== 'true') await page.click('#btn-learn')
await page.click('#class-section [data-class-leave]')
await page.click('#modal button[value="ok"]')
await until(() => !window.openCodeBot.classroom.session)
const kept = await page.evaluate(() => new Promise((resolve) => {
  const open = indexedDB.open('opencodebot-learn')
  open.onsuccess = () => {
    const t = open.result.transaction(['done', 'places'])
    const keys = []
    t.objectStore('done').getAllKeys().onsuccess = (e) => keys.push(...e.target.result)
    t.objectStore('places').getAllKeys().onsuccess = (e) => keys.push(...e.target.result)
    t.oncomplete = () => resolve(keys)
  }
}))
check(!kept.some((k) => k.startsWith('@class/s-ben/')) && kept.some((k) => k.startsWith('@class/s-ana/')), 'leaving a shared computer takes that student\'s progress with them')

// Leave anyway, on a shared computer, with work unsent: when it goes, it still never overwrites newer work.
const joinBen = async () => {
  if ((await page.getAttribute('#learn-drawer', 'data-open')) !== 'true') await page.click('#btn-learn')
  await page.click('#class-section [data-class-join]')
  await page.click('#class-dialog .class-name:has-text("Ben T.")')
  await page.fill('#class-pin', '4321')
  await page.click('#class-dialog button[type="submit"]')
  await until(() => window.openCodeBot.classroom.joined && window.openCodeBot.classroom.who === 's-ben')
}
fake.state.saveElsewhere('s-ben', 'ben.py', 'one = 1\n')
await joinBen()
await page.evaluate(() => window.openCodeBot.stores.class.read('ben.py'))
await context.setOffline(true)
await page.evaluate(() => window.openCodeBot.stores.class.write('ben.py', 'two = 2\n'))
await page.click('#class-section [data-class-leave]')
await page.click('#modal button[value="ok"]')
await page.waitForSelector('#modal[open] button[value="ok"]')
await page.click('#modal button[value="ok"]') // Leave anyway
await until(() => !window.openCodeBot.classroom.session)
fake.state.saveElsewhere('s-ben', 'ben.py', 'three = 3\n')
await context.setOffline(false)
await joinBen()
check(await untilNode(() => work('s-ben', 'ben (from this computer).py') === 'two = 2\n') && work('s-ben', 'ben.py') === 'three = 3\n', 'work left unsent by Leave anyway is kept beside newer work when it goes, never over it')

check(elsewhere.size === 0, `nothing went anywhere but the app's site and the class${elsewhere.size ? ': ' + [...elsewhere].join('; ') : ''}`)

// ------------------------------------------------------------ a page opened again with a flying program
// Its files come with the class, a moment after the page: a beep in the student's safety.py counts.
{
  const own = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  await own.addInitScript(() => location.protocol.startsWith('http') && localStorage.setItem('opencodebot.welcome.v1', 'off'))
  const p = await own.newPage()
  const ready = () => p.waitForFunction(() => !!window.openCodeBot?.classroom && !!window.openCodeBot.openFile)
  await p.goto(`${app.url}?lang=en`, { waitUntil: 'load' })
  await ready()
  await p.click('#btn-learn')
  await p.click('#class-section [data-class-join]')
  await p.fill('#class-code', CODE)
  await p.click('#class-dialog button[type="submit"]')
  await p.click('#class-dialog .class-name:has-text("Ana R.")')
  await p.waitForFunction(() => window.openCodeBot.classroom.joined)
  const said = () => p.locator('.toast-notice[data-kind="warn"]').count()
  for (const beeps of [true, false]) {
    await p.evaluate(async (beeps) => {
      const app = window.openCodeBot
      await app._pickTarget('codeair')
      const name = beeps ? 'safety' : 'moves'
      await app.stores.class.write(`${name}.py`, `from codeair import *\ndef go():\n    ${beeps ? 'speaker.beep(660, 100)' : 'pixels.off()'}\n`)
      await app.stores.class.write(`fly_${name}.py`, `from codeair import *\nfrom flight import *\nfrom ${name} import go\n\ngo()\nfly.take_off(0.4)\nfly.land()\n`)
      await app._openRef({ store: 'class', path: `fly_${name}.py` })
      await app._opening
    }, beeps)
    const first = await said()
    await p.reload({ waitUntil: 'load' })
    await ready()
    await p.waitForTimeout(3000)
    const then = await said()
    const n = beeps ? 0 : 1
    check(first === n && then === n, `a flying class file, ${beeps ? 'its imported file beeps: not told of' : 'no beep in either: told of'}, and the same with the page opened again (${first}, ${then})`)
  }
  // The class's files cannot be listed after a reload: nothing is said of what is not known, until the student has joined again.
  for (const [what, harm] of [
    ['the session run out', async () => fake.state.expire()],
    ['the class out of reach', async () => p.route('**/client/v1/**', (r) => r.abort())],
  ]) {
    for (const name of ['safety', 'moves']) {
      await p.evaluate(async (name) => {
        const app = window.openCodeBot
        await app._openRef({ store: 'class', path: `fly_${name}.py` })
        await app._opening
        await app._save(false)
        await app.classroom.flush()
      }, name)
      await p.waitForFunction(async () => (await window.openCodeBot.classroom.pending()).length === 0, null, { polling: 500 })
      await harm()
      await p.reload({ waitUntil: 'load' })
      await ready()
      await p.waitForTimeout(3000)
      const before = await said()
      const open = await p.evaluate(() => window.openCodeBot.openFile.path)
      await p.unrouteAll()
      await p.evaluate((code) => window.openCodeBot.classroom.join(code, { key: 's-ana', label: 'Ana R.' }), CODE)
      await p.waitForTimeout(2500)
      const after = await said()
      check(open === `fly_${name}.py` && before === 0 && after === (name === 'safety' ? 0 : 1), `a flying class file opened again with ${what}: nothing said, and joined again, ${name === 'safety' ? 'still nothing: its imported file beeps' : 'told of: no beep in either'} (${before}, ${after})`)
    }
  }
  // A program and the file it imports saved from another computer while the page is open, and the class's list failing as
  // the program opens: nothing is said of a file not known to be there, and it is looked at again at a Run.
  await p.evaluate(() => window.openCodeBot.stores.class.list(''))
  for (const beeps of [true, false]) {
    const name = beeps ? 'late_beep' : 'late_quiet'
    fake.state.saveElsewhere('s-ana', `${name}.py`, `from codeair import *\ndef go():\n    ${beeps ? 'speaker.beep(660, 100)' : 'pixels.off()'}\n`)
    fake.state.saveElsewhere('s-ana', `fly_${name}.py`, `from codeair import *\nfrom flight import *\nfrom ${name} import go\n\ngo()\nfly.take_off(0.4)\nfly.land()\n`)
    await p.route('**/call/list_work', (r) => r.abort())
    const open = await p.evaluate(async (path) => {
      const app = window.openCodeBot
      await app._openRef({ store: 'class', path })
      await app._opening
      return app.openFile.path
    }, `fly_${name}.py`)
    const before = await said()
    await p.unrouteAll()
    await p.evaluate(async () => {
      const app = window.openCodeBot
      app.device.run = async () => {} // only what is said before it
      await app._run()
      delete app.device.run
    })
    const after = await said()
    check(open === `fly_${name}.py` && before === 0 && after === (beeps ? 0 : 1), `a flying program and its file saved elsewhere, the class's list failing as it opens: nothing said, and at a Run ${beeps ? 'still nothing: the file beeps' : 'told of: no beep in either'} (${before}, ${after})`)
  }
  // The file it imports has since gained a beep on another computer, and its text does not come: the text this page had is not judged by.
  fake.state.saveElsewhere('s-ana', 'late_quiet.py', 'from codeair import *\ndef go():\n    speaker.beep(660, 100)\n')
  await p.evaluate(() => window.openCodeBot._openRef({ store: 'class', path: 'safety.py' }))
  await p.route('**/call/get_work', (r) => (r.request().postDataJSON().params.path === 'late_quiet.py' ? r.abort() : r.continue()))
  await p.evaluate(async () => {
    await window.openCodeBot._openRef({ store: 'class', path: 'fly_late_quiet.py' })
    await window.openCodeBot._opening
  })
  const stale = await said()
  await p.unrouteAll()
  check(stale === 0, `an imported file changed elsewhere, its text not coming: nothing said (${stale})`)
  await own.close()
}

await browser.close()
app.close()
await fake.close()

if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('\nAll good.')
