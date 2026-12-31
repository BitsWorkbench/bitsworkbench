/**
 * Accessibility: an automated WCAG check (axe-core) on the screens teachers
 * and students use, plus the keyboard paths a mouse-free user needs.
 * Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')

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

/** Run axe on the page as it is now; report each violation as a failure. */
async function audit(label) {
  // Check what people see once things settle, not a button halfway through
  // a colour change or a toast still fading in. Endless animations (the
  // busy dot's pulse) are left alone.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => {})),
    ),
  )
  if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ content: AXE })
  const violations = await page.evaluate(async () => {
    const result = await window.axe.run(
      {
        // Blockly's off-screen canvas for measuring text: not content.
        exclude: [['.blocklyComputeCanvas']],
      },
      { resultTypes: ['violations'], runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] },
    )
    return result.violations.map((v) => `${v.id} (${v.nodes.length}): ${v.nodes[0]?.target.join(' ')}`)
  })
  check(violations.length === 0, `axe: ${label}${violations.length ? ' -> ' + violations.join('; ') : ''}`)
}

/**
 * Every word on a block, in the workspace and in each category's palette:
 * text needs 4.5:1 against what is behind it (the block, or a field's own
 * pill), and the glyphs on a block (dropdown arrows, quotes, + and -) are
 * drawn dark. axe cannot see into Blockly's SVG, so this measures it here.
 */
async function blockText(label) {
  const sel = '.blocklyToolboxCategory:visible' // CodeTrek is hidden until an objective has one
  const bad = new Set()
  const colours = new Set()
  let words = 0
  const measure = () =>
    page.evaluate(() => {
      const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number)
      const lum = ([r, g, b]) => {
        const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
      }
      const ratio = (a, b) => {
        const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m)
        return (x + 0.05) / (y + 0.05)
      }
      // What is drawn behind a field: its own opaque pill, else its block.
      const behind = (field) => {
        const pill = field.querySelector(':scope > rect')
        if (pill) {
          const style = getComputedStyle(pill)
          const c = rgb(style.fill)
          if (style.fill !== 'none' && (c[3] ?? 1) > 0 && Number(style.fillOpacity) > 0) return c
        }
        const block = field.closest('.blocklyBlock')
        return rgb(getComputedStyle(block.querySelector(':scope > .blocklyPath')).fill)
      }
      const out = { words: 0, bad: [] }
      for (const text of document.querySelectorAll('.blocklyBlock text.blocklyText')) {
        if (!text.getBoundingClientRect().width || !text.textContent.trim()) continue
        out.words++
        // (A many-line field's text sits one group deeper than its pill.)
        const r = ratio(rgb(getComputedStyle(text).fill), behind(text.closest('.blocklyField') || text.parentElement))
        if (r < 4.5) out.bad.push(`"${text.textContent.trim()}" ${r.toFixed(2)}:1`)
      }
      const glyphs = '.blocklyBlock .blocklyDropdownField > image, .blocklyBlock .blocklyImageField > image'
      for (const img of document.querySelectorAll(glyphs)) {
        if (!img.getBoundingClientRect().width) continue
        if (!/brightness\(0\)/.test(getComputedStyle(img).filter)) {
          out.bad.push(`a white glyph (${img.parentElement.getAttribute('class')})`)
        }
      }
      return out
    })
  const add = (r) => {
    words += r.words
    for (const b of r.bad) bad.add(b)
  }
  // Each block in a palette wears its category's colour, Blockly's own
  // blocks included (they ask for style names of their own).
  const offColour = () =>
    page.evaluate(() => {
      const toolbox = window.openCodeBot.workspace.workspace.getToolbox()
      const item = toolbox.getSelectedItem()
      const want = item?.getColour?.()?.toLowerCase()
      if (!want) return []
      const flyout = toolbox.getFlyout().getWorkspace()
      return flyout
        .getTopBlocks(false)
        .filter((b) => b.getColour().toLowerCase() !== want)
        .map((b) => `${b.type} is ${b.getColour()}, not ${item.getName()}'s ${want}`)
    })
  add(await measure()) // the program on the canvas
  const count = (await page.$$(sel)).length
  for (let i = 0; i < count; i++) {
    await (await page.$$(sel))[i].click()
    await page.waitForTimeout(150)
    add(await measure())
    for (const o of await offColour()) colours.add(o)
  }
  await page.keyboard.press('Escape')
  const list = [...bad]
  const more = list.length > 8 ? ` and ${list.length - 8} more` : ''
  check(
    words > 20 && list.length === 0,
    `block text contrast, ${label} (${words} words, ${count} categories)${list.length ? ': ' + list.slice(0, 8).join('; ') + more : ''}`,
  )
  const off = [...colours]
  check(
    off.length === 0,
    `every palette block has its category's colour, ${label}${off.length ? ': ' + off.slice(0, 8).join('; ') : ''}`,
  )
}

// First visit: the welcome dialog.
await page.goto(`${BASE}?device=loopback&board=codebot`, { waitUntil: 'networkidle' })
await page.evaluate(() => localStorage.clear())
await page.reload({ waitUntil: 'networkidle' })
await page.waitForFunction(() => document.getElementById('modal')?.open)
await audit('welcome dialog')

/**
 * The app afresh on a board, past the welcome. The storage is set from a page
 * of the site that runs no app (the licenses), so the app page being left
 * cannot write over it afterwards: its save as the page hides, or a save it
 * had waiting, would put back its own board.
 */
async function startOn(board) {
  await page.goto(`${BASE}licenses/`, { waitUntil: 'load' })
  await page.evaluate((b) => {
    localStorage.clear()
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.packs.v1', 'all') // every pack opens (src/learn/open-packs.js)
    localStorage.setItem('opencodebot.device.v1', b)
  }, board)
  await page.goto(`${BASE}?device=loopback&board=${board}`, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
}

await startOn('codebot')
await audit('main screen')
await blockText('CodeBot')

// Connected, so Run and Stop are enabled and their contrast counts.
await page.click('#btn-conn')
await audit('the connection menu')
await page.click('#btn-connect')
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready')
await page.click('#btn-run')
await page.waitForFunction(() => window.openCodeBot.device.state === 'running')
await audit('connected and running')
check(
  await page.evaluate(() => ['btn-run', 'btn-pause', 'btn-step'].every((id) => document.getElementById(id).hidden) && !document.getElementById('btn-stop').hidden),
  'a board running shows Stop only (no Pause or Step off the simulator)',
)
check(
  await page.evaluate(() => document.getElementById('btn-term-toggle').hidden && document.getElementById('panel-sim').hidden),
  'with no simulator the terminal fills the side and cannot be closed',
)

await page.click('#btn-view')
await audit('the Python view, to edit')
await page.click('.py-cat >> nth=0')
await audit('the Python palette open')
await page.keyboard.press('Escape')
await page.click('#btn-palette-size')
await audit('the Python palette small')
await page.click('#btn-view')
await audit('the block palette small')
await page.click('#btn-palette-size')
await page.click('#btn-view')
await page.click('#btn-files')
await page.waitForSelector('#files-panel [data-act="attach"]')
await audit('the file browser open, in Python')
await page.click('#files-panel .files-section[data-store="browser"] [data-act="new-file"]')
await page.waitForSelector('#files-name')
await audit('naming a new file')
await page.keyboard.press('Escape')
await page.click('#btn-view')
await audit('the file browser open, with the blocks')
await page.click('#btn-files')

await page.click('#btn-menu')
await audit('the ⋯ menu open')
await page.keyboard.press('Escape')
check(await page.evaluate(() => document.getElementById('app-menu').hidden), 'Escape closes the ⋯ menu')
check(await page.evaluate(() => document.activeElement.id === 'btn-menu'), 'and returns focus to its button')

await page.click('#device-chip')
await audit('device menu open')
await page.keyboard.press('Escape')

await page.click('#btn-learn')
await page.waitForSelector('#learn-drawer[data-open="true"] .ex-boards')
await page.evaluate(() => (document.querySelector('#learn-drawer .ex-more').open = true))
await page.waitForTimeout(300)
await audit('Learn panel')
check(
  await page.evaluate(() => document.querySelector('#learn-drawer [data-ex-device][aria-pressed="true"]')?.textContent === 'CodeBot'),
  'the Learn panel says which board it shows (aria-pressed)',
)
await page.keyboard.press('Escape')

// A mission pack's tutorial pane, at a pack, at an objective and at a quiz.
{
  const pack = {
    format: 1,
    id: 'A11Y',
    title: 'Pack',
    brief: 'For the audit',
    board: 'codebot',
    missions: [
      {
        id: 'A11Y_M',
        title: 'Mission',
        brief: 'Its brief',
        flow: [
          { type: 'objective', id: 'A11Y_O', title: 'Objective', instructions: '--Concept--An idea.--/Concept--\n\nDo this.', goals: [{ md: 'A goal', check: { runs: true } }], hints: ['A hint'] },
          { type: 'quiz', id: 'A11Y_Q', title: 'Quiz', questions: [{ id: 'A11Y_Q1', q: 'Which?', answers: [{ a: 'This', correct: true }, { a: 'That' }] }] },
        ],
      },
    ],
  }
  await page.setInputFiles('#pack-input', { name: 'pack.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(pack)) })
  await page.waitForSelector('#learn-drawer[data-open="true"] .pack-card.is-fresh')
  await audit('Learn, a pack from a file added')
  await page.click('#learn-drawer .pack-card.is-fresh')
  await page.waitForFunction(() => !document.getElementById('learn-pane').hidden)
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()))
  await audit('tutorial pane, a pack')
  await page.click('#learn-pane [data-mission="0"]')
  await page.click('#learn-pane [data-learn="next"]')
  await audit('tutorial pane, an objective')
  await page.click('#learn-pane [data-learn="next"]')
  await page.click('#learn-pane .learn-answer >> text=That')
  await audit('tutorial pane, a quiz with a wrong answer picked')
  await page.click('#learn-rail .rail-toggle')
  await page.waitForFunction(() => document.querySelector('.workarea').dataset.drawer === 'closed')
  await audit('mission rail, the drawer put away')
  await page.click('#learn-rail .rail-toggle')
  await page.click('#learn-pane [data-learn="close"]')
}

await page.click('#btn-menu')
await page.click('[data-action="help"]')
await page.waitForFunction(() => document.getElementById('help-drawer').dataset.open === 'true')
await page.waitForTimeout(300)
await audit('Help drawer')
for (const topic of ['code', 'sim', 'usb', 'keys']) {
  await page.keyboard.press('ArrowDown')
  await audit(`Help drawer, ${topic}`)
}
check(
  await page.evaluate(() => document.activeElement.id === 'help-tab-keys' && /No mouse/.test(document.getElementById('help-page-keys').textContent)),
  'Help explains keyboard use, its tabs reached with the arrow keys',
)
await page.keyboard.press('Escape')
await page.waitForTimeout(300)
check(await page.evaluate(() => document.activeElement.id === 'btn-menu' && !document.getElementById('app').inert), 'Esc puts Help away, back to the ⋯ menu')

// The heading is the name alone (no Beta mark), and About says how to report a problem
// and names no other project's Python.
check(
  await page.evaluate(() => !/Beta/.test(document.querySelector('h1')?.textContent || '')),
  'the heading carries no "Beta" mark',
)
await page.click('#btn-menu')
await page.click('[data-action="about"]')
await audit('About dialog')
check(
  await page.evaluate(() => !!document.querySelector('#modal a[href$="/bitsworkbench/issues"]')),
  'About links to GitHub issues for reporting a problem',
)
check(
  await page.evaluate(() => !/CircuitPython|Adafruit/.test(document.getElementById('modal').textContent)),
  'About says Python, not CircuitPython',
)
await page.keyboard.press('Escape')

// Share, by keyboard: the panel, and the question a shared link asks.
await page.focus('#btn-share')
await page.keyboard.press('Enter')
await page.waitForSelector('#modal[open] .share-link')
await audit('Share panel')
check(await page.evaluate(() => document.activeElement?.value === 'ok'), 'Share opens on its Copy button')
const sharedLink = await page.inputValue('.share-link')
await page.keyboard.press('Escape')
await page.waitForFunction(() => !document.getElementById('modal').open)
check(await page.evaluate(() => document.activeElement?.id === 'btn-share'), 'Esc closes Share, back to its button')
await page.evaluate((hash) => { location.hash = hash }, new URL(sharedLink).hash)
await page.waitForSelector('#modal[open] .share-name')
await audit('a shared project, asked about')
await page.keyboard.press('Escape')
await page.waitForFunction(() => !document.getElementById('modal').open && !location.hash)

// --- Keyboard paths ---------------------------------------------------------
check(await page.evaluate(() => document.querySelector('h1')?.textContent.trim().length > 0), 'the page has a heading')
check(
  await page.evaluate(() => document.getElementById('status-msg').getAttribute('role') === 'status'),
  'status messages are announced (role=status)',
)

// Splitter moves with the keyboard and reports where it is.
const before = await page.evaluate(() => Number(document.getElementById('splitter').getAttribute('aria-valuenow')))
await page.focus('#splitter')
await page.keyboard.press('ArrowLeft')
await page.keyboard.press('ArrowLeft')
const after = await page.evaluate(() => Number(document.getElementById('splitter').getAttribute('aria-valuenow')))
check(after < before, `arrow keys move the divider (${before} -> ${after})`)

// A block can be added without a mouse: T for the palette, arrows, Enter.
// (Stop shows only while the program runs.)
if (await page.isVisible('#btn-stop')) await page.click('#btn-stop')
const blocksBefore = await page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false).length)
// The first category shown (CodeTrek's, above it, is hidden until an objective has one).
await page.evaluate(() => [...document.querySelectorAll('.blocklyToolboxCategoryContainer')].find((c) => c.offsetParent)?.focus())
await page.keyboard.press('ArrowDown') // Drive
await page.keyboard.press('ArrowRight') // into its blocks
await page.keyboard.press('Enter') // add it
await page.waitForTimeout(300)
const blocksAfter = await page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false).length)
check(blocksAfter > blocksBefore, 'a block can be added with the keyboard alone')

// Reduced motion is respected.
await page.emulateMedia({ reducedMotion: 'reduce' })
const toastMs = await page.evaluate(() => {
  const probe = document.createElement('div')
  probe.className = 'toast'
  document.getElementById('toast-stack').append(probe)
  const ms = parseFloat(getComputedStyle(probe).animationDuration) * 1000
  probe.remove()
  return ms
})
check(toastMs < 1, `animations are switched off for reduced motion (${toastMs}ms)`)
await page.emulateMedia({ reducedMotion: 'no-preference' })

// A new, empty file, with its "drag blocks here" hint showing.
await page.click('#btn-files')
await page.click('#files-panel .files-section[data-store="browser"] [data-act="new-file"]')
await page.fill('#files-name', 'empty')
await page.press('#files-name', 'Enter')
await page.waitForFunction(() => !document.getElementById('blocks-hint').hidden)
await page.click('#btn-files')
await audit('empty file')

// The other boards' palettes have their own blocks.
for (const [id, name] of [['codex', 'CodeX'], ['codeair', 'CodeAIR']]) {
  await startOn(id)
  check(await page.evaluate((b) => window.openCodeBot.workspace.targetId === b, id), `the palette is ${name}'s`)
  await blockText(name)
}
await startOn('codebot')

// Simulating: the simulator's view, its controls and its status in the side pane.
await page.click('#btn-conn')
await page.click('#btn-sim')
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready', null, { timeout: 20000 })
await page.waitForTimeout(500)
await audit('simulating')

// The run controls from the keyboard: Run hands focus to Stop; Pause shows
// Step, which stays (with Pause, now Resume) until the program stops.
// A program that runs until stopped: the starter drives for a second, and a
// busy machine reached Pause after it had already finished.
await page.evaluate(() =>
  window.openCodeBot.workspace.loadProject({
    blocks: {
      blocks: {
        languageVersion: 0,
        blocks: [{
          type: 'ocb_forever', x: 40, y: 40,
          inputs: { DO: { block: { type: 'ocb_wait', inputs: { SECS: { shadow: { type: 'math_number', fields: { NUM: 0.1 } } } } } } },
        }],
      },
    },
  }),
)
const shown = () =>
  page.evaluate(() => ['btn-run', 'btn-stop', 'btn-pause', 'btn-step'].filter((id) => !document.getElementById(id).hidden).join(' '))
check((await shown()) === 'btn-run btn-step', `at rest in the simulator Run and Step show (${await shown()})`)
await page.focus('#btn-run')
await page.keyboard.press('Enter')
await page.waitForFunction(() => window.openCodeBot.device.state === 'running')
check((await shown()) === 'btn-stop btn-pause', `running: Stop and Pause (${await shown()})`)
check(await page.evaluate(() => document.activeElement.id === 'btn-stop'), 'Run hands the keyboard to Stop')
await page.focus('#btn-pause')
await page.keyboard.press('Enter')
await page.waitForFunction(() => window.openCodeBot.device.sim.paused)
check((await shown()) === 'btn-stop btn-pause btn-step', `paused: Stop, Resume and Step (${await shown()})`)
check(await page.evaluate(() => document.querySelector('#btn-pause .btn-text').textContent === 'Resume'), 'paused, Pause says Resume')
await audit('simulating, paused')
await page.keyboard.press('Enter') // Resume
await page.waitForFunction(() => !window.openCodeBot.device.sim.paused)
check((await shown()) === 'btn-stop btn-pause btn-step', `resumed: Step stays until the program stops (${await shown()})`)
await page.focus('#btn-stop')
await page.keyboard.press('Enter')
await page.waitForFunction(() => window.openCodeBot.device.state === 'ready')
check((await shown()) === 'btn-run btn-step', `stopped: Run and Step again (${await shown()})`)
check(await page.evaluate(() => document.activeElement.id === 'btn-run'), 'Stop hands the keyboard back to Run')

// The terminal panel under the simulator: closed to its header at first,
// opened with its button, resized with the arrow keys, and closed again.
const termH = () => page.evaluate(() => Math.round(document.getElementById('panel-terminal').getBoundingClientRect().height))
check(
  await page.evaluate(() => document.getElementById('term-body').hidden && document.getElementById('btn-term-toggle').ariaExpanded === 'false' && document.getElementById('btn-term-title').ariaExpanded === 'false'),
  'the terminal starts closed to its header, and its toggle and title say so',
)
await page.focus('#btn-term-toggle')
await page.keyboard.press('Enter')
check(await page.evaluate(() => !document.getElementById('term-body').hidden && document.getElementById('btn-term-toggle').ariaExpanded === 'true'), 'the toggle opens it (aria-expanded true)')
const h0 = await termH()
await page.focus('#term-splitter')
await page.keyboard.press('ArrowUp')
await page.keyboard.press('ArrowUp')
const h1 = await termH()
check(h1 > h0, `Up arrow makes the terminal taller (${h0} -> ${h1})`)
check(
  await page.evaluate(() => document.getElementById('term-splitter').getAttribute('aria-orientation') === 'horizontal'),
  'the terminal divider is a horizontal separator',
)
await page.focus('#btn-term-toggle')
await page.keyboard.press('Enter')
check(
  await page.evaluate(() => document.getElementById('term-body').hidden && document.getElementById('btn-term-toggle').ariaExpanded === 'false'),
  'the toggle closes the terminal to its header (aria-expanded false)',
)
await audit('simulating, terminal closed')
await page.keyboard.press('Enter')
check(await page.evaluate(() => !document.getElementById('term-body').hidden), 'and opens it again')

await browser.close()
server?.kill()

if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('\nAll good.')
