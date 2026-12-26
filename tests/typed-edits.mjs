/**
 * What an edited program promises (docs/typed-programs.md): every way a student
 * can change the blocks of a typed program changes that and nothing else.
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
const check = (ok, label, more = '') => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label), console.log(more)
}
const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`) && console.log(e.message))
await page.addInitScript(() => {
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.device.v1', 'codebot')
})
await page.goto(`${BASE}?device=loopback`, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot?.openFile)
await page.evaluate(() => {
  const app = window.openCodeBot
  const { Blockly } = window.openCodeBotInternals
  const T = (window.T = {
    get ws() { return app.workspace.workspace },
    files: 0,
    async open(text, path = `t${++T.files}.py`) {
      await app.stores.browser.write(path, text)
      await app._openRef({ store: 'browser', path }, { view: 'blocks' })
      await T.rest()
      if (app.view !== 'blocks') throw new Error('not blocks')
    },
    rest: () => new Promise((r) => setTimeout(r, 60)), // Blockly's events come a moment later
    now: () => app._currentPython(),
    // The first block whose typed words begin so, or of this type.
    find: (what) => T.ws.getAllBlocks(true).find((b) => b.type === what || (!b.outputConnection && T.words(b).startsWith(what))),
    words: (b) => (b?.data?.includes('"typed"') ? JSON.parse(b.data).typed.t.map((p) => (typeof p === 'string' ? p : Array.isArray(p) ? T.words(b.getInputTargetBlock(p[0])) : '')).join('') : ''),
    after(block, over) { block.unplug(true); over.nextConnection.connect(block.previousConnection) },
    first(block) { block.unplug(true); const hat = T.ws.getTopBlocks(true).find((b) => b.type === 'ocb_on_start').getInput('DO').connection; const was = hat.targetBlock(); if (was) was.unplug(); hat.connect(block.previousConnection); if (was) { let last = block; while (last.getNextBlock()) last = last.getNextBlock(); last.nextConnection.connect(was.previousConnection) } },
    make(type, fields = {}) { const b = T.ws.newBlock(type); b.initSvg(); for (const [k, v] of Object.entries(fields)) b.setFieldValue(v, k); b.render(); return b },
    copy: (block) => Blockly.clipboard.copy(block),
    paste: (data) => Blockly.clipboard.paste(data ?? undefined, T.ws),
    variable: (name) => T.ws.getVariableMap().getAllVariables().find((v) => v.getName() === name),
  })
  window.app = app
})

const TYPED = `"""Mine."""
from botcore import *
from time import sleep
from colors import RED
speed = None

def go(n):
    global speed
    speed = n  # keep

go(1.0)
print("a" + str(speed))
sleep(0.50)
if speed > 0x10:
    leds.user(0b1)
print(f"{speed}")
`
/** One case: `change` in the page (it may be async), then the program must be `want`; undone it is the typed text, and redone `want` again. */
async function edit(label, change, want, { typed = TYPED, undo = true } = {}) {
  await page.evaluate(() => app.workspace.targetId === 'codebot' || app._pickTarget('codebot'))
  await page.evaluate((text) => T.open(text), typed)
  await page.evaluate(() => window.openCodeBotInternals.Blockly.Events.setGroup(true))
  const threw = await page.evaluate(change).then(() => null, (e) => e.message)
  await page.evaluate(() => { window.openCodeBotInternals.Blockly.Events.setGroup(false); return T.rest() })
  if (threw) return check(false, label, threw)
  const got = await page.evaluate(() => T.now())
  check(lines(got) === lines(want), label, `--- got\n${got}\n--- wanted\n${want}`)
  if (!undo) return
  const [back, again] = await page.evaluate(async () => {
    const steps = T.ws.getUndoStack().length
    for (let i = 0; i < steps && T.ws.getUndoStack().length; i++) { T.ws.undo(false); await T.rest() }
    const back = T.now()
    for (let i = 0; i < steps && T.ws.getRedoStack().length; i++) { T.ws.undo(true); await T.rest() }
    return [back, T.now()]
  })
  check(back === typed, `${label}: undone, it is as typed`, back)
  check(again === got, `${label}: done again`, again)
}
// (Blank lines go where their statement goes.)
const lines = (text) => text.replace(/\n\n+/g, '\n')
const swap = (from, to, text = TYPED) => {
  if (!text.includes(from)) throw new Error(`not in the program: ${from}`)
  return text.replace(from, to)
}

console.log('\nMoving')
await edit('a statement moved up', () => T.first(T.find('sleep(')), swap('go(1.0)\n', 'sleep(0.50)\ngo(1.0)\n', swap('sleep(0.50)\n', '')))
await edit('a statement moved into an if', () => T.after(T.find('sleep('), T.find('leds.user(')), swap('    leds.user(0b1)\n', '    leds.user(0b1)\n    sleep(0.50)\n', swap('sleep(0.50)\n', '')))
await edit('a block that sets a variable moved into a function without it', () => T.find('k = 2').unplug(true) || T.find('def f(').getInput('STACK').connection.targetBlock().nextConnection.connect(T.find('k = 2').previousConnection),
  'k = 1\n\ndef f():\n    global k\n    print(1)\n    k = 2\n\nf()\nprint(k)\n', { typed: 'k = 1\n\ndef f():\n    print(1)\n\nk = 2\nf()\nprint(k)\n' })
await edit("a function's own variable stays its own", () => { const b = T.make('variables_set', { VAR: T.variable('k').getId() }); T.find('k = 2').nextConnection.connect(b.previousConnection) },
  'k = 1\n\ndef f():\n    k = 2\n    k = 0\n    print(k)\n\nf()\nprint(k)\n', { typed: 'k = 1\n\ndef f():\n    k = 2\n    print(k)\n\nf()\nprint(k)\n' })
await edit('a sum moved into a product keeps its brackets', () => { const sum = T.find('a = ').getInputTargetBlock('VALUE'); const into = T.find('b = ').getInputTargetBlock('VALUE').getInput('A').connection; into.targetBlock().dispose(); into.connect(sum.outputConnection); T.find('a = ').dispose(true) },
  'b = (1 + 2.0) * 4\n', { typed: 'a = 1 + 2.0\nb = 3 * 4\n' })

console.log('\nCopying')
await edit('a copy in the same program', () => { const b = T.paste(T.copy(T.find('sleep('))); T.after(b, T.find('sleep(')) }, swap('sleep(0.50)\n', 'sleep(0.50)\nsleep(0.50)\n'))
for (const [board, other, want] of [
  ['codebot', 'x = 1.0\nprint(x)\n', 'import time\nx = 1.0\nprint(x)\ntime.sleep(0.5)\n'],
  ['codex', 'from codex import *\nimport time\nx = 1.0\nprint(x)\n', 'from codex import *\nimport time\nx = 1.0\nprint(x)\ntime.sleep(0.5)\n'],
  ['codeair', 'from time import sleep\nx = 1.0\nprint(x)\n', 'import time\nfrom time import sleep\nx = 1.0\nprint(x)\ntime.sleep(0.5)\n'],
]) {
  await page.evaluate((text) => T.open(text), TYPED)
  const data = await page.evaluate(() => { window.held = T.copy(T.find('sleep(')); return !!window.held })
  const got = await page.evaluate(async ([board, other]) => { app._pickTarget(board); await T.open(other, 'other.py'); T.after(T.paste(window.held), T.find('print(')); await T.rest(); return T.now() }, [board, other])
  check(data && lines(got) === lines(want), `pasted into another file, for ${board}: a block like any, with the import it needs`, got)
}
await page.evaluate(() => app._pickTarget('codebot'))

console.log('\nRenaming')
const renamed = TYPED.replaceAll('speed', 'velocity')
await edit('a variable, wherever the program means it', () => T.ws.getVariableMap().renameVariable(T.variable('speed'), 'velocity'), renamed)
await edit('a variable, in typed and new blocks', () => { const b = T.make('variables_set', { VAR: T.variable('speed').getId() }); T.after(b, T.find('sleep(')); T.ws.getVariableMap().renameVariable(T.variable('speed'), 'velocity') }, swap('sleep(0.50)\n', 'sleep(0.50)\nvelocity = 0\n', renamed))
await edit('a variable to a name with a space', () => T.ws.getVariableMap().renameVariable(T.variable('speed'), 'top speed'), TYPED.replaceAll('speed', 'top_speed'))
await edit("a variable to another's name: they are one", () => T.ws.getVariableMap().renameVariable(T.variable('a'), 'b'), 'b = 1.0\nb = 2\nprint(f"{b} a", b)\nfor i in range(b):\n    print(i)\n', { typed: 'a = 1.0\nb = 2\nprint(f"{a} a", b)\nfor i in range(a):\n    print(i)\n' })
await edit('a variable that is also a keyword of a call', () => T.ws.getVariableMap().renameVariable(T.variable('end'), 'stop'), 'stop = 1\nprint(stop, end="")\ntotal = [stop for q in range(3)]\n', { typed: 'end = 1\nprint(end, end="")\ntotal = [end for q in range(3)]\n' })
await edit('a function, in its calls and in the Python that names it', () => T.find('def go(').setFieldValue('run', 'NAME'), 'def run(n):\n    print(n)\n\nrun(1.0)\nlater = [run]\nrun(n=2)\n', { typed: 'def go(n):\n    print(n)\n\ngo(1.0)\nlater = [go]\ngo(n=2)\n' })

console.log('\nTaking away')
await edit('a statement others depend on', () => T.find('k = 1.0').dispose(true), 'print(k)\n', { typed: 'k = 1.0\nprint(k)\n' })
await edit('a function that is called: its calls go with it, as blocks do', () => T.find('def go(').dispose(), swap('\ndef go(n):\n    global speed\n    speed = n  # keep\n\ngo(1.0)\n', '\n'))
await edit('the last block in a body', () => T.find('leds.user(').dispose(true), swap('leds.user(0b1)', 'pass'))
await edit('a value', () => T.find('sleep(').getInputTargetBlock('SECS').setFieldValue(3, 'NUM'), swap('sleep(0.50)', 'sleep(3)'))
await edit("everything on show: the program's own top stays", () => T.ws.getTopBlocks(true).forEach((b) => b.dispose()), '"""Mine."""\nfrom botcore import *\nfrom time import sleep\nfrom colors import RED\nspeed = None\n')

console.log("\nA block's own choice")
await edit('a colour imported by name', () => { const c = T.ws.getAllBlocks(false).find((b) => b.type === 'ocb_color' || b.getField('COLOR')); c.setFieldValue('GREEN', 'COLOR') }, 'from colors import GREEN\nfrom codex import pixels\nfrom colors import RED\npixels.set(0, GREEN)\npixels.set(1, RED)\n', { typed: 'from codex import pixels\nfrom colors import RED\npixels.set(0, RED)\npixels.set(1, RED)\n' })
await edit('rounding, imported by name', () => T.ws.getAllBlocks(false).find((b) => b.type === 'math_round').setFieldValue('ROUNDUP', 'OP'), 'from math import ceil\nfrom math import floor\nx = 2.5\nprint(ceil(x))\n', { typed: 'from math import floor\nx = 2.5\nprint(floor(x))\n' })
await edit('a wheel, in a program with no import: none is added', () => T.ws.getAllBlocks(false).find((b) => b.type === 'codebot_side_pick').setFieldValue('RIGHT', 'PICK'), 'motors.enable(True)\nmotors.run(RIGHT, 50)\n', { typed: 'motors.enable(True)\nmotors.run(LEFT, 50)\n' })

console.log('\nThe canvas')
await edit('stacks dragged about: nothing changes', () => T.ws.getTopBlocks(true).forEach((b, i) => b.moveBy(0, -900 * i)), 'x = 1.0\n\ndef go():\n    print(x)\n\nwhile True:\n    go()\n', { typed: 'x = 1.0\n\ndef go():\n    print(x)\n\nwhile True:\n    go()\n' })
await edit("a function's docstring, changed as its comment", async () => { T.find('def go(').setCommentText('What it says.') }, 'def go():\n    """What it says."""\n    x, y = 1, 2\n    print(x)\n\ngo()\n', { typed: 'def go():\n    """What it does."""\n    x, y = 1, 2\n    print(x)\n\ngo()\n' })
await edit("the program's docstring, changed as its comment", () => T.ws.getTopBlocks(true).find((b) => b.type === 'ocb_on_start').setCommentText('Yours.'), '"""Yours."""\nimport time\nx, y = 1, 2\nprint(x)\n', { typed: '"""Mine."""\nimport time\nx, y = 1, 2\nprint(x)\n' })
await edit('a comment changed', () => T.find('print(').setCommentText('new words'), '# new words\nprint(1.0)\nprint(2)\n', { typed: '# old words\nprint(1.0)\nprint(2)\n' })

console.log("\nThe browser's storage full")
{
  const typed = 'x = 1.0\nprint(x)\n'
  await page.evaluate((text) => T.open(text, 'full.py'), typed)
  await page.evaluate(() => {
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) { if (key === 'opencodebot.project.v1') throw new DOMException('full', 'QuotaExceededError'); return set.call(this, key, value) }
    T.after(T.make('ocb_print'), T.find('print('))
  })
  await page.waitForTimeout(1500)
  const file = await page.evaluate(() => app.stores.browser.read('full.py'))
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction(() => window.openCodeBot?.openFile?.path === 'full.py')
  await page.waitForTimeout(1200)
  const now = await page.evaluate(async () => [window.openCodeBot._currentPython(), await window.openCodeBot.stores.browser.read('full.py')])
  check(file !== typed && file.startsWith(typed) && now[0] === file && now[1] === file, "the next visit opens the file as it is, not an older program over it", JSON.stringify([file, now]))
}

await browser.close()
server?.kill()
console.log(problems.length ? `\n${problems.length} problem(s)` : '\nall good')
process.exit(problems.length ? 1 : 0)
