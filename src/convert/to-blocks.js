/**
 * Python back to blocks. The whole program is converted at once:
 *
 * - the header the blocks make (banner, imports, setup, `x = None`) is left
 *   out, since the blocks make it again; any line of it they would not make
 *   again stays, as a Python block;
 * - a last `while True:` at the top level is the "forever" block, and the
 *   statements before it go in "on start";
 * - a top-level `def` is a function block, above the rest as Blockly writes
 *   it, and its calls are call blocks (see functionsOf);
 * - each statement becomes the block whose pattern it matches (see
 *   patterns.js), the longest and then the most specific pattern first;
 * - Python with no block stays as it is, in a grey Python block: a whole
 *   statement, or a piece of one in a block's slot;
 * - a comment goes on the block of the statement it ends the line of, or
 *   failing that the next statement, or failing that the one before.
 *
 * Code that does not parse is not converted: the result names its line.
 */
import * as Blockly from 'blockly/core'
import { tree, statementsOf, everyNode, lineAt, unwrap } from './tree.js'
import { patternsFor } from './patterns.js'
import { loadedIds, loadedLibrary } from '../blocks/libraries.js'
import { pythonGenerator } from 'blockly/python'
import { DEVICE_IMPORT, HEADER_COMMENT } from '../blocks/generate.js'
import { settledPython } from '../blocks/settled.js'
import { BRAND } from '../brand.js'
import { flavorOf } from '../device/flavor.js'
import { isPinSetupLine } from '../blocks/pins.js'
import { endOfLineData } from '../blocks/comments.js'
import { differences, isChained, surelyText } from './same.js'

const cache = new Map()
function patterns(targetId) {
  // A MicroPython / CircuitPython board's blocks write the Python of its flavor;
  // a library's blocks have their way back once its part has loaded.
  const key = `${targetId}:${flavorOf(targetId)}:${loadedIds()}`
  if (!cache.has(key)) cache.set(key, patternsFor(targetId))
  return cache.get(key)
}

/** The loaded parts' ways back from Python (a part's `convert`: blocks/libraries.js). */
function partsConvert() {
  return loadedIds()
    .map((id) => loadedLibrary(id)?.convert)
    .filter(Boolean)
}

/**
 * What a program's blocks cost to draw, in ordinary blocks: each block, more
 * the deeper it sits in others (each one around it is measured again), and
 * whatever comes in a list (a function's inputs, notes on the canvas, stacks
 * of blocks), several blocks each. Variables are only names. It stops past `most`.
 */
function costOf(state, most) {
  let cost = 0
  const left = [[state, 0]]
  while (left.length && cost <= most) {
    const [part, depth] = left.pop()
    const block = typeof part.type === 'string' && !Array.isArray(part)
    if (block) cost += 1 + depth / 10
    for (const [key, value] of Object.entries(part)) {
      if (Array.isArray(value)) cost += value.length * (key === 'variables' ? 1 : 5)
      // (The block after this one is below it, not in it.)
      if (value && typeof value === 'object') left.push([value, block && key !== 'next' ? depth + 1 : depth])
    }
  }
  return cost
}

/** What a part's `convert` is handed, beside the converter itself as `this`. */
const HELPERS = { statementsOf, codeEnd, lineAt }

/**
 * { ok: true, state, targetId }: the blocks, as a Blockly workspace state, and
 * the board they are for. { ok: false, line }: the code does not parse there.
 * `imports`: import lines the code runs under but does not hold, read only
 * for what names mean (`from time import sleep`). `most`: with more than this
 * to draw (costOf), { ok: false, tooMuch: true } instead, before anything slow.
 * `part`: a piece of a program, whose names may have their values from the rest of it.
 *
 * The blocks say what the code says: their Python is compared with it, as
 * programs (same.js), and whatever differs stays Python, then what it is in,
 * until nothing does. { ok: false, differs: true } for a program that never
 * comes out the same.
 */
export function pythonToBlocks(source, targetId, { imports = '', most = Infinity, part = false } = {}) {
  const parsed = tree(source)
  if (parsed.root.error) return { ok: false, line: parsed.root.error.line }
  // Python that reads the program's names from text, or lists them: they cannot be told from its code.
  const names = namesIn(parsed.root)
  if (['exec', 'eval', 'globals', 'locals', 'vars'].some((n) => names.has(n))) return { ok: false, differs: true }
  const board = boardOf(source) || targetId
  const convert = (asPython) => asBlocks(parsed, source, board, imports, asPython, most)
  const parents = parentsOf(parsed.root)
  // A name that may have no value where it is read stops the program there. The blocks give every variable
  // one at the start, and import what they use: where such a name is used stays Python.
  const early = part ? new Set() : namesReadEarly(parsed.root, imports)
  const opens = (result) => (!result.ok || part || sameHeader(parsed.root, result, board, early, imports) ? result : { ok: false, differs: true })
  const first = usesOf(early, parsed.root, parents)
  const result = roundsOf(parsed.root, board, convert, parents, new Set(first))
  if (!result.differs) return opens(result)
  // A variable the blocks cannot call by its name (`sum`), and Python they leave as it is that does
  // (`print(f"{sum}")`): that variable stays Python wherever it is.
  const kept = usesOf(clashing(parsed.root), parsed.root, parents)
  return kept.size ? opens(roundsOf(parsed.root, board, convert, parents, new Set([...first, ...kept]))) : result
}

/** The blocks, with more of the program left as Python each round until they say what it says. */
function roundsOf(root, board, convert, parents, asPython) {
  for (let round = 0; round < MOST_ROUNDS; round++) {
    let ctx
    let result
    let made
    try {
      ;({ ctx, ...result } = convert(asPython))
      if (result.tooMuch) return result
      made = tree(settledPython(result.state, board))
    } catch (err) {
      // Blocks that Blockly will not put together: the program opens as its Python.
      console.warn('blocks', err)
      return { ok: false, differs: true }
    }
    if (made.root.error) return { ok: false, differs: true }
    const found = notSame(root, made.root, ctx)
    if (!found.size) return result
    for (let node of found) {
      while (node && (asPython.has(node) || NO_BLOCK_OF_ITS_OWN.has(node.name))) node = parents.get(node)
      if (!node || node === root) return { ok: false, differs: true }
      asPython.add(node)
    }
  }
  return { ok: false, differs: true }
}

/** The variables whose name Blockly would write another way. */
function clashing(root) {
  const names = new Blockly.Names(pythonGenerator.RESERVED_WORDS_)
  return new Set([...boundNames(root, { deep: true })].filter((n) => names.getName(n, Blockly.Names.NameType.DEVELOPER_VARIABLE) !== n))
}

/** Where a program uses these names: the values, the calls on them, and the statements that set them. */
function usesOf(taken, root, parents) {
  const out = new Set()
  if (!taken.size) return out
  const up = (n, name) => {
    while (n && !name.test(n.name)) n = parents.get(n)
    return n
  }
  everyNode(root, (n) => {
    if (n.name !== 'VariableName' || !taken.has(n.text)) return
    const at = up(n, /Statement$|Definition$|FormatString/)
    if (!at) return // (in an f-string, which stays as it is)
    const set = new Set()
    binds(at, set)
    if (at.name === 'ImportStatement') return
    // The blocks write a function's `global` line themselves, for the variables they know.
    if (at.name === 'ScopeStatement') return void out.add(up(at, /^(FunctionDefinition|Script)$/))
    if (set.has(n.text) || /Definition$/.test(at.name)) return void out.add(at)
    let use = n
    for (let over = parents.get(use); (over?.name === 'MemberExpression' || over?.name === 'CallExpression') && over.children[0] === use; over = parents.get(use)) use = over
    out.add(parents.get(use)?.name === 'ExpressionStatement' ? parents.get(use) : use)
  })
  out.delete(root)
  return out
}

/** The modules a board's own `import *` brings along, by their names. */
const WITH_THE_BOARD = new Set(['time', 'board', 'digitalio', 'analogio', 'colors'])
const BOARD_MODULES = new Set(['codex', 'botcore', 'codeair', 'flight'])
/** Names blocks use that no other module's `import *` is known to bring. */
const OWN_MODULE = { fly: 'flight', song_player: 'songplayer', StateMachine: 'state_machine', radio: '', random: '', math: '', machine: '' }

/** The names `from codex import *` and the like bring (src/sim/python has the modules). */
const COLOR_NAMES = 'BLACK BLUE BROWN COLORS_BY_NAME COLOR_LIST CYAN DARK_BLUE DARK_GREEN GRAY GREEN LIGHT_GRAY MAGENTA ORANGE PINK PURPLE RED TRANSPARENT WHITE YELLOW color16 int_to_rgb rgb_to_int scale_rgb to565'
const BOARD_NAMES = Object.fromEntries(Object.entries({
  botcore: 'ADC_FULL_SCALE Buttons CB_LEDs DriveMode Encoders Expansion KXTJ3 LEFT LedDriver LineSensors Motors Proximity RIGHT Speaker System accel ' +
    'analogio board busio buttons cb3_drivers cosdac digitalio enc exp leds ls microcontroller motors pca9557 pin prox pwmio runtime_us spkr system time',
  codex: 'Accelerometer AmbientLight BTN_A BTN_B BTN_D BTN_L BTN_R BTN_U Buttons Expansion LED_A LED_B LEDs NEOPixels Power accel analogio audio backlight ' +
    `board buttons codec console digitalio display exp hw_rev io_exp_inp_state ioexpander leds light ltr303als01 neopixel pics pixels power pwm_preserve pwmio tft time ${COLOR_NAMES}`,
  codeair: 'BOTTOM_FRONT_LEFT BOTTOM_FRONT_RIGHT BOTTOM_REAR_LEFT BOTTOM_REAR_RIGHT BTN_0 BTN_1 Buttons EmbeddedDataPipe LED_0 LED_1 LED_2 LED_3 LED_4 LED_5 LED_6 ' +
    'LED_7 LED_STA LEDs NEOPixels Power SDCard Speaker TOP_FRONT_LEFT TOP_FRONT_RIGHT TOP_REAR_LEFT TOP_REAR_RIGHT analogio board busio buttons cam_i2c camera ' +
    `codeair_drivers data_recorder digitalio espcamera leds lp5009 neopixel pipe pixels power pwmio recorder sdcard sdcardio speaker storage time traceback ${COLOR_NAMES}`,
  flight: 'ACCEL ATTITUDE BAROMETER FLOW GYRO MAG RANGERS STATE_EST_POS STATE_EST_VEL board cf_commander commander crtp crtpstack current_log_items digitalio ' +
    'flightdb fly fly_high get_data get_param high_level_commander is_version_current load_fw log_manager motion_commander motor_test param_manager ' +
    'read_crtp reset_controller set_param stm32_boot stm_fw time version',
}).map(([module, names]) => [module, new Set(names.split(' '))]))

/** The modules an import statement names, and whether it is `from ... import *`. */
function modulesOf(s) {
  const words = s.children.map((c) => c.text ?? c.name)
  if (words[0] === 'from') return { modules: [words[1]], star: words.at(-1) === '*' }
  return { modules: s.children.filter((c, k) => c.name === 'VariableName' && ['import', ','].includes(words[k - 1])).map((c) => c.text), star: false }
}

/** Whether the lines the blocks begin with are ones the program had: no value for a name read without one, and no import it left out. */
function sameHeader(root, { state }, board, early, imports) {
  const had = new Set()
  const outside = imports ? tree(imports).root : null
  for (const s of [...(outside && !outside.error ? statementsOf(outside) : []), ...statementsOf(root)]) {
    if (s.name !== 'ImportStatement') continue
    const { modules, star } = modulesOf(s)
    for (const m of modules) {
      had.add(m)
      if (star && BOARD_MODULES.has(m)) WITH_THE_BOARD.forEach((x) => had.add(x))
    }
  }
  // One further down brings the names read before it: it must not move to the top.
  const opening = new Set()
  for (const s of statementsOf(root)) {
    if (s.name === 'ImportStatement') opening.add(s)
    else if (s.name !== 'FunctionDefinition' && !(s.name === 'ExpressionStatement' && s.children[0]?.name === 'String')) break
  }
  let late = false
  everyNode(root, (n) => {
    if (n.name !== 'ImportStatement' || opening.has(n)) return
    const given = new Set()
    binds(n, given)
    if (early.size && (modulesOf(n).star || [...given].some((name) => early.has(name)))) late = true
  })
  if (late) return false
  everyNode(root, (n) => n.name === 'ImportStatement' && modulesOf(n).modules.forEach((m) => had.add(m)))
  return statementsOf(tree(settledPython(state, board)).root).every((s) => {
    // (The board's own import brings names, and does nothing else: no matter where none of them is one the program reads without a value.)
    if (s.name === 'ImportStatement') {
      const [module] = modulesOf(s).modules
      if (Object.values(DEVICE_IMPORT).includes(plainText(s)) && ![...early].some((n) => BOARD_NAMES[module].has(n))) return true
      return modulesOf(s).modules.every((m) => had.has(m) && !early.has(m))
    }
    return !(s.name === 'AssignStatement' && /^\w+ = None$/.test(plainText(s)) && early.has(s.children[0].text))
  })
}

/** How often to try again with more of a program left as Python. */
const MOST_ROUNDS = 12

/** Parts of a program that are never a block, or a grey one, by themselves. */
const NO_BLOCK_OF_ITS_OWN = new Set(['ArgList', 'Body', 'ParamList', 'Script', 'AssignOp', 'UpdateOp', 'ArithOp', 'CompareOp', 'PropertyName'])

function parentsOf(root) {
  const out = new Map()
  const walk = (n) => n.children.forEach((c) => {
    out.set(c, n)
    walk(c)
  })
  walk(root)
  return out
}

/** Where the blocks' Python (`made`) says something else than the student's: same.js `differences`. */
function notSame(root, made, ctx) {
  const theirs = openingOf(root, ctx)
  const ours = openingOf(made, ctx)
  const found = differences(root, made, {
    alias: ctx.imported,
    own: ctx.own,
    texts: ctx.texts,
    matched: ctx.matched,
    spelled: ctx.spelled,
    used: (loop, name) => readOutsideLoops(root, name),
    skip: (s, isOurs) => leftOut(s, isOurs ? ours : theirs, ctx),
  })
  // The motors turned on at the start in one only.
  if (!theirs.enable !== !ours.enable) found.add(theirs.enable ?? root)
  return found
}

/** Whether a name is read anywhere but in a loop that gives it its value. */
function readOutsideLoops(node, name) {
  if (node.name === 'VariableName') return node.text === name
  if (node.name === 'ForStatement' && node.children[1]?.text === name) return node.children.slice(2, -1).some((c) => readOutsideLoops(c, name))
  return [...node.children, ...(node.inside ?? [])].some((c) => readOutsideLoops(c, name))
}

const plainText = (n) => n.text ?? n.children.map(plainText).join(' ')

const isEnable = (s) => s.name === 'ExpressionStatement' && /^motors \. enable \( True \)$/.test(plainText(s))

/**
 * The line that turns the motors on, as long as nothing before it has to do
 * with the motors: the blocks write it at the top, where it does the same.
 * One further on, or inside an `if`, stays where it is. Null for none.
 */
function firstEnable(root, ctx) {
  if (ctx.own.has('motors')) return null
  const reach = functionReach(root)
  for (const s of statementsOf(root)) {
    if (isEnable(s)) return s
    if (!functionName(s) && s.name !== 'ImportStatement' && reach(namesIn(s)).names.has('motors')) return null
  }
  return null
}

/** An import the blocks may write at the top wherever it was: of a module of the board's or Python's, and of names with no other meaning. */
function goesAnywhere(s, ctx) {
  const words = s.children.map((c) => c.text ?? c.name)
  const modules = words[0] === 'from' ? [words[1]] : s.children.filter((c, k) => c.name === 'VariableName' && [undefined, 'import', ','].includes(words[k - 1])).map((c) => c.text)
  const bound = new Set()
  binds(s, bound)
  return modules.every((m) => BLOCK_MODULES.has(m)) && ![...bound].some((n) => ctx.own.has(n))
}

/** The header the blocks write or leave out, and what is no code: nothing to compare (pythonToBlocks has its own care of it). */
function leftOut(s, opening, ctx) {
  if (s.name === 'ImportStatement') return opening.lines.has(s) || goesAnywhere(s, ctx)
  if (s.name === 'ScopeStatement') return plainText(s.children[0]) === 'global' && s.children.slice(1).every((c) => c.name !== 'VariableName' || ctx.assigned.has(c.text))
  if (s.name === 'ExpressionStatement') return s.children[0]?.name === 'String' || s === opening.enable
  if (s.name !== 'AssignStatement') return false
  if (isPinSetupLine(plainText(s).replace(/ ([.(),]) ?/g, '$1'))) return true
  return opening.lines.has(s)
}

/** What a program opens with: `lines`, its imports and `x = None`s before any other code, and `enable` (firstEnable). */
function openingOf(root, ctx) {
  const opening = { lines: new Set(), enable: firstEnable(root, ctx) }
  for (const s of statementsOf(root)) {
    if (s.name === 'ImportStatement' || isNone(s, ctx)) opening.lines.add(s)
    else if (s.name !== 'FunctionDefinition' && !leftOut(s, opening, ctx)) break
  }
  return opening
}

/** `x = None`, as the blocks write for each variable; not for a name an import gave a meaning before. */
const isNone = (s, ctx) => s.name === 'AssignStatement' && /^\w+ = None$/.test(plainText(s)) && !ctx.brought.has(s.children[0].text)

function asBlocks({ root, comments }, source, board, imports, asPython, most, enable = true) {
  const ctx = new Context(source, patterns(board), partsConvert())
  ctx.asPython = asPython
  ctx.root = root
  ctx.assigned = assignedNames(root)
  // Names the program gives a meaning of its own: a block never spells them its own way.
  ctx.own = new Set([...ctx.assigned, ...definedNames(root), ...boundNames({ children: statementsOf(root).filter((s) => s.name !== 'ImportStatement') }, { deep: true })])
  ctx.texts = textNames(root, ctx.own)
  ctx.brought = new Set() // the names its imports bring
  for (const s of statementsOf(root)) if (s.name === 'ImportStatement') binds(s, ctx.brought)
  const begins = enable ? firstEnable(root, ctx) : null
  const enabling = asPython.has(begins) ? null : begins // the line that turns the motors on, for the blocks to write
  ctx.lists = listNames(root)
  // `imports`: import lines the code runs with but does not hold (a CodeTrek
  // chunk, whose imports go at the top of the student's program).
  const outside = imports ? tree(imports).root : null
  ctx.imported = new Map([...(outside && !outside.error ? importedNames(statementsOf(outside), imports) : []), ...importedNames(statementsOf(root), source)])
  // (The outside imports count too: the same name imported twice is not one meaning.)
  const extra = outside && !outside.error ? [{ ...outside, src: imports }] : []
  for (const [name, full] of [...ctx.imported]) if (!aliasHolds(root, source, name, full, extra)) ctx.imported.delete(name)

  let top = statementsOf(root)
  // A docstring opening the program is the comment of its "on start", when a loaded part reads docstrings (`convert.docstring`).
  ctx.moduleDoc = top.length && !comments.some((c) => c.from < top[0].from && !HEADER_COMMENT(c.text)) ? ctx.docstring(top[0]) : null
  if (ctx.moduleDoc !== null) top = top.slice(1)
  // The header the blocks make: pulled out now, put back below if the
  // blocks do not make it again.
  const header = []
  const atTop = new Set() // the header lines before any code: the program's own top
  let seenCode = false
  top = top.filter((s) => {
    const text = ctx.text(s)
    const isHeader =
      (s.name === 'ImportStatement' && (!seenCode || goesAnywhere(s, ctx))) ||
      s === enabling ||
      (!seenCode && (isNone(s, ctx) || isPinSetupLine(text)))
    // (A docstring opening the program is not code: the imports after it are still at its top.)
    const docstring = !seenCode && s.name === 'ExpressionStatement' && /^[rRuU]?("""|'''|"|')[^]*\1$/.test(text)
    if (isHeader) header.push(s)
    else if (!docstring) seenCode = true
    if (isHeader && (!seenCode || s === enabling)) atTop.add(s)
    return !isHeader
  })
  // A CircuitPython pin the setup claims (`pin_LED = digitalio.DigitalInOut(board.LED)`) is the Pins blocks', not a variable.
  for (const s of header) {
    const m = /^((?:pin|adc)_\w+) = /.exec(ctx.text(s))
    if (m && isPinSetupLine(ctx.text(s))) ctx.assigned.delete(m[1])
  }

  // Functions the blocks can hold come out of the program, as Blockly puts
  // every function before the rest; any other `def` stays where it is.
  ctx.functions = functionsOf(top, ctx.assigned)
  const typed = keptFunctions(root)
  for (const s of top) if (asPython.has(s) || typed.has(functionName(s))) ctx.functions.delete(functionName(s))
  const defs = top.filter((s) => ctx.functions.has(functionName(s)))
  top = top.filter((s) => !defs.includes(s))

  let forever = null
  const last = top[top.length - 1]
  if (last && isForever(last) && !asPython.has(last)) {
    forever = last
    top = top.slice(0, -1)
  }

  const first = [...defs, ...top][0]
  const ours = comments.filter((c) => !(c.ownLine && HEADER_COMMENT(c.text) && (!first || c.from < first.from)))
  // Comments with no code after them are notes on the workspace, one for
  // each run of lines.
  const end = codeEnd(statementsOf(root))
  const loose = ours.filter((c) => c.ownLine && c.from >= end)
  ctx.loose = runs(loose)
  ctx.anchor(ours.filter((c) => !loose.includes(c)), [
    ...defs,
    ...top,
    ...(forever ? [forever] : []),
  ])

  const defBlocks = defs.map((s) => ctx.defBlock(s))
  const start = ctx.statements(top)
  const foreverBlock = forever ? ctx.foreverBlock(forever) : null

  // The header lines the blocks would not write again stay, in order, first.
  // A `from time import sleep` the blocks have no more need of goes: they
  // write `import time` and `time.sleep(...)` themselves (see importedNames).
  const built = ctx.state(defBlocks, start, foreverBlock)
  if (most < Infinity && costOf(built, most) > most) return { ok: false, tooMuch: true }
  const made = new Set(madeLines(built, board))
  const greyCode = ctx.greyCode([...defBlocks, ...start, foreverBlock])
  // Nothing here drives the motors, so no block writes the line that turns them on: it is one itself.
  if (enabling && !made.has('motors.enable(True)') && !/\bmotors\b/.test(greyCode)) return asBlocks({ root, comments }, source, board, imports, asPython, most, false)
  // `from colors import *` goes too where the blocks import CodeX or CodeAIR, which bring the colours.
  const coloursMade = made.has('from codex import *') || made.has('from codeair import *')
  // An import at the top that nothing uses yet (`import radio`, written before the code
  // that needs it) is still the student's: the blocks keep it and write it again.
  const stated = []
  const kept = header.filter((s) => {
    const line = ctx.text(s).replace(/\s+/g, ' ')
    if (made.has(line) || absorbed(ctx.text(s), made, greyCode) || (coloursMade && line === 'from colors import *')) return false
    if (!(atTop.has(s) && unneeded(line, made, greyCode))) return true
    // (The board's own `from codex import *` is the blocks' to write: alone, it is no blocks.)
    if (s.name === 'ImportStatement' && !covered(line, made) && !Object.values(DEVICE_IMPORT).includes(line.trim())) stated.push(line.trim())
    return false
  })
  // An import at the top the grey Python runs with goes with it, in each grey block's `data`,
  // and is written in the header again (blocks/basics.js); never a grey block of its own. Only
  // with no grey Python at all (`import utility` and blocks) does such a line stay a grey block,
  // and an import further down, among the code, stays where the student put it.
  const greys = greyBlocks([...defBlocks, ...start, foreverBlock])
  const carried = greys.length
    ? kept.filter((s) => atTop.has(s) && (s.name === 'ImportStatement' || ctx.text(s) === 'motors.enable(True)'))
    : []
  if (carried.length) {
    const lines = carried.map((s) => ctx.text(s).replace(/\s+/g, ' ').trim())
    for (const b of greys) b.data = JSON.stringify({ ...JSON.parse(b.data || '{}'), header: lines })
  }
  start.unshift(...kept.filter((s) => !carried.includes(s)).map((s) => ctx.grey(s)))
  ctx.stated = stated
  // A program that does not begin by turning its motors on keeps it so: the motor blocks would
  // write `motors.enable(True)`, and the robot would drive where the typed program did not.
  ctx.motorsAsTyped = made.has('motors.enable(True)') && !enabling
  return {
    ctx,
    ok: true,
    state: ctx.state(defBlocks, start, foreverBlock),
    targetId: board,
    pythonLines: ctx.greyLines([...defBlocks, ...start, foreverBlock]),
  }
}

/**
 * Names a program imports from a module by name: `from time import sleep` (or
 * `sleep as wait`) makes `sleep` mean `time.sleep`, so `sleep(1)` is the block
 * that writes `time.sleep(1)`. Only imports at the top level, and only names
 * the program never assigns or defines itself. Map: local name -> 'module.name'.
 */
function importedNames(stmts, source) {
  const out = new Map()
  for (const s of stmts) {
    if (s.name !== 'ImportStatement') continue
    const m = /^from\s+([A-Za-z_][\w.]*)\s+import\s+\(?([^()*]+)\)?\s*$/s.exec(source.slice(s.from, s.to).replace(/#[^\n]*/g, ''))
    if (!m) continue
    for (const part of m[2].split(',')) {
      const n = /^\s*([A-Za-z_]\w*)(?:\s+as\s+([A-Za-z_]\w*))?\s*$/.exec(part)
      if (n) out.set(n[2] || n[1], `${m[1]}.${n[1]}`)
    }
  }
  return out
}

/**
 * Whether `sleep` (imported as `time.sleep`) can be read as `time.sleep`
 * everywhere: apart from import lines, the program only ever calls `sleep`
 * (no assignment, parameter, def, class, loop variable, `as`, or use as a
 * value, in any scope), no other import binds it, and the program never
 * binds `time` itself (a variable named `time` would hide the `import time`
 * the blocks write). Whatever is not plainly one of these keeps its Python.
 */
function aliasHolds(root, source, name, full, extra = []) {
  const module = full.split('.')[0]
  let ok = true
  let bindings = 0
  const walk = (node, parent, src) => {
    if (!ok) return
    if (node.name === 'ImportStatement') {
      const text = src.slice(node.from, node.to).replace(/#[^\n]*/g, '').replace(/\s+/g, ' ').trim()
      const names = (node.children || []).filter((c) => c.name === 'VariableName').map((c) => c.text)
      if (names.includes(name)) bindings++
      // `import time` or `from time import ...` leave the module's name as it is; anything else naming it does not.
      if (names.includes(module) && !new RegExp(`^(import ${module}|from ${module}(\\.[\\w.]+)? import .*)$`).test(text)) ok = false
      if (/^import /.test(text) && names.includes(name)) ok = false
      return
    }
    // `time.sleep = ...` or `del time.sleep`: then `sleep` and `time.sleep` part ways.
    if ((node.name === 'AssignStatement' || node.name === 'UpdateStatement' || node.name === 'DeleteStatement') && targetsModule(node, module)) {
      ok = false
      return
    }
    if (node.name === 'VariableName') {
      const callee = parent?.name === 'CallExpression' && parent.children[0] === node
      const object = parent?.name === 'MemberExpression' && parent.children[0] === node
      if (node.text === name && !callee) ok = false
      if (node.text === module && !object) ok = false
      return
    }
    for (const c of [...(node.children || []), ...(node.inside || [])]) walk(c, node, src)
  }
  walk(root, null, source)
  for (const e of extra) walk(e, null, e.src)
  return ok && bindings <= 1
}

/** Whether a statement assigns to, or deletes, something of `module` (`time.sleep = print`). */
function targetsModule(s, module) {
  const op = s.children.findIndex((c) => c.name === 'AssignOp' || c.name === 'UpdateOp')
  const targets = s.name === 'DeleteStatement' ? s.children : s.children.slice(0, op < 0 ? 0 : op)
  const holds = (n) => (n.name === 'MemberExpression' && n.children[0]?.name === 'VariableName' && n.children[0].text === module) || (n.children || []).some(holds)
  return targets.some(holds)
}

/**
 * A `from M import a, b` line the blocks have taken over: they import M
 * themselves (`import M` is among the lines they make), and no Python left
 * grey uses a or b, so nothing needs the line any more.
 */
function absorbed(line, made, greyCode) {
  const m = /^from\s+([A-Za-z_][\w.]*)\s+import\s+\(?([^()*]+?)\)?$/s.exec(line.replace(/\s+/g, ' ').trim())
  if (!m || !made.has(`import ${m[1]}`)) return false
  const names = m[2].split(',').map((p) => p.trim().split(/\s+as\s+/).pop())
  return names.every((n) => /^[A-Za-z_]\w*$/.test(n) && !new RegExp(`\\b${n}\\b`).test(greyCode))
}

/**
 * Modules the blocks import themselves, whenever they need one: importing one
 * does nothing else a program can see, so a line of them no Python left grey
 * uses can go. (A student's own module, `import utility`, is not one: no block
 * writes it, and it stays.)
 */
const BLOCK_MODULES = new Set([
  'codex', 'botcore', 'codeair', 'colors', 'flight', 'songplayer', 'radio',
  'time', 'random', 'math', 'machine', 'board', 'digitalio', 'analogio',
])

/**
 * A header line nothing needs once the blocks are made: an import of a module
 * the blocks write themselves that no Python left grey uses (a program of
 * nothing but `from codex import *` is no blocks at all, and the blocks bring
 * the import back as soon as one needs it); `from botcore import leds` where
 * the blocks import all of botcore.
 */
function unneeded(line, made, greyCode) {
  const uses = (name) => new RegExp(`\\b${name}\\b`).test(greyCode)
  const star = /^from ([A-Za-z_]\w*) import \*$/.exec(line)
  if (star) return BLOCK_MODULES.has(star[1]) && !greyCode.trim()
  const plain = /^import ([A-Za-z_]\w*(?:, ?[A-Za-z_]\w*)*)$/.exec(line)
  if (plain) return plain[1].split(',').map((n) => n.trim()).every((n) => BLOCK_MODULES.has(n) && !uses(n))
  const from = /^from ([A-Za-z_]\w*) import \(?([^()*]+?)\)?$/.exec(line)
  if (!from || !BLOCK_MODULES.has(from[1])) return false
  const parts = from[2].split(',').map((p) => p.trim()).filter(Boolean)
  if (!parts.every((p) => /^[A-Za-z_]\w*(?: as [A-Za-z_]\w*)?$/.test(p))) return false
  // The whole device module is imported already: its names come with it, under their own names.
  const whole = `from ${from[1]} import *`
  if (Object.values(DEVICE_IMPORT).includes(whole) && made.has(whole) && parts.every((p) => !p.includes(' as '))) return true
  return parts.every((p) => !uses(p.split(' as ').pop()))
}

/**
 * An import whose names the blocks' own imports bring already: `from botcore
 * import leds` where the blocks import all of botcore. Nothing is lost leaving
 * it out.
 */
function covered(line, made) {
  const from = /^from ([A-Za-z_]\w*) import (?!\*)/.exec(line)
  // (`from botcore import leds as L` names something the star import does not: it stays.)
  return !!from && !/\bas\b/.test(line.slice(from[0].length)) && made.has(`from ${from[1]} import *`)
}

/** Every grey Python block among these blocks and the blocks in them. */
function greyBlocks(blocks) {
  const out = []
  const walk = (b) => {
    if (!b) return
    if (b.type === 'ocb_python' || b.type === 'ocb_python_value') out.push(b)
    for (const input of Object.values(b.inputs || {})) walk(input.block)
    walk(b.next?.block)
  }
  blocks.forEach(walk)
  return out
}

/** Where the last statement's code ends (a body's last statement, in turn). */
function codeEnd(stmts) {
  const s = stmts.at(-1)
  if (!s) return 0
  const body = s.children.filter((c) => c.name === 'Body').pop()
  return body ? Math.max(body.from, codeEnd(statementsOf(body))) : s.to
}

/** Comments on lines one after another, each run as one text. */
function runs(comments) {
  const out = []
  let line = -1
  for (const c of comments) {
    if (c.line === line + 1 && out.length) out[out.length - 1] += `\n${c.text}`
    else out.push(c.text)
    line = c.line
  }
  return out
}

/** A `def`'s name, or null for any other statement. */
function functionName(s) {
  return s.name === 'FunctionDefinition' && s.children[1]?.name === 'VariableName' ? s.children[1].text : null
}

/**
 * The top-level functions the function blocks can hold, by their Python
 * name: { name, params, returns }. One can when it is a plain `def` (no
 * decorator, default, `*args` or type), and when Blockly, writing the block's
 * Python, gives it and its parameters the same names again: a block's name
 * is the Python one with spaces for underscores ("blink twice"), and Blockly
 * renames a function that would clash with a variable, another function or
 * a word Python keeps.
 */
function functionsOf(top, variables) {
  const defs = top.filter((s) => functionName(s))
  const count = {}
  for (const s of defs) count[functionName(s)] = (count[functionName(s)] || 0) + 1
  const names = new Blockly.Names(pythonGenerator.RESERVED_WORDS_)
  for (const v of [...variables].sort()) names.getName(v, Blockly.Names.NameType.DEVELOPER_VARIABLE)
  const out = new Map()
  for (const s of defs) {
    const py = functionName(s)
    const [, , list, body, more] = s.children
    if (count[py] > 1 || list?.name !== 'ParamList' || body?.name !== 'Body' || more) continue
    const inner = list.children.filter((c) => c.name !== '(' && c.name !== ')' && c.name !== ',')
    if (inner.some((c) => c.name !== 'VariableName')) continue
    const params = inner.map((c) => c.text)
    if (new Set(params).size !== params.length) continue
    if (params.some((p) => names.getName(p, Blockly.Names.NameType.DEVELOPER_VARIABLE) !== p)) continue
    const name = py.replace(/(?<=[A-Za-z0-9])_(?=[A-Za-z0-9])/g, ' ')
    if (names.getName(name, Blockly.Names.NameType.PROCEDURE) !== py) continue
    const end = statementsOf(body).at(-1)
    const returns = end?.name === 'ReturnStatement' && end.children.length === 2
    out.set(py, { name, params, returns })
  }
  return out
}

/** The names a target gives a value: `x`, `x, y`, `[a, *b]`; not `x[0]` nor `x.y`. */
function targetNames(node, out) {
  if (node.name === 'VariableName') out.add(node.text)
  else if (!['MemberExpression', 'CallExpression'].includes(node.name)) node.children.forEach((c) => targetNames(c, out))
}

/** Where a scope of its own begins, whose names are not those around it. */
const OWN_SCOPE = new Set(['FunctionDefinition', 'ClassDefinition', 'LambdaExpression'])
const isComprehension = (n) => /Comprehension/.test(n.name)

/** What this node itself binds, however Python lets it: assigned, looped over, `as`, imported, defined, `:=`. */
function binds(node, out) {
  const kids = node.children
  const after = (word) => kids.forEach((c, k) => word === (c.text ?? c.name) && kids[k + 1] && targetNames(kids[k + 1], out))
  const op = kids.findLastIndex((c) => c.name === 'AssignOp' || c.name === 'UpdateOp')
  if (node.name === 'AssignStatement' || node.name === 'UpdateStatement') kids.slice(0, Math.max(op, 0)).forEach((c) => c.name !== 'TypeDef' && targetNames(c, out))
  else if (node.name === 'DeleteStatement') kids.forEach((c) => targetNames(c, out))
  else if (node.name === 'NamedExpression') targetNames(kids[0], out)
  else if (node.name === 'ForStatement') kids.slice(1, kids.findIndex((c) => (c.text ?? c.name) === 'in')).forEach((c) => targetNames(c, out))
  else if (node.name === 'WithStatement' || node.name === 'TryStatement') after('as')
  else if (node.name === 'FunctionDefinition' || node.name === 'ClassDefinition') kids.filter((c) => c.name === 'VariableName').slice(0, 1).forEach((c) => out.add(c.text))
  else if (/Pattern$/.test(node.name)) kids.forEach((c) => c.name === 'VariableName' && out.add(c.text))
  else if (node.name === 'ImportStatement') {
    const words = kids.map((c) => c.text ?? c.name)
    const from = words[0] === 'from' ? words.indexOf('import') : 0
    for (let k = from + 1; k < kids.length; k++) {
      if (kids[k].name !== 'VariableName' || words[k - 1] === '.' || words[k + 1] === 'as') continue
      out.add(words[k])
    }
  }
}

/** The names bound under a node in its own scope; `deep`: in the scopes inside it too. */
function boundNames(node, { deep = false } = {}, out = new Set()) {
  const walk = (n) => {
    if (!isComprehension(n)) binds(n, out)
    if (!deep && OWN_SCOPE.has(n.name)) return
    n.children.forEach(walk)
  }
  node.children.forEach(walk)
  return out
}

/** The names under a node, those in an f-string's braces too. */
function namesIn(node, out = new Set()) {
  everyNode(node, (n) => n.name === 'VariableName' && out.add(n.text))
  return out
}

/** Python's own names, there from the start. */
const BUILT_IN = new Set(
  ('abs all any ascii bin bool bytearray bytes callable chr classmethod compile complex const delattr dict dir divmod enumerate eval exec exit filter ' +
    'float format frozenset getattr globals hasattr hash help hex id input int isinstance issubclass iter len list locals map max memoryview ' +
    'min next object oct open ord pow print property quit range repr reversed round set setattr slice sorted staticmethod str sum super tuple type ' +
    'vars zip Ellipsis NotImplemented __name__ __file__ __import__ __debug__ __doc__ _ ' +
    'BaseException Exception ArithmeticError AssertionError AttributeError BufferError EOFError GeneratorExit ImportError IndentationError ' +
    'IndexError KeyError KeyboardInterrupt LookupError MemoryError ModuleNotFoundError NameError NotImplementedError OSError IOError OverflowError ' +
    'RecursionError ReferenceError RuntimeError StopAsyncIteration StopIteration SyntaxError SystemExit TimeoutError TypeError UnboundLocalError ' +
    'UnicodeError ValueError Warning ZeroDivisionError').split(' '),
)

/** The names a program may read where they have no value: never set, not imported, or not by then. */
function namesReadEarly(root, imports) {
  const functions = new Map()
  for (const s of statementsOf(root)) if (functionName(s)) functions.set(functionName(s), [...(functions.get(functionName(s)) ?? []), s])
  const own = new Set([...namesIn(root)].filter((n) => !BUILT_IN.has(n)))
  for (const n of boundNames(root, { deep: true })) if (!functions.has(n)) own.add(n)
  const outside = imports ? tree(imports).root : null
  const { soon } = flow({ name: '', children: [...(outside && !outside.error ? statementsOf(outside) : []), ...statementsOf(root)] }, own, functions)
  // One that is never set, nor any the blocks could bring, stops the program as blocks too.
  const bound = boundNames(root, { deep: true })
  everyNode(root, (n) => (n.name === 'ScopeStatement' || n.name === 'ParamList') && namesIn(n, bound))
  const brought = (n) => n in OWN_MODULE || WITH_THE_BOARD.has(n) || Object.values(BOARD_NAMES).some((names) => names.has(n))
  // (One used before its `def` is keptFunctions' to see to.)
  return new Set([...soon].filter((n) => !functions.has(n) && (bound.has(n) || brought(n))))
}

/**
 * The code followed the way it runs. `soon`: which of the names `own` may be
 * read before they have a value; what only some ways through the code set
 * counts as not set. `functions`: name -> its `def`s, followed where they are used.
 */
function flow(body, own, functions = new Map()) {
  const soon = new Set()
  let has = new Set() // the names sure to have a value here
  let hidden = new Set() // the names of the function we are in: not the program's
  let loops = [] // how each loop around is left, or goes round again
  let returns = []
  const followed = new Map()
  const inside = new Set()
  const both = (sets) => (sets.length ? new Set([...sets[0]].filter((n) => sets.every((s) => s.has(n)))) : new Set(own)) // (none: the code never gets there)
  const set = (names) => { has = new Set(has); names.forEach((n) => !hidden.has(n) && has.add(n)) }
  const read = (name) => {
    if (hidden.has(name)) return
    if (own.has(name) && !has.has(name)) soon.add(name)
    if (functions.has(name)) call(name)
  }
  const call = (name) => {
    if (inside.has(name)) return
    const known = followed.get(name)?.find((f) => [...f.from].every((n) => has.has(n)))
    if (known) return set(known.to)
    const from = has
    const around = [hidden, loops, returns]
    const ends = []
    inside.add(name)
    for (const def of functions.get(name)) {
      const code = def.children.find((c) => c.name === 'Body')
      const list = def.children.find((c) => c.name === 'ParamList')
      const globals = new Set()
      everyNode(code, (n) => n.name === 'ScopeStatement' && n.children.forEach((c) => c.name === 'VariableName' && globals.add(c.text)))
      hidden = new Set([...boundNames(code)].filter((n) => !globals.has(n)))
      if (list) namesIn(list, hidden)
      ;[has, loops, returns] = [new Set(from), [], []]
      walk(code)
      ends.push(both([...returns, has]))
    }
    inside.delete(name)
    ;[hidden, loops, returns] = around
    has = new Set([...from, ...both(ends)])
    followed.set(name, [...(followed.get(name) ?? []), { from, to: has }])
  }
  const target = (n) => {
    if (n.name === 'VariableName') return
    if (n.name === 'MemberExpression') return walk(n)
    n.children.forEach(target)
  }
  /** Code that runs later, or has names of its own: what it reads from around it. */
  const later = (n, but) => namesIn(n).forEach((name) => !but.has(name) && read(name))
  const nonempty = (n) => {
    if (n?.name === 'ArrayExpression' || n?.name === 'TupleExpression') return n.children.length > 2
    if (n?.name === 'String') return !/^\w*(''|"")$/.test(n.text)
    const args = n?.name === 'CallExpression' && n.children[0].text === 'range' && !own.has('range') ? n.children[1].children.filter((c) => !['(', ')', ','].includes(c.name)) : []
    if (!args.length || args.length > 2 || args.some((c) => c.name !== 'Number' || !/^\d+$/.test(c.text))) return false
    return args.length === 1 ? Number(args[0].text) > 0 : Number(args[1].text) > Number(args[0].text)
  }
  const branch = (from, code, given = []) => {
    has = new Set(from)
    set(given)
    walk(code)
    return has
  }
  const walk = (n) => {
    const kids = n.children
    const word = (c) => c.text ?? c.name
    if (n.name === 'VariableName') return read(n.text)
    if (n.name === 'ScopeStatement') return
    if (n.name === 'ImportStatement') {
      const given = new Set()
      binds(n, given)
      const { modules, star } = modulesOf(n)
      if (star) for (const name of own) if (!(name in OWN_MODULE) || OWN_MODULE[name] === modules[0]) given.add(name)
      return set(given)
    }
    if (n.name === 'FunctionDefinition' || n.name === 'ClassDefinition' || n.name === 'LambdaExpression') {
      const given = new Set()
      binds(n, given)
      const ownNames = boundNames(n, { deep: true })
      everyNode(n, (c) => c.name === 'ParamList' && namesIn(c, ownNames))
      if (!(functions.get(functionName(n)) ?? []).includes(n)) later(n, new Set([...ownNames, ...given]))
      else kids.filter((c) => c.name === 'ParamList').forEach((list) => list.children.forEach((c, k) => list.children[k - 1]?.name === 'AssignOp' && walk(c)))
      return set(given)
    }
    if (isComprehension(n)) {
      const given = new Set()
      kids.forEach((c, k) => word(kids[k - 1] ?? c) === 'for' && targetNames(c, given))
      everyNode(n, (c) => c !== n && isComprehension(c) && c.children.forEach((d, k) => word(c.children[k - 1] ?? d) === 'for' && targetNames(d, given)))
      return later(n, given)
    }
    if (n.name === 'ArgList') return kids.forEach((c, k) => kids[k + 1]?.name !== 'AssignOp' && walk(c))
    if (['ReturnStatement', 'RaiseStatement', 'BreakStatement', 'ContinueStatement'].includes(n.name)) {
      kids.forEach(walk)
      if (n.name === 'ReturnStatement') returns.push(has)
      if (n.name === 'BreakStatement') loops.at(-1)?.breaks.push(has)
      if (n.name === 'ContinueStatement') loops.at(-1)?.again.push(has)
      has = new Set(own)
      return
    }
    if (n.name === 'IfStatement') {
      const ends = []
      let rest = has // where every condition so far was not so
      for (const c of kids) {
        if (c.name === 'Body') {
          const other = word(kids[kids.indexOf(c) - 1]) === 'else'
          ends.push(branch(rest, c))
          if (other) rest = null
          has = rest ?? has
        } else {
          walk(c)
          rest = has
        }
      }
      has = both(rest ? [...ends, rest] : ends)
      return
    }
    if (n.name === 'WhileStatement' || n.name === 'ForStatement') {
      const bodies = kids.filter((c) => c.name === 'Body')
      const given = new Set()
      binds(n, given)
      const at = kids.findIndex((c) => word(c) === 'in')
      kids.slice(1, kids.indexOf(bodies[0])).forEach((c, k) => (n.name === 'ForStatement' && k + 1 < at ? target(c) : walk(c)))
      const before = has
      loops.push({ breaks: [], again: [] })
      const end = branch(before, bodies[0], given)
      const { breaks, again } = loops.pop()
      const forever = n.name === 'WhileStatement' && kids[1].text === 'True'
      let after = before
      if (forever) after = both(breaks)
      else if (n.name === 'ForStatement' && nonempty(kids[at + 1])) after = both([...breaks, ...again, end])
      has = after
      if (bodies[1]) {
        branch(before, bodies[1])
        has = after
      }
      return
    }
    if (n.name === 'TryStatement') {
      const before = has
      let tried = before
      const ends = []
      let from = 0
      kids.forEach((c, k) => {
        if (c.name !== 'Body') return
        const head = kids.slice(from, k)
        from = k + 1
        const kind = word(head[0])
        if (kind === 'try') tried = branch(before, c)
        else if (kind === 'else') tried = branch(tried, c)
        else if (kind === 'finally') {
          const now = both([tried, ...ends])
          const done = branch(before, c)
          tried = new Set([...now, ...done])
          ends.length = 0
        } else {
          has = before
          const as = head.findIndex((h) => word(h) === 'as')
          head.slice(1, as < 0 ? undefined : as).forEach(walk)
          const given = new Set()
          if (as >= 0) targetNames(head[as + 1], given)
          const done = new Set(branch(before, c, given))
          given.forEach((name) => !before.has(name) && done.delete(name)) // (Python takes the name away again)
          ends.push(done)
        }
      })
      has = both([tried, ...ends])
      return
    }
    const given = new Set()
    if (n.name === 'DeleteStatement') return kids.forEach(walk)
    binds(n, given)
    if (n.name === 'AssignStatement') {
      const op = kids.findLastIndex((c) => c.name === 'AssignOp')
      kids.slice(op + 1).forEach((c) => c.name !== 'TypeDef' && op >= 0 && walk(c))
      kids.slice(0, Math.max(op, 0)).forEach((c) => c.name !== 'TypeDef' && target(c))
      return set(given)
    }
    if (n.name === 'WithStatement') {
      kids.forEach((c, k) => {
        if (c.name === 'Body') set(given)
        if (word(kids[k - 1] ?? c) !== 'as') walk(c)
      })
      return
    }
    if (n.name === 'NamedExpression') {
      walk(kids.at(-1))
      return set(given)
    }
    if (kids.some((c) => c.name === 'Body') && n.name !== 'Body') {
      // (`match`, and whatever else has code of its own: none of it is sure to run.)
      const before = has
      later({ name: '', children: kids.filter((c) => c.name !== 'Body') }, given)
      kids.filter((c) => c.name === 'Body').forEach((c) => branch(before, c, boundNames(n)))
      has = before
      return
    }
    // `a and b`: b may not run.
    if (n.name === 'BinaryExpression' && ['and', 'or'].includes(word(kids[1]))) {
      walk(kids[0])
      const first = has
      walk(kids[2])
      has = first
      return
    }
    kids.forEach(walk)
    for (const c of n.inside ?? []) walk(c)
    set(given)
  }
  walk(body)
  return { soon }
}

/** The program's own functions at its top level, and what each reaches: every one it may call, in turn. */
function functionReach(root) {
  const defs = statementsOf(root).filter(functionName)
  const seen = new Map(defs.map((s) => [functionName(s), new Set()]))
  for (const s of defs) namesIn({ children: s.children.slice(2) , name: '' }, seen.get(functionName(s)))
  return (names, out = new Set()) => {
    const left = [...names]
    while (left.length) {
      const n = left.pop()
      if (!seen.has(n) || out.has(n)) continue
      out.add(n)
      left.push(...seen.get(n))
    }
    return { functions: out, names: new Set([...names, ...[...out].flatMap((n) => [...seen.get(n)])]) }
  }
}

/**
 * The functions that must stay as they were typed. Blocks have one kind of
 * variable, the whole program's: a function that sets its own `x` would set
 * that of another part of the program that reads `x`, or of a function that
 * calls it. (Else it makes no difference, and the function is a block.) And
 * Blockly writes every function first: one used before its `def` stops the
 * typed program, and would not stop the blocks'.
 */
function keptFunctions(root) {
  const top = statementsOf(root)
  const defs = top.filter(functionName)
  const reach = functionReach(root)
  const all = defs.map((s) => {
    const body = s.children.find((c) => c.name === 'Body') ?? s
    const globals = new Set()
    let holds = false // a function, a class or a generator, which keep a variable for later
    everyNode(body, (n) => {
      if (n.name === 'ScopeStatement') n.children.forEach((c) => c.name === 'VariableName' && globals.add(c.text))
      if (OWN_SCOPE.has(n.name) || n.name === 'YieldExpression' || n.name === 'YieldStatement') holds = true
    })
    const params = new Set(s.children.find((c) => c.name === 'ParamList')?.children.filter((c) => c.name === 'VariableName').map((c) => c.text))
    const own = new Set([...boundNames(body)].filter((n) => !globals.has(n) && !params.has(n)))
    const seen = namesIn(body)
    return { name: functionName(s), own, seen, outer: new Set([...seen].filter((n) => !params.has(n) && !own.has(n))), holds, soon: flow(body, own).soon.size > 0 }
  })
  const rest = { name: '', children: top.filter((s) => !functionName(s) && s.name !== 'ImportStatement') }
  const seenThere = readNames(rest)
  // Names with one meaning for the whole program: its functions, classes and imports.
  const defined = new Set(all.map((f) => f.name))
  for (const s of top) if (s.name === 'ImportStatement' || s.name === 'ClassDefinition') binds(s, defined)
  // A function handed on by its name (`each(blink, 3)`, `[go, stop]`) may be called from anywhere.
  const handed = new Set()
  everyNode(root, (n, parent) => {
    if (n.name === 'VariableName' && parent?.name !== 'FunctionDefinition' && !(parent?.name === 'CallExpression' && parent.children[0] === n)) handed.add(n.text)
  })
  const out = new Set()
  const by = new Map(all.map((f) => [f.name, f]))
  for (const f of all) {
    const others = all.filter((g) => g !== f)
    if (f.soon || (f.holds && f.own.size)) out.add(f.name)
    for (const n of f.own) {
      if (seenThere.has(n) || defined.has(n) || others.some((g) => g.outer.has(n))) out.add(f.name)
      if (handed.has(f.name) && others.some((g) => g.own.has(n))) out.add(f.name)
    }
    // Two that share a name, one calling the other (or itself).
    for (const n of reach(f.seen).functions) if ([...by.get(n).own].some((v) => f.own.has(v))) out.add(n)
  }
  // Used before it is there.
  const before = new Set()
  for (const s of top) {
    const name = functionName(s)
    if (!name) reach(namesIn(s)).functions.forEach((n) => before.add(n))
    else if (before.has(name)) out.add(name)
  }
  return out
}

/** Names read anywhere under a node: not only given a value. */
function readNames(node, names = new Set()) {
  let skip = null
  if (node.name === 'AssignStatement' && node.children[0]?.name === 'VariableName') skip = node.children[0]
  if (node.name === 'ForStatement') skip = node.children[1]
  if (node.name === 'VariableName') names.add(node.text)
  for (const c of [...node.children, ...(node.inside ?? [])]) if (c !== skip) readNames(c, names)
  return names
}

/** Variables, and parameters, the program only ever gives text, everywhere it gives them a value. */
function textNames(root, own) {
  const values = new Map() // name -> the values it is given; null for one that cannot be told
  const give = (name, value) => values.set(name, [...(values.get(name) ?? []), value])
  const calls = new Map()
  const handed = new Set()
  const defs = new Map()
  everyNode(root, (n, parent) => {
    if (n.name === 'CallExpression' && n.children[0].name === 'VariableName') calls.set(n.children[0].text, [...(calls.get(n.children[0].text) ?? []), n])
    else if (n.name === 'VariableName' && parent?.name !== 'FunctionDefinition' && !(parent?.name === 'CallExpression' && parent.children[0] === n)) handed.add(n.text)
    if (n.name === 'FunctionDefinition') defs.set(functionName(n), defs.has(functionName(n)) ? null : n)
  })
  const top = new Set(statementsOf(root))
  everyNode(root, (n, parent) => {
    const [first, op, value, more] = n.children
    if (n.name === 'AssignStatement' && first?.name === 'VariableName' && op?.name === 'AssignOp' && !more) return give(first.text, value)
    if (n.name === 'UpdateStatement' && first?.name === 'VariableName' && ['+=', '*='].includes(op.text)) return // (text stays text)
    if (n.name === 'ForStatement' && first && n.children[1]?.name === 'VariableName') {
      const over = n.children[3]
      if (over?.name === 'String') return give(n.children[1].text, over)
      if (['ArrayExpression', 'TupleExpression'].includes(over?.name)) return over.children.forEach((c) => !['[', ']', '(', ')', ','].includes(c.name) && give(n.children[1].text, c))
    }
    if (n.name === 'ParamList') {
      const name = functionName(parent)
      const plain = name && top.has(parent) && defs.get(name) && !handed.has(name) && n.children.every((c) => ['(', ')', ',', 'VariableName'].includes(c.name))
      const params = n.children.filter((c) => c.name === 'VariableName').map((c) => c.text)
      const args = plain ? (calls.get(name) ?? []).map((c) => callArgs(c, name)) : [null]
      return params.forEach((p, k) => args.forEach((list) => give(p, list?.length === params.length ? list[k] : null)))
    }
    const given = new Set()
    binds(n, given)
    given.forEach((name) => give(name, null))
  })
  // (`max` is Python's own until the program gives it a value.)
  const texts = new Set([...values.keys()].filter((n) => !BUILT_IN.has(n)))
  for (let before = -1; before !== texts.size; ) {
    before = texts.size
    for (const name of [...texts]) if (!values.get(name).every((v) => v && surelyText(v, { texts, own }))) texts.delete(name)
  }
  return texts
}

/** The board a program's own import names, if any. */
function boardOf(source) {
  for (const [id, line] of Object.entries(DEVICE_IMPORT)) {
    if (new RegExp(`^${line.replace(/[*]/g, '\\*')}\\s*$`, 'm').test(source)) return id
  }
  return null
}

/** Names given a value anywhere: `x = ...`, `x += ...`, `for x in ...`. */
function assignedNames(node, names = new Set()) {
  const first = node.children?.[0]
  if ((node.name === 'AssignStatement' || node.name === 'UpdateStatement') && first?.name === 'VariableName') {
    names.add(first.text)
    // `x, y = ...`: each name.
    const op = node.children.findIndex((c) => c.name === 'AssignOp')
    for (const c of node.children.slice(1, op < 0 ? 1 : op)) if (c.name === 'VariableName') names.add(c.text)
  }
  if (node.name === 'ForStatement' && node.children[1]?.name === 'VariableName') names.add(node.children[1].text)
  // A function's parameters are variables too, as Blockly has them.
  if (node.name === 'ParamList') for (const c of node.children) if (c.name === 'VariableName') names.add(c.text)
  for (const c of node.children || []) assignedNames(c, names)
  return names
}

/** Names a `def` or `class` anywhere in the program defines. */
function definedNames(node, names = new Set()) {
  if ((node.name === 'FunctionDefinition' || node.name === 'ClassDefinition') && node.children[1]?.name === 'VariableName') {
    names.add(node.children[1].text)
  }
  for (const c of node.children || []) definedNames(c, names)
  return names
}

/** Variables the program sets to a list (`x = [...]`), whose `len(x)` is a list's length. */
function listNames(node, names = new Set()) {
  const [first, , value] = node.children || []
  if (node.name === 'AssignStatement' && first?.name === 'VariableName' && unwrap(value || {}).name === 'ArrayExpression') {
    names.add(first.text)
  }
  for (const c of node.children || []) listNames(c, names)
  return names
}

/** `while True:` with no `break` of its own. */
function isForever(s) {
  if (s.name !== 'WhileStatement') return false
  const cond = s.children.find((c) => c.name !== 'while' && c.name !== 'Body')
  if (!cond || cond.name !== 'Boolean' || cond.text !== 'True') return false
  const body = s.children.find((c) => c.name === 'Body')
  return !hasOwnBreak(body)
}

function hasOwnBreak(node) {
  for (const c of node.children || []) {
    if (c.name === 'BreakStatement') return true
    if (c.name === 'WhileStatement' || c.name === 'ForStatement' || c.name === 'FunctionDefinition') continue
    if (hasOwnBreak(c)) return true
  }
  return false
}

/** The lines of Python a workspace state makes, spaces collapsed. */
function madeLines(state, board) {
  return settledPython(state, board)
    .split('\n')
    .map((l) => l.trim().replace(/\s+/g, ' '))
}

class Context {
  constructor(source, pats, parts = []) {
    this.source = source
    this.pats = pats
    this.parts = parts // the loaded parts' `convert` (partsConvert)
    this.variables = new Map()
    this.notes = new Map() // statement node -> [comment]
    this.assigned = new Set() // names the program gives a value: its variables
    this.own = new Set() // those and the names it defines (def, class)
    this.lists = new Set() // of those, the ones set to a list
    this.functions = new Map() // Python name -> { name, params, returns }: functionsOf
    this.fn = null // the function whose body is being made into blocks
    this.loose = [] // comments with no code after them: workspace notes
    this.asPython = new Set() // nodes that stay Python: no block says the same (pythonToBlocks)
    this.matched = new Set() // the argument lists a block's own rules for them fit (matchArgs)
    this.spelled = new Map() // a number -> the name its block writes for it (`BTN_0` for 0)
    this.greyAt = new WeakMap() // a grey Python block -> the code it holds
  }

  text(node) {
    return this.source.slice(node.from, node.to).trim()
  }

  // ------------------------------------------------------------ comments

  /** Give each comment the statement it belongs to. */
  anchor(comments, top) {
    const all = []
    const walk = (stmts) => {
      for (const s of stmts) {
        const body = s.children.find((c) => c.name === 'Body')
        all.push({ s, first: lineAt(this.source, s.from), last: lineAt(this.source, body ? body.from : s.to) })
        for (const c of s.children) if (c.name === 'Body') walk(statementsOf(c))
      }
    }
    walk(top)
    for (const c of comments) {
      let home = null
      if (!c.ownLine) home = all.filter((a) => a.first <= c.line && c.line <= a.last).pop()
      home ||= all.find((a) => a.s.from > c.from) || all.filter((a) => a.s.from < c.from).pop()
      if (!home) continue
      if (!this.notes.has(home.s)) this.notes.set(home.s, [])
      this.notes.get(home.s).push(c)
    }
  }

  /** The comments that start between these two places in the source. */
  commentsIn(from, to) {
    return [...this.notes.values()].flat().filter((c) => c.from >= from && c.from < to)
  }

  /** Whether a statement's line ends with this comment. */
  endComment(s, text) {
    return (this.notes.get(s) || []).some((c) => !c.ownLine && c.text === text)
  }

  /** The code of the grey Python blocks in a block's slots. */
  greyIn(block) {
    const code = this.greyAt.get(block)
    return [...(code ? [code] : []), ...Object.values(block.inputs || {}).flatMap((i) => (i.block ? this.greyIn(i.block) : []))]
  }

  /**
   * Put the comments of these statements on their block (less a pattern's
   * own end-of-line comment). Comments above come first; one that ends the
   * block's first line is the comment's last line, and the block keeps it to
   * write back at the end of that line.
   */
  note(block, stmts, own = null) {
    const above = []
    const ends = []
    const kept = this.greyIn(block) // (a comment inside one is in it already)
    for (const s of stmts) {
      for (const c of this.notes.get(s) || []) {
        if (own !== null && !c.ownLine && c.text === own) continue
        if (kept.some((u) => u.from <= c.from && c.from < u.to)) continue
        ;(c.ownLine ? above : ends).push(c)
      }
    }
    if (!above.length && !ends.length) return
    const firstLine = lineAt(this.source, stmts[0].from)
    const end = ends.length === 1 && ends[0].line === firstLine ? ends[0] : null
    const texts = end ? [...above, end] : [...above, ...ends].sort((a, b) => a.from - b.from)
    block.icons = { comment: { text: texts.map((c) => c.text).join('\n'), pinned: false } }
    if (end) block.data = endOfLineData(end.text)
  }

  /** The "to do" block, if this `pass` ends with `# TODO: what to do`; any other comments go on it. */
  todoAt(s) {
    const own = (this.notes.get(s) || []).find((c) => !c.ownLine && /^TODO:/.test(c.text))
    if (!own) return null
    const block = { type: 'ocb_todo', fields: { TEXT: own.text.replace(/^TODO:\s*/, '') } }
    this.note(block, [s], own.text)
    return block
  }

  // ---------------------------------------------------------- statements

  /** A list of statements as a list of blocks, not yet linked. */
  statements(stmts) {
    const blocks = []
    let i = 0
    while (i < stmts.length) {
      let hit = this.statementAt(stmts, i)
      // A block nothing can follow (`break`, `continue`) with statements after it, as in a
      // CodeTrek chunk cut from inside a loop, stays Python: a block cannot hold them.
      if (hit?.block && ENDS_STACK.has(hit.block.type) && i + hit.count < stmts.length) hit = null
      if (hit) {
        if (hit.block) blocks.push(hit.block)
        i += hit.count
      } else {
        blocks.push(this.grey(stmts[i]))
        i++
      }
    }
    return blocks
  }

  /** The blocks of a list of statements, linked; null for none. */
  chain(stmts) {
    return link(this.statements(stmts))
  }

  statementAt(stmts, i) {
    const s = stmts[i]
    if (this.asPython.has(s)) return null
    // `pass  # TODO: ...` is a step left for the student: the "to do" block.
    const todo = s.name === 'PassStatement' && this.todoAt(s)
    if (todo) return { block: todo, count: 1 }
    // `pass` holds a place only Python needs; an empty slot is the block's.
    if (s.name === 'PassStatement' && !this.notes.has(s)) return { block: null, count: 1 }
    const byHand = HAND[s.name]?.call(this, s) || this.byPart('statements', s)
    if (byHand) {
      if (!byHand.icons) this.note(byHand, [s])
      return { block: byHand, count: 1 }
    }
    for (const p of this.pats.statements) {
      const n = p.stmts.length
      if (i + n > stmts.length || (n > 1 && stmts.slice(i, i + n).some((x) => this.asPython.has(x)))) continue
      // A block that writes its own comment (a note's name) is known by it.
      if (p.comment !== null && !this.endComment(stmts[i + n - 1], p.comment)) continue
      const binds = newBinds()
      if (!p.stmts.every((ps, k) => match(ps, stmts[i + k], binds, p, this))) continue
      const block = this.build(p, binds)
      if (!block) continue
      this.note(block, stmts.slice(i, i + n), p.comment)
      return { block, count: n }
    }
    const used = this.valueStatement(s)
    if (used) {
      this.note(used, [s])
      return { block: used, count: 1 }
    }
    return null
  }

  /**
   * A call with a value block, on a line of its own, its answer unused:
   * `buttons.was_pressed(0)` to clear a press. The "run" block holds it.
   */
  valueStatement(s) {
    if (s.name !== 'ExpressionStatement' || s.children.length !== 1) return null
    if (unwrap(s.children[0]).name !== 'CallExpression') return null
    const value = this.value(s.children[0])
    if (value.type === 'ocb_python_value') return null
    return { type: 'ocb_value_statement', inputs: { VALUE: { block: value } } }
  }

  foreverBlock(s) {
    const body = s.children.find((c) => c.name === 'Body')
    const block = { type: 'ocb_forever' }
    const chain = this.chain(statementsOf(body))
    if (chain) block.inputs = { DO: { block: chain } }
    this.note(block, [s])
    return block
  }

  /**
   * A function (one functionsOf found): "to do something" with its
   * parameters, its body and, for one that ends `return x`, x. The `global`
   * lines go, since Blockly writes them again for every variable.
   */
  defBlock(s) {
    const py = functionName(s)
    const info = this.functions.get(py)
    let body = statementsOf(s.children[3])
    body = body.filter((st) => !(this.isGlobal(st) && !this.notes.has(st)))
    const end = info.returns ? body.pop() : null
    // A docstring is the function's comment, where it has no other, when a loaded part reads docstrings.
    const doc = this.notes.has(s) || (end && this.notes.has(end)) || !body.length ? null : this.docstring(body[0])
    if (doc !== null) body = body.slice(1)
    // A loaded part may hold this function as a hat of its own (a state machine's state or task:
    // `convert.defs`), its body in the same STACK slot; else it is "to do something".
    const hat = this.byPart('defs', s)
    const block = hat || { type: info.returns ? 'procedures_defreturn' : 'procedures_defnoreturn', fields: { NAME: info.name } }
    if (hat) for (const p of info.params) this.variable(p)
    else if (info.params.length) block.extraState = { params: info.params.map((p) => ({ name: p, id: this.variable(p) })) }
    this.fn = info
    const inputs = {}
    const chain = this.chain(body)
    if (chain) inputs.STACK = { block: chain }
    if (end) inputs.RETURN = { block: this.value(end.children[1]) }
    this.fn = null
    if (Object.keys(inputs).length) block.inputs = inputs
    this.note(block, end ? [s, end] : [s])
    if (doc !== null) this.docOn(block, doc, true)
    return block
  }

  /** A part's way back from Python for this node (`kind`: 'statements' or 'values'), or null. */
  byPart(kind, node) {
    for (const convert of this.parts) {
      const block = convert[kind]?.[node.name]?.call(this, node, HELPERS)
      if (block) return block
    }
    return null
  }

  /** The text of a docstring statement, as its block's comment (a part's `docstring`), or null. */
  docstring(s) {
    if (this.notes.has(s)) return null
    for (const convert of this.parts) {
      const text = convert.docstring?.call(this, s, HELPERS)
      if (typeof text === 'string') return text
    }
    return null
  }

  /** A docstring as a block's comment: the function's (`true`), or the program's ('module'). */
  docOn(block, text, kind) {
    block.icons = { comment: { text, pinned: false } }
    block.data = JSON.stringify({ ...JSON.parse(block.data || '{}'), docstring: kind })
  }

  /** `global x, y` naming only the program's variables. */
  isGlobal(s) {
    if (s.name !== 'ScopeStatement' || s.children[0]?.name !== 'global') return false
    return s.children.slice(1).every((c) => c.name === ',' || (c.name === 'VariableName' && this.assigned.has(c.text)))
  }

  /**
   * A call of one of the program's functions, as a statement ("do
   * something") or a value ("twice"): its block, or null.
   */
  call(node, value) {
    node = unwrap(node)
    const callee = node.name === 'CallExpression' ? node.children[0] : null
    const info = callee?.name === 'VariableName' && this.functions.get(callee.text)
    if (!info || info.returns !== value) return null
    const args = callArgs(node, callee.text)
    if (!args || args.length !== info.params.length) return null
    const block = { type: value ? 'procedures_callreturn' : 'procedures_callnoreturn', extraState: { name: info.name, params: info.params } }
    if (args.length) block.inputs = Object.fromEntries(args.map((a, k) => [`ARG${k}`, { block: this.value(a) }]))
    return block
  }

  /**
   * The lines (from 1) of the code these blocks hold as grey Python blocks,
   * in order: the lines with no block of their own.
   */
  greyLines(blocks) {
    const lines = new Set()
    const walk = (b) => {
      if (!b) return
      const node = this.greyAt.get(b)
      if (node) {
        const end = node.from + this.source.slice(node.from, node.to).trimEnd().length
        for (let l = lineAt(this.source, node.from); l <= lineAt(this.source, end); l++) lines.add(l)
      }
      for (const input of Object.values(b.inputs || {})) {
        walk(input.block)
        walk(input.shadow)
      }
      walk(b.next?.block)
    }
    blocks.forEach(walk)
    return [...lines].sort((a, b) => a - b)
  }

  /** All the Python these blocks keep as grey Python blocks, as one text. */
  greyCode(blocks) {
    const parts = []
    const walk = (b) => {
      if (!b) return
      const node = this.greyAt.get(b)
      if (node) parts.push(this.source.slice(node.from, node.to))
      for (const input of Object.values(b.inputs || {})) {
        walk(input.block)
        walk(input.shadow)
      }
      walk(b.next?.block)
    }
    blocks.forEach(walk)
    return parts.join('\n')
  }

  /** A statement with no block: a grey Python block holding its text. */
  grey(s) {
    const lineStart = this.source.lastIndexOf('\n', s.from - 1) + 1
    const indent = s.from - lineStart
    const text = this.source
      .slice(s.from, s.to)
      .replace(/\s+$/, '')
      .split('\n')
      .map((l, k) => (k === 0 ? l : l.replace(new RegExp(`^ {0,${indent}}`), '')))
      .join('\n')
    const block = { type: 'ocb_python', fields: { CODE: text } }
    this.greyAt.set(block, s)
    this.note(block, [s])
    return block
  }

  // -------------------------------------------------------------- values

  value(u, check) {
    u = unwrap(u)
    // `a < b < c` is one comparison, and no block's.
    if (this.asPython.has(u) || isChained(u)) return this.greyValue(u)
    // A name the program gives a value is its variable, even one a block writes too:
    // after `WHITE = RED`, the WHITE in `display.print("x", WHITE)` is the student's.
    if (u.name === 'VariableName' && this.assigned.has(u.text)) {
      return { type: 'variables_get', fields: { VAR: { id: this.variable(u.text) } } }
    }
    let byHand = null
    for (const p of this.pats.values) {
      // A pattern with more fixed code than a hand-written form (a board's
      // `ls.check()[0]`) is the more specific; after those, the hand-written
      // forms, before the operators (`'a' + str(b)` is a join, not a sum).
      if (p.size < HAND_SIZE && byHand === null) {
        byHand = HAND_VALUE[u.name]?.call(this, u) || false
        if (byHand && !fits(this.outputOf(byHand), check)) byHand = false
        if (byHand) return byHand
      }
      const binds = newBinds()
      if (!match(p.expr, u, binds, p, this)) continue
      if (!fits(p.output.check, check)) continue
      const block = this.build(p, binds)
      if (block) return block
    }
    if (byHand === null) {
      byHand = HAND_VALUE[u.name]?.call(this, u)
      if (byHand && fits(this.outputOf(byHand), check)) return byHand
    }
    // A library's own forms, after every block's (CodeX's colour `(r, g, b)` before a tuple).
    const byPart = this.byPart('values', u)
    if (byPart) return byPart
    // A name the program gives a value somewhere is a variable.
    if (u.name === 'VariableName' && this.assigned.has(u.text)) {
      return { type: 'variables_get', fields: { VAR: { id: this.variable(u.text) } } }
    }
    // A board's own name that a slot's dropdown block writes, anywhere else a value goes:
    // the RIGHT in CodeBot's `sensed[RIGHT]` is the wheel dropdown's right.
    const named = this.namedPick(u)
    return named || this.greyValue(u)
  }

  /** A piece of Python with no block: a grey Python block for a slot. */
  greyValue(u) {
    // (`x := 1` in a slot needs the parentheses it came with.)
    const code = u.name === 'NamedExpression' ? `(${this.text(u)})` : this.text(u)
    const grey = { type: 'ocb_python_value', fields: { CODE: code } }
    this.greyAt.set(grey, u)
    return grey
  }

  /** The block a pattern matched, with its fields and inputs filled in. */
  build(p, binds) {
    for (const list of binds.matched) this.matched.add(list)
    for (const [node, name] of binds.spelled) this.spelled.set(node, name)
    const block = { type: p.type }
    if (p.extraState) block.extraState = p.extraState
    const fields = { ...p.combo }
    for (const [name, f] of Object.entries(p.fields)) {
      const got = binds.fields[name]
      if (got === undefined) return null
      fields[name] = f.kind === 'variable' ? { id: this.variable(got) } : got
    }
    if (Object.keys(fields).length) block.fields = fields
    const inputs = {}
    for (const [name, info] of Object.entries(p.inputs)) {
      if (info.kind === 'value') {
        const u = binds.values[name]
        // Left out: the number the library takes then, or the slot's default block (define.js omit).
        if (!u && typeof p.omit?.[name] === 'number') inputs[name] = { shadow: { type: 'math_number', fields: { NUM: p.omit[name] } } }
        else if (!u && p.omit?.[name] === true && p.shadows[name]?.shadow) inputs[name] = { shadow: copy(p.shadows[name].shadow) }
        if (!u) continue
        inputs[name] = this.picked(u, p.shadows[name]) || withShadow(this.value(u, info.check), p.shadows[name])
      } else {
        const chain = this.chain(binds.stmts[name] || [])
        if (chain) inputs[name] = { block: chain }
      }
    }
    if (Object.keys(inputs).length) block.inputs = inputs
    return block
  }

  /**
   * A dropdown block that is in no category (patterns.js pickers) for a bare name
   * it writes, such as LEFT, that the program gives no meaning of its own. Else null.
   */
  namedPick(u) {
    if (u.name !== 'VariableName' || this.own?.has(u.text)) return null
    for (const pats of Object.values(this.pats.pickers || {})) {
      for (const p of pats) {
        const binds = newBinds()
        if (!match(p.expr, u, binds, p, this)) continue
        const block = this.build(p, binds)
        if (block) return block
      }
    }
    return null
  }

  /**
   * A slot's default block that is in no category (a wheel's dropdown, patterns.js
   * pickers), when the Python is one of its choices: `enc.read(RIGHT)` keeps
   * the dropdown, set to right. Else null.
   */
  picked(u, toolboxInput) {
    const type = toolboxInput?.shadow?.type
    // A name the program gives a meaning of its own is its variable, not the dropdown's choice.
    if (unwrap(u).name === 'VariableName' && this.own?.has(unwrap(u).text)) return null
    for (const p of this.pats.pickers?.[type] || []) {
      const binds = newBinds()
      if (!match(p.expr, unwrap(u), binds, p, this)) continue
      const block = this.build(p, binds)
      if (block) return { shadow: block }
    }
    return null
  }

  /** A join of these parts: text stays text, `str(x)` is x. */
  join(parts) {
    const inputs = {}
    parts.forEach((p, k) => {
      const inner = callArgs(p, 'str')
      inputs[`ADD${k}`] = { block: this.value(inner?.length === 1 ? inner[0] : p) }
    })
    return { type: 'text_join', extraState: { itemCount: parts.length }, inputs }
  }

  /** The output check of a block made here (null: fits anywhere). */
  outputOf(block) {
    if (!this.outputs) {
      this.outputs = { lists_create_with: ['Array'], text_join: ['String'] }
      for (const p of this.pats.values) if (!(p.type in this.outputs)) this.outputs[p.type] = p.output.check
    }
    return this.outputs[block.type] ?? null
  }

  /**
   * Where a list index points, as the list blocks say it: { where, at }, or
   * null for one they do not (the blocks count from 1, Python from 0).
   */
  indexOf(node) {
    const n = wholeNumber(node)
    const num = (v) => ({ block: { type: 'math_number', fields: { NUM: v } } })
    if (n === 0) return { where: 'FIRST' }
    if (n === -1) return { where: 'LAST' }
    if (n !== null) return n > 0 ? { where: 'FROM_START', at: num(n + 1) } : { where: 'FROM_END', at: num(-n) }
    // What the blocks write for an index worked out: int(E - 1), and -int(E).
    const inner = callArgs(node, 'int')
    if (inner?.length === 1) {
      const e = unwrap(inner[0])
      if (e.name === 'BinaryExpression' && e.children[1]?.text === '-' && wholeNumber(e.children[2]) === 1) {
        return { where: 'FROM_START', at: { block: this.value(e.children[0], ['Number']) } }
      }
    }
    const u = unwrap(node)
    if (u.name === 'UnaryExpression' && u.children[0]?.text === '-' && u.children.length === 2) {
      const args = callArgs(u.children[1], 'int')
      if (args?.length === 1) return { where: 'FROM_END', at: { block: this.value(args[0], ['Number']) } }
    }
    return null
  }

  /** A list block: get, take or remove (MODE), set or insert, at an index. */
  listBlock(type, mode, index, list, to, statement = false) {
    const block = { type, fields: { MODE: mode, WHERE: index.where }, inputs: { [type === 'lists_getIndex' ? 'VALUE' : 'LIST']: { block: this.value(list, ['Array']) } } }
    if (index.at) block.inputs.AT = index.at
    if (to) block.inputs.TO = { block: this.value(to) }
    if (statement) block.extraState = { isStatement: true }
    return block
  }

  variable(name) {
    if (!this.variables.has(name)) this.variables.set(name, `py-var-${name}`)
    return this.variables.get(name)
  }

  /**
   * The workspace state: the functions, "on start" and "forever", top to
   * bottom as in the Python, and the variables. (Blockly writes functions in
   * the order they stand on the canvas.)
   */
  state(defs, start, forever) {
    const blocks = []
    let y = 40
    const place = (block, rows) => {
      blocks.push({ ...block, x: 40, y })
      y += 40 * (rows + 2)
    }
    for (const d of defs) place(copy(d), JSON.stringify(d).split('"type"').length)
    const first = link(start.map(copy))
    // The imports the program states that no block writes (pythonToBlocks) go with
    // "on start", or failing that "forever", which write them in the header again.
    // So does a program's keeping its motors as it typed them (motorsAsTyped, pythonToBlocks).
    // With nothing else to hold them (a program of imports only), an empty "on start" does.
    const stated = this.stated?.length ? this.stated : null
    const kept = { ...(stated ? { header: stated } : {}), ...(this.motorsAsTyped ? { motorsAsTyped: true } : {}) }
    const keeps = Object.keys(kept).length > 0
    let hat = null
    const doc = this.moduleDoc ?? null
    if (first) hat = { type: 'ocb_on_start', inputs: { DO: { block: first } } }
    else if ((keeps && !forever) || doc !== null) hat = { type: 'ocb_on_start' }
    if (doc !== null) this.docOn(hat, doc, 'module')
    const last = forever ? copy(forever) : null
    const holder = hat || last
    if (keeps && holder) holder.data = JSON.stringify({ ...JSON.parse(holder.data || '{}'), ...kept })
    if (hat) place(hat, start.length)
    if (last) place(last, 1)
    const state = { blocks: { languageVersion: 0, blocks } }
    if (this.loose.length) {
      state.workspaceComments = this.loose.map((text) => {
        const note = { text, x: 40, y }
        y += 40 * (text.split('\n').length + 2)
        return note
      })
    }
    if (this.variables.size) state.variables = [...this.variables].map(([name, id]) => ({ name, id }))
    return state
  }
}

/**
 * Blockly's own blocks whose Python is not one fixed shape, by statement
 * kind. Each returns a block, or nothing when the statement is not its block.
 */
const HAND = {
  /** if, any number of elif, else: one "if" block with its + and - parts. */
  IfStatement(s) {
    const parts = s.children
    // In a function, `if c: return` (`return x` in one that returns a value)
    // is "if c return".
    const only = parts.length === 3 && parts[2].name === 'Body' && statementsOf(parts[2])
    const ret = only?.length === 1 && only[0].name === 'ReturnStatement' ? only[0] : null
    if (this.fn && ret && ret.children.length === (this.fn.returns ? 2 : 1)) {
      const block = { type: 'procedures_ifreturn', extraState: `<mutation value="${this.fn.returns ? 1 : 0}"></mutation>` }
      block.inputs = { CONDITION: { block: this.value(parts[1], ['Boolean']) } }
      if (this.fn.returns) block.inputs.VALUE = { block: this.value(ret.children[1]) }
      this.note(block, [s, ret])
      return block
    }
    const block = { type: 'controls_if', inputs: {} }
    let n = 0
    let hasElse = false
    for (let k = 0; k < parts.length; k++) {
      const word = parts[k].name
      if (word === 'if' || word === 'elif') {
        block.inputs[`IF${n}`] = { block: this.value(parts[k + 1], ['Boolean']) }
        const chain = this.chain(statementsOf(parts[k + 2]))
        if (chain) block.inputs[`DO${n}`] = { block: chain }
        n++
        k += 2
      } else if (word === 'else') {
        hasElse = true
        const chain = this.chain(statementsOf(parts[k + 1]))
        if (chain) block.inputs.ELSE = { block: chain }
        k += 1
      }
    }
    if (n > 1 || hasElse) {
      block.extraState = {}
      if (n > 1) block.extraState.elseIfCount = n - 1
      if (hasElse) block.extraState.hasElse = true
    }
    return block
  },

  /**
   * `for count in range(n):` whose body does not use its counter is "repeat
   * n times"; `for i in range(...)` over whole numbers is "count with i".
   * (Any other `for` is "for each item in list", by its pattern.)
   */
  ForStatement(s) {
    const [, target, , iter, body, more] = s.children
    if (more) return null // `else`: no loop block has one
    if (target?.name !== 'VariableName' || iter?.name !== 'CallExpression' || body?.name !== 'Body') return null
    const args = callArgs(iter, 'range')
    if (!args) return null
    let block
    if (args.length === 1 && !uses(body, target.text) && !readOutsideLoops(this.root, target.text)) {
      // Blockly writes `range(int(n))` when n is not a plain number.
      const times = callArgs(args[0], 'int')?.length === 1 ? callArgs(args[0], 'int')[0] : args[0]
      block = {
        type: 'controls_repeat_ext',
        inputs: { TIMES: withShadow(this.value(times, ['Number']), this.pats.shadows.controls_repeat_ext?.TIMES) },
      }
    } else {
      const span = countSpan(args.map(wholeNumber))
      if (!span) return null
      const shadows = this.pats.shadows.controls_for || {}
      const num = (n, name) => withShadow({ type: 'math_number', fields: { NUM: n } }, shadows[name])
      block = {
        type: 'controls_for',
        fields: { VAR: { id: this.variable(target.text) } },
        inputs: { FROM: num(span.from, 'FROM'), TO: num(span.to, 'TO'), BY: num(span.by, 'BY') },
      }
    }
    const chain = this.chain(statementsOf(body))
    if (chain) block.inputs.DO = { block: chain }
    return block
  },

  /** `x += n` and `x -= n`: "change x by". */
  UpdateStatement(s) {
    const [target, op, delta] = s.children
    if (target?.name !== 'VariableName' || !delta) return null
    let by
    if (op.text === '+=') by = this.value(delta, ['Number'])
    else if (op.text === '-=' && wholeNumber(delta) !== null) by = { type: 'math_number', fields: { NUM: -wholeNumber(delta) } }
    else if (op.text === '-=' && unwrap(delta).name === 'Number') by = { type: 'math_number', fields: { NUM: -Number(unwrap(delta).text) } }
    else return null
    return {
      type: 'math_change',
      fields: { VAR: { id: this.variable(target.text) } },
      inputs: { DELTA: withShadow(by, this.pats.shadows.math_change?.DELTA) },
    }
  },
}

/** About the most fixed code a hand-written value form has (`len(x)`, `x[0]`). */
const HAND_SIZE = 6

/** Blockly's own value blocks whose Python is not one fixed shape, by node kind. */
const HAND_VALUE = {
  /** `items[i]`: "get item i". */
  MemberExpression(u) {
    const sub = subscript(u)
    const index = sub && this.indexOf(sub.index)
    return index ? this.listBlock('lists_getIndex', 'GET', index, sub.list) : null
  },

  CallExpression(u) {
    const call = this.call(u, true)
    if (call) return call
    const method = methodCall(u)
    // `items.pop(i)` and `items.pop()`: "get and remove item i" (the last).
    if (method?.name === 'pop' && method.args.length <= 1) {
      const index = method.args.length ? this.indexOf(method.args[0]) : { where: 'LAST' }
      return index ? this.listBlock('lists_getIndex', 'GET_REMOVE', index, method.object) : null
    }
    // `random.choice(items)`: "get a random item".
    if (method?.name === 'choice' && method.args.length === 1 && method.object.name === 'VariableName' && method.object.text === 'random') {
      return this.listBlock('lists_getIndex', 'GET', { where: 'RANDOM' }, method.args[0])
    }
    // `len(x)`: the length of a list, or of a text.
    const len = callArgs(u, 'len')
    if (len?.length === 1) {
      const of = this.value(len[0], ['String', 'Array'])
      const arg = unwrap(len[0])
      const list = this.outputOf(of)?.includes('Array') || (arg.name === 'VariableName' && this.lists.has(arg.text))
      return { type: list ? 'lists_length' : 'text_length', inputs: { VALUE: { block: of } } }
    }
    // `str(x)` alone: a join of one.
    const str = callArgs(u, 'str')
    if (str?.length === 1) return this.join([u])
    return null
  },

  /** `'a' + str(b) + 'c'`: "create text with" (a join), when any part is text. */
  BinaryExpression(u) {
    const parts = plusParts(u)
    const texty = (p) => (unwrap(p).name === 'String' && decode(unwrap(p).text) !== null) || callArgs(p, 'str')?.length === 1
    if (parts.length < 2 || !parts.some(texty)) return null
    return this.join(parts)
  },

  /** `[a, b, c]`: "create list with". */
  ArrayExpression(u) {
    const items = u.children.filter((c) => !['[', ']', ','].includes(c.name))
    if (items.some((c) => c.name === 'ArrayComprehensionExpression' || c.text === '*' || c.name === 'for')) return null
    const block = { type: 'lists_create_with', extraState: { itemCount: items.length } }
    if (items.length) block.inputs = Object.fromEntries(items.map((c, k) => [`ADD${k}`, { block: this.value(c) }]))
    return block
  },
}

/** Blockly's own statement blocks that are calls or assignments, by hand. */
Object.assign(HAND, {
  ExpressionStatement(s) {
    const call = this.call(s.children[0], false)
    if (call) return call
    // `print(a, b, c)`: the print block with a slot for each (one is its pattern).
    const printed = callArgs(s.children[0], 'print')
    if (printed?.length > 1 && !this.assigned.has('print') && !this.functions.has('print')) {
      const inputs = { TEXT: withShadow(this.value(printed[0]), this.pats.shadows.ocb_print?.TEXT) }
      printed.slice(1).forEach((a, k) => (inputs[`TEXT${k + 1}`] = { block: this.value(a) }))
      return { type: 'ocb_print', extraState: { itemCount: printed.length }, inputs }
    }
    const method = methodCall(s.children[0])
    if (!method) return null
    // `items.pop(i)` on its own: "remove item i".
    if (method.name === 'pop' && method.args.length <= 1) {
      const index = method.args.length ? this.indexOf(method.args[0]) : { where: 'LAST' }
      return index ? this.listBlock('lists_getIndex', 'REMOVE', index, method.object, null, true) : null
    }
    // `items.insert(i, x)` and `items.append(x)`: "insert at".
    if (method.name === 'insert' && method.args.length === 2) {
      const index = this.indexOf(method.args[0])
      return index ? this.listBlock('lists_setIndex', 'INSERT', index, method.object, method.args[1]) : null
    }
    if (method.name === 'append' && method.args.length === 1) {
      return this.listBlock('lists_setIndex', 'INSERT', { where: 'LAST' }, method.object, method.args[0])
    }
    return null
  },

  /**
   * `with recorder as rec:` and `with recorder:`: the flight plan, keeping the
   * name the program gives the recorder (or none), so its Python comes back as
   * written and never takes another name of the program's (blocks/codeair.js).
   */
  WithStatement(s) {
    const kids = s.children
    const [, what] = kids
    const body = kids.at(-1)
    if (what?.name !== 'VariableName' || what.text !== 'recorder' || body?.name !== 'Body') return null
    let name = ''
    if (kids.length === 5 && kids[2].name === 'as' && kids[3].name === 'VariableName') name = kids[3].text
    else if (kids.length !== 3) return null
    if (!this.pats.shadows.codeair_safe_flight) return null
    const block = { type: 'codeair_safe_flight', extraState: { recorder: name } }
    const chain = this.chain(statementsOf(body))
    if (chain) block.inputs = { DO: { block: chain } }
    return block
  },

  /** `items[i] = x`: "set item i". */
  AssignStatement(s) {
    const [target, op, to] = s.children
    const sub = target && op?.text === '=' && to && subscript(target)
    const index = sub && this.indexOf(sub.index)
    return index ? this.listBlock('lists_setIndex', 'SET', index, sub.list, to) : null
  },
})

/** `list[index]` with one index: { list, index }, or null. */
function subscript(node) {
  node = unwrap(node)
  if (node.name !== 'MemberExpression') return null
  const [list, open, index, close] = node.children
  if (open?.name !== '[' || close?.name !== ']' || node.children.length !== 4) return null
  return { list, index }
}

/** `object.name(args)`: { object, name, args }, or null. */
function methodCall(node) {
  node = unwrap(node)
  if (node.name !== 'CallExpression') return null
  const [callee, list] = node.children
  if (callee?.name !== 'MemberExpression' || callee.children[1]?.name !== '.' || list?.name !== 'ArgList') return null
  const args = list.children.filter((c) => c.name !== '(' && c.name !== ')' && c.name !== ',')
  if (args.some((a) => a.children?.some((c) => c.name === 'AssignOp'))) return null
  return { object: callee.children[0], name: callee.children[2]?.text, args }
}

/** The parts of `a + b + c`, left to right. */
function plusParts(node) {
  node = unwrap(node)
  if (node.name === 'BinaryExpression' && node.children[1]?.text === '+') return [...plusParts(node.children[0]), node.children[2]]
  return [node]
}

/** A whole number written as one (`3`, `-1`), or null. */
function wholeNumber(node) {
  node = unwrap(node)
  let sign = 1
  if (node.name === 'UnaryExpression' && node.children[0]?.text === '-' && node.children.length === 2) {
    sign = -1
    node = unwrap(node.children[1])
  }
  if (node.name !== 'Number' || !/^\d+$/.test(node.text)) return null
  return sign * Number(node.text)
}

/**
 * The "count with" block's from, to and by for `range(...)` over whole
 * numbers, when the block makes that same `range(...)` again; else null.
 * (The block counts from and to inclusive, either way; range stops short.)
 */
function countSpan(nums) {
  if (nums.some((n) => n === null)) return null
  const [a, b, step] = nums.length === 1 ? [0, nums[0], 1] : nums.length === 2 ? [...nums, 1] : nums
  if (step > 0 && a <= b - 1) return { from: a, to: b - 1, by: step }
  if (step < 0 && a > b + 1) return { from: a, to: b + 1, by: -step }
  return null
}

/** The arguments of a call to the plain function `name`, or null. */
function callArgs(node, name) {
  node = unwrap(node)
  if (node.name !== 'CallExpression') return null
  const [callee, list] = node.children
  if (callee?.name !== 'VariableName' || callee.text !== name || list?.name !== 'ArgList') return null
  const args = list.children.filter((c) => c.name !== '(' && c.name !== ')' && c.name !== ',')
  // Keyword or starred arguments are not this block's. (The parser puts `end`, `=` and
  // `*` straight in the argument list, beside the values.)
  const odd = (c) => c.name === 'AssignOp' || /^\*\*?$/.test(c.text ?? c.name)
  return args.some((a) => odd(a) || (a.name !== 'Number' && a.children?.some(odd))) ? null : args
}

/** Whether a name is used anywhere under a node. */
function uses(node, name) {
  if (node.name === 'VariableName' && node.text === name) return true
  return [...(node.children || []), ...(node.inside || [])].some((c) => uses(c, name))
}

const copy = (block) => JSON.parse(JSON.stringify(block))

/** Blocks with no connection below them: nothing can be linked after one. */
const ENDS_STACK = new Set(['controls_flow_statements'])

function link(blocks) {
  for (let k = blocks.length - 2; k >= 0; k--) blocks[k].next = { block: blocks[k + 1] }
  return blocks[0] || null
}

/** A literal in an input with a default of its kind takes the default's place. */
function withShadow(block, toolboxInput) {
  const shadow = toolboxInput?.shadow
  if (shadow && block.type === shadow.type && !block.inputs) return { shadow: block }
  return shadow ? { block, shadow } : { block }
}

/** Whether a block's output may plug into an input. */
function fits(output, input) {
  if (!output || !input) return true
  return output.some((t) => input.includes(t))
}

const newBinds = () => ({ values: {}, stmts: {}, fields: {}, matched: [], spelled: [] })

// --------------------------------------------------------------- matching

/** Does the user's node `u` fit the pattern node `p`? Fills `binds`. */
function match(p, u, binds, pat, ctx) {
  const slot = /^__v_(\w+)__$/.exec(p.name === 'VariableName' ? p.text : '')
  if (slot) {
    const name = slot[1]
    if (name in binds.values) return same(binds.values[name], u)
    binds.values[name] = u
    return true
  }
  const field = fieldAt(p, pat)
  if (field) return matchField(field, p, u, binds, ctx)
  // `from time import sleep`: the program's `sleep` is the pattern's `time.sleep`.
  if (p.name === 'MemberExpression' && u.name === 'VariableName' && ctx?.imported?.get(u.text) === dotted(p)) return true
  // Another spelling of a name the block writes (define.js alias): `0` for `BTN_0`.
  // (Not where the program gives that name a meaning of its own: `BTN_0 = 1`.)
  const alias = p.name === 'VariableName' && u.name === 'Number' && !ctx?.own?.has(p.text) ? pat.alias?.[p.text] : undefined
  if (alias !== undefined) return sameLeaf({ name: 'Number', text: alias }, u) && !!binds.spelled.push([u, p.text])
  if (p.name !== u.name) return false
  if (p.name === 'ArgList' && (pat.omit || pat.signature)) {
    const fit = matchArgs(p, u, binds, pat, ctx)
    if (fit) binds.matched.push(u)
    return fit
  }
  if (p.name === 'Body') {
    const ps = statementsOf(p)
    const s = ps.length === 1 && /^__s_(\w+)__$/.exec(ps[0].children[0]?.text || '')
    if (s && ps[0].name === 'ExpressionStatement') {
      binds.stmts[s[1]] = statementsOf(u)
      return true
    }
  }
  if (p.text !== undefined || u.text !== undefined) return sameLeaf(p, u)
  if (p.children.length !== u.children.length) return false
  return p.children.every((pc, k) => match(pc, u.children[k], binds, pat, ctx))
}

/**
 * A call's arguments, for a block whose Python may leave some out
 * (define.js omittable) or whose library parameters have names (define.js
 * signatureOf): positional ones in order, keyword ones by name, in any order.
 * A pattern argument the call does not give is fine if the block says it may
 * be left out: a field then takes the value the block gives for that (the
 * library's default), an input that number, or its default block. Positional
 * arguments past the pattern's fill its keyword ones as Python passes them: by
 * the signature's order, or failing one, the pattern's. With a signature, a
 * keyword naming a parameter the pattern passes by position is that argument.
 */
function matchArgs(p, u, binds, pat, ctx) {
  const pa = argsOf(p)
  const ua = argsOf(u)
  if (!pa || !ua) return false
  const sig = pat.signature
  const omit = pat.omit || {}
  const keywords = sig ? sig.slice(pa.positional.length) : [...pa.keyword.keys()]
  const extra = ua.positional.slice(pa.positional.length)
  if (extra.length > keywords.length) return false
  for (const [k, node] of extra.entries()) {
    if (ua.keyword.has(keywords[k])) return false
    ua.keyword.set(keywords[k], node)
  }
  // `draw_text("Hi", x=20, y=90)`: the pattern's positional x and y.
  const positional = [...ua.positional]
  if (sig) {
    for (const [k, name] of sig.slice(0, pa.positional.length).entries()) {
      if (!ua.keyword.has(name)) continue
      if (positional[k] !== undefined) return false // given twice: an error in Python
      positional[k] = ua.keyword.get(name)
      ua.keyword.delete(name)
    }
  }
  for (const name of ua.keyword.keys()) if (!pa.keyword.has(name)) return false
  const leftOut = (pn) => {
    const slot = /^__v_(\w+)__$/.exec(pn.name === 'VariableName' ? pn.text : '')
    if (slot) return omit[slot[1]] !== undefined
    const field = fieldAt(pn, pat)
    if (!field || omit[field.name] === undefined) return false
    if (field.name in binds.fields) return binds.fields[field.name] === omit[field.name]
    binds.fields[field.name] = omit[field.name]
    return true
  }
  for (const [k, pn] of pa.positional.entries()) {
    if (positional[k] !== undefined) {
      if (!match(pn, positional[k], binds, pat, ctx)) return false
    } else if (!leftOut(pn)) return false
  }
  for (const [name, pn] of pa.keyword) {
    const un = ua.keyword.get(name)
    if (un ? !match(pn, un, binds, pat, ctx) : !leftOut(pn)) return false
  }
  return true
}

/** An ArgList's arguments: { positional: [node], keyword: Map name -> node }, or null for `*args`/`**kw`. */
function argsOf(list) {
  const items = list.children.filter((c) => !['(', ')', ','].includes(c.name))
  if (items.some((c) => /^\*\*?$/.test(c.text ?? c.name))) return null
  const positional = []
  const keyword = new Map()
  for (let i = 0; i < items.length; i++) {
    if (items[i + 1]?.name === 'AssignOp') {
      // A keyword given twice is an error in Python: it stays Python, as typed.
      if (keyword.has(items[i].text)) return null
      keyword.set(items[i].text, items[i + 2])
      i += 2
    } else if (keyword.size) return null // a positional argument after a keyword: an error too
    else positional.push(items[i])
  }
  return { positional, keyword }
}

/** A pattern's `module.name` (names only, no placeholder), as text; else null. */
function dotted(p) {
  if (p.name === 'VariableName') return /^__/.test(p.text) ? null : p.text
  if (p.name !== 'MemberExpression' || p.children.length !== 3) return null
  const [obj, dot, prop] = p.children
  const left = dotted(obj)
  return left && dot.text === '.' && prop.name === 'PropertyName' ? `${left}.${prop.text}` : null
}

/** The field whose marker is in this pattern node, if any. */
function fieldAt(p, pat) {
  if (p.text === undefined) return null
  for (const [name, f] of Object.entries(pat.fields)) {
    const text = p.name === 'String' ? decode(p.text) : p.text
    if (text !== null && text.includes(f.marker)) return { name, ...f }
  }
  return null
}

function matchField(field, p, u, binds, ctx) {
  let got
  if (field.kind === 'number') {
    u = unwrap(u)
    let sign = 1
    if (u.name === 'UnaryExpression' && u.children[0]?.text === '-' && u.children.length === 2) {
      sign = -1
      u = unwrap(u.children[1])
    }
    if (u.name !== 'Number') return false
    got = sign * Number(u.text.replace(/_/g, ''))
    if (!Number.isFinite(got)) return false
  } else if (field.kind === 'variable') {
    // A variable is a name the program gives a value (or defines): never a module's own
    // object a star import brings (`soundmaker.stop()` is soundlib's, not a variable's).
    if (u.name !== 'VariableName' || (ctx?.own && !ctx.own.has(u.text))) return false
    got = u.text
  } else {
    if (u.name !== p.name) return false
    const pt = p.name === 'String' ? decode(p.text) : p.text
    const ut = u.name === 'String' ? decode(u.text) : u.text
    if (ut === null) return false
    const [pre, post] = pt.split(field.marker)
    if (!ut.startsWith(pre) || !ut.endsWith(post) || ut.length < pre.length + post.length) return false
    got = ut.slice(pre.length, ut.length - post.length)
  }
  if (field.name in binds.fields) return binds.fields[field.name] === got
  binds.fields[field.name] = got
  return true
}

/** Two pieces of the user's code that say the same thing. */
function same(a, b) {
  if (a.name !== b.name) return false
  if (a.text !== undefined || b.text !== undefined) return sameLeaf(a, b)
  return a.children.length === b.children.length && a.children.every((c, k) => same(c, b.children[k]))
}

function sameLeaf(a, b) {
  if (a.name === 'String' && b.name === 'String') {
    const x = decode(a.text)
    return x !== null && x === decode(b.text)
  }
  // Whole numbers by value, however written: a student's 0xFF or 255 is the block's 0b11111111.
  if (a.name === 'Number' && b.name === 'Number' && INT.test(a.text) && INT.test(b.text)) return Number(a.text.replace(/_/g, '')) === Number(b.text.replace(/_/g, ''))
  return a.text === b.text
}

/** A Python integer literal: decimal, hex, octal or binary. */
const INT = /^(?:0[xX][\da-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|[1-9][\d_]*|0[0_]*)$/

/**
 * The value of a plain Python string literal, or null for one this does not
 * read (an f-string, bytes, a triple-quoted string, a `\N{name}` escape).
 */
export function decode(literal) {
  const m = /^([rRuU]?)(['"])(.*)\2$/s.exec(literal)
  if (!m || literal.startsWith(m[2].repeat(3), m[1].length)) return null
  if (m[1].toLowerCase() === 'r') return m[3]
  // `\N{...}` names a character by its Unicode name, which needs a table this does not carry.
  if (/(^|[^\\])(\\\\)*\\N\{/.test(m[3])) return null
  const simple = { n: '\n', t: '\t', r: '\r', '\\': '\\', "'": "'", '"': '"', a: '\x07', b: '\b', f: '\f', v: '\v', '\n': '' }
  return m[3].replace(/\\([0-7]{1,3}|x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|.)/gs, (all, e) => {
    if (/^[0-7]/.test(e)) return String.fromCodePoint(parseInt(e, 8))
    if (e.length > 1) return String.fromCodePoint(parseInt(e.slice(1), 16))
    return e in simple ? simple[e] : all
  })
}
