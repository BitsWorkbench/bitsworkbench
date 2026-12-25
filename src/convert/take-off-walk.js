/**
 * Walks a CodeAIR program in the order it runs, to see whether its propellers
 * can start with no beep before them. It follows branches, loops, functions,
 * classes and the program's own imported files.
 *
 * One rule decides every doubt: a beep counts only when it is certain, and a
 * way to the propellers counts when it is possible. A warning too many is
 * read and closed; one too few is not seen. So a value is trusted only when
 * nothing out of sight can change it (a `global` one never is), a name only
 * when each thing it was ever set to is known, and a function kept in a list,
 * passed along or given to something the program did not write may run at the
 * next call that cannot be followed.
 *
 * What starts the propellers was found by trying every call of the flight
 * library: SPINS at once, MOVES once flying is enabled (they refuse before).
 */
import { tree, statementsOf, unwrap } from './tree.js'

const SPINS = new Set(
  ['__enter__', 'take_off', 'takeoff', 'go_to', 'start_trajectory', 'send_packet', '_send_packet', 'send_setpoint'].concat(['velocity_world', 'zdistance', 'hover', 'position'].map((s) => `send_${s}_setpoint`))
)
const TURNS = ['left', 'right', 'forward', 'back', 'up', 'down', 'turn_left', 'turn_right', 'circle_left', 'circle_right']
const MOVES = new Set([...TURNS, ...TURNS.map((m) => `start_${m}`), 'start_linear_motion', 'move_distance', 'stop', 'steady', '_set_vel_setpoint'])
const FLYERS = new Set(['fly', 'fly_high', 'cf_commander'])
const COMMANDERS = new Set(['MotionCommander', 'HighLevelCommander', 'PositionHlCommander', 'Commander'])
/** What a plain name can mean with nothing in front of it; the rest are methods. */
const PLAIN = new Set(['motor_test', 'set_param', 'take_off', 'enable_flying', ...FLYERS, ...COMMANDERS])
const KNOWN = new Set(['beep', ...PLAIN, ...SPINS, ...MOVES])
/** Flight controller settings that turn the motors. */
const MOTOR_PARAMS = /motorPowerSet\.enable|startPropTest|startBatTest/
const MOTOR_WORDS = /motorPowerSet|PropTest|BatTest/
/** Ways to reach a thing by its name as text. */
const BY_TEXT = new Set(['getattr', 'eval', 'exec', 'compile', 'globals', 'locals', 'vars', '__import__'])
/** Calls that keep or show what they are given, and never call it. */
const HARMLESS = new Set(['print', 'len', 'str', 'repr', 'type', 'isinstance', 'callable', 'id', 'list', 'tuple', 'dict', 'enumerate', 'zip', 'reversed'])
const DATA = new Set(['append', 'insert', 'add', 'extend', 'get', 'keys', 'values', 'items', 'index', 'count', 'pop', 'remove', 'clear', 'format', 'join', 'split', 'strip', 'lower', 'upper'])
const COMPOUND = /^(If|While|For|Try|With|Match)Statement$/

/** Thrown at the first way to the propellers with no beep. */
const UNWARNED = Symbol('unwarned')
/** Handed over: a flight call itself, `fly.take_off` with no brackets. */
const FLIGHT_CALL = Symbol('flight call')
/** What `numbers` holds for a list, tuple or text that surely has something in it. */
const FULL = 'full'
/** Steps after which a program is too tangled to be judged safe. */
const MOST_STEPS = 200000

const both = (a, b) => (a && b ? { beeped: a.beeped && b.beeped, ready: a.ready || b.ready } : a || b)
const bodies = (node) => node.children.filter((c) => c.name === 'Body')
const nameOf = (def) => def.children.find((c) => c.name === 'VariableName')?.text
const isAttribute = (node) => node.name === 'MemberExpression' && node.children.at(-2)?.text === '.'
const add = (map, key, value) => map.set(key, (map.get(key) || new Set()).add(value))

/** A call's arguments: in order, by name, and whether some are spread (`*args`). */
function argsOf(call) {
  const out = { list: [], named: new Map(), spread: false }
  const parts = (call.children.find((c) => c.name === 'ArgList')?.children || []).filter((c) => !['(', ')', ','].includes(c.name))
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].name === '*' || parts[i].name === '**') out.spread = true
    else if (parts[i + 1]?.name === 'AssignOp') out.named.set(parts[i].text, unwrap(parts[(i += 2)]))
    else out.list.push(unwrap(parts[i]))
  }
  return out
}

/** `[f(x) for x in steps]`, and `any(f(x) for x in steps)`, whose `for` is among the arguments. */
const goesRound = (node) => /Comprehension/.test(node.name) || (node.name === 'ArgList' && node.children.some((c) => c.name === 'for'))

/** The names, attributes and items a target sets: `a, (b, c.d)`. */
function targets(node, out = []) {
  if (node.name === 'VariableName' || node.name === 'MemberExpression') out.push(node)
  else if (node.name !== 'TypeDef') for (const c of node.children) targets(c, out)
  return out
}

/** What a statement or an expression itself sets, not what is inside it. */
function sets(node) {
  const kids = node.children
  if (node.name === 'AssignStatement') return kids.slice(0, kids.findLastIndex((c) => c.name === 'AssignOp')).flatMap((c) => targets(c))
  if (node.name === 'UpdateStatement' || node.name === 'NamedExpression') return targets(kids[0])
  if (node.name === 'DeleteStatement' || node.name === 'ScopeStatement' || node.name === 'CapturePattern') return kids.flatMap((c) => targets(c))
  const out = []
  if (node.name === 'ForStatement' || goesRound(node)) {
    let on = false
    for (const c of kids) {
      if (c.name === 'for') on = true
      else if (c.name === 'in') on = false
      else if (on) targets(c, out)
    }
  }
  if (['WithStatement', 'TryStatement', 'ImportStatement', 'MatchClause'].includes(node.name) || /Pattern$/.test(node.name)) kids.forEach((c, i) => kids[i - 1]?.name === 'as' && targets(c, out))
  if (node.name === 'ParamList') kids.forEach((c, i) => c.name === 'VariableName' && kids[i - 1]?.name !== 'AssignOp' && out.push(c))
  return out
}

/** true or false; null when the program does not parse. */
export function takesOffUnwarned(source, files = []) {
  const main = tree(source).root
  if (main.error) return null
  const own = new Map()
  for (const f of files) {
    const { root } = tree(f.text)
    if (!root.error) own.set(f.name.replace(/\.py$/i, ''), root)
  }
  try {
    new Walk(main, own, [source, ...files.map((f) => f.text)].join('\n')).program()
    return false
  } catch (err) {
    if (err === UNWARNED || err instanceof RangeError) return true // RangeError: nested too deep to follow
    throw err
  }
}

class Walk {
  constructor(main, files, text) {
    this.root = main
    this.files = files
    this.imported = new Set()
    this.motorWords = MOTOR_WORDS.test(text)

    // Read over the whole program once, before walking it.
    this.bound = new Map() // name: how many places set it
    this.only = new Map() // name: what it is set to, for one set in one place
    this.untracked = new Set() // names whose number cannot be trusted
    this.attributes = new Set() // `x.this = ...`
    this.shrinks = false // whether any list may lose what it held
    const seen = new Map()
    for (const root of [main, ...files.values()]) this.survey(root, root, seen)

    // Found on the way.
    this.functions = new Map() // name: the FunctionDefinitions and lambdas it can be
    this.classes = new Map() // name: the ClassDefinitions it can be
    this.methods = new Map() // name: every class's method of that name
    this.names = new Map() // another name for something known here: 'go' for 'take_off'
    this.given = new Map() // name: the places setting it that were understood
    this.numbers = new Map() // name: the number it surely holds here, or FULL
    this.handed = new Set() // functions kept or passed along, which may run at any call that is not known
    this.flyHanded = false // `fly` itself, kept or passed along
    this.highHanded = false // and `fly_high`, whose land() starts the propellers from the floor
    this.home = new Map() // a function: whether it is written in the program itself, not a file it imports
    this.watched = [] // for each loop being walked whose test goes by names alone: how things stood as each was set
    this.importing = new Set()
    this.changes = 0 // grows with each of these, since a function may then do something else
    this.done = new Map() // a function's way out, by how it was entered
    this.loops = [] // the breaks of each loop being walked
    this.returns = []
    this.main = true
    this.steps = 0
  }

  survey(node, root, seen, inClass = false) {
    for (const t of sets(node)) {
      if (t.name === 'MemberExpression') {
        if (isAttribute(t)) this.attributes.add(t.children.at(-1).text)
        else if (t.children.some((c) => c.name === ':')) this.shrinks = true
        continue
      }
      const plain = node.name === 'AssignStatement' || node.name === 'UpdateStatement' || node.name === 'ForStatement' || node.name === 'ParamList'
      if (!plain || inClass || (seen.get(t.text) ?? root) !== root) this.untracked.add(t.text)
      if (inClass) this.attributes.add(t.text)
      seen.set(t.text, root)
      if (node.name !== 'ScopeStatement' && node.name !== 'DeleteStatement') this.bind(t.text, node)
    }
    if (node.name === 'FunctionDefinition' || node.name === 'ClassDefinition') this.bind(nameOf(node), node)
    if (node.name === 'DeleteStatement' || (isAttribute(node) && ['pop', 'remove', 'clear', 'popleft'].includes(node.children.at(-1).text))) this.shrinks = true
    const classBody = node.name === 'ClassDefinition' || (inClass && ['Body', 'StatementGroup'].includes(node.name))
    for (const c of node.children) this.survey(c, root, seen, classBody)
  }

  bind(name, node) {
    this.bound.set(name, (this.bound.get(name) || 0) + 1)
    const value = node.name === 'AssignStatement' && node.children[0].text === name ? unwrap(node.children.at(-1)) : null
    this.only.set(name, this.only.has(name) ? null : value)
  }

  program() {
    const start = { beeped: false, ready: false }
    this.runHanded(this.block(this.root, start) || this.last || start)
  }

  /** Statements in order; the state after them, or null when they never get there. */
  block(node, state) {
    for (const s of statementsOf(node)) {
      if (s.name === ';') continue
      this.last = state
      state = s.name === 'StatementGroup' ? this.block(s, state) : this.statement(s, state)
      if (!state) return null
    }
    return state
  }

  statement(s, state) {
    if (!COMPOUND.test(s.name)) return this.simple(s, state)
    // What is set anywhere inside is not known in any part of it, nor after it.
    const first = s.name === 'WhileStatement' ? this.truth(unwrap(s.children[1])) : null
    if (s.name !== 'IfStatement') this.forget(s)
    const out = this[s.name.replace('Statement', '').toLowerCase()](s, state, first)
    this.forget(s)
    return out
  }

  simple(s, state) {
    switch (s.name) {
      case 'FunctionDefinition':
        state = this.defaults(s, state)
        this.home.set(s, this.main)
        this.learn(this.functions, nameOf(s), s, s)
        return state
      case 'ClassDefinition':
        return this.classBody(s, state)
      case 'DecoratedStatement':
        return this.decorated(s, state)
      case 'ImportStatement':
        return this.import(s, state)
      case 'AssignStatement':
      case 'UpdateStatement':
        return this.assign(s, state)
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
        state = this.expression(s, state)
        return this.exits(s) ? null : state
    }
  }

  /** `sys.exit()`, by that name. */
  exits(s) {
    const call = s.name === 'ExpressionStatement' && unwrap(s.children[0])
    const callee = call?.name === 'CallExpression' && call.children[0]
    return !!callee && isAttribute(callee) && callee.children[0].text === 'sys' && callee.children.at(-1).text === 'exit' && !this.mayBeOwn(callee) && !this.attributes.has('exit')
  }

  // ---- what names mean

  /** `name` can be `value`, by the statement `at`. */
  learn(map, name, value, at) {
    if (map.get(name)?.has(value) && this.given.get(name)?.has(at)) return
    add(map, name, value)
    if (at) add(this.given, name, at)
    this.changes++
  }

  hand(what) {
    if (this.handed.has(what)) return
    this.handed.add(what)
    this.changes++
  }

  /** Whether everything a name was ever set to is known by now. */
  sure(name) {
    return (this.bound.get(name) || 0) === (this.given.get(name)?.size || 0)
  }

  /** `name` is now another name for what `value` names, if that is known. */
  alias(name, value, at) {
    let known = false
    // Which object's it is, is not known: `t.beep` may be the program's own.
    if (isAttribute(value) && this.mayBeOwn(value) && this.methods.has(value.children.at(-1).text)) return false
    for (const op of this.ops(value)) known = !this.learn(this.names, name, op, at)
    const of = value.name === 'VariableName' ? value.text : isAttribute(value) && this.mayBeOwn(value) ? value.children.at(-1).text : null
    if (of && of !== name) {
      const from = value.name === 'VariableName' || !this.methods.has(of)
      if (from) for (const map of [this.functions, this.classes]) for (const def of map.get(of) || []) known = !this.learn(map, name, def, at)
    }
    return known
  }

  /** The known things an expression can name, whatever the program calls them. */
  ops(node) {
    if (node.name === 'CallExpression') {
      const made = [...this.ops(unwrap(node.children[0]))].filter((op) => COMMANDERS.has(op))
      return new Set(made.map((op) => (op === 'HighLevelCommander' ? 'fly_high' : 'fly')))
    }
    if (node.name === 'VariableName') {
      const out = new Set(this.names.get(node.text))
      if (PLAIN.has(node.text) && !this.functions.has(node.text)) out.add(node.text)
      return out
    }
    const name = isAttribute(node) ? node.children.at(-1).text : null
    return new Set(KNOWN.has(name) ? [name] : [])
  }

  /** Whether an expression surely names a beep. */
  beeps(node) {
    const ops = this.ops(node)
    if (ops.size !== 1 || !ops.has('beep')) return false
    return node.name === 'VariableName' ? this.sure(node.text) : !this.attributes.has('beep')
  }

  /** Whether an attribute can be of the program's own: not `speaker.beep` or `time.sleep`, whose names it never sets. */
  mayBeOwn(member) {
    let root = member.children[0]
    while (root.name === 'MemberExpression') root = unwrap(root.children[0])
    return root.name !== 'VariableName' || this.bound.has(root.text) || this.files.has(root.text)
  }

  /** Surely an object of one of the program's own classes. */
  isOwnObject(node) {
    if (node.name === 'VariableName' && node.text === 'self') return true
    const made = node.name === 'VariableName' ? this.only.get(node.text) : node
    return made?.name === 'CallExpression' && made.children[0].name === 'VariableName' && this.classes.has(made.children[0].text)
  }

  // ---- values

  assign(s, state) {
    const parts = s.children.filter((c) => c.name !== 'TypeDef')
    const value = unwrap(parts.at(-1))
    const name = s.name === 'AssignStatement' && parts.length === 3 && parts[0].name === 'VariableName' ? parts[0].text : null
    let understood = false
    if (name && value.name === 'LambdaExpression') {
      state = this.defaults(value, state)
      this.home.set(value, this.main)
      this.learn(this.functions, name, value, s)
      understood = true
    } else if (name && (value.name === 'VariableName' || value.name === 'MemberExpression')) understood = this.alias(name, value, s)
    const n = name ? this.value(value) : null
    if (!understood) state = this.expression(value, state)
    for (const c of parts.slice(0, -1)) if (c.name !== 'VariableName') state = this.expression(c, state)
    this.forget(s)
    if (n !== null && !this.untracked.has(name)) this.numbers.set(name, n)
    for (const w of this.watched) if (sets(s).some((t) => w.names.has(t.text))) w.states.push(state)
    return state
  }

  /** What is set anywhere in here no longer surely holds the number it did. */
  forget(node) {
    for (const t of sets(node)) this.numbers.delete(t.text)
    for (const c of node.children) this.forget(c)
  }

  /** The numbers as they are now for each of several ways on. */
  fork() {
    const before = this.numbers
    return () => (this.numbers = new Map(before))
  }

  /** Surely off: False, 0, '0' or None. */
  off(node) {
    return !!node && (this.truth(node) === false || /^['"]0?['"]$/.test(node.text || ''))
  }

  number(node) {
    if (!node) return null
    if (node.name === 'Number') {
      const n = Number(node.text.replace(/_/g, ''))
      return Number.isNaN(n) ? null : n
    }
    if (node.name === 'Boolean') return node.text === 'True' ? 1 : 0
    if (node.name === 'VariableName') {
      if (this.untracked.has(node.text)) return null
      const known = this.numbers.get(node.text)
      if (known !== undefined) return known === FULL ? null : known
      const only = this.only.get(node.text) // `COUNT = 3`, set nowhere else: the same wherever it is read
      return only && only.name !== 'VariableName' ? this.number(only) : null
    }
    if (node.name === 'UnaryExpression' && node.children[0].text === '-') {
      const n = this.number(unwrap(node.children[1]))
      return n === null ? null : -n
    }
    return null
  }

  /** What a name set to this surely holds: a number, FULL, or null when not known. */
  value(node) {
    return this.number(node) ?? (this.lasts(node) ? FULL : null)
  }

  /** A list, tuple or text that surely has something in it, however often it is gone round: not a `zip`, which is used up. */
  lasts(node) {
    if (node.name === 'VariableName') {
      if (this.shrinks || this.untracked.has(node.text)) return false
      const only = this.only.get(node.text)
      return this.numbers.get(node.text) === FULL || (!!only && only.name !== 'VariableName' && this.lasts(only))
    }
    return ['String', 'TupleExpression', 'ArrayExpression'].includes(node.name) && this.holds(node) === true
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

  /** Whether there is surely something to go round (true), or surely nothing (false); null when not known. */
  holds(node) {
    if (node.name === 'String') return !/^[rub]*('''|"""|'|")\1$/i.test(node.text)
    if (node.name === 'TupleExpression' || node.name === 'ArrayExpression') {
      const items = node.children.filter((c) => !['(', ')', '[', ']', ','].includes(c.name))
      return items.some((c) => c.name === '*') ? null : items.length > 0
    }
    if (node.name === 'VariableName') return this.lasts(node) ? true : null
    const name = node.name === 'CallExpression' ? node.children[0].text : null
    if (!name || this.bound.has(name)) return null
    const { list, spread } = argsOf(node)
    if (spread) return null
    if (['enumerate', 'reversed', 'sorted', 'list', 'tuple'].includes(name)) return list[0] ? this.holds(list[0]) : null
    if (name === 'zip') return list.length && list.every((a) => this.holds(a) === true) ? true : null
    if (name !== 'range') return null
    const counted = list.length === 1 && list[0].name === 'CallExpression' && list[0].children[0].text === 'len' && !this.bound.has('len') ? argsOf(list[0]).list[0] : null
    if (counted) return this.lasts(counted) ? true : null // range(len(notes))
    const n = list.map((a) => this.number(a))
    if (!n.length || n.includes(null)) return null
    const [from, to, step] = n.length === 1 ? [0, n[0], 1] : [n[0], n[1], n[2] ?? 1]
    return step > 0 ? from < to : from > to
  }

  // ---- statements with parts

  if(s, state) {
    const start = this.fork()
    let out = null
    let certain = false // a branch taken for sure
    let test = null
    for (const c of s.children) {
      if (['if', 'elif', 'else', ':'].includes(c.name)) {
        if (c.name === 'else') test = true
      } else if (certain) break
      else if (c.name !== 'Body') {
        start()
        state = this.expression(c, state)
        test = this.truth(c)
      } else if (test !== false) {
        start()
        out = both(out, this.block(c, state))
        certain = test === true
        if (certain && !out) return null
      }
    }
    return certain ? out : both(out, state)
  }

  /** `first`: whether its test surely holds the first time. */
  while(s, state, first) {
    const test = unwrap(s.children[1])
    const [body, after] = bodies(s)
    const forever = ['Boolean', 'Number'].includes(test.name) && this.truth(test) === true
    state = this.expression(test, state)
    // Its test holds at first and goes by names nothing else sets: it ends only once one of them is set in here.
    const watch = { names: new Set(sets({ name: 'DeleteStatement', children: [test] }).map((t) => t.text)), states: [] }
    if (first === true) this.watched.push(watch)
    const { end, breaks } = first === false ? { end: state, breaks: [] } : this.loop(body, state)
    if (first === true) this.watched.pop()
    if (end) this.expression(test, end)
    let out = forever ? null : first === true ? end : both(state, end)
    if (first === true && out) out = watch.states.length ? { ...out, beeped: out.beeped || watch.states.every((x) => x.beeped) } : null
    if (after && out) out = this.block(after, out)
    return breaks.reduce(both, out)
  }

  for(s, state) {
    const over = unwrap(s.children[s.children.findIndex((c) => c.name === 'in') + 1])
    const [body, after] = bodies(s)
    state = this.expression(over, state)
    const holds = this.holds(over)
    for (const w of this.watched) if (sets(s).some((t) => w.names.has(t.text))) w.states.push(state)
    const { end, breaks } = holds === false ? { end: state, breaks: [] } : this.loop(body, state)
    let out = holds === null ? both(state, end) : end
    if (after && out) out = this.block(after, out)
    return breaks.reduce(both, out)
  }

  /** Once round: how it ends, a `continue` with it, and where it breaks out. A later time starts with more behind it, and is walked too if the first one left anything new. */
  loop(body, state) {
    const start = this.fork()
    const at = { breaks: [], continues: [] }
    const round = (from) => {
      start()
      this.loops.push(at)
      const end = this.block(body, from)
      this.loops.pop()
      return at.continues.reduce(both, end)
    }
    const changes = this.changes
    let end = round(state)
    if (end && (end.ready !== state.ready || this.changes !== changes)) end = both(end, round(both(state, end)))
    start()
    return { end, breaks: at.breaks }
  }

  try(s, state) {
    const start = this.fork()
    let part = 'try'
    let out = null
    let failed = state
    for (const c of s.children) {
      if (['try', 'except', 'else', 'finally'].includes(c.name)) part = c.name
      if (c.name !== 'Body') continue
      start()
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
    return out
  }

  with(s, state) {
    let entered = false // by one of the program's own
    for (const [i, c] of s.children.entries()) {
      if (c.name === 'Body') {
        let out = this.block(c, state)
        if (!entered) return out
        for (const def of this.methods.get('__exit__') || []) state = both(state, this.enter(def, both(state, out)))
        out = both(out, state) // it may have failed in there, and gone on
        return out
      }
      if (['with', 'as', ',', 'async', '(', ')'].includes(c.name) || s.children[i - 1]?.name === 'as') continue
      const thing = unwrap(c)
      if (thing.name === 'CallExpression') state = this.expression(thing, state)
      const root = thing.name === 'CallExpression' ? unwrap(thing.children[0]) : thing
      if ([...this.ops(thing)].some((op) => FLYERS.has(op))) state = this.spin(state) // `with fly:` takes off
      const library = root.name === 'VariableName' ? !this.bound.has(root.text) : isAttribute(root) && !this.mayBeOwn(root)
      if (library) continue
      if (this.flyHanded && !this.isOwnObject(thing)) state = this.spin(state)
      for (const def of this.methods.get('__enter__') || []) state = both(state, this.enter(def, state))
      entered = true
    }
    return state
  }

  match(s, state) {
    const start = this.fork()
    for (const c of s.children) if (!['match', 'MatchBody'].includes(c.name)) state = this.expression(c, state)
    let out = state // no case may fit
    for (const clause of s.children.filter((c) => c.name === 'MatchBody').flatMap((b) => b.children)) {
      for (const guard of clause.children.filter((c) => c.name === 'Guard')) state = both(state, this.expression(guard, state))
      for (const b of bodies(clause)) {
        start()
        out = both(out, this.block(b, state))
      }
    }
    return out
  }

  // ---- functions, classes and files

  /** What a function's parameters are set to if left out is worked out where it is written. */
  defaults(def, state) {
    const params = def.children.find((c) => c.name === 'ParamList')?.children || []
    params.forEach((c, i) => params[i - 1]?.name === 'AssignOp' && (state = this.expression(c, state)))
    return state
  }

  classBody(s, state) {
    const start = this.fork()
    this.learn(this.classes, nameOf(s), s, s)
    const walk = (node) => {
      for (const c of statementsOf(node)) {
        if (c.name === 'StatementGroup') walk(c)
        if (c.name === ';' || c.name === 'StatementGroup') continue
        const def = c.name === 'DecoratedStatement' ? c.children.at(-1) : c
        if (def.name !== 'FunctionDefinition') state = this.statement(c, state) || state
        else {
          state = this.defaults(def, state)
          this.home.set(def, this.main)
          this.learn(this.methods, nameOf(def), def)
        }
      }
    }
    for (const b of bodies(s)) walk(b)
    start()
    return state
  }

  decorated(s, state) {
    const def = s.children.at(-1)
    state = this.simple(def, state)
    this.hand(def) // what the decorator does with it is not known, so it may run already
    this.learn(this.functions, nameOf(def), s) // nor what its name is now
    for (const d of s.children.filter((c) => c.name === 'Decorator')) state = this.expression(d, state)
    return this.runHanded(state)
  }

  import(s, state) {
    const words = s.children.filter((c) => !['.', ',', '(', ')'].includes(c.name))
    const from = words[0].name === 'from'
    const modules = from ? [words[1]?.text] : words.slice(1).filter((w, i, all) => w.name === 'VariableName' && all[i - 1]?.name !== 'as').map((w) => w.text)
    for (const module of modules) {
      const root = this.files.get(module)
      if (!root || this.importing.has(module)) continue
      // A module's program runs once: here, or where it was imported before, such as in the other arm of an `if`.
      const again = this.imported.has(module)
      this.imported.add(module)
      this.importing.add(module)
      const was = [this.main, this.numbers, this.loops, this.returns, this.watched]
      ;[this.main, this.numbers, this.loops, this.returns, this.watched] = [false, new Map(), [], [], []]
      const out = this.block(root, state) || state
      ;[this.main, this.numbers, this.loops, this.returns, this.watched] = was
      this.importing.delete(module)
      state = again ? both(state, out) : out
    }
    // `from flight import fly as f`, `from safety import button_arm as arm`
    for (let i = 1; i < words.length - 1; i++) if (words[i].name === 'as') this.alias(words[i + 1].text, words[i - 1], s)
    return state
  }

  /** Into a function, by a call or handed over; a call inside itself changes nothing. `args`: what a call gives it. */
  enter(def, state, args = null, own = false) {
    if (def === FLIGHT_CALL) return this.spin(state)
    if (def.name === 'ClassDefinition') return this.make(def, state, args)
    if (def.name === 'DecoratedStatement') return state
    const numbers = this.passed(def, args, own)
    const way = `${state.beeped} ${state.ready} ${this.changes} ${[...numbers]}`
    if (!this.done.has(def)) this.done.set(def, new Map())
    const ways = this.done.get(def)
    if (ways.has(way)) return ways.get(way)
    ways.set(way, state)
    const was = [this.numbers, this.loops, this.last, this.main]
    ;[this.numbers, this.loops, this.main] = [numbers, [], this.home.get(def) ?? this.main]
    this.returns.push([])
    const body = bodies(def)[0]
    const end = body ? this.block(body, state) : this.expression(def.children.at(-1), state)
    ;[this.numbers, this.loops, this.last, this.main] = was
    const out = this.returns.pop().reduce(both, end) || state
    ways.set(way, out)
    return out
  }

  /** What a call surely gives a function's parameters. */
  passed(def, args, own) {
    const out = new Map()
    if (!args || args.spread) return out
    const params = def.children.find((c) => c.name === 'ParamList')?.children || []
    if (params.some((c) => ['*', '**', '/'].includes(c.name))) return out
    const names = params.filter((c, i) => c.name === 'VariableName' && params[i - 1]?.name !== 'AssignOp')
    names.slice(own ? 1 : 0).forEach((p, i) => {
      const after = params.slice(params.indexOf(p) + 1).filter((c) => c.name !== 'TypeDef')
      const given = args.list[i] || args.named.get(p.text)
      const n = given ? this.value(given) : after[0]?.name === 'AssignOp' && after[1].name !== 'VariableName' ? this.value(after[1]) : null
      if (n !== null && !this.untracked.has(p.text)) out.set(p.text, n)
    })
    return out
  }

  /** An object of one of the program's own classes: its __init__, or the one it takes after. */
  make(def, state, args) {
    const defs = (cls) => bodies(cls).flatMap((b) => statementsOf(b)).map((c) => (c.name === 'DecoratedStatement' ? c.children.at(-1) : c)).filter((c) => c.name === 'FunctionDefinition')
    const inits = defs(def).filter((d) => nameOf(d) === '__init__')
    if (inits.length) state = inits.map((d) => this.enter(d, state, args, true)).reduce(both)
    else {
      for (const d of this.methods.get('__init__') || []) state = both(state, this.enter(d, state))
      state = this.runHanded(state) // it may keep and call what it was given, by a base or a decorator
    }
    // Python calls the others by itself, such as for `bot + 1`.
    const more = def.children.some((c) => c.name === 'ArgList') ? [...this.methods.values()].flatMap((m) => [...m]) : defs(def) // with what it takes after
    for (const d of more) if (/^__(?!init__|enter__|exit__)\w+__$/.test(nameOf(d))) state = both(state, this.enter(d, state))
    return state
  }

  /** Everything handed over may run here, or not, in any order and more than once: the state after it. */
  runHanded(state) {
    for (;;) {
      let after = state
      for (const def of [...this.handed]) after = both(after, this.enter(def, state))
      if (after.ready === state.ready) return state
      state = { ...state, ready: true } // one enables flying, and a move of another then flies
    }
  }

  // ---- expressions

  /** What an expression calls, in the order it is worked out. */
  expression(node, state, awaited = false) {
    if (++this.steps > MOST_STEPS) throw UNWARNED
    if (node.name === 'LambdaExpression') {
      state = this.defaults(node, state)
      this.home.set(node, this.main)
      this.hand(node)
      return state
    }
    if (node.name === 'FormatString') return this.formatted(node, state)
    if (node.name === 'VariableName' || node.name === 'MemberExpression') state = this.mention(node, state)
    let kids = node.children
    const around = kids.findIndex((c) => c.name === 'for')
    if (around > 0) kids = [...kids.slice(around), ...kids.slice(0, around)] // `[f() for f in steps]`: what it goes round comes first
    const maybe = /^(ConditionalExpression|AssertStatement)$/.test(node.name) || goesRound(node) || (node.name === 'BinaryExpression' && kids.some((c) => c.name === 'and' || c.name === 'or'))
    const first = { AssertStatement: 1, ConditionalExpression: -1 }[node.name] ?? 0 // the last part that is surely worked out
    for (const [i, c] of kids.entries()) {
      if (c.name === 'Body' || c.name === 'TypeDef') continue
      const inner = unwrap(c)
      let after = state
      if (i === 0 && node.name === 'CallExpression' && ['VariableName', 'MemberExpression'].includes(inner.name)) {
        // What is called is not kept: only what it is reached through is worked out here.
        if (inner.name === 'MemberExpression') after = this.through(inner, state)
      } else if (node.name === 'MemberExpression') {
        if (i === 0 && ['VariableName', 'MemberExpression'].includes(inner.name) && isAttribute(node)) after = inner.name === 'MemberExpression' ? this.expression(inner, state) : state
        else if (i === 0 || !isAttribute(node)) after = this.expression(inner, state)
      } else after = this.expression(inner, state, node.name === 'AwaitExpression')
      state = maybe && i > first ? both(state, after) : after
    }
    return node.name === 'CallExpression' ? this.call(node, state, awaited) : state
  }

  /** The object of a method being called, `bot.arm` of `bot.arm.up()`. */
  through(member, state) {
    if (!isAttribute(member)) return this.expression({ name: 'Item', children: member.children }, state)
    const object = unwrap(member.children[0])
    return object.name === 'VariableName' ? state : this.expression(object, state)
  }

  /** `f"{hop()}"`: its text is one piece to the parser. */
  formatted(node, state) {
    for (const [, inner] of node.text.matchAll(/\{([^{}]+)\}/g)) {
      const { root } = tree(`(${inner.replace(/(![rsa])?(:[^)\]'"]*)?$/, '')})\n`)
      if (!root.error) state = this.expression(root, state)
      else if (/\(/.test(inner)) state = this.spin(state)
    }
    return state
  }

  /** A name used as a value: kept, passed along or, for a property, run. */
  mention(node, state) {
    const ops = this.ops(node)
    if ([...ops].some((op) => FLYERS.has(op) || COMMANDERS.has(op)) && !this.flyHanded) {
      this.flyHanded = true
      this.changes++
    }
    if (!this.highHanded && (ops.has('fly_high') || ops.has('HighLevelCommander'))) {
      this.highHanded = true
      this.changes++
    }
    if ([...ops].some((op) => op !== 'beep' && !FLYERS.has(op) && !COMMANDERS.has(op)) && !(isAttribute(node) && this.isOwnObject(unwrap(node.children[0])))) this.hand(FLIGHT_CALL)
    const attribute = isAttribute(node)
    if (node.name === 'MemberExpression' && !(attribute && this.mayBeOwn(node))) return state
    const name = attribute ? node.children.at(-1).text : node.text
    for (const map of [this.functions, this.classes]) for (const def of map.get(name) || []) this.hand(def)
    if (!attribute) return state
    for (const def of this.methods.get(name) || []) {
      this.hand(def)
      state = both(state, this.enter(def, state)) // a property runs as it is read
    }
    return state
  }

  call(node, state, awaited) {
    const callee = unwrap(node.children[0])
    const args = argsOf(node)
    const attribute = isAttribute(callee)
    const plain = callee.name === 'VariableName'
    const name = attribute ? callee.children.at(-1).text : plain ? callee.text : null
    const object = attribute ? unwrap(callee.children[0]) : null
    if (plain && BY_TEXT.has(name) && !this.bound.has(name)) return this.spin(state)

    // The program's own: a function, a class, or a method by its name, whichever class it is of.
    const maps = plain ? [this.functions, this.classes] : attribute && this.mayBeOwn(callee) ? [this.methods, this.functions, this.classes] : []
    const own = maps.flatMap((map) => [...(map.get(name) || [])])
    const ops = this.ops(callee)
    const sure = plain ? this.sure(name) : attribute && !this.attributes.has(name)
    if (own.length) {
      let out = own.map((def) => this.follow(def, state, args, awaited, attribute && this.methods.get(name)?.has(def))).reduce(both)
      if (!sure) {
        out = both(out, this.runHanded(state))
      }
      // `drone.take_off()`, with `fly` passed along: it may be that one.
      if (ops.size && (plain ? !sure : !this.isOwnObject(object) && (this.flyHanded || [...this.ops(object)].some((op) => FLYERS.has(op))))) out = both(out, this.known(ops, callee, object, args, state))
      return out
    }
    // Of no pitch it fails, and with no pulse it is silent; of no length, it starts and goes on.
    if (this.beeps(callee)) return this.off(args.list[0] || args.named.get('frequency')) || this.off(args.list[2] || args.named.get('duty_cycle')) ? state : { ...state, beeped: true }
    if (!sure || (!plain && !attribute) || (attribute && this.bound.has(object.text) && !DATA.has(name))) state = this.runHanded(state)
    // Given a function, something the program did not write may call it.
    else if (!(plain ? HARMLESS : DATA).has(name) && this.givesFunction(node)) state = this.runHanded(state)
    if (attribute && ((object.text === 'crtp' && name === 'send') || (name === 'land' && (this.ops(object).has('fly_high') || (this.highHanded && this.mayBeOwn(callee) && !this.isOwnObject(object)))))) return this.spin(state)
    // Its manager, by its own name or one of the program's; `leds.set(0, 50)` is neither.
    if (attribute && /^set(_by_name)?$/.test(name) && (this.mayBeOwn(callee) || /param_manager$/.test(object.text || object.children.at(-1)?.text || ''))) return this.setting(args, state)
    return this.known(ops, callee, object, args, state)
  }

  /** A call of the program's own, by what it is. */
  follow(def, state, args, awaited, method) {
    const out = this.enter(def, state, args, method)
    const waits = def.children[0].name === 'async' && !awaited
    // Called, a generator has not run yet, nor has an async function that is not waited for.
    return waits || (def.name === 'FunctionDefinition' && yields(def)) ? { ...out, beeped: state.beeped } : out
  }

  givesFunction(node) {
    const given = (n) => n.name === 'LambdaExpression' || (n.name === 'VariableName' && (this.functions.has(n.text) || this.classes.has(n.text) || this.names.has(n.text))) || (isAttribute(n) && [this.methods, this.functions, KNOWN].some((m) => m.has(n.children.at(-1).text)))
    const inside = (n) => given(n) || n.children.some((c, i) => !(i === 0 && n.name === 'CallExpression') && inside(c))
    return (node.children.find((c) => c.name === 'ArgList')?.children || []).some(inside)
  }

  /** A call of the flight library, by any of the things it can be. */
  known(ops, callee, object, args, state) {
    for (const op of ops) {
      if (op === 'enable_flying') {
        if (!this.off(args.list[0])) state = { ...state, ready: true }
      } else if (op === 'motor_test') {
        if (!this.off(args.list[0] || args.named.get('do_run'))) state = this.spin(state)
      } else if (op === 'set_param') state = this.setting(args, state)
      else if (op === 'send_setpoint') {
        if (args.spread || !this.off(args.list[3])) state = this.spin(state)
      } else if (SPINS.has(op)) state = this.spin(state)
      // `music.stop()` is not a move: its name is the library's own, and not one that flies.
      else if (MOVES.has(op) && state.ready && (!object || this.ops(object).size || this.mayBeOwn(callee))) state = this.spin(state)
    }
    return state
  }

  /** A setting of the flight controller, by name. */
  setting(args, state) {
    const name = args.list[0] || args.named.get('name')
    if (name?.name !== 'String') return this.motorWords ? this.spin(state) : state
    return MOTOR_PARAMS.test(name.text) && !this.off(args.list[1] || args.named.get('value')) ? this.spin(state) : state
  }

  spin(state) {
    if (!state.beeped) throw UNWARNED
    return { ...state, ready: true }
  }
}

/** Whether a function is a generator. */
function yields(def) {
  const inside = (n) => /^Yield/.test(n.name) || n.children.some((c) => c.name !== 'FunctionDefinition' && c.name !== 'LambdaExpression' && inside(c))
  return bodies(def).some(inside)
}
