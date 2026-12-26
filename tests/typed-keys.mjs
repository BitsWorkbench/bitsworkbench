/**
 * Every kind of field a student can type in, by mouse and real keys, on a typed
 * program: typed over, cleared, left with Escape or by a click elsewhere, then
 * undone and done again. Typing is one change and one step of undo, whatever
 * the number of keys; a field set by code sends other events, and does not show
 * that. And whatever takes the program while a field is open (Run, the switch to
 * Python, Share, a save) has it whole. Run after `npm run build`.
 */
import fs from 'node:fs'
import { chromium } from 'playwright'
import { preview } from './fixtures/preview.mjs'
import { canvasTools } from './fixtures/canvas-tools.mjs'
import { readLink } from '../src/share/link.js'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const reachable = (url) => fetch(url, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false)
const server = (await reachable(BASE)) ? null : await preview({ port: Number(new URL(BASE).port) || 4173 })
const problems = []
const check = (ok, label, more = '') => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label), console.log(more)
}
const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})

const SM = 'from codeair import *\nfrom state_machine import StateMachine\nspeed = 3\n\ndef begin(sm, event_type, event_data, st_time):\n    print(speed)\n\nsm = StateMachine()\nsm.add_state(begin)\nsm.start()\n'
const FN = 'def go():\n    print(1)\n\ngo()\nx = [go() for q in range(2)]\n'
const IN = 'k = 5\ndef go(n):\n    print(n, k)\n\ngo(1)\ngo(n=2)\n'
/** [what, board, the program, the block (one that has `field` and says `was`), field, keys, the program then (null: turned down)] */
const FIELDS = [
  ['a number', 'codebot', 'x = 5\nprint(x)\n', 'math_number', 'NUM', '5', '12', 'x = 12\nprint(x)\n'],
  ['a number with a point and a sign', 'codebot', 'x = 5\nprint(x)\n', 'math_number', 'NUM', '5', '-1.25', 'x = -1.25\nprint(x)\n'],
  ['a text', 'codebot', 'print("hi")\nprint(2)\n', 'text', 'TEXT', 'hi', "it's me", 'print("it\'s me")\nprint(2)\n'],
  ['Python in a grey block', 'codebot', 'a, a = 1, 2\nprint(a)\n', 'ocb_python', 'CODE', 'a, a = 1, 2', 'a = 7 // 2', 'a = 7 // 2\nprint(a)\n'],
  ['a function that is called', 'codebot', FN, 'procedures_defnoreturn', 'NAME', 'go', 'run', FN.replaceAll('go()', 'run()')],
  ['a function, by a name the program has', 'codebot', 'speed = 1\ndef go():\n    print(speed)\n\ngo()\n', 'procedures_defnoreturn', 'NAME', 'go', 'print', 'speed = 1\ndef print2():\n    print(speed)\n\nprint2()\n'],
  ["a function's input", 'codebot', IN, 'procedures_defnoreturn', 'input', 'n', 'power', IN.replaceAll('n, k', 'power, k').replace('go(n)', 'go(power)').replace('n=2', 'power=2')],
  ["a function's input, by a name the function uses", 'codebot', IN, 'procedures_defnoreturn', 'input', 'n', 'k', null],
  ['the name a file is opened as', 'codebot', 'with open("a") as f:\n    print(f)\nprint(2)\n', 'ocb_with', 'NAME', 'f', 'notes', 'with open("a") as notes:\n    print(f)\nprint(2)\n'],
  ['the name of an error', 'codebot', 'try:\n    print(1)\nexcept ValueError:\n    print(2)\n', 'ocb_try_except', 'CATCH', 'ValueError', 'OSError', 'try:\n    print(1)\nexcept OSError:\n    print(2)\n'],
  ['the LEDs of a pattern', 'codebot', 'from botcore import *\nleds.user(0b00001111)\nprint(2)\n', 'codebot_leds_pattern', 'BITS', null, '10000001', /^from botcore import \*\nleds\.user\(0b10000001\)\nprint\(2\)\n$/],
  ['a number on CodeX', 'codex', 'from codex import *\npixels.set(0, RED)\nprint(20)\n', 'math_number', 'NUM', '20', '345', 'from codex import *\npixels.set(0, RED)\nprint(345)\n'],
  ['a text on CodeX', 'codex', 'from codex import *\ndisplay.show("hi")\n', 'text', 'TEXT', 'hi', 'yes', /^from codex import \*\ndisplay\.show\(['"]yes['"]\)\n$/],
  ['a state', 'codeair', SM, 'codeair_sm_state', 'NAME', 'begin', 'hover', SM.replaceAll('begin', 'hover')],
  ['a state, by a name CodeX has for something of its own', 'codeair', SM, 'codeair_sm_state', 'NAME', 'begin', 'power', SM.replaceAll('begin', 'power')],
  ['a function, by a name CodeX has for something of its own', 'codebot', FN, 'procedures_defnoreturn', 'NAME', 'go', 'light', FN.replaceAll('go()', 'light()')],
  ['a state, by a name of Python the program uses', 'codeair', SM, 'codeair_sm_state', 'NAME', 'begin', 'print', null],
  ["a state, by a variable's name", 'codeair', SM, 'codeair_sm_state', 'NAME', 'begin', 'speed', null],
  ['a number on CodeAIR', 'codeair', 'from codeair import *\nx = 5\nprint(x)\n', 'math_number', 'NUM', '5', '678', 'from codeair import *\nx = 678\nprint(x)\n'],
]
const lines = (text) => text.replace(/\n\n+/g, '\n')
const same = (got, want) => (want instanceof RegExp ? want.test(got) : lines(got) === lines(want))

async function open(board) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`) && console.log(e.stack))
  await page.addInitScript((board) => { localStorage.setItem('opencodebot.welcome.v1', 'off'); localStorage.setItem('opencodebot.device.v1', board) }, board)
  await page.goto(`${BASE}?device=loopback`, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot?.openFile)
  await page.evaluate(canvasTools)
  await page.evaluate(() => {
    T.said = []
    openCodeBot.workspace.addEventListener('notkept', ({ detail }) => T.said.push(`${detail.why} ${detail.name ?? ''}`))
    T.field = ([type, name, was]) => {
      for (const b of T.ws.getAllBlocks(false)) if (b.type === type) {
        const f = b.getField(name === 'input' ? b.argData_[0].argId : name)
        if (f && (was === null || String(f.getValue()) === was)) return f
      }
      return null
    }
  })
  return page
}
/** The field opened by a click, as a student does, and `keys` typed over what it says. */
async function type(page, field, keys, end) {
  const at = await page.evaluate((field) => {
    const f = T.field(field)
    if (!f) return null
    T.ws.centerOnBlock(f.getSourceBlock().id)
    const { x, y, width, height } = f.getSvgRoot().getBoundingClientRect()
    return [x + width / 2, y + height / 2]
  }, field)
  if (!at) throw new Error('no such field')
  await page.mouse.click(...at)
  await page.waitForSelector('.blocklyHtmlInput')
  await page.keyboard.press('Control+A')
  if (keys) await page.keyboard.type(keys, { delay: 5 })
  else await page.keyboard.press('Backspace')
  if (end === 'away') {
    // An empty place on the canvas.
    const at = await page.evaluate(() => {
      const { left, top, width, height } = document.querySelector('#blockly-root .blocklySvg').getBoundingClientRect()
      for (let x = left + width - 90; x > left; x -= 30) for (let y = top + 30; y < top + height; y += 30) if (document.elementFromPoint(x, y)?.classList.contains('blocklyMainBackground')) return [x, y]
    })
    await page.mouse.click(...at)
  }
  else await page.keyboard.press(end)
  await page.evaluate(() => T.rest())
}
const now = (page) => page.evaluate(() => T.now())
async function undo(page, redo) {
  await page.keyboard.press(redo ? 'Control+Shift+Z' : 'Control+Z')
  await page.evaluate(() => T.rest())
  return now(page)
}

/** Undo, all the way, after an input was renamed twice and its lines changed. */
async function inputs(page) {
  console.log("\nAn input's name, undone all the way")
  for (const names of [['power', 'n'], ['speed', 'power', 'n'], ['m', '', 'n', 'speed']]) {
    await page.evaluate((text) => T.open(text), IN)
    const seen = [IN]
    let was = 'n'
    for (const name of names) {
      await type(page, ['procedures_defnoreturn', 'input', was], name, 'Enter')
      if ((await now(page)) === seen.at(-1)) continue
      seen.push(await now(page))
      was = name
    }
    const back = []
    for (let k = seen.length - 2; k >= 0; k--) back.push((await undo(page)) === seen[k])
    const on = []
    for (let k = 1; k < seen.length; k++) on.push((await undo(page, true)) === seen[k])
    check([...back, ...on].every(Boolean), `renamed ${names.map((n) => n || 'cleared').join(', ')}: each step back and on again`, JSON.stringify({ back, on, seen, now: await now(page) }))
  }
}
/** Grey Python in a value's place, with nothing left in it. */
async function emptied(page) {
  console.log('\nPython cleared from a value')
  const text = 'x = 1\nif lambda: 1:\n    print(x)\n'
  await page.evaluate((text) => T.open(text), text)
  await type(page, ['ocb_python_value', 'CODE', null], '', 'Enter')
  check((await now(page)) === 'x = 1\nif False:\n    print(x)\n', 'its place is written as an empty one', await now(page))
  check((await undo(page)) === text, 'and one Undo brings it back', await now(page))
}

console.log('\nTyped over, cleared, left, undone and done again')
await Promise.all(['codebot', 'codex', 'codeair'].map(async (board) => {
  const page = await open(board)
  for (const [what, on, text, block, field, was, keys, want] of FIELDS) {
    if (on !== board) continue
    const start = async () => {
      await page.evaluate((text) => T.open(text), text)
      await page.evaluate(() => { T.said.length = 0 })
    }
    try {
      for (const end of ['Enter', 'away']) {
        await start()
        await type(page, [block, field, was], keys, end)
        const got = await now(page)
        const said = await page.evaluate(() => T.said.join())
        if (want === null) {
          check(got === text && said, `${what}: ${keys}, ${end}: turned down, and the program is as it was`, JSON.stringify({ got, said }))
          continue
        }
        check(same(got, want) && !said, `${what}: ${keys}, ${end}`, JSON.stringify({ got, said }))
        const [back, again] = [await undo(page), await undo(page, true)]
        check(back === text, `${what}: ${keys}, ${end}: one Undo, and it is as typed`, back)
        check(again === got, `${what}: ${keys}, ${end}: done again`, again)
      }
      await start()
      await type(page, [block, field, was], keys, 'Escape')
      check((await now(page)) === text, `${what}: left with Escape, nothing has changed`, await now(page))
      if (want === null) continue
      // One change after another: each its own step.
      await type(page, [block, field, was], keys, 'Enter')
      const first = await now(page)
      await type(page, [block, field, block === 'ocb_python' || was === null ? null : keys], { math_number: '99', codebot_leds_pattern: '11111111', ocb_python: 'a = 44' }[block] ?? 'other', 'Enter')
      const second = await now(page)
      const steps = [await undo(page), await undo(page), await undo(page, true), await undo(page, true)]
      check(second !== first && steps[0] === first && steps[1] === text && steps[2] === first && steps[3] === second, `${what}: two changes, undone and done again one at a time`, JSON.stringify([first, second, ...steps]))
      await start()
      await type(page, [block, field, was], '', 'Enter')
      const cleared = await now(page)
      const back = cleared === text ? text : await undo(page)
      check(back === text, `${what}: cleared, then undone`, JSON.stringify([cleared, back]))
      // What is saved a moment after is the program on show.
      await start()
      await type(page, [block, field, was], keys, 'Enter')
      const saved = await page.waitForFunction(async () => (await openCodeBot.stores.browser.read(openCodeBot.openFile.path)) === T.now(), null, { timeout: 5000 }).then(() => true, () => false)
      check(saved, `${what}: its file has it a moment later`)
    } catch (err) {
      check(false, `${what}: ${err.message.split('\n')[0]}`)
    }
  }
  if (board === 'codebot') await middle(page), await taken(page), await inputs(page), await emptied(page), await parts(page)
  await page.context().close()
}))

/** `text` on show, and `keys` typed over a field that stays open; `text` null: the program there is. */
async function typeIn(page, text, field, keys) {
  if (text !== null) await page.evaluate(async (text) => { if (openCodeBot.view !== 'blocks') await openCodeBot._toggleView(); await T.open(text) }, text)
  const at = await page.evaluate((field) => { const f = T.field(field); T.ws.centerOnBlock(f.getSourceBlock().id); const r = f.getSvgRoot().getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] }, field)
  await page.mouse.click(...at)
  await page.waitForSelector('.blocklyHtmlInput')
  await page.keyboard.press('Control+A')
  await page.keyboard.type(keys)
}

/** While a field is still open. */
async function middle(page) {
  console.log('\nIn the middle of typing')
  const file = () => page.evaluate(() => openCodeBot.stores.browser.read(openCodeBot.openFile.path))
  const typing = (text, field, keys) => typeIn(page, text, field, keys)
  await typing('a, a = 1, 2\nprint(a)\n', ['ocb_python', 'CODE', null], 'a = 7 //')
  await page.waitForTimeout(1500)
  check((await file()) === 'a = 7 //\nprint(a)\n', 'Python being typed is saved as it is typed', await file())
  await page.keyboard.type(' 2')
  await page.keyboard.press('Enter')
  await page.evaluate(() => T.rest())
  check((await undo(page)) === 'a, a = 1, 2\nprint(a)\n', 'and one Undo takes all of it back', await now(page))
  await typing('x = 5\nprint(x)\n', ['math_number', 'NUM', '5'], '12')
  const typed = await page.waitForFunction(async () => (await openCodeBot.stores.browser.read(openCodeBot.openFile.path)).includes('12'), null, { timeout: 5000 }).then(() => true, () => false)
  await page.keyboard.press('Escape')
  const left = await page.waitForFunction(async () => [T.now(), await openCodeBot.stores.browser.read(openCodeBot.openFile.path)].every((text) => text === 'x = 5\nprint(x)\n'), null, { timeout: 5000 }).then(() => true, () => false)
  check(typed && left, 'a number saved as it is typed, then left with Escape: the file says again what the block says', JSON.stringify([typed, await now(page), await file()]))
  await typing(FN, ['procedures_defnoreturn', 'NAME', 'go'], 'ru')
  await page.waitForTimeout(1500)
  check((await file()) === FN, 'a name half typed is not saved yet', await file())
  await page.keyboard.type('n')
  await page.keyboard.press('Control+S')
  const saved = await page.waitForFunction(async (want) => (await openCodeBot.stores.browser.read(openCodeBot.openFile.path)).replace(/\n\n+/g, '\n') === want, lines(FN.replaceAll('go()', 'run()')), { timeout: 3000 }).then(() => true, () => false)
  check(saved, 'Ctrl+S in the middle of a name saves it as typed', await file())
}

/** Whatever takes the program with a field still open, or closed by that very click, has all of a name or none of it. */
async function taken(page) {
  console.log('\nTaken in the middle of typing')
  const NAME = 'def go(n):\n    print(n)\n\ngo(1)\ngo(n=2)\n'
  const USED = 'x = 3\ndef go(n):\n    print(n)\n    y = 0 < n < 5\n    print(y, x)\n\ngo(1)\n'
  const CASES = [
    ["a function's name", NAME, ['procedures_defnoreturn', 'NAME', 'go'], 'run', NAME.replaceAll('go(', 'run(')],
    ['a name the function uses', USED, ['procedures_defnoreturn', 'input', 'n'], 'x', USED],
    ['a number', 'x = 5\nprint(x)\n', ['math_number', 'NUM', '5'], '12', 'x = 12\nprint(x)\n'],
  ]
  await page.evaluate(() => { const { device } = openCodeBot; T.run = device.run; device.run = async (code) => { T.sent = code } })
  const file = () => page.evaluate(() => openCodeBot.stores.browser.read(openCodeBot.openFile.path))
  const view = await page.locator('#btn-view').boundingBox()
  const WAYS = {
    'the switch to Python': async () => { await page.mouse.click(view.x + view.width / 2, view.y + view.height / 2); await page.waitForFunction(() => openCodeBot.view === 'python'); return now(page) },
    'Ctrl+Enter': async () => { await page.keyboard.press('Control+Enter'); await page.waitForFunction(() => T.sent !== null); return page.evaluate(() => T.sent) },
    Share: async () => {
      await page.click('#btn-share')
      const link = await page.waitForSelector('.share-link').then((box) => box.inputValue())
      await page.keyboard.press('Escape')
      return (await readLink(link.slice(link.indexOf('#')))).files[0].text
    },
    'another file opened': async () => {
      const path = await page.evaluate(async () => { const { path } = openCodeBot.openFile; await openCodeBot.stores.browser.write('other.py', 'print(0)\n'); await openCodeBot._openRef({ store: 'browser', path: 'other.py' }); return path })
      return page.evaluate((path) => openCodeBot.stores.browser.read(path), path)
    },
  }
  for (const [way, take] of Object.entries(WAYS)) {
    for (const [what, text, field, keys, want] of CASES) {
      try {
        await page.evaluate(() => { T.sent = null })
        await typeIn(page, text, field, keys)
        const got = await take()
        check(lines(got) === lines(want), `${what}, ${way}`, got)
        if (way === 'another file opened') continue
        const both = await page.waitForFunction(async (want) => [T.now(), await openCodeBot.stores.browser.read(openCodeBot.openFile.path)].every((text) => text.replace(/\n\n+/g, '\n') === want), lines(want), { timeout: 5000 }).then(() => true, () => false)
        check(both, `${what}, ${way}: on show and in the file too`, JSON.stringify([await now(page), await file()]))
      } catch (err) {
        check(false, `${what}, ${way}: ${err.message.split('\n')[0]}`)
      }
    }
  }
  await page.evaluate(() => { openCodeBot.device.run = T.run })
  // Whoever does not ask for typing to end first has the program from before, never half of a change.
  await typeIn(page, NAME, ['procedures_defnoreturn', 'NAME', 'go'], 'ru')
  const seen = await page.evaluate(() => { const ws = openCodeBot.workspace, { python, shown } = ws.toProject(); return [T.now(), openCodeBot._connectedPython(), openCodeBotInternals.generatePython(ws.workspace, 'codebot'), python, JSON.stringify(shown).includes('"ru"') ? 'half' : NAME_OF(shown)]; function NAME_OF(s) { return s.blocks.blocks.find((b) => /^procedures_def/.test(b.type)).fields.NAME } })
  check(seen.slice(0, 4).every((text) => text === NAME) && seen[4] === 'go', 'a name half typed is in nothing that reads the program', JSON.stringify(seen))
  await page.reload()
  await page.waitForFunction(() => !!window.openCodeBot?.openFile)
  await page.evaluate(canvasTools)
  check((await now(page)) === NAME && (await file()) === NAME, 'nor after a reload in the middle of it', await now(page))
  await page.evaluate(() => {
    T.said = []
    openCodeBot.workspace.addEventListener('notkept', ({ detail }) => T.said.push(`${detail.why} ${detail.name ?? ''}`))
    T.field = ([type, name, was]) => T.ws.getAllBlocks(false).filter((b) => b.type === type).map((b) => b.getField(name === 'input' ? b.argData_[0].argId : name)).find((f) => f && (was === null || String(f.getValue()) === was)) ?? null
  })
  // A name, and straight on into a number: the name is looked at though the typing goes on.
  await typeIn(page, `${NAME}print(5)\n`, ['procedures_defnoreturn', 'NAME', 'go'], 'run')
  await typeIn(page, null, ['math_number', 'NUM', '5'], '12')
  const on = await page.waitForFunction(async (want) => (await openCodeBot.stores.browser.read(openCodeBot.openFile.path)).replace(/\n\n+/g, '\n') === want, lines(`${NAME.replaceAll('go(', 'run(')}print(12)\n`), { timeout: 4000 }).then(() => true, () => false)
  check(on, 'a name, then a number still being typed: both are in the file', await file())
  await page.keyboard.press('Enter')
  await page.evaluate(() => T.rest())
}

/** Lines whose parts must not touch other lines, by mouse and keys. */
async function parts(page) {
  console.log('\nOne part of a line')
  const said = () => page.evaluate(() => T.said.splice(0).join())
  const click = async (find) => { await page.mouse.click(...(await page.evaluate(find))); await page.evaluate(() => T.rest()) }
  const TWO = 'z = 7\nx = 1\ny = 8\n\ndef f():\n    x, y = 2, 3\n    print(x)\n\nf()\nprint(x)\n'
  await page.evaluate((text) => T.open(text), TWO)
  await click(() => { const b = T.find('ocb_unpack'); T.ws.centerOnBlock(b.id); const r = b.getField('VAR1').getSvgRoot().getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })
  await page.locator('.blocklyDropDownDiv .blocklyMenuItem').filter({ hasText: /^\s*z\s*$/ }).first().click()
  await page.evaluate(() => T.rest())
  check((await now(page)) === TWO.replace('    x, y = 2, 3', '    global z\n    x, z = (2, 3)'), "another variable for one name of `x, y = 2, 3`: the other is the function's own still", await now(page))
  check((await undo(page)) === TWO, 'and one Undo, and it is as typed', await now(page))
  await click(() => { const b = T.find('ocb_unpack'); T.ws.centerOnBlock(b.id); const r = b.getField('PLUS').getSvgRoot().getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })
  check((await now(page)) === TWO.replace('    x, y = 2, 3', '    global z2\n    x, y, z2 = (2, 3)'), 'one more name on it: so are both of the others', await now(page))
  await said()
  const INNER = 'def f():\n    y = 41\n    def g():\n        nonlocal y\n        y += 1\n    g()\n    print(2)\n\nf()\n'
  await page.evaluate((text) => T.open(text), INNER)
  await click(() => { const b = T.find('y = 41'); T.ws.centerOnBlock(b.id); const r = b.pathObject.svgPath.getBoundingClientRect(); return [r.x + 4, r.y + 6] })
  await page.keyboard.press('Delete')
  await page.evaluate(() => T.rest())
  const why = await said()
  check((await now(page)) === INNER && why, 'the only line that gives a `nonlocal` its name stays, and a message says so', JSON.stringify([await now(page), why]))
  const ALONE = 'x = 1\nif x:\n    a, a = 1, 2\nprint(x)\n'
  await page.evaluate((text) => T.open(text), ALONE)
  await type(page, ['ocb_python', 'CODE', null], '# turn left', 'Enter')
  check((await now(page)) === ALONE.replace('a, a = 1, 2', '# turn left\n    pass') && !(await said()), 'a comment typed over the only line in a body stays, and the body is an empty one', await now(page))
  check((await undo(page)) === ALONE, 'and one Undo, and it is as typed', await now(page))
}

/** The canvas may be half way through a change: only blocks/generate.js generatePython and savedBlocks say what the program is. */
function door() {
  console.log('\nOne way to the program')
  const LOOKS = {
    'writtenPython|markedPython': ['src/blocks/generate.js', 'src/workspace/workspace.js'],
    blocksPython: ['src/blocks/generate.js', 'src/convert/keep.js', 'src/convert/to-blocks.js'],
    workspaceToCode: ['src/blocks/generate.js'],
    'serialization\\.workspaces\\.save': ['src/blocks/generate.js', 'src/blocks/check.js', 'src/ui/app.js'],
  }
  const files = fs.readdirSync('src', { recursive: true }).map((name) => `src/${name.replaceAll('\\', '/')}`).filter((name) => name.endsWith('.js'))
  for (const [what, may] of Object.entries(LOOKS)) {
    const does = files.filter((name) => new RegExp(`\\b(${what})\\(`).test(fs.readFileSync(name, 'utf8').replace(/^\s*(\*|\/\/).*$/gm, '')))
    check(does.length && does.every((name) => may.includes(name)), `${what}: nobody reads the canvas for the program but ${may.join(', ')}`, does.join())
  }
}
door()

await browser.close()
server?.kill?.()
console.log(problems.length ? `\n${problems.length} problem(s)` : '\nall good')
process.exit(problems.length ? 1 : 0)
