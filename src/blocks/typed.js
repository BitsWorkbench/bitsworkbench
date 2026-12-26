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
 *   def a function's { f: its name, g: its `global` lines, l: names of its own, to: the last number in it, d: its docstring }
 *   c   the comment its words already say (a docstring)
 *
 * And the workspace keeps a record (`typedProgram`), saved with the blocks:
 *
 *   id, text   the program, exactly as it was typed
 *   made       a mark of what its blocks write untouched: while they do, the program is `text`, to the letter
 *   top        its own first lines (docstring, imports, `x = None`), which no block shows; doc: a docstring in them
 *   has        the imports those bring; alias, narrow: names imported by name (sleep: 'time.sleep'; RED: 'colors')
 *   names, defs  its variables and functions, always spelled as typed; motors, pins: whether it sets those up itself
 */
import * as Blockly from 'blockly/core'
import { parser } from '@lezer/python'
import { allNeeds, need } from './context.js'

const KEY = 'typedProgram'

Blockly.serialization.registry.register(KEY, {
  // Before the blocks: what they write depends on it.
  priority: Blockly.serialization.priorities.VARIABLES + 10,
  save: (ws) => ws.typedProgram ?? null,
  load: (state, ws) => {
    ws.typedProgram = state
  },
  clear: (ws) => {
    ws.typedProgram = null
  },
})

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

/** A variable field's name; the typed one, for a variable the student has renamed since everywhere. */
function typedName(block, field) {
  const typed = keptOf(block)?.v?.[field.name]
  return typed && renamed.get(typed)?.[1] === field.getText() ? typed : field.getText()
}

/** The names of the program being written that the student has changed since: typed -> [as Python writes it, as the blocks show it]. */
let renamed = new Map()

function renamesIn(workspace, gen, program) {
  const out = new Map()
  const vars = workspace.getVariableMap()
  const gone = new Set()
  for (const name of program.names) {
    const id = VARIABLE + name
    const variable = vars.getVariableById(id)
    if (!variable) gone.add(name)
    else if (variable.getName() !== name) out.set(name, [gen.getVariableName(id), variable.getName()])
  }
  for (const block of workspace.getAllBlocks(false)) {
    const kept = keptOf(block)
    // Renamed to another's name, the two are one variable now: the blocks say which.
    for (const [field, name] of Object.entries(kept?.v ?? {})) {
      const now = gone.has(name) && block.getField(field)
      if (now && now.getText() !== name) out.set(name, [gen.getVariableName(now.getValue()), now.getText()])
    }
    const name = kept?.def?.f && /^procedures_/.test(block.type) ? gen.getProcedureName(block.getFieldValue('NAME')) : null
    if (name && name !== kept.def.f) out.set(kept.def.f, [name, name])
  }
  return out
}

/** The id of a typed variable is this and its name (convert/to-blocks.js). */
export const VARIABLE = 'py-var-'

/** Python with these names (a Map: old -> new) changed, wherever it means them: in an f-string too, never in text, an attribute or another function's keyword. */
export function rename(code, names, program) {
  if (!names.size || ![...names.keys()].some((name) => code.includes(name))) return code
  const at = []
  const tree = parser.parse(code)
  tree.iterate({
    enter: (n) => {
      if (n.name !== 'VariableName') return
      const to = names.get(code.slice(n.from, n.to))
      if (to === undefined) return
      const node = n.node
      if (node.parent?.name === 'ArgList' && node.nextSibling?.name === 'AssignOp') {
        const callee = node.parent.prevSibling
        const called = callee && code.slice(callee.from, callee.to)
        if (!program.defs.includes(called) && !program.names.includes(called)) return
      }
      at.push([n.from, n.to, to])
    },
  })
  for (const [from, to, text] of at.reverse()) code = code.slice(0, from) + text + code.slice(to)
  return code
}

/** A block's words with the names that were changed since. */
function wordsNow(kept, program) {
  if (!renamed.size) return kept.t
  const now = new Map([...renamed].map(([name, [to]]) => [name, to]))
  const code = kept.t.map((part, i) => (typeof part === 'string' ? part : part.s ? `${'    '}__hole${i}__\n` : `__hole${i}__`)).join('')
  return rename(code, now, program)
    .split(/((?: {4})?__hole\d+__\n?)/)
    .map((text) => {
      const hole = /^( {4})?__hole(\d+)__(\n?)$/.exec(text)
      if (!hole) return text
      const part = kept.t[Number(hole[2])]
      return part.s ? part : hole[3] ? [part, hole[3]] : [part]
    })
    .flatMap((x) => (Array.isArray(x) ? x : [x]))
}

/** Python in the program's words as they are now: its own lines that no block holds. */
const textNow = (text, program) => rename(text, new Map([...renamed].map(([name, [to]]) => [name, to])), program)

/**
 * A variable was renamed (a Blockly event): the grey Python that means it says
 * so too, as the blocks do, in the same step of undo.
 */
export function followRename(workspace, event, gen) {
  const program = typedOf(workspace)
  const { VAR_RENAME, VAR_DELETE } = Blockly.Events
  if (!program || !event.recordUndo || (event.type !== VAR_RENAME && event.type !== VAR_DELETE)) return
  const names = asTyped(gen, workspace, () => {
    if (event.type === VAR_RENAME) return new Map([[event.oldName, gen.getVariableName(event.varId)]])
    const to = event.varId?.startsWith(VARIABLE) ? renamed.get(event.varId.slice(VARIABLE.length)) : null
    return new Map(to ? [[event.varName, to[0]]] : [])
  })
  const group = Blockly.Events.getGroup()
  Blockly.Events.setGroup(event.group)
  try {
    for (const block of workspace.getAllBlocks(false)) {
      if (!/^ocb_python/.test(block.type)) continue
      const code = block.getFieldValue('CODE')
      const now = rename(code, names, program)
      if (now !== code) block.setFieldValue(now, 'CODE')
    }
  } finally {
    Blockly.Events.setGroup(group)
  }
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
 * its bodies: { code, order, orders, definitions }. Nothing it asks for (an
 * import, a setup line) is heard.
 */
export function ownWords(block, gen, own, holes) {
  const orders = {}
  const mine = Object.create(gen)
  mine.definitions_ = Object.create(null)
  mine.valueToCode = (b, name, order) => {
    if (b !== block || !holes.has(name)) return gen.valueToCode(b, name, order)
    orders[name] = order
    return b.getInputTargetBlock(name) ? `__v_${name}__` : ''
  }
  mine.statementToCode = (b, name) => (b === block ? `${gen.INDENT}__s_${name}__\n` : gen.statementToCode(b, name))
  mine.scrub_ = (b, code) => code
  const heard = allNeeds()
  const before = new Set(heard)
  let made
  try {
    made = own.call(mine, block, mine)
  } finally {
    for (const key of [...heard]) if (!before.has(key)) heard.delete(key)
  }
  const definitions = { ...mine.definitions_ }
  // A function writes itself among the definitions.
  if (made === null) {
    const key = Object.keys(definitions).find((k) => k.startsWith('%'))
    made = definitions[key] ? `${definitions[key].trimEnd()}\n` : ''
    delete definitions[key]
  }
  const [code, order = null] = Array.isArray(made) ? made : [made]
  return { code, order, orders, definitions }
}

/** The generator of a block (`own`), for a workspace that shows a typed program. */
function writer(own) {
  return function (block, gen) {
    const kept = keptOf(block)
    if (kept) return write(block, gen, kept, own)
    const code = own.call(this, block, gen)
    return /^ocb_python/.test(block.type) ? (Array.isArray(code) ? [shield(code[0]), code[1]] : shield(code)) : code
  }
}

function write(block, gen, kept, own) {
  const holes = holesOf(kept)
  // (`1, 2` with no brackets is two values anywhere but where it was typed: there, valueAt asks for it.)
  const here = inPlace === block
  inPlace = null
  if ((!kept.w || here) && markOf(sigOf(block, holes)) === kept.s) {
    const pieces = wordsNow(kept, typedOf(block.workspace)).map((part) => {
      if (typeof part === 'string') return part
      if (Array.isArray(part)) return valueAt(block, gen, part)
      return part.s ? bodyAt(block, gen, part.s) : docstringOf(block, gen, kept) + globalsOf(block, gen, kept)
    })
    if (!pieces.includes(null)) return kept.o === undefined ? pieces.join('') : [pieces.join(''), kept.o]
  }
  return writeOwn(block, gen, kept, own, holes)
}

/** The value being written in the very hole it was typed in. */
let inPlace = null

/** The value in a hole: as it was typed there, else in the brackets it needs. Null for none. */
function valueAt(block, gen, [name, n, order]) {
  const child = block.getInputTargetBlock(name)
  if (!child) return null
  if (keptOf(child)?.n === n) {
    inPlace = child
    return [gen.blockToCode(child)].flat()[0] || null
  }
  return gen.valueToCode(block, name, order) || null
}

/** The blocks in a body; `pass` for none, unless the function's `return` follows. */
const bodyAt = (block, gen, name) => gen.statementToCode(block, name) || (block.getInput('RETURN')?.connection.targetBlock() ? '' : `${gen.INDENT}pass\n`)

/**
 * A changed block's own Python, in the program's words: a name the program
 * imports by name stays so, and the values and bodies in it are as they were.
 */
function writeOwn(block, gen, kept, own, holes) {
  const program = typedOf(block.workspace)
  const made = ownWords(block, gen, own, holes)
  for (const [key, text] of Object.entries(made.definitions)) if (!/^(from\s+\S+\s+)?import\s/.test(text) && key !== 'variables') gen.definitions_[key] = text
  let code = shield(made.code)
  if (kept.def) {
    code = code.replace(/^( *)global .*\n/m, '')
    const at = code.indexOf('\n') + 1
    code = code.slice(0, at) + docstringOf(block, gen, kept) + globalsOf(block, gen, kept) + code.slice(at)
  }
  code = respelled(code, kept, program)
  code = code.replace(/^( *)__s_(\w+?)__\n/gm, (_, indent, name) => bodyAt(block, gen, name))
  code = code.replace(/__v_(\w+?)__/g, (_, name) => gen.valueToCode(block, name, made.orders[name]))
  return made.order === null ? code : [code, made.order]
}

const dotted = (code) => code.replace(/\s+/g, '')

/** Names as the program imports them: `time.sleep` is its `sleep`; a new one (GREEN for RED) is imported as the old one was. */
function respelled(code, kept, program) {
  const typed = kept.t.filter((part) => typeof part === 'string').join(' ')
  const words = new Set(typed.match(/(?<![\w.])[A-Za-z_]\w*/g))
  const byFull = new Map(Object.entries(program.alias).filter(([name]) => words.has(name)).map(([name, full]) => [full, name]))
  const modules = new Set([...byFull.keys()].map((full) => full.slice(0, full.lastIndexOf('.'))))
  const names = [] // [from, to, text]
  parser.parse(code).iterate({
    enter: (n) => {
      if (n.name === 'String' || n.name === 'FormatString') return false
      const text = code.slice(n.from, n.to)
      if (n.name === 'MemberExpression') {
        const full = dotted(text)
        if (byFull.has(full)) return names.push([n.from, n.to, byFull.get(full)]), false
        const dot = full.lastIndexOf('.')
        if (modules.has(full.slice(0, dot)) && /^\w+$/.test(full.slice(dot + 1)) && !words.has(full.split('.')[0])) {
          const name = full.slice(dot + 1)
          if (!program.names.includes(name)) return need(`narrow:${full.slice(0, dot)}:${name}`), names.push([n.from, n.to, name]), false
          need(`narrow-module:${full.slice(0, dot)}`)
        }
      }
      if (n.name === 'VariableName' && !words.has(text) && !text.startsWith('__') && !program.narrow[text] && !program.names.includes(text)) {
        const from = [...words].find((w) => program.narrow[w] && !new RegExp(`\\b${w}\\b`).test(code))
        if (from) need(`narrow:${program.narrow[from]}:${text}`)
      }
    },
  })
  for (const [from, to, text] of names.sort((a, b) => b[0] - a[0])) code = code.slice(0, from) + text + code.slice(to)
  return code
}

/**
 * A function's `global` lines as typed, and one more for a variable a block put
 * in later gives a value: blocks share their variables, but a name the function
 * had as its own stays its own.
 */
function globalsOf(block, gen, kept) {
  if (!kept.def) return ''
  const program = typedOf(block.workspace)
  const { to } = kept.def
  const [g, l] = [kept.def.g.map((line) => textNow(line, program)), kept.def.l.map((name) => renamed.get(name)?.[0] ?? name)]
  const added = new Set()
  const here = new Set([...l, ...(block.getVars?.() ?? []).map(String)])
  const walk = (b) => {
    for (const child of b.getChildren(false)) {
      const k = keptOf(child)
      const typedHere = k && k.n > kept.n && k.n <= to
      if (!typedHere && !child.outputConnection) {
        for (const input of child.inputList) {
          for (const field of input.fieldRow) if (field instanceof Blockly.FieldVariable) added.add(gen.getVariableName(field.getValue()))
        }
      }
      walk(child)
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
  const { getName } = db
  const [names, defs, vars] = [new Set(program.names), new Set(program.defs), workspace.getVariableMap()]
  // Blockly writes one name for `ball` and `BALL`, and another for `list`: the program's names are the student's.
  db.reset()
  db.setVariableMap(vars)
  for (const name of [...names, ...defs]) db.dbReverse.add(name)
  db.getName = function (nameOrId, type) {
    if (type === Blockly.Names.NameType.VARIABLE) {
      const name = vars.getVariableById(nameOrId)?.getName() ?? nameOrId
      if (names.has(name)) return name
    }
    if (type === Blockly.Names.NameType.PROCEDURE && defs.has(nameOrId.replace(/ /g, '_'))) return nameOrId.replace(/ /g, '_')
    return getName.call(this, nameOrId, type)
  }
  renamed = renamesIn(workspace, gen, program)
  try {
    return fn(program)
  } finally {
    renamed = new Map()
    delete db.getName
    gen.finish('')
    gen.forBlock = forBlock
  }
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
    let code = gen.blockToCode(top)
    if (Array.isArray(code)) code = gen.scrubNakedValue(code[0])
    if (code) (kept?.def ? defs : pieces).push({ at: kept?.at, code, loose: !kept })
  }
  defs.sort((a, b) => a.at - b.at)
  const out = []
  pieces.forEach((piece, i) => {
    const next = pieces.slice(i).find((p) => p.at !== undefined)?.at ?? Infinity
    while (defs.length && defs[0].at < next) out.push(defs.shift())
    out.push(piece)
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
    const isImport = (text) => /^(from\s+\S+\s+)?import\s/.test(text)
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
    const lines = (text) => (text && !text.endsWith('\n') ? `${text}\n` : text)
    const functions = Object.values(definitions).filter((text) => text && !isImport(text))
    const code = [
      lines(top.slice(0, at)),
      ...added.map(lines),
      lines(top.slice(at)),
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
