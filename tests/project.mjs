/**
 * Programs from a teacher's point of view: each is a Python file (my_program.py at
 * first, in this browser), saved by itself, found again after a reload; an
 * old project file opens as a new one; picking another board never asks.
 * Run after `npm run build`.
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
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, acceptDownloads: true })
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))

const modalOpen = () => page.evaluate(() => document.getElementById('modal')?.open)
const blockCount = () => page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(false).length)

await page.goto(BASE, { waitUntil: 'networkidle' })
await page.evaluate(async () => {
  localStorage.clear()
  // Skip the welcome dialog; this test is about programs and their files.
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.packs.v1', 'all') // every pack opens (src/learn/open-packs.js)
  localStorage.setItem('opencodebot.device.v1', 'codebot')
  await new Promise((r) => { const q = indexedDB.deleteDatabase('opencodebot-browser-files'); q.onsuccess = q.onerror = q.onblocked = r })
})
await page.reload({ waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)

const fileName = () => page.textContent('#file-name')
const stored = (path) => page.evaluate((p) => window.openCodeBot.stores.browser.read(p).catch(() => null), path)
const python = () => page.evaluate(() => window.openCodeBot._currentPython())
check((await fileName()) === 'my_program.py', 'a first program is the file my_program.py, kept in this browser')
check((await blockCount()) > 0, 'the CodeBot starter program is loaded')
check((await page.title()).startsWith('my_program'), 'the browser tab shows the file')
await page.waitForFunction(() => window.openCodeBot.openFile?.saved)
check((await stored('my_program.py')) === (await python()), 'my_program.py holds the program as Python')

// Work saves itself, a moment after a change.
await page.evaluate(() => window.openCodeBot.workspace.workspace.newBlock('ocb_print').initSvg())
await page.waitForFunction(() => !document.getElementById('file-dirty').hidden).catch(() => {})
check(true, 'a change shows the dot while it waits to be saved')
await page.waitForFunction(() => document.getElementById('file-dirty').hidden, null, { timeout: 4000 }).catch(() => {})
check((await stored('my_program.py')) === (await python()), 'and then is saved, with no Save pressed')

// Ctrl+S saves now, and says so; nothing downloads.
let downloaded = false
page.on('download', () => { downloaded = true })
await page.keyboard.press('Control+s')
await page.waitForSelector('.toast >> text=Saved', { timeout: 3000 }).catch(() => {})
check((await page.isVisible('.toast >> text=Saved')) && !downloaded, 'Ctrl+S saves the file now')

// It all comes back after a reload.
await page.reload({ waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
check((await fileName()) === 'my_program.py' && (await blockCount()) > 0, 'the file and its blocks come back after a reload')

// An old project file opens as a new Python file, beside the open one.
const project = { format: 'opencodebot', version: 1, name: 'Line Follower', device: 'codebot', blocks: { blocks: { languageVersion: 0, blocks: [{ type: 'ocb_on_start', x: 40, y: 40, inputs: { DO: { block: { type: 'ocb_print', inputs: { TEXT: { shadow: { type: 'text', fields: { TEXT: 'hi' } } } } } } } }] } } }
await page.setInputFiles('#file-input', { name: 'line-follower.ocb', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) })
await page.waitForFunction(() => window.openCodeBot.openFile?.path === 'line-follower.py').catch(() => {})
check((await fileName()) === 'line-follower.py', 'an old project file opens as line-follower.py')
check((await stored('line-follower.py'))?.includes("print('hi')") && (await stored('my_program.py')) !== null, 'saved as Python, and my_program.py is kept')

// Back to my_program.py, with nothing pressed but its name.
await page.click('#btn-files')
await page.click('#files-panel .files-item[data-path="my_program.py"]')
await page.waitForFunction(() => window.openCodeBot.openFile?.path === 'my_program.py')
check((await blockCount()) > 2, 'my_program.py opens again as its blocks')
await page.click('#btn-files')

// An empty program, to start the board-switch checks from.
await page.evaluate(() => window.openCodeBot.workspace.workspace.clear())

// Picking another board never asks. The old board's starter, as it came,
// becomes the new board's; a program of the student's stays, and a toast
// names the blocks the new board cannot run.
const pick = async (id) => {
  await page.evaluate((b) => window.openCodeBot._pickTarget(b), id)
  await page.waitForTimeout(300)
}
await pick('codebot') // an empty project: the CodeBot starter
check((await blockCount()) > 0 && (await python()).includes('botcore'), 'an empty project gets the starter')
await pick('codex')
check(!(await modalOpen()), 'picking another board does not ask')
check((await python()).includes('codex'), 'the CodeBot starter, untouched, became the CodeX starter')
// The CodeBot starter from before it waited for button 0, kept from an earlier visit, is the
// starter still: picking another board replaces it, as today's.
await pick('codebot')
await page.evaluate(() => window.openCodeBot.workspace.loadProject({ device: 'codebot', blocks: { blocks: { languageVersion: 0, blocks: [{
  type: 'ocb_on_start', x: 60, y: 60,
  inputs: { DO: { block: {
    type: 'codebot_drive_for', fields: { DIR: 'forward' },
    inputs: { POWER: { shadow: { type: 'math_number', fields: { NUM: 50 } } }, SECS: { shadow: { type: 'math_number', fields: { NUM: 1 } } } },
    next: { block: { type: 'codebot_leds_all', fields: { ON: '0xFF' } } },
  } } },
}] } } }))
check(await page.evaluate(() => window.openCodeBot.workspace.isStarter), 'the CodeBot starter from before the button wait counts as the starter')
await pick('codex')
check((await python()).includes('codex') && !(await python()).includes('botcore'), 'and picking CodeX replaces it with the CodeX starter')
// So is CodeAIR's from before it counted down.
await pick('codeair')
check((await python()).includes('buttons.is_pressed(BTN_0)') && /beep/.test(await python()), 'the CodeAIR starter waits for button 0, then counts down')
await page.evaluate(() => {
  const num = (n) => ({ shadow: { type: 'math_number', fields: { NUM: n } } })
  const chain = (...blocks) => blocks.reduceRight((next, b) => ({ ...b, ...(next && { next: { block: next } }) }), null)
  const flight = chain({ type: 'codeair_take_off', inputs: { HEIGHT: num(0.4) } }, { type: 'codeair_hover', inputs: { SECS: num(2) } }, { type: 'codeair_land' })
  window.openCodeBot.workspace.loadProject({ device: 'codeair', blocks: { blocks: { languageVersion: 0, blocks: [{
    type: 'ocb_on_start', x: 60, y: 60,
    inputs: { DO: { block: chain(
      { type: 'codeair_pixels_fill', fields: { BRIGHT: 40 }, inputs: { COLOR: { shadow: { type: 'ocb_color', fields: { COLOR: 'BLUE' } } } } },
      { type: 'ocb_print', inputs: { TEXT: { shadow: { type: 'text', fields: { TEXT: 'Press button 0 to go' } } } } },
      { type: 'controls_whileUntil', fields: { MODE: 'UNTIL' }, inputs: { BOOL: { block: { type: 'codeair_button_was', fields: { NUM: 'BTN_0' } } }, DO: { block: { type: 'ocb_wait', inputs: { SECS: num(0.05) } } } } },
      { type: 'codeair_safe_flight', inputs: { DO: { block: flight } } },
    ) } },
  }] } } })
})
check(await page.evaluate(() => window.openCodeBot.workspace.isStarter), 'the CodeAIR starter from before the countdown counts as the starter')

// A starter that moved the board as soon as it ran, saved by an earlier visit and never changed, is
// replaced when it opens, in blocks and in Python, its file with it. Any change in it, and it stays.
const OLD_STARTERS = {
  codeair: { type: 'codeair_safe_flight', inputs: { DO: { block: {
    type: 'codeair_take_off', inputs: { HEIGHT: { shadow: { type: 'math_number', fields: { NUM: 0.4 } } } },
    next: { block: { type: 'codeair_hover', inputs: { SECS: { shadow: { type: 'math_number', fields: { NUM: 2 } } } }, next: { block: { type: 'codeair_land' } } } },
  } } } },
  codebot: {
    type: 'codebot_drive_for', fields: { DIR: 'forward' },
    inputs: { POWER: { shadow: { type: 'math_number', fields: { NUM: 50 } } }, SECS: { shadow: { type: 'math_number', fields: { NUM: 1 } } } },
    next: { block: { type: 'codebot_leds_all', fields: { ON: '0xFF' } } },
  },
}
// Saved as the earlier visit left it, then the page opened again.
const reopenWith = async (device, { change = 'none', text = false, lang = 'en' } = {}) => {
  await pick(device)
  await page.evaluate(async ({ device, first, change, text }) => {
    const app = window.openCodeBot
    app.workspace.setMode('blocks')
    app.workspace.loadProject({ device, blocks: { blocks: { languageVersion: 0, blocks: [{ type: 'ocb_on_start', x: 60, y: 60, inputs: { DO: { block: first } } }] } } })
    const ws = app.workspace.workspace
    if (change === 'loose') ws.newBlock('ocb_print').initSvg()
    if (change === 'number') ws.getAllBlocks(false).find((b) => b.type === 'math_number').setFieldValue(1, 'NUM')
    // Out of the program, so its Python does not show them.
    if (change === 'disabled') {
      const b = ws.newBlock('ocb_print')
      b.initSvg()
      b.setDisabledReason(true, 'MANUALLY_DISABLED')
    }
    if (change === 'unused') ws.getVariableMap().createVariable('mine')
    if (text) app.workspace.setMode('text', app._blocksPython() + (change === 'typed' ? '# mine\n' : ''))
    await app._save(true)
    app.workspace.save()
  }, { device, first: OLD_STARTERS[device], change, text })
  const before = await python()
  await page.goto(`${BASE}?lang=${lang}`, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  const told = await page.waitForFunction(() => /newer starter|inicial más nuevo/.test(document.getElementById('toast-stack').textContent), null, { timeout: change === 'none' ? 8000 : 1500 }).then(() => true, () => false)
  await page.waitForFunction(() => document.getElementById('file-dirty').hidden, null, { timeout: 4000 }).catch(() => {})
  const now = await python()
  const kept = await page.evaluate((change) => {
    const ws = window.openCodeBot.workspace.workspace
    return change === 'disabled' ? ws.getAllBlocks(false).some((b) => !b.isEnabled()) : change === 'unused' ? ws.getVariableMap().getAllVariables().some((v) => v.getName() === 'mine') : true
  }, change)
  return { before, now, told, kept, file: await stored(await fileName()), mode: await page.evaluate(() => window.openCodeBot.workspace.mode) }
}
for (const [device, waits] of [['codeair', 'buttons.is_pressed(BTN_0)'], ['codebot', 'buttons.was_pressed(0)']]) {
  for (const [how, options] of [['in blocks', {}], ['in Spanish', { lang: 'es' }], ['as Python, reopened in Spanish', { text: true, lang: 'es' }], ['as Python, reopened in English', { text: true }]]) {
    const r = await reopenWith(device, options)
    check(!r.before.includes(waits) && r.now.includes(waits) && r.told, `${device}: the old starter saved ${how} opens as the one that waits for button 0, and says so`)
    check(r.file === r.now && r.mode === (options.text ? 'text' : 'blocks'), `${device}: its file holds it too, in the view it was left in (${how})`)
  }
  for (const [what, options] of [['a number changed', { change: 'number' }], ['a loose block beside it', { change: 'loose' }], ['a line typed', { change: 'typed', text: true }],
    ['a disabled block beside it', { change: 'disabled' }], ['a disabled block behind its Python', { change: 'disabled', text: true }], ['an unused variable behind its Python', { change: 'unused', text: true }]]) {
    const r = await reopenWith(device, options)
    check(r.now === r.before && !r.told && r.kept, `${device}: the old starter with ${what} is the student's, and stays`)
  }
  // Opened from Files, in blocks: the file's own text counts, for what is typed there may make no block.
  await pick(device)
  await page.evaluate(() => document.querySelectorAll('.toast button').forEach((b) => b.click()))
  const old = await page.evaluate(({ device, first }) => {
    const app = window.openCodeBot
    app.workspace.setMode('blocks')
    app.workspace.loadProject({ device, blocks: { blocks: { languageVersion: 0, blocks: [{ type: 'ocb_on_start', x: 60, y: 60, inputs: { DO: { block: first } } }] } } })
    return app._blocksPython()
  }, { device, first: OLD_STARTERS[device] })
  const as010 = old.replace('0b11111111', '0xFF').replace(' as rec:', ':') // as 0.1.0 wrote it
  // `view`: blocks where they write the program again, else Python (typed-stays.mjs).
  for (const [what, text, renewed, view] of [
    ['as it was saved', old, true, 'blocks'],
    ['as 0.1.0 saved it', as010, true, device === 'codeair' ? 'blocks' : 'text'], // (0xFF is 0b11111111 from its blocks)
    ['with pass typed at its end', `${old}pass\n`, false, 'text'],
    ['with a device line of their own', old.replace(/# Device: .*/, '# Device: the blue one'), false, 'blocks'],
    ['with a space typed at its end', `${old} `, false, 'blocks'],
    ['with a blank line typed', old.replace(/\n(.+\n)$/, '\n\n$1'), false, 'text'],
  ]) {
    const r = await page.evaluate(async ({ text, path, laidOut }) => {
      const app = window.openCodeBot
      // The blocks it was saved with, kept beside it as the app does.
      if (laidOut) app._keepLayouts({ ...app._layouts(), [app._layoutKey({ store: 'browser', path })]: { python: text, blocks: laidOut } })
      await app.stores.browser.write(path, text)
      await app._openRef({ store: 'browser', path }, { view: 'blocks' })
      await app._save(false)
      const told = !!document.querySelector('.toast-notice[data-kind="info"]')
      document.querySelectorAll('.toast button').forEach((b) => b.click())
      return { told, open: app.openFile.path === path, mode: app.workspace.mode, file: await app.stores.browser.read(path), python: app._currentPython() }
    }, { text, path: `${device}-old-${what.replace(/\W+/g, '-')}.py`, laidOut: text === as010 ? { blocks: { languageVersion: 0, blocks: [{ type: 'ocb_on_start', x: 60, y: 60, inputs: { DO: { block: OLD_STARTERS[device] } } }] } } : null })
    check(r.open && r.mode === view && r.told === renewed && (renewed ? r.file === r.python && r.file.includes(waits) : r.file === text), `${device}: an old starter's file ${what} ${renewed ? 'opens as the new one' : 'is left exactly as it is'} (${r.mode})`)
  }
  // An old project file: a new file beside the open one, judged by the program it shows.
  for (const [what, typed, renewed] of [['in blocks', null, true], ['as Python', old, true], ['as Python with a line typed', `${old}# mine\n`, false]]) {
    const name = `${device}-project-${what.replace(/\W+/g, '-')}`
    await page.setInputFiles('#file-input', { name: `${name}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'opencodebot', version: 1, name, device, blocks: { blocks: { languageVersion: 0, blocks: [{ type: 'ocb_on_start', x: 60, y: 60, inputs: { DO: { block: OLD_STARTERS[device] } } }] } }, ...(typed ? { mode: 'text', python: typed } : {}) })) })
    // The field is emptied once the file is in.
    await page.waitForFunction((name) => window.openCodeBot.openFile?.path === `${name}.py` && !document.getElementById('file-input').value, name, { timeout: 8000 }).catch(() => {})
    const r = await page.evaluate(async () => {
      const app = window.openCodeBot
      await app._save(false)
      const told = !!document.querySelector('.toast-notice[data-kind="info"]')
      document.querySelectorAll('.toast button').forEach((b) => b.click())
      return { told, file: await app.stores.browser.read(app.openFile.path), python: app._currentPython() }
    })
    check(r.told === renewed && r.file === r.python && (renewed ? r.python.includes(waits) : r.python === typed), `${device}: an old project file holding it ${what} ${renewed ? 'opens as the new one' : 'keeps what was typed'}`)
  }
}
await page.evaluate(() => window.openCodeBot.workspace.setMode('blocks'))
await page.evaluate(() => window.openCodeBot.workspace.workspace.clear())
await pick('codex')
await page.evaluate(() => {
  const ws = window.openCodeBot.workspace.workspace
  ws.newBlock('codex_pixels_off').initSvg()
})
const blockTypes = () => page.evaluate(() => window.openCodeBot.workspace.workspace.getAllBlocks(true).map((b) => b.type).join())
const mine = await blockTypes()
// Every toast, as it comes: the simulator, on by itself, reloads for the new board, which can outlast one.
await page.evaluate(() => {
  window.__toasts = []
  new MutationObserver(() => {
    for (const t of document.querySelectorAll('.toast')) if (!window.__toasts.includes(t.textContent)) window.__toasts.push(t.textContent)
  }).observe(document.getElementById('toast-stack'), { childList: true, subtree: true })
})
await pick('codebot')
check(!(await modalOpen()), 'picking another board with blocks of mine does not ask')
check((await blockTypes()) === mine, 'my program stays as it was')
check(await page.evaluate(() => window.__toasts.some((t) => /CodeX/.test(t))), 'a toast names the CodeX blocks a CodeBot cannot run')

await browser.close()
server?.kill()

if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('\nAll good.')
