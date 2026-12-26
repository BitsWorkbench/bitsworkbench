/**
 * What an edited program promises (docs/typed-programs.md): every way a student
 * can change the blocks of a typed program changes that and nothing else.
 * Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'
import { canvasTools } from './fixtures/canvas-tools.mjs'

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
await page.evaluate(canvasTools)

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
async function edit(label, change, want, { typed = TYPED, undo = true, board = 'codebot' } = {}) {
  await page.evaluate((board) => app.workspace.targetId === board || app._pickTarget(board), board)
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
const kept = () => [...document.querySelectorAll('.toast')].map((n) => n.textContent).join(' ')
for (const [label, from, to, typed, says] of [
  ["a variable to another's name: neither changes, and the student is told", 'a', 'b', 'a = 1.0\nb = 2\nprint(f"{a} a", b)\n', "Your Python already uses 'b'. Try another name."],
  ['a variable an import brings: the same', 'limit', 'most', 'from config import limit\nlimit = limit + 1\nprint(limit)\n', 'The name comes from an import'],
]) {
  await edit(label, `T.ws.getVariableMap().renameVariable(T.variable('${from}'), '${to}')`, typed, { typed })
  const said = await page.evaluate(kept)
  check(said.includes(`'${from}' keeps its name`) && said.includes(says), `${label}: the message`, said)
}
await edit("a variable, not a class's own of that name nor another function's keyword", () => T.ws.getVariableMap().renameVariable(T.variable('speed'), 'velocity'),
  'class A:\n    speed = 1\n    def go(self, speed):\n        print(self.speed, speed, top)\n\nvelocity = 3\nA().go(speed=4)\nprint(velocity)\n', { typed: 'class A:\n    speed = 1\n    def go(self, speed):\n        print(self.speed, speed, top)\n\nspeed = 3\nA().go(speed=4)\nprint(speed)\n' })
await edit('a variable, then a new one with the name it had', () => { T.ws.getVariableMap().renameVariable(T.variable('a'), 'c'); T.find('b = ').getInputTargetBlock('VALUE').getInputTargetBlock('A').setFieldValue(T.ws.getVariableMap().createVariable('a').getId(), 'VAR') },
  'c = 1\nb = a + 2\nprint(c, b)\n', { typed: 'a = 1\nb = a + 2\nprint(a, b)\n' })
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
await edit('rounding, imported by name', () => T.ws.getAllBlocks(false).find((b) => b.type === 'math_round').setFieldValue('ROUNDUP', 'OP'), 'import math\nfrom math import floor\nx = 2.5\nprint(math.ceil(x))\n', { typed: 'from math import floor\nx = 2.5\nprint(floor(x))\n' })
await edit("a colour the program has a variable of the same name for", () => T.ws.getAllBlocks(false).find((b) => b.getField('COLOR')).setFieldValue('GREEN', 'COLOR'),
  'from codex import GREEN as codex_GREEN\nfrom codex import display, RED\nGREEN = 3\ndisplay.print(GREEN, codex_GREEN)\n', { typed: 'from codex import display, RED\nGREEN = 3\ndisplay.print(GREEN, RED)\n' })
const op = (type, k, value) => `T.ws.getAllBlocks(true).filter((b) => b.type === '${type}')[${k}].setFieldValue('${value}', 'OP')`
await edit('an operator in another: the brackets it needs', op('math_arithmetic', 1, 'ADD'), 'x = 2\ny = (x + 3) * 4\n', { typed: 'x = 2\ny = x * 3 * 4\n' })
await edit('and changed to or in another', op('logic_operation', 1, 'OR'), 'a = b = True\nprint((a or b) and a)\n', { typed: 'a = b = True\nprint(a and b and a)\n' })
await edit('a number to a negative one, under a power', () => T.find('x = ').getInputTargetBlock('VALUE').getInputTargetBlock('A').setFieldValue(-3, 'NUM'), 'x = (-3) ** 2\nprint(x)\n', { typed: 'x = 2 ** 2\nprint(x)\n' })
await edit('grey Python edited: no import for what it says', () => T.find('ocb_python').setFieldValue('[print(i) for i in range(3)]', 'CODE'), 'from time import sleep\n[print(i) for i in range(3)]\nprint(1)\n', { typed: 'from time import sleep\n[sleep(0.1) for i in range(3)]\nprint(1)\n' })
await edit('another variable picked in a function', () => T.find('count += 1').setFieldValue(T.variable('score').getId(), 'VAR'), 'score = 0\n\ndef f():\n    global score\n    count = 1\n    score += 1\n    print(count)\n\nf()\nprint(score)\n', { typed: 'score = 0\n\ndef f():\n    count = 1\n    count += 1\n    print(count)\n\nf()\nprint(score)\n' })

console.log('\nFunctions')
const GO = 'def go(n):\n    print(n)\n\ngo(1)\nlater = [go]\n'
await edit('a copy is a new function', () => T.paste(T.copy(T.find('def go('))), 'def go(n):\n    print(n)\ndef go2(n):\n    print(n)\ngo(1)\nlater = [go]\n', { typed: GO })
await edit('the copy changed: the first one is as it was', async () => { const two = T.paste(T.copy(T.find('def go('))); await T.rest(); two.getInputTargetBlock('STACK').getInputTargetBlock('TEXT').dispose(); two.setFieldValue('other', 'NAME') },
  "def go(n):\n    print(n)\ndef other(n):\n    print('Hello!')\ngo(1)\nlater = [go]\n", { typed: GO })
await edit('a statement moved past a function that takes over a name: what comes before it means what it did', () => T.first(T.find('print(3)')),
  'from time import sleep\nprint(3)\nsleep(1)\ndef sleep(n):\n    print(n)\nsleep(2)\n', { typed: 'from time import sleep\nsleep(1)\n\ndef sleep(n):\n    print(n)\n\nsleep(2)\nprint(3)\n' })
await edit('a wheel, in a program with no import: none is added', () => T.ws.getAllBlocks(false).find((b) => b.type === 'codebot_side_pick').setFieldValue('RIGHT', 'PICK'), 'motors.enable(True)\nmotors.run(RIGHT, 50)\n', { typed: 'motors.enable(True)\nmotors.run(LEFT, 50)\n' })

const LATER = 'x = 1\nprint(x)\n\ndef hop():\n    print(2)\n\ndef go():\n    hop()\n\ngo()\nprint(3)\n'
await edit('a call moved above its function: the function, and the one it calls, are made first', () => T.first(T.find('go()')), '\ndef hop():\n    print(2)\ndef go():\n    hop()\ngo()\nx = 1\nprint(x)\nprint(3)\n', { typed: LATER })
await edit('a block with nothing after it put in: what stood below stays in order', () => { const at = T.find('x = 1'); const below = at.getNextBlock(); at.nextConnection.disconnect(); at.nextConnection.connect(T.make('controls_flow_statements').previousConnection); below.moveBy(300, 0) }, LATER, { typed: LATER })
const GREY = 'def drive(cm, way=[+1, +1]):\n    say()\n\ndef say():\n    print(1.0)\n\ndrive(3)\n'
await edit('a function that stays Python and calls one below it: both stay where they are', () => T.find('def say(').getInputTargetBlock('STACK').getInputTargetBlock('TEXT').setFieldValue(2, 'NUM'), GREY.replace('1.0', '2'), { typed: GREY })
const EARLY = 'def go():\n    hop()\n\nif 0:\n    go()\n\ndef hop():\n    print(2)\n\nprint(1.0)\ngo()\n'
await edit('a function typed below a line that needs it stays there', () => T.find('print(1.0)').getInputTargetBlock('TEXT').setFieldValue(3, 'NUM'), EARLY.replace('1.0', '3'), { typed: EARLY })
const STATES = 'from codeair import *\nfrom state_machine import StateMachine\n\ndef begin(sm, event_type, event_data, st_time):\n    for i in range(3):\n        print(event_type)\n    print(1.0)\n\ni = 5\nprint(i)\nsm = StateMachine()\nsm.add_state(begin)\nsm.start()\n'
await edit("a state machine's state with a repeat in it: only the line changed", () => T.find('print(1.0)').getInputTargetBlock('TEXT').setFieldValue(3, 'NUM'), STATES.replace('1.0', '3'), { typed: STATES, board: 'codeair' })
await edit("one of a state's inputs given a value by a new block: it stays the state's own", () => T.after(T.make('variables_set', { VAR: T.variable('st_time').getId() }), T.find('print(1.0)')), STATES.replace('(1.0)\n', '(1.0)\n    st_time = 0\n'), { typed: STATES, board: 'codeair' })

const OUTER = 'n = 1\ndef go():\n    print(n)\n\nn, n = 2, 3\ngo()\nprint(n)\n'
await edit("grey Python dragged into a function: the program's variable stays the program's", () => { const grey = T.find('n, n ='); grey.unplug(true); T.find('def go(').getInput('STACK').connection.connect(grey.previousConnection) }, 'n = 1\ndef go():\n    global n\n    n, n = 2, 3\n    print(n)\n\ngo()\nprint(n)\n', { typed: OUTER })
const named = (text) => T.ws.getAllBlocks(false).find((b) => b.getFieldValue('NAME') === text)
await page.evaluate(`T.named = ${named}`)
await edit('a state given another name: the lines that hand it over go with it', () => T.named('begin').setFieldValue('start', 'NAME'), STATES.replaceAll('begin', 'start'), { typed: STATES, board: 'codeair' })
await edit("a state's input given another name, then the state: both keep theirs", async () => { T.ws.getVariableMap().renameVariable(T.variable('event_type'), 'evt'); await T.rest(); T.named('begin').setFieldValue('start', 'NAME') }, STATES.replaceAll('begin', 'start').replaceAll('event_type', 'evt'), { typed: STATES, board: 'codeair' })
await edit("a state given a name of Python's own the program uses: undone", () => T.named('begin').setFieldValue('print', 'NAME'), STATES, { typed: STATES, board: 'codeair' })
await edit('a state copied: the copy has a name of its own', async () => { T.paste(T.copy(T.named('begin'))) }, STATES.replace('i = 5', 'def begin2(sm, event_type, event_data, st_time):\n    for i in range(3):\n        print(event_type)\n    print(1.0)\n\ni = 5'), { typed: STATES, board: 'codeair' })
const INPUT = 'x = 1.0\ndef go(n):\n    print(n)\n\ngo(2)\nprint(x)\n'
await edit("an input given a word of Python's, and a value by a new block: it stays the function's own", () => { const def = T.named('go'); def.setFieldValue('from', def.argData_[0].argId); T.after(T.make('variables_set', { VAR: def.argData_[0].model.getId() }), T.find('print(n)')) }, INPUT.replace('(n):', '(from2):').replace('print(n)\n', 'print(from2)\n    from2 = 0\n'), { typed: INPUT })

console.log("\nNames a block comes with")
await page.evaluate(() => { T.palette = (category, type) => { const box = T.ws.getToolbox(); const flyout = T.ws.getFlyout(); for (const item of box.getToolboxItems().filter((i) => i.isSelectable() && i.getContents().length)) { box.setSelectedItem(item); const block = flyout.getWorkspace().getTopBlocks(false).find((b) => b.type === type); const made = block?.startDrag(new PointerEvent('pointerdown')); if (made) { made.endDrag(new PointerEvent('pointerup')); box.clearSelection(); return made } } } })
await edit("a loop from the palette counts with a name of its own", () => T.after(T.palette('', 'controls_for'), T.find('print(i)')), 'i = 1.0\nprint(i)\nfor j in range(1, 11):\n    pass\nprint(i)\n', { typed: 'i = 1.0\nprint(i)\nprint(i)\n' })
await edit("a message's block from the palette: a variable of its own", () => T.after(T.palette('', 'radio_on_message'), T.find('print(m')), 'import radio\nmessage = 1.0\nprint(message)\nmessage2 = radio.receive()\nif message2 is not None:\n    pass\n', { typed: 'message = 1.0\nprint(message)\n', board: 'codex' })
await edit('with the name it shows, where the program does not use that', () => T.after(T.palette('', 'controls_for'), T.find('print(x)')), 'x = 1.0\nprint(x)\nfor i in range(1, 11):\n    pass\n', { typed: 'x = 1.0\nprint(x)\n' })
await edit('one more name in a line that takes a value apart: a new one', () => { const b = T.find('ocb_unpack'); const plus = [...b.getFields()].find((f) => f.name === 'PLUS'); plus.clickHandler(plus) }, 'z = 1.0\nx, y, z2 = (1, 2)\nprint(z)\n', { typed: 'z = 1.0\nx, y = 1, 2\nprint(z)\n' })

const DRIVE = 'def go(speed, secs):\n    print(speed)\n    print(secs)\n\ngo(50, 2)\n'
await edit("the first input taken off a function: its calls keep the other's value", () => { const b = T.named('go'); const minus = [...b.getFields()].find((f) => f.args_ === b.argData_[0].argId); minus.clickHandler(minus) }, 'def go(secs):\n    print(speed)\n    print(secs)\n\ngo(2)\n50\n', { typed: DRIVE })

console.log('\nThe canvas')
await edit('stacks dragged about: nothing changes', () => T.ws.getTopBlocks(true).forEach((b, i) => b.moveBy(0, -900 * i)), 'x = 1.0\n\ndef go():\n    print(x)\n\nwhile True:\n    go()\n', { typed: 'x = 1.0\n\ndef go():\n    print(x)\n\nwhile True:\n    go()\n' })
await edit("a function's docstring, changed as its comment", async () => { T.find('def go(').setCommentText('What it says.') }, 'def go():\n    """What it says."""\n    x, y = 1, 2\n    print(x)\n\ngo()\n', { typed: 'def go():\n    """What it does."""\n    x, y = 1, 2\n    print(x)\n\ngo()\n' })
await edit("the program's docstring, changed as its comment", () => T.ws.getTopBlocks(true).find((b) => b.type === 'ocb_on_start').setCommentText('Yours.'), '"""Yours."""\nimport time\nx, y = 1, 2\nprint(x)\n', { typed: '"""Mine."""\nimport time\nx, y = 1, 2\nprint(x)\n' })
await edit('a comment on a value lying loose', () => { T.find('math_number').unplug(); T.find('for ').getInputTargetBlock('DO').dispose(); T.ws.getTopBlocks(true).find((b) => b.type === 'math_number').setCommentText('Later') }, 'x = 0\nfor i in range(3):\n    pass\n# Later\n1.0\n', { typed: 'x = 1.0\nfor i in range(3):\n    print(i)\n' })
await edit('a comment changed', () => T.find('print(').setCommentText('new words'), '# new words\nprint(1.0)\nprint(2)\n', { typed: '# old words\nprint(1.0)\nprint(2)\n' })

console.log('\nNames the program uses already')
const LOOPS = 'for i in range(5):\n    print(i)\nfor i in range(3):\n    print("hi")\n'
await edit('a repeat put in a loop that counts with the same name: a counter of its own', () => { const into = T.find('controls_for').getInput('DO').connection; const was = into.targetBlock(); const repeat = T.find('controls_repeat_ext'); repeat.unplug(true); was.unplug(); into.connect(repeat.previousConnection); repeat.nextConnection.connect(was.previousConnection) },
  'for i in range(5):\n    for i2 in range(3):\n        print("hi")\n    print(i)\n', { typed: LOOPS })
const SLEEPS = 'from time import sleep\n\ndef go():\n    sleep(1)\n\nx = 1\ngo()\nsleep(2)\n'
await edit("a function given an import's name: it is written under another", () => T.find('def go(').setFieldValue('sleep', 'NAME'), 'from time import sleep\ndef sleep2():\n    sleep(1)\nx = 1\nsleep2()\nsleep(2)\n', { typed: SLEEPS })
await edit("a new variable with an import's name: the same", () => T.find('x = 1').setFieldValue(T.ws.getVariableMap().createVariable('sleep').getId(), 'VAR'), SLEEPS.replace('x = 1', 'sleep2 = 1'), { typed: SLEEPS })
await edit("a variable renamed as another but for its capitals: it keeps its name", () => T.ws.getVariableMap().renameVariable(T.variable('a'), 'b'), 'a = 1\nB = 2\nprint(a, B)\n', { typed: 'a = 1\nB = 2\nprint(a, B)\n' })
await edit('two variables that differ in their capitals, one renamed', () => T.ws.getVariableMap().renameVariable(T.variable('b'), 'c'), 'c = 1\nB = 2\nprint(c, B)\n', { typed: 'b = 1\nB = 2\nprint(b, B)\n' })
const GIVEN = 'n = 5\n\ndef go(n):\n    print(n, 1)\n\ngo(n=2)\nlater = [go(n=3) for q in range(2)]\nprint(n)\n'
await edit("a function's input renamed, in the calls that name it", () => { const def = T.find('def go('); [...def.getFields()].find((f) => f.EDITABLE && !f.getVariable && f.name !== 'NAME').setValue('m') }, GIVEN.replace('go(n):\n    print(n,', 'go(m):\n    print(m,').replaceAll('go(n=', 'go(m='), { typed: GIVEN })
const BOTH = 'B = 1\nn = 2\n\ndef go(n):\n    print(n, B)\n\ngo(n)\nprint(B)\n'
await edit("a function's input given another's name but for its capitals: that one stays", () => { const def = T.find('def go('); [...def.getFields()].find((f) => f.EDITABLE && !f.getVariable && f.name !== 'NAME').setValue('b') }, BOTH.replace('go(n):\n    print(n,', 'go(b):\n    print(b,'), { typed: BOTH })
await edit('a random number where the program has a variable called random', () => { const pick = T.make('math_random_int'); for (const [name, n] of [['FROM', 1], ['TO', 6]]) pick.getInput(name).connection.connect(T.make('math_number', { NUM: n }).outputConnection); const at = T.find('x = ').getInput('VALUE').connection; at.targetBlock().dispose(); at.connect(pick.outputConnection) },
  'from random import randint\nrandom = 10\nx = randint(1, 6)\nprint(random, x)\n', { typed: 'random = 10\nx = 1\nprint(random, x)\n' })

console.log('\nSwitched off')
const off = (what, k = 0) => `T.ws.getAllBlocks(true).filter((b) => b.type === '${what}')[${k}].setDisabledReason(true, 'MANUALLY_DISABLED')`
const SUM = 'x = 1 + 2 * 3\nif x > 2:\n    print(x)\n'
await edit('a value: an empty place, as the palette writes one', off('math_arithmetic', 1), SUM.replace('2 * 3', '0'), { typed: SUM })
await edit('a condition: the same', off('logic_compare'), SUM.replace('x > 2', 'False'), { typed: SUM })
await edit('a statement: it is left out', off('ocb_print'), SUM.replace('print(x)', 'pass'), { typed: SUM })

console.log('\nMany lines that stay Python')
{
  const [took, view] = await page.evaluate(async () => {
    const path = 'many.py'
    await app.stores.browser.write(path, 'x = [1]\n' + 'if len(x):\n    print(x)\n'.repeat(190))
    app.markFromLink([{ store: 'browser', folder: null, path }])
    const at = performance.now()
    await app._openRef({ store: 'browser', path }, { view: 'blocks' })
    return [Math.round(performance.now() - at), app.view]
  })
  await page.evaluate(() => T.open('x = 1.0\nprint(len(3))\nprint(x)\n'))
  const undone = await page.evaluate(async () => { T.find('x = ').getInputTargetBlock('VALUE').setFieldValue(5, 'NUM'); await T.rest(); const made = [T.ws.getUndoStack().length, T.now()]; T.ws.undo(false); await T.rest(); return [...made, T.now()] })
  check(undone.join('|') === '1|x = 5\nprint(len(3))\nprint(x)\n|x = 1.0\nprint(len(3))\nprint(x)\n', 'after a program with one, a change can be undone', JSON.stringify(undone))
  check(took < 4000, `a linked file of 190 of them opens at once (${took} ms, as ${view})`)
}

console.log('\nA change that is undone')
{
  const typed = 'x = 1.0\n\ndef go(n):\n    print(x, n)\n\ngo(2)\n'
  await page.evaluate((text) => T.open(text), typed)
  // One change in two steps of undo: a number, then an input that takes a name the function uses.
  const [python, steps, said] = await page.evaluate(async () => {
    const { Events } = window.openCodeBotInternals.Blockly
    const before = T.ws.getUndoStack().length
    Events.setGroup(true); T.find('go(2)').getInputTargetBlock('ARG0').setFieldValue(3, 'NUM')
    Events.setGroup(true); [...T.find('def go(').getFields()].find((f) => f.EDITABLE && !f.getVariable && f.name !== 'NAME').setValue('x')
    Events.setGroup(false)
    for (let i = 0; i < 50 && ![...document.querySelectorAll('.toast')].some((n) => n.textContent.includes('That change was undone')); i++) await T.rest()
    for (let i = 0; i < 3; i++) await T.rest()
    return [T.now(), T.ws.getUndoStack().length - before, [...document.querySelectorAll('.toast')].map((n) => n.textContent).join(' ')]
  })
  check(python === typed && !steps && said.includes('That change was undone'), 'made in several steps, all of it is undone, and the student is told', JSON.stringify([python, steps, said]))
  // Another file, laid out as it was left, then changed: held to itself.
  await page.evaluate(async () => { await T.open('y = 1.0\nprint(y)\n', 'one.py'); T.find('y = ').getInputTargetBlock('VALUE').setFieldValue(5, 'NUM'); await T.rest(); await app._save(false); await T.open('z = 1.0\n', 'two.py') })
  const again = await page.evaluate(async () => {
    await app._openRef({ store: 'browser', path: 'one.py' }, { view: 'blocks' })
    await T.rest()
    const good = app.workspace.check.good?.python
    T.find('y = ').getInputTargetBlock('VALUE').setFieldValue(6, 'NUM')
    await T.rest()
    const made = T.now()
    T.ws.undo(false)
    await T.rest()
    return [good, made, T.now()]
  })
  check(again.join() === ['y = 5\nprint(y)\n', 'y = 6\nprint(y)\n', 'y = 5\nprint(y)\n'].join(), 'a file opened again as it was left is held to its own program', JSON.stringify(again))
}

console.log('\nSaved in the middle of a change')
{
  const typed = 'x = 1.0\nprint(x)\nprint(2)\n'
  await page.evaluate((text) => T.open(text, 'drag.py'), typed)
  const read = () => page.evaluate(async () => [await app.stores.browser.read('drag.py'), JSON.parse(localStorage.getItem('opencodebot.project.v1')).python])
  // A real drag, held: the first print taken out and not yet put anywhere.
  const at = await page.evaluate(() => { const { x, y, height } = T.find('print(x)').getSvgRoot().querySelector('.blocklyPath').getBoundingClientRect(); return [x + 6, y + height / 2] })
  await page.mouse.move(...at)
  await page.mouse.down()
  await page.mouse.move(at[0] + 300, at[1] + 160, { steps: 6 })
  const held = await page.evaluate(async () => { const held = T.ws.isDragging(); app.workspace.save(); await app._save(false); return held })
  const during = await read()
  check(held && during.every((text) => text === typed), 'a block held in the air: what is saved is the program before', JSON.stringify([held, during]))
  await page.mouse.up()
  const now = await page.waitForFunction(async () => { const now = T.now(); return now !== 'x = 1.0\nprint(x)\nprint(2)\n' && (await app.stores.browser.read('drag.py')) === now && JSON.parse(localStorage.getItem('opencodebot.project.v1')).python === now }, null, { timeout: 8000 }).then(() => true, () => false)
  check(now, 'and once it is put down, the new one', JSON.stringify(await read()))
}

console.log('\nBy mouse, from the palette')
{
  const typed = 'i = 0\nwhile i < 9:\n    i += 1\n    print(i)\nprint(2)\n'
  await page.evaluate((text) => T.open(text, 'mouse.py'), typed)
  const [from, to] = await page.evaluate(async () => {
    const box = T.ws.getToolbox()
    const of = () => T.ws.getFlyout().getWorkspace().getTopBlocks(false).find((b) => b.type === 'controls_for')
    for (const item of box.getToolboxItems().filter((i) => i.isSelectable() && i.getContents().length)) { box.setSelectedItem(item); if (of()) break }
    const fly = T.ws.getFlyout().getWorkspace()
    fly.scrollbar?.setY?.(of().getRelativeToSurfaceXY().y * fly.scale - 40)
    await T.rest()
    const corner = (b) => { const { x, y } = b.getSvgRoot().querySelector('.blocklyPath').getBoundingClientRect(); return [x, y] }
    return [corner(of()), corner(T.find('i += 1'))]
  })
  await page.mouse.move(from[0] + 8, from[1] + 12)
  await page.mouse.down()
  await page.mouse.move(to[0] + 60, to[1] + 60, { steps: 8 })
  await page.mouse.move(to[0] + 10, to[1] + 16, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(400)
  const got = await page.evaluate(() => T.now())
  check(got === 'i = 0\nwhile i < 9:\n    for j in range(1, 11):\n        pass\n    i += 1\n    print(i)\nprint(2)\n', 'a loop dropped at the top of another: it counts with a name of its own, and the lines there follow it', got)
  await page.evaluate(() => { T.after(T.palette('', 'controls_flow_statements'), T.find('i += 1')); return T.rest() })
  const out = await page.evaluate(() => T.now())
  check(out === 'i = 0\nwhile i < 9:\n    for j in range(1, 11):\n        pass\n    i += 1\n    break\nprint(2)\nprint(i)\n', 'a "break" put above another line: that lies loose, and the rest is as it was', out)
}

console.log('\nA name Python has a word for')
{
  // (`list` is written `list2`: not where a line has that name for something else, shown on no block as a variable.)
  const pick = () => T.find('i = 1').setFieldValue(T.ws.getVariableMap().createVariable('list').getId(), 'VAR')
  await edit('a variable picked as list, where a line uses a list2 nothing gives a value', pick, 'list3 = 1\nprint(list2)\n', { typed: 'i = 1\nprint(list2)\n' })
  await edit("the same, where it may be from the student's own file", pick, 'from helper import *\nlist3 = 1\nprint(list2)\n', { typed: 'from helper import *\ni = 1\nprint(list2)\n' })
  await edit('renamed to list', () => T.ws.getVariableMap().renameVariable(T.variable('i'), 'list'), 'list3 = 1\nprint(list3)\nprint(list2)\n', { typed: 'i = 1\nprint(i)\nprint(list2)\n' })
  await edit('a function called list', () => T.find('procedures_defnoreturn').setFieldValue('list', 'NAME'), 'def list3():\n    print(1)\nlist3()\nprint(list2)\n', { typed: 'def go():\n    print(1)\n\ngo()\nprint(list2)\n' })
  await edit('a variable picked by the very name a line lacks is that name', () => T.find('i = 1').setFieldValue(T.ws.getVariableMap().createVariable('speed').getId(), 'VAR'), 'speed = 1\nprint(speed)\n', { typed: 'i = 1\nprint(speed)\n' })
}

console.log('\nA name an inner function shares')
{
  const typed = 'def go(n):\n    def more():\n        nonlocal n\n        n += 1\n    more()\n    print(n)\n\ngo(1)\n'
  await edit("a function's input is renamed there too", () => { const d = T.find('procedures_defnoreturn'); const f = d.getField(d.argData_[0].argId); f.setValue('count'); f.onFinishEditing_('count') }, typed.replace(/\bn\b/g, 'count'), { typed })
}

console.log("\nA function's input, by keyboard")
for (const [label, keys, want] of [
  ['renamed, undone, then its name cleared', ['m', 'undo', ''], 'n'],
  ['renamed twice, undone once, then cleared', ['m', 'k', 'undo', ''], 'm'],
  ['renamed, undone, done again, then cleared', ['m', 'undo', 'redo', ''], 'm'],
  ['renamed, undone, and renamed another way', ['m', 'undo', 'q'], 'q'],
  ['renamed, then cleared', ['m', ''], 'm'],
  ['given a longer name, then another', ['speed', 'power'], 'power'],
  ['given a longer name, undone, then another', ['speed', 'undo', 'power'], 'power'],
  ["given one of Python's words, then another", ['import', 'm'], 'm'],
]) {
  await page.evaluate(() => T.open('def go(n):\n    print(n)\n\ngo(n=1)\n'))
  for (const key of keys) {
    if (/^(un|re)do$/.test(key)) await page.evaluate((redo) => T.ws.undo(redo), key === 'redo')
    else {
      const at = await page.evaluate(() => { const d = T.find('procedures_defnoreturn'); T.ws.centerOnBlock(d.id); const r = d.getField(d.argData_[0].argId).getSvgRoot().getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })
      await page.mouse.click(...at)
      await page.waitForSelector('.blocklyHtmlInput')
      await page.keyboard.press('Control+A')
      await page.keyboard.press('Backspace')
      if (key) await page.keyboard.type(key)
      await page.keyboard.press('Enter')
    }
    await page.evaluate(() => T.rest())
  }
  const got = await page.evaluate(() => T.now())
  const left = await page.evaluate(() => T.ws.getVariableMap().getAllVariables().map((v) => v.getName()).filter((name) => !['n', 'm', 'k', 'q', 'speed', 'power', 'import'].includes(name)).join())
  check(!left, `${label}: nothing is left of the names on the way`, left)
  check(got === `def go(${want}):\n    print(${want})\n\ngo(${want}=1)\n`, `${label}: the function, its lines and its calls say one name`, got)
}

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
