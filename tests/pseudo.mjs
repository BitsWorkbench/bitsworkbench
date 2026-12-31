/**
 * Every word the app shows comes from the string table. The app runs in the
 * pseudo-language en-XA (every letter accented, each string in ⟦ ⟧), and any
 * plain letter on screen is a string that did not go through t() or Blockly's
 * messages. Then the language menu: picking Spanish switches the app and its
 * blocks. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'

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
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))

/**
 * Plain (unaccented) words on screen now: text, the attributes people hear or
 * see (title, aria-label, placeholder, alt), and in Blockly every block's
 * tooltip and dropdown choices. Left out, as they are not the app's words:
 * code (the Python view and editor, the device's terminal), anything marked
 * with its own language (each language's name in the language menu), and the
 * product names CodeBot, CodeX and CodeAIR.
 */
function plainWords() {
  const SKIP = '#terminal-host, .python-view, #python-editor, .blocklyComputeCanvas, script, style, noscript, code'
  const own = document.documentElement.lang
  const found = new Set()
  // Product names stay as they are in every language, as does the maths
  // notation Blockly writes into its own blocks (ln, log10, e^, 10^).
  const NAMES = /\b(CodeBot|CodeX|CodeAIR)\b|^(ln|log10|e\^|10\^)$/g
  // A program's own words are not the app's: its variables' names, and the
  // fields that hold code or notation (a line of Python, a song's notes).
  const ws = window.openCodeBot?.workspace?.workspace
  const spaces = [ws, ws?.getFlyout?.()?.getWorkspace?.()].filter(Boolean)
  const DATA = ['CODE', 'SONG', 'BITS']
  const data = new Set()
  const vars = new Set()
  for (const space of spaces) {
    for (const map of [space.getVariableMap(), space.getPotentialVariableMap?.()]) {
      for (const v of map?.getAllVariables() ?? []) vars.add(v.getName())
    }
    for (const block of space.getAllBlocks(false)) {
      for (const name of DATA) if (block.getField(name)) data.add(block.getFieldValue(name).replace(/\s+/g, ' '))
    }
  }
  const quote = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const VARS = vars.size ? new RegExp(`(^|[^\\w])(${[...vars].map(quote).join('|')})(?![\\w])`, 'g') : null
  const look = (text, where) => {
    if (typeof text !== 'string') return
    const s = text.trim()
    if (data.has(s.replace(/\s+/g, ' '))) return
    // File names (main.py) are the student's, never translated.
    let rest = s.replace(NAMES, '').replace(/[\w-]+(\/[\w-]+)*\.py\b/g, '')
    if (VARS) rest = rest.replace(VARS, '$1')
    if (/[A-Za-z]/.test(rest)) found.add(`${where}: "${s.slice(0, 60)}"`)
  }
  const skipped = (el) => el.closest(SKIP) || el.closest('[lang]')?.lang !== own
  const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement
    if (!el || skipped(el) || !shown(el)) continue
    look(n.textContent, el.id ? `#${el.id}` : el.tagName.toLowerCase() + (el.className?.baseVal ?? el.className ? `.${String(el.className?.baseVal ?? el.className).split(' ')[0]}` : ''))
  }
  for (const el of document.querySelectorAll('[title], [aria-label], [placeholder], [alt]')) {
    // Blockly builds a block's label from its words, which are checked one by one.
    if (skipped(el) || !shown(el) || el.closest('.blocklyBlock')) continue
    for (const a of ['title', 'aria-label', 'placeholder', 'alt']) if (el.hasAttribute(a)) look(el.getAttribute(a), `${el.id ? '#' + el.id : el.tagName.toLowerCase()}[${a}]`)
  }

  // Blockly: tooltips and dropdown choices, on the canvas and in the palette.
  for (const space of spaces) {
    for (const block of space.getAllBlocks(false)) {
      const tip = typeof block.tooltip === 'function' ? block.tooltip() : block.tooltip
      look(tip, `${block.type} tooltip`)
      for (const input of block.inputList) {
        for (const field of input.fieldRow) {
          // A variable's menu lists the program's variables (and Blockly's Rename, Delete).
          if (typeof field.getOptions !== 'function' || field.constructor.name.includes('Variable')) continue
          for (const [label] of field.getOptions(false)) if (typeof label === 'string') look(label, `${block.type} choice`)
        }
      }
    }
  }
  return [...found]
}

async function sweep(label) {
  // Let things settle: toasts and dialogs fade in.
  await page.waitForTimeout(250)
  const words = await page.evaluate(plainWords)
  check(words.length === 0, `${label}${words.length ? ': ' + words.slice(0, 10).join('; ') + (words.length > 10 ? ` and ${words.length - 10} more` : '') : ''}`)
}

async function open(board, { fresh = true, lang = 'en-XA' } = {}) {
  await page.goto(`${BASE}?device=loopback&board=${board}&lang=${lang}`, { waitUntil: 'networkidle' })
  if (fresh) {
    await page.evaluate((b) => {
      localStorage.clear()
      localStorage.setItem('opencodebot.welcome.v1', 'off')
      localStorage.setItem('opencodebot.packs.v1', 'all') // every pack opens (src/learn/open-packs.js)
      localStorage.setItem('opencodebot.device.v1', b)
    }, board)
    await page.reload({ waitUntil: 'networkidle' })
  }
  await page.waitForFunction(() => !!window.openCodeBot)
}

/** Every category of the palette, one after another. */
async function palette(label) {
  const sel = '.blocklyToolboxCategory:visible' // CodeTrek is hidden until an objective has one
  const count = (await page.$$(sel)).length
  const words = new Set()
  for (let i = 0; i < count; i++) {
    await (await page.$$(sel))[i].click()
    await page.waitForTimeout(150)
    for (const w of await page.evaluate(plainWords)) words.add(w)
  }
  await page.keyboard.press('Escape')
  const list = [...words]
  check(count > 5 && list.length === 0, `${label} palette, ${count} categories${list.length ? ': ' + list.slice(0, 10).join('; ') + (list.length > 10 ? ` and ${list.length - 10} more` : '') : ''}`)
}

console.log('pseudo-language (en-XA)')

// First visit: the welcome dialog.
await page.goto(`${BASE}?device=loopback&board=codebot&lang=en-XA`, { waitUntil: 'networkidle' })
await page.evaluate(() => localStorage.clear())
await page.reload({ waitUntil: 'networkidle' })
await page.waitForFunction(() => document.getElementById('modal')?.open)
check(await page.evaluate(() => document.documentElement.lang === 'en-XA'), 'the page says which language it is in')
await sweep('welcome dialog')

for (const [board, name] of [['codebot', 'CodeBot'], ['codex', 'CodeX'], ['codeair', 'CodeAIR']]) {
  await open(board)
  await sweep(`${name}: main screen`)
  await palette(name)
}

await open('codebot')
await page.click('#btn-menu')
await sweep('the ⋯ menu')
await page.keyboard.press('Escape')
await page.click('#device-chip')
await sweep('the device menu')
await page.keyboard.press('Escape')
await page.click('body', { position: { x: 700, y: 880 } })

for (const action of ['help', 'about']) {
  await page.click('#btn-menu')
  await page.click(`#app-menu [data-action="${action}"]`)
  await page.waitForFunction((action) => (action === 'help' ? document.getElementById('help-drawer').dataset.open === 'true' : document.getElementById('modal')?.open), action)
  if (action === 'help') {
    // every topic's page, each in turn
    for (const topic of ['start', 'code', 'sim', 'usb', 'keys']) {
      await page.click(`#help-tab-${topic}`)
      await sweep(`Help, ${topic}`)
    }
  } else await sweep(`the ${action} dialog`)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
}

await page.click('#btn-conn')
await sweep('the connection menu')
await page.click('#btn-connect')
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready')
await page.click('#btn-run')
await page.waitForFunction(() => window.openCodeBot.device.state === 'running')
await sweep('connected and running')
await page.click('#btn-stop')

await page.click('#btn-view')
await sweep('the Python view')
await page.click('#btn-files')
await page.waitForSelector('#files-panel .files-tree')
await sweep('the file browser')
await page.click('#files-panel .files-section[data-store="browser"] [data-act="new-file"]')
await page.fill('#files-name', 'bad/name')
await page.press('#files-name', 'Enter')
await sweep('naming a file, with a mistake')
await page.fill('#files-name', 'empty')
await page.press('#files-name', 'Enter')
await page.waitForFunction(() => document.getElementById('file-name').textContent.startsWith('empty'))
await page.click('#files-panel .files-row:has(.is-current) [data-act="delete"]')
await page.waitForFunction(() => document.getElementById('modal')?.open)
await sweep('deleting a file')
await page.click('#modal button[value="cancel"]')
await page.click('#btn-files')
await page.click('#btn-view')
await sweep('an empty file')

await page.click('#btn-conn')
await page.click('#btn-sim')
// The board on USB gives way to the simulator once agreed to.
await page.waitForFunction(() => document.getElementById('modal')?.open)
await sweep('leaving the board for the simulator')
await page.click('#modal button[value="ok"]')
await page.waitForFunction(() => window.openCodeBot.device.simulating && window.openCodeBot.device.state === 'ready', null, { timeout: 20000 })
await page.waitForTimeout(500)
await sweep('simulating')
// Paused, with Stop, Resume and Step showing.
await page.evaluate(() => window.openCodeBot.device.run('import time\nwhile True:\n    time.sleep(1)\n'))
await page.waitForFunction(() => window.openCodeBot.device.state === 'running', null, { timeout: 10000 })
await page.click('#btn-pause')
await page.waitForFunction(() => window.openCodeBot.device.sim.paused, null, { timeout: 10000 })
await sweep('simulating, paused')
await page.click('#btn-stop')

// Try a Demo!: every step of it, in blocks and then in Python, and the cards and dialogs between.
// (A step's code, `like this`, is code: left as it is.)
await open('codebot')
await page.evaluate(() => { window.openCodeBot.learn.openDemo() })
const demoSteps = async (view) => {
  // Blocks opens at its first step; Python, after the blocks, with a card first.
  if (view === 'Python') {
    await page.waitForSelector('.journey-centre [data-journey="begin"]', { timeout: 15000 })
    await sweep(`the demo in ${view}: its start`)
    await page.click('.journey-centre [data-journey="begin"]')
  }
  await page.waitForSelector('.journey-bubble:not([hidden])', { timeout: 15000 })
  // Each step in turn (the journey's own way there), its hint, and its cheer once met.
  const count = await page.evaluate(() => window.openCodeBot.learn.journey.steps.length)
  for (let i = 0; i < count; i++) {
    const id = await page.evaluate((i) => {
      const j = window.openCodeBot.learn.journey
      j.watcher.stop()
      j._go(i)
      return j.steps[i].id
    }, i)
    await page.waitForTimeout(400)
    await sweep(`the demo in ${view}: ${id}`)
    const hint = page.locator('.journey-bubble [data-journey="hint"]:visible')
    if (await hint.count()) {
      await hint.click()
      await sweep(`the demo in ${view}: ${id}, its hint`)
    }
    // A question: each answer picked in turn, with what each says.
    if (await page.locator('.journey-answers').count()) {
      // In the pack's order, not the order shown (shuffled), so each run sweeps the same states.
      for (const pick of await page.$$eval('.journey-answers [data-journey="answer"]', (els) => els.map((b) => b.dataset.value).sort((a, b) => a - b))) {
        if (!(await page.locator(`.journey-answers [data-value="${pick}"]:not([disabled])`).count())) break
        await page.click(`.journey-answers [data-value="${pick}"]`)
        await sweep(`the demo in ${view}: ${id}, answer ${pick}`)
      }
    } else {
      await page.evaluate(() => window.openCodeBot.learn.journey._met())
      await page.waitForTimeout(300)
      await sweep(`the demo in ${view}: ${id}, met`)
    }
  }
  await page.evaluate((n) => { window.openCodeBot.learn.journey._go(n) }, count)
  await page.waitForSelector('.journey-centre [data-journey="finish"]', { timeout: 5000 })
  await sweep(`the demo in ${view}: the finish`)
  await page.click('.journey-centre [data-journey="finish"]')
  await page.waitForFunction(() => document.getElementById('modal')?.open)
  await sweep(`the demo in ${view}: the end`)
}
await demoSteps('blocks')
await page.click('#modal[open] button[value="choice:again"]')
await demoSteps('Python')
await page.click('#modal[open] button[value="choice:exit"]')

console.log('languages')

// The language menu: each language named in its own language, the current one checked.
await open('codebot', { lang: 'en' })
await page.click('#btn-menu')
const items = await page.$$eval('#lang-menu [role="menuitemradio"]', (els) =>
  els.map((e) => ({ name: e.firstChild.textContent, note: e.querySelector('.lang-note')?.textContent ?? '', lang: e.lang, checked: e.getAttribute('aria-checked') })),
)
check(
  items.some((i) => i.lang === 'en' && i.name === 'English' && !i.note && i.checked === 'true') &&
    items.some((i) => i.lang === 'es' && i.name === 'Español' && i.checked === 'false'),
  `the ⋯ menu offers English and Español (${items.map((i) => i.name).join(', ')})`,
)
check(items.every((i) => !i.note), 'no language carries a note under its name')

// Picking Spanish reloads into it, and stays picked.
await page.goto(`${BASE}?device=loopback&board=codebot`, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.click('#btn-menu')
await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle' }), page.click('#lang-menu [lang="es"]')])
await page.waitForFunction(() => !!window.openCodeBot)
check(await page.evaluate(() => document.documentElement.lang === 'es'), 'picking Español switches the page to Spanish')
check(await page.evaluate(() => document.getElementById('btn-run').textContent.trim() !== 'Run'), 'the buttons are in Spanish')
await page.click('#btn-menu')
check(!(await page.$('#lang-menu .lang-improve')), 'in Spanish, the menu has no translation notice')
await page.click('#app-menu [data-action="about"]')
check(!/automátic/i.test(await page.locator('#modal[open]').innerText()), 'and About says nothing of machine translation')
await page.keyboard.press('Escape')
await (await page.$$('.blocklyToolboxCategory:visible'))[0].click()
await page.waitForTimeout(200)
const words = await page.evaluate(() =>
  [...document.querySelectorAll('.blocklyFlyout .blocklyText')].map((t) => t.textContent).join(' | '),
)
check(!/when program starts|forever|seconds/.test(words) && words.length > 20, `the blocks are in Spanish (${words.slice(0, 80)}…)`)
await page.reload({ waitUntil: 'networkidle' })
check(await page.evaluate(() => document.documentElement.lang === 'es'), 'and it stays Spanish after a reload')
await page.evaluate(() => localStorage.removeItem('opencodebot.lang.v1'))

await browser.close()
server?.kill()

if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('\nAll good.')
