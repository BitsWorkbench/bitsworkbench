/**
 * Turns the workspace into a complete, runnable CircuitPython program.
 *
 * Blocks only emit the line they are about; this assembles the imports and
 * one-time setup around them, in the order the firmware needs. (On CodeX,
 * `import radio` genuinely has to come before `from codex import *`.)
 */
import * as Blockly from 'blockly/core'
import { pythonGenerator } from 'blockly/python'
import { resetNeeds, allNeeds, setFlavor } from './context.js'
import { getTarget } from '../device/targets.js'
import { flavorOf } from '../device/flavor.js'
import { pinSetupLines } from './pins.js'
import { notesPython } from './comments.js'
import { BRAND } from '../brand.js'
import { projectModules } from './modules.js'
import { COLOR_CHOICES } from './basics.js'
import { leavingAside, typedOf, typedPython, markOf } from './typed.js'
import { linesIn } from './words.js'

/**
 * A text as a Python string literal. Blockly's own writes a line break as a
 * backslash and a line break, which in Python joins the lines: `print("a\nb")`
 * came back from blocks as printing "ab". A line break is `\n` here, and a
 * carriage return and a NUL their escapes too, so the text means what it did.
 */
pythonGenerator.quote_ = (text) => {
  let s = text.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\0/g, '\\x00')
  let q = "'"
  if (s.includes("'")) {
    if (s.includes('"')) s = s.replace(/'/g, "\\'")
    else q = '"'
  }
  return q + s + q
}

export const DEVICE_IMPORT = {
  codex: 'from codex import *',
  codebot: 'from botcore import *',
  codeair: 'from codeair import *',
}

const NEED_FOR_DEVICE = { codex: 'codex', codebot: 'botcore', codeair: 'codeair' }

/** The need that writes a header line, for the lines the blocks write themselves. */
const NEED_FOR_LINE = {
  ...Object.fromEntries(Object.entries(DEVICE_IMPORT).map(([board, line]) => [line, NEED_FOR_DEVICE[board]])),
  'import radio': 'radio',
  'from colors import *': 'colors',
  'from flight import *': 'flight',
  'from state_machine import StateMachine': 'state_machine',
  'from songplayer import song_player': 'songplayer',
  'from soundlib import *': 'soundlib',
  'import board': 'board',
  'import digitalio': 'digitalio',
  'import analogio': 'analogio',
  'import time': 'time',
  'motors.enable(True)': 'motors_enable',
}

/** The board a program's imports name (`from botcore import *` is a CodeBot), or null. */
export function boardOfPython(text) {
  for (const [board, module] of Object.entries(NEED_FOR_DEVICE)) {
    if (new RegExp(`^[ \\t]*(from[ \\t]+${module}[ \\t]+import|import[ \\t]+${module}\\b)`, 'm').test(text)) return board
  }
  return null
}

export const BANNER = `# Made with ${BRAND.name} 💚 Blocks in, Python out.`

/**
 * The banner the blocks write, under the product's name today or any past one
 * (a file saved then still starts with it): "Made with LabBlocks 💚 — blocks
 * in, Python out." Matched by its words, not the name, so a renamed product
 * still reads every file it ever wrote.
 */
const PAST_BANNER = /^Made with \S+ 💚 (— )?[Bb]locks in, Python out\.$/

/** Comments the blocks write themselves, at the top of every program. */
export const HEADER_COMMENT = (text) =>
  text === BANNER.replace(/^# /, '') ||
  PAST_BANNER.test(text) ||
  /^Device: /.test(text) ||
  text === 'Add some blocks and press Run!'

/**
 * The program, for everything that saves, runs, shows or sends it. A typed one
 * on show is the last that was checked (blocks/check.js): whoever asks in the
 * middle of a change, a name half typed or a block in the air, has the program
 * from before it. To have the change too, ask BlockWorkspace.finish first.
 */
export function generatePython(workspace, targetId) {
  return (typedOf(workspace) && workspace.checked?.python) || writtenPython(workspace, targetId)
}

/** The blocks of the program generatePython gives, to save beside it. */
export function savedBlocks(workspace) {
  return typedOf(workspace) && workspace.checked ? JSON.parse(workspace.checked.blocks) : Blockly.serialization.workspaces.save(workspace)
}

/** What the canvas writes at this moment, checked or not: as it was typed while its blocks say so (typed.js), else as the blocks write it. */
export function writtenPython(workspace, targetId) {
  const typed = typedOf(workspace)
  if (!typed) return blocksPython(workspace, targetId)
  const code = blocksPython(workspace, targetId)
  return markOf(code) === typed.made ? typed.text : code
}

/** The Python the blocks write, with a line `#@@'<id>'` above each block's statement (blocks/check.js). `aside(code)`: whether Python in a grey block stands aside (typed.js). */
export function markedPython(workspace, targetId, { aside = null } = {}) {
  const saved = pythonGenerator.STATEMENT_PREFIX
  pythonGenerator.STATEMENT_PREFIX = '#@@%1\n'
  // (Blockly would put one more at the end of each loop's body, and an empty body would lose its `pass`.)
  pythonGenerator.addLoopTrap = (branch) => branch
  try {
    return leavingAside(aside, () => blocksPython(workspace, targetId))
  } finally {
    pythonGenerator.STATEMENT_PREFIX = saved
    delete pythonGenerator.addLoopTrap
  }
}

/** The Python the blocks write. */
export function blocksPython(workspace, targetId) {
  resetNeeds()
  setFlavor(flavorOf(targetId))
  if (typedOf(workspace)) return typedPython(workspace, pythonGenerator, { header: addedTo, notes: notesPython(workspace) })
  // The blocks' Python, then the notes on no block.
  const program = [pythonGenerator.workspaceToCode(workspace).trim(), notesPython(workspace)].filter(Boolean).join('\n\n')
  const needs = allNeeds()
  // Python with no block of its own (a grey block) is written for the board it runs on, as every
  // CodeX, CodeBot and CodeAIR program is: it gets the board's own import, so that import never
  // has to come back from Python as a grey block of its own (convert/to-blocks.js).
  if (needs.has('python') && NEED_FOR_DEVICE[targetId]) needs.add(NEED_FOR_DEVICE[targetId])
  // The header lines a grey block's Python runs with (basics.js): the ones the blocks write
  // themselves as needs, in their place; any other (`from safety import *`) after those.
  const extra = []
  for (const key of [...needs]) {
    if (!key.startsWith('line:')) continue
    const line = key.slice('line:'.length)
    if (NEED_FOR_LINE[line]) needs.add(NEED_FOR_LINE[line])
    else extra.push(line)
  }
  const imports = importLines(needs)

  const header = [BANNER]
  const target = getTarget(targetId)
  if (target) header.push(`# Device: ${target.fullName}`)
  header.push('')
  // The program's docstring, before any import: a `docstring:` need (blocks/comments.js provideDocstrings).
  header.push(...[...needs].filter((key) => key.startsWith('docstring:')).map((key) => key.slice('docstring:'.length)))
  // The student's own files' imports (`from safety import *`) last, as they write them: a module
  // imported after another wins a name both have.
  const own = (line) => projectModules().has(/^from (\w+) import \*$/.exec(line)?.[1])
  const rest = extra.filter((line) => !imports.includes(line))
  header.push(...imports, ...rest.filter((line) => !own(line)), ...rest.filter(own))
  const setup = setupLines(needs)

  if (!program) {
    return `${header.join('\n').trim()}\n\n# Add some blocks and press Run!\n`
  }

  return [header.join('\n').trim(), setup.join('\n'), program]
    .filter(Boolean)
    .join('\n\n')
    .concat('\n')
}

/**
 * What blocks put into a typed program ask for at its top. Its motors and its
 * pins are its own where it has any: only a program with none gets their setup.
 */
function addedTo(needs, program) {
  for (const key of [...needs]) if (key.startsWith('line:') && NEED_FOR_LINE[key.slice(5)]) needs.add(NEED_FOR_LINE[key.slice(5)])
  const extra = [...needs].filter((key) => key.startsWith('line:') && !NEED_FOR_LINE[key.slice(5)]).map((key) => key.slice(5))
  // (CodeX's and CodeAIR's own modules bring the colours, the program's imports of them too.)
  const colours = ['from codex import *', 'from codeair import *', 'from colors import *'].some((line) => program.has.includes(line))
  const setup = setupLines(needs).filter((line) => (line.startsWith('motors.') ? !program.motors : !program.pins.includes(/^\w+/.exec(line)[0])))
  return { imports: [...importLines(needs).filter((line) => !(colours && line === 'from colors import *')), ...extra], setup }
}

/** The import lines a set of needs calls for, in the order the firmware needs. */
export function importLines(needs) {
  const lines = []
  // Radio reserves internal memory, so it must be imported first of all.
  if (needs.has('radio')) lines.push('import radio')
  // Driven by the blocks actually used, not by the picker: a project full of
  // CodeX blocks still generates CodeX imports if the picker says otherwise.
  for (const [key, line] of Object.entries(DEVICE_IMPORT)) {
    if (needs.has(NEED_FOR_DEVICE[key])) lines.push(line)
  }
  // CodeX's and CodeAIR's own modules bring the colours with them (`from colors import *`
  // inside), as CodeSpace's programs assume: the line is written only when neither is.
  if (needs.has('colors') && !needs.has('codex') && !needs.has('codeair')) lines.push('from colors import *')
  if (needs.has('flight')) lines.push('from flight import *')
  if (needs.has('state_machine')) lines.push('from state_machine import StateMachine')
  if (needs.has('songplayer')) lines.push('from songplayer import song_player')
  if (needs.has('soundlib')) lines.push('from soundlib import *')
  // A MicroPython / CircuitPython board's pins (pins.js).
  if (needs.has('machine_pin') || needs.has('machine_adc')) {
    lines.push(`from machine import ${needs.has('machine_adc') ? 'ADC, Pin' : 'Pin'}`)
  }
  for (const module of ['board', 'digitalio', 'analogio']) if (needs.has(module)) lines.push(`import ${module}`)
  if (needs.has('time')) lines.push('import time')
  return lines
}

const COLOURS = new Set(COLOR_CHOICES.map(([, name]) => name))

/** The names blocks write that a module brings with its `import *`. */
const BROUGHT = {
  colors: (name) => COLOURS.has(name),
  flight: (name) => /^(fly|get_data|RANGERS|STATE_EST_\w+|ATTITUDE|GYRO|ACCEL|MAG|FLOW|BAROMETER)$/.test(name),
  soundlib: (name) => name === 'soundmaker',
  botcore: (name) => /^(accel|buttons|enc|leds|ls|motors|prox|spkr|system|LEFT|RIGHT|BTN_[01])$/.test(name),
  codex: (name) => /^(accel|audio|buttons|display|exp|leds|light|pics|pixels|power|tft|BTN_[ABDLRU]|LED_[AB])$/.test(name) || COLOURS.has(name),
  codeair: (name) => /^(buttons|camera|leds|pipe|pixels|recorder|sdcard|speaker|system|BTN_[01])$/.test(name) || COLOURS.has(name),
}

/** The modules that bring a name blocks write, the one it is of first; none for any other name. */
export const modulesOf = (name) => Object.keys(BROUGHT).filter((module) => BROUGHT[module](name))

/** The one-time setup lines a set of needs calls for, after the imports. */
export function setupLines(needs) {
  // (Not for a program typed without it, made into blocks: its motors stay as it left them.)
  const enable = needs.has('motors_enable') && !needs.has('motors_as_typed')
  return [...(enable ? ['motors.enable(True)'] : []), ...pinSetupLines(needs)]
}

/**
 * The program, and the block each of its lines comes from: { code, blockAt }
 * where blockAt[n] is the id of the block that line n (from 1) belongs to,
 * for showing a running program's line on its blocks. The code is exactly
 * generatePython's: it is generated once more with a marker before each
 * statement, and the markers taken out again. `now`: the canvas as it is at
 * this moment (writtenPython), in the middle of a drag too, to find a block on
 * it; not the program to run.
 */
export function generateWithLines(workspace, targetId, { now = false } = {}) {
  const code = now ? writtenPython(workspace, targetId) : generatePython(workspace, targetId)
  const made = typedOf(workspace) ? blocksPython(workspace, targetId) : code
  const blockAt = []
  const marked = markedPython(workspace, targetId)
  const out = []
  const indent = (s) => s.match(/^\s*/)[0].length
  let pending = null
  for (const line of marked.split('\n')) {
    const m = /^\s*#@@'(.*)'$/.exec(line)
    // break and continue mark their line twice, their own id and then their loop's (Blockly's
    // generator, for a loop's highlighting): the line is theirs, not the loop's around them.
    if (m) {
      const around = pending && workspace.getBlockById(pending)?.getSurroundParent?.()
      let inside = false
      for (let b = around; b && !inside; b = b.getSurroundParent()) inside = b.id === m[1]
      if (!inside) pending = m[1]
      continue
    }
    out.push(line)
    if (pending) { blockAt[out.length] = pending; pending = null; continue }
    // A line with no marker belongs to the block of the nearest line above
    // it at its indent or less: the rest of a statement's code to that
    // statement's block, an `elif` or `else:` to its if block (not to the
    // last block of the branch above it, as if that branch ran).
    if (!line.trim()) continue
    for (let at = out.length - 1; at > 0; at--) {
      const above = out[at - 1]
      if (!above.trim() || indent(above) > indent(line)) continue
      if (blockAt[at]) blockAt[out.length] = blockAt[at]
      break
    }
  }
  if (out.join('\n') !== made) return { code, blockAt: [] }
  if (made === code) return { code, blockAt }
  // The program as it was typed: its statements are the blocks', on lines of its own.
  const typedAt = []
  for (const [line, typed] of linesIn(code, made)) if (blockAt[line]) typedAt[typed] = blockAt[line]
  for (let n = 2; n <= code.split('\n').length; n++) typedAt[n] ??= typedAt[n - 1]
  return { code, blockAt: typedAt }
}

/** Devices whose blocks appear in a workspace, by block-type prefix (the Pins blocks are the MicroPython / CircuitPython board's). */
export function devicesUsed(workspace) {
  const used = new Set()
  for (const block of workspace.getAllBlocks(false)) {
    for (const id of Object.keys(DEVICE_IMPORT)) {
      if (block.type.startsWith(`${id}_`)) used.add(id)
    }
    if (block.type.startsWith('pins_')) used.add('generic')
  }
  return used
}

/** Very small Python highlighter for the read-only "Python" tab. */
const KEYWORDS =
  'and|as|break|class|continue|def|elif|else|except|False|finally|for|from|if|' +
  'import|in|is|None|not|or|pass|raise|return|True|try|while|with'

export function highlightPython(source) {
  // One pass, so a keyword inside a string (or a span we just emitted) is
  // never re-highlighted.
  const token = new RegExp(
    `(#[^\\n]*)|('(?:[^'\\\\\\n]|\\\\.)*'|"(?:[^"\\\\\\n]|\\\\.)*")|\\b(${KEYWORDS})\\b|(\\b\\d+\\.?\\d*\\b)`,
    'g',
  )
  let out = ''
  let last = 0
  let match
  while ((match = token.exec(source))) {
    out += escapeHtml(source.slice(last, match.index))
    const cls = match[1] ? 'c' : match[2] ? 's' : match[3] ? 'k' : 'n'
    out += `<span class="${cls}">${escapeHtml(match[0])}</span>`
    last = token.lastIndex
  }
  return out + escapeHtml(source.slice(last))
}

function escapeHtml(text) {
  return text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
}
