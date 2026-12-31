/**
 * Libraries (src/blocks/libraries.js, src/workspace/libraries.js): the
 * default palette a beginner sees stays exactly as it was, with "Add a
 * library" at its foot; a library is on while the student has added it, while
 * their program uses it (its blocks, or an import they wrote), or while the
 * open mission names it, in both palettes alike; an import the app writes for
 * its own blocks switches nothing on; a library's "more" drawer opens and
 * closes; and what the student added survives a reload. A library's blocks
 * are a part of their own, loaded when something needs them: never on a first
 * visit, and always before a saved program or Python that uses them becomes
 * blocks. Run after `npm run build`.
 *
 * Each part runs on its own and reports what it found, so that against a
 * build without libraries every check fails by what it sees, not by a crash.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}
/** A part of the test: an error in it fails it, and the next part still runs. */
async function part(title, run) {
  console.log(title)
  try {
    await run()
  } catch (err) {
    check(false, `${title}: ${err.message.split('\n')[0]}`)
  }
}
const load = (path) => import(path).catch(() => ({}))

// ------------------------------------------------------------ no browser

const { toolboxFor, DEFAULT_PALETTE, FULL_PALETTE } = await load('../src/blocks/toolbox.js')
const { LIBRARIES = [], DRAWERS = [], librariesImportedBy = () => [], librariesUsedBy = () => [] } = await load('../src/blocks/libraries.js')
// theme.js needs Blockly, which runs only in the page: the board's colours are read from its text.
const themeText = readFileSync(new URL('../src/blocks/theme.js', import.meta.url), 'utf8')
const HUE = Object.fromEntries([...(/export const HUE = \{([\s\S]*?)\n\}/.exec(themeText)?.[1] ?? '').matchAll(/^\s+(\w+): '(#[0-9a-f]{6})'/gm)].map((m) => [m[1], m[2]]))
const { setGenericFlavor } = await load('../src/device/flavor.js')

await part('The default palette, block for block', () => {
  // Each board's default palette (and the generic board's in each Python it speaks):
  // a change to it is a change to what every beginner sees, and is made here on purpose.
  const DEFAULT = JSON.parse(readFileSync(new URL('./fixtures/default-palette.json', import.meta.url), 'utf8'))
  const shape = (contents) =>
    contents.map((c) =>
      c.kind === 'sep'
        ? 'sep'
        : { id: c.toolboxitemid, ...(c.custom ? { custom: c.custom } : {}), ...(c.hidden ? { hidden: c.hidden } : {}), blocks: (c.base || c.contents || []).filter((i) => i.kind === 'block').map(({ kind, ...rest }) => rest) },
    )
  for (const key of Object.keys(DEFAULT)) {
    const [board, flavor] = key.split(':')
    if (flavor) setGenericFlavor(flavor)
    const now = shape(toolboxFor(board).contents)
    const last = now.pop()
    check(JSON.stringify(now) === JSON.stringify(DEFAULT[key]), `${key}: every category and block of the default palette is where it was`)
    check(last?.id === 'add-library' && last?.custom === 'LIBRARIES', `${key}: "Add a library" is the one thing added, at the foot`)
    check(!!DEFAULT_PALETTE && JSON.stringify(toolboxFor(board)) === JSON.stringify(toolboxFor(board, DEFAULT_PALETTE)), `${key}: no palette given is the default palette`)
  }
})

await part('A library before its part loads', () => {
  // Its blocks are defined in the page, when it loads: until then a library switched on has no category to show.
  check(!toolboxFor('codex', { libraries: ['random'], open: [], only: null }).contents.some((c) => c.toolboxitemid === 'random'), 'a library switched on whose part has not loaded has no category yet')
  check(LIBRARIES.every((lib) => typeof lib.load === 'function' && lib.blocks?.length && /^#[0-9a-f]{6}$/.test(lib.colour)), 'each library\'s registry entry has its part to load, its block types and its colour')
})

await part('One name for one thing', () => {
  // A library's id is its category's id, its colour's name and what a pack calls it,
  // so it can be no other category's, on any board (a CodeX "sound" library would be).
  check(LIBRARIES.length > 0, 'there are libraries')
  const libIds = LIBRARIES.map((lib) => lib.id)
  check(new Set(libIds).size === libIds.length, 'no two libraries share an id')
  const others = new Set()
  const styles = new Set()
  for (const board of ['codebot', 'codex', 'codeair', 'generic']) {
    for (const c of toolboxFor(board, FULL_PALETTE).contents) {
      if (c.kind !== 'category' || libIds.includes(c.toolboxitemid)) continue
      others.add(c.toolboxitemid)
      styles.add(c.categorystyle.replace(/_category$/, ''))
    }
  }
  check(Object.keys(HUE).length > 10, 'the colours are read from theme.js')
  for (const lib of LIBRARIES) {
    check(!others.has(lib.id), `library ${lib.id} is no other category's id on any board`)
    check(!styles.has(lib.id) && !(lib.id in HUE), `library ${lib.id}'s colour's name is no other category's`)
    check(!Object.values(HUE).includes(lib.colour), `library ${lib.id}'s colour is its own`)
  }
})

await part('Which libraries a program imports', () => {
  for (const [text, want] of [
    ['import random\n', true],
    ['from random import randrange\n', true],
    ['import os, random\n', true],
    ['import random as r\n', true],
    ['def f():\n    import random\n', true],
    ['"""Notes"""\nimport random\n', true],
    ['# import random\n', false],
    ['print("import random")\n', false],
    ['"""\nimport random\n"""\n', false],
    ["x = '''\n  import random\n'''\n", false],
    ['import randomness\n', false],
    ['from codex import *\n', false],
  ]) {
    check(librariesImportedBy(text, 'codex').includes('random') === want, `${JSON.stringify(text.trim())} ${want ? 'imports Random' : 'does not'}`)
  }
  check(JSON.stringify(librariesUsedBy(['codex_show', 'random_range'], 'codex')) === '["random"]', 'a block from a library\'s drawer counts as using it')
})

// ----------------------------------------------------------- in the app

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

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
// Random's part, each time the page asks for it (its retry too, ui/late-part.js).
const RANDOM_PART = /\/assets\/random-[\w-]+\.js(\?.*)?$/
let randomAsked = 0
page.on('request', (r) => RANDOM_PART.test(r.url()) && randomAsked++)

// The default categories' drawers' part, and the Python extras library's.
const DRAWERS_PART = /\/assets\/drawers-[\w-]+\.js(\?.*)?$/
const EXTRAS_PART = /\/assets\/extras-[\w-]+\.js(\?.*)?$/
let drawersAsked = 0
let extrasAsked = 0
page.on('request', (r) => {
  if (DRAWERS_PART.test(r.url())) drawersAsked++
  if (EXTRAS_PART.test(r.url())) extrasAsked++
})
const LIBS_KEY = 'opencodebot.libraries.v1'
/** A fresh CodeX page: nothing saved, nothing added. */
async function fresh() {
  // Cleared from a page without the app, which saves its program as it goes.
  await page.goto(`${BASE}boards.html`)
  await page.evaluate(async () => {
    localStorage.clear()
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.device.v1', 'codex')
    localStorage.setItem('opencodebot.packs.v1', 'all')
    await new Promise((r) => {
      const req = indexedDB.deleteDatabase('opencodebot-learn')
      req.onsuccess = req.onerror = req.onblocked = r
    })
  })
  await page.goto(`${BASE}?device=loopback`, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  await page.evaluate(() => window.openCodeBot.loadConverter()) // Python to blocks, below (convert/load.js)
}
async function reload() {
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  await page.evaluate(() => window.openCodeBot.loadConverter()) // Python to blocks, below (convert/load.js)
}

/** The blocks' categories on show, by id. */
const blockCats = () =>
  page.evaluate(() =>
    window.openCodeBot.workspace.workspace
      .getToolbox()
      .getToolboxItems()
      .filter((i) => i.getName && i.isVisible())
      .map((i) => i.getId()),
  )
/** Open a blocks category by its id, as a click on it does. */
const openBlockCat = (id) =>
  page.evaluate((id) => {
    const tb = window.openCodeBot.workspace.workspace.getToolbox()
    tb.setSelectedItem(tb.getToolboxItemById(id))
  }, id)
const waitFor = (fn, arg, timeout = 8000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false)
const randomOn = () => waitFor(() => !!window.openCodeBot.workspace.workspace.getToolbox().getToolboxItemById('random')?.isVisible())
const randomOff = () => waitFor(() => !window.openCodeBot.workspace.workspace.getToolbox().getToolboxItemById('random'))
const pyRandom = () => page.evaluate(() => !!document.querySelector('.py-cat[data-id="random"]'))
const flyoutHas = (type) => waitFor((type) => window.openCodeBot.workspace.workspace.getToolbox().getFlyout().getWorkspace().getTopBlocks(true).some((b) => b.type === type), type)
/** Click what `selector` finds once it shows; false if it never does. */
const clickWhenThere = (selector) => page.waitForSelector(selector, { timeout: 8000 }).then((el) => el.click().then(() => true), () => false)
const added = () => page.evaluate((k) => localStorage.getItem(k), LIBS_KEY)
const toPython = async () => {
  await page.click('#btn-view')
  await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text')
}
const toBlocks = async () => {
  await page.click('#btn-view')
  await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'blocks')
}
const setPython = (text) => page.evaluate((text) => (window.openCodeBot.pythonEditor.value = text), text)
// What the student sees after a change has settled: the palettes redraw at once, the program saves a moment later.
const settle = () => page.waitForTimeout(600)

const DEFAULT_CODEX = ['basics', 'screen', 'lights', 'sound', 'sensors', 'radio', 'logic', 'loops', 'math', 'text', 'lists', 'variables', 'functions', 'python', 'my-blocks', 'add-library']

await part('A beginner\'s palette', async () => {
  await fresh()
  randomAsked = 0
  await reload()
  check(JSON.stringify(await blockCats()) === JSON.stringify(DEFAULT_CODEX), 'CodeX\'s blocks palette is the default, then "Add a library"')
  check(randomAsked === 0, 'a visit with nothing that uses Random does not load its part')
})

await part('Add a library, in blocks', async () => {
  await openBlockCat('add-library')
  check(await clickWhenThere('.blocklyFlyoutButton:has-text("Add 🎲 Random")'), 'the list has an Add button for Random')
  check(await randomOn(), 'it puts the Random category in the palette')
  check(randomAsked === 1, 'its part loads then, once')
  check(await waitFor(() => [...document.querySelectorAll('.blocklyFlyoutButton')].some((b) => b.textContent.includes('Remove 🎲 Random'))), 'and the list, still open, offers to remove it again')
  await openBlockCat('random')
  check(await flyoutHas('random_below'), 'the category shows its block')
  check(!(await flyoutHas('random_range')), 'with its drawer closed')
  check(await clickWhenThere('.blocklyFlyoutButton:has-text("More")'), 'the drawer has a More button')
  check(await flyoutHas('random_range'), 'More opens the drawer')
  check((await page.evaluate(() => window.openCodeBot.workspace.workspace.getToolbox().getSelectedItem()?.getId())) === 'random', 'with the same category still open')
  check(await clickWhenThere('.blocklyFlyoutButton:has-text("Fewer")'), 'then a Fewer button')
  check(await waitFor(() => !window.openCodeBot.workspace.workspace.getToolbox().getFlyout().getWorkspace().getTopBlocks(true).some((b) => b.type === 'random_range')), 'which closes it')
})

await part('A library\'s category', async () => {
  const shape = (palette) =>
    page.evaluate((palette) => {
      const tb = window.openCodeBotInternals.toolboxFor('codex', palette)
      const random = tb.contents.find((c) => c.toolboxitemid === 'random')
      return { ids: tb.contents.map((c) => (c.kind === 'sep' ? '|' : c.toolboxitemid)).join(' '), random: random?.contents.map((i) => i.type || i.kind) }
    }, palette)
  const closed = await shape({ libraries: ['random'], open: [], only: null })
  check(closed.ids.includes('radio | random | logic'), 'a library switched on is a category after the board\'s own, set apart')
  check(JSON.stringify(closed.random) === '["random_below","button"]', 'its drawer is closed: its block, then the "more" button')
  check(JSON.stringify((await shape({ libraries: ['random'], open: ['random'], only: null })).random) === '["random_below","button","random_range","random_range_step"]', 'open, the drawer\'s blocks follow the button')
  check((await shape({ libraries: ['random'], open: [], only: ['screen', 'random'] })).ids === 'codetrek screen | random', 'a mission\'s `only` shows those categories and no others (the CodeTrek stays), with no separator left over')
  const types = await page.evaluate(() => window.openCodeBotInternals.toolboxFor('codex', { libraries: ['random'], open: ['random'], only: null }).contents.find((c) => c.toolboxitemid === 'random').contents.filter((i) => i.kind === 'block').map((i) => i.type))
  check(JSON.stringify(types) === JSON.stringify(LIBRARIES.find((l) => l.id === 'random')?.blocks), 'the registry names the blocks its part has')
})

await part('Kept over a reload', async () => {
  await reload()
  check(await randomOn(), 'a library the student added is there after a reload')
})

await part('The Python palette follows the same libraries', async () => {
  await toPython()
  check(await clickWhenThere('.py-cat[data-id="random"]'), 'Random is a category of the Python palette too')
  check((await page.locator('.py-flyout .snippet').allInnerTexts()).join('|') === 'random.randrange(10)', 'its card is the Python its block makes')
  check(await clickWhenThere('.py-more'), 'it has a More button')
  check(await waitFor(() => [...document.querySelectorAll('.py-flyout .snippet')].map((s) => s.innerText).join('|') === 'random.randrange(10)|random.randrange(1, 7)|random.randrange(0, 100, 10)'), 'which opens the drawer\'s card')
  check(await page.evaluate(() => !!document.activeElement?.classList.contains('py-more')), 'the focus stays on the drawer\'s button')
  await page.click('.py-cat[data-id="add-library"]')
  check(await clickWhenThere('.py-lib[data-do="remove"]'), 'the Python palette\'s list has Remove')
  check(await waitFor(() => !document.querySelector('.py-cat[data-id="random"]')), 'which takes Random out')
  check(await randomOff(), 'of the blocks palette too')
  check((await added()) === '{"codex":[]}', 'and the browser forgets it')
})

await part('An import the student writes switches its library on while it is there', async () => {
  await setPython('from codex import *\nimport random\n\nn = random.randrange(4)\ndisplay.show(n)\n')
  check(await waitFor(() => !!document.querySelector('.py-cat[data-id="random"]')), 'typing `import random` puts Random in the Python palette')
  await setPython('from codex import *\n\ndisplay.show(4)\n')
  await settle()
  check(!(await pyRandom()), 'deleting the import takes it out again')
  check(!(await added())?.includes('random'), 'and nothing was kept')
  await setPython('from codex import *\nimport random\n\nn = random.randrange(4)\ndisplay.show(n)\n')
  await page.waitForFunction(() => !!document.querySelector('.py-cat[data-id="random"]'))
  await toBlocks()
  check(await randomOn(), 'turned into blocks, its randrange is a Random block, and Random stays on')
  check(await page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false).some((b) => b.type === 'random_below')), 'random.randrange(4) is its block')
  await openBlockCat('add-library')
  check(await waitFor(() => [...document.querySelectorAll('.blocklyFlyoutLabel')].some((l) => l.textContent.includes('Your program uses it'))), 'while the program uses it, the list says so and offers no Remove')
})

await part('A program that uses a library keeps it', async () => {
  await page.waitForFunction(() => (localStorage.getItem('opencodebot.project.v1') || '').includes('random_below'))
  await page.evaluate((k) => localStorage.setItem(k, '{}'), LIBS_KEY)
  await reload()
  check(await randomOn(), 'a saved program with a Random block opens with Random in the palette, with nothing added')
  check(await page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false).some((b) => b.type === 'random_below')), 'and opens as it was saved')
  // The restore guard (workspace.js PROJECT_FORMAT_VERSION) opens it: a library's blocks are blocks like any other.
  const format = Number(/export const PROJECT_FORMAT_VERSION = (\d+)/.exec(readFileSync(new URL('../src/workspace/workspace.js', import.meta.url), 'utf8'))?.[1])
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('opencodebot.project.v1') || '{}'))
  check(saved.formatVersion === format, `it is saved with the blocks' format version (${saved.formatVersion}, this version's ${format})`)
  await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ codex: ['random'] })), LIBS_KEY)
  await reload()
  check(await randomOn(), 'with Random added too, it opens again with Random in the palette')
  check(await page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false).some((b) => b.type === 'random_below')), 'and the program as it was saved')
  check(await page.evaluate(() => !window.openCodeBot.workspace.unopened && !window.openCodeBot.workspace.readOnly), 'and saving works (the guard did not hold it back)')
})

/**
 * A browser that has never loaded Random's part, with this in storage; its
 * page once the app is up. `gone`: Random's part is not there (404), as for a
 * page left open on an old build after a deploy (the page then saves and
 * reloads once onto the new build: ui/new-build.js); `offline`: it cannot be
 * fetched at all.
 */
async function cold(storage, { gone = false, offline = false, hang = false, lang = null, part = RANDOM_PART } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })
  if (gone) await context.route(part, (route) => route.fulfill({ status: 404, body: 'gone' }))
  if (offline) await context.route(part, (route) => route.abort('internetdisconnected'))
  // A request for the part that is never answered (a stalled connection).
  if (hang) await context.route(part, () => new Promise(() => {}))
  await context.addInitScript((items) => {
    if (sessionStorage.getItem('cold.set')) return
    sessionStorage.setItem('cold.set', '1')
    localStorage.clear()
    for (const [k, v] of Object.entries(items)) localStorage.setItem(k, v)
  }, { 'opencodebot.welcome.v1': 'off', 'opencodebot.device.v1': 'codex', ...storage })
  const p = await context.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  let asked = 0
  const parts = new Map()
  p.on('request', (r) => {
    if (RANDOM_PART.test(r.url())) asked++
    for (const re of [DRAWERS_PART, EXTRAS_PART]) if (re.test(r.url())) parts.set(re, (parts.get(re) || 0) + 1)
  })
  // (A request held open keeps the network busy: then only to the page's load.)
  await p.goto(`${BASE}?device=loopback${lang ? `&lang=${lang}` : ''}`, { waitUntil: hang ? 'load' : 'networkidle' })
  const started = await p.waitForFunction(() => !!window.openCodeBot, null, { timeout: hang ? 45000 : 30000 }).then(() => true, () => false)
  if (started) await p.evaluate(() => window.openCodeBot.loadConverter()) // Python to blocks, below (convert/load.js)
  return { context, page: p, errors, started, asked: () => asked, askedFor: (re) => parts.get(re) || 0 }
}
const typesOn = (p) => p.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false).map((b) => b.type))
const opened = (p) => p.evaluate(() => !window.openCodeBot.workspace.unopened && !window.openCodeBot.workspace.readOnly && !Object.keys(localStorage).some((k) => k.startsWith('opencodebot.project.unopened.')))

await part('On a cold load, a library loads before what uses it opens', async () => {
  // The program saved above, with Random's block in it.
  const saved = JSON.parse(await page.evaluate(() => localStorage.getItem('opencodebot.project.v1')))
  check(JSON.stringify(saved?.shown ?? {}).includes('random_below'), 'the saved program has a Random block')
  let c = await cold({ 'opencodebot.project.v1': JSON.stringify(saved) })
  check(c.asked() === 1, 'a saved program with Random blocks loads Random\'s part')
  check((await typesOn(c.page)).includes('random_below'), 'and opens with its Random block')
  check(await opened(c.page), 'as a program this version opens (nothing kept aside, saving works)')
  check(await c.page.evaluate(() => !!window.openCodeBot.workspace.workspace.getToolbox().getToolboxItemById('random')?.isVisible()), 'with Random in the palette')
  check(!c.errors.length, `no errors (${c.errors.join('; ')})`)
  await c.context.close()

  // A program saved in Python, with randrange, opened and turned into blocks.
  const python = 'from codex import *\nimport random\n\nn = random.randrange(1, 7)\ndisplay.show(n)\n'
  c = await cold({ 'opencodebot.project.v1': JSON.stringify({ ...saved, mode: 'text', python, blocks: { blocks: { languageVersion: 0, blocks: [] } } }) })
  check(c.asked() === 1, 'a saved Python program that imports random loads Random\'s part')
  await c.page.click('#btn-view')
  check(await c.page.waitForFunction(() => window.openCodeBot.workspace.mode === 'blocks', null, { timeout: 8000 }).then(() => true, () => false), 'it turns into blocks')
  check((await typesOn(c.page)).includes('random_range'), 'randrange(1, 7) as Random\'s block')
  check(await opened(c.page), 'and nothing is kept aside')
  await c.context.close()

  // Python pasted, and turned into blocks at once: the part loads first.
  c = await cold({})
  check(c.asked() === 0, 'with nothing that uses it, a cold page has not loaded Random')
  await c.page.click('#btn-view')
  await c.page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text')
  await c.page.evaluate((text) => {
    window.openCodeBot.pythonEditor.value = text
    window.openCodeBot.workspace.setPythonText(text)
    document.getElementById('btn-view').click()
  }, 'from codex import *\nimport random\n\nn = random.randrange(4)\ndisplay.show(n)\n')
  check(await c.page.waitForFunction(() => window.openCodeBot.workspace.mode === 'blocks', null, { timeout: 8000 }).then(() => true, () => false), 'Python with randrange, turned into blocks the moment it is typed, becomes blocks')
  check((await typesOn(c.page)).includes('random_below'), 'with randrange(4) as Random\'s block')
  check(c.asked() === 1, 'its part loaded on the way')
  await c.context.close()
})

await part('When a library\'s part cannot load, nothing is lost', async () => {
  const typed = JSON.parse(await page.evaluate(() => localStorage.getItem('opencodebot.project.v1')))
  // The same blocks as if they came from the palette, with no Python typed for them.
  const { shown: canvas, knowsTyped, python: itsPython, ...rest } = typed
  const { typedProgram, ...state } = canvas
  const saved = { ...rest, mode: 'blocks', blocks: JSON.parse(JSON.stringify(state), (key, value) => (key === 'data' ? undefined : value)) }
  // A typed program is saved as its Python: that opens, whole, without its blocks.
  const asPython = await cold({ 'opencodebot.project.v1': JSON.stringify(typed) }, { gone: true })
  const open = await asPython.page.evaluate(() => ({ unopened: window.openCodeBot.workspace.unopened, view: window.openCodeBot.view, python: window.openCodeBot._currentPython() }))
  check(!open.unopened && open.view === 'python' && open.python === itsPython, `a typed program whose library did not load opens as its Python, as typed (${JSON.stringify(open)})`)
  await asPython.context.close()
  // A saved program with Random blocks: kept aside, and the card says what happened.
  let c = await cold({ 'opencodebot.project.v1': JSON.stringify(saved) }, { gone: true })
  check((await c.page.evaluate(() => window.openCodeBot.workspace.unopened)) === 'missing', 'a saved program whose library did not load is not opened')
  const card = () => c.page.evaluate(() => ({ shown: !document.getElementById('save-unopened').hidden, title: document.querySelector('#save-unopened h2').textContent, text: document.querySelector('#save-unopened p').textContent }))
  let shown = await card()
  check(shown.shown && /did not load/.test(shown.title) && /reload/.test(shown.text) && /kept safe/.test(shown.text), `the card says part of the app did not load, to check the connection and reload, and that the program is safe (${shown.title})`)
  check(!/newer|newest/.test(shown.title + shown.text), 'and not that a newer version saved it')
  check((await c.page.evaluate(() => localStorage.getItem('opencodebot.project.v1'))) === JSON.stringify(saved), 'the saved program is as it was')
  await c.context.close()
  c = await cold({ 'opencodebot.project.v1': JSON.stringify(saved) }, { gone: true, lang: 'es' })
  shown = await card()
  check(/no se cargó/.test(shown.title) && !/más nueva/.test(shown.text), `in Spanish too (${shown.title})`)
  await c.context.close()

  // A request for the part that never answers: the app starts after a while all the same, as
  // when the part cannot load (ui/late-part.js PART_TIMEOUT_MS), and the program is kept aside.
  c = await cold({ 'opencodebot.project.v1': JSON.stringify(saved) }, { hang: true })
  check(c.started, 'a library that never answers does not keep the app from starting')
  if (c.started) {
    check((await c.page.evaluate(() => window.openCodeBot.workspace.unopened)) === 'missing', 'the program that needs it is not opened, as when it cannot load')
    check((await c.page.evaluate(() => localStorage.getItem('opencodebot.project.v1'))) === JSON.stringify(saved), 'and is as it was')
  }
  await c.context.close()

  // Add a library that cannot load (offline): the student is told, and nothing is kept.
  c = await cold({}, { offline: true })
  await c.page.evaluate(() => {
    const tb = window.openCodeBot.workspace.workspace.getToolbox()
    tb.setSelectedItem(tb.getToolboxItemById('add-library'))
  })
  await (await c.page.waitForSelector('.blocklyFlyoutButton:has-text("Add 🎲 Random")')).click()
  check(await c.page.waitForSelector('.toast:has-text("did not load")', { timeout: 8000 }).then(() => true, () => false), 'adding a library that cannot load (offline) says so')
  check(!(await c.page.evaluate(() => window.openCodeBot.workspace.workspace.getToolbox().getToolboxItemById('random'))), 'and no Random category appears')
  check(!((await c.page.evaluate((k) => localStorage.getItem(k), LIBS_KEY)) || '').includes('random'), 'and does not keep it')
  await c.context.close()

  // A file whose blocks were laid out with Random's: it opens from its Python, and is never written over.
  const fileFlow = async ({ gone, layoutOf }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })
    const p = await context.newPage()
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(`${BASE}boards.html`)
    await p.evaluate(() => {
      localStorage.clear()
      localStorage.setItem('opencodebot.welcome.v1', 'off')
      localStorage.setItem('opencodebot.device.v1', 'codex')
    })
    const up = async () => {
      await p.goto(`${BASE}?device=loopback`, { waitUntil: 'networkidle' })
      await p.waitForFunction(() => !!window.openCodeBot)
      await p.evaluate(() => window.openCodeBot.loadConverter()) // Python to blocks, below (convert/load.js)
    }
    await up()
    await p.click('#btn-view')
    await p.waitForFunction(() => window.openCodeBot.workspace.mode === 'text')
    await p.evaluate(() => (window.openCodeBot.pythonEditor.value = 'from codex import *\nimport random\n\nn = random.randrange(4)\ndisplay.show(n)\n'))
    await p.click('#btn-view')
    await p.waitForFunction(() => window.openCodeBot.workspace.mode === 'blocks')
    await p.waitForTimeout(1500)
    const file = await p.evaluate(() => window.openCodeBot.openFile)
    await p.evaluate(() => window.openCodeBot._startFile())
    await p.waitForTimeout(1500)
    const read = () => p.evaluate((path) => window.openCodeBot.stores.browser.read(path), file.path)
    const text = await read()
    const layouts = await p.evaluate(() => localStorage.getItem('opencodebot.layouts.v1') || '')
    await p.evaluate(
      ([layouts]) => {
        localStorage.setItem('opencodebot.layouts.v1', layouts)
        localStorage.setItem('opencodebot.project.v1', JSON.stringify({ format: 'opencodebot', version: 1, formatVersion: 1, name: 'blank', device: 'codex', blocks: {} }))
        localStorage.removeItem('opencodebot.openFile.v1')
      },
      [layoutOf(layouts)],
    )
    if (gone) await p.route(RANDOM_PART, (route) => route.fulfill({ status: 404, body: 'gone' }))
    await up()
    const opened = await p.evaluate((f) => window.openCodeBot._openRef({ store: 'browser', path: f.path }).catch((e) => `threw: ${e.message}`), file)
    await p.waitForTimeout(1000)
    const open = await p.evaluate(() => window.openCodeBot.openFile?.path)
    const types = await p.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false).map((b) => b.type))
    // An edit, and the save after it.
    await p.evaluate(() => {
      const b = window.openCodeBot.workspace.workspace.newBlock('ocb_forever')
      b.initSvg()
      b.render()
    })
    await p.waitForTimeout(2500)
    const after = await read()
    await context.close()
    return { text, opened, open, types, after, layoutHad: layouts.includes('random_below'), errors, path: file.path }
  }
  let f = await fileFlow({ gone: true, layoutOf: (l) => l })
  check(f.layoutHad && /randrange/.test(f.text), 'a file is laid out with Random blocks')
  check(f.opened === true && f.open === f.path, `with Random's part gone, the file still opens (${f.opened})`)
  check(!f.types.includes('random_below') && f.types.includes('ocb_python_value'), 'from its Python: randrange as a Python block')
  check(f.after.includes('random.randrange(4)') && f.after.includes('display.show(n)'), `an edit and a save keep its randrange and display lines (${JSON.stringify(f.after)})`)
  f = await fileFlow({ gone: false, layoutOf: (l) => l.replaceAll('"type":"codex_show"', '"type":"no_such_block"') })
  check(f.opened === true && f.open === f.path, `a layout that fails halfway still opens the file (${f.opened})`)
  check(f.types.includes('random_below') && f.types.includes('codex_show'), 'from its Python, whole')
  check(f.after.includes('random.randrange(4)') && f.after.includes('display.show(n)'), `and an edit and a save keep all of it (${JSON.stringify(f.after)})`)
})

await part('The app\'s own imports switch nothing on', async () => {
  await fresh()
  // Blockly's own "random integer" block (Math) writes `import random` itself.
  const randint = 'from codex import *\nimport random\n\ndisplay.show(random.randint(1, 6))\n'
  await page.evaluate((python) => {
    const app = window.openCodeBot
    app.workspace.replaceBlocks(app.blocksFromPython(python).state)
  }, randint)
  await settle()
  check(await page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false).some((b) => b.type === 'math_random_int')), 'random.randint(1, 6) turned into blocks is Math\'s random integer')
  check(!(await blockCats()).includes('random'), 'turning Python with `import random` and randint into blocks leaves the palette as it was')
  await toPython()
  await settle()
  check((await page.evaluate(() => window.openCodeBot.workspace.pythonText)).includes('import random'), 'in Python, the blocks\' own `import random` is there')
  check(!(await pyRandom()), 'and Random is not in the Python palette')
  await toBlocks()
  await settle()
  check(JSON.stringify(await blockCats()) === JSON.stringify(DEFAULT_CODEX), 'back in blocks, the palette is the default')
  check(!(await added())?.includes('random'), 'and nothing was kept')
  await page.waitForFunction(() => (localStorage.getItem('opencodebot.project.v1') || '').includes('math_random_int'))
  await reload()
  check(JSON.stringify(await blockCats()) === JSON.stringify(DEFAULT_CODEX), 'nor after a reload')
})

await part('A mission\'s palette', async () => {
  await fresh()
  check(!(await blockCats()).includes('random'), 'with nothing using it, Random is off')
  const objective = (id, more = {}) => ({ type: 'objective', id, title: id, instructions: 'Roll.', code: 'from codex import *\n', goals: [{ md: 'Roll', check: { has: 'random.randrange(...)' } }], ...more })
  const PACK = {
    format: 2,
    id: 'LIBS',
    title: 'Libraries',
    brief: 'For the tests',
    board: 'codex',
    missions: [
      { id: 'LIBS_A', title: 'Dice', palette: { libraries: ['random'], more: ['random'] }, flow: [objective('LIBS_A_1'), objective('LIBS_A_2', { palette: { only: ['screen', 'random'] } })] },
      { id: 'LIBS_B', title: 'Plain', flow: [objective('LIBS_B_1', { palette: { libraries: ['stars'] } })] },
    ],
  }
  const warnings = []
  page.on('console', (m) => m.type() === 'warning' && warnings.push(m.text()))
  await page.evaluate(async (text) => {
    const learn = window.openCodeBot.learn
    await learn.keepFile(new File([text], 'libs.json'))
    await learn.open('LIBS')
    learn.tutorial.go({ mission: 0, step: 0 })
  }, JSON.stringify(PACK))
  check(await randomOn(), 'a mission naming Random switches it on while its objective is open')
  check(warnings.some((w) => w.includes('no library stars on codex')), 'a library the app does not know is a warning, not a refusal')
  await openBlockCat('random')
  check(await flyoutHas('random_range'), 'its `more` opens Random\'s drawer')
  await page.evaluate(() => window.openCodeBot.learn.tutorial.go({ mission: 0, step: 1 }))
  check(await waitFor(() => window.openCodeBot.workspace.workspace.getToolbox().getToolboxItems().filter((i) => i.getName && i.isVisible()).map((i) => i.getId()).join(' ') === 'screen random'), 'an objective\'s `only` shows only its categories')
  await page.evaluate(() => window.openCodeBot.learn.tutorial.go({ mission: 1, step: 0 }))
  check(await randomOff(), 'the next mission, which names no library, has the default palette again')
  check(JSON.stringify(await blockCats()) === JSON.stringify(DEFAULT_CODEX), 'exactly the default')
  await page.evaluate(() => window.openCodeBot.learn.tutorial.go({ mission: 0, step: 1 }))
  await waitFor(() => window.openCodeBot.workspace.workspace.getToolbox().getToolboxItems().filter((i) => i.getName && i.isVisible()).length === 2)
  await page.evaluate(() => window.openCodeBot.learn.close())
  check(await randomOff(), 'closing the pack, its libraries go')
  check(JSON.stringify(await blockCats()) === JSON.stringify(DEFAULT_CODEX), 'and its `only` with them: the default palette is back')
  check(!(await added())?.includes('random'), 'and nothing was kept')
})

await part('Python\'s own blocks: the drawers of Logic, Math and Lists, and the Python extras', async () => {
  await fresh()
  drawersAsked = extrasAsked = 0
  await reload()
  check(drawersAsked === 0 && extrasAsked === 0, 'a first visit loads neither the drawers\' part nor the Python extras')
  check(JSON.stringify(await blockCats()) === JSON.stringify(DEFAULT_CODEX), 'and its palette is the default')
  await openBlockCat('math')
  check(!(await flyoutHas('ocb_abs')), 'Math\'s drawer starts closed')
  check(await clickWhenThere('.blocklyFlyoutButton:has-text("More")'), 'Math has a More button')
  check(await flyoutHas('ocb_abs'), 'which opens its drawer, with absolute value in it')
  check(drawersAsked === 1, 'the drawers\' part loads then, once')
  // Registry against part: the drawers name exactly the blocks their part shows.
  const shown = await page.evaluate(() =>
    window.openCodeBotInternals
      .toolboxFor('codex', { libraries: [], open: ['logic', 'math', 'lists'], only: null })
      .contents.filter((c) => ['logic', 'math', 'lists'].includes(c.toolboxitemid))
      .flatMap((c) => c.more || [])
      .filter((i) => i.kind === 'block')
      .map((i) => i.type),
  )
  const drawerBlocks = DRAWERS.flatMap((d) => d.blocks)
  check(drawerBlocks.length > 0 && JSON.stringify(shown) === JSON.stringify(drawerBlocks), `the registry names the blocks the drawers show (${shown.join(' ')})`)
  // The same drawer in the Python palette, open there too: one answer for both.
  await toPython()
  check(await clickWhenThere('.py-cat[data-id="math"]'), 'the Python palette has Math')
  const cards = () => page.evaluate(() => [...document.querySelectorAll('.py-flyout .snippet')].map((s) => s.innerText))
  check(await waitFor(() => [...document.querySelectorAll('.py-flyout .snippet')].some((s) => s.innerText === 'abs(5)')), `with its drawer open, abs(5) in it (${(await cards()).join(' | ')})`)
  check((await cards()).includes('7 // 2'), 'and 7 // 2')
  check(await clickWhenThere('.py-more'), 'its button')
  check(await waitFor(() => ![...document.querySelectorAll('.py-flyout .snippet')].some((s) => s.innerText === 'abs(5)')), 'closes the drawer')
  await toBlocks()

  // The Python extras: a library with no module, on while the program is Python's own.
  check(!(await blockCats()).includes('extras'), 'the Python extras are not in the palette until something uses them')
  // As the app turns Python into blocks: the parts it needs first.
  await page.evaluate(async (python) => {
    const app = window.openCodeBot
    await app._librariesFor(python)
    app.workspace.replaceBlocks(app.blocksFromPython(python).state)
  }, 'from codex import *\n\ntry:\n    a, b = 1, 2\nexcept:\n    pass\n')
  check(await waitFor(() => !!window.openCodeBot.workspace.workspace.getToolbox().getToolboxItemById('extras')?.isVisible()), 'a program with try and unpacking puts the Python extras in the palette')
  check(extrasAsked === 1, 'its part loaded, once')
  await openBlockCat('extras')
  await flyoutHas('ocb_tuple')
  const extrasShown = await page.evaluate(() => window.openCodeBot.workspace.workspace.getToolbox().getFlyout().getWorkspace().getTopBlocks(true).map((b) => b.type))
  check(JSON.stringify(extrasShown) === JSON.stringify(LIBRARIES.find((l) => l.id === 'extras')?.blocks), `the registry names the blocks the extras show (${extrasShown.join(' ')})`)
  const typed = await page.evaluate(() => window.openCodeBot._blocksPython())
  check(typed.includes('try:\n    a, b = 1, 2\nexcept:\n    pass'), `and its Python is what was typed (${JSON.stringify(typed)})`)
})

await part('On a cold load, the drawers and the extras load before what uses them opens', async () => {
  await fresh()
  const python = '"""Counts down."""\nfrom codex import *\nimport math\n\ndef half(n):\n    """Half of n, in whole numbers."""\n    return n // 2\n\nx, y = 3, 4\nwith open("log.txt") as f:\n    pass\ndisplay.show(round(math.pi, 2))\ndisplay.show(abs(x - y) if x > y else half(y))\n'
  // As the app turns Python into blocks: the parts it needs first.
  await page.evaluate(async (python) => {
    const app = window.openCodeBot
    await app._librariesFor(python)
    app.workspace.replaceBlocks(app.blocksFromPython(python).state)
  }, python)
  await page.waitForFunction(() => (localStorage.getItem('opencodebot.project.v1') || '').includes('ocb_floor_div'), null, { timeout: 8000 })
  const want = await page.evaluate(() => window.openCodeBot._blocksPython())
  check(['"""Counts down."""\nfrom codex import *', 'def half(n):\n    """Half of n, in whole numbers."""', 'x, y = 3, 4\nwith open("log.txt") as f:\n    pass\ndisplay.show(round(math.pi, 2))\ndisplay.show(abs(x - y) if x > y else half(y))\n'].every((line) => want.includes(line)), `it is blocks whose Python is the program's (${JSON.stringify(want)})`)
  const saved = await page.evaluate(() => localStorage.getItem('opencodebot.project.v1'))
  let c = await cold({ 'opencodebot.project.v1': saved })
  check(c.askedFor(DRAWERS_PART) === 1 && c.askedFor(EXTRAS_PART) === 1, 'a saved program with drawer and extras blocks loads both parts')
  check(await opened(c.page), 'and opens as a program this version opens')
  const types = await typesOn(c.page)
  check(['ocb_floor_div', 'ocb_pi', 'ocb_round_to', 'ocb_abs', 'logic_ternary', 'ocb_unpack', 'ocb_tuple', 'ocb_with'].every((t) => types.includes(t)), 'with every one of its blocks')
  check((await c.page.evaluate(() => window.openCodeBot._blocksPython())) === want, 'and the same Python, docstrings included')
  check(!c.errors.length, `no errors (${c.errors.join('; ')})`)
  await c.context.close()

  // Saved Python with a docstring: the extras, which write docstrings, load before it becomes blocks.
  c = await cold({ 'opencodebot.project.v1': JSON.stringify({ ...JSON.parse(saved), mode: 'text', python: '"""Just notes."""\nfrom codex import *\n\ndisplay.show(1)\n', blocks: { blocks: { languageVersion: 0, blocks: [] } } }) })
  check(c.askedFor(EXTRAS_PART) === 1, 'saved Python with a docstring loads the extras')
  await c.context.close()
})

await part('When the drawers\' part cannot load, the drawer closes and says so', async () => {
  const c = await cold({}, { offline: true, part: DRAWERS_PART })
  await c.page.evaluate(() => {
    const tb = window.openCodeBot.workspace.workspace.getToolbox()
    tb.setSelectedItem(tb.getToolboxItemById('math'))
  })
  await (await c.page.waitForSelector('.blocklyFlyoutButton:has-text("More")', { timeout: 8000 })).click()
  check(await c.page.waitForSelector('.toast:has-text("did not load")', { timeout: 8000 }).then(() => true, () => false), 'opening Math\'s drawer offline says it did not load')
  check(await c.page.waitForFunction(() => !window.openCodeBot.paletteChoice.paletteFor('codex').open.includes('math'), null, { timeout: 8000 }).then(() => true, () => false), 'and the drawer is closed again')
  check(!c.errors.length, `no errors (${c.errors.join('; ')})`)
  await c.context.close()
})

await part('A program whose only use of the extras is a docstring, when the extras cannot load', async () => {
  await fresh()
  await page.evaluate(async (python) => {
    const app = window.openCodeBot
    await app._librariesFor(python)
    app.workspace.replaceBlocks(app.blocksFromPython(python).state)
  }, 'from codex import *\n\ndef f():\n    """Fn doc."""\n    display.show(1)\n\nf()\n')
  await page.waitForFunction(() => (localStorage.getItem('opencodebot.project.v1') || '').includes('docstring'), null, { timeout: 8000 })
  const saved = await page.evaluate(() => localStorage.getItem('opencodebot.project.v1'))
  check(!/ocb_(tuple|unpack|try|with)/.test(saved), 'its blocks are none of the extras\'')
  const c = await cold({ 'opencodebot.project.v1': saved }, { gone: true, part: EXTRAS_PART })
  check((await c.page.evaluate(() => window.openCodeBot.workspace.unopened)) === 'missing', 'with the extras gone, it is not opened, as a program whose blocks did not load')
  check(await c.page.evaluate(() => !document.getElementById('save-unopened').hidden && /did not load/.test(document.querySelector('#save-unopened h2').textContent)), 'and the card says part of the app did not load')
  check((await c.page.evaluate(() => localStorage.getItem('opencodebot.project.v1'))) === saved, 'the saved program is as it was: its docstring is not rewritten as a comment')
  await c.context.close()
})

await part('A mission opens a default category\'s drawer', async () => {
  await fresh()
  drawersAsked = 0
  const PACK = {
    format: 2,
    id: 'DRAW',
    title: 'Drawers',
    brief: 'For the tests',
    board: 'codex',
    missions: [{ id: 'DRAW_A', title: 'Circles', palette: { more: ['math'] }, flow: [{ type: 'objective', id: 'DRAW_A_1', title: 'Pi', instructions: 'Pi.', code: 'from codex import *\n', goals: [{ md: 'Pi', check: { has: 'math.pi' } }] }] }],
  }
  await page.evaluate(async (text) => {
    const learn = window.openCodeBot.learn
    await learn.keepFile(new File([text], 'draw.json'))
    await learn.open('DRAW')
    learn.tutorial.go({ mission: 0, step: 0 })
  }, JSON.stringify(PACK))
  await openBlockCat('math')
  check(await flyoutHas('ocb_pi'), 'a mission\'s `more: ["math"]` opens Math\'s drawer, with pi in it')
  check(drawersAsked === 1, `loading the drawers' part (${drawersAsked})`)
  await page.evaluate(() => window.openCodeBot.learn.close())
})

await part('A program saved by the version before opens unchanged', async () => {
  // One save per board from the previous version, every palette block in it (tests/fixtures/main-saves.json).
  const SAVES = JSON.parse(readFileSync(new URL('./fixtures/main-saves.json', import.meta.url), 'utf8'))
  for (const { project, python } of SAVES) {
    const c = await cold({ 'opencodebot.device.v1': project.device, 'opencodebot.project.v1': JSON.stringify(project) })
    check(await opened(c.page), `${project.device}: it opens`)
    const now = JSON.parse(await c.page.evaluate(() => JSON.stringify({ python: window.openCodeBot._blocksPython(), project: window.openCodeBot.workspace.toProject() })))
    check(now.python === python, `${project.device}: its Python is what it was`)
    check(JSON.stringify(now.project.blocks) === JSON.stringify(project.blocks), `${project.device}: its blocks are what they were`)
    check(!c.errors.length, `${project.device}: no errors (${c.errors.join('; ')})`)
    await c.context.close()
  }
})

await browser.close()
server?.kill()

if (problems.length) {
  console.log(`\n${problems.length} problem(s):\n${problems.map((p) => `  - ${p}`).join('\n')}`)
  process.exit(1)
}
console.log('\nLibraries: all good.')
