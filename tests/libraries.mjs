/**
 * Libraries (src/blocks/libraries.js, src/workspace/libraries.js): the
 * default palette a beginner sees stays exactly as it was, with "Add a
 * library" at its foot; a library is on while the student has added it, while
 * their program uses it (its blocks, or an import they wrote), or while the
 * open mission names it, in both palettes alike; an import the app writes for
 * its own blocks switches nothing on; a library's "more" drawer opens and
 * closes; and what the student added survives a reload. Run after `npm run build`.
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
const { LIBRARIES = [], librariesImportedBy = () => [], librariesUsedBy = () => [] } = await load('../src/blocks/libraries.js')
// theme.js needs Blockly, which runs only in the page: its colour names are read from its text.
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

await part('A library in the toolbox', () => {
  const ids = (tb) => tb.contents.map((c) => (c.kind === 'sep' ? '|' : c.toolboxitemid)).join(' ')
  const withRandom = toolboxFor('codex', { libraries: ['random'], open: [], only: null })
  const random = withRandom.contents.find((c) => c.toolboxitemid === 'random')
  check(ids(withRandom).includes('radio | random | logic'), 'a library switched on is a category after the board\'s own, set apart')
  check(JSON.stringify(random?.contents.map((i) => i.type || i.kind)) === '["random_below","button"]', 'its drawer is closed: its block, then the "more" button')
  const opened = toolboxFor('codex', { libraries: ['random'], open: ['random'], only: null }).contents.find((c) => c.toolboxitemid === 'random')
  check(JSON.stringify(opened?.contents.map((i) => i.type || i.kind)) === '["random_below","button","random_range"]', 'open, the drawer\'s blocks follow the button')
  const only = toolboxFor('codex', { libraries: ['random'], open: [], only: ['screen', 'random'] })
  check(ids(only) === 'codetrek screen | random', 'a mission\'s `only` shows those categories and no others (the CodeTrek stays), with no separator left over')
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
  for (const id of libIds) {
    check(!others.has(id), `library ${id} is no other category's id on any board`)
    check(!styles.has(id), `library ${id}'s colour is no other category's`)
    check(!!HUE[id], `library ${id} has its colour in HUE`)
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

const LIBS_KEY = 'opencodebot.libraries.v1'
/** A fresh CodeX page: nothing saved, nothing added. */
async function fresh() {
  await page.goto(`${BASE}?device=loopback`, { waitUntil: 'networkidle' })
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
  await reload()
}
async function reload() {
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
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
  check(JSON.stringify(await blockCats()) === JSON.stringify(DEFAULT_CODEX), 'CodeX\'s blocks palette is the default, then "Add a library"')
})

await part('Add a library, in blocks', async () => {
  await openBlockCat('add-library')
  check(await clickWhenThere('.blocklyFlyoutButton:has-text("Add 🎲 Random")'), 'the list has an Add button for Random')
  check(await randomOn(), 'it puts the Random category in the palette')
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

await part('Kept over a reload', async () => {
  await reload()
  check(await randomOn(), 'a library the student added is there after a reload')
})

await part('The Python palette follows the same libraries', async () => {
  await toPython()
  check(await clickWhenThere('.py-cat[data-id="random"]'), 'Random is a category of the Python palette too')
  check((await page.locator('.py-flyout .snippet').allInnerTexts()).join('|') === 'random.randrange(10)', 'its card is the Python its block makes')
  check(await clickWhenThere('.py-more'), 'it has a More button')
  check(await waitFor(() => [...document.querySelectorAll('.py-flyout .snippet')].map((s) => s.innerText).join('|') === 'random.randrange(10)|random.randrange(1, 7)'), 'which opens the drawer\'s card')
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

await browser.close()
server?.kill()

if (problems.length) {
  console.log(`\n${problems.length} problem(s):\n${problems.map((p) => `  - ${p}`).join('\n')}`)
  process.exit(1)
}
console.log('\nLibraries: all good.')
