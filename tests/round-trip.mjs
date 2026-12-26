/**
 * Python back to blocks. The backbone: every block in every board's palette,
 * with every choice in its dropdowns, made into Python and turned back, is
 * the same block making the same Python. Then the cases around it: Python
 * with no block stays as Python blocks, comments go on blocks, a student's
 * own way of writing a block's line still finds the block.
 * Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'
import { BRAND } from '../src/brand.js'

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
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))

await page.goto(`${BASE}?device=loopback`, { waitUntil: 'networkidle' })
await page.evaluate(() => {
  localStorage.clear()
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.device.v1', 'codebot')
})
await page.reload({ waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.evaluate(() => window.openCodeBot.loadConverter()) // Python to blocks, below (convert/load.js)

/**
 * Inputs a block needs filled to say what it is: `len(x)` of something
 * unknown reads as a text's length, so "length of list" gets a list.
 */
// A value worked out as the program runs (here `n`), as these blocks are for:
// with a fixed number, their Python is the dropdown block's, which it comes back as.
const byValue = { NUM: { block: { type: 'ocb_python_value', fields: { CODE: 'n' } } } }
const FILL = {
  lists_length: { VALUE: { block: { type: 'lists_create_with', extraState: { itemCount: 0 } } } },
  codebot_led_set: byValue,
  codebot_ls_led_set: byValue,
  // A list's item at an index counted from 0: with a fixed number, the get or set item block's.
  ocb_item_at: { INDEX: byValue.NUM },
  ocb_set_item_at: { INDEX: byValue.NUM },
}

// Helpers in the page: a block program's Python, and the same program back from it.
await page.evaluate(() => {
  const app = window.openCodeBot
  /** A workspace state with the ids and places taken out, variables by name. */
  window.rtShape = (state) => {
    const names = Object.fromEntries((state.variables || []).map((v) => [v.id, v.name]))
    const shape = (b) => {
      if (!b) return null
      const out = { type: b.type }
      // A function's parameters carry ids new at every load (argId), and
      // fields named by them: the names are what say what the block is.
      const argIds = new Set((b.extraState?.params || []).map((p) => p.argId).filter(Boolean))
      if (b.extraState) {
        out.extraState = argIds.size
          ? { ...b.extraState, params: b.extraState.params.map(({ argId, ...p }) => p) }
          : b.extraState
      }
      if (b.fields) {
        out.fields = Object.fromEntries(
          Object.entries(b.fields)
            .filter(([k]) => !argIds.has(k))
            .map(([k, v]) => [k, v && typeof v === 'object' ? names[v.id] ?? v.name : v]),
        )
      }
      if (b.inputs) {
        out.inputs = Object.fromEntries(Object.entries(b.inputs).map(([k, v]) => [k, shape(v.block || v.shadow)]))
      }
      if (b.icons?.comment) out.comment = b.icons.comment.text
      if (b.next) out.next = shape(b.next.block)
      return out
    }
    return JSON.stringify((state.blocks?.blocks || []).map(shape))
  }
  /** The blocks on the canvas, whatever way a program of them is saved. */
  window.rtCanvas = () => window.openCodeBotInternals.Blockly.serialization.workspaces.save(app.workspace.workspace)
  /** The Python these blocks write by themselves, as blocks from the palette do: nothing kept of what was typed. */
  window.rtOwn = () => {
    const { typedProgram, ...state } = window.rtCanvas()
    app.workspace.replaceBlocks(JSON.parse(JSON.stringify(state), (key, value) => {
      if (key !== 'data' || typeof value !== 'string') return value
      const { typed, ...data } = JSON.parse(value)
      return Object.keys(data).length ? JSON.stringify(data) : undefined
    }))
    return app._blocksPython()
  }
  /** Load a state, then send its Python back: { before, after, python, back, line }. */
  window.rtTrip = (state) => {
    app.workspace.loadProject({ blocks: state })
    const python = app._blocksPython()
    const before = window.rtShape(window.rtCanvas())
    const r = app.blocksFromPython(python)
    if (!r.ok) return { python, line: r.line }
    app.workspace.replaceBlocks(r.state)
    return { python, before, after: window.rtShape(window.rtCanvas()), back: app._blocksPython() }
  }
  /** Python straight to blocks: the shape, the Python again, or the line it stopped at. */
  window.rtFrom = (python) => {
    const r = app.blocksFromPython(python)
    if (!r.ok) return { line: r.line }
    app.workspace.replaceBlocks(r.state)
    const shape = JSON.parse(window.rtShape(window.rtCanvas()))
    const back = app._blocksPython()
    return { shape, back, own: window.rtOwn() }
  }
})

/** Another board, from an empty canvas, so nothing asks to keep blocks. */
async function board(id) {
  await page.evaluate((b) => {
    window.openCodeBot.workspace.workspace.clear()
    window.openCodeBot._pickTarget(b)
  }, id)
  await page.waitForFunction((b) => window.openCodeBot.workspace.targetId === b, id)
}

/** The MicroPython / CircuitPython board speaking `flavor`, set as a student does, in the device menu. */
async function flavor(name) {
  await page.evaluate((f) => {
    const i = { micropython: 0, circuitpython: 1 }[f]
    document.querySelectorAll('#device-menu .dm-flavor button')[i].click()
  }, name)
  await page.waitForFunction((f) => window.openCodeBot._blocksPython().includes('# Device:') && document.querySelector(`#device-menu .dm-flavor button[aria-pressed="true"]`)?.textContent === f, { micropython: 'MicroPython', circuitpython: 'CircuitPython' }[name])
}

// ------------------------------------------------- every block, every choice
for (const [id, speaks] of [['codebot'], ['codex'], ['codeair'], ['generic', 'micropython'], ['generic', 'circuitpython']]) {
  await board(id)
  if (speaks) await flavor(speaks)
  // Every library on (each loads its part), every "more" drawer open: their blocks make the round trip too.
  await page.evaluate((b) => {
    const choice = window.openCodeBot.paletteChoice
    for (const lib of choice.status(b)) choice.add(b, lib.id)
  }, id)
  await page.waitForFunction((b) => window.openCodeBot.paletteChoice.status(b).every((lib) => window.openCodeBot.workspace.workspace.getToolbox().getToolboxItemById(lib.id)), id)
  await page.evaluate((b) => {
    const choice = window.openCodeBot.paletteChoice
    for (const cat of window.openCodeBotInternals.toolboxFor(b, { libraries: true, open: [], only: null }).contents) {
      if (cat.drawer && !choice.paletteFor(b).open.includes(cat.toolboxitemid)) choice.toggleMore(b, cat.toolboxitemid)
    }
  }, id)
  // A default category's drawer fills once its part has loaded.
  await page.waitForFunction(() => window.openCodeBot.workspace.workspace.options.languageTree.contents.every((c) => !c.drawer || c.more.length))
  const result = await page.evaluate((FILL) => {
    const ws = window.openCodeBot.workspace.workspace
    const seen = new Set()
    const items = []
    for (const cat of ws.options.languageTree.contents) {
      for (const item of cat.contents || []) {
        if (item.kind !== 'block') continue
        if (['ocb_on_start', 'ocb_forever', 'ocb_python'].includes(item.type)) continue
        const key = item.type + JSON.stringify(item.extraState || {})
        if (seen.has(key)) continue
        seen.add(key)
        items.push(item)
      }
    }
    // The Variables category fills itself in; its blocks, as the palette makes them.
    items.push(
      { kind: 'block', type: 'variables_set' },
      { kind: 'block', type: 'variables_get' },
      { kind: 'block', type: 'math_change', inputs: { DELTA: { shadow: { type: 'math_number', fields: { NUM: 1 } } } } },
    )
    const failures = []
    let trips = 0
    for (const item of items) {
      // Its dropdowns and their choices.
      // (As the palette makes it: a tuple's values are slots only once it has its extra state.)
      const probe = window.openCodeBotInternals.Blockly.serialization.blocks.append({ type: item.type, ...(item.extraState ? { extraState: item.extraState } : {}) }, ws)
      const output = !!probe.outputConnection
      // A hat (a state machine's state or task) is read back by the program that names it, not
      // on its own: its cases are below.
      if (!output && !probe.previousConnection) {
        probe.dispose()
        continue
      }
      const drops = []
      // An empty slot has no Python of its own (an empty "if" makes `if False:`),
      // so each slot with no default holds a piece of Python.
      const filled = {}
      for (const input of probe.inputList) {
        if (input.type === 1 && !item.inputs?.[input.name]) {
          filled[input.name] = { block: { type: 'ocb_python_value', fields: { CODE: 'ready' } } }
        }
      }
      for (const input of probe.inputList) {
        for (const f of input.fieldRow) {
          if (f.name && typeof f.getOptions === 'function' && typeof f.getVariable !== 'function') {
            drops.push({ name: f.name, options: f.getOptions(false).map(([, v]) => v) })
          }
        }
      }
      probe.dispose()
      let combos = [{}]
      for (const d of drops) combos = combos.flatMap((c) => d.options.map((v) => ({ ...c, [d.name]: v })))
      for (const fields of combos) {
        // A random place to take, remove, set or insert at: Blockly writes helper
        // code for these, which comes back as Python blocks.
        if (fields.WHERE === 'RANDOM' && fields.MODE !== 'GET') continue
        const block = { type: item.type, ...(item.extraState ? { extraState: item.extraState } : {}) }
        block.inputs = { ...JSON.parse(JSON.stringify(item.inputs || {})), ...filled, ...(FILL[item.type] || {}) }
        if (Object.keys(fields).length) block.fields = fields
        // The first, the last or a random item has no index.
        if (['FIRST', 'LAST', 'RANDOM'].includes(fields.WHERE)) delete block.inputs.AT
        // "remove" is a statement, not a value.
        const statement = item.type === 'lists_getIndex' && fields.MODE === 'REMOVE'
        if (statement) block.extraState = { isStatement: true }
        const stmt = output && !statement ? { type: 'ocb_print', inputs: { TEXT: { block } } } : block
        const state = { blocks: { languageVersion: 0, blocks: [{ type: 'ocb_on_start', x: 40, y: 40, inputs: { DO: { block: stmt } } }] } }
        const r = window.rtTrip(state)
        trips++
        const label = `${item.type} ${JSON.stringify(fields)}`
        if (r.line) failures.push(`${label}: did not parse at line ${r.line}`)
        // A flight plan from the palette comes back keeping the recorder name it wrote.
        else if (r.before !== r.after.replace(',"extraState":{"recorder":"rec"}', '')) failures.push(`${label}: came back as ${r.after.slice(0, 300)}`)
        else if (r.python !== r.back) failures.push(`${label}: its Python changed`)
      }
    }
    return { failures, trips, blocks: items.length }
  }, FILL)
  check(result.failures.length === 0, `${speaks || id}: ${result.blocks} blocks, ${result.trips} block and choice pairs, each back from its Python as itself`)
  for (const f of result.failures.slice(0, 12)) console.log(`        ${f}`)
}

// ----------------------------------------------------------- the cases around it
await board('codebot')
const kept = { programs: 0, changed: [] }
/** Python to blocks: their shape, the program again (`back`, always as typed), and the blocks' own writing (`own`). */
const from = async (python) => {
  const r = await page.evaluate((p) => window.rtFrom(p), python)
  kept.programs++
  if (!r.line && r.back.trimEnd() !== python.trimEnd()) kept.changed.push(`${JSON.stringify(python)} -> ${JSON.stringify(r.back)}`)
  return r
}
const types = (shape) => JSON.stringify(shape).match(/"type":"\w+"/g).map((s) => s.slice(8, -1))
/** The line of a program's Python that starts so. */
const lineOf = (r, start) => r.back.split('\n').find((l) => l.trimStart().startsWith(start))
/** The same of the line the blocks write by themselves. */
const ownLine = (r, start) => r.own.split('\n').find((l) => l.trimStart().startsWith(start))

{
  // A student writes a block's line their own way.
  const r = await from('from botcore import *\nmotors.enable(True)\nmotors.run(LEFT, -40)\nmotors.run(RIGHT, -40)\n')
  const drive = r.shape[0].inputs.DO
  check(drive.type === 'codebot_drive' && drive.fields.DIR === 'backward' && drive.inputs.POWER.fields.NUM === 40, '-40 on both wheels is "drive backward 40"')
}
{
  // The curriculum's lines (Python with Robots, CodeX's missions) are blocks.
  const bot = await from('from botcore import *\nn_led = 0\nleds.user_num(n_led, True)\nleds.ls_num(n_led, False)\nleds.ls(0b01110)\nmotors.enable(False)\n')
  const types = JSON.stringify(bot.shape)
  check(['codebot_led_set', 'codebot_ls_led_set', 'codebot_ls_leds_pattern', 'codebot_motors_enable'].every((t) => types.includes(`"${t}"`)) && !types.includes('ocb_python'), 'LEDs by a variable, a line sensor pattern and motor power are blocks')
  check(bot.back.includes('leds.ls(0b01110)'), 'and the pattern stays binary')
  // The top LEDs' byte is written in binary, a digit for each LED; typed in hex or as a
  // number it is the same block, and comes back in binary.
  for (const [typed, back, type] of [
    ['0b11111111', '0b11111111', 'codebot_leds_all'],
    ['0xFF', '0b11111111', 'codebot_leds_all'],
    ['255', '0b11111111', 'codebot_leds_all'],
    ['0b00000000', '0b00000000', 'codebot_leds_all'],
    ['0x00', '0b00000000', 'codebot_leds_all'],
    ['0b10100101', '0b10100101', 'codebot_leds_pattern'],
  ]) {
    const r = await from(`from botcore import *\nleds.user(${typed})\n`)
    const block = r.shape[0].inputs.DO
    check(block?.type === type && r.own.includes(`leds.user(${back})`), `leds.user(${typed}) is ${type} and comes back as leds.user(${back}) (${block?.type}: ${r.own.match(/leds\.user\(.*\)/)?.[0]})`)
  }
  await board('codex')
  const cx = await from('from codex import *\ndisplay.show(pics.HEART)\naudio.mp3("sounds/africa")\n')
  const cxt = JSON.stringify(cx.shape)
  check(cxt.includes('"codex_pic"') && cxt.includes('"codex_mp3"') && !cxt.includes('ocb_python'), 'a CodeX picture and a sound file are blocks')
  await board('codebot')
}
{
  // `from time import sleep`: then `sleep(1)` is the wait block, as `time.sleep(1)` is,
  // and the line goes once the blocks import time themselves.
  const r = await from('from botcore import *\nfrom time import sleep\nleds.user(0xFF)\nsleep(1)\n')
  const wait = r.shape[0].inputs.DO.next
  check(wait?.type === 'ocb_wait', `after from time import sleep, sleep(1) is the wait block (${wait?.type})`)
  check(!r.own.includes('from time import sleep') && /^import time$/m.test(r.own) && r.own.includes('time.sleep(1)'), 'and the blocks write it as import time and time.sleep(1)')
  const as = await from('from time import sleep as pause\npause(2)\n')
  check(as.shape[0].inputs.DO.type === 'ocb_wait', 'an import under another name works too')
  const kept = await from('from time import sleep\nsleep(1)\nwhile ready():\n    sleep(2)\nelse:\n    pass\n')
  check(kept.back.includes('from time import sleep') && kept.back.includes('    sleep(2)'), 'the import stays while Python left as Python uses the name')
  const own = await from('from time import sleep\nsleep = 3\nsleep(1)\n')
  check(!JSON.stringify(own.shape).includes('ocb_wait'), 'a name the program sets itself is not the import')
  const plain = await from('sleep(1)\n')
  check(!JSON.stringify(plain.shape).includes('ocb_wait'), 'without the import, sleep(1) is not the wait block')
  // Anything else binding the name, or the module's name, keeps the program's own Python
  // (a variable named time would hide the import time the blocks write).
  const shadows = {
    'a variable named time': 'from time import sleep\nsleep(1)\ntime = 3\nprint(time)\n',
    'a loop variable named time': 'from time import sleep\nfor time in range(2):\n    sleep(1)\n',
    'a def named time': 'from time import sleep\ndef time():\n    return 1\nsleep(1)\n',
    'a nested def named sleep': 'from time import sleep\ndef f():\n    def sleep(x):\n        print(x)\n    sleep(1)\nf()\n',
    'a tuple assignment': 'from time import sleep\na, sleep = 1, print\nsleep(1)\n',
    'a class named sleep': 'from time import sleep\nclass sleep:\n    pass\nsleep(1)\n',
    'another import of the name': 'from time import sleep\nimport os as sleep\nsleep(1)\n',
    'except ... as sleep': 'from time import sleep\ntry:\n    pass\nexcept Exception as sleep:\n    pass\nsleep(1)\n',
    'sleep passed as a value': 'from time import sleep\nf = sleep\nsleep(1)\n',
    'time.sleep replaced': 'from time import sleep\nsleep(1)\ntime.sleep = print\nsleep(2)\n',
  }
  for (const [what, src] of Object.entries(shadows)) {
    const s = await from(src)
    check(!/\btime\.sleep\(/.test(s.back) && !JSON.stringify(s.shape).includes('ocb_wait'), `${what}: sleep stays as written`)
  }
}
{
  // A block may leave out what its library defaults (define.js omit), meaning the same.
  await board('codex')
  const r = await from('from codex import *\npixels.set(0, RED)\npixels.set(1, GREEN, 70)\npixels.set(2, BLUE, brightness=30)\npixels.fill(WHITE)\ndisplay.print("Hi")\n')
  const set0 = r.shape[0].inputs.DO
  check(set0.type === 'codex_pixel_set' && set0.fields.BRIGHT === 10, `pixels.set(0, RED) is the NeoPixel block at the library's brightness, 10 (${set0.type} ${set0.fields?.BRIGHT})`)
  check(set0.next.fields.BRIGHT === 70 && set0.next.next.fields.BRIGHT === 30, 'brightness given by position or by name is the field')
  check(set0.next.next.next.type === 'codex_pixels_fill' && set0.next.next.next.fields.BRIGHT === 10, 'pixels.fill(WHITE) too')
  const print = set0.next.next.next.next
  check(print.type === 'codex_print', `display.print("Hi") is the print block, in its default white (${print.type})`)
  // The library's default brightness stays left out, as the student wrote it; another is written.
  check(/^pixels\.set\(0, RED\)$/m.test(r.back) && /^pixels\.fill\(WHITE\)$/m.test(r.back), `a brightness left out stays left out (${JSON.stringify(r.back.split('\n').filter((l) => l.startsWith('pixels')))})`)
  check(r.own.includes('pixels.set(1, GREEN, brightness=70)'), 'and any other is written in full')
  check(/^display\.print\('Hi'\)$/m.test(r.own), `display.print("Hi") comes back as written: white is the library's own colour (${ownLine(r, 'display.print')})`)
  const red = await from('from codex import *\ndisplay.print("Hi", RED)\n')
  check(/^display\.print\('Hi', RED\)$/m.test(red.own), 'another colour is written')
  const odd = await from('from codex import *\npixels.set(0, RED, glow=3)\n')
  check(!JSON.stringify(odd.shape).includes('codex_pixel_set'), 'an argument the block does not know stays Python')
  const wrong = await from('from codex import *\npixels.fill(brightness=20, RED)\npixels.set(0, RED, brightness=5, brightness=50)\n')
  check(!/codex_pixel(s_fill|_set)/.test(JSON.stringify(wrong.shape)), 'a call Python would refuse (a positional after a keyword, a keyword twice) stays as typed')
  await board('codebot')
}
{
  // CodeX's and CodeAIR's modules bring the colours, as CodeSpace's programs assume:
  // the blocks write no `from colors import *`, and a file that has it opens clean.
  await board('codex')
  const r = await from('from codex import *\nfrom colors import *\npixels.fill(RED)\n')
  check(!r.own.includes('from colors import'), `CodeX's blocks write no from colors import * (${JSON.stringify(r.own.split('\n').slice(3, 6))})`)
  check(!JSON.stringify(r.shape).includes('ocb_python'), 'and a file with it opens as blocks, not a grey line')
  await board('codebot')
}
{
  // A line break in a string comes back as one: Blockly's own quoting wrote a
  // backslash and a line break, which Python reads as no break at all.
  const r = await from('print("one\\ntwo")\n')
  check(r.own.includes("print('one\\ntwo')"), `a "\\n" in a string stays "\\n" (${JSON.stringify(r.own.split('\n').slice(-3).join('\n'))})`)
}
{
  // An octal escape is the character it names; a \N{name} escape is not read, so the
  // line keeps its own text rather than a wrong value.
  const octal = await from('print("\\101\\0")\n')
  check(octal.own.includes("print('A\\x00')") || octal.own.includes("print('A\\0')"), `"\\101" is "A" and "\\0" a NUL (${JSON.stringify(octal.own.split('\n').slice(-2).join('\n'))})`)
  const named = await from('print("\\N{BULLET} one")\n')
  check(named.back.includes('print("\\N{BULLET} one")'), `"\\N{BULLET}" stays as written (${JSON.stringify(named.back.split('\n').slice(-2).join('\n'))})`)
}
{
  // A break with code after it (a CodeTrek chunk cut from inside a loop): no block can follow
  // the break block, so that break stays Python; a break that ends its loop is the block.
  let r = null
  try {
    r = await from('x = 1\nbreak\n\npixels.off()\n')
  } catch (err) {
    check(false, `a break with code after it converts (${err.message})`)
  }
  if (r) {
    check(r.back.includes('break') && r.back.includes('pixels.off()'), `a break with code after it converts, and comes back (${JSON.stringify(r.back.split('\n').slice(-4).join('\n'))})`)
    check(!JSON.stringify(r.shape).includes('controls_flow_statements'), 'that break is a Python block')
  }
  const ends = await from('while True:\n    if x:\n        break\n')
  check(JSON.stringify(ends.shape).includes('controls_flow_statements'), 'a break that ends its loop is the break block')
}
{
  // Python with no block: a whole statement, and a piece of one.
  const r = await from('while ready():\n    leds.user(0xFF)\nelse:\n    pass\nprint(f"{1 + 1} wheels")\n')
  const first = r.shape[0].inputs.DO
  check(first.type === 'ocb_python' && first.fields.CODE === 'while ready():\n    leds.user(0xFF)\nelse:\n    pass', 'a statement with no block is a Python block holding its exact text, all its lines')
  const print = first.next
  check(print.type === 'ocb_print' && print.inputs.TEXT.type === 'ocb_python_value' && print.inputs.TEXT.fields.CODE === 'f"{1 + 1} wheels"', 'a piece with no block is a Python value in its block\'s slot')
  check(r.back.includes('while ready():\n    leds.user(0xFF)\nelse:\n    pass\nprint(f"{1 + 1} wheels")'), 'and both make the same Python again')
}
{
  // A piece of Python inside arithmetic keeps its brackets.
  const r = await from('print(2 * (len(x) + 1))\n')
  check(r.back.includes('print(2 * (len(x) + 1))'), 'a Python piece keeps the brackets its place needs')
}
{
  // Comments go on blocks, and a note's own name is not a comment.
  const r = await from('from botcore import *\n# lights on\nleds.user(0b11111111)  # all of them\nspkr.pitch(440)\n# the end\n')
  const leds = r.shape[0].inputs.DO
  check(leds.comment === 'lights on\nall of them', 'comments above and at the end of a line go on that line\'s block')
  check(!leds.next.comment, 'a comment after the last line is on no block')
  check(r.back.includes('# lights on\nleds.user(0b11111111)  # all of them\n'), `and come back where they were, above and at the end of the line${r.back.includes('# all of them') ? '' : ': ' + r.back}`)
  const notes = await page.evaluate(() => window.openCodeBot.workspace.workspace.getTopComments().map((c) => c.getText()))
  check(JSON.stringify(notes) === '["the end"]', `it is a note on the workspace (${JSON.stringify(notes)})`)
  check(r.own.endsWith('spkr.pitch(440)\n\n# the end\n'), 'written after the program')
}
{
  // An end-of-line comment on a block with a body, and on a function.
  const src = 'def go():  # off we go\n    pass\n\nwhile True:  # for ever\n    print(1)  # one\n\n# first note\n# still the first\n\n# second note\n'
  const r = await from(src)
  check(r.back.includes('def go():  # off we go\n') && r.back.includes('while True:  # for ever\n    print(1)  # one\n'), `the end of a def, a loop and a line inside it (${r.back.split('\n').slice(-12).join(' | ')})`)
  const notes = await page.evaluate(() => window.openCodeBot.workspace.workspace.getTopComments().map((c) => c.getText()).sort())
  check(JSON.stringify(notes) === '["first note\\nstill the first","second note"]', `comment lines one after another are one note (${JSON.stringify(notes)})`)
  check(r.back.endsWith('# first note\n# still the first\n\n# second note\n'), 'notes come back in order')
  const only = await from('# just an idea\n')
  check(!only.shape.length && only.back.endsWith('# just an idea\n') && !only.back.includes('Add some blocks'), 'a program of only a comment is a note')
}
{
  // Comments added in block mode are Python comments: on a block, above its
  // line; on the workspace, after the program. A changed end-of-line comment
  // goes above.
  const r = await page.evaluate(async () => {
    const app = window.openCodeBot
    const { Blockly } = window.openCodeBotInternals
    const ws = app.workspace.workspace
    ws.clear()
    app.workspace.replaceBlocks(app.blocksFromPython('print(1)  # one\nprint(2)\n').state)
    const [one, two] = ws.getAllBlocks(true).filter((b) => b.type === 'ocb_print')
    const menu = Blockly.ContextMenuRegistry.registry.getItem('blockComment')
    const offered = menu.preconditionFn({ block: two, focusedNode: two }) === 'enabled'
    two.setCommentText('two, from blocks')
    const note = new Blockly.comments.RenderedWorkspaceComment(ws)
    note.setText('a note from blocks')
    note.moveTo(new Blockly.utils.Coordinate(40, 2000))
    await app.workspace.finish()
    const first = app._blocksPython()
    one.setCommentText('one, changed')
    await app.workspace.finish()
    return { offered, first, second: app._blocksPython() }
  })
  check(r.offered, 'a block offers "Add Comment"')
  check(r.first.includes('print(1)  # one\n# two, from blocks\nprint(2)\n\n# a note from blocks\n'), `a block's comment goes above it; a note goes after the program${r.first.includes('# two') ? '' : ': ' + r.first}`)
  check(r.second.includes('# one, changed\nprint(1)\n'), 'an end-of-line comment changed in blocks goes above its line')
}
{
  // Stacks keep their places when the Python changes; new ones line up below.
  const r = await page.evaluate(() => {
    const app = window.openCodeBot
    const { Blockly } = window.openCodeBotInternals
    const ws = app.workspace.workspace
    ws.clear()
    app.workspace.replaceBlocks(app.blocksFromPython('def hop():\n    pass\n\nprint(1)\n').state)
    const at = (type) => ws.getTopBlocks(false).find((b) => b.type === type)
    at('procedures_defnoreturn').moveTo(new Blockly.utils.Coordinate(500, 30))
    at('ocb_on_start').moveTo(new Blockly.utils.Coordinate(520, 400))
    app.workspace.replaceBlocks(app.blocksFromPython('def hop():\n    print(0)\n\nprint(2)\nwhile True:\n    pass\n').state)
    const xy = (type) => { const p = at(type).getRelativeToSurfaceXY(); return [p.x, p.y] }
    const keep = { def: xy('procedures_defnoreturn'), start: xy('ocb_on_start'), forever: xy('ocb_forever'), startBottom: at('ocb_on_start').getBoundingRectangle().bottom }
    // The old places would put "forever" above "on start": tidied instead.
    at('ocb_on_start').moveTo(new Blockly.utils.Coordinate(520, 900))
    at('ocb_forever').moveTo(new Blockly.utils.Coordinate(520, 600))
    app.workspace.replaceBlocks(app.blocksFromPython('def hop():\n    print(0)\n\nprint(3)\nwhile True:\n    pass\n').state)
    const order = ws.getTopBlocks(true).map((b) => b.type)
    return { keep, order, python: app._blocksPython() }
  })
  check(r.keep.def.join() === '500,30' && r.keep.start.join() === '520,400', `a function and "on start" keep their places (${JSON.stringify(r.keep)})`)
  check(r.keep.forever[0] === 500 && r.keep.forever[1] > r.keep.startBottom, `a new "forever" lines up below them (${r.keep.forever})`)
  check(r.order.join() === 'procedures_defnoreturn,ocb_on_start,ocb_forever' && /print\(3\)\n+while True:/.test(r.python), `places that would change the program's order are tidied instead (${r.order}; ${r.python.slice(-60)})`)
}
{
  await board('codex')
  const r = await from('from codex import *\naudio.pitch(523, 0.3)  # C5\n')
  const note = r.shape[0].inputs.DO
  check(note.type === 'codex_note' && !note.comment, 'a note\'s own "# C5" is part of its block, not a comment')
  await board('codebot')
}
{
  // Variables and counting.
  const r = await from('x = 0\nx += 2\nx -= 1\nprint(x)\nfor i in range(5):\n    print(i)\nfor n in range(10, 0, -2):\n    pass\nfor count in range(3):\n    x += 1\n')
  const names = JSON.stringify(types(r.shape))
  check(
    names === JSON.stringify(['ocb_on_start', 'variables_set', 'math_number', 'math_change', 'math_number', 'math_change', 'math_number', 'ocb_print', 'variables_get',
      'controls_for', 'math_number', 'math_number', 'math_number', 'ocb_print', 'variables_get', 'controls_for', 'math_number', 'math_number', 'math_number',
      'controls_repeat_ext', 'math_number', 'math_change', 'math_number']),
    `set, change (+= and -=), get, count with, repeat (${names})`,
  )
  const counts = JSON.stringify(r.shape).match(/"FROM":\{[^}]*\}\},"TO":\{[^}]*\}\},"BY":\{[^}]*\}/g)
  check(
    counts?.length === 2 && /"NUM":0.*"NUM":4.*"NUM":1/.test(counts[0]) && /"NUM":10.*"NUM":1.*"NUM":2/.test(counts[1]),
    'range(5) counts 0 to 4 by 1; range(10, 0, -2) counts 10 down to 1 by 2',
  )
  check(r.back.includes('for i in range(5):') && r.back.includes('for n in range(10, 0, -2):'), 'and both make the same range again')
  check(r.back.includes('x += 2\nx -= 1\n') && !r.back.includes('isinstance'), '"change by" writes x += 2 and x -= 1, as typed')
  const each = await from('for word in words:\n    print(word)\n')
  check(each.shape[0].inputs.DO.type === 'controls_forEach' && each.shape[0].inputs.DO.fields.VAR === 'word', 'for word in words is "for each word in list"')
  const notVar = await from('print(RED)\n')
  check(notVar.shape[0].inputs.DO.inputs.TEXT.type !== 'variables_get', 'a name the program never sets is not a variable')
}
{
  // Lists and joining text, written the way a student would.
  const src = "items = [3, 1, 2]\nitems.append(4)\nitems[0] = 5\nprint(items[-1])\nprint(items.pop())\nprint(len(items))\nprint('n=' + str(len(items)) + '!')\n"
  const r = await from(src)
  const t = types(r.shape)
  check(t.includes('lists_create_with') && t.includes('lists_setIndex') && t.includes('lists_getIndex') && t.includes('lists_length') && t.includes('text_join'),
    `list, append, set, get, pop, length and join are blocks (${t.join(' ')})`)
  check(!t.includes('ocb_python') && !t.includes('ocb_python_value'), 'with nothing left as Python')
  check(r.back.endsWith(src.replace(/^items = /, 'items = ')) || r.back.includes(src), `and make the same Python again${r.back.includes(src) ? '' : ': ' + r.back.split('\n').slice(-8).join(' | ')}`)
  const idx = await from('items = [1]\nprint(items[i])\n')
  check(JSON.stringify(idx.shape).includes('"ocb_python_value"'), 'an index Python counts from 0 by a name (items[i]) stays Python, as the blocks count from 1')
}
{
  // Functions, as the palette makes them: each kind of function block, made
  // into Python and back, is itself again (Blockly puts them above the rest).
  const num = (n) => ({ block: { type: 'math_number', fields: { NUM: n } } })
  const get = (name) => ({ block: { type: 'variables_get', fields: { VAR: { id: `py-var-${name}` } } } })
  const ifReturn = (value, cond, out) => ({
    type: 'procedures_ifreturn',
    extraState: `<mutation value="${value}"></mutation>`,
    inputs: { CONDITION: { block: { type: 'logic_boolean', fields: { BOOL: cond } } }, ...(out ? { VALUE: out } : {}) },
  })
  const state = {
    variables: ['a', 'b', 'x'].map((name) => ({ name, id: `py-var-${name}` })),
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: 'procedures_defnoreturn', x: 40, y: 40, fields: { NAME: 'do something' },
          extraState: { params: [{ name: 'a', id: 'py-var-a' }, { name: 'b', id: 'py-var-b' }] },
          icons: { comment: { text: 'Describe this function...', pinned: false } },
          inputs: { STACK: { block: { type: 'math_change', fields: { VAR: { id: 'py-var-x' } }, inputs: { DELTA: get('a') }, next: { block: ifReturn(0, 'TRUE') } } } },
        },
        {
          type: 'procedures_defreturn', x: 40, y: 300, fields: { NAME: 'twice' },
          extraState: { params: [{ name: 'a', id: 'py-var-a' }] },
          inputs: {
            STACK: { block: ifReturn(1, 'FALSE', num(0)) },
            RETURN: { block: { type: 'math_arithmetic', fields: { OP: 'MULTIPLY' }, inputs: { A: get('a'), B: num(2) } } },
          },
        },
        { type: 'procedures_defnoreturn', x: 40, y: 500, fields: { NAME: 'nothing yet' } },
        { type: 'procedures_defreturn', x: 40, y: 600, fields: { NAME: 'answer' }, inputs: { RETURN: num(42) } },
        {
          type: 'ocb_on_start', x: 40, y: 700,
          inputs: { DO: { block: {
            type: 'procedures_callnoreturn', extraState: { name: 'do something', params: ['a', 'b'] }, inputs: { ARG0: num(2), ARG1: get('x') },
            next: { block: { type: 'procedures_callnoreturn', extraState: { name: 'nothing yet', params: [] },
              next: { block: { type: 'ocb_print', inputs: { TEXT: { block: { type: 'procedures_callreturn', extraState: { name: 'twice', params: ['a'] }, inputs: { ARG0: { block: { type: 'procedures_callreturn', extraState: { name: 'answer', params: [] } } } } } } } } } } },
          } } },
        },
      ],
    },
  }
  const r = await page.evaluate((s) => window.rtTrip(s), state)
  check(!r.line && r.before === r.after, `functions with and without a value, parameters, "if return" and calls come back as themselves${r.before === r.after ? '' : ': ' + r.after?.slice(0, 300)}`)
  check(r.python === r.back, 'and make the same Python')
  check(/def do_something\(a, b\):\n {4}global x\n/.test(r.python), `a block named "do something" is def do_something, with the global line Blockly writes`)

  // Written by a student: no `global` line, a call before its def, a def
  // the blocks cannot hold, and a function that clashes with a variable.
  const typed = await from('def blink_twice(n):\n    count = n * 2\n    print(count)\n\nblink_twice(3)\nx = add(1, 2)\ndef add(a, b=0):\n    return a + b\n')
  const t = types(typed.shape)
  check(typed.shape[0].type === 'procedures_defnoreturn' && typed.shape[0].fields.NAME === 'blink twice', `a def is a function block named with spaces ("${typed.shape[0].fields?.NAME}")`)
  check(t.includes('procedures_callnoreturn') && !t.includes('procedures_callreturn'), 'its call is a call block; a call of a def with a default stays Python')
  check(typed.own.includes('def blink_twice(n):\n    global count, x\n    count = n * 2\n'), 'Blockly adds the global line a function block writes')
  check(typed.back.includes('def add(a, b=0):\n    return a + b'), 'a def with a default stays Python, as typed')
  const clash = await from('def shout():\n    pass\nx = 1\ndef x():\n    pass\n')
  check(JSON.stringify(clash.shape).match(/procedures_defnoreturn/g)?.length === 1, 'a function named like a variable stays Python')
  check(clash.back.includes('def x():\n    pass'), 'and keeps its name')
}
{
  // The program's frame: header left out, a last `while True:` is forever.
  const r = await from(`# Made with ${BRAND.name} 💚 Blocks in, Python out.\n` + '# Device: CodeBot CB3\n\nfrom botcore import *\nimport time\n\nleds.user(0xFF)\nwhile True:\n    time.sleep(1)\n')
  check(JSON.stringify(types(r.shape)) === JSON.stringify(['ocb_on_start', 'codebot_leds_all', 'ocb_forever', 'ocb_wait', 'math_number']), 'header left out; on start, then forever')
  // A file saved under a past name starts with that name's banner: still the blocks' own.
  for (const past of ['# Made with LabBlocks 💚 — blocks in, Python out.', '# Made with OpenCodeBot 💚 — blocks in, Python out.', '# Made with Anyname 💚 Blocks in, Python out.']) {
    const old = await from(`${past}\n# Device: CodeBot CB3\n\nfrom botcore import *\n\nleds.user(0xFF)\n`)
    check(JSON.stringify(types(old.shape)) === JSON.stringify(['ocb_on_start', 'codebot_leds_all']), `a past banner is left out too (${past.match(/with (\w+)/)[1]})`)
  }
  const own = await from('# Made with love 💚 for my class\n\nfrom botcore import *\n\nleds.user(0xFF)\n')
  check(own.back.includes('# Made with love 💚 for my class'), "a student's own comment that starts the same way stays")
  // An import at the top is never a grey block of its own: one the grey Python uses goes with it.
  const kept = await from('import math\nprint(math.e)\n')
  check(JSON.stringify(types(kept.shape)) === JSON.stringify(['ocb_on_start', 'ocb_print', 'ocb_python_value']), `an import at the top is no block of its own (${JSON.stringify(types(kept.shape))})`)
  check(/^import math$/m.test(kept.back), 'and the Python that uses it still imports it')
  // An import the program states before the code that uses it (a mission's "import radio
  // and time first") stays the student's: written again, and still no block of its own.
  const unused = await from('import math\nprint(1)\n')
  check(/^import math$/m.test(unused.back) && !JSON.stringify(unused.shape).includes('ocb_python'), `an import nothing uses yet stays, with no block of its own (${JSON.stringify(types(unused.shape))})`)
  const theirs = await from('import utility\nprint(1)\n')
  check(/^import utility$/m.test(theirs.back) && !JSON.stringify(theirs.shape).includes('ocb_python'), "the student's own module is imported where it was, with no block of its own")
}
// ------------------------------------- the missions' own ways of writing a block's line
// (The Mission Packs' solutions, measured with tools/palette-coverage.) Each line here is a
// block, with nothing left as Python, and its blocks make the same Python again.
{
  const greyIn = (r) => JSON.stringify(r.shape).includes('ocb_python')
  const sameBack = (src, r) => src.split('\n').filter((l) => l && !/^(from|import) /.test(l)).every((l) => r.back.split('\n').includes(l))
  const cases = [
    ['codeair', 'a height, a distance and an angle from variables', 'from codeair import *\nfrom flight import *\naltitude = 0.5\nside = 1\nangle = 45\nfly.take_off(altitude)\nfly.forward(side)\nfly.turn_left(angle)\nfly.circle_right(side)\n', ['codeair_take_off', 'codeair_move', 'codeair_turn', 'codeair_circle']],
    ['codeair', 'a NeoPixel and a blue LED by a variable', 'from codeair import *\ni = 3\npixels.set(i, RED)\nleds.set(i, 50)\n', ['codeair_pixel_set', 'codeair_led']],
    ['codeair', 'the buttons by their names', 'from codeair import *\nif buttons.was_pressed(BTN_0):\n    print(1)\nif buttons.is_pressed(BTN_1):\n    print(2)\n', ['codeair_button_was', 'codeair_button']],
    ['codeair', 'a hold for no time (a flight loop\'s tick) and a hold for a while', 'from codeair import *\nfrom flight import *\nfly.steady()\nfly.steady(0.1)\n', ['codeair_hover']],
    ['codeair', 'the flight plan, with the recorder named', 'from codeair import *\nfrom flight import *\nwith recorder as rec:\n    fly.take_off(0.5)\n    fly.land()\n', ['codeair_safe_flight']],
    // The Flight and Blue LEDs libraries (their parts loaded above, every library on).
    ['codeair', 'velocity flight, by a variable and by a number', 'from codeair import *\nfrom flight import *\nvelocity = 0.3\nfly.enable_flying(True)\nfly.start_up(velocity)\nfly.start_right(0.5)\nfly.start_turn_left(90)\nfly.start_linear_motion(velocity, 0, 0)\nfly.start_linear_motion(0, velocity, 0, rate_yaw=30)\nfly.stop()\nfly.enable_flying(False)\n', ['codeair_flying', 'codeair_start_move', 'codeair_start_turn', 'codeair_start_linear', 'codeair_stop']],
    ['codeair', 'flight data from a sensor group or a tuple of its own, waiting or not, and on its own line', "from codeair import *\nfrom flight import *\nSENSORS = ('range.front', 'range.up')\nfwd, up, down = get_data(RANGERS)\nsensor_data = get_data(SENSORS, wait=False)\nget_data(STATE_EST_POS)\n", ['codeair_flight_data', 'codeair_sensor_group', 'ocb_unpack', 'ocb_value_statement']],
    ['codeair', "the recorder's log in the flight plan, and the report", "from codeair import *\nfrom flight import *\nwith recorder as rec:\n    rec.log('Took off')\n    fly.land()\nrecorder.print_report()\n", ['codeair_rec_log', 'codeair_print_report']],
    ['codeair', "the recorder's log in a function the flight plan calls, by the plan's name for it", "from codeair import *\nfrom flight import *\ndef land():\n    rec.log('Landed')\n    fly.land()\n\nwith recorder as log_book:\n    log_book.log('Up')\nwith recorder as rec:\n    land()\n", ['codeair_rec_log', 'procedures_defnoreturn']],
    ['codeair', 'the blue LEDs toggled and set from a mask', 'from codeair import *\nchoice = 3\nleds.toggle(0)\nleds.set_mask(choice, 50)\n', ['codeair_led_toggle', 'codeair_led_mask']],
    // The State machine library: a task and a state are hats, the machine's calls its blocks.
    ['codeair', 'a task run every so often and once, by the scheduler', 'from codeair import *\nfrom state_machine import StateMachine\ndef toggle_task():\n    leds.toggle(0)\n\nsm = StateMachine()\nsm.enable_debug(True)\nsm.add_task(toggle_task, 0.5)\nsm.schedule(toggle_task, 2)\nwhile True:\n    sm.run_tasks()\n', ['codeair_sm_task', 'codeair_sm_new', 'codeair_sm_debug', 'codeair_sm_add_task', 'codeair_sm_schedule', 'codeair_sm_run_tasks']],
    ['codeair', 'states, their events and a task handed the machine', "from codeair import *\nfrom flight import *\nfrom state_machine import StateMachine\ndef begin(sm, event_type, event_data, st_time):\n    \"\"\"Ready for takeoff.\"\"\"\n    if event_type == 'enter':\n        sm.next_state(land, 2)\n\ndef land(sm, event_type, event_data, st_time):\n    if event_type == 'tick' and st_time > 1:\n        print(event_data)\n        sm.next_state(begin)\n\ndef check_task(sm):\n    sm.event('tick', 3)\n\nmachine = StateMachine()\nmachine.enable_debug(True, recorder.log)\nmachine.add_task(check_task, 0.1, machine)\nmachine.add_state(begin)\nmachine.add_state(land)\nmachine.start()\n", ['codeair_sm_state', 'codeair_sm_next_state_after', 'codeair_sm_next_state', 'codeair_sm_event', 'codeair_sm_add_task_with', 'codeair_sm_add_state', 'codeair_sm_start', 'procedures_defnoreturn']],
    // CodeX's Sound maker, Time and extras libraries, and Random's step.
    ['codex', 'instruments and an MP3 track played in the background', "from codex import *\nfrom soundlib import *\ntrumpet = soundmaker.get_tone('trumpet')\ntrumpet.set_pitch(440)\ntrumpet.play()\ntrumpet.glide(880, 1.5)\ntrumpet.stop()\nmusic_track = soundmaker.get_mp3('sounds/funk', play=False)\nmusic_track.play(loop=True)\nmusic_track.stop()\nsoundmaker.get_mp3('sounds/roll')\n", ['codex_sound_tone', 'codex_sound_pitch', 'codex_sound_play', 'codex_sound_glide', 'codex_sound_stop', 'codex_sound_mp3', 'codex_sound_play_loop']],
    ['codex', 'the millisecond clock, two readings compared, and a wait', 'from codex import *\nimport time\nstart_time = time.ticks_ms()\ntime.sleep_ms(20)\nend_time = time.ticks_ms()\nprint(time.ticks_diff(end_time, start_time))\n', ['time_ticks_ms', 'time_sleep_ms', 'time_ticks_diff']],
    ['codex', 'a random number counting by a step, down', 'import random\nangle = random.randrange(-60, -120, -1)\n', ['random_range_step']],
    ['codex', "the screen's size and a colour on it, the screen filled, the pixels from a list and at a worked-out brightness", 'from codex import *\nlevel = 40\nx_center = display.width / 2\ny_center = display.height / 2\nprint(display.get_pixel(212, 58))\ndisplay.fill(WHITE)\npixels.set([GREEN, GREEN, GREEN, GREEN])\npixels.fill(WHITE, brightness=level)\n', ['codex_screen_size', 'codex_get_pixel', 'codex_display_fill', 'codex_pixels_set_all', 'codex_pixels_fill_bright']],
    ['codex', 'the whole accelerometer and the raw light reading', 'from codex import *\nval = accel.read()\nvalue = light.read()\n', ['codex_accel_all', 'codex_light_raw']],
    // CodeBot's extras library, and a side's name as an index.
    ['codebot', 'both proximity sensors and their lights, at a power and sensitivity, and their range by side', 'from botcore import *\npower = 3\np = prox.detect()\nleds.prox(p)\np = prox.detect(power, 80)\nsensed = prox.range(10, power)\nprint(sensed[LEFT] > sensed[RIGHT])\nleds.prox(3)\n', ['codebot_prox_detect', 'codebot_prox_leds_show', 'codebot_prox_range_both', 'codebot_side_pick']],
    ['codebot', 'all five line sensors against a threshold, raw and as they come, and their lights from them', 'from botcore import *\nthresh = 2000\nis_reflective = True\nvals = ls.check(thresh, is_reflective)\nleds.ls(vals)\nraw = ls.check(0)\nvals = ls.check()\n', ['codebot_ls_check', 'codebot_ls_leds_show']],
    ['codebot', 'the user lights from a count, and the whole accelerometer', 'from botcore import *\ncount = 5\nleds.user(count)\nx, y, z = accel.read()\n', ['codebot_leds_user_show', 'codebot_accel_all', 'ocb_unpack']],
    // The Camera, Data pipe and SD card libraries.
    ['codeair', 'a picture taken when a fresh one is ready, and sent to the data panel', 'from codeair import *\nif camera.frame_available:\n    frame = camera.take()\n    pipe.image(frame)\nif not camera.frame_available:\n    pipe.image(camera.take())\n', ['codeair_camera_ready', 'codeair_camera_take', 'codeair_pipe_image']],
    ['codeair', 'a value charted, on a line of its own and not', "from codeair import *\nroll_rate = 3\npipe.chart('Roll Rate', roll_rate)\npipe.chart('State Estimator', roll_rate, series='x')\n", ['codeair_pipe_chart', 'codeair_pipe_chart_series']],
    ['codeair', 'the pipe sent to the flight recorder by its name, the log file and the data panel', 'from codeair import *\nfrom flight import *\nwith recorder as rec:\n    pipe.connect(rec)\n    pipe.connect(recorder.log_file)\n    pipe.connect()\npipe.connect(recorder)\n', ['codeair_pipe_connect', 'codeair_safe_flight']],
    ['codeair', 'the SD card mounted, asked after and let go', "from codeair import *\nstat = sdcard.mount()\nif not sdcard.mount():\n    print('No card')\nif sdcard.is_ready():\n    sdcard.umount()\n", ['codeair_sd_mount', 'codeair_sd_ready', 'codeair_sd_unmount']],
    ['codebot', 'a line sensor, a wheel encoder and a motor by a variable', 'from botcore import *\nn = 2\nside = 1\nprint(ls.read(n))\nprint(enc.read(side))\nmotors.run(side, 50)\n', ['codebot_line_value', 'codebot_encoder', 'codebot_motor']],
    ['codebot', 'print with several values', "from botcore import *\nleft_dist = 3\nprint('Left Distance: ', left_dist, 'mm')\n", ['ocb_print']],
    ['codebot', 'a value block on its own line (clearing a press)', 'from botcore import *\nbuttons.was_pressed(0)\n', ['ocb_value_statement', 'codebot_button_was']],
    ['codex', 'draw text with keywords', 'from codex import *\ndisplay.draw_text("MUSIC", x=20, y=90, color=WHITE, scale=3)\n', ['codex_draw_text']],
    ['codex', 'draw text with its scale by position', 'from codex import *\ndisplay.draw_text("SCORE", 4, 0, BLUE, 1)\n', ['codex_draw_text']],
    ['codex', 'draw text with keywords out of order', 'from codex import *\ndisplay.draw_text("FLIGHT", 22, 3, scale=2, color=BLACK)\n', ['codex_draw_text']],
    ['codex', 'print on the screen at a scale', 'from codex import *\nnumber = 3\ndisplay.print(number, scale=3)\n', ['codex_print']],
    ['codex', 'light gray', 'from codex import *\ndisplay.fill_rect(0, 0, 240, 30, LIGHT_GRAY)\n', ['codex_draw_rect', 'ocb_color']],
    ['codex', 'a NeoPixel by a variable', 'from codex import *\nn = 1\npixels.set(n, GREEN)\n', ['codex_pixel_set']],
  ]
  for (const [id, what, src, want] of cases) {
    await board(id)
    const r = await from(src)
    const got = types(r.shape || [])
    check(!r.line && want.every((t) => got.includes(t)) && !greyIn(r), `${id}: ${what} are blocks (${JSON.stringify(got)})`)
    if (!r.line) check(sameBack(src, r) || id === 'codex' && /draw_text|display\.print/.test(src), `${id}: ${what}: the same Python again (${JSON.stringify(r.back.split('\n').slice(4))})`)
  }

  // draw_text and display.print in any form come back in the block's own: by position,
  // the scale by name, and left out where it is the library's own (1 to draw, 2 to print).
  await board('codex')
  let r = await from('from codex import *\ndisplay.draw_text("MUSIC", x=20, y=90, color=WHITE, scale=3)\ndisplay.print(3, scale=6)\ndisplay.print("Hi")\ndisplay.draw_text("HI", 5, 6, RED)\n')
  check(ownLine(r, 'display.draw_text("MUSIC"') === "display.draw_text('MUSIC', 20, 90, WHITE, scale=3)" || ownLine(r, "display.draw_text('MUSIC'") === "display.draw_text('MUSIC', 20, 90, WHITE, scale=3)", `draw text by keywords comes back by position (${ownLine(r, 'display.draw_text')})`)
  check(ownLine(r, "display.draw_text('HI'") === "display.draw_text('HI', 5, 6, RED)", `draw text with no scale keeps none, the library's 1 (${ownLine(r, "display.draw_text('HI'")})`)
  check(lineOf(r, 'display.print(3') === 'display.print(3, scale=6)', `print at scale 6 keeps its scale (${lineOf(r, 'display.print(3')})`)
  check(ownLine(r, "display.print('Hi'") === "display.print('Hi')", `print at the library's scale writes none (${ownLine(r, "display.print('Hi'")})`)
  const twice = await from('from codex import *\ndisplay.draw_text("A", 1, 2, x=3)\ndisplay.draw_text("B", 1, 2, WHITE, 2, background=RED)\n')
  check(!JSON.stringify(twice.shape).includes('codex_draw_text'), 'an argument given twice, or one the block does not know, stays Python')

  // A choice the slot's dropdown has stays the dropdown: a beginner's block looks as it did.
  await board('codebot')
  r = await from('from botcore import *\nprint(enc.read(RIGHT))\nprint(ls.read(3))\nmotors.run(LEFT, 30)\n')
  const enc = r.shape[0].inputs.DO.inputs?.TEXT
  check(enc?.type === 'codebot_encoder' && enc.inputs?.SIDE?.type === 'codebot_side_pick' && enc.inputs.SIDE.fields?.PICK === 'RIGHT', `enc.read(RIGHT) is the encoder block, its wheel's dropdown on right (${JSON.stringify(enc)})`)
  const ls = r.shape[0].inputs.DO.next?.inputs?.TEXT
  check(ls?.inputs?.NUM?.type === 'codebot_ls_pick' && ls.inputs.NUM.fields?.PICK === '3', `ls.read(3) keeps the line sensor's dropdown (${JSON.stringify(ls)})`)
  check(r.shape[0].inputs.DO.next?.next?.inputs?.SIDE?.fields?.PICK === 'LEFT', 'motors.run(LEFT, 30) keeps the wheel dropdown')
  // What the library takes when it is left out is left out again; a program's own LEFT is its variable.
  r = await from('from botcore import *\np = prox.detect(1, 100)\nq = prox.range(4)\nvals = ls.check(1000, False)\nw = ls.check(500, False)\n')
  check(!greyIn(r) && ownLine(r, 'p = prox') === 'p = prox.detect()' && ownLine(r, 'q = prox') === 'q = prox.range()' && ownLine(r, 'vals = ls') === 'vals = ls.check()' && ownLine(r, 'w = ls') === 'w = ls.check(500)', `the library's own power, samples, threshold and dark line are left out (${JSON.stringify(r.own.split('\n').slice(-5))})`)
  r = await from('from botcore import *\nLEFT = 1\nsensed = [3, 4]\nprint(sensed[LEFT])\n')
  check(!JSON.stringify(r.shape).includes('codebot_side_pick'), 'a program that sets LEFT itself indexes by its variable')
  await board('codeair')
  r = await from('from codeair import *\npixels.set(2, RED)\n')
  check(r.shape[0].inputs.DO.inputs?.NUM?.type === 'codeair_pixel_pick' && r.shape[0].inputs.DO.inputs.NUM.fields?.PICK === '2', 'pixels.set(2, RED) keeps the NeoPixel dropdown, on front left top')

  // CodeAIR's buttons by number, as a student may write them, are the same blocks, written by name.
  r = await from('from codeair import *\nwhile not buttons.was_pressed(1):\n    pass\n')
  check(!greyIn(r) && /buttons\.was_pressed\(BTN_1\)/.test(r.own), `buttons.was_pressed(1) is the button block, written with BTN_1 (${ownLine(r, 'while')})`)
  // The flight plan keeps the recorder's name as the program wrote it, or none.
  r = await from('from codeair import *\nfrom flight import *\nwith recorder:\n    fly.land()\n')
  check(types(r.shape).includes('codeair_safe_flight') && !greyIn(r) && /^with recorder:$/m.test(r.back), `with recorder: is the flight plan, still with no name (${lineOf(r, 'with')})`)
  r = await from('from codeair import *\nfrom flight import *\nwith recorder as log:\n    fly.land()\n')
  check(!greyIn(r) && lineOf(r, 'with') === 'with recorder as log:', `with recorder as log: keeps log (${lineOf(r, 'with')})`)
  // A student's own variable named rec is never overwritten by the recorder.
  const own = 'from codeair import *\nfrom flight import *\nrec = 3\nwith recorder as rec:\n    fly.land()\nprint(rec)\n'
  r = await from(own)
  const ownAgain = await from(r.back)
  check(!greyIn(r) && lineOf(r, 'with') === 'with recorder as rec:' && ownAgain.back === r.back, `rec = 3 then with recorder as rec: comes back as written (${lineOf(r, 'with')})`)
  // A flight plan from the palette, in a program with a variable rec, names the recorder rec2.
  const named = await page.evaluate(() => {
    const app = window.openCodeBot
    app.workspace.loadProject({ blocks: {
      variables: [{ name: 'rec', id: 'v_rec' }],
      blocks: { languageVersion: 0, blocks: [{ type: 'ocb_on_start', x: 0, y: 0, inputs: { DO: { block: {
        type: 'variables_set', fields: { VAR: { id: 'v_rec' } }, inputs: { VALUE: { block: { type: 'math_number', fields: { NUM: 3 } } } },
        next: { block: { type: 'codeair_safe_flight', inputs: { DO: { block: { type: 'codeair_land' } } } } },
      } } } }] },
    } })
    const python = app._blocksPython()
    const r = app.blocksFromPython(python)
    if (!r.ok) return { python, line: r.line }
    app.workspace.replaceBlocks(r.state)
    return { python, back: app._blocksPython() }
  })
  check(/^rec = 3$/m.test(named.python) && /^with recorder as rec2:$/m.test(named.python) && named.back === named.python, `a palette flight plan beside a variable rec writes as rec2 (${JSON.stringify(named.python.split('\n').slice(-5))})`)
  const plain = await page.evaluate(() => {
    const app = window.openCodeBot
    app.workspace.loadProject({ blocks: { blocks: { languageVersion: 0, blocks: [{ type: 'ocb_on_start', x: 0, y: 0, inputs: { DO: { block: { type: 'codeair_safe_flight' } } } }] } } })
    return app._blocksPython()
  })
  check(/^with recorder as rec:$/m.test(plain), 'and as rec in a program with no rec of its own')
  /** The program's own lines, as Python comes back: no banner, no blank lines. */
  const body = (r) => r.back.split('\n').filter((l) => l.trim() && !/^# (Made with|Device:)/.test(l)).join('\n')

  // A name the program gives a meaning of its own is never a block's other spelling of it.
  r = await from('from codeair import *\nfrom flight import *\nrec = 5\nwith recorder:\n    fly.land()\nprint(rec)\n')
  check(body(r) === 'from codeair import *\nfrom flight import *\nrec = 5\nwith recorder:\n    fly.land()\nprint(rec)', `rec = 5, a flight plan with no name, print(rec): comes back as written (${JSON.stringify(body(r))})`)
  r = await from('from codeair import *\nBTN_0 = 1\nprint(buttons.was_pressed(0))\n')
  check(lineOf(r, 'print(') === 'print(buttons.was_pressed(0))', `after BTN_0 = 1, buttons.was_pressed(0) stays button 0 (${lineOf(r, 'print(')})`)
  r = await from('from codeair import *\ndef BTN_1():\n    pass\nprint(buttons.was_pressed(1))\n')
  check(lineOf(r, 'print(') === 'print(buttons.was_pressed(1))', `after def BTN_1, buttons.was_pressed(1) stays button 1 (${lineOf(r, 'print(')})`)
  // Velocity flight with what the library takes when it is left out: its speed and rate, and no turn.
  r = await from('from codeair import *\nfrom flight import *\nfly.start_forward()\nfly.start_turn_right()\nfly.start_linear_motion(0.1, 0, 0, rate_yaw=0)\n')
  check(!greyIn(r) && ownLine(r, 'fly.start_forward') === 'fly.start_forward(0.2)' && ownLine(r, 'fly.start_turn') === 'fly.start_turn_right(72)' && ownLine(r, 'fly.start_linear') === 'fly.start_linear_motion(0.1, 0, 0)', `start moving and turning left out are the library's speed and rate, and no turn is left out (${JSON.stringify(body(r))})`)
  // soundlib's own object is not a variable: soundmaker.stop() stays Python, and no `soundmaker = None` is written over it.
  await board('codex')
  r = await from("from codex import *\nfrom soundlib import *\ntone = soundmaker.get_tone('flute')\ntone.play()\nsoundmaker.stop()\n")
  check(!/"name":"soundmaker"/.test(JSON.stringify(r.shape)) && !/^soundmaker = /m.test(r.back) && lineOf(r, 'soundmaker.stop') === 'soundmaker.stop()' && lineOf(r, 'tone.play') === 'tone.play()', `soundmaker.stop() is not a variable's stop (${JSON.stringify(body(r))})`)
  await board('codeair')
  // The pipe sent to a name no flight plan gives the recorder is a variable's, not the recorder's.
  r = await from('from codeair import *\nfrom flight import *\nbook = None\npipe.connect(book)\nwith recorder as rec:\n    fly.land()\n')
  check(!JSON.stringify(r.shape).includes('codeair_pipe_connect') && lineOf(r, 'pipe.connect') === 'pipe.connect(book)', `pipe.connect(book) with no flight plan naming it book is not the recorder (${lineOf(r, 'pipe.connect')})`)
  // A log by a name no flight plan gives the recorder is not the recorder's.
  r = await from("from codeair import *\nfrom flight import *\nbook = None\nbook.log('x')\nwith recorder as rec:\n    fly.land()\n")
  check(!JSON.stringify(r.shape).includes('codeair_rec_log') && lineOf(r, 'book.log') === "book.log('x')", `book.log('x') with no flight plan naming it book stays Python (${lineOf(r, 'book.log')})`)
  // A log block from the palette in a flight plan writes the plan's name for the recorder; outside one, recorder.
  const logged = await page.evaluate(() => {
    const app = window.openCodeBot
    const log = (next) => ({ type: 'codeair_rec_log', inputs: { MSG: { block: { type: 'text', fields: { TEXT: 'hi' } } } }, ...(next ? { next: { block: next } } : {}) })
    app.workspace.loadProject({ blocks: { blocks: { languageVersion: 0, blocks: [{ type: 'ocb_on_start', x: 0, y: 0, inputs: { DO: { block: { type: 'codeair_safe_flight', inputs: { DO: { block: log() } }, next: { block: log() } } } } }] } } })
    return app._blocksPython()
  })
  check(/^with recorder as rec:\n {4}rec\.log\('hi'\)\nrecorder\.log\('hi'\)$/m.test(logged), `a palette log block writes rec.log in the flight plan and recorder.log outside it (${JSON.stringify(logged.slice(logged.indexOf('with')))})`)
  // A function the program also calls itself is a function, not a task; one with other parameters is not a state.
  r = await from('from codeair import *\nfrom state_machine import StateMachine\ndef blink():\n    leds.toggle(0)\n\ndef idle(sm, event_type):\n    pass\n\nsm = StateMachine()\nsm.add_task(blink, 1)\nsm.add_state(idle)\nblink()\n')
  check(!greyIn(r) && !/codeair_sm_task|codeair_sm_state"/.test(JSON.stringify(r.shape)) && JSON.stringify(r.shape).match(/procedures_defnoreturn/g)?.length === 2, `a task the program calls, and a state with other parameters, stay functions (${JSON.stringify(types(r.shape))})`)
  // A state from the palette, below the program, is written before it, with its parameters and the program's variables as globals.
  const stated = await page.evaluate(() => {
    const app = window.openCodeBot
    const set = { type: 'variables_set', fields: { VAR: { name: 'sm' } }, inputs: { VALUE: { block: { type: 'codeair_sm_new' } } } }
    const add = { type: 'codeair_sm_add_state', fields: { SM: { name: 'sm' }, STATE: 'begin' } }
    const next = { type: 'codeair_sm_next_state', fields: { SM: { name: 'sm' }, STATE: 'begin' } }
    app.workspace.loadProject({ blocks: { blocks: { languageVersion: 0, blocks: [
      { type: 'ocb_on_start', x: 0, y: 0, inputs: { DO: { block: { ...set, next: { block: { ...add, next: { block: { type: 'codeair_sm_start', fields: { SM: { name: 'sm' } } } } } } } } } },
      { type: 'codeair_sm_state', x: 0, y: 400, fields: { NAME: 'begin' }, inputs: { STACK: { block: next } } },
    ] } } })
    return app._blocksPython()
  })
  check(/^from state_machine import StateMachine$/m.test(stated) && /^def begin\(sm, event_type, event_data, st_time\):\n {4}sm\.next_state\(begin\)\n+sm = StateMachine\(\)\nsm\.add_state\(begin\)\nsm\.start\(\)$/m.test(stated), `a state hat writes its def first, with the library's parameters (${JSON.stringify(stated.slice(stated.indexOf('from state')))})`)
  await board('codebot')
  r = await from('from botcore import *\nLEFT = 1\nmotors.enable(True)\nmotors.run(LEFT, 30)\n')
  const run = JSON.stringify(r.shape).match(/"type":"codebot_motor[^]*?"SIDE":\{[^}]*\}/)?.[0] || ''
  check(lineOf(r, 'motors.run(') === 'motors.run(LEFT, 30)' && /"SIDE":\{"type":"variables_get"/.test(run), `after LEFT = 1, motors.run(LEFT, 30) takes the variable LEFT, not the wheel dropdown (${run.slice(-80)})`)
  await board('codex')
  r = await from('from codex import *\nWHITE = RED\ndisplay.print("x", WHITE)\n')
  check(ownLine(r, 'display.print(') === "display.print('x', WHITE)", `after WHITE = RED, display.print("x", WHITE) keeps its colour (${ownLine(r, 'display.print(')})`)
  r = await from('from codex import *\ndisplay.print("x", WHITE)\n')
  check(ownLine(r, 'display.print(') === "display.print('x')", `display.print("x", WHITE) with the library's own white leaves it out (${ownLine(r, 'display.print(')})`)

  // A robot whose typed program never turns its motors on is not turned on by its blocks.
  await board('codebot')
  r = await from('from botcore import *\nside = 1\nmotors.run(side, 30)\n')
  check(!/motors\.enable/.test(r.back) && lineOf(r, 'motors.run(') === 'motors.run(side, 30)', `motors.run with no motors.enable gains none (${JSON.stringify(body(r))})`)
  const again2 = await from(r.back)
  check(again2.back === r.back, 'and comes back the same')
  r = await from('from botcore import *\nmotors.enable(True)\nmotors.run(LEFT, 30)\n')
  check(/^motors\.enable\(True\)$/m.test(r.back), 'a program that turns them on still does')

  // A program of imports only keeps them, in an empty "on start".
  r = await from('import radio\n')
  check(/^import radio$/m.test(r.back), `import radio alone stays (${JSON.stringify(body(r))})`)
  r = await from('import radio\nimport time\n# start here\n')
  check(/^import radio$/m.test(r.back) && /^import time$/m.test(r.back) && /^# start here$/m.test(r.back), `imports and a comment alone stay (${JSON.stringify(body(r))})`)
  r = await from('from botcore import *\nfrom botcore import leds as L\nmotors.enable(True)\nmotors.run(LEFT, 30)\n')
  check(/^from botcore import leds as L$/m.test(r.back), `from botcore import leds as L, unused yet, stays (${JSON.stringify(body(r))})`)
  await board('codeair')
  r = await from('import radio\nfrom codeair import *\n')
  check(/^import radio$/m.test(r.back), `on CodeAIR too (${JSON.stringify(body(r))})`)

  // Rounding is Python's own round(): no import math for it.
  await board('codebot')
  r = await from('from botcore import *\nn = 1\nn.bit_length()\nround(2.5)\nmin(3, 4)\nprint(round(2.5))\n')
  check(!/import math/.test(r.back), `round(), min() and n.bit_length() bring no import math (${JSON.stringify(body(r))})`)
  r = await from('import math\nprint(math.ceil(2.5))\n')
  check(/^import math$/m.test(r.back), 'rounding up still does')
  await board('codeair')

  // A print with a keyword or a starred argument has no block: it stays as typed.
  await board('codebot')
  r = await from('x = 1\nitems = [1, 2]\nprint(x, end="")\nprint(*items)\nprint(x, 2, sep="-")\n')
  check(['print(x, end="")', 'print(*items)', 'print(x, 2, sep="-")'].every((l) => r.back.split('\n').includes(l)), `print with end=, sep= or *items stays as typed (${JSON.stringify(r.back.split('\n').filter((l) => l.startsWith('print')))})`)

  // Imports a program states before using them (Telemetry's "Ground Control"): kept, in place.
  await board('codex')
  r = await from('import radio\nimport time\nfrom codex import *\n\ndef show():\n    display.show("Ground control")\n\nwhile True:\n    show()\n')
  check(/^import radio$/m.test(r.back) && /^import time$/m.test(r.back) && !greyIn(r), `import radio and import time stay, with no block of their own (${JSON.stringify(r.back.split('\n').slice(2, 6))})`)
  const again = await from(r.back)
  check(again.back === r.back, 'and come back the same')
  r = await from('import json\nprint(1)\n')
  check(/^import json$/m.test(r.back), `an import of a module no block writes stays too (${JSON.stringify(types(r.shape))})`)
}
{
  // print's + and -: one more value, one fewer, back to the block it always was.
  await board('codebot')
  const out = await page.evaluate(() => {
    const ws = window.openCodeBot.workspace.workspace
    ws.clear()
    const b = ws.newBlock('ocb_print')
    const steps = []
    const py = () => window.openCodeBot._blocksPython().split('\n').find((l) => l.startsWith('print('))
    const start = ws.newBlock('ocb_on_start')
    start.getInput('DO').connection.connect(b.previousConnection)
    steps.push(py())
    b.plus()
    b.plus()
    steps.push(py(), JSON.stringify(b.saveExtraState()))
    b.minus()
    b.minus()
    b.minus()
    steps.push(py(), JSON.stringify(b.saveExtraState()))
    return steps
  }).catch((e) => [String(e)])
  check(out[0] === "print('')" && out[1] === "print('', '', '')" && out[2] === '{"itemCount":3}', `+ adds a value to print (${JSON.stringify(out.slice(0, 3))})`)
  check(out[3] === "print('')" && out[4] === 'null', `- takes them away, down to one, saved as a plain print (${JSON.stringify(out.slice(3))})`)
}
{
  // Blocks saved before their numbers became slots, and the CodeAIR buttons their names,
  // open as they were: the same numbers, the same choices.
  const old = {
    codeair: [
      { type: 'codeair_take_off', fields: { HEIGHT: 1.2 } },
      { type: 'codeair_move', fields: { DIR: 'up', DIST: 0.7 } },
      { type: 'codeair_turn', fields: { DIR: 'turn_left', ANGLE: 45 } },
      { type: 'codeair_circle', fields: { DIR: 'circle_right', RADIUS: 0.3 } },
      { type: 'codeair_pixel_set', fields: { NUM: '6', BRIGHT: 40 }, inputs: { COLOR: { shadow: { type: 'ocb_color', fields: { COLOR: 'RED' } } } } },
      { type: 'codeair_led', fields: { NUM: '5' }, inputs: { BRIGHT: { shadow: { type: 'math_number', fields: { NUM: 9 } } } } },
      { type: 'ocb_print', inputs: { TEXT: { block: { type: 'codeair_button_was', fields: { NUM: '1' } } } } },
    ],
    codebot: [
      { type: 'codebot_motor', fields: { SIDE: 'RIGHT' }, inputs: { POWER: { shadow: { type: 'math_number', fields: { NUM: 20 } } } } },
      { type: 'ocb_print', inputs: { TEXT: { block: { type: 'codebot_encoder', fields: { SIDE: 'RIGHT' } } } } },
      { type: 'ocb_print', inputs: { TEXT: { block: { type: 'codebot_line_value', fields: { NUM: '4' } } } } },
    ],
    codex: [
      { type: 'codex_draw_text', fields: { SCALE: 3 }, inputs: { TEXT: { shadow: { type: 'text', fields: { TEXT: 'Hi' } } } } },
      { type: 'codex_pixel_set', fields: { NUM: '2', BRIGHT: 40 } },
    ],
  }
  const want = {
    codeair: ['fly.take_off(1.2)', 'fly.up(0.7)', 'fly.turn_left(45)', 'fly.circle_right(0.3)', 'pixels.set(6, RED, brightness=40)', 'leds.set(5, 9)', 'print(buttons.was_pressed(BTN_1))'],
    codebot: ['motors.run(RIGHT, 20)', 'print(enc.read(RIGHT))', 'print(ls.read(4))'],
    codex: ["display.draw_text('Hi', 0, 0, WHITE, scale=3)", 'pixels.set(2, WHITE, brightness=40)'],
  }
  for (const [id, blocks] of Object.entries(old)) {
    await board(id)
    const python = await page.evaluate((stack) => {
      const chain = stack.map((b) => JSON.parse(JSON.stringify(b)))
      for (let k = 0; k < chain.length - 1; k++) chain[k].next = { block: chain[k + 1] }
      window.openCodeBot.workspace.loadProject({ blocks: { blocks: { languageVersion: 0, blocks: [{ type: 'ocb_on_start', x: 40, y: 40, inputs: { DO: { block: chain[0] } } }] } } })
      return window.openCodeBot._blocksPython()
    }, blocks)
    const lines = python.split('\n')
    const missing = want[id].filter((l) => !lines.includes(l))
    check(!missing.length, `${id}: a project saved before opens with its numbers and choices (missing ${JSON.stringify(missing)})`)
  }
}
{
  // Where to fix: the line the mistake is on.
  const bad = await from("print('one')\nprint((\nprint('three')\n")
  check(bad.line === 2, `an unclosed bracket names its line (${bad.line})`)
  const bad2 = await from("print('one')\nif True\n    print('two')\n")
  check(bad2.line === 2, `a missing colon names its line (${bad2.line})`)
}
// ------------------------------- Python's own: the "more" drawers and the Python extras library
// (Their parts loaded above, with every library on and every drawer open.) Each form, as the
// missions write it, is its block, with nothing left as Python; its blocks' Python is the line
// as written, or the one form named; and that Python makes the same blocks and Python again.
{
  await board('codex')
  const greyIn = (r) => JSON.stringify(r.shape).includes('ocb_python')
  const cases = [
    ['min, max, abs, int, round to places and floor division', 'x = 5\ny = 2\nprint(min(x, y))\nprint(max(x - 1, 0))\nprint(abs(x - 9))\nprint(int(x / 2))\nprint(round(x / 3, 2))\nprint(x // y)\n', ['ocb_min_max', 'ocb_abs', 'ocb_int', 'ocb_round_to', 'ocb_floor_div']],
    ['pi and the trigonometry of radians', 'import math\nangle = 30\nprint(math.sin(angle) * 2)\nd = math.asin(0.5) / math.pi\n', ['ocb_trig', 'ocb_pi']],
    ['a conditional expression', 'cmax = 0\ndiff = 1\nsat = 0 if cmax == 0 else diff / cmax\n', ['logic_ternary']],
    ['an item at an index by a variable, from 0, and a copy and a clear', 'items = [1, 2, 3]\ni = 1\nprint(items[i])\nitems[i] = 5\nitems[i - 1] = items[i] + 1\nstart = items.copy()\nitems.clear()\nprint(items[0])\n', ['ocb_item_at', 'ocb_set_item_at', 'ocb_list_copy', 'ocb_list_clear', 'lists_getIndex']],
    ['a tuple, names set from one, and a tuple compared', 'ball_pos = (120, 60)\nx, y = ball_pos\nif (x, y) == (1, 0):\n    print(x)\none = (x,)\n', ['ocb_tuple', 'ocb_unpack']],
    ['try with except, and try with finally', 'try:\n    print(1)\nexcept:\n    print(2)\ntry:\n    print(3)\nexcept MemoryError as e:\n    print(4)\ntry:\n    print(5)\nfinally:\n    print(6)\n', ['ocb_try_except', 'ocb_try_finally']],
  ]
  for (const [what, src, want] of cases) {
    const r = await from(src)
    const got = r.shape ? types(r.shape) : []
    check(!r.line && want.every((t) => got.includes(t)) && !greyIn(r), `${what} are blocks (${JSON.stringify(got)})`)
    const lines = r.back?.split('\n') || []
    const missing = src.split('\n').filter((l) => l && !/^(from|import) /.test(l) && !lines.includes(l))
    check(!missing.length, `${what}: the same Python again (missing ${JSON.stringify(missing)})`)
    const again = r.back && (await from(r.back))
    check(again && JSON.stringify(again.shape) === JSON.stringify(r.shape) && again.back === r.back, `${what}: its blocks' Python makes the same blocks and Python again`)
  }
  // Names set from values written apart are set from a tuple of them.
  let r = await from('fwd, up, down = 1, 0.5, 2\n')
  check(ownLine(r, 'fwd, up, down') === 'fwd, up, down = (1, 0.5, 2)' && !greyIn(r), `a, b, c = 1, 2, 3 is set from a tuple (${ownLine(r, 'fwd, up, down')})`)
  // with: its body stays blocks; what it opens is a value (here Python, with no block).
  r = await from("with open('data.txt') as fp:\n    print(1)\nwith lock:\n    print(2)\n")
  const withs = r.shape[0].inputs.DO
  check(withs?.type === 'ocb_with' && withs.fields?.NAME === 'fp' && withs.inputs?.DO?.type === 'ocb_print' && withs.next?.type === 'ocb_with' && withs.next.fields?.NAME === '', `with ... as fp: and with lock: are the with block, their bodies blocks (${JSON.stringify(types(r.shape))})`)
  check(lineOf(r, 'with open') === "with open('data.txt') as fp:" && lineOf(r, 'with lock') === 'with lock:', 'and write the same lines again')
  // A docstring is its function's comment, and the function's again in Python.
  r = await from('def area(w, h):\n    """Area of a box.\n\n    In square units.\n    """\n    return w * h\n\nprint(area(2, 3))\n')
  check(r.shape[0].type === 'procedures_defreturn' && r.shape[0].comment === 'Area of a box.\n\nIn square units.' && !greyIn(r), `a docstring is its function's comment (${JSON.stringify(r.shape[0].comment)})`)
  check(r.back.includes('def area(w, h):\n    """Area of a box.\n\n    In square units.\n    """\n'), `and its docstring again, after the def line (${JSON.stringify(r.back.split('def ')[1]?.slice(0, 80))})`)
  r = await from('def tick():\n    """One tick."""\n    print(1)\n\ntick()\n')
  check(r.shape[0].comment === 'One tick.' && r.back.includes('def tick():\n    """One tick."""\n'), 'a one-line docstring is one line again')
  // The program's docstring is its "on start" comment, and opens the program again, before its imports.
  r = await from('"""Safety module - safe flying."""\nfrom codex import *\n\ndef check():\n    display.clear()\n\ncheck()\n')
  const start = r.shape.find((b) => b.type === 'ocb_on_start')
  check(start?.comment === 'Safety module - safe flying.' && !greyIn(r), `a program's docstring is its "on start" comment (${JSON.stringify(start?.comment)})`)
  const code = r.back.split('\n').filter((l) => l && !l.startsWith('#'))
  check(code[0] === '"""Safety module - safe flying."""' && code[1] === 'from codex import *', `and opens its Python again, before the imports (${JSON.stringify(code.slice(0, 2))})`)
  // A function with a comment of its own keeps its docstring as Python; a comment that was never a docstring stays a comment.
  r = await from('# Ticks.\ndef tick():\n    """One tick."""\n    print(1)\n\ntick()\n')
  check(r.shape[0].comment === 'Ticks.' && r.back.includes('# Ticks.\ndef tick():\n    """One tick."""'), 'a function with a comment of its own keeps its docstring as written')
  // A comment keeps its place in a try: at the end of the `except` or `finally` line, or above it,
  // the block has no place for it, so that try stays Python; inside a body, the try is blocks.
  for (const [where, src] of [
    ['at the end of the except line', 'x = 0\ntry:\n    x = 1\nexcept ValueError:  # bad\n    print(1)\n'],
    ['above except', 'x = 0\ntry:\n    x = 1\n# then\nexcept ValueError:\n    print(1)\n'],
    ['above except, indented as the try body', 'x = 0\ntry:\n    x = 1\n    # then\nexcept ValueError:\n    print(1)\n'],
    ['at the end of the finally line', 'x = 0\ntry:\n    x = 1\nfinally:  # always\n    print(1)\n'],
  ]) {
    r = await from(src)
    const tried = src.slice(src.indexOf('try:'))
    check(r.back?.includes(tried), `a comment ${where} stays where it was (${JSON.stringify(r.back?.slice(r.back.indexOf('try:')))})`)
  }
  r = await from('x = 0\ntry:  # careful\n    # set it\n    x = 1  # one\nexcept ValueError:\n    # say so\n    print(1)\n')
  check(JSON.stringify(r.shape).includes('ocb_try_except') && !greyIn(r) && r.back.includes('try:  # careful\n    # set it\n    x = 1  # one\nexcept ValueError:\n    # say so\n    print(1)\n'), `comments on the try line and inside its bodies keep their places, as blocks (${JSON.stringify(r.back?.slice(r.back.indexOf('try:')))})`)
  await board('codebot')
}

check(!kept.changed.length, `every program above came back word for word as it was typed (${kept.programs} programs${kept.changed.length ? `; not ${kept.changed.join('; ')}` : ''})`)

await browser.close()
server?.kill()

if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('\nAll good.')
