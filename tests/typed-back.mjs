/**
 * What a student can always do in blocks: take a change back by hand, undo it,
 * and go on after one that was turned down. In a short program and in a long
 * one, and in what is saved, not only on the canvas. Then how long a program of
 * many functions, classes or lines takes. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'
import { canvasTools } from './fixtures/canvas-tools.mjs'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const reachable = (url) => fetch(url, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false)
let server = null
if (!(await reachable(BASE))) {
  server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable(BASE)); i++) await new Promise((r) => setTimeout(r, 250))
}
const problems = []
const check = (ok, label, more = '') => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label), console.log(more)
}
const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
async function open(board = 'codebot') {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`) && console.log(e.message))
  await page.addInitScript((board) => { localStorage.setItem('opencodebot.welcome.v1', 'off'); localStorage.setItem('opencodebot.device.v1', board) }, board)
  await page.goto(`${BASE}?device=loopback`, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot?.openFile)
  await page.evaluate(canvasTools)
  await page.evaluate(() => {
    T.said = []
    openCodeBot.workspace.addEventListener('notkept', ({ detail }) => T.said.push(`${detail.why} ${detail.name ?? ''}`))
    T.step = async (what) => {
      const { Events } = openCodeBotInternals.Blockly
      Events.setGroup(true)
      try { await new Function(`return (async () => { ${what} })()`)() } finally { Events.setGroup(false) }
      await T.rest()
      return T.now()
    }
    T.menu = (block, id) => { const o = openCodeBotInternals.Blockly.ContextMenuRegistry.registry.getItem(id); o.callback({ block, focusedNode: block }, new PointerEvent('pointerdown'), new PointerEvent('pointerup'), new openCodeBotInternals.Blockly.utils.Coordinate(0, 0)) }
    T.number = (n) => T.ws.getAllBlocks(false).find((b) => b.type === 'math_number' && Number(b.getFieldValue('NUM')) === n)
    T.click = (block, name) => { const field = [...block.getFields()].filter((f) => f.clickHandler && (f.name ?? '').startsWith(name)).at(-1); field.clickHandler(field) }
  })
  return page
}
const LONG = Array.from({ length: 110 }, (_, i) => `print(${i + 1000})\n`).join('')
const HELD = 'def go():\n    y = 1\n    print(y)\n    print(2)\n\ngo()\n'

/** Each change, then what takes it back by hand: a step of its own. */
const BACK = [
  ["a line that gives a function its own variable, off and on", HELD, "T.menu(T.find('y = 1'), 'blockDisable')", "T.menu(T.ws.getAllBlocks(false).find((b) => !b.isEnabled() && b.type === 'variables_set'), 'blockDisable')"],
  ['the same, dragged out and back', HELD, "T.find('y = 1').unplug(true)", "T.find('go').getInput?.('STACK'); T.ws.getAllBlocks(false).find((b) => b.type === 'procedures_defnoreturn').getInput('STACK').connection.connect(T.find('y = 1').previousConnection)"],
  ['the same, cut and pasted', HELD, "T.cut = T.copy(T.find('y = 1')); T.find('y = 1').dispose(true)", "const b = T.paste(T.cut); T.ws.getAllBlocks(false).find((b) => b.type === 'procedures_defnoreturn').getInput('STACK').connection.connect(b.previousConnection)"],
  ['its variable picked as another and back', HELD, "T.was = T.find('y = 1').getFieldValue('VAR'); T.find('y = 1').setFieldValue(T.ws.getVariableMap().createVariable('m').getId(), 'VAR')", "T.ws.getAllBlocks(false).find((b) => b.type === 'variables_set').setFieldValue(T.was, 'VAR')"],
  ['a loop counter off and on', 'def go():\n    for i in range(3):\n        print(i)\n    print(i)\n\ngo()\n', "T.menu(T.find('for i'), 'blockDisable')", "T.menu(T.ws.getAllBlocks(false).find((b) => b.type.startsWith('controls_') && !b.isEnabled()), 'blockDisable')"],
  ['a line that gives a variable, off and on', 'x = 5\nprint(x)\n', "T.menu(T.find('x = 5'), 'blockDisable')", "T.menu(T.ws.getAllBlocks(false).find((b) => b.type === 'variables_set'), 'blockDisable')"],
  ['a function off and on', 'def go():\n    print(1)\n\ngo()\n', "T.menu(T.ws.getAllBlocks(false).find((b) => b.type === 'procedures_defnoreturn'), 'blockDisable')", "T.ws.getAllBlocks(false).filter((b) => b.hasDisabledReason('MANUALLY_DISABLED')).forEach((b) => T.menu(b, 'blockDisable'))"],
  ['grey Python that gives a function its own names, out and back', 'def go():\n    a, a = 1, 2\n    print(a)\n\ngo()\n', "T.find('a, a').unplug(true)", "T.ws.getAllBlocks(false).find((b) => b.type === 'procedures_defnoreturn').getInput('STACK').connection.connect(T.find('a, a').previousConnection)"],
  ['a number changed and back', 'x = 5\nprint(x)\n', "T.number(5).setFieldValue(6, 'NUM')", "T.number(6).setFieldValue(5, 'NUM')"],
  ['a value dragged out and back', 'x = 5 + 2 * 3\nprint(x)\n', "T.v = T.ws.getAllBlocks(false).filter((b) => b.type === 'math_arithmetic').at(-1); T.p = T.v.getParent(); T.v.unplug()", "T.p.getInput('B').connection.connect(T.v.outputConnection)"],
  ['a variable renamed and back', 'x = 5\nif not 0 < x < 10:\n    print(x)\n', "T.ws.getVariableMap().renameVariable(T.variable('x'), 'z')", "T.ws.getVariableMap().renameVariable(T.variable('z'), 'x')"],
  ['a function renamed and back', 'def go(n):\n    print(n)\n\ngo(1)\nz = [go(n=2) for q in range(2)]\n', "T.ws.getAllBlocks(false).find((b) => b.type === 'procedures_defnoreturn').setFieldValue('run', 'NAME')", "T.ws.getAllBlocks(false).find((b) => b.type === 'procedures_defnoreturn').setFieldValue('go', 'NAME')"],
  ["a function's input renamed and back", 'def go(n):\n    print(n)\n\ngo(1)\nz = [go(n=2) for q in range(2)]\n', "const d = T.ws.getAllBlocks(false).find((b) => b.type === 'procedures_defnoreturn'); d.setFieldValue('m', d.argData_[0].argId)", "const d = T.ws.getAllBlocks(false).find((b) => b.type === 'procedures_defnoreturn'); d.setFieldValue('n', d.argData_[0].argId)"],
]
/** Changes that are no harm: kept, and right. */
const KEPT = [
  ['a variable in a comparison of three, renamed', 'x = 5\nif not 0 < x < 10:\n    print(x)\n', "T.ws.getVariableMap().renameVariable(T.variable('x'), 'z')", 'z = 5\nif not 0 < z < 10:\n    print(z)\n'],
  ['two statements typed on one line in a grey block, in an if', 'x = 1\nif x:\n    a, b = 1, 2; c = 3\n', "const g = T.ws.getAllBlocks(false).filter((b) => b.type === 'ocb_python').at(-1); g.setFieldValue('a = 1; b = 2', 'CODE')", 'x = 1\nif x:\n    a = 1; b = 2\n'],
  ["+ on a function that reads the program's x", 'x = 1\ndef go():\n    print(x)\n\ngo()\n', "T.click(T.ws.getAllBlocks(false).find((b) => b.type === 'procedures_defnoreturn'), 'PLUS')", /^x = 1\ndef go\((?!x\))\w+\):\n {4}print\(x\)\n\ngo\(.*\)\n$/],
  ["the value of a function's only line, a return, off", 'def go():\n    return 7\n\nprint(go())\n', "T.menu(T.number(7), 'blockDisable')", /^def go\(\):\n {4}(return\b.*|pass)\n\nprint\(go\(\)\)\n$/],
  ['a line put back lower down, with another change between', HELD, "T.y = T.find('y = 1'); T.y.unplug(true); await T.rest(); T.number(2).setFieldValue(3, 'NUM'); await T.rest(); const d = T.ws.getAllBlocks(false).find((b) => b.type === 'procedures_defnoreturn'); d.getInputTargetBlock('STACK').nextConnection.connect(T.y.previousConnection)", 'def go():\n    print(y)\n    y = 1\n    print(3)\n\ngo()\n'],
]
/** Changes that are harm: turned down, with nothing of them left. */
const IN = 'k = 5\ndef go(n):\n    print(n, k)\n    y = [n for q in range(2)]\n\ngo(1)\nz = [go(n=2) for q in range(2)]\n'
const DOWN = [
  ["a function's input given a name the program has", IN, "const d = T.ws.getAllBlocks(false).find((b) => b.type === 'procedures_defnoreturn'); d.setFieldValue('k', d.argData_[0].argId)"],
  ["a line of the function's own put above one that reads the program's", 'x = 1\ndef go():\n    print(x)\n\ngo()\n', "const g = T.make('ocb_python', { CODE: 'x = 2' }); T.ws.getAllBlocks(false).find((b) => b.type === 'procedures_defnoreturn').getInput('STACK').connection.connect(g.previousConnection)"],
  ["a function given a name the board's import brings", 'from botcore import *\ndef go():\n    print(1)\n\ngo()\nmotors.run(LEFT, 50)\n', "T.ws.getAllBlocks(false).find((b) => b.type === 'procedures_defnoreturn').setFieldValue('motors', 'NAME')"],
]
const flat = (text) => text.split('\n').map((l) => l.trimEnd()).filter(Boolean).join('\n')
const same = (got, want) => (want instanceof RegExp ? want.test(got) : flat(got) === flat(want))

async function each(page, more, size) {
  const run = async (typed, ...steps) => {
    await page.evaluate((text) => T.open(text), typed + more)
    await page.evaluate(() => { T.said.length = 0 })
    const got = []
    for (const step of steps) got.push(await page.evaluate((step) => T.step(step).catch((e) => `threw: ${e.message}`), step))
    return { got, said: await page.evaluate(() => T.said.join()) }
  }
  /** What the file holds once saved, and what Undo gives, all the way. */
  const after = () => page.evaluate(async () => {
    await openCodeBot._save(false)
    const file = await openCodeBot.stores.browser.read(openCodeBot.openFile.path)
    const steps = T.ws.getUndoStack().length
    for (let i = 0; i < 40 && T.ws.getUndoStack().length; i++) { T.ws.undo(false); await T.rest() }
    return { file, steps, undone: T.now() }
  })
  for (const [label, typed, there, back] of BACK) {
    const { got, said } = await run(typed, there, back)
    check(!said && got[0] !== typed + more && same(got[1], typed + more), `${size}: ${label}`, JSON.stringify({ said, got: got.map((t) => t.slice(0, 300)) }))
    const { undone } = await after()
    check(undone === typed + more, `${size}: ${label}: undone, it is as typed`, undone.slice(0, 300))
  }
  for (const [label, typed, change, want] of KEPT) {
    const { got, said } = await run(typed, change)
    check(!said && same(more ? got[0].replace(more, '') : got[0], want), `${size}: ${label}`, JSON.stringify({ said, got: got[0].slice(0, 300) }))
  }
  for (const [label, typed, change] of DOWN) {
    const good = "T.number(1000)?.setFieldValue(77, 'NUM'); T.after(T.make('ocb_print'), T.ws.getBlocksByType('ocb_print', true).at(-1))"
    for (const [before, steps] of [['', []], [', after a change that was kept', [good]]]) {
      const { got, said } = await run(typed, ...steps, change)
      const was = steps.length ? got[0] : typed + more
      const { file, steps: left, undone } = await after()
      check(said && got.at(-1) === was && file === was, `${size}: ${label}${before}: turned down, nothing of it on show or in the file`, JSON.stringify({ said, got: got.at(-1).slice(0, 300), file: file.slice(0, 300) }))
      check(undone === typed + more && !!left === !!steps.length, `${size}: ${label}${before}: Undo takes back what was kept`, JSON.stringify({ left, undone: undone.slice(0, 300) }))
    }
  }
}
console.log('\nThere and back, kept, and turned down')
const [short, long] = await Promise.all([open(), open()])
await Promise.all([each(short, '', 'short'), each(long, LONG, 'long')])

console.log('\nHow long it takes')
const names = (n) => Array.from({ length: n }, (_, i) => i)
const LAST = 'def last():\n    print(1)\nlast()\n'
const SLOW = {
  '120 functions, one that calls them all': names(120).map((i) => `def f${i}():\n    print(${i})\n`).join('') + `def every():\n${names(120).map((i) => `    f${i}()\n`).join('')}` + 'every()\n'.repeat(120) + LAST,
  '200 functions, each calling the next': names(200).map((i) => `def f${i}():\n    ${i < 199 ? `f${i + 1}()` : 'print(1)'}\n`).join('') + 'f0()\n'.repeat(60) + LAST,
  '150 functions that stay Python': names(150).map((i) => `def f${i}(*a):\n    ${i ? `f${i - 1}()` : 'print(1)'}\n`).join('') + 'f149()\n'.repeat(100) + LAST,
  '150 classes': names(150).map((i) => `class C${i}:\n    def go(self):\n        return C${i ? i - 1 : 0}\n`).join('') + names(100).map((i) => `c${i} = C${i}()\n`).join('') + LAST,
  '400 lines of names': names(400).map((i) => `n${i} = ${i ? `n${i - 1}` : 1} + ${i}\n`).join(''),
}
for (const [label, text] of Object.entries(SLOW)) {
  const { opened, edited, view, kept } = await short.evaluate(async (text) => {
    const path = `slow${++T.files}.py`
    await openCodeBot.stores.browser.write(path, text)
    const at = performance.now()
    await openCodeBot._openRef({ store: 'browser', path }, { view: 'blocks' })
    const opened = performance.now() - at
    const kept = T.now() === text
    if (openCodeBot.view !== 'blocks') return { opened, edited: 0, view: 'python', kept }
    const to = performance.now()
    T.ws.getAllBlocks(false).find((b) => b.type === 'math_number' && !b.isShadow())?.setFieldValue(77, 'NUM')
    T.after(T.make('ocb_print'), T.ws.getTopBlocks(true).find((b) => b.type === 'ocb_on_start').getInputTargetBlock('DO'))
    await new Promise((r) => setTimeout(r))
    T.now()
    return { opened, edited: performance.now() - to, view: 'blocks', kept }
  }, text)
  check(opened < 4000 && edited < 1500 && kept, `${label}: opens in ${Math.round(opened)} ms${view === 'blocks' ? `, a change takes ${Math.round(edited)} ms` : ', as Python'}`)
}
{
  await short.evaluate(() => T.open('x = 5\nprint(x)\n', 'long.py'))
  const got = await short.evaluate(async () => {
    openCodeBot.workspace.check.most = -1
    T.number(5).setFieldValue(6, 'NUM')
    await new Promise((r) => setTimeout(r, 300))
    openCodeBot.workspace.check.most = undefined
    await openCodeBot._save(false)
    return { view: openCodeBot.view, python: T.now(), file: await openCodeBot.stores.browser.read('long.py'), said: [...document.querySelectorAll('.toast')].at(-1)?.textContent }
  })
  check(got.view === 'python' && got.python === 'x = 5\nprint(x)\n' && got.file === got.python && /too long/i.test(got.said ?? ''), 'a check that takes too long: the program is on show as Python, as it was, and the page says so', JSON.stringify(got))
}

await browser.close()
server?.kill()
console.log(problems.length ? `\n${problems.length} problem(s)` : '\nall good')
process.exit(problems.length ? 1 : 0)
