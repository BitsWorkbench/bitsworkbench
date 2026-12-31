/**
 * Calling a function from another of the student's files in blocks (Fly with
 * Code's safety.py): the Functions category offers a block for each function
 * of the other Python files beside the open program, a program that calls
 * them after `from safety import *` comes back from Python as those blocks
 * (not grey Python), the blocks write the import, and the program runs in the
 * simulator. A function the program defines itself stays its own, and a file
 * from another folder offers nothing. Run after `npm run build`.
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

const SAFETY = `"""Safety Module - provide functions for safe CodeAIR operation."""
from codeair import *

def ready():
    # Armed and confirmed (here, always)
    return True

def beep_twice(times):
    print("beep", times)

def double(x):
    return x * 2

def _private():
    pass

def careful(speed=1):
    pass

def example():
    """For instance:
def not_a_function():
    pass
"""
    pass
`
const MAIN = `from codeair import *
from safety import *

if ready():
    beep_twice(2)
    print("value", double(21))
`
// A program with a ready() of its own: the call is its own function's.
const OWN = `from codeair import *
from safety import *

def ready():
    return False

if ready():
    beep_twice(1)
`

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await context.addInitScript(() => {
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  // CodeAIR picked already: opening a CodeAIR program is no switch of board, which would close the simulator.
  localStorage.setItem('opencodebot.device.v1', 'codeair')
})
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))

await page.goto(BASE, { waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.click('#btn-conn')
await page.click('#btn-sim')
await page.waitForFunction(() => window.openCodeBot?.device.simulating && window.openCodeBot.device.state === 'ready', null, { timeout: 60000 })
await page.evaluate(async () => window.openCodeBot.loadConverter())

/** Open a file of this browser's in blocks; what its blocks are. */
const open = (path) =>
  page.evaluate(async (path) => {
    const app = window.openCodeBot
    if (app.workspace.mode === 'text') app._toBlocks()
    await app._openRef({ store: 'browser', path })
    const blocks = app.workspace.workspace.getAllBlocks(false)
    return {
      mode: app.workspace.mode,
      types: blocks.map((b) => b.type),
      calls: blocks.filter((b) => /^ocb_module_call/.test(b.type)).map((b) => ({ type: b.type, ...b.saveExtraState() })),
      python: app._blocksPython(),
    }
  }, path)

await page.evaluate(
  async (files) => {
    for (const [path, text] of Object.entries(files)) await window.openCodeBot.stores.browser.write(path, text)
  },
  {
    'fly/safety.py': SAFETY,
    'fly/square.py': MAIN,
    'fly/own.py': OWN,
    'away/lone.py': 'from codeair import *\nfrom safety import *\n\nbeep_twice(3)\n',
    // Two files with a double(): which one runs rests on the order of the imports.
    'pair/safety.py': SAFETY,
    'pair/helpers.py': 'def double(x):\n    return x + x\n',
    'pair/both.py': 'from codeair import *\nfrom helpers import *\nfrom safety import *\n\nbeep_twice(1)\nprint(double(2))\n',
    'fly/plain.py': 'from codeair import *\nimport time\n\ntime.sleep(1)\n',
    'fly/byname.py': 'from codeair import *\nfrom safety import ready\nimport time\n\ntime.sleep(1)\n',
    'fly/several.py': 'from codeair import *\nfrom safety import (\n    ready,  # armed :)\n)\nimport time\n\ntime.sleep(1)\n',
    // A later import of the name: that one is called, not safety.py's.
    'fly/later.py': 'from codeair import *\nfrom safety import *\nfrom time import sleep as beep_twice\n\nbeep_twice(1)\nprint(double(2))\n',
  },
)

console.log('Python back to blocks')
const got = await open('fly/square.py')
const call = (name) => got.calls.find((c) => c.name === name)
check(got.mode !== 'text', `the program opens in blocks (${got.mode})`)
check(call('ready')?.type === 'ocb_module_call_value' && call('ready')?.module === 'safety', `ready() from safety.py is its value block (${JSON.stringify(call('ready'))})`)
check(call('beep_twice')?.type === 'ocb_module_call' && JSON.stringify(call('beep_twice')?.params) === '["times"]', `beep_twice(2) is its statement block, with its parameter (${JSON.stringify(call('beep_twice'))})`)
check(call('double')?.type === 'ocb_module_call_value', 'double(21), used as a value, is a value block')
check(!got.types.some((t) => t === 'ocb_python' || t === 'ocb_python_value'), `no grey Python left (${got.types.join(', ')})`)
check(/^from safety import \*$/m.test(got.python), 'the blocks write `from safety import *`')
check(got.python.match(/from safety import \*/g)?.length === 1, 'once')
check(/^if ready\(\):$/m.test(got.python) && /^    beep_twice\(2\)$/m.test(got.python) && /double\(21\)/.test(got.python), `and the calls as they were (${JSON.stringify(got.python)})`)

check(/^from codeair import \*$/m.test(got.python), "the program still names its board: `from codeair import *` stays")
check(got.python.indexOf('from codeair import *') < got.python.indexOf('from safety import *'), "and safety.py's import comes after it")

const pair = await open('pair/both.py')
check(!pair.calls.length, `two files with a function of the same name: their calls stay as typed (${JSON.stringify(pair.calls)})`)
check(pair.python.indexOf('from helpers import *') < pair.python.indexOf('from safety import *') && pair.python.includes('from helpers import *'), `with their imports in the order typed (${JSON.stringify(pair.python)})`)

const later = await open('fly/later.py')
check(!later.calls.length, `a name a later import gives another meaning: the calls stay as typed (${JSON.stringify(later.calls)})`)
check(/^from safety import \*\nfrom time import sleep as beep_twice$/m.test(later.python) && /^beep_twice\(1\)$/m.test(later.python), `meaning what it did: time's sleep, imported after safety.py (${JSON.stringify(later.python)})`)

const own = await open('fly/own.py')
check(own.types.includes('procedures_callreturn') && !own.calls.some((c) => c.name === 'ready'), `a ready() the program defines is its own function's call (${own.types.join(', ')})`)
check(own.calls.some((c) => c.name === 'beep_twice'), "and safety.py's other functions still its blocks")

const lone = await open('away/lone.py')
check(!lone.calls.length, 'a program in another folder finds no safety.py: nothing from it')

console.log('The Functions category')
await open('fly/square.py')
const offered = await page.evaluate(() => {
  const ws = window.openCodeBot.workspace.workspace
  const toolbox = ws.getToolbox()
  toolbox.setSelectedItem(toolbox.getToolboxItemById('functions'))
  const flyout = toolbox.getFlyout()
  const labels = flyout.getContents().filter((c) => c.getElement?.()?.classList?.contains('blocklyFlyoutLabel') || c.type === 'label').map((c) => c.getElement?.()?.textContent ?? '')
  const blocks = flyout.getWorkspace().getTopBlocks(false).map((b) => ({ type: b.type, ...(b.saveExtraState?.() ?? {}) }))
  return { labels, blocks, text: flyout.svgGroup_?.textContent ?? '' }
})
const listed = offered.blocks.filter((b) => b.module === 'safety').map((b) => b.name)
check(/From safety\.py/.test(offered.text), `the category says the file (${offered.text.slice(0, 200)})`)
check(JSON.stringify(listed) === '["ready","beep_twice","double","example"]', `and offers its functions, in its order, not a private one, one with a default or a def in a docstring (${JSON.stringify(listed)})`)
check(!offered.blocks.some((b) => b.module === 'square'), 'not the open program itself')
await open('fly/own.py')
const beside = await page.evaluate(() => {
  const toolbox = window.openCodeBot.workspace.workspace.getToolbox()
  toolbox.clearSelection()
  toolbox.setSelectedItem(toolbox.getToolboxItemById('functions'))
  return toolbox.getFlyout().getWorkspace().getTopBlocks(false).map((b) => b.saveExtraState?.()).filter((x) => x?.module === 'safety').map((x) => x.name)
})
check(beside.includes('beep_twice') && !beside.includes('ready'), `nor one the program has a function of its own for, which the call would reach (${beside})`)

console.log('From the palette')
// In a new file of the same folder: the palette block for beep_twice, as a drag out of the palette makes it, with a 5 plugged in.
await page.evaluate(() => window.openCodeBot.stores.browser.write('fly/scratch.py', ''))
await open('fly/scratch.py')
const dragged = await page.evaluate(() => {
  const ws = window.openCodeBot.workspace.workspace
  const toolbox = ws.getToolbox()
  toolbox.setSelectedItem(toolbox.getToolboxItemById('functions'))
  const src = toolbox.getFlyout().getWorkspace().getTopBlocks(false).find((b) => b.saveExtraState?.()?.name === 'beep_twice')
  return src && { type: src.type, extraState: src.saveExtraState(), inputs: { ARG0: { block: { type: 'math_number', fields: { NUM: 5 } } } } }
})
check(dragged?.type === 'ocb_module_call', `the palette's beep_twice is the statement block (${JSON.stringify(dragged)})`)
const python = await page.evaluate((state) => {
  const app = window.openCodeBot
  const ws = app.workspace.workspace
  ws.clear()
  app.workspace.replaceBlocks({ blocks: { languageVersion: 0, blocks: [{ ...state, x: 20, y: 20 }] } })
  return app._blocksPython()
}, dragged)
check(/^from safety import \*$/m.test(python) && /^beep_twice\(5\)$/m.test(python), `on the canvas it writes the import and the call (${JSON.stringify(python)})`)

// In a program opened from Python that does not import safety.py yet, and through Python and back.
const addTo = async (path) => {
  await open(path)
  return page.evaluate(async () => {
    const app = window.openCodeBot
    const ws = app.workspace.workspace
    const block = ws.newBlock('ocb_module_call')
    block.loadExtraState({ module: 'safety', name: 'beep_twice', params: ['times'] })
    const five = ws.newBlock('math_number')
    five.setFieldValue(5, 'NUM')
    for (const b of [block, five]) (b.initSvg(), b.render())
    block.getInput('ARG0').connection.connect(five.outputConnection)
    const wait = ws.getAllBlocks(false).find((b) => b.previousConnection && b !== block && !b.nextConnection?.targetBlock())
    wait.nextConnection.connect(block.previousConnection)
    await new Promise((r) => setTimeout(r, 100))
    await app.workspace.finish()
    const text = app._currentPython()
    await app.stores.browser.write('fly/plain2.py', text.replace('sleep(1)', 'sleep(2)'))
    return text
  })
}
const put = await addTo('fly/plain.py')
check(/^from codeair import \*\nfrom safety import \*\nimport time$/m.test(put) && /^beep_twice\(5\)$/m.test(put), `put in a program from Python, its import goes after the board's (${JSON.stringify(put)})`)
const again = await open('fly/plain2.py')
check(again.calls.some((c) => c.name === 'beep_twice'), `and it comes back from Python as its block (${again.types.join(', ')})`)

// One that imports by name from the same file already, on one line or several.
for (const path of ['fly/byname.py', 'fly/several.py']) {
  const text = await addTo(path)
  const back = await open('fly/plain2.py')
  check(back.calls.filter((c) => c.name === 'beep_twice').length === 1 && !/ocb_python/.test(back.types.join()), `${path}: put in a program that imports ready by name from safety.py, it comes back as its block (${JSON.stringify(text)}, ${back.types.join(', ')})`)
}
await open('fly/byname.py')
const byName = await page.evaluate(() => {
  const toolbox = window.openCodeBot.workspace.workspace.getToolbox()
  toolbox.clearSelection()
  toolbox.setSelectedItem(toolbox.getToolboxItemById('functions'))
  return toolbox.getFlyout().getWorkspace().getTopBlocks(false).map((b) => b.saveExtraState?.()).filter((x) => x?.module === 'safety').map((x) => x.name)
})
check(byName.includes('ready'), `and the category still offers the function it imports by name (${byName})`)

console.log('In the simulator')
await open('fly/square.py')
await page.evaluate(() => {
  const app = window.openCodeBot
  window.__out = ''
  app.device.addEventListener('data', (e) => (window.__out += new TextDecoder().decode(e.detail)))
})
await page.waitForFunction(() => window.openCodeBot.device.simulating && window.openCodeBot.device.state === 'ready', null, { timeout: 30000 })
await page.evaluate(() => window.openCodeBot._run())
const heard = await page.waitForFunction(() => /beep 2/.test(window.__out) && /value 42/.test(window.__out), null, { timeout: 30000 }).then(() => true, () => false)
const ran = await page.evaluate(() => ({ out: window.__out.slice(-200), state: window.openCodeBot.device.state, toasts: [...document.querySelectorAll('.toast')].map((t) => t.innerText), file: window.openCodeBot.openFile?.path, dialog: document.querySelector('dialog[open]')?.innerText }))
check(heard, `the blocks' program runs, calling safety.py's functions (${JSON.stringify(ran)})`)

await browser.close()
server?.kill()
if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('\nAll good.')
