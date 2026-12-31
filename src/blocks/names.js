/**
 * The names in a piece of Python, and which scope each is of. A piece stands
 * where the program's own lines do, or in a function on show as a block: a name
 * of that place is a variable of the blocks; one that a function, class,
 * lambda or comprehension inside the piece has for itself is not.
 */
import { parser } from '@lezer/python'

const kids = (node) => {
  const out = []
  for (let c = node.firstChild; c; c = c.nextSibling) out.push(c)
  return out
}

/**
 * [{ name, from, to, kind, inner }]: `kind` is 'use', 'bind', 'import', 'global'
 * or 'keyword' (`callee`: whose); `inner`: a scope inside the piece has it;
 * `late`: a `global` or `nonlocal` Python does not take: for a name its function has
 * already, or a `nonlocal` for one no function around it has.
 * `unsure`: a use this does not know the scope of (Python's type parameters), whose meaning is not to be relied on.
 * `owners`: also `owner`, the scope that has it (null for the program's own; its `inputs`: name -> which of them) and `as`, 'function' or 'class' for the name of one.
 * `tree`: the piece as the parser reads it, where it has been already.
 * `shown`: the piece is a function on show as a block, whose names are the blocks' own.
 */
export function namesIn(code, { shown = false, owners = false, tree = parser.parse(code) } = {}) {
  const text = (n) => code.slice(n.from, n.to)
  const found = []
  const scope = (kind, up, from = 0) => ({ kind, up, from, own: new Set(), globals: new Set(), nonlocals: new Set(), inputs: new Map() })
  const see = (n, at, kind = 'use', more = {}) => {
    // (Python stops at one of these for a name the function has already, as an input or on a line above.)
    if ((kind === 'global' || more.nonlocal) && found.some((one) => one.at === at && one.name === text(n) && one.kind !== 'global')) more = { ...more, late: true }
    found.push({ name: text(n), from: n.from, to: n.to, kind, at, ...more })
    if (kind === 'bind' || kind === 'import') at.own.add(text(n))
  }
  /** What is given a value: names in it, not what they are looked up in (`a.b`, `a[i]`). */
  const bind = (n, at) => {
    if (n.name === 'VariableName') see(n, at, 'bind')
    else if (/^(Tuple|Array|Parenthesized)Expression$/.test(n.name)) kids(n).forEach((c) => bind(c, at))
    else walk(n, at)
  }
  const all = (list, at) => list.forEach((n) => walk(n, at))
  const inputs = (list, at, outside) => {
    let value = false
    for (const n of list) {
      if (n.name === ',') value = false
      else if (n.name === 'AssignOp') value = true
      else if (n.name === 'VariableName' && !value) see(n, at, 'bind'), at.inputs.set(text(n), at.inputs.size)
      else walk(n, outside)
    }
  }
  const comprehension = (list, up) => {
    const at = { ...scope('function', up, list[0]?.from), comprehension: true }
    let part = 'value'
    let first = true
    for (const n of list) {
      if (n.name === 'for') part = 'for'
      else if (n.name === 'in' && part === 'for') part = 'in'
      else if (n.name === 'if') part = 'value'
      else if (part === 'for') bind(n, at)
      // (The first list is looked up outside it.)
      else if (part === 'in' && first) walk(n, up), (first = false)
      else walk(n, at)
    }
  }
  const walk = (n, at) => {
    const { name } = n
    const list = kids(n)
    if (name === 'VariableName') return see(n, at)
    if (name === 'FunctionDefinition' || name === 'LambdaExpression') {
      const params = list.findIndex((c) => c.name === 'ParamList')
      const inside = shown && name === 'FunctionDefinition' && at.kind === 'block' ? at : scope('function', at, n.from)
      list.slice(0, params < 0 ? 0 : params).filter((c) => c.name === 'VariableName').forEach((c) => see(c, at, 'bind', { as: 'function' }))
      if (params >= 0) inputs(kids(list[params]), inside, at)
      return list.slice(params + 1).filter((c) => c.name !== 'lambda').forEach((c) => walk(c, c.name === 'TypeDef' ? at : inside))
    }
    if (name === 'ClassDefinition') {
      const inside = scope('class', at, n.from)
      return list.forEach((c) => (c.name === 'VariableName' ? see(c, at, 'bind', { as: 'class' }) : walk(c, c.name === 'Body' ? inside : at)))
    }
    if (/ComprehensionExpression$/.test(name)) return comprehension(list, at)
    if (name === 'ArgList') {
      if (list.some((c) => c.name === 'for')) return comprehension(list, at)
      const callee = n.prevSibling?.name === 'VariableName' ? text(n.prevSibling) : null
      return list.forEach((c) => (c.name === 'VariableName' && c.nextSibling?.name === 'AssignOp' ? see(c, at, 'keyword', { callee }) : walk(c, at)))
    }
    if (name === 'ImportStatement') {
      // (`import a.b` brings `a`, and `a.b as c` brings `c`.)
      const parts = [[]]
      for (const c of list.slice(list.findIndex((c) => c.name === 'import') + 1)) {
        if (c.name === ',') parts.push([])
        else if (c.name === 'VariableName') parts.at(-1).push(c)
      }
      return parts.filter((part) => part.length).forEach((part) => see(part.at(-1).prevSibling?.name === 'as' ? part.at(-1) : part[0], at, 'import'))
    }
    if (name === 'AssignStatement') {
      // (`x: int` gives nothing, and makes `x` a name of where it stands all the same.)
      const last = list.some((c) => c.name === 'AssignOp') ? list.findLastIndex((c) => c.name === 'AssignOp') : 1
      return list.forEach((c, k) => (k < last ? bind(c, at) : walk(c, at)))
    }
    if (name === 'UpdateStatement') return bind(list[0], at), all(list.slice(1), at)
    if (name === 'NamedExpression') {
      // (In a comprehension it is a name of what is around that.)
      let of = at
      while (of.comprehension) of = of.up
      return bind(list[0], of), all(list.slice(1), at)
    }
    if (name === 'CapturePattern') return text(n) === '_' ? undefined : list.forEach((c) => bind(c, at))
    if (name === 'AsPattern') return list.forEach((c) => (c.prevSibling?.name === 'as' ? text(c) !== '_' && bind(c, at) : walk(c, at)))
    if (name === 'KeywordPattern') return all(list.slice(1), at)
    if (name === 'Decorator') return all(list.filter((c) => c.prevSibling?.name !== '.'), at)
    if (/^(TypeDefinition|TypeParamList|PrintStatement)$/.test(name)) return n.cursor().iterate((c) => { if (c.name === 'VariableName') see(c.node, at, 'use', { unsure: true }) })
    if (name === 'DeleteStatement') return list.forEach((c) => bind(c, at))
    if (name === 'ForStatement') {
      const to = list.findIndex((c) => c.name === 'in')
      return list.forEach((c, k) => (k < to ? bind(c, at) : walk(c, at)))
    }
    if (name === 'WithStatement' || name === 'TryStatement') return list.forEach((c) => (c.prevSibling?.name === 'as' ? bind(c, at) : walk(c, at)))
    if (name === 'ScopeStatement') {
      return list.filter((c) => c.name === 'VariableName').forEach((c) => {
        at[list[0].name === 'global' ? 'globals' : 'nonlocals'].add(text(c))
        see(c, at, list[0].name === 'global' ? 'global' : 'use', list[0].name === 'global' ? {} : { nonlocal: true })
      })
    }
    all(list, at)
  }
  const block = scope('block', null)
  walk(tree.topNode, block)
  /** Whether a function around a scope has a name of its own, for a `nonlocal` in it. */
  const around = (at, name) => {
    for (let s = at.up; s && s.kind !== 'block' && !s.globals.has(name); s = s.up) if (s.kind === 'function' && s.own.has(name) && !s.nonlocals.has(name)) return true
    return false
  }
  return found.map(({ at, nonlocal, ...one }) => {
    if (nonlocal && !around(at, one.name)) one.late = true
    let inner = false
    let owner = null
    for (let s = at; s.kind !== 'block'; s = s.up) {
      if (s.globals.has(one.name)) break
      if (s.nonlocals.has(one.name)) continue
      // (A class's names are for its own lines, not for the functions in it.)
      if (s.own.has(one.name) && (s.kind !== 'class' || s === at)) {
        inner = true
        owner = s
        break
      }
    }
    return owners ? { ...one, inner, owner } : { ...one, inner }
  })
}

/**
 * The functions a program uses before the line that makes them, itself or through
 * another function it calls. `statements`: the Python of each at its top, in order.
 */
export function usedEarly(statements) {
  const made = new Map() // name -> its Python
  const nameOf = (code) => /^def\s+([\p{L}\p{N}_]+)/u.exec(code)?.[1]
  const names = statements.map(nameOf)
  names.forEach((name, i) => name && made.set(name, statements[i]))
  const out = new Set()
  const there = new Set()
  // (What a function needs is looked at once: later there is only more above the line.)
  const seen = new Set()
  const needs = (code) => {
    const left = [code]
    while (left.length) {
      for (const name of usedIn(left.pop())) {
        if (seen.has(name) || !made.has(name)) continue
        seen.add(name)
        if (!there.has(name)) out.add(name)
        left.push(made.get(name))
      }
    }
  }
  statements.forEach((code, i) => {
    if (names[i]) there.add(names[i])
    else if (there.size < made.size) needs(code)
  })
  return out
}

/** Every name a program uses for something; `a` of `f(a=1)` is the function's. Each piece is read once. */
const read = new Map()
export function usedIn(code) {
  if (!read.has(code)) {
    if (read.size > 5000) read.clear()
    read.set(code, new Set(namesIn(code).filter((n) => n.kind !== 'keyword').map((n) => n.name)))
  }
  return read.get(code)
}

/** The names a piece gives a value, that are of the place it stands in. */
export function boundBy(code) {
  const mine = namesIn(code).filter((n) => !n.inner)
  const globals = new Set(mine.filter((n) => n.kind === 'global').map((n) => n.name))
  return new Set(mine.filter((n) => (n.kind === 'bind' || n.kind === 'import') && !globals.has(n.name)).map((n) => n.name))
}
