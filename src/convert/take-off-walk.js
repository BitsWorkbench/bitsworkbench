/**
 * Walks a CodeAIR program in the order it runs, to see whether its propellers
 * can start with no beep before them. It follows branches, loops, functions,
 * classes and the program's own imported files, and carries what is certain:
 * a beep counts only if every way to the propellers passes one. Where that
 * cannot be told, the answer is that they can: a warning too many is read and
 * closed, one too few is not seen.
 *
 * What it takes for granted: a `for` loop runs at least once unless its range
 * is empty, and so does a `while` that counts; a function handed to something
 * else (a state machine's state, a task) runs once the program reaches its
 * forever loop, or its end; anything the program did not write itself neither
 * beeps nor flies, but for the calls named here.
 *
 * What starts the propellers was checked against the flight library: a take
 * off, or a move once flying is enabled (before that it refuses to move).
 */
import { tree, statementsOf, unwrap } from './tree.js'

const MOVES = new Set(
  ['left', 'right', 'forward', 'back', 'up', 'down', 'turn_left', 'turn_right', 'circle_left', 'circle_right', 'move_distance']
    .concat(['left', 'right', 'forward', 'back', 'up', 'down', 'turn_left', 'turn_right', 'circle_left', 'circle_right', 'linear_motion'].map((m) => `start_${m}`))
)
const KNOWN = new Set(['beep', 'take_off', 'enable_flying', 'motor_test', 'set_param', 'MotionCommander', 'fly', ...MOVES])
/** Flight controller settings that turn the motors when set to anything but 0. */
const MOTOR_PARAMS = /motorPowerSet\.enable|health\.startPropTest/

/** Thrown at the first way to the propellers with no beep. */
const UNWARNED = Symbol('unwarned')

const both = (a, b) => (a && b ? { beeped: a.beeped && b.beeped, ready: a.ready || b.ready } : a || b)
const bodies = (node) => node.children.filter((c) => c.name === 'Body')
const args = (call) => (call.children.find((c) => c.name === 'ArgList')?.children || []).filter((c) => !['(', ')', ','].includes(c.name)).map(unwrap)

/** true or false; null when the program does not parse. */
export function takesOffUnwarned(source, files = []) {
  const main = tree(source)
  if (main.root.error) return null
  try {
    new Walk(files).program(main.root)
    return false
  } catch (err) {
    if (err === UNWARNED) return true
    throw err
  }
}

class Walk {
  constructor(files) {
    this.files = new Map(files.map((f) => [f.name.replace(/\.py$/i, ''), f.text]))
    this.functions = new Map() // name: its FunctionDefinition
    this.classes = new Set()
    this.methods = new Map() // name: every class's method of that name
    this.names = new Map() // another name for something known here: 'go' for 'take_off'
    this.numbers = new Map() // name: the number it surely holds
    this.done = new Map() // a function's way out, by how it was entered
    this.later = [] // functions handed over, to run later
    this.loops = [] // the breaks of each loop being walked
    this.returns = []
    this.main = true
  }

  program(root) {
    this.runLater(this.block(root, { beeped: false, ready: false }) || this.last)
  }

  /** Statements in order; the state after them, or null when they never get there. */
  block(node, state) {
    for (const s of statementsOf(node)) {
      this.last = state
      state = this.statement(s, state)
      if (!state) return null
    }
    return state
  }

  statement(s, state) {
    switch (s.name) {
      case 'FunctionDefinition':
        this.functions.set(nameOf(s), s)
        return state
      case 'ClassDefinition': {
        this.classes.add(nameOf(s))
        for (const c of bodies(s).flatMap(statementsOf)) {
          const def = c.name === 'DecoratedStatement' ? c.children.at(-1) : c
          if (def.name === 'FunctionDefinition') this.methods.set(nameOf(def), [...(this.methods.get(nameOf(def)) || []), def])
          else state = this.statement(c, state) || state
        }
        return state
      }
      case 'DecoratedStatement': {
        for (const d of s.children.filter((c) => c.name === 'Decorator')) state = this.expression(d, state)
        const def = s.children.at(-1)
        state = this.statement(def, state)
        if (def.name === 'FunctionDefinition') this.later.push(def) // what the decorator does with it is not known
        return state
      }
      case 'ImportStatement':
        return this.import(s, state)
      case 'AssignStatement':
      case 'UpdateStatement':
        return this.assign(s, state)
      case 'IfStatement':
        return this.branches(s, state)
      case 'WhileStatement':
        return this.while(s, state)
      case 'ForStatement':
        return this.for(s, state)
      case 'WithStatement':
        for (const c of s.children) {
          if (c.name === 'Body') return this.block(c, state)
          state = this.expression(c, state)
          if (this.known(c) === 'fly') state = this.spin(state) // `with fly:` takes off
        }
        return state
      case 'TryStatement':
        return this.try(s, state)
      case 'MatchStatement': {
        let out = state // no case may fit
        for (const clause of s.children.filter((c) => c.name === 'MatchBody').flatMap((b) => b.children)) for (const b of bodies(clause)) out = both(out, this.block(b, state))
        this.forget(s)
        return out
      }
      case 'BreakStatement':
      case 'ContinueStatement':
        this.loops.at(-1)?.[s.name === 'BreakStatement' ? 'breaks' : 'continues'].push(state)
        return null
      case 'ReturnStatement':
        state = this.expression(s, state)
        this.returns.at(-1)?.push(state)
        return null
      case 'RaiseStatement':
        this.expression(s, state)
        return null
      default:
        return this.expression(s, state)
    }
  }

  import(s, state) {
    const words = s.children.filter((c) => c.name !== ',' && c.name !== '(' && c.name !== ')')
    const from = words[0].name === 'from'
    const modules = from ? [words[1]?.text] : words.slice(1).filter((w, i, all) => w.name === 'VariableName' && all[i - 1]?.name !== 'as').map((w) => w.text)
    for (const module of modules) {
      const text = this.files.get(module)
      if (text === undefined) continue
      this.files.delete(module) // a module's program runs once
      const { root } = tree(text)
      if (root.error) continue
      const was = [this.main, this.numbers]
      this.main = false
      this.numbers = new Map()
      state = this.block(root, state) || state
      ;[this.main, this.numbers] = was
    }
    // `from flight import fly as f`, `from safety import button_arm as arm`
    for (let i = 1; i < words.length - 1; i++) if (words[i].name === 'as') this.alias(words[i + 1].text, words[i - 1])
    return state
  }

  /** `name` is now another name for what `value` names, if that is known. */
  alias(name, value) {
    const known = this.known(value)
    this.names.delete(name)
    if (known) this.names.set(name, known)
    const def = value.name === 'VariableName' && this.functions.get(value.text)
    if (def) this.functions.set(name, def)
  }

  assign(s, state) {
    state = this.expression(s, state)
    const value = s.children.at(-1)
    this.forget(s)
    if (s.name === 'AssignStatement' && s.children.length === 3 && s.children[0].name === 'VariableName') {
      const name = s.children[0].text
      const n = this.number(value)
      if (n !== null) this.numbers.set(name, n)
      if (value.name === 'VariableName' || value.name === 'MemberExpression') this.alias(name, value)
    }
    return state
  }

  /** What is assigned anywhere in here no longer surely holds the number it did. */
  forget(node) {
    if (['AssignStatement', 'UpdateStatement', 'ForStatement', 'ScopeStatement', 'NamedExpression'].includes(node.name)) {
      for (const c of node.children) {
        if (c.name === 'in' || c.name === 'Body') break
        if (c.name === 'VariableName') this.numbers.delete(c.text)
        else if (/^(Tuple|Array)Expression$/.test(c.name)) for (const v of c.children) this.numbers.delete(v.text)
      }
    }
    for (const c of node.children) this.forget(c)
  }

  branches(s, state) {
    let out = null
    let certain = false // a branch taken for sure
    let test = null
    for (const c of s.children) {
      if (['if', 'elif', 'else', ':'].includes(c.name)) {
        if (c.name === 'else') test = true
        continue
      }
      if (c.name !== 'Body') {
        state = this.expression(c, state)
        test = this.truth(c)
        continue
      }
      if (certain || test === false) continue
      const before = new Map(this.numbers)
      out = both(out, this.block(c, state))
      this.numbers = before
      if (test === true) certain = true
    }
    this.forget(s)
    return certain ? out : both(out, state)
  }

  while(s, state) {
    const [test, body, after] = [s.children[1], ...bodies(s)]
    const forever = ['Boolean', 'Number'].includes(test.name) && this.truth(test) === true
    if (forever) this.runLater(state)
    state = this.expression(test, state)
    const first = this.truth(test)
    this.forget(s)
    if (first === false) return state
    const runs = first === true || counts(test, body)
    const { end, breaks } = this.loop(body, state)
    let out = forever ? null : runs ? end : both(state, end)
    if (after && out) out = this.block(after, out)
    return breaks.reduce(both, out)
  }

  for(s, state) {
    const at = s.children.findIndex((c) => c.name === 'in')
    const over = s.children[at + 1]
    const [body, after] = bodies(s)
    state = this.expression(over, state)
    const empty = this.emptyRange(over)
    this.forget(s)
    if (empty) return state
    const { end, breaks } = this.loop(body, state)
    const out = after && end ? this.block(after, end) : end
    return breaks.reduce(both, out)
  }

  /** One time round: how it ends, a `continue` with it, and where it breaks out. Once is enough: a later one starts with more behind it. */
  loop(body, state) {
    const at = { breaks: [], continues: [] }
    this.loops.push(at)
    const end = this.block(body, state)
    this.loops.pop()
    // Round again with flying enabled by the first: a move at the top of the loop flies then.
    const again = at.continues.reduce(both, end)
    if (again && again.ready && !state.ready) {
      this.loops.push({ breaks: [], continues: [] })
      this.block(body, again)
      this.loops.pop()
    }
    return { end: again, breaks: at.breaks }
  }

  try(s, state) {
    let part = 'try'
    let out = null
    let failed = state
    for (const c of s.children) {
      if (['try', 'except', 'else', 'finally'].includes(c.name)) part = c.name
      if (c.name !== 'Body') continue
      if (part === 'try') {
        out = this.block(c, state)
        failed = { beeped: state.beeped, ready: out ? out.ready : true } // it may fail, or be stopped, anywhere in there
      } else if (part === 'except') out = both(out, this.block(c, failed))
      else if (part === 'else') out = out && this.block(c, out)
      else {
        this.block(c, failed) // it runs then too
        out = out && this.block(c, out)
      }
    }
    this.forget(s)
    return out
  }

  /** What an expression calls, in the order it is worked out. */
  expression(node, state) {
    if (node.name === 'LambdaExpression') {
      this.later.push(node)
      return state
    }
    const maybe = node.name === 'ConditionalExpression' || /ComprehensionExpression$/.test(node.name) || (node.name === 'BinaryExpression' && node.children.some((c) => c.name === 'and' || c.name === 'or'))
    for (const [i, c] of node.children.entries()) {
      if (c.name === 'Body') continue
      const calling = i === 0 && node.name === 'CallExpression'
      if (!calling && c.name === 'VariableName' && this.functions.has(c.text)) this.later.push(this.functions.get(c.text))
      if (!calling && c.name === 'MemberExpression' && this.known(c) === 'take_off') this.later.push(c)
      const after = this.expression(c, state)
      state = maybe && i > 0 ? both(state, after) : after
    }
    return node.name === 'CallExpression' ? this.call(node, state) : state
  }

  call(node, state) {
    const callee = unwrap(node.children[0])
    const known = this.known(callee)
    const [object, name] = callee.name === 'MemberExpression' ? [callee.children[0], callee.children.at(-1).text] : [null, callee.text]
    // The program's own: a function, a class (its __init__), or a method by its name, whichever class it is of.
    if (!object && this.functions.has(name)) return this.enter(this.functions.get(name), state)
    if (!object && this.classes.has(name)) return (this.methods.get('__init__') || []).map((m) => this.enter(m, state)).reduce(both, null) || state
    if (object && this.functions.has(name) && this.known(object) !== 'fly' && !known) return this.enter(this.functions.get(name), state) // safety.button_arm()
    if (object && this.methods.has(name) && this.known(object) !== 'fly') return this.methods.get(name).map((m) => this.enter(m, state)).reduce(both, null) || state
    if (known === 'beep') return { ...state, beeped: true }
    if (known === 'take_off') return this.spin(state)
    if (known === 'enable_flying') return this.off(args(node)[0]) ? state : { ...state, ready: true }
    if (known === 'motor_test') return this.off(args(node)[0]) ? state : this.spin(state)
    if (known === 'set_param' && MOTOR_PARAMS.test(args(node)[0]?.text || '') && !this.off(args(node)[1])) return this.spin(state)
    if (MOVES.has(known) && state.ready) return this.spin(state)
    return state
  }

  spin(state) {
    if (!state.beeped) throw UNWARNED
    return { ...state, ready: true }
  }

  /** The known thing an expression names, whatever the program calls it. */
  known(node) {
    if (node.name === 'CallExpression') return this.known(node.children[0]) === 'MotionCommander' ? 'fly' : null
    const name = node.name === 'VariableName' ? node.text : node.name === 'MemberExpression' ? node.children.at(-1).text : null
    if (node.name === 'VariableName' && this.names.has(name)) return this.names.get(name)
    // A beep and the moves are methods: a plain name of theirs is the program's own.
    if (node.name === 'VariableName' && (name === 'beep' || MOVES.has(name))) return null
    return KNOWN.has(name) ? name : null
  }

  /** Into a function, by a call or handed over; a call inside itself changes nothing. */
  enter(def, state) {
    if (def.name === 'MemberExpression') return this.spin(state) // fly.take_off, handed over
    if (!this.done.has(def)) this.done.set(def, {})
    const ways = this.done.get(def)
    const way = `${state.beeped} ${state.ready}`
    if (way in ways) return ways[way]
    ways[way] = state
    const was = [this.numbers, this.loops]
    this.numbers = new Map() // its arguments are not followed
    this.loops = []
    this.returns.push([])
    const body = bodies(def)[0]
    const end = body ? this.block(body, state) : this.expression({ name: 'Lambda', children: def.children }, state)
    ;[this.numbers, this.loops] = was
    ways[way] = this.returns.pop().reduce(both, end) || state
    return ways[way]
  }

  runLater(state) {
    for (let def; (def = this.later.shift()); ) this.enter(def, state)
  }

  /** Surely off: False, 0 or None. */
  off(node) {
    return !!node && this.truth(node) === false
  }

  number(node) {
    if (!node) return null
    if (node.name === 'Number') return Number(node.text.replace(/_/g, ''))
    if (node.name === 'Boolean') return node.text === 'True' ? 1 : 0
    if (node.name === 'VariableName') return this.numbers.get(node.text) ?? null
    if (node.name === 'UnaryExpression' && node.children[0].text === '-') {
      const n = this.number(unwrap(node.children[1]))
      return n === null ? null : -n
    }
    return null
  }

  /** Whether a test holds, or null when that is not known. */
  truth(node) {
    const n = this.number(node)
    if (n !== null) return n !== 0
    if (node.name === 'None') return false
    if (node.name === 'UnaryExpression' && node.children[0].name === 'not') {
      const t = this.truth(unwrap(node.children[1]))
      return t === null ? null : !t
    }
    if (node.name !== 'BinaryExpression' || node.children.length !== 3) return null
    const [left, op, right] = node.children
    if (left.text === '__name__' && right.name === 'String' && op.text === '==') return this.main === (right.text.slice(1, -1) === '__main__')
    const [a, b] = [this.number(left), this.number(right)]
    if (a === null || b === null) return null
    return { '<': a < b, '>': a > b, '<=': a <= b, '>=': a >= b, '==': a === b, '!=': a !== b }[op.text] ?? null
  }

  emptyRange(node) {
    if (node.name !== 'CallExpression' || node.children[0].text !== 'range') return false
    const n = args(node).map((a) => this.number(a))
    if (!n.length || n.includes(null)) return false
    const [from, to, step] = n.length === 1 ? [0, n[0], 1] : [n[0], n[1], n[2] ?? 1]
    return step > 0 ? from >= to : from <= to
  }
}

const nameOf = (def) => def.children.find((c) => c.name === 'VariableName')?.text

/** A loop that counts: `while n > 0:` with `n` changed by a step inside. */
function counts(test, body) {
  if (test.name !== 'BinaryExpression' || test.children[1]?.name !== 'CompareOp') return false
  const names = test.children.filter((c) => c.name === 'VariableName').map((c) => c.text)
  const steps = (node) =>
    (node.name === 'UpdateStatement' && names.includes(node.children[0].text)) ||
    (node.name === 'AssignStatement' && names.includes(node.children[0].text) && node.children.at(-1).name === 'BinaryExpression' && node.children.at(-1).children[0].text === node.children[0].text) ||
    node.children.some(steps)
  return steps(body)
}
