/**
 * Every change to a typed program's blocks is held to what the program was
 * (docs/typed-programs.md, "After a change"), before it is saved or run:
 *
 * - it is Python still;
 * - each statement of a block nobody touched has its words;
 * - each name in them means what it meant: the same variable, function or import.
 *
 * It reads the two programs, not how the blocks came to write them, so it holds
 * for ways to change a program nobody has thought of. A change that fails is
 * undone. Python the student is typing in a grey block may be half done: it
 * stays, and the rest is checked around it.
 */
import * as Blockly from 'blockly/core'
import { pythonGenerator } from 'blockly/python'
import { parser } from '@lezer/python'
import { namesIn, usedEarly } from './names.js'
import { isFunction } from './typed.js'

// Python's own names, as Blockly keeps variables off them.
const PYTHONS = new Set(pythonGenerator.RESERVED_WORDS_.split(','))

const MARK = /^[ \t]*#@@'(.*)'\n/gm

/** Whether Python in a grey block is half typed: it cannot be read by itself. */
const readable = new Map()
export function halfTyped(code, isValue) {
  if (isValue) code = `(${code})`
  if (readable.size > 500) readable.clear()
  if (!readable.has(code)) {
    let ok = true
    parser.parse(`${code}\n`).iterate({ enter: (n) => { if (n.type.isError) ok = false; return ok } })
    readable.set(code, ok)
  }
  return !readable.get(code)
}

/**
 * A program, a piece for each block, in order: { python, blocks: id -> { words, names, def }, error, early, late },
 * `def`: the block of the function it is in; `early`: the functions it uses before the line that makes them;
 * `late`: the blocks with a `global` line Python does not take.
 * `marked` is the program with a line `#@@'<id>'` above each block's statement.
 */
export function readProgram(marked) {
  const at = [] // [where a block's statement starts, its id]
  let python = ''
  let last = 0
  for (const m of marked.matchAll(MARK)) {
    python += marked.slice(last, m.index)
    last = m.index + m[0].length
    at.push([python.length, m[1]])
  }
  python += marked.slice(last)
  const tree = parser.parse(python)
  const starts = new Map()
  const known = new Set()
  // (Some blocks put the mark of the loop or function they are in before their own line, or after it; a comment may come between.)
  for (const [from, id] of at) if (!known.has(id)) known.add(id), starts.set(from + /^(?:[ \t]*#.*\n)*[ \t]*/.exec(python.slice(from))[0].length, id)
  const pieces = [] // [from, to, id], an inner one after the one it is in
  const idAt = new Map()
  let def = [0, null]
  let error = false
  tree.iterate({
    enter: (n) => {
      if (n.type.isError) error = true
      if (!/Statement$|Definition$/.test(n.name)) return
      let id = starts.get(n.from)
      if (id) starts.delete(n.from)
      else {
        // One more line of the block above: some write several. (A function's own last line is the function's.)
        if (n.name === 'ReturnStatement') return
        let before = n.node.prevSibling
        while (before?.name === 'Comment') before = before.prevSibling
        id = before && idAt.get(before.from)
      }
      if (!id) return
      if (n.name === 'FunctionDefinition' && n.node.parent.name === 'Script') def = [n.to, id]
      pieces.push([n.from, n.to, id, n.from < def[0] ? def[1] : null])
      idAt.set(n.from, id)
    },
  })
  const blocks = new Map()
  for (const [, , id, def] of pieces) if (!blocks.has(id)) blocks.set(id, { words: [], names: [], def })
  let next = 0
  const open = []
  const pieceAt = (from) => {
    while (next < pieces.length && pieces[next][0] <= from) open.push(pieces[next++])
    while (open.length && open.at(-1)[1] <= from) open.pop()
    return open.at(-1)
  }
  const names = namesIn(python, { owners: true, tree })
  const named = new Map(names.map((n) => [n.from, n]))
  const late = new Set(names.filter((n) => n.late).map((n) => pieces.findLast(([from, to]) => from <= n.from && n.from < to)?.[2]))
  const top = topNames(names, python)
  const own = new Set(pieces.map(([from]) => from))
  tree.iterate({
    enter: (n) => {
      // (A `global` line says what names mean, and that is looked at name by name.)
      // Nor is the `pass` of an empty body anybody's.
      if (n.name === 'Comment' || n.name === 'ScopeStatement' || (n.name === 'PassStatement' && !own.has(n.from))) return false
      const whole = n.name === 'String'
      if (n.node.firstChild && !whole) return
      const piece = blocks.get(pieceAt(n.from)?.[2])
      const name = named.get(n.from)
      if (piece && name) {
        piece.words.push('\0')
        piece.names.push({ name: name.name, ...meaning(name, top, open, python) })
      } else if (piece && n.to > n.from) piece.words.push(python.slice(n.from, n.to))
      if (whole) return false
    },
  })
  const tops = []
  for (let n = tree.topNode.firstChild; n; n = n.nextSibling) tops.push(python.slice(n.from, n.to))
  return { python, blocks, error, early: usedEarly(tops), late }
}

/** What each of the program's own names is: name -> its kinds, `var`, `function`, `class` or `import <what>`. */
function topNames(names, python) {
  const top = new Map()
  for (const { name, kind, owner, as, from } of names) {
    if (owner || (kind !== 'bind' && kind !== 'import')) continue
    if (!top.has(name)) top.set(name, new Set())
    top.get(name).add(kind === 'import' ? `import ${importOf(python, from)}` : as ?? 'var')
  }
  return top
}

/** The module and name an import line gives a name from. */
function importOf(python, at) {
  const from = python.lastIndexOf('\n', at - 1) + 1
  const module = /(?:^|[\s;:])from\s+(\S+)\s+import\b/.exec(python.slice(from, at))?.[1]
  const as = /([\w.]+)\s+as\s+$/.exec(python.slice(from, at))?.[1]
  const own = /^[\p{L}\p{N}_]+/u.exec(python.slice(at))[0]
  return module ? `${module}.${as ?? own}` : as ?? own
}

/** { kind, key }: what a name is, and which one of those. A scope is known by the block it is in, and where in it. */
function meaning({ name, kind, owner, callee }, top, open, python) {
  if (kind === 'keyword') return { kind: 'keyword', key: `${callee}(${name})` }
  if (owner) {
    const over = open.findLast(([from]) => from <= owner.from)
    return { kind: 'own', key: `${over?.[2] ?? 'program'}:${over && python.slice(over[0], owner.from).split(/\S+/).length}:${name}` }
  }
  const kinds = top.get(name)
  return { kind: kinds ? [...kinds].sort().join(' + ') : PYTHONS.has(name) ? 'python' : 'free', key: name }
}

/**
 * What a change did to the lines nobody touched: null, or { why, name, id } (`id`: the block): 'python',
 * it cannot be read; 'words', a line has others; 'name', a name means something
 * else. `touched`: ids of the blocks that were changed; `moved`: of those now
 * elsewhere, whose names may be others in another function; `renames`: a name was changed;
 * `takes`: something was taken away, or set to another variable; `repeats`: blocks
 * whose first name is a counter they do not show, and may change; `typing`: grey blocks
 * whose Python was changed, which may not run yet.
 */
export function whatChanged(before, after, { touched, moved, renames, takes, repeats = new Set(), typing = new Set() }) {
  if (after.error && !before.error) return { why: 'python' }
  for (const id of after.late) if (!before.late.has(id) && !typing.has(id)) return { why: 'python' }
  // A function is made before it is needed, and the lines nobody moved stand in their order.
  for (const name of after.early) if (!before.early.has(name) && !renames) return { why: 'name', name }
  // (Which of two functions is made first is no matter: each one's lines are looked at apart.)
  const stay = (one, other) => [...one.blocks].map(([id, { def }]) => [def ?? '', id]).filter(([def, id]) => def !== id).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, id]) => id).filter((id) => other.blocks.has(id) && !touched.has(id) && !moved.has(id)).join(' ')
  if (stay(before, after) !== stay(after, before)) return { why: 'words' }
  const to = new Map()
  const from = new Map()
  for (const [id, was] of before.blocks) {
    const now = after.blocks.get(id)
    if (!now || touched.has(id)) continue
    if (now.words.length !== was.words.length || now.words.some((word, i) => word !== was.words[i])) return { why: 'words', id }
    // (Which function a line is in says what its names are, not where in it.)
    if (moved.has(id) && now.def !== was.def) continue
    for (let i = repeats.has(id) ? 1 : 0; i < was.names.length; i++) {
      const [a, b] = [was.names[i], now.names[i]]
      if (a.name !== b.name && !renames) return { why: 'name', name: a.name, id }
      if (a.kind === 'keyword' || b.kind === 'keyword') continue
      if (a.kind !== b.kind) {
        const kinds = (x) => (x === 'free' || x === 'python' ? [] : x.split(' + '))
        const lost = kinds(a.kind).filter((k) => !kinds(b.kind).includes(k))
        const got = kinds(b.kind).filter((k) => !kinds(a.kind).includes(k))
        // What a line gave a name goes with the line; what had no meaning may be given one.
        const fine = a.kind === 'own' ? takes && (!kinds(b.kind).length || /\bvar\b/.test(b.kind)) : b.kind === 'own' ? false : (!lost.length || takes) && (!got.length || a.kind === 'free')
        if (!fine) return { why: 'name', name: a.name, id }
        continue
      }
      if (!to.has(a.key)) to.set(a.key, b.key)
      if (!from.has(b.key)) from.set(b.key, a.key)
      if (to.get(a.key) !== b.key || from.get(b.key) !== a.key) return { why: 'name', name: a.name, id }
    }
  }
  return null
}

const STATES = 30 // steps back whose blocks are kept whole, to put right an undo that comes out otherwise

/**
 * Watches a workspace on show. `write(ws, { marked })` is its program, with
 * marks where asked; `follow(event)` does what a rename asks of other lines;
 * `undone(why)` tells the student. `changed()` runs once a change has passed.
 */
export class TypedCheck {
  constructor(workspace, { write, follow, undone, changed }) {
    Object.assign(this, { ws: workspace, write, follow, undone, changed })
    this.events = []
    this.steps = new WeakMap() // the last event of a step -> { python, state }
    this.kept = [] // the steps whose state is kept, oldest first
    const undo = workspace.undo
    workspace.undo = (redo) => {
      undo.call(workspace, redo)
      this._afterUndo()
    }
  }

  get _on() {
    return !!this.ws.typedProgram
  }

  _step() {
    return this.ws.getUndoStack().at(-1) ?? this.ws
  }

  /** The program as it is now is the one to hold changes to (it was just opened). */
  start() {
    this.events = []
    this.good = null
    this.steps = new WeakMap()
    this.kept = []
    if (this._on) this._accept(readProgram(this.write(this.ws, { marked: true })))
  }

  _accept(program) {
    this.good = program
    this.lines = this._lines()
    const step = { python: program.python, state: null }
    this.steps.set(this._step(), step)
    this.at = step
    // A long program's blocks are kept a moment later, out of the way of the edit, unless there is another change by then.
    clearTimeout(this.keeps)
    const keep = () => {
      if (this.good !== program || this.events.length || this.ws.isDragging?.()) return
      step.state = JSON.stringify(Blockly.serialization.workspaces.save(this.ws))
      this.kept.push(step)
      if (this.kept.length > STATES) this.kept.shift().state = null
    }
    if (program.blocks.size < 100) keep()
    else this.keeps = setTimeout(keep, 100)
  }

  /** A change to the workspace. What it comes to is looked at once all of its events are in, before anything else on the page runs. */
  saw(event) {
    // A collapsed block's label follows what is in it, and is no step of its own: undone, it would only be written again.
    const label = event.type === Blockly.Events.BLOCK_CHANGE && event.element === 'field' && event.name === Blockly.constants.COLLAPSED_FIELD_NAME
    if (label && this.ws.getUndoStack().at(-1) === event) this.ws.getUndoStack().pop()
    if (!this._on || !this.good) return this.changed()
    if (event.recordUndo) this.follow(event)
    this.events.push(event)
    this.soon()
  }

  /** Look at the change once all of its events are in. */
  soon() {
    if (this.waits) return
    this.waits = true
    queueMicrotask(() => {
      this.waits = false
      this.settle()
    })
  }

  /** Check what has changed since the last good program. True where the program on the canvas is good; false in the middle of a change. */
  settle() {
    if (this._on && this.ws.isDragging?.()) return false
    if (!this.events.length) return true
    if (!this._on) return (this.events = []), this.changed(), true
    // An input's name being typed: not a change yet. (Nor is a block on its way somewhere.)
    const naming = () => Blockly.WidgetDiv.isVisible() && this.ws.getAllBlocks(false).some((b) => b.argData_ && b.inputList.some((i) => i.fieldRow.some((f) => f.preEditVarModel_)))
    if (naming()) return false
    const events = this.events
    this.events = []
    const now = readProgram(this.write(this.ws, { marked: true }))
    const undoing = events.every((e) => !e.recordUndo)
    const wrong = undoing || !this.good ? null : whatChanged(this.good, now, this._what(events))
    if (!wrong) {
      if (undoing) (this.good = now), (this.lines = this._lines())
      else this._accept(now)
      this.changed()
      return true
    }
    this._back()
    this.undone(wrong)
    this.changed()
    return true
  }

  /** The canvas as it was at the last good program: a change Blockly keeps as several steps is undone step by step, and one it does not undo is put back from what was kept. */
  _back() {
    const { at } = this
    // (What it had other lines do, not told yet, is no step to undo later.)
    Blockly.Events.clearPendingUndo()
    for (let left = this.ws.getUndoStack().length; left && this.steps.get(this._step()) !== at; left = Math.min(left - 1, this.ws.getUndoStack().length)) this.ws.undo(false)
    this.ws.getRedoStack().length = 0
    const now = readProgram(this.write(this.ws, { marked: true }))
    this.good = now
    if (now.python !== at.python && at.state) this._putBack(at)
    this.lines = this._lines()
  }

  _putBack({ state }) {
    Blockly.serialization.workspaces.load(JSON.parse(state), this.ws, { recordUndo: false })
    this.good = readProgram(this.write(this.ws, { marked: true }))
  }

  /** Once undone, the program is the one it was at that step, or its blocks are put back as they were then. */
  _afterUndo() {
    const step = this._on || this.good ? this.steps.get(this._step()) : null
    if (!step) return
    const now = readProgram(this.write(this.ws, { marked: true }))
    this.good = now
    if (now.python !== step.python && step.state) this._putBack(step)
    this.at = step
    this.lines = this._lines()
  }

  /** The value blocks in each statement, and which are switched on. (Blockly takes away a deleted function's calls, or switches them off, by itself.) */
  _lines() {
    const out = new Map()
    for (const block of this.ws.getAllBlocks(false)) {
      if (block.outputConnection && block.getParent()) continue
      const values = (b) => b.inputList.flatMap(({ type, connection }) => { const v = type === Blockly.inputs.inputTypes.VALUE && connection.targetBlock(); return v ? [v.isEnabled() ? v.id : `-${v.id}`, ...values(v)] : [] })
      out.set(block.id, values(block).join(' '))
    }
    return out
  }

  /** What a group of events was, for whatChanged. */
  _what(events) {
    const E = Blockly.Events
    const lineOf = (block) => { while (block?.outputConnection && block.getParent()) block = block.getParent(); return block }
    const touched = new Set()
    const typing = new Set()
    const moved = new Set()
    let [renames, takes] = [false, false]
    const touch = (id) => {
      const line = lineOf(this.ws.getBlockById(id))
      if (line) touched.add(line.id)
      if (id) touched.add(id)
    }
    for (const e of events) {
      if (e.type === E.VAR_RENAME) renames = true
      if (e.type === E.VAR_DELETE || e.type === E.BLOCK_DELETE) takes = true
      if (e.type === E.BLOCK_CREATE) e.ids?.forEach(touch)
      if (e.type === E.BLOCK_DELETE) e.ids?.forEach((id) => touched.add(id))
      if (e.type === E.BLOCK_CHANGE && !['collapsed', 'inline'].includes(e.element)) {
        touch(e.blockId)
        takes = true
        const block = this.ws.getBlockById(e.blockId)
        if (isFunction(block)) renames = true
        if (/^ocb_python/.test(block?.type)) typing.add(e.blockId)
      }
      if (e.type === E.BLOCK_MOVE) {
        takes = true
        const block = this.ws.getBlockById(e.blockId)
        if (block?.outputConnection) touch(e.blockId)
        else for (let b = block; b; b = b.getNextBlock()) b.getDescendants(false).forEach((d) => moved.add(d.id))
        for (const id of [e.oldParentId, e.newParentId]) if (id && (block?.outputConnection || !block)) touch(id)
      }
    }
    for (const [id, line] of this._lines()) {
      if (this.lines.get(id) === line) continue
      touched.add(id)
      if (this.lines.has(id)) takes = true
    }
    const repeats = new Set(this.ws.getBlocksByType('controls_repeat_ext').map((b) => b.id))
    return { touched, moved, renames, takes, repeats, typing }
  }
}
