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
import { tree, statementsOf, lineAt, unwrap } from './tree.js'
import { patternsFor } from './patterns.js'
import { loadedIds, loadedLibrary } from '../blocks/libraries.js'
import { pythonGenerator } from 'blockly/python'
import { blocksPython, DEVICE_IMPORT, HEADER_COMMENT } from '../blocks/generate.js'
import { importsIn, loading, markOf, onOneLine, shield, unshield, VARIABLE } from '../blocks/typed.js'
import { namesIn, usedEarly } from '../blocks/names.js'
import { everyBlock, isChained, keepWords } from './keep.js'
import { flavorOf } from '../device/flavor.js'
import { isPinSetupLine } from '../blocks/pins.js'
import { endOfLineData } from '../blocks/comments.js'
import { projectModules } from '../blocks/modules.js'
import { moduleCallBlock } from '../blocks/module-calls.js'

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
  const left = [[state, 0, 0]]
  while (left.length && cost <= most) {
    const [part, depth, above] = left.pop()
    if (above > MOST_IN_A_STACK) return Infinity
    const block = typeof part.type === 'string' && !Array.isArray(part)
    if (block) cost += 1 + depth / 10
    for (const [key, value] of Object.entries(part)) {
      if (Array.isArray(value)) cost += value.length * (key === 'variables' ? 1 : 5)
      // (The block after this one is below it, not in it.)
      if (value && typeof value === 'object') left.push([value, block && key !== 'next' ? depth + 1 : depth, key === 'next' ? above + 1 : block ? 0 : above])
    }
  }
  return cost
}

/** Each block holds the one below it: a longer stack than this is more than a page can follow every time. */
const MOST_IN_A_STACK = 1500

/** What a part's `convert` is handed, beside the converter itself as `this`. */
const HELPERS = { statementsOf, codeEnd, lineAt }

/**
 * { ok: true, state, targetId }: the blocks, as a Blockly workspace state, and
 * the board they are for. { ok: false, line }: the code does not parse there.
 * { ok: false, differs: true }: blocks cannot say this program.
 * `imports`: import lines the code runs under but does not hold, read only
 * for what names mean (`from time import sleep`); the code is then a piece of a
 * program, for the palette, and its blocks are blocks like any. `most`: with more
 * than this to draw (costOf), { ok: false, tooMuch: true } instead, before anything slow.
 *
 * Each block keeps the words it was typed with (keep.js). What would come back
 * as anything else stays Python, then what it is in, until the program is the
 * same word for word.
 */
export function pythonToBlocks(typed, targetId, { imports = null, most = Infinity } = {}) {
  const source = typed.replace(/\r\n?/g, '\n')
  const read = tree(source)
  if (read.root.error) return { ok: false, line: read.root.error.line }
  const board = boardOf(source) || targetId
  const part = imports !== null
  if (!part && HEADER_COMMENT(read.comments[0]?.text ?? '')) {
    const built = asBuilt(typed, source, read, board, most)
    if (built) return built
  }
  const refused = new Set()
  const from = performance.now()
  // Each try leaves at least one more piece Python.
  while (performance.now() - from < MOST_TIME) {
    const { ctx, blocks, state, program } = convert(source, read, board, { imports: imports ?? '', refused, part })
    if (most < Infinity && costOf(state, most) > most) return { ok: false, tooMuch: true }
    const { refuse = [], at, python } = keepWords(ctx, state, board, program)
    if (at === undefined && !refuse.length) {
      if (part) plain(state)
      else if (typed.trim()) state.typedProgram = { ...program, text: typed, made: markOf(python) }
      return { ok: true, state, targetId: board, pythonLines: ctx.greyLines(blocks) }
    }
    const nodes = at === undefined ? refuse.map((made) => made.node ?? made.stmts[0]) : [ctx.statementOver({ from: at, to: at })]
    if (!nodes.map((node) => ctx.refuse(node)).some(Boolean)) return { ok: false, differs: true }
  }
  return most < Infinity ? { ok: false, tooMuch: true } : { ok: false, differs: true }
}

const MOST_TIME = 4000 // ms: past that a program stays Python

/** A piece's blocks, with nothing of the program they came from. */
function plain(state) {
  everyBlock(state, (b) => {
    delete b.id
    const { typed, ...data } = JSON.parse(b.data || '{}')
    if (Object.keys(data).length) b.data = JSON.stringify(data)
    else delete b.data
  })
}

/** A file the blocks wrote, header and all: its blocks, if they write it again; else null (it was typed in since). */
function asBuilt(typed, source, read, board, most) {
  const { ctx, blocks, state } = convert(source, read, board, { built: true })
  if (most < Infinity && costOf(state, most) > most) return { ok: false, tooMuch: true }
  const under = (text) => text.replace(/^(#[^\n]*\n)+/, '').trim()
  everyBlock(state, (b) => delete b.id)
  const ws = new Blockly.Workspace()
  try {
    loading(() => Blockly.serialization.workspaces.load(state, ws))
    if (under(blocksPython(ws, board)) !== under(source)) return null
  } catch {
    return null
  } finally {
    ws.dispose()
  }
  return { ok: true, state, targetId: board, pythonLines: ctx.greyLines(blocks) }
}

/** One go at the program: its blocks, with what is `refused` left as Python. */
function convert(source, { root, comments }, board, { imports = '', refused = new Set(), part = false, built = false }) {
  const ctx = new Context(source, patterns(board), partsConvert())
  ctx.refused = refused
  ctx.allComments = comments
  ctx.shielded = shield(source)
  ctx.root = root
  ctx.eachStatement(statementsOf(root))
  ctx.assigned = assignedNames(root)
  // Names the program gives a meaning of its own: a block never spells them its own way.
  ctx.own = new Set([...ctx.assigned, ...definedNames(root)])
  ctx.lists = listNames(root)
  // `imports`: import lines the code runs with but does not hold (a CodeTrek
  // chunk, whose imports go at the top of the student's program).
  const outside = imports ? tree(imports).root : null
  ctx.imported = new Map([...(outside && !outside.error ? importedNames(statementsOf(outside), imports) : []), ...importedNames(statementsOf(root), source)])
  const narrow = Object.fromEntries([...ctx.imported].map(([name, full]) => [name, full.slice(0, full.lastIndexOf('.'))]))
  // (The outside imports count too: the same name imported twice is not one meaning.)
  const extra = outside && !outside.error ? [{ ...outside, src: imports }] : []
  for (const [name, full] of [...ctx.imported]) if (!aliasHolds(root, source, name, full, extra)) ctx.imported.delete(name)

  let top = statementsOf(root)
  // The program's own top: its docstring, its imports and the lines that set it up, before anything it does.
  const isImport = (s) => s.name === 'ImportStatement'
  const isDocstring = (s) => s === top[0] && s.name === 'ExpressionStatement' && /^[rRuU]?("""|'''|"|')[^]*\1$/.test(ctx.text(s))
  const isSetup = (s) => ctx.text(s) === 'motors.enable(True)' || /^[A-Za-z_]\w* = None$/.test(ctx.text(s)) || isPinSetupLine(ctx.text(s))
  const run = (fits) => {
    const end = top.findIndex((s) => !fits(s))
    return top.slice(0, end < 0 ? top.length : end)
  }
  let header = part ? [] : run((s) => isDocstring(s) || isImport(s) || isSetup(s))
  // (A program of nothing else: only what no block could say is its top.)
  if (!built && header.length === top.length) header = run((s) => isDocstring(s) || isImport(s))
  const docstring = header[0] && isDocstring(header[0]) ? header[0] : null
  ctx.moduleDoc = docstring && !comments.some((c) => c.from < docstring.from && !HEADER_COMMENT(c.text)) ? ctx.docstring(docstring) : null
  const atTop = header.map((s) => ctx.text(s)) // before anything the program does
  if (built) header = top.filter((s, i) => isImport(s) || header.includes(s))
  top = top.filter((s) => !header.includes(s))
  // Up to the end of its last line, and of the comments the blocks once wrote above.
  const lineEnd = (at) => (source.indexOf('\n', at) + 1 || source.length)
  const banner = comments.filter((c) => c.ownLine && HEADER_COMMENT(c.text) && (!top[0] || c.from < top[0].from))
  const headerEnd = built || part ? 0 : Math.max(0, ...header.slice(-1).map((s) => lineEnd(s.from + source.slice(s.from, s.to).trimEnd().length)), ...banner.map((c) => lineEnd(c.from)))
  // A CircuitPython pin the setup claims (`pin_LED = digitalio.DigitalInOut(board.LED)`) is the Pins blocks', not a variable.
  for (const s of header) {
    const m = /^((?:pin|adc)_\w+) = /.exec(ctx.text(s))
    if (m && isPinSetupLine(ctx.text(s))) ctx.assigned.delete(m[1])
  }

  // Functions the blocks can hold come out of the program, each to a stack of
  // its own that knows its place; any other `def` stays where it is.
  ctx.functions = functionsOf(top.filter((s) => !ctx.isRefused(s)), ctx.assigned, built)
  ctx.fromModules = moduleFunctions(atTop, ctx.own)
  const defs = top.filter((s) => ctx.functions.has(functionName(s)) && !ctx.isRefused(s))
  ctx.after = new Set(top.filter((s, i) => i && defs.includes(top[i - 1])))
  for (const s of top) ctx.places.add(s)
  top = top.filter((s) => !defs.includes(s))

  let forever = null
  const last = top[top.length - 1]
  if (last && isForever(last) && !ctx.isRefused(last)) {
    forever = last
    top = top.slice(0, -1)
  }

  // Comments with no code after them are notes on the workspace, one for
  // each run of lines.
  const ours = comments.filter((c) => (built ? !banner.includes(c) : c.from >= headerEnd))
  const end = Math.max(headerEnd, codeEnd(statementsOf(root)))
  const loose = ours.filter((c) => c.ownLine && c.from >= end)
  ctx.loose = runs(loose)
  ctx.anchor(ours.filter((c) => !loose.includes(c)), [
    ...defs,
    ...top,
    ...(forever ? [forever] : []),
  ].sort((a, b) => a.from - b.from))

  const defBlocks = defs.map((s) => ctx.defBlock(s))
  const start = ctx.statements(top)
  const foreverBlock = forever ? ctx.foreverBlock(forever) : null
  const blocks = [...defBlocks, ...start, foreverBlock].filter(Boolean)
  const state = ctx.state(defBlocks, start, foreverBlock)

  const lines = header.filter(isImport).map((s) => ctx.text(s))
  const topText = source.slice(0, headerEnd)
  const program = {
    id: markOf(source),
    top: topText,
    ...(docstring && headerEnd ? { doc: [docstring.from, docstring.from + ctx.text(docstring).length] } : {}),
    has: lines.flatMap(importsIn),
    alias: Object.fromEntries(ctx.imported),
    narrow,
    names: [...ctx.own],
    defs: [...ctx.functions.keys()],
    early: [...usedEarly(statementsOf(root).map((s) => ctx.text(s)))],
    ...modulesIn(source),
    taken: [...new Set(namesIn(source).filter((n) => n.kind === 'import' || (n.kind === 'bind' && !ctx.assigned.has(n.name))).map((n) => n.name))],
    motors: /\bmotors\b/.test(source),
    pins: [...new Set(source.match(/\b(?:pin|adc)_\w+(?= = )/g))],
    ...(part ? { part } : {}),
  }
  if (ctx.moduleDoc !== null && !built) for (const b of state.blocks.blocks) if (b.type === 'ocb_on_start') b.data = JSON.stringify({ ...JSON.parse(b.data || '{}'), typed: { p: program.id, n: 0, t: [], c: ctx.moduleDoc } })
  return { ctx, blocks, state, program }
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
    for (const c of node.children || []) walk(c, node, src)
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
function functionsOf(top, variables, built) {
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
    if (built && params.some((p) => names.getName(p, Blockly.Names.NameType.DEVELOPER_VARIABLE) !== p)) continue
    const name = py.replace(/(?<=[A-Za-z0-9])_(?=[A-Za-z0-9])/g, ' ')
    // (A typed program's names are written as typed: typed.js asTyped. Two that Blockly takes for one, or a variable's, are not told apart.)
    if (built ? names.getName(name, Blockly.Names.NameType.PROCEDURE) !== py : name.replace(/ /g, '_') !== py || variables.has(py) || Object.keys(count).some((other) => other !== py && other.toLowerCase() === py.toLowerCase())) continue
    const end = statementsOf(body).at(-1)
    const returns = end?.name === 'ReturnStatement' && end.children.length === 2
    out.set(py, { name, params, returns })
  }
  return out
}

/**
 * The functions of the student's other files (blocks/modules.js) a program
 * can call by name: those of a `from <file> import *` at its top, unless the
 * program gives the name a meaning of its own (`own`), or another import
 * might give it one: a later import of the name, a later `import *` of a
 * module whose names are not known, or another of the student's files with
 * a function of that name (the blocks write their imports in their own
 * order, so which one wins could change). Python name -> { module, fn }.
 */
function moduleFunctions(lines, own) {
  const modules = projectModules()
  const star = (line) => /^from\s+([A-Za-z_][\w.]*)\s+import\s+\*$/.exec(line)?.[1]
  const clean = lines.map((l) => l.replace(/#[^\n]*/, '').replace(/\s+/g, ' ').trim())
  // Two of the student's files with a name in common: which one a call reaches rests on the
  // order of their imports, so their calls stay as the student wrote them.
  const starred = [...new Set(clean.map(star).filter((m) => modules.has(m)))]
  const names = starred.flatMap((m) => modules.get(m).map((f) => f.name))
  if (new Set(names).size !== names.length) return new Map()
  // So too an import after one of theirs that names one of their functions (`from helpers import arm`):
  // the blocks would write it before the student's files' imports, and another `arm` would run.
  const after = (i) => clean.slice(i + 1).filter((l) => !star(l))
  const named = clean.some((line, i) => modules.has(star(line)) && after(i).some((l) => modules.get(star(line)).some((f) => new RegExp(`\\b${f.name}\\b`).test(l))))
  if (named) return new Map()
  const out = new Map()
  clean.forEach((line, i) => {
    const module = star(line)
    if (!modules.has(module)) return
    for (const fn of modules.get(module)) {
      if (own.has(fn.name)) continue
      const later = clean.slice(i + 1).some((l) => {
        const m = star(l)
        if (m) return m !== module && !modules.has(m)
        return new RegExp(`\\b${fn.name}\\b`).test(l)
      })
      if (!later) out.set(fn.name, { module, fn })
    }
  })
  return out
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

/** { modules }: names that are a module by its own name everywhere (`import time`, at the top or further down), and nothing else. */
function modulesIn(source) {
  const own = new Map()
  for (const { name, kind, from } of namesIn(source)) {
    if (kind !== 'import' && kind !== 'bind') continue
    const line = source.slice(source.lastIndexOf('\n', from - 1) + 1, from)
    own.set(name, (own.get(name) ?? true) && kind === 'import' && /^(?:.*[:;])?\s*import\s[^;]*$/.test(line) && !/\bas\s+$/.test(line))
  }
  return { modules: [...own].filter(([, plain]) => plain).map(([name]) => name) }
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

/**
 * `while True:` (a `break` in it breaks out of forever, as in the blocks),
 * with no `else:`, which forever has no place for.
 */
function isForever(s) {
  if (s.name !== 'WhileStatement') return false
  if (s.children.some((c) => c.name === 'else')) return false
  const cond = s.children.find((c) => c.name !== 'while' && c.name !== 'Body')
  return !!cond && cond.name === 'Boolean' && cond.text === 'True'
}

/** A place in the program, and what stands there. */
const keyOf = (node) => `${node.name}:${node.from}:${node.to}`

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
    this.greyAt = new WeakMap() // a grey Python block -> the code it holds
    this.made = new Map() // a block's id -> what it was made of: { n, node | stmts, ... } (keep.js)
    this.refused = new Set() // places that must stay Python (refuse)
    this.places = new Set() // the program's own statements, whose order counts
    this.after = new Set() // those right after a function that has a stack of its own
    this.first = new Set() // the first statement of each body
    this.inBodies = new Set() // every statement in one
    this.stmts = [] // every statement, each before those in it
    this.decode = decode
  }

  /** Every statement in these, and in their bodies. */
  eachStatement(stmts, inBody = false) {
    stmts.forEach((s, k) => {
      if (inBody) this.inBodies.add(s)
      if (inBody && !k) this.first.add(s)
      this.stmts.push(s)
      for (const c of s.children) if (c.name === 'Body') this.eachStatement(statementsOf(c), true)
    })
  }

  /** The innermost statement around a place, other than `less`. */
  statementOver({ from, to }, less = null) {
    return this.stmts.filter((s) => s !== less && s.from <= from && s.to >= to).at(-1) ?? null
  }

  /** Leave this Python; what it is in, if it is already. False when nothing is left to refuse. */
  refuse(node) {
    for (let at = node; at; at = this.statementOver(at, at)) {
      const key = keyOf(at)
      if (this.refused.has(key)) continue
      this.refused.add(key)
      return true
    }
    return false
  }

  isRefused(node) {
    return this.refused.has(keyOf(node))
  }

  /** Number a block, and keep what it was made of. */
  tag(block, made) {
    const n = this.made.size + 1
    block.id = `py${n}`
    this.made.set(block.id, { n, ...this.extras.get(block), ...made })
    return block
  }

  extras = new WeakMap() // a block -> what its pattern says of it: { matched, again, tail }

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

  /**
   * Put the comments of these statements on their block (less a pattern's
   * own end-of-line comment). Comments above come first; one that ends the
   * block's first line is the comment's last line, and the block keeps it to
   * write back at the end of that line.
   */
  note(block, stmts, own = null) {
    const above = []
    const ends = []
    for (const s of stmts) {
      for (const c of this.notes.get(s) || []) {
        if (own !== null && !c.ownLine && c.text === own) continue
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
    this.extras.set(block, { tail: own })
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
        if (hit.block) blocks.push(this.tag(hit.block, { stmts: stmts.slice(i, i + hit.count) }))
        i += hit.count
      } else {
        blocks.push(this.tag(this.grey(stmts[i]), { stmts: [stmts[i]] }))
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
    if (this.isRefused(s)) return null
    // `pass  # TODO: ...` is a step left for the student: the "to do" block.
    const todo = s.name === 'PassStatement' && this.todoAt(s)
    if (todo) return { block: todo, count: 1 }
    // `pass` holds a place only Python needs; an empty slot is the block's.
    if (s.name === 'PassStatement' && !this.notes.has(s) && stmts.length === 1 && this.inBodies.has(s)) return { block: null, count: 1 }
    const byHand = HAND[s.name]?.call(this, s) || this.byPart('statements', s)
    if (byHand) {
      if (!byHand.icons) this.note(byHand, [s])
      return { block: byHand, count: 1 }
    }
    for (const p of this.pats.statements) {
      const n = p.stmts.length
      // (Nor over a function, which has its own place between them.)
      if (i + n > stmts.length || stmts.slice(i + 1, i + n).some((x) => this.after.has(x))) continue
      // A block that writes its own comment (a note's name) is known by it.
      if (p.comment !== null && !this.endComment(stmts[i + n - 1], p.comment)) continue
      const binds = newBinds()
      if (!p.stmts.every((ps, k) => match(ps, stmts[i + k], binds, p, this))) continue
      const block = this.build(p, binds)
      if (!block) continue
      this.note(block, stmts.slice(i, i + n), p.comment)
      const tail = p.comment !== null ? this.notes.get(stmts[i + n - 1]).find((c) => !c.ownLine && c.text === p.comment) : null
      this.extras.set(block, { matched: true, again: binds.again, ...(tail ? { tail } : {}) })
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
    return this.tag(block, { stmts: [s] })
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
    const block = {}
    this.tag(block, { stmts: [s] }) // (its blocks are numbered after it)
    const end = info.returns ? body.pop() : null
    // A docstring is the function's comment, where it has no other, when a loaded part reads docstrings.
    const doc = this.notes.has(s) || (end && this.notes.has(end)) || !body.length || this.isRefused(body[0]) ? null : this.docstring(body[0])
    const docstring = doc !== null ? body[0] : null
    if (doc !== null) body = body.slice(1)
    // Its first `global` lines are its own to keep (keep.js); one further down stays where it is.
    const globals = []
    while (body.length && this.isGlobal(body[0]) && !this.notes.has(body[0])) globals.push(body.shift())
    // A loaded part may hold this function as a hat of its own (a state machine's state or task:
    // `convert.defs`), its body in the same STACK slot; else it is "to do something".
    const hat = this.byPart('defs', s)
    Object.assign(block, hat || { type: info.returns ? 'procedures_defreturn' : 'procedures_defnoreturn', fields: { NAME: info.name } })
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
    Object.assign(this.made.get(block.id), { def: { end, doc: docstring, globals, params: info.params, to: this.made.size } })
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
    if (!info) return callee?.name === 'VariableName' ? this.moduleCall(node, callee.text, value) : null
    if (info.returns !== value) return null
    const args = callArgs(node, callee.text)
    if (!args || args.length !== info.params.length) return null
    const block = { type: value ? 'procedures_callreturn' : 'procedures_callnoreturn', extraState: { name: info.name, params: info.params } }
    if (args.length) block.inputs = Object.fromEntries(args.map((a, k) => [`ARG${k}`, { block: this.value(a) }]))
    return block
  }

  /** A call of a function from another of the student's files (moduleFunctions): its block, or null. */
  moduleCall(node, name, value) {
    const from = this.fromModules?.get(name)
    if (!from || from.fn.returns !== value) return null
    const args = callArgs(node, name)
    if (!args || args.length !== from.fn.params.length) return null
    const block = moduleCallBlock(from.module, from.fn)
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

  /** A statement with no block: a grey Python block holding its text. */
  grey(s) {
    const lineStart = this.source.lastIndexOf('\n', s.from - 1) + 1
    const indent = s.from - lineStart
    const text = this.source
      .slice(s.from, s.to)
      .trimEnd()
    // (A line inside a string is the string's: never moved.)
    const code = unshield(shield(text).replace(new RegExp(`\\n[ \\t]{0,${indent}}`, 'g'), '\n'))
    const block = { type: 'ocb_python', fields: { CODE: code } }
    this.greyAt.set(block, s)
    // The comments in it are its own text already.
    const end = s.from + text.length
    const notes = this.notes.get(s)
    if (notes) this.notes.set(s, notes.filter((c) => c.from < s.from || c.from >= end))
    this.note(block, [s])
    return block
  }

  // -------------------------------------------------------------- values

  /** A value's block, numbered. */
  value(u, check) {
    u = unwrap(u)
    return this.tag(this.isRefused(u) || isChained(u) ? this.greyValue(u) : this.valueBlock(u, check), { node: u })
  }

  greyValue(u) {
    // On one line, without the comments between its lines (they go with the statement).
    let code = this.shielded.slice(u.from, u.to)
    for (const c of this.allComments.filter((c) => c.from >= u.from && c.to <= u.to).reverse()) code = code.slice(0, c.from - u.from) + code.slice(c.to - u.from)
    const grey = { type: 'ocb_python_value', fields: { CODE: unshield(onOneLine(code)).trim() } }
    this.greyAt.set(grey, u)
    return grey
  }

  valueBlock(u, check) {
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
        if (byHand) return byHand
      }
      const binds = newBinds()
      if (!match(p.expr, u, binds, p, this)) continue
      if (!fits(p.output.check, check)) continue
      const block = this.build(p, binds)
      if (block) {
        this.extras.set(block, { matched: true, again: binds.again })
        return block
      }
    }
    if (byHand === null) {
      byHand = HAND_VALUE[u.name]?.call(this, u)
      if (byHand) return byHand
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
    if (named) return named
    return this.greyValue(u)
  }

  /** The block a pattern matched, with its fields and inputs filled in. */
  build(p, binds) {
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
    if (this.isRefused(unwrap(u)) || (unwrap(u).name === 'VariableName' && this.own?.has(unwrap(u).text))) return null
    for (const p of this.pats.pickers?.[type] || []) {
      const binds = newBinds()
      if (!match(p.expr, unwrap(u), binds, p, this)) continue
      const block = this.build(p, binds)
      if (block) return { shadow: this.tag(block, { node: unwrap(u), matched: true }) }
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
    if (!this.variables.has(name)) this.variables.set(name, VARIABLE + name)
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
    let hat = null
    const doc = this.moduleDoc ?? null
    if (first) hat = { type: 'ocb_on_start', inputs: { DO: { block: first } } }
    else if (doc !== null) hat = { type: 'ocb_on_start' }
    if (doc !== null) this.docOn(hat, doc, 'module')
    const last = forever ? copy(forever) : null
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
    const [, target, , iter, body] = s.children
    if (target?.name !== 'VariableName' || iter?.name !== 'CallExpression' || body?.name !== 'Body') return null
    const args = callArgs(iter, 'range')
    if (!args) return null
    let block
    if (args.length === 1 && !uses(body, target.text)) {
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
      const of = this.value(len[0])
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
  return (node.children || []).some((c) => uses(c, name))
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

const newBinds = () => ({ values: {}, stmts: {}, fields: {}, again: {} })

// --------------------------------------------------------------- matching

/** Does the user's node `u` fit the pattern node `p`? Fills `binds`. */
function match(p, u, binds, pat, ctx) {
  const slot = /^__v_(\w+)__$/.exec(p.name === 'VariableName' ? p.text : '')
  if (slot) {
    const name = slot[1]
    if (name in binds.values) {
      if (!same(binds.values[name], u)) return false
      ;(binds.again[name] ??= []).push(u)
      return true
    }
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
  if (alias !== undefined) return sameLeaf({ name: 'Number', text: alias }, u)
  if (p.name !== u.name) return false
  if (p.name === 'ArgList' && (pat.omit || pat.signature)) return matchArgs(p, u, binds, pat, ctx)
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
