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
import { modulesOf } from './generate.js'
import { isFunction, keepOwners, keptOf, loading, markOf, shownNames } from './typed.js'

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
 * A program, a piece for each block, in order: { python, blocks: id -> { words, names, def }, error, early, late, calls },
 * `def`: the block of the function it is in; `early`: the functions it uses before the line that makes them;
 * `late`: the blocks with a `global` or `nonlocal` line Python does not take;
 * `calls`: 'go(n)' -> which input of the program's `go` that is.
 * `marked` is the program with a line `#@@'<id>'` above each block's statement; `inputs`: the ids of each function's inputs, in order.
 */
export function readProgram(marked, inputs = new Map()) {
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
      if (!/Statement$|StatementGroup$|Definition$/.test(n.name)) return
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
  const pieceOver = (n) => pieces.findLast(([from, to]) => from <= n.from && n.from < to)
  const late = new Set(names.filter((n) => n.late).map((n) => pieceOver(n)?.[2]))
  const top = topNames(names, python)
  // Where each scope is: the block it starts in, and which of that block's it is: 1 for the function the block makes, then 2 and on.
  // (By their order, never by what is before them: that may be other blocks' lines.)
  const places = new Map()
  const many = new Map()
  for (const owner of [...new Set(names.map((n) => n.owner).filter(Boolean))].sort((a, b) => a.from - b.from)) {
    const over = pieceOver(owner)
    const id = over?.[2] ?? 'program'
    if (over && !python.slice(over[0], owner.from).trim()) places.set(owner, { id, at: 1 })
    else many.set(id, (many.get(id) ?? 1) + 1), places.set(owner, { id, at: many.get(id) })
  }
  // The inputs of the program's functions, for the calls that give one by its name.
  const calls = new Map()
  for (const { owner, name, kind } of names) if (kind === 'bind' && owner?.inputs.has(name)) {
    const def = names.findLast((n) => n.as === 'function' && !n.owner && n.from > owner.from && n.from < owner.from + 80 && /^def\s+$/.test(python.slice(owner.from, n.from)))
    if (def) calls.set(`${def.name}(${name})`, `#${inputs.get(pieceOver(def)?.[2])?.[owner.inputs.get(name)] ?? owner.inputs.get(name)}`)
  }
  const stars = [...python.matchAll(/^from (\S+) import \*/gm)].map(([, module]) => module)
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
        piece.names.push({ name: name.name, binds: name.kind === 'bind' || name.kind === 'import', ...meaning(name, top, places, stars, inputs, calls) })
      } else if (piece && n.to > n.from) piece.words.push(python.slice(n.from, n.to))
      if (whole) return false
    },
  })
  const tops = []
  for (let n = tree.topNode.firstChild; n; n = n.nextSibling) tops.push(python.slice(n.from, n.to))
  return { python, blocks, error, early: usedEarly(tops), late, calls }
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

/**
 * What a name is bound to: { kind, key, owner, at }. `kind`: 'own' for a name of a
 * function, class or comprehension, `owner` its block and `at` which of the scopes
 * in that; else the program's, by what gives it (topNames), 'python' for a builtin,
 * `from <module>` for one an `import *` brings, 'free' where nothing does.
 * `key` tells one binding from another: an input is that input, whatever it is called.
 */
function meaning({ name, kind, owner, callee, unsure }, top, places, stars, inputs, calls) {
  if (unsure) return { kind: 'unsure', key: `u:${name}` }
  // (`n` of `go(n=1)` is that input of `go`; of a function that is not the program's, it is what it says.)
  if (kind === 'keyword') return { kind: 'keyword', key: calls.get(`${callee}(${name})`) ?? name }
  if (owner) {
    const { id, at } = places.get(owner)
    const n = owner.inputs.get(name)
    return { kind: 'own', owner: id, at, key: `${id}:${at}:${n === undefined ? name : `#${(at === 1 && inputs.get(id)?.[n]) || n}`}` }
  }
  const kinds = top.get(name)
  if (kinds) return { kind: [...kinds].sort().join(' + '), key: name }
  const star = stars.length ? modulesOf(name).find((module) => stars.includes(module)) : null
  return { kind: star ? `from ${star}` : PYTHONS.has(name) ? 'python' : 'free', key: name }
}

/** The names of a statement before and after, in pairs: place by place where only names differ, else those its words have in common. */
function paired(was, now) {
  const all = (n) => Array.from({ length: n }, (_, i) => [i, i])
  if (was.words.length === now.words.length && was.words.every((word, i) => word === now.words[i])) return all(was.names.length)
  const says = ({ words, names }) => { let n = 0; return words.map((word) => (word === '\0' ? [`\0${names[n].name}`, n++] : [word])) }
  const [a, b] = [says(was), says(now)]
  const out = []
  let from = 0
  while (from < Math.min(a.length, b.length) && a[from][0] === b[from][0]) from++
  let end = 0
  while (end < Math.min(a.length, b.length) - from && a.at(-1 - end)[0] === b.at(-1 - end)[0]) end++
  const add = (i, k) => { if (a[i].length > 1) out.push([a[i][1], b[k][1]]) }
  for (let i = 0; i < from; i++) add(i, i)
  const [x, y] = [a.slice(from, a.length - end), b.slice(from, b.length - end)]
  if (x.length * y.length < 1e6) {
    const best = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1))
    for (let i = x.length - 1; i >= 0; i--) for (let k = y.length - 1; k >= 0; k--) best[i][k] = x[i][0] === y[k][0] ? best[i + 1][k + 1] + 1 : Math.max(best[i + 1][k], best[i][k + 1])
    for (let i = 0, k = 0; i < x.length && k < y.length; ) {
      if (x[i][0] === y[k][0]) add(from + i++, from + k++)
      else if (best[i + 1][k] >= best[i][k + 1]) i++
      else k++
    }
  }
  for (let i = end; i > 0; i--) add(a.length - i, b.length - i)
  return out
}

/** The lines that give each binding its value: key -> ids of their blocks. */
function givers({ blocks }) {
  const out = new Map()
  for (const [id, { names }] of blocks) for (const { binds, key } of names) if (binds) out.set(key, (out.get(key) ?? new Set()).add(id))
  return out
}

/**
 * What a change did to what the student did not touch: null, or { why, name, id }
 * (`id`: the block): 'python', it cannot be read; 'words', a line has others;
 * 'name', a name means something else. docs/typed-programs.md, "What a name
 * means", has the rule for names, and this is it:
 *
 * - one the student did not choose keeps its binding, on a line they changed too;
 * - one they chose has the binding its block shows: the function's own of that
 *   name where it has one, else the program's;
 * - two bindings do not become one.
 *
 * A binding is gone once the student has taken away the last line that gave it a
 * value: its names are then what Python finds. A name may go back to the
 * very one it had, given by the line that gave it then (`had`: noted here).
 *
 * `touched`: ids of the blocks that were changed; `moved`: of those now
 * elsewhere; `renames`: a name was changed; `takes`: something was taken away, or
 * set to another variable; `repeats`: blocks whose first name is a counter they
 * do not show, and may change; `typing`: grey blocks whose Python was changed:
 * the student wrote all of it, and it may not run yet; `shown`: the variables each block shows.
 */
export function whatChanged(before, after, { touched, moved, renames, takes, repeats = new Set(), typing = new Set(), had = new Map(), shown = new Map() }) {
  if (after.error && !before.error) return { why: 'python' }
  for (const id of after.late) if (!before.late.has(id) && !typing.has(id)) return { why: 'python' }
  // A function is made before it is needed, and the lines nobody moved stand in their order.
  for (const name of after.early) if (!before.early.has(name) && !renames) return { why: 'name', name }
  // (Which of two functions is made first is no matter: each one's lines are looked at apart.)
  const stay = (one, other) => [...one.blocks].map(([id, { def }]) => [def ?? '', id]).filter(([def, id]) => def !== id).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, id]) => id).filter((id) => other.blocks.has(id) && !touched.has(id) && !moved.has(id)).join(' ')
  if (stay(before, after) !== stay(after, before)) return { why: 'words' }
  const [gave, gives] = [givers(before), givers(after)]
  const no = (name, id) => ({ why: 'name', name, id })
  // Whether the student took away the last line that gave a name its binding. (A line still there that gives one of that name a value did not lose it by their doing.)
  const isGone = ({ name, key }) =>
    !gives.has(key) &&
    [...(gave.get(key) ?? [])].every((id) => {
      const [was, now] = [before.blocks.get(id), after.blocks.get(id)]
      if (!now || now.def !== was.def) return true
      return touched.has(id) && !(renames && now.def !== id) && !now.names.some((n) => n.binds && n.name === name)
    })
  // (Whose scope this does not know: nothing may give a name of that spelling a value that did not, or stop to.)
  const unsure = new Set([before, after].flatMap(({ blocks }) => [...blocks.values()].flatMap(({ names }) => names.filter(({ kind }) => kind === 'unsure').map(({ name }) => name))))
  const binders = (map, name) => [...map.keys()].filter((key) => key === name || key.endsWith(`:${name}`)).sort().join()
  for (const name of unsure) if (binders(gave, name) !== binders(gives, name) || renames) return no(name)
  const inputsNow = new Set(after.calls.values())
  const to = new Map()
  const from = new Map()
  const back = [] // what goes back to a binding it had
  for (const [id, was] of before.blocks) {
    const now = after.blocks.get(id)
    if (!now) continue
    const changed = touched.has(id)
    if (!changed && (now.words.length !== was.words.length || now.words.some((word, i) => word !== was.words[i]))) return { why: 'words', id }
    // (Which function a line is in says what its names are, not where in it.)
    if ((moved.has(id) && now.def !== was.def) || (typing.has(id) && !renames)) continue
    for (const [i, k] of paired(was, now)) {
      if (!i && repeats.has(id)) continue
      const [a, b] = [was.names[i], now.names[k]]
      if (a.name !== b.name && !renames) {
        if (changed) continue // chosen: below
        return no(a.name, id)
      }
      if (a.kind === 'keyword' && b.kind === 'keyword') {
        // (An input that is no more is given still by its calls in grey Python: Run says so.)
        if (a.key !== b.key && (!a.key.startsWith('#') || b.key.startsWith('#') || inputsNow.has(a.key))) return no(a.name, id)
        continue
      }
      if ([a, b].some(({ kind }) => kind === 'keyword' || kind === 'unsure')) continue
      const same = a.kind === 'own' ? b.kind === 'own' && a.owner === b.owner && (a.at === b.at || touched.has(a.owner)) && (a.key.includes('#') || b.key.includes('#') ? a.key.split(':').at(-1) === b.key.split(':').at(-1) : true) : a.kind === b.kind
      if (same) {
        if (!to.has(a.key)) to.set(a.key, b.key)
        if (!from.has(b.key)) from.set(b.key, a.key)
        if (to.get(a.key) !== b.key || from.get(b.key) !== a.key) return no(a.name, id)
        continue
      }
      const line = `${before.labels.get(id) ?? id} ${i}`
      const once = had.get(line)?.get(`${b.kind} ${b.key}`)
      const fine = () => {
        if (a.kind === 'free') return true
        if (once && (b.kind !== 'own' || [...gives.get(b.key) ?? []].some((giver) => once.has(after.labels.get(giver) ?? giver)))) return true
        if (a.kind === 'own') return isGone(a)
        if (b.kind === 'own') return false
        // (What a line at the program's own top gave a name goes with the line too.)
        const kinds = (x) => (/^(free|python|from .*)$/.test(x) ? [] : x.split(' + '))
        return takes && !kinds(b.kind).some((kind) => !kinds(a.kind).includes(kind))
      }
      if (!fine()) return no(a.name, id)
      back.push([line, `${a.kind} ${a.key}`, new Set([...(gave.get(a.key) ?? [])].map((giver) => before.labels.get(giver) ?? giver))])
    }
  }
  // What the student chose, put in or moved: as its block shows it.
  for (const [id, now] of after.blocks) {
    const was = before.blocks.get(id)
    if (was && !touched.has(id) && !(moved.has(id) && now.def !== was.def)) continue
    for (const name of new Set(shown.get(id))) {
      const there = now.names.filter((n) => n.name === name)
      if (there.length < shown.get(id).filter((one) => one === name).length) return no(name, id)
      if (!now.def || !before.blocks.has(now.def) || now.def === id) continue
      for (const { binds, kind, key, owner, at } of there) {
        if (!binds || kind !== 'own' || owner !== now.def || at !== 1 || key.includes('#')) continue
        const line = after.labels.get(id) ?? id
        if (![...from.values(), ...gave.keys()].includes(from.get(key) ?? key) && ![...had.values()].some((keys) => keys.get(`own ${key}`)?.has(line)) && !after.typedIn(id)) return no(name, id)
      }
    }
  }
  for (const [line, key, lines] of back) {
    if (!had.has(line)) had.set(line, new Map())
    had.get(line).set(key, lines)
  }
  return null
}

// The fields other lines go by: a function's, a state's, a task's, a file's or an error's name.
const NAMES = /^(NAME|TASK|STATE|CATCH)$/

/** The type of a mark among the events: all that was done before it is told of by then. */
export const TOLD = 'ocb_told'
class Told extends Blockly.Events.UiBase {
  type = TOLD
}
/** Resolves once Blockly has told of all that was done: it does so a moment later, in the order it was done. (Never, in a page not on show: a second is enough.) */
function told(ws) {
  return new Promise((resolve) => {
    const done = (event) => {
      if (event && event.type !== TOLD) return
      clearTimeout(late)
      ws.removeChangeListener(done)
      resolve()
    }
    const late = setTimeout(done, 1000)
    ws.addChangeListener(done)
    Blockly.Events.fire(new Told(ws.id))
  })
}

// Blockly tells nothing of an editor left with Escape, whose field says again what it said: the workspace is told when any closes.
for (let kind = Blockly.FieldTextInput.prototype; kind; kind = Object.getPrototypeOf(kind)) {
  if (!Object.hasOwn(kind, 'widgetDispose_')) continue
  const { widgetDispose_ } = kind
  kind.widgetDispose_ = function () {
    widgetDispose_.call(this)
    this.getSourceBlock()?.workspace.typingEnded?.()
  }
  break
}

const MOST = 2000 // ms a check may take: a longer one ends in the Python view

/**
 * Watches a workspace on show. `write(ws)` is its program with marks, to look
 * at, and `program(ws)` the program itself; `follow(event)` does what a rename asks of other lines;
 * `undone(why)` tells the student. `changed()` runs once a change has passed.
 * `tooMuch(python)` puts the program on show as Python.
 *
 * `good` is the last program that passed, with a copy of its blocks made then:
 * a change that does not pass ends in that copy, whatever the change was.
 *
 * The workspace's `checked` is that program and its blocks, for everyone else
 * (generate.js generatePython). Nothing reads the canvas itself: what is on it
 * may be half done, or done and not told of yet.
 */
export class TypedCheck {
  constructor(workspace, { write, program, follow, undone, changed, tooMuch }) {
    Object.assign(this, { ws: workspace, write, program, follow, undone, changed, tooMuch })
    this.events = []
    this.steps = new WeakMap() // the last event of a step -> its { python, state }
    workspace.typingEnded = () => this.ask()
    const undo = workspace.undo
    workspace.undo = (redo) => {
      try {
        undo.call(workspace, redo)
      } catch (err) {
        // Blockly stops half way where a variable it brings back has its name taken by one made on the way.
        if (!this._on || !this.steps.has(this._step())) throw err
        console.warn('undo', err)
        this.halfway = true
      }
      // (Undo gives an input's name back through its field, which then waits for typing to end, holding the
      // variable from before: cleared later, the name would go back to that one, gone by then.)
      for (const block of workspace.getAllBlocks(false)) for (const { argId } of block.argData_ ?? []) {
        const field = block.getField(argId)
        if (field?.preEditVarModel_) field.preEditVarModel_ = null, field.varIdsToDelete_ = []
      }
      this._afterUndo()
    }
  }

  get _on() {
    return !!this.ws.typedProgram
  }

  _step() {
    return this.ws.getUndoStack().at(-1) ?? this.ws
  }

  _read() {
    const defs = this.ws.getAllBlocks(false).filter((block) => block.argData_)
    // (`labels`: a line cut and pasted back is that line still; `typedIn`: whether it stands in the function it was typed in.)
    const labels = new Map(this.ws.getAllBlocks(false).map((block) => [block.id, `${keptOf(block)?.n ?? block.id}`]))
    const typedIn = (id) => {
      const [line, def] = [this.ws.getBlockById(id), this.ws.getBlockById(id)?.getRootBlock()].map(keptOf)
      return !!line && !!def?.def && line.n > def.n && line.n <= def.def.to
    }
    return { ...readProgram(this.write(this.ws), new Map(defs.map((def) => [def.id, def.argData_.map(({ argId }) => argId)]))), labels, typedIn }
  }

  /** The program as it is now is the one to hold changes to (it was just opened). */
  start() {
    this.events = []
    this.good = null
    this.steps = new WeakMap()
    this.seen = new Set() // a mark of each program that has been good
    this.had = new Map() // a line and which of its names -> what that was bound to before -> the lines that gave it then (whatChanged)
    if (this._on) this._accept(this._read())
  }

  _accept(program) {
    const { ws } = this
    keepOwners(ws, pythonGenerator, (block, name) => !!program.blocks.get(block.id)?.names.some((n) => n.binds && n.name === name && n.kind === 'own' && n.owner === program.blocks.get(block.id).def && !n.key.includes('#')))
    const state = this._keep()
    this.good = { ...program, state, lines: this._lines(), undo: [...ws.getUndoStack()], redo: [...ws.getRedoStack()] }
    this.steps.set(this._step(), { python: program.python, state })
    this.seen.add(markOf(program.python))
  }

  /** The canvas as it is now is the program everyone reads. */
  _keep() {
    const blocks = JSON.stringify(Blockly.serialization.workspaces.save(this.ws))
    this.ws.checked = { python: this.program(this.ws), blocks }
    return blocks
  }

  /** The same blocks may write other Python now (another board picked). */
  again() {
    if (this._on && this.good && !this.events.length && !this._typing()) this._keep()
  }

  /** Have what was done looked at, if any of it was not yet, once Blockly has told of all of it. */
  ask() {
    if (this._on && this.good) Blockly.Events.fire(new Told(this.ws.id))
  }

  /** Whether all that was done is checked, and nothing is being typed. */
  get isDone() {
    if (this.ws.getAllBlocks(false).some((block) => [...block.getFields()].some((field) => field.isBeingEdited_))) return false
    return !this._on || (!this.events.length && this.program(this.ws) === this.ws.checked?.python)
  }

  /** Ends what is being typed, and resolves once it and all that was done before is told of and checked. */
  async finish() {
    if (this.isDone) return
    Blockly.WidgetDiv.hide()
    await told(this.ws)
    this.settle()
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

  /**
   * Look at the change once all of its events are in. Only here, right after
   * Blockly has told of everything there was to tell, is what it told of what
   * is on the canvas: at any other moment there may be more on it, and the
   * wrong change would be blamed for that.
   */
  soon() {
    if (this.waits) return
    this.waits = true
    queueMicrotask(() => {
      this.waits = false
      // (What is typed is saved as it is typed: a student can be a long time in one piece of Python.)
      if (this._typing() === 'value' && !this._before()) this._keep(), this.changed()
      else this.settle()
    })
  }

  /**
   * Whether something is typed in a field so far: 'name' where other lines go by what it
   * says, 'value' for any other, or null. Blockly tells of each key as it comes,
   * and of the change, from what was there before the first, once its editor closes.
   */
  _typing() {
    return this._typed()?.kind ?? null
  }

  /** The field that is typed in so far, and which kind of the two: { field, kind }, or null. */
  _typed() {
    if (!this._on) return null
    const kind = (block, { name }) => (NAMES.test(name) || block.argData_?.some(({ argId }) => argId === name) ? 'name' : 'value')
    for (const block of this.ws.getAllBlocks(false)) for (const field of block.getFields()) if (field.isBeingEdited_ && field.valueWhenEditorWasOpened_ !== field.getValue()) return { field, kind: kind(block, field) }
    // (Closed, and the change not told of yet.)
    const last = this.events.findLast((e) => e.type === Blockly.Events.BLOCK_FIELD_INTERMEDIATE_CHANGE)
    if (!last) return null
    const block = this.ws.getBlockById(last.blockId)
    const field = block?.getField(last.name)
    const told = this.events.slice(this.events.indexOf(last)).some((e) => e.type === Blockly.Events.BLOCK_CHANGE && e.blockId === last.blockId && e.name === last.name)
    return !field || told || field.valueWhenEditorWasOpened_ === field.getValue() ? null : { field, kind: kind(block, field) }
  }

  /** Whether something else was done, and not looked at yet, before what is being typed now. */
  _before() {
    return this.events.some((e) => e.type !== Blockly.Events.BLOCK_FIELD_INTERMEDIATE_CHANGE)
  }

  /** Check what has changed since the last good program. False in the middle of a change that is not to be saved yet: a block in the air, a name half typed. */
  settle() {
    if (this._on && this.ws.isDragging?.()) return false
    if (!this.events.length) return true
    if (!this._on) return (this.events = []), this.changed(), true
    // What is being typed is one change, looked at once typing ends; what was done before it is looked at now.
    const typed = this._typed()
    if (typed?.kind === 'name' || (typed && !this._before())) return typed.kind === 'value'
    const from = performance.now()
    if (typed) this._setAside(typed.field, () => this._judge())
    else this._judge()
    if (performance.now() - from > (this.most ?? MOST)) this.tooMuch(this.ws.checked.python)
    else this.changed()
    return true
  }

  /**
   * Does `judge` with a field that is typed in as it was before the first key,
   * so that what was done before is looked at by itself. What was typed so far is
   * then saved, as each key is, and looked at once typing ends.
   */
  _setAside(field, judge) {
    const [block, now] = [field.getSourceBlock(), field.getValue()]
    const isTyping = (e) => e.type === Blockly.Events.BLOCK_FIELD_INTERMEDIATE_CHANGE && e.blockId === block.id && e.name === field.name
    const keys = this.events.filter(isTyping)
    this.events = this.events.filter((e) => !isTyping(e))
    field.value_ = field.valueWhenEditorWasOpened_
    try {
      judge()
    } finally {
      field.value_ = now
    }
    // (Turned down, the canvas was loaded again, and the field with it.)
    if (this.ws.getBlockById(block.id) !== block) return
    this.events = keys
    this._keep()
  }

  /** Holds what the events tell of to the last good program: it is the good one then, or is undone. */
  _judge() {
    const events = this.events
    this.events = []
    const now = this._read()
    // (What Undo gives back, or a program there has been already, is good.)
    const known = events.every((e) => !e.recordUndo) || this.seen.has(markOf(now.python))
    const wrong = known ? null : whatChanged(this.good, now, { ...this._what(events), had: this.had, shown: shownNames(this.ws, pythonGenerator) })
    if (wrong) {
      this._back()
      this.undone(wrong)
    } else if (!known || now.python !== this.good.python || events.some((e) => e.recordUndo)) this._accept(now)
    else this._keep()
  }

  /** The canvas as it was at the last good program, with the same steps to undo. */
  _back() {
    const { state, undo, redo } = this.good
    // (What it had other lines do, not told yet, is no step to undo later.)
    Blockly.Events.clearPendingUndo()
    this._load(state)
    this._keep()
    // (The ids of a function's inputs are new at each load.)
    this.good = { ...this.good, ...this._read() }
    this.ws.getUndoStack().splice(0, Infinity, ...undo)
    this.ws.getRedoStack().splice(0, Infinity, ...redo)
  }

  _load(state) {
    loading(() => Blockly.serialization.workspaces.load(JSON.parse(state), this.ws, { recordUndo: false }))
  }

  /** Once undone, the program is the one it was at that step, or its blocks are put back as they were then. */
  _afterUndo() {
    const step = this._on ? this.steps.get(this._step()) : null
    if (!step) return
    let now = this._read()
    if (this.halfway || now.python !== step.python) {
      this.halfway = false
      this._load(step.state)
      now = this._read()
    }
    this._accept(now)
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
      if (this.good.lines.get(id) === line) continue
      touched.add(id)
      if (this.good.lines.has(id)) takes = true
    }
    const repeats = new Set(this.ws.getBlocksByType('controls_repeat_ext').map((b) => b.id))
    return { touched, moved, renames, takes, repeats, typing }
  }
}
