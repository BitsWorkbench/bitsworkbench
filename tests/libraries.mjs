/**
 * Libraries (src/blocks/libraries.js, src/workspace/libraries.js): the
 * default palette a beginner sees stays exactly as it was, with "Add a
 * library" at its foot; a library is switched on by the student, by an import
 * in their Python, or by the open mission, in both palettes alike; its "more"
 * drawer opens and closes; what the student switched on survives a reload; and
 * a library the program uses never leaves. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { toolboxFor, DEFAULT_PALETTE } from '../src/blocks/toolbox.js'
import { librariesImportedBy, librariesUsedBy } from '../src/blocks/libraries.js'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

// ------------------------------------------------------------ no browser

console.log('The default palette, as it was')
// tests/fixtures/default-palette.json is each board's default palette, block for block: a
// change to it is a change to what every beginner sees, and is made there on purpose.
const DEFAULT = JSON.parse(readFileSync(new URL('./fixtures/default-palette.json', import.meta.url), 'utf8'))
const shape = (contents) =>
  contents.map((c) =>
    c.kind === 'sep'
      ? 'sep'
      : { id: c.toolboxitemid, ...(c.custom ? { custom: c.custom } : {}), ...(c.hidden ? { hidden: c.hidden } : {}), blocks: (c.base || c.contents || []).filter((i) => i.kind === 'block').map(({ kind, ...rest }) => rest) },
  )
for (const board of Object.keys(DEFAULT)) {
  const now = shape(toolboxFor(board).contents)
  const last = now.pop()
  check(JSON.stringify(now) === JSON.stringify(DEFAULT[board]), `${board}: every category and block of the default palette is where it was`)
  check(last.id === 'add-library' && last.custom === 'LIBRARIES', `${board}: "Add a library" is the one thing added, at the foot`)
  check(JSON.stringify(toolboxFor(board)) === JSON.stringify(toolboxFor(board, DEFAULT_PALETTE)), `${board}: no palette given is the default palette`)
}

console.log('A library in the toolbox')
const ids = (tb) => tb.contents.map((c) => (c.kind === 'sep' ? '|' : c.toolboxitemid)).join(' ')
const withRandom = toolboxFor('codex', { libraries: ['random'], open: [], only: null })
const random = withRandom.contents.find((c) => c.toolboxitemid === 'random')
check(ids(withRandom).includes('radio | random | logic'), 'a library switched on is a category after the board\'s own, set apart')
check(JSON.stringify(random.contents.map((i) => i.type || i.kind)) === '["random_below","button"]', 'its drawer is closed: its block, then the "more" button')
const opened = toolboxFor('codex', { libraries: ['random'], open: ['random'], only: null }).contents.find((c) => c.toolboxitemid === 'random')
check(JSON.stringify(opened.contents.map((i) => i.type || i.kind)) === '["random_below","button","random_range"]', 'open, the drawer\'s blocks follow the button')
const only = toolboxFor('codex', { libraries: ['random'], open: [], only: ['screen', 'random'] })
check(ids(only) === 'codetrek screen | random', 'a mission\'s `only` shows those categories and no others (the CodeTrek stays), with no separator left over')

console.log('Which libraries a program imports')
for (const [text, want] of [
  ['import random\n', true],
  ['from random import randrange\n', true],
  ['import os, random\n', true],
  ['import random as r\n', true],
  ['def f():\n    import random\n', true],
  ['# import random\n', false],
  ['print("import random")\n', false],
  ['import randomness\n', false],
  ['from codex import *\n', false],
]) {
  check(librariesImportedBy(text, 'codex').includes('random') === want, `${JSON.stringify(text.trim())} ${want ? 'switches Random on' : 'does not'}`)
}
check(JSON.stringify(librariesUsedBy(['codex_show', 'random_range'], 'codex')) === '["random"]', 'a block from a library\'s drawer counts as using it')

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
await page.reload({ waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)

/** The blocks' categories on show, by id. */
const blockCats = () =>
  page.evaluate(() =>
    window.openCodeBot.workspace.workspace
      .getToolbox()
      .getToolboxItems()
      .filter((i) => i.getName && i.isVisible())
      .map((i) => i.getId()),
  )
const hasRandom = async () => (await blockCats()).includes('random')
/** Open a blocks category by its id, as a click on it does. */
const openBlockCat = (id) =>
  page.evaluate((id) => {
    const tb = window.openCodeBot.workspace.workspace.getToolbox()
    tb.setSelectedItem(tb.getToolboxItemById(id))
  }, id)
const flyoutTypes = () => page.evaluate(() => window.openCodeBot.workspace.workspace.getToolbox().getFlyout().getWorkspace().getTopBlocks(true).map((b) => b.type))
const waitFor = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 10000 }).then(() => true, () => false)
const randomOn = () => waitFor(() => window.openCodeBot.workspace.workspace.getToolbox().getToolboxItemById('random')?.isVisible())
const randomOff = () => waitFor(() => !window.openCodeBot.workspace.workspace.getToolbox().getToolboxItemById('random'))

console.log('A beginner\'s palette')
const fresh = await blockCats()
check(JSON.stringify(fresh) === JSON.stringify(['basics', 'screen', 'lights', 'sound', 'sensors', 'radio', 'logic', 'loops', 'math', 'text', 'lists', 'variables', 'functions', 'python', 'my-blocks', 'add-library']), 'CodeX\'s blocks palette is the default, then "Add a library"')

console.log('Add a library, in blocks')
await openBlockCat('add-library')
await page.waitForSelector('.blocklyFlyoutButton:has-text("Add 🎲 Random")')
await page.click('.blocklyFlyoutButton:has-text("Add 🎲 Random")')
check(await randomOn(), 'the flyout\'s Add button puts the Random category in the palette')
check(await waitFor(() => !!document.querySelector('.blocklyFlyoutButton') && [...document.querySelectorAll('.blocklyFlyoutButton')].some((b) => b.textContent.includes('Remove 🎲 Random'))), 'and the list offers to remove it again, still open')
await openBlockCat('random')
await page.waitForFunction(() => window.openCodeBot.workspace.workspace.getToolbox().getFlyout().isVisible())
check(JSON.stringify(await flyoutTypes()) === '["random_below"]', 'the category shows its block, its drawer closed')
await page.click('.blocklyFlyoutButton:has-text("More")')
check(await waitFor(() => window.openCodeBot.workspace.workspace.getToolbox().getFlyout().getWorkspace().getTopBlocks(true).some((b) => b.type === 'random_range')), '"More" opens the drawer, the category still open')
check((await page.evaluate(() => window.openCodeBot.workspace.workspace.getToolbox().getSelectedItem()?.getId())) === 'random', 'with the same category selected')
await page.click('.blocklyFlyoutButton:has-text("Fewer")')
check(await waitFor(() => !window.openCodeBot.workspace.workspace.getToolbox().getFlyout().getWorkspace().getTopBlocks(true).some((b) => b.type === 'random_range')), '"Fewer" closes it')

console.log('Kept over a reload')
await page.reload({ waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
check(await randomOn(), 'a library the student added is there after a reload')

console.log('The Python palette follows the same libraries')
await page.click('#btn-view')
await page.waitForSelector('.py-cat[data-id="random"]')
check(true, 'Random is a category of the Python palette too')
await page.click('.py-cat[data-id="random"]')
check((await page.locator('.py-flyout .snippet').allInnerTexts()).join('|') === 'random.randrange(10)', 'its card is the Python its block makes')
await page.click('.py-more')
check(await waitFor(() => [...document.querySelectorAll('.py-flyout .snippet')].map((s) => s.innerText).join('|') === 'random.randrange(10)|random.randrange(1, 7)'), 'its "More" drawer opens with the drawer\'s card')
check(await page.evaluate(() => document.activeElement?.classList.contains('py-more')), 'the focus stays on the drawer\'s button')
await page.click('.py-cat[data-id="add-library"]')
await page.click('.py-lib[data-do="remove"]')
check(await waitFor(() => !document.querySelector('.py-cat[data-id="random"]')), 'Remove in the Python palette\'s list takes it out')
check(await randomOff(), 'and out of the blocks palette too')
check((await page.evaluate(() => localStorage.getItem('opencodebot.libraries.v1'))) === '{"codex":[]}', 'and the browser forgets it')

console.log('An import switches its library on')
await page.evaluate(() => {
  window.openCodeBot.pythonEditor.value = 'from codex import *\nimport random\n\nn = random.randrange(4)\ndisplay.show(n)\n'
})
check(await waitFor(() => !!document.querySelector('.py-cat[data-id="random"]')), 'typing `import random` puts Random in the Python palette')
await page.click('#btn-view')
await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'blocks')
check(await randomOn(), 'turned into blocks, Random is in the blocks palette')
check(await page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false).some((b) => b.type === 'random_below')), 'and random.randrange(4) is its block')
await openBlockCat('add-library')
check(await waitFor(() => [...document.querySelectorAll('.blocklyFlyoutLabel')].some((l) => l.textContent.includes('Your program uses it'))), 'while the program uses it, the list says so and offers no Remove')

console.log('A program that uses a library keeps it')
// (The program saves itself a moment after a change.)
await page.waitForFunction(() => (localStorage.getItem('opencodebot.project.v1') || '').includes('random_below'))
await page.evaluate(() => {
  localStorage.setItem('opencodebot.libraries.v1', '{}')
})
await page.reload({ waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
check(await randomOn(), 'a saved program with a Random block opens with Random in the palette, even with nothing kept')
check(await page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false).some((b) => b.type === 'random_below')), 'and opens as it was saved')

console.log('A mission\'s palette')
await page.evaluate(() => {
  window.openCodeBot.workspace.clear()
  localStorage.setItem('opencodebot.libraries.v1', '{}')
})
await page.waitForFunction(() => !(localStorage.getItem('opencodebot.project.v1') || '').includes('random_below'))
await page.reload({ waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
check(!(await hasRandom()), 'with nothing using it, Random is off again')
const objective = (id, more = {}) => ({ type: 'objective', id, title: id, instructions: 'Roll.', code: 'from codex import *\n', goals: [{ md: 'Roll', check: { has: 'random.randrange(...)' } }], ...more })
const PACK = {
  format: 1,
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
check(await waitFor(() => window.openCodeBot.workspace.workspace.getToolbox().getFlyout().getWorkspace().getTopBlocks(true).some((b) => b.type === 'random_range')), 'its `more` opens Random\'s drawer')
await page.evaluate(() => window.openCodeBot.learn.tutorial.go({ mission: 0, step: 1 }))
check(await waitFor(() => window.openCodeBot.workspace.workspace.getToolbox().getToolboxItems().filter((i) => i.getName && i.isVisible()).map((i) => i.getId()).join(' ') === 'screen random'), 'an objective\'s `only` shows only its categories')
await page.evaluate(() => window.openCodeBot.learn.tutorial.go({ mission: 1, step: 0 }))
check(await randomOff(), 'the next mission, which names no library, has the default palette again')
check(JSON.stringify(await blockCats()) === JSON.stringify(fresh), 'exactly the default')

await browser.close()
server?.kill()

if (problems.length) {
  console.log(`\n${problems.length} problem(s):\n${problems.map((p) => `  - ${p}`).join('\n')}`)
  process.exit(1)
}
console.log('\nLibraries: all good.')
