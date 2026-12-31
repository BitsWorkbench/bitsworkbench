/**
 * Typed Python on show as blocks, written back as it was typed.
 *
 * What an edited program promises (docs/typed-programs.md says it in full): a
 * statement nobody changed is written with the words it was typed with, in its
 * place; one with a block changed in it, with its own words around the change.
 *
 * So each block made from typed Python keeps, in its `data` (`typed`), the words
 * it was typed with, with holes where its inputs and bodies go:
 *
 *   p   the program it is of (the record's id): in any other it is a block like any
 *   n   its number in the program
 *   t   its words: text, [input, number of the value typed there, order], { s: body }, { g: 1 } where `global` goes
 *   o   a value's order, for brackets around it
 *   w   1 for `1, 2` with no brackets round it
 *   s   what it was when it was made (sigOf): changed, it writes its own Python (writeOwn)
 *   b   blank lines above it; at: a top-level statement's place in the program
 *   v   the variables its fields named
 *   u   a statement's: the number of the one it is in
 *   def a function's { g: its `global` lines, to: the last number in it, d: its docstring, in: its inputs' names }
 *   c   the comment its words already say (a docstring)
 *
 * And a statement put in a function or changed since keeps which of its
 * variables are the function's own (`own`, beside `typed`: keepOwners).
 *
 * And the workspace keeps a record (`typedProgram`), saved with the blocks:
 *
 *   id, text   the program, exactly as it was typed
 *   made       a mark of what its blocks write untouched: while they do, the program is `text`, to the letter
 *   top        its own first lines (docstring, imports, `x = None`), which no block shows; doc: a docstring in them
 *   has        the imports those bring; alias, narrow: names imported by name (sleep: 'time.sleep'; RED: 'colors')
 *   names, defs  its variables and functions, always spelled as typed; motors, pins: whether it sets those up itself
 *   taken      names that are something else in it (an import, a class, a grey function's own): no variable or function put in since is written so;
 *   early      functions it uses before the line that makes them
 *              modules: those of them that are a module by its own name wherever they are imported
 */
import * as Blockly from 'blockly/core'
import { parser } from '@lezer/python'
import { asking, need, allNeeds } from './context.js'
import { importLines, modulesOf } from './generate.js'
import { projectModules } from './modules.js'
import { boundBy, namesIn, usedIn } from './names.js'

const KEY = 'typedProgram'

Blockly.serialization.registry.register(KEY, {
  // Before the blocks: what they write depends on it.
  priority: Blockly.serialization.priorities.VARIABLES + 10,
  save: (ws) => ws.typedProgram ?? null,
  // (`checked`: the program as it last passed the check, and its blocks: check.js. Other blocks have not been looked at.)
  load: (state, ws) => {
    ws.typedProgram = state
    ws.checked = null
  },
  clear: (ws) => {
    ws.typedProgram = null
    ws.checked = null
  },
})

// Blockly takes `b` and `B` for one variable, and an input given the name of one would rename the other wherever
// it is. A name is found by its own spelling first, and in a typed program by nothing else.
const { getVariable } = Blockly.VariableMap.prototype
Blockly.VariableMap.prototype.getVariable = function (name, type = '') {
  const same = this.getVariablesOfType(type).find((variable) => variable.getName() === name)
  return same ?? (this.workspace?.typedProgram ? null : getVariable.call(this, name, type))
}

/**
 * `fn`, which loads blocks and may fail: Blockly stops at a block that does not
 * fit with what it had set for the whole page left as it was then, and nothing
 * done after that could be undone.
 */
export function loading(fn) {
  const undo = Blockly.Events.getRecordUndo()
  const group = Blockly.Events.getGroup()
  try {
    return fn()
  } finally {
    Blockly.Events.setRecordUndo(undo)
    Blockly.Events.setGroup(group)
  }
}

/** What the workspace keeps of the typed program its blocks came from, or null for one built from blocks. */
export function typedOf(workspace) {
  return workspace.typedProgram ?? null
}

/** A short mark of a text (cyrb53). */
export function markOf(text) {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return `${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}.${text.length}`
}

const read = new WeakMap() // block -> { data, typed }

/** The words a block was typed with, if it is of the typed program in its workspace; else null. */
export function keptOf(block) {
  const program = block?.workspace?.typedProgram
  if (!program || !block.data) return null
  let was = read.get(block)
  if (was?.data !== block.data) {
    let typed = null
    try {
      typed = JSON.parse(block.data)?.typed ?? null
    } catch {
      // not ours
    }
    read.set(block, (was = { data: block.data, typed }))
  }
  return was.typed?.p === program.id ? was.typed : null
}

export const holesOf = (kept) => new Set(kept.t.filter(Array.isArray).map(([name]) => name))

/** A variable field's name; the typed one, for a variable the student has renamed since. */
function typedName(block, field) {
  const typed = keptOf(block)?.v?.[field.name]
  const inputs = inputsNow(block)
  // (Where an input has another name since, the variable of the name it was typed with is the program's, and not it.)
  if (typed && field.getValue() === (inputs?.get(typed)?.id ?? VARIABLE + typed)) return typed
  // (A new variable may have the name a renamed one was typed with.)
  return renamed.has(field.getText()) || inputs?.has(field.getText()) ? `new ${field.getText()}` : field.getText()
}

/** The names of a function's inputs now, as Python has them; a hat from a loaded part has those it was typed with. */
const inputsOf = (def, kept, gen) => (def.argData_ ? def.argData_.map(({ model }) => gen.getVariableName(model.getId())) : kept.in)

/** Whether a block makes a function: "to do something", or a loaded part's own (its name field has `namesFunction`, as those of the blocks that use one). */
export const isFunction = (block) => /^procedures_def/.test(block?.type) || !!block?.getField('NAME')?.namesFunction

/** The inputs of the function a block is in that have another name since: typed name -> { id, name } of the variable each is now; null for none. */
function inputsNow(block) {
  const def = block.getRootBlock()
  const was = keptOf(def)?.def?.in
  if (!was || was.length !== def.argData_?.length) return null
  const now = new Map()
  def.argData_.forEach(({ model }, i) => {
    if (model.getName() !== was[i]) now.set(was[i], { id: model.getId(), name: model.getName() })
  })
  return now.size ? now : null
}

/** The variables of the program being written that the student has renamed since: typed name -> the name Python has for it. */
let renamed = new Map()

function renamesIn(workspace, gen, program) {
  const vars = workspace.getVariableMap()
  const out = new Map()
  for (const name of program.names) {
    const variable = vars.getVariableById(VARIABLE + name)
    if (variable && variable.getName() !== name) out.set(name, gen.getVariableName(variable.getId()))
  }
  return out
}

/** The id of a typed variable is this and its name (convert/to-blocks.js). */
export const VARIABLE = 'py-var-'

/**
 * Python with these names (a Map: old -> new) changed where they are the
 * program's: not one a class, a lambda or a function in this Python has for
 * itself, not an attribute, and not another function's keyword.
 */
function rename(code, names, program, shown = false) {
  if (!names.size || ![...names.keys()].some((name) => code.includes(name))) return code
  const at = namesIn(code, { shown }).filter((n) => names.has(n.name) && !n.inner && n.kind !== 'import' && (n.kind !== 'keyword' || program.defs.includes(n.callee)))
  for (const { from, to, name } of at.reverse()) code = code.slice(0, from) + names.get(name) + code.slice(to)
  return code
}

/** A block's words as one piece of Python, a name in each hole; `partOf` finds the holes again. */
const pieceOf = (kept) => kept.t.map((part, i) => (typeof part === 'string' ? part : part.s || part.g ? `    __hole${i}__\n` : `__hole${i}__`)).join('')

/** A block's words with the names that were changed since. */
function wordsNow(block, gen, kept, program) {
  const inputs = inputsNow(block)
  if (!renamed.size && !inputs) return kept.t
  const names = inputs ? new Map([...renamed, ...[...inputs].map(([typed, { id }]) => [typed, gen.getVariableName(id)])]) : renamed
  return rename(pieceOf(kept), names, program, !!kept.def)
    .split(/((?: {4})?__hole\d+__\n?)/)
    .flatMap((text) => {
      const hole = /^( {4})?__hole(\d+)__(\n?)$/.exec(text)
      if (!hole) return [text]
      const part = kept.t[Number(hole[2])]
      return part.s || part.g || !hole[3] ? [part] : [part, hole[3]]
    })
}

/** Python in the program's words as they are now: its own lines that no block holds. */
const textNow = (text, program) => rename(text, renamed, program)

/**
 * A variable or a function was renamed (a Blockly event): the grey Python that
 * means it says so too, as the blocks do, in the same step of undo.
 */
export function followRename(workspace, event, gen) {
  const program = typedOf(workspace)
  const { VAR_RENAME, BLOCK_CHANGE } = Blockly.Events
  if (!program || !event.recordUndo) return
  if (event.type === BLOCK_CHANGE && event.element === 'field' && workspace.getBlockById(event.blockId)?.argData_?.some(({ argId }) => argId === event.name)) return followInput(workspace, event, gen)
  if (event.type === Blockly.Events.BLOCK_CREATE) return event.ids?.forEach((id) => ownFunction(workspace.getBlockById(id), event.group))
  const defs = () => workspace.getAllBlocks(false).filter(isFunction)
  const changed = event.type === BLOCK_CHANGE && event.element === 'field' && event.name === 'NAME' ? workspace.getBlockById(event.blockId) : null
  if (isFunction(changed)) ownFunction(changed, event.group)
  // (The name it had in Python: `list2` for a variable called list. Asked by itself: the new name may differ only in its capitals.)
  const had = (kind, name) => (changed && !byBlockly(changed) ? name : asTyped(gen, workspace, () => gen[kind](name)))
  const names = asTyped(gen, workspace, () => {
    if (event.type === VAR_RENAME) return new Map([[event.oldName, gen.getVariableName(event.varId)]])
    // (A copy of a function takes a name of its own: the one it was copied from has the old one still.)
    if (!isFunction(changed) || defs().some((b) => b.getFieldValue('NAME') === event.oldValue)) return new Map()
    const name = changed.getFieldValue('NAME')
    return new Map([[event.oldValue, byBlockly(changed) ? gen.getProcedureName(name) : name]])
  })
  if (!names.size) return
  for (const [name, now] of [...names]) {
    names.delete(name)
    names.set(had(event.type === VAR_RENAME ? 'getVariableName' : 'getProcedureName', name), now)
  }
  const group = Blockly.Events.getGroup()
  Blockly.Events.setGroup(event.group)
  try {
    for (const block of workspace.getAllBlocks(false)) {
      if (/^ocb_python/.test(block.type)) {
        const code = block.getFieldValue('CODE')
        const now = rename(code, names, program)
        if (now !== code) block.setFieldValue(now, 'CODE')
      } else if (changed && !isFunction(block)) {
        for (const field of block.getFields()) if (field.namesFunction && names.has(field.getValue())) field.setValue(names.get(field.getValue()))
      }
    }
  } finally {
    Blockly.Events.setGroup(group)
  }
}

/** Blockly names these itself, each another name, and writes their names its own way. */
const byBlockly = (def) => /^procedures_/.test(def.type)

/** `name`, or failing that `name2`, `name3` ...: the first not in `used`. */
function firstFree(name, used) {
  let free = name
  for (let n = 2; used.has(free); n++) free = `${name}${n}`
  return free
}

/** A new or renamed function takes a name no other has: a loaded part's too, which Blockly does not know of. */
function ownFunction(block, group) {
  if (!isFunction(block)) return
  const others = block.workspace.getAllBlocks(false).filter((b) => b !== block && isFunction(b) && !(byBlockly(b) && byBlockly(block)))
  const name = block.getFieldValue('NAME')
  const free = firstFree(name, new Set(others.map((b) => b.getFieldValue('NAME'))))
  if (free === name) return
  const was = Blockly.Events.getGroup()
  Blockly.Events.setGroup(group)
  block.setFieldValue(free, 'NAME')
  Blockly.Events.setGroup(was)
}

/** A name for `block` to give a value to, that a typed program does not use yet outside the blocks `mine`: `name` itself where it is free. */
export function freeName(block, name, mine = []) {
  const { workspace } = block
  const program = typedOf(workspace)
  if (!program) return name
  const used = new Set(usedIn(program.text ?? ''))
  for (const other of [...program.names, ...program.defs, ...(program.taken ?? [])]) used.add(other)
  for (const other of workspace.getAllBlocks(false)) {
    if (mine.includes(other)) continue
    if (/^ocb_python/.test(other.type)) usedIn(other.getFieldValue('CODE')).forEach((one) => used.add(one))
    if (isFunction(other)) used.add(pythonName(other.getFieldValue('NAME')))
    for (const field of other.getFields()) if (field instanceof Blockly.FieldVariable) used.add(pythonName(field.getText()))
    other.getVars?.().forEach((one) => used.add(pythonName(one)))
  }
  return firstFree(name, used)
}

// What gives a value to the names it has in the palette, which nobody chose.
const GIVES = /^(controls_for(Each)?|radio_on_message|ocb_unpack|ocb_with)$/

/** A block from the palette, put in a typed program: it counts with, or receives in, a name of its own. */
function ownNames(block) {
  if (!typedOf(block.workspace)) return
  const all = block.getDescendants(false)
  for (const one of all.filter(({ type }) => GIVES.test(type))) {
    for (const field of [...one.getFields()]) {
      if (!(field instanceof Blockly.FieldVariable)) {
        if (field.name === 'NAME' && field.getValue()) field.setValue(freeName(block, field.getValue(), all))
        continue
      }
      const name = field.getText()
      const free = freeName(block, name, all)
      if (free === name) continue
      const [was, now] = [field.getValue(), Blockly.Variables.getOrCreateVariablePackage(block.workspace, null, free, '').getId()]
      all.forEach((b) => b.renameVarById(was, now))
    }
  }
}
// Blockly makes it as it is dragged out, or picked with the keyboard.
const { getTargetBlock } = Blockly.dragging.BlockDragStrategy.prototype
Blockly.dragging.BlockDragStrategy.prototype.getTargetBlock = function () {
  const made = getTargetBlock.call(this)
  if (this.block.isInFlyout && made !== this.block && !made.isInFlyout) ownNames(made)
  return made
}

/**
 * A function's input was given another name (Blockly gives it another variable):
 * the lines of the function that use it go with it, and so does the Python that
 * gives it by name, in the same step of undo.
 */
function followInput(workspace, event, gen) {
  const program = typedOf(workspace)
  const def = workspace.getBlockById(event.blockId)
  if (!keptOf(def)) return
  const { model } = def.argData_.find(({ argId }) => argId === event.name)
  const was = workspace.getVariableMap().getAllVariables().find((v) => v.getName() === event.oldValue)
  const [name, callee] = asTyped(gen, workspace, () => [gen.getVariableName(model.getId()), gen.getProcedureName(def.getFieldValue('NAME'))])
  const had = asTyped(gen, workspace, () => gen.getVariableName(event.oldValue))
  const names = new Map([[had, name]])
  const group = Blockly.Events.getGroup()
  Blockly.Events.setGroup(event.group)
  try {
    const inside = new Set(def.getDescendants(false))
    for (const block of workspace.getAllBlocks(false)) {
      if (/^ocb_python/.test(block.type)) {
        const code = block.getFieldValue('CODE')
        const now = renameInput(inside.has(block) ? rename(code, names, program) : code, names, callee)
        if (now !== code) block.setFieldValue(now, 'CODE')
      } else if (was && block !== def && inside.has(block)) {
        for (const input of block.inputList) for (const field of input.fieldRow) if (field instanceof Blockly.FieldVariable && field.getValue() === was.getId()) field.setValue(model.getId())
      }
    }
  } finally {
    Blockly.Events.setGroup(group)
  }
}

/** Python with a function's input given by its new name in the calls of it. */
function renameInput(code, names, callee) {
  for (const { from, to, name } of namesIn(code).filter((n) => n.kind === 'keyword' && n.callee === callee && names.has(n.name)).reverse()) code = code.slice(0, from) + names.get(name) + code.slice(to)
  return code
}

/** A name on a block as Python has it. (Letters are of any language, as in Python.) */
const pythonName = (name) => name.trim().replace(/[^\p{L}\p{N}_]/gu, '_')

/** The ways a name can be written: as it is, and as blocks write one with an accent. */
const spellings = (name) => [pythonName(name), encodeURI(name.trim().replace(/ /g, '_')).replace(/\W/g, '_')]

/**
 * Why a typed program's variable cannot take a name, or null: 'taken', the
 * program uses that name for something else, and two things would be one;
 * 'imported', the name it has is an import's.
 */
export function whyNotRename(workspace, from, to, python) {
  if (!typedOf(workspace)) return null
  const was = pythonName(from)
  if (was === pythonName(to)) return null
  const star = [...python.matchAll(/^from (\S+) import \*/gm)].some(([, module]) => modulesOf(was).includes(module))
  if (star || namesIn(python).some((n) => n.name === was && n.kind === 'import' && !n.inner)) return 'imported'
  // (Blocks take `b` and `B` for one name, so here they are.)
  const used = new Set([...usedIn(python)].filter((name) => !spellings(from).includes(name)).map((name) => name.toLowerCase()))
  return spellings(to).some((name) => used.has(name.toLowerCase())) ? 'taken' : null
}

/** What a block says itself: its fields, its shape, and the blocks in inputs that are no holes in its words. */
export function sigOf(block, holes = new Set()) {
  const def = /^procedures_def/.test(block.type)
  const out = [block.type]
  for (const input of block.inputList) {
    for (const field of input.fieldRow) {
      if (!field.name || !(field.SERIALIZABLE || field.EDITABLE) || (def && field.name !== 'NAME')) continue
      out.push(field.name, field instanceof Blockly.FieldVariable ? typedName(block, field) : String(field.getValue()))
    }
    if (input.type !== Blockly.inputs.inputTypes.VALUE || holes.has(input.name)) continue
    const child = input.connection.targetBlock()
    out.push(input.name, child ? sigOf(child) : '')
  }
  // (The ids a function's inputs carry are new at each load.)
  const extra = block.saveExtraState ? JSON.stringify(block.saveExtraState(), (k, v) => (k === 'id' || k === 'argId' ? undefined : v)) : block.mutationToDom ? Blockly.Xml.domToText(block.mutationToDom()) : ''
  out.push(extra ?? '')
  return JSON.stringify(out)
}

// A line's end inside a string is part of the string: it stands aside while lines are indented.
const LINE_END = '\uE00A'
export const hasMark = (text) => text.includes(LINE_END)

/** Python with the line ends in its strings standing aside. */
export function shield(code) {
  if (!code.includes('\n') || !/['"]/.test(code)) return code
  const cuts = []
  parser.parse(code).iterate({
    enter: (n) => {
      if (n.name !== 'String' && n.name !== 'FormatString') return
      cuts.push([n.from, n.to])
      return false
    },
  })
  let out = ''
  let last = 0
  for (const [from, to] of cuts) {
    out += code.slice(last, from) + code.slice(from, to).replaceAll('\n', LINE_END)
    last = to
  }
  return out + code.slice(last)
}
/** A shielded value on one line: what it was typed over several lines in may not go where it goes. */
export const onOneLine = (code) => code.replace(/[ \t]*\\?\n[ \t]*/g, ' ')
export const unshield = (code) => code.replaceAll(LINE_END, '\n')

/**
 * The Python a block writes itself, with placeholders for these inputs and for
 * its bodies: { code, order, orders, definitions, asked }, `asked` what it needs
 * (an import, a setup line).
 */
export function ownWords(block, gen, own, holes) {
  const orders = {}
  const mine = Object.create(gen)
  // (A helper function another block has brought already is there, by the name it has.)
  const there = Object.fromEntries(Object.keys(gen.functionNames_ ?? {}).filter((name) => gen.definitions_?.[name]).map((name) => [name, gen.definitions_[name]]))
  mine.definitions_ = Object.assign(Object.create(null), there)
  mine.valueToCode = (b, name, order) => {
    if (b !== block || !holes.has(name)) return gen.valueToCode(b, name, order)
    orders[name] = order
    // (A block switched off is an empty place, and so is grey Python with nothing in it.)
    return says(b.getInputTargetBlock(name)) ? `__v_${name}__` : ''
  }
  mine.statementToCode = (b, name) => (b === block ? `${gen.INDENT}__s_${name}__\n` : gen.statementToCode(b, name))
  mine.scrub_ = (b, code) => code
  let { made, asked } = asking(() => own.call(mine, block, mine))
  const definitions = Object.fromEntries(Object.entries(mine.definitions_).filter(([name]) => !(name in there)))
  // A function writes itself among the definitions.
  if (made === null) {
    const key = Object.keys(definitions).find((k) => k.startsWith('%'))
    made = definitions[key] ? `${definitions[key].trimEnd()}\n` : ''
    delete definitions[key]
  }
  const [code, order = null] = Array.isArray(made) ? made : [made]
  return { code, order, orders, definitions, asked }
}

/** Whether there is a value in a place. */
const says = (block) => !!block?.isEnabled() && !(block.type === 'ocb_python_value' && !block.getFieldValue('CODE').trim())

/** The functions a block and those in it name: the program's own, whatever a module calls by that name. */
const functionsNamedIn = (block, gen) =>
  block.getDescendants(false).flatMap((b) => [...[...b.getFields()].filter((f) => f.namesFunction).map((f) => f.getValue()), ...(b.getProcedureCall ? [gen.getProcedureName(b.getProcedureCall())] : [])])

// Which grey Python stands aside, as nothing at all, while the program is written to be looked at.
let aside = null
/** Within `fn`, grey Python for which `test(code, isValue)` holds is written as `pass`, or `None` for a value. */
export function leavingAside(test, fn) {
  aside = test
  try {
    return fn()
  } finally {
    aside = null
  }
}

/** The generator of a block (`own`), for a workspace that shows a typed program. */
function writer(own) {
  // (An `if` is left out where Blockly marks each block's statement: its generator would do it, and does not.)
  return function (block, gen) {
    const code = written.call(this, block, gen)
    if (!gen.STATEMENT_PREFIX || !block.suppressPrefixSuffix || typeof code !== 'string' || !code) return code
    const mark = gen.injectId(gen.STATEMENT_PREFIX, block)
    return code.startsWith(mark) ? code : mark + code
  }
  function written(block, gen) {
    const kept = keptOf(block)
    if (aside && /^ocb_python/.test(block.type) && aside(block.getFieldValue('CODE'), !!block.outputConnection)) return block.outputConnection ? ['None', 0] : 'pass\n'
    if (kept) return write(block, gen, kept, own)
    if (!/^(ocb_python|procedures_|ocb_on_start|ocb_forever)/.test(block.type) && meetsTaken(block, gen, own)) return writeOwn(block, gen, { t: [] }, own, new Set())
    const code = own.call(this, block, gen)
    return /^ocb_python/.test(block.type) ? (Array.isArray(code) ? [shield(code[0]), code[1]] : shield(code)) : code
  }
}

function write(block, gen, kept, own) {
  // (`1, 2` with no brackets is two values anywhere but where it was typed: there, valueAt asks for it.)
  const here = inPlace === block
  inPlace = null
  if ((!kept.w || here) && isAsTyped(block, kept, gen)) {
    const counter = freshCounter(block, gen, kept)
    const pieces = wordsNow(block, gen, kept, typedOf(block.workspace)).map((part, i) => {
      if (typeof part === 'string') return i || !counter ? part : part.replace(/^for\s+\w+/u, `for ${counter}`)
      if (Array.isArray(part)) return valueAt(block, gen, part)
      return part.s ? bodyAt(block, gen, part.s) : docstringOf(block, gen, kept) + globalsOf(block, gen, kept)
    })
    if (!pieces.includes(null)) return kept.o === undefined ? pieces.join('') : [pieces.join(''), kept.o]
  }
  return writeOwn(block, gen, kept, own, holesOf(kept))
}

/**
 * A repeat does not show the counter it was typed with (`for i in range(3):`).
 * Where a line put in, changed or moved since would meet it, the repeat counts
 * with a name of its own instead; null while no line does. (Lines typed below
 * it that read what it leaves keep it as it is.)
 */
function freshCounter(block, gen, kept) {
  if (block.type !== 'controls_repeat_ext') return null
  const counter = /^for\s+([\p{L}\p{N}_]+)/u.exec(kept.t[0])?.[1]
  if (!counter) return null
  used ??= usersOf(block.workspace, gen)
  const meets = (used.get(counter) ?? []).filter((user) => user.line !== block && sees(user, block, counter, gen))
  return meets.length && !meets.some((user) => !user.sets && asPlaced(user, block)) ? gen.nameDB_.getDistinctName(counter, Blockly.Names.NameType.VARIABLE) : null
}

/** Who uses each name: name -> [{ line, block, sets }], `sets` where all it does is give it a value. */
let used = null
function usersOf(workspace, gen) {
  const out = new Map()
  const lineOf = (block) => { while (block.outputConnection && block.getParent()) block = block.getParent(); return block }
  const add = (name, block, sets) => {
    if (!out.has(name)) out.set(name, [])
    out.get(name).push({ line: lineOf(block), block, sets })
  }
  for (const block of workspace.getAllBlocks(false)) {
    if (/^ocb_python/.test(block.type)) usedIn(block.getFieldValue('CODE')).forEach((name) => add(name, block, false))
    for (const input of block.inputList) for (const field of input.fieldRow) if (field instanceof Blockly.FieldVariable) add(gen.getVariableName(field.getValue()), block, block.type === 'variables_set')
  }
  return out
}

const isLoop = (block) => /^(controls_(repeat|for|while)|ocb_forever)/.test(block.type)
const around = (block) => { const out = []; for (let b = block.getSurroundParent(); b; b = b.getSurroundParent()) out.push(b); return out }
/** Whether one statement stands above another in the same stack. */
function isAbove(a, b) {
  const order = a.getRootBlock().getDescendants(true)
  return order.indexOf(a) < order.indexOf(b)
}

/** Whose a name is where a block stands: the function typed with one of its own, or null for the program's. */
function scopeOf(block, name, gen) {
  const def = block.getRootBlock()
  const kept = keptOf(def)?.def
  if (!kept || kept.g.some((line) => usedIn(line).has(name))) return null
  const gives = (b) => {
    if (b === def) return inputsOf(def, kept, gen).includes(name)
    if (/^ocb_python/.test(b.type)) return !b.outputConnection && !!keptOf(b) && boundBy(b.getFieldValue('CODE')).has(name)
    return ownedBy(b, keptOf(def), gen).has(name)
  }
  return def.getDescendants(false).some(gives) ? def : null
}

/** Whether a line would find a repeat's counter where it looks for its own value, or lose its value to it. */
function sees({ line, sets }, repeat, counter, gen) {
  if (scopeOf(line, counter, gen) !== scopeOf(repeat, counter, gen)) return false
  // (A loop around it that counts with the name itself gives it that.)
  const counts = (b) => /^controls_for(Each)?$/.test(b.type) && gen.getVariableName(b.getFieldValue('VAR')) === counter
  if ([line, ...around(line)].some((b) => counts(b) && !around(repeat).includes(b)) && !around(line).includes(repeat)) return false
  if (line.getRootBlock() !== repeat.getRootBlock()) return true
  const loops = around(repeat).filter(isLoop)
  const over = around(line)
  if (over.includes(repeat) || over.some((b) => loops.includes(b)) || loops.includes(line)) return true
  return !sets && !isAbove(line, repeat)
}

/** Whether a line that uses a name and a repeat stand to each other as they were typed. */
function asPlaced({ line, block }, repeat) {
  const [a, b] = [keptOf(line), keptOf(repeat)]
  const mine = keptOf(block)
  if (!a || !mine || !b) return false
  const fields = block.inputList.flatMap((input) => input.fieldRow).filter((field) => field instanceof Blockly.FieldVariable)
  if (!fields.every((field) => typedName(block, field) === mine.v?.[field.name])) return false
  const stays = (one, kept) => (keptOf(one.getSurroundParent())?.n ?? 0) === kept.u
  return stays(line, a) && stays(repeat, b) && (line.getRootBlock() !== repeat.getRootBlock() || a.n < b.n === isAbove(line, repeat))
}

/** Whether a block says itself what it said when it was typed, and has something in each place. */
function isAsTyped(block, kept, gen) {
  if (!asked.has(block)) {
    const holes = holesOf(kept)
    // (Grey Python with a name changed all through the program is as typed too.)
    const renamedOnly = () => /^ocb_python/.test(block.type) && block.getFieldValue('CODE') === wordsNow(block, gen, kept, typedOf(block.workspace)).join('')
    asked.set(block, [...holes].every((name) => says(block.getInputTargetBlock(name))) && (markOf(sigOf(block, holes)) === kept.s || renamedOnly()))
  }
  return asked.get(block)
}

/** The answers, while one program is written. */
let asked = new Map()

/** The value being written in the very hole it was typed in. */
let inPlace = null

/** The value in a hole: unchanged where it was typed, as it was; else in the brackets it needs. Null for none. */
function valueAt(block, gen, [name, n, order]) {
  const child = block.getInputTargetBlock(name)
  if (!child) return null
  const kept = keptOf(child)
  if (kept?.n === n && isAsTyped(child, kept, gen)) {
    inPlace = child
    return [gen.blockToCode(child)].flat()[0] || null
  }
  return gen.valueToCode(block, name, order) || null
}

/** The blocks in a body; `pass` for none, unless the function's `return` follows. */
const bodyAt = (block, gen, name) => gen.statementToCode(block, name) || (block.getInputTargetBlock('RETURN')?.isEnabled() ? '' : `${gen.INDENT}pass\n`)

/**
 * A changed block's own Python, as a block from the palette writes it, with the
 * values and bodies in it as they were. Grey Python is what the student wrote.
 */
function writeOwn(block, gen, kept, own, holes) {
  // What was typed apart from this block, or put in since, asks for what it needs itself.
  const apart = new Set(holes)
  for (const { name, connection, type } of block.inputList) if (type === Blockly.inputs.inputTypes.VALUE && connection.targetBlock()?.getDescendants(false).some(keptOf)) apart.add(name)
  const made = ownWords(block, gen, own, apart)
  // (A helper function some blocks write, with the imports it runs with.)
  if (Object.entries(made.definitions).some(([key, text]) => key !== 'variables' && !isImport(text))) Object.assign(gen.definitions_, { ...made.definitions, variables: gen.definitions_.variables })
  let code = shield(made.code)
  if (kept.def) {
    code = code.replace(/^( *)global .*\n/m, '')
    const at = code.indexOf('\n') + 1
    // (A loaded part's own writes its inputs by the names the part has for them.)
    const inputs = byBlockly(block) ? null : /\(.*\)/s.exec(wordsNow(block, gen, kept, typedOf(block.workspace))[0])?.[0]
    code = (inputs ? code.slice(0, at).replace(/\(.*\)/, () => inputs) : code.slice(0, at)) + docstringOf(block, gen, kept) + globalsOf(block, gen, kept) + code.slice(at)
  }
  if (!/^ocb_python/.test(block.type)) code = withImports(code, made, block, gen, kept)
  code = code.replace(/^( *)__s_(\w+?)__\n/gm, (_, indent, name) => bodyAt(block, gen, name))
  code = code.replace(/__v_(\w+?)__/g, (_, name) => gen.valueToCode(block, name, made.orders[name]))
  return made.order === null ? code : [code, made.order]
}

const isImport = (text) => /^(from\s+\S+\s+)?import\s/.test(text)

/** Whether a block put in since names a module, or something of one, by a name the program has for something else. */
function meetsTaken(block, gen, own) {
  const program = typedOf(block.workspace)
  // (Only a look: a helper function it would bring takes no name yet.)
  const db = gen.nameDB_
  const before = new Set(db.dbReverse)
  const helpers = { ...gen.functionNames_ }
  const { code, asked, definitions } = ownWords(block, gen, own, new Set(block.inputList.map((input) => input.name)))
  db.dbReverse = before
  gen.functionNames_ = helpers
  const { modules } = broughtBy({ has: [...importLines(asked), ...Object.values(definitions).filter(isImport)].flatMap(importsIn) })
  const top = broughtBy(program)
  const theirs = (name) => program.names.includes(name) || program.defs.includes(name) || ((program.taken ?? []).includes(name) && !program.modules?.includes(name))
  const mine = new Set(block.inputList.flatMap((input) => input.fieldRow).filter((field) => field instanceof Blockly.FieldVariable).map((field) => gen.getVariableName(field.getValue())))
  functionsNamedIn(block, gen).forEach((name) => mine.add(name))
  return [...usedIn(code)].some((name) => !mine.has(name) && theirs(name) && ((modules.has(name) && !(top.modules.has(name) && !program.names.includes(name))) || (modulesOf(name).length && !modulesOf(name).some((module) => top.names.get(`${module}.${name}`) === name))))
}

/** The names a program's own top brings: { stars, modules, names: 'time.sleep' -> 'sleep' }. */
function broughtBy(program) {
  const [stars, modules, names] = [[], new Set(), new Map()]
  for (const line of program.has) {
    const [, module, name, as] = /^from (\S+) import (\S+)(?: as (\S+))?$/.exec(line) ?? []
    if (name === '*') stars.push(module)
    else if (module) names.set(`${module}.${name}`, as ?? name)
    else if (/^import \w+$/.test(line)) modules.add(line.slice(7))
  }
  return { stars, modules, names }
}

/**
 * A changed block's Python with each name from a module found in the program: as
 * the program imports it, or by an import of just that name, which gives no
 * other line of the program a meaning. (`import time` only where nothing else
 * is called `time`; a name that is taken comes in under another.)
 */
function withImports(code, { asked, definitions }, block, gen, kept) {
  const program = typedOf(block.workspace)
  // A pin's setup is a line of the program's own.
  if ([...asked].some((key) => /^(pin_|adc)/.test(key))) need(...asked)
  const lines = [...importLines(asked), ...Object.values(definitions).filter(isImport)].flatMap(importsIn)
  const asks = broughtBy({ has: lines })
  const top = broughtBy(program)
  const typed = usedIn(pieceOf(kept))
  const mine = (name) => program.names.includes(name) || program.defs.includes(name)
  const covered = (name) => modulesOf(name).some((module) => top.stars.includes(module))
  // A block that already names what nothing at the top brings (no import at all, or one further down) is left to that.
  const lacks = [...typed].some((name) => modulesOf(name).length && !mine(name) && !covered(name) && ![...top.names.values()].includes(name) && !program.narrow[name])
  const taken = () => (every ??= namesOf(block.workspace))
  const bring = (module, name) => {
    let as = name
    while (taken().has(as)) as = as === name ? `${module}_${name}` : `${as}_`
    need(`narrow:${module}:${name}${as === name ? '' : ` as ${as}`}`)
    return as
  }
  /** What the program calls it, if it does. */
  const known = (full) => {
    const late = Object.keys(program.alias).find((name) => program.alias[name] === full && typed.has(name))
    const name = late ?? top.names.get(full)
    return name && !mine(name) ? name : null
  }
  const at = []
  const own = boundBy(code)
  for (const field of block.getDescendants(false).flatMap((b) => b.inputList).flatMap((input) => input.fieldRow)) if (field instanceof Blockly.FieldVariable) own.add(gen.getVariableName(field.getValue()))
  functionsNamedIn(block, gen).forEach((name) => own.add(name))
  if (kept.def) inputsOf(block, kept.def, gen).forEach((name) => own.add(name))
  const from = new Set([...asks.stars, ...top.stars, ...[...top.names.keys()].map((full) => full.slice(0, full.lastIndexOf('.')))])
  parser.parse(code).iterate({
    enter: (n) => {
      if (n.name === 'String') return false
      const text = code.slice(n.from, n.to)
      if (n.name === 'MemberExpression') {
        const [module, name] = text.split('.')
        if (!asks.modules.has(module) || !/^\w+$/.test(name ?? '')) return
        const as = known(text)
        if (as) at.push([n.from, n.to, as])
        else if ((top.modules.has(module) && !mine(module)) || typed.has(module)) return false
        else if (!taken().has(module)) need(`narrow-module:${module}`)
        else at.push([n.from, n.to, bring(module, name)])
        return false
      }
      if (n.name !== 'VariableName' || typed.has(text) || own.has(text)) return
      if (n.node.parent?.name === 'ArgList' && n.node.nextSibling?.name === 'AssignOp') return
      const modules = [...asks.names].filter(([, as]) => as === text).map(([full]) => full.slice(0, full.lastIndexOf('.')))
      // (A colour or a wheel by itself asks for nothing: the block around it does.)
      modules.push(...modulesOf(text).sort((a, b) => from.has(b) - from.has(a)))
      if (!modules.length) return
      const as = modules.map((module) => known(`${module}.${text}`)).find(Boolean)
      if (as) at.push([n.from, n.to, as])
      else if (!lacks && !(covered(text) && !mine(text))) at.push([n.from, n.to, bring(modules[0], text)])
    },
  })
  for (const [from, to, text] of at.reverse()) code = code.slice(0, from) + text + code.slice(to)
  return code
}

/** Every name the program uses for something, as typed and as it is now. */
let every = null
function namesOf(workspace) {
  const out = new Set([...usedIn(typedOf(workspace).text ?? ''), ...renamed.values(), ...programNames(workspace)])
  for (const block of workspace.getAllBlocks(false)) if (/^ocb_python/.test(block.type)) usedIn(block.getFieldValue('CODE')).forEach((name) => out.add(name))
  return out
}

/** The names the program itself gives a meaning: its variables and functions, as typed and as they are now. */
export function programNames(workspace) {
  const program = typedOf(workspace)
  const out = new Set([...(program?.names ?? []), ...(program?.defs ?? [])])
  for (const variable of workspace.getVariableMap().getAllVariables()) out.add(pythonName(variable.getName()))
  for (const block of workspace.getAllBlocks(false)) if (/^procedures_def/.test(block.type)) out.add(pythonName(block.getFieldValue('NAME')))
  return out
}

/** Whether a typed program has this name for something other than the function of `module` (a student's file): imported from elsewhere, or a class. */
export function takenFrom(program, module, name) {
  if (!program?.taken?.includes(name)) return false
  const lines = program.has.filter((line) => line.endsWith(` import ${name}`) || line.endsWith(` as ${name}`))
  return !lines.length || lines.some((line) => line !== `from ${module} import ${name}`)
}

const bound = new WeakMap() // what a block keeps -> the names its words give a value

/**
 * The names a statement in a function gives a value that are the function's own
 * and not the program's: those of the words it was typed with there, and those
 * it was found to have when it was last checked (keepOwners).
 */
function ownedBy(block, kept, gen) {
  const out = new Set()
  if (block.outputConnection) return out
  const k = keptOf(block)
  if (k && k.n > kept.n && k.n <= kept.def.to) {
    if (!bound.has(k)) bound.set(k, boundBy(pieceOf(k)))
    const inputs = inputsNow(block)
    bound.get(k).forEach((name) => out.add(inputs?.has(name) ? gen.getVariableName(inputs.get(name).id) : renamed.get(name) ?? name))
  }
  const own = block.data?.includes('"own"') ? JSON.parse(block.data).own : null
  if (own?.p === kept.p && own.n === kept.n) for (const id of own.v) if (block.workspace.getVariableMap().getVariableById(id)) out.add(gen.getVariableName(id))
  return out
}

const variablesIn = (block) => block.inputList.flatMap((input) => input.fieldRow).filter((field) => field instanceof Blockly.FieldVariable)

/**
 * Keeps with each block put in or changed since, in its `data` (`own`), which of
 * its variables are its function's own: `isOwn(block, name)` says so of the
 * program just checked. Blocks do not show it, and a line typed beside it that
 * says it may be deleted.
 */
export function keepOwners(workspace, gen, isOwn) {
  asTyped(gen, workspace, (program) => {
    for (const block of workspace.getAllBlocks(false)) {
      if (block.outputConnection) continue
      const fields = variablesIn(block)
      if (!fields.length) continue
      const def = keptOf(block.getRootBlock())
      const v = def?.def ? [...new Set(fields.map((field) => field.getValue()))].filter((id) => isOwn(block, gen.getVariableName(id))) : []
      const { own, ...data } = JSON.parse(block.data || '{}')
      if (!own && !v.length) continue
      const now = JSON.stringify(v.length ? { ...data, own: { p: program.id, n: def.n, v } } : data)
      if (now !== block.data) block.data = now === '{}' ? null : now
    }
  })
}

/** The variables each statement shows, as Python has them: its block's id -> their names, one for each place it shows one in. Not those of a value switched off. */
export function shownNames(workspace, gen) {
  return asTyped(gen, workspace, () => {
    const out = new Map()
    const line = (block) => (block.isEnabled() ? [...variablesIn(block).map((field) => gen.getVariableName(field.getValue())), ...block.inputList.filter((input) => input.type === Blockly.inputs.inputTypes.VALUE).flatMap((input) => (input.connection.targetBlock() ? line(input.connection.targetBlock()) : []))] : [])
    for (const block of workspace.getAllBlocks(false)) if (!block.outputConnection || !block.getParent()) out.set(block.id, line(block))
    return out
  })
}

/**
 * A function's `global` lines as typed, and one more for each variable a block
 * gives a value to that was put in or changed since: blocks share their
 * variables. A name the function still has as its own stays its own.
 */
function globalsOf(block, gen, kept) {
  if (!kept.def) return ''
  const program = typedOf(block.workspace)
  const g = kept.def.g.map((line) => textNow(line, program))
  const added = new Set()
  const here = new Set(inputsOf(block, kept.def, gen))
  const walk = (b) => {
    for (const child of b.getChildren(false)) {
      walk(child)
      if (child.outputConnection) continue
      const k = keptOf(child)
      const fields = variablesIn(child)
      const typedHere = k && k.n > kept.n && k.n <= kept.def.to
      // (Python typed elsewhere in the program gives the program's variables a value here too; a new piece says what it says.)
      if (/^ocb_python/.test(child.type)) boundBy(child.getFieldValue('CODE')).forEach((name) => (k && !typedHere ? added : here).add(name))
      else {
        const own = ownedBy(child, kept, gen)
        if (typedHere && fields.every((field) => typedName(child, field) === k.v?.[field.name])) own.forEach((name) => here.add(name))
        // (Name by name: `x, y = 1, 2` with another variable for `y` gives `x` its value as before.)
        else fields.map((field) => gen.getVariableName(field.getValue())).forEach((name) => (own.has(name) ? here : added).add(name))
      }
    }
  }
  walk(block)
  const more = [...added].filter((name) => !here.has(name) && !g.some((line) => new RegExp(`\\b${name}\\b`).test(line)))
  return [...g, ...(more.length ? [`global ${more.join(', ')}`] : [])].map((line) => `${gen.INDENT}${line}\n`).join('')
}

const docstringOf = (block, gen, kept) => (kept.def?.d && block.getCommentText() === kept.c ? `${gen.INDENT}${kept.def.d}\n` : '')

/** Whether a block's comment is in its words already (blocks/comments.js). */
export const saidAlready = (block, comment) => keptOf(block)?.c === comment

/** The blank lines a statement was typed with above it. */
export const blanksAbove = (block) => '\n'.repeat(keptOf(block)?.b ?? 0)

/** Within `fn`, this generator writes the typed program's blocks with their own words and names. */
export function asTyped(gen, workspace, fn) {
  const program = typedOf(workspace)
  const forBlock = gen.forBlock
  gen.forBlock = new Proxy(forBlock, { get: (all, type) => (typeof all[type] === 'function' ? writer(all[type]) : all[type]) })
  gen.init(workspace)
  const db = gen.nameDB_
  const { getName, getDistinctName } = db
  const [names, defs, vars] = [new Set(program.names), new Set(program.defs), workspace.getVariableMap()]
  // Blockly writes one name for `ball` and `BALL`, and another for `list`: the program's names are the student's.
  db.reset()
  db.setVariableMap(vars)
  // What the program has for something else is no name for a variable or a function put in since.
  const taken = new Set(program.taken)
  for (const name of [...names, ...defs, ...taken]) db.dbReverse.add(name)
  // Nor is a name with a number that nobody chose (`list2` for `list`) one the program uses, whatever gives it there.
  const inText = usedIn(program.text ?? '')
  db.getDistinctName = function (name, type) {
    for (;;) {
      const free = getDistinctName.call(this, name, type)
      if (!inText.has(free) || spellings(name).includes(free)) return free
    }
  }
  db.getName = function (nameOrId, type) {
    if (type === Blockly.Names.NameType.VARIABLE) {
      const name = vars.getVariableById(nameOrId)?.getName() ?? nameOrId
      if (names.has(name) && (!taken.has(name) || nameOrId === VARIABLE + name)) return name
    }
    if (type === Blockly.Names.NameType.PROCEDURE && defs.has(nameOrId.replace(/ /g, '_'))) return nameOrId.replace(/ /g, '_')
    return getName.call(this, nameOrId, type)
  }
  // A body with nothing in it but comments is an empty one.
  const { statementToCode } = gen
  gen.statementToCode = function (block, name) {
    const code = statementToCode.call(this, block, name)
    return code && !/^[ \t]*[^#\s]/m.test(code) ? `${code}${gen.INDENT}pass\n` : code
  }
  // (Variables first: a function's name gives way to theirs, wherever each is written.)
  for (const variable of vars.getAllVariables()) gen.getVariableName(variable.getId())
  renamed = renamesIn(workspace, gen, program)
  used = null
  every = null
  asked = new Map()
  try {
    return fn(program)
  } finally {
    renamed = new Map()
    delete db.getName
    delete db.getDistinctName
    delete gen.statementToCode
    gen.finish('')
    gen.forBlock = forBlock
  }
}

/** The statements that have not moved: the most that still stand in the order they were typed. */
function inPlaceStill(pieces) {
  const ends = [] // the last of the best run of each length
  const before = new Map()
  for (const piece of pieces) {
    if (piece.at === undefined) continue
    let k = ends.length
    while (k && ends[k - 1].at >= piece.at) k--
    before.set(piece, ends[k - 1])
    ends[k] = piece
  }
  const still = new Set()
  for (let piece = ends.at(-1); piece; piece = before.get(piece)) still.add(piece)
  return still
}

/**
 * The program's statements and functions, each function where it was typed:
 * right after the statement it stood below, wherever blocks have moved since.
 */
function inOrder(workspace, gen) {
  const pieces = []
  const defs = []
  // Where a stack stands on the canvas is no part of the program: it starts at "on start", and "forever" is last.
  const rank = { ocb_on_start: 0, ocb_forever: 2 }
  const tops = workspace.getTopBlocks(true).sort((a, b) => (rank[a.type] ?? 1) - (rank[b.type] ?? 1))
  for (const top of tops) {
    if (top.type === 'ocb_on_start' && top.isEnabled()) {
      // Its comment, then its blocks one by one.
      const comment = gen.scrub_(top, '', true)
      if (comment) pieces.push({ code: comment })
      for (let b = top.getInputTargetBlock('DO'); b; b = b.getNextBlock()) pieces.push({ at: keptOf(b)?.at, code: gen.blockToCode(b, true) })
      continue
    }
    const kept = keptOf(top)
    if (top.previousConnection) {
      // A stack on no hat: one by one too, so that a function that stood among them does still.
      for (let b = top; b; b = b.getNextBlock()) {
        const code = gen.blockToCode(b, true)
        if (code) pieces.push({ at: keptOf(b)?.at, code, loose: b === top && !kept })
      }
      continue
    }
    let code = gen.blockToCode(top)
    if (Array.isArray(code)) code = (gen.STATEMENT_PREFIX ? gen.injectId(gen.STATEMENT_PREFIX, top) : '') + gen.scrubNakedValue(code[0])
    if (code) (kept?.def ? defs : pieces).push({ at: kept?.at, code, loose: !kept })
  }
  defs.sort((a, b) => a.at - b.at)
  // (Right after it: a statement moved to just below may call the function.)
  const still = inPlaceStill(pieces)
  const out = []
  const place = (before) => { while (defs.length && defs[0].at < before) out.push(defs.shift()) }
  const next = (i) => pieces.slice(i).find((p) => still.has(p))?.at ?? Infinity
  // Blocks do not show where a function stands: one that a line put in or moved needs is made above that line.
  const early = new Set(typedOf(workspace).early)
  const nameOf = ({ code }) => /^def\s+([\p{L}\p{N}_]+)/mu.exec(code)?.[1]
  // (A function that stays Python needs what is in it once it is called, not where it stands.)
  const grey = new Set(pieces.filter((piece) => /^(\s*#[^\n]*\n|\s*\n)*def\s/.test(piece.code)))
  const made = new Map() // name -> its functions, with what each needs still to be looked at
  for (const def of [...grey, ...defs]) made.set(nameOf(def), [...(made.get(nameOf(def)) ?? []), def])
  const bring = (code) => {
    for (const name of usedIn(code)) {
      const mine = (made.get(name) ?? []).filter((def) => grey.has(def) || !early.has(name))
      if (mine.length) made.delete(name)
      for (const def of mine) {
        bring(def.code)
        // (With those typed above it: functions keep their order.)
        if (defs.includes(def)) for (const one of defs.filter((one) => one === def || (one.at < def.at && !early.has(nameOf(one))))) out.push(...defs.splice(defs.indexOf(one), 1))
      }
    }
  }
  place(next(0))
  pieces.forEach((piece, i) => {
    if (defs.length && !grey.has(piece)) bring(piece.code)
    out.push(piece)
    if (still.has(piece)) place(next(i + 1))
  })
  return [...out, ...defs].map(({ code, loose }, i) => (loose && i ? `\n${code}` : code)).join('')
}

/** The names an import line brings, each as a line of its own. */
export function importsIn(line) {
  const m = /^(from\s+\S+\s+import|import)\s+(.*)$/s.exec(line.replace(/#[^\n]*/g, '').replace(/[()\\]/g, ' ').replace(/\s+/g, ' ').trim())
  return m ? m[2].split(',').map((name) => name.trim()).filter(Boolean).map((name) => `${m[1]} ${name}`) : []
}

/**
 * The program: its own top lines, then its statements. `header(needs)` gives the
 * import and setup lines blocks ask for: only blocks put in since ask, and what
 * the program has at its top already is not written again.
 */
export function typedPython(workspace, gen, { header, notes }) {
  return asTyped(gen, workspace, (program) => {
    const body = inOrder(workspace, gen)
    const { variables, ...definitions } = gen.definitions_
    const needs = allNeeds()
    const { imports, setup } = header(needs, program)
    const wanted = [...imports, ...Object.values(definitions).filter(isImport)]
    for (const key of needs) {
      const [kind, module, name] = key.split(':')
      if (kind === 'narrow') wanted.push(`from ${module} import ${name}`)
      if (kind === 'narrow-module') wanted.push(`import ${module}`)
    }
    const has = new Set(program.has)
    const added = [...new Set(wanted)].filter((line) => !importsIn(line).every((one) => has.has(one)))
    // (Its docstring keeps its place: no name in it is a variable.)
    let top = program.doc ? program.top.slice(0, program.doc[1]) + textNow(program.top.slice(program.doc[1]), program) : textNow(program.top, program)
    // A docstring whose comment was changed is written from the comment.
    const doc = [...needs].find((key) => key.startsWith('docstring:'))?.slice('docstring:'.length)
    if (doc && program.doc) top = top.slice(0, program.doc[0]) + doc + top.slice(program.doc[1])
    // New imports go above the program's own, whose names then win; but `import radio` is always first of all, and nothing goes above a docstring.
    let at = 0
    if (added.length) {
      const first = [...top.matchAll(/^import radio[ \t]*(#.*)?(\n|$)/gm)].at(-1)
      if (program.doc) at = program.doc[1] + (doc ? doc.length - (program.doc[1] - program.doc[0]) : 0)
      if (at && top[at] === '\n') at++
      if (first && !added.includes('import radio')) at = Math.max(at, first.index + first[0].length)
    }
    // The student's own files (`from safety import *`) go after the last `import *`, and what the program imports
    // from them by name, so their functions are theirs and not the board's, as they write it; but not one with a
    // function whose name the program imports from elsewhere.
    const moduleOf = (line) => /^from (\w+) import \*$/.exec(line)?.[1]
    const own = added.filter((line) => projectModules().get(moduleOf(line))?.every((fn) => !takenFrom(program, moduleOf(line), fn.name)))
    const above = own.length ? new RegExp(`^from[ \\t]+(?:[\\w.]+[ \\t]+import[ \\t]*\\*|(?:${own.map(moduleOf).join('|')})[ \\t]+import\\b[ \\t]*(?:\\((?:#[^\\n]*|[^)#])*\\)|(?:\\\\\\n|[^\\n\\\\])*))[^\\n]*(?:\\n|$)`, 'gm') : null
    const last = above && [...top.matchAll(above)].filter((m) => m.index >= at).at(-1)
    const ownAt = last ? last.index + last[0].length : at
    const lines = (text) => (text && !text.endsWith('\n') ? `${text}\n` : text)
    const functions = Object.values(definitions).filter((text) => text && !isImport(text))
    const code = [
      lines(top.slice(0, at)),
      ...added.filter((line) => !own.includes(line)).map(lines),
      lines(top.slice(at, ownAt)),
      ...own.map(lines),
      lines(top.slice(ownAt)),
      ...setup.map(lines),
      ...functions.map((text) => `\n${lines(shield(text))}\n`),
      body,
      notes ? `\n${lines(notes)}` : '',
    ].join('')
    return `${unshield(code.replace(/^[ \t]+$/gm, '')).replace(/\n+$/, '')}\n`
  })
}

/**
 * Some of Blockly's blocks look at where they are a moment after they are put
 * there, and unplug what they hold or turn themselves off. In a workspace that
 * is not on show, each is given that look here.
 */
export function settle(workspace) {
  workspace.isDragging = () => false // (asked by some, and only a workspace on show has it)
  const Create = Blockly.Events.get(Blockly.Events.BLOCK_CREATE)
  for (const block of workspace.getAllBlocks(false)) block.onchange?.(new Create(block))
}
